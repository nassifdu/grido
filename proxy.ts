import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { hasBlingTokens } from "@/lib/bling";

export async function proxy(request: NextRequest) {
  const userId = await getSession(request);
  if (!userId) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  // Logged in to Grido but the Bling connection is gone (revoked, permissions
  // changed, refresh token expired): go straight back through Bling login.
  if (!(await hasBlingTokens(userId))) {
    return NextResponse.redirect(new URL("/api/auth/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
