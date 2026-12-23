import path from "node:path"
import type { ReactElement } from "react"
import { Font, renderToBuffer, type DocumentProps } from "@react-pdf/renderer"

// @react-pdf's built-in Helvetica and Courier are WinAnsi fonts with no glyphs
// for characters such as the macrons in "Wētā", so the PDFs use bundled Noto
// fonts instead. Absolute paths from process.cwd() keep the files traceable
// (see outputFileTracingIncludes in next.config.ts).
export const PDF_SANS = "PdfSans"
export const PDF_MONO = "PdfMono"

// Styles use these lists, not a single family: a character the first font lacks
// is drawn from the second. The mono font has arrows, maths signs and box
// drawing that the sans one does not.
export const PDF_SANS_STACK = [PDF_SANS, PDF_MONO]
export const PDF_MONO_STACK = [PDF_MONO, PDF_SANS]

const fontPath = (file: string) => path.join(process.cwd(), "src/assets/fonts", file)

export const PDF_FONT_FILES = [
  "NotoSans-Regular.ttf",
  "NotoSans-Bold.ttf",
  "NotoSans-Italic.ttf",
  "NotoSans-BoldItalic.ttf",
  "NotoSansMono-Regular.ttf",
]

let registered = false

export function registerPdfFonts() {
  if (registered) return
  registered = true
  Font.register({
    family: PDF_SANS,
    fonts: [
      { src: fontPath("NotoSans-Regular.ttf"), fontWeight: 400 },
      { src: fontPath("NotoSans-Bold.ttf"), fontWeight: 700 },
      { src: fontPath("NotoSans-Italic.ttf"), fontWeight: 400, fontStyle: "italic" },
      { src: fontPath("NotoSans-BoldItalic.ttf"), fontWeight: 700, fontStyle: "italic" },
    ],
  })
  // There is no italic mono file, so code inside italics stays upright.
  Font.register({
    family: PDF_MONO,
    fonts: [
      { src: fontPath("NotoSansMono-Regular.ttf") },
      { src: fontPath("NotoSansMono-Regular.ttf"), fontStyle: "italic" },
    ],
  })
}

// A character neither font has would be printed as an unrelated symbol, so
// pdfText swaps it for a near equivalent or a visible box. Emoji and CJK need
// more font files to print as themselves.
const SUBSTITUTES: Record<string, string> = { "✓": "√", "✔": "√", "✅": "√", "✗": "×", "✘": "×", "❌": "×", "★": "*", "☆": "*", "➜": "→", "\t": "    " }
const MISSING = "□"
const INVISIBLE = /[\r\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]/g
const graphemes = new Intl.Segmenter()

let hasGlyph: ((codePoint: number) => boolean) | null = null

async function readGlyphCoverage() {
  const fonts = await Promise.all(
    [PDF_SANS, PDF_MONO].map(async (fontFamily) => {
      await Font.load({ fontFamily })
      return Font.getFont({ fontFamily })!.data!
    }),
  )
  hasGlyph = (codePoint) => fonts.some((font) => font.hasGlyphForCodePoint(codePoint))
}

/**
 * Text as the PDF fonts can print it. Every document passes its content through
 * this while renderPdfBuffer renders it, so documents go in as elements (JSX):
 * one called as a function runs before the fonts are loaded and is not checked.
 */
export function pdfText(value: string): string {
  const supported = (text: string) => [...text].every((c) => c === "\n" || hasGlyph!(c.codePointAt(0)!))
  if (!hasGlyph || supported(value)) return value
  return Array.from(graphemes.segment(value), ({ segment }) => {
    if (segment === "\r\n") return "\n"
    if (supported(segment)) return segment
    const visible = segment.replace(INVISIBLE, "")
    const text = SUBSTITUTES[visible] ?? visible
    return supported(text) ? text : MISSING
  }).join("")
}

// A parsed font is cached on its source and reused by every later render, and
// a second render with the same parsed font garbles glyphs (the first letters
// vanish, the text layer maps wrong characters). So every render starts from
// freshly parsed fonts, and renders run one at a time so none loses its fonts
// mid-flight.
let queue: Promise<unknown> = Promise.resolve()

// Only our own families are reset. The built-in Helvetica is the layout
// engine's fallback for characters Noto has no glyph for, line breaks among
// them, and nothing reloads it once cleared.
function resetPdfFonts() {
  for (const [name, family] of Object.entries(Font.getRegisteredFonts())) {
    if (name !== PDF_SANS && name !== PDF_MONO) continue
    for (const source of family.sources) {
      source.data = null
      source.loadResultPromise = null
    }
  }
}

export function renderPdfBuffer(element: ReactElement<DocumentProps>): Promise<Buffer> {
  const run = queue.then(async () => {
    registerPdfFonts()
    resetPdfFonts()
    await readGlyphCoverage()
    return renderToBuffer(element)
  })
  queue = run.catch(() => undefined)
  return run
}

registerPdfFonts()
