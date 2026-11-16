# Aura Economics API contract (v1)

This is the agreement between the Aura Economics frontend (formerly *Commerce Dash*) and the FastAPI backend (backend owner: **Alex**). It describes every endpoint the frontend calls, the exact JSON it expects, and every error code it understands.

> **Implementation status (2026-10-21):** [`backend/`](../../backend/) (built by Alex) implements **all of §1 and §3**: auth, profile and preferences, accounts and real Plaid linking, transactions, summary, investments, budgets, the plan, and the assistant. It also has the two-step sign-in extension (§3.1). Two live checks run against it: [`backend/contract/check.mts`](../../backend/contract/check.mts), with 38 checks across every endpoint, and the frontend's `src/api/contract.live.test.ts` ([§7](#7-verifying-a-backend-against-this-contract)). The mock still serves every endpoint in mock mode.

Everything here is taken from the frontend code. Three files are the real source of truth:

| File | What it is |
| --- | --- |
| [`src/api/schemas.ts`](../src/api/schemas.ts) | The zod schemas. The frontend validates **every** 2xx response against them at runtime. If this document and `schemas.ts` ever disagree, `schemas.ts` wins (and this document should be fixed). |
| [`src/api/*.ts`](../src/api/) | One module per resource (`auth`, `profile`, `accounts`, `transactions`, `summary`, `budgets`, `insights`, `assistant`). Each shows the method, path, body, and response schema of every call. |
| [`src/api/mock/handlers.ts`](../src/api/mock/handlers.ts) | The mock backend. It runs in the browser (MSW) and implements this whole contract, including status codes and error codes. Treat it as an **executable reference** when you are unsure how an endpoint should behave. |

**Contents**

1. [Conventions](#1-conventions)
2. [Endpoint index](#2-endpoint-index)
3. [Endpoints in detail](#3-endpoints-in-detail)
4. [Schemas](#4-schemas)
5. [Data definitions](#5-data-definitions)
6. [AI requirements](#6-ai-requirements)
7. [Verifying a backend against this contract](#7-verifying-a-backend-against-this-contract)
8. [Open questions for the backend](#8-open-questions-for-the-backend)

---

## 1. Conventions

### 1.1 Base URL and transport

- All paths in this document are relative to the base URL **`/api/v1`**. In http mode the frontend defaults to `http://localhost:8000/api/v1`, and `VITE_API_BASE_URL` overrides it ([`src/api/config.ts`](../src/api/config.ts)).
- The frontend uses `GET`, `POST`, `PATCH`, and `DELETE`.
- Every request sends `Accept: application/json` and `X-Requested-With: aura-economics`. Requests with a body also send `Content-Type: application/json`.
- Every request is sent with the session cookie (`fetch(..., { credentials: 'include' })`).
- Any 2xx status counts as success. Endpoints that return nothing use **204 No Content** with an empty body.
- Query parameters whose value is empty, `null`, or `undefined` are left out of the URL.

### 1.2 JSON shape

- **Field names are camelCase.** With Pydantic v2, give every model this config so Python code can stay snake_case:

  ```python
  from pydantic import BaseModel, ConfigDict
  from pydantic.alias_generators import to_camel

  class CamelModel(BaseModel):
      model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

  class Account(CamelModel):
      current_balance_cents: int          # serialized as "currentBalanceCents"
      available_balance_cents: int | None # serialized as "availableBalanceCents"
  ```

  FastAPI serializes `response_model` by alias by default, so responses come out camelCase.
- **Query parameters need their own aliases.** The alias generator only applies to Pydantic models. A plain function parameter is matched by its Python name, so `page_size: int = 25` listens for `?page_size=`. The frontend's `?pageSize=` (and `?accountId=`) would then be ignored **silently**: no error, just the wrong results (every account's transactions, always 25 per page). Declare the alias on every multi-word query parameter. `from` also needs one, because it is a Python keyword:

  ```python
  from datetime import date
  from fastapi import APIRouter, Query

  router = APIRouter()  # mounted under /api/v1

  @router.get("/transactions", response_model=TransactionPage)
  def list_transactions(
      account_id: str | None = Query(None, alias="accountId"),
      category: str | None = None,
      search: str | None = None,
      from_: date | None = Query(None, alias="from"),
      to: date | None = None,
      page: int = 1,
      page_size: int = Query(25, alias="pageSize"),  # clamp both as in §1.10
  ): ...
  ```
- **Nullable fields must be present.** A field typed `X | null` below must be sent as `null` when it has no value. Leaving the key out fails validation. Don't use `response_model_exclude_none=True`.
- **Extra fields are ignored in responses.** zod drops keys it doesn't know, so adding a response field is safe. Renaming or removing a field is a breaking change.
- **Request bodies are strict.** The backend rejects with `422 validation_error`: unknown keys (`fieldErrors.<key>`), snake_case keys, and values of the wrong type. That means no string-to-boolean coercion (`"true"`), and no float or boolean where integer cents are expected (`12.5`, `true`). Send exactly the camelCase fields this document lists.
- **Enums must match exactly**, with one exception: an unknown transaction/budget **category** in a response is shown as `"other"` instead of failing (`CategoryIdSchema` uses `.catch('other')`). Request bodies are strict, so an unknown category sent *to* the backend should be a 422.
- **IDs are opaque strings.** The frontend never parses them. (The mock uses prefixes like `usr_`, `acc_`, `bud_`, `msg_`, but that is not required.)

### 1.3 Money

- **Money is an integer number of US cents.** `$1,250.50` is `125050`. A float such as `1250.5` fails validation. Accounts carry `"currency": "USD"` (the only allowed value).
- **Transaction sign:** `amountCents` is negative for money **out** of the account (spending) and positive for money **in** (income, refunds, incoming transfers).
- **Credit balance sign:** for `credit` accounts, a positive `currentBalanceCents` is the amount the user **owes**.
- **Spending totals are positive numbers.** `spendingCents`, `spendingByCategory[].amountCents`, `cashflow[].spendingCents`, and budget `spentCents` are all reported as positive cents.

> **Plaid heads-up:** Plaid reports transaction amounts in dollars (decimals), with **positive = money out**. When normalizing, flip the sign and convert to integer cents (for example `-round(amount * 100)`). Plaid's credit-account `current` balance is already "amount owed", which matches our convention.

### 1.4 Dates and times

| Kind | Format | Example | Used by |
| --- | --- | --- | --- |
| Timestamp | ISO-8601 **with** `Z` or an offset. Fractional seconds are fine. A naive timestamp without an offset is rejected. | `"2026-10-07T20:15:00Z"`, `"2026-10-07T15:15:00.123456-05:00"` | `createdAt`, `lastSyncedAt`, `asOf`, `generatedAt`, `expiresAt`, … |
| Calendar date | `YYYY-MM-DD` (no time) | `"2026-10-07"` | `Transaction.date`, history points, `savingsGoal.targetDate`, `from`/`to` filters |
| Month | `YYYY-MM` | `"2026-10"` | budgets, `cashflow[].month` |

In Python, use timezone-aware datetimes (`datetime.now(timezone.utc)`). `.isoformat()` then produces a valid timestamp.

### 1.5 Account numbers: masks only

The API **never** sends a full account number. Accounts carry only `mask`: the last 2–4 characters, matching `^[A-Za-z0-9]{2,4}$` (Plaid masks can contain letters). Full account numbers must also never reach logs or the LLM (Scope NFR3, FR-LLM-001).

### 1.6 Authentication and sessions

- A session is an **httpOnly cookie** set by the backend: `HttpOnly; Secure; SameSite=Lax; Path=/`. Its value should be an opaque session ID. The cookie name is up to the backend, because the frontend never reads it.
- `POST /auth/register` and `POST /auth/login` start a session. `POST /auth/logout` and `DELETE /me` end it.
- The frontend never stores a token, so there is no `Authorization` header.
- Every endpoint marked **Auth: yes** returns `401 unauthorized` when the cookie is missing, invalid, or expired. The frontend treats `401` from `GET /auth/me` as "signed out". A `401 unauthorized` from any other query **or mutation** clears the cached user, and the route guard sends the user to `/login?next=<page>`. Sign-in's `401 invalid_credentials` is a wrong password, not a lost session, and does not sign anyone out. The frontend forgets the user only after `POST /auth/logout` returns 204 (or `401 unauthorized`). If logout fails (a network error or 5xx), the user stays signed in and sees "We couldn’t sign you out. Check your connection and try again.", because only the server can end the httpOnly-cookie session. `next` must be a same-app path. Paths containing control characters or backslashes, and paths that normalize (for example through dot segments) to a protocol-relative `//host`, fall back to `/dashboard`. Session lifetime and inactivity timeout are the backend's choice. Once a session expires, simply return 401.
- Passwords must be hashed with a password KDF such as **bcrypt or argon2** (NFR-SEC-001). The mock uses salted SHA-256 only to keep plaintext out of browser storage. Don't copy that.
- A user can only ever see their own data. The mock answers `404 not_found` (not 403) when an ID belongs to another user, so IDs can't be probed.

### 1.7 CSRF mitigation

The frontend sends **`X-Requested-With: aura-economics`** on every request. The backend **must** check this header on every state-changing request (`POST`, `PATCH`, `PUT`, `DELETE`) and reject the request if the header is missing or has a different value.

Why this works: an HTML form on another site can't set custom headers. A cross-origin `fetch` that sets one triggers a CORS preflight, which the backend's CORS policy refuses for unknown origins. Combined with `SameSite=Lax` cookies, that blocks cross-site request forgery.

Reject with **`403 csrf_failed`** and the standard error envelope. The check runs before authentication, so a request missing the header gets `403` even when signed out. The mock does not simulate this check, because the browser always sends the header.

### 1.8 CORS (http mode)

In development the frontend runs at `http://localhost:5173` (`vite.config.ts`) and the API at `http://localhost:8000`. Those are different **origins**, so the API must send CORS headers:

| Header | Value |
| --- | --- |
| `Access-Control-Allow-Origin` | The **exact** frontend origin, e.g. `http://localhost:5173`. Never `*`, because browsers reject `*` when credentials are included. |
| `Access-Control-Allow-Credentials` | `true` |
| `Access-Control-Allow-Methods` | `GET, POST, PATCH, DELETE` |
| `Access-Control-Allow-Headers` | `Content-Type, Accept, X-Requested-With` |

Because of the custom `X-Requested-With` header, the browser sends an `OPTIONS` preflight before **every** request. A FastAPI sketch:

```python
from fastapi.middleware.cors import CORSMiddleware

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],  # exact origins only
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Accept", "X-Requested-With"],
)
```

Cookie gotchas:

- `localhost:5173` and `localhost:8000` are different origins but the **same site** (ports don't count), so a `SameSite=Lax` cookie is sent. If one side uses `localhost` and the other `127.0.0.1`, they become different sites, the cookie is never sent, and every call returns 401. Use the same host name for both.
- In production, serve the frontend and the API from the same site (for example `app.example.com` and `api.example.com`, or one origin behind a reverse proxy). Otherwise `SameSite=Lax` cookies won't be sent.
- Most browsers treat `http://localhost` as secure and accept `Secure` cookies there. If yours doesn't, relax `Secure` only in local development settings.

### 1.9 Error envelope and error codes

Every non-2xx response has this body ([`ApiErrorBodySchema`](../src/api/schemas.ts)):

```json
{
  "error": {
    "code": "validation_error",
    "message": "Please fix the highlighted fields.",
    "fieldErrors": { "limitCents": ["Budget must be greater than $0"] }
  }
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `code` | string | Machine-readable. The frontend branches on it, so use the codes below exactly. |
| `message` | string | **Shown to the user as-is.** Write it in plain language for a non-expert. |
| `fieldErrors` | `{ [field]: string[] }`, optional | Keys are the **camelCase names of the request fields**: body fields (`email`, `limitCents`, `category`, …) or, when a query parameter is invalid, that parameter (`month` on `GET /budgets`). Forms show the first message under the matching field. |

A non-2xx response **without** this envelope becomes the generic error "Request failed (404)". FastAPI's built-in errors (`{"detail": ...}`) don't match, so register handlers that convert them:

```python
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, field_errors: dict[str, list[str]] | None = None):
        self.status, self.code, self.message, self.field_errors = status, code, message, field_errors

@app.exception_handler(ApiError)
async def on_api_error(_: Request, exc: ApiError):
    error = {"code": exc.code, "message": exc.message}
    if exc.field_errors:
        error["fieldErrors"] = exc.field_errors
    return JSONResponse({"error": error}, status_code=exc.status)

@app.exception_handler(RequestValidationError)
async def on_validation_error(_: Request, exc: RequestValidationError):
    field_errors: dict[str, list[str]] = {}
    for err in exc.errors():
        # loc is e.g. ("body", "limitCents"); with camelCase aliases it already uses the alias.
        field = next((str(p) for p in reversed(err["loc"]) if isinstance(p, str)), "body")
        field_errors.setdefault(field, []).append(err["msg"])
    return JSONResponse(
        {"error": {"code": "validation_error", "message": "Please fix the highlighted fields.", "fieldErrors": field_errors}},
        status_code=422,
    )
```

**Every error code the server sends** (all of them appear in `handlers.ts`):

| Status | `code` | Endpoint(s) | When |
| --- | --- | --- | --- |
| 400 | `invalid_public_token` | `POST /link/exchange` | The Plaid public token is invalid or expired. (The mock accepts only tokens that start with `public-sandbox-`.) |
| 400 | `unknown_institution` | `POST /link/exchange` | `institutionId` isn't a supported institution. The real backend accepts Plaid institution ids (`ins_…`). |
| 400 | `no_supported_accounts` | `POST /link/exchange` | The institution linked, but none of its accounts can be shown (for example none has a usable mask). Nothing is stored. Backend only; the mock never sends it. |
| 401 | `unauthorized` | Every endpoint marked **Auth: yes** | No valid session. Mock message: "Please sign in to continue." |
| 401 | `invalid_credentials` | `POST /auth/login` | Unknown email **or** wrong password. Use the same message for both, so accounts can't be discovered. |
| 401 | `mfa_required` | `POST /auth/login` | *(MFA extension)* The user turned on two-step sign-in and no `mfaCode` was sent. Includes `fieldErrors.mfaCode`. |
| 401 | `invalid_mfa_code` | `POST /auth/login` | *(MFA extension)* The `mfaCode` was wrong. Includes `fieldErrors.mfaCode`. (`POST /auth/mfa/verify` returns the same code with status **400**.) |
| 400 | `mfa_not_enrolled` | `POST /auth/mfa/verify` | *(MFA extension)* Verify was called before enroll. |
| 403 | `csrf_failed` | Every `POST`/`PATCH`/`PUT`/`DELETE` | The `X-Requested-With: aura-economics` header was missing or wrong ([§1.7](#17-csrf-mitigation)). Checked before the body is read, so it comes before any 401 or 422. |
| 503 | `mfa_unavailable` | `POST /auth/mfa/enroll`, `/verify`, `/disable`, `POST /auth/login` | *(MFA extension)* The server can't encrypt or read two-step secrets because `TOKEN_ENCRYPTION_KEY` is missing or wrong. For sign-in, this only happens for users who turned MFA on. |
| 401 | `invalid_credentials` | `POST /auth/mfa/verify`, `POST /auth/mfa/disable` | *(MFA extension)* The password sent to change two-step sign-in is wrong. Includes `fieldErrors.password`. Not a lost session. |
| 409 | `mfa_already_enabled` | `POST /auth/mfa/enroll`, `POST /auth/mfa/verify` | *(MFA extension)* Two-step sign-in is already on. Enrolling again is refused, so a session alone can't switch the second factor off or replace it. |
| 400 | `invalid_reset_token` | `POST /auth/password/reset` | The reset link is unknown, already used, expired, or not the newest one sent. Message: "This reset link is invalid or has expired. Request a new one." |
| 429 | `too_many_attempts` | `POST /auth/login`, `POST /auth/register` | Throttled. Sign-in: 10 wrong passwords per (IP, email), or 50 per IP, in 15 minutes; after the right password, 5 wrong MFA codes lock MFA for 15 minutes. Registration: 20 per IP per hour. Sends a `Retry-After` header (seconds). Message: "Too many attempts. Wait a few minutes and try again." |
| 429 | `rate_limited` | `POST /assistant/messages`, `POST /insights/plan`, `POST /accounts/refresh` | A per-user usage limit was reached, because each call costs a model or Plaid request. Defaults per user per hour: 30 questions (only counted when the user has linked accounts), 5 plans, 10 refreshes. Sends `Retry-After` (seconds). Message names the feature and the wait, for example "You’ve reached the limit for new plans. Try again in 12 minutes." Backend only; the mock never sends it. |
| 404 | `not_found` | `DELETE /accounts/{accountId}`, `PATCH /transactions/{id}`, `PATCH /budgets/{id}`, `DELETE /budgets/{id}`, `GET /insights/plan` | The resource doesn't exist or belongs to another user. For `GET /insights/plan`, it means no plan has been generated yet (the frontend shows its empty state with a "generate" action). |
| 409 | `email_taken` | `POST /auth/register` | The email is already registered (compared case-insensitively). Includes `fieldErrors.email`. |
| 409 | `already_linked` | `POST /link/exchange` | This user already linked this institution. |
| 409 | `budget_exists` | `POST /budgets` | This user already has a budget for that category. Includes `fieldErrors.category`. |
| 409 | `refresh_in_progress` | `POST /accounts/refresh` | Another server process was refreshing the same connection at that moment and the retry collided too. Rare; trying again shortly works. Backend only. |
| 409 | `no_accounts` | `POST /insights/plan` | The user has no linked accounts, so there is no data to plan from. |
| 422 | `validation_error` | Every endpoint with a request body, plus `GET /budgets` (bad `month`) | Input fails the schema. Includes `fieldErrors`. Mock message: "Please fix the highlighted fields." For `GET /budgets` it is "Month must be YYYY-MM.", with `fieldErrors.month`. |
| 503 | `aggregator_unavailable` | `POST /link/exchange`, `POST /accounts/refresh` | Plaid or the bank can't be reached. On refresh, accounts are marked `stale` and keep their last-known-good data (see [refresh](#post-accountsrefresh)). Also when the server has no usable `TOKEN_ENCRYPTION_KEY` to store bank tokens: then `POST /link/token` refuses with "Bank linking isn’t set up on this server yet." before Plaid opens. |
| 404 | `not_found` | Any unknown path | The backend's catch-all for routes that don't exist. |
| 405 | `method_not_allowed` | Any path | The path exists but not with that method. Includes an `Allow` header. |
| 413, 415 | `payload_too_large`, `unsupported_media_type` | Any | Framework-level request problems. |
| 500 | `internal_error` | Any | An unexpected server error. The message is generic; details go to the server log, never the response. Like every other error, it carries CORS headers, so the browser shows this message instead of "can't reach the server". |
| 503 | `llm_unavailable` | `POST /insights/plan`, `POST /assistant/messages` | The LLM failed or timed out. **Nothing is persisted** (see [§6.6](#66-llm_unavailable-semantics-uc-llm-01-alt-3a)). |

**Codes the frontend creates itself** (the server never sends these, but you will see them while testing):

| Status | `code` | Meaning |
| --- | --- | --- |
| 0 | `network_error` | The browser couldn't reach the server at all: offline, wrong URL, DNS, or a **CORS failure**. |
| any non-2xx | `http_error` | The response had no valid error envelope. The user sees "Request failed (status)". |
| 2xx | `contract_mismatch` | The body didn't match the zod schema. The user sees "The server sent data in an unexpected format." See [§7](#7-verifying-a-backend-against-this-contract). |

### 1.10 Pagination

Only `GET /transactions` is paginated. Every other list returns all its items in `{ "items": [...] }`.

| Query param | Default | Rules (mock behavior) |
| --- | --- | --- |
| `page` | `1` | 1-based. Missing, invalid, or < 1 is treated as 1. |
| `pageSize` | `25` | Clamped to 1–100. Missing or invalid means 25. |

The response is a `TransactionPage`: `{ items, page, pageSize, total }`, where `total` counts **all** matching transactions across pages. Results are sorted newest `date` first; ties are broken by `id`, descending. A page past the end returns `items: []` with the correct `total`.

### 1.11 Frontend behavior the backend can rely on

- **Retries:** queries (GETs) are retried up to twice on any failure that isn't a 4xx (network errors, 5xx, contract mismatches). 4xx responses are never retried. Mutations are never retried automatically. So GET handlers must be safe to repeat.
- **No client timeout:** `request()` never gives up on its own, so the backend should enforce its own timeouts (especially for LLM calls) and answer with an error instead of hanging.
- **Refetching after changes:** after linking, unlinking, or refreshing (whether the refresh succeeds **or** fails), the frontend refetches accounts, transactions, summary, investments, and budgets. After a recategorization **settles** (succeeds or fails), it refetches transactions, summary, and budgets. If the user picks again before a save finishes, saves for that transaction are sent one at a time in the order chosen. After a profile update it marks the AI plan for refetching.
- **Session changes discard late responses:** a response that arrives after the signed-in user changed (sign-out, sign-in, account deletion, or session expiry) is discarded and never shown to the next user. The backend still processes the request.

---

## 2. Endpoint index

All 26 endpoints. "Auth" means a valid session cookie is required (otherwise `401 unauthorized`). A bare `422` means `validation_error`.

| Group | Method | Path | Auth | Request | Success | Errors | Requirements |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Auth | POST | `/auth/register` | no | `RegisterInput` | 201 `User` | 422, 409 `email_taken` | UC-AUTH-01, FR-AUTH-001, NFR-SEC-001 |
| Auth | POST | `/auth/login` | no | `LoginInput` | 200 `User` | 422, 401 `invalid_credentials` | UC-AUTH-02 |
| Auth | POST | `/auth/logout` | no | none | 204 | none | UC-AUTH-01/02 |
| Auth | GET | `/auth/me` | yes | none | 200 `User` | 401 | UC-AUTH-01/02 |
| Auth | POST | `/auth/password/forgot` | no | `ForgotPasswordInput` | 204 | 422, 429 | Scope FR18 |
| Auth | POST | `/auth/password/reset` | no | `ResetPasswordInput` | 204 | 400 `invalid_reset_token`, 422, 429 | Scope FR18 |
| Auth | GET | `/auth/mfa` | yes | none | 200 `MfaStatus` | 401 | Scope FR18, NFR4 |
| Auth | POST | `/auth/mfa/enroll`, `/verify`, `/disable`, `/recovery-codes` | yes | see §3.1 | see §3.1 | see §3.1 | Scope FR18, NFR4 |
| Profile | PATCH | `/me` | yes | `UpdateProfileInput` | 200 `User` | 401, 422 | Scope FR19, DATA-USER |
| Profile | DELETE | `/me` | yes | none | 204 | 401 | Scope FR20, DATA-USER |
| Profile | GET | `/me/preferences` | yes | none | 200 `Preferences` | 401 | UC-BUD-01, FR-LLM-001, Scope FR3 |
| Profile | PATCH | `/me/preferences` | yes | `UpdatePreferencesInput` | 200 `Preferences` | 401, 422 | UC-BUD-01, FR-LLM-001, Scope FR3 |
| Accounts | GET | `/accounts` | yes | none | 200 `AccountList` | 401 | UC-DASH-01, INT-001 |
| Accounts | POST | `/link/token` | yes | none | 200 `LinkToken` | 401 | UC-DASH-01, INT-001 |
| Accounts | POST | `/link/exchange` | yes | `ExchangeInput` | 201 `ExchangeResult` | 401, 422, 503 `aggregator_unavailable`, 400 `invalid_public_token`, 400 `unknown_institution`, 409 `already_linked` | UC-DASH-01, INT-001, Scope NFR1, R-02 |
| Accounts | DELETE | `/accounts/{accountId}` | yes | none | 204 | 401, 404 | Scope FR4 |
| Accounts | POST | `/accounts/refresh` | yes | none | 200 `RefreshResult` | 401, 503 `aggregator_unavailable` | Scope FR3, NFR-REL-001 |
| Transactions | GET | `/transactions` | yes | query: `TransactionQuery` | 200 `TransactionPage` | 401 | DATA-TXN |
| Transactions | PATCH | `/transactions/{id}` | yes | `UpdateTransactionInput` | 200 `Transaction` | 401, 422, 404 | SRS 1.3, Scope FR5 |
| Summary | GET | `/summary?range=` | yes | query: `range` | 200 `Summary` | 401 | UC-DASH-01, G-01, Scope FR6–FR8, NFR-REL-001 |
| Summary | GET | `/investments` | yes | none | 200 `Investments` | 401 | Scope FR8 |
| Budgets | GET | `/budgets?month=` | yes | query: `month` | 200 `BudgetList` | 401, 422 | UC-BUD-01, DATA-BUD |
| Budgets | POST | `/budgets` | yes | `CreateBudgetInput` | 201 `BudgetStatus` | 401, 422, 409 `budget_exists` | UC-BUD-01, FR-BUD-003 |
| Budgets | PATCH | `/budgets/{id}` | yes | `UpdateBudgetInput` | 200 `BudgetStatus` | 401, 422, 404 | UC-BUD-01, FR-BUD-003 |
| Budgets | DELETE | `/budgets/{id}` | yes | none | 204 | 401, 404 | UC-BUD-01 |
| AI plan | GET | `/insights/plan` | yes | none | 200 `FinancialPlan` | 401, 404 | G-02, F-03, SC-03 |
| AI plan | POST | `/insights/plan` | yes | none | 201 `FinancialPlan` | 401, 503 `llm_unavailable`, 409 `no_accounts` | G-02, F-03, SC-03, FR-LLM-001/002, NFR-PERF-001 |
| Assistant | GET | `/assistant/messages` | yes | none | 200 `ChatHistory` | 401 | UC-LLM-01 |
| Assistant | POST | `/assistant/messages` | yes | `SendMessageInput` | 201 `SendMessageResult` | 401, 422, 503 `llm_unavailable` | UC-LLM-01, FR-LLM-001/002 |
| Assistant | DELETE | `/assistant/messages` | yes | none | 204 | 401 | UC-LLM-01 |

When an endpoint can fail in more than one way, the mock checks in the order listed in the "Errors" column. Body validation (422) always comes before any lookup (404/409).

---

## 3. Endpoints in detail

Schema names refer to [§4](#4-schemas). Requirement IDs: `UC-`, `FR-…-NNN`, `NFR-…-NNN`, `INT-`, `DATA-`, and `BR-` come from the SRS. "Scope FRn/NFRn" refers to the project scope document. `G-`, `F-`, `SC-`, `C-`, and `R-` IDs come from the project charter. The [repository README](../../README.md#requirement-documents) says where each document lives.

### 3.1 Auth

Requirements: UC-AUTH-01 (register), UC-AUTH-02 (sign in), FR-AUTH-001, NFR-SEC-001. Client: [`src/api/auth.ts`](../src/api/auth.ts).

#### `POST /auth/register`

Create an account and sign the user in.

- **Auth:** no
- **Body:** `RegisterInput`: `displayName` (trimmed, 1–60 chars), `email` (valid email), `password` (10–128 chars, with at least one letter and one digit, and no control characters).
- **Email rule:** stored as ASCII and lowercased, with internationalized domains converted to punycode (`Taylor@Bücher.example` → `taylor@xn--bcher-kva.example`). An address the frontend's `z.email()` would reject (for example a non-ASCII local part) is refused here with `fieldErrors.email`, so `/auth/me` can never return an email the frontend fails to parse.
- **201:** `User`, plus the session cookie. Store the email **lowercased**. A new user has `onboardingComplete: false`, `riskTolerance: null`, `goals: []`, and `monthlyIncomeCents: null`. Create default preferences at the same time (see `GET /me/preferences`).
- **Errors:** `422 validation_error`; `409 email_taken` with `fieldErrors.email` when the email exists (case-insensitive).
- The response must never include password material (a hash or salt).

#### `POST /auth/login`

- **Auth:** no
- **Body:** `LoginInput`: `email` (valid email), `password` (non-empty).
- **200:** `User`, plus the session cookie. Match the email case-insensitively.
- **Errors:** `422 validation_error`; `401 invalid_credentials` ("Email or password is incorrect.") for an unknown email **and** for a wrong password. That includes addresses register would refuse and over-long passwords, so neither ever produces a 422 or 500 here. `429 too_many_attempts` (see the error table).

#### `POST /auth/logout`

- **Auth:** no (it succeeds even without a session)
- **204:** Ends the session and clears the cookie.

#### `GET /auth/me`

- **Auth:** yes
- **200:** The signed-in `User`.
- **Errors:** `401 unauthorized`. The frontend reads this as "signed out", not as an error.

#### Two-step sign-in (MFA; Settings → Two-step sign-in, and the code step on the sign-in page)

- `GET /auth/mfa` (auth): `200 { enabled, recoveryCodesLeft }`. `recoveryCodesLeft` is 0 while MFA is off.

- `POST /auth/mfa/enroll` (auth): `200 { secret, otpauthUrl }`. Show `otpauthUrl` as a QR code. MFA stays **off** until verified. Returns `409 mfa_already_enabled` once MFA is on.
- `POST /auth/mfa/verify` (auth): body `{ code, password }` → `200 { recoveryCodes }`: ten one-time backup codes such as `k7m2p-x9qtr`, shown to the user **once** (only hashes are stored). This turns MFA on and **signs out every other browser**, including a sign-in that was still in progress. The password is required, so someone holding only a session (a browser left signed in) can't turn MFA on and lock the owner out. Errors: `400 invalid_mfa_code`, `400 mfa_not_enrolled`, `401 invalid_credentials` (wrong password, with `fieldErrors.password`), `409 mfa_already_enabled`, and `429` after 10 wrong passwords in 15 minutes.
- `POST /auth/mfa/disable` (auth): body `{ code, password }` → `204`. `code` may be a backup code. This turns MFA off, deletes the secret and the backup codes, and signs out every other browser. The code must be fresh, and wrong codes count toward the lockout. Errors: `400 invalid_mfa_code`, `400 mfa_not_enrolled` (MFA is already off), `401 invalid_credentials`, `429`.
- `POST /auth/mfa/recovery-codes` (auth): body `{ code, password }` → `200 { recoveryCodes }`. Replaces the backup codes; the old ones stop working. `code` may be a current code or a backup code. Errors: `400 invalid_mfa_code`, `400 mfa_not_enrolled`, `401 invalid_credentials`, `429`.
- **Lost authenticator:** a backup code works anywhere a 6-digit code does (`mfaCode` at sign-in, `code` when turning MFA off or replacing codes). Each works once; spaces, dashes and capitals are ignored; wrong ones count toward the same lockout.
- Codes are single-use: a code from a time step that was already accepted is refused (RFC 6238 §5.2), even when two sign-ins race with the same code. After 5 wrong codes at sign-in, MFA is locked for 15 minutes (`429`). The limit holds even for requests sent at the same moment.
- The secret is stored encrypted with `TOKEN_ENCRYPTION_KEY`, like bank access tokens. Without a usable key, these endpoints return `503 mfa_unavailable`.
- Once MFA is on, `POST /auth/login` also needs **`mfaCode`** (optional in `LoginInput`). Without it: `401 mfa_required`. Wrong: `401 invalid_mfa_code`. These 401s don't sign anyone out, because the frontend only treats `401 unauthorized` as a lost session.

#### Password reset (Scope FR18)

- `POST /auth/password/forgot` (no auth): body `{ email }` → `204`, **whether or not the email has an account**, so the answer never reveals which emails are registered. If it does, the server emails a link to `/reset-password?token=…` on the frontend. The link works once, for 30 minutes, and only the newest one works. Errors: `422 validation_error` (not an email), `429 too_many_attempts` (3 per address or 20 per IP an hour). The mock sends no email; in demo mode the "Check your email" page shows the link instead.
- `POST /auth/password/reset` (no auth): body `{ token, password }` → `204`. `password` follows the registration rules (`fieldErrors.password` if not). The link is used up and **every browser is signed out**, the one making the request included. If MFA is on, it is still needed at the next sign-in. Errors: `400 invalid_reset_token` (unknown, used, expired, or not the newest), `422`, `429`.

### 3.2 Profile and preferences

Requirements: Scope FR19 (onboarding questionnaire: risk tolerance and goals), Scope FR20 and DATA-USER (account deletion), UC-BUD-01 (budget alert preference), FR-LLM-001 (whether the profile goes to the AI), Scope FR3 (refresh cadence). Client: [`src/api/profile.ts`](../src/api/profile.ts).

#### `PATCH /me`

Update the profile and the onboarding answers. The onboarding page finishes by sending `onboardingComplete: true`.

- **Auth:** yes
- **Body:** `UpdateProfileInput`. Every field is optional; send only what changed.
- **200:** The updated `User`.
- **Errors:** `401`, `422 validation_error`.

#### `DELETE /me`

Delete the account and **all** of the user's data: accounts, transactions, holdings, investment performance history, budgets, AI plans, chat messages, and preferences. A real backend should also remove the user's Plaid items and stored access tokens.

- **Auth:** yes
- **204:** Ends the session. Afterwards, `GET /auth/me` returns 401 and logging in with the old credentials returns `401 invalid_credentials`.

#### `GET /me/preferences`

- **Auth:** yes
- **200:** `Preferences`. The defaults for a new user are `{ "budgetAlertsEnabled": true, "aiUsesProfile": true, "refreshCadence": "daily" }`.

#### `PATCH /me/preferences`

- **Auth:** yes
- **Body:** `UpdatePreferencesInput` (any subset of `Preferences`).
- **200:** The **full** updated `Preferences`. The Settings page updates optimistically and rolls back if this call fails.
- **Errors:** `401`, `422 validation_error`.

### 3.3 Accounts and linking (Plaid)

Requirements: UC-DASH-01, INT-001, Scope FR1/FR3/FR4, Scope NFR1 and R-02 (no bank credentials), NFR-REL-001. Client: [`src/api/accounts.ts`](../src/api/accounts.ts).

**The linking flow.** Aura Economics never sees bank usernames or passwords. Plaid Link collects them in its own window.

```
Frontend                         Aura Economics API                      Plaid
   │  1. POST /link/token ───────────►│  create a link token ─────────────►│
   │◄──────────── { linkToken } ──────│◄───────────────────────────────────│
   │  2. open Plaid Link with linkToken; the user picks a bank and signs in INSIDE Plaid
   │◄──── Plaid returns public_token + institution { institution_id, name }
   │  3. POST /link/exchange ────────►│  exchange public_token ───────────►│
   │     { publicToken,               │◄──────── access_token, item_id ────│
   │       institutionId,             │  store access_token ENCRYPTED, server-side only
   │       institutionName }          │  fetch accounts / transactions / holdings
   │◄────── 201 { accounts: [...] } ──│
```

- The backend stores Plaid's **`access_token` server-side, encrypted at rest, and never returns it** in any response or log.
- Only `publicToken`, `institutionId`, and `institutionName` travel from the browser to our API.
- Suggested Plaid calls (backend implementation detail, not part of this contract): `/link/token/create`, `/item/public_token/exchange`, `/accounts/get`, `/transactions/sync`, `/investments/holdings/get`.
- **Frontend status:** in mock mode, a simulated "Plaid Sandbox" dialog walks through these same steps. In http mode, the "Link institution" button opens the real Plaid Link ([`src/features/accounts/link/PlaidLinkDialog.tsx`](../src/features/accounts/link/PlaidLinkDialog.tsx)): it calls `POST /link/token`, opens Plaid's window, and sends the resulting `public_token` plus the institution's id and name to `POST /link/exchange`. Plaid Link leaves with an error, or the exchange fails, show an error with Try again, and nothing is linked.

#### `GET /accounts`

- **Auth:** yes
- **200:** `AccountList`: `{ "items": Account[] }`. Returns an empty list when nothing is linked.

#### `POST /link/token`

Step 1: create a short-lived Plaid link token.

- **Auth:** yes
- **Body:** none
- **200:** `LinkToken`: `{ linkToken, expiresAt, environment }`. `environment` is `sandbox` or `production` (`PLAID_ENV`; Plaid retired its Development environment in 2024, and the schema still accepts `development` for older backends). (The mock returns `"sandbox"` and a token that expires in 30 minutes.)
- **Errors:** `401`. The mock never fails here. If Plaid can't be reached, `503 aggregator_unavailable` is the code that fits. (The mock-mode link dialog shows the error message and offers "Try again".)

#### `POST /link/exchange`

Step 3: exchange the public token and import the institution's accounts.

- **Auth:** yes
- **Body:** `ExchangeInput`: `publicToken`, `institutionId`, `institutionName` (all non-empty strings).
- **201:** `ExchangeResult`: `{ "accounts": Account[] }`, holding **only the newly linked** accounts. Their transactions and holdings are now available from the other endpoints.
- **Errors, in the mock's order:** `422 validation_error`; `503 aggregator_unavailable`; `400 invalid_public_token`; `400 unknown_institution`; `409 already_linked` (message: "<institutionName> is already linked.").
- Nothing is created when any error is returned.

#### `DELETE /accounts/{accountId}`

Unlink one account. This removes the account, its transactions, and its holdings. When the user's last investment account is removed, the investment performance history goes too. The Accounts page unlinks a whole institution by calling this once for each of its accounts.

- **Auth:** yes
- **204** on success.
- **Errors:** `401`; `404 not_found` (unknown ID, or another user's account).

#### `POST /accounts/refresh`

Manual refresh of all the user's linked accounts (Scope FR3).

- **Auth:** yes
- **Body:** none
- **200:** `RefreshResult`: `{ refreshedAt, accounts }`. Accounts that were `ok` or `stale` get `status: "ok"` and `lastSyncedAt = refreshedAt`. Accounts with `status: "error"` keep it until the user relinks. A refresh can't repair a broken connection.
- **503 `aggregator_unavailable`** ("We couldn't reach your bank. Showing your last successful update."). **NFR-REL-001 / UC-DASH-01 alt 4a: last-known-good data.** Before responding, mark each `ok` account `status: "stale"` (leave `error` accounts as `error`). **Keep** their balances, transactions, and original `lastSyncedAt`. Every endpoint then keeps serving that data, and `GET /summary` reports `stale: true`, so the UI shows "Last successful update <time>" instead of an error page.

### 3.4 Transactions

Requirements: DATA-TXN, UC-DASH-01, SRS 1.3 "Manual transaction categorization", Scope FR5. Client: [`src/api/transactions.ts`](../src/api/transactions.ts).

#### `GET /transactions`

- **Auth:** yes
- **Query** (`TransactionQuery`; all optional and combined with AND):

  | Param | Type | Filter |
  | --- | --- | --- |
  | `accountId` | string | Only this account's transactions. |
  | `category` | `CategoryId` | Only this category. |
  | `search` | string | Case-insensitive substring match on `description` + `merchantName`. |
  | `from` | `YYYY-MM-DD` | `date >= from` (inclusive). |
  | `to` | `YYYY-MM-DD` | `date <= to` (inclusive). |
  | `page`, `pageSize` | int | See [§1.10 Pagination](#110-pagination). |

- **200:** `TransactionPage`, sorted newest first.

#### `PATCH /transactions/{id}`

Manually change a transaction's category.

- **Auth:** yes
- **Body:** `UpdateTransactionInput`: `{ "category": CategoryId }`. Any of the 13 categories, including `income` and `transfer`.
- **200:** The updated `Transaction`, with `categorySource: "user"`. The new category takes effect in the summary and in budget totals immediately.
- **Errors:** `401`; `422 validation_error`; `404 not_found`.
- **Ordering:** the frontend never has two PATCHes for the same transaction in flight. They are sent one at a time, in the order the user chose, so the last request received is the user's final choice (last write wins). A category changed with the arrow keys or type-ahead is sent only when the user presses Enter or moves away from the picker, not on every key press.

### 3.5 Summary and investments

Requirements: UC-DASH-01 step 6, Charter G-01, Scope FR6–FR8, NFR-REL-001. Client: [`src/api/summary.ts`](../src/api/summary.ts). Totals are computed **server-side**; see [§5](#5-data-definitions) for the exact definitions.

#### `GET /summary?range=7d|30d|90d|12m`

- **Auth:** yes
- **Query:** `range`, one of `7d`, `30d`, `90d`, `12m` (Scope FR7: week / month / year, plus a quarter). Defaults to `30d`. The mock treats an unknown value as `30d`.
- **200:** `Summary`. A user with no linked accounts still gets a valid summary: zero totals, an empty `spendingByCategory`, zero-valued `cashflow` and `netWorthHistory` points, `lastSyncedAt: null`, and `stale: false`.

#### `GET /investments`

- **Auth:** yes
- **200:** `Investments`. With no investment account, the mock returns `totalValueCents: 0` and empty `allocation`, `holdings`, and `performance`.

### 3.6 Budgets

Requirements: UC-BUD-01 (budgets with a 95% early warning), FR-BUD-003 (amount must be > 0), DATA-BUD, Scope FR15/FR16. Client: [`src/api/budgets.ts`](../src/api/budgets.ts).

A budget is stored as **(category, monthly limit)**. It applies to every month; it is not stored per month. Spent, ratio, level, and the AI tip are computed **server-side** for the requested month. A user has at most one budget per category.

#### `GET /budgets?month=YYYY-MM`

- **Auth:** yes
- **Query:** `month` (optional). Defaults to the current month.
- **200:** `BudgetList`: `{ month, items: BudgetStatus[] }`. The status of each of the user's budgets for that month.
- **Errors:** `401`; `422 validation_error` with `fieldErrors.month` when `month` isn't `YYYY-MM`.

#### `POST /budgets`

- **Auth:** yes
- **Body:** `CreateBudgetInput`: `category` (one of the 11 **spending** categories; not `income` or `transfer`) and `limitCents` (an integer > 0).
- **201:** The new budget's `BudgetStatus` for the **current** month.
- **Errors:** `401`; `422 validation_error` (for example `fieldErrors.limitCents` for 0 or a negative amount); `409 budget_exists` with `fieldErrors.category`.
- **FR-BUD-003:** validate **before** writing anything. A rejected request must not create a partial record.

#### `PATCH /budgets/{id}`

- **Auth:** yes
- **Body:** `UpdateBudgetInput`: `{ "limitCents": int > 0 }`. The category can't be changed; delete the budget and create a new one instead.
- **200:** The updated `BudgetStatus` for the current month.
- **Errors:** `401`; `422 validation_error`; `404 not_found`.

#### `DELETE /budgets/{id}`

- **Auth:** yes
- **204** on success.
- **Errors:** `401`; `404 not_found`.

### 3.7 AI plan

Requirements: Charter G-02, F-03, SC-03; Scope FR10, FR11, FR14; INT-002; FR-LLM-001/002; NFR-PERF-001; Scope NFR15. Client: [`src/api/insights.ts`](../src/api/insights.ts). See also [§6](#6-ai-requirements).

#### `GET /insights/plan`

- **Auth:** yes
- **200:** The user's **latest** `FinancialPlan`.
- **Errors:** `401`; `404 not_found` ("No plan has been generated yet."). The frontend treats this 404 as "no plan yet", not as a failure.

#### `POST /insights/plan`

Generate a plan, or regenerate it, from the user's current masked and aggregated data.

- **Auth:** yes
- **Body:** none
- **201:** The new `FinancialPlan`. It **replaces** the previous plan, and the next `GET /insights/plan` returns it.
- **Errors, in the mock's order:** `401`; `503 llm_unavailable` (the previous plan, if any, is kept untouched); `409 no_accounts`.
- **Latency target:** 15 s at p95 (NFR-PERF-001). The frontend shows progress the whole time and keeps the previous plan readable.
- When the user's `aiUsesProfile` preference is `false`, leave risk tolerance, goals, and the self-reported monthly income out of the LLM context (the plan then estimates income from deposits and keeps the default step order), and return `investmentComment.riskTolerance: null`.

### 3.8 Assistant

Requirements: UC-LLM-01 (inline assistant, including alt flow 3a), FR-LLM-001/002, Scope FR12, Scope FR14. Client: [`src/api/assistant.ts`](../src/api/assistant.ts). The panel opens from the "Ask AI" button on every signed-in page.

#### `GET /assistant/messages`

- **Auth:** yes
- **200:** `ChatHistory`: `{ "items": ChatMessage[] }`, oldest first. User messages have `disclaimer: null`. Assistant messages carry the disclaimer.

#### `POST /assistant/messages`

- **Auth:** yes
- **Body:** `SendMessageInput`: `{ "content": string }`, trimmed, 1–1000 characters.
- **201:** `SendMessageResult`: `{ userMessage, reply }`. Persist **both** messages and append them to the history. `reply.role` is `"assistant"` and `reply.disclaimer` is the AI disclaimer. `userMessage.disclaimer` is `null`.
- **Errors:** `401`; `422 validation_error`; `503 llm_unavailable` ("AI assistant is temporarily unavailable.") with **nothing persisted**: the history stays exactly as it was, and the UI keeps the unsent text so the user can retry.
- A user with no linked accounts is **not** an error here. The assistant replies that no accounts are linked yet.

#### `DELETE /assistant/messages`

- **Auth:** yes
- **204:** Clears this user's whole conversation.

---

## 4. Schemas

Types: `cents` = integer cents; `datetime` = ISO timestamp with an offset; `date` = `YYYY-MM-DD`; `month` = `YYYY-MM`. `T | null` means the key is **always present** and may be `null`.

### 4.1 Enumerations

| Name | Values |
| --- | --- |
| `CategoryId` | `income`, `housing`, `groceries`, `dining`, `transportation`, `utilities`, `subscriptions`, `shopping`, `health`, `entertainment`, `travel`, `transfer`, `other` |
| `SpendingCategoryId` (budgetable) | Every `CategoryId` **except** `income` and `transfer` (11 values) |
| `RiskTolerance` | `conservative`, `moderate`, `aggressive` |
| `GoalId` | `emergency_fund`, `pay_off_debt`, `save_for_home`, `retirement`, `invest_more`, `reduce_spending`, `travel`, `education` |
| `AccountType` | `checking`, `savings`, `credit`, `investment` |
| `AssetClass` | `stocks`, `bonds`, `cash`, `other` |
| `SummaryRange` | `7d`, `30d`, `90d`, `12m` |

### 4.2 Users and preferences

**`User`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | |
| `email` | string | Valid email. |
| `displayName` | string | |
| `createdAt` | datetime | |
| `onboardingComplete` | boolean | `false` until the onboarding questionnaire is finished. The app routes such users to `/onboarding`. |
| `riskTolerance` | `RiskTolerance \| null` | |
| `goals` | `GoalId[]` | |
| `monthlyIncomeCents` | `cents \| null` | Self-reported. |

```json
{
  "id": "usr_demo",
  "email": "demo@auraeconomics.test",
  "displayName": "Jordan Rivera",
  "createdAt": "2026-03-21T14:02:11.000Z",
  "onboardingComplete": true,
  "riskTolerance": "moderate",
  "goals": ["emergency_fund", "reduce_spending", "invest_more"],
  "monthlyIncomeCents": 520000
}
```

**`RegisterInput`**: `displayName` (string, trimmed, 1–60), `email` (email), `password` (10–128 chars, ≥ 1 letter, ≥ 1 digit).

**`LoginInput`**: `email` (email), `password` (string, ≥ 1 char).

**`UpdateProfileInput`** (every field optional): `displayName` (string, trimmed, 1–60), `riskTolerance` (`RiskTolerance`), `goals` (`GoalId[]`, at most 8), `monthlyIncomeCents` (`cents`, 0–100,000,000, i.e. at most $1,000,000 a month, or `null`. Above the cap: "That looks too high for one month. Check for extra zeros."), `onboardingComplete` (boolean).

**`Preferences`**

| Field | Type | Meaning |
| --- | --- | --- |
| `budgetAlertsEnabled` | boolean | Show the 95% budget alerts and tips (UC-BUD-01). This only affects the UI; budget `level` is computed either way. |
| `aiUsesProfile` | boolean | Include risk tolerance, goals, and the self-reported monthly income in the masked AI context. |
| `refreshCadence` | `"daily" \| "manual"` | Daily scheduled refresh, or manual only (Scope FR3). |

**`UpdatePreferencesInput`**: any subset of `Preferences`.

### 4.3 Accounts and linking

**`Account`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | |
| `institutionId` | string | e.g. `ins_mock_platypus` in the mock. |
| `institutionName` | string | e.g. "First Platypus Bank". |
| `name` | string | e.g. "Everyday Checking". |
| `mask` | string | Last 2–4 characters only, `^[A-Za-z0-9]{2,4}$`. |
| `type` | `AccountType` | |
| `currentBalanceCents` | cents | For `credit`, positive = owed. |
| `availableBalanceCents` | `cents \| null` | |
| `currency` | `"USD"` | The only allowed value. |
| `status` | `"ok" \| "stale" \| "error"` | `ok` = fresh. `stale` = the last refresh failed, so the data is last-known-good (NFR-REL-001). `error` = the user needs to relink. |
| `lastSyncedAt` | datetime | When this account's data last refreshed successfully. |

```json
{
  "id": "acc_1x9k2p",
  "institutionId": "ins_mock_platypus",
  "institutionName": "First Platypus Bank",
  "name": "Rewards Credit Card",
  "mask": "4821",
  "type": "credit",
  "currentBalanceCents": 84213,
  "availableBalanceCents": null,
  "currency": "USD",
  "status": "ok",
  "lastSyncedAt": "2026-10-07T13:45:00Z"
}
```

**`AccountList`**: `{ items: Account[] }`

**`LinkToken`**: `linkToken` (string), `expiresAt` (datetime), `environment` (`"sandbox" \| "development" \| "production"`).

**`ExchangeInput`**: `publicToken`, `institutionId`, `institutionName` (all non-empty strings).

**`ExchangeResult`**: `{ accounts: Account[] }`

**`RefreshResult`**: `{ refreshedAt: datetime, accounts: Account[] }`

### 4.4 Transactions

**`Transaction`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | |
| `accountId` | string | |
| `date` | date | Calendar date, not a timestamp. |
| `description` | string | |
| `merchantName` | `string \| null` | |
| `amountCents` | cents | Negative = money out, positive = money in. |
| `category` | `CategoryId` | Unknown values are shown as `other`. |
| `categorySource` | `"auto" \| "user"` | `auto` = categorized by the system; `user` = manual override (Scope FR5). |
| `pending` | boolean | |

**`TransactionPage`**: `items` (`Transaction[]`), `page` (int ≥ 1), `pageSize` (int ≥ 1), `total` (int ≥ 0).

**`TransactionQuery`** (query string): `accountId`, `category`, `search`, `from`, `to`, `page`, `pageSize`. All optional.

**`UpdateTransactionInput`**: `{ category: CategoryId }`

### 4.5 Summary and investments

**`Summary`**

| Field | Type | Meaning |
| --- | --- | --- |
| `asOf` | datetime | When the summary was computed. |
| `lastSyncedAt` | `datetime \| null` | The **oldest** `lastSyncedAt` across linked accounts; `null` when none are linked. |
| `stale` | boolean | `true` when any account's `status` isn't `ok`, meaning this is last-known-good data. Because it is also `true` for `error` accounts, clients tell the two apart with `GET /accounts`. The frontend shows a separate "A connection needs attention" alert (linking to /accounts, no retry) for `error`, and shows the last-known-good banner with Try again only for `stale` accounts or an aggregator outage. |
| `range` | `SummaryRange` | Echo of the request. |
| `netWorthCents` | cents | `cashCents + investmentsCents − debtCents` (current balances). |
| `cashCents` | cents | Sum of checking and savings balances. |
| `investmentsCents` | cents | Sum of investment-account balances. |
| `debtCents` | cents | Sum of credit balances (positive = owed). |
| `incomeCents` | cents | Income **within the range**. |
| `spendingCents` | cents | Spending **within the range** (positive). |
| `spendingByCategory` | `{ category, amountCents }[]` | Spending within the range per category: positive amounts, sorted largest first, excluding `income` and `transfer`. Categories with no spending are left out. |
| `cashflow` | `{ month, incomeCents, spendingCents }[]` | The **last 6 calendar months**, including the current partial month, oldest first. Not affected by `range`. |
| `netWorthHistory` | `{ date, netWorthCents }[]` | Weekly points, oldest first. Not affected by `range`. (The mock returns 26 points, about 6 months, ending today.) |

**`Investments`**

| Field | Type | Meaning |
| --- | --- | --- |
| `asOf` | datetime | |
| `totalValueCents` | cents | Sum of the holdings' `valueCents`. |
| `allocation` | `{ assetClass, valueCents, ratio }[]` | `ratio` is between 0 and 1 (`valueCents / totalValueCents`). The mock includes only asset classes with a value > 0, so the ratios add up to 1. |
| `holdings` | `Holding[]` | |
| `performance` | `{ date, valueCents }[]` | Weekly portfolio value, oldest first. Empty when there is no investment account. |

**`Holding`**: `id`, `accountId`, `symbol`, `name` (strings); `assetClass` (`AssetClass`); `quantity` (number, may be fractional); `priceCents`, `valueCents` (cents); `costBasisCents` (`cents \| null`).

### 4.6 AI outputs

**`AiText`**: any short AI-generated text. It always carries the disclaimer it must be displayed with (Scope FR14).

| Field | Type |
| --- | --- |
| `text` | string |
| `generatedAt` | datetime |
| `disclaimer` | string |

### 4.7 Budgets

**`BudgetStatus`**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | |
| `category` | `CategoryId` | Always a spending category in practice. |
| `limitCents` | cents > 0 | |
| `month` | month | The month this status describes. |
| `spentCents` | cents ≥ 0 | Spending in this category during `month`. |
| `ratio` | number ≥ 0 | `spentCents / limitCents`. **Can be above 1.** |
| `level` | `"ok" \| "warning" \| "exceeded"` | See [§5.4](#54-budget-levels-and-the-ai-tip). |
| `recommendation` | `AiText \| null` | The LLM's tip. Present only when `level` isn't `ok` **and** the AI is available. |
| `createdAt` | datetime | |

```json
{
  "id": "bud_3f9a0c1d",
  "category": "dining",
  "limitCents": 25000,
  "month": "2026-10",
  "spentCents": 24125,
  "ratio": 0.965,
  "level": "warning",
  "recommendation": {
    "text": "You've used 96% of your $250 dining out budget with 24 days left this month. …",
    "generatedAt": "2026-10-07T15:00:00Z",
    "disclaimer": "This is an AI-generated educational summary, not licensed financial advice."
  },
  "createdAt": "2026-09-17T15:00:00Z"
}
```

Tips word the days left the same way the budget card does: "on the last day of the month", "with 1 day left this month", or "with N days left this month". Percentages are rounded **down** (0.965 → 96%), so no label reaches the 95% warning before the status does.

**`BudgetList`**: `{ month: month, items: BudgetStatus[] }`

**`CreateBudgetInput`**: `category` (`SpendingCategoryId`), `limitCents` (int > 0).

**`UpdateBudgetInput`**: `limitCents` (int > 0).

### 4.8 Financial plan

**`FinancialPlan`**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | |
| `generatedAt` | datetime | |
| `dataAsOf` | datetime | When the underlying account data was last synced. The plan reasons only from that data. (The mock uses the oldest `lastSyncedAt`.) |
| `model` | string | LLM model identifier (NFR15). The mock sends `"mock-llm"`. |
| `promptVersion` | string | Version of the prompt template that produced this plan (NFR15). The mock sends `"plan-v2"` (v2: goals order the steps; a self-reported income replaces the estimate from deposits). |
| `summary` | string | Plain-language overview of the user's financial health. |
| `healthLabel` | `"needs_attention" \| "on_track" \| "strong"` | Overall label. (The mock derives it from the 90-day savings rate: < 5% → `needs_attention`, < 15% → `on_track`, otherwise `strong`. That is a reference heuristic, not a requirement.) |
| `patterns` | `{ id, text, trend, category }[]` | Notable patterns. `trend` is `"up" \| "down" \| "flat"`; `category` is `CategoryId \| null`. The mock returns at most 4. |
| `steps` | `{ id, priority, title, detail, area }[]` | Prioritized actions. `priority` is an int ≥ 1 (the mock numbers them 1…n in order); `area` is `"savings" \| "spending" \| "investing" \| "debt"`. |
| `savingsGoal` | object | `title`, `targetCents`, `currentCents`, `monthlyContributionCents`, `targetDate` (date), `rationale`. |
| `spendingAdjustment` | object | `category` (`CategoryId`), `currentMonthlyCents`, `suggestedMonthlyCents`, `rationale`. |
| `investmentComment` | object | `riskTolerance` (`RiskTolerance \| null`) and `text`. |
| `disclaimer` | string | The AI disclaimer. |

**SC-03 / Scope FR11:** every plan **must** include all three of `savingsGoal`, `spendingAdjustment`, and `investmentComment`.

### 4.9 Assistant chat

**`ChatMessage`**: `id` (string), `role` (`"user" \| "assistant"`), `content` (string), `createdAt` (datetime), `disclaimer` (`string \| null`; set on assistant messages, `null` on user messages).

**`ChatHistory`**: `{ items: ChatMessage[] }`, oldest first.

**`SendMessageInput`**: `{ content: string }`, trimmed, 1–1000 characters.

**`SendMessageResult`**: `{ userMessage: ChatMessage, reply: ChatMessage }`

---

## 5. Data definitions

The backend must compute these exactly as the mock does ([`src/api/mock/compute.ts`](../src/api/mock/compute.ts)). Otherwise the dashboard, budgets, and AI text disagree with each other.

### 5.1 Spending, income, and transfers

| Term | Definition |
| --- | --- |
| **Spending** | A transaction with `amountCents < 0` whose category is **not** `income` and **not** `transfer`. Spending totals are reported as positive numbers. |
| **Income** | A transaction with `amountCents > 0` whose category **is** `income`. |
| **Transfer** | Category `transfer`: money moving between the user's own accounts, such as paying the credit card from checking. It counts as **neither** spending nor income. |

As a result, a positive amount in a spending category (a refund) is **not** subtracted from spending, and a positive amount in any category other than `income` doesn't count as income.

### 5.2 Net worth

```
cashCents        = Σ currentBalanceCents of checking + savings accounts
investmentsCents = Σ currentBalanceCents of investment accounts
debtCents        = Σ currentBalanceCents of credit accounts   (positive = owed)
netWorthCents    = cashCents + investmentsCents − debtCents
```

### 5.3 Summary ranges

| `range` | Window used for `incomeCents`, `spendingCents`, `spendingByCategory` |
| --- | --- |
| `7d` | The last 7 days, ending today (inclusive) |
| `30d` | The last 30 days, ending today (inclusive) |
| `90d` | The last 90 days, ending today (inclusive) |
| `12m` | The last 365 days, ending today (inclusive) |

Days are compared as `YYYY-MM-DD` dates. The balances (`netWorthCents`, `cashCents`, `investmentsCents`, `debtCents`), `cashflow` (always 6 calendar months), and `netWorthHistory` (always weekly) do **not** depend on `range`.

### 5.4 Budget levels and the AI tip

For a budget and a month `M`:

```
spentCents = spending (§5.1) in the budget's category, for transactions dated in month M
ratio      = spentCents / limitCents
level      = "exceeded" if ratio ≥ 1
             "warning"  if ratio ≥ 0.95      (UC-BUD-01 step 3; BUDGET_ALERT_THRESHOLD in src/lib/constants.ts)
             "ok"       otherwise
```

- `recommendation` (UC-BUD-01 step 4) is an `AiText` **only when `level` isn't `ok` and the AI is available**. Otherwise it is `null`.
- An LLM outage **never** fails the budgets endpoints. They still return `200`/`201`, with `recommendation: null`.

### 5.5 Account freshness

- `Account.status = "stale"` means the latest refresh failed and the data is last-known-good. `Summary.stale` is `true` whenever any account's status isn't `ok`.
- `Summary.lastSyncedAt` is the **oldest** account `lastSyncedAt`, so the UI's "Updated …" label never overstates freshness.

---

## 6. AI requirements

The LLM is called **server-side only**. The API key never reaches the browser. The mock's stand-in ([`src/api/mock/llm.ts`](../src/api/mock/llm.ts)) computes every figure it states from the user's data, frames them as projections, and attaches the disclaimer, so it's a good model for the real prompts. (The mock, §6.1, and the Settings page were reconciled on 2026-10-07; see [§8](#8-open-questions-for-the-backend), item 5.)

### 6.1 What the LLM sees: a masked, aggregated summary (FR-LLM-001)

Build a **structured JSON summary server-side** and send only what the left column lists. Never send raw transaction dumps, account numbers, or bank credentials. The list covers everything the required outputs need: the mock's plan, budget tips, and chat answers ([`llm.ts`](../src/api/mock/llm.ts)) use only these inputs.

| Shared with the AI | What uses it |
| --- | --- |
| Spending totals by category over recent periods: monthly averages over the last 90 days, and the last 30 days compared with earlier periods | Plan summary, patterns, savings goal, and spending adjustment; chat answers |
| Balances grouped by account type (checking, savings, credit, investment), net worth, and how many accounts are linked | Plan summary, savings goal, and debt step; chat answers |
| Monthly income (estimated from deposits) and spending totals | Plan summary, health label, and savings goal (income only when no self-reported income is shared); chat answers |
| Investment mix (percent in stocks, bonds, and cash) and total portfolio value | `investmentComment` (Scope FR11, SC-03; the Scope document's §7 lists "investment allocation" as LLM input) |
| Each budget's category, monthly limit, amount spent this month, and typical purchase size in that category | Budget tips (UC-BUD-01 step 4; UC-BUD-01 assumes "budget thresholds and category data" are sent); chat answers |
| Merchant names (no account details) for the largest purchases in the last 30 days and for recurring subscriptions, with amounts and dates | Chat answers about unusual activity and active subscriptions |
| The user's first name | The chat greeting only |
| Risk tolerance, goals, and the self-reported monthly income (`User.monthlyIncomeCents`, when set), **only when** `Preferences.aiUsesProfile` is `true` | `investmentComment` and the "investment mix" step (risk tolerance); the order of the plan's steps, with steps that serve the user's goals first (`emergency_fund`→savings, `pay_off_debt`→debt, `reduce_spending`→spending, `invest_more`→investing; other goals don't reorder); the plan summary, health label, and savings contribution, which use the self-reported income in place of the estimate from deposits and say so (income). |

| Never shared |
| --- |
| Full account numbers (only masks are stored at all) |
| Bank usernames, passwords, or any other login details |
| Any ability to move money (the app is read-only) |

**The Settings page must match this table.** [`WhatTheAiSees.tsx`](../src/features/settings/WhatTheAiSees.tsx) tells users what the AI sees, and lists every row above. Change both together, because FR-LLM-001 is verified by payload review.

### 6.2 Grounding (FR-LLM-002; R-01)

- Every number in an AI output must come from, or be computed from, the provided summary. No invented figures.
- The system prompt must tell the model to reason only from the provided data, to say when it is unsure, and to frame forward-looking numbers as **projections, not guarantees** (for example "if your income and spending stay similar").
- Outputs must never suggest that Aura Economics moves money or places trades (BR-002; Charter §1.4 and C-04). Suggest that the user act at their own bank instead. (The mock's plan says: "You can schedule this as an automatic transfer at your bank. Aura Economics is read-only and won't move money.")
- Recommended: a post-check that compares the dollar amounts in the output with the context, before returning it.

### 6.3 The disclaimer on every AI output (Scope FR14)

Every AI output carries this exact string ([`AI_DISCLAIMER`](../src/lib/constants.ts)):

> This is an AI-generated educational summary, not licensed financial advice.

It travels in `AiText.disclaimer` (budget tips), `FinancialPlan.disclaimer`, and `ChatMessage.disclaimer` (assistant replies). The UI displays it next to the output.

### 6.4 Model and prompt versioning (Scope NFR15)

`FinancialPlan.model` and `FinancialPlan.promptVersion` record which model and which prompt template produced the plan. The plan page displays them. Keep prompts versioned and swappable without redeploying the whole app, and bump `promptVersion` whenever the plan prompt changes.

### 6.5 Performance target (NFR-PERF-001)

`POST /insights/plan` should finish within **15 s at p95**. The frontend shows a progress panel the whole time. Because the frontend sets no request timeout, enforce an LLM timeout on the server and return `503 llm_unavailable` when it's exceeded.

### 6.6 `llm_unavailable` semantics (UC-LLM-01 alt 3a)

When the LLM fails, times out, or is switched off, respond `503` with `code: "llm_unavailable"` and **persist nothing**:

| Endpoint | On LLM failure |
| --- | --- |
| `POST /assistant/messages` | Store **neither** the user's message **nor** a reply. The history is unchanged, and the UI keeps the unsent question so the user can retry. |
| `POST /insights/plan` | Don't create, change, or delete any plan. The previous plan stays available from `GET /insights/plan`. |
| `GET /budgets`, `POST /budgets`, `PATCH /budgets/{id}` | **Not** an error. Return the budget status with `recommendation: null`. |

---

## 7. Verifying a backend against this contract

The frontend validates **every** 2xx response against `schemas.ts`, so pointing it at your backend works as a contract test.

**Automated,** two checks. Both drive a running backend over HTTP and validate every response with `schemas.ts`:

- [`backend/contract/check.mts`](../../backend/contract/check.mts) covers **every endpoint** (38 checks), including outages, isolation between users, and deletion. It runs against `tests/contract_server.py`, which uses stand-ins for Plaid and the LLM, so no keys are needed.
- [`src/api/contract.live.test.ts`](../src/api/contract.live.test.ts) runs the frontend's real API client: register → me → profile → preferences → logout → login → errors (including the exact validation wording) → delete. It's skipped unless enabled.

```bash
cd backend && python -m tests.contract_server          # terminal 1: listens on 127.0.0.1:8765
node --experimental-strip-types contract/check.mts     # terminal 2, from backend/ (Node 22.18+)
cd ../frontend && VITE_API_MODE=http VITE_API_BASE_URL=http://127.0.0.1:8765/api/v1 \
  VITE_CONTRACT_LIVE=1 npx vitest run src/api/contract.live.test.ts
```

**Manually,** in the browser:

1. **Start the backend** at `http://localhost:8000` with the routes under `/api/v1`, CORS configured as in [§1.8](#18-cors-http-mode), and the error handlers from [§1.9](#19-error-envelope-and-error-codes).
2. **Run the frontend in http mode** from `frontend/`:
   ```bash
   npm run dev:http          # uses .env.http (VITE_API_MODE=http)
   # a different backend URL? create .env.http.local (git-ignored) with just this line:
   #   VITE_API_BASE_URL=http://localhost:8000/api/v1
   ```
   Then open http://localhost:5173. In http mode the "Demo data" badge and the demo-account shortcut disappear.

   `.env.http.local` is loaded only by `npm run dev:http`, so tests and `npm run dev` are unaffected. Don't put `VITE_API_MODE=http` in `.env.local`: Vite loads that file in every mode, including the test mode `npm test` runs in, so the tests that need mock mode would fail.
3. **Click through every page.** Register, finish onboarding, view the dashboard, transactions, budgets, AI plan, assistant, profile, and settings.
4. **Watch for `contract_mismatch`.** When a response doesn't match the schema, the user sees "The server sent data in an unexpected format." In development, the browser console also logs `[api] Contract mismatch for <METHOD> <path>` with the zod issues (the field path and what was expected) and the raw JSON.
5. **Watch the Network tab for errors without the envelope.** They show up as "Request failed (<status>)" in the UI.
6. **Compare with the mock.** Run `npm run dev` (mock mode) side by side. The same flows should behave the same way. [`handlers.ts`](../src/api/mock/handlers.ts) is the executable reference, and [`handlers.test.ts`](../src/api/mock/handlers.test.ts) lists the behaviors worth porting to pytest:

   | Behavior | Requirement |
   | --- | --- |
   | `GET /auth/me` without a session → 401 | UC-AUTH-01/02 |
   | Wrong password → 401 `invalid_credentials`. *Not tested yet:* an unknown email must get the same 401 and message (the handler already does this). Add that case to the pytest port, and to `handlers.test.ts`. | UC-AUTH-02 |
   | Duplicate registration → 409 with `fieldErrors.email`; no password material in any `User` | UC-AUTH-01 |
   | Every read endpoint returns schema-valid data; masks are 2–4 characters | INT-001, Scope NFR3 |
   | `/summary` returns 6 `cashflow` months for every range; investment `allocation` ratios add up to 1 | Scope FR6–FR8 |
   | Budget `limitCents` of 0 or negative → 422 with `fieldErrors.limitCents`, and the budget count is unchanged | FR-BUD-003 |
   | A budget at ≥ 95% → `level: "warning"` with a `recommendation` carrying the disclaimer | UC-BUD-01 |
   | Linking the same institution twice → 409 `already_linked` | UC-DASH-01 |
   | Refresh during an aggregator outage → 503; accounts `stale`; balances and `lastSyncedAt` unchanged; `summary.stale` is true | NFR-REL-001 |
   | Chat during an LLM outage → 503 `llm_unavailable`; history length unchanged | UC-LLM-01 alt 3a |
   | `GET /insights/plan` before generating → 404; after `POST`, the plan has all three SC-03 parts, steps numbered 1…n, the disclaimer, and the same `id` on the next GET | G-02, SC-03 |
   | `DELETE /me` → `GET /auth/me` returns 401 and the old credentials no longer work | DATA-USER |

7. **Testing `/link/exchange` without the Plaid window** (optional). In http mode, "Link institution" opens the real Plaid Link (see [§3.3](#33-accounts-and-linking-plaid)); use Plaid's sandbox login `user_good` / `pass_good`. To test the endpoint on its own, create a sandbox public token with Plaid's sandbox API (`/sandbox/public_token/create`) and call the endpoint directly. Remember the `X-Requested-With: aura-economics` header.

---

## 8. Open questions for the backend

These came up while writing this document. None of them blocks starting work, but each needs a decision.

1. **Plaid masks.** *Resolved 2026-10-21:* the schema accepts 2–4 **alphanumeric** characters, matching what Plaid sends. The backend **does not import** an account whose `mask` is `null` or unusable. If none of an institution's accounts can be shown, linking returns `400 no_supported_accounts`.
2. **`status: "error"` (relink needed)** is in the contract, but the mock never produces it and there is no relink endpoint yet. Plaid's "update mode" would need a link token for an existing item. The frontend already handles `error` with a page-level "A connection needs attention" alert on the Dashboard, Budgets, Accounts, and Transactions pages. Until a relink endpoint exists, the way to relink is to unlink the institution and link it again.
3. **CSRF rejection code.** *Resolved 2026-10-21:* `403 csrf_failed` ([§1.7](#17-csrf-mitigation)).
4. **Which "today"?** *Resolved for the backend:* the current UTC date is used for ranges, months, and "current month". The mock still uses the browser's local date, so around midnight the two can differ by a day.
5. **AI context vs. what users are told.** *Resolved 2026-10-07:* §6.1 now has a "merchant names" row (the largest recent purchases and the subscriptions the mock's chat answers use), and the Settings page lists every §6.1 row. Keep the two in sync.
6. **Unlinking an institution.** *Resolved 2026-10-21:* the API removes one account at a time. When the last account of an institution is removed, the backend also removes the connection at Plaid and deletes its access token.
7. **Not in this contract yet:** the audit log (Scope NFR7, backend-only). The scheduled daily refresh behind `refreshCadence` exists as a backend job (`backend/app/jobs.py`). The client never retries a refresh on its own. The stale-data banner promises a later check only when `refreshCadence` is `daily`; for `manual` it asks the user to press Try again. Plan export (Scope FR13) is handled in the browser through print / save as PDF.
