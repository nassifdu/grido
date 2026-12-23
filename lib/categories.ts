/**
 * Bling product categories. The product list doesn't include them, so the sync stores
 * each product's category (with its ancestors) inside its bling_produtos.data, under
 * CATEGORY_FIELD, next to what Bling sent.
 */
export const CATEGORY_FIELD = "gridoCategoria";

export interface CategoryLevel {
  id: number;
  name: string;
}

export interface StoredCategory {
  levels: CategoryLevel[]; // root first
  sync: string; // id of the sync that last confirmed it
}

export interface BlingCategory {
  id: number;
  descricao?: string;
  categoriaPai?: { id?: number } | null;
}

/** Path from the root to each category, shallowest first. */
export function categoryPaths(categories: BlingCategory[]): CategoryLevel[][] {
  const byId = new Map(categories.map((c) => [Number(c.id), c]));
  return [...byId.keys()]
    .map((id) => {
      const path: CategoryLevel[] = [];
      const seen = new Set<number>();
      // An unknown parent (0 when there is none) or a cycle ends the climb.
      for (let at = id; byId.has(at) && !seen.has(at); ) {
        seen.add(at);
        const c = byId.get(at)!;
        path.unshift({ id: at, name: c.descricao?.trim() || `Categoria ${at}` });
        at = Number(c.categoriaPai?.id ?? 0);
      }
      return path;
    })
    .sort((a, b) => a.length - b.length || a[a.length - 1].id - b[b.length - 1].id);
}
