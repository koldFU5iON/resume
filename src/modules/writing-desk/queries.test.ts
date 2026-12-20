import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/db", () => ({
  prisma: {
    writingDeskDocument: { findFirst: vi.fn(), findMany: vi.fn() },
    cVDocument: { findMany: vi.fn() },
    jobApplication: { findMany: vi.fn() },
  },
}))
vi.mock("@/modules/profile/snapshot", () => ({ buildProfileSnapshot: vi.fn() }))
vi.mock("./draft", () => ({ listDraftEvents: vi.fn() }))
vi.mock("./fact-check", () => ({ checkFacts: vi.fn() }))
vi.mock("./validate", () => ({ validateDraftMarkdown: vi.fn() }))
vi.mock("./master", () => ({ getMasterCvMarkdown: vi.fn() }))

import { prisma } from "@/lib/db"
import { buildProfileSnapshot } from "@/modules/profile/snapshot"
import { listDraftEvents } from "./draft"
import { checkFacts } from "./fact-check"
import { validateDraftMarkdown } from "./validate"
import { getMasterCvMarkdown } from "./master"
import { getMasterCvDeskView, getMergedExportPartner, getWritingDeskDocument, listWritingDeskDocuments, listWritingDeskJobs, listWritingDeskSourceCVs } from "./queries"

const mockDeskFindFirst = vi.mocked(prisma.writingDeskDocument.findFirst)
const mockDeskFindMany = vi.mocked(prisma.writingDeskDocument.findMany)
const mockCVFindMany = vi.mocked(prisma.cVDocument.findMany)
const mockJobFindMany = vi.mocked(prisma.jobApplication.findMany)
const mockBuildProfileSnapshot = vi.mocked(buildProfileSnapshot)
const mockListDraftEvents = vi.mocked(listDraftEvents)
const mockCheckFacts = vi.mocked(checkFacts)
const mockValidateDraftMarkdown = vi.mocked(validateDraftMarkdown)
const mockGetMasterCvMarkdown = vi.mocked(getMasterCvMarkdown)

const DESK_ROW = {
  id: "desk-1",
  name: "CV",
  content: "# Live",
  revision: 3,
  documentType: "cv",
  sourceType: null,
  sourceCvDocumentId: null,
  sourceLabel: null,
  draftContent: null,
  draftRevision: 0,
  draftUpdatedAt: null,
  updatedAt: new Date("2026-10-20T00:00:00Z"),
  jobApplication: { id: "job-1", title: "Engineer", company: "Acme", jobDescription: null },
}

describe("getWritingDeskDocument", () => {
  beforeEach(() => vi.clearAllMocks())

  it("looks up a document by its id, the profile and the job together", async () => {
    mockDeskFindFirst.mockResolvedValue(null)

    await expect(getWritingDeskDocument("profile-1", "job-1", "desk-1")).resolves.toBeNull()

    expect(mockDeskFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "desk-1", profileId: "profile-1", jobApplicationId: "job-1" },
    }))
  })

  it("returns a null draft and skips fact-checking when the desk has no draft", async () => {
    mockDeskFindFirst.mockResolvedValue(DESK_ROW as never)

    const desk = await getWritingDeskDocument("profile-1", "job-1", "desk-1")

    expect(desk).toEqual({
      id: "desk-1",
      name: "CV",
      content: "# Live",
      revision: 3,
      documentType: "cv",
      sourceType: null,
      sourceCvDocumentId: null,
      sourceLabel: null,
      jobApplication: { id: "job-1", title: "Engineer", company: "Acme", jobDescription: null },
      isMaster: false,
      draft: null,
    })
    expect(mockBuildProfileSnapshot).not.toHaveBeenCalled()
    expect(mockListDraftEvents).not.toHaveBeenCalled()
  })

  it("fills the pending draft with fact-check warnings, structural issues and recent events", async () => {
    const draftUpdatedAt = new Date("2026-10-23T10:00:00Z")
    const eventAt = new Date("2026-10-23T09:59:00Z")
    const snapshot = { experience: [] }
    const warnings = [{ kind: "employer", message: "Globex is not in your profile.", excerpt: "Globex" }]
    const issues = [{ severity: "warning", message: "Missing profile section." }]
    mockDeskFindFirst.mockResolvedValue({
      ...DESK_ROW,
      draftContent: "# Draft",
      draftRevision: 4,
      draftUpdatedAt,
    } as never)
    mockBuildProfileSnapshot.mockResolvedValue(snapshot as never)
    mockCheckFacts.mockReturnValue(warnings as never)
    mockValidateDraftMarkdown.mockReturnValue({ ok: true, issues } as never)
    mockListDraftEvents.mockResolvedValue([{ tool: "replace_section", createdAt: eventAt, apiTokenId: "token-1" }])

    const desk = await getWritingDeskDocument("profile-1", "job-1", "desk-1")

    expect(desk?.draft).toEqual({
      content: "# Draft",
      draftRevision: 4,
      updatedAt: draftUpdatedAt,
      warnings,
      issues,
      events: [{ tool: "replace_section", createdAt: eventAt }],
    })
    expect(mockBuildProfileSnapshot).toHaveBeenCalledWith("profile-1")
    expect(mockCheckFacts).toHaveBeenCalledWith("# Draft", snapshot)
    expect(mockValidateDraftMarkdown).toHaveBeenCalledWith("# Draft")
    expect(mockListDraftEvents).toHaveBeenCalledWith("profile-1", "desk-1", expect.any(Number))
  })

  it("lists only the pending draft's events, stopping at the create_draft that started it", async () => {
    const at = (minute: number) => new Date(`2026-10-23T10:${String(minute).padStart(2, "0")}:00Z`)
    mockDeskFindFirst.mockResolvedValue({ ...DESK_ROW, draftContent: "# Draft", draftRevision: 9, draftUpdatedAt: at(30) } as never)
    mockBuildProfileSnapshot.mockResolvedValue({} as never)
    mockCheckFacts.mockReturnValue([])
    mockValidateDraftMarkdown.mockReturnValue({ ok: true, issues: [] })
    mockListDraftEvents.mockResolvedValue([
      { tool: "remove_section", createdAt: at(30), apiTokenId: "token-1" },
      { tool: "create_draft", createdAt: at(20), apiTokenId: "token-1" },
      { tool: "replace_section", createdAt: at(10), apiTokenId: "token-1" },
      { tool: "create_draft", createdAt: at(5), apiTokenId: "token-1" },
    ])

    const desk = await getWritingDeskDocument("profile-1", "job-1", "desk-1")

    expect(desk?.draft?.events).toEqual([
      { tool: "remove_section", createdAt: at(30) },
      { tool: "create_draft", createdAt: at(20) },
    ])
  })
})

describe("getMergedExportPartner", () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([["cv", "cover-letter"], ["cover-letter", "cv"]])("for a %s, takes the newest non-empty %s of the profile's job", async (type, other) => {
    mockDeskFindMany.mockResolvedValue([
      { id: "newest-empty", name: "Blank", content: "  \n" },
      { id: "newer", name: "Newer", content: "Text" },
      { id: "older", name: "Older", content: "Text" },
    ] as never)

    await expect(getMergedExportPartner("profile-1", "job-1", type)).resolves.toEqual({ id: "newer", name: "Newer", content: "Text" })

    expect(mockDeskFindMany).toHaveBeenCalledWith({
      where: { profileId: "profile-1", jobApplicationId: "job-1", documentType: other },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { id: true, name: true, content: true },
    })
  })

  it("is null when every candidate is empty", async () => {
    mockDeskFindMany.mockResolvedValue([{ id: "a", name: "A", content: "" }] as never)
    await expect(getMergedExportPartner("profile-1", "job-1", "cv")).resolves.toBeNull()
  })

  it.each([null, "other", "interview-prep"])("does not query for type %s", async type => {
    await expect(getMergedExportPartner("profile-1", "job-1", type)).resolves.toBeNull()
    expect(mockDeskFindMany).not.toHaveBeenCalled()
  })
})

describe("getMasterCvDeskView", () => {
  beforeEach(() => vi.clearAllMocks())

  it("reads only the profile's job-less master document, and marks it as the master", async () => {
    mockDeskFindFirst.mockResolvedValue({ ...DESK_ROW, name: "Master CV", jobApplication: null, masterOfProfileId: "profile-1" } as never)

    const desk = await getMasterCvDeskView("profile-1")

    expect(mockDeskFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { masterOfProfileId: "profile-1", profileId: "profile-1", jobApplicationId: null },
    }))
    expect(desk).toMatchObject({ id: "desk-1", name: "Master CV", jobApplication: null, isMaster: true })
    expect(desk).not.toHaveProperty("masterOfProfileId")
  })
})

describe("listWritingDeskSourceCVs", () => {
  beforeEach(() => vi.clearAllMocks())

  it("offers the master CV first and never lists the old CV Builder master beside it", async () => {
    mockGetMasterCvMarkdown.mockResolvedValue(":::header\n# A\n{{contact}}\n:::")
    mockCVFindMany.mockResolvedValue([
      { id: "old-master", jobApplicationId: null, careerVerticalId: "vertical-1", jobTitle: null, company: null, updatedAt: new Date("2026-03-04T00:00:00Z") },
      { id: "previous-cv", jobApplicationId: "job-1", careerVerticalId: null, jobTitle: "Staff Engineer", company: "Acme", updatedAt: new Date("2026-03-03T00:00:00Z") },
    ] as never)

    await expect(listWritingDeskSourceCVs("profile-1")).resolves.toEqual([
      { id: "master-cv", label: "Master CV", sourceType: "master-cv" },
      { id: "previous-cv", label: "CV - Staff Engineer at Acme", sourceType: "previous-cv" },
    ])
  })

  it("offers no master CV when the profile has none", async () => {
    mockGetMasterCvMarkdown.mockResolvedValue(null)
    mockCVFindMany.mockResolvedValue([
      { id: "previous-cv", jobApplicationId: "job-1", careerVerticalId: null, jobTitle: "Staff Engineer", company: "Acme", updatedAt: new Date("2026-03-03T00:00:00Z") },
    ] as never)

    await expect(listWritingDeskSourceCVs("profile-1")).resolves.toEqual([
      { id: "previous-cv", label: "CV - Staff Engineer at Acme", sourceType: "previous-cv" },
    ])
  })

  it("excludes generating CVs at the database boundary and preserves source provenance", async () => {
    mockGetMasterCvMarkdown.mockResolvedValue("# Master")
    mockCVFindMany.mockResolvedValue([
      {
        id: "master-cv",
        jobApplicationId: null,
        careerVerticalId: "vertical-1",
        jobTitle: "Ignored for master CV",
        company: "Acme",
        updatedAt: new Date("2026-03-04T00:00:00Z"),
      },
      {
        id: "previous-cv",
        jobApplicationId: "job-1",
        careerVerticalId: null,
        jobTitle: "Staff Engineer",
        company: "Acme",
        updatedAt: new Date("2026-03-03T00:00:00Z"),
      },
    ] as never)

    await expect(listWritingDeskSourceCVs("profile-1")).resolves.toEqual([
      { id: "master-cv", label: "Master CV", sourceType: "master-cv" },
      { id: "previous-cv", label: "CV - Staff Engineer at Acme", sourceType: "previous-cv" },
    ])

    expect(mockCVFindMany).toHaveBeenCalledWith({
      where: { profileId: "profile-1", status: { not: "generating" } },
      select: {
        id: true,
        jobApplicationId: true,
        careerVerticalId: true,
        jobTitle: true,
        company: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
    })
  })
})

describe("listWritingDeskJobs", () => {
  beforeEach(() => vi.clearAllMocks())

  it("lists non-archived jobs with their primary document's type, document count and latest change", async () => {
    mockJobFindMany.mockResolvedValue([
      {
        id: "job-1",
        title: "Staff Engineer",
        company: "Acme",
        status: "in-progress",
        lastUpdated: new Date("2026-03-04T00:00:00Z"),
        writingDesks: [
          { documentType: "cv", updatedAt: new Date("2026-03-04T00:00:00Z") },
          { documentType: "other", updatedAt: new Date("2026-03-05T00:00:00Z") },
        ],
      },
      {
        id: "job-2",
        title: "Engineer",
        company: null,
        status: "applied",
        lastUpdated: new Date("2026-03-03T00:00:00Z"),
        writingDesks: [{ documentType: "cover-letter", updatedAt: new Date("2026-03-03T00:00:00Z") }],
      },
      {
        id: "job-3",
        title: "Designer",
        company: "Globex",
        status: "not started",
        lastUpdated: new Date("2026-03-02T00:00:00Z"),
        writingDesks: [],
      },
    ] as never)

    await expect(listWritingDeskJobs("profile-1")).resolves.toEqual([
      {
        id: "job-1",
        title: "Staff Engineer",
        company: "Acme",
        status: "in-progress",
        documentType: "cv",
        documentCount: 2,
        deskUpdatedAt: new Date("2026-03-05T00:00:00Z"),
      },
      {
        id: "job-2",
        title: "Engineer",
        company: null,
        status: "applied",
        documentType: "cover-letter",
        documentCount: 1,
        deskUpdatedAt: new Date("2026-03-03T00:00:00Z"),
      },
      {
        id: "job-3",
        title: "Designer",
        company: "Globex",
        status: "not started",
        documentType: null,
        documentCount: 0,
        deskUpdatedAt: null,
      },
    ])

    expect(mockJobFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { profileId: "profile-1", archivedAt: null },
      orderBy: { lastUpdated: "desc" },
    }))
  })
})

describe("listWritingDeskDocuments", () => {
  beforeEach(() => vi.clearAllMocks())

  it("lists one job's documents oldest first, scoped to the profile, flagging pending drafts", async () => {
    const at = new Date("2026-03-01T00:00:00Z")
    mockDeskFindMany.mockResolvedValue([
      { id: "a", name: "CV", documentType: "cv", draftContent: "# Draft", createdAt: at, updatedAt: at },
      { id: "b", name: "Notes", documentType: "nonsense", draftContent: null, createdAt: at, updatedAt: at },
    ] as never)

    await expect(listWritingDeskDocuments("profile-1", "job-1")).resolves.toEqual([
      { id: "a", name: "CV", documentType: "cv", hasDraft: true, createdAt: at, updatedAt: at },
      { id: "b", name: "Notes", documentType: null, hasDraft: false, createdAt: at, updatedAt: at },
    ])
    expect(mockDeskFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { profileId: "profile-1", jobApplicationId: "job-1" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }))
  })
})
