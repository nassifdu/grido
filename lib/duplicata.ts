import { blingFetch } from "./bling";

// ── public types ───────────────────────────────────────────────────────────────

export interface CustomerSummary {
  id: number;
  name: string;
  document: string | null; // formatted CPF/CNPJ
}

export interface OrderSummary {
  id: number;
  number: number | null;
  date: string | null; // YYYY-MM-DD
  total: number;
  customerName: string | null;
  // Bling situacao.valor 2 appears to be "Cancelado" (observed on re-issued orders).
  cancelled: boolean;
  // Paid with crediário? null when it couldn't be determined.
  crediario: boolean | null;
}

export interface Installment {
  index: number; // 1-based
  dueDate: string; // YYYY-MM-DD
  amount: number;
}

export interface Address {
  street: string;
  number: string;
  complement: string;
  district: string;
  zip: string; // formatted CEP
  city: string;
  state: string;
}

export interface Invoice {
  id: number;
  kind: "NF-e" | "NFC-e" | null;
  number: string | null; // null when it couldn't be read (see error)
  series: string | null;
  // "permission": the Bling app lacks the Notas Fiscais / NFC-e permission
  error: "permission" | "not_found" | "unavailable" | null;
}

export interface Duplicata {
  issuer: {
    name: string;
    cnpj: string | null;
    address: string | null; // STORE_ADDRESS env (Bling has no company address endpoint)
    phone: string | null; // STORE_PHONE env, optional
    stateRegistration: string | null; // STORE_IE env, optional
  };
  order: {
    id: number;
    number: number | null;
    date: string | null;
    total: number;
  };
  invoice: Invoice | null; // null: the pedido has no nota fiscal
  customer: {
    name: string;
    document: string | null;
    rg: string | null;
    address: Address | null;
  };
  // How the pedido was paid (names of the formas de pagamento on its parcelas).
  // crediario: null when it couldn't be determined.
  payment: { names: string[]; crediario: boolean | null };
  installments: Installment[];
  amount: number; // sum of installments (falls back to order total)
  amountInWords: string;
}

// ── Bling access ───────────────────────────────────────────────────────────────

async function blingJson<T>(blingUserId: string, path: string): Promise<T> {
  const res = await blingFetch(blingUserId, path);
  if (!res.ok) {
    // 401 keeps meaning "re-login"; anything else surfaces as an upstream error.
    const status = res.status === 401 ? 401 : res.status === 404 ? 404 : 502;
    throw Object.assign(new Error(`Bling ${path.split("?")[0]}: HTTP ${res.status}`), { status });
  }
  return (await res.json()) as T;
}

// ── formatting helpers ────────────────────────────────────────────────────────

/** Strips punctuation; returns null unless it's 11 (CPF) or 14 (CNPJ) digits. */
export function normalizeDocument(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 11 || digits.length === 14 ? digits : null;
}

export function formatDocument(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  return raw?.trim() || null;
}

function formatZip(raw: string | null | undefined): string {
  const d = (raw ?? "").replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : (raw ?? "").trim();
}

/**
 * Bling contact names sometimes carry an internal code in a trailing
 * parenthesis, e.g. "Elaine De Oliveira Pedroso (eo20240927163208)".
 * Only a no-space parenthetical with 6+ digits is dropped, so "Maria (Lu)" stays.
 */
export function cleanName(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s*\((?=[^)]*\d{6})[^)\s]{6,}\)\s*$/, "").trim();
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Bling rejects period filters longer than one year. */
function lastYearRange(): { dataInicial: string; dataFinal: string } {
  const end = new Date();
  const start = new Date(end);
  start.setFullYear(end.getFullYear() - 1);
  start.setDate(start.getDate() + 1);
  return { dataInicial: isoDate(start), dataFinal: isoDate(end) };
}

function validDate(s: unknown): string | null {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !s.startsWith("0000") ? s : null;
}

// ── amount in words (pt-BR) ────────────────────────────────────────────────────

const UNITS = [
  "zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove",
  "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete",
  "dezoito", "dezenove",
];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = [
  "", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos",
  "setecentos", "oitocentos", "novecentos",
];

/** 1..999 */
function hundredsInWords(n: number): string {
  if (n === 100) return "cem";
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (rest) {
    if (rest < 20) parts.push(UNITS[rest]);
    else {
      const t = Math.floor(rest / 10);
      const u = rest % 10;
      parts.push(u ? `${TENS[t]} e ${UNITS[u]}` : TENS[t]);
    }
  }
  return parts.join(" e ");
}

/** 0..999_999_999 */
function integerInWords(n: number): string {
  if (n === 0) return "zero";
  const groups: { value: number; text: string }[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const units = n % 1000;
  if (millions) {
    groups.push({
      value: millions,
      text: `${hundredsInWords(millions)} ${millions === 1 ? "milhão" : "milhões"}`,
    });
  }
  if (thousands) {
    groups.push({ value: thousands, text: thousands === 1 ? "mil" : `${hundredsInWords(thousands)} mil` });
  }
  if (units) groups.push({ value: units, text: hundredsInWords(units) });

  // The last group is joined with "e" when it's < 100 or a round hundred
  // ("mil e cinquenta", "mil e cem", but "mil duzentos e cinquenta").
  return groups
    .map((g, i) => {
      if (i === 0) return g.text;
      const isLast = i === groups.length - 1;
      const joinWithE = isLast && (g.value < 100 || g.value % 100 === 0);
      return (joinWithE ? " e " : " ") + g.text;
    })
    .join("");
}

export function amountInWords(value: number): string {
  const cents = Math.round(value * 100);
  const reais = Math.floor(cents / 100);
  const centavos = cents % 100;
  const parts: string[] = [];
  if (reais > 0) {
    const roundMillions = reais >= 1_000_000 && reais % 1_000_000 === 0;
    const unit = reais === 1 ? "real" : roundMillions ? "de reais" : "reais";
    parts.push(`${integerInWords(reais)} ${unit}`);
  }
  if (centavos > 0) {
    parts.push(`${integerInWords(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`);
  }
  return parts.length ? parts.join(" e ") : "zero reais";
}

// ── queries ────────────────────────────────────────────────────────────────────

interface RawContato {
  id: number;
  nome?: string;
  numeroDocumento?: string;
  rg?: string;
  endereco?: Record<"geral" | "cobranca", RawEndereco | undefined>;
}

interface RawEndereco {
  endereco?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cep?: string;
  municipio?: string;
  uf?: string;
}

interface RawPedido {
  id: number;
  numero?: number;
  data?: string;
  total?: number;
  situacao?: { id?: number; valor?: number };
  contato?: { id?: number; nome?: string; numeroDocumento?: string };
  notaFiscal?: { id?: number };
  parcelas?: { dataVencimento?: string; valor?: number; formaPagamento?: { id?: number } }[];
}

/** CPF/CNPJ (exact) or free text (name, fantasia, e-mail, code). */
export async function searchCustomers(blingUserId: string, query: string): Promise<CustomerSummary[]> {
  const doc = normalizeDocument(query);
  const filter = doc ? `numeroDocumento=${doc}` : `pesquisa=${encodeURIComponent(query.trim())}`;
  // criterio=1 (Todos): the default (3) only lists recently added contacts.
  const { data } = await blingJson<{ data?: RawContato[] }>(
    blingUserId,
    `/contatos?${filter}&criterio=1&limite=50`
  );
  return (data ?? []).map((c) => ({
    id: c.id,
    name: cleanName(c.nome) || "(sem nome)",
    document: formatDocument(c.numeroDocumento),
  }));
}

/** Today's date in the store's timezone (the server runs in UTC). */
export function todayInStoreTz(): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

const ORDERS_PAGE = 100;
const MAX_ORDER_PAGES = 5;

/** Sales orders matching `filter`, newest first (paginated, up to 500). */
async function fetchOrders(blingUserId: string, filter: string): Promise<OrderSummary[]> {
  const all: RawPedido[] = [];
  for (let page = 1; page <= MAX_ORDER_PAGES; page++) {
    const { data } = await blingJson<{ data?: RawPedido[] }>(
      blingUserId,
      `/pedidos/vendas?${filter}&limite=${ORDERS_PAGE}&pagina=${page}`
    );
    all.push(...(data ?? []));
    if ((data?.length ?? 0) < ORDERS_PAGE) break;
  }
  return all
    .map((p) => ({
      id: p.id,
      number: p.numero ?? null,
      date: validDate(p.data),
      total: p.total ?? 0,
      customerName: cleanName(p.contato?.nome) || null,
      cancelled: p.situacao?.valor === 2,
      crediario: null,
    }))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || (b.number ?? 0) - (a.number ?? 0));
}

// ── crediário vendas ───────────────────────────────────────────────────────────
//
// Bling's pedido list doesn't say how a sale was paid, but its contas a receber do
// (formaPagamento + origem = the sale) and can be filtered by forma de pagamento and
// customer. So one call (a few for big windows) finds every crediário sale of a day or a
// customer. The forma is the one named exactly "Crediário": the store also has "Dinheiro
// Crediário Loja", "Pix Crediario Dataway" etc., which are ways of *receiving*
// installments and must not match.

interface Forma {
  id: number;
  descricao?: string;
  situacao?: number;
}

function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

/** The active forma de pagamento named exactly "Crediário" (accents/case ignored). */
export function pickCrediarioForma(formas: Forma[]): Forma | null {
  return formas.find((f) => f.situacao !== 0 && normalizeText(f.descricao ?? "") === "crediario") ?? null;
}

const FORMA_TTL_MS = 10 * 60 * 1000;
let formasCache: { userId: string; at: number; list: Forma[] } | null = null;

async function getFormas(blingUserId: string): Promise<Forma[]> {
  const c = formasCache;
  if (c && c.userId === blingUserId && Date.now() - c.at < FORMA_TTL_MS) return c.list;
  const { data } = await blingJson<{ data?: Forma[] }>(blingUserId, `/formas-pagamentos?limite=100`);
  formasCache = { userId: blingUserId, at: Date.now(), list: data ?? [] };
  return formasCache.list;
}

interface RawConta {
  situacao?: number; // 1 aberto, 2 recebido, 3 parcial, 4 devolvido, 5 cancelado
  dataEmissao?: string;
  contato?: { nome?: string };
  origem?: { id?: number; tipoOrigem?: string; numero?: string; dataEmissao?: string; valor?: number };
}

const MAX_CONTAS_PAGES = 10;

/**
 * Crediário sales whose contas fall in `window` (a query-string fragment such as
 * "dataInicial=…&dataFinal=…&idContato=…"), keyed by pedido id. `failure` explains why
 * crediário couldn't be identified (forma missing, no Bling permission).
 */
async function crediarioSales(
  blingUserId: string,
  window: string
): Promise<{ sales: Map<number, OrderSummary> } | { failure: string }> {
  let formaId: number | null;
  try {
    formaId = pickCrediarioForma(await getFormas(blingUserId))?.id ?? null;
  } catch (err) {
    if ((err as { status?: number })?.status === 401) throw err;
    return { failure: "Não foi possível ler as formas de pagamento no Bling." };
  }
  if (formaId == null) return { failure: "Forma de pagamento “Crediário” não encontrada no Bling." };

  const contas: RawConta[] = [];
  try {
    for (let page = 1; page <= MAX_CONTAS_PAGES; page++) {
      const { data } = await blingJson<{ data?: RawConta[] }>(
        blingUserId,
        `/contas/receber?idFormaPagamento=${formaId}&tipoFiltroData=E&${window}&limite=100&pagina=${page}`
      );
      contas.push(...(data ?? []));
      if ((data?.length ?? 0) < 100) break;
    }
  } catch (err) {
    if ((err as { status?: number })?.status === 401) throw err;
    return { failure: "Não foi possível ler as contas a receber no Bling." };
  }

  // One entry per sale (a 12x sale has 12 contas). Cancelled contas (5) don't count.
  const sales = new Map<number, OrderSummary>();
  for (const c of contas) {
    const o = c.origem;
    if (!o?.id || o.tipoOrigem !== "venda" || c.situacao === 5 || sales.has(o.id)) continue;
    sales.set(o.id, {
      id: o.id,
      number: o.numero ? Number(o.numero) || null : null,
      date: validDate(o.dataEmissao) ?? validDate(c.dataEmissao),
      total: o.valor ?? 0,
      customerName: cleanName(c.contato?.nome) || null,
      cancelled: false,
      crediario: true,
    });
  }
  return { sales };
}

export interface OrdersListing {
  orders: OrderSummary[];
  // Set when crediário couldn't be identified; every sale is then listed untagged.
  note: string | null;
}

/**
 * Sales in a window. With `onlyCrediario` just the crediário ones; otherwise all of them,
 * each tagged crediário or not. `orderFilter` and `contasFilter` describe the same window
 * for the pedido and contas a receber endpoints.
 */
async function listWithCrediario(
  blingUserId: string,
  orderFilter: string,
  contasFilter: string,
  onlyCrediario: boolean
): Promise<OrdersListing> {
  const found = await crediarioSales(blingUserId, contasFilter);
  if ("sales" in found) {
    if (onlyCrediario) {
      const orders = [...found.sales.values()].sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
      return { orders, note: null };
    }
    const all = await fetchOrders(blingUserId, orderFilter);
    return { orders: all.map((o) => ({ ...o, crediario: found.sales.has(o.id) })), note: null };
  }
  const all = await fetchOrders(blingUserId, orderFilter);
  return { orders: all, note: onlyCrediario ? `${found.failure} Mostrando todas as vendas.` : found.failure };
}

/** Sales issued on `date` (YYYY-MM-DD), newest first. */
export function listOrdersOnDay(blingUserId: string, date: string, onlyCrediario: boolean) {
  const window = `dataInicial=${date}&dataFinal=${date}`;
  return listWithCrediario(blingUserId, window, window, onlyCrediario);
}

/** A customer's sales from the last 12 months, newest first. */
export function listCustomerOrders(blingUserId: string, customerId: number, onlyCrediario: boolean) {
  const { dataInicial, dataFinal } = lastYearRange();
  const window = `idContato=${customerId}&dataInicial=${dataInicial}&dataFinal=${dataFinal}`;
  return listWithCrediario(blingUserId, window, window, onlyCrediario);
}

/** The pedido(s) with this sale number (normally one), tagged from their own parcelas. */
export async function listOrdersByNumber(blingUserId: string, number: number): Promise<OrderSummary[]> {
  const orders = await fetchOrders(blingUserId, `numero=${number}`);
  for (const o of orders.slice(0, 5)) {
    try {
      const { data } = await blingJson<{ data: RawPedido }>(blingUserId, `/pedidos/vendas/${o.id}`);
      o.crediario = (await paymentInfo(blingUserId, data.parcelas)).crediario;
    } catch (err) {
      if ((err as { status?: number })?.status === 401) throw err;
    }
  }
  return orders;
}

/** How a pedido was paid, read from its parcelas. */
async function paymentInfo(
  blingUserId: string,
  parcelas: RawPedido["parcelas"]
): Promise<{ names: string[]; crediario: boolean | null }> {
  let formas: Forma[];
  try {
    formas = await getFormas(blingUserId);
  } catch (err) {
    if ((err as { status?: number })?.status === 401) throw err;
    return { names: [], crediario: null };
  }
  const byId = new Map(formas.map((f) => [f.id, f]));
  const ids = [...new Set((parcelas ?? []).map((p) => p.formaPagamento?.id).filter((x): x is number => !!x))];
  const names = ids.map((id) => byId.get(id)?.descricao?.trim() || `forma ${id}`);
  const crediarioId = pickCrediarioForma(formas)?.id;
  return { names, crediario: crediarioId == null || ids.length === 0 ? null : ids.includes(crediarioId) };
}

function pickAddress(c: RawContato): Address | null {
  // Billing address when filled in, otherwise the main one.
  const billing = c.endereco?.cobranca;
  const raw = billing?.endereco?.trim() ? billing : c.endereco?.geral;
  if (!raw?.endereco?.trim()) return null;
  return {
    street: raw.endereco.trim(),
    number: raw.numero?.trim() ?? "",
    complement: raw.complemento?.trim() ?? "",
    district: raw.bairro?.trim() ?? "",
    zip: formatZip(raw.cep),
    city: raw.municipio?.trim() ?? "",
    state: raw.uf?.trim() ?? "",
  };
}

/**
 * The pedido only carries the invoice id, which may be an NF-e or an NFC-e
 * (consumer receipt). Try NF-e first, then NFC-e. Never throws: the duplicata
 * still prints with a blank invoice box if the number can't be read.
 */
async function getInvoice(blingUserId: string, invoiceId: number): Promise<Invoice> {
  const base = { id: invoiceId, kind: null, number: null, series: null };
  let sawForbidden = false;
  for (const [kind, path] of [
    ["NF-e", `/nfe/${invoiceId}`],
    ["NFC-e", `/nfce/${invoiceId}`],
  ] as const) {
    let res: Response;
    try {
      res = await blingFetch(blingUserId, path);
    } catch (err) {
      if ((err as { status?: number })?.status === 401) throw err;
      return { ...base, error: "unavailable" }; // timeout / network: still print
    }
    if (res.ok) {
      const { data } = (await res.json()) as { data?: { numero?: string | number; serie?: string | number } };
      const number = data?.numero != null && String(data.numero).trim() ? String(data.numero).trim() : null;
      const series = data?.serie != null && String(data.serie).trim() ? String(data.serie).trim() : null;
      return { ...base, kind, number, series, error: number ? null : "unavailable" };
    }
    await res.body?.cancel();
    if (res.status === 401) throw Object.assign(new Error("Bling: unauthorized"), { status: 401 });
    if (res.status === 403) sawForbidden = true;
  }
  return { ...base, error: sawForbidden ? "permission" : "not_found" };
}

// The issuer block barely ever changes: one Bling call per 30 min instead of per print.
const COMPANY_TTL_MS = 30 * 60 * 1000;
const companyCache = new Map<string, { at: number; data: { nome?: string; cnpj?: string } }>();

async function getCompany(blingUserId: string): Promise<{ nome?: string; cnpj?: string }> {
  const hit = companyCache.get(blingUserId);
  if (hit && Date.now() - hit.at < COMPANY_TTL_MS) return hit.data;
  const { data } = await blingJson<{ data?: { nome?: string; cnpj?: string } }>(
    blingUserId,
    `/empresas/me/dados-basicos`
  );
  companyCache.set(blingUserId, { at: Date.now(), data: data ?? {} });
  return data ?? {};
}

export async function getDuplicata(blingUserId: string, orderId: number): Promise<Duplicata> {
  // Sequential on purpose: Bling allows 3 req/s per account.
  const { data: pedido } = await blingJson<{ data: RawPedido }>(blingUserId, `/pedidos/vendas/${orderId}`);
  const contatoId = pedido.contato?.id;
  const contato = contatoId
    ? (await blingJson<{ data: RawContato }>(blingUserId, `/contatos/${contatoId}`)).data
    : null;
  const empresa = await getCompany(blingUserId);
  const payment = await paymentInfo(blingUserId, pedido.parcelas);
  const invoiceId = pedido.notaFiscal?.id || null;
  const invoice = invoiceId ? await getInvoice(blingUserId, invoiceId) : null;

  const installments: Installment[] = (pedido.parcelas ?? []).map((p, i) => ({
    index: i + 1,
    dueDate: validDate(p.dataVencimento) ?? "",
    amount: p.valor ?? 0,
  }));
  const total = pedido.total ?? 0;
  const installmentsSum = Math.round(installments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
  const amount = installments.length ? installmentsSum : total;

  return {
    issuer: {
      name: empresa.nome?.trim() || "",
      cnpj: formatDocument(empresa.cnpj),
      address: process.env.STORE_ADDRESS?.trim() || null,
      phone: process.env.STORE_PHONE?.trim() || null,
      stateRegistration: process.env.STORE_IE?.trim() || null,
    },
    order: {
      id: pedido.id,
      number: pedido.numero ?? null,
      date: validDate(pedido.data),
      total,
    },
    invoice,
    payment,
    customer: {
      name: cleanName(contato?.nome ?? pedido.contato?.nome),
      document: formatDocument(contato?.numeroDocumento ?? pedido.contato?.numeroDocumento),
      rg: contato?.rg?.trim() || null,
      address: contato ? pickAddress(contato) : null,
    },
    installments,
    amount,
    amountInWords: amountInWords(amount),
  };
}
