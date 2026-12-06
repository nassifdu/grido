"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CustomerSummary, Duplicata, OrderSummary } from "@/lib/duplicata";
import { redirectIfUnauthorized } from "@/lib/reauth";
import DuplicataSheet from "./DuplicataSheet";
import CarneSheet from "./CarneSheet";
import PageNav from "@/app/components/PageNav";

type Load<T> = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ok"; data: T };

async function getJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url);
  if (redirectIfUnauthorized(res)) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
  return json as T;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function fmtBRL(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// "7031", "#7031", "nº 7031": up to 9 digits is a sale number. 11/14 digits stay CPF/CNPJ.
function parseSaleNumber(q: string): number | null {
  const m = q.trim().match(/^(?:#|n[ºo°]?\.?\s*)?(\d{1,9})$/i);
  return m ? Number(m[1]) : null;
}

// With `showCustomer` (lists of several customers' sales) the name leads the row; inside a
// customer's own group the name is already the heading, so the row is one compact line.
function OrderRow({
  o,
  active,
  onOpen,
  showCustomer = true,
}: {
  o: OrderSummary;
  active: boolean;
  onOpen: () => void;
  showCustomer?: boolean;
}) {
  const base = `w-full rounded-lg ${showCustomer ? "px-2.5" : "px-2"} text-left transition-colors ${
    active ? "bg-zinc-100" : "hover:bg-zinc-50"
  } ${o.cancelled ? "opacity-50" : ""}`;

  // Sales not paid with crediário get a visible tag (they don't need a duplicata).
  const notCrediario = o.crediario === false && !o.cancelled;

  if (!showCustomer) {
    return (
      <button onClick={onOpen} className={`${base} py-1.5`}>
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-sm tabular-nums text-zinc-900">
            <span className="font-medium">Nº {o.number ?? "—"}</span>
            <span className="ml-1.5 text-xs text-zinc-500">{fmtDate(o.date)}</span>
            {o.cancelled && <span className="ml-1.5 text-[10px] font-medium text-red-400">cancelado</span>}
            {notCrediario && <span className="ml-1.5 text-[10px] font-medium text-amber-600">não crediário</span>}
          </span>
          <span className="shrink-0 text-sm tabular-nums text-zinc-700">{fmtBRL(o.total)}</span>
        </span>
      </button>
    );
  }

  return (
    <button onClick={onOpen} className={`${base} py-2`}>
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate text-sm font-medium text-zinc-900">{o.customerName ?? "Sem cliente"}</span>
        <span className="shrink-0 text-sm tabular-nums text-zinc-700">{fmtBRL(o.total)}</span>
      </span>
      <span className="block text-xs tabular-nums text-zinc-500">
        Nº {o.number ?? "—"} · {fmtDate(o.date)}
        {o.cancelled && <span className="ml-2 font-medium text-red-400">cancelado</span>}
        {notCrediario && <span className="ml-2 font-medium text-amber-600">não crediário</span>}
      </span>
    </button>
  );
}

// Customers whose pedidos are loaded automatically; a broader search asks to be refined.
const MAX_EXPANDED = 10;

function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="px-4 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{children}</p>;
}

type PrintMode = "carne" | "duplicata" | "both";

// The combined print keeps the accent; the single ones are light, like the Inconsistências chips.
function PrintButton({
  primary = false,
  onClick,
  children,
}: {
  primary?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 whitespace-nowrap text-sm font-medium transition-all duration-150 ${
        primary
          ? "rounded-lg bg-zinc-900 px-3.5 py-1.5 text-white hover:bg-zinc-700"
          : "rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-zinc-800 hover:border-zinc-300 hover:shadow-sm"
      }`}
    >
      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z" />
      </svg>
      {children}
    </button>
  );
}

export default function DuplicataShell() {
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Load<CustomerSummary[]>>({ status: "idle" });
  // Every matching customer is expanded; their pedidos load in the background, one group each.
  const [groups, setGroups] = useState<Record<number, Load<OrderSummary[]>>>({});
  const [groupNote, setGroupNote] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<number | null>(null);
  const [duplicata, setDuplicata] = useState<Load<Duplicata>>({ status: "idle" });
  // Each step ignores responses from a step the user already moved past.
  const seq = useRef({ customers: 0, orders: 0, duplicata: 0, sale: 0 });
  // Result of searching by sale number (replaces today's list like a customer search does).
  const [sale, setSale] = useState<(Load<OrderSummary[]> & { number?: number }) | { status: "idle" }>({ status: "idle" });
  // Today's sales, listed until a customer search replaces them.
  const [today, setToday] = useState<Load<{ orders: OrderSummary[]; note: string | null }>>({ status: "idle" });
  // Crediário sales only (the ones that need a duplicata), or every sale of the day.
  const [onlyCrediario, setOnlyCrediario] = useState(true);
  // What the next print includes; Ctrl+P prints both (the sheet as previewed).
  const [printMode, setPrintMode] = useState<PrintMode>("both");

  useEffect(() => {
    const reset = () => setPrintMode("both");
    window.addEventListener("afterprint", reset);
    return () => window.removeEventListener("afterprint", reset);
  }, []);

  function print(mode: PrintMode) {
    flushSync(() => setPrintMode(mode));
    window.print();
  }

  const loadToday = useCallback(async () => {
    setToday({ status: "loading" });
    try {
      const data = await getJson<{ orders: OrderSummary[]; note: string | null }>(
        `/api/duplicata/pedidos${onlyCrediario ? "" : "?filtro=todas"}`
      );
      if (data) setToday({ status: "ok", data: { orders: data.orders, note: data.note } });
    } catch (err) {
      setToday({ status: "error", message: (err as Error).message });
    }
  }, [onlyCrediario]);

  useEffect(() => {
    loadToday();
  }, [loadToday]);

  // Flipping "Só crediário" reloads the customers already expanded in the sidebar.
  useEffect(() => {
    if (customers.status !== "ok") return;
    loadGroups(customers.data.slice(0, MAX_EXPANDED), ++seq.current.orders);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyCrediario]);

  // Emptying the search box goes back to today's sales.
  function onQueryChange(value: string) {
    setQuery(value);
    if (value.trim()) return;
    seq.current.customers++;
    seq.current.orders++;
    seq.current.sale++;
    setCustomers({ status: "idle" });
    setGroups({});
    setGroupNote(null);
    setSale({ status: "idle" });
  }

  async function openOrder(id: number) {
    const s = ++seq.current.duplicata;
    setOrderId(id);
    setDuplicata({ status: "loading" });
    try {
      const data = await getJson<Duplicata>(`/api/duplicata/pedidos/${id}`);
      if (data && s === seq.current.duplicata) setDuplicata({ status: "ok", data });
    } catch (err) {
      if (s === seq.current.duplicata) setDuplicata({ status: "error", message: (err as Error).message });
    }
  }

  // Loads each customer's pedidos, two at a time (Bling allows 3 requests/s), filling their
  // groups in as they arrive. A new search bumps `token` and the old run stops writing.
  async function loadGroups(list: CustomerSummary[], token: number) {
    setGroups(Object.fromEntries(list.map((c) => [c.id, { status: "loading" } as Load<OrderSummary[]>])));
    setGroupNote(null);
    let next = 0;
    async function worker() {
      while (next < list.length) {
        const c = list[next++];
        let result: Load<OrderSummary[]> | null = null;
        try {
          const data = await getJson<{ orders: OrderSummary[]; note: string | null }>(
            `/api/duplicata/clientes/${c.id}/pedidos${onlyCrediario ? "" : "?filtro=todas"}`
          );
          if (data) {
            result = { status: "ok", data: data.orders };
            if (data.note && token === seq.current.orders) setGroupNote(data.note);
          }
        } catch (err) {
          result = { status: "error", message: (err as Error).message };
        }
        if (token !== seq.current.orders) return;
        if (result) setGroups((prev) => ({ ...prev, [c.id]: result }));
      }
    }
    await Promise.all([worker(), worker()]);
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    const s = ++seq.current.customers;
    seq.current.orders++;
    seq.current.duplicata++;
    const saleSeq = ++seq.current.sale;
    setCustomers({ status: "idle" });
    setGroups({});
    setGroupNote(null);
    setOrderId(null);
    setDuplicata({ status: "idle" });
    setSale({ status: "idle" });

    const number = parseSaleNumber(query);
    if (number != null) {
      setSale({ status: "loading", number });
      try {
        const data = await getJson<{ orders: OrderSummary[] }>(`/api/duplicata/pedidos?numero=${number}`);
        if (!data || saleSeq !== seq.current.sale) return;
        setSale({ status: "ok", number, data: data.orders });
        if (data.orders.length === 1) openOrder(data.orders[0].id);
      } catch (err) {
        if (saleSeq === seq.current.sale) setSale({ status: "error", number, message: (err as Error).message });
      }
      return;
    }

    setCustomers({ status: "loading" });
    try {
      const data = await getJson<{ customers: CustomerSummary[] }>(
        `/api/duplicata/clientes?q=${encodeURIComponent(query.trim())}`
      );
      if (!data || s !== seq.current.customers) return;
      setCustomers({ status: "ok", data: data.customers });
      loadGroups(data.customers.slice(0, MAX_EXPANDED), seq.current.orders);
    } catch (err) {
      if (s === seq.current.customers) setCustomers({ status: "error", message: (err as Error).message });
    }
  }

  const d = duplicata.status === "ok" ? duplicata.data : null;
  const mismatch = d && d.installments.length > 0 && Math.abs(d.amount - d.order.total) >= 0.01;

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-zinc-50 print:h-auto print:overflow-visible print:bg-white">
      <header className="print:hidden shrink-0 z-20 border-b border-zinc-200 bg-white/90 backdrop-blur px-6 py-3.5">
        <div className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-5 min-w-0">
            <span className="text-base font-bold tracking-tight text-zinc-900 shrink-0">Grido</span>
            <PageNav active="duplicata" />
          </div>
          <form action="/api/auth/logout" method="POST">
            <button type="submit" className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 transition-colors">
              Sair
            </button>
          </form>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden print:block print:overflow-visible">
        {/* ── Sidebar: cliente → pedido ─────────────────────────────────── */}
        <aside className="print:hidden w-[22rem] shrink-0 flex flex-col border-r border-zinc-200 bg-white overflow-hidden">
          <form onSubmit={search} className="border-b border-zinc-100 p-4">
            <label htmlFor="dup-q" className="text-xs font-medium text-zinc-600">
              Buscar venda ou cliente
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="dup-q"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="CPF, nome ou nº da venda"
                autoFocus
                className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-zinc-100 transition-all"
              />
              <button
                type="submit"
                disabled={customers.status === "loading"}
                className="rounded-lg bg-zinc-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 transition-colors"
              >
                Buscar
              </button>
            </div>
            <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-xs text-zinc-600">
              <input
                type="checkbox"
                checked={onlyCrediario}
                onChange={(e) => setOnlyCrediario(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
              />
              Só crediário
            </label>
          </form>

          <div className="flex-1 overflow-y-auto pb-4">
            {sale.status !== "idle" && (
              <>
                <SectionTitle>Venda nº {sale.number}</SectionTitle>
                {sale.status === "loading" && (
                  <p className="flex items-center gap-2 px-4 py-2 text-sm text-zinc-500">
                    <Spinner className="h-4 w-4 text-zinc-400" /> Buscando venda…
                  </p>
                )}
                {sale.status === "error" && <p className="px-4 py-2 text-sm text-red-500">{sale.message}</p>}
                {sale.status === "ok" && sale.data.length === 0 && (
                  <p className="px-4 py-2 text-sm text-zinc-500">Nenhuma venda com esse número.</p>
                )}
                {sale.status === "ok" && sale.data.length > 0 && (
                  <ul className="px-2">
                    {sale.data.map((o) => (
                      <li key={o.id}>
                        <OrderRow o={o} active={orderId === o.id} onOpen={() => openOrder(o.id)} />
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {customers.status === "idle" && sale.status === "idle" && (
              <>
                <div className="flex items-center justify-between pr-3">
                  <SectionTitle>
                    {onlyCrediario ? "Crediário hoje" : "Vendas de hoje"}
                    {today.status === "ok" ? `: ${today.data.orders.length}` : ""}
                  </SectionTitle>
                  <button
                    onClick={loadToday}
                    disabled={today.status === "loading"}
                    title="Atualizar"
                    aria-label="Atualizar vendas de hoje"
                    className="mt-2.5 rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 transition-colors"
                  >
                    <svg
                      className={`h-3.5 w-3.5 ${today.status === "loading" ? "animate-spin" : ""}`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h5M20 20v-5h-5M4 9a9 9 0 0 1 15-4.5L20 9M4 15l1 4.5A9 9 0 0 0 20 15" />
                    </svg>
                  </button>
                </div>
                {today.status === "loading" && (
                  <p className="flex items-center gap-2 px-4 py-2 text-sm text-zinc-500">
                    <Spinner className="h-4 w-4 text-zinc-400" /> Carregando vendas…
                  </p>
                )}
                {today.status === "ok" && today.data.note && (
                  <p className="mx-4 mb-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-700">{today.data.note}</p>
                )}
                {today.status === "error" && <p className="px-4 py-2 text-sm text-red-500">{today.message}</p>}
                {today.status === "ok" && today.data.orders.length === 0 && (
                  <p className="px-4 py-2 text-sm text-zinc-500">
                    {onlyCrediario ? "Nenhuma venda no crediário hoje." : "Nenhuma venda hoje ainda."}
                  </p>
                )}
                {today.status === "ok" && today.data.orders.length > 0 && (
                  <ul className="px-2">
                    {today.data.orders.map((o) => (
                      <li key={o.id}>
                        <OrderRow o={o} active={orderId === o.id} onOpen={() => openOrder(o.id)} />
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {customers.status === "loading" && (
              <p className="flex items-center gap-2 px-4 py-4 text-sm text-zinc-500">
                <Spinner className="h-4 w-4 text-zinc-400" /> Buscando clientes…
              </p>
            )}
            {customers.status === "error" && <p className="px-4 py-4 text-sm text-red-500">{customers.message}</p>}
            {customers.status === "ok" && customers.data.length === 0 && (
              <p className="px-4 py-4 text-sm text-zinc-500">Nenhum cliente encontrado.</p>
            )}

            {customers.status === "ok" && customers.data.length > 0 && (
              <>
                <SectionTitle>
                  {customers.data.length === 1 ? "Cliente" : `Clientes: ${customers.data.length}`}
                </SectionTitle>
                {groupNote && (
                  <p className="mx-4 mb-1 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-700">{groupNote}</p>
                )}
                {customers.data.length > MAX_EXPANDED && (
                  <p className="mx-4 mb-1 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-700">
                    Mostrando os primeiros {MAX_EXPANDED}. Refine a busca (nome completo ou CPF) para ver os outros.
                  </p>
                )}
                <div className="divide-y divide-zinc-100">
                  {customers.data.slice(0, MAX_EXPANDED).map((c) => {
                    const g = groups[c.id] ?? ({ status: "loading" } as Load<OrderSummary[]>);
                    return (
                      <section key={c.id} className="px-2 py-2.5">
                        <div className="flex items-start justify-between gap-2 px-2.5 pb-1">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-zinc-900">{c.name}</p>
                            <p className="text-xs tabular-nums text-zinc-500">{c.document ?? "sem CPF/CNPJ"}</p>
                          </div>
                          {g.status === "loading" && <Spinner className="mt-1 h-3.5 w-3.5 shrink-0 text-zinc-300" />}
                          {g.status === "ok" && g.data.length === 0 && (
                            <span className="mt-0.5 shrink-0 text-xs text-zinc-400">sem pedidos</span>
                          )}
                        </div>
                        {g.status === "error" && <p className="px-2.5 text-xs text-red-500">{g.message}</p>}
                        {g.status === "ok" && g.data.length > 0 && (
                          // Indent guide: the line ties the pedidos to the customer above.
                          <ul className="ml-3 border-l-2 border-zinc-100 pl-1">
                            {g.data.map((o) => (
                              <li key={o.id}>
                                <OrderRow
                                  o={o}
                                  active={orderId === o.id}
                                  onOpen={() => openOrder(o.id)}
                                  showCustomer={false}
                                />
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </aside>

        {/* ── Preview ─────────────────────────────────────────────────────── */}
        <main className="flex-1 overflow-auto print:overflow-visible">
          {duplicata.status === "idle" && (
            <div className="print:hidden flex h-full items-center justify-center p-8 text-center">
              <div>
                <p className="text-sm font-medium text-zinc-700">Carnê e duplicata em uma única folha</p>
                <p className="mt-1 text-sm text-zinc-500">Escolha uma venda de hoje ou busque pelo CPF, nome ou número da venda.</p>
              </div>
            </div>
          )}
          {duplicata.status === "loading" && (
            <p className="print:hidden flex h-full items-center justify-center gap-2 text-sm text-zinc-500">
              <Spinner className="h-4 w-4 text-zinc-400" /> Carregando pedido…
            </p>
          )}
          {duplicata.status === "error" && (
            <p className="print:hidden p-8 text-center text-sm text-red-500">{duplicata.message}</p>
          )}

          {d && (
            <div className="flex flex-col items-center gap-4 p-8 print:block print:p-0">
              <div className="print:hidden flex w-[190mm] items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  {d.payment.crediario === false && (
                    <p className="font-medium text-amber-700">
                      Esta venda não é crediário
                      {d.payment.names.length > 0 && ` (pagamento: ${d.payment.names.join(", ")})`}.
                    </p>
                  )}
                  {!d.issuer.address && (
                    <p className="text-amber-600">Endereço da loja não configurado (STORE_ADDRESS).</p>
                  )}
                  {mismatch && (
                    <p className="text-amber-600">
                      Soma das parcelas ({fmtBRL(d.amount)}) difere do total do pedido ({fmtBRL(d.order.total)}).
                    </p>
                  )}
                  {d.invoice?.error === "permission" && (
                    <p className="text-amber-600">
                      Sem permissão para ler a nota fiscal no Bling — ative “Notas Fiscais” e “NFC-e” no aplicativo.
                    </p>
                  )}
                  {d.invoice && d.invoice.error && d.invoice.error !== "permission" && (
                    <p className="text-amber-600">Não foi possível ler o número da nota fiscal no Bling.</p>
                  )}
                  {d.installments.length === 0 && (
                    <p className="text-amber-600">Este pedido não tem parcelas no Bling.</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <PrintButton onClick={() => print("carne")}>Imprimir Carnê</PrintButton>
                  <PrintButton onClick={() => print("duplicata")}>Imprimir Duplicata</PrintButton>
                  <PrintButton primary onClick={() => print("both")}>
                    Imprimir Carnê + Duplicata
                  </PrintButton>
                </div>
              </div>
              {/* One A4: duplicata on the top half, carnê on the bottom, cut along the line. */}
              <div className="rounded-sm bg-white p-[10mm] shadow-sm ring-1 ring-zinc-200 print:p-0 print:shadow-none print:ring-0">
                <div className={printMode === "carne" ? "print:hidden" : ""}>
                  <DuplicataSheet d={d} />
                </div>
                <div
                  className={`my-[5mm] flex items-center gap-2 text-zinc-400 ${printMode === "both" ? "" : "print:hidden"}`}
                  aria-hidden
                >
                  <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <circle cx="6" cy="6" r="3" />
                    <circle cx="6" cy="18" r="3" />
                    <path strokeLinecap="round" d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12" />
                  </svg>
                  <div className="flex-1 border-t border-dashed border-zinc-300" />
                </div>
                <div className={printMode === "duplicata" ? "print:hidden" : ""}>
                  <CarneSheet d={d} />
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
