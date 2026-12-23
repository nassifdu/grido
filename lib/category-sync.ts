import { blingFetch } from "./bling";
import { getSupabase } from "./supabase";
import {
  CATEGORY_FIELD,
  categoryPaths,
  type BlingCategory,
  type CategoryLevel,
  type StoredCategory,
} from "./categories";

const PAGE = 100;
const PARALLEL = 5;
const UPSERT_BATCH = 500;
const REQUEST_GAP_MS = 350; // Bling allows 3 req/s

/** Survives the round trip through the client when a sync spans several requests. */
export interface CategoryProgress {
  sync: string;
  done: number[]; // category ids already read
  failed: boolean; // some category couldn't be read
  complete: boolean;
}

export function newCategoryProgress(): CategoryProgress {
  return { sync: new Date().toISOString(), done: [], failed: false, complete: false };
}

export function parseCategoryProgress(raw: unknown): CategoryProgress | null {
  const p = raw as Partial<CategoryProgress> | null | undefined;
  if (!p || typeof p.sync !== "string" || !Array.isArray(p.done)) return null;
  return {
    sync: p.sync,
    done: p.done.map(Number).filter(Number.isFinite),
    failed: p.failed === true,
    complete: p.complete === true,
  };
}

type Product = Record<string, unknown> & { id: number };

class BlingError extends Error {
  constructor(readonly httpStatus: number) {
    super(`HTTP ${httpStatus}`);
  }
}

/**
 * Finds each product's category by listing the products of every category: one request
 * per 100 products instead of one per product. Stops at the deadline with
 * `complete: false`. A Bling failure here only yields a warning, never an aborted sync:
 * products keep the category they had.
 */
export async function syncCategories(
  blingUserId: string,
  progress: CategoryProgress,
  opts: { deadline: number; onProgress: (current: number, total: number) => Promise<void> }
): Promise<{ progress: CategoryProgress; warning?: string }> {
  let nextSlot = 0;
  const list = async <T>(path: string, pagina: number): Promise<T[]> => {
    const at = Math.max(Date.now(), nextSlot);
    nextSlot = at + REQUEST_GAP_MS;
    await new Promise((r) => setTimeout(r, at - Date.now()));
    const res = await blingFetch(blingUserId, `${path}limite=${PAGE}&pagina=${pagina}`);
    if (!res.ok) throw new BlingError(res.status);
    const { data } = await res.json();
    return Array.isArray(data) ? data : [];
  };

  let paths: CategoryLevel[][];
  try {
    const categories: BlingCategory[] = [];
    for (let pagina = 1; ; pagina++) {
      const page = await list<BlingCategory>("/categorias/produtos?", pagina);
      categories.push(...page);
      if (page.length < PAGE) break;
    }
    paths = categoryPaths(categories);
  } catch (err) {
    if (isDeadLogin(err)) throw err;
    console.error("[sync] category list failed:", err);
    return {
      progress: { ...progress, failed: true, complete: true },
      warning:
        err instanceof BlingError && err.httpStatus === 403
          ? "Categorias não sincronizadas: libere “Categorias de Produtos” no aplicativo do Bling e entre de novo."
          : "Não foi possível ler as categorias do Bling.",
    };
  }

  const done = new Set(progress.done);
  let failed = progress.failed;
  // Shallowest first: if listing a parent also returns its subcategories' products,
  // the deeper category is saved later and wins.
  const pending = paths.filter((p) => !done.has(p[p.length - 1].id));
  await opts.onProgress(paths.length - pending.length, paths.length);

  for (let i = 0; i < pending.length; i += PARALLEL) {
    const batch = pending.slice(i, i + PARALLEL);
    const results = await Promise.allSettled(
      batch.map(async (path) => {
        const products: Product[] = [];
        for (let pagina = 1; ; pagina++) {
          if (Date.now() > opts.deadline) return null; // reread in the next request
          const page = await list<Product>(
            `/produtos?idCategoria=${path[path.length - 1].id}&situacao=A&`,
            pagina
          );
          products.push(...page);
          if (page.length < PAGE) return products;
        }
      })
    );

    const rows = new Map<number, Record<string, unknown>>();
    const syncedAt = new Date().toISOString();
    let outOfTime = false;
    results.forEach((result, j) => {
      // Past the first one cut short, leave the rest for the next request too: saving a
      // deeper category now would let the shallower one overwrite it later.
      if (outOfTime) return;
      if (result.status === "rejected") {
        if (isDeadLogin(result.reason)) throw result.reason;
        console.error("[sync] category products failed:", batch[j], result.reason);
        failed = true;
      } else if (result.value === null) {
        outOfTime = true;
        return;
      } else {
        const category: StoredCategory = { levels: batch[j], sync: progress.sync };
        for (const p of result.value) {
          if (p.situacao !== undefined && p.situacao !== "A") continue;
          rows.set(p.id, { id: p.id, data: { ...p, [CATEGORY_FIELD]: category }, synced_at: syncedAt });
        }
      }
      done.add(batch[j][batch[j].length - 1].id);
    });

    await upsertProducts([...rows.values()]);
    await opts.onProgress(done.size, paths.length);
    if (outOfTime) return { progress: { ...progress, done: [...done], failed, complete: false } };
  }

  // With a category unread, "not confirmed" doesn't mean "no longer categorized".
  if (!failed) await clearUnconfirmed(progress.sync);
  return {
    progress: { ...progress, done: [...done], failed, complete: true },
    ...(failed && { warning: "Algumas categorias não puderam ser lidas do Bling." }),
  };
}

/** blingFetch tags dead tokens with status 401: the user has to log in again. */
function isDeadLogin(err: unknown): boolean {
  return (err as { status?: number })?.status === 401;
}

async function upsertProducts(rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
    const { error } = await getSupabase()
      .from("bling_produtos")
      .upsert(rows.slice(i, i + UPSERT_BATCH), { onConflict: "id" });
    if (error) throw new Error(`Supabase categories upsert: ${error.message}`);
  }
}

/** Removes the category from products this sync didn't find in any. */
async function clearUnconfirmed(sync: string) {
  // Cleared rows leave the filter, so the first page is always the next one.
  while (true) {
    const { data, error } = await getSupabase()
      .from("bling_produtos")
      .select("id, data, synced_at")
      .neq(`data->${CATEGORY_FIELD}->>sync`, sync)
      .order("id")
      .limit(UPSERT_BATCH);
    if (error) throw new Error(`Supabase categories cleanup: ${error.message}`);
    if (!data || data.length === 0) return;
    await upsertProducts(
      data.map((row) => {
        const rest = { ...(row.data as Record<string, unknown>) };
        delete rest[CATEGORY_FIELD];
        return { ...row, data: rest };
      })
    );
  }
}
