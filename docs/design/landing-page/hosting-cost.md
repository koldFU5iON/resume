# Hosted account: what it costs us (first pass)

Research for #403. Positioning: **currnt is open source and free to self-host; a hosted account pays a fee that covers hosting and storage.** AI stays bring-your-own-key, so model costs never land on us (except Jev, below).

Date: 2026-11-17. Figures marked *estimate* still need production data (see "Still to measure").

## What the hosted app pays for

From `.env.example`, `vercel.json` and the code, these are the only services the app pays for itself:

| Service | Used for | Billing model |
|---|---|---|
| Vercel Pro (team, shared with 6 other projects) | Hosting, functions, crons, PDF rendering (Chromium) | $20/month per seat, plus usage |
| Neon Postgres | All user data | Compute per CU-hour plus storage per GB-month |
| TypeSafe / Jev | Early job assessment (the one app-paid model) | $0.042 per million input tokens, output free (`JEV_USD_PER_MILLION_INPUT_TOKENS`) |
| Resend | Password reset email | Free up to 3,000 emails a month (100 a day) |
| Adzuna | Job board scanning | Free developer API (check the terms for commercial use) |
| Domain | `resume.devonstanton.com` today; a real domain later | About £10–15 a year |
| LLM providers | Not us: every user brings their own key | £0 to us |

## Measured: Vercel, last 30 days (Oct 17 – Nov 16, 2026)

From `vercel billing usage --group-by project`. The `resume` project accrued **$3.41**:

| Item | Cost |
|---|---|
| Build CPU minutes (616 min; our own deploys, not users) | $2.16 |
| Observability events | $0.44 |
| Fluid active CPU (2.03 h) | $0.28 |
| Function invocations (234K) | $0.14 |
| Provisioned memory (12.9 GB-h) | $0.14 |
| Storage and transfer | ~$0.25 |

**Runtime cost driven by users was about $1.25 for the month.** The Pro seat ($20.22) and Speed Insights ($6.77) are billed to the team, not to the project, and are shared across all 7 projects.

## Measured: production usage logs (queried 2026-11-17, read-only)

From `LlmUsageLog`, `JobApplication` and Postgres size stats, aggregates only.

**Users.** There are 5 accounts (signed up May–July), but **only one profile has ever made an AI call or saved a job**. Every number below is one heavy power user, almost certainly the owner. It's a good ceiling for a heavy user, but it isn't an average yet.

**Storage.** The whole database is **41 MB**. That one user has **1,569 jobs**, plus their assessments, deep dives and documents. The largest tables are JobApplication (10 MB), DiscoveredJob (6.6 MB), JobAssessment (5.6 MB), CVDocument (2.1 MB) and LlmUsageLog (2 MB). Even a very heavy user costs about **$0.015 a month** in Neon storage.

**Jobs touched per month:** 170–400 (June–November).

**Bring-your-own-key AI (the user's bill, not ours):**

| Month | Calls | Input tokens | Output tokens |
|---|---|---|---|
| 2026-06 | 1,522 | 18.8M | 0.94M |
| 2026-07 | 1,413 | 20.5M | 0.95M |
| 2026-08 | 700 | 11.9M | 0.67M |
| 2026-09 | 588 | 10.7M | 0.59M |
| 2026-10 | 667 | 9.5M | 0.46M |
| 2026-11 (to the 17th) | 798 | 12.8M | 1.33M (+732 web-search tool calls) |

That's roughly **10–20M tokens a month** for a heavy user. Last 30 days by feature: `job-fit` 4.8M input (334 calls), the three deep dive researchers 6.0M in total (about 30 runs, 64–78K tokens per call), `chat-turn` 1.4M, `cv-job-analysis` 1.2M. Models: mostly Sonnet 4.6 / 5.5, with Haiku 5.5 for fast tasks. No cache-read tokens are recorded, so prompt caching isn't being used, or isn't being reported. That's worth a look, because it would cut users' bills.

**Jev (our bill).** It only runs in November so far: **445 calls, 2.43M input tokens, about $0.10 month to date.** Input per call averages **5,460 tokens** (median 2,294; p95 13,998). The judge step averages ~11.4K tokens and verify ~1.6K. About 2 Jev calls per assessed job.

- A heavy user at the observed rate costs **~$0.20 a month**.
- The theoretical worst case is the cap (300 calls) every day: 300 × 30 × 5,460 = 49M tokens, about **$2.06 a month**.

## Unit prices (third-party sources; confirm on vendor pages)

- **Neon (Launch):** $0.106 per CU-hour; $0.35 per GB-month of storage; no monthly minimum. The Free plan gives 100 CU-hours and 0.5–1 GB per project.
- **Resend:** free for 3,000 emails a month (100 a day); Pro is $20 a month for 50K emails.
- **Payment processing** (if we charge through Stripe): UK cards cost about 1.5% + 20p per charge; international cards cost more. This is the biggest per-user cost at a low price point.

## Per-user cost model (*estimate*)

The marginal cost is pennies. Fixed costs dominate.

| Per active user per month | Typical | Heavy |
|---|---|---|
| Vercel runtime | ~$0.05 | ~$0.30 |
| Neon storage (measured: 41 MB for a 1,569-job user) | <$0.01 | ~$0.015 |
| Neon compute (scale-to-zero; shared) | ~$0.10 | ~$0.50 |
| Jev (measured 5.5K tokens per call) | ~$0.01 | ~$0.20 observed; $2.06 if the cap is maxed daily |
| Email | $0 | $0 |
| **Total** | **≈ $0.15–0.20** | **≈ $1.00 observed; ≈ $2.90 at the Jev cap** |

The Jev figures now use the measured 5,460 input tokens per call (see above).

**Fixed monthly costs, whatever the user count:** the Vercel Pro seat (~$20, shared), Neon's base compute while awake (~$5–20 *estimate*), a domain (~$1), plus Stripe's fixed fee per charge.

See "Pricing proposal" below for plan prices and margins.

## Still to measure

1. **Real multi-user averages.** There's only one active user so far. Re-run the query (`usage.cjs` in the session scratchpad; worth turning into an admin page or script) once there are beta users.
2. **The real Neon bill** for the last month, which is mostly compute. Check it in the Neon console under Billing.
3. **Resend volume** (probably tiny) and **Adzuna's commercial terms**.
4. **Prompt caching:** `cacheReadTokens` is 0 for every row. Confirm whether caching is off or just not reported.

## Open decisions

- Price point and currency (£ vs $), monthly vs annual, and whether there's a free trial or free tier.
- Whether existing users are grandfathered.
- Billing implementation (Stripe Checkout and Customer Portal) is a separate piece of work and needs its own issue.
- Landing copy is updated in `mockup.html` with **£X / month** as a placeholder until the price is set.

## Pricing proposal (revised 2026-11-17: floor of $6/month)

### Fixed monthly costs, line by line

| Item | Now | Measured? |
|---|---|---|
| Vercel Pro base seat | $20.00 | Yes (billed to the team; shared with 6 other projects but counted fully here) |
| Vercel usage for `resume` (runtime, excluding builds) | ~$1.25 | Yes (last 30 days) |
| Neon compute (Launch, scale-to-zero; ~0.25 CU × ~300 active h ≈ 75 CU-h × $0.106) | ~$8–20 | **No. Confirm on Neon console → Billing / Usage** |
| Neon storage (41 MB + history/PITR) | <$1 | Size measured; price from list |
| Resend | $0 | Free tier; only password reset sends email today. Notifications are a separate piece of work (Pro is $20/mo once over 3K/mo or 100/day) |
| Domain | ~$1 | — |
| **Total fixed now** | **~$31–43 / month** | |

### Plans: at least $6 a month kept after card fees (revised)

The rule is that what we keep after card fees must be at least $6 a month on every plan.

| Plan | Price | Per month | Discount vs 30 days | Kept after Stripe fees* | Per month kept |
|---|---|---|---|---|---|
| 30 days | **$7** | $7.00 | — | $6.45 | **$6.45** |
| 90 days | **$19** | $6.33 | 10% | $18.02 | **$6.01** |
| Annual | **$75** | $6.25 | 11% | $72.00 | **$6.00** |

\*Stripe 2.9% + $0.30 + Billing 0.7%. The fees are mostly a percentage, so the $6 floor caps the longer-plan discounts at about 10%.

- **With a merchant of record instead** (~5% + $0.50, handles VAT): **$7 / $20 / $77** keeps $6.15 / $6.17 / $6.05 a month.
- **VAT:** if prices are shown VAT-inclusive to UK/EU buyers, the floor only holds if VAT is added on top. Otherwise raise to about $8.50 / $23 / $90.

### Margin per subscriber (per month, after fees and variable costs, before fixed costs)

| | Typical (~$0.20 variable) | Heavy, measured (~$1.50) | Worst case (Jev cap daily, ~$3.50) |
|---|---|---|---|
| 30 days, $7 | $6.25 | $4.95 | $2.95 |
| 90 days, $19 | $5.81 | $4.51 | $2.51 |
| Annual, $75 | $5.80 | $4.50 | $2.50 |

**Break-even on today's ~$31–43 fixed costs: about 6–8 subscribers.**

### Growth scenarios (monthly cost, *estimate*)

| Paying users | Fixed (Vercel seat, Neon base, domain, email) | Variable (~$0.50/user blended) | Total | Revenue after fees (mix of $5.76–7.41) | Infra per user |
|---|---|---|---|---|---|
| 10 | ~$40 (Vercel $20, Neon ~$15, domain) | ~$5 | ~$45 | ~$65 | $4.50 |
| 100 | ~$70 (Neon compute rises) | ~$50 | ~$120 | ~$650 | $1.20 |
| 1,000 | ~$250 (Neon 1–2 CU always on, Resend Pro, Vercel usage) | ~$500 | ~$750 | ~$6,500 | $0.75 |

**Break-even is about 6–8 paying users.** After that, cost per user falls as the fixed costs spread. The variable costs that grow fastest are Jev (bounded by the daily cap) and Vercel function time from job hunt scans and background drains.

### Jev is cheaper than the old job-fit

`job-fit` (the user's own key, Sonnet, ~14.6K tokens per job, about $0.04–0.05 per job) stopped on 2026-11-10 when Jev took over (~13K tokens per job at $0.042/M, about **$0.0005 per job**). Early triage now costs ~1% of what it did, and the cost moved from the user's bill to ours. That's a selling point for the hosted plan.

## Built-in AI plan: $20 a month (separate SKU, see its GitHub issue)

- **What we keep:** $20 × 0.964 − $0.30 = **$18.98** after Stripe fees.
- **Hosting:** the base plan's $6 floor covers it, leaving **~$13 for AI credit and margin**.
- **Suggested split:** **$10 of AI credit included each month**, about 3.3M Sonnet 5.5 input tokens + 330K output, or a few deep dives plus everyday CV and coach use. That leaves ~$3 margin, plus whatever credit goes unused.
- **Top-ups:** sold as credit packs (e.g. $5 → $4.50 of credit after fees and margin), with a hard stop when the balance hits zero.
- **What already exists:** a per-call cost estimate (`src/modules/llm/pricing.ts`), per-job spend (`job-cost.ts`) and the usage page. **What's missing:** a credit ledger, a balance check before each call, an app-held provider key (or Vercel AI Gateway with budgets), and billing.
- **Fix first:** `claude-sonnet-4-6` isn't in the price list (it shows as unpriced), and prompt caching isn't recorded (`cacheReadTokens` = 0). Both need sorting before we sell AI by the dollar.

## Built-in AI package (separate tier, idea)

What the AI would cost us if we paid for it, at Claude list prices (Sonnet 5.5 $2/$10 per M tokens, Haiku 5.5 $0.10/$0.50, Opus 5.5 $4/$20; cache reads $0.10 on Sonnet 5.5):

| Owner's measured bring-your-own-key usage | Input | Output | At Sonnet 5.5 prices |
|---|---|---|---|
| Jun–Jul (peak) | ~20M | ~0.95M | ~$50 / month |
| Oct | 9.5M | 0.46M | ~$24 / month |
| Nov 1–17 | 12.8M | 1.3M | ~$39 (≈ $68 projected) |

The `job-fit` part of that (~4.8M input a month) has now moved to Jev, and **no prompt caching shows up** (`cacheReadTokens` is 0 everywhere). With caching on and `job-fit` gone, a heavy user is probably **$15–30 a month** in AI. A typical user might be a fifth of that, about $3–6.

That means a built-in AI tier needs a **hard monthly cap**. For example:

- **currnt + AI: $19 / month** with up to $10 of AI included, and a hard stop or top-up beyond that. Route through Vercel AI Gateway (budgets and spend reporting per key; check its current pricing/markup) and log to `LlmUsageLog` as today.
- Use Haiku 5.5 for fast tasks and Sonnet 5.5 for writing. Keep deep dives (64–78K tokens per research call) metered, or count them against the cap.
- Turning on prompt caching first will lower both the bring-your-own-key bills and this tier's cost.

## Baseline cost per operation (production, queried 2026-11-17)

Priced at list rates with **no cache discount**. Web search is assumed at $10 per 1,000 searches (not verified). One heavy user, so these are per-operation baselines, not per-user averages.

| Operation | Sample | Calls per run | Tokens in / out per run | Cost per run | p90 |
|---|---|---|---|---|---|
| **Deep dive** | 32 runs | 6.3 (3 researchers on Sonnet 5.5, structure on Haiku 5.5, synthesis on Opus 5.5) + ~23 web searches | 230K / 26K | **$0.99** | $1.31 (max $1.39) |
| — each researcher | ~30 each | 1 | 58–75K / 2.4–3.9K | $0.21–0.27 | |
| — synthesis (Opus 5.5) | 30 | 1 | 29K / 8.5K | $0.28 | |
| **CV generation** (job analysis + ATS context + generate + recruiter scan) | 3 fully attributed runs | 3–4 | 42–89K / 5–17K | **$0.20–0.70** (median $0.22) | $0.60 |
| — `cv-generate` call alone (Sonnet 4.6) | 63 calls | 1 | 17K / 3.5K | $0.10 (~$0.07 on Sonnet 5.5) | |
| **Coach turn** (Sonnet 4.6) | 1,635 turns | 1 (up to 5 tool steps) | 22K / 870 (p90 41K in, max 118K) | **$0.08** | $0.14 |
| — coach on an active day | 92 days | ~18 turns (max 95) | | **$1.47 per day** | max $6.64 per day |
| **Early assessment** (Jev, app-paid) | 445 calls | ~2 | ~13K / 0 | **$0.0005** | |

Monthly AI at list prices for the owner's account: **$35–76** (Jun–Nov). The coach and the old `job-fit` were the biggest shares before November; deep dives are now.

### What $10 of AI credit buys (current models and prompts)

| | Per $10 |
|---|---|
| Deep dives | ~10 |
| CV generations | ~45 (at $0.22) |
| Coach turns on Sonnet 4.6 | ~125 |
| Coach turns on Sonnet 5.5 (~$0.053/turn) | ~190 |
| Coach turns on **Haiku 5.5** (~$0.0026/turn) | **~3,800** |

### Coach: the main cost to control

Today (`src/app/api/chat/stream/route.ts`): up to 5 tool steps, `maxOutputTokens` 4096, the last 20 messages of history, and compaction only once input passes 50K tokens. The system prompt asks for caching, but the `chat-turn` usage row **doesn't record cache read/write tokens** (nor latency, job or run), so cache savings are invisible. That's one cause of `cacheReadTokens` = 0.

Proposed limits (tracked in the coach issue):
- Default the coach to **Haiku 5.5** for profile and CV discussion. Escalate to Sonnet only for research and assessment questions (an explicit "research" action, or a tool that runs on the `research` role).
- Lower `maxOutputTokens` to **~1,200** for normal turns, tool steps to **3**, the history window to **10–12** messages, and the compaction trigger to **~30K**.
- A daily turn or spend cap per user (needed for the AI plan; optional for bring-your-own-key).
- Record cache tokens, latency and attribution on `chat-turn` rows, the same as `complete()` does.
