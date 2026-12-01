import { getSupabase } from "./supabase";
import { encrypt, decrypt } from "./crypto";

const BLING_BASE = "https://api.bling.com.br/Api/v3";

// Bling is phasing out opaque tokens: /oauth/token returns a JWT only when this header
// is present. Must be sent on both the initial code exchange and every refresh.
export const BLING_JWT_HEADERS = { "enable-jwt": "1" } as const;

// Bling invalidates the refresh token on each renewal, so concurrent refreshes for the
// same user would race and the loser would purge the tokens. Share one in-flight refresh.
const inflightRefresh = new Map<string, Promise<string>>();

export async function getBlingTokens(blingUserId: string) {
  const { data, error } = await getSupabase()
    .from("bling_tokens")
    .select("access_token_enc, refresh_token_enc, expires_at")
    .eq("bling_user_id", blingUserId)
    .single();

  if (error || !data) return null;

  return {
    accessToken: decrypt(data.access_token_enc),
    refreshToken: decrypt(data.refresh_token_enc),
    expiresAt: new Date(data.expires_at),
  };
}

/**
 * Stable identifier of the Bling account: the company id. The first value of the OAuth
 * `scope` string used to serve as the user id, but scopes change whenever the app's
 * permissions change, which silently created a "new user" with no sync history.
 * Takes the fresh access token because the tokens aren't saved yet at login time.
 * Returns null if it can't be read (needs the "dados básicos da empresa" permission).
 */
export async function fetchCompanyId(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch(`${BLING_BASE}/empresas/me/dados-basicos`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error("[bling] company lookup failed:", res.status, await res.text());
      return null;
    }
    const { data } = (await res.json()) as { data?: { id?: string | number } };
    return data?.id != null && String(data.id).trim() ? String(data.id).trim() : null;
  } catch (err) {
    console.error("[bling] company lookup error:", err);
    return null;
  }
}

// Cheap check (no decryption) used by the proxy to tell "logged in to Grido" apart
// from "Bling connection still alive". Tokens are purged when Bling rejects a refresh.
export async function hasBlingTokens(blingUserId: string): Promise<boolean> {
  const { count, error } = await getSupabase()
    .from("bling_tokens")
    .select("bling_user_id", { count: "exact", head: true })
    .eq("bling_user_id", blingUserId);
  if (error) {
    // Don't lock the user out on a transient DB error; API calls will surface it.
    console.error("[bling] token lookup failed:", error.message);
    return true;
  }
  return (count ?? 0) > 0;
}

export async function saveBlingTokens(
  blingUserId: string,
  accessToken: string,
  refreshToken: string,
  expiresIn: number
): Promise<void> {
  const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const { error } = await getSupabase().from("bling_tokens").upsert(
    {
      bling_user_id: blingUserId,
      access_token_enc: encrypt(accessToken),
      refresh_token_enc: encrypt(refreshToken),
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "bling_user_id" }
  );
  if (error) throw new Error(`saveBlingTokens: ${error.message}`);
}

export function refreshBlingTokens(blingUserId: string): Promise<string> {
  let pending = inflightRefresh.get(blingUserId);
  if (!pending) {
    pending = doRefresh(blingUserId).finally(() => inflightRefresh.delete(blingUserId));
    inflightRefresh.set(blingUserId, pending);
  }
  return pending;
}

async function doRefresh(blingUserId: string): Promise<string> {
  const tokens = await getBlingTokens(blingUserId);
  if (!tokens) throw Object.assign(new Error("No tokens found for user"), { status: 401 });

  const credentials = Buffer.from(
    `${process.env.BLING_CLIENT_ID}:${process.env.BLING_CLIENT_SECRET}`
  ).toString("base64");

  const res = await fetch(`${BLING_BASE}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
      ...BLING_JWT_HEADERS,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    console.error(`[bling] refresh failed ${res.status}:`, body);
    // Only a rejected grant (400/401) means the refresh token is dead. A 429 or a Bling
    // outage (5xx) must not purge the tokens, or every user gets logged out by a blip.
    if (res.status === 400 || res.status === 401) {
      await getSupabase().from("bling_tokens").delete().eq("bling_user_id", blingUserId);
      throw Object.assign(new Error("Refresh token expired or revoked"), { status: 401 });
    }
    throw Object.assign(new Error(`Bling token refresh failed: HTTP ${res.status}`), {
      status: 502,
    });
  }

  const { access_token, refresh_token, expires_in } = await res.json();
  await saveBlingTokens(blingUserId, access_token, refresh_token, expires_in ?? 3600);
  return access_token as string;
}

const MAX_429_RETRIES = 3;

async function currentAccessToken(blingUserId: string): Promise<string> {
  const tokens = await getBlingTokens(blingUserId);
  if (!tokens) throw Object.assign(new Error("No tokens"), { status: 401 });

  const needsRefresh = tokens.expiresAt.getTime() - Date.now() < 5 * 60 * 1000;
  return needsRefresh ? refreshBlingTokens(blingUserId) : tokens.accessToken;
}

export async function blingFetch(
  blingUserId: string,
  path: string,
  options?: RequestInit
): Promise<Response> {
  const accessToken = await currentAccessToken(blingUserId);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);

  const doFetch = (token: string) =>
    fetch(`${BLING_BASE}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        ...options?.headers,
        Authorization: `Bearer ${token}`,
      },
    });

  try {
    let res = await doFetch(accessToken);

    // Once Bling enforces JWT, a stored opaque token is rejected even before it expires.
    // Refresh (which now yields a JWT) and retry once.
    if (res.status === 401) {
      res = await doFetch(await refreshBlingTokens(blingUserId));
    }

    // Bling allows 3 req/s per account and answers 429 beyond that. Back off and retry.
    for (let attempt = 1; res.status === 429 && attempt <= MAX_429_RETRIES; attempt++) {
      await res.body?.cancel();
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      res = await doFetch(await currentAccessToken(blingUserId));
    }

    if (!res.ok) {
      const body = await res.clone().text();
      console.error(`[blingFetch] ${path} → ${res.status}`, body);
    }

    return res;
  } finally {
    clearTimeout(timeout);
  }
}
