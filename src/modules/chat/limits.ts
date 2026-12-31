// Cost limits for a coach turn (#406). Pure and client-safe: the chat panel
// reads HISTORY_WINDOW.

import type { PageContext } from './schema'

/** Saved chat messages sent to the model. Longer-term context comes from ChatMemory summaries. */
export const HISTORY_WINDOW = 12
/** Model steps per turn, tool rounds included. */
export const MAX_TOOL_STEPS = 3
/** Output cap per step on pages with no document work. */
export const SHORT_REPLY_TOKENS = 1200

/** Appended to the system prompt on short-reply pages. */
export const SHORT_REPLY_NOTE =
  'You cannot rewrite a whole CV or cover letter from this page. If the user wants that, ' +
  'ask them to open the document in the Writing Desk.'

// Their tool input is a whole document, which SHORT_REPLY_TOKENS would cut off (#479).
const WHOLE_DOCUMENT_TOOLS = ['propose_writing_desk_update', 'propose_cover_letter_update']

export function isShortReplyPage(contextType: PageContext['type'] | undefined): boolean {
  return contextType === undefined || contextType === 'profile' || contextType === 'cv'
}

/** Tools with no server `execute`: calling one ends the turn with a card for the user. */
function isClientTool(name: string): boolean {
  return name.startsWith('propose_') || name === 'submit_feedback'
}

/**
 * Tools offered on a step (0-based). The last step drops the lookups, so the
 * turn can't end on a tool result with no reply.
 */
export function activeToolsFor<T extends string>(
  toolNames: readonly T[],
  contextType: PageContext['type'] | undefined,
  stepNumber: number,
): T[] {
  const short = isShortReplyPage(contextType)
  const last = stepNumber >= MAX_TOOL_STEPS - 1
  return toolNames.filter(
    (name) => !(short && WHOLE_DOCUMENT_TOOLS.includes(name)) && (!last || isClientTool(name)),
  )
}
