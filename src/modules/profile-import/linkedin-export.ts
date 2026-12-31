// LinkedIn "Get a copy of your data" zip → ExtractedProfile, mapped
// deterministically (no LLM). Plain module (no 'use server') that runs in the
// browser: a full archive is larger than the server action body limit, so only
// the extracted object is sent to the server.

import { strFromU8, unzipSync, type Unzipped } from "fflate"
import { ExtractedProfileSchema, type ExtractedProfile } from "./schema"

const MAX_CSV_BYTES = 5 * 1024 * 1024 // uncompressed, per file

const CSV_FILES = ["profile.csv", "positions.csv", "education.csv", "certifications.csv", "skills.csv"] as const
type CsvFile = (typeof CSV_FILES)[number]

// A file without these headers is not read. "Finished On" / "End Date" are
// required so a renamed column can't make every ended role look current.
const REQUIRED_COLUMNS: Record<CsvFile, string[]> = {
  "profile.csv": ["First Name", "Last Name"],
  "positions.csv": ["Company Name", "Title", "Started On", "Finished On"],
  "education.csv": ["School Name", "Degree Name", "Start Date", "End Date"],
  "certifications.csv": ["Name"],
  "skills.csv": ["Name"],
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

const NOT_AN_EXPORT = "This doesn't look like a LinkedIn data export"

export type LinkedInSkipped = { label: string; reason: string }

export type LinkedInParseResult =
  | { ok: true; data: ExtractedProfile; skipped: LinkedInSkipped[] }
  | { ok: false; message: string }

// RFC 4180: quoted fields, doubled quotes, newlines inside fields, CRLF, BOM.
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false

  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') { field += '"'; i++ }
      else quoted = false
    } else if (char === '"' && field === "") {
      quoted = true
    } else if (char === ",") {
      row.push(field)
      field = ""
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else {
      field += char
    }
  }
  if (field !== "" || row.length > 0) rows.push([...row, field])

  return rows
}

// Rows keyed by column name. Lines before the header row are ignored. Returns
// null when no row holds all the required columns.
function readRecords(text: string, required: string[]): Array<(column: string) => string> | null {
  const rows = parseCsv(text)
  const names = (row: string[]) => row.map((cell) => cell.trim().toLowerCase())
  const headerIndex = rows.findIndex((row) => {
    const cells = names(row)
    return required.every((column) => cells.includes(column.toLowerCase()))
  })
  if (headerIndex === -1) return null

  const header = names(rows[headerIndex])
  return rows
    .slice(headerIndex + 1)
    .filter((row) => row.some((cell) => cell.trim()))
    .map((row) => (column: string) => {
      const index = header.indexOf(column.toLowerCase())
      return index === -1 ? "" : (row[index] ?? "").trim()
    })
}

// "Mon YYYY" or "YYYY" (read as January) → "YYYY-MM"; null when unreadable.
function toYearMonth(value: string): string | null {
  if (/^\d{4}$/.test(value)) return `${value}-01`
  const match = /^([a-z]{3}) (\d{4})$/i.exec(value)
  if (!match) return null
  const month = MONTHS.indexOf(match[1].toLowerCase()) + 1
  return month ? `${match[2]}-${String(month).padStart(2, "0")}` : null
}

const toYear = (value: string): string | null => toYearMonth(value)?.slice(0, 4) ?? null

export function parseLinkedInExport(bytes: Uint8Array): LinkedInParseResult {
  let entries: Unzipped
  let tooLarge = false
  const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1).toLowerCase()

  try {
    entries = unzipSync(bytes, {
      filter: (file) => {
        if (file.name.startsWith("__MACOSX/")) return false
        if (!(CSV_FILES as readonly string[]).includes(basename(file.name))) return false
        if (file.originalSize > MAX_CSV_BYTES) {
          tooLarge = true
          return false
        }
        return true
      },
    })
  } catch {
    return { ok: false, message: "Couldn't open that file. Upload the .zip that LinkedIn sent you" }
  }
  if (tooLarge) return { ok: false, message: "A file in that zip is too large to import (5 MB limit per CSV)" }

  const files = new Map(Object.entries(entries).map(([path, content]) => [basename(path), content]))
  const skipped: LinkedInSkipped[] = []
  const read = (name: CsvFile) => {
    const content = files.get(name)
    if (!content) return []
    const records = readRecords(strFromU8(content), REQUIRED_COLUMNS[name])
    if (!records) skipped.push({ label: name, reason: "unrecognised columns" })
    return records ?? []
  }

  const data: ExtractedProfile = { contact: {}, experiences: [], education: [], certifications: [], skills: [] }

  // Only these columns: Address, Birth Date and Zip Code are never read.
  const [profile] = read("profile.csv")
  if (profile) {
    const name = [profile("First Name"), profile("Last Name")].filter(Boolean).join(" ")
    data.contact = {
      name: name || undefined,
      headline: profile("Headline") || undefined,
      location: profile("Geo Location") || undefined,
    }
    data.summary = profile("Summary") || undefined
  }

  for (const position of read("positions.csv")) {
    const company = position("Company Name")
    const role = position("Title")
    const label = [role, company].filter(Boolean).join(" — ") || "Unnamed role"
    if (!company || !role) {
      skipped.push({ label, reason: company ? "missing title" : "missing company name" })
      continue
    }
    const finished = position("Finished On")
    const endDate = toYearMonth(finished)
    if (finished && !endDate) {
      skipped.push({ label, reason: `unreadable end date "${finished}"` })
      continue
    }
    data.experiences.push({
      company,
      role,
      startDate: toYearMonth(position("Started On")) ?? undefined,
      endDate: endDate ?? undefined,
      location: position("Location") || undefined,
      remote: false,
      summary: position("Description") || undefined,
      activities: [],
    })
  }

  for (const education of read("education.csv")) {
    const institution = education("School Name")
    const qualification = education("Degree Name")
    const label = [qualification, institution].filter(Boolean).join(" — ") || "Unnamed education"
    if (!institution || !qualification) {
      skipped.push({ label, reason: institution ? "missing degree name" : "missing school name" })
      continue
    }
    const finished = education("End Date")
    const endDate = toYear(finished)
    if (finished && !endDate) {
      skipped.push({ label, reason: `unreadable end date "${finished}"` })
      continue
    }
    data.education.push({
      institution,
      qualification,
      startDate: toYear(education("Start Date")) ?? undefined,
      endDate: endDate ?? undefined,
    })
  }

  for (const certification of read("certifications.csv")) {
    const name = certification("Name")
    if (!name) {
      skipped.push({ label: certification("Authority") || "Unnamed certification", reason: "missing name" })
      continue
    }
    data.certifications.push({
      name,
      issuer: certification("Authority") || undefined,
      issueDate: toYearMonth(certification("Started On")) ?? undefined,
    })
  }

  const skillNames = new Set<string>()
  for (const skill of read("skills.csv")) {
    const name = skill("Name")
    if (!name || skillNames.has(name.toLowerCase())) continue
    skillNames.add(name.toLowerCase())
    data.skills.push({ name })
  }

  const hasContent =
    Object.values(data.contact).some(Boolean) ||
    Boolean(data.summary) ||
    [data.experiences, data.education, data.certifications, data.skills].some((list) => list.length > 0)
  if (!hasContent) return { ok: false, message: NOT_AN_EXPORT }

  const parsed = ExtractedProfileSchema.safeParse(data)
  if (!parsed.success) return { ok: false, message: NOT_AN_EXPORT }

  return { ok: true, data: parsed.data, skipped }
}
