// Which documents the merged cover letter + CV export joins (#490). Client-safe.

/** The type a document merges with, or null when it can't be merged. */
export function mergedExportOtherType(type: string | null): "cv" | "cover-letter" | null {
  if (type === "cv") return "cover-letter"
  if (type === "cover-letter") return "cv"
  return null
}

/** Whether the open document can be offered as a merged export. */
export function canMergeExport({ documentType, content, partner }: {
  documentType: string | null
  content: string
  partner: { id: string } | null
}): boolean {
  return mergedExportOtherType(documentType) !== null && content.trim() !== "" && partner !== null
}
