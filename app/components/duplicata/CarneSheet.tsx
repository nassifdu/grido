import type { Duplicata, Installment } from "@/lib/duplicata";

// The carnê the customer takes home: a short cover line and one cut-out slip per parcela.
// Friendlier and lighter than the duplicata: no CPF, address or signature, just what the
// customer needs to pay each parcela on time. Printed on its own page, 122 mm tall: it fits
// the top half of an A4 (so the paper can be cut in two) and also a half-A4 sheet fed into
// the printer (148.5 mm minus the two 12 mm margins leaves 124.5 mm; taller and the last
// line spills onto a second sheet). The slips stretch to fill it, at least four rows so a
// short carnê keeps normal-sized slips.

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function fmtBRL(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Up to 8 parcelas in two columns, more in three, so 12 still fit half a page. */
function columnsFor(n: number): number {
  return n > 8 ? 3 : 2;
}

function Slip({
  p,
  total,
  customerName,
  orderNumber,
  compact,
  dense,
}: {
  p: Installment;
  total: number;
  customerName: string;
  orderNumber: number | null;
  compact: boolean;
  dense: boolean; // more than 12 parcelas: no name / "pago em" line, so the slips still fit
}) {
  return (
    <div className="flex min-h-0 flex-col justify-between break-inside-avoid rounded-md border border-dashed border-zinc-400 px-2.5 py-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[11px] font-semibold tabular-nums text-zinc-900">
          {total === 1 ? "Parcela única" : `Parcela ${p.index} de ${total}`}
        </p>
        {orderNumber != null && (
          <p className="shrink-0 text-[9px] tabular-nums text-zinc-500">venda nº {orderNumber}</p>
        )}
      </div>
      <div className="flex items-end justify-between gap-2">
        <div>
          <p className="text-[8px] uppercase tracking-[0.12em] text-zinc-500">Vencimento</p>
          <p className={`${compact ? "text-[13px]" : "text-[15px]"} font-bold leading-tight tabular-nums`}>
            {fmtDate(p.dueDate)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[8px] uppercase tracking-[0.12em] text-zinc-500">Valor</p>
          <p className={`${compact ? "text-[13px]" : "text-[15px]"} font-bold leading-tight tabular-nums`}>
            {fmtBRL(p.amount)}
          </p>
        </div>
      </div>
      {!dense && (
        <div className="flex items-baseline justify-between gap-2 border-t border-zinc-200 pt-1 text-[9px] text-zinc-500">
          <span className="min-w-0 truncate">{customerName}</span>
          <span className="shrink-0 tabular-nums">Pago em ___/___/____</span>
        </div>
      )}
    </div>
  );
}

export default function CarneSheet({ d }: { d: Duplicata }) {
  const { issuer, order, customer, installments } = d;
  const n = installments.length;
  const cols = columnsFor(n);
  const rows = Math.max(4, Math.ceil(n / cols));
  const storeName = issuer.name || "—";
  const customerName = customer.name || "Cliente";
  const firstName = customer.name?.split(/\s+/)[0];
  const contact = [issuer.phone && `Tel. ${issuer.phone}`, issuer.address].filter(Boolean).join(" · ");

  return (
    <article className="carne-sheet flex h-[122mm] w-[190mm] flex-col break-inside-avoid bg-white text-zinc-900 print:w-full">
      <header className="flex items-end justify-between gap-6 border-b border-zinc-300 pb-1.5">
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-zinc-500">Carnê de pagamento</p>
          <p className="truncate text-base font-bold leading-tight tracking-tight">{customerName}</p>
        </div>
        <div className="shrink-0 text-right text-[11px] leading-snug text-zinc-600">
          <p>
            Compra de {fmtDate(order.date)}
            {order.number != null && ` · venda nº ${order.number}`}
          </p>
          <p>
            {n === 1 ? "Pagamento único" : `${n} parcelas`} · total{" "}
            <span className="font-semibold tabular-nums text-zinc-900">{fmtBRL(d.amount)}</span>
          </p>
        </div>
      </header>

      {n === 0 ? (
        <p className="mt-2 rounded-md border border-zinc-300 px-2.5 py-2 text-[13px] text-zinc-500">
          Pedido sem parcelas no Bling.
        </p>
      ) : (
        <div
          className={`mt-2 grid min-h-0 flex-1 gap-1.5 ${cols === 3 ? "grid-cols-3" : "grid-cols-2"}`}
          style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
        >
          {installments.map((p) => (
            <Slip
              key={p.index}
              p={p}
              total={n}
              customerName={customerName}
              orderNumber={order.number}
              compact={cols === 3}
              dense={rows > 4}
            />
          ))}
        </div>
      )}

      <p className="mt-auto pt-1.5 text-center text-[10px] leading-snug text-zinc-500">
        {firstName ? `${firstName}, obrigado` : "Obrigado"} pela preferência! Traga este carnê ao pagar cada parcela.
        {contact && <span className="block">{storeName} · {contact}</span>}
      </p>
    </article>
  );
}
