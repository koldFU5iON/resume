import path from "node:path"
import { Font } from "@react-pdf/renderer"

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

registerPdfFonts()
