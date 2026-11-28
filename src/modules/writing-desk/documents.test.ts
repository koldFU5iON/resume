import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/db", () => ({
  prisma: {
    writingDeskDocument: { create: vi.fn(), count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    jobApplication: { findFirst: vi.fn() },
    cVDocument: { findFirst: vi.fn() },
    coverLetterDocument: { findFirst: vi.fn() },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
  },
}))
vi.mock("@/modules/cv/schema", () => ({ parseCVContent: vi.fn() }))
vi.mock("./from-cv-content", () => ({ cvContentToDeskMarkdown: vi.fn() }))

import { prisma } from "@/lib/db"
import { cvContentToDeskMarkdown } from "./from-cv-content"
import {
  COPIED_COVER_LETTER_NAME,
  copyCoverLetterToWritingDesk,
  copyCvToWritingDesk,
  createWritingDeskDocument,
  deleteWritingDeskDocument,
  ensurePrimaryWritingDesk,
  getPrimaryWritingDeskId,
  jobDocumentsLockKey,
  renameWritingDeskDocument,
} from "./documents"
import { MAX_WRITING_DESK_DOCUMENTS_PER_JOB } from "./schema"

const mockJob = vi.mocked(prisma.jobApplication.findFirst)
const mockCv = vi.mocked(prisma.cVDocument.findFirst)
const mockCreate = vi.mocked(prisma.writingDeskDocument.create)
const mockCount = vi.mocked(prisma.writingDeskDocument.count)
const mockFindFirst = vi.mocked(prisma.writingDeskDocument.findFirst)
const mockUpdateMany = vi.mocked(prisma.writingDeskDocument.updateMany)
const mockFindMany = vi.mocked(prisma.writingDeskDocument.findMany)
const mockDeleteMany = vi.mocked(prisma.writingDeskDocument.deleteMany)
const mockExecuteRaw = vi.mocked(prisma.$executeRaw)
const mockTransaction = vi.mocked(prisma.$transaction)

const PROFILE = "profile-1"
const ORDER = [{ createdAt: "asc" }, { id: "asc" }]

beforeEach(() => {
  vi.resetAllMocks()
  mockTransaction.mockImplementation((async (fn: (tx: typeof prisma) => unknown) => fn(prisma)) as never)
  mockJob.mockResolvedValue({ id: "job-1" } as never)
  mockCount.mockResolvedValue(0)
  mockCreate.mockResolvedValue({ id: "desk-new" } as never)
})

function lockedJobKeys(): string[] {
  return mockExecuteRaw.mock.calls.map(call => call.slice(1).join(""))
}

describe("createWritingDeskDocument", () => {
  it("adds a blank named document beside the job's others, under the job's lock", async () => {
    mockCount.mockResolvedValue(2)

    await expect(createWritingDeskDocument(PROFILE, { jobId: "job-1", name: "  Notes  ", documentType: "other" }))
      .resolves.toEqual({ ok: true, id: "desk-new" })

    expect(mockJob).toHaveBeenCalledWith({ where: { id: "job-1", profileId: PROFILE }, select: { id: true } })
    expect(lockedJobKeys()).toEqual([jobDocumentsLockKey("job-1")])
    expect(mockCount).toHaveBeenCalledWith({ where: { profileId: PROFILE, jobApplicationId: "job-1" } })
    expect(mockCreate).toHaveBeenCalledWith({
      data: {
        profileId: PROFILE,
        jobApplicationId: "job-1",
        name: "Notes",
        documentType: "other",
        sourceType: "blank",
        sourceCvDocumentId: null,
        sourceLabel: "Blank document",
      },
      select: { id: true },
    })
  })

  it("starts from one of the profile's CVs, copying its content and recording the source", async () => {
    mockCv.mockResolvedValue({
      id: "cv-1",
      generatedContent: "{}",
      jobApplicationId: "job-0",
      careerVerticalId: null,
      jobTitle: "Lead PM",
      company: "Acme",
      updatedAt: new Date("2026-03-01T00:00:00Z"),
    } as never)
    vi.mocked(cvContentToDeskMarkdown).mockReturnValue("# From CV")

    await createWritingDeskDocument(PROFILE, { jobId: "job-1", name: "CV for Acme", documentType: "cv", sourceCvId: "cv-1" })

    expect(mockCv).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "cv-1", profileId: PROFILE } }))
    expect(mockCreate.mock.calls[0][0].data).toMatchObject({
      name: "CV for Acme",
      documentType: "cv",
      content: "# From CV",
      sourceType: "previous-cv",
      sourceCvDocumentId: "cv-1",
      sourceLabel: "CV - Lead PM at Acme",
    })
  })

  it("refuses another profile's job: nothing is read from its documents or created", async () => {
    mockJob.mockResolvedValue(null)

    await expect(createWritingDeskDocument(PROFILE, { jobId: "job-other", name: "CV" }))
      .resolves.toMatchObject({ ok: false, reason: "job_not_found" })
    expect(mockCount).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("refuses a source CV that isn't the profile's", async () => {
    mockCv.mockResolvedValue(null)

    await expect(createWritingDeskDocument(PROFILE, { jobId: "job-1", name: "CV", sourceCvId: "cv-other" }))
      .resolves.toMatchObject({ ok: false, reason: "source_not_found" })
    expect(mockCv).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "cv-other", profileId: PROFILE } }))
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it.each([
    ["an empty name", { jobId: "job-1", name: "   " }],
    ["an overlong name", { jobId: "job-1", name: "x".repeat(81) }],
    ["a control character", { jobId: "job-1", name: "CV\u0007" }],
    ["an unknown type", { jobId: "job-1", name: "CV", documentType: "memo" }],
    ["a missing job id", { name: "CV" }],
    ["a non-object", "CV"],
  ])("validates at the boundary: refuses %s without touching the database", async (_label, input) => {
    await expect(createWritingDeskDocument(PROFILE, input)).resolves.toMatchObject({ ok: false, reason: "invalid" })
    expect(mockJob).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("holds the per-job cap", async () => {
    mockCount.mockResolvedValue(MAX_WRITING_DESK_DOCUMENTS_PER_JOB)

    await expect(createWritingDeskDocument(PROFILE, { jobId: "job-1", name: "One more" }))
      .resolves.toMatchObject({ ok: false, reason: "limit" })
    expect(mockCreate).not.toHaveBeenCalled()
  })
})

describe("primary document (job-scoped URL compatibility)", () => {
  it("is the oldest document by (createdAt, id), scoped to the profile and job", async () => {
    mockFindFirst.mockResolvedValue({ id: "desk-original" } as never)

    await expect(getPrimaryWritingDeskId(PROFILE, "job-1")).resolves.toBe("desk-original")
    expect(mockFindFirst).toHaveBeenCalledWith({
      where: { profileId: PROFILE, jobApplicationId: "job-1" },
      orderBy: ORDER,
      select: { id: true },
    })
  })

  it("opens the existing primary document without locking or creating", async () => {
    mockFindFirst.mockResolvedValue({ id: "desk-original" } as never)

    await expect(ensurePrimaryWritingDesk(PROFILE, "job-1")).resolves.toEqual({ id: "desk-original" })
    expect(mockExecuteRaw).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("creates one blank, unnamed document under the lock when the job has none", async () => {
    mockFindFirst.mockResolvedValue(null)

    await expect(ensurePrimaryWritingDesk(PROFILE, "job-1")).resolves.toEqual({ id: "desk-new" })
    expect(lockedJobKeys()).toEqual([jobDocumentsLockKey("job-1")])
    expect(mockCreate).toHaveBeenCalledWith({
      data: { profileId: PROFILE, jobApplicationId: "job-1", name: "Untitled document" },
      select: { id: true },
    })
  })

  it("re-checks under the lock, so a concurrent first visit can't create a second document", async () => {
    mockFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "desk-raced" } as never)

    await expect(ensurePrimaryWritingDesk(PROFILE, "job-1")).resolves.toEqual({ id: "desk-raced" })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("returns null for another profile's job and creates nothing", async () => {
    mockJob.mockResolvedValue(null)

    await expect(ensurePrimaryWritingDesk(PROFILE, "job-other")).resolves.toBeNull()
    expect(mockFindFirst).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })
})

describe("renameWritingDeskDocument", () => {
  it("stores the trimmed name on the profile's own document without bumping its revision", async () => {
    mockUpdateMany.mockResolvedValue({ count: 1 })

    await expect(renameWritingDeskDocument(PROFILE, { documentId: "desk-1", name: "  CV for recruiters  " }))
      .resolves.toEqual({ ok: true, name: "CV for recruiters" })

    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { id: "desk-1", profileId: PROFILE },
      data: { name: "CV for recruiters" },
    })
  })

  it("refuses another profile's document (or a missing one) without changing anything", async () => {
    mockUpdateMany.mockResolvedValue({ count: 0 })

    await expect(renameWritingDeskDocument(PROFILE, { documentId: "someone-elses", name: "Mine now" }))
      .resolves.toMatchObject({ ok: false, reason: "not_found" })
    expect(mockUpdateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "someone-elses", profileId: PROFILE } }))
  })

  it.each([
    ["an empty name", "   "],
    ["a name over 80 characters", "x".repeat(81)],
    ["control characters", "CV\u0007"],
    ["a non-string name", 42],
  ])("rejects %s without writing", async (_label, name) => {
    await expect(renameWritingDeskDocument(PROFILE, { documentId: "desk-1", name }))
      .resolves.toMatchObject({ ok: false, reason: "invalid" })
    expect(mockUpdateMany).not.toHaveBeenCalled()
  })

  it("accepts exactly 80 characters", async () => {
    mockUpdateMany.mockResolvedValue({ count: 1 })
    await expect(renameWritingDeskDocument(PROFILE, { documentId: "desk-1", name: "x".repeat(80) }))
      .resolves.toEqual({ ok: true, name: "x".repeat(80) })
  })
})

describe("createWritingDeskDocument from the + dialog", () => {
  it("refuses an empty or over-long name without touching the job or creating", async () => {
    for (const name of ["", "   ", "y".repeat(81)]) {
      await expect(createWritingDeskDocument(PROFILE, { jobId: "job-1", name, documentType: "cv" }))
        .resolves.toMatchObject({ ok: false, reason: "invalid" })
    }
    expect(mockJob).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("only reads the source CV (scoped to the profile), so importing leaves it unchanged", async () => {
    mockCv.mockResolvedValue({
      id: "cv-1",
      generatedContent: "{}",
      jobApplicationId: null,
      careerVerticalId: "v-1",
      jobTitle: null,
      company: null,
      updatedAt: new Date("2026-03-01T00:00:00Z"),
    } as never)
    vi.mocked(cvContentToDeskMarkdown).mockReturnValue("# Me")

    await expect(createWritingDeskDocument(PROFILE, { jobId: "job-1", name: "CV 2", documentType: "cv", sourceCvId: "cv-1" }))
      .resolves.toEqual({ ok: true, id: "desk-new" })

    expect(mockCv).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "cv-1", profileId: PROFILE } }))
    // The prisma mock exposes no CV writes at all; the copy lands only on the new document.
    expect(Object.keys(prisma.cVDocument)).toEqual(["findFirst"])
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ name: "CV 2", content: "# Me", sourceType: "master-cv", sourceCvDocumentId: "cv-1" }),
    }))
  })

  it("refuses the eleventh document on a job", async () => {
    mockCount.mockResolvedValue(MAX_WRITING_DESK_DOCUMENTS_PER_JOB)
    expect(MAX_WRITING_DESK_DOCUMENTS_PER_JOB).toBe(10)
    await expect(createWritingDeskDocument(PROFILE, { jobId: "job-1", name: "One more", documentType: "other" }))
      .resolves.toMatchObject({ ok: false, reason: "limit" })
    expect(mockCreate).not.toHaveBeenCalled()
  })
})

describe("deleteWritingDeskDocument", () => {
  const docs = (...ids: string[]) => ids.map(id => ({ id }))

  beforeEach(() => {
    mockFindMany.mockResolvedValue(docs("desk-a", "desk-b", "desk-c") as never)
    mockDeleteMany.mockResolvedValue({ count: 1 })
  })

  it("deletes only that document, scoped to the profile and job, under the job's lock", async () => {
    await expect(deleteWritingDeskDocument(PROFILE, { jobId: "job-1", documentId: "desk-b" }))
      .resolves.toEqual({ ok: true, nextDocumentId: "desk-c" })

    expect(mockJob).toHaveBeenCalledWith({ where: { id: "job-1", profileId: PROFILE }, select: { id: true } })
    expect(lockedJobKeys()).toEqual([jobDocumentsLockKey("job-1")])
    expect(mockFindMany).toHaveBeenCalledWith({
      where: { profileId: PROFILE, jobApplicationId: "job-1" },
      orderBy: ORDER,
      select: { id: true },
    })
    expect(mockDeleteMany).toHaveBeenCalledTimes(1)
    expect(mockDeleteMany).toHaveBeenCalledWith({ where: { id: "desk-b", profileId: PROFILE, jobApplicationId: "job-1" } })
  })

  it("opens the previous document after deleting the last one, and none after deleting the only one", async () => {
    await expect(deleteWritingDeskDocument(PROFILE, { jobId: "job-1", documentId: "desk-c" }))
      .resolves.toEqual({ ok: true, nextDocumentId: "desk-b" })

    mockFindMany.mockResolvedValue(docs("desk-a") as never)
    await expect(deleteWritingDeskDocument(PROFILE, { jobId: "job-1", documentId: "desk-a" }))
      .resolves.toEqual({ ok: true, nextDocumentId: null })
  })

  it("refuses another profile's job without deleting anything", async () => {
    mockJob.mockResolvedValue(null)

    await expect(deleteWritingDeskDocument(PROFILE, { jobId: "job-x", documentId: "desk-b" }))
      .resolves.toMatchObject({ ok: false, reason: "not_found" })
    expect(mockDeleteMany).not.toHaveBeenCalled()
  })

  it("refuses a document that isn't on this job (or isn't the profile's, or is already gone)", async () => {
    await expect(deleteWritingDeskDocument(PROFILE, { jobId: "job-1", documentId: "desk-other" }))
      .resolves.toMatchObject({ ok: false, reason: "not_found" })
    expect(mockDeleteMany).not.toHaveBeenCalled()
  })

  it("reports not_found when the row vanished before the delete", async () => {
    mockDeleteMany.mockResolvedValue({ count: 0 })

    await expect(deleteWritingDeskDocument(PROFILE, { jobId: "job-1", documentId: "desk-a" }))
      .resolves.toMatchObject({ ok: false, reason: "not_found" })
  })

  it("validates input at the boundary", async () => {
    await expect(deleteWritingDeskDocument(PROFILE, { jobId: "job-1" }))
      .resolves.toMatchObject({ ok: false, reason: "invalid" })
    expect(mockJob).not.toHaveBeenCalled()
  })
})

describe("copyCvToWritingDesk (#469)", () => {
  beforeEach(() => vi.clearAllMocks())

  it("refuses a CV that isn't the profile's, reading it scoped to the profile", async () => {
    vi.mocked(prisma.cVDocument.findFirst).mockResolvedValue(null)
    await expect(copyCvToWritingDesk("profile-1", "cv-x")).resolves.toMatchObject({ ok: false, reason: "not_found" })
    expect(vi.mocked(prisma.cVDocument.findFirst).mock.calls[0][0]).toMatchObject({ where: { id: "cv-x", profileId: "profile-1" } })
    expect(prisma.writingDeskDocument.create).not.toHaveBeenCalled()
  })

  it("refuses a CV with no job (desk documents other than the master belong to a job)", async () => {
    vi.mocked(prisma.cVDocument.findFirst).mockResolvedValue({ id: "cv-1", jobApplicationId: null } as never)
    await expect(copyCvToWritingDesk("profile-1", "cv-1")).resolves.toMatchObject({ ok: false, reason: "no_job" })
    expect(prisma.writingDeskDocument.create).not.toHaveBeenCalled()
  })
})

describe("copyCoverLetterToWritingDesk (#469)", () => {
  const mockLetter = vi.mocked(prisma.coverLetterDocument.findFirst)
  const letter = {
    id: "cl-1",
    content: "Dear team,\n\nI would like to apply.",
    jobApplicationId: "job-1",
    jobTitle: "Engineer",
    company: "Acme",
    updatedAt: new Date("2026-06-01"),
  }

  it("copies the letter as it is into a NEW cover letter document on its job, under the job's lock", async () => {
    mockLetter.mockResolvedValue(letter as never)

    await expect(copyCoverLetterToWritingDesk(PROFILE, "cl-1"))
      .resolves.toEqual({ ok: true, jobId: "job-1", documentId: "desk-new" })

    expect(mockLetter.mock.calls[0][0]).toMatchObject({ where: { id: "cl-1", profileId: PROFILE } })
    expect(mockJob).toHaveBeenCalledWith({ where: { id: "job-1", profileId: PROFILE }, select: { id: true } })
    expect(lockedJobKeys()).toEqual([jobDocumentsLockKey("job-1")])
    expect(mockCreate).toHaveBeenCalledWith({
      data: {
        profileId: PROFILE,
        jobApplicationId: "job-1",
        name: COPIED_COVER_LETTER_NAME,
        documentType: "cover-letter",
        content: letter.content,
        sourceType: "previous-cover-letter",
        sourceCvDocumentId: null,
        sourceLabel: "Cover letter - Engineer at Acme",
      },
      select: { id: true },
    })
  })

  it("names the source from the job when the letter doesn't carry its title and company", async () => {
    mockLetter.mockResolvedValue({ ...letter, jobTitle: null, company: null, jobApplication: { title: "Planner", company: "Initech" } } as never)
    await copyCoverLetterToWritingDesk(PROFILE, "cl-1")
    expect(mockCreate.mock.calls[0][0]).toMatchObject({ data: { sourceLabel: "Cover letter - Planner at Initech" } })
  })

  it("refuses a letter that isn't the profile's", async () => {
    mockLetter.mockResolvedValue(null)
    await expect(copyCoverLetterToWritingDesk(PROFILE, "cl-x")).resolves.toMatchObject({ ok: false, reason: "not_found" })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("refuses a letter with no job, or with no content", async () => {
    mockLetter.mockResolvedValueOnce({ ...letter, jobApplicationId: null } as never)
    await expect(copyCoverLetterToWritingDesk(PROFILE, "cl-1")).resolves.toMatchObject({ ok: false, reason: "no_job" })
    mockLetter.mockResolvedValueOnce({ ...letter, content: "  \n " } as never)
    await expect(copyCoverLetterToWritingDesk(PROFILE, "cl-1")).resolves.toMatchObject({ ok: false, reason: "empty" })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("refuses when the job is no longer the profile's", async () => {
    mockLetter.mockResolvedValue(letter as never)
    mockJob.mockResolvedValue(null)
    await expect(copyCoverLetterToWritingDesk(PROFILE, "cl-1")).resolves.toMatchObject({ ok: false, reason: "not_found" })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("respects the per-job document cap", async () => {
    mockLetter.mockResolvedValue(letter as never)
    mockCount.mockResolvedValue(MAX_WRITING_DESK_DOCUMENTS_PER_JOB)
    await expect(copyCoverLetterToWritingDesk(PROFILE, "cl-1")).resolves.toMatchObject({ ok: false, reason: "limit" })
    expect(mockCreate).not.toHaveBeenCalled()
  })
})
