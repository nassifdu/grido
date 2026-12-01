import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { blingCall, lastYearRange, normalizeDocument, type BlingCall } from "@/lib/duplicata";

// Diagnostics. Two modes, returning Bling's raw responses:
//   ?q=<CPF/CNPJ or name>  → contato search; when exactly one matches, also its
//                            detail and last year's pedidos de venda
//   ?idContato=<id>        → that contato's detail + pedidos (after picking one)
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = req.nextUrl.searchParams;
  const idContato = params.get("idContato");
  const q = (params.get("q") ?? "").trim();

  const calls: BlingCall[] = [];
  try {
    let contatoId: number | null = null;

    if (idContato) {
      if (!/^\d+$/.test(idContato)) {
        return NextResponse.json({ error: "idContato inválido" }, { status: 400 });
      }
      contatoId = Number(idContato);
    } else {
      const doc = normalizeDocument(q);
      if (!doc && q.length < 3) {
        return NextResponse.json(
          { error: "Digite um CPF/CNPJ ou pelo menos 3 letras do nome" },
          { status: 400 }
        );
      }
      // criterio=1 (Todos): the default (3) only lists recently added contacts.
      const filter = doc
        ? `numeroDocumento=${doc}`
        : `pesquisa=${encodeURIComponent(q)}`;
      const search = await blingCall(userId, `/contatos?${filter}&criterio=1&limite=50`);
      calls.push(search);

      const found = (search.body as { data?: { id: number }[] })?.data ?? [];
      if (found.length === 1) contatoId = found[0].id;
    }

    if (contatoId != null) {
      const { dataInicial, dataFinal } = lastYearRange();
      // Sequential on purpose: Bling allows 3 req/s per account.
      calls.push(await blingCall(userId, `/contatos/${contatoId}`));
      calls.push(
        await blingCall(
          userId,
          `/pedidos/vendas?idContato=${contatoId}&dataInicial=${dataInicial}&dataFinal=${dataFinal}&limite=100`
        )
      );
    }

    return NextResponse.json({ query: q || undefined, idContato: contatoId, calls });
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    return NextResponse.json({ error: message, calls }, { status });
  }
}
