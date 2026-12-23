import { NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { blingFetch, hasBlingTokens } from "@/lib/bling";
import { getSupabase } from "@/lib/supabase";
import { clearTransformCache } from "@/lib/transform";
import { CATEGORY_FIELD, type StoredCategory } from "@/lib/categories";
import { newCategoryProgress, parseCategoryProgress, syncCategories } from "@/lib/category-sync";

export const maxDuration = 300; // 300s max on Vercel Pro; raise to 800 on Enterprise

const PRODUTOS_PAGE = 100;
const UPSERT_BATCH = 500;
const READ_PAGE = 1000;
// Parallel variation fetches per batch. Bling's limit is 3 req/s, so bursts of 5 draw
// occasional 429s; blingFetch backs off and retries them.
const CONCURRENCY = 5;
// Fetching every parent's variations (2 300+ at ~2/s) can't fit in one run. Each run
// stops starting variation batches after this long and tells the client to continue
// in a new request; the margin covers the final flush.
const ROUND_DEADLINE_MS = 240_000;

const enc = new TextEncoder();

function sse(payload: unknown): Uint8Array {
  return enc.encode(`data: ${JSON.stringify(payload)}\n\n`);
}

async function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function readAll<T>(table: string, select: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += READ_PAGE) {
    const { data, error } = await getSupabase()
      .from(table)
      .select(select)
      .order("id")
      .range(from, from + READ_PAGE - 1);
    if (error) throw new Error(`Supabase ${table} read: ${error.message}`);
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < READ_PAGE) break;
  }
  return rows;
}

/**
 * Parents whose variations must be fetched from Bling: a variation product (from the
 * /produtos list cached in bling_produtos) that isn't in bling_variacoes yet, or whose
 * name changed since (renaming Cor/Tamanho in Bling renames the product). Stock always
 * comes from the /produtos list, so unchanged parents don't need the extra request.
 */
async function parentsToFetch(): Promise<number[]> {
  const [children, cached] = await Promise.all([
    readAll<{ id: number; pai: number | null; nome: string | null }>(
      "bling_produtos",
      "id, pai:data->idProdutoPai, nome:data->>nome"
    ),
    readAll<{ id: number; nome: string | null }>("bling_variacoes", "id, nome:data->>nome"),
  ]);
  const cachedName = new Map(cached.map((v) => [Number(v.id), (v.nome ?? "").trim()]));
  const parents = new Set<number>();
  for (const c of children) {
    if (c.pai == null) continue;
    const name = cachedName.get(Number(c.id));
    if (name === undefined || name !== (c.nome ?? "").trim()) parents.add(Number(c.pai));
  }
  return [...parents].sort((a, b) => a - b);
}

async function updateSyncStatus(
  blingUserId: string,
  status: string,
  updates: { last_sync_at?: string; sync_started_at?: string; error_message?: string | null }
) {
  const { error } = await getSupabase()
    .from("sync_metadata")
    .upsert(
      { bling_user_id: blingUserId, status, updated_at: new Date().toISOString(), ...updates },
      { onConflict: "bling_user_id" }
    );
  if (error) console.error("Failed to update sync metadata:", error);
}

/**
 * A sync is one or more requests. The first fetches the product list and starts on
 * the variations; if those don't fit, it ends with a "continue" event carrying the
 * parent ids already attempted, and the client posts { continue: true, attempted }
 * to resume. Only the last request sends "done". `categories` is the category phase's
 * own progress, echoed back the same way.
 */
export async function POST(request: NextRequest) {
  const blingUserId = await getSession(request);
  if (!blingUserId) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
  }
  if (!(await hasBlingTokens(blingUserId))) {
    return new Response(JSON.stringify({ error: "Bling connection lost" }), { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    continue?: unknown;
    attempted?: unknown;
    categories?: unknown;
  };
  const isContinuation = body.continue === true;
  const attempted = new Set<number>(
    Array.isArray(body.attempted) ? body.attempted.map(Number).filter(Number.isFinite) : []
  );

  let categories = parseCategoryProgress(body.categories) ?? newCategoryProgress();

  // Reject a second sync while one is running (two tabs, double click). A "syncing" row
  // older than maxDuration means the previous run was killed, so it doesn't block.
  // A continuation is the running sync itself, so it goes through.
  if (!isContinuation) {
    const { data: current } = await getSupabase()
      .from("sync_metadata")
      .select("status, sync_started_at")
      .eq("bling_user_id", blingUserId)
      .maybeSingle();
    if (
      current?.status === "syncing" &&
      current.sync_started_at &&
      Date.now() - new Date(current.sync_started_at).getTime() < (maxDuration + 30) * 1000
    ) {
      return new Response(JSON.stringify({ error: "Sync already in progress" }), { status: 409 });
    }
  }

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();

  const startedMs = Date.now();
  // Reset on every request so stale detection (client and 409 guard) covers each one.
  await updateSyncStatus(blingUserId, "syncing", {
    sync_started_at: new Date(startedMs).toISOString(),
    error_message: null,
  });

  (async () => {
    try {
      const now = new Date().toISOString();

      if (!isContinuation) {
        // ── Step 1: fetch all products ───────────────────────────────────────
        await writer.write(sse({ type: "log", message: "Buscando produtos do Bling…" }));

        const allProducts: Record<string, unknown>[] = [];
        let pagina = 1;

        while (true) {
          const res = await blingFetch(
            blingUserId,
            `/produtos?limite=${PRODUTOS_PAGE}&pagina=${pagina}&situacao=A`
          );
          if (!res.ok) throw new Error(`Bling products: HTTP ${res.status}`);

          const { data } = await res.json();
          const items: Record<string, unknown>[] = Array.isArray(data) ? data : [];
          allProducts.push(...items);

          await writer.write(
            sse({ type: "progress", step: "produtos", count: allProducts.length })
          );

          if (items.length < PRODUTOS_PAGE) break;
          pagina++;
          await delay(334); // ~3 req/sec
        }

        // A product created mid-listing shifts the pages and repeats a row; Postgres
        // rejects an upsert that touches the same id twice.
        const products = [...new Map(allProducts.map((p) => [p.id, p])).values()];

        // ── Step 2: upsert products to Supabase ─────────────────────────────
        await writer.write(
          sse({ type: "log", message: `Salvando ${products.length} produtos…` })
        );

        // The list doesn't say each product's category; keep the known one until the
        // category phase below confirms or replaces it.
        const known = new Map(
          (
            await readAll<{ id: number; categoria: StoredCategory | null }>(
              "bling_produtos",
              `id, categoria:data->${CATEGORY_FIELD}`
            )
          ).flatMap((r) => (r.categoria ? [[Number(r.id), r.categoria] as const] : []))
        );

        for (let i = 0; i < products.length; i += UPSERT_BATCH) {
          const batch = products.slice(i, i + UPSERT_BATCH).map((p) => ({
            id: p.id,
            data: known.has(Number(p.id)) ? { ...p, [CATEGORY_FIELD]: known.get(Number(p.id)) } : p,
            synced_at: now,
          }));
          const { error } = await getSupabase()
            .from("bling_produtos")
            .upsert(batch, { onConflict: "id" });
          if (error) throw new Error(`Supabase produtos upsert: ${error.message}`);
        }

        // Drop products Bling no longer lists as active (inactivated or deleted). Without
        // this they stay in the cache with their old situacao "A" and show up forever.
        // Guard: skip if the cleanup would remove more than what Bling returned, which
        // points at a truncated listing rather than a real catalog change.
        if (allProducts.length > 0) {
          const { count: staleCount, error: countErr } = await getSupabase()
            .from("bling_produtos")
            .select("id", { count: "exact", head: true })
            .lt("synced_at", now);
          if (countErr) throw new Error(`Supabase produtos count: ${countErr.message}`);
          if (staleCount && staleCount <= allProducts.length) {
            const { error: delErr } = await getSupabase()
              .from("bling_produtos")
              .delete()
              .lt("synced_at", now);
            if (delErr) throw new Error(`Supabase produtos cleanup: ${delErr.message}`);
            await writer.write(
              sse({ type: "log", message: `${staleCount} produtos inativos removidos` })
            );
          } else if (staleCount) {
            console.warn(
              `[sync] skipped cleanup: ${staleCount} stale rows vs ${allProducts.length} fetched`
            );
          }
        }

        // Stock is up to date from here on: record it even if the variations fail.
        await updateSyncStatus(blingUserId, "syncing", { last_sync_at: now });
        clearTransformCache();
      }

      // ── Step 3: categories ────────────────────────────────────────────────
      if (!categories.complete) {
        await writer.write(sse({ type: "log", message: "Buscando categorias…" }));
        const result = await syncCategories(blingUserId, categories, {
          deadline: startedMs + ROUND_DEADLINE_MS,
          onProgress: (current, total) =>
            writer.write(sse({ type: "progress", step: "categorias", current, total })),
        });
        categories = result.progress;
        if (result.warning) {
          await writer.write(sse({ type: "warning", message: result.warning }));
        }
        clearTransformCache();
        if (!categories.complete) {
          await writer.write(sse({ type: "continue", attempted: [...attempted], categories }));
          return;
        }
      }

      // ── Step 4: parents whose variations are missing or renamed ───────────
      // Ids attempted earlier in this sync are skipped so a parent Bling keeps failing
      // on (or that never returns one of its children) can't make it loop.
      const pending = (await parentsToFetch()).filter((id) => !attempted.has(id));
      const doneBefore = attempted.size;
      const total = doneBefore + pending.length;

      await writer.write(
        sse({ type: "log", message: `Buscando variações (${pending.length} produtos pai)…` })
      );
      await writer.write(
        sse({ type: "progress", step: "variacoes", current: doneBefore, total })
      );

      // ── Step 5: fetch & upsert variations ─────────────────────────────────
      const pendingVars: Record<string, unknown>[] = [];
      let processed = 0;

      const flush = async () => {
        if (pendingVars.length === 0) return;
        const { error } = await getSupabase()
          .from("bling_variacoes")
          .upsert([...new Map(pendingVars.map((v) => [v.id, v])).values()], { onConflict: "id" });
        if (error) throw new Error(`Supabase variacoes upsert: ${error.message}`);
        pendingVars.length = 0;
      };

      // The /produtos list lacks variacao.nome (Cor/Tamanho), so it comes from
      // /produtos/variacoes/{parentId}.
      for (let i = 0; i < pending.length; i += CONCURRENCY) {
        if (Date.now() - startedMs > ROUND_DEADLINE_MS) break;

        const batch = pending.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map((parentId) => blingFetch(blingUserId, `/produtos/variacoes/${parentId}`))
        );

        for (let j = 0; j < batch.length; j++) {
          const parentId = batch[j];
          const result = results[j];

          if (result.status === "fulfilled" && result.value.ok) {
            const { data } = await result.value.json();
            const variations: Record<string, unknown>[] = Array.isArray(data?.variacoes)
              ? data.variacoes
              : [];
            for (const v of variations) {
              pendingVars.push({ id: v.id, id_produto_pai: parentId, data: v, synced_at: now });
            }
          } else {
            console.error(`[sync] variation fetch failed for parent ${parentId}`);
          }

          attempted.add(parentId);
          processed++;
          await writer.write(
            sse({ type: "progress", step: "variacoes", current: doneBefore + processed, total })
          );
        }

        if (pendingVars.length >= 200) await flush();
        if (i + CONCURRENCY < pending.length) await delay(1000);
      }

      await flush();
      clearTransformCache();

      if (processed < pending.length) {
        // Out of time: the client posts again to carry on. Status stays "syncing".
        await writer.write(sse({ type: "continue", attempted: [...attempted], categories }));
        return;
      }

      await updateSyncStatus(blingUserId, "done", { last_sync_at: new Date().toISOString() });
      await writer.write(sse({ type: "done" }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro desconhecido";
      // blingFetch tags dead/revoked tokens with status 401: tell the client to re-login.
      const reauth = (err as { status?: number })?.status === 401;
      await updateSyncStatus(blingUserId, "error", {
        error_message: reauth ? "Conexão com o Bling expirou — faça login novamente" : message,
      });
      try {
        await writer.write(sse({ type: "error", message, ...(reauth && { code: "reauth" }) }));
      } catch {
        // stream already closed
      }
    } finally {
      try {
        await writer.close();
      } catch {
        // already closed
      }
    }
  })();

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    },
  });
}
