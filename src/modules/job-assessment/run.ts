/**
 * The early-assessment stage machine (plan "Pipeline"):
 *
 *   claim (queued → checking; done atomically by the drain's admission, queue.ts)
 *   verify ── fail + URL ──► enrich (fetching) ──► verifyRetry ── fail ──► failed / verification
 *     │ pass                                         │ pass
 *     ▼◄─────────────────────────────────────────────┘
 *   facts (assessing) → judge → combine → complete
 *
 * When the user's AI provider is out of credit, rate limited or down at the
 * facts stage, the run carries on with GENERIC_FACTS and completes as
 * "limited" (signals.combine.limited). Those facts are never stored.
 *
 * Runs inside after(), so it never throws: every error ends the row in
 * `failed` with a failureKind and a plain-words reason. Every terminal write
 * carries completedAt, processTimeMs, queueTimeMs and stageTimings (skipped
 * stages are left out). A failed Jev or LLM call is an error, never an answer.
 *
 * Deadline: when the drain passes one, each stage starts only if the time
 * left covers that stage's worst case (STAGE_WORST_MS). Otherwise the row is
 * put back to `queued` from scratch (startedAt and partial results cleared,
 * failureKind left null) and the next drain runs it again — a run is never
 * failed just because the deadline is near, and never cut off mid-stage.
 * Re-queues are counted in `stageTimings.requeues`; after MAX_REQUEUES the
 * row fails with REQUEUE_LIMIT_REASON instead of looping forever.
 */

import { Prisma } from '@prisma/client'
import type { Questions } from '@typesafe-ai/sdk'
import { prisma } from '@/lib/db'
import { askJev, JevError, type JevResult, type JevState } from '@/modules/jev/client'
import { LLMError, providerOutage, type LLMErrorKind, type ProviderOutage } from '@/modules/llm/errors'
import { buildProfileSnapshot } from '@/modules/profile/snapshot'
import { normalizeSearchProfile } from '@/modules/search-profile/schema'
import { buildCandidateState, cutAtSentence } from './candidate-state'
import { combineAssessment, MissingAnswerError } from './combine'
import { toCountryCode } from './countries'
import { ENRICH_TIMEOUT_MS, enrichJob, VERIFY_FIELDS, type EnrichJob } from './enrich'
import { extractJobFacts, FACTS_TIMEOUT_MS } from './facts'
import {
  buildJudgePreferences,
  buildJudgeQuestions,
  buildJudgeState,
  buildVerifyQuestions,
  buildVerifyState,
  shareRoleLimit,
} from './questions'
import { DESCRIPTION_MAX_CHARS, LIMITED_NOTE, type FailureKind, type JobFacts } from './schema'
import { codeChecks, evaluateVerify, VERIFY_REASONS, type VerifyResult } from './verify'

/**
 * Per-call bound for Jev inside after(): 20s per attempt, one retry, and a
 * server Retry-After honoured only up to 5s.
 */
export const JEV_CALL_BOUNDS = { timeoutMs: 20_000, maxRetries: 1, maxRetryAfterMs: 5_000 } as const

/** Worst case for one Jev call: every attempt times out, plus the longest honoured Retry-After. */
export const JEV_CALL_WORST_MS =
  JEV_CALL_BOUNDS.timeoutMs * (JEV_CALL_BOUNDS.maxRetries + 1) + JEV_CALL_BOUNDS.maxRetryAfterMs // 45s

/** fetchPageContent: 12s raw fetch, then up to 20s of headless render plus browser start-up. */
export const PAGE_FETCH_WORST_MS = 45_000

/** DB reads and writes around one stage (status updates, profile snapshot, settings). */
const STAGE_DB_SLACK_MS = 5_000

/**
 * Worst case for each stage when every bounded call hits its bound, from the
 * per-call timeouts. Checked before the stage starts (see file header).
 * combine is pure code and the final write is one update, so neither is gated.
 */
export const STAGE_WORST_MS = {
  verify: JEV_CALL_WORST_MS + STAGE_DB_SLACK_MS, // 50s
  enrich: PAGE_FETCH_WORST_MS + ENRICH_TIMEOUT_MS + STAGE_DB_SLACK_MS, // 80s
  verifyRetry: JEV_CALL_WORST_MS + STAGE_DB_SLACK_MS, // 50s
  facts: FACTS_TIMEOUT_MS + STAGE_DB_SLACK_MS, // 35s
  judge: JEV_CALL_WORST_MS + STAGE_DB_SLACK_MS, // 50s
} as const satisfies Partial<Record<Stage, number>>

/** Re-queues allowed before the row fails with REQUEUE_LIMIT_REASON. */
export const MAX_REQUEUES = 3

export const REQUEUE_LIMIT_REASON = 'Assessment kept running out of time — re-run'

/**
 * Request size: the judge state is the candidate (≤ 32k chars, ≈ 8k tokens)
 * plus the job description cut at DESCRIPTION_MAX_CHARS (40k chars ≈ 10k
 * tokens), ≈ 18k tokens in total. Jev limits each question's context to 32k
 * tokens and the whole request to 64k; the state counts towards both, and the
 * questions add their own tokens to the request (share questions are capped by
 * MAX_SHARE_QUESTIONS). A request over either limit fails as
 * `context_exceeded`, which reads as "too long to assess".
 */

export type Stage = 'verify' | 'enrich' | 'verifyRetry' | 'facts' | 'judge' | 'combine'
/**
 * Per-stage ms, plus `requeues` (how many times the row was put back for lack
 * of time). Readers averaging stage times must skip `requeues`.
 */
export type StageTimings = Partial<Record<Stage, number>> & { requeues?: number }

/**
 * What happened to the row: `not_claimed` = the claim isn't ours any more (the
 * row isn't 'checking' with this lease token), or it couldn't be checked;
 * `requeued` = put back to `queued` because the deadline was too near.
 */
export type RunOutcome = 'not_claimed' | 'complete' | 'failed' | 'requeued'

/**
 * A row claimed by the drain's atomic admission (queue.ts `admitNextRun`):
 * status already 'checking', and `startedAt` is the claim's lease token.
 */
export interface RunClaim {
  id: string
  startedAt: Date
}

export interface RunOptions {
  /** Epoch ms by which the run must be done (from the drain). Default: none. */
  deadline?: number
}

/** Thrown before a stage that wouldn't fit in the time left. */
class OutOfTime extends Error {
  constructor(public readonly stage: keyof typeof STAGE_WORST_MS) {
    super(`Not enough time left for ${stage}`)
    this.name = 'OutOfTime'
  }
}

function priorRequeues(stageTimings: unknown): number {
  const n = (stageTimings as { requeues?: unknown } | null)?.requeues
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0
}

const JOB_SELECT = {
  id: true, url: true, title: true, company: true, jobDescription: true, countries: true, salaryBand: true,
} as const

/** Adds the wall-clock time of `fn` to `timings[stage]`, even when it throws. */
export async function timed<T>(timings: StageTimings, stage: Stage, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now()
  try {
    return await fn()
  } finally {
    timings[stage] = (timings[stage] ?? 0) + (Date.now() - t0)
  }
}

/** A failure that ends the run with a known kind and reasons. */
class RunFailure extends Error {
  constructor(public readonly kind: FailureKind, public readonly reasons: string[]) {
    super(reasons[0] ?? kind)
    this.name = 'RunFailure'
  }
}

/** Stand-in when the facts can't be read: no requirements, location or pay, so the judge asks only its generic questions. */
const GENERIC_FACTS: JobFacts = {
  requirements: [],
  location: { countries: [], mode: 'unknown', basedInRequired: false, remoteRegions: [] },
  salary: null,
  seniority: 'unknown',
  employmentType: 'unknown',
}

/** What went wrong and what to do, per LLM error kind. Never the provider's own message. */
const LLM_FAILURE_REASONS: Record<LLMErrorKind, string> = {
  not_configured: 'no AI key is set up. Add an LLM key in Settings, then re-run',
  config: "the AI model set up in Settings can't be used. Check your AI settings, then re-run",
  auth: 'your AI provider rejected the API key. Check it in Settings, then re-run',
  rate_limit: 'your AI provider is rate limiting requests. Wait a few minutes, then re-run',
  unavailable: 'your AI provider is unavailable. Re-run in a few minutes',
  safety: 'your AI provider returned no content. Re-run, or choose another model in Settings',
  invalid_output: "the AI model's answer couldn't be read. Re-run, or choose another model in Settings",
  timeout: 'it took too long. Re-run',
  unsupported: "your AI provider can't do this. Choose another model in Settings, then re-run",
  unknown: 'your AI provider returned an unexpected error. Check your provider account, then re-run',
}

/** Maps any error to a failure kind and safe, user-facing reasons (no secrets, no job text). */
export function classifyFailure(err: unknown): { kind: FailureKind; reasons: string[] } {
  if (err instanceof RunFailure) return { kind: err.kind, reasons: err.reasons }
  if (err instanceof JevError) {
    switch (err.kind) {
      case 'not_configured':
        return { kind: 'not_configured', reasons: ['The assessment service is not configured'] }
      case 'daily_cap':
        return { kind: 'daily_cap', reasons: ['Daily assessment limit reached — re-run tomorrow'] }
      case 'rate_limited':
        return { kind: 'rate_limited', reasons: ['The assessment service is busy — re-run in a few minutes'] }
      case 'overloaded':
        return { kind: 'overloaded', reasons: ['The assessment service is overloaded — re-run in a few minutes'] }
      case 'context_exceeded':
        return { kind: 'error', reasons: ['The job description and your profile are too long to assess together'] }
      default:
        return { kind: 'error', reasons: [`The assessment service failed (${err.kind})`] }
    }
  }
  if (err instanceof LLMError) {
    return {
      kind: err.kind === 'not_configured' ? 'no_llm_key' : 'error',
      reasons: [`Reading the job description failed: ${LLM_FAILURE_REASONS[err.kind]}`],
    }
  }
  if (err instanceof MissingAnswerError) {
    return { kind: 'error', reasons: ['The assessment service returned an incomplete answer'] }
  }
  return { kind: 'error', reasons: ['Unexpected error during the assessment'] }
}

/** Mutable record of what the run produced, written on every terminal path. */
interface RunContext {
  timings: StageTimings
  signals: Record<string, unknown>
  request: Record<string, unknown>
  jevModel: string | null
  enrichedFields: string[]
  facts: JobFacts | null
  factsHash: string | null
}

function recordJev(ctx: RunContext, stage: string, res: Pick<JevResult<Questions>, 'answers' | 'request' | 'model'>): void {
  ctx.signals[stage] = res.answers
  ctx.request[stage] = res.request
  ctx.jevModel = res.model
}

/** Code checks, then (only when they pass) the Jev verify request. */
async function verifyJob(profileId: string, job: EnrichJob, ctx: RunContext, stage: 'verify' | 'verifyRetry', runId: string): Promise<VerifyResult> {
  const v = { title: job.title, company: job.company, description: job.jobDescription }
  const issues = codeChecks(v)
  if (issues.length > 0) return { pass: false, reasons: issues }
  const res = await askJev(
    profileId,
    {
      state: { ...buildVerifyState({ description: cutAtSentence(job.jobDescription ?? '', DESCRIPTION_MAX_CHARS) }) },
      questions: buildVerifyQuestions(),
    },
    { feature: 'job-assessment-verify', attribution: { jobApplicationId: job.id, runId }, ...JEV_CALL_BOUNDS },
  )
  recordJev(ctx, stage, res)
  return evaluateVerify(v, res.answers)
}

/**
 * Facts with the location falling back to the job row's countries when the
 * description named none (spec §1). The stored facts stay as extracted.
 */
export function withCountryFallback(facts: JobFacts, rowCountries: readonly string[]): JobFacts {
  if (facts.location.countries.length > 0) return facts
  const codes = [...new Set(rowCountries.map((c) => toCountryCode(c)).filter((c): c is string => Boolean(c)))]
  if (codes.length === 0) return facts
  return { ...facts, location: { ...facts.location, countries: codes } }
}

const TOO_SHORT_PREFIX = VERIFY_REASONS.descriptionShort(0).split(' (')[0]

/**
 * Verification failed because the description is incomplete: Jev says it's a
 * teaser or truncated, or the code check says it's too short. Then enrichment
 * may replace it with a clearly better one from the job page.
 */
export function descriptionIncomplete(reasons: readonly string[]): boolean {
  return reasons.some((r) => r.startsWith(VERIFY_REASONS.incomplete) || r.startsWith(TOO_SHORT_PREFIX))
}

async function setStatus(id: string, status: 'fetching' | 'assessing'): Promise<void> {
  await prisma.jobAssessment.update({ where: { id }, data: { status } })
}

function json(value: unknown): Prisma.InputJsonValue | undefined {
  return value === null || value === undefined ? undefined : (value as Prisma.InputJsonValue)
}

function hasKeys(o: Record<string, unknown>): boolean {
  return Object.keys(o).length > 0
}

/**
 * Runs one assessment that the drain's admission already claimed. It only
 * proceeds while the row is still 'checking' with this claim's `startedAt`
 * (its lease token); it never claims a row itself, so a row admitted once is
 * never run twice. Never throws.
 */
export async function runJobAssessment(claim: RunClaim, opts: RunOptions = {}): Promise<RunOutcome> {
  const assessmentId = claim.id
  const startedAt = claim.startedAt
  const deadline = opts.deadline ?? Infinity
  let claimed = false
  let createdAt: Date | null = null
  let requeues = 0
  const ctx: RunContext = {
    timings: {}, signals: {}, request: {}, jevModel: null, enrichedFields: [], facts: null, factsHash: null,
  }

  const timing = () => {
    const completedAt = new Date()
    return {
      completedAt,
      processTimeMs: completedAt.getTime() - startedAt.getTime(),
      queueTimeMs: createdAt ? Math.max(0, startedAt.getTime() - createdAt.getTime()) : null,
      stageTimings: { ...ctx.timings, ...(requeues > 0 ? { requeues } : {}) } as Prisma.InputJsonValue,
    }
  }

  /** Throws OutOfTime when the stage's worst case doesn't fit before the deadline. */
  const ensureTime = (stage: keyof typeof STAGE_WORST_MS) => {
    if (deadline - Date.now() < STAGE_WORST_MS[stage]) throw new OutOfTime(stage)
  }

  const partial = () => ({
    enrichedFields: ctx.enrichedFields,
    jevModel: ctx.jevModel,
    signals: hasKeys(ctx.signals) ? json(ctx.signals) : undefined,
    request: hasKeys(ctx.request) ? json(ctx.request) : undefined,
    facts: json(ctx.facts),
    factsHash: ctx.factsHash,
  })

  try {
    const row = await prisma.jobAssessment.findFirst({
      where: { id: assessmentId, status: 'checking', startedAt },
      select: { profileId: true, jobApplicationId: true, createdAt: true, stageTimings: true },
    })
    if (!row) return 'not_claimed'
    claimed = true
    createdAt = row.createdAt
    requeues = priorRequeues(row.stageTimings)
    const { profileId } = row

    let job: EnrichJob | null = await prisma.jobApplication.findFirst({
      where: { id: row.jobApplicationId, profileId },
      select: JOB_SELECT,
    })
    if (!job) throw new RunFailure('error', ['The job no longer exists'])

    // ── Verify (→ enrich → verify again) ──
    ensureTime('verify')
    let verify = await timed(ctx.timings, 'verify', () => verifyJob(profileId, job!, ctx, 'verify', assessmentId))
    if (!verify.pass) {
      if (!job.url) throw new RunFailure('verification', verify.reasons)
      ensureTime('enrich')
      await setStatus(assessmentId, 'fetching')
      const failedVerify = verify
      const enriched = await timed(ctx.timings, 'enrich', () =>
        enrichJob(profileId, job!, { replaceDescription: descriptionIncomplete(failedVerify.reasons), runId: assessmentId }),
      ).catch((err: unknown) => {
        // Without a key nothing can be fetched; keep the verification reasons visible.
        if (err instanceof LLMError && err.kind === 'not_configured') {
          throw new RunFailure('no_llm_key', [...failedVerify.reasons, 'Add an LLM key in Settings to fetch the missing details'])
        }
        throw err
      })
      ctx.enrichedFields = enriched.filled
      if (!enriched.filled.some((f) => VERIFY_FIELDS.has(f))) {
        // Title, company and description are unchanged (countries or salary
        // alone don't change the verify result), so verifying again would
        // give the same answer.
        throw new RunFailure('verification', [...verify.reasons, ...(enriched.error ? [enriched.error] : [])])
      }
      job = enriched.job
      ensureTime('verifyRetry')
      verify = await timed(ctx.timings, 'verifyRetry', () => verifyJob(profileId, job!, ctx, 'verifyRetry', assessmentId))
      if (!verify.pass) throw new RunFailure('verification', verify.reasons)
    }

    // ── Facts ──
    ensureTime('facts')
    await setStatus(assessmentId, 'assessing')
    let facts = GENERIC_FACTS
    let limited: ProviderOutage | null = null
    try {
      const factsResult = await timed(ctx.timings, 'facts', () => extractJobFacts(profileId, job!, { jobApplicationId: job!.id, runId: assessmentId }))
      facts = factsResult.facts
      ctx.facts = factsResult.facts
      ctx.factsHash = factsResult.factsHash
    } catch (err) {
      limited = err instanceof LLMError ? providerOutage(err) : null
      if (!limited) throw err
    }

    // ── Judge ──
    ensureTime('judge')
    const judged = await timed(ctx.timings, 'judge', async () => {
      const [snapshot, settings] = await Promise.all([
        buildProfileSnapshot(profileId),
        prisma.userSettings.findUnique({ where: { profileId }, select: { searchProfile: true } }),
      ])
      const searchProfile = normalizeSearchProfile(settings?.searchProfile)
      const candidate = buildCandidateState(snapshot)
      const preferences = buildJudgePreferences(searchProfile)
      const state = buildJudgeState({
        candidate: candidate.state,
        job: {
          title: job!.title,
          company: job!.company ?? '',
          description: cutAtSentence(job!.jobDescription ?? '', DESCRIPTION_MAX_CHARS),
        },
        preferences,
      })
      // Share questions go to the newest roles only when there are too many
      // (MAX_SHARE_QUESTIONS); combine gets the same cut timeline.
      const timeline = candidate.timeline.slice(0, shareRoleLimit(facts, candidate.timeline.length))
      const questions = buildJudgeQuestions({
        facts,
        roleKeys: timeline.map((r) => r.key),
        preferences,
        dealbreakers: searchProfile.eligibility.dealbreakers,
      })
      // Plain JSON data; its interfaces just lack the index signature JevState wants.
      const res = await askJev(profileId, { state: state as unknown as JevState, questions }, {
        feature: 'job-assessment-judge', attribution: { jobApplicationId: job!.id, runId: assessmentId }, ...JEV_CALL_BOUNDS,
      })
      recordJev(ctx, 'judge', res)
      return { res, timeline, searchProfile }
    })

    // ── Combine ──
    const result = await timed(ctx.timings, 'combine', async () =>
      combineAssessment({
        // A limited run applies no location rule from the unverified row hints.
        facts: limited ? facts : withCountryFallback(facts, job!.countries),
        answers: judged.res.answers,
        timeline: judged.timeline,
        eligibility: judged.searchProfile.eligibility,
        searchProfile: judged.searchProfile,
        today: new Date(),
      }),
    )
    // Derived values with no column of their own, kept for tuning and the UI.
    ctx.signals.combine = {
      notes: limited ? [...result.notes, LIMITED_NOTE] : result.notes,
      years: result.years,
      breakdown: result.breakdown,
      ...(limited ? { limited } : {}),
    }

    // ── Persist ──
    await prisma.jobAssessment.update({
      where: { id: assessmentId },
      data: {
        ...partial(),
        status: 'complete',
        score: result.score,
        level: result.level,
        blocked: result.blocked,
        blockers: result.blockers as unknown as Prisma.InputJsonValue,
        strengths: result.strengths,
        gaps: result.gaps,
        unsettled: result.unsettled,
        ...timing(),
      },
    })
    return 'complete'
  } catch (err) {
    if (!claimed) {
      console.error('[job-assessment] claim check failed', { assessmentId, error: errorName(err) })
      return 'not_claimed'
    }
    if (err instanceof OutOfTime && requeues < MAX_REQUEUES) {
      try {
        // Back to the start: the next drain runs it from scratch. Enrichment
        // already written to the job stays (it only ever filled gaps).
        await prisma.jobAssessment.update({
          where: { id: assessmentId },
          data: {
            status: 'queued',
            startedAt: null,
            stageTimings: { requeues: requeues + 1 },
            failureKind: null,
            failureReasons: [],
            enrichedFields: [],
            jevModel: null,
            signals: Prisma.DbNull,
            request: Prisma.DbNull,
            facts: Prisma.DbNull,
            factsHash: null,
          },
        })
      } catch (writeErr) {
        // Left in progress; the 5-minute stale rule covers it.
        console.error('[job-assessment] could not re-queue', { assessmentId, error: errorName(writeErr) })
      }
      return 'requeued'
    }
    const { kind, reasons } = err instanceof OutOfTime
      ? { kind: 'error' as const, reasons: [REQUEUE_LIMIT_REASON] }
      : classifyFailure(err)
    if (kind === 'error') {
      console.error('[job-assessment] run failed', { assessmentId, error: errorName(err) })
    }
    try {
      await prisma.jobAssessment.update({
        where: { id: assessmentId },
        data: { ...partial(), status: 'failed', failureKind: kind, failureReasons: reasons, ...timing() },
      })
    } catch (writeErr) {
      console.error('[job-assessment] could not record failure', { assessmentId, error: errorName(writeErr) })
    }
    return 'failed'
  }
}

/** Error class and kind only: messages can carry provider detail or job text. */
function errorName(err: unknown): string {
  if (err instanceof JevError) return `JevError:${err.kind}`
  if (err instanceof LLMError) return `LLMError:${err.kind}`
  if (err instanceof Error) return err.name
  return typeof err
}
