# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## TL;DR

**Grido** is a Next.js dashboard that connects to Bling ERP, caches product data in Supabase, and renders stock pivot tables (color × size grids). You can:
- Search products via Bling → display as pivot grid
- Sync Bling catalog to Supabase cache (SSE-streamed progress)
- Pin multiple pivot widgets simultaneously on the dashboard
- Auth is handled via Bling OAuth + encrypted token storage

## Language Standards

- **Backend** (API routes, lib utilities): English (e.g., `Catalog`, `searchProducts`, comments, variable names)
- **Frontend** (UI components, pages): Portuguese (e.g., `Estoque`, `Subtotal`, user-facing labels and strings)
- **Database**: Portuguese table/column names (e.g., `bling_produtos`, `bling_variacoes`, `id_produto_pai`)

Keep backend logic language-agnostic; internationalize UI strings as the product scales.

## Getting Started

**Requirements:** Node.js 20.9+ (required by Next.js 16)

1. **Set up environment:** Copy the required vars from the Env Vars section into `.env.local`
2. **Migrations:** Run these SQL migrations in your Supabase project (cloud or local CLI):
   - `supabase/migrations/001_bling_tokens.sql` — OAuth token storage table
   - `supabase/migrations/002_catalog_cache.sql` — Product and variation cache tables
   - `supabase/migrations/003_sync_metadata.sql` — Sync status tracking table
3. **Seed data:** `npx tsx scripts/seed-catalog.ts` (reads `data/produtos.json` and `data/variacoes.json`)
4. **Dev server:** `npm run dev` → http://localhost:3000

## Commands

```bash
npm run dev      # start dev server on localhost:3000
npm run build    # production build (also type-checks)
npm run start    # serve production build
```

No test runner or lint script configured.

## Project Structure

```
app/
  api/              # Next.js API routes (auth, catalog, sync)
  dashboard/        # Authenticated pages
  page.tsx          # Landing page
lib/
  bling.ts          # Bling API client (token mgmt, auto-refresh)
  catalog.ts        # Product search & pivot queries
  categories.ts     # Bling category paths (pure) and where they are stored
  category-sync.ts  # Category phase of the catalog sync
  crypto.ts         # AES token encryption
  session.ts        # JWT session verification (no library)
  supabase.ts       # Supabase client singleton
  transform.ts      # Bling data → flat format (cached 30s)
supabase/
  migrations/       # SQL: tokens table, catalog cache tables
data/
  produtos.json     # Local product snapshot (for seeding)
  variacoes.json    # Local variation snapshot
```

## Scripts

**Seed catalog data**

```bash
npx tsx scripts/seed-catalog.ts
```

Reads `data/produtos.json` and `data/variacoes.json` and upserts them into `bling_produtos` / `bling_variacoes`. The tables must exist first (run migration 002_catalog_cache.sql). Useful for populating test data without syncing from Bling.

## Debugging

**Check token refresh:** Look at `lib/bling.ts:blingFetch` — it auto-refreshes tokens <5 min from expiry. If seeing 401s, tokens likely expired; check Supabase `bling_tokens` table.

**Inspect Supabase data:** Query `bling_produtos` and `bling_variacoes` directly in Supabase dashboard. Cache results are in memory (30s TTL in `buildTransformed`).

**Catalog sync issues:** The `/api/catalog/sync` endpoint streams SSE progress and stores sync status server-side. Sync state is persisted in the `sync_metadata` table, so the UI recovers gracefully if the tab is backgrounded or the SSE stream closes. `SyncControl` (dashboard header) has fallback polling (every 2s) that detects when sync completes even if the stream is interrupted, and shows the last sync time. `SyncLastTime` (Estoque and Inconsistências headers) shows the last sync time / syncing state, refreshing every 60s. Variations phase fetches 5 parents in parallel per second; `blingFetch` retries Bling 429s with backoff. Only parents with a variation that is missing from `bling_variacoes` or renamed in Bling are fetched (stock always comes from the `/produtos` list). When those don't fit in one 300 s request, the route sends a `continue` event with the parent ids already attempted and `SyncControl` posts `{ continue: true, attempted }` to resume, under the same progress bar; only the last request sends `done`. Products no longer active in Bling are deleted from the cache after each sync. A second sync while one is running gets a 409 and the UI follows the running one.

**Auth flow:** Login hits `/api/auth/login` (PKCE setup) → Bling OAuth → `/api/auth/callback` (token exchange + session cookie). Session JWTs are issued/verified in `lib/session.ts` with `blingUserId` in the `sub` claim.

## Environment Variables

Required in `.env.local`:

| Variable | Purpose |
|---|---|
| `BLING_CLIENT_ID` | Bling OAuth app client ID |
| `BLING_CLIENT_SECRET` | Bling OAuth app client secret |
| `BLING_REDIRECT_URI` | OAuth callback URL (e.g. `http://localhost:3000/api/auth/callback`) |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server-only) |
| `SESSION_SECRET` | Secret for HMAC-signed session JWTs |
| `TOKEN_ENCRYPTION_KEY` | 64-char hex key used by `lib/crypto.ts` to AES-encrypt tokens at rest |
| `STORE_ADDRESS` | Store address printed on the Duplicata (Bling has no company-address endpoint) |
| `STORE_PHONE` | Optional: store phone on the Duplicata |
| `STORE_IE` | Optional: inscrição estadual on the Duplicata |

## Architecture

**Grido** is a Next.js App Router app that lets Bling ERP users analyse product stock as a pivot grid (cor × tamanho).

### Auth flow

1. `/api/auth/login` — generates PKCE verifier + challenge, redirects to Bling OAuth.
2. `/api/auth/callback` — exchanges code for tokens, persists them encrypted in Supabase (`bling_tokens` table), sets an HMAC-signed JWT cookie (`session`). The user id is the Bling company id from `/empresas/me/dados-basicos` (stable); the first `scope` value is only a fallback because it changes whenever the app's permissions change.
3. `lib/session.ts` — issues and verifies session JWTs (no library, pure Web Crypto). The `sub` claim is `blingUserId`.
4. All API routes call `getSession(request)` to extract `blingUserId`; unauthenticated requests get 401.

### Token storage

`lib/bling.ts` — `getBlingTokens` / `saveBlingTokens` / `refreshBlingTokens` manage Bling OAuth tokens in Supabase. Tokens are AES-encrypted at rest via `lib/crypto.ts`. `blingFetch` wraps all Bling API calls. Decrypted tokens are cached in memory for 60 s; on a 401 it re-reads the stored token (another instance may have refreshed) before refreshing itself. It auto-refreshes the access token when <5 min from expiry and purges tokens from DB when the refresh token is revoked (forcing re-login), unless another instance has meanwhile stored a newer one.

### Product data pipeline

Bling product data is stored in two Supabase tables:
- `bling_produtos` — one row per product (`id bigint`, `data jsonb`)
- `bling_variacoes` — one row per variation (`id bigint`, `id_produto_pai bigint`, `data jsonb`)

`lib/transform.ts` (`buildTransformed`) paginates both tables from Supabase (1 000 rows per page, always `.order("id")`: without it Postgres may repeat or skip rows across pages) and merges them into a flat `TransformedItem[]`. It selects only the needed fields as JSON paths (`nome:data->>nome`, …) rather than the whole `data` column, since `bling_variacoes` rows hold full Bling payloads. Pages after the first are fetched in parallel (the first returns the row count). Results are cached in memory: fresh for 30 s, then served stale while one shared background rebuild runs (up to 5 min old; older and the caller waits), so no search waits for a reload. Cached `bling_variacoes` rows are only refreshed when a variation is new or renamed, so they supply just the Cor/Tamanho name: situação, código, prices and stock come from the `bling_produtos` row, and a variation missing from it (inactive) is skipped. The normalization logic in `fixVariacaoNome` converts messy Bling variation strings into `Cor:X;Tamanho:Y` format.

The catalog sync (`/api/catalog/sync`, POST) streams SSE progress events while it fetches from Bling and writes to Supabase. The variations phase fetches 5 parents per batch with a 1 s pause between batches (Bling's limit is 3 req/s; `blingFetch` retries 429s). It only fetches parents whose variations are missing or renamed, and each request stops after 240 s (`ROUND_DEADLINE_MS`) and asks the client to continue. After the products are upserted, rows Bling no longer lists as active are deleted (skipped if that would remove more rows than Bling returned). 

**Categories:** Bling's product list doesn't say each product's category, so between products and variations `syncCategories` (`lib/category-sync.ts`) reads `/categorias/produtos` and lists `/produtos?idCategoria=…` for each one, storing the full path (root first) in `bling_produtos.data.gridoCategoria` (no extra table). Categories go shallowest first so the deepest one wins if Bling also returns subcategories' products. The products step carries the known category over; once every category was read, products not found in any lose it. It resumes across requests through `categories` in the `continue` event, and its failures only send a `warning` event (shown by `SyncControl`), never abort the sync. Needs the Bling permission Categorias de Produtos; without it, or before the first sync, the Estoque category dropdowns are hidden.

The `SyncControl` component reads the stream and renders a progress bar during the categories and variations phases.

`lib/catalog.ts` builds a search index once per `buildTransformed` refill (WeakMap on the items array) and exposes:
- `searchProducts(query, { limit, offset, color, size, category, minStock })` → `{ products, total, approximate }`. Accents, case and punctuation are ignored ("Levi's" = "levis"); every word must match the name/brand, the category names, the start of a code or of a letter/digit run inside one ("721" finds "LB721-0032", "lb 721" finds "LB721"), a color word, or a size exactly (short sizes among other words, and the Tamanho filter, never match inside a word; so "camiseta preta g" works), with Portuguese gender/plural folded ("pretas" → "Preto") and `SYNONYMS` for abbreviations (fem/feminina, masc/masculino, inf/infantil, levi/levis: add new ones there). If nothing matches and a word exists nowhere in the catalog, it is read as a typo of the closest words and `approximate` is true (the list says so). Ranking: exact code, code prefix, name prefix, all words in the name, then mixed matches. `minStock` (the Mínimo slider) is applied before the limit. The list loads 50 at a time as it is scrolled (`offset`); the Estoque "Tudo" button selects every match (`limit` up to 5000), listed or not, so the Total row covers the whole search; variations without a size go in a "—" column and variations sharing a cell are summed, so columns always add up to Total.
- `getCategories()` → flat list with `parentId` and product counts (descendants included), only categories that hold products.
- `getProductPivot(groupId)` / `getProductPivots(ids)` → `ProductPivot` (cor × tamanho grid for one product group); `parentCodigo` comes from the cache, no extra query.

Size ordering: numeric sizes sort numerically; letter sizes follow a hard-coded fashion sequence (RN → PP → P → M → G → GG …).

### Sync metadata & status

The `sync_metadata` table tracks the status of catalog syncs:
- `bling_user_id` — unique per user
- `status` — 'idle', 'syncing', 'done', or 'error'
- `last_sync_at` — timestamp of the most recent successful sync
- `sync_started_at` — timestamp when the current (or most recent) sync began
- `error_message` — human-readable error, if status is 'error'

`/api/catalog/sync/status` falls back to the newest `bling_produtos.synced_at` when the account has no `last_sync_at` (the catalog tables are shared, not per account). The `/api/catalog/sync/status` endpoint allows clients to poll sync state, enabling the UI to detect completion even if the SSE stream closes (e.g., tab backgrounded).

### API routes

| Route | Method | Purpose |
|---|---|---|
| `/api/auth/login` | GET | Initiate Bling OAuth (PKCE) |
| `/api/auth/callback` | GET | OAuth callback, set session cookie |
| `/api/auth/logout` | POST | Clear session cookie |
| `/api/catalog` | GET | Search products (`?q=&color=&size=&category=&min=&limit=&offset=`) → `{ products, total, approximate }` |
| `/api/catalog/categories` | GET | Category tree (flat, with `parentId` and counts) for the Estoque dropdowns |
| `/api/catalog/[parentId]` | GET | Pivot data for a product group |
| `/api/catalog/pivots` | GET | Pivots for up to 100 groups (`?ids=1,2,3`); used by the Estoque "Tudo" button |
| `/api/catalog/parent-codes` | POST | Resolve Bling parent `codigo` from Supabase cache by variation SKU or product name (used by Vendas Plana view) |
| `/api/catalog/sync` | POST | SSE stream: fetch Bling → upsert Supabase, update sync_metadata |
| `/api/catalog/sync/status` | GET | Fetch current sync status for the authenticated user |
| `/api/inconsistencies` | GET | SSE stream: catalog data-quality checks (`lib/inconsistencies.ts`) |
| `/api/duplicata/clientes` | GET | Search Bling contacts (`?q=` CPF/CNPJ or name) |
| `/api/duplicata/clientes/[id]/pedidos` | GET | A contact's sales, last 12 months: crediário only, or all tagged with `?filtro=todas` |
| `/api/duplicata/pedidos` | GET | A day's crediário sales (`?data=`, default today in America/Sao_Paulo; `&filtro=todas` for every sale, tagged) or a sale by number (`?numero=`) |
| `/api/duplicata/pedidos/[id]` | GET | Everything needed to print one order's Duplicata |

### Frontend

**Key components:**

| Component | Location | Role |
|---|---|---|
| `CatalogShell` | `app/components/catalog/CatalogShell.tsx` | Estoque page layout and navbar |
| `CatalogView` | `app/components/catalog/CatalogView.tsx` | Estoque sidebar, controls bar and table grid; owns view-mode/toggle state. Cascading category dropdowns (one per level) combine with the text search; the list loads more on scroll. Search is debounced 150 ms, answers are cached in the browser for 60 s, the server catalog is warmed on mount, and a product's pivot is prefetched on hover |
| `SyncLastTime` | `app/components/catalog/SyncLastTime.tsx` | Read-only last-sync / syncing badge |
| `SyncControl` | `app/components/dashboard/SyncControl.tsx` | Sync trigger: SSE progress with fallback polling, last-sync time |
| `PageNav` | `app/components/PageNav.tsx` | Top nav shared by Estoque, Inconsistências, Vendas and Duplicata: every tab shows its dashboard-card icon next to its name (the open one is highlighted) |
| `DashboardHeader` | `app/components/dashboard/DashboardHeader.tsx` | Dashboard navbar; account ID and `SyncControl` |
| `InconsistenciesShell` | `app/components/inconsistencies/InconsistenciesShell.tsx` | Inconsistências page: streams `/api/inconsistencies` and lists data-quality issues |
| `SalesShell` | `app/components/sales/SalesShell.tsx` | Vendas page: parses a Bling sales CSV client-side and renders a sold-units pivot table |
| `DuplicataShell` | `app/components/duplicata/DuplicataShell.tsx` | Duplicata page: cliente (CPF/nome) → pedido → preview + print |
| `DuplicataSheet` | `app/components/duplicata/DuplicataSheet.tsx` | The printable duplicata (all parcelas on one sheet, top half of an A4) |
| `CarneSheet` | `app/components/duplicata/CarneSheet.tsx` | The customer's carnê: one cut-out slip per parcela, no signature (its own page, top half of an A4) |

**Page structure:**
- `/dashboard` — cards linking to Estoque, Inconsistências, Vendas and Duplicata
- `/dashboard/catalog` → `CatalogShell` → `CatalogView` (Estoque)
- `/dashboard/inconsistencies` → `InconsistenciesShell`
- `/dashboard/sales` → `SalesShell` (Vendas; data comes from an uploaded CSV, not Supabase)
- `/dashboard/duplicata` → `DuplicataShell` (Duplicata; live Bling data, nothing cached)

**Duplicata:**
Bling prints one sheet per parcela; this page prints a single A4 duplicata de venda mercantil with every parcela of a pedido de venda. Data comes from `lib/duplicata.ts` (sequential Bling calls: pedido, contato, `/empresas/me/dados-basicos` (cached 30 min per account), and for invoiced pedidos `/nfe/{id}` then `/nfce/{id}` to get the invoice number). The parcela table is always used (a single parcela reads "Única" instead of 1/1); a single parcela is one column, 2–4 two columns, 5–9 three, more four (a compact table: short headers, 2-digit year). The sheet fits a half-A4 sheet printed directly (124.5 mm usable under the 12 mm margins; up to 20 parcelas even with a two-line address and amount in words), and so also the top half of an A4 cut in two: re-check by printing to a 210 × 148.5 mm page when changing its spacing. Below it the page shows the carnê (`CarneSheet`) as a second page: a cover line (customer, compra date, nº, total) and one dashed slip per parcela (parcela n de N, vencimento, valor, customer, "Pago em"), two columns up to 8 parcelas, three beyond; no CPF, address or signature. The carnê is exactly 122 mm tall: it fits the top half of an A4 (cut like the duplicata) and also a half-A4 sheet printed directly (124.5 mm usable under the 12 mm margins; any taller and the thank-you line prints on a second sheet): the slips stretch over at least four rows, and beyond 12 parcelas they drop the name/"Pago em" line so up to 18 still fit. Three buttons print "Carnê", "Duplicata" or "Carnê + Duplicata" (the accented one; also what Ctrl+P prints, the carnê starting a new page): `printMode` hides the other sheet with `print:hidden` and resets on `afterprint`. Customer names are stripped of trailing internal codes like "(eo2024…)". A name search expands every matching customer (up to 10) in the sidebar with their last 12 months of pedidos, loaded two customers at a time. The search box accepts a CPF/CNPJ, a name, or a sale number (up to 9 digits, optionally "#"/"nº"-prefixed; a single match opens directly). A single "Só crediário" switch (on by default) limits both today's list and the customer search to crediário; with it off every sale is listed and the ones not paid with crediário are tagged "não crediário" (list tags come from the contas a receber; the opened sale's banner is read from its own parcelas). The sidebar lists today's crediário vendas on open (crediário = the active forma de pagamento named exactly "Crediário", found through `/contas/receber?idFormaPagamento=…` whose `origem` is the sale; don't name-match loosely: "Dinheiro Crediário Loja" etc. are ways of receiving installments; if the forma isn't found or Bling denies access, all vendas are listed with a warning; needs the Bling permissions Formas de Pagamento and Contas a Receber) (until a customer search replaces them); clearing the search box brings them back. The amount is the sum of the parcelas (warns when it differs from the pedido total); `amountInWords` writes it out in pt-BR. Pedidos with `situacao.valor === 2` are shown as cancelled. Requires the Bling app permissions Clientes e Fornecedores, Pedidos de Venda and Visualizar dados básicos da empresa; Notas Fiscais and NFC-e for the invoice number (without them the box is left blank and the page warns).

**Estoque table styling:**
- Content-sized (`w-fit`) and centered horizontally via flex container
- Vertical grid lines on all data cells (`border-r border-zinc-100`)
- Horizontal grid lines on all data rows (`border-b border-zinc-100`)
- Rounded corners (`rounded-xl`) with `overflow-hidden` on the card
- Empty stock values ("0 un.") display in light red (`text-red-400`)
- Delete buttons ("×") display in light red (`text-red-400`) with hover states

**Subtotals toggle:**
The "Subtotais" toggle in the Estoque controls bar controls per-product subtotal row visibility:
- When **enabled** (default): each product group shows a "Subtotal" row before the next product
- When **disabled**: only the global "Total" row appears
- State (`showSubtotals`) lives in `CatalogView`

**Printing (Estoque & Vendas):**
Both views have an "Imprimir" button (calls `window.print()`); Ctrl+P works the same. Print behaviour is built from Tailwind `print:` variants plus a shared `@media print` block in `app/globals.css`:
- Navbar, sidebar, controls bar and per-row/per-cell action buttons are `print:hidden`
- A print-only title ("Grido — Estoque" / "Grido — Vendas") appears at the top
- Scroll containers drop `overflow`/fixed height in print so the full table flows across pages
- `thead` repeats on every page; rows never split across a page break
- Don't give `tfoot` `display: table-footer-group` — it makes Chromium emit a blank trailing page

When adding new UI chrome to either view, mark it `print:hidden`.

`lib/supabase.ts` uses a lazy singleton (`getSupabase()`) to avoid instantiating the client at build time.
