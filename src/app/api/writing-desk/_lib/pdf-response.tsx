import { NextResponse } from "next/server"
import { renderPdfBuffer } from "@/lib/pdf-fonts"
import { WritingDeskPDFDocument } from "@/app/components/writing-desk-pdf-document"
import { getMasterCvDeskView, getWritingDeskDocument, type WritingDeskWithJob } from "@/modules/writing-desk/queries"

const slugOf = (text: string) => text.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")

/** `<Owner-Name>_<title>.pdf`; the owner prefix is left out when the name has no usable characters. */
export function filename(title: string, ownerName = ""): string {
  const owner = slugOf(ownerName)
  return `${owner ? `${owner}_` : ""}${slugOf(title) || "writing-desk-document"}.pdf`
}

/**
 * The document as a PDF download, or 404 when it isn't the profile's or
 * doesn't belong to the job. Named after the document and the job, so two
 * documents of one job export to different files.
 */
export async function writingDeskPdfResponse(profileId: string, ownerName: string, jobId: string, documentId: string): Promise<NextResponse> {
  return pdfOf(ownerName, await getWritingDeskDocument(profileId, jobId, documentId))
}

/** The master CV (#469) as a PDF download, or 404 when the profile has none. */
export async function masterCvPdfResponse(profileId: string, ownerName: string): Promise<NextResponse> {
  return pdfOf(ownerName, await getMasterCvDeskView(profileId))
}

/** One document rendered to PDF, with the title it is named after. */
export async function renderDeskPdf(desk: WritingDeskWithJob): Promise<{ buffer: Uint8Array; title: string }> {
  const title = desk.jobApplication ? `${desk.name}-${desk.jobApplication.title}` : desk.name
  const buffer = await renderPdfBuffer(<WritingDeskPDFDocument markdown={desk.content} title={title} documentType={desk.documentType} />)
  return { buffer, title }
}

async function pdfOf(ownerName: string, desk: WritingDeskWithJob | null): Promise<NextResponse> {
  if (!desk) return NextResponse.json({ error: "Not found" }, { status: 404 })

  let rendered: Awaited<ReturnType<typeof renderDeskPdf>>
  try {
    rendered = await renderDeskPdf(desk)
  } catch (error) {
    console.error("Writing desk PDF render failed", { documentId: desk.id, documentType: desk.documentType, error })
    return NextResponse.json({ error: "Couldn't create the PDF for this document." }, { status: 500 })
  }
  const { buffer, title } = rendered

  return new NextResponse(Buffer.from(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename(title, ownerName)}"`,
    },
  })
}
