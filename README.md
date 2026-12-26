# Job Search Operations

A structured system for tracking job applications, assessing fit, and presenting yourself clearly. Open source, bring your own AI key.

→ **GitHub:** https://github.com/koldFU5iON/resume

---

## Local development

### Prerequisites

- Node.js 20.9+ (Next.js 16 minimum; CI runs Node 24)
- npm
- Docker (for Postgres)

### 1. Clone and install

```bash
git clone https://github.com/koldFU5iON/resume.git
cd resume
npm install
```

`npm install` also downloads a Chromium build (the `puppeteer` dev dependency) used to render JavaScript-heavy job pages locally. No extra setup needed.

### 2. Configure environment

```bash
cp .env.example .env.local
```

Only three values need your attention to get running:

```env
DATABASE_URL="postgresql://taiilrd:taiilrd@localhost:5435/taiilrd"   # matches docker-compose.yml, leave as-is

BETTER_AUTH_SECRET=""        # required. Generate one: openssl rand -base64 32
BETTER_AUTH_URL="http://localhost:3000"

ENCRYPTION_KEY="dev-encryption-key-32-bytes-long!!"   # encrypts saved LLM keys; any long random string works
```

Everything else in `.env.example` is optional and can stay blank:

| Variable | What it enables | If blank |
|---|---|---|
| `GOOGLE_*`, `LINKEDIN_*`, `TWITTER_*` (`_CLIENT_ID` + `_CLIENT_SECRET`) | Social sign-in. Each provider needs both values. | Email/password only |
| `RESEND_API_KEY`, `SENDER_EMAIL` | Password-reset email | Reset emails aren't sent |
| `TYPESAFE_API_KEY` | Early job assessment ("Jev"). App-billed, not BYOK. See `docs/job-assessment.md`. | Early assessment is off |
| `JOB_ASSESSMENT_V2`, `JEV_DAILY_CALL_LIMIT` | Who gets the early assessment (`off` / `admin` / `all`) and the per-user daily cap | Defaults in `.env.example` |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Adzuna as a job-discovery source | Adzuna source unavailable |
| `CRON_SECRET` | Daily UK sponsor register import (Vercel Cron). See `docs/companies.md`. | Cron routes refuse every call |
| `GITHUB_ISSUE_TOKEN` | In-app "report an issue" | Reporting shows "not configured" |
| `CHROMIUM_EXECUTABLE_PATH`, `CHROMIUM_PACK_URL` | Chromium override for production (Vercel) | Local: bundled Chromium. Vercel: downloaded at runtime |

### 3. Start Postgres

```bash
docker compose up -d
```

Postgres 16 on `localhost:5435`.

### 4. Set up the database

```bash
npx prisma migrate deploy   # apply the migration history to the empty database
npm run db:seed             # default CV template, test user, sample jobs and profile
```

This creates a test account (admin role): **test@example.com** / **password**

This is the same path CI and production use, so your local schema matches the migration history. `npm run build` also runs `prisma migrate deploy` automatically when `DATABASE_URL` is set.

> `npm run db:reset` wipes the database and rebuilds it with `prisma db push` instead of the migration files. It's fine for a throwaway local reset, but never run it against production.

### 5. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and sign in with the test account.

### 6. Add your AI key

AI features need your own provider key. Go to **Settings → LLM** (`/dashboard/settings/llm`), pick Anthropic, OpenAI or Google, and paste a key. `GET /api/llm/ping` runs a quick round-trip with your saved key to confirm it works.

---

## Commands

```bash
npm run dev              # dev server (runs prisma generate first)
npm run build            # production build (generate + migrate deploy + next build)
npm run typecheck        # TypeScript check (no emit)
npm run lint             # ESLint
npm test                 # Vitest

npm run db:studio        # Prisma Studio in the browser
npm run db:migrate -- --name <short_description>   # create + apply a named migration
npm run db:seed          # re-run the seed (skips data that already exists)
npm run db:reset         # ⚠ local only: wipe, db push, re-seed
npm run db:push          # ⚠ prototyping only: skips migration files

docker compose down      # stop Postgres (data is kept in the postgres_data volume)
```

Every schema change needs a migration file committed with it. See [AGENTS.md](AGENTS.md) for the workflow and why `db:push` is off-limits for real changes.

---

## Stack

- **Next.js 16** App Router, `src/` directory, TypeScript strict
- **Prisma 7 + PostgreSQL** — multi-file schema in `prisma/schema/`, connection config in `prisma.config.ts`
- **Better Auth** — email/password plus optional Google, LinkedIn and X
- **Tailwind CSS v4 + shadcn/ui** — neutral palette, dark mode via `class` strategy
- **Provider-agnostic LLM layer** — users bring their own Anthropic / OpenAI / Google API key; no app-level AI costs

## Bring your own AI key

Each user adds their own API key at `/dashboard/settings/llm`. Keys are encrypted at rest (AES-256-GCM, derived from `ENCRYPTION_KEY`) and never returned to the client. The one exception is the early job assessment (Jev), which the app pays for with `TYPESAFE_API_KEY` and caps per user per day.

## Integrations

- **Job capture API** — `POST /api/jobs/capture` with a bearer token from `/dashboard/settings/api-tokens`. Spec: [docs/api-jobs-capture.md](docs/api-jobs-capture.md). Recipes for curl, Claude Code, Hermes and a bookmarklet: [docs/api-integrations.md](docs/api-integrations.md).
- **MCP server** — `POST /api/mcp`, scoped API tokens or OAuth. Setup: [docs/mcp-server.md](docs/mcp-server.md).

## More docs

- [AGENTS.md](AGENTS.md) — project conventions, module layout, schema workflow (shared by all coding agents)
- [docs/llm-layer.md](docs/llm-layer.md) and [docs/llm-usage-tracking.md](docs/llm-usage-tracking.md) — LLM layer and usage logging
- [docs/job-assessment.md](docs/job-assessment.md) — early job assessment (Jev)
- [docs/deep-dive.md](docs/deep-dive.md) — job deep dive
- [docs/companies.md](docs/companies.md) — companies and the UK sponsor register import
- [docs/releases.md](docs/releases.md) — weekly release workflow

## Contributing

Issues and PRs welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to get started and open issues for what's being worked on.
