import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { blingCall, lastYearRange, normalizeDocument, type BlingCall } from "@/lib/duplicata";

// Diagnostics: CPF/CNPJ → contato(s) → contato detail + last year's pedidos de venda.
// Returns Bling's raw responses.
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const doc = normalizeDocument(req.nextUrl.searchParams.get("cpf") ?? "");
  if (!doc) return NextResponse.json({ error: "CPF/CNPJ inválido" }, { status: 400 });

  const calls: BlingCall[] = [];
  try {
    // criterio=1 (Todos): the default (3) only lists recently added contacts.
    const search = await blingCall(userId, `/contatos?numeroDocumento=${doc}&criterio=1`);
    calls.push(search);

    const found = (search.body as { data?: { id: number }[] })?.data ?? [];
    const { dataInicial, dataFinal } = lastYearRange();
    // Sequential on purpose: Bling allows 3 req/s per account.
    for (const contato of found.slice(0, 3)) {
      calls.push(await blingCall(userId, `/contatos/${contato.id}`));
      calls.push(
        await blingCall(
          userId,
          `/pedidos/vendas?idContato=${contato.id}&dataInicial=${dataInicial}&dataFinal=${dataFinal}&limite=100`
        )
      );
    }
    return NextResponse.json({ document: doc, calls });
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    return NextResponse.json({ error: message, calls }, { status });
  }
}
