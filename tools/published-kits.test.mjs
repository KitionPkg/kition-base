import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('published kit boundary', () => {
  it('ships copied kit artifacts only for explicitly published kits', () => {
    const published = JSON.parse(fs.readFileSync(path.join(root, 'published-kits.json'), 'utf8'))
    expect(published).toEqual(['board', 'cad', 'design', 'doc', 'film', 'html', 'mockup', 'motion', 'music', 'note', 'pdf', 'photo', 'scene', 'sheet', 'slide', 'table'])
    const entries = fs.readdirSync(path.join(root, 'crates/kition-kits/tests/fixtures/kits'))
      .filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -'.json'.length)).sort()
    expect(entries).toEqual(published)
  })

  it('gives the formats of every published kit, and of no other, in the data architecture', () => {
    const page = fs.readFileSync(path.join(root, 'docs/platform/data-architecture.md'), 'utf8')
    const table = page.slice(page.indexOf('\n| Kit | Kition format |')).split('\n\n')[0]
    const kits = [...table.matchAll(/^\| ([a-z]+) \|/gm)].map(([, kit]) => kit)
    expect(kits).toEqual(JSON.parse(fs.readFileSync(path.join(root, 'published-kits.json'), 'utf8')))
  })
})
