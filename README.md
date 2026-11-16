# ProjectAura: Aura Economics

**Aura Economics** (renamed from *Commerce Dash* on 2026-10-21; the Charter and SRS still use the old name) is Team Aura's CS 451 capstone project for our sponsor, **Commerce Bank**. It is a read-only personal-finance dashboard. Users link (sandbox) bank accounts, see their balances, spending, and investments, set budgets, and get plain-language AI insights and a financial plan. It is written for people who aren't finance experts.

## Team

| Member | Role |
| --- | --- |
| Ethan Nguyen | Project manager, QA |
| Alex Ghasemi | Backend and database |
| Kalvin Tran | Frontend and UX, QA, LLM prompting |

## Repository layout

| Path | Status | What's there |
| --- | --- | --- |
| [`frontend/`](frontend/) | In progress | React + TypeScript app. Runs on its own against a built-in mock backend, or against the real backend. Start with [`frontend/README.md`](frontend/README.md). |
| [`backend/`](backend/) | In progress | FastAPI service built by Alex. Implements **all of** [`frontend/docs/API_CONTRACT.md`](frontend/docs/API_CONTRACT.md): accounts and sign-in (with optional two-step codes), profile, real Plaid linking (sandbox), transactions, summary, investments, budgets, the AI plan, and the assistant. Start with [`backend/README.md`](backend/README.md). |
| [`LLM_API/`](LLM_API/) | In progress | Everything that talks to the language model: the API key lookup, the gateway, the rules that keep AI text grounded in the user's figures, and the "Ask AI" assistant's prompt and reply loop. The backend installs it as a package. Start with [`LLM_API/README.md`](LLM_API/README.md). |
| `Project Charter.docx` | | Despite its name, this is the **project scope document** ("Personal Finance & Banking App — Project Scope Document"), not the charter. See [Requirement documents](#requirement-documents). |

The frontend and backend meet in **one place**: the API contract. The frontend's schemas ([`frontend/src/api/schemas.ts`](frontend/src/api/schemas.ts)) are its source of truth, and [`frontend/docs/API_CONTRACT.md`](frontend/docs/API_CONTRACT.md) is the human-readable version for the backend team.

### Try it

**Frontend only** (every page, with fabricated data):

```bash
cd frontend
npm install
npm run dev     # http://localhost:5173. Use the "Use the demo account" button on the login page.
```

**Frontend + real backend** (real accounts; bank linking needs Plaid sandbox keys, and the AI features need an Anthropic key in `ANTHROPIC_API_KEY`):

```bash
# terminal 1 (Python 3.13)
cd backend
python3.13 -m venv .venv && source .venv/bin/activate     # Windows: py -3.13 -m venv .venv; .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt    # also installs ../LLM_API, so run it from backend/
cp .env.example .env               # then fill in TOKEN_ENCRYPTION_KEY, ANTHROPIC_API_KEY, and PLAID_* if you have them
uvicorn app.main:app --reload      # http://localhost:8000

# terminal 2
cd frontend
npm run dev:http                   # http://localhost:5173, talks to the backend
```

Use `localhost` (not `127.0.0.1`) for both, or the session cookie won't be sent. **Plaid and Anthropic keys stay in `backend/.env`**, which git ignores; never commit them, even though the repository is private. A key that was ever committed must be revoked and replaced.

## Requirement documents

The code and docs cite requirement IDs from three documents. Only one of them is in this repo so far:

| IDs | Document | In this repo? |
| --- | --- | --- |
| `UC-`, `FR-…-NNN`, `NFR-…-NNN`, `INT-`, `DATA-`, `BR-` | Software Requirements Specification (SRS) | No. Ask Ethan for the current version. |
| `G-`, `OBJ-`, `F-`, `SC-`, `C-`, `R-` | Project charter | No. Ask Ethan for the current version. |
| `Scope FRn`, `Scope NFRn` | Project scope document | Yes: `Project Charter.docx` |

Adding PDF exports of the charter and the SRS (for example under `docs/`) would let everyone look up IDs without leaving the repo.

## Project rules

- **Read-only** (BR-002). Aura Economics never moves money, pays bills, or places trades. No feature, endpoint, or AI answer may suggest otherwise.
- **Fabricated data only** (BR-001). Use the mock backend's generated data or the Plaid **sandbox**. Never use real bank accounts, real credentials, or real customer data, including in tests, screenshots, and demos.
- **AI is labeled.** Every AI-generated output carries the disclaimer "This is an AI-generated educational summary, not licensed financial advice." The LLM only receives a masked, aggregated summary of the user's data, never account numbers or bank logins.
