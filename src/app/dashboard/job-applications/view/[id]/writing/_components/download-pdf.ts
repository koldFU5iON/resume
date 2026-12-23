import { toast } from "sonner"

const NOT_FOUND = "That document wasn't found. Reload the page and try again."

/**
 * Fetched rather than opened, so a failure is a toast instead of a page of
 * JSON. Resolves true when the download started.
 */
export async function downloadPdf(href: string, { failed, fallbackName }: { failed: string; fallbackName: string }): Promise<boolean> {
  const response = await fetch(href)
  if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/pdf")) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null
    toast.error(typeof body?.error === "string" ? body.error : response.status === 404 ? NOT_FOUND : failed)
    return false
  }
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement("a")
  link.href = url
  link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? fallbackName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Revoked on a later tick, so the browser has started the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}
