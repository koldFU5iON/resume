import { existsSync } from "node:fs"
import path from "node:path"
import { createElement, type ReactElement } from "react"
import { describe, expect, it } from "vitest"
import { definePDFJSModule, extractText, getDocumentProxy } from "unpdf"
import { PDF_FONT_FILES, renderPdfBuffer } from "@/lib/pdf-fonts"
import { WritingDeskPDFDocument } from "@/app/components/writing-desk-pdf-document"
import { CoverLetterPDFDocument } from "@/app/components/cover-letter-pdf-document"

const text = "Wētā Workshop, Māori, Café"

async function pdfText(element: Parameters<typeof renderPdfBuffer>[0]) {
  await definePDFJSModule(() => import("pdfjs-dist/legacy/build/pdf.mjs"))
  const buffer = await renderPdfBuffer(element)
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  const { text: out } = await extractText(pdf, { mergePages: true })
  return { raw: Buffer.from(buffer).toString("latin1"), text: out }
}

describe("PDF fonts", () => {
  it("ships every bundled font file", () => {
    for (const file of PDF_FONT_FILES) {
      expect(existsSync(path.join(process.cwd(), "src/assets/fonts", file)), file).toBe(true)
    }
  })

  it("keeps macrons and accents in a writing-desk PDF and embeds a Noto font", async () => {
    const { raw, text: out } = await pdfText(
      WritingDeskPDFDocument({ markdown: `# ${text}\n\n**Wētā** *Māori* \`Café\``, documentType: null }),
    )
    expect(out).toContain("Wētā Workshop, Māori, Café")
    expect(raw).toMatch(/NotoSans/)
    expect(raw).not.toMatch(/\/BaseFont\s*\/Helvetica/)
  })

  it("keeps macrons in a cover-letter PDF", async () => {
    const { text: out } = await pdfText(
      CoverLetterPDFDocument({ content: text }),
    )
    expect(out).toContain("Wētā")
  })

  it("keeps the first letter of plain-text headings and paragraphs", async () => {
    const markdown = "# Name\n\nHello team here.\n\nDear team,\n\nSecond paragraph"
    for (const documentType of ["cv", null] as const) {
      const { text: out } = await pdfText(WritingDeskPDFDocument({ markdown, documentType }))
      expect(out).toContain("Name\nHello team here.\nDear team,\nSecond paragraph")
    }
  })

  it("keeps both lines of a stacked sign-off in a cover letter, render after render", async () => {
    const markdown = "Dear team,\n\nI would like to apply.\n\nKind regards,\nDevon"
    for (let render = 0; render < 2; render++) {
      const { text: out } = await pdfText(WritingDeskPDFDocument({ markdown, documentType: "cover-letter" }))
      expect(out).toContain("Kind regards,\nDevon")
    }
  })

  it("keeps both lines of a stacked sign-off in a legacy cover-letter PDF", async () => {
    const { text: out } = await pdfText(CoverLetterPDFDocument({ content: "Kind regards,\nDevon" }))
    expect(out).toContain("Kind regards,\nDevon")
  })
})
