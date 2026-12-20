import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getProductPivots } from "@/lib/catalog";

const MAX_IDS = 100;

// GET ?ids=1,2,3 → { pivots } (unknown ids are left out). One request for the
// Estoque "Tudo" button instead of one per product.
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ids = [
    ...new Set(
      (req.nextUrl.searchParams.get("ids") ?? "")
        .split(",")
        .filter((s) => /^\d+$/.test(s.trim()))
        .map((s) => Number(s.trim()))
    ),
  ];
  if (ids.length === 0) return NextResponse.json({ error: "Missing ids" }, { status: 400 });
  if (ids.length > MAX_IDS) {
    return NextResponse.json({ error: `At most ${MAX_IDS} ids` }, { status: 400 });
  }

  try {
    return NextResponse.json({ pivots: await getProductPivots(ids) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
