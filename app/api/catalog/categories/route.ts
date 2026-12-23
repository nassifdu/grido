import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getCategories } from "@/lib/catalog";

// GET → { categories }: flat list with parentId and product counts.
export async function GET(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    return NextResponse.json({ categories: await getCategories() });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
