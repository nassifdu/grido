import { blingFetch } from "./bling";

// Raw result of one Bling call, kept verbatim so the diagnostics page can show
// exactly what Bling returned while the Duplicata feature is being designed.
export interface BlingCall {
  path: string;
  status: number;
  ms: number;
  body: unknown;
}

export async function blingCall(blingUserId: string, path: string): Promise<BlingCall> {
  const started = Date.now();
  const res = await blingFetch(blingUserId, path);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // non-JSON body: keep the text
  }
  return { path, status: res.status, ms: Date.now() - started, body };
}

/** Strips punctuation; returns null unless it's 11 (CPF) or 14 (CNPJ) digits. */
export function normalizeDocument(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 11 || digits.length === 14 ? digits : null;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Bling rejects period filters longer than one year. */
export function lastYearRange(): { dataInicial: string; dataFinal: string } {
  const end = new Date();
  const start = new Date(end);
  start.setFullYear(end.getFullYear() - 1);
  start.setDate(start.getDate() + 1);
  return { dataInicial: isoDate(start), dataFinal: isoDate(end) };
}
