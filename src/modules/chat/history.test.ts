import { describe, it, expect } from 'vitest'
import type { UIMessage } from 'ai'
import { toModelHistory } from './history'

const cutOff = '{"deskId":"d1","proposedContent":"# Prep half'

function chat(part: object): UIMessage[] {
  return [
    { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'draft' }] },
    { id: 'a1', role: 'assistant', parts: [{ type: 'step-start' }, part] },
    { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'try again' }] },
  ] as UIMessage[]
}

const failed = { toolCallId: 't1', state: 'output-error', errorText: 'cut off' }

async function partsOfType(messages: UIMessage[], type: string) {
  const history = await toModelHistory(messages)
  const parts = history.flatMap((m): { type: string }[] => (Array.isArray(m.content) ? m.content : []))
  return parts.filter((p) => p.type === type)
}

describe('toModelHistory', () => {
  it.each([
    ['a static part', { ...failed, type: 'tool-propose_writing_desk_update', rawInput: cutOff }],
    ['a dynamic part', { ...failed, type: 'dynamic-tool', toolName: 'propose_writing_desk_update', input: cutOff }],
  ])('sends an object for the cut-off input of %s, keeping the error result', async (_, part) => {
    const messages = chat(part)
    expect(await partsOfType(messages, 'tool-call')).toMatchObject([{ toolCallId: 't1', input: {} }])
    expect(await partsOfType(messages, 'tool-result')).toMatchObject([
      { toolCallId: 't1', output: { type: 'error-text', value: 'cut off' } },
    ])
    // The chat itself keeps the text, so the draft stays on screen.
    expect(messages[1].parts[1]).toEqual(part)
  })

  it('leaves an object input as it is', async () => {
    const input = { deskId: 'd1', proposedContent: '# Prep' }
    const part = { ...failed, type: 'tool-propose_writing_desk_update', input }
    expect(await partsOfType(chat(part), 'tool-call')).toMatchObject([{ input }])
  })
})
