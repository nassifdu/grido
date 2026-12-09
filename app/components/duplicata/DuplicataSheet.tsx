import type { Duplicata, Installment } from "@/lib/duplicata";

// A duplicata de venda mercantil with every parcela on one sheet (Bling prints one sheet
// per parcela). Sized to fit the top half of an A4 (so the paper can be cut in two) and
// also a half-A4 sheet fed into the printer: 148.5 mm minus the two 12 mm margins leaves
// 124.5 mm. With a long address and amount in words (both on two lines) it fits up to 20
// parcelas; re-check by printing to a 210 × 148.5 mm page when changing its spacing.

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
    <div className={`px-2.5 py-0.5 ${className}`}>
      <p className="text-[8px] font-semibold uppercase tracking-[0.12em] text-zinc-500">{label}</p>
      <div className="text-[13px] leading-tight text-zinc-900">{children}</div>
    </div>
  );
}

function InstallmentTable({ rows, total, compact }: { rows: Installment[]; total: number; compact: boolean }) {
  // compact (four columns): shorter headers, 2-digit year and tighter padding so a column
  // still fits a quarter of the sheet.
  const pl = compact ? "pl-1.5" : "pl-2.5";
  const pr = compact ? "pr-1.5" : "pr-2.5";
  return (
    <table className="w-full self-start text-[12px] tabular-nums">
      <thead>
        <tr className="text-[8px] uppercase tracking-[0.12em] text-zinc-500">
          <th className={`py-0.5 ${pl} text-left font-semibold`}>{compact ? "Parc." : "Parcela"}</th>
          <th className="py-0.5 text-left font-semibold">{compact ? "Venc." : "Vencimento"}</th>
          <th className={`py-0.5 ${pr} text-right font-semibold`}>{compact ? "R$" : "Valor (R$)"}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.index} className="border-t border-zinc-200">
            <td className={`py-px ${pl} pr-1 text-zinc-600`}>{total === 1 ? "Única" : `${p.index}/${total}`}</td>
            <td className="py-px text-zinc-900">{compact ? fmtDate(p.dueDate).replace(/\d\d(\d\d)$/, "$1") : fmtDate(p.dueDate)}</td>
            <td className={`py-px ${pr} text-right text-zinc-900`}>{fmtBRL(p.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Columns filled top to bottom: 1 parcela → one, 2–4 → two, 5–9 → three, more → four. */
function splitColumns(rows: Installment[]): Installment[][] {
  const n = rows.length;
  const cols = n > 9 ? 4 : n > 4 ? 3 : n > 1 ? 2 : 1;
  const per = Math.ceil(rows.length / cols);
  return Array.from({ length: cols }, (_, i) => rows.slice(i * per, (i + 1) * per));
}

export default function DuplicataSheet({ d }: { d: Duplicata }) {
  const { issuer, order, customer, installments, invoice } = d;
  const n = installments.length;
  const columns = splitColumns(installments);
  const addr = customer.address;
  const issuerLine2 = [issuer.cnpj && `CNPJ ${issuer.cnpj}`, issuer.stateRegistration && `IE ${issuer.stateRegistration}`]
    .filter(Boolean)
    .join(" · ");
  const issuerLine1 = [issuer.address, issuer.phone && `Tel. ${issuer.phone}`].filter(Boolean).join(" · ");

  return (
    <article className="duplicata-sheet w-[190mm] break-inside-avoid bg-white text-zinc-900 print:w-full">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <header className="flex items-start justify-between gap-6 border-b-2 border-zinc-900 pb-1.5">
        <div className="min-w-0">
          <p className="text-base font-bold leading-tight tracking-tight">{issuer.name || "—"}</p>
          {issuerLine1 && <p className="text-[11px] leading-snug text-zinc-600">{issuerLine1}</p>}
          {issuerLine2 && <p className="text-[11px] leading-snug text-zinc-600">{issuerLine2}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
            Duplicata de venda mercantil
          </p>
          <p className="text-xl font-bold tabular-nums leading-tight">Nº {order.number ?? "—"}</p>
        </div>
      </header>

      {/* ── Document fields ────────────────────────────────────────────── */}
      <section
        className="mt-1.5 grid grid-cols-4 divide-x divide-zinc-300 rounded-md border border-zinc-300"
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
                <span className="block text-[9px] leading-tight text-zinc-500">
                  {[invoice.kind, invoice.series && `série ${invoice.series}`].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
          ) : (
            // Has an invoice but its number couldn't be read: leave room to write it.
            " "
          )}
        </Field>
        <Field label="Valor total" className="bg-zinc-50">
          <span className="text-sm font-bold tabular-nums">R$ {fmtBRL(d.amount)}</span>
        </Field>
      </section>

      {/* ── Sacado ─────────────────────────────────────────────────────── */}
      <section className="mt-1.5 rounded-md border border-zinc-300">
        <div className="grid grid-cols-[1fr_auto_auto] divide-x divide-zinc-200">
          <Field label="Sacado">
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

      {/* ── Vencimentos ────────────────────────────────────────────────── */}
      {n === 0 && (
        <section className="mt-1.5 rounded-md border border-zinc-300 px-2.5 py-2 text-[13px] text-zinc-500">
          Pedido sem parcelas no Bling.
        </section>
      )}
      {n > 0 && (
        <section
          className={`mt-1.5 grid rounded-md border border-zinc-300 ${
            columns.length === 4
              ? "grid-cols-4 divide-x divide-zinc-300"
              : columns.length === 3
              ? "grid-cols-3 divide-x divide-zinc-300"
              : columns.length === 2
                ? "grid-cols-2 divide-x divide-zinc-300"
                : "grid-cols-1"
          }`}
        >
          {columns.map((rows, i) => (
            <InstallmentTable key={i} rows={rows} total={n} compact={columns.length === 4} />
          ))}
        </section>
      )}

      {/* ── Valor por extenso + aceite ─────────────────────────────────── */}
      <section className="mt-1.5 flex items-baseline gap-2.5 rounded-md border border-zinc-300 bg-zinc-50 px-2.5 py-1">
        <p className="shrink-0 text-[8px] font-semibold uppercase tracking-[0.12em] text-zinc-500">Valor por extenso</p>
        <p className="text-[12px] font-medium uppercase leading-tight">({d.amountInWords})</p>
      </section>

      <p className="mt-1.5 text-[11px] leading-snug text-zinc-700">
        Reconheço(emos) a exatidão desta duplicata de venda mercantil, na importância acima, que
        pagarei(emos) a <span className="font-semibold text-zinc-900">{issuer.name || "—"}</span>, ou à
        sua ordem, na praça e vencimentos acima indicados.
      </p>

      <footer className="mt-5 grid grid-cols-[auto_1fr] items-end gap-12">
        <div className="text-center">
          <p className="text-[13px] text-zinc-500">______ / ______ / __________</p>
          <p className="mt-0.5 text-[9px] uppercase tracking-[0.12em] text-zinc-500">Data do aceite</p>
        </div>
        <div className="text-center">
          <div className="border-t border-zinc-900" />
          <p className="mt-0.5 text-[9px] uppercase tracking-[0.12em] text-zinc-500">Assinatura do sacado</p>
        </div>
      </footer>
    </article>
  );
}
