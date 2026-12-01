import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getDuplicata } from "@/lib/duplicata";
import { errorResponse } from "@/lib/route-error";

// GET → everything needed to print the duplicata for one sales order
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });

  try {
    return NextResponse.json(await getDuplicata(userId, Number(id)));
  } catch (err) {
    return errorResponse(err);
  }
}
