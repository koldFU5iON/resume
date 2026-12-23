import { createElement } from "react"
import { describe, expect, it } from "vitest"
import { definePDFJSModule, extractText, getDocumentProxy } from "unpdf"
import { renderPdfBuffer } from "@/lib/pdf-fonts"
import { WritingDeskPDFDocument } from "@/app/components/writing-desk-pdf-document"
import { CoverLetterPDFDocument } from "@/app/components/cover-letter-pdf-document"
import { CVPDFDocument } from "@/app/components/cv-pdf-document"
import type { CVWithMeta } from "@/modules/cv/types"

// Documents are passed as elements, as the routes do, so their text is checked
// during the render, after the fonts have loaded.
async function pdfText(element: unknown) {
  await definePDFJSModule(() => import("pdfjs-dist/legacy/build/pdf.mjs"))
  const pdf = await getDocumentProxy(new Uint8Array(await renderPdfBuffer(element as Parameters<typeof renderPdfBuffer>[0])))
  const { text } = await extractText(pdf, { mergePages: true })
  return text
}

// Arrows and maths signs come from the mono font, check marks have a near
// equivalent, and emoji and CJK (no bundled glyph) show as a box.
const input = "Thanks 🚀 a → b ≥ c ✓ done 👩‍💻 中文"
const expected = "Thanks □ a → b ≥ c √ done □ □□"

const cv = (content: string) =>
  ({
    profileName: "A",
    content: { sections: [{ type: "profile", visible: true, data: { content } }] },
  }) as unknown as CVWithMeta

describe("PDF characters the body font lacks", () => {
  it.each([
    ["writing desk", () => createElement(WritingDeskPDFDocument, { markdown: input, documentType: "cv" })],
    ["cover letter", () => createElement(CoverLetterPDFDocument, { content: input })],
    ["CV", () => createElement(CVPDFDocument, { cv: cv(input) })],
  ])("never prints wrong symbols in a %s PDF", async (_name, element) => {
    expect(await pdfText(element())).toContain(expected)
  })

  it("renders them in bold, italic and code runs", async () => {
    const out = await pdfText(createElement(WritingDeskPDFDocument, { markdown: "**a → b** *c → d* `e → 🚀`", documentType: null }))
    expect(out).toContain("a → b c → d e → □")
  })

  it("renders inline code inside italics and bold italics", async () => {
    const out = await pdfText(createElement(WritingDeskPDFDocument, { markdown: "*run `npm test` now* ***and `lint`***", documentType: null }))
    expect(out).toContain("run npm test now and lint")
  })
})
