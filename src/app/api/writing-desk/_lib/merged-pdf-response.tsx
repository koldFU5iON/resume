import { NextResponse } from "next/server"
import { mergePdfs } from "@/modules/writing-desk/merge-pdfs"
import { canMergeExport } from "@/modules/writing-desk/merged-export"
import { getMergedExportPartner, getWritingDeskDocument } from "@/modules/writing-desk/queries"
import { filename, renderDeskPdf } from "./pdf-response"

const UNAVAILABLE = "Merged export needs a cover letter and a CV with text for this job."
const FAILED = "Couldn't create the merged PDF. Try again, or export each document on its own."

/**
 * One PDF of the job's cover letter followed by its CV (#490): the given
 * document and the newest non-empty one of the other type. All or nothing.
 */
export async function writingDeskMergedPdfResponse(profileId: string, ownerName: string, jobId: string, documentId: string): Promise<NextResponse> {
  try {
    const desk = await getWritingDeskDocument(profileId, jobId, documentId)
    if (!desk) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const unavailable = () => NextResponse.json({ error: UNAVAILABLE }, { status: 409 })
    const found = await getMergedExportPartner(profileId, jobId, desk.documentType)
    if (!canMergeExport({ documentType: desk.documentType, content: desk.content, partner: found })) return unavailable()
    const partner = await getWritingDeskDocument(profileId, jobId, found!.id)
    if (!partner?.content.trim()) return unavailable()

    const [coverLetter, cv] = desk.documentType === "cover-letter" ? [desk, partner] : [partner, desk]
    const buffers = [(await renderDeskPdf(coverLetter)).buffer, (await renderDeskPdf(cv)).buffer]
    const title = [desk.jobApplication?.company, desk.jobApplication?.title, "cover-letter-and-cv"].filter(Boolean).join("-")
    const fileTitle = ["cover-letter-and-cv", desk.jobApplication?.title].filter(Boolean).join("-")
    const merged = await mergePdfs(buffers, { title })

    return new NextResponse(Buffer.from(merged), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename(fileTitle, ownerName)}"`,
      },
    })
  } catch (error) {
    console.error("Merged PDF export failed", error)
    return NextResponse.json({ error: FAILED }, { status: 500 })
  }
}
