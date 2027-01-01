import { getToolName, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from 'ai'

// A proposal whose tool call was cut off or failed never reaches the review
// card (#479). This finds those parts and recovers the text drafted so far.

export type UnfinishedProposal = { content: string | null }

/** The `proposedContent` string value of a JSON text that may stop anywhere. */
function decodeTruncated(json: string): string | null {
  const start = /"proposedContent"\s*:\s*"/.exec(json)
  if (!start) return null
  // Stops at the closing quote, or before an escape that was cut off.
  const value = /^(?:[^"\\]|\\u[0-9a-fA-F]{4}|\\[^u])*/.exec(json.slice(start.index + start[0].length))![0]
  try {
    return JSON.parse(`"${value}"`) as string
  } catch {
    return value
  }
}

function draftFrom(input: unknown): string | null {
  if (typeof input === 'string') return decodeTruncated(input)
  if (!input || typeof input !== 'object') return null
  const { proposedContent, proposedValue } = input as { proposedContent?: unknown; proposedValue?: unknown }
  const draft = proposedContent ?? proposedValue
  return typeof draft === 'string' ? draft : null
}

/**
 * Null unless `part` is a `propose_` call that can no longer become a review
 * card: it failed, or the reply ended while its input was still arriving.
 */
export function unfinishedProposal(
  part: ToolUIPart | DynamicToolUIPart,
  isStreaming: boolean,
): UnfinishedProposal | null {
  if (!getToolName(part).startsWith('propose_')) return null
  const failed = part.state === 'output-error'
  const stopped = part.state === 'input-streaming' && !isStreaming
  if (!failed && !stopped) return null
  const rawInput = 'rawInput' in part ? part.rawInput : undefined
  return { content: draftFrom(part.input) || draftFrom(rawInput) || null }
}

/**
 * True when a later part of the same reply tries the same proposal again and is
 * not itself unfinished, so the user has nothing to ask for.
 */
export function wasRetried(parts: UIMessage['parts'], index: number, isStreaming: boolean): boolean {
  const failed = parts[index]
  if (!isToolUIPart(failed)) return false
  const name = getToolName(failed)
  return parts
    .slice(index + 1)
    .some((p) => isToolUIPart(p) && getToolName(p) === name && !unfinishedProposal(p, isStreaming))
}
