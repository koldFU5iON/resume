import { describe, expect, it } from "vitest"
import { canMergeExport, mergedExportOtherType } from "./merged-export"

const partner = { id: "other-doc" }

describe("merged export availability", () => {
  it("pairs a CV with a cover letter, both ways round", () => {
    expect(mergedExportOtherType("cv")).toBe("cover-letter")
    expect(mergedExportOtherType("cover-letter")).toBe("cv")
    expect(canMergeExport({ documentType: "cv", content: "# CV", partner })).toBe(true)
    expect(canMergeExport({ documentType: "cover-letter", content: "Dear team", partner })).toBe(true)
  })

  it.each([
    ["no partner", { documentType: "cv", content: "# CV", partner: null }],
    ["empty text", { documentType: "cv", content: "", partner }],
    ["blank text", { documentType: "cover-letter", content: "  \n ", partner }],
    ["type other", { documentType: "other", content: "Text", partner }],
    ["interview prep", { documentType: "interview-prep", content: "Text", partner }],
    ["no type", { documentType: null, content: "Text", partner }],
  ])("is not offered with %s", (_label, input) => {
    expect(canMergeExport(input)).toBe(false)
  })
})
