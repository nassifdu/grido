import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { searchProducts } from "@/lib/catalog";

function intParam(raw: string | null, fallback: number, max: number): number {
  const n = parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
}

// GET ?q=&color=&size=&category=&min=&limit=&offset= → { products, total, approximate }
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  // High ceiling: the Estoque "Tudo" button asks for every match, not just a page.
  const limit = intParam(sp.get("limit"), 30, 5000) || 30;

  try {
    const result = await searchProducts(sp.get("q") ?? "", {
      limit,
      offset: intParam(sp.get("offset"), 0, 1_000_000),
      category: /^\d+$/.test(sp.get("category") ?? "") ? Number(sp.get("category")) : undefined,
      color: sp.get("color") ?? "",
      size: sp.get("size") ?? "",
      // Applied before the limit: filtering the first page client-side hid matches.
      minStock: intParam(sp.get("min"), 0, 1_000_000),
    });
    return NextResponse.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
