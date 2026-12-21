import { describe, expect, it } from "vitest"
import { renderToBuffer } from "@react-pdf/renderer"
import { extractLinks, extractText, getDocumentProxy } from "unpdf"
import { WritingDeskPDFDocument } from "@/app/components/writing-desk-pdf-document"
import { mergePdfs } from "./merge-pdfs"

const LETTER = "Dear team,\n\nThe lighthouse phrase. See [my site](https://example.com/portfolio).\n\nRegards"

const CV = [
  "# Sample Person",
  ...Array.from({ length: 14 }, (_, section) => [
    `## Section ${section + 1}`,
    ...Array.from({ length: 9 }, (_, bullet) => `- Bullet ${section + 1}.${bullet + 1} delivered the orchard programme across several teams`),
  ].join("\n")),
].join("\n\n")

async function render(markdown: string, documentType: "cv" | "cover-letter") {
  return new Uint8Array(await renderToBuffer(<WritingDeskPDFDocument markdown={markdown} documentType={documentType} title="fixture" />))
}

/** Page text, sizes and links. unpdf takes ownership of its input, so it gets a copy. */
async function read(buffer: Uint8Array) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  const { text } = await extractText(pdf, { mergePages: false })
  const sizes = await Promise.all(text.map(async (_, index) => (await pdf.getPage(index + 1)).view))
  const { links } = await extractLinks(pdf)
  const title = ((await pdf.getMetadata()).info as { Title?: string }).Title
  return { pages: text, sizes, links, title }
}

describe("mergePdfs", () => {
  it("keeps every page of each input, in order, with its text, size and links", async () => {
    const letter = await render(LETTER, "cover-letter")
    const cv = await render(CV, "cv")
    const [first, second] = [await read(letter), await read(cv)]
    expect(first.pages).toHaveLength(1)
    expect(second.pages.length).toBeGreaterThanOrEqual(3)

    const merged = await read(await mergePdfs([letter, cv], { title: "Acme-Lead-cover-letter-and-cv" }))

    expect(merged.pages).toHaveLength(1 + second.pages.length)
    expect(merged.pages).toEqual([...first.pages, ...second.pages])
    expect(merged.pages[0]).toContain("lighthouse phrase")
    expect(merged.sizes).toEqual([...first.sizes, ...second.sizes])
    for (const size of merged.sizes) expect(size.map(Math.round)).toEqual([0, 0, 595, 842]) // A4
    for (const page of merged.pages) expect(page.trim()).not.toBe("")
    expect(merged.links).toEqual([...first.links, ...second.links])
    expect(merged.links[0]).toContain("https://example.com/portfolio")
    expect(merged.title).toBe("Acme-Lead-cover-letter-and-cv")
  }, 30_000) // renders and embeds fonts for a multi-page CV: slow when the suite runs in parallel

  it("rejects when an input isn't a PDF", async () => {
    const letter = await render(LETTER, "cover-letter")
    await expect(mergePdfs([letter, new Uint8Array([1, 2, 3])], { title: "x" })).rejects.toThrow()
  })
})
