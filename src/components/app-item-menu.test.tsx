import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"

const dir = "src/app/dashboard/job-applications/_components/"
const listFiles = ["src/components/app-item-menu.tsx", `${dir}job-row.tsx`, `${dir}job-row-card.tsx`, `${dir}job-group.tsx`, `${dir}job-list.tsx`, "src/modules/jobs/workspace-nav.ts", "src/lib/nav-menu.ts"]

describe("job menu: the writing desk replaces the CV Builder and the cover letter editor", () => {
  it("no menu, nav or list page links to the old generation routes or takes the generate callbacks", () => {
    for (const f of [...listFiles, "src/app/dashboard/cv-builder/page.tsx", "src/app/dashboard/cover-letters/page.tsx"]) {
      const src = readFileSync(f, "utf8")
      expect(src, f).not.toMatch(/cv-builder\/new|cover-letters\/new|onGenerateCV|onCreateCoverLetter|Generating CV/)
    }
  })

  it("no menu, nav or list page links to the old CV Builder or cover letter editor", () => {
    for (const f of listFiles) {
      const src = readFileSync(f, "utf8")
      expect(src, f).not.toMatch(/\/dashboard\/cv-builder|\/dashboard\/cover-letters|View CV|View Cover Letter|cvDocumentId|coverLetterDocumentId/)
    }
  })
})
