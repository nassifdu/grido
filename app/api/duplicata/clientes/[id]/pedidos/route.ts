import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { listCustomerOrders } from "@/lib/duplicata";
import { errorResponse } from "@/lib/route-error";

// GET → the customer's sales from the last 12 months: crediário only, or all of them
// tagged with `?filtro=todas`
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  try {
    const onlyCrediario = req.nextUrl.searchParams.get("filtro") !== "todas";
    return NextResponse.json(await listCustomerOrders(userId, Number(id), onlyCrediario));
  } catch (err) {
    return errorResponse(err);
  }
}
