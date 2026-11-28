'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Copy, Download, Loader2, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { usePageContext, useWorkspaceContext } from '@/lib/context/page-context'
import { WritingDeskPreview } from '@/app/components/writing-desk-preview'
import type { CoverLetterWithJob } from '@/modules/cover-letters/queries'
import { copyCoverLetterToWritingDeskAction } from '@/modules/writing-desk/actions'

/**
 * A letter from the old cover letter editor, read-only (#469). Editing
 * happens in the writing desk: "Copy to writing desk" makes a new cover
 * letter document on the letter's job from it, and the old letter stays as
 * it is. Export and the coach (read-only) stay here.
 */
export function CoverLetterView({ letter }: { letter: CoverLetterWithJob }) {
  const [copying, setCopying] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const { openPanel } = usePageContext()
  const router = useRouter()

  const title = letter.jobTitle ?? letter.jobApplication?.title ?? null
  const company = letter.company ?? letter.jobApplication?.company ?? null
  useWorkspaceContext({ type: 'cover_letter', letterId: letter.id, company: company ?? undefined })

  const hasContent = letter.content.trim() !== ''
  const canCopy = letter.jobApplicationId !== null && hasContent
  const displayTitle = title ? `${title}${company ? ` · ${company}` : ''}` : 'Cover letter'
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-')
  const fileSlug = title
    ? `Cover-Letter-${safe(title)}${company ? `_${safe(company)}` : ''}`
    : 'Cover-Letter'

  async function copyToDesk() {
    setCopying(true)
    try {
      const result = await copyCoverLetterToWritingDeskAction(letter.id)
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      toast.success('Copied to the writing desk. This letter is unchanged.')
      router.push(result.href)
    } catch {
      toast.error("Couldn't copy this letter. Try again.")
    } finally {
      setCopying(false)
    }
  }

  function downloadFile(fileContent: string, filename: string, mime: string) {
    const url = URL.createObjectURL(new Blob([fileContent], { type: mime }))
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 100)
  }

  function copyText() {
    navigator.clipboard.writeText(letter.content)
      .then(() => toast.success('Letter copied to the clipboard'))
      .catch(() => toast.error("Couldn't copy to the clipboard"))
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b bg-background px-4 py-2">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold">{displayTitle}</span>
          <Badge variant="outline" className="shrink-0 text-xs capitalize">{letter.status}</Badge>
          <Badge variant="secondary" className="shrink-0 text-xs">Read-only</Badge>
        </div>
        {canCopy && (
          <button
            onClick={() => void copyToDesk()}
            disabled={copying}
            className="flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-sm text-background hover:opacity-90 disabled:opacity-50"
          >
            {copying ? <Loader2 className="size-3.5 animate-spin" /> : <Copy className="size-3.5" />}
            Copy to writing desk
          </button>
        )}
        {hasContent && (
          <div className="relative">
            <button onClick={() => setShowExport(v => !v)} className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">
              <Download className="size-3.5" />
              Export
            </button>
            {showExport && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowExport(false)} />
                <div className="absolute right-0 top-full z-20 w-44 rounded-md border border-border bg-background py-1 shadow-md">
                  <button onClick={() => { window.open(`/api/cover-letters/${letter.id}/pdf`, '_blank'); setShowExport(false) }} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-muted">Download PDF</button>
                  <button onClick={() => { downloadFile(letter.content, `${fileSlug}.md`, 'text/markdown'); setShowExport(false) }} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-muted">Download Markdown</button>
                  <button onClick={() => { copyText(); setShowExport(false) }} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-muted">Copy to clipboard</button>
                </div>
              </>
            )}
          </div>
        )}
        <button onClick={openPanel} className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">
          <MessageSquare className="size-3.5" />
          Discuss
        </button>
      </div>

      <div className="flex-1 overflow-y-auto bg-secondary p-3 sm:p-5">
        <p role="note" className="mx-auto mb-4 max-w-[794px] rounded-md border bg-background px-4 py-3 text-sm text-muted-foreground">
          This letter is from the old cover letter editor and can no longer be edited.{' '}
          {canCopy
            ? 'Copy it to the writing desk to keep working on it; this copy stays as it is.'
            : letter.jobApplicationId
              ? "Write a new one in the job's writing desk."
              : "It isn't linked to a job: use Export to take its text, or write a new letter in a job's writing desk."}
        </p>
        <div className="mx-auto w-full max-w-[794px] rounded-md bg-background p-5 shadow-sm">
          {hasContent
            ? <WritingDeskPreview markdown={letter.content} documentType="cover-letter" />
            : <p className="py-16 text-center text-sm text-muted-foreground">This letter has no content.</p>}
        </div>
      </div>
    </div>
  )
}
