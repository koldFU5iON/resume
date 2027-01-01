'use client'

import { useState } from 'react'
import { isTextUIPart, isToolUIPart, getToolName, type UIMessage } from 'ai'
import { Bot, Check, Copy, User, Loader2, ChevronRight } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'
import { splitThinkingContent } from '@/modules/chat/thinking'
import type React from 'react'

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (node && typeof node === 'object' && 'props' in node) {
    return extractText((node as React.ReactElement<{ children?: React.ReactNode }>).props.children)
  }
  return ''
}

function CodeBlock({ children }: { children: React.ReactNode }) {
  const [copied, setCopied] = useState(false)

  function handleCopy() {
    navigator.clipboard.writeText(extractText(children)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  return (
    <div className="group/code relative my-2">
      <pre className="overflow-x-auto rounded-md bg-current/10 p-2 pr-8 text-xs">
        {children}
      </pre>
      <button
        onClick={handleCopy}
        className="absolute right-1.5 top-1.5 rounded p-1 text-muted-foreground/60 opacity-0 transition-opacity group-hover/code:opacity-100 hover:bg-black/10 hover:text-muted-foreground"
        aria-label="Copy code"
      >
        {copied ? <Check className="size-3 text-green-500" /> : <Copy className="size-3" />}
      </button>
    </div>
  )
}
import { patchProfileField, createTool } from '@/modules/profile/actions'
import { applyPrepNoteProposal } from '@/modules/interview-prep/actions'
import { updateCoverLetterContent, updateCoverLetterSection } from '@/modules/cover-letters/actions'
import { updateWritingDeskContent } from '@/modules/writing-desk/actions'
import { ProposalBoundary, ToolConfirmationCard } from './tool-confirmation-card'
import { FeedbackSubmissionCard } from './feedback-submission-card'
import { unfinishedProposal, wasRetried } from './unfinished-proposal'

/** Proposal tools that were removed (#469); old conversations can still hold an unanswered one. */
const RETIRED_WRITE_TOOLS = new Set(['propose_cv_update', 'propose_cv_section_create'])

function buildWriteAction(toolName: string, args: Record<string, unknown>): (() => Promise<string | void>) | undefined {
  if (toolName === 'propose_profile_update') {
    return async () => {
      const result = await patchProfileField(args.field as string, args.proposedValue as string)
      if (!result.ok) throw new Error(result.error)
    }
  }
  if (toolName === 'propose_tool_create') {
    return async () => { await createTool({ name: args.name as string, category: args.category as string | undefined }) }
  }
  if (toolName === 'propose_prep_note_update') {
    return async () => {
      const result = await applyPrepNoteProposal(
        args.noteId as string,
        args.blockId as string,
        args.proposedContent as string,
      )
      if (!result.ok) throw new Error(result.error)
    }
  }
  if (toolName === 'propose_cover_letter_update') {
    return () => updateCoverLetterContent(
      args.letterId as string,
      args.proposedContent as string,
    )
  }
  if (toolName === 'propose_cover_letter_section_update') {
    return () => updateCoverLetterSection(
      args.letterId as string,
      args.sectionId as string,
      args.proposedContent as string,
    )
  }
  if (toolName === 'propose_writing_desk_update') {
    return async () => {
      const result = await updateWritingDeskContent(
        args.deskId as string,
        args.proposedContent as string,
        args.expectedRevision as number,
      )
      if (!result.ok) throw new Error('The document changed while this proposal was being reviewed. Generate a new proposal before applying it.')
    }
  }
  return undefined
}

/** Stands in for the review card when a proposal was cut off. No Accept: a partial draft must not replace a document. */
function UnfinishedProposalNotice({ content, retried }: { content: string | null; retried: boolean }) {
  const [copied, setCopied] = useState(false)

  function handleCopy(text: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  return (
    <div className="w-full rounded-xl border border-border bg-background p-3 text-xs text-muted-foreground shadow-sm">
      <p>
        This proposed change wasn&apos;t finished, so it can&apos;t be applied.{' '}
        {retried ? 'The coach tried again below.' : 'Ask the coach to try again.'}
      </p>
      {content && (
        <>
          <div className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-foreground [overflow-wrap:anywhere]">
            {content}
          </div>
          <button
            type="button"
            onClick={() => handleCopy(content)}
            className="mt-2 flex items-center gap-1 rounded-md border border-border px-2.5 py-1 hover:bg-muted"
          >
            {copied
              ? <><Check className="size-3 text-green-500" />Copied</>
              : <><Copy className="size-3" />Copy draft</>
            }
          </button>
        </>
      )}
    </div>
  )
}

type ChatMessageProps = {
  message: UIMessage
  /** True while this message's reply is still arriving. */
  isStreaming: boolean
  onToolOutput: (toolCallId: string, toolName: string, output: unknown) => void
}

export function ChatMessage({ message, isStreaming, onToolOutput }: ChatMessageProps) {
  const isUser = message.role === 'user'
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)

  function handleCopy(text: string, idx: number) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedIdx(idx)
      setTimeout(() => setCopiedIdx(null), 2000)
    }).catch(() => {})
  }

  // Navigation breadcrumbs and system pills — render as subtle centred dividers.
  const navText = message.parts?.find(p => isTextUIPart(p))?.text ?? ''
  const navMatch = navText.match(/^\[navigated to (.+)\]$/)
  if (navMatch) {
    return (
      <div className="flex items-center gap-2 px-4 py-2">
        <div className="h-px flex-1 bg-border" />
        <span className="shrink-0 text-[10px] text-muted-foreground">{navMatch[1]}</span>
        <div className="h-px flex-1 bg-border" />
      </div>
    )
  }
  if (navText === '[conversation summarised]') {
    return (
      <div className="flex items-center gap-2 px-4 py-2">
        <div className="h-px flex-1 bg-border" />
        <span className="shrink-0 text-[10px] text-muted-foreground">Context saved</span>
        <div className="h-px flex-1 bg-border" />
      </div>
    )
  }

  return (
    <div className={cn('flex gap-2.5 px-4 py-3', isUser && 'flex-row-reverse')}>
      <div
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full',
          isUser ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
        )}
      >
        {isUser ? <User className="size-3.5" /> : <Bot className="size-3.5" />}
      </div>

      <div className={cn('flex min-w-0 max-w-[85%] flex-col gap-2', isUser && 'items-end')}>
        {message.parts?.map((part, i) => {
          if (isTextUIPart(part)) {
            const { content, isThinking } = isUser
              ? { content: part.text, isThinking: false }
              : splitThinkingContent(part.text)
            return (
              <div key={`text-${i}`} className="group/msg">
                {isThinking && !isUser && (
                  <div className="mb-2 flex items-center gap-1.5 rounded-lg border bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                    <Loader2 className="size-3 animate-spin" />
                    Thinking…
                  </div>
                )}
                {content && (
                  <div
                    className={cn(
                      // Long URLs and code must wrap or scroll inside the bubble, never widen the panel.
                      'min-w-0 max-w-full rounded-2xl px-3.5 py-2 text-sm leading-relaxed [overflow-wrap:anywhere] [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto',
                      isUser
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-foreground',
                    )}
                  >
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        p: ({ children }) => <p className="mb-1 last:mb-0">{children}</p>,
                        ul: ({ children }) => <ul className="mb-1 ml-4 list-disc last:mb-0">{children}</ul>,
                        ol: ({ children }) => <ol className="mb-1 ml-4 list-decimal last:mb-0">{children}</ol>,
                        li: ({ children }) => <li className="mb-0.5">{children}</li>,
                        strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                        code: ({ children }) => (
                          <code className="rounded bg-current/10 px-1 py-0.5 text-xs font-mono">
                            {children}
                          </code>
                        ),
                        pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
                      }}
                    >
                      {content}
                    </ReactMarkdown>
                  </div>
                )}
                {!isUser && (
                  <div className="mt-1 flex gap-1 opacity-0 transition-opacity group-hover/msg:opacity-100">
                    <button
                      onClick={() => handleCopy(content, i)}
                      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label="Copy message"
                    >
                      {copiedIdx === i
                        ? <><Check className="size-3 text-green-500" /><span>Copied</span></>
                        : <><Copy className="size-3" /><span>Copy</span></>
                      }
                    </button>
                  </div>
                )}
              </div>
            )
          }

          if (isToolUIPart(part)) {
            const toolName = getToolName(part)
            const isWriteTool = toolName.startsWith('propose_')
            const { state } = part

            const unfinished = unfinishedProposal(part, isStreaming)
            if (unfinished) {
              return (
                <UnfinishedProposalNotice
                  key={part.toolCallId}
                  content={unfinished.content}
                  retried={wasRetried(message.parts, i, isStreaming)}
                />
              )
            }

            if (state === 'input-available' && toolName === 'submit_feedback') {
              const input = part.input as { type: 'bug' | 'idea'; title: string; description: string }
              return (
                <FeedbackSubmissionCard
                  key={part.toolCallId}
                  toolCallId={part.toolCallId}
                  type={input.type}
                  title={input.title}
                  description={input.description}
                  onResult={(toolCallId, output) => onToolOutput(toolCallId, 'submit_feedback', output)}
                />
              )
            }

            if (state === 'input-available' && RETIRED_WRITE_TOOLS.has(toolName)) {
              // A proposal from an earlier conversation for an editor that is now
              // read-only (#469): nothing can apply it, so it can only be dismissed.
              return (
                <div key={part.toolCallId} className="w-full rounded-xl border border-border bg-background p-3 text-xs text-muted-foreground shadow-sm">
                  <p className="mb-2">This proposed CV change can no longer be applied: old CV Builder CVs are read-only now. Copy the CV to the writing desk and ask again there.</p>
                  <button
                    type="button"
                    onClick={() => onToolOutput(part.toolCallId, toolName, { status: 'rejected' })}
                    className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted"
                  >
                    Dismiss
                  </button>
                </div>
              )
            }

            if (state === 'input-available' && isWriteTool) {
              const toolArgs = part.input as Record<string, unknown>
              const onReject = () => onToolOutput(part.toolCallId, toolName, { status: 'rejected' })
              return (
                <ProposalBoundary key={part.toolCallId} onDismiss={onReject}>
                  <ToolConfirmationCard
                    toolName={toolName}
                    args={toolArgs}
                    writeAction={buildWriteAction(toolName, toolArgs)}
                    onAccept={() => onToolOutput(part.toolCallId, toolName, { status: 'accepted' })}
                    onReject={onReject}
                  />
                </ProposalBoundary>
              )
            }

            if (state === 'input-streaming' && isWriteTool) {
              return (
                <div
                  key={part.toolCallId}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground"
                >
                  <Loader2 className="size-3 animate-spin" />
                  {toolName.replace(/^propose_/, '').replace(/_/g, ' ')} — thinking…
                </div>
              )
            }

            if ((state === 'input-available' || state === 'input-streaming') && !isWriteTool) {
              return (
                <div
                  key={part.toolCallId}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground"
                >
                  <Loader2 className="size-3 animate-spin" />
                  Looking up {toolName.replace(/_/g, ' ')}…
                </div>
              )
            }

            if (state === 'output-available' && toolName === 'submit_feedback') {
              const output = part.output as { status: string } | null
              return (
                <div
                  key={part.toolCallId}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground"
                >
                  <ChevronRight className="size-3" />
                  {output?.status === 'submitted' ? 'Feedback submitted' : 'Feedback cancelled'}
                </div>
              )
            }

            if (state === 'output-available' && isWriteTool) {
              const output = part.output as { status: string } | null
              return (
                <div
                  key={part.toolCallId}
                  className="flex items-center gap-1.5 text-xs text-muted-foreground"
                >
                  <ChevronRight className="size-3" />
                  {output?.status === 'accepted' ? 'Change accepted' : 'Change declined'}
                </div>
              )
            }

            return null
          }

          return null
        })}
      </div>
    </div>
  )
}
