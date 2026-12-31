import { readFileSync } from "node:fs"
import { strToU8, zipSync } from "fflate"
import { expect, test } from "vitest"
import { parseLinkedInExport } from "./linkedin-export"
import { buildCommitPlan, type ExistingProfileState } from "./plan"

const fixture = new Uint8Array(readFileSync(new URL("./__fixtures__/linkedin-export.zip", import.meta.url)))

const emptyExisting: ExistingProfileState = {
  contact: { name: "", email: "", phone: "", location: "", website: "", linkedIn: "", github: "", headline: "" },
  summary: "",
  experienceKeys: new Set(),
  skillKeys: new Set(),
  educationKeys: new Set(),
  certificationKeys: new Set(),
}

const zip = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])))

function parse(bytes: Uint8Array) {
  const result = parseLinkedInExport(bytes)
  if (!result.ok) throw new Error(result.message)
  return result
}

const POSITIONS = "Company Name,Title,Description,Location,Started On,Finished On\n"
const EDUCATION = "School Name,Start Date,End Date,Degree Name\n"

test("maps the fixture export", () => {
  const { data, skipped } = parse(fixture)

  expect(data.contact).toEqual({
    name: "Sam Example",
    headline: "Senior Widget Engineer",
    location: "Cape Town, South Africa",
  })
  expect(data.summary).toBe("Builds widgets, and teaches others to.")
  expect(data.experiences).toEqual([
    {
      company: "Acme Widgets", role: "Senior Widget Engineer", startDate: "2021-03", location: "Cape Town",
      remote: false, summary: 'Leads the "Sprocket" team, end to end.\nShips widgets, weekly.', activities: [],
    },
    {
      company: "Globex", role: "Widget Engineer", startDate: "2018-01", endDate: "2021-02",
      location: "Johannesburg", remote: false, summary: "Built the first widget.", activities: [],
    },
  ])
  expect(data.education).toEqual([
    { institution: "Example University", qualification: "BSc Engineering", startDate: "2013", endDate: "2016" },
    { institution: "Sample College", qualification: "Certificate in Welding" },
  ])
  expect(data.certifications).toEqual([
    { name: "Certified Widget Master", issuer: "Widget Institute", issueDate: "2020-06" },
  ])
  expect(data.skills).toEqual([{ name: "Welding" }, { name: "CAD" }])
  expect(JSON.stringify(data)).not.toContain("Made Up Street")
  expect(skipped).toEqual([])
})

test("the fixture commits as planned", () => {
  const plan = buildCommitPlan(parse(fixture).data, emptyExisting)

  expect(plan.experiences).toHaveLength(2)
  expect(plan.experiences.filter((e) => e.endDate === null)).toHaveLength(1)
  expect(plan.education).toHaveLength(1)
  expect(plan.certifications).toHaveLength(1)
  expect(plan.skills).toHaveLength(2)
  expect(plan.skipped).toEqual([
    { type: "education", label: "Certificate in Welding — Sample College", reason: "missing start year" },
  ])
})

test("handles a BOM, preamble lines, reordered columns and a nested folder", () => {
  const { data } = parse(zip({
    "Export/positions.CSV": "\uFEFFNotes:\n\"Some preamble, here\"\n\nTitle,Finished On,Started On,Company Name\nDev,,2020,Initech",
    "__MACOSX/Export/Positions.csv": "junk",
  }))

  expect(data.experiences).toEqual([
    { company: "Initech", role: "Dev", startDate: "2020-01", remote: false, activities: [] },
  ])
})

test("skips rows with an unreadable end date or a missing required value", () => {
  const { data, skipped } = parse(zip({
    "Positions.csv": `${POSITIONS}Initech,Dev,,,Jan 2019,sometime\n,Intern,,,Jan 2017,Feb 2017\nHooli,Lead,,,Jan 2022,`,
    "Education.csv": `${EDUCATION}Uni,2010,later,BA\nUni,2010,2012,`,
    "Certifications.csv": "Name,Authority\n,Someone",
  }))

  expect(data.experiences.map((e) => e.company)).toEqual(["Hooli"])
  expect(data.education).toEqual([])
  expect(data.certifications).toEqual([])
  expect(skipped).toEqual([
    { label: "Dev — Initech", reason: 'unreadable end date "sometime"' },
    { label: "Intern", reason: "missing company name" },
    { label: "BA — Uni", reason: 'unreadable end date "later"' },
    { label: "Uni", reason: "missing degree name" },
    { label: "Someone", reason: "missing name" },
  ])
})

test("imports a partial export and reports a file with unrecognised columns", () => {
  const { data, skipped } = parse(zip({
    "Skills.csv": "Name\nSQL",
    "Positions.csv": "Company Name,Title,Started On\nInitech,Dev,Jan 2019",
  }))

  expect(data.skills).toEqual([{ name: "SQL" }])
  expect(data.experiences).toEqual([])
  expect(skipped).toEqual([{ label: "positions.csv", reason: "unrecognised columns" }])
})

test("rejects a file that is not a zip", () => {
  expect(parseLinkedInExport(strToU8("just some text"))).toEqual({
    ok: false, message: expect.stringContaining("Couldn't open that file"),
  })
})

test("rejects a zip with none of the files, or nothing importable in them", () => {
  const expected = { ok: false, message: "This doesn't look like a LinkedIn data export" }
  expect(parseLinkedInExport(zip({ "Connections.csv": "Name\nx" }))).toEqual(expected)
  expect(parseLinkedInExport(zip({ "Skills.csv": "Name\n" }))).toEqual(expected)
})

test("rejects an oversized CSV", () => {
  const result = parseLinkedInExport(zip({ "Skills.csv": `Name\n${"a".repeat(5 * 1024 * 1024)}` }))
  expect(result).toEqual({ ok: false, message: expect.stringContaining("too large") })
})
