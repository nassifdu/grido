import { NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { getSupabase } from "@/lib/supabase";

// The catalog tables are shared, so when this account has no sync record (e.g. its id
// changed) the newest product timestamp still tells when the catalog was last synced.
async function latestCatalogSync(): Promise<string | null> {
  const { data } = await getSupabase()
    .from("bling_produtos")
    .select("synced_at")
    .order("synced_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.synced_at as string | undefined) ?? null;
}

export async function GET(request: NextRequest) {
  const blingUserId = await getSession(request);
  if (!blingUserId) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }

  const { data } = await getSupabase()
    .from("sync_metadata")
    .select("*")
    .eq("bling_user_id", blingUserId)
    .maybeSingle();

  const row = data ?? { status: "idle", sync_started_at: null, error_message: null, last_sync_at: null };
  const lastSyncAt = row.last_sync_at ?? (await latestCatalogSync());

  return new Response(JSON.stringify({ ...row, last_sync_at: lastSyncAt }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
