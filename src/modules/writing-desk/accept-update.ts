import type { AcceptedDraft } from "./draft"

export const CONTACT_MISSING_MESSAGE =
  "Your profile has no contact details, so the {{contact}} line was removed. Add them to your profile to include them."

/**
 * The `writing-desk-updated` event detail sent to the live editor after an
 * accept. It carries the content the server saved ({{contact}} filled in),
 * never the client's copy of the draft.
 */
export function acceptedEditorUpdate(deskId: string, accepted: AcceptedDraft) {
  return { deskId, proposedContent: accepted.content, revision: accepted.revision }
}
