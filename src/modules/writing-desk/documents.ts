// A job's Writing Desk documents (#370): creation and primary-document
// resolution.
//
// Session-free: every function takes the caller's profileId first and scopes
// every query by it; Server Actions and routes pass the session's profile.
//
// A job can hold several documents, ordered oldest first by (createdAt, id).
// The first is the job's primary document: job-scoped links (the old
// /writing URL, the old PDF URL) resolve to it, and for jobs migrated from
// the one-desk-per-job model it is the desk they already had.
//
// Creating a document takes a per-job advisory lock, so two first visits
// can't both create a "first" document and the per-job cap holds. Deleting
// one (#377) takes the same lock, as does agent draft resolution (draft.ts).

import { prisma } from "@/lib/db"
import { cvContentToDeskMarkdown } from "./from-cv-content"
import { parseCVContent } from "@/modules/cv/schema"
import { getMasterCvMarkdown } from "./master"
import {
  CreateWritingDeskDocumentSchema,
  DEFAULT_WRITING_DESK_DOCUMENT_NAME,
  DeleteWritingDeskDocumentSchema,
  MASTER_CV_NAME,
  MASTER_CV_SOURCE_ID,
  MAX_WRITING_DESK_CONTENT_LENGTH,
  MAX_WRITING_DESK_DOCUMENTS_PER_JOB,
  RenameWritingDeskDocumentSchema,
  WRITING_DESK_DOCUMENT_ORDER,
  type CreateWritingDeskDocumentResult,
  type DeleteWritingDeskDocumentResult,
  type RenameWritingDeskDocumentResult,
  type WritingDeskDocumentType,
  type WritingDeskSourceType,
} from "./schema"

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

export function jobDocumentsLockKey(jobId: string): string {
  return `writing-desk-documents:${jobId}`
}

/** Serialises document creation and agent resolution for one job until the transaction ends. */
export async function lockJobDocuments(tx: Tx, jobId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${jobDocumentsLockKey(jobId)}))`
}

export async function findOwnedJob(profileId: string, jobId: string): Promise<{ id: string } | null> {
  return prisma.jobApplication.findFirst({ where: { id: jobId, profileId }, select: { id: true } })
}

type SourceCvLabelFields = {
  jobApplicationId: string | null
  careerVerticalId: string | null
  jobTitle: string | null
  company: string | null
  updatedAt: Date
}

export function getWritingDeskSourceLabel(cv: SourceCvLabelFields): string {
  if (cv.jobApplicationId === null && cv.careerVerticalId !== null) return "Master CV"
  if (cv.jobTitle && cv.company) return `CV - ${cv.jobTitle} at ${cv.company}`
  if (cv.jobTitle) return `CV - ${cv.jobTitle}`
  return `CV - ${cv.updatedAt.toLocaleDateString("en-GB")}`
}

export type WritingDeskSource = {
  content: string
  sourceType: Exclude<WritingDeskSourceType, "blank">
  /** The CV Builder CV copied from; null for the master CV desk document (it is not a CVDocument). */
  sourceCvDocumentId: string | null
  sourceLabel: string
}

/**
 * A CV of this profile as a document source, or null when it isn't theirs
 * (or doesn't exist). MASTER_CV_SOURCE_ID is the master CV (#469): its desk
 * document, or the old CV Builder master converted while there is none.
 */
export async function loadSourceCv(profileId: string, cvId: string): Promise<WritingDeskSource | null> {
  if (cvId === MASTER_CV_SOURCE_ID) {
    const markdown = await getMasterCvMarkdown(profileId)
    return markdown
      ? { content: markdown, sourceType: "master-cv", sourceCvDocumentId: null, sourceLabel: MASTER_CV_NAME }
      : null
  }
  const cv = await prisma.cVDocument.findFirst({
    where: { id: cvId, profileId },
    select: {
      id: true,
      generatedContent: true,
      jobApplicationId: true,
      careerVerticalId: true,
      jobTitle: true,
      company: true,
      updatedAt: true,
    },
  })
  if (!cv) return null
  return {
    // Desk blocks with the CV's own contact line: the owner's own copy of their CV.
    content: cvContentToDeskMarkdown(parseCVContent(cv.generatedContent), { contact: "keep" }),
    sourceType: cv.jobApplicationId === null && cv.careerVerticalId !== null ? "master-cv" : "previous-cv",
    sourceCvDocumentId: cv.id,
    sourceLabel: getWritingDeskSourceLabel(cv),
  }
}

/**
 * Creates a named document on one of the profile's jobs, blank or from one of
 * their CVs. Never replaces or touches another document. Input is validated
 * here, at the boundary, whatever the caller.
 */
export async function createWritingDeskDocument(
  profileId: string,
  input: unknown,
): Promise<CreateWritingDeskDocumentResult> {
  const parsed = CreateWritingDeskDocumentSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, reason: "invalid", message: parsed.error.issues[0]?.message ?? "Invalid document" }
  }
  const { jobId, name, documentType, sourceCvId } = parsed.data

  const job = await findOwnedJob(profileId, jobId)
  if (!job) return { ok: false, reason: "job_not_found", message: "Job not found." }

  const source = sourceCvId === null ? null : await loadSourceCv(profileId, sourceCvId)
  if (sourceCvId !== null && !source) return { ok: false, reason: "source_not_found", message: "Source CV not found." }

  return insertJobDocument(profileId, job.id, {
    name,
    documentType,
    ...(source ?? { sourceType: "blank", sourceCvDocumentId: null, sourceLabel: "Blank document" }),
  })
}

type NewJobDocument = {
  name: string
  documentType: WritingDeskDocumentType | null
  content?: string
  sourceType: WritingDeskSourceType
  sourceCvDocumentId: string | null
  sourceLabel: string
}

/** Adds a document to an owned job under the job's lock, within the per-job cap. */
async function insertJobDocument(
  profileId: string,
  jobId: string,
  data: NewJobDocument,
): Promise<{ ok: true; id: string } | { ok: false; reason: "limit"; message: string }> {
  return prisma.$transaction(async (tx) => {
    await lockJobDocuments(tx, jobId)
    const count = await tx.writingDeskDocument.count({ where: { profileId, jobApplicationId: jobId } })
    if (count >= MAX_WRITING_DESK_DOCUMENTS_PER_JOB) {
      return { ok: false as const, reason: "limit" as const, message: `A job can hold up to ${MAX_WRITING_DESK_DOCUMENTS_PER_JOB} documents.` }
    }
    const created = await tx.writingDeskDocument.create({
      data: { profileId, jobApplicationId: jobId, ...data },
      select: { id: true },
    })
    return { ok: true as const, id: created.id }
  })
}

/**
 * Renames one of the profile's documents. The name is metadata, not content:
 * it doesn't bump the revision, so a rename never conflicts with an edit
 * that is saving at the same time. Returns the stored (trimmed) name.
 */
export async function renameWritingDeskDocument(
  profileId: string,
  input: unknown,
): Promise<RenameWritingDeskDocumentResult> {
  const parsed = RenameWritingDeskDocumentSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, reason: "invalid", message: parsed.error.issues[0]?.message ?? "Invalid name" }
  }
  const { documentId, name } = parsed.data
  const updated = await prisma.writingDeskDocument.updateMany({
    where: { id: documentId, profileId },
    data: { name },
  })
  if (updated.count === 0) return { ok: false, reason: "not_found", message: "Document not found." }
  return { ok: true, name }
}

/**
 * Permanently deletes one of the profile's documents on the given job (#377),
 * with its pending agent draft and draft history (the events cascade in the
 * database). The job's other documents, the source CV and anything else are
 * untouched, and the job gets a free slot under the per-job cap. Users only:
 * no agent tool calls this.
 *
 * Returns the document to open instead: the one after it in the job's order,
 * else the one before, else null (none left).
 */
export async function deleteWritingDeskDocument(
  profileId: string,
  input: unknown,
): Promise<DeleteWritingDeskDocumentResult> {
  const parsed = DeleteWritingDeskDocumentSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, reason: "invalid", message: parsed.error.issues[0]?.message ?? "Invalid document" }
  }
  const { jobId, documentId } = parsed.data
  const notFound: DeleteWritingDeskDocumentResult = { ok: false, reason: "not_found", message: "Document not found." }

  const job = await findOwnedJob(profileId, jobId)
  if (!job) return notFound

  return prisma.$transaction(async (tx): Promise<DeleteWritingDeskDocumentResult> => {
    await lockJobDocuments(tx, job.id)
    const docs = await tx.writingDeskDocument.findMany({
      where: { profileId, jobApplicationId: job.id },
      orderBy: WRITING_DESK_DOCUMENT_ORDER,
      select: { id: true },
    })
    const index = docs.findIndex(doc => doc.id === documentId)
    if (index === -1) return notFound
    const deleted = await tx.writingDeskDocument.deleteMany({
      where: { id: documentId, profileId, jobApplicationId: job.id },
    })
    if (deleted.count === 0) return notFound
    const next = docs[index + 1] ?? docs[index - 1] ?? null
    return { ok: true, nextDocumentId: next?.id ?? null }
  })
}

/**
 * The job's primary (oldest) document, creating an unnamed blank one when the
 * job has none yet. Null when the job isn't the profile's. Backs the
 * job-scoped /writing URL, which has always opened (and created) the job's desk.
 */
export async function ensurePrimaryWritingDesk(profileId: string, jobId: string): Promise<{ id: string } | null> {
  const job = await findOwnedJob(profileId, jobId)
  if (!job) return null

  const existing = await getPrimaryWritingDeskId(profileId, job.id)
  if (existing) return { id: existing }

  return prisma.$transaction(async tx => {
    await lockJobDocuments(tx, job.id)
    const first = await tx.writingDeskDocument.findFirst({
      where: { profileId, jobApplicationId: job.id },
      orderBy: WRITING_DESK_DOCUMENT_ORDER,
      select: { id: true },
    })
    if (first) return first
    return tx.writingDeskDocument.create({
      data: { profileId, jobApplicationId: job.id, name: DEFAULT_WRITING_DESK_DOCUMENT_NAME },
      select: { id: true },
    })
  })
}

/** The job's primary (oldest) document id, or null. Read-only; scoped to the profile. */
export async function getPrimaryWritingDeskId(profileId: string, jobId: string): Promise<string | null> {
  const first = await prisma.writingDeskDocument.findFirst({
    where: { profileId, jobApplicationId: jobId },
    orderBy: WRITING_DESK_DOCUMENT_ORDER,
    select: { id: true },
  })
  return first?.id ?? null
}

/** The name a CV copied from the old CV Builder gets in the writing desk (#469). */
export const COPIED_CV_NAME = "CV (from CV Builder)"

export type CopyCvToWritingDeskResult =
  | { ok: true; jobId: string; documentId: string }
  | { ok: false; reason: "not_found" | "no_job" | "limit" | "invalid"; message: string }

/**
 * Copies one of the profile's old CV Builder CVs into a NEW Writing Desk
 * document on the CV's job (#469), as desk blocks with the CV's own contact
 * line. The old CV is only read. Goes through createWritingDeskDocument, so
 * the per-job lock and document cap apply. A CV with no job can't be copied
 * here (every desk document but the master CV belongs to a job); it can
 * still be picked as a source when creating a job's document.
 */
export async function copyCvToWritingDesk(profileId: string, cvId: string): Promise<CopyCvToWritingDeskResult> {
  const cv = await prisma.cVDocument.findFirst({
    where: { id: cvId, profileId },
    select: { id: true, jobApplicationId: true },
  })
  if (!cv) return { ok: false, reason: "not_found", message: "CV not found." }
  if (!cv.jobApplicationId) {
    return { ok: false, reason: "no_job", message: "This CV isn't linked to a job. Pick it as the starting point when you add a CV document to a job." }
  }

  const created = await createWritingDeskDocument(profileId, {
    jobId: cv.jobApplicationId,
    name: COPIED_CV_NAME,
    documentType: "cv",
    sourceCvId: cv.id,
  })
  if (created.ok) return { ok: true, jobId: cv.jobApplicationId, documentId: created.id }
  if (created.reason === "limit") return { ok: false, reason: "limit", message: created.message }
  if (created.reason === "invalid") return { ok: false, reason: "invalid", message: created.message }
  return { ok: false, reason: "not_found", message: "CV not found." }
}

/** The name a letter copied from the old cover letter editor gets in the writing desk (#469). */
export const COPIED_COVER_LETTER_NAME = "Cover letter (from old editor)"

export function getCoverLetterSourceLabel(letter: { jobTitle: string | null; company: string | null; updatedAt: Date }): string {
  if (letter.jobTitle && letter.company) return `Cover letter - ${letter.jobTitle} at ${letter.company}`
  if (letter.jobTitle) return `Cover letter - ${letter.jobTitle}`
  return `Cover letter - ${letter.updatedAt.toLocaleDateString("en-GB")}`
}

export type CopyCoverLetterToWritingDeskResult =
  | { ok: true; jobId: string; documentId: string }
  | { ok: false; reason: "not_found" | "no_job" | "empty" | "too_long" | "limit"; message: string }

/**
 * Copies one of the profile's letters from the old cover letter editor into
 * a NEW cover letter document on the letter's job (#469), as it is (the old
 * letters are plain Markdown). The old letter is only read. Same lock and
 * cap as any new document. A letter with no job, or with no content, can't
 * be copied.
 */
export async function copyCoverLetterToWritingDesk(profileId: string, letterId: string): Promise<CopyCoverLetterToWritingDeskResult> {
  const letter = await prisma.coverLetterDocument.findFirst({
    where: { id: letterId, profileId },
    select: {
      id: true,
      content: true,
      jobApplicationId: true,
      jobTitle: true,
      company: true,
      updatedAt: true,
      jobApplication: { select: { title: true, company: true } },
    },
  })
  if (!letter) return { ok: false, reason: "not_found", message: "Cover letter not found." }
  if (!letter.jobApplicationId) {
    return { ok: false, reason: "no_job", message: "This letter isn't linked to a job. Copy its text from Export instead." }
  }
  if (!letter.content.trim()) return { ok: false, reason: "empty", message: "This letter is empty, so there is nothing to copy." }
  if (letter.content.length > MAX_WRITING_DESK_CONTENT_LENGTH) {
    return { ok: false, reason: "too_long", message: "This letter is too long for a writing desk document." }
  }
  const job = await findOwnedJob(profileId, letter.jobApplicationId)
  if (!job) return { ok: false, reason: "not_found", message: "Cover letter not found." }

  const created = await insertJobDocument(profileId, job.id, {
    name: COPIED_COVER_LETTER_NAME,
    documentType: "cover-letter",
    content: letter.content,
    sourceType: "previous-cover-letter",
    sourceCvDocumentId: null,
    // Older letters may not carry the job's title and company themselves.
    sourceLabel: getCoverLetterSourceLabel({
      jobTitle: letter.jobTitle ?? letter.jobApplication?.title ?? null,
      company: letter.company ?? letter.jobApplication?.company ?? null,
      updatedAt: letter.updatedAt,
    }),
  })
  if (!created.ok) return created
  return { ok: true, jobId: job.id, documentId: created.id }
}
