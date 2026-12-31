'use client'

import { useRef, useState, useTransition } from 'react'
import { Upload, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { extractProfileFromPdf } from '@/modules/profile-import/extract'
import { commitImportedProfile, type CommitResult } from '@/modules/profile-import/commit'
import { parseLinkedInExport, type LinkedInSkipped } from '@/modules/profile-import/linkedin-export'

type Props = {
  initialProfileImported: boolean
  onNext: () => void
  onSkip: () => void
}

type ImportState =
  | { status: 'idle' }
  | { status: 'processing' }
  | { status: 'success'; summary: string; skipped: LinkedInSkipped[] }
  | { status: 'error'; message: string }

type ImportMode = 'linkedin' | 'cv'

const MAX_ZIP_BYTES = 100 * 1024 * 1024 // 100 MB

function importSummary({ created }: CommitResult): string {
  const { experiences, skills } = created
  return `Imported ${experiences} role${experiences !== 1 ? 's' : ''} and ${skills} skill${skills !== 1 ? 's' : ''}`
}

export function Step2Profile({ initialProfileImported, onNext, onSkip }: Props) {
  const [mode, setMode] = useState<ImportMode>('linkedin')
  const [showDropZones, setShowDropZones] = useState(!initialProfileImported)
  const [importState, setImportState] = useState<ImportState>({ status: 'idle' })
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [, startTransition] = useTransition()

  async function importLinkedInZip(file: File) {
    if (file.size > MAX_ZIP_BYTES) {
      setImportState({ status: 'error', message: 'That file is larger than 100 MB' })
      return
    }
    // Parsed here in the browser: the archive is too big for a server action.
    const result = parseLinkedInExport(new Uint8Array(await file.arrayBuffer()))
    if (!result.ok) {
      setImportState({ status: 'error', message: result.message })
      return
    }
    const commitResult = await commitImportedProfile(result.data)
    setImportState({
      status: 'success',
      summary: importSummary(commitResult),
      skipped: [...result.skipped, ...commitResult.skipped],
    })
    setShowDropZones(false)
  }

  async function importCvPdf(file: File) {
    const formData = new FormData()
    formData.append('file', file)

    const result = await extractProfileFromPdf(formData)
    if (!result.ok) {
      setImportState({ status: 'error', message: result.message ?? 'Import failed' })
      return
    }

    const commitResult = await commitImportedProfile(result.data)
    setImportState({ status: 'success', summary: importSummary(commitResult), skipped: [] })
    setShowDropZones(false)
  }

  function handleFile(file: File) {
    if (!file) return
    setImportState({ status: 'processing' })

    startTransition(async () => {
      try {
        await (mode === 'linkedin' ? importLinkedInZip(file) : importCvPdf(file))
      } catch (err) {
        setImportState({
          status: 'error',
          message: err instanceof Error ? err.message : 'Something went wrong',
        })
      }
    })
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFile(file)
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) handleFile(file)
    e.target.value = '' // so the same file can be chosen again
  }

  function handleModeChange(next: ImportMode) {
    setMode(next)
    if (importState.status === 'error') setImportState({ status: 'idle' })
  }

  const isProcessing = importState.status === 'processing'

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary mb-1">
          Build your profile
        </p>
        <h2 className="text-xl font-bold tracking-tight">Let&apos;s build your profile</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Import your experience so Currnt can score job fit and tailor your applications. LinkedIn gives the best results.
        </p>
      </div>

      {/* Re-entry summary card */}
      {!showDropZones && importState.status !== 'success' && (
        <div className="rounded-lg border bg-muted/40 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
            Profile already imported — your experience is loaded.
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onNext}
              className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              Continue
            </button>
            <button
              type="button"
              onClick={() => setShowDropZones(true)}
              className="rounded-md border px-4 py-2 text-sm font-semibold hover:bg-muted transition-colors"
            >
              Re-import
            </button>
          </div>
        </div>
      )}

      {/* Import success card */}
      {importState.status === 'success' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm text-emerald-700 font-medium">
            <CheckCircle2 size={16} className="shrink-0" />
            {importState.summary}
          </div>
          {importState.skipped.length > 0 && (
            <div className="text-xs text-emerald-800">
              <p className="font-medium">Skipped:</p>
              <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-4">
                {importState.skipped.map((item, i) => (
                  <li key={i}>
                    {item.label}: {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button
            type="button"
            onClick={onNext}
            className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            Continue →
          </button>
        </div>
      )}

      {/* Drop zones */}
      {showDropZones && importState.status !== 'success' && (
        <div className="space-y-3">
          {/* Mode tabs */}
          <div className="flex rounded-md border overflow-hidden text-sm">
            {(['linkedin', 'cv'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => handleModeChange(m)}
                className={cn(
                  'flex-1 py-2 font-medium transition-colors',
                  mode === m ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-muted',
                )}
              >
                {m === 'linkedin' ? 'LinkedIn (recommended)' : 'Upload a CV'}
              </button>
            ))}
          </div>

          {/* Instructions */}
          {mode === 'linkedin' ? (
            <p className="text-xs text-muted-foreground leading-relaxed">
              On LinkedIn go to Me → Settings &amp; Privacy → Data privacy → Get a copy of your data → choose the <strong>larger data archive</strong>. LinkedIn emails you a download link, which can take up to a day. Upload that zip file below. For something quicker, use <strong>Upload a CV</strong> with the PDF from LinkedIn&apos;s &ldquo;Save to PDF&rdquo;.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Upload your CV as a PDF. Quality varies — we&apos;ll extract what we can.
            </p>
          )}

          {/* Error message */}
          {importState.status === 'error' && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              <span>{importState.message} — try uploading again or skip to build your profile manually.</span>
            </div>
          )}

          {/* Drop zone */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            disabled={isProcessing}
            className={cn(
              'w-full flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 transition-colors',
              isDragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50',
              isProcessing && 'opacity-60 cursor-not-allowed',
            )}
          >
            {isProcessing ? (
              <>
                <Loader2 size={22} className="animate-spin text-primary" />
                <span className="text-sm text-muted-foreground">Processing…</span>
              </>
            ) : (
              <>
                <Upload size={22} className="text-muted-foreground" />
                <span className="text-sm font-medium">
                  {mode === 'linkedin' ? 'Drop your LinkedIn zip here' : 'Drop your CV PDF here'}
                </span>
                <span className="text-xs text-muted-foreground">or click to browse</span>
              </>
            )}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept={mode === 'linkedin' ? '.zip' : '.pdf'}
            className="hidden"
            onChange={handleInputChange}
          />
        </div>
      )}

      {/* Skip */}
      {!isProcessing && importState.status !== 'success' && (
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={onSkip}
            className="text-sm text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
          >
            Skip — I&apos;ll build my profile manually
          </button>
        </div>
      )}
    </div>
  )
}
