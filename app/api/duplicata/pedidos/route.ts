import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { listCrediarioOrdersOn, listOrdersByNumber, listOrdersOn, todayInStoreTz } from "@/lib/duplicata";
import { errorResponse } from "@/lib/route-error";

// GET ?numero=<sale number> → the pedido(s) with that number
// GET ?data=YYYY-MM-DD (default: today, store timezone) → that day's crediário sales
//     (&filtro=todas → every sale of the day)
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const numero = req.nextUrl.searchParams.get("numero");
  if (numero != null) {
    if (!/^\d{1,9}$/.test(numero)) return NextResponse.json({ error: "Invalid number" }, { status: 400 });
    try {
      return NextResponse.json({ orders: await listOrdersByNumber(userId, Number(numero)) });
    } catch (err) {
      return errorResponse(err);
    }
  }

  const date = req.nextUrl.searchParams.get("data") ?? todayInStoreTz();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  try {
    if (req.nextUrl.searchParams.get("filtro") === "todas") {
      return NextResponse.json({ date, orders: await listOrdersOn(userId, date), applied: false, note: null });
    }
    return NextResponse.json({ date, ...(await listCrediarioOrdersOn(userId, date)) });
  } catch (err) {
    return errorResponse(err);
  }
}
