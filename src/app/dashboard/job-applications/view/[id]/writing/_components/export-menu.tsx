"use client"

import { useState } from "react"
import { Download } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { writingDeskMergedPdfHref } from "@/modules/jobs/workspace-nav"
import { downloadPdf } from "./download-pdf"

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
      await downloadPdf(writingDeskMergedPdfHref(jobId, documentId), { failed: FAILED, fallbackName: "cover-letter-and-cv.pdf" })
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
