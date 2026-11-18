# Backend task log

Scope: build the FastAPI service under `/api/v1` described by `frontend/docs/API_CONTRACT.md`. Work was done in phases, and each phase
ended with a checkpoint that had to pass before the next began. Results below are from the runs recorded at the time.

## Checkpoints

| # | Checkpoint | Gate | Result |
| --- | --- | --- | --- |
| 0 | Environment | Dependencies install with pinned versions; app imports | Passed |
| 1 | Foundation and auth | CSRF, CORS, error envelope, sessions, registration/login/logout | 19 tests passed |
| 2 | Profile and preferences | Onboarding state, preferences, account deletion | 29 tests passed (cumulative) |
| 3 | Linking and sync | Exchange, encrypted tokens, import, unlink, refresh, outage handling | 52 tests passed (cumulative) |
| 4 | Finance | Transactions, summary, investments, budgets, 95% threshold | 99 tests passed (cumulative) |
| 5 | Plan and assistant | Masking, profile gating, grounding, failure preservation | 135 tests passed (cumulative) |
| 6 | Contract conformance | Every response from the running server parsed by the frontend's zod schemas | 38 of 38 checks passed |
| 7 | Startup without providers | Real app, no Plaid or generator keys; production misconfiguration refused | Passed |
| 8 | Final | Scheduled job, provider-client tests, full suite with deprecation warnings as errors | 170 tests passed |
| 9 | Real Plaid sandbox | Real server and real Plaid sandbox with your keys: link, import, refresh | Linking, 10 accounts, transactions, holdings and refresh worked; findings below |
| 10 | Follow-up work | Card-payment rule, follow-up refresh, real Plaid Link in the frontend | 182 backend tests passed; frontend link tests 19 passed |

The contract check was itself sanity-tested: the frontend schemas were fed snake_case keys, float cents, a naive timestamp and a missing
nullable key, and rejected all four, so a pass is meaningful.

Problems found by the checkpoints and fixed:

- In-memory test database gave every connection its own empty database (connection pooling); fixed with a shared connection.
- A test arithmetic slip (portfolio total) and several tests that seeded spending before creating a budget, which cached a tip early. Fixed in the tests; the code was right.
- Prompt data included a `riskTolerance: null` key when the profile was switched off. It is now omitted entirely.
- Unlinking one account of a multi-account institution would have been undone by the next refresh. Unlinked accounts are now remembered per connection and skipped.

## Task 1: Service, models and storage

- [x] FastAPI app factory under `/api/v1` with a health route and generated docs (`app/main.py`)
- [x] Settings with startup safety checks: exact CORS origins only; production requires an encryption key and secure cookies (`app/config.py`)
- [x] Database engine, foreign keys enforced on SQLite, timezone-aware UTC datetime type (`app/db.py`)
- [x] Tables for users, sessions, preferences, bank connections, accounts, transactions, holdings, investment snapshots, budgets, cached budget tips, plans and chat messages (`app/models.py`)
- [x] Money stored as integer cents (64-bit) throughout
- [x] camelCase request and response models, strict integer cents, strict enums (`app/schemas.py`)
- [x] Deleting a user cascades to all their rows at the database level

## Task 2: Authentication and profile

- [x] Registration (email stored lowercased, duplicate check case-insensitive, race-safe), login, logout, session lookup
- [x] Argon2id password hashing; equal message and similar timing for unknown email and wrong password
- [x] httpOnly, SameSite=Lax session cookie, `Secure` configurable; only a hash of the token is stored; new session on every sign-in; idle and absolute expiry
- [x] Profile update (display name, risk tolerance, goals, monthly income, onboarding state); explicit null allowed only for income
- [x] Preferences read and partial update returning the full object
- [x] Account deletion: removes all data, disconnects Plaid connections after the data is gone, clears the cookie

## Task 3: Plaid linking and sync

- [x] Link token creation and public-token exchange (`app/routers/accounts.py`)
- [x] Access tokens encrypted at rest with key rotation support; never returned or logged (`app/security.py`)
- [x] Plaid REST client returning plain records; exact decimal-to-cents conversion; error classification (`app/services/plaid_client.py`)
- [x] Import of accounts, transactions (incremental, cursor-based, with removals) and holdings; two-phase sync so a failed fetch writes nothing (`app/services/sync.py`)
- [x] Category, account-type and asset-class mapping; sign flipped to the app's convention (`app/services/categorize.py`)
- [x] Manual category edits survive re-syncs
- [x] Refresh with last-known-good behaviour: outage marks accounts stale and keeps data; login-required marks accounts error; error accounts are not touched
- [x] Unlink one account (removes its transactions and holdings; removes the connection after its last account; clears performance history after the last investment account)
- [x] A failure after the token exchange disconnects the new Plaid connection so nothing is orphaned
- [x] Scheduled daily refresh honouring the cadence preference (`app/jobs.py`)
- [x] Placeholder in the frontend (`PlaidLinkUnavailable.tsx`) intentionally left as is; the backend side of the flow is ready

## Task 4: Finance features

- [x] Transaction list: account, category, search (case-insensitive over description and merchant, wildcard-safe), inclusive date range, newest-first with id tie-break, clamped pagination, camelCase query names
- [x] Category edit: all 13 categories, marks the transaction as user-set, flows into summary and budgets immediately
- [x] Summary: balances, net worth, income and spending for 7d/30d/90d/12m windows, spending by category, six-month cash flow, 26 weekly net-worth points rebuilt from balances
- [x] Investments: total, allocation ratios, holdings, weekly performance from recorded snapshots
- [x] Budgets: create, list by month, update, delete; one per category; limit must be a positive whole number of cents (422 with the field name, nothing written); spent, ratio and level computed per month
- [x] 95% warning and 100% exceeded levels using integer arithmetic
- [x] Budget tips cached per month and numbers; model failure never fails a budget request; one failure skips the rest of the request and pauses briefly (`app/services/finance.py`, `budget_tips.py`)

## Task 5: Plan and assistant

- [x] Masked, aggregated context builder, the only data sent to the generator (`app/services/context.py`)
- [x] Plan: numbers and structure computed on the server (savings goal, spending adjustment, investment comment, steps ordered by goals); wording generated, validated, retried once; replaces the old plan only on success (`app/services/plan.py`)
- [x] Assistant: recent turns sent as conversation, user text kept out of the instruction prompt, both messages saved together or not at all (`app/services/assistant.py`; the prompt and reply loop moved to `LLM_API/llm_api/assistant.py` in Task 9)
- [x] Required disclaimer on every generated output
- [x] Generated figures checked against supplied data; text promising that the app moves money is rejected
- [x] Profile answers shared only while `aiUsesProfile` is on; when off, income is estimated from deposits and step order is the default
- [x] Failure behaviour: previous plan kept, chat history unchanged, `503 llm_unavailable`; with no linked accounts the assistant replies normally
- [x] Model and prompt version recorded on each plan

## Task 6: Contract and security

- [x] Error envelope for validation, domain, routing and unexpected errors; field errors keyed by camelCase request field
- [x] CSRF header check on POST/PATCH/DELETE (`csrf_failed`, 403), run before authentication
- [x] CORS: exact origin, credentials, the contract's methods and headers; unknown origins refused; CORS headers present on error responses
- [x] Per-user isolation on every resource, with 404 for other users' ids
- [x] Dates `YYYY-MM-DD`, months `YYYY-MM`, timestamps UTC with `Z`
- [x] Live contract check script (`contract/check.mts`) and the server it runs against (`tests/contract_server.py`)
- [x] README with setup, configuration, Plaid steps and behaviour notes

## Decisions

| Question | Decision |
| --- | --- |
| CSRF rejection code (contract open question 3) | `csrf_failed`, status 403 |
| Which "today" (open question 4) | Current UTC date for ranges, months and the current month |
| Plaid account with no mask (open question 1) | Not imported. A placeholder would break the 2-4 character rule |
| Unlinking an institution (open question 6) | The connection is removed at Plaid after its last account is unlinked |
| Loan and non-USD accounts | Skipped. The contract has no loan type and only allows USD |
| Plan error order | If the generator is switched off, 503 comes before 409 (contract order). Otherwise 409 is checked before calling it, to avoid a pointless call |
| Plan vs chat figure checks | Plan text may only use supplied figures. Chat may also use sums and differences of two supplied figures, since users ask open-ended questions |
| Refresh across several banks | Each connection is refreshed on its own; reachable ones update, unreachable ones go stale, and the call returns 503 if any failed |

## Not done, and not verified

- **Real providers were not exercised.** There were no Plaid or generator credentials in this environment. Both clients are tested against stand-in transports shaped like the real responses; a first run against the Plaid sandbox and a real key is still needed.
- **The Plaid Link popup has not been tried in a real browser.** Its logic is covered by tests that stand in for Plaid's window, but the popup itself needs a manual run with `npm run dev:http`.
- ~~No password reset, no MFA screen in the frontend, and no recovery for a lost authenticator.~~ Done in Task 11. Sign-in throttling, lockout and MFA were added in Task 8. Two-step sign-in is optional per user; NFR4 says "MFA required for login", which is a team decision still to make.
- ~~No migration tool; tables are created at startup. Add Alembic before the schema changes in a deployed database.~~ Done in Task 12.
- The sums-and-differences allowance in chat makes the figure check weak for small dollar amounts. It is a safety net, not proof.
- ~~No per-user rate limit on the plan and chat endpoints, so a signed-in user can run up generator usage.~~ Done in Task 10 (the counters are per process, like sign-in throttling).
- A plan that needs its one retry can take two generator calls, so worst-case latency can exceed the 15 s p95 target.
- Cool-down state for budget tips is per process.
- Net-worth history holds investment value flat before the first recorded snapshot rather than inventing history.

## Task 7: Findings from the real Plaid sandbox, and follow-up work

Running the real server against Plaid's sandbox (First Platypus Bank) imported 10 accounts, 49 transactions and 13 holdings, and refreshed
cleanly. Three things only real data showed:

- [x] **Card payments counted as spending.** Plaid labels lines such as "AUTOMATIC PAYMENT - THANK YOU" as a generic loan payment, so a $2,078 payment landed in `other` spending. Loan-payment lines whose wording says they pay a card now count as transfers. Genuine loan payments (for example a student loan) stay as spending (`app/services/categorize.py`).
- [x] **Only part of the history arrived at linking.** Plaid delivers older transactions shortly after the first import (17 of 49 were present at first). The server now schedules one more pull for that bank a few seconds after linking (`POST_LINK_REFRESH_DELAY_SECONDS`). A failure of that pull is logged and changes nothing, so it never marks fresh accounts stale (`app/services/sync.py`).
- [ ] **Holdings total differs from investment balances** ($25,446 against $23,953 in the sandbox data). This is how the sandbox reports each; left as is.

Frontend:

- [x] Real Plaid Link replaces the "coming soon" dialog: link token, Plaid's window, public-token exchange, success and error states with Try again (`frontend/src/features/accounts/link/PlaidLinkDialog.tsx`). Only the public token and the institution's id and name are sent to the API.
- [x] The dialog is hidden while Plaid's window is open so a modal focus trap cannot steal focus from it; Plaid opens a moment after, so focus ends up in Plaid's window.
- [x] Loaded on demand, so Plaid's library is not in the main bundle, and the demo sandbox strings are confirmed absent from the real-backend build.
- [x] Shared step pieces (heading, actions, success view) moved to `linkParts.tsx` and used by both the simulated sandbox dialog and the real one.
- [x] Tests for the real flow replace the old "coming soon" test: token request, exchange payload, success, closing, Plaid error, token failure, exchange failure, already linked, script load failure, missing token or institution. Two deliberate breakages (an extra field in the exchange request; the dialog staying open over Plaid) were each caught.

Not caused by this work: seven frontend tests already fail on this machine at the original commit (a Windows path bug in `tokens.test.ts`, and timeouts in some dashboard and app-shell tests).

## Task 8: Merge with `integration/frontend-backend` (2026-10-21, Kalvin)

This backend replaced the interim auth-only backend on that branch, which was PR #2. Ported from it:

- [x] **Product renamed to Aura Economics.** Cookie `ae_session`, CSRF value `aura-economics`, default database `aura_economics.db`, logger names, the API title, the Plaid Link `client_name`, and the generator prompts.
- [x] **Sign-in and registration throttling** (`app/ratelimit.py`): `429 too_many_attempts` with `Retry-After`, as the contract already listed.
- [x] **Two-step sign-in (TOTP)**, an extension in contract §3.1, from Phase 1: enroll, verify, and `mfaCode` at sign-in. Codes are single-use, claimed with a conditional `UPDATE`. A lockout follows repeated failures. The secret is encrypted with `TOKEN_ENCRYPTION_KEY`, which closes the interim backend's known gap of storing TOTP secrets unencrypted.
- [x] **Startup refuses a database missing columns**, instead of failing on every request.
- [x] **The password rule and messages match the frontend form** (found by the frontend's live contract test).

Checks: 203 backend tests; `contract/check.mts` 38 of 38; the frontend's live contract test passes; frontend 359 tests. Each new protection was mutation-checked: removing it fails a test.

**Review after the merge (2026-10-21).** An adversarial review (four reviewers, each checked by a skeptic) confirmed 27 findings, about 20 of them distinct. All are fixed:

- [x] **Errors.** Errors are readable by the browser: unexpected errors become the 500 envelope inside CORS. Bodies must be JSON (415) and at most 64 KB (413). A 405 keeps `Allow`. The frontend-only `http_error` code is never sent.
- [x] **Contract input rules from the interim backend, which the merge lost.** Emails are stored as ASCII/punycode and pass the frontend's `z.email()` rule. Request bodies are strict: unknown or snake_case keys get 422. Sign-in never returns 422 for odd emails or over-long passwords. Monthly income is capped. Display names and passwords use the frontend's rules and wording.
- [x] **Throttling and MFA.** Throttling is atomic, with expired keys swept. MFA attempts are reserved atomically, so parallel requests can't exceed 5. Turning MFA on or off needs the password. There is a new `/auth/mfa/disable` endpoint. Session epochs sign out an in-progress password-only sign-in. Only ASCII digits are accepted in codes. A malformed encryption key gives 503 and refuses startup.
- [x] **Plaid.** A manual category on a pending charge survives when the charge posts. Plaid keys without an encryption key refuse startup, and linking answers 503 before Plaid opens. A bank whose token no longer decrypts is marked `error` and can be unlinked. `PLAID_ENV` must be `sandbox` or `production`.
- [x] **Plaid Link dialog.** "Try again" works after Plaid has opened and after the script failed to load.

Checks after the fixes: 236 backend tests (each fix mutation-checked), `contract/check.mts`, and the frontend's live contract test.

## Task 9: Ask AI's model calls moved into `LLM_API` (2026-10-22, Kalvin)

Everything that talks to the model moved into a new package, [`LLM_API`](../../LLM_API/README.md) (`llm_api`), which this backend installs in editable mode (`-e ../LLM_API`). The backend keeps the routes, the database and `context.py`, the boundary of what the model sees.

- [x] **Model switched** (set once, in `LLM_API/llm_api/config.py`) at `low` effort. Medium was measured at up to 9.1 s per Ask AI reply against a 12 s timeout.
- [x] **Key read from `LLM_API/APIKey.txt`** (committed for the team; the repository is private), then `APIKey.txt` at the repo root, then `ANTHROPIC_API_KEY`. `LLM_API_KEY_FILE` replaces the file locations. The key is never logged or put in a repr.
- [x] **Moved:** `app/services/llm.py` and `grounding.py` are now `llm_api.gateway` and `llm_api.grounding`. `context.figures_in` is now `llm_api.grounding.figures_in`. The Ask AI prompt and reply loop are now `llm_api.assistant`. `get_llm` is now in `app/deps.py`. Plan and budget tips keep their prompts here but call the same gateway.
- [x] **Model handling.** The gateway adds thinking room to `max_tokens` and reads only text blocks. A refusal becomes `LLMRefused`: Ask AI answers a polite fixed reply (201, saved), and the plan and tips treat it as a failure. A cut-off becomes `LLMCutOff`: Ask AI retries once for a shorter answer, and a cut-off is never shown or cached.
- [x] **The model is never named to users.** Plans record and the Plan page shows `MODEL_LABEL` (`aura-ai`) instead of the model id, which keeps NFR15's "which model and prompt" line without naming the model. The model id appears only in `LLM_API/llm_api/config.py`.
- [x] **Ask AI replies are plain text with `•` bullets**, because the chat bubble shows text as written and screen readers read it aloud.
- [x] **Review (2026-10-22).** An adversarial review ran four reviewers, each checked by a skeptic, plus 16 live calls. It confirmed 9 findings, left 3 uncertain and refuted 1, and the live calls added 3 issues. Fixed: a commented-out key in the key file no longer wins; the 401 log names the real key source; a model other than the default is logged as a warning, and the docs say to remove the old `LLM_MODEL` line from an existing `.env`; a cut-off reply is retried for a shorter answer; rejected replies are logged; the smoke check honours `LLM_*` environment variables and has `--timeout`; text in the context is marked as data; plus docs. Not changed, by design: a key file without an `sk-ant-` key yields its first value (proxy keys rely on this).

Open, for the team: the figure check allows only context figures and sums or differences of two of them, within $1. So a correct what-if ("half of $248 is $124") is rejected, while about 30% of random whole-dollar amounts up to $1,000 pass by chance. The retry note now steers what-ifs to words, which turned one such question into a correct answer in 1 of 2 live runs; the other still got 503. Changing the rule itself is a product decision (FR-LLM-002).

Checks: 232 backend tests, 60 LLM_API tests, `contract/check.mts` 38 of 38, and a live end-to-end run of Ask AI, a tip and a plan on the live model.

## Task 10: Bug fixes (2026-11-16, Alex)

Branch `bug-fixes`, from `APIUpdate`. Each change was checked against the full backend, LLM_API and frontend suites before it was committed.

- [x] **The Anthropic key is no longer in the repository.** `LLM_API/APIKey.txt` is deleted and git-ignored. The key goes in `ANTHROPIC_API_KEY` (`backend/.env`), which now wins over any local key file. **The old key is still in the git history: revoke it in the Anthropic console and issue a new one.**
- [x] **Per-user usage limits:** Ask AI (30/hour, counted only when the model is called), new plans (5/hour) and manual refreshes (10/hour) answer `429 rate_limited` with `Retry-After` past the limit.
- [x] **Refreshes of one bank no longer collide.** The follow-up after linking and a manual refresh could start from the same Plaid cursor and fail with a 500 on duplicate transactions. Refreshes now lock per connection and re-read the cursor; a cross-process clash is retried once, then `409 refresh_in_progress`. The follow-up's delay no longer holds a worker thread.
- [x] **Budget tips in parallel:** the first missing tip is generated alone (a down model still costs one call), the rest side by side.
- [x] **Ask AI retries keep the cached system prompt:** the retry note now goes in the last user turn.
- [x] **Wider figure check:** "1,200 dollars", "500 USD", "US$80", "$1.2k" and "$3 million" are now checked too; scaled figures match within their precision.
- [x] **`python -m app.jobs cleanup`** (or `daily`) deletes expired sessions.
- [x] **Docs:** reverse-proxy setup for the per-IP limits; registration revealing taken emails is a known trade-off.
- [x] **Frontend:** `vite build` requires `VITE_API_MODE` (new `build:http` and `build:demo`), so a deploy can't silently ship the mock. The Windows path bug in `tokens.test.ts` and the random timeouts are fixed: 374 of 375 pass (1 skipped live test), twice in a row, where 10-14 failed before.
- [x] **Backend:** `test_demo_seed.py` seeded at a fixed date while the API reads the real clock, so it began failing after a few weeks; it now seeds relative to today.
- [ ] **CI:** a workflow that runs the backend, LLM_API and frontend checks and an http build on every push and pull request is ready on the local `ci-workflow` branch. Pushing it needs a GitHub login with the `workflow` scope.

Still open: merging the feature branches into `main`. (Password reset, backup codes and the MFA screen: Task 11. Migrations: Task 12.)

## Task 11: Sign-in features from Scope FR18 (2026-11-16, Alex)

Branch `sign-in-features`, from `bug-fixes`. Backend, LLM_API and frontend suites all pass, and both frontend builds work (the http build contains no mock code).

- [x] **Two-step sign-in screen:** Settings → Two-step sign-in turns it on (QR code plus a typed key, then the first code and the password), shows the backup codes once (copy or download), replaces them, and turns it off. The sign-in page asks for the code when the account needs one.
- [x] **Backup codes for a lost authenticator:** ten one-time codes when two-step sign-in is turned on. They work anywhere a 6-digit code does and count toward the same lockout. Only hashes are stored (`mfa_recovery_codes` table). `GET /auth/mfa` reports how many are left; Settings warns at 3 or fewer.
- [x] **Password reset:** "Forgot password?" on the sign-in page, `/forgot-password` and `/reset-password?token=…`. The backend emails a link (SMTP settings in `.env`; without them, development servers log the email). The answer is the same whether or not the email has an account; links work once, for 30 minutes; a reset signs out every browser. Only token hashes are stored (`password_reset_tokens` table).
- [x] The mock backend implements all of it, with real TOTP codes (checked against the RFC 6238 test vectors), so demo mode works with a real authenticator app. In demo mode the reset link is shown on screen instead of emailed.
- New tables only, no changed columns, so existing local databases keep working.

Decision for the team: NFR4 says MFA is **required** for login. It is optional per user today; making it mandatory would mean sending users without it to the setup screen after sign-in.

## Task 12: Database migrations (2026-11-18, Alex)

Branch `database-migrations`, from `sign-in-features`. Closes issue #8.

- [x] Alembic (`alembic.ini`, `migrations/`), with a first migration (`0001`) generated from the models.
- [x] The server (and `python -m app.demo_seed`) runs pending migrations at startup (`app/migrate.py`). `DB_AUTO_MIGRATE=false` switches that to a check, for several processes on one database.
- [x] Databases made before migrations existed are adopted: missing tables added, marked as `0001`, data kept. Missing columns still stop startup with their names.
- [x] `tests/test_migrations.py`: the migrations build exactly the models' schema (so a model change without a migration fails the tests), they can be undone and redone, running them twice changes nothing, old databases keep their data, and the auto-migrate switch works.
- The tests themselves still build their in-memory database straight from the models, for speed; the migration tests cover the migrations.
