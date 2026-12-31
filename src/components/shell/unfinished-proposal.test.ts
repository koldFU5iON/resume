import { describe, it, expect } from 'vitest'
import { readUIMessageStream, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessageChunk } from 'ai'
import { unfinishedProposal, wasRetried } from './unfinished-proposal'

type Part = ToolUIPart | DynamicToolUIPart

function part(fields: Record<string, unknown>): Part {
  return { type: 'tool-propose_writing_desk_update', toolCallId: 't1', ...fields } as unknown as Part
}

/** The tool part the installed `ai` package builds from a UI message stream. */
async function streamedPart(chunks: UIMessageChunk[]): Promise<Part> {
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  let found: Part | undefined
  for await (const message of readUIMessageStream({ stream })) found = message.parts.find(isToolUIPart) ?? found
  return found!
}

const call = { toolCallId: 't1', toolName: 'propose_writing_desk_update' }
const cutOff = '{"deskId":"d1","expectedRevision":9,"proposedContent":"# Prep\\n\\nQ1: \\"Why us?\\" \\u00'

describe('unfinishedProposal', () => {
  it('is null while the call is still streaming', () => {
    const p = part({ state: 'input-streaming', input: { proposedContent: '# Prep' } })
    expect(unfinishedProposal(p, true)).toBeNull()
  })

  it('returns the draft of a call left streaming after the reply ended', () => {
    const p = part({ state: 'input-streaming', input: { proposedContent: '# Prep' } })
    expect(unfinishedProposal(p, false)).toEqual({ content: '# Prep' })
  })

  it('reads proposedValue for a profile proposal', () => {
    const p = part({ type: 'tool-propose_profile_update', state: 'output-error', input: { proposedValue: 'Lead' } })
    expect(unfinishedProposal(p, false)).toEqual({ content: 'Lead' })
  })

  it('decodes a truncated JSON string on a failed call, dropping the cut escape', () => {
    const p = part({ state: 'output-error', input: undefined, rawInput: cutOff })
    expect(unfinishedProposal(p, false)).toEqual({ content: '# Prep\n\nQ1: "Why us?" ' })
  })

  it('stops at the closing quote and ignores a trailing lone backslash', () => {
    const closed = part({ state: 'output-error', rawInput: '{"proposedContent":"Done","rationale":"x' })
    expect(unfinishedProposal(closed, false)).toEqual({ content: 'Done' })
    const slash = part({ state: 'output-error', rawInput: '{"proposedContent":"Half\\' })
    expect(unfinishedProposal(slash, false)).toEqual({ content: 'Half' })
  })

  it('has no content when nothing was drafted yet', () => {
    const p = part({ state: 'input-streaming', input: { deskId: 'd1' }, rawInput: '{"deskId":"d1"' })
    expect(unfinishedProposal(p, false)).toEqual({ content: null })
  })

  it('is null for a read tool', () => {
    const p = part({ type: 'tool-get_writing_desk', state: 'output-error', input: {} })
    expect(unfinishedProposal(p, false)).toBeNull()
  })

  it('is null for a complete proposal', () => {
    const p = part({ state: 'input-available', input: { proposedContent: '# Prep' } })
    expect(unfinishedProposal(p, false)).toBeNull()
  })

  it('recovers the draft from a stream that stops partway through the input', async () => {
    const p = await streamedPart([
      { type: 'start' },
      { type: 'start-step' },
      { type: 'tool-input-start', ...call },
      { type: 'tool-input-delta', toolCallId: 't1', inputTextDelta: '{"proposedContent":"# Prep\\n\\nHalf an ans' },
      { type: 'finish-step' },
      { type: 'finish' },
    ])
    expect(unfinishedProposal(p, false)).toEqual({ content: '# Prep\n\nHalf an ans' })
  })

  it.each([false, true])('recovers the draft from an invalid call (dynamic: %s)', async (dynamic) => {
    const p = await streamedPart([
      { type: 'start' },
      { type: 'tool-input-error', ...call, input: cutOff, errorText: 'Invalid input', dynamic },
      { type: 'finish' },
    ])
    expect(p.type).toBe(dynamic ? 'dynamic-tool' : 'tool-propose_writing_desk_update')
    expect(unfinishedProposal(p, false)).toEqual({ content: '# Prep\n\nQ1: "Why us?" ' })
  })
})

describe('wasRetried', () => {
  const failed = part({ state: 'output-error', rawInput: cutOff })
  const complete = part({ toolCallId: 't2', state: 'input-available', input: { proposedContent: '# Prep' } })

  it('is true when a later proposal of the same kind can be reviewed', () => {
    expect(wasRetried([failed, { type: 'text', text: 'Again.' }, complete], 0, false)).toBe(true)
  })

  it('is false with no later attempt, a failed one, or a different proposal', () => {
    const other = part({ type: 'tool-propose_profile_update', state: 'input-available', input: {} })
    expect(wasRetried([failed], 0, false)).toBe(false)
    expect(wasRetried([failed, failed], 0, false)).toBe(false)
    expect(wasRetried([failed, other], 0, false)).toBe(false)
    expect(wasRetried([complete, failed], 1, false)).toBe(false)
  })
})
