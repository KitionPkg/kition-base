// tools/kit-catalogue.mjs: a kit's commands come from its own built engine.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { engineCommands } from './kit-catalogue.mjs'

const tool = path.join(path.dirname(new URL(import.meta.url).pathname), 'kit-catalogue.mjs')
const made = []
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

/** A built engine's folder: a module like the kits', and files beside it that are no engine. */
function engine(commands) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-catalogue-'))
  made.push(dir)
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }')
  fs.writeFileSync(path.join(dir, 'a_worker.js'), 'export const ready = true\n')
  fs.writeFileSync(path.join(dir, 'demo_kit_bg.wasm'), 'bytes')
  fs.writeFileSync(path.join(dir, 'demo_kit.js'), `let started = false
export function initSync({ module }) { started = module.length === 5 }
export class DemoDocument {
  static create(name, width, height) { if (!started) throw new Error('not initialized'); return new DemoDocument() }
  commands() { return ${JSON.stringify(JSON.stringify(commands))} }
  free() {}
}
`)
  return dir
}
const COMMANDS = [{ id: 'shape.insert', title: 'Insert', description: 'Inserts.', schema: { width: { type: 'number' } }, outputSchema: { type: 'object' } }]

describe('kit-catalogue', () => {
  it('reads the commands of the document class of a built engine', async () => {
    expect(await engineCommands(engine(COMMANDS))).toEqual(COMMANDS)
  })

  it('refuses a folder without an engine, and an engine that lists nothing', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-catalogue-'))
    made.push(empty)
    await expect(engineCommands(empty)).rejects.toThrow('no engine module')
    await expect(engineCommands(engine([]))).rejects.toThrow('lists no commands')
  })

  it('writes the ids, the descriptions and the parameters for tools/vocabulary.mjs', () => {
    const out = path.join(engine([]), 'out')
    execFileSync('node', [tool, '--engine', engine(COMMANDS), '--kit', 'demo', '--out', out], { stdio: 'pipe' })
    expect(JSON.parse(fs.readFileSync(path.join(out, 'demo.json'), 'utf8'))).toEqual([{ id: 'shape.insert', description: 'Inserts.', schema: { width: { type: 'number' } } }])
  })
})
