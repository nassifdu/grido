"use client";

import { Fragment, useState, useMemo, useRef } from "react";
import PageNav from "@/app/components/PageNav";
import { redirectIfUnauthorized } from "@/lib/reauth";

// ── types ──────────────────────────────────────────────────────────────────────

interface SalesProductSummary {
  key: string;
  name: string;
  code: string | null;
  totalSold: number;
  totalValor: number;
  colorCount: number;
  variantCount: number;
}

interface SalesPivotRow {
  color: string | null;
  cells: Record<string, number>;
  total: number;
  totalValor: number;
  rowPrice: number | null;
}

interface SalesPivot {
  sizes: string[];
  rows: SalesPivotRow[];
  totals: Record<string, number>;
  grandTotal: number;
  grandValor: number;
}

// ── size ordering ──────────────────────────────────────────────────────────────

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

// ── variation name normalization (mirrored from lib/transform.ts) ──────────────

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

function normalizeSize(raw: string): string {
  const s = raw.trim();
  const brMatch = s.match(/(\d+)\s*BR/i);
  if (brMatch) return brMatch[1];
  const pairMatch = s.match(/^\s*\d+\s*[-/]\s*(\d+)\s*$/);
  if (pairMatch) return pairMatch[1];
  const numMatch = s.match(/^\s*(\d+)\s*$/);
  if (numMatch) return numMatch[1];
  return s.toUpperCase();
}

function parseVariationName(vn: string | null): { color: string | null; size: string | null } {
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

// Extract the style/reference code embedded in a Bling product name
// (e.g. "04511-6330", "LB511-0071", "53.06.5485", "CKJF106", "557P392", "2560").
// The CSV "Código" column holds the per-variation numeric SKU, not the parent code.
function extractCodeFromName(name: string): string | null {
  const clean = name.replace(/\s+(?:Cor|Tamanho):.*$/i, "").trim();
  if (!clean) return null;

  // 1. Dotted codes (e.g. 94.03.0166, 53.06.5485)
  const dotted = clean.match(/\b\d+\.\d+\.\d+\b/g);
  if (dotted) return dotted[dotted.length - 1].toUpperCase();

  // 2. Hyphenated codes (e.g. 04511-6330, LB511-0071, 005GV-0055, 661-001)
  //    Also handles missing space before code like "LogoLB002-0204".
  const hyphenated = clean.match(/\b[A-Za-z0-9]{2,}-\d{3,}\b/g);
  if (hyphenated) {
    const raw = hyphenated[hyphenated.length - 1];
    const glued = raw.match(/^[A-Z][a-z]{2,}([A-Z][A-Za-z]{0,3}\d+-\d{3,})$/);
    return (glued ? glued[1] : raw).toUpperCase();
  }

  // 3. Spaced brand-prefix code (e.g. "Hs 5026" -> "HS5026")
  const spacedHs = clean.match(/\b(HS)\s+(\d{4})\b/i);
  if (spacedHs) return `${spacedHs[1]}${spacedHs[2]}`.toUpperCase();

  // 4. Alphanumeric codes (e.g. CKJF106, BC350, HS5006, D41, 557P392, 000MJ0016, CLFI86582)
  const alphaNum = clean.match(/\b(?:[A-Z]{5,6}\d{2,}|[A-Za-z]{1,4}\d{2,}|\d+[A-Za-z]{1,3}\d{2,})\b/g);
  if (alphaNum) return alphaNum[alphaNum.length - 1].toUpperCase();

  // 5. Numeric code glued to a preceding word (e.g. "Listrada47675" -> "47675")
  const gluedNum = clean.match(/(?<=[A-Za-z]{4})\d{4,}\b/g);
  if (gluedNum) return gluedNum[gluedNum.length - 1];

  // 6. Pure numeric codes of 3+ digits (e.g. 2560, 058, 79009, 003553124),
  //    skipping fractions (3/4), percentages (100%), and 1-2 digit model/brand numbers (Hangar 33)
  const numeric = clean.match(/(?<![/\d.])\d{3,}(?![/\d.%])/g);
  if (numeric) return numeric[numeric.length - 1];

  return null;
}

function soldClass(val: number): string {
  if (val >= 10) return "text-emerald-700 font-medium";
  return "text-zinc-700";
}

function fmtBRL(v: number): string {
  return v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtPrice(v: number): string {
  return v.toFixed(1).replace(".", ",");
}

// ── CSV parser ─────────────────────────────────────────────────────────────────

function parseCSVLine(line: string): string[] {
  const fields: string[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === '"') {
      i++;
      let field = "";
      while (i < line.length) {
        if (line[i] === '"' && line[i + 1] === '"') {
          field += '"';
          i += 2;
        } else if (line[i] === '"') {
          i++;
          break;
        } else {
          field += line[i++];
        }
      }
      fields.push(field);
      if (line[i] === ';') i++;
    } else {
      const end = line.indexOf(';', i);
      if (end < 0) { fields.push(line.slice(i)); break; }
      fields.push(line.slice(i, end));
      i = end + 1;
    }
  }
  return fields;
}

function parseBRL(s: string): number {
  return parseFloat(s.replace(/\./g, "").replace(",", ".")) || 0;
}

// Bling exports are usually UTF-8, but a CSV re-saved in Excel comes back as
// Windows-1252. Decode strictly as UTF-8 and fall back so accents aren't mangled.
function decodeCSV(buf: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}

// Quantity may come as "2,00", "1.200,00" or "2.00". A comma means BR format;
// otherwise it's a plain decimal. Junk yields 0 so NaN never reaches the totals.
function parseQty(s: string): number {
  const t = s.trim();
  const n = t.includes(",") ? parseBRL(t) : parseFloat(t);
  return Number.isFinite(n) ? n : 0;
}

interface ParentCodeLookupItem {
  key: string;
  name: string;
  variationCodes: string[];
}

function processCSV(text: string): {
  products: SalesProductSummary[];
  pivots: Record<string, SalesPivot>;
  lookupItems: ParentCodeLookupItem[];
} {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  type GroupAcc = {
    name: string;
    code: string | null;
    variationCodes: Set<string>;
    colorMap: Map<string | null, Map<string, number>>;
    valorByColor: Map<string | null, number>;
    rowPriceByColor: Map<string | null, number | null>;
    totalSold: number;
    totalValor: number;
  };

  const groups = new Map<string, GroupAcc>();

  for (const line of lines.slice(1, -1)) {
    const fields = parseCSVLine(line);
    if (fields.length < 4) continue;

    const rawProduct = fields[0].trim();
    const qty = Math.round(parseQty(fields[3] ?? "0"));
    if (qty <= 0 || !rawProduct) continue;

    const variationCode = fields[2]?.trim() || null;
    const precoMedio = parseBRL(fields[4] ?? "0");
    const valor = parseBRL(fields[5] ?? "0");

    const variationName = extractVariationFromName(rawProduct);
    const { color, size } = parseVariationName(variationName);

    const varSuffixMatch = rawProduct.match(/\s+(?:(?:Cor|Tamanho):[^;]+)(?:;(?:Cor|Tamanho):[^;]+)*$/i);
    const baseName = varSuffixMatch
      ? rawProduct.slice(0, rawProduct.length - varSuffixMatch[0].length).trim()
      : rawProduct;

    if (!baseName) continue;

    if (!groups.has(baseName)) {
      groups.set(baseName, {
        name: baseName,
        code: extractCodeFromName(baseName),
        variationCodes: new Set(),
        colorMap: new Map(),
        valorByColor: new Map(),
        rowPriceByColor: new Map(),
        totalSold: 0,
        totalValor: 0,
      });
    }

    const group = groups.get(baseName)!;
    group.totalSold += qty;
    group.totalValor += valor;
    if (variationCode) group.variationCodes.add(variationCode);

    const sizeKey = size ?? "único";
    const colorKey = color ?? null;

    if (!group.colorMap.has(colorKey)) group.colorMap.set(colorKey, new Map());
    group.colorMap.get(colorKey)!.set(sizeKey, (group.colorMap.get(colorKey)!.get(sizeKey) ?? 0) + qty);

    group.valorByColor.set(colorKey, (group.valorByColor.get(colorKey) ?? 0) + valor);

    if (!group.rowPriceByColor.has(colorKey) || group.rowPriceByColor.get(colorKey) === null) {
      group.rowPriceByColor.set(colorKey, precoMedio > 0 ? precoMedio : null);
    }
  }

  const products: SalesProductSummary[] = [];
  const pivots: Record<string, SalesPivot> = {};
  const lookupItems: ParentCodeLookupItem[] = [];

  for (const [key, group] of groups.entries()) {
    const sizesSet = new Set<string>();
    for (const sizeMap of group.colorMap.values()) {
      for (const s of sizeMap.keys()) sizesSet.add(s);
    }
    const sizes = sortSizes([...sizesSet]);

    const rows: SalesPivotRow[] = [];
    for (const [color, sizeMap] of group.colorMap.entries()) {
      const cells: Record<string, number> = {};
      let rowTotal = 0;
      for (const [s, qty] of sizeMap.entries()) {
        cells[s] = qty;
        rowTotal += qty;
      }
      rows.push({
        color,
        cells,
        total: rowTotal,
        totalValor: group.valorByColor.get(color) ?? 0,
        rowPrice: group.rowPriceByColor.get(color) ?? null,
      });
    }

    const totals: Record<string, number> = {};
    for (const s of sizes) {
      totals[s] = rows.reduce((sum, r) => sum + (r.cells[s] ?? 0), 0);
    }

    const colorCount = [...group.colorMap.keys()].filter((c) => c !== null).length;
    const variantCount = [...group.colorMap.values()].reduce((sum, m) => sum + m.size, 0);

    products.push({ key, name: group.name, code: group.code, totalSold: group.totalSold, totalValor: group.totalValor, colorCount, variantCount });
    pivots[key] = { sizes, rows, totals, grandTotal: group.totalSold, grandValor: group.totalValor };
    lookupItems.push({ key, name: group.name, variationCodes: [...group.variationCodes] });
  }

  products.sort((a, b) => b.totalSold - a.totalSold);
  return { products, pivots, lookupItems };
}

// ── component ──────────────────────────────────────────────────────────────────

export default function SalesShell() {
  const [products, setProducts] = useState<SalesProductSummary[]>([]);
  const [pivots, setPivots] = useState<Record<string, SalesPivot>>({});
  const [selected, setSelected] = useState<SalesProductSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grouped" | "flat">("grouped");
  const [showZeros, setShowZeros] = useState(true);
  const [showPrice, setShowPrice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadSeqRef = useRef(0);

  async function resolveCatalogParentCodes(seq: number, lookupItems: ParentCodeLookupItem[]) {
    if (lookupItems.length === 0) return;
    try {
      const res = await fetch("/api/catalog/parent-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: lookupItems }),
      });
      if (redirectIfUnauthorized(res)) return;
      if (!res.ok) return;
      const json = (await res.json()) as { codes?: Record<string, string | null> };
      const codes = json.codes;
      if (!codes || seq !== uploadSeqRef.current) return;

      const applyCodes = (list: SalesProductSummary[]) =>
        list.map((item) =>
          Object.prototype.hasOwnProperty.call(codes, item.key)
            ? { ...item, code: codes[item.key] }
            : item
        );
      setProducts(applyCodes);
      setSelected(applyCodes);
    } catch {
      // Keep name-parsed fallback codes if the Supabase lookup fails
    }
  }

  function handleFile(file: File) {
    setError(null);
    setFileName(file.name);
    const seq = ++uploadSeqRef.current;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const { products: p, pivots: pv, lookupItems } = processCSV(
          decodeCSV(e.target?.result as ArrayBuffer)
        );
        if (seq !== uploadSeqRef.current) return;
        if (p.length === 0) {
          setError("Nenhuma venda encontrada. Confira se é o relatório de vendas em CSV do Bling.");
        }
        setProducts(p);
        setPivots(pv);
        setSelected([]);
        setSearchQuery("");
        void resolveCatalogParentCodes(seq, lookupItems);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erro ao processar arquivo");
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = "";
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  }

  function toggleProduct(product: SalesProductSummary) {
    setSelected((prev) => {
      const idx = prev.findIndex((p) => p.key === product.key);
      if (idx >= 0) return prev.filter((_, i) => i !== idx);
      return [...prev, product];
    });
  }

  // Token search over the in-memory product list
  const filteredProducts = useMemo(() => {
    // Accents ignored, like Estoque: "calca" finds "Calça".
    const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const tokens = fold(searchQuery.trim()).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return products;
    return products.filter((p) => {
      const name = fold(p.name);
      const code = fold(p.code ?? "");
      return tokens.every((t) => name.includes(t) || code.includes(t));
    });
  }, [products, searchQuery]);

  const allSizes = useMemo(() => {
    const sizeSet = new Set<string>();
    for (const p of selected) {
      pivots[p.key]?.sizes.forEach((s) => sizeSet.add(s));
    }
    return sortSizes([...sizeSet]);
  }, [selected, pivots]);

  const colSpan = allSizes.length + 2 + (showPrice ? 1 : 0);

  const globalTotals = useMemo(() => {
    const bySize: Record<string, number> = {};
    let grand = 0;
    let grandValor = 0;
    for (const p of selected) {
      const pivot = pivots[p.key];
      if (!pivot) continue;
      grand += pivot.grandTotal;
      grandValor += pivot.grandValor;
      for (const s of allSizes) {
        bySize[s] = (bySize[s] ?? 0) + (pivot.totals[s] ?? 0);
      }
    }
    return { bySize, grand, grandValor };
  }, [selected, pivots, allSizes]);

  function renderDataCell(s: string, row: SalesPivotRow) {
    const qty = row.cells[s] ?? 0;
    if (qty === 0) {
      return showZeros
        ? <span className="text-red-400">0</span>
        : <span className="opacity-30">·</span>;
    }
    return <span className={soldClass(qty)}>{qty}</span>;
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-zinc-50 print:h-auto print:overflow-visible print:bg-white">
      <p className="hidden print:block px-1 pb-3 text-lg font-bold text-zinc-900">
        Grido — Vendas
      </p>

      {/* ── Header ────────────────────────────────────────────────────────── */}
      <header className="print:hidden shrink-0 z-20 border-b border-zinc-200 bg-white/90 backdrop-blur px-6 py-3.5">
        <div className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-5 min-w-0">
            <span className="text-base font-bold tracking-tight text-zinc-900 shrink-0">Grido</span>
            <PageNav active="sales" />
          </div>
          <form action="/api/auth/logout" method="POST">
            <button
              type="submit"
              className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 transition-colors"
            >
              Sair
            </button>
          </form>
        </div>
      </header>

      {/* ── Body ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden print:block print:overflow-visible">

        {/* ── Sidebar ───────────────────────────────────────────────────── */}
        <aside className="print:hidden w-72 shrink-0 flex flex-col border-r border-zinc-200 bg-white overflow-hidden">

          {/* Upload area */}
          <div className="shrink-0 px-3 pt-3 pb-3 border-b border-zinc-100">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2.5">Relatório CSV</p>
            <div
              onDrop={handleDrop}
              onDragOver={(e) => e.preventDefault()}
              onClick={() => fileInputRef.current?.click()}
              className="cursor-pointer rounded-lg border-2 border-dashed border-zinc-200 hover:border-zinc-300 bg-zinc-50 hover:bg-white transition-colors px-4 py-5 text-center"
            >
              <svg className="mx-auto mb-2 h-6 w-6 text-zinc-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
              </svg>
              {fileName ? (
                <p className="text-xs text-zinc-600 font-medium truncate px-1">{fileName}</p>
              ) : (
                <>
                  <p className="text-xs text-zinc-500">Arraste ou clique para selecionar</p>
                  <p className="text-[10px] text-zinc-400 mt-0.5">arquivo .csv do Bling</p>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          {/* Error */}
          {error && (
            <div className="mx-3 mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2.5 text-xs text-red-700 shrink-0">
              {error}
            </div>
          )}

          {/* Search bar */}
          {products.length > 0 && (
            <div className="shrink-0 px-3 pt-3 pb-2">
              <div className="relative">
                <svg
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400"
                  fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
                >
                  <circle cx="10.5" cy="10.5" r="6.5" />
                  <path strokeLinecap="round" d="M16.5 16.5L21 21" />
                </svg>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar produto…"
                  className="w-full rounded-lg border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-zinc-100 transition-all"
                />
              </div>
            </div>
          )}

          {/* Product list */}
          <div className="flex-1 overflow-y-auto">
            {products.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full py-16 text-center select-none">
                <svg className="mb-3 h-8 w-8 text-zinc-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18L9 11.25l4.306 4.307a11.95 11.95 0 015.814-5.519l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941" />
                </svg>
                <p className="text-xs text-zinc-400">Carregue um relatório para começar</p>
              </div>
            ) : filteredProducts.length === 0 ? (
              <p className="py-10 text-center text-xs text-zinc-400">Nenhum resultado</p>
            ) : (
              <ul className="divide-y divide-zinc-50 py-1">
                {filteredProducts.map((p) => {
                  const isSelected = selected.some((s) => s.key === p.key);
                  return (
                    <li key={p.key}>
                      <button
                        onClick={() => toggleProduct(p)}
                        className={`w-full px-3 py-2.5 text-left flex items-start gap-2.5 transition-colors group ${
                          isSelected ? "bg-zinc-50" : "hover:bg-zinc-50/80"
                        }`}
                      >
                        <span className={`mt-0.5 shrink-0 flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                          isSelected ? "border-zinc-900 bg-zinc-900" : "border-zinc-300 group-hover:border-zinc-400"
                        }`}>
                          {isSelected && (
                            <svg className="h-2.5 w-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-zinc-900 leading-snug break-words whitespace-normal">
                            {p.name}
                          </p>
                          <p className="text-xs mt-0.5 tabular-nums">
                            <span className="text-emerald-600 font-medium">{p.totalSold} un.</span>
                            {p.colorCount > 0 && (
                              <span className="ml-1.5 text-zinc-400">· {p.colorCount} cor.</span>
                            )}
                            {p.variantCount > 1 && (
                              <span className="ml-1.5 text-zinc-400">· {p.variantCount} var.</span>
                            )}
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Sidebar footer */}
          {products.length > 0 && (
            <div className="shrink-0 border-t border-zinc-100 px-3 py-2 bg-zinc-50 flex items-center justify-between gap-2">
              <p className="text-xs text-zinc-400">
                {selected.length === 0
                  ? `${filteredProducts.length} produto${filteredProducts.length !== 1 ? "s" : ""}`
                  : selected.length === 1
                  ? "1 selecionado"
                  : `${selected.length} selecionados`}
              </p>
              {filteredProducts.some((p) => !selected.some((s) => s.key === p.key)) && (
                <button
                  onClick={() => setSelected((prev) => {
                    const existing = new Set(prev.map((p) => p.key));
                    const toAdd = filteredProducts.filter((p) => !existing.has(p.key));
                    return [...prev, ...toAdd];
                  })}
                  className="shrink-0 rounded-full border border-zinc-300 bg-white px-2.5 py-0.5 text-xs text-zinc-500 hover:border-zinc-400 hover:text-zinc-700 transition-colors"
                >
                  Tudo
                </button>
              )}
            </div>
          )}
        </aside>

        {/* ── Main — pivot table ─────────────────────────────────────────── */}
        <main className="flex-1 flex flex-col overflow-hidden bg-zinc-50 print:overflow-visible print:bg-white">
          {selected.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full select-none">
              <svg className="mb-4 h-12 w-12 text-zinc-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M3 14h18M10 3v18M14 3v18" />
              </svg>
              <p className="text-sm text-zinc-400">Selecione produtos na barra lateral</p>
            </div>
          ) : (
            <>
              {/* Controls bar */}
              <div className="print:hidden shrink-0 border-b border-zinc-200 bg-white px-6 py-2.5 flex items-center gap-2">

                {/* View mode toggle */}
                <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 gap-0.5">
                  <button
                    onClick={() => setViewMode("grouped")}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${viewMode === "grouped" ? "bg-white shadow-sm text-zinc-700" : "text-zinc-500 hover:bg-zinc-200/70"}`}
                  >
                    <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <circle cx="5" cy="6" r="2" />
                      <path strokeLinecap="round" d="M9 6h11M5 8v9M5 13h3M10 13h9M5 17h3M10 17h9" />
                    </svg>
                    Agrupada
                  </button>
                  <button
                    onClick={() => setViewMode("flat")}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${viewMode === "flat" ? "bg-white shadow-sm text-zinc-700" : "text-zinc-500 hover:bg-zinc-200/70"}`}
                  >
                    <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
                    </svg>
                    Plana
                  </button>
                </div>

                {/* Option toggles: Zeros | Preço */}
                <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 gap-0.5">
                  <button
                    onClick={() => setShowZeros((v) => !v)}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${showZeros ? "bg-white shadow-sm text-zinc-700" : "text-zinc-500 hover:bg-zinc-200/70"}`}
                  >
                    <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <ellipse cx="12" cy="12" rx="5.5" ry="7.5" />
                      <path strokeLinecap="round" d="M8 17l8-10" />
                    </svg>
                    Zeros
                  </button>
                  <button
                    onClick={() => setShowPrice((v) => !v)}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${showPrice ? "bg-white shadow-sm text-zinc-700" : "text-zinc-500 hover:bg-zinc-200/70"}`}
                  >
                    <span className="text-[11px] font-semibold leading-none">R$</span>
                    Preço
                  </button>
                </div>

                {/* Imprimir */}
                <button
                  onClick={() => window.print()}
                  className="ml-auto flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-sm text-zinc-500 hover:border-zinc-300 hover:bg-zinc-50 transition-colors"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 9V4a1 1 0 011-1h10a1 1 0 011 1v5M6 18H5a2 2 0 01-2-2v-5a2 2 0 012-2h14a2 2 0 012 2v5a2 2 0 01-2 2h-1M6 14h12v7H6v-7z" />
                  </svg>
                  Imprimir
                </button>

                <button
                  onClick={() => setSelected([])}
                  className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-sm text-zinc-500 hover:border-zinc-300 hover:bg-zinc-50 transition-colors"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                  Limpar
                </button>
              </div>

              {/* Table */}
              <div className="flex-1 overflow-auto p-6 print:overflow-visible print:h-auto print:p-0">
                <div className="w-fit mx-auto rounded-xl border border-zinc-200 bg-white shadow-sm overflow-hidden print:w-full print:rounded-none print:border-0 print:shadow-none">
                  <table className="border-collapse text-sm w-full">
                    <thead>
                      <tr className="border-b-2 border-zinc-200 bg-zinc-50">
                        <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-zinc-400 whitespace-nowrap border-r border-zinc-200">
                          {viewMode === "flat" ? "Variação" : "Cor"}
                        </th>
                        {allSizes.map((s) => (
                          <th key={s} className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wider text-zinc-400 whitespace-nowrap border-r border-zinc-200">
                            {s}
                          </th>
                        ))}
                        <th className="px-5 py-3 text-center text-xs font-semibold uppercase tracking-wider text-zinc-500 whitespace-nowrap">
                          Total
                        </th>
                        {showPrice && (
                          <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-zinc-400 whitespace-nowrap border-l border-zinc-200">
                            R$
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {viewMode === "grouped" ? (
                        selected.map((product, productIdx) => {
                          const pivot = pivots[product.key];
                          return (
                            <Fragment key={product.key}>
                              {/* Product group header */}
                              <tr className={`${productIdx > 0 ? "border-t-2 border-zinc-200" : ""} bg-zinc-50`}>
                                <td colSpan={colSpan} className="px-5 py-3">
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                      <span className="font-semibold text-zinc-800 leading-snug">{product.name}</span>
                                      {pivot && (
                                        <span className="flex-none text-xs text-zinc-400 tabular-nums">
                                          {pivot.grandTotal} un.
                                          {showPrice && ` · R$ ${fmtBRL(pivot.grandValor)}`}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      onClick={() => toggleProduct(product)}
                                      aria-label="Remover produto"
                                      className="print:hidden flex-none rounded-md p-1 text-red-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                                    >
                                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                      </svg>
                                    </button>
                                  </div>
                                </td>
                              </tr>

                              {/* Color rows */}
                              {pivot?.rows.map((row, rowIdx) => (
                                <tr key={rowIdx} className="hover:bg-zinc-50/70 transition-colors border-b border-zinc-100">
                                  <td className="px-5 py-2.5 text-sm text-zinc-700 whitespace-nowrap border-r border-zinc-100">
                                    {row.color ?? <span className="text-zinc-400 italic text-xs">sem cor</span>}
                                  </td>
                                  {allSizes.map((s) => (
                                    <td key={s} className="px-3 py-2.5 text-center tabular-nums border-r border-zinc-100">
                                      {renderDataCell(s, row)}
                                    </td>
                                  ))}
                                  <td className="px-5 py-2.5 text-center font-semibold text-zinc-800 tabular-nums">
                                    {row.total}
                                  </td>
                                  {showPrice && (
                                    <td className="px-4 py-2.5 text-center tabular-nums text-zinc-500 border-l border-zinc-200">
                                      {row.rowPrice != null
                                        ? fmtPrice(row.rowPrice)
                                        : <span className="text-zinc-300">—</span>}
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </Fragment>
                          );
                        })
                      ) : (
                        // Flat view
                        selected.map((product) => {
                          const pivot = pivots[product.key];
                          return pivot?.rows.map((row, rowIdx) => (
                            <tr
                              key={`${product.key}-${rowIdx}`}
                              className={`hover:bg-zinc-50/70 transition-colors border-b border-zinc-100 ${rowIdx === 0 ? "border-t-2 border-zinc-200" : ""}`}
                            >
                              <td className="px-3 py-2.5 text-sm text-zinc-700 whitespace-nowrap border-r border-zinc-100">
                                <div className="flex items-center gap-2">
                                  {rowIdx === 0 ? (
                                    <button
                                      onClick={() => toggleProduct(product)}
                                      aria-label="Remover produto"
                                      className="print:hidden shrink-0 rounded p-0.5 text-red-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                                    >
                                      <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                      </svg>
                                    </button>
                                  ) : (
                                    <span className="print:hidden w-4 shrink-0" />
                                  )}
                                  {product.code && (
                                    <code className="font-mono text-xs text-zinc-400">{product.code}</code>
                                  )}
                                  {row.color ?? <span className="text-zinc-400 italic text-xs">sem cor</span>}
                                </div>
                              </td>
                              {allSizes.map((s) => (
                                <td key={s} className="px-3 py-2.5 text-center tabular-nums border-r border-zinc-100">
                                  {renderDataCell(s, row)}
                                </td>
                              ))}
                              <td className="px-5 py-2.5 text-center font-semibold text-zinc-800 tabular-nums">
                                {row.total}
                              </td>
                              {showPrice && (
                                <td className="px-4 py-2.5 text-center tabular-nums text-zinc-500 border-l border-zinc-200">
                                  {row.rowPrice != null
                                    ? fmtPrice(row.rowPrice)
                                    : <span className="text-zinc-300">—</span>}
                                </td>
                              )}
                            </tr>
                          ));
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-zinc-300 bg-zinc-100">
                        <td className="px-5 py-3 text-xs font-bold uppercase tracking-wider text-zinc-500 whitespace-nowrap">
                          Total
                        </td>
                        {allSizes.map((s) => (
                          <td key={s} className="px-3 py-3 text-center text-xs font-bold text-zinc-700 tabular-nums">
                            {globalTotals.bySize[s] ?? 0}
                          </td>
                        ))}
                        <td className="px-5 py-3 text-center text-sm font-black text-zinc-900 tabular-nums">
                          {globalTotals.grand}
                        </td>
                        {showPrice && (
                          <td className="px-4 py-3 text-center text-sm font-bold text-zinc-700 tabular-nums border-l border-zinc-300">
                            {fmtBRL(globalTotals.grandValor)}
                          </td>
                        )}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
