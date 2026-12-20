"use client"

import { useState } from "react"
import { Download } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { writingDeskMergedPdfHref } from "@/modules/jobs/workspace-nav"

const FAILED = "Couldn't create the merged PDF. Try again, or export each document on its own."

/** The Export button as a menu, for a document that can also be exported merged (#490). */
export function ExportMenu({ jobId, documentId, partnerName, onExport, settle }: {
  jobId: string
  documentId: string
  partnerName: string
  /** Exports the open document alone. */
  onExport: () => void
  /** Saves pending edits; false (with a toast) when they couldn't be. */
  settle: () => Promise<boolean>
}) {
  const [merging, setMerging] = useState(false)

  async function exportMerged() {
    setMerging(true)
    try {
      if (!(await settle())) return
      await download(writingDeskMergedPdfHref(jobId, documentId))
    } catch {
      toast.error(FAILED)
    } finally {
      setMerging(false)
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="h-7 gap-1 text-xs" title="Download as PDF" />}>
        <Download className="size-3" aria-hidden="true" />
        Export
        <span className="sr-only">as PDF</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onClick={onExport}>This document (PDF)</DropdownMenuItem>
        <DropdownMenuItem disabled={merging} onClick={() => void exportMerged()}>
          <span className="min-w-0">
            <span className="block">Merged: cover letter + CV</span>
            <span className="block truncate text-xs text-muted-foreground">with &quot;{partnerName}&quot;</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Fetched rather than opened, so a failure is a toast instead of a page of JSON. */
async function download(href: string) {
  const response = await fetch(href)
  if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/pdf")) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null
    toast.error(typeof body?.error === "string" ? body.error : FAILED)
    return
  }
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement("a")
  link.href = url
  link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "cover-letter-and-cv.pdf"
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Revoked on a later tick, so the browser has started the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
