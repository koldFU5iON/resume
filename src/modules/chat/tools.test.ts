import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/db', () => ({
  prisma: {
    skill: { findMany: vi.fn().mockResolvedValue([]) },
    experience: { findMany: vi.fn().mockResolvedValue([]) },
    project: { findMany: vi.fn().mockResolvedValue([]) },
    education: { findMany: vi.fn().mockResolvedValue([]) },
    certification: { findMany: vi.fn().mockResolvedValue([]) },
    jobApplication: {
      findUnique: vi.fn(),
    },
    cVDocument: { findUnique: vi.fn() },
    interviewPrepSession: { findUnique: vi.fn() },
    coverLetterDocument: { findUnique: vi.fn() },
    writingDeskDocument: { findUnique: vi.fn(), findMany: vi.fn() },
  },
}))

vi.mock('@/lib/utils', () => ({
  parseJsonField: vi.fn().mockReturnValue([]),
}))

import { assertOwnership } from './tools'
import { prisma } from '@/lib/db'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('assertOwnership', () => {
  it('passes when resource belongs to profileId', async () => {
    vi.mocked(prisma.jobApplication.findUnique).mockResolvedValue(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { profileId: 'profile-1' } as any,
    )
    await expect(
      assertOwnership('jobApplication', 'job-1', 'profile-1'),
    ).resolves.toBeUndefined()
  })

  it('throws when resource belongs to a different profileId', async () => {
    vi.mocked(prisma.jobApplication.findUnique).mockResolvedValue(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { profileId: 'profile-2' } as any,
    )
    await expect(
      assertOwnership('jobApplication', 'job-1', 'profile-1'),
    ).rejects.toThrow('Resource not found or access denied')
  })

  it('throws when resource does not exist', async () => {
    vi.mocked(prisma.jobApplication.findUnique).mockResolvedValue(null)
    await expect(
      assertOwnership('jobApplication', 'nonexistent', 'profile-1'),
    ).rejects.toThrow('Resource not found or access denied')
  })
})

describe('retired CV edit tools (#469)', () => {
  it('no longer offers propose_cv_update or propose_cv_section_create', async () => {
    const { createChatTools } = await import('./tools')
    const tools = createChatTools('profile-1') as Record<string, unknown>
    expect(tools).not.toHaveProperty('propose_cv_update')
    expect(tools).not.toHaveProperty('propose_cv_section_create')
  })
})

describe('propose_profile_update', () => {
  it('only accepts the profile fields patchProfileField can save', async () => {
    const { createChatTools } = await import('./tools')
    const tools = createChatTools('profile-1')
    const schema = tools.propose_profile_update.inputSchema as { validate?: (v: unknown) => unknown }
    const base = { currentValue: 'a', proposedValue: 'b', rationale: 'c' }
    const check = async (field: string) => ((await schema.validate!({ ...base, field })) as { success: boolean }).success
    expect(await check('headline')).toBe(true)
    expect(await check('summary')).toBe(true)
    expect(await check('projectNotes')).toBe(false)
  })
})

describe('Writing Desk chat tools (#488)', () => {
  const run = async (name: string, args: unknown) => {
    const { createChatTools } = await import('./tools')
    const tools = createChatTools('profile-1') as unknown as Record<string, { execute: (a: unknown, o: unknown) => Promise<unknown> }>
    return tools[name].execute(args, {})
  }

  it('lists only the profile\'s documents, with job fields and hasDraft, and no content', async () => {
    vi.mocked(prisma.writingDeskDocument.findMany).mockResolvedValue([
      {
        id: 'd1', name: 'Letter', documentType: 'cover-letter', draftContent: 'secret draft',
        createdAt: new Date(0), updatedAt: new Date(1),
        jobApplication: { id: 'j1', company: 'Acme', title: 'Engineer' },
      },
    ] as never)
    const out = (await run('list_writing_desk_documents', {})) as Record<string, unknown>[]
    expect(vi.mocked(prisma.writingDeskDocument.findMany).mock.calls[0][0]?.where).toEqual({ profileId: 'profile-1' })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ deskId: 'd1', name: 'Letter', company: 'Acme', jobTitle: 'Engineer', jobId: 'j1', hasDraft: true })
    expect(JSON.stringify(out)).not.toContain('secret draft')
  })

  it('rejects another user\'s jobId', async () => {
    vi.mocked(prisma.jobApplication.findUnique).mockResolvedValue({ profileId: 'someone-else' } as never)
    await expect(run('list_writing_desk_documents', { jobId: 'j9' })).rejects.toThrow('Resource not found or access denied')
    expect(prisma.writingDeskDocument.findMany).not.toHaveBeenCalled()
  })

  it('get_writing_desk returns the pending draft apart from the live content', async () => {
    vi.mocked(prisma.writingDeskDocument.findUnique)
      .mockResolvedValueOnce({ profileId: 'profile-1' } as never)
      .mockResolvedValueOnce({ id: 'd1', name: 'Letter', content: '', revision: 1, draftContent: 'Dear Acme', draftRevision: 2 } as never)
    const out = (await run('get_writing_desk', { deskId: 'd1' })) as Record<string, unknown>
    expect(out.pendingDraft).toEqual({ content: 'Dear Acme', revision: 2 })
    expect(out.revision).toBe(1)
    expect(out).not.toHaveProperty('draftContent')
  })
})

describe('get_interview_prep (#283)', () => {
  it('returns the session\'s jobId, for finding its Writing Desk document', async () => {
    vi.mocked(prisma.interviewPrepSession.findUnique).mockResolvedValue(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { id: 'sess-1', profileId: 'profile-1', jobApplicationId: 'job-1', notes: [], documents: [], interviewers: [] } as any,
    )
    const { createChatTools } = await import('./tools')
    const tools = createChatTools('profile-1') as unknown as Record<string, { execute: (a: unknown, o: unknown) => Promise<unknown> }>
    await expect(tools.get_interview_prep.execute({ sessionId: 'sess-1' }, {})).resolves.toMatchObject({ jobId: 'job-1' })
  })
})
