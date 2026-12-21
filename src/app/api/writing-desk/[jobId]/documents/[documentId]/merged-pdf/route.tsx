import type { NextRequest } from "next/server"
import { requireProfile } from "@/lib/session"
import { writingDeskMergedPdfResponse } from "../../../../_lib/merged-pdf-response"

export const maxDuration = 30

/** The job's cover letter and CV as one PDF, addressed by either document. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ jobId: string; documentId: string }> },
) {
  const [{ profile }, { jobId, documentId }] = await Promise.all([requireProfile(), params])
  return writingDeskMergedPdfResponse(profile.id, profile.name, jobId, documentId)
}
