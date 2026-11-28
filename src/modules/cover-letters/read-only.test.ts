import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const PAGES = 'src/app/dashboard/cover-letters'

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? files(full) : [full]
  })
}

describe('old cover letter editor is read-only (#469)', () => {
  it('has no edit actions and no guided writing flow left', () => {
    expect(existsSync('src/modules/cover-letters/actions.ts')).toBe(false)
    expect(existsSync('src/modules/writing-guide')).toBe(false)
  })

  it('no page in the old editor writes, generates or reviews', () => {
    for (const f of files(PAGES)) {
      const src = readFileSync(f, 'utf8')
      expect(src, f).not.toMatch(/cover-letters\/actions|writing-guide|updateCoverLetter|reviewLetter|<textarea/)
    }
  })

  it('sends the retired guide and review pages to the read-only letter', () => {
    for (const sub of ['guide', 'review']) {
      const src = readFileSync(`${PAGES}/[id]/${sub}/page.tsx`, 'utf8')
      expect(src).toMatch(/redirect\(`\/dashboard\/cover-letters\/\$\{encodeURIComponent\(id\)\}`\)/)
    }
  })
})
