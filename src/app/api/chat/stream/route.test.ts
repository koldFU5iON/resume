import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { UIMessage } from 'ai'

const mocks = vi.hoisted(() => ({
  streamText: vi.fn(),
  resolveModelForChat: vi.fn(),
  create: vi.fn(),
  pending: [] as Promise<unknown>[],
}))

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()
  mocks.streamText.mockImplementation(actual.streamText)
  return { ...actual, streamText: mocks.streamText }
})
vi.mock('next/server', () => ({ after: (fn: () => Promise<unknown>) => { mocks.pending.push(fn()) } }))
vi.mock('@/lib/session', () => ({ requireProfile: vi.fn().mockResolvedValue({ profile: { id: 'p1' } }) }))
vi.mock('@/lib/db', () => ({
  prisma: {
    llmUsageLog: { create: mocks.create },
    jobApplication: { findFirst: vi.fn().mockResolvedValue({ id: 'j1' }) },
    writingDeskDocument: { findFirst: vi.fn().mockResolvedValue({ jobApplicationId: 'j1' }) },
  },
}))
vi.mock('@/modules/llm/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/llm/client')>()),
  resolveModelForChat: mocks.resolveModelForChat,
}))
vi.mock('@/modules/chat/context', () => ({ buildSystemPrompt: vi.fn().mockResolvedValue('system') }))
vi.mock('@/modules/chat/tools', async () => {
  const { tool, zodSchema } = await import('ai')
  const { z } = await import('zod')
  const inputSchema = zodSchema(z.object({}))
  return {
    createChatTools: () => ({
      profile_map: tool({ inputSchema, execute: async () => ({}) }),
      propose_writing_desk_update: tool({ inputSchema }),
      submit_feedback: tool({ inputSchema }),
    }),
  }
})

import { APICallError } from 'ai'
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test'
import { POST } from './route'

const usage = {
  inputTokens: { total: 1000, noCache: 100, cacheRead: 800, cacheWrite: 100 },
  outputTokens: { total: 50, text: 50, reasoning: 0 },
}

type StreamResult = Awaited<ReturnType<MockLanguageModelV3['doStream']>>

function textStep(): StreamResult {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'text-start' as const, id: 't' },
        { type: 'text-delta' as const, id: 't', delta: 'hi' },
        { type: 'text-end' as const, id: 't' },
        { type: 'finish' as const, usage, finishReason: { unified: 'stop' as const, raw: 'stop' } },
      ],
    }),
  }
}

function toolStep(): StreamResult {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'tool-call' as const, toolCallId: 'c1', toolName: 'profile_map', input: '{}' },
        { type: 'finish' as const, usage, finishReason: { unified: 'tool-calls' as const, raw: 'tool_use' } },
      ],
    }),
  }
}

const authError = () =>
  new APICallError({ message: 'invalid x-api-key', url: 'http://test', requestBodyValues: {}, statusCode: 401 })

const say = (id: number): UIMessage => ({
  id: String(id),
  role: id % 2 ? 'assistant' : 'user',
  parts: [{ type: 'text', text: `message ${id}` }],
})

async function send(
  doStream: () => Promise<StreamResult>,
  { pageContext = null as unknown, model = 'claude-haiku-5-5', messages = [say(0)] } = {},
) {
  const languageModel = new MockLanguageModelV3({
    doStream: async () => {
      // Keeps the measured latency above zero.
      await new Promise((r) => setTimeout(r, 2))
      return doStream()
    },
  })
  mocks.resolveModelForChat.mockResolvedValue({ languageModel, provider: 'anthropic', model })
  const res = await POST(new Request('http://test', { method: 'POST', body: JSON.stringify({ messages, pageContext }) }))
  await res.text()
  await Promise.all(mocks.pending)
  return { options: mocks.streamText.mock.calls.at(-1)![0], calls: languageModel.doStreamCalls }
}

const rows = () => mocks.create.mock.calls.map((c) => c[0].data)

beforeEach(() => {
  mocks.create.mockClear()
  mocks.streamText.mockClear()
  mocks.pending.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('chat stream limits', () => {
  it('sends the last 12 messages, keeping a tool call with its result', async () => {
    const messages = Array.from({ length: 14 }, (_, i) => say(i))
    // The oldest message inside the window carries a tool call and its result.
    messages[2] = {
      id: '2',
      role: 'assistant',
      parts: [{ type: 'tool-profile_map', toolCallId: 'old', state: 'output-available', input: {}, output: {} }],
    }
    const { calls } = await send(async () => textStep(), { messages })
    const prompt = calls[0].prompt.filter((m) => m.role !== 'system')
    expect(prompt.map((m) => m.role).slice(0, 3)).toEqual(['assistant', 'tool', 'assistant'])
    expect(prompt).toHaveLength(13)
    expect(JSON.stringify(prompt)).not.toContain('message 1"')
  })

  it('stops after 3 steps and offers no lookups on the last one', async () => {
    const { calls } = await send(async () => toolStep())
    expect(calls).toHaveLength(3)
    expect(calls.map((c) => c.tools!.map((t) => t.name))).toEqual([
      ['profile_map', 'submit_feedback'],
      ['profile_map', 'submit_feedback'],
      ['submit_feedback'],
    ])
  })

  it('adds the Writing Desk note on short-reply pages only', async () => {
    const short = await send(async () => textStep())
    expect(short.options.system).toContain('Writing Desk')
    const job = await send(async () => textStep(), { pageContext: { type: 'job_application', jobId: 'j1', title: 'T' } })
    expect(job.options.system).toBe('system')
  })

  it('asks for compaction only on models that support it', async () => {
    const haiku = await send(async () => textStep())
    expect(haiku.options.providerOptions.anthropic).toEqual({ cacheControl: { type: 'ephemeral' } })
    const sonnet = await send(async () => textStep(), { model: 'claude-sonnet-5-5' })
    expect(sonnet.options.providerOptions.anthropic.contextManagement.edits[0].trigger.value).toBe(50000)
    expect(sonnet.options.providerOptions.anthropic.cacheControl).toEqual({ type: 'ephemeral' })
  })
})

describe('chat stream usage row', () => {
  it('records tokens, cache use, latency, run id and job for a successful turn', async () => {
    await send(async () => textStep(), {
      pageContext: { type: 'writing_desk', deskId: 'd1', jobId: 'j1', documentType: 'cv', title: 'CV', revision: 1 },
    })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      profileId: 'p1', provider: 'anthropic', model: 'claude-haiku-5-5', feature: 'chat-turn', role: 'default',
      status: 'ok', errorKind: null, usageKnown: true,
      promptTokens: 1000, completionTokens: 50, totalTokens: 1050, cacheReadTokens: 800, cacheWriteTokens: 100,
      jobApplicationId: 'j1', writingDeskDocumentId: 'd1',
    })
    expect(rows()[0].latencyMs).toBeGreaterThan(0)
    expect(rows()[0].runId).toEqual(expect.any(String))
  })

  it('writes one error row when the provider refuses the key', async () => {
    await send(async () => { throw authError() }, { pageContext: { type: 'job_application', jobId: 'j1', title: 'T' } })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      feature: 'chat-turn', status: 'error', errorKind: 'auth', usageKnown: false, promptTokens: 0, jobApplicationId: 'j1',
    })
    expect(rows()[0].latencyMs).toBeGreaterThan(0)
    expect(rows()[0].runId).toEqual(expect.any(String))
  })

  it('keeps the finished steps usage, in one row, when a later step fails', async () => {
    let step = 0
    await send(async () => {
      if (step++ === 0) return toolStep()
      throw authError()
    })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      status: 'error', errorKind: 'auth', usageKnown: true, promptTokens: 1000, cacheReadTokens: 800,
    })
  })
})
