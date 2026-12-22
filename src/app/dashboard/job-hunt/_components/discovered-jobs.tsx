'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { importJobs, ignoreJobs } from '@/modules/job-hunt/actions'
import { cn } from '@/lib/utils'
import { JobQueueRow } from './job-queue-row'
import type { DiscoveredJobWithWatch } from './job-queue-row'

// Keep in step with BULK_IMPORT_LIMIT in modules/job-hunt/actions.ts
const BULK_IMPORT_LIMIT = 25

type FilterTab = 'all' | 'company' | 'board' | 'scout'

const TABS: { value: FilterTab; label: string }[] = [
  { value: 'all',     label: 'All' },
  { value: 'company', label: 'Company' },
  { value: 'board',   label: 'Boards' },
  { value: 'scout',   label: 'Scout' },
]

function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

function GroupAccordion({
  title,
  jobs,
  pillVariant = 'neutral',
  defaultOpen = true,
  selected,
  onToggle,
}: {
  title: string
  jobs: DiscoveredJobWithWatch[]
  pillVariant?: 'neutral' | 'amber' | 'green'
  defaultOpen?: boolean
  selected?: Set<string>
  onToggle?: (id: string, checked: boolean) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  if (jobs.length === 0) return null

  const pillClass = {
    neutral: 'bg-muted text-muted-foreground',
    amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
    green: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  }[pillVariant]

  return (
    <div className="mb-8 last:mb-0">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 mb-2 py-1.5 text-left"
        aria-expanded={open}
      >
        <span className="text-sm font-semibold">{title}</span>
        <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium tabular-nums', pillClass)}>
          {jobs.length}
        </span>
        <ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform duration-200 ml-auto shrink-0', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="divide-y rounded-lg border">
          {jobs.map(job => (
            <JobQueueRow
              key={job.id}
              job={job}
              selected={selected?.has(job.id) ?? false}
              onSelectChange={onToggle ? (c) => onToggle(job.id, c) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  )
}

type Props = {
  jobs: DiscoveredJobWithWatch[]
}

export function DiscoveredJobs({ jobs }: Props) {
  const [tab, setTab] = useState<FilterTab>('all')
  const [showIgnored, setShowIgnored] = useState(false)

  const [query, setQuery] = useState('')
  const [company, setCompany] = useState('')
  const [location, setLocation] = useState('')
  const [rawSelected, setRawSelected] = useState<Set<string>>(new Set())
  const [isBulk, startBulk] = useTransition()
  const router = useRouter()

  const today = startOfToday()
  const companies = [...new Set(jobs.map(j => j.company))].sort((a, b) => a.localeCompare(b))
  const q = query.trim().toLowerCase()
  const loc = location.trim().toLowerCase()
  const hasFilters = q !== '' || company !== '' || loc !== ''

  const visible = jobs.filter((j) => {
    if (q && !j.title.toLowerCase().includes(q) && !j.company.toLowerCase().includes(q)) return false
    if (company && j.company !== company) return false
    if (loc && !(j.location ?? '').toLowerCase().includes(loc)) return false
    if (!showIgnored && j.status === 'ignored') return false
    if (tab === 'company') return j.watch != null
    if (tab === 'board')   return j.boardSource != null
    if (tab === 'scout')   return j.source === 'SCOUT'
    return true
  })

  const foundToday  = visible.filter(j => (j.status === 'new' || j.status === 'scored') && new Date(j.createdAt) >= today)
  const underReview = visible.filter(j => (j.status === 'new' || j.status === 'scored') && new Date(j.createdAt) < today)
  const imported    = visible.filter(j => j.status === 'imported')
  const ignored     = visible.filter(j => j.status === 'ignored')

  const visiblePendingIds = [...foundToday, ...underReview].map(j => j.id)
  // Only ever act on rows that are visible and pending.
  const selected = new Set(visiblePendingIds.filter(id => rawSelected.has(id)))
  const allSelected = visiblePendingIds.length > 0 && selected.size === visiblePendingIds.length

  function toggle(id: string, checked: boolean) {
    setRawSelected(prev => {
      const next = new Set(prev)
      if (checked) next.add(id); else next.delete(id)
      return next
    })
  }

  function clearFilters() {
    setQuery(''); setCompany(''); setLocation('')
  }

  function bulkImport() {
    const ids = [...selected]
    startBulk(async () => {
      try {
        const r = await importJobs(ids)
        if (!r.ok) { toast.error(r.error); return }
        if (r.imported > 0) toast.success(`${r.imported} imported`)
        if (r.failed > 0) toast.error(`${r.failed} could not be imported`)
        setRawSelected(new Set())
        router.refresh()
      } catch {
        toast.error('Failed to import roles')
      }
    })
  }

  function bulkIgnore() {
    const ids = [...selected]
    startBulk(async () => {
      try {
        const r = await ignoreJobs(ids)
        toast.success(`${r.ignored} ignored`)
        setRawSelected(new Set())
        router.refresh()
      } catch {
        toast.error('Failed to ignore roles')
      }
    })
  }

  const pendingCount = jobs.filter(j => j.status === 'new' || j.status === 'scored').length

  return (
    <section className="@container">
      <div className="flex items-end justify-between gap-4 mb-4">
        <div>
          <h2 className="text-base font-semibold">Discovered Roles</h2>
          <p className="text-sm text-muted-foreground">
            {pendingCount > 0 ? `${pendingCount} waiting for review` : 'No roles pending review'}
          </p>
        </div>
        <button
          className="shrink-0 py-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          aria-pressed={showIgnored}
          onClick={() => setShowIgnored(v => !v)}
        >
          {showIgnored ? 'Hide ignored' : 'Show ignored'}
        </button>
      </div>

      {/* Source filter tabs */}
      <div className="flex mb-6 border-b overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => setTab(t.value)}
            aria-pressed={tab === t.value}
            className={`shrink-0 px-2.5 py-2 text-sm font-medium border-b-2 transition-colors @md:px-3.5 ${
              tab === t.value
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Search and filters */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search title or company"
          aria-label="Search roles"
          className="h-8 min-w-48 flex-1 rounded-md border bg-background px-2.5 text-sm"
        />
        <select
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          aria-label="Filter by company"
          className="h-8 max-w-56 rounded-md border bg-background px-2 text-sm"
        >
          <option value="">All companies</option>
          {companies.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <input
          type="text"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder="Location"
          aria-label="Filter by location"
          className="h-8 w-36 rounded-md border bg-background px-2.5 text-sm"
        />
        {hasFilters && (
          <button
            className="py-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            onClick={clearFilters}
          >
            Clear filters
          </button>
        )}
      </div>

      {visiblePendingIds.length > 0 && (
        <label className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(e) => setRawSelected(e.target.checked ? new Set(visiblePendingIds) : new Set())}
            className="size-4"
          />
          Select all visible ({visiblePendingIds.length})
        </label>
      )}

      {selected.size > 0 && (
        <div className="sticky top-2 z-10 mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-background px-3 py-2 shadow-sm">
          <span className="text-sm font-medium tabular-nums">{selected.size} selected</span>
          {selected.size > BULK_IMPORT_LIMIT && (
            <span className="text-xs text-muted-foreground">Import is limited to {BULK_IMPORT_LIMIT} at a time</span>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="sm" onClick={bulkImport} disabled={isBulk}>Import</Button>
            <Button size="sm" variant="outline" onClick={bulkIgnore} disabled={isBulk}>Ignore</Button>
            <Button size="sm" variant="ghost" onClick={() => setRawSelected(new Set())} disabled={isBulk}>Clear</Button>
          </div>
        </div>
      )}

      {foundToday.length + underReview.length + imported.length + ignored.length === 0 ? (
        <div className="rounded-lg border border-dashed px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            {hasFilters && jobs.length > 0
              ? 'No roles match your filters.'
              : tab === 'company'
              ? 'No company roles found yet. Scan a watched company to discover matching roles.'
              : tab === 'board'
              ? 'No board roles found yet. Enable a job board source and click Scan.'
              : tab === 'scout'
              ? 'No Scout roles have been shared yet.'
              : 'No roles found yet. Watch a company or enable a job board under Sources, then Sync All.'}
          </p>
        </div>
      ) : (
        <>
          <GroupAccordion title="Found today"   jobs={foundToday}  pillVariant="amber"   defaultOpen={true} selected={selected} onToggle={toggle} />
          <GroupAccordion title="Under review"  jobs={underReview} pillVariant="neutral" defaultOpen={true} selected={selected} onToggle={toggle} />
          <GroupAccordion title="Imported"      jobs={imported}    pillVariant="green"   defaultOpen={false} />
          <GroupAccordion title="Ignored"       jobs={ignored}     pillVariant="neutral" defaultOpen={true} />
        </>
      )}
    </section>
  )
}
