import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { listOrders } from "@/lib/duplicata";
import { errorResponse } from "@/lib/route-error";

// GET → the customer's sales orders from the last 12 months
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  try {
    return NextResponse.json({ orders: await listOrders(userId, Number(id)) });
  } catch (err) {
    return errorResponse(err);
  }
}
