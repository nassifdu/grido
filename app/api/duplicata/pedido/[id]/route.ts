import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { blingCall, type BlingCall } from "@/lib/duplicata";

// Diagnostics: one pedido de venda in full (itens, parcelas) plus the issuing
// company's basic data. Returns Bling's raw responses.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  const calls: BlingCall[] = [];
  try {
    calls.push(await blingCall(userId, `/pedidos/vendas/${id}`));
    calls.push(await blingCall(userId, `/empresas/me/dados-basicos`));
    return NextResponse.json({ calls });
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    return NextResponse.json({ error: message, calls }, { status });
  }
}
