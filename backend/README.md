# Aura Economics API (FastAPI)

The backend for Aura Economics. It implements the **account part** of the frontend's API contract, [`frontend/docs/API_CONTRACT.md`](../frontend/docs/API_CONTRACT.md):

- **Auth (§3.1):** register, sign in, sign out, current user
- **Profile and preferences (§3.2):** onboarding answers, account deletion, settings
- **Two-step sign-in (TOTP MFA):** an extension to the contract

Financial features (accounts and Plaid linking, transactions, summary, budgets, the AI plan, and the assistant, §3.3–3.8) are **not built yet**. Until they are, the frontend's mock mode covers them.

Originally built by **Alex Ghasemi** as "Phase 1: Auth" (JWT tokens, bcrypt, TOTP MFA). It was then adapted to the shared API contract so the frontend can use it directly (see [What changed from Phase 1](#what-changed-from-phase-1)).

## Setup

```bash
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements-dev.txt   # app + test dependencies

cp .env.example .env
# For quick local testing without Postgres, set in .env:
#   DATABASE_URL=sqlite:///./dev.db
```

Python 3.11–3.13 work. `psycopg2-binary` is pinned to 2.9.10, the first release with Python 3.13 builds.

> **Upgrading from Phase 1?** Delete your old `dev.db`. Tables are created with `create_all`, which never changes existing tables, so an old database is missing the new columns. Before this touches a real Postgres database, switch to Alembic migrations.

## Run

```bash
uvicorn app.main:app --reload            # http://localhost:8000
```

- API base URL: `http://localhost:8000/api/v1` (the frontend's default in http mode)
- Interactive docs: http://localhost:8000/docs
- Health check: http://localhost:8000/health

### With the frontend

```bash
# terminal 1
cd backend && uvicorn app.main:app --reload
# terminal 2
cd frontend && npm run dev:http          # http://localhost:5173
```

Use `localhost` for **both**. With `localhost` on one side and `127.0.0.1` on the other, the browser treats them as different sites and won't send the session cookie (every call returns 401). `FRONTEND_ORIGINS` in `.env` must list the frontend's exact origin.

## Tests

```bash
pytest                                   # backend tests
```

**Live contract test.** This runs the frontend's real API client, including its zod schemas, against a running backend. Any mismatch with the contract fails it:

```bash
uvicorn app.main:app --port 8765         # from backend/, in one terminal
cd ../frontend && VITE_API_MODE=http VITE_API_BASE_URL=http://localhost:8765/api/v1 \
  VITE_CONTRACT_LIVE=1 npx vitest run src/api/contract.live.test.ts
```

## Endpoints

All paths are under **`/api/v1`**. JSON is **camelCase**. Errors are `{ "error": { "code", "message", "fieldErrors"? } }`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/register` | no | Create an account (`displayName`, `email`, `password`). Returns the `User` and sets the session cookie. |
| POST | `/auth/login` | no | Sign in. Returns the `User` and sets the session cookie. Send `mfaCode` too if MFA is on. |
| POST | `/auth/logout` | no | End the session and clear the cookie. 204 even without a session. |
| GET | `/auth/me` | yes | The signed-in `User`. 401 `unauthorized` when signed out. |
| PATCH | `/me` | yes | Update the profile and onboarding answers. Send only what changed. |
| DELETE | `/me` | yes | Delete the account and all its data, and end the session. |
| GET | `/me/preferences` | yes | `{ budgetAlertsEnabled, aiUsesProfile, refreshCadence }` |
| PATCH | `/me/preferences` | yes | Update any subset. Returns the full preferences. |
| POST | `/auth/mfa/enroll` | yes | *(extension)* A new TOTP secret and `otpauthUrl`, to show as a QR code |
| POST | `/auth/mfa/verify` | yes | *(extension)* Confirm a code from the authenticator app. This turns MFA on. |

## How it's built, and why

- **Session cookies, not tokens in JavaScript (contract §1.6).**
  - Sign-in sets an `HttpOnly; Secure; SameSite=Lax` cookie holding a random 256-bit token.
  - The database stores only its **SHA-256 hash**, so a leaked table can't be replayed as live sessions.
  - Sessions are rows, so they can be revoked (sign out, account deletion) and they expire after `SESSION_EXPIRE_DAYS`.
  - Each sign-in starts a fresh session and retires the old cookie, which prevents session fixation.
- **CSRF (§1.7).** Every `POST`/`PATCH`/`PUT`/`DELETE` must send `X-Requested-With: aura-economics`; otherwise it gets **403 `csrf_failed`**. A form on another site can't set that header.
- **CORS (§1.8).** Only the exact origins in `FRONTEND_ORIGINS` are allowed, with credentials. Never `*`.
- **Errors (§1.9).** FastAPI's default `{"detail": …}` responses are converted to the contract's envelope. Validation messages are written for users and match the frontend's form wording (e.g. "Use at least 10 characters"). `fieldErrors` keys are the camelCase request fields.
- **Passwords (NFR-SEC-001).**
  - Hashed with `bcrypt_sha256` via passlib: SHA-256 first, then bcrypt. Every character of a long password counts (plain bcrypt ignores everything past 72 bytes). Older plain-bcrypt hashes still verify and are upgraded at the user's next sign-in.
  - Policy: 10–128 characters, at least one letter and one number (same as the frontend).
  - A wrong password and an unknown email get the **same** 401 `invalid_credentials` response.
  - For an unknown email the server still runs a bcrypt check against a dummy hash, so response time doesn't reveal which emails are registered.
- **Throttling.**
  - Wrong passwords are limited per (IP, email) and per IP; registrations are limited per IP. Over the limit: `429 too_many_attempts` with `Retry-After`. Limits are set in `config.py`.
  - The counters are in memory, which is fine for a single server process. Behind several processes, move them to Redis or the reverse proxy.
- **Strict input.** Request bodies reject unknown keys, snake_case keys, and wrong types (`"true"` is not a boolean; cents are integers). Emails are normalized to ASCII and lowercased, and must also pass the frontend's own email rule. Monthly income is capped at $1,000,000.
- **Errors never break CORS.** Middleware turns unexpected exceptions into the `500 internal_error` envelope *inside* the CORS layer, so the browser can read it. The CSRF check also runs as middleware, before the body is parsed.
- **Safe startup.** If the database is missing columns (an old `dev.db`), the app refuses to start and explains what to do, instead of failing on every request.
- **Timestamps** always carry a timezone offset (§1.4), even after SQLite drops it on round-trip.
- **MFA (extension).**
  - TOTP via `pyotp`, as in Phase 1. Enrolling doesn't turn MFA on until `/auth/mfa/verify` succeeds.
  - Once MFA is on, enrolling again returns `409 mfa_already_enabled`, so a stolen session can't switch the second factor off or replace it. Turning MFA on signs out every other browser.
  - Codes are single-use (no replay). Five wrong codes lock MFA for 15 minutes.
  - Known gap: TOTP secrets are stored unencrypted. Encrypting them needs a key-management decision (for example a key from the environment), which is left for later.
  - When MFA is on, `/auth/login` needs `mfaCode`. Without it: 401 `mfa_required`. With a wrong code: 401 `invalid_mfa_code`.
  - The frontend doesn't have an MFA screen yet.

## What changed from Phase 1

| Phase 1 (original) | Now | Why |
|---|---|---|
| Files uploaded flat at the repo root | `backend/app/…`, `backend/app/auth/…` | The imports expected this layout. The server couldn't start before. |
| JWT access + refresh tokens returned in JSON; `Authorization: Bearer` | httpOnly session cookie; refresh tokens removed | The contract (§1.6): the frontend never handles tokens, which keeps them away from XSS |
| `/auth/signup`, no prefix | `/api/v1/auth/register` | Contract paths |
| snake_case JSON; `{"detail": …}` errors | camelCase; `{ "error": { code, message, fieldErrors } }` | Contract §1.2, §1.9 |
| `User`: `id, email, mfa_enabled, risk_tolerance, created_at` | `User`: `id, email, displayName, createdAt, onboardingComplete, riskTolerance, goals, monthlyIncomeCents` | The onboarding and profile pages need these |
| 8+ character passwords | 10–128, with a letter and a number | Same rule as the frontend |
| Refresh tokens stored as plain text | Session tokens stored as SHA-256 hashes | A database leak can't be replayed |
| — | Profile, account deletion, preferences; CSRF check; CORS | Contract §3.2, §1.7, §1.8 |
| `python-jose` | Removed (no JWTs) | Unused |
| `psycopg2-binary==2.9.9` | `2.9.10` | 2.9.9 has no Python 3.13 build |

Kept from Phase 1: FastAPI + SQLAlchemy, bcrypt via passlib, revocable server-side sessions (refresh-token rows became session rows), and TOTP MFA (enroll → verify).

## Next up

Accounts and Plaid linking (§3.3), then transactions, summary, budgets, the AI plan, and the assistant (§3.4–3.8). Each section of the contract lists the exact request and response shapes, status codes, and error codes. The frontend's mock (`frontend/src/api/mock/handlers.ts`) is a working reference implementation of every one of them.
