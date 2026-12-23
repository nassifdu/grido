import { getSupabase } from "./supabase";
import { CATEGORY_FIELD, type CategoryLevel, type StoredCategory } from "./categories";

interface RawProduct {
  id: number;
  nome?: string;
  situacao?: string;
  codigo?: string;
  preco?: number;
  precoCusto?: number;
  estoque?: number | { saldoVirtualTotal?: number };
  idProdutoPai?: number;
  variacao?: { nome?: string };
  marca?: string;
  category?: StoredCategory;
}

export interface TransformedItem {
  parentId: number | null;
  id: number;
  name: string;
  codigo: string | null;
  parentCodigo: string | null;
  price: number | null;
  costPrice: number | null;
  variationName: string | null;
  brand: string | null;
  stock: number;
  categoryPath: CategoryLevel[]; // root first; empty when the product has no category
}

function normalizeCodigo(c: unknown): string | null {
  return typeof c === "string" && c.trim() ? c.trim() : null;
}

// ── variacao_nome normalization ────────────────────────────────────────────────

function isCorrectVariation(s: string): boolean {
  return (
    /^Cor:[^;]+;Tamanho:[^;]+$/.test(s) ||
    /^Tamanho:[^;]+;Cor:[^;]+$/.test(s)
  );
}

function hasBothDimensions(s: string): boolean {
  const l = s.toLowerCase();
  return l.includes("cor") && l.includes("tamanho");
}

function fixVariationName(s: string): string {
  s = s.replace(/\s*;\s*/g, ";");
  s = s.replace(/^Cor;([^;]+);/, "Cor:$1;");
  s = s.replace(/((?:Cor|Tamanho):[^;:]+):(?=(?:[Cc]or|[Tt]amanho):)/, "$1;");
  s = s.replace(/([^;])([Tt]amanho:)/, "$1;$2");
  s = s.replace(/(?:^|(?<=[^A-Za-z]))[Tt]amanho\s+([^:;\s])/g, "Tamanho:$1");
  s = s.replace(/(?<![A-Za-z])[Tt]amanho([^:;\s])/g, "Tamanho:$1");
  s = s.replace(/([Tt]amanho:)(\d+)\s+(\d+)/g, "$1$2$3");
  s = s.replace(/(?<![A-Za-z])tamanho:/g, "Tamanho:");
  s = s.replace(/(?<![A-Za-z])cor:/g, "Cor:");
  return s;
}

function normalizeVariation(vn: string | null | undefined): string | null {
  if (vn == null) return null;
  const s = String(vn).trim();
  if (!s) return null;
  if (!hasBothDimensions(s) || isCorrectVariation(s)) return s;
  return fixVariationName(s);
}

function extractVariationFromName(name: string): string | null {
  const m = name.match(/\s+((?:(?:Cor|Tamanho):[^;]+)(?:;(?:Cor|Tamanho):[^;]+)*)$/i);
  if (!m) return null;
  return normalizeVariation(m[1]);
}

function stripVariationSuffix(nome: string | undefined): string {
  return (nome ?? "").replace(/\s+(?:Cor|Tamanho):[^;].*$/i, "").trim();
}

function getStock(e: RawProduct["estoque"]): number {
  if (e == null) return 0;
  if (typeof e === "object") return (e as { saldoVirtualTotal?: number }).saldoVirtualTotal ?? 0;
  return e as number;
}

// ── Supabase pagination helper ─────────────────────────────────────────────────

// Without a stable ORDER BY, Postgres may return rows in a different order for each
// page, so .range() pagination silently skips some rows and repeats others once a
// table grows past one page (missing products in search, doubled stock in pivots).
async function fetchAllRows<T>(table: string, select: string): Promise<T[]> {
  const PAGE = 1000;
  const page = (from: number, count = false) =>
    getSupabase()
      .from(table)
      .select(select, count ? { count: "exact" } : undefined)
      .order("id")
      .range(from, from + PAGE - 1)
      .then(({ data, error, count: total }) => {
        if (error) throw new Error(`Supabase error on ${table}: ${error.message}`);
        return { rows: (data ?? []) as T[], total };
      });

  // The first page also returns the row count, so the remaining pages can be fetched
  // in parallel instead of one round trip after another.
  const first = await page(0, true);
  const all = first.rows;
  if (first.rows.length < PAGE) return all;

  const total = first.total ?? 0;
  const rest: number[] = [];
  for (let from = PAGE; from < total; from += PAGE) rest.push(from);
  for (const { rows } of await Promise.all(rest.map((from) => page(from)))) all.push(...rows);

  // Rows added between the count and the reads (a sync running): keep paging.
  if (all.length < PAGE * (rest.length + 1)) return all;
  for (let from = PAGE * (rest.length + 1); ; from += PAGE) {
    const { rows } = await page(from);
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  return all;
}

// Only the fields used below, read straight out of the jsonb. bling_variacoes rows
// hold the full /produtos/variacoes payload (descriptions, taxes, dimensions…), so
// selecting `data` whole moved many times more bytes than needed on every refill.
const PRODUCT_FIELDS =
  "id, nome:data->>nome, situacao:data->>situacao, codigo:data->>codigo, " +
  "preco:data->preco, precoCusto:data->precoCusto, estoque:data->estoque, " +
  "idProdutoPai:data->idProdutoPai, variacaoNome:data->variacao->>nome, marca:data->>marca, " +
  `categoria:data->${CATEGORY_FIELD}`;
const VARIATION_FIELDS =
  "id, id_produto_pai, nome:data->>nome, codigo:data->>codigo, preco:data->preco, " +
  "precoCusto:data->precoCusto, variacaoNome:data->variacao->>nome, marca:data->>marca";

interface FlatRow {
  id: number | string;
  nome: string | null;
  situacao?: string | null;
  codigo: string | null;
  preco: number | string | null;
  precoCusto: number | string | null;
  estoque?: RawProduct["estoque"] | null;
  idProdutoPai?: number | string | null;
  variacaoNome: string | null;
  marca: string | null;
  categoria?: StoredCategory | null;
  id_produto_pai?: number | string;
}

function num(v: unknown): number | undefined {
  if (v == null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function toRaw(r: FlatRow): RawProduct {
  const pai = num(r.idProdutoPai);
  return {
    id: Number(r.id),
    nome: r.nome ?? undefined,
    situacao: r.situacao ?? undefined,
    codigo: r.codigo ?? undefined,
    preco: num(r.preco),
    precoCusto: num(r.precoCusto),
    estoque: r.estoque ?? undefined,
    // Bling sends 0 / absent for "no parent"
    idProdutoPai: pai ? pai : undefined,
    variacao: r.variacaoNome != null ? { nome: r.variacaoNome } : undefined,
    marca: r.marca ?? undefined,
    category: r.categoria ?? undefined,
  };
}

// ── In-memory TTL cache ───────────────────────────────────────────────────────

let _cache: { items: TransformedItem[]; fetchedAt: number } | null = null;
// Concurrent callers share one rebuild instead of each paging both tables.
let _inflight: Promise<TransformedItem[]> | null = null;
let _generation = 0;
// Younger than this: served as is. Older (up to MAX_STALE_MS): served at once while a
// background refresh runs, so no search waits for the reload. Older than that (an
// instance idle for a while): the caller waits for fresh data.
const CACHE_TTL_MS = 30 * 1000;
const MAX_STALE_MS = 5 * 60 * 1000;

export function clearTransformCache() {
  _cache = null;
  _inflight = null;
  _generation++;
}

function refresh(): Promise<TransformedItem[]> {
  if (!_inflight) {
    const generation = _generation;
    _inflight = loadTransformed()
      .then((items) => {
        // A sync that finished mid-load invalidated this data: serve it, don't cache it.
        if (generation === _generation) _cache = { items, fetchedAt: Date.now() };
        return items;
      })
      .finally(() => {
        // A newer load may have replaced this one after a sync.
        if (generation === _generation) _inflight = null;
      });
  }
  return _inflight;
}

export function buildTransformed(): Promise<TransformedItem[]> {
  const age = _cache ? Date.now() - _cache.fetchedAt : Infinity;
  if (_cache && age < CACHE_TTL_MS) return Promise.resolve(_cache.items);
  if (_cache && age < MAX_STALE_MS) {
    refresh().catch((err) => console.error("[catalog] background refresh failed:", err));
    return Promise.resolve(_cache.items);
  }
  return refresh();
}

async function loadTransformed(): Promise<TransformedItem[]> {
  const [prodRows, varRows] = await Promise.all([
    fetchAllRows<FlatRow>("bling_produtos", PRODUCT_FIELDS),
    fetchAllRows<FlatRow>("bling_variacoes", VARIATION_FIELDS),
  ]);

  const productsList: RawProduct[] = prodRows.map(toRaw);

  // Lookup map so section 2 can fill in estoque/situacao that the
  // /produtos/variacoes/{id} endpoint omits (it lacks stock data).
  const productById = new Map<number, RawProduct>(productsList.map((p) => [p.id, p]));

  const variacoes: Record<string, RawProduct[]> = {};
  for (const row of varRows) {
    const pid = String(row.id_produto_pai);
    if (!variacoes[pid]) variacoes[pid] = [];
    variacoes[pid].push(toRaw(row));
  }

  const idsWithChildren = new Set<number>(Object.keys(variacoes).map(Number));
  for (const p of productsList) {
    if (p.idProdutoPai != null) idsWithChildren.add(p.idProdutoPai);
  }

  const parentNameMap = new Map<number, string>();
  for (const p of productsList) {
    if (p.idProdutoPai == null) parentNameMap.set(p.id, p.nome ?? "");
  }

  const output: TransformedItem[] = [];
  const seenIds = new Set<number>();

  // 1. childless parent products
  for (const p of productsList) {
    if (p.situacao !== "A") continue;
    if (p.idProdutoPai != null) continue;
    if (idsWithChildren.has(p.id)) continue;
    output.push({
      parentId: null,
      id: p.id,
      name: p.nome ?? "",
      codigo: p.codigo ?? null,
      parentCodigo: normalizeCodigo(p.codigo),
      price: p.preco ?? null,
      costPrice: p.precoCusto ?? null,
      variationName: null,
      brand: p.marca ?? null,
      stock: getStock(p.estoque),
      categoryPath: p.category?.levels ?? [],
    });
    seenIds.add(p.id);
  }

  // 2. children from bling_variacoes (the only source of variacao.nome)
  // The sync refetches a parent's variations only when one is new or renamed, so these
  // rows can be old: everything else (situacao, codigo, prices, stock) comes from the
  // bling_produtos row, rewritten on every sync. A child missing from bling_produtos is
  // no longer active in Bling.
  for (const [parentIdStr, children] of Object.entries(variacoes)) {
    const parentId = parseInt(parentIdStr);
    const parentName = parentNameMap.get(parentId) ?? "";
    for (const child of children) {
      if (seenIds.has(child.id)) continue;
      const prodData = productById.get(child.id);
      if (!prodData || prodData.situacao !== "A") continue;
      const variationName =
        normalizeVariation(child.variacao?.nome) ?? extractVariationFromName(child.nome ?? "");
      // when parent isn't in bling_produtos, strip the variacao suffix from child.nome
      const name = parentName || stripVariationSuffix(child.nome);
      output.push({
        parentId,
        id: child.id,
        name,
        codigo: prodData.codigo ?? child.codigo ?? null,
        parentCodigo: normalizeCodigo(productById.get(parentId)?.codigo),
        price: prodData.preco ?? child.preco ?? null,
        costPrice: prodData.precoCusto ?? child.precoCusto ?? null,
        variationName,
        brand: prodData.marca ?? child.marca ?? productById.get(parentId)?.marca ?? null,
        // /produtos/variacoes/{id} returns stale/partial saldoVirtualTotal values that
        // are not the true stock total.
        stock: getStock(prodData.estoque),
        categoryPath: (productById.get(parentId)?.category ?? prodData.category)?.levels ?? [],
      });
      seenIds.add(child.id);
    }
  }

  // 3. children from bling_produtos not covered by bling_variacoes
  for (const p of productsList) {
    if (p.situacao !== "A") continue;
    if (p.idProdutoPai == null) continue;
    if (seenIds.has(p.id)) continue;
    const variationName =
      normalizeVariation(p.variacao?.nome) ?? extractVariationFromName(p.nome ?? "");
    output.push({
      parentId: p.idProdutoPai,
      id: p.id,
      // Parent not cached: an empty name could never be found by search.
      name: parentNameMap.get(p.idProdutoPai) || stripVariationSuffix(p.nome),
      codigo: p.codigo ?? null,
      parentCodigo: normalizeCodigo(productById.get(p.idProdutoPai)?.codigo),
      price: p.preco ?? null,
      costPrice: p.precoCusto ?? null,
      variationName,
      brand: p.marca ?? productById.get(p.idProdutoPai)?.marca ?? null,
      stock: getStock(p.estoque),
      categoryPath: (productById.get(p.idProdutoPai)?.category ?? p.category)?.levels ?? [],
    });
    seenIds.add(p.id);
  }

  return output;
}
