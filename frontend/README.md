# Aura Economics: frontend

Aura Economics is Team Aura's CS 451 capstone for our sponsor, Commerce Bank. It is a **read-only personal-finance dashboard**. Users link bank accounts (sandbox only), see their balances, spending, and investments, set budgets, and get plain-language AI insights and a financial plan. The target users are **not finance experts**, so plain language is a core part of the product, not an extra.

Three things to know before you start:

- **Read-only.** Aura Economics never moves money or places trades (BR-002; Charter §1.4 and C-04). Nothing in the UI should suggest that it does.
- **Fabricated data in mock mode** (BR-001). By default the app runs entirely in your browser against a mock backend with made-up data. You don't need a backend, API keys, or real bank data.
- **One contract with the backend.** The FastAPI backend is built separately. Everything the frontend needs from it is written down in [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md).

---

## Quick start

You need **Node 22.22 or newer**.

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. The app starts in **mock mode**.

### Demo login

| | |
| --- | --- |
| Email | `demo@auraeconomics.test` |
| Password | `DemoPassword2026` |

You can also click **"Use the demo account"** on the sign-in page, which fills the form in for you. (The button only appears in mock mode.)

The demo user, Jordan Rivera, is fully onboarded and has:

- **First Platypus Bank** (checking, savings, credit card) and **Houndstooth Bank** (investments) linked;
- about 180 days of transactions;
- budgets in all three states: on track, near the limit (95% or more), and over.

To see the new-user experience instead, create an account at `/register`. New users go through onboarding first and start with no linked accounts.

### Linking a bank in mock mode

"Link institution" opens a **simulated Plaid Sandbox** dialog that walks through the same steps as real Plaid Link. Sign in to the bank with Plaid's sandbox test credentials:

| Username | Password |
| --- | --- |
| `user_good` | `pass_good` |

Any other credentials fail, just like the real sandbox, which demonstrates the "linking failed" flow (UC-DASH-01 alt 3a). The demo user already has First Platypus and Houndstooth linked, so **Tartan Bank** is the one left to try.

Mock data is saved in your browser's `localStorage`, so it survives reloads. To start over, use **Settings → Demo controls → Reset demo data**.

---

## npm scripts

| Script | Runs | What it does |
| --- | --- | --- |
| `npm run dev` | `vite` | Dev server at http://localhost:5173 in **mock mode** |
| `npm run dev:http` | `vite --mode http` | Dev server that talks to the **real backend** (loads `.env.http`) |
| `npm run build:http` | `tsc -b && vite build --mode http` | Type-check, then build for the real backend into `dist/` (set `VITE_API_BASE_URL`) |
| `npm run build:demo` | `tsc -b && vite build --mode demo` | Type-check, then build a self-contained demo on the mock backend |
| `npm run build` | `tsc -b && vite build` | Same, with `VITE_API_MODE` taken from the environment. Fails if it isn't set, so a deploy can't silently ship the mock |
| `npm run typecheck` | `tsc -b` | Type-check only |
| `npm run lint` | `oxlint` | Lint |
| `npm test` | `vitest run` | Run every test once |
| `npm run test:watch` | `vitest` | Re-run tests as files change |
| `npm run coverage` | `vitest run --coverage` | Tests plus a coverage report in `coverage/` |
| `npm run preview` | `vite preview` | Serve the built `dist/` locally |
| `npm run check` | `typecheck` + `lint` + `test` | **Run this before you push** |

---

## Switching to the real backend

Which backend the app talks to is **configuration only** ([`src/api/config.ts`](src/api/config.ts)). No feature code changes.

| Variable | Values | Default |
| --- | --- | --- |
| `VITE_API_MODE` | `mock` or `http` | `mock` |
| `VITE_API_BASE_URL` | Backend base URL, including `/api/v1` | `http://localhost:8000/api/v1` (only used in `http` mode) |

You have three ways to set them:

1. **`npm run dev:http`** (the usual way). Vite's `http` mode loads [`.env.http`](.env.http), which sets `VITE_API_MODE=http`. The base URL keeps its default.
2. **A different backend URL:** create `.env.http.local` with just one line, `VITE_API_BASE_URL=http://your-host:8000/api/v1`, and run `npm run dev:http`. The file is git-ignored (`*.local`) and loaded **only** in http mode, so `npm run dev` and the tests are unaffected. Don't copy `.env.example` into it: that file sets `VITE_API_MODE=mock`, which would override `.env.http` and switch you back to mock mode. Restart the dev server after changing any env file.
3. **For a build**, set the variables on the command line:
   ```bash
   VITE_API_BASE_URL=https://api.example.com/api/v1 npm run build:http
   ```
   For a self-contained demo on the mock backend, run `npm run build:demo`. A plain `npm run build` without
   `VITE_API_MODE` stops with an error rather than guessing.

> **Don't put `VITE_API_MODE=http` in `.env.local`.** Vite loads `.env.local` in **every** mode, including the `test` mode that `npm test` and `npm run check` use. The tests would then run in http mode, and the ones that need mock-only UI (the demo login, sandbox linking, Demo controls) would fail. If you already have one, remove that line before running tests.

What changes in http mode:

- The "Demo data" badge, the demo-account shortcut, and Settings → Demo controls are hidden.
- "Link institution" opens the real Plaid Link ([`src/features/accounts/link/PlaidLinkDialog.tsx`](src/features/accounts/link/PlaidLinkDialog.tsx)). The backend needs Plaid sandbox keys in `backend/.env`; without them linking shows "We couldn’t start a secure connection". Use Plaid's sandbox login `user_good` / `pass_good`.
- The backend must allow CORS from `http://localhost:5173` with credentials, use an httpOnly session cookie, check the `X-Requested-With` header, and use the standard error envelope. See [API contract §1](docs/API_CONTRACT.md#1-conventions).

**The real backend lives in [`../backend/`](../backend/).** It implements every endpoint in the contract, including real Plaid linking (sandbox) and the AI features. Start it with `uvicorn app.main:app --reload` (see [backend/README.md](../backend/README.md)), then run `npm run dev:http`. Without Plaid keys, linking shows its error state. Without an Anthropic key, the plan and assistant return `503 llm_unavailable`. The live contract test (`src/api/contract.live.test.ts`, [contract §7](docs/API_CONTRACT.md#7-verifying-a-backend-against-this-contract)) checks the backend against this frontend's schemas.

---

## Architecture

```
  Pages and components              src/features/*, src/components/*
          │   use React Query hooks only: useSummary(), useBudgets(), useCreateBudget(), …
          ▼
  Feature hooks                     src/api/<resource>.ts  (+ cache keys in keys.ts)
          │   call request(path, { method, body, schema })
          ▼
  HTTP client + contract            src/api/http.ts   ← the ONLY place that calls fetch
                                    src/api/schemas.ts ← zod schemas = the API contract
          │   cookie session, X-Requested-With header, error envelope → ApiError,
          │   every 2xx body validated against the schema (drift → "contract_mismatch")
          ▼
      VITE_API_MODE=mock                          VITE_API_MODE=http
  ┌──────────────────────────────┐          ┌───────────────────────────────┐
  │ MSW mock backend (in browser) │          │ FastAPI backend (../backend)  │
  │ src/api/mock/handlers.ts      │          │ VITE_API_BASE_URL (/api/v1)   │
  │ fabricated data in            │          │ talks to Plaid and the LLM    │
  │ localStorage                  │          │ server-side                   │
  └──────────────────────────────┘          └───────────────────────────────┘
```

Why this keeps the frontend modular:

- **Pages never call `fetch`.** They only use hooks from `src/api/*.ts`. Swapping the mock for FastAPI is a config change, and no page knows the difference.
- **One source of truth for data shapes.** TypeScript types are inferred from the zod schemas in `schemas.ts`, and the same schemas validate responses at runtime. If the backend drifts from the contract, it fails loudly with `contract_mismatch` instead of quietly breaking the UI.
- **The mock is an executable spec.** `src/api/mock/handlers.ts` implements the whole contract (status codes and error codes included). The backend team can run the app against it to see exactly how each endpoint should behave, and our tests run against it too.
- **The mock backend starts only in mock mode.** `main.tsx` loads the MSW worker and request handlers with a dynamic import, only when `VITE_API_MODE=mock`. A few mock modules are still imported directly by app code: the demo login and sandbox constants (`LoginPage`, `SandboxLinkDialog`) and the Demo controls (`mock/db` and `mock/faults`). The UI hides them in http mode, but they may still be in an http-mode build.
- **Caching rules live in one place.** Cache keys are in `src/api/keys.ts`, and each API module decides what to refetch after a change. Pages don't manage cache invalidation.
- **Seams for future integrations.** For example, `useLinkLauncher` hides whether "Link institution" opens the simulated sandbox or real Plaid Link, so pages won't change when Plaid is wired in.

---

## Folder structure

```
frontend/
├── docs/API_CONTRACT.md      The API contract for the backend team
├── public/                   Static files; mockServiceWorker.js is generated by MSW (don't edit)
├── .env.example              Lists the env variables (see "Switching to the real backend")
├── .env.http                 Loaded by `npm run dev:http`
└── src/
    ├── main.tsx              Boot: starts the mock backend in mock mode, then renders the app
    ├── App.tsx               Router setup
    ├── app/                  App shell and routing
    │   ├── routes.tsx        Route table (lazy-loaded pages behind auth/onboarding guards)
    │   ├── guards/           RequireAuth, RequireOnboarding, PublicOnly
    │   ├── layout/           AppShell (sidebar, top bar, "Ask AI"), AuthLayout, nav.ts, assistantContext
    │   ├── Providers.tsx     Theme, React Query, tooltips
    │   └── queryClient.ts    Retry rules; any 401 signs the user out
    ├── api/                  Everything that talks to the backend
    │   ├── schemas.ts        zod schemas and types: THE contract
    │   ├── http.ts           request(), ApiError, errorMessage()
    │   ├── config.ts         mock vs http mode, base URL
    │   ├── keys.ts           React Query cache keys
    │   ├── auth.ts, profile.ts, accounts.ts, transactions.ts,
    │   │   summary.ts, budgets.ts, insights.ts, assistant.ts   One module per resource
    │   └── mock/             MSW mock backend: handlers, in-browser db, data generator,
    │                         aggregation (compute.ts), stand-in LLM (llm.ts), faults.ts
    ├── components/           Shared building blocks
    │   ├── ui/               Button, Card, Field/Input/Select, Alert, Badge, Dialog, Meter,
    │   │                     PageHeader, Switch, Tooltip, Feedback (Spinner, EmptyState, …)
    │   ├── charts/           ChartCard, BarList, TrendChart, CashflowChart, AllocationBar
    │   └── Money, Term, AiDisclaimer, LastUpdated, StatTile, QueryState, category
    ├── features/             One folder per page or area
    │   ├── auth/  onboarding/  dashboard/  accounts/  transactions/
    │   └── budgets/  insights/  assistant/  profile/  settings/
    ├── lib/                  format.ts, constants.ts, glossary.ts, theme, cn, safeNext
    ├── styles/index.css      Design tokens (light and dark)
    └── test/                 setup.ts (MSW server, per-test reset) and utils.tsx (render helpers)
```

Imports use the `@/` alias for `src/` (for example `import { Money } from '@/components/Money'`).

---

## Demo controls

In mock mode, **Settings → Demo controls** lets you simulate failures live, which is useful for demos and for checking the error flows the SRS requires:

| Switch | What happens | Flow it demonstrates |
| --- | --- | --- |
| **Simulate AI outage** | Generating a plan and sending an assistant message fail with `503 llm_unavailable`. Budget tips are left out. Nothing is lost. | UC-LLM-01 alt 3a: "AI assistant is temporarily unavailable", with chat history kept |
| **Simulate bank connection outage** | Linking and refreshing fail with `503 aggregator_unavailable`. A failed refresh marks accounts as stale, and screens keep showing the last successful data with its time. | UC-DASH-01 alt 4a, NFR-REL-001: last-known-good data with "last updated" |
| **Simulate slow network** | Every mock request takes an extra 2–3.5 seconds. | Loading states; NFR-PERF-001 |
| **Reset demo data** | Erases everything created in this browser, restores the original demo account, turns off all simulated outages, and signs you out. | (Demo housekeeping) |

The switches are saved in `localStorage` under `aura-economics.mock-faults`, and the mock database under `aura-economics.mock-db.v1`. In tests, call `setFaults({ llmUnavailable: true })` from `@/api/mock/faults` instead of clicking the switches.

---

## Testing

We use **Vitest + Testing Library + user-event**, with the **MSW mock backend** running in Node. Tests use the same handlers as the browser, so they exercise the real API code end to end.

```bash
npm test                                # everything
npm run test:watch                      # watch mode
npx vitest run src/features/budgets     # one folder
npm run coverage                        # with coverage
```

How the test setup works ([`src/test/setup.ts`](src/test/setup.ts)):

- **Before each test**, `localStorage` is cleared, simulated faults are turned off, and the mock database is re-seeded. Every test starts from the same demo data, so tests can't affect each other.
- A request to an endpoint without a mock handler **fails the test** (`onUnhandledRequest: 'error'`).
- Mock latency is skipped in tests, and React Query retries are off, so tests are fast and deterministic.
- Tests expect **mock mode**. A `VITE_API_MODE=http` line in `.env.local` would apply to them too (see [Switching to the real backend](#switching-to-the-real-backend)).

Helpers in [`src/test/utils.tsx`](src/test/utils.tsx):

| Helper | Use it to |
| --- | --- |
| `renderApp(path)` | Render the whole app (real routes and guards) at a URL. Returns `{ user, router, queryClient, … }`. |
| `renderWithProviders(ui, { path, url })` | Render one component with providers and a router. |
| `signInAsDemo()` | Start a session as the seeded demo user. |
| `signInAsNewUser()` | Register a brand-new user (not onboarded, no accounts). |

Testing tips:

- Prefer accessible queries (`getByRole`, `getByLabelText`, `getByText`). Wait with `findBy*` or `waitFor`, never with sleeps.
- To test an outage, call `setFaults(...)`. To force one specific response, use `server.use(http.get('*/api/v1/...', ...))` with `server` from `@/api/mock/node`; overrides reset after each test.
- For an onboarded user with no accounts: `await signInAsNewUser()`, then `await profileApi.update({ onboardingComplete: true, riskTolerance: 'moderate', goals: ['emergency_fund'] })`.
- Good examples: [`src/app/app.test.tsx`](src/app/app.test.tsx) (routing and auth) and [`src/api/mock/handlers.test.ts`](src/api/mock/handlers.test.ts) (contract behaviors).

---

## Conventions for teammates

### Styling: design tokens only

Use the semantic utilities defined in [`src/styles/index.css`](src/styles/index.css). Light and dark mode then work automatically:

| Purpose | Utilities |
| --- | --- |
| Backgrounds | `bg-canvas`, `bg-surface`, `bg-surface-2`, `bg-surface-3` |
| Text | `text-ink`, `text-ink-2`, `text-ink-3` |
| Borders | `border-line`, `border-line-strong` (dividers, secondary buttons); `border-control-border` for form-control and option-card outlines (≥3:1 against every surface) |
| Brand | `bg-accent`, `text-accent`, `bg-accent-soft`, `text-on-accent`, `hover:bg-accent-hover` |
| Status | `text-good` / `text-warn` / `text-bad` / `text-info`, with `bg-good-soft`, `bg-warn-soft`, `bg-bad-soft`, `bg-info-soft` |
| Charts and meters | `bg-series-1` … `bg-series-5`, `bg-status-*` |

**Never** use raw hex colors or Tailwind palette colors (`text-gray-500`, `bg-blue-600`, …). Keep text readable (14–16px), keep things aligned, and leave generous whitespace.

### Accessibility (WCAG 2.1 AA; NFR-ACC-001, NFR-UI-001/002)

- **Every route sets a title.** Each route in [`src/app/routes.tsx`](src/app/routes.tsx) has `handle: { title }`, and `RootLayout` puts it in `document.title` as "<Title> · Aura Economics".
  - On client-side route changes (not the first load), new history entries scroll to the top, and focus moves to the page h1 (PageHeader's h1 is `tabIndex={-1}`) or to `#main`.
  - Pages that move focus themselves on arrival keep that focus.
  - New routes must add a title.
- **Charts** render with Recharts `accessibilityLayer={false}`. ChartCard's Table view toggle is the accessible alternative; it is named with the chart's title, e.g. "Table view Net worth over time". Axis text uses `ink-3`; `--chart-muted` is for non-text marks only.
- **Dialogs return focus** to whatever opened them (`src/lib/useReturnFocus.ts`), even when they were opened from a plain button.

- Exactly **one `h1` per page**, through `<PageHeader />`, with headings in logical order.
- Every control has a **visible label**. Use `<Field />`, which wires up the label, hint, and error for you.
- **Icon-only buttons** get an `aria-label`. **Decorative icons** get `aria-hidden`.
- **Never show status by color alone.** Pair the color with an icon and words.
- Errors are announced. Everything works by keyboard, with a visible focus ring.
- Modals use `<Dialog />`. Destructive confirmations use Radix `AlertDialog` (from `radix-ui`).
- Tables use `<th scope>`. Async results get polite live regions where it matters.
- Layouts work from **360px wide** up, with no horizontal page scroll. Wide tables go inside `overflow-x-auto` or switch to a stacked list on small screens.

### Plain language

- Wrap financial jargon in `<Term term="net worth">net worth</Term>`. It shows a short, keyboard-accessible definition. Valid terms are the keys in [`src/lib/glossary.ts`](src/lib/glossary.ts); add a new one there (in one or two simple sentences) if you need it. The trigger is named by its visible text, so don't add an `aria-label`. That way, table headers and legends that contain a `<Term>` keep clean names.
- Every AI output shows `<AiBadge />` and/or `<AiDisclaimer />` (Scope FR14). When the API response includes a `disclaimer`, pass it to `<AiDisclaimer text={…} />`.
- The app is read-only. Never write copy that suggests it moves money; `READ_ONLY_NOTICE` in `lib/constants.ts` is the standard wording.

### Money, dates, and data

- **Money is integer cents everywhere.** Display it with `<Money cents={…} />` (use `tone="signed"` for in/out flows) or `formatMoney`. Convert what the user types with `dollarsToCents`.
- **Dates** go through `src/lib/format.ts` (`formatDate`, `formatDateTime`, `formatMonth`, `formatRelative`, `parseDateOnly`).
- **Data** only comes from the hooks in `src/api/*.ts`. Every query needs loading, error, and empty states; `<QueryState>` handles the first two. Keep the previous data on screen while refetching.
- **Mutations** show pending state (`<Button loading>`) and errors (`<Alert tone="bad">{errorMessage(err)}</Alert>`).
- **Charts** only come from `src/components/charts`, each inside a `<ChartCard>` with a table twin. Filters (such as a date range) go in one row **above** the charts they control, never inside a chart card.

### Code style

TypeScript strict mode, with no `any`, no enums, namespaces, or parameter properties (`erasableSyntaxOnly`), and no `dangerouslySetInnerHTML`. Route pages are **default** exports; everything else is a **named** export. Component files use PascalCase. Comment sparingly, and cite requirement IDs (for example `/** UC-BUD-01 … */`) the way the existing code does.

### How to add a page

1. Create `src/features/<area>/<Name>Page.tsx` with a **default export** that starts with `<PageHeader title="…" />`.
2. Register it in [`src/app/routes.tsx`](src/app/routes.tsx) with `page(() => import('@/features/<area>/<Name>Page'))`. Signed-in pages go inside the `AppShell` children.
3. If it belongs in the sidebar, add it to `PRIMARY_NAV` or `SECONDARY_NAV` in [`src/app/layout/nav.ts`](src/app/layout/nav.ts).
4. Load data with the hooks from `src/api`, and handle loading, error, and empty states.
5. Add `<Name>Page.test.tsx` next to it (for example `await signInAsDemo()` and then `renderApp('/your-path')`).
6. Add a row to the [traceability table](#requirements-traceability) below.

### How to add an endpoint

Always go in this order, so the frontend, the mock, and the backend stay in sync:

1. **Schema.** Add zod schemas (and inferred types) to [`src/api/schemas.ts`](src/api/schemas.ts): camelCase fields, integer cents, ISO dates.
2. **API module.** Add the call to the resource's `xxxApi` object in `src/api/<resource>.ts` using `request(path, { method, body, schema })`, plus a hook (`useQuery`/`useMutation`). Add a cache key to `keys.ts` and decide what to invalidate on success.
3. **Mock handler.** Implement it in [`src/api/mock/handlers.ts`](src/api/mock/handlers.ts) with the same status codes and error codes, validating input with the same zod schema. Add a case to `handlers.test.ts`.
4. **Contract doc.** Document it in [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) (endpoint index, details, schemas, and any new error codes), so the backend team can build it.

---

## Requirements traceability

All of these pages are part of this **first frontend pass** and are being built in parallel, so check the source when you need the exact behavior. The "Covers" column is each page's spec.

| Page / route | Covers | Requirement IDs |
| --- | --- | --- |
| `/login`, `/register` | Sign in (with the two-step code step when the account has it on), create an account (with password rules), demo-account shortcut in mock mode | UC-AUTH-01, UC-AUTH-02, FR-AUTH-001, NFR-SEC-001, Scope FR18 |
| `/forgot-password`, `/reset-password` | Ask for a reset link by email; choose a new password from the link (works signed in or out). In mock mode the link is shown on screen | Scope FR18 |
| `/onboarding` | Questionnaire (risk tolerance, goals, income) that must be finished before the app opens | Scope FR19 (UC-DASH-01 precondition) |
| `/dashboard` | Overview: net worth and balances, budget alerts, AI plan summary, recent activity, trends, and spending for a chosen date range; "last updated" time and a stale-data banner | UC-DASH-01 step 6, G-01, NFR-REL-001 |
| `/accounts`, `/accounts/:accountId` | Link (Plaid sandbox), refresh, and unlink institutions; one account's details and transactions | UC-DASH-01, INT-001, FR-DASH-001 |
| `/transactions` | Search, filter, and page through transactions; change a transaction's category | SRS 1.3 manual categorization |
| `/budgets` | Create, edit, and delete monthly category budgets; warning at 95%; AI tips | UC-BUD-01, FR-BUD-003 |
| `/insights` | Generate and regenerate the AI financial plan (savings goal, spending adjustment, investment comment), printable | G-02, F-03, SC-03 |
| "Ask AI" panel (top bar, every signed-in page) | Chat assistant that answers from the user's own masked, aggregated data | UC-LLM-01, FR-LLM-001, FR-LLM-002 |
| `/profile` | Personal info and financial profile; delete the account and all its data | Instructor-required page; DATA-USER deletion |
| `/settings` | Appearance (theme), two-step sign-in (setup, backup codes, turn off), budget alerts, AI and privacy ("what the AI sees"), refresh cadence, demo controls | Instructor-required page |

ID sources: `UC-`, `FR-…-NNN`, `NFR-…-NNN`, `INT-`, `DATA-`, and `BR-` are SRS IDs. "Scope FRn" refers to the project scope document. `G-`, `F-`, `SC-`, `C-`, and `R-` are charter IDs. The [repository README](../README.md#requirement-documents) says where each document lives.

---

## Related docs

- [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md): the API contract for the FastAPI backend
- [`../README.md`](../README.md): repository overview, team, and project rules
