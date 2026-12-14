import { describe, expect, it } from "vitest"
import { acceptedEditorUpdate } from "./accept-update"

describe("acceptedEditorUpdate", () => {
  it("sends the editor the content the server saved, not the draft with {{contact}}", () => {
    const detail = acceptedEditorUpdate("desk-1", {
      revision: 3,
      content: "# Jane Doe\njane@example.test | linkedin.com/in/jane\n",
      contactMissing: false,
    })

    expect(detail).toEqual({
      deskId: "desk-1",
      proposedContent: "# Jane Doe\njane@example.test | linkedin.com/in/jane\n",
      revision: 3,
    })
    expect(detail.proposedContent).not.toContain("{{contact}}")
  })

  it("is what the draft review dispatches on accept", async () => {
    const { readFileSync } = await import("node:fs")
    const src = readFileSync("src/app/dashboard/job-applications/view/[id]/writing/_components/draft-review.tsx", "utf8")
    expect(src).toContain("detail: acceptedEditorUpdate(desk.id, result.value)")
    expect(src).not.toContain("proposedContent: accepted")
  })
})
