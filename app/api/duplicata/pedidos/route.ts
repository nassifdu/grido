import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { listOrdersOn, todayInStoreTz } from "@/lib/duplicata";
import { errorResponse } from "@/lib/route-error";

// GET ?data=YYYY-MM-DD (default: today, store timezone) → that day's sales orders
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const date = req.nextUrl.searchParams.get("data") ?? todayInStoreTz();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  try {
    return NextResponse.json({ date, orders: await listOrdersOn(userId, date) });
  } catch (err) {
    return errorResponse(err);
  }
}
