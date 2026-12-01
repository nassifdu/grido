"use client";

// TEMPORARY, unstyled: shows Bling's raw data for sale numbers so we can find how the
// payment method (Crediário) is exposed. Remove after the filter is built.

import { useState } from "react";
import { redirectIfUnauthorized } from "@/lib/reauth";

interface Call {
  path: string;
  status: number;
  ms: number;
  body: unknown;
}
interface Result {
  error?: string;
  sales: { numero: string; calls: Call[] }[];
  formas?: Call;
}

function Calls({ calls }: { calls: Call[] }) {
  return (
    <>
      {calls.map((c, i) => (
        <details key={i} open={c.status !== 200 || c.path.startsWith("/formas-pagamentos/")}>
          <summary>
            <code>
              {c.status} · {c.ms} ms · GET {c.path}
            </code>
          </summary>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(c.body, null, 2)}</pre>
        </details>
      ))}
    </>
  );
}

export default function DiagnosticoPage() {
  const [numeros, setNumeros] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch(`/api/duplicata/diagnostico?numeros=${encodeURIComponent(numeros)}`);
      if (redirectIfUnauthorized(res)) return;
      setResult(await res.json());
    } catch (err) {
      setResult({ error: String(err), sales: [] });
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(JSON.stringify(result, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <main style={{ padding: 16, fontFamily: "system-ui, sans-serif", maxWidth: 1000 }}>
      <p>
        <a href="/dashboard/duplicata">← Duplicata</a>
      </p>
      <h1>Diagnóstico — forma de pagamento</h1>
      <p>Página temporária. Informe de 1 a 3 números de venda (ex.: uma no crediário e uma que não é), separados por vírgula.</p>
      <form onSubmit={run}>
        <input value={numeros} onChange={(e) => setNumeros(e.target.value)} placeholder="7031, 7030" />{" "}
        <button type="submit" disabled={busy}>
          Buscar
        </button>{" "}
        {busy && <span>carregando… (alguns segundos)</span>}
      </form>

      {result && (
        <>
          <p>
            <button onClick={copy}>{copied ? "Copiado!" : "Copiar tudo (JSON)"}</button>
          </p>
          {result.error && <p>Erro: {result.error}</p>}
          {result.sales.map((s) => (
            <section key={s.numero}>
              <h2>Venda nº {s.numero}</h2>
              <Calls calls={s.calls} />
            </section>
          ))}
          {result.formas && (
            <section>
              <h2>Todas as formas de pagamento</h2>
              <Calls calls={[result.formas]} />
            </section>
          )}
        </>
      )}
    </main>
  );
}
