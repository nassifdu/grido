"use client";

// TEMPORARY, unstyled diagnostics page for the Duplicata feature: shows Bling's raw
// responses for a CPF lookup and a chosen pedido so we can design from real data.

import { useState } from "react";
import { redirectIfUnauthorized } from "@/lib/reauth";
import type { BlingCall } from "@/lib/duplicata";

type Result = { query?: string; idContato?: number | null; error?: string; calls: BlingCall[] };

interface ContatoResumo {
  id: number;
  nome?: string;
  numeroDocumento?: string;
  codigo?: string;
  situacao?: string;
}

function contatosFrom(calls: BlingCall[]): ContatoResumo[] {
  const search = calls.find((c) => c.path.startsWith("/contatos?"));
  return (search?.body as { data?: ContatoResumo[] })?.data ?? [];
}

interface PedidoResumo {
  id: number;
  numero?: number;
  data?: string;
  total?: number;
  situacao?: { id?: number; valor?: number };
}

function pedidosFrom(calls: BlingCall[]): PedidoResumo[] {
  return calls
    .filter((c) => c.path.startsWith("/pedidos/vendas?"))
    .flatMap((c) => (c.body as { data?: PedidoResumo[] })?.data ?? []);
}

function Calls({ calls }: { calls: BlingCall[] }) {
  return (
    <>
      {calls.map((c, i) => (
        <details key={i} open={c.status !== 200}>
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

async function getJson(url: string): Promise<Result | null> {
  const res = await fetch(url);
  if (redirectIfUnauthorized(res)) return null;
  try {
    return await res.json();
  } catch {
    return { error: `HTTP ${res.status} (resposta não é JSON)`, calls: [] };
  }
}

export default function DuplicataDiagnostics() {
  const [cpf, setCpf] = useState("");
  const [lookup, setLookup] = useState<Result | null>(null);
  const [pedido, setPedido] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setLookup(null);
    setPedido(null);
    try {
      setLookup(await getJson(`/api/duplicata/lookup?q=${encodeURIComponent(cpf)}`));
    } catch (err) {
      setLookup({ error: String(err), calls: [] });
    } finally {
      setBusy(false);
    }
  }

  // Several customers matched the name: load the chosen one's detail + pedidos,
  // keeping the original search call visible.
  async function pickContato(id: number) {
    setBusy(true);
    setPedido(null);
    try {
      const res = await getJson(`/api/duplicata/lookup?idContato=${id}`);
      if (res) {
        setLookup((prev) => ({
          ...res,
          query: prev?.query,
          calls: [...(prev?.calls.filter((c) => c.path.startsWith("/contatos?")) ?? []), ...res.calls],
        }));
      }
    } catch (err) {
      setLookup((prev) => ({ ...(prev ?? { calls: [] }), error: String(err) }));
    } finally {
      setBusy(false);
    }
  }

  async function openPedido(id: number) {
    setBusy(true);
    setPedido(null);
    try {
      setPedido(await getJson(`/api/duplicata/pedido/${id}`));
    } catch (err) {
      setPedido({ error: String(err), calls: [] });
    } finally {
      setBusy(false);
    }
  }

  async function copyAll() {
    await navigator.clipboard.writeText(JSON.stringify({ lookup, pedido }, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const pedidos = lookup ? pedidosFrom(lookup.calls) : [];
  const contatos = lookup ? contatosFrom(lookup.calls) : [];

  return (
    <main style={{ padding: 16, fontFamily: "system-ui, sans-serif", maxWidth: 1000 }}>
      <p>
        <a href="/dashboard">← Dashboard</a>
      </p>
      <h1>Duplicata — diagnóstico</h1>
      <p>Página temporária: mostra as respostas brutas do Bling.</p>

      <form onSubmit={search}>
        <label>
          Cliente (CPF/CNPJ ou nome):{" "}
          <input value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00 ou Maria Silva" />
        </label>{" "}
        <button type="submit" disabled={busy}>
          Buscar
        </button>{" "}
        {busy && <span>carregando…</span>}
      </form>

      {(lookup || pedido) && (
        <p>
          <button onClick={copyAll}>{copied ? "Copiado!" : "Copiar tudo (JSON)"}</button>
        </p>
      )}

      {lookup && (
        <section>
          <h2>Busca {lookup.query ? `(${lookup.query})` : ""}</h2>
          {lookup.error && <p>Erro: {lookup.error}</p>}

          {contatos.length > 1 && (
            <>
              <h3>Clientes encontrados: {contatos.length}</h3>
              <ul>
                {contatos.map((c) => (
                  <li key={c.id}>
                    <button onClick={() => pickContato(c.id)} disabled={busy}>
                      {lookup.idContato === c.id ? "Escolhido" : "Escolher"}
                    </button>{" "}
                    {c.nome ?? "?"} · doc {c.numeroDocumento || "—"} · cód {c.codigo || "—"} · situação{" "}
                    {c.situacao ?? "?"} · id {c.id}
                  </li>
                ))}
              </ul>
            </>
          )}
          {contatos.length === 0 && !lookup.idContato && !lookup.error && <p>Nenhum cliente encontrado.</p>}

          <h3>Pedidos de venda (últimos 12 meses): {pedidos.length}</h3>
          <ul>
            {pedidos.map((p) => (
              <li key={p.id}>
                <button onClick={() => openPedido(p.id)} disabled={busy}>
                  Abrir
                </button>{" "}
                nº {p.numero ?? "?"} · {p.data ?? "?"} · R$ {p.total ?? "?"} · situação{" "}
                {p.situacao?.id ?? "?"} · id {p.id}
              </li>
            ))}
          </ul>

          <h3>Chamadas ao Bling</h3>
          <Calls calls={lookup.calls} />
        </section>
      )}

      {pedido && (
        <section>
          <h2>Pedido</h2>
          {pedido.error && <p>Erro: {pedido.error}</p>}
          <Calls calls={pedido.calls} />
        </section>
      )}
    </main>
  );
}
