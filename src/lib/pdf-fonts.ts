import path from "node:path"
import type { ReactElement } from "react"
import { Font, renderToBuffer, type DocumentProps } from "@react-pdf/renderer"

// @react-pdf's built-in Helvetica and Courier are WinAnsi fonts with no glyphs
// for characters such as the macrons in "Wētā", so the PDFs use bundled Noto
// fonts instead. Absolute paths from process.cwd() keep the files traceable
// (see outputFileTracingIncludes in next.config.ts).
export const PDF_SANS = "PdfSans"
export const PDF_MONO = "PdfMono"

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
  Font.register({ family: PDF_MONO, src: fontPath("NotoSansMono-Regular.ttf") })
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
  const run = queue.then(() => {
    registerPdfFonts()
    resetPdfFonts()
    return renderToBuffer(element)
  })
  queue = run.catch(() => undefined)
  return run
}

registerPdfFonts()
