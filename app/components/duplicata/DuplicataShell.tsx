"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CustomerSummary, Duplicata, OrderSummary } from "@/lib/duplicata";
import { redirectIfUnauthorized } from "@/lib/reauth";
import DuplicataSheet from "./DuplicataSheet";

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

function OrderRow({ o, active, onOpen }: { o: OrderSummary; active: boolean; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className={`w-full rounded-lg px-2.5 py-2 text-left transition-colors ${
        active ? "bg-zinc-100" : "hover:bg-zinc-50"
      } ${o.cancelled ? "opacity-50" : ""}`}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate text-sm font-medium text-zinc-900">{o.customerName ?? "Sem cliente"}</span>
        <span className="shrink-0 text-sm tabular-nums text-zinc-700">{fmtBRL(o.total)}</span>
      </span>
      <span className="block text-xs tabular-nums text-zinc-500">
        Nº {o.number ?? "—"} · {fmtDate(o.date)}
        {o.cancelled && <span className="ml-2 font-medium text-red-400">cancelado</span>}
      </span>
    </button>
  );
}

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

export default function DuplicataShell() {
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Load<CustomerSummary[]>>({ status: "idle" });
  const [customer, setCustomer] = useState<CustomerSummary | null>(null);
  const [orders, setOrders] = useState<Load<OrderSummary[]>>({ status: "idle" });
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

  // Emptying the search box goes back to today's sales.
  function onQueryChange(value: string) {
    setQuery(value);
    if (value.trim()) return;
    seq.current.customers++;
    seq.current.orders++;
    seq.current.sale++;
    setCustomers({ status: "idle" });
    setCustomer(null);
    setOrders({ status: "idle" });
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

  async function pickCustomer(c: CustomerSummary) {
    const s = ++seq.current.orders;
    seq.current.duplicata++;
    setCustomer(c);
    setOrders({ status: "loading" });
    setOrderId(null);
    setDuplicata({ status: "idle" });
    try {
      const data = await getJson<{ orders: OrderSummary[] }>(`/api/duplicata/clientes/${c.id}/pedidos`);
      if (data && s === seq.current.orders) setOrders({ status: "ok", data: data.orders });
    } catch (err) {
      if (s === seq.current.orders) setOrders({ status: "error", message: (err as Error).message });
    }
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    const s = ++seq.current.customers;
    seq.current.orders++;
    seq.current.duplicata++;
    const saleSeq = ++seq.current.sale;
    setCustomers({ status: "idle" });
    setCustomer(null);
    setOrders({ status: "idle" });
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
      if (data.customers.length === 1) pickCustomer(data.customers[0]);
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
            <nav className="flex items-center gap-1 text-sm">
              <a href="/dashboard" className="rounded-md px-2.5 py-1.5 text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors">
                Dashboard
              </a>
              <a href="/dashboard/catalog" className="rounded-md px-2.5 py-1.5 text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors">
                Estoque
              </a>
              <a href="/dashboard/inconsistencies" className="rounded-md px-2.5 py-1.5 text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors">
                Inconsistências
              </a>
              <a href="/dashboard/sales" className="rounded-md px-2.5 py-1.5 text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors">
                Vendas
              </a>
              <span className="rounded-md px-2.5 py-1.5 font-medium text-zinc-900 bg-zinc-100">Duplicata</span>
            </nav>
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
        <aside className="print:hidden w-80 shrink-0 flex flex-col border-r border-zinc-200 bg-white overflow-hidden">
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
                <div className="px-4 pb-1">
                  <button
                    onClick={() => setOnlyCrediario((v) => !v)}
                    className="text-xs text-zinc-500 underline-offset-2 hover:text-zinc-800 hover:underline"
                  >
                    {onlyCrediario ? "Ver todas as vendas" : "Só crediário"}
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

            {customers.status === "ok" && customers.data.length > 1 && (
              <>
                <SectionTitle>Clientes: {customers.data.length}</SectionTitle>
                <ul className="px-2">
                  {customers.data.map((c) => (
                    <li key={c.id}>
                      <button
                        onClick={() => pickCustomer(c)}
                        className={`w-full rounded-lg px-2.5 py-2 text-left transition-colors ${
                          customer?.id === c.id ? "bg-zinc-100" : "hover:bg-zinc-50"
                        }`}
                      >
                        <p className="truncate text-sm font-medium text-zinc-900">{c.name}</p>
                        <p className="text-xs tabular-nums text-zinc-500">{c.document ?? "sem CPF/CNPJ"}</p>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {customer && (
              <>
                <SectionTitle>Pedidos dos últimos 12 meses</SectionTitle>
                {customers.status === "ok" && customers.data.length === 1 && (
                  <p className="px-4 pb-2 text-sm font-medium text-zinc-900">
                    {customer.name}
                    <span className="block text-xs font-normal tabular-nums text-zinc-500">{customer.document}</span>
                  </p>
                )}
                {orders.status === "loading" && (
                  <p className="flex items-center gap-2 px-4 py-2 text-sm text-zinc-500">
                    <Spinner className="h-4 w-4 text-zinc-400" /> Carregando pedidos…
                  </p>
                )}
                {orders.status === "error" && <p className="px-4 py-2 text-sm text-red-500">{orders.message}</p>}
                {orders.status === "ok" && orders.data.length === 0 && (
                  <p className="px-4 py-2 text-sm text-zinc-500">Nenhum pedido nos últimos 12 meses.</p>
                )}
                {orders.status === "ok" && orders.data.length > 0 && (
                  <ul className="px-2">
                    {orders.data.map((o) => (
                      <li key={o.id}>
                        <button
                          onClick={() => openOrder(o.id)}
                          className={`flex w-full items-baseline justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                            orderId === o.id ? "bg-zinc-100" : "hover:bg-zinc-50"
                          } ${o.cancelled ? "opacity-50" : ""}`}
                        >
                          <span className="min-w-0">
                            <span className="text-sm font-medium tabular-nums text-zinc-900">Nº {o.number ?? "—"}</span>
                            <span className="ml-2 text-xs tabular-nums text-zinc-500">{fmtDate(o.date)}</span>
                            {o.cancelled && <span className="ml-2 text-[11px] font-medium text-red-400">cancelado</span>}
                          </span>
                          <span className="shrink-0 text-sm tabular-nums text-zinc-700">{fmtBRL(o.total)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </aside>

        {/* ── Preview ─────────────────────────────────────────────────────── */}
        <main className="flex-1 overflow-auto print:overflow-visible">
          {duplicata.status === "idle" && (
            <div className="print:hidden flex h-full items-center justify-center p-8 text-center">
              <div>
                <p className="text-sm font-medium text-zinc-700">Duplicata em uma única folha</p>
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
                <button
                  onClick={() => window.print()}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 transition-colors"
                >
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z" />
                  </svg>
                  Imprimir
                </button>
              </div>
              <div className="rounded-sm bg-white p-[10mm] shadow-sm ring-1 ring-zinc-200 print:p-0 print:shadow-none print:ring-0">
                <DuplicataSheet d={d} />
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
