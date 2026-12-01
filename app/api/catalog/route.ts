import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { searchProducts } from "@/lib/catalog";

export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const q = req.nextUrl.searchParams.get("q") ?? "";
  const rawLimit = parseInt(req.nextUrl.searchParams.get("limit") ?? "30", 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 30;
  const color = req.nextUrl.searchParams.get("color") ?? "";
  const size = req.nextUrl.searchParams.get("size") ?? "";

  try {
    const products = await searchProducts(q, limit, color, size);
    return NextResponse.json({ products });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
