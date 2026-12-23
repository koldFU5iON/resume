import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/session", () => ({ requireProfile: vi.fn().mockResolvedValue({ profile: { id: "profile-1", name: "Devon Stanton" } }) }))
vi.mock("@/modules/writing-desk/queries", () => ({ getWritingDeskDocument: vi.fn(), getMergedExportPartner: vi.fn() }))
vi.mock("@/modules/writing-desk/merge-pdfs", () => ({ mergePdfs: vi.fn() }))
vi.mock("@react-pdf/renderer", () => ({ Font: { register: vi.fn(), getRegisteredFonts: () => ({}), load: vi.fn(), getFont: () => ({ data: { hasGlyphForCodePoint: () => true } }) }, renderToBuffer: vi.fn() }))
vi.mock("@/app/components/writing-desk-pdf-document", () => ({ WritingDeskPDFDocument: () => null }))

import type { ReactElement } from "react"
import type { NextRequest } from "next/server"
import { renderToBuffer } from "@react-pdf/renderer"
import { mergePdfs } from "@/modules/writing-desk/merge-pdfs"
import { getMergedExportPartner, getWritingDeskDocument } from "@/modules/writing-desk/queries"
import { GET } from "./[jobId]/documents/[documentId]/merged-pdf/route"

const job = { id: "job-1", title: "Lead PM", company: "Acme Co.", jobDescription: null }
const cv = { id: "cv-1", name: "CV", content: "# CV", documentType: "cv", jobApplication: job }
const letter = { id: "letter-1", name: "Letter", content: "Dear team", documentType: "cover-letter", jobApplication: job }

function setup(docs: Array<typeof cv>) {
  vi.mocked(getWritingDeskDocument).mockImplementation(async (_p, _j, id) => (docs.find(doc => doc.id === id) ?? null) as never)
  vi.mocked(getMergedExportPartner).mockImplementation(async (_p, _j, type) => (docs.find(doc => doc.documentType !== type) ?? null) as never)
}

const get = (documentId: string) => GET({} as NextRequest, { params: Promise.resolve({ jobId: "job-1", documentId }) })

beforeEach(() => {
  vi.clearAllMocks()
  // Each rendered "PDF" is its Markdown, so the merge input shows what went in.
  vi.mocked(renderToBuffer).mockImplementation(async element =>
    Buffer.from((element as unknown as ReactElement<{ markdown: string }>).props.markdown))
  vi.mocked(mergePdfs).mockResolvedValue(new Uint8Array([37, 80, 68, 70]))
  setup([cv, letter])
})

describe("merged PDF export", () => {
  it.each(["cv-1", "letter-1"])("puts the cover letter first when opened from %s", async documentId => {
    const res = await get(documentId)

    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/pdf")
    expect(vi.mocked(mergePdfs).mock.calls[0][0].map(String)).toEqual(["Dear team", "# CV"])
    expect(getWritingDeskDocument).toHaveBeenCalledWith("profile-1", "job-1", documentId)
  })

  it("names the file after the owner and job, and the PDF after the company and job", async () => {
    const res = await get("cv-1")

    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="Devon-Stanton_cover-letter-and-cv-Lead-PM.pdf"')
    expect(vi.mocked(mergePdfs).mock.calls[0][1]).toEqual({ title: "Acme Co.-Lead PM-cover-letter-and-cv" })
  })

  it("keeps the company out of the filename whether or not it is set", async () => {
    const jobApplication = { ...job, company: "" }
    setup([{ ...cv, jobApplication }, { ...letter, jobApplication }])

    const res = await get("cv-1")

    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="Devon-Stanton_cover-letter-and-cv-Lead-PM.pdf"')
  })

  it("answers 404 for a document that isn't the profile's or the job's", async () => {
    setup([])
    expect((await get("cv-1")).status).toBe(404)
    expect(mergePdfs).not.toHaveBeenCalled()
  })

  it.each([
    ["there is no partner", [cv]],
    ["the open document is empty", [{ ...cv, content: " " }, letter]],
    ["the partner has gone empty", [cv, { ...letter, content: "" }]],
    ["the type can't be merged", [{ ...cv, documentType: "other" }, letter]],
  ])("answers 409 when %s", async (_label, docs) => {
    setup(docs)

    const res = await get("cv-1")

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toEqual({ error: "Merged export needs a cover letter and a CV with text for this job." })
    expect(mergePdfs).not.toHaveBeenCalled()
  })

  it("answers 409 when the partner is deleted before it is loaded", async () => {
    setup([cv])
    vi.mocked(getMergedExportPartner).mockResolvedValue(letter as never)
    expect((await get("cv-1")).status).toBe(409)
  })

  it.each([
    ["the second render", () => vi.mocked(renderToBuffer).mockResolvedValueOnce(Buffer.from("ok")).mockRejectedValueOnce(new Error("render"))],
    ["the merge", () => vi.mocked(mergePdfs).mockRejectedValue(new Error("merge"))],
  ])("answers 500 with JSON and no PDF when %s throws", async (_label, fail) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    fail()

    const res = await get("cv-1")

    expect(res.status).toBe(500)
    expect(res.headers.get("Content-Type")).toContain("application/json")
    expect(res.headers.get("Content-Disposition")).toBeNull()
    await expect(res.json()).resolves.toEqual({ error: "Couldn't create the merged PDF. Try again, or export each document on its own." })
    log.mockRestore()
  })
})
