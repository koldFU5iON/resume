import { describe, it, expect, vi, beforeEach } from 'vitest'

const { streamText, resolveModelForChat } = vi.hoisted(() => ({
  streamText: vi.fn(() => ({ toUIMessageStreamResponse: () => new Response('ok') })),
  resolveModelForChat: vi.fn(),
}))

vi.mock('ai', () => ({
  streamText,
  stepCountIs: vi.fn(),
  convertToModelMessages: vi.fn().mockResolvedValue([]),
  tool: vi.fn(),
  zodSchema: vi.fn(),
}))
vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('@/lib/session', () => ({ requireProfile: vi.fn().mockResolvedValue({ profile: { id: 'p1' } }) }))
vi.mock('@/lib/db', () => ({ prisma: {} }))
vi.mock('@/modules/llm/client', () => ({ resolveModelForChat }))
vi.mock('@/modules/chat/context', () => ({ buildSystemPrompt: vi.fn().mockResolvedValue('system') }))
vi.mock('@/modules/chat/tools', () => ({ createChatTools: vi.fn(() => ({})) }))

import { POST, maxDuration } from './route'

const desk = { type: 'writing_desk', deskId: 'd1', documentType: 'cv', title: 'Master CV', revision: 1 }
const letter = { type: 'cover_letter', letterId: 'l1' }

async function limitFor(pageContext: unknown, model = 'claude-sonnet-5-5') {
  resolveModelForChat.mockResolvedValue({ languageModel: {}, provider: 'x', model })
  const res = await POST(new Request('http://test', { method: 'POST', body: JSON.stringify({ messages: [], pageContext }) }))
  expect(res.status).toBe(200)
  return (streamText.mock.calls.at(-1) as unknown as [{ maxOutputTokens: number }])[0].maxOutputTokens
}

describe('chat stream output limit', () => {
  beforeEach(() => vi.clearAllMocks())

  it('allows 16000 tokens on document pages', async () => {
    expect(await limitFor(desk)).toBe(16000)
    expect(await limitFor(letter)).toBe(16000)
  })

  it('allows 1200 tokens on pages with no document work', async () => {
    expect(await limitFor({ type: 'profile', profileSummary: 's' })).toBe(1200)
    expect(await limitFor({ type: 'cv', cvId: 'c1', title: 'CV' })).toBe(1200)
    expect(await limitFor(null)).toBe(1200)
  })

  it('keeps 4096 on job and interview prep pages', async () => {
    expect(await limitFor({ type: 'job_application', jobId: 'j1', title: 'Engineer' })).toBe(4096)
    expect(await limitFor({ type: 'interview_prep', sessionId: 's1' })).toBe(4096)
  })

  it.each(['gpt-3.5-turbo', 'gpt-4', 'gpt-4-0613', 'gpt-4-turbo', 'gpt-4-1106-preview', 'gpt-4o-2024-05-13'])(
    'keeps 4096 for %s, which rejects a higher limit',
    async (model) => {
      expect(await limitFor(desk, model)).toBe(4096)
    },
  )

  it.each(['gpt-4o', 'gpt-4.1', 'gpt-5', 'gemini-2.5-pro'])('allows 16000 for %s', async (model) => {
    expect(await limitFor(desk, model)).toBe(16000)
  })

  it('gives the route 300 seconds', () => {
    expect(maxDuration).toBe(300)
  })
})
