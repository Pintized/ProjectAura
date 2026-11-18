# Aura Economics API

FastAPI service for Aura Economics, mounted under `/api/v1`. It implements the contract in
[`../frontend/docs/API_CONTRACT.md`](../frontend/docs/API_CONTRACT.md): camelCase JSON, money as integer cents,
the `{ "error": { code, message, fieldErrors } }` envelope, httpOnly session cookies, CSRF header checks, and CORS with credentials.

What was built and how it was verified is recorded in [`docs/TASKS.md`](docs/TASKS.md).

> Built by Alex Ghasemi. Merged with the `integration/frontend-backend` branch on 2026-10-21. That merge renamed the product to **Aura Economics** (formerly Commerce Dash): the cookie is now `ae_session` and the CSRF value `aura-economics`. It also added sign-in throttling and two-step sign-in (see *Behaviour worth knowing*).

## Quick start (Windows PowerShell)

```powershell
cd backend
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env          # then edit .env (see Configuration)
uvicorn app.main:app --reload   # http://localhost:8000  (interactive docs at /docs)
```

On macOS or Linux:

```bash
cd backend
python3.13 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # then edit .env (see Configuration)
uvicorn app.main:app --reload   # http://localhost:8000  (interactive docs at /docs)
```

Run the frontend against it from `frontend/`:

```powershell
npm run dev:http                # uses VITE_API_BASE_URL=http://localhost:8000/api/v1
```

Use `localhost` for both the API and the frontend. Mixing `localhost` and `127.0.0.1` makes them different sites, so the
`SameSite=Lax` session cookie is never sent and every call returns 401.

## Configuration

Settings come from environment variables or `backend/.env` (see [`.env.example`](.env.example)).

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_ENV` | `development` | `production` refuses to start without `TOKEN_ENCRYPTION_KEY` and with `COOKIE_SECURE=false`. |
| `DATABASE_URL` | `sqlite:///./aura_economics.db` | Any SQLAlchemy URL. The schema is managed by migrations (see [Database migrations](#database-migrations)). |
| `DB_AUTO_MIGRATE` | `true` | Run pending migrations when the server starts. Set `false` when several server processes share one database, and run `alembic upgrade head` once per deploy instead. |
| `CORS_ORIGINS` | `http://localhost:5173` | Exact origins, comma separated. A wildcard is refused at startup (it cannot be combined with credentials). |
| `COOKIE_SECURE` | `true` | Sets the `Secure` flag on the session cookie. Browsers accept it on `http://localhost`. |
| `SESSION_IDLE_HOURS` / `SESSION_MAX_DAYS` | `24` / `14` | Inactivity timeout and absolute session lifetime. |
| `TOKEN_ENCRYPTION_KEY` | none | Encrypts bank access tokens and two-step secrets at rest. **Required as soon as Plaid keys are set**: startup refuses Plaid keys without it, and refuses a malformed key. Comma-separate several keys to rotate (first encrypts, all decrypt). |
| `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV` | none, `sandbox` | Plaid credentials. Without them, linking returns `503 aggregator_unavailable`. `PLAID_ENV` must be `sandbox` or `production`. |
| `PLAID_PRODUCTS`, `PLAID_OPTIONAL_PRODUCTS` | `transactions`, `investments` | Products requested in the link token. |
| `POST_LINK_REFRESH_DELAY_SECONDS` | `15` | Plaid delivers older history shortly after the first import. This many seconds after linking, the server pulls once more for that bank. Negative switches it off. |
| `LOGIN_MAX_FAILURES`, `LOGIN_MAX_FAILURES_PER_IP`, `LOGIN_WINDOW_SECONDS` | `10`, `50`, `900` | Wrong passwords allowed per (IP, email) and per IP in the window before `429 too_many_attempts`. |
| `REGISTER_MAX_PER_IP`, `REGISTER_WINDOW_SECONDS` | `20`, `3600` | Registrations allowed per IP in the window. |
| `FRONTEND_BASE_URL`, `PASSWORD_RESET_MINUTES` | `http://localhost:5173`, `30` | Where password reset links point, and how long a link works. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_STARTTLS` | none, `587`, none, none, `Aura Economics <no-reply@localhost>`, `true` | Outgoing email for reset links. Without `SMTP_HOST`, a development server writes the email and its link to the server log; a production server logs only that it couldn't send. |
| `FORGOT_MAX_PER_EMAIL`, `FORGOT_MAX_PER_IP`, `FORGOT_WINDOW_SECONDS` | `3`, `20`, `3600` | Reset emails allowed per address and reset requests per IP in the window. |
| `ASSISTANT_MAX_PER_USER`, `PLAN_MAX_PER_USER`, `REFRESH_MAX_PER_USER`, `USAGE_WINDOW_SECONDS` | `30`, `5`, `10`, `3600` | Per-user limits on the endpoints that cost money (model or Plaid calls). Over a limit: `429 rate_limited` with `Retry-After`. |
| `MFA_ISSUER_NAME`, `MFA_MAX_FAILURES`, `MFA_LOCKOUT_SECONDS` | `Aura Economics`, `5`, `900` | The name authenticator apps show; wrong two-step codes before a lockout, and its length. |
| `LLM_MODEL`, `LLM_EFFORT`, `LLM_TIMEOUT_SECONDS` | LLM_API's default, `low`, `12` | The model behind the assistant ("Ask AI"), the plan and budget tips; how much it thinks before answering (`low` to `max`); and the per-call timeout. The code that calls it is in [`../LLM_API`](../LLM_API/README.md). A `.env` copied from the old example still sets `LLM_MODEL`: delete that line. |
| `LLM_API_KEY_FILE`, `ANTHROPIC_API_KEY` | none, none | Put the Anthropic key in `ANTHROPIC_API_KEY` and never commit it. `LLM_API_KEY_FILE` names a file to read the key from instead; a git-ignored `LLM_API/APIKey.txt` (or `APIKey.txt` at the repository root) is read only when neither is set. Without a key the assistant and plan return `503 llm_unavailable` and budgets come back without tips; everything else works. |

Generate an encryption key:

```powershell
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

## Linking a bank (Plaid)

1. The browser calls `POST /link/token`, opens Plaid Link with that token, and receives a `public_token`.
2. It sends `publicToken`, `institutionId` and `institutionName` to `POST /link/exchange`.
3. The server exchanges the token, stores the access token **encrypted** (never returned, never logged), and imports accounts, transactions and holdings.

The frontend opens the real Plaid Link (`frontend/src/features/accounts/link/PlaidLinkDialog.tsx`); in Plaid's sandbox sign in with `user_good` / `pass_good`.
To exercise the exchange without the popup, create a sandbox public token directly and post it with the CSRF header:

```powershell
$p = Invoke-RestMethod https://sandbox.plaid.com/sandbox/public_token/create -Method Post -ContentType 'application/json' `
  -Body (@{ client_id=$env:PLAID_CLIENT_ID; secret=$env:PLAID_SECRET; institution_id='ins_109508'; initial_products=@('transactions') } | ConvertTo-Json)
# then, signed in (cookie jar), POST /api/v1/link/exchange with
# { "publicToken": "<p.public_token>", "institutionId": "ins_109508", "institutionName": "First Platypus Bank" }
```

Imports follow these rules: amounts are converted to integer cents and the sign is flipped (our negative = money out); Plaid's
categories map onto the 13 app categories; credit-card payment lines that Plaid labels as a generic loan payment (for example "AUTOMATIC PAYMENT - THANK YOU") count as transfers, not spending; a category the user set by hand is never overwritten by a later sync; accounts without a
usable 2-4 character mask, loan accounts and non-USD accounts are skipped.

## Demo data without Plaid (development only)

To try every page, including the real AI, before Plaid keys are set up, create a demo user with fabricated linked
accounts (business rule BR-001):

```bash
python -m app.demo_seed      # from backend/, with the same .env as the server; run again for fresh data
```

It prints the sign-in to use on the frontend in http mode; it's the same login as the frontend's mock demo
(Jordan Rivera). The data goes through the normal import code, so balances, budgets, the plan and Ask AI behave as
they would with a linked bank. Refresh leaves the demo banks alone. It refuses to run when `APP_ENV=production`.

## Scheduled jobs

Run the daily jobs from a scheduler (Task Scheduler or cron) once a day:

```powershell
python -m app.jobs daily      # both of the jobs below
python -m app.jobs refresh    # refresh users whose refreshCadence is "daily"
python -m app.jobs cleanup    # delete expired sign-in sessions
```

## Database migrations

The database schema is managed with [Alembic](https://alembic.sqlalchemy.org/) migrations in `migrations/versions/`. The
server runs any pending ones when it starts, so for everyday work there is nothing to do.

**When you change a model** in `app/models.py` (add a column, a table, an index):

```powershell
alembic revision --autogenerate -m "add nickname to users"   # writes migrations/versions/<id>_add_nickname_to_users.py
```

Read the new file before committing it: autogenerate can't tell a renamed column from a dropped one plus a new one, and
a new non-nullable column on a table that has rows needs a `server_default`. Then restart the server (or run
`alembic upgrade head`). `tests/test_migrations.py` fails if a model and the migrations disagree, so a forgotten
migration is caught by the test suite.

Other commands (all from `backend/`, using `DATABASE_URL`):

```powershell
alembic upgrade head      # apply pending migrations
alembic current           # which migration the database is at
alembic check             # exit with an error if the models need a new migration
alembic downgrade -1      # undo the latest migration
```

**Databases made before migrations existed** (tables created directly from the models) are adopted automatically:
missing tables are added and the database is marked as being at the first migration, with its data kept. One that is
missing columns can't be matched, so startup stops and names them.

**Several server processes on one database:** set `DB_AUTO_MIGRATE=false` so they don't race to migrate, and run
`alembic upgrade head` once as a deploy step. The server then only checks that the database is up to date.

## Tests and checks

```powershell
pytest                                        # 239 tests, no network, no keys needed
cd ../LLM_API; python -m pytest; cd ../backend   # 60 tests for the LLM_API package (same venv), no network
python -m llm_api.smoke                       # one live Ask AI call to the model: checks the key and the model (not read from .env)
python -m tests.contract_server               # terminal 1: the real API over HTTP, with stand-ins for Plaid and the generator
node --experimental-strip-types contract/check.mts   # terminal 2: validates every response with the frontend's zod schemas
```

The contract check imports `frontend/src/api/schemas.ts` directly, so it fails in exactly the places the browser would report
`contract_mismatch`. It needs Node 22.18 or newer and the frontend's `npm install`.

## Layout

```
app/
  main.py            app factory, CORS, CSRF middleware, router wiring
  config.py          settings and startup safety checks
  db.py, models.py   engine, UTC datetime type, tables
  schemas.py         camelCase request/response models
  errors.py          error envelope and handlers
  security.py        argon2id hashing, session token hashing, token encryption
  deps.py            current user, session cookie helpers, the language model (get_llm)
  middleware.py      CSRF header check
  jobs.py            scheduled refresh
  demo_seed.py       development-only demo user with fabricated linked accounts
  ratelimit.py       in-memory sign-in and registration throttling
  routers/           auth, profile, accounts, transactions, summary, budgets, insights, assistant
  services/
    plaid_client.py  Plaid REST access -> plain records
    sync.py          import and refresh (fetch first, then write)
    categorize.py    Plaid category / account / asset-class mapping
    finance.py       summary, investments, budget calculations
    context.py       the masked, aggregated data the generator may see
    plan.py          financial plan (server-computed numbers + generated wording)
    assistant.py     chat: the user's context and recent messages, handed to llm_api.assistant
    budget_tips.py   tips for budgets at 95%+
    mfa.py           two-step sign-in codes (TOTP)
tests/               pytest suite and test doubles
contract/check.mts   live contract check
```

The code that talks to the language model (the gateway, the grounding rules and figure checks, the assistant's prompt and reply loop)
lives in [`../LLM_API`](../LLM_API/README.md), which `requirements.txt` installs in editable mode.

## Behaviour worth knowing

- **Dates:** "today", months and ranges use the current UTC date everywhere.
- **Sessions:** the cookie holds a random token; only its SHA-256 is stored. Sign-in always issues a new session. Sessions end after 24 hours idle or 14 days total.
- **Throttling:** too many wrong passwords per (IP, email) or per IP, or too many registrations per IP, return `429 too_many_attempts` with `Retry-After`. Unknown and known emails count the same way, so this reveals nothing about which accounts exist. The counters are in memory, which is fine for one server process; behind several, move them to Redis or the reverse proxy.
- **Behind a reverse proxy or a hosting platform:** the per-IP limits use the address uvicorn reports. Behind a proxy that is the proxy's own address, so every user would share one sign-in and registration budget, and one person could lock everyone out. Start uvicorn so it reads the real client address from the proxy, and trust only that proxy:

  ```powershell
  uvicorn app.main:app --proxy-headers --forwarded-allow-ips="<the proxy's IP>"
  ```

  Never use `--forwarded-allow-ips="*"` on a server that clients can reach directly: anyone could then send their own `X-Forwarded-For` and pick a new address for every attempt.
- **Registration reveals whether an email is registered** (`409 email_taken`), while sign-in is careful not to. This is a deliberate trade-off for a clear sign-up form; it is limited by the 20-per-hour registration throttle. Closing it fully needs email verification (send a link instead of saying "already registered").
- **Two-step sign-in (contract §3.1 extension):**
  - `POST /auth/mfa/enroll` returns a secret and an `otpauth://` URL.
  - `POST /auth/mfa/verify` `{ code, password }` turns it on and signs out other browsers, including a sign-in still in progress.
  - `POST /auth/mfa/disable` `{ code, password }` turns it off.
  - `GET /auth/mfa` returns `{ enabled, recoveryCodesLeft }`.
  - Turning it on returns ten one-time backup codes (`{ recoveryCodes }`), shown once; only their hashes are stored. A backup code works anywhere a 6-digit code does (sign-in, turning it off), so a lost phone doesn't lock the owner out. `POST /auth/mfa/recovery-codes` `{ code, password }` replaces them.
  - Sign-in then needs `mfaCode`. Codes are single-use, even when requests race, and five wrong codes lock it for 15 minutes, even when the codes are sent in parallel.
- **Password reset (Scope FR18):**
  - `POST /auth/password/forgot` `{ email }` always answers `204`, and the email goes out after the response, so neither the answer nor its timing says whether the account exists. Limited to 3 per address and 20 per IP an hour.
  - The email links to `FRONTEND_BASE_URL/reset-password?token=…`. Only a hash of the token is stored, only the newest link works, and it expires after `PASSWORD_RESET_MINUTES`.
  - `POST /auth/password/reset` `{ token, password }` sets the new password (same rules as registration), uses the link up, and signs out every browser. Two-step sign-in, if on, is still needed afterwards. A bad or expired link is `400 invalid_reset_token`.
  - The secret is encrypted with `TOKEN_ENCRYPTION_KEY`.
  - The frontend has no MFA screen yet, and there is no recovery for a lost authenticator.
- **Request bodies:** JSON only (415), at most 64 KB (413), camelCase keys only, and unknown keys are refused (422). Emails are stored as ASCII (punycode), lowercased.
- **Plaid:** a category you set on a pending charge survives when the charge posts. If stored bank tokens can no longer be decrypted (the key was changed), refresh marks those accounts `error` (relink), and they can still be unlinked.
- **Password rule:** the same as the frontend's form, with the same messages (10–128 characters, a letter and a number, no control characters).
- **Database schema:** managed by migrations, applied at startup (see [Database migrations](#database-migrations)). A database from before migrations existed is adopted with its data; one missing columns is refused with their names.
- **Isolation:** every query is filtered by the signed-in user. Another user's id answers `404 not_found`, never `403`.
- **Failures keep data:** a failed refresh marks accounts `stale` and keeps balances, transactions and timestamps. A failed plan keeps the previous plan. A failed chat saves neither message. Budgets never fail because of the generator.
- **What the generator sees:** only the masked, aggregated summary built in `services/context.py` (contract section 6.1). Account names, masks, institution names, ids, email, surname and bank credentials are never included; profile answers are included only while `aiUsesProfile` is on.
- **Generated text is checked:** dollar figures must come from the supplied data, and text that promises Aura Economics will move money is rejected. Plan wording is retried once, then the request fails with `503 llm_unavailable`.

## Error codes beyond the contract table

| Status | Code | When |
| --- | --- | --- |
| 403 | `csrf_failed` | State-changing request without `X-Requested-With: aura-economics` (contract open question 3). |
| 400 | `no_supported_accounts` | The institution linked, but none of its accounts can be shown (for example all lack a mask). Nothing is stored and the Plaid connection is removed. |
| 405 | `method_not_allowed` | Wrong method for a known path. |
| 429 | `too_many_attempts` | Sign-in or registration throttled, or two-step sign-in locked. Carries `Retry-After`. |
| 409 | `refresh_in_progress` | Two server processes refreshed the same bank at once and the retry collided too. Within one process, refreshes of a bank simply wait for each other. |
| 429 | `rate_limited` | A user reached their limit for Ask AI, new plans, or account refreshes. Carries `Retry-After`. |
| 401 | `mfa_required`, `invalid_mfa_code` | Sign-in for a user with two-step sign-in on: no code, or a wrong or reused code. |
| 400 / 409 | `invalid_mfa_code`, `mfa_not_enrolled` / `mfa_already_enabled` | `POST /auth/mfa/verify`, `/disable` and `/enroll`. |
| 401 | `invalid_credentials` | Wrong password sent to `/auth/mfa/verify` or `/disable` (`fieldErrors.password`). |
| 413 / 415 | `payload_too_large` / `unsupported_media_type` | Body over 64 KB / not JSON. |
| 503 | `mfa_unavailable` | Two-step secrets can't be encrypted or read (no usable `TOKEN_ENCRYPTION_KEY`). |
| 500 | `internal_error` | Unexpected failure. Details are logged, never returned. |
