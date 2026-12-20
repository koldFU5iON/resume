import { describe, it, expect } from "vitest"
import {
  activeJobDocument,
  canAddWritingDeskDocument,
  isLegacyDocumentKind,
  unlistedWritingDeskDocument,
  isJobCoverLetterGenerationPath,
  isJobCvGenerationPath,
  isJobDeepDivePath,
  jobCoverLetterGenerationHref,
  jobCvGenerationHref,
  jobExtraDestinations,
  jobDocumentCreateLinks,
  jobDocumentLinks,
  jobWritingDeskHref,
  nextCompactState,
  withCurrentDocument,
  writingDeskDocumentHref,
  writingDeskMergedPdfHref,
  writingDeskPdfHref,
  type JobDocumentAssets,
} from "./workspace-nav"

const none: JobDocumentAssets = {
  jobId: "job1",
  interviewPrepSessionId: null,
  writingDesks: [],
}
const all: JobDocumentAssets = {
  ...none,
  interviewPrepSessionId: "prep1",
  writingDesks: [{ id: "desk1", name: "CV", documentType: "cv" }],
}
const several: JobDocumentAssets = {
  ...none,
  writingDesks: [
    { id: "deskA", name: "CV for recruiters", documentType: "cv" },
    { id: "deskB", name: "CV", documentType: "cv" },
    { id: "deskN", name: "Interview notes", documentType: "other" },
    { id: "deskU", name: "Untitled document", documentType: null },
  ],
}

describe("jobDocumentLinks", () => {
  it("always starts with the Job Description", () => {
    expect(jobDocumentLinks(none).map((l) => l.kind)).toEqual(["description"])
  })

  it("has no generic Writing Desk tab for a job with no document: + creates documents", () => {
    expect(jobDocumentLinks(none).some((l) => l.kind === "writing-desk")).toBe(false)
    expect(jobDocumentLinks(none).some((l) => l.href === jobWritingDeskHref("job1"))).toBe(false)
  })

  it("gives each named document its own tab, in the given (oldest-first) order, at its stable URL", () => {
    const desks = jobDocumentLinks(several).filter((l) => l.kind === "writing-desk")
    expect(desks.map((l) => l.label)).toEqual(["CV for recruiters", "CV", "Interview notes", "Untitled document"])
    expect(desks.map((l) => l.href)).toEqual([
      "/dashboard/job-applications/view/job1/writing/deskA",
      "/dashboard/job-applications/view/job1/writing/deskB",
      "/dashboard/job-applications/view/job1/writing/deskN",
      "/dashboard/job-applications/view/job1/writing/deskU",
    ])
    expect(new Set(jobDocumentLinks(several).map((l) => l.key)).size).toBe(5)
  })

  it("adds the type as detail only when the name doesn't already say it", () => {
    const desks = jobDocumentLinks(several).filter((l) => l.kind === "writing-desk")
    expect(desks.map((l) => l.detail)).toEqual(["CV", undefined, "Other", undefined])
  })

  it("keeps the agreed order and the existing editor routes", () => {
    const links = jobDocumentLinks(all)
    expect(links.map((l) => l.kind)).toEqual(["description", "writing-desk", "interview-prep"])
    expect(links.map((l) => l.href)).toEqual([
      "/dashboard/job-applications/view/job1",
      "/dashboard/job-applications/view/job1/writing/desk1",
      "/dashboard/interview-prep/prep1",
    ])
    expect(links[1].label).toBe("CV")
    expect(links[1].detail).toBeUndefined()
  })

  it("has no tab for the old CV Builder or cover letter editor: the writing desk replaces them", () => {
    const hrefs = jobDocumentLinks(all).map((l) => l.href)
    expect(hrefs.some((h) => h.startsWith("/dashboard/cv-builder"))).toBe(false)
    expect(hrefs.some((h) => h.startsWith("/dashboard/cover-letters"))).toBe(false)
  })

  it("names the legacy editor beside its tab, so it isn't mistaken for a Writing Desk document", () => {
    expect(jobDocumentLinks(all).slice(2).map((l) => l.detail)).toEqual(["Prep session"])
  })

  it("marks only the legacy editor's tab as deprecating (#379)", () => {
    expect(jobDocumentLinks(all).map((l) => l.deprecated ?? false)).toEqual([false, false, true])
    expect(jobDocumentLinks(all).map((l) => isLegacyDocumentKind(l.kind))).toEqual([false, false, true])
  })
})

describe("jobDocumentCreateLinks", () => {
  it("offers only interview prep: CVs and cover letters are made in the writing desk", () => {
    expect(jobDocumentCreateLinks(none).map((l) => l.href)).toEqual([
      "/dashboard/interview-prep/new?jobId=job1",
    ])
    expect(jobDocumentCreateLinks(all)).toEqual([])
  })
})

describe("activeJobDocument", () => {
  const links = jobDocumentLinks(all)

  it("matches the hub only exactly", () => {
    expect(activeJobDocument("/dashboard/job-applications/view/job1", links)).toBe("description")
    expect(activeJobDocument("/dashboard/job-applications/view/job1/", links)).toBe("description")
    expect(activeJobDocument("/dashboard/job-applications/view/job1/deep-dive", links)).toBeNull()
  })

  it("matches documents and their sub-routes", () => {
    expect(activeJobDocument("/dashboard/job-applications/view/job1/writing/desk1", links)).toBe("writing-desk:desk1")
    expect(activeJobDocument("/dashboard/interview-prep/prep1", links)).toBe("interview-prep")
  })

  it("marks no tab on an old CV or cover letter page, which the nav no longer lists", () => {
    expect(activeJobDocument("/dashboard/cover-letters/cl1/guide", links)).toBeNull()
    expect(activeJobDocument("/dashboard/cv-builder/cv1", links)).toBeNull()
  })

  it("does not match a different document with a shared id prefix", () => {
    expect(activeJobDocument("/dashboard/interview-prep/prep10", links)).toBeNull()
    expect(activeJobDocument("/dashboard/job-applications/view/job1/writing/desk10", links)).toBeNull()
  })

  it("marks exactly the open document when the job has several", () => {
    const many = jobDocumentLinks(several)
    expect(activeJobDocument("/dashboard/job-applications/view/job1/writing/deskB", many)).toBe("writing-desk:deskB")
    expect(activeJobDocument("/dashboard/job-applications/view/job1/writing/deskN/", many)).toBe("writing-desk:deskN")
  })

  it("marks nothing on the legacy job-scoped URL, which only redirects", () => {
    expect(activeJobDocument("/dashboard/job-applications/view/job1/writing", jobDocumentLinks(none))).toBeNull()
  })
})

describe("canAddWritingDeskDocument", () => {
  const withDesks = (n: number): JobDocumentAssets => ({
    ...none,
    writingDesks: Array.from({ length: n }, (_, i) => ({ id: `d${i}`, name: `Doc ${i}`, documentType: null })),
  })

  it("allows documents up to the per-job cap of 10, and not beyond", () => {
    expect(canAddWritingDeskDocument(withDesks(0))).toBe(true)
    expect(canAddWritingDeskDocument(withDesks(9))).toBe(true)
    expect(canAddWritingDeskDocument(withDesks(10))).toBe(false)
    expect(canAddWritingDeskDocument(withDesks(11))).toBe(false)
  })
})

describe("unlistedWritingDeskDocument", () => {
  it("names a document the nav doesn't list yet, so it can refresh once", () => {
    expect(unlistedWritingDeskDocument("/dashboard/job-applications/view/job1/writing/deskNew", none)).toBe("deskNew")
    expect(unlistedWritingDeskDocument("/dashboard/job-applications/view/job1/writing/deskNew/", several)).toBe("deskNew")
  })

  it("is null for listed documents and other routes", () => {
    expect(unlistedWritingDeskDocument("/dashboard/job-applications/view/job1/writing/deskB", several)).toBeNull()
    expect(unlistedWritingDeskDocument("/dashboard/job-applications/view/job1/writing", none)).toBeNull()
    expect(unlistedWritingDeskDocument("/dashboard/job-applications/view/job1", none)).toBeNull()
    expect(unlistedWritingDeskDocument("/dashboard/job-applications/view/job2/writing/deskX", none)).toBeNull()
    expect(unlistedWritingDeskDocument("/dashboard/cv-builder/cv1", none)).toBeNull()
  })
})

describe("isJobDeepDivePath", () => {
  it("matches the report and its runs", () => {
    expect(isJobDeepDivePath("/dashboard/job-applications/view/job1/deep-dive", "job1")).toBe(true)
    expect(isJobDeepDivePath("/dashboard/job-applications/view/job1", "job1")).toBe(false)
  })
})

describe("nextCompactState", () => {
  const room = 2000

  it("compacts only past the upper threshold", () => {
    expect(nextCompactState(false, { scrollTop: 60, maxScroll: room, pinned: false })).toBe(false)
    expect(nextCompactState(false, { scrollTop: 90, maxScroll: room, pinned: false })).toBe(true)
  })

  it("stays compact between the thresholds (no jitter)", () => {
    expect(nextCompactState(true, { scrollTop: 50, maxScroll: room, pinned: false })).toBe(true)
    expect(nextCompactState(true, { scrollTop: 20, maxScroll: room, pinned: false })).toBe(false)
  })

  it("doesn't compact content too short to stay past the threshold", () => {
    expect(nextCompactState(false, { scrollTop: 100, maxScroll: 150, pinned: false })).toBe(false)
  })

  it("keeps the controls open after an explicit expand", () => {
    expect(nextCompactState(false, { scrollTop: 400, maxScroll: room, pinned: true })).toBe(false)
  })
})

describe("withCurrentDocument", () => {
  it("points the interview prep tab at the session on screen, not the newest", () => {
    const assets = withCurrentDocument(all, { kind: "interview-prep", id: "old-prep" })
    const links = jobDocumentLinks(assets)
    expect(links.find((l) => l.kind === "interview-prep")?.href).toBe("/dashboard/interview-prep/old-prep")
    expect(activeJobDocument("/dashboard/interview-prep/old-prep", links)).toBe("interview-prep")
  })

  it("adds no tab for an old CV or cover letter on screen", () => {
    for (const kind of ["cv", "cover-letter"] as const) {
      const assets = withCurrentDocument(all, { kind, id: "old" })
      expect(assets).toBe(all)
      expect(jobDocumentLinks(assets).map((l) => l.kind)).toEqual(["description", "writing-desk", "interview-prep"])
    }
  })
  it("is a no-op without a current document", () => {
    expect(withCurrentDocument(all)).toBe(all)
  })
})

describe("Writing Desk document URLs", () => {
  it("address documents by id, under their job", () => {
    expect(writingDeskDocumentHref("job1", "deskA")).toBe("/dashboard/job-applications/view/job1/writing/deskA")
    expect(writingDeskPdfHref("job1", "deskA")).toBe("/api/writing-desk/job1/documents/deskA/pdf")
    expect(writingDeskMergedPdfHref("job1", "deskA")).toBe("/api/writing-desk/job1/documents/deskA/merged-pdf")
  })
})

describe("CV generation log link", () => {
  it("lives under the job hub, beside the Deep Dive, and its page is recognised only there", () => {
    expect(jobCvGenerationHref("job1")).toBe("/dashboard/job-applications/view/job1/cv-generation")
    expect(isJobCvGenerationPath("/dashboard/job-applications/view/job1/cv-generation", "job1")).toBe(true)
    expect(isJobCvGenerationPath("/dashboard/job-applications/view/job1/cv-generation/", "job1")).toBe(true)
    expect(isJobCvGenerationPath("/dashboard/job-applications/view/job1/deep-dive", "job1")).toBe(false)
    expect(isJobCvGenerationPath("/dashboard/job-applications/view/job2/cv-generation", "job1")).toBe(false)
  })

  it("does not light up any document tab (it is not a document)", () => {
    expect(activeJobDocument(jobCvGenerationHref("job1"), jobDocumentLinks(all))).toBeNull()
  })
})

describe("jobExtraDestinations", () => {
  it("lists Deep Dive, CV generation and cover letter generation always, whether or not the job has a run", () => {
    expect(jobExtraDestinations("job1").map((e) => e.key)).toEqual(["deep-dive", "cv-generation", "cover-letter-generation"])
    expect(jobExtraDestinations("job1")[1].href).toBe(jobCvGenerationHref("job1"))
    expect(jobExtraDestinations("job1")[2].href).toBe(jobCoverLetterGenerationHref("job1"))
  })

  it("recognises the cover letter generation page, and nothing under another job", () => {
    expect(isJobCoverLetterGenerationPath(jobCoverLetterGenerationHref("job1"), "job1")).toBe(true)
    expect(isJobCoverLetterGenerationPath(`${jobCoverLetterGenerationHref("job1")}/`, "job1")).toBe(true)
    expect(isJobCoverLetterGenerationPath(jobCoverLetterGenerationHref("job2"), "job1")).toBe(false)
  })
})
