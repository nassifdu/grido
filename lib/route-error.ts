import { NextResponse } from "next/server";

/** JSON error response that keeps a thrown error's `status` (401 → client re-login). */
export function errorResponse(err: unknown): NextResponse {
  const status = (err as { status?: number })?.status ?? 500;
  const message = err instanceof Error ? err.message : "Unknown error";
  console.error("[api]", message);
  return NextResponse.json({ error: message }, { status });
}
