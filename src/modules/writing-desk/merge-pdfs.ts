import { PDFDocument } from "pdf-lib"

/** Joins finished PDFs page by page, in order: nothing is re-laid out or rasterised (#490). */
export async function mergePdfs(buffers: Uint8Array[], { title }: { title: string }): Promise<Uint8Array> {
  const merged = await PDFDocument.create()
  for (const buffer of buffers) {
    const source = await PDFDocument.load(buffer)
    const pages = await merged.copyPages(source, source.getPageIndices())
    for (const page of pages) merged.addPage(page)
  }
  merged.setTitle(title)
  return merged.save()
}
