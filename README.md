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
| [`backend/`](backend/) | In progress | FastAPI service. Implements the **account part** of [`frontend/docs/API_CONTRACT.md`](frontend/docs/API_CONTRACT.md): register, sign in/out, profile, preferences, account deletion. Financial features come next. Start with [`backend/README.md`](backend/README.md). |
| `Project Charter.docx` | | Despite its name, this is the **project scope document** ("Personal Finance & Banking App — Project Scope Document"), not the charter. See [Requirement documents](#requirement-documents). |

The frontend and backend meet in **one place**: the API contract. The frontend's schemas ([`frontend/src/api/schemas.ts`](frontend/src/api/schemas.ts)) are its source of truth, and [`frontend/docs/API_CONTRACT.md`](frontend/docs/API_CONTRACT.md) is the human-readable version for the backend team. ### Try it

**Frontend only** (every page, with fabricated data):

```bash
cd frontend
npm install
npm run dev     # http://localhost:5173. Use the "Use the demo account" button on the login page.
```

**Frontend + real backend** (accounts are real; pages the backend doesn't serve yet show "couldn't load"):

```bash
# terminal 1
cd backend
python -m venv venv && source venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env               # then set DATABASE_URL=sqlite:///./dev.db for local testing
uvicorn app.main:app --reload      # http://localhost:8000

# terminal 2
cd frontend
npm run dev:http                   # http://localhost:5173, talks to the backend
```

Use `localhost` (not `127.0.0.1`) for both, or the session cookie won't be sent.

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
