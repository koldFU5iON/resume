'use client'

import React, { useState } from 'react'
import { Check, X, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

class MarkdownPreview extends React.Component<
  { content: string },
  { errored: boolean }
> {
  constructor(props: { content: string }) {
    super(props)
    this.state = { errored: false }
  }

  static getDerivedStateFromError() {
    return { errored: true }
  }

  render() {
    if (this.state.errored) {
      return (
        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed">
          {this.props.content}
        </pre>
      )
    }
    return (
      <div className="prose prose-sm dark:prose-invert max-w-none">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>
          {this.props.content}
        </ReactMarkdown>
      </div>
    )
  }
}

/** Keeps a proposal card that fails to render from taking down the chat; it can still be dismissed. */
export class ProposalBoundary extends React.Component<
  { onDismiss: () => void; children: React.ReactNode },
  { errored: boolean }
> {
  constructor(props: { onDismiss: () => void; children: React.ReactNode }) {
    super(props)
    this.state = { errored: false }
  }

  static getDerivedStateFromError() {
    return { errored: true }
  }

  render() {
    if (this.state.errored) {
      return (
        <div className="w-full rounded-xl border border-border bg-background p-3 text-xs text-muted-foreground shadow-sm">
          <p className="mb-2">This proposed change couldn&apos;t be shown.</p>
          <button
            type="button"
            onClick={this.props.onDismiss}
            className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted"
          >
            Dismiss
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

type Props = {
  toolName: string
  args: Record<string, unknown>
  onAccept: () => void
  onReject: () => void
  writeAction?: () => Promise<string | void>
}

const TOOL_LABELS: Record<string, string> = {
  propose_profile_update: 'Update profile field',
  propose_tool_create: 'Add tool to profile',
  propose_prep_note_update: 'Update prep note',
  propose_cover_letter_update: 'Update cover letter',
  propose_cover_letter_section_update: 'Update cover letter paragraph',
  propose_writing_desk_update: 'Update writing desk document',
  submit_feedback: 'Submit feedback',
}

export function ToolConfirmationCard({ toolName, args, onAccept, onReject, writeAction }: Props) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const baseLabel = TOOL_LABELS[toolName] ?? 'Proposed change'
  const label = toolName === 'propose_profile_update' && typeof args.field === 'string' ? `${baseLabel}: ${args.field}` : baseLabel

  async function handleAccept() {
    if (!writeAction) { onAccept(); return }
    setPending(true)
    setError(null)
    try {
      const result = await writeAction()
      if (toolName === 'propose_cover_letter_update') {
        window.dispatchEvent(new CustomEvent('cover-letter-updated', {
          detail: { letterId: args.letterId, proposedContent: args.proposedContent },
        }))
      }
      if (toolName === 'propose_cover_letter_section_update') {
        window.dispatchEvent(new CustomEvent('cover-letter-section-updated', {
          detail: {
            letterId: args.letterId,
            sectionId: args.sectionId,
            proposedContent: args.proposedContent,
            newContent: result,
          },
        }))
      }
      if (toolName === 'propose_writing_desk_update') {
        window.dispatchEvent(new CustomEvent('writing-desk-updated', {
          detail: {
            deskId: args.deskId,
            proposedContent: args.proposedContent,
            revision: (args.expectedRevision as number) + 1,
          },
        }))
      }
      onAccept()
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Failed to apply change'
      setError(message)
      toast.error(message)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="w-full rounded-xl border border-border bg-background p-3 text-sm shadow-sm">
      <p className="mb-2 font-medium text-foreground">{label}</p>
      {args.rationale != null && (
        <p className="mb-3 text-xs text-muted-foreground">{String(args.rationale)}</p>
      )}
      {toolName !== 'propose_cover_letter_section_update' && (args.currentValue ?? args.currentContent) !== undefined && (
        <div className="mb-2 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700 line-through dark:bg-red-950 dark:text-red-400">
          {String(args.currentValue ?? args.currentContent)}
        </div>
      )}
      {(toolName === 'propose_cover_letter_update' || toolName === 'propose_writing_desk_update') && args.proposedContent != null && (
        <div className="mb-3 max-h-64 overflow-y-auto rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
          <MarkdownPreview content={String(args.proposedContent)} />
        </div>
      )}
      {toolName === 'propose_cover_letter_section_update' && (
        <>
          <p className="mb-1 text-[10px] text-muted-foreground">
            Paragraph {args.sectionIndex != null ? (args.sectionIndex as number) + 1 : '?'}
          </p>
          <div className="mb-2 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700 line-through dark:bg-red-950 dark:text-red-400">
            {String(args.currentContent)}
          </div>
          <div className="mb-3 rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-700 dark:bg-green-950 dark:text-green-400">
            {String(args.proposedContent)}
          </div>
        </>
      )}
      {(() => {
        if (toolName === 'propose_cover_letter_update' || toolName === 'propose_writing_desk_update') return null
        if (toolName === 'propose_cover_letter_section_update') return null
        const display = args.proposedValue ?? args.proposedContent ??
          (args.name != null ? `${args.name}${args.category ? ` · ${args.category}` : ''}` : undefined) ??
          (args.heading != null ? `${args.heading} (${args.subtype ?? 'text'})` : undefined)
        return display !== undefined ? (
          <div className="mb-3 rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-700 dark:bg-green-950 dark:text-green-400">
            {String(display)}
          </div>
        ) : null
      })()}
      {error && (
        <p role="alert" className="mb-2 text-xs text-red-600 dark:text-red-400">{error}</p>
      )}
      <div className="flex gap-2">
        <Button size="sm" className="h-7 gap-1 text-xs" onClick={handleAccept} disabled={pending}>
          {pending ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
          {pending ? 'Applying…' : 'Accept'}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={onReject} disabled={pending}>
          <X className="size-3" />Decline
        </Button>
      </div>
    </div>
  )
}
