import type { Duplicata, Installment } from "@/lib/duplicata";

// One A4 duplicata de venda mercantil with every parcela on the same sheet
// (Bling prints one sheet per parcela).

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function fmtBRL(v: number): string {
  return v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function Field({
  label,
  children,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`px-3 py-2 ${className}`}>
      <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-zinc-500">{label}</p>
      <div className="mt-0.5 text-sm text-zinc-900">{children}</div>
    </div>
  );
}

function InstallmentTable({ rows, total }: { rows: Installment[]; total: number }) {
  return (
    <table className="w-full text-sm tabular-nums">
      <thead>
        <tr className="text-[9px] uppercase tracking-[0.12em] text-zinc-500">
          <th className="py-1.5 pl-3 text-left font-semibold">Parcela</th>
          <th className="py-1.5 text-left font-semibold">Vencimento</th>
          <th className="py-1.5 pr-3 text-right font-semibold">Valor (R$)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.index} className="border-t border-zinc-200">
            <td className="py-1.5 pl-3 text-zinc-600">
              {p.index}/{total}
            </td>
            <td className="py-1.5 text-zinc-900">{fmtDate(p.dueDate)}</td>
            <td className="py-1.5 pr-3 text-right text-zinc-900">{fmtBRL(p.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function DuplicataSheet({ d }: { d: Duplicata }) {
  const { issuer, order, customer, installments, invoice } = d;
  const n = installments.length;
  // A single parcela needs no table: its due date joins the document fields.
  const single = n === 1 ? installments[0] : null;
  // Up to 6 parcelas in one column; beyond that split in two side by side.
  const half = n > 6 ? Math.ceil(n / 2) : n;
  const columns = n > 6 ? [installments.slice(0, half), installments.slice(half)] : [installments];
  const addr = customer.address;
  const issuerLine2 = [issuer.cnpj && `CNPJ ${issuer.cnpj}`, issuer.stateRegistration && `IE ${issuer.stateRegistration}`]
    .filter(Boolean)
    .join(" · ");
  const issuerLine1 = [issuer.address, issuer.phone && `Tel. ${issuer.phone}`].filter(Boolean).join(" · ");

  return (
    <article className="duplicata-sheet w-[190mm] bg-white text-zinc-900 print:w-full">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header className="flex items-start justify-between gap-6 border-b-2 border-zinc-900 pb-3">
        <div className="min-w-0">
          <p className="text-lg font-bold leading-tight tracking-tight">{issuer.name || "—"}</p>
          {issuerLine1 && <p className="mt-0.5 text-xs text-zinc-600">{issuerLine1}</p>}
          {issuerLine2 && <p className="text-xs text-zinc-600">{issuerLine2}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
            Duplicata de venda mercantil
          </p>
          <p className="text-2xl font-bold tabular-nums leading-tight">Nº {order.number ?? "—"}</p>
        </div>
      </header>

      {/* ── Document fields ────────────────────────────────────────────── */}
      <section
        className={`mt-4 grid ${single ? "grid-cols-5" : "grid-cols-4"} divide-x divide-zinc-300 rounded-md border border-zinc-300`}
      >
        <Field label="Emissão">{fmtDate(order.date)}</Field>
        <Field label="Nº da venda">{order.number ?? "—"}</Field>
        <Field label="Nº nota fiscal">
          {!invoice ? (
            "—"
          ) : invoice.number ? (
            <span className="tabular-nums">
              {invoice.number}
              {(invoice.kind || invoice.series) && (
                <span className="block text-[10px] leading-tight text-zinc-500">
                  {[invoice.kind, invoice.series && `série ${invoice.series}`].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
          ) : (
            // Has an invoice but its number couldn't be read: leave room to write it.
            "\u00a0"
          )}
        </Field>
        {single && <Field label="Vencimento">{fmtDate(single.dueDate)}</Field>}
        <Field label={single ? "Valor" : "Valor total"} className="bg-zinc-50">
          <span className="text-base font-bold tabular-nums">R$ {fmtBRL(d.amount)}</span>
        </Field>
      </section>

      {/* ── Sacado ─────────────────────────────────────────────────────── */}
      <section className="mt-3 rounded-md border border-zinc-300">
        <p className="border-b border-zinc-300 px-3 py-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
          Sacado
        </p>
        <div className="grid grid-cols-[1fr_auto_auto] divide-x divide-zinc-200">
          <Field label="Nome">
            <span className="font-semibold">{customer.name || "—"}</span>
          </Field>
          <Field label="CPF/CNPJ">
            <span className="tabular-nums">{customer.document ?? "—"}</span>
          </Field>
          <Field label="RG">
            <span className="tabular-nums">{customer.rg ?? "—"}</span>
          </Field>
        </div>
        <div className="grid grid-cols-[1fr_auto] divide-x divide-zinc-200 border-t border-zinc-200">
          <Field label="Endereço">
            {addr ? (
              <>
                {addr.street}
                {addr.number && `, ${addr.number}`}
                {addr.complement && ` — ${addr.complement}`}
                {addr.district && ` · ${addr.district}`}
              </>
            ) : (
              "—"
            )}
          </Field>
          <Field label="Cidade / CEP">
            {addr ? (
              <span className="whitespace-nowrap">
                {[addr.city, addr.state].filter(Boolean).join("/")}
                {addr.zip && ` · ${addr.zip}`}
              </span>
            ) : (
              "—"
            )}
          </Field>
        </div>
      </section>

      {/* ── Vencimentos (2+ parcelas; a single one sits in the fields above) ── */}
      {n === 0 && (
        <section className="mt-3 rounded-md border border-zinc-300 px-3 py-3 text-sm text-zinc-500">
          Pedido sem parcelas no Bling.
        </section>
      )}
      {n > 1 && (
        <section
          className={`mt-3 grid rounded-md border border-zinc-300 ${
            columns.length > 1 ? "grid-cols-2 divide-x divide-zinc-300" : "grid-cols-1"
          }`}
        >
          {columns.map((rows, i) => (
            <InstallmentTable key={i} rows={rows} total={n} />
          ))}
        </section>
      )}

      {/* ── Valor por extenso + aceite ─────────────────────────────────── */}
      <section className="mt-3 rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2">
        <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-zinc-500">Valor por extenso</p>
        <p className="mt-0.5 text-sm font-medium uppercase">({d.amountInWords})</p>
      </section>

      <p className="mt-4 text-xs leading-relaxed text-zinc-700">
        Reconheço(emos) a exatidão desta duplicata de venda mercantil, na importância acima, que
        pagarei(emos) a <span className="font-semibold text-zinc-900">{issuer.name || "—"}</span>, ou à
        sua ordem, na praça e vencimentos acima indicados.
      </p>

      <footer className="mt-12 grid grid-cols-[auto_1fr] items-end gap-16">
        <div className="text-center">
          <p className="text-sm text-zinc-500">______ / ______ / __________</p>
          <p className="mt-1 text-[10px] uppercase tracking-[0.12em] text-zinc-500">Data do aceite</p>
        </div>
        <div className="text-center">
          <div className="border-t border-zinc-900" />
          <p className="mt-1 text-[10px] uppercase tracking-[0.12em] text-zinc-500">Assinatura do sacado</p>
        </div>
      </footer>
    </article>
  );
}
