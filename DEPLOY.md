# Deploying Aura Economics

The live app has three parts:

| Part | Host | Config in this repo |
|---|---|---|
| Frontend (React, static files) | **Vercel** | `frontend/vercel.json` |
| Backend (FastAPI) | **Render** (free web service) | `render.yaml` |
| Database (Postgres) | **Neon** | none: the backend runs its migrations at startup |

The browser only ever talks to the Vercel address. Vercel forwards every `/api/...` request to the backend on Render
(the first rewrite in `frontend/vercel.json`), so the session cookie and the CSRF header work exactly as they do
locally, with no cross-site cookie settings. Bank data stays on **Plaid Sandbox**: fabricated data only (BR-001).

Secrets go in each host's dashboard. **Never commit them.**

## 1. Database (Neon)

1. In the Neon console, open the project (org **Aura**, project **Aura**, region `aws-us-east-2`).
2. Select **Connect**, choose the `production` branch, database `neondb`, and copy the connection string
   (`postgresql://...?sslmode=require`). Either the pooled or the direct string works.

The backend accepts `postgres://` and `postgresql://` URLs as they are. It switches them to the installed psycopg
driver itself (`app/config.py`).

## 2. Backend (Render)

1. On render.com, choose **New → Blueprint** and connect the GitHub repo `Pintized/ProjectAura`. Render reads
   `render.yaml` and creates the service `aura-economics-api`.
2. Render asks for each `sync: false` value:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | the Neon connection string from step 1 |
   | `CORS_ORIGINS` and `FRONTEND_BASE_URL` | the Vercel address from step 3, such as `https://aura-economics.vercel.app` (no trailing slash). Put a placeholder for now and fix it after step 3. |
   | `TOKEN_ENCRYPTION_KEY` | a **new** key: `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`. Don't reuse the local one, and never change it once banks are linked. |
   | `PLAID_CLIENT_ID` and `PLAID_SECRET` | the **Sandbox** keys from the Plaid dashboard |
   | `ANTHROPIC_API_KEY` | a **new** key (the old one is in git history; see issue #3) |
   | `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | the Gmail address, its 16-character app password, and `Aura Economics <that address>` |

3. Deploy. Check `https://aura-economics-api.onrender.com/api/v1/health`, which should return `{"status":"ok"}`.
   If Render gave the service a different address, put it in `frontend/vercel.json` (the `/api/:path*` destination).

## 3. Frontend (Vercel)

1. On vercel.com, choose **Add New → Project**, import `Pintized/ProjectAura`, and set **Root Directory** to
   `frontend`. Everything else comes from `frontend/vercel.json`: the build runs `npm run build:http` with
   `VITE_API_BASE_URL=/api/v1`.
2. Deploy, and note the address (for example `https://aura-economics.vercel.app`).
3. Back in Render, set `CORS_ORIGINS` and `FRONTEND_BASE_URL` to that exact address, then redeploy the backend.

Every pull request also gets its own Vercel preview link. Previews call the same backend, but sign-in only works on
the address listed in `CORS_ORIGINS`.

## 4. Check it

Run a few cases from the Test Specification on the live address: create an account (4.1.1.1), link First Platypus
Bank with `user_good` / `pass_good` (4.2.1.1), send a password reset email (4.1.4.1), and ask the assistant a question
(4.5.2.1).

## Things to know

- **Free plan sleep:** Render's free service sleeps after 15 minutes without traffic. The first request after that
  takes 30–60 seconds, so open the site a minute before a demo.
- **Daily refresh and cleanup:** `python -m app.jobs daily` (refresh linked banks, delete expired sessions) isn't
  scheduled. Render cron jobs are a paid feature. Users can still refresh by hand from the Accounts page.
- **Cost:** anyone with the address can create an account and use the assistant on the team's Anthropic key. The
  per-user limits (30 questions, 5 plans and 10 refreshes per hour) cap each account, not the total.
- **Per-IP limits** use the `X-Forwarded-For` address that Vercel and Render pass on (`--proxy-headers` in
  `render.yaml`). Someone calling the Render address directly could fake that header, so these limits are a speed
  bump rather than a guarantee.
- **Migrations** run at startup (`DB_AUTO_MIGRATE=true`). That's fine with one server process. Before running
  several, see `backend/README.md`.
