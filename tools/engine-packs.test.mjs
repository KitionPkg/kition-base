import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { BUILD_SECTION, assign, bytesOf, digestOf, outgrown, placed, reachedFrom, reachedNext, readCalls, readList, readModule, withLoader, withNext, withSection } from './engine-packs.mjs'
import { INT, first, generated, plain, second, section, text, vec, wasm } from './engine-packs.fixture.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-packs-test-'))
afterAll(() => fs.rmSync(dir, { recursive: true }))
/** The engine in a folder of its own, its pack `edit` there or not. */
async function engine(name, there = true) {
  const home = path.join(dir, name)
  fs.mkdirSync(home)
  if (there) fs.writeFileSync(path.join(home, 'edit.wasm'), second)
  fs.writeFileSync(path.join(home, 'engine.mjs'), withLoader(generated, { edit: { file: 'edit.wasm' } }, 'table', { runs: { core: ['look'], edit: ['type'] }, reads: ['ask'] }, 'build one'))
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
    expect(() => readModule(wasm(section(0, [...text('name'), 1, 0x80, 0x80, 0x80, 0x80, 0x10])))).toThrow('32 bits')
    // A name that goes on into the part after the names, which a browser does not look at either.
    const borrowed = wasm(section(0, [...text('name'), 1, 4, 1, 0, 6, 0x61, 2, 3, 0x62, 0x63, 0x64]))
    expect(WebAssembly.validate(borrowed)).toBe(true)
    expect(() => readModule(borrowed)).toThrow('cut off')
  })
})

describe('readList', () => {
  const list = { runs: { core: ['look'], edit: ['type'] }, whole: { core: ['kit::'] }, bytes: { core: 900, edit: 100 }, functions: { core: ['0123456789 abcdef0123'], edit: ['0000000000'], rare: ['1111111111'] } }
  const read = (value) => {
    const file = path.join(dir, 'list.json')
    fs.writeFileSync(file, JSON.stringify(value))
    return readList(file)
  }

  it('reads the names and the digests, and refuses a list with anything else in it', () => {
    expect(read(list).reads).toEqual([])
    expect(read({ ...list, reads: ['ask'] }).reads).toEqual(['ask'])
    expect(() => read({ ...list, reads: 'ask' })).toThrow('reads')
    expect(read(list).functions).toEqual({ core: new Set(['0123456789', 'abcdef0123']), edit: new Set(['0000000000']), rare: new Set(['1111111111']) })
    expect(() => read({ ...list, functions: { ...list.functions, core: ['0123456789 abcdef012'] } })).toThrow('"abcdef012" in functions.core is no digest')
    expect(() => read({ ...list, functions: { core: [] } })).toThrow('functions.edit')
    expect(() => read({ ...list, runs: { core: ['look'] } })).toThrow('runs.edit')
    expect(() => read({ ...list, whole: { core: 'kit::' } })).toThrow('whole.core')
    expect(() => read({ ...list, functions: { core: [], edit: [] } })).toThrow('functions.rare')
  })

  it('reads what goes with what, and refuses what says nothing of it', () => {
    expect(read(list)).toMatchObject({ all: {}, near: {} })
    const more = read({ ...list, all: { core: { from: '^kit::open$', but: '::export$' }, edit: { from: '::type' } }, near: { core: { called: 9, handed: 0 } } })
    expect(more.all).toEqual({ core: { from: /^kit::open$/, but: /::export$/ }, edit: { from: /::type/ } })
    expect(more.near).toEqual({ core: { called: 9, handed: 0 } })
    for (const wrong of [null, '^kit::open$', {}, { from: '' }, { from: '(' }, { from: 'open', but: ')' }, { from: 'open', but: 5 }, { from: 'open', bar: 'export' }]) expect(() => read({ ...list, all: { core: wrong } }), JSON.stringify(wrong)).toThrow('all.core')
    for (const wrong of [null, 9, [9], { called: 'all' }, { called: -1 }, { called: 1.5 }, { caled: 9 }]) expect(() => read({ ...list, near: { edit: wrong } }), JSON.stringify(wrong)).toThrow('near.edit')
    // A pack that is none, or that the rest goes into anyway.
    for (const what of ['all', 'near', 'whole']) for (const said of [null, [], 'core', { cor: {} }, { rare: {} }]) expect(() => read({ ...list, [what]: said }), JSON.stringify(said)).toThrow(what)
  })

  it('reads how large the first packs were, which every list says', () => {
    expect(read(list).bytes).toEqual({ core: 900, edit: 100 })
    for (const wrong of [undefined, null, {}, { core: 900 }, { core: 900, edit: '100' }, { core: 900, edit: 100, rare: 5 }]) expect(() => read({ ...list, bytes: wrong }), JSON.stringify(wrong)).toThrow('bytes')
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

  describe('what the functions of a pack may reach next', () => {
    const names = ['host::log', 'kit::open', 'kit::read_row', 'kit::read_rare_row', 'kit::text', 'kit::type_text', 'kit::export', 'kit::print', 'kit::break_line', 'kit::copy_row', 'kit::copy_all']
    const engine = { importedFunctions: 1, sizes: [900, 100, 300, 50, 700, 100, 5000, 400, 20, 30], names: new Map(names.map((name, index) => [index, name])) }
    const edges = [[1, 0], [1, 2], [1, 6], [2, 3], [3, 4], [5, 6], [5, 8], [6, 7], [8, 4], [10, 7]]
    const graph = ['digraph call {', '  "kit::open" [style="filled", fillcolor="gray"];', '  "host::log" [style="filled, rounded"];', '  "kit::copy_row" [style="filled, rounded"];', '  "kit::copy_all" [style="filled, rounded"];', ...edges.map(([from, to]) => `  "${names[from]}" -> "${names[to]}"; // call`), '}'].join('\n')
    const reach = readCalls(engine, graph)
    const next = (there, near) => [...reachedNext(engine, reach, new Set(there), near)].sort()

    it('reads which function calls which and which are handed over, without the ones the engine is given', () => {
      expect([...reach.calls].map(([caller, called]) => [caller, [...called]])).toEqual([[0, [1, 5]], [1, [2]], [2, [3]], [4, [5, 7]], [5, [6]], [7, [3]], [9, [6]]])
      expect([...reach.handed]).toEqual([8, 9])
    })

    it('takes a function along with all it calls, where that is small', () => {
      expect(next([0], { called: 450 })).toEqual([1, 2, 3])
      expect(next([0], { called: 449 })).toEqual([])
      // What is there already counts for nothing.
      expect(next([0, 1, 3], { called: 300 })).toEqual([2])
      expect(next([0], {})).toEqual([])
    })

    it('takes what may be handed over along, where that is smaller still', () => {
      expect(next([0], { handed: 30 })).toEqual([8])
      expect(next([0, 6], { handed: 30 })).toEqual([8, 9])
    })

    it('takes everything some of them may come to by name, however big, but for what is said to be other work', () => {
      const from = (there, from, but) => [...reachedFrom(engine, reach, new Set(there), { from, but })].sort()
      expect(from([0], /^kit::open$/)).toEqual([1, 2, 3, 5, 6])
      expect(from([0], /^kit::open$/, /::export$/)).toEqual([1, 2, 3])
      // What is there is gone through, whatever its name.
      expect(from([0, 5], /^kit::open$/, /::export$/)).toEqual([1, 2, 3, 6])
      // Only from those there.
      expect(from([0], /^kit::(open|type_text)$/, /::export$/)).toEqual([1, 2, 3])
      expect(from([4], /^kit::open$/)).toEqual([])
    })

    it('adds it to the list, once, in the first pack that may reach it', () => {
      const digests = (...of) => of.map(digestOf).sort()
      const functions = { core: digests('kit::open'), edit: digests('kit::type_text') }
      expect(withNext(engine, reach, { functions, near: { core: { called: 450 }, edit: { called: 400, handed: 20 } } })).toEqual({ core: digests('kit::open', 'kit::read_row', 'kit::read_rare_row', 'kit::text'), edit: digests('kit::type_text', 'kit::break_line', 'kit::copy_row') })
      expect(withNext(engine, reach, { functions, near: { edit: { called: 450 } } })).toEqual({ core: functions.core, edit: digests('kit::type_text', 'kit::break_line', 'kit::text', 'kit::read_row', 'kit::read_rare_row') })
      expect(withNext(engine, reach, { functions, all: { core: { from: /^kit::open$/, but: /::export$/ } }, near: { edit: { called: 400 } } })).toEqual({ core: digests('kit::open', 'kit::read_row', 'kit::read_rare_row', 'kit::text'), edit: digests('kit::type_text', 'kit::break_line') })
      expect(withNext(engine, reach, { functions })).toEqual(functions)
    })

    describe('in an engine changed since the list was made, or of another compiler', () => {
      const own = names.slice(1)
      /** The packs by the names of their functions, with a list that knows all but those `unknown`. */
      const packs = ({ core = ['kit::open'], edit = ['kit::type_text'], unknown = [], ...goes }) => {
        const digests = (of) => new Set(of.map(digestOf))
        const functions = { core: digests(core), edit: digests(edit), rare: digests(own.filter((name) => ![...core, ...edit, ...unknown].includes(name))) }
        const made = placed(engine, reach, { functions, ...goes })
        expect(made.added).toBe(unknown.length)
        expect([...made.packs.core, ...made.packs.edit, ...made.packs.rare].sort()).toEqual(own.map((_, index) => index))
        return { core: made.packs.core.map((index) => own[index]), edit: made.packs.edit.map((index) => own[index]) }
      }

      it('leaves what the list knows where it says', () => {
        expect(packs({})).toEqual({ core: ['kit::open'], edit: ['kit::type_text'] })
        // `kit::copy_all` is new, and nobody calls it by name.
        expect(packs({ unknown: ['kit::copy_all'] })).toEqual({ core: ['kit::open'], edit: ['kit::type_text'] })
      })

      it('puts a new function with the first that calls it, and not what it calls that is known', () => {
        expect(packs({ unknown: ['kit::read_row', 'kit::break_line'] })).toEqual({ core: ['kit::open', 'kit::read_row'], edit: ['kit::type_text', 'kit::break_line'] })
        expect(packs({ unknown: ['kit::read_row', 'kit::read_rare_row', 'kit::text'] })).toEqual({ core: ['kit::open', 'kit::read_row', 'kit::read_rare_row', 'kit::text'], edit: ['kit::type_text'] })
      })

      it('puts one of other work with who does that, however it is called', () => {
        const all = { core: { from: /^kit::open$/, but: /::export$/ } }
        expect(packs({ core: ['kit::open', 'kit::read_row', 'kit::read_rare_row', 'kit::text'], unknown: ['kit::export'], all })).toEqual({ core: ['kit::open', 'kit::read_row', 'kit::read_rare_row', 'kit::text'], edit: ['kit::type_text', 'kit::export'] })
      })

      it('puts a known one that is small with who calls it now: a compiler had it in the middle of its caller', () => {
        const near = { core: { called: 450 } }
        expect(packs({ edit: ['kit::type_text', 'kit::read_row'], near })).toEqual({ core: ['kit::open', 'kit::read_row', 'kit::read_rare_row', 'kit::text'], edit: ['kit::type_text'] })
        expect(packs({ edit: ['kit::type_text', 'kit::read_row'], near: { core: { called: 449 } } })).toEqual({ core: ['kit::open'], edit: ['kit::read_row', 'kit::type_text'] })
      })

      it('puts a small one that nobody calls by name where one may be handed over', () => {
        expect(packs({ unknown: ['kit::copy_row'], near: { core: { handed: 20 } } }).core).toEqual(['kit::open', 'kit::copy_row'])
        expect(packs({ unknown: ['kit::copy_row'], near: { core: { handed: 19 }, edit: { handed: 20 } } }).edit).toEqual(['kit::type_text', 'kit::copy_row'])
      })

      it('changes nothing of the engine the list was made with', () => {
        // `kit::copy_all` fits once what it calls is there, which another brings.
        const goes = { all: { core: { from: /^kit::open$/, but: /::export$/ } }, near: { core: { called: 450 }, edit: { called: 5100, handed: 30 } } }
        const listed = withNext(engine, reach, { functions: { core: [digestOf('kit::open')], edit: [digestOf('kit::type_text')] }, ...goes })
        const sets = { core: new Set(listed.core), edit: new Set(listed.edit) }
        const { packs: said } = assign(engine, { functions: sets })
        expect(said.edit.map((index) => own[index])).toContain('kit::copy_all')
        sets.rare = new Set(said.rare.map((index) => digestOf(own[index])))
        expect(placed(engine, reach, { functions: sets, ...goes })).toEqual({ packs: said, known: 1, added: 0 })
      })
    })
  })

  it('tells which of the first packs has outgrown its list, for new functions go into them unseen', () => {
    expect(bytesOf({ sizes: [5, 70, 900, 30] }, { core: [0, 2], edit: [3], rare: [1] })).toEqual({ core: 905, edit: 30 })
    const was = { core: 1000, edit: 100 }
    expect(outgrown(was, { core: 1100, edit: 20 })).toEqual([])
    expect(outgrown(was, { core: 1200, edit: 110 })).toEqual(['core is 20% larger'])
    expect(outgrown(was, { core: 1000, edit: 150 })).toEqual(['edit is 50% larger'])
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
    expect(module.packs.reads).toEqual(['ask'])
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
    await expect(module.default({ module_or_path: await WebAssembly.compile(plain) })).rejects.toMatchObject({ builds: true })
    // One that asks for what this module does not give, before it could be compared.
    const asking = withSection(wasm(section(1, vec([INT])), section(2, vec([[...text('later.edit'), ...text('memory'), 2, 0, 1]]))), BUILD_SECTION, 'build one')
    await expect(module.default(asking)).rejects.toMatchObject({ builds: true })
    // It is as it was: the right one starts after it.
    await module.default(first)
    expect(module.packs.ready('edit')).toBe(false)
    expect(module.answer()).toBe(42)
    const other = await engine('mixed-sync')
    expect(() => other.module.initSync({ module: plain })).toThrow('two builds (none, build one)')
    other.module.initSync({ module: first })
    expect(other.module.answer()).toBe(42)
  })

  it('refuses a module that wasm-bindgen writes differently', () => {
    expect(() => withLoader('export {}', {}, 'table', { runs: {} }, 'build one')).toThrow('wasm-bindgen')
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
    const { instantiate } = WebAssembly
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation(async (...args) => {
      const instance = await instantiate(...args)
      made.push(instance)
      return instance
    })
    return { asked, background, made, home }
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
  /** The function at the place of the table that the pack fills. */
  const placeOf = (module) => module.initSync({}).table.get(0)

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
    const place = placeOf(module)
    await waits
    await settle()
    expect(made).toHaveLength(1)
    expect(placeOf(module), 'the function in its place is the same one').toBe(place)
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

  it('compiles one the server gives a type with parameters, which a browser compiles in one piece only', async () => {
    const { home, module } = await engine('typed')
    module.initSync({ module: first })
    worker(home)
    const types = ['application/wasm; charset=utf-8', 'application/octet-stream']
    vi.stubGlobal('fetch', async () => new Response(second, { headers: { 'Content-Type': types.shift() } }))
    const streamed = vi.spyOn(WebAssembly, 'compileStreaming').mockImplementation(async () => {
      throw new TypeError('Incorrect response MIME type')
    })
    await module.packs.load('edit')
    expect(streamed).not.toHaveBeenCalled()
    expect(module.answer()).toBe(42)
  })

  it('does not begin what was given up already, nor wait for ever where the worker stands still for it', async () => {
    const { home, module } = await engine('given-up')
    module.initSync({ module: first })
    const { asked } = worker(home)
    await expect(module.packs.load('edit', AbortSignal.abort())).rejects.toThrow('abort')
    expect(asked).toEqual([])
    const waits = []
    vi.stubGlobal('XMLHttpRequest', class {
      open() {}
      send() {
        waits.push(this.timeout)
        throw new DOMException('too long', 'TimeoutError')
      }
    })
    expect(() => module.answer()).toThrow('too long')
    expect(waits, 'once, for two minutes').toEqual([120_000])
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
