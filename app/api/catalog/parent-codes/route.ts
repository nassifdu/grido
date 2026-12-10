import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { resolveParentCodes, type ParentCodeLookupItem } from "@/lib/catalog";

export async function POST(req: NextRequest) {
  const userId = await getSession(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const rawItems = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(rawItems)) {
    return NextResponse.json({ error: "Missing items array" }, { status: 400 });
  }

  const items: ParentCodeLookupItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const { key, name, variationCodes } = entry as Record<string, unknown>;
    if (typeof key !== "string" || typeof name !== "string") continue;
    const codes = Array.isArray(variationCodes)
      ? variationCodes.filter((c): c is string => typeof c === "string")
      : [];
    items.push({ key, name, variationCodes: codes });
  }

  try {
    const codes = await resolveParentCodes(items);
    return NextResponse.json({ codes });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
