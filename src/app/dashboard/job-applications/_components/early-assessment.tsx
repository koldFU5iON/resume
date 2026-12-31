'use client'

import { useState, useTransition, type ReactNode } from "react"
import Link from "next/link"
import {
  Ban,
  Check,
  CircleAlert,
  CircleHelp,
  Gauge,
  Info,
  Loader2,
  RotateCw,
  ScanSearch,
  TriangleAlert,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover"
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { rerunJobAssessment } from "@/modules/job-assessment/actions"
import type { AssessmentView } from "@/modules/job-assessment/queries"
import { LIMITED_NOTE, type Blocker } from "@/modules/job-assessment/schema"
import type { DeepDiveAccess } from "@/modules/deep-dive/access"
import type { DeepDiveSummary } from "@/modules/deep-dive/queries"
import { DeepDiveButton, useDeepDiveAccess } from "./deep-dive-button"
import { notifyAssessmentStarted } from "./assessment-poller"
import { ScoreHeader, ScorePill } from "./score-display"
import {
  ATTENTION_TEXT_STYLE,
  EARLY_GAUGE_COLORS,
  EARLY_TEXT_STYLES,
  IN_PROGRESS_LABEL,
  blockerItems,
  earlyAriaLabel,
  earlyHeading,
  earlyPillText,
  earlyPillTitle,
  earlyTone,
  enrichmentNote,
  failureSummary,
  footerLine,
  isAssessmentInProgress,
  isAwaitingRerun,
  yearsGapItems,
} from "./early-assessment-view"

type EarlyAssessmentProps = {
  jobId: string
  assessment: AssessmentView | null
  /** The early assessment is on for this user (decided on the server): shows Assess and Re-run. */
  enabled: boolean
  /** Where to edit the job, shown when the run failed because its details are too thin. Omit where an Edit button is already on screen. */
  editHref?: string
  /** The job's deep dive, if any. */
  deepDive?: DeepDiveSummary | null
  /** Shows the Deep dive action on complete assessments. Defaults to the DeepDiveAccessProvider's; hidden with neither. */
  deepDiveAccess?: DeepDiveAccess
}

/** Jev's confidence (0–1) as a word; the cut-offs are display-only and don't affect the score. */
function confidenceLabel(c: number): string {
  return c >= 0.75 ? 'high' : c >= 0.5 ? 'medium' : 'low'
}

/**
 * Early assessment (Jev) pill, the job's fit score (it replaces the deprecated
 * JobFit pill wherever the feature is on). Works the same way as JobFit did:
 * desktop opens a Popover, mobile a bottom Drawer, both with
 * EarlyAssessmentDetail inside. Runs in progress show a spinner; the
 * AssessmentPoller on the page refreshes them.
 */
export function EarlyAssessment({ jobId, assessment, enabled, editHref, deepDive, deepDiveAccess: accessProp }: EarlyAssessmentProps) {
  const contextAccess = useDeepDiveAccess()
  const deepDiveAccess = accessProp ?? contextAccess ?? undefined
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [isRerunning, startRerun] = useTransition()
  // Id of the run that was current when Re-run succeeded (see isAwaitingRerun).
  const [rerunFrom, setRerunFrom] = useState<string | null | undefined>(undefined)
  const showQueued = isRerunning || isAwaitingRerun(rerunFrom, assessment?.id)

  function closeDetail() {
    setPopoverOpen(false)
    setDrawerOpen(false)
  }

  function handleRerun() {
    if (isRerunning) return
    const from = assessment?.id ?? null
    closeDetail()
    startRerun(async () => {
      const result = await rerunJobAssessment(jobId)
      if (result.ok) {
        setRerunFrom(from)
        notifyAssessmentStarted()
      } else {
        toast.error(result.error)
      }
    })
  }

  if (showQueued) return <InProgressPill status="queued" />

  if (!assessment) {
    if (!enabled) return null
    return (
      <button
        type="button"
        onClick={handleRerun}
        title="Run the early assessment"
        aria-label="Run the early assessment"
        className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Gauge size={12} aria-hidden="true" />
        Assess
      </button>
    )
  }

  if (isAssessmentInProgress(assessment)) {
    return <InProgressPill status={assessment.status as keyof typeof IN_PROGRESS_LABEL} />
  }

  const detail = (
    <EarlyAssessmentDetail
      view={assessment}
      enabled={enabled}
      onRerun={handleRerun}
      editHref={editHref}
      jobId={jobId}
      deepDive={deepDive}
      deepDiveAccess={deepDiveAccess}
    />
  )

  return (
    <>
      {/* Desktop: popover — hidden below sm breakpoint */}
      <span className="max-sm:hidden">
        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
          <PopoverTrigger
            aria-label={earlyAriaLabel(assessment, 'Click')}
            title={earlyPillTitle(assessment)}
            className="rounded-md hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <EarlyPill view={assessment} />
          </PopoverTrigger>
          <PopoverContent className="w-96 max-h-[min(28rem,80vh)] overflow-y-auto">
            {detail}
          </PopoverContent>
        </Popover>
      </span>

      {/* Mobile: bottom drawer — hidden at sm and above */}
      <span className="sm:hidden">
        <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
          <DrawerTrigger
            aria-label={earlyAriaLabel(assessment, 'Tap')}
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <EarlyPill view={assessment} />
          </DrawerTrigger>
          <DrawerContent aria-describedby={undefined}>
            <DrawerTitle className="sr-only">
              Early assessment: {assessment.status === 'failed' ? 'needs attention' : `${earlyHeading(assessment)}, ${assessment.score}/10${assessment.limited ? ', limited triage' : ''}`}
            </DrawerTitle>
            <div className="overflow-y-auto px-4 pb-6 pt-2">
              {detail}
            </div>
          </DrawerContent>
        </Drawer>
      </span>
    </>
  )
}

// No role="status": during a batch every row would announce each poll.
function InProgressPill({ status }: { status: keyof typeof IN_PROGRESS_LABEL }) {
  return (
    <ScorePill className="font-normal text-muted-foreground">
      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
      <span className="sr-only">Early assessment: </span>
      {IN_PROGRESS_LABEL[status]}
    </ScorePill>
  )
}

function EarlyPill({ view }: { view: AssessmentView }) {
  if (view.status === 'failed') {
    return (
      <ScorePill className={ATTENTION_TEXT_STYLE}>
        <TriangleAlert size={12} aria-hidden="true" />
        Needs attention
      </ScorePill>
    )
  }
  const tone = earlyTone(view)
  return (
    <ScorePill className={cn("tabular-nums", EARLY_TEXT_STYLES[tone])}>
      {view.blocked
        ? <Ban size={12} aria-hidden="true" />
        : <Gauge size={12} aria-hidden="true" />}
      {earlyPillText(view)}
    </ScorePill>
  )
}

type EarlyAssessmentDetailProps = {
  view: AssessmentView
  enabled: boolean
  onRerun: () => void
  editHref?: string
  jobId?: string
  deepDive?: DeepDiveSummary | null
  deepDiveAccess?: DeepDiveAccess
}

export function EarlyAssessmentDetail({ view, enabled, onRerun, editHref, jobId, deepDive, deepDiveAccess }: EarlyAssessmentDetailProps) {
  const failed = view.status === 'failed'
  const blockers = blockerItems(view.blockers)
  const yearsGaps = yearsGapItems(view.blockers)
  const enrichment = enrichmentNote(view)
  const summary = failed ? failureSummary(view.failureKind) : null
  const reasons = view.failureReasons.filter((r) => r !== summary)
  // The limited banner already says what LIMITED_NOTE says.
  const notes = view.limited ? view.notes.filter((n) => n !== LIMITED_NOTE) : view.notes

  return (
    <div className="space-y-3">
      {failed ? (
        <div className="space-y-2">
          <p className={cn("flex items-center gap-1.5 text-sm font-semibold", ATTENTION_TEXT_STYLE)}>
            <TriangleAlert size={14} aria-hidden="true" />
            Needs attention
          </p>
          {summary && <p className="text-xs leading-relaxed">{summary}</p>}
          {reasons.length > 0 && (
            <ul className="space-y-1">
              {reasons.map((r, i) => (
                <li key={i} className="text-xs text-muted-foreground leading-relaxed">{r}</li>
              ))}
            </ul>
          )}
          {view.failureKind === 'no_llm_key' && (
            <Link
              href="/dashboard/settings/llm"
              className="inline-block text-xs underline underline-offset-2 hover:text-foreground"
            >
              Add an LLM API key
            </Link>
          )}
          {view.failureKind === 'verification' && editHref && (
            <Link
              href={editHref}
              className="inline-block text-xs underline underline-offset-2 hover:text-foreground"
            >
              Open the job to edit it
            </Link>
          )}
          {enabled && (
            <Button variant="outline" size="sm" className="gap-1.5 text-xs" onClick={onRerun}>
              <RotateCw className="size-3" aria-hidden="true" />
              Re-run
            </Button>
          )}
        </div>
      ) : (
        <div>
          <ScoreHeader
            title={earlyHeading(view)}
            rating={view.score ?? 0}
            colorClass={EARLY_GAUGE_COLORS[earlyTone(view)]}
            titleClassName={view.blocked ? 'text-destructive' : undefined}
          />
          {view.limited && (
            <p className={cn("mb-1 flex items-start gap-1.5 text-xs leading-relaxed", ATTENTION_TEXT_STYLE)}>
              <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              Limited triage: your AI provider was unavailable, so the job&apos;s specific requirements, years,
              location and work rights, and pay were not checked. Re-run once access returns.
            </p>
          )}
          {view.confidence !== null && (
            <p className="text-xs text-muted-foreground">
              Confidence: {confidenceLabel(view.confidence)}
            </p>
          )}
          {view.blocked && view.level && (
            <p className="text-xs text-muted-foreground">
              Scores as {view.level}, but at least one requirement rules it out.
            </p>
          )}
        </div>
      )}

      {blockers.length > 0 && (
        <Section title="Blockers">
          {blockers.map((b, i) => (
            <FlagItem
              key={i}
              icon={b.severity === 'hard'
                ? <Ban size={12} className="text-destructive" aria-hidden="true" />
                : <CircleAlert size={12} className={ATTENTION_TEXT_STYLE} aria-hidden="true" />}
              blocker={b}
              srPrefix={b.severity === 'hard' ? 'Blocker: ' : 'Not confirmed: '}
            />
          ))}
        </Section>
      )}

      {view.strengths.length > 0 && (
        <Section title="Strengths">
          {view.strengths.map((s, i) => (
            <Item key={i} icon={<Check size={12} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}>
              {s}
            </Item>
          ))}
        </Section>
      )}

      {(yearsGaps.length > 0 || view.gaps.length > 0) && (
        <Section title="Gaps">
          {yearsGaps.map((b, i) => (
            <FlagItem
              key={`y${i}`}
              icon={<TriangleAlert size={12} className={ATTENTION_TEXT_STYLE} aria-hidden="true" />}
              blocker={b}
            />
          ))}
          {view.gaps.map((g, i) => (
            <Item key={`g${i}`} icon={<X size={12} className="text-destructive" aria-hidden="true" />}>
              <span className="sr-only">Major gap: </span>{g}
            </Item>
          ))}
        </Section>
      )}

      {view.unsettled.length > 0 && (
        <Section title="Check these" hint="The description doesn't make clear whether you meet these.">
          {view.unsettled.map((u, i) => (
            <Item key={i} icon={<CircleHelp size={12} className="text-muted-foreground" aria-hidden="true" />}>
              {u}
            </Item>
          ))}
        </Section>
      )}

      {(notes.length > 0 || enrichment) && (
        <>
          <Separator />
          <div className="space-y-1">
            {notes.map((n, i) => (
              <p key={i} className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Info size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                {n}
              </p>
            ))}
            {enrichment && (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <ScanSearch size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                {enrichment}
              </p>
            )}
          </div>
        </>
      )}

      <Separator />

      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-muted-foreground leading-relaxed">
          Early check against your profile and search context.
          <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground/80">{footerLine(view)}</span>
        </p>
        {!failed && enabled && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRerun() }}
            className="shrink-0 inline-flex items-center gap-1 rounded text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCw size={11} aria-hidden="true" />
            Re-run
          </button>
        )}
      </div>

      {/* Every complete assessment, blocked ones included: a deep dive is how the user checks a blocker (spec §2). */}
      {!failed && jobId && deepDiveAccess && (
        <>
          <Separator />
          <DeepDiveButton jobId={jobId} deepDive={deepDive} access={deepDiveAccess} />
        </>
      )}
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <>
      <Separator />
      <div className="space-y-1.5">
        <p className="text-xs font-semibold">{title}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        <ul className="space-y-1.5">{children}</ul>
      </div>
    </>
  )
}

function Item({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-1.5 text-xs leading-relaxed">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0">{children}</span>
    </li>
  )
}

function FlagItem({ icon, blocker, srPrefix }: { icon: ReactNode; blocker: Blocker; srPrefix?: string }) {
  return (
    <Item icon={icon}>
      {srPrefix && <span className="sr-only">{srPrefix}</span>}
      <span className="font-medium">{blocker.label}</span>
      {blocker.detail && (
        <span className="block text-muted-foreground">{blocker.detail}</span>
      )}
    </Item>
  )
}
