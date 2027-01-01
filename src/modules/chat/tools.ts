import { tool, zodSchema } from 'ai'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { loadVault } from '@/modules/profile-map/load'
import { PROFILE_TOOLS } from '@/modules/profile-map/tools'
import { normalizeSections } from '@/modules/interview-prep/schema'
import { getDeepDiveForCoach } from '@/modules/deep-dive/coach'
import { getDeepDiveSummary } from '@/modules/deep-dive/queries'
import { getLatestAssessment } from '@/modules/job-assessment/queries'
import { PATCHABLE_PROFILE_FIELDS } from '@/modules/profile/schema'
import { listWritingDeskDocuments, listWritingDeskDocumentsForAssistant } from '@/modules/writing-desk/queries'

type OwnershipTable =
  | 'cVDocument'
  | 'jobApplication'
  | 'interviewPrepSession'
  | 'coverLetterDocument'
  | 'writingDeskDocument'

// Security: every tool verifies the resource belongs to the session's profileId.
// profileId is always resolved server-side from the session cookie — never from
// LLM-generated tool arguments.
export async function assertOwnership(
  table: OwnershipTable,
  id: string,
  profileId: string,
): Promise<void> {
  const q = { where: { id }, select: { profileId: true } } as const
  let row: { profileId: string } | null = null
  switch (table) {
    case 'cVDocument':
      row = await prisma.cVDocument.findUnique(q)
      break
    case 'jobApplication':
      row = await prisma.jobApplication.findUnique(q)
      break
    case 'interviewPrepSession':
      row = await prisma.interviewPrepSession.findUnique(q)
      break
    case 'coverLetterDocument':
      row = await prisma.coverLetterDocument.findUnique(q)
      break
    case 'writingDeskDocument':
      row = await prisma.writingDeskDocument.findUnique(q)
      break
  }
  if (!row || row.profileId !== profileId) {
    throw new Error('Resource not found or access denied')
  }
}

// The shared profile tools (profile_map, profile_get_note, ...), bound to the
// session's profile. The vault loads once per chat turn however many tools
// the model calls (React cache() does not apply in a route handler).
function profileTools(profileId: string) {
  let vault: ReturnType<typeof loadVault> | undefined
  const getVault = () => (vault ??= loadVault(profileId))
  return Object.fromEntries(
    PROFILE_TOOLS.map(t => [
      t.name,
      tool({
        description: t.description,
        inputSchema: zodSchema(t.inputSchema),
        execute: async (args: unknown) => t.run(await getVault(), args as never),
      }),
    ]),
  )
}

export function createChatTools(profileId: string) {
  return {
    ...profileTools(profileId),

    get_job_application: tool({
      description: 'Fetch a job application including full job description, early assessment fit score, notes, whether it has a deep dive report, and its Writing Desk documents (deskId, to pass to get_writing_desk).',
      inputSchema: zodSchema(z.object({ jobId: z.string() })),
      execute: async ({ jobId }) => {
        const job = await prisma.jobApplication.findUnique({ where: { id: jobId } })
        if (!job || job.profileId !== profileId) throw new Error('Resource not found or access denied')
        const [deepDive, early, deskDocs] = await Promise.all([
          getDeepDiveSummary(profileId, jobId).catch(() => null),
          getLatestAssessment(profileId, jobId).catch(() => null),
          listWritingDeskDocuments(profileId, jobId).catch(() => []),
        ])
        return {
          deepDive: deepDive?.hasReport
            ? { hasReport: true, verdict: deepDive.verdict, note: 'Call get_deep_dive for the full report.' }
            : { hasReport: false },
          company: job.company,
          jobTitle: job.title,
          status: job.status,
          jobDescription: job.jobDescription,
          notes: job.notes,
          writingDeskDocuments: deskDocs.map(d => ({
            deskId: d.id,
            name: d.name,
            documentType: d.documentType,
            hasDraft: d.hasDraft,
          })),
          earlyAssessment: early?.status === 'complete'
            ? {
                score: early.score, level: early.level, blocked: early.blocked, blockers: early.blockers.map(b => `${b.severity}: ${b.label}`), strengths: early.strengths, gaps: early.gaps,
                limited: early.limited,
                ...(early.limited ? { note: "Limited triage: the job's specific requirements, years, location and work rights, and pay were not checked. Do not present them as checked." } : {}),
              }
            : null,
        }
      },
    }),

    get_cv_document: tool({
      description:
        "Fetch the full JSON content of a CV document. Use when the user wants to discuss or modify their CV.",
      inputSchema: zodSchema(z.object({ cvId: z.string() })),
      execute: async ({ cvId }) => {
        const cv = await prisma.cVDocument.findUnique({ where: { id: cvId } })
        if (!cv || cv.profileId !== profileId) throw new Error('Resource not found or access denied')
        return {
          id: cv.id,
          jobTitle: cv.jobTitle,
          company: cv.company,
          // The job this CV targets: pass to get_deep_dive / get_job_application.
          jobId: cv.jobApplicationId,
          content: cv.generatedContent,
        }
      },
    }),

    list_job_applications: tool({
      description:
        "List all of the user's job applications with their IDs, company, role, and status. Use when the user asks about a specific job but you don't have the job ID from page context, or to summarise their pipeline.",
      inputSchema: zodSchema(z.object({})),
      execute: async () => {
        const jobs = await prisma.jobApplication.findMany({
          where: { profileId, archivedAt: null },
          select: { id: true, company: true, title: true, status: true, dateApplied: true },
          orderBy: { lastUpdated: 'desc' },
        })
        return jobs.map(j => ({
          jobId: j.id,
          company: j.company ?? null,
          role: j.title ?? null,
          status: j.status,
          dateApplied: j.dateApplied ?? null,
        }))
      },
    }),

    get_deep_dive: tool({
      description:
        "Fetch the job's latest deep dive report as Markdown: verdict, blockers, gaps (and how to close them), " +
        'strengths, pay and suggested ask, sponsorship and practicalities, company signals, CV strategy ' +
        '(lead with, emphasise, play down, positioning), questions for the recruiter, and numbered sources. ' +
        'Use it whenever the user asks you to write, tailor or review a CV, cover letter or application for a job, ' +
        'or asks about the job, the company, pay or their chances. It reflects the user\'s profile as it was when the ' +
        'report ran; when outOfDate is true, say so. Profile evidence in it is real, but never add claims the profile ' +
        "doesn't support, even when the report suggests closing a gap.",
      inputSchema: zodSchema(z.object({ jobId: z.string() })),
      execute: async ({ jobId }) => getDeepDiveForCoach(profileId, jobId),
    }),

    list_cv_documents: tool({
      description:
        "List the user's old CV Builder CV documents only (not Writing Desk documents: use list_writing_desk_documents for current CVs) with their IDs, job titles, and companies. Use when the user references a CV by name but you don't have the cvId from page context.",
      inputSchema: zodSchema(z.object({})),
      execute: async () => {
        const cvs = await prisma.cVDocument.findMany({
          where: { profileId },
          select: { id: true, jobTitle: true, company: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        })
        return cvs.map(c => ({
          cvId: c.id,
          jobTitle: c.jobTitle ?? null,
          company: c.company ?? null,
          createdAt: c.createdAt,
        }))
      },
    }),

    list_cover_letters: tool({
      description:
        "List the user's old cover letter editor documents only (not Writing Desk documents: use list_writing_desk_documents for current cover letters) with their IDs, job titles, and companies. Use when the user references a cover letter but you don't have the letterId from page context.",
      inputSchema: zodSchema(z.object({})),
      execute: async () => {
        const letters = await prisma.coverLetterDocument.findMany({
          where: { profileId },
          select: { id: true, jobTitle: true, company: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        })
        return letters.map(l => ({
          letterId: l.id,
          jobTitle: l.jobTitle ?? null,
          company: l.company ?? null,
          createdAt: l.createdAt,
        }))
      },
    }),

    list_writing_desk_documents: tool({
      description:
        "List the user's Writing Desk documents (CVs, cover letters and interview prep documents) with deskId, name, type, company, role and whether a pending draft exists. " +
        'This is the place to find a current CV, cover letter or interview prep document. Use it when the user refers to a document by company or role and the deskId is not in page context. ' +
        'Pass jobId to list only one job\'s documents. It returns no document content: call get_writing_desk with a deskId to read one.',
      inputSchema: zodSchema(z.object({ jobId: z.string().optional() })),
      execute: async ({ jobId }) => {
        if (jobId) await assertOwnership('jobApplication', jobId, profileId)
        const docs = await listWritingDeskDocumentsForAssistant(profileId, jobId)
        return docs.map(d => ({
          deskId: d.id,
          name: d.name,
          documentType: d.documentType,
          company: d.job?.company ?? null,
          jobTitle: d.job?.title ?? null,
          jobId: d.job?.id ?? null,
          hasDraft: d.hasDraft,
          updatedAt: d.updatedAt,
        }))
      },
    }),

    list_interview_prep_sessions: tool({
      description:
        "List all of the user's interview prep sessions with their IDs, companies, and roles. Use this when the user mentions a prep session by name or company but you don't have the session ID from page context.",
      inputSchema: zodSchema(z.object({})),
      execute: async () => {
        const sessions = await prisma.interviewPrepSession.findMany({
          where: { profileId },
          select: { id: true, company: true, jobTitle: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        })
        return sessions.map(s => ({
          sessionId: s.id,
          company: s.company ?? null,
          role: s.jobTitle ?? null,
          createdAt: s.createdAt,
        }))
      },
    }),

    get_interview_prep: tool({
      description:
        'Fetch an interview prep session including notes (with their blocks), documents, and interviewers. Each block in a note has a blockId — use it with propose_prep_note_update to change that existing block. ' +
        'New prep material, including anything for an empty note, goes in the job\'s Writing Desk interview prep document instead: ' +
        'call list_writing_desk_documents with the returned jobId and pick documentType \'interview-prep\', then get_writing_desk, then propose_writing_desk_update, keeping what the document already holds. ' +
        'If there is no such document, ask the user to create one from the job\'s "+" button (type "Interview prep"). If jobId is null, tell the user that Writing Desk documents belong to a job.',
      inputSchema: zodSchema(z.object({ sessionId: z.string() })),
      execute: async ({ sessionId }) => {
        await assertOwnership('interviewPrepSession', sessionId, profileId)
        const session = await prisma.interviewPrepSession.findUnique({
          where: { id: sessionId },
          include: {
            notes: { orderBy: { order: 'asc' } },
            documents: { orderBy: { createdAt: 'asc' } },
            interviewers: { orderBy: { createdAt: 'asc' } },
          },
        })
        if (!session) throw new Error('Interview prep session not found')
        return {
          sessionId: session.id,
          jobId: session.jobApplicationId,
          company: session.company,
          role: session.jobTitle,
          status: session.status,
          notes: session.notes.map(n => ({
            noteId: n.id,
            title: n.title,
            blocks: normalizeSections(n.sections).map(b => ({
              blockId: b.id,
              type: b.type,
              title: b.title,
              content: b.content,
            })),
          })),
          documents: session.documents.map(d => ({
            documentId: d.id,
            name: d.name,
            docType: d.docType,
            content: d.content,
          })),
          interviewers: session.interviewers.map(i => ({
            interviewerId: i.id,
            name: i.name,
            role: i.role,
            notes: i.notes,
            aiAnalysis: i.aiAnalysis,
          })),
        }
      },
    }),

    get_cover_letter: tool({
      description: 'Fetch the content of a cover letter document.',
      inputSchema: zodSchema(z.object({ letterId: z.string() })),
      execute: async ({ letterId }) => {
        await assertOwnership('coverLetterDocument', letterId, profileId)
        const letter = await prisma.coverLetterDocument.findUnique({ where: { id: letterId } })
        if (!letter) throw new Error('Cover letter not found')
        let sections: Array<{ id: string; content: string }> = []
        try { sections = JSON.parse(letter.sections) } catch { /* empty is fine */ }
        return {
          id: letter.id,
          company: letter.company,
          jobTitle: letter.jobTitle,
          // The job this letter is for: pass to get_deep_dive / get_job_application.
          jobId: letter.jobApplicationId,
          content: letter.content,
          sections,
        }
      },
    }),

    get_writing_desk: tool({
      description: 'Fetch a Writing Desk document, its revision, any pending draft, linked job context, and optional source CV metadata.',
      inputSchema: zodSchema(z.object({ deskId: z.string() })),
      execute: async ({ deskId }) => {
        await assertOwnership('writingDeskDocument', deskId, profileId)
        const desk = await prisma.writingDeskDocument.findUnique({
          where: { id: deskId },
          select: {
            id: true,
            name: true,
            content: true,
            revision: true,
            draftContent: true,
            draftRevision: true,
            documentType: true,
            sourceLabel: true,
            jobApplication: { select: { id: true, title: true, company: true, jobDescription: true, notes: true } },
          },
        })
        if (!desk) throw new Error('Writing desk not found')
        const { draftContent, draftRevision, ...rest } = desk
        return {
          ...rest,
          // A generated or agent-written draft waits here until the user accepts it.
          pendingDraft: draftContent !== null ? { content: draftContent, revision: draftRevision } : null,
          note: 'content and revision are the live version. pendingDraft is not accepted yet. propose_writing_desk_update uses the live revision.',
        }
      },
    }),

    // Write tools — no execute → client handles with confirmation card.
    // SECURITY: the PATCH route called on acceptance MUST independently verify
    // ownership (assertOwnership or equivalent). It cannot trust cvId/sessionId
    // values that originated from the LLM.
    propose_profile_update: tool({
      description:
        "Propose an update to one of the user's profile contact fields, headline or summary. The user must confirm before it is applied. " +
        'It cannot edit experience, project or evidence notes: never propose those. Tell the user to edit them on the Profile page instead.',
      inputSchema: zodSchema(
        z.object({
          field: z.enum(PATCHABLE_PROFILE_FIELDS).describe('The profile field to update'),
          currentValue: z.string().describe('The current value'),
          proposedValue: z.string().describe('The proposed new value'),
          rationale: z.string().describe('Why this change improves the profile'),
        }),
      ),
    }),

    propose_tool_create: tool({
      description:
        "Propose adding a new tool, platform, or software to the user's profile. Use when the user wants to add a tool that doesn't yet exist in their tools list. The user must confirm before it is applied.",
      inputSchema: zodSchema(
        z.object({
          name: z.string().describe('Tool or platform name (e.g. "Workato", "Figma", "dbt")'),
          category: z.string().optional().describe('Category label (e.g. "AI/Automation", "Design", "Data")'),
          rationale: z.string().describe('Why this tool should be added to the profile'),
        }),
      ),
    }),

    propose_cover_letter_update: tool({
      description:
        'Propose a full replacement of a cover letter\'s content for the user to review and confirm. Call get_cover_letter first to read the current content.',
      inputSchema: zodSchema(
        z.object({
          letterId: z.string().describe('The ID of the cover letter to update'),
          proposedContent: z.string().describe('The full proposed markdown content for the cover letter'),
          rationale: z.string().describe('Brief explanation of what changed and why'),
        }),
      ),
    }),

    propose_writing_desk_update: tool({
      description:
        'Propose a full replacement of a Writing Desk Markdown document. Call get_writing_desk first and pass its current revision. The user must confirm before it is applied.',
      inputSchema: zodSchema(
        z.object({
          deskId: z.string(),
          expectedRevision: z.number().int().positive(),
          proposedContent: z.string(),
          rationale: z.string(),
        }),
      ),
    }),

    propose_cover_letter_section_update: tool({
      description:
        "Propose a replacement for a single paragraph in a cover letter. Use this instead of propose_cover_letter_update when the user wants to change one paragraph — it is cheaper and non-destructive. Call get_cover_letter first to get section IDs. The user must confirm before the change is applied.",
      inputSchema: zodSchema(
        z.object({
          letterId: z.string().describe('The ID of the cover letter'),
          sectionId: z.string().describe('The id field of the section to replace'),
          sectionIndex: z.number().int().describe('0-based index of the section, for display ("paragraph N of M")'),
          currentContent: z.string().describe('The current text of the section'),
          proposedContent: z.string().describe('The replacement paragraph text'),
          rationale: z.string().describe('What changed and why'),
        }),
      ),
    }),

    propose_prep_note_update: tool({
      description:
        'Propose an update to an existing block in an interview prep note. The user must confirm before it is applied. Call get_interview_prep first to get the noteId and blockId. ' +
        'It cannot add blocks: never invent a blockId. New prep material goes in the job\'s Writing Desk interview prep document (see get_interview_prep).',
      inputSchema: zodSchema(
        z.object({
          sessionId: z.string(),
          noteId: z.string(),
          blockId: z.string(),
          currentContent: z.string().describe('The current content of the block — shown to the user as the "before" state'),
          proposedContent: z.string().describe('The proposed new content for the block'),
          rationale: z.string().describe('Why this change improves the prep note'),
        }),
      ),
    }),

    submit_feedback: tool({
      description:
        "Submit a bug report or feature idea on behalf of the user. Use when the user describes a problem with the app or suggests a new feature or improvement. Gather a clear title and description from the conversation, then call this tool to present a confirmation before submitting.",
      inputSchema: zodSchema(
        z.object({
          type: z
            .enum(['bug', 'idea'])
            .describe("'bug' for problems, errors, or broken behaviour. 'idea' for feature requests or improvements."),
          title: z.string().max(200).describe('Short, clear title — one sentence.'),
          description: z
            .string()
            .max(2000)
            .describe(
              'Detailed description. For bugs: what happened and what was expected. For ideas: what it is and why it helps.',
            ),
        }),
      ),
      // No execute — confirmation card handles submission client-side
    }),
  }
}
