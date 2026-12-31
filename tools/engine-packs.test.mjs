import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { BUILD_SECTION, assign, digestOf, readList, readModule, withLoader, withSection } from './engine-packs.mjs'

/** WebAssembly by hand: a vector, a name and a section. */
const vec = (items) => [items.length, ...items.flat()]
const text = (value) => vec([...Buffer.from(value)])
const section = (id, body) => [id, body.length, ...body]
const wasm = (...sections) => Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sections.flat()])
const names = (entries) => section(0, [...text('name'), 1, ...(([body]) => [body.length, ...body])([vec(entries.map(([index, name]) => [index, ...text(name)]))])])
const INT = [0x60, 0, 1, 0x7f] // () -> i32

/** The first pack of an engine: `answer` calls the function at place 0 of the table, which the pack `edit` holds. */
const plain = wasm(
  section(1, vec([INT])),
  section(2, vec([[...text('later.edit'), ...text('0'), 0, 0]])),
  section(3, vec([[0]])),
  section(4, vec([[0x70, 1, 1, 1]])),
  section(7, vec([[...text('answer'), 0, 1], [...text('table'), 1, 0]])),
  section(9, vec([[0, 0x41, 0, 0x0b, ...vec([[0]])]])),
  section(10, vec([[7, 0, 0x41, 0, 0x11, 0, 0, 0x0b]])),
  names([[0, 'taken in'], [1, 'answer::h0123456789abcdef']]),
)
const first = withSection(plain, BUILD_SECTION, 'build one')
/** The pack `edit`: puts its one function, which answers 42, at place 0 of the first pack's table. */
const second = wasm(
  section(1, vec([INT])),
  section(2, vec([[...text('primary'), ...text('table'), 1, 0x70, 0, 1]])),
  section(3, vec([[0]])),
  section(9, vec([[0, 0x41, 0, 0x0b, ...vec([[0]])]])),
  section(10, vec([[4, 0, 0x41, 42, 0x0b]])),
)
/** What wasm-bindgen makes of an engine, as far as the tool changes it. */
const generated = `let wasm, wasmModule;
function __wbg_get_imports() { return {}; }
export function answer() { return wasm.answer(); }
function initSync({ module }) {
    const imports = __wbg_get_imports();
    wasmModule = new WebAssembly.Module(module);
    wasm = new WebAssembly.Instance(wasmModule, imports).exports;
    return wasm;
}
async function __wbg_init(input) {
    const imports = __wbg_get_imports();
    const { instance, module } = await WebAssembly.instantiate(input, imports);
    wasmModule = module;
    wasm = instance.exports;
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
  fs.writeFileSync(path.join(home, 'engine.mjs'), withLoader(generated, { edit: { file: 'edit.wasm' } }, 'table', { core: ['look'], edit: ['type'] }, 'build one'))
  return { home, module: await import(pathToFileURL(path.join(home, 'engine.mjs')).href) }
}

describe('readModule', () => {
  it('reads the functions, their names and the tables, and leaves the names out', () => {
    const module = readModule(plain)
    expect(module.importedFunctions).toBe(1)
    expect(module.sizes).toEqual([7])
    expect([...module.names]).toEqual([[0, 'taken in'], [1, 'answer::h0123456789abcdef']])
    expect([...module.exportedTables]).toEqual([['table', 0]])
    expect(module.tables).toEqual([1])
    expect(readModule(module.nameless).names.size).toBe(0)
    expect(WebAssembly.validate(module.nameless)).toBe(true)
  })

  it('refuses one that is cut off or damaged, and does not read on', () => {
    // Cut between two sections, it is a shorter module.
    const ends = new Set([8])
    for (let at = 8; at < plain.length; at += 2 + plain[at + 1]) ends.add(at + 2 + plain[at + 1])
    expect(ends.has(plain.length)).toBe(true)
    for (let length = 9; length < plain.length; length++) if (!ends.has(length)) expect(() => readModule(plain.subarray(0, length)), `${length} bytes`).toThrow('cut off')
    // A number without an end inside the names, which a browser does not look at.
    const endless = wasm(section(0, [...text('name'), 1, 0x80]))
    expect(WebAssembly.validate(endless)).toBe(true)
    expect(() => readModule(endless)).toThrow('cut off')
    expect(() => readModule(wasm(section(0, [...text('name'), 1, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80])))).toThrow('five bytes')
  })
})

describe('readList', () => {
  const list = { runs: { core: ['look'], edit: ['type'] }, whole: { core: ['kit::'] }, functions: { core: ['0123456789 abcdef0123'], edit: ['0000000000'] } }
  const read = (value) => {
    const file = path.join(dir, 'list.json')
    fs.writeFileSync(file, JSON.stringify(value))
    return readList(file)
  }

  it('reads the names and the digests, and refuses a list with anything else in it', () => {
    expect(read(list).functions).toEqual({ core: new Set(['0123456789', 'abcdef0123']), edit: new Set(['0000000000']) })
    expect(() => read({ ...list, functions: { ...list.functions, core: ['0123456789 abcdef012'] } })).toThrow('"abcdef012" in functions.core is no digest')
    expect(() => read({ ...list, functions: { core: [] } })).toThrow('functions.edit')
    expect(() => read({ ...list, runs: { core: ['look'] } })).toThrow('runs.edit')
    expect(() => read({ ...list, whole: { core: 'kit::' } })).toThrow('whole.core')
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

  it('refuses a first pack of another build, before a document is opened', async () => {
    const { module } = await engine('mixed')
    await expect(module.default(withSection(plain, BUILD_SECTION, 'build two'))).rejects.toThrow('two builds (build two, build one)')
    const other = await engine('mixed-sync')
    expect(() => other.module.initSync({ module: plain })).toThrow('two builds (none, build one)')
  })

  it('refuses a module that wasm-bindgen writes differently', () => {
    expect(() => withLoader('export {}', {}, 'table', {}, 'build one')).toThrow('wasm-bindgen')
  })
})

describe('the packs of an engine in a worker', () => {
  /** What the worker has of a browser: files read while it waits, and in the background, as the test lets them come. */
  function worker(home) {
    const asked = []
    const background = []
    vi.stubGlobal('XMLHttpRequest', class {
      open(_, url) {
        this.url = url
      }
      send() {
        asked.push('now')
        this.status = 200
        this.response = fs.readFileSync(new URL(this.url))
      }
    })
    vi.stubGlobal('fetch', (url, { signal, cache }) => {
      asked.push(cache)
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')))
        background.push({ signal, come: (status = 200, bytes = fs.readFileSync(new URL(url))) => resolve(new Response(status === 200 ? bytes : null, { status })), lose: reject })
      })
    })
    const made = []
    const { Instance } = WebAssembly
    vi.spyOn(WebAssembly, 'Instance', 'get').mockReturnValue(class extends Instance {
      constructor(...args) {
        super(...args)
        made.push(this)
      }
    })
    return { asked, background, made, home }
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  it('puts a pack in once, when it is read at once while it comes in the background, and lets go who waits', async () => {
    const { home, module } = await engine('raced')
    module.initSync({ module: first })
    const { asked, background, made } = worker(home)
    const waits = [module.packs.load('edit'), module.packs.load('edit')]
    expect(module.answer()).toBe(42)
    await Promise.all(waits)
    expect(background).toHaveLength(1)
    expect(background[0].signal.aborted, 'the other read ends').toBe(true)
    background[0].come()
    await settle()
    expect(made).toHaveLength(1)
    expect(asked).toEqual(['default', 'now'])
  })

  it('does not put it in again when it was compiled in the background already', async () => {
    const { home, module } = await engine('compiled')
    module.initSync({ module: first })
    const { background, made } = worker(home)
    const compile = WebAssembly.compile
    let compiled
    vi.spyOn(WebAssembly, 'compile').mockImplementation(async (bytes) => {
      const done = await compile(bytes)
      await new Promise((resolve) => (compiled = resolve))
      return done
    })
    const waits = module.packs.load('edit')
    background[0].come()
    await vi.waitFor(() => expect(compiled).toBeDefined())
    expect(module.answer()).toBe(42)
    compiled()
    await waits
    await settle()
    expect(made).toHaveLength(1)
    expect(module.answer()).toBe(42)
  })

  it('says which failure is for good, and reads past the cache the next time', async () => {
    const { home, module } = await engine('failing')
    module.initSync({ module: first })
    const { asked, background } = worker(home)
    const failure = async (how) => {
      const reading = module.packs.load('edit').catch((error) => error)
      how(background.at(-1))
      return (await reading).gone === true
    }
    expect(await failure((read) => read.lose(new TypeError('no connection')))).toBe(false)
    expect(await failure((read) => read.come(503))).toBe(false)
    expect(await failure((read) => read.come(404))).toBe(true)
    // A server that answers every address with its page.
    expect(await failure((read) => read.come(200, '<!doctype html>'))).toBe(true)
    const ending = new AbortController()
    const ended = module.packs.load('edit', ending.signal)
    ending.abort()
    await expect(ended).rejects.toThrow('aborted')
    const last = module.packs.load('edit')
    background.at(-1).come()
    await last
    expect(asked).toEqual(['default', 'reload', 'reload', 'reload', 'reload', 'reload'])
    expect(module.answer()).toBe(42)
  })

  it('names the pack of a call that ended because it could not be read', async () => {
    const { home, module } = await engine('ended', false)
    module.initSync({ module: first })
    worker(home)
    let ended
    try {
      module.answer()
    } catch (error) {
      ended = error
    }
    expect(ended).toBeInstanceOf(WebAssembly.RuntimeError)
    expect(ended.pack).toBe('edit')
  })
})
