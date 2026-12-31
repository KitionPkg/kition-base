import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { assign, digestOf, readModule, withLoader } from './engine-packs.mjs'

/** WebAssembly by hand: a vector, a name and a section. */
const vec = (items) => [items.length, ...items.flat()]
const text = (value) => vec([...Buffer.from(value)])
const section = (id, body) => [id, body.length, ...body]
const wasm = (...sections) => Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sections.flat()])
const names = (entries) => section(0, [...text('name'), 1, ...(([body]) => [body.length, ...body])([vec(entries.map(([index, name]) => [index, ...text(name)]))])])
const INT = [0x60, 0, 1, 0x7f] // () -> i32

/** The first pack of an engine: `answer` calls the function at place 0 of the table, which the pack `edit` holds. */
const first = wasm(
  section(1, vec([INT])),
  section(2, vec([[...text('later.edit'), ...text('0'), 0, 0]])),
  section(3, vec([[0]])),
  section(4, vec([[0x70, 1, 1, 1]])),
  section(7, vec([[...text('answer'), 0, 1], [...text('table'), 1, 0]])),
  section(9, vec([[0, 0x41, 0, 0x0b, ...vec([[0]])]])),
  section(10, vec([[7, 0, 0x41, 0, 0x11, 0, 0, 0x0b]])),
  names([[0, 'taken in'], [1, 'answer::h0123456789abcdef']]),
)
/** The pack `edit`: puts its one function, which answers 42, at place 0 of the first pack's table. */
const second = wasm(
  section(1, vec([INT])),
  section(2, vec([[...text('primary'), ...text('table'), 1, 0x70, 0, 1]])),
  section(3, vec([[0]])),
  section(9, vec([[0, 0x41, 0, 0x0b, ...vec([[0]])]])),
  section(10, vec([[4, 0, 0x41, 42, 0x0b]])),
)
/** What wasm-bindgen makes of an engine, as far as the tool changes it. */
const generated = `let wasm;
function __wbg_get_imports() { return {}; }
export function answer() { return wasm.answer(); }
function initSync({ module }) {
    const imports = __wbg_get_imports();
    wasm = new WebAssembly.Instance(new WebAssembly.Module(module), imports).exports;
    return wasm;
}
async function __wbg_init(input) {
    const imports = __wbg_get_imports();
    wasm = (await WebAssembly.instantiate(input, imports)).instance.exports;
    return wasm;
}
export { initSync, __wbg_init as default };`

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-packs-test-'))
afterAll(() => fs.rmSync(dir, { recursive: true }))
/** The engine in a folder of its own, its pack `edit` there or not. */
async function engine(name, there = true) {
  const home = path.join(dir, name)
  fs.mkdirSync(home)
  if (there) fs.writeFileSync(path.join(home, 'edit.wasm'), second)
  fs.writeFileSync(path.join(home, 'engine.mjs'), withLoader(generated, { edit: { file: 'edit.wasm' } }, 'table', { core: ['look'], edit: ['type'] }))
  return { home, module: await import(pathToFileURL(path.join(home, 'engine.mjs')).href) }
}

describe('readModule', () => {
  it('reads the functions, their names and the tables, and leaves the names out', () => {
    const module = readModule(first)
    expect(module.importedFunctions).toBe(1)
    expect(module.sizes).toEqual([7])
    expect([...module.names]).toEqual([[0, 'taken in'], [1, 'answer::h0123456789abcdef']])
    expect([...module.exportedTables]).toEqual([['table', 0]])
    expect(module.tables).toEqual([1])
    expect(readModule(module.nameless).names.size).toBe(0)
    expect(WebAssembly.validate(module.nameless)).toBe(true)
  })
})

describe('assign', () => {
  const functions = ['kit::open', 'kit::type_text', 'kit::export', 'reader::rare_part', 'writer::save']
  const module = { importedFunctions: 2, sizes: [...functions, 'nameless'].map(() => 1), names: new Map(functions.map((name, index) => [index + 2, `${name}::h0123456789abcdef`])) }

  it('puts every function in one pack: by the list, by whole modules, the rest in rare', () => {
    const { packs, known } = assign(module, { functions: { core: new Set([digestOf('kit::open')]), edit: new Set([digestOf('kit::type_text')]) }, whole: { core: ['reader::'], edit: ['writer::'] } })
    // One without a name is in no list, so it goes where every document has it.
    expect(packs).toEqual({ core: [0, 3, 5], edit: [1, 4], rare: [2] })
    expect(known).toBe(1)
  })

  it('tells how much of the list this engine still has', () => {
    const { known } = assign(module, { functions: { core: new Set([digestOf('kit::open'), digestOf('kit::gone')]), edit: new Set() } })
    expect(known).toBe(0.5)
  })

  it('knows a function again in the next build', () => {
    expect(digestOf('kit::open::h0123456789abcdef')).toBe(digestOf('kit::open::hfedcba9876543210'))
    expect(digestOf('<kit[0123456789abcdef]::Doc>::open')).toBe(digestOf('<kit[fedcba9876543210]::Doc>::open'))
    expect(digestOf('kit::open')).not.toBe(digestOf('kit::close'))
  })
})

describe('the packs of an engine', () => {
  it('reads a pack when one of its functions is called before it came', async () => {
    const { module } = await engine('called')
    module.initSync({ module: first })
    expect(module.packs.names).toEqual(['edit'])
    expect(module.packs.files).toEqual(['edit.wasm'])
    expect(module.packs.runs).toEqual({ core: ['look'], edit: ['type'] })
    expect(module.packs.ready('edit')).toBe(false)
    expect(module.answer()).toBe(42)
    expect(module.packs.ready('edit')).toBe(true)
  })

  it('reads a pack when asked, once', async () => {
    const { module } = await engine('asked')
    await module.default(first)
    await Promise.all([module.packs.load('edit'), module.packs.load('edit')])
    expect(module.packs.ready('edit')).toBe(true)
    expect(module.answer()).toBe(42)
  })

  it('names the pack that could not be read, and tries again', async () => {
    const { home, module } = await engine('lost', false)
    module.initSync({ module: first })
    await expect(module.packs.load('edit')).rejects.toThrow('edit')
    expect(() => module.answer()).toThrow(WebAssembly.RuntimeError)
    fs.writeFileSync(path.join(home, 'edit.wasm'), second)
    await module.packs.load('edit')
    expect(module.answer()).toBe(42)
  })

  it('refuses a module that wasm-bindgen writes differently', () => {
    expect(() => withLoader('export {}', {}, 'table', {})).toThrow('wasm-bindgen')
  })
})
