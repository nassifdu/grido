import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { blingFetch } from "@/lib/bling";

// TEMPORARY diagnostics: raw Bling responses to find how a pedido's payment method
// ("Crediário") is exposed. Remove once the filter is built.
//
// GET ?numeros=7031,7030 → per sale number: the pedido, the forma de pagamento
// record of each parcela, and the contas a receber of that day for the customer;
// plus the full list of formas de pagamento.

interface Call {
  path: string;
  status: number;
  ms: number;
  body: unknown;
}

async function call(userId: string, path: string): Promise<Call> {
  const started = Date.now();
  const res = await blingFetch(userId, path);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep text
  }
  return { path, status: res.status, ms: Date.now() - started, body };
}

type Json = Record<string, unknown>;
const dataOf = (c: Call) => (c.body as { data?: unknown })?.data;

export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const numeros = (req.nextUrl.searchParams.get("numeros") ?? "")
    .split(/[,\s]+/)
    .filter((n) => /^\d{1,9}$/.test(n))
    .slice(0, 3);
  if (numeros.length === 0) return NextResponse.json({ error: "Informe 1 a 3 números de venda" }, { status: 400 });

  const sales: { numero: string; calls: Call[] }[] = [];
  const formaCache = new Map<number, Call>();
  try {
    for (const numero of numeros) {
      const calls: Call[] = [];
      const list = await call(userId, `/pedidos/vendas?numero=${numero}`);
      calls.push(list);
      const first = (dataOf(list) as Json[] | undefined)?.[0];
      if (first?.id) {
        const detail = await call(userId, `/pedidos/vendas/${first.id}`);
        calls.push(detail);
        const pedido = dataOf(detail) as Json | undefined;

        const parcelas = (pedido?.parcelas as { formaPagamento?: { id?: number } }[] | undefined) ?? [];
        for (const id of new Set(parcelas.map((p) => p.formaPagamento?.id).filter((x): x is number => !!x))) {
          if (!formaCache.has(id)) formaCache.set(id, await call(userId, `/formas-pagamentos/${id}`));
          calls.push(formaCache.get(id)!);
        }

        // Contas a receber of the sale's day for this customer: shows whether the
        // payment method is also exposed there.
        const contatoId = (pedido?.contato as { id?: number } | undefined)?.id;
        const date = typeof pedido?.data === "string" ? pedido.data : null;
        if (contatoId && date) {
          calls.push(
            await call(userId, `/contas/receber?idContato=${contatoId}&dataInicial=${date}&dataFinal=${date}&tipoFiltroData=E`)
          );
        }
      }
      sales.push({ numero, calls });
    }
    const formas = await call(userId, `/formas-pagamentos?limite=100`);
    return NextResponse.json({ sales, formas });
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    return NextResponse.json({ error: err instanceof Error ? err.message : "Erro", sales }, { status });
  }
}
