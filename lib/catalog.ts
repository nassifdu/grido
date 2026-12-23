import type { CategoryLevel } from "./categories";
import { buildTransformed, TransformedItem } from "./transform";

// ── public types ───────────────────────────────────────────────────────────────

export interface ProductSummary {
  key: string;        // "p:123" for a parent group, "s:456" for a childless solo
  groupId: number;    // parentId for grouped, id for childless
  name: string;
  variantCount: number;
  colorCount: number;
  brand: string | null;
  totalStock: number;
}

export interface PivotCell {
  id: number;
  codigo: string | null;
  stock: number;
  price: number | null;
}

export interface PivotRow {
  color: string | null;
  cells: Record<string, PivotCell | null>;
  total: number;
  rowPrice: number | null;
}

export interface ProductPivot {
  key: string;
  groupId: number;
  name: string;
  sizes: string[];
  hasColors: boolean;
  rows: PivotRow[];
  totals: Record<string, number>;
  grandTotal: number;
  isChildless: boolean;
  childlessCodigo?: string | null;
  childlessPrice?: number | null;
  parentCodigo: string | null;
}

// ── size sorting ───────────────────────────────────────────────────────────────

const LETTER_SIZES = [
  "RN", "PP", "P", "M", "G", "GG", "GGG", "XGG", "XG",
  "EG", "EGG", "XS", "S", "L", "XL", "XXL", "XXXL",
];
const LETTER_ORDER = new Map(LETTER_SIZES.map((s, i) => [s, i]));

function sortSizes(sizes: string[]): string[] {
  const allNumeric = sizes.every((s) => /^\d+$/.test(s));
  if (allNumeric) return [...sizes].sort((a, b) => +a - +b);
  return [...sizes].sort((a, b) => {
    const ai = LETTER_ORDER.get(a) ?? 999;
    const bi = LETTER_ORDER.get(b) ?? 999;
    return ai !== bi ? ai - bi : a.localeCompare(b, "pt-BR");
  });
}

/** Column for variations with stock but no size, so the columns always add up to Total. */
export const NO_SIZE = "—";

// ── size normalization ─────────────────────────────────────────────────────────
//
// Multiple size standards all mean the same physical size, e.g.:
//   "36"  "36 BR"  "36BR"  "36 Br"
//   "25x34 USA/ 36 BR"  "25X34 USA/ 36 BR"  "25 Usa/ 36 Br"
//   "25USA/ 36BR"  "25USA36BR"  "25-36"  "25/36"
//
// Strategy: extract the number before "BR" if present; otherwise for "N-M" /
// "N/M" pairs take the second number (the BR side); plain numbers pass through;
// letter sizes (PP, M, GG…) come back uppercased.

export function normalizeSize(raw: string): string {
  const s = raw.trim();

  // Number followed by "BR" keyword (any case / surrounding whitespace)
  const brMatch = s.match(/(\d+)\s*BR/i);
  if (brMatch) return brMatch[1];

  // Dash- or slash-separated pair like "25-36" or "25/36" → take second number
  const pairMatch = s.match(/^\s*\d+\s*[-/]\s*(\d+)\s*$/);
  if (pairMatch) return pairMatch[1];

  // Plain integer
  const numMatch = s.match(/^\s*(\d+)\s*$/);
  if (numMatch) return numMatch[1];

  // Letter size or unknown format — uppercase and trim
  return s.toUpperCase();
}

// ── variation name parsing ─────────────────────────────────────────────────────

function parseVariation(vn: string | null): { color: string | null; size: string | null } {
  if (!vn) return { color: null, size: null };
  const parts = vn.split(";");
  let color: string | null = null;
  let size: string | null = null;
  for (const part of parts) {
    const m = part.match(/^(Cor|Tamanho):(.+)$/i);
    if (!m) continue;
    if (m[1].toLowerCase() === "cor") color = m[2].trim();
    else size = normalizeSize(m[2].trim());
  }
  if (!color && !size) size = normalizeSize(vn.trim());
  return { color, size };
}

// ── search index ───────────────────────────────────────────────────────────────
//
// buildTransformed() returns the same array until its cache refills, so everything a
// search or pivot needs is derived once per refill instead of on every keystroke.

/** Lowercase, accents stripped, whitespace collapsed: "Calça  Jeans" → "calca jeans". */
export function foldText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * foldText plus punctuation: apostrophes vanish ("Levi's" → "levis"), anything else
 * that isn't a letter or digit separates words ("Fem./Jeans" → "fem jeans").
 */
export function searchText(s: string): string {
  return foldText(s.replace(/['’‘`´]/g, "")).replace(/[^a-z0-9]+/g, " ").trim();
}

const compact = (s: string) => searchText(s).replace(/ /g, "");

interface IndexedGroup {
  key: string;
  groupId: number;
  name: string;
  brand: string | null;
  items: TransformedItem[];
  totalStock: number;
  colors: string[]; // folded, one per distinct color
  colorTexts: string[]; // the same without punctuation, for matching
  sizes: string[]; // folded
  text: string; // searchable name + brand
  words: string[]; // words of text
  wordStems: Set<string>;
  joined: string; // text without spaces, so "lb721" meets "LB 721"
  codes: string[]; // parent + variation codes, letters and digits only
  codeParts: string[]; // letter / digit runs of the codes: "LB721-34" → "lb", "721", "34"
  colorStems: string[]; // stemmed words of the colors: "azul marinho" → "azul", "marinh"
  categoryPath: CategoryLevel[];
  categoryWords: string[];
}

/**
 * Folds Portuguese gender/plural endings so a color typed as "preta", "pretos" or
 * "brancas" still meets the variation's "Preto" / "Branco". Short words are kept.
 */
function stem(word: string): string {
  return word.length > 3 ? word.replace(/(as|os|a|o|s)$/, "") : word;
}

// Spellings of the same thing found in product names.
const SYNONYMS = [
  ["fem", "feminina", "feminino", "femininas", "femininos"],
  ["masc", "masculina", "masculino", "masculinas", "masculinos"],
  ["inf", "infantil", "infantis"],
  ["levis", "levi"],
];

/** Other whole words a typed word stands for, including while it is still being typed. */
function synonymsOf(token: string): string[] {
  return SYNONYMS.filter((set) =>
    set.some((w) => w === token || (token.length >= 4 && w.startsWith(token)))
  ).flat();
}

type GroupDraft = Pick<
  IndexedGroup,
  "key" | "groupId" | "name" | "brand" | "items" | "totalStock" | "categoryPath"
>;

interface CatalogIndex {
  groups: IndexedGroup[]; // sorted by name
  byGroupId: Map<number, IndexedGroup>;
  byVariationCode: Map<string, string | null>;
  byParentName: Map<string, string | null>;
  vocabulary: Set<string>; // every word of names, brands, colors and categories
}

const indexCache = new WeakMap<TransformedItem[], CatalogIndex>();

async function getIndex(): Promise<CatalogIndex> {
  const items = await buildTransformed();
  let index = indexCache.get(items);
  if (!index) {
    index = buildIndex(items);
    indexCache.set(items, index);
  }
  return index;
}

export function buildIndex(items: TransformedItem[]): CatalogIndex {
  const byKey = new Map<string, GroupDraft & { colorSet: Set<string>; sizeSet: Set<string>; codeSet: Set<string> }>();
  const byVariationCode = new Map<string, string | null>();
  const byParentName = new Map<string, string | null>();

  for (const item of items) {
    const key = item.parentId != null ? `p:${item.parentId}` : `s:${item.id}`;
    let g = byKey.get(key);
    if (!g) {
      g = {
        key,
        groupId: item.parentId ?? item.id,
        name: item.name,
        brand: item.brand,
        items: [],
        totalStock: 0,
        categoryPath: item.categoryPath,
        colorSet: new Set(),
        sizeSet: new Set(),
        codeSet: new Set(),
      };
      byKey.set(key, g);
    }
    g.items.push(item);
    g.totalStock += item.stock;
    if (!g.brand && item.brand) g.brand = item.brand;
    if (g.categoryPath.length === 0) g.categoryPath = item.categoryPath;
    const { color, size } = parseVariation(item.variationName);
    if (color) g.colorSet.add(foldText(color));
    if (size) g.sizeSet.add(foldText(size));
    if (item.codigo?.trim()) g.codeSet.add(item.codigo.trim());
    if (item.parentCodigo) g.codeSet.add(item.parentCodigo);

    // Lookups for the Vendas parent-code resolution: first non-null code wins.
    const varCode = item.codigo?.trim().toLowerCase();
    if (varCode && (!byVariationCode.has(varCode) || (byVariationCode.get(varCode) === null && item.parentCodigo !== null))) {
      byVariationCode.set(varCode, item.parentCodigo);
    }
    const normName = normalizeProductName(item.name);
    if (normName && (!byParentName.has(normName) || (byParentName.get(normName) === null && item.parentCodigo !== null))) {
      byParentName.set(normName, item.parentCodigo);
    }
  }

  const groups: IndexedGroup[] = [];
  const vocabulary = new Set<string>();
  for (const { colorSet, sizeSet, codeSet, ...g } of byKey.values()) {
    const text = searchText(`${g.name} ${g.brand ?? ""}`);
    const words = text.split(" ").filter(Boolean);
    const colorTexts = [...colorSet].map(searchText);
    const colorWords = colorTexts.flatMap((c) => c.split(" ")).filter(Boolean);
    const categoryWords = [
      ...new Set(g.categoryPath.flatMap((c) => searchText(c.name).split(" ")).filter(Boolean)),
    ];
    for (const w of [...words, ...colorWords, ...categoryWords]) vocabulary.add(w);
    groups.push({
      ...g,
      colors: [...colorSet],
      colorTexts,
      sizes: [...sizeSet],
      codes: [...new Set([...codeSet].map(compact))].filter(Boolean),
      codeParts: [...new Set([...codeSet].flatMap((c) => searchText(c).match(/[a-z]+|\d+/g) ?? []))],
      text,
      words,
      wordStems: new Set(words.map(stem)),
      joined: text.replace(/ /g, ""),
      colorStems: [...new Set(colorWords.map(stem))],
      categoryWords,
    });
  }
  groups.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  return {
    groups,
    byGroupId: new Map(groups.map((g) => [g.groupId, g])),
    byVariationCode,
    byParentName,
    vocabulary,
  };
}

// ── public API ─────────────────────────────────────────────────────────────────

export interface SearchOptions {
  limit?: number;
  color?: string;
  size?: string;
  minStock?: number;
  category?: number; // products in this category or anywhere below it
  offset?: number;
}

export interface SearchResult {
  products: ProductSummary[];
  total: number; // matches before the limit
  approximate: boolean; // nothing matched as typed: these are the closest spellings
}

/**
 * Every word must match the product somewhere: its name or brand (any spelling in
 * SYNONYMS), its category, the start of one of its codes or of a letter/digit run
 * inside one ("721" finds "LB721"), a word of one of its colors (gender/plural folded)
 * or one of its sizes exactly. So "camiseta preta g" finds the Camiseta that has a
 * black and a G variation. Accents, case and punctuation are ignored.
 *
 * When a word exists nowhere in the catalog and nothing matches, it is read as a typo
 * of the closest known words and the answer is flagged `approximate`.
 *
 * Ranking: exact code, code prefix, name starting with the query, every word in the
 * name, then words that matched category/colors/sizes/codes. Ties stay alphabetical.
 */
export async function searchProducts(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
  return searchIndex(await getIndex(), query, opts);
}

const SIZE_WORD = /^(rn|pp|p|m|g|gg|ggg|xg|xgg|eg|egg|xs|s|l|xl|xxl|xxxl|\d{1,2})$/;

interface Token {
  text: string;
  stem: string;
  synonyms: string[];
  // A size typed among other words must be a whole word or a real size: as a
  // substring, "g" matched any name containing that letter.
  isSize: boolean;
  isMixed: boolean; // letters and digits together, like "lb721"
  typoOf: Set<string> | null; // stems of the words it may stand for
}

function parseQuery(q: string): Token[] {
  const words = q ? q.split(" ") : [];
  return words.map((text) => ({
    text,
    stem: stem(text),
    synonyms: synonymsOf(text),
    isSize: words.length > 1 && SIZE_WORD.test(text),
    isMixed: /[a-z]/.test(text) && /\d/.test(text),
    typoOf: null,
  }));
}

function matchesName(g: IndexedGroup, t: Token): boolean {
  if (t.isSize) return g.words.includes(t.text);
  return (
    g.text.includes(t.text) ||
    g.wordStems.has(t.stem) ||
    t.synonyms.some((w) => g.words.includes(w)) ||
    (t.isMixed && g.joined.includes(t.text))
  );
}

function matchesElsewhere(g: IndexedGroup, t: Token): boolean {
  if (g.sizes.includes(t.text)) return true;
  if (g.colorStems.some((c) => c.startsWith(t.stem))) return true;
  if (g.codes.some((c) => c.startsWith(t.text))) return true;
  if (t.text.length >= 3 && !t.isSize) {
    if (g.codeParts.some((c) => c.startsWith(t.text))) return true;
    if (
      g.categoryWords.some(
        (w) => w.startsWith(t.text) || stem(w) === t.stem || t.synonyms.includes(w)
      )
    ) return true;
  }
  const { typoOf } = t;
  return (
    typoOf !== null &&
    ([...typoOf].some((w) => g.wordStems.has(w) || g.colorStems.includes(w)) ||
      g.categoryWords.some((w) => typoOf.has(stem(w))))
  );
}

/** Rank of a product for the query (lower is better), or null when it doesn't match. */
function rankOf(g: IndexedGroup, q: string, code: string, tokens: Token[]): number | null {
  if (!q) return 0;
  if (g.codes.includes(code)) return 0;
  if (g.codes.some((c) => c.startsWith(code))) return 1;
  let allInName = true;
  for (const t of tokens) {
    if (matchesName(g, t)) continue;
    allInName = false;
    if (!matchesElsewhere(g, t)) return null;
  }
  return !allInName ? 4 : g.text.startsWith(q) ? 2 : 3;
}

/** Edits (insert, delete, replace, swap neighbours) from a to b, or max + 1 if more. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], before[j - 2] + 1);
      }
    }
    if (Math.min(...row) > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/**
 * The query with its unknown words read as typos of catalog words, or null when every
 * word is known (the combination just doesn't exist) or one has nothing close to it.
 */
function correctTypos(index: CatalogIndex, tokens: Token[]): Token[] | null {
  let changed = false;
  const out: Token[] = [];
  for (const t of tokens) {
    if (index.groups.some((g) => matchesName(g, t) || matchesElsewhere(g, t))) {
      out.push(t);
      continue;
    }
    if (t.text.length < 4 || /\d/.test(t.text)) return null;
    const max = t.text.length >= 8 ? 2 : 1;
    const near = [...index.vocabulary]
      .map((w) => ({ w, d: editDistance(t.text, w, max) }))
      .filter(({ d }) => d <= max);
    if (near.length === 0) return null;
    const best = Math.min(...near.map(({ d }) => d));
    out.push({ ...t, typoOf: new Set(near.filter(({ d }) => d === best).map(({ w }) => stem(w))) });
    changed = true;
  }
  return changed ? out : null;
}

export function searchIndex(index: CatalogIndex, query: string, opts: SearchOptions = {}): SearchResult {
  const { limit = 30, offset = 0, minStock = 0, category } = opts;
  const q = searchText(query);
  const code = q.replace(/ /g, "");
  const cf = searchText(opts.color ?? "");
  const sf = opts.size?.trim() ? foldText(normalizeSize(opts.size)) : "";
  const cfStems = cf ? cf.split(" ").map(stem) : [];

  // Only punctuation typed: nothing to look for, rather than the whole catalog.
  if (!q && query.trim()) return { products: [], total: 0, approximate: false };

  let tokens = parseQuery(q);
  let approximate = false;
  if (q && !index.groups.some((g) => rankOf(g, q, code, tokens) !== null)) {
    const corrected = correctTypos(index, tokens);
    if (!corrected) return { products: [], total: 0, approximate: false };
    tokens = corrected;
    approximate = true;
  }

  const matches: { g: IndexedGroup; rank: number }[] = [];
  for (const g of index.groups) {
    if (g.totalStock < minStock) continue;
    if (category !== undefined && !g.categoryPath.some((c) => c.id === category)) continue;

    const rank = rankOf(g, q, code, tokens);
    if (rank === null) continue;

    // Color / size filter: the name mentions it, or one of the variations has it
    // Sizes match exactly ("G" is not "GG", nor the g in "Grafite").
    if (
      cf &&
      !g.text.includes(cf) &&
      !g.colorTexts.some((c) => c.includes(cf)) &&
      !cfStems.every((s) => g.colorStems.some((c) => c.startsWith(s)))
    ) continue;
    if (sf && !g.sizes.includes(sf) && !g.words.includes(sf)) continue;

    matches.push({ g, rank });
  }

  // Array.prototype.sort is stable, so equal ranks keep the alphabetical order.
  matches.sort((a, b) => a.rank - b.rank);

  return {
    total: matches.length,
    approximate: approximate && matches.length > 0,
    products: matches.slice(offset, offset + limit).map(({ g }) => ({
      key: g.key,
      groupId: g.groupId,
      name: g.name,
      variantCount: g.items.length,
      colorCount: g.colors.length,
      brand: g.brand,
      totalStock: g.totalStock,
    })),
  };
}

export interface CategoryNode {
  id: number;
  name: string;
  parentId: number | null;
  count: number; // products in it or anywhere below it
}

/** Categories that hold at least one product, for the Estoque dropdowns. */
export async function getCategories(): Promise<CategoryNode[]> {
  return listCategories(await getIndex());
}

export function listCategories(index: CatalogIndex): CategoryNode[] {
  const nodes = new Map<number, CategoryNode>();
  for (const g of index.groups) {
    g.categoryPath.forEach((c, i) => {
      const node = nodes.get(c.id);
      if (node) node.count++;
      else nodes.set(c.id, { ...c, parentId: g.categoryPath[i - 1]?.id ?? null, count: 1 });
    });
  }
  return [...nodes.values()].sort((a, b) =>
    a.name.localeCompare(b.name, "pt-BR", { numeric: true })
  );
}

export async function getProductPivot(gId: number): Promise<ProductPivot | null> {
  const group = (await getIndex()).byGroupId.get(gId);
  return group ? buildPivot(group) : null;
}

/** Several pivots from one catalog read (the "Tudo" button). Unknown ids are skipped. */
export async function getProductPivots(ids: number[]): Promise<ProductPivot[]> {
  const { byGroupId } = await getIndex();
  return ids.flatMap((id) => {
    const g = byGroupId.get(id);
    return g ? [buildPivot(g)] : [];
  });
}

function buildPivot(g: IndexedGroup): ProductPivot {
  const group = g.items;
  const gId = g.groupId;
  const name = g.name;
  const key = g.key;
  const isChildless = group.length === 1 && group[0].parentId === null;
  // parentCodigo already comes from the cached bling_produtos row of the parent
  // (or of the product itself when it has no variations).
  const parentCodigo = group[0].parentCodigo;
  if (isChildless) {
    return {
      key,
      groupId: gId,
      name,
      sizes: [],
      hasColors: false,
      rows: [],
      totals: {},
      grandTotal: group[0].stock,
      isChildless: true,
      childlessCodigo: group[0].codigo,
      childlessPrice: group[0].price ?? null,
      parentCodigo,
    };
  }

  const parsed = group.map((item) => ({ ...item, ...parseVariation(item.variationName) }));

  const hasColors = parsed.some((p) => p.color !== null);
  const allSizes = [...new Set(parsed.map((p) => p.size).filter(Boolean) as string[])];
  const sizes = sortSizes(allSizes);
  if (parsed.some((p) => !p.size)) sizes.push(NO_SIZE);

  const rowMap = new Map<string | null, PivotRow>();

  for (const item of parsed) {
    const color = item.color ?? null;
    if (!rowMap.has(color)) {
      rowMap.set(color, {
        color,
        cells: Object.fromEntries(sizes.map((s) => [s, null])),
        total: 0,
        rowPrice: null,
      });
    }
    const row = rowMap.get(color)!;
    // Two variations can land on the same cell ("36" and "36 BR", or a duplicate
    // registration in Bling): add them up, or the cell would disagree with the totals.
    const size = item.size || NO_SIZE;
    const stock = item.stock + (row.cells[size]?.stock ?? 0);
    row.cells[size] = { id: item.id, codigo: item.codigo, stock, price: item.price ?? null };
    if (row.rowPrice === null && item.price != null) row.rowPrice = item.price;
    row.total += item.stock;
  }

  const rows = [...rowMap.values()];
  const totals: Record<string, number> = {};
  for (const s of sizes) {
    totals[s] = rows.reduce((sum, r) => sum + (r.cells[s]?.stock ?? 0), 0);
  }

  return {
    key,
    groupId: gId,
    name,
    sizes,
    hasColors,
    rows,
    totals,
    grandTotal: rows.reduce((sum, r) => sum + r.total, 0),
    isChildless: false,
    parentCodigo,
  };
}

export interface ParentCodeLookupItem {
  key: string;
  name: string;
  variationCodes: string[];
}

function normalizeProductName(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Resolves the Bling parent product `codigo` from the Supabase catalog cache
 * for a batch of products (matched by variation SKU first, then normalized name).
 * Keys not found in the cache are omitted from the returned map.
 */
export async function resolveParentCodes(
  lookupItems: ParentCodeLookupItem[]
): Promise<Record<string, string | null>> {
  const { byVariationCode, byParentName } = await getIndex();

  const resolved: Record<string, string | null> = {};

  for (const req of lookupItems) {
    let found = false;
    let parentCode: string | null = null;

    for (const rawVc of req.variationCodes) {
      const vc = rawVc.trim().toLowerCase();
      if (!vc) continue;
      if (byVariationCode.has(vc)) {
        parentCode = byVariationCode.get(vc) ?? null;
        found = true;
        if (parentCode !== null) break;
      }
    }

    if (!found || parentCode === null) {
      const normName = normalizeProductName(req.name);
      if (normName && byParentName.has(normName)) {
        const byName = byParentName.get(normName) ?? null;
        if (!found || byName !== null) {
          parentCode = byName;
          found = true;
        }
      }
    }

    if (found) {
      resolved[req.key] = parentCode;
    }
  }

  return resolved;
}
