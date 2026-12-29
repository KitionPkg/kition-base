import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('published kit boundary', () => {
  it('ships copied kit artifacts only for explicitly published kits', () => {
    const published = JSON.parse(fs.readFileSync(path.join(root, 'published-kits.json'), 'utf8'))
    expect(published).toEqual(['board', 'cad', 'doc', 'film', 'html', 'layout', 'mockup', 'motion', 'note', 'pdf', 'photo', 'scene', 'sheet', 'slide', 'table', 'vector'])
    const entries = fs.readdirSync(path.join(root, 'crates/kition-kits/tests/fixtures/kits'))
      .filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -'.json'.length)).sort()
    expect(entries).toEqual(published)
  })
})
