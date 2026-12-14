import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// Absolute children (e.g. sr-only spans) must not escape the content scrollers
// and make the window scroll, dragging the footer up (#480).
describe("shell content scrollers", () => {
  it.each(["src/components/shell/app-shell.tsx", "src/components/job-workspace/job-workspace-frame.tsx"])(
    "%s positions its overflow-auto scroller",
    (file) => {
      const scrollers = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.includes("overflow-auto"))
      expect(scrollers).toHaveLength(1)
      expect(scrollers[0]).toMatch(/className="relative /)
    },
  )
})
