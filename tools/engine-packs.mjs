#!/usr/bin/env node
// Cuts a kit's compiled engine into packs that come one after the other, so a page shows a document
// before the whole engine is there:
//
//   core   opens a document, lays it out and draws it; keeps the engine's file name, <module>_bg.wasm
//   edit   everyday editing
//   rare   everything else
//
// It writes early.js too, which a page runs first: it reads `core` while the page's own scripts are on their way.
//
// Nothing is compiled again and nothing is left out: the three hold every function of the engine once,
// and share its memory and its table of functions. Which function goes where is the kit's list
// (engine-packs.json): made by running the kit's own work on documents (`record`), and read at every build (`split`).
// An engine changed since, or compiled by another compiler, has functions the list does not know: those go with what
// calls them (`placed`), so the list need not be made again each time: only once the first packs have grown too large
// that way (`outgrown`), which `split` refuses.
//
//   engine-packs.mjs split  --engine <dir> --module <name> --list <file>
//   engine-packs.mjs record --engine <dir> --module <name> --list <file> --work <script> <document>...
//
// The engine must have its function names (wasm-opt -g); the packs do not.
import { createHash } from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

/** The packs after `core`, in the order a page reads them. */
export const PACKS = ['edit', 'rare']

/** Binaryen, which has wasm-split: one version, by the digests its release page names. */
const BINARYEN = {
  version: 'version_134.a',
  archives: {
    'linux-x64': ['x86_64-linux', '1d36402f83ccef82f7d53ed5cc4a1f55b73b4e9e141e469397cdcdc33d46f6dd'],
    'linux-arm64': ['aarch64-linux', '9dee1c7735f4aaff2a18bd62b6087147f49dff66e709de436ffa7560a208c4df'],
    'darwin-x64': ['x86_64-macos', 'd79456af91d338282f04bce729445c84da569442b91fb1f0eab2c94175ed99ac'],
    'darwin-arm64': ['arm64-macos', '59b85a599916ea2956cf2cd83d7daf26911b3aa695c2102bb1daf39b818d732c'],
  },
}

/** What Rust's wasm32-unknown-unknown engines use of WebAssembly. */
const FEATURES = ['-mvp', ...['bulk-memory', 'bulk-memory-opt', 'sign-ext', 'mutable-globals', 'nontrapping-float-to-int', 'reference-types', 'multivalue', 'call-indirect-overlong', 'simd'].map((name) => `--enable-${name}`)]

/** wasm-split of the pinned Binaryen: `KITION_BINARYEN_DIR`'s, or one downloaded once into the user's cache. */
async function wasmSplit() {
  const own = process.env.KITION_BINARYEN_DIR
  if (own) return path.join(own, 'bin', 'wasm-split')
  const known = BINARYEN.archives[`${process.platform}-${process.arch}`]
  if (!known) throw new Error(`no Binaryen for ${process.platform}-${process.arch}: set KITION_BINARYEN_DIR to one`)
  const [platform, sha256] = known
  const home = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'kition', `binaryen-${BINARYEN.version}-${platform}`)
  const program = path.join(home, `binaryen-${BINARYEN.version}`, 'bin', 'wasm-split')
  if (fs.existsSync(program)) return program
  const url = `https://github.com/WebAssembly/binaryen/releases/download/${BINARYEN.version}/binaryen-${BINARYEN.version}-${platform}.tar.gz`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`)
  const archive = Buffer.from(await response.arrayBuffer())
  const got = createHash('sha256').update(archive).digest('hex')
  if (got !== sha256) throw new Error(`${url} is not the pinned file: its SHA-256 is ${got}, not ${sha256}`)
  // Unpacked beside its place and moved there whole, so two builds at once never see half of it.
  fs.mkdirSync(path.dirname(home), { recursive: true })
  const unpacked = fs.mkdtempSync(`${home}-`)
  fs.writeFileSync(path.join(unpacked, 'binaryen.tar.gz'), archive)
  execFileSync('tar', ['-xzf', 'binaryen.tar.gz'], { cwd: unpacked })
  fs.rmSync(path.join(unpacked, 'binaryen.tar.gz'))
  try {
    fs.renameSync(unpacked, home)
  } catch (error) {
    if (!fs.existsSync(program)) throw error
    fs.rmSync(unpacked, { recursive: true })
  }
  return program
}

/** What the tool reads of a WebAssembly module; throws for one that is cut off. */
export function readModule(bytes) {
  let at = 8
  /** Where the part being read ends. */
  let until = bytes.length
  const within = (place) => {
    if (place > until) throw new Error(`the module is cut off or damaged at byte ${at}`)
    return place
  }
  const u32 = () => {
    let value = 0
    for (let shift = 0; shift < 35; shift += 7) {
      within(at + 1)
      const byte = bytes[at++]
      value += (byte & 127) * 2 ** shift
      if (byte < 128) {
        if (value > 0xffffffff) throw new Error(`the module is damaged at byte ${at}: a number of more than 32 bits`)
        return value
      }
    }
    throw new Error(`the module is damaged at byte ${at}: a number of more than five bytes`)
  }
  const text = () => {
    const length = u32()
    at = within(at + length)
    return bytes.toString('utf8', at - length, at)
  }
  const limits = () => {
    const flags = u32()
    const least = u32()
    if (flags & 1) u32()
    return least
  }
  const module = { importedFunctions: 0, sizes: [], names: new Map(), tables: [], exportedTables: new Map(), nameless: [bytes.subarray(0, 8)] }
  while (at < bytes.length) {
    const start = at
    until = bytes.length
    const id = bytes[at++]
    const length = u32()
    const end = within(at + length)
    until = end
    let named = false
    if (id === 2) {
      for (let count = u32(); count > 0; count--) {
        text()
        text()
        const kind = bytes[at++]
        if (kind === 0) {
          u32()
          module.importedFunctions++
        } else if (kind === 1) {
          at++
          module.tables.push(limits())
        } else if (kind === 2) limits()
        else if (kind === 3) at += 2
        else {
          at++
          u32()
        }
      }
    } else if (id === 4) {
      for (let count = u32(); count > 0; count--) {
        at++
        module.tables.push(limits())
      }
    } else if (id === 7) {
      for (let count = u32(); count > 0; count--) {
        const name = text()
        const kind = bytes[at++]
        const index = u32()
        if (kind === 1) module.exportedTables.set(name, index)
      }
    } else if (id === 10) {
      for (let count = u32(); count > 0; count--) {
        const size = u32()
        module.sizes.push(size)
        at += size
      }
    } else if (id === 0 && text() === 'name') {
      named = true
      while (at < end) {
        const part = bytes[at++]
        const partLength = u32()
        const partEnd = within(at + partLength)
        until = partEnd
        if (part === 1) for (let count = u32(); count > 0; count--) module.names.set(u32(), text())
        until = end
        at = partEnd
      }
    }
    if (!named) module.nameless.push(bytes.subarray(start, end))
    at = end
  }
  module.nameless = Buffer.concat(module.nameless)
  return module
}

/** A function's name without what changes with every build (the hashes of crates). */
const lastingName = (name) =>
  name
    .replace(/::h[0-9a-f]{16}$/, '')
    .replace(/17h[0-9a-f]{16}E/g, 'E')
    .replace(/\[[0-9a-f]{8,16}\]/g, '')
    .replace(/Cs[0-9A-Za-z]+_/g, 'C_')

/** A function as the list knows it: a short digest of its lasting name. */
export const digestOf = (name) => createHash('sha256').update(lastingName(name)).digest('hex').slice(0, 10)

export function readList(file) {
  const { runs, reads = [], whole = {}, all = {}, near = {}, bytes, functions } = JSON.parse(fs.readFileSync(file, 'utf8'))
  const wrong = (why) => new Error(`${file} is no list of packs: ${why}; make it with \`record\``)
  const words = (list) => Array.isArray(list) && list.every((word) => typeof word === 'string' && word.length)
  const isSize = (value) => Number.isInteger(value) && value >= 0
  /** One thing said of packs, which may leave some of them out but names no others: a word misspelt would be passed over. */
  const ofPacks = (what, said, isRight, why) => {
    if (said === null || typeof said !== 'object' || Array.isArray(said)) throw wrong(`${what} is not said of packs`)
    for (const [pack, value] of Object.entries(said)) {
      if (!['core', 'edit'].includes(pack)) throw wrong(`${what}.${pack} is of no pack that has one`)
      if (!isRight(value)) throw wrong(`${what}.${pack} ${why}`)
    }
  }
  /** An object with no more in it than these. */
  const has = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key))
  const isPattern = (source) => {
    try {
      return typeof source === 'string' && source.length > 0 && Boolean(new RegExp(source))
    } catch {
      return false
    }
  }
  if (!words(reads)) throw wrong('reads is not a list of names')
  ofPacks('runs', runs, words, 'is not a list of names')
  ofPacks('whole', whole, words, 'is not a list of names')
  ofPacks('all', all, (value) => has(value, ['from', 'but']) && isPattern(value.from) && (value.but === undefined || isPattern(value.but)), 'is not two patterns, `from` and `but`')
  ofPacks('near', near, (value) => has(value, ['called', 'handed']) && Object.values(value).every(isSize), 'is not `called` and `handed` in bytes')
  ofPacks('bytes', bytes, isSize, 'is not a number of bytes')
  for (const pack of ['core', 'edit']) {
    if (runs[pack] === undefined) throw wrong(`runs.${pack} is not a list of names`)
    if (bytes[pack] === undefined) throw wrong(`bytes.${pack} is not a number of bytes`)
  }
  const sets = {}
  for (const pack of ['core', 'edit', 'rare']) {
    if (!words(functions?.[pack])) throw wrong(`functions.${pack} is not a list of digests`)
    const digests = functions[pack].join(' ').split(' ').filter(Boolean)
    const odd = digests.find((digest) => !/^[0-9a-f]{10}$/.test(digest))
    if (odd !== undefined) throw wrong(`${JSON.stringify(odd)} in functions.${pack} is no digest`)
    sets[pack] = new Set(digests)
  }
  const patterns = Object.fromEntries(Object.entries(all).map(([pack, { from, but }]) => [pack, { from: new RegExp(from), ...(but === undefined ? {} : { but: new RegExp(but) }) }]))
  return { runs, reads, whole, all: patterns, near, bytes, functions: sets }
}

/**
 * The engine's functions by pack, by their place among its own (as wasm-split counts those without a name):
 * where the list has them; every function of the modules in `whole`, used or not (a file with something rare
 * in it needs a few more of the same readers); and `rare`, the rest.
 */
export function assign(module, { functions, whole = {} }) {
  const inWhole = (pack, name) => (whole[pack] ?? []).some((part) => name.includes(part))
  const packs = { core: [], edit: [], rare: [] }
  const found = new Set()
  for (let index = 0; index < module.sizes.length; index++) {
    const name = module.names.get(index + module.importedFunctions)
    const digest = name === undefined ? null : digestOf(name)
    // One without a name is not in any list: it goes where every document has it.
    const lasting = digest === null ? '' : lastingName(name)
    const goes = (pack) => functions[pack].has(digest) || inWhole(pack, lasting)
    const pack = digest === null || goes('core') ? 'core' : goes('edit') ? 'edit' : 'rare'
    if (digest !== null) found.add(digest)
    packs[pack].push(index)
  }
  const listed = [...functions.core, ...functions.edit]
  return { packs, known: listed.filter((digest) => found.has(digest)).length / listed.length }
}

/**
 * How the engine's own functions reach each other, by their places: `calls`, which ones each names itself,
 * and `handed`, those that are called without being named (a value's own way to be copied, drawn or
 * written). `graph` is wasm-opt's --print-call-graph.
 */
export function readCalls(module, graph) {
  const places = new Map([...module.names].map(([index, name]) => [name, index - module.importedFunctions]))
  const place = (name) => (places.get(name) >= 0 ? places.get(name) : undefined)
  const calls = new Map()
  const handed = new Set()
  for (const line of graph.split('\n')) {
    const [, from, to] = line.match(/^\s*"(.+)" -> "(.+)"/) ?? []
    if (from === undefined) {
      const [, name] = line.match(/^\s*"(.+)" \[style="filled, rounded"/) ?? []
      if (place(name) !== undefined) handed.add(place(name))
      continue
    }
    const [caller, called] = [place(from), place(to)]
    if (caller === undefined || called === undefined) continue
    if (!calls.has(caller)) calls.set(caller, new Set())
    calls.get(caller).add(called)
  }
  return { calls, handed }
}

/**
 * What the functions `there` may reach next, though they did not on any document of the list: a function
 * one of them calls, or any they may be handed, with all it calls in turn that is not there, where that is
 * no more than `near.called` or `near.handed` bytes in all. A reader of a property no document had is such
 * a one; what makes a whole other format of the document is not.
 */
export function reachedNext(module, { calls, handed }, there, near) {
  const next = new Set()
  const take = (first, bytes) => {
    if (there.has(first) || next.has(first)) return
    const brings = new Set([first])
    let size = 0
    for (const one of brings) {
      size += module.sizes[one]
      if (size > bytes) return
      for (const other of calls.get(one) ?? []) if (!there.has(other)) brings.add(other)
    }
    for (const one of brings) next.add(one)
  }
  if (near.called) for (const caller of there) for (const called of calls.get(caller) ?? []) take(called, near.called)
  if (near.handed) for (const one of handed) take(one, near.handed)
  return next
}

/**
 * What the functions `there` whose names `from` matches may come to by calling others by name, on any
 * document at all, that is not there: through every function they call, but for those `but` names, which
 * belong to work of another kind (another format of the document, say). What is only handed over is not
 * among it: a graph does not tell who calls that.
 */
export function reachedFrom(module, { calls }, there, { from, but }) {
  const named = (index, pattern) => pattern?.test(lastingName(module.names.get(index + module.importedFunctions) ?? '')) === true
  const reached = new Set([...there].filter((index) => named(index, from)))
  for (const one of reached) for (const other of calls.get(one) ?? []) if (there.has(other) || !named(other, but)) reached.add(other)
  return new Set([...reached].filter((index) => !there.has(index)))
}

/**
 * `packs` with all that the functions of `core`, and then of `edit`, may come to besides: those `isNew` that one of them
 * calls by name, but for what `all` says is other work; all that it says they may ever call (`reachedFrom`); and what
 * they may reach next, as far as `near` says (`reachedNext`). Until nothing more comes, so what it is done with again
 * stays as it is.
 */
function grown(module, reach, packs, { all = {}, near = {} }, isNew = new Set()) {
  const there = new Set()
  const into = {}
  for (const pack of ['core', 'edit']) {
    into[pack] = []
    const take = (indexes) => {
      const more = [...indexes].filter((index) => !there.has(index))
      for (const index of more) there.add(index)
      into[pack].push(...more)
      return more.length
    }
    take(packs[pack])
    const isOther = (index) => all[pack]?.but?.test(lastingName(module.names.get(index + module.importedFunctions) ?? '')) === true
    for (const one of there) take([...(reach.calls.get(one) ?? [])].filter((other) => isNew.has(other) && !isOther(other)))
    while ((all[pack] ? take(reachedFrom(module, reach, there, all[pack])) : 0) + take(reachedNext(module, reach, there, near[pack] ?? {})));
  }
  return into
}

/**
 * The engine's functions by pack: as the list has them (`assign`), and those it does not know with what calls them. An
 * engine changed since the list was made has some, or one of another compiler, which also makes a call of what another
 * had in the middle of its caller (`grown`).
 */
export function placed(module, reach, { functions, whole, all, near }) {
  const { packs, known } = assign(module, { functions, whole })
  const isNew = new Set(packs.rare.filter((index) => !functions.rare.has(digestOf(module.names.get(index + module.importedFunctions)))))
  const into = grown(module, reach, packs, { all, near }, isNew)
  const there = new Set([...into.core, ...into.edit])
  const byPlace = (indexes) => indexes.sort((one, other) => one - other)
  return { packs: { core: byPlace(into.core), edit: byPlace(into.edit), rare: packs.rare.filter((index) => !there.has(index)) }, known, added: isNew.size }
}

/** How many bytes the functions of the packs a page reads first come to. */
export const bytesOf = (module, packs) => Object.fromEntries(['core', 'edit'].map((pack) => [pack, packs[pack].reduce((sum, index) => sum + module.sizes[index], 0)]))

/** How much larger than when the list was made such a pack may become by what goes into it by itself. */
const ROOM = 0.1

/** Which packs have become too large since the list was made, each with how much larger it is: what new functions call is not looked at by anyone. */
export const outgrown = (was, is) => Object.keys(was).filter((pack) => is[pack] > was[pack] * (1 + ROOM)).map((pack) => `${pack} is ${Math.round((is[pack] / was[pack] - 1) * 100)}% larger`)

/** The section of `core` that names the build it was cut in: the module beside it says the same (`packs.build`). */
export const BUILD_SECTION = 'kition.engine-build'

/** The part of the generated module that reads the packs. */
const loader = (packs, table, runs, reads, build) => `
// The packs of this engine (Kition Base, tools/engine-packs.mjs). This module starts with the one that opens and draws a
// document; the others hold the rest of its functions, and share its memory and its table of functions.
const __packs = ${JSON.stringify(packs)};
const __build = ${JSON.stringify(build)};
for (const pack of Object.values(__packs)) pack.came = new Promise((resolve) => (pack.arrived = resolve));
const __at = (name) => new URL(__packs[name].file, import.meta.url);
const __node = () => typeof process === 'object' && typeof XMLHttpRequest !== 'function';
/** The pack is in, whoever read it: every reader hears of it, and one still on its way is not read to its end. */
function __joined(name) {
    const pack = __packs[name];
    pack.ready = true;
    pack.arrived();
    pack.stop?.();
}
/** Puts a compiled pack in, once: a second time would take the place of functions in use. */
function __join(name, module) {
    if (__packs[name].ready) return;
    new WebAssembly.Instance(module, { primary: wasm });
    __joined(name);
}
/** An answer that is not the pack, and will not be: \`gone\`. */
const __gone = (error) => Object.assign(error, { gone: true });
function __read_now(name) {
    if (__node()) return process.getBuiltinModule('node:fs').readFileSync(__at(name));
    const request = new XMLHttpRequest();
    request.open('GET', __at(name), false);
    request.responseType = 'arraybuffer';
    // Everything in the worker waits for this one.
    request.timeout = 120000;
    request.send();
    if (request.status !== 200 && !(request.status === 0 && request.response?.byteLength)) throw new Error('HTTP ' + request.status);
    return request.response;
}
/** Reads a pack at once: one of its functions is called before it came. */
function __now(name) {
    for (let tries = 1; !__packs[name].ready; tries++) {
        try {
            __join(name, new WebAssembly.Module(__read_now(name)));
        } catch (error) {
            // The call ends in the middle of its work, as one that traps does.
            if (tries === 3 || error?.name === 'TimeoutError') throw Object.assign(new WebAssembly.RuntimeError('the engine\\'s part ' + name + ' could not be read (' + (error?.message ?? error) + ')'), { pack: name });
        }
    }
}
function __with_packs(imports) {
    for (const name of Object.keys(__packs)) {
        imports['later.' + name] = new Proxy({}, {
            get: (_, slot) => (...args) => {
                __now(name);
                return wasm[${JSON.stringify(table)}].get(Number(slot))(...args);
            },
        });
    }
    return imports;
}
/** Compiled as it comes where the server gives it its type; a browser takes no other, not one with parameters. */
const __streams = (response) => typeof WebAssembly.compileStreaming === 'function' && response.headers.get('Content-Type')?.trim().toLowerCase() === 'application/wasm';
async function __compiled(url, signal, again) {
    const response = await fetch(url, { signal, cache: again ? 'reload' : 'default' });
    if (!response.ok) throw (response.status === 404 || response.status === 410 ? __gone : (error) => error)(new Error('HTTP ' + response.status + ' for ' + url));
    return __streams(response) ? WebAssembly.compileStreaming(response) : WebAssembly.compile(await response.arrayBuffer());
}
async function __fetched(name, signal) {
    const pack = __packs[name];
    signal?.throwIfAborted();
    const reading = new AbortController();
    pack.stop = () => reading.abort();
    signal?.addEventListener('abort', pack.stop);
    try {
        const module = await __compiled(__at(name), reading.signal, pack.failed);
        // A page's own thread may not start a large module at once; nothing runs there before every pack is in.
        if (typeof document !== 'object') return __join(name, module);
        await WebAssembly.instantiate(module, { primary: wasm });
        __joined(name);
    } catch (error) {
        pack.failed = true;
        throw error instanceof WebAssembly.CompileError || error instanceof WebAssembly.LinkError ? __gone(error) : error;
    } finally {
        signal?.removeEventListener('abort', pack.stop);
        pack.loading = pack.stop = undefined;
    }
}
/** The packs that come after the first, in the order to read them; \`runs\` names what a document does with the packs read so far. */
export const packs = {
    build: __build,
    names: Object.keys(__packs),
    files: Object.values(__packs).map((pack) => pack.file),
    runs: ${JSON.stringify(runs)},
    reads: ${JSON.stringify(reads)},
    ready: (name) => __packs[name].ready === true,
    /**
     * Reads one while the engine goes on, until \`signal\` ends it; asked again after it failed, it tries again. Asked by
     * others meanwhile, it is the same read, which the first one's signal ends for all. What it rejects with is \`gone\`
     * where the server has something else in its place, or nothing.
     */
    load(name, signal) {
        const pack = __packs[name];
        if (pack.ready) return Promise.resolve();
        if (__node()) return Promise.resolve(name).then(__now);
        pack.loading ??= __fetched(name, signal);
        return Promise.race([pack.came, pack.loading]);
    },
};
/** Refuses a first pack of another build: the others would put their functions in the places of different ones. */
function __same_build(module) {
    const [section] = WebAssembly.Module.customSections(module, ${JSON.stringify(BUILD_SECTION)});
    const build = section ? String.fromCharCode(...new Uint8Array(section)) : 'none';
    if (build !== __build) throw Object.assign(new Error('the engine and its module are of two builds (' + build + ', ' + __build + '): load the page again'), { builds: true });
}
async function __start(input) {
    const given = input?.module_or_path ?? input;
    if (given instanceof WebAssembly.Module) __same_build(given);
    const started = await __wbg_init(input).catch((error) => {
        // An engine that asks for what this module does not give is one of another build too.
        throw error instanceof WebAssembly.LinkError ? Object.assign(error, { builds: true }) : error;
    });
    // A page's own thread may not stop to read a pack, so there the engine starts with all of them.
    if (typeof document === 'object') await Promise.all(packs.names.map((name) => packs.load(name)));
    return started;
}
`

/**
 * What the page's HTML runs first (`early.js`): the engine is read and compiled while the page's own scripts are
 * on their way. `kitionEngines` has what the page compiles, by its address, whoever of the two comes first; the
 * editor hands it to its worker (kit-editor `compileKitEngine`).
 */
const early = (wasm) => `const href = new URL('${wasm}', import.meta.url).href;
const engines = (globalThis.kitionEngines ??= new Map());
if (typeof WebAssembly.compileStreaming === 'function' && !engines.has(href)) {
    const module = fetch(href).then(async (response) => {
        if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + href);
        return response.headers.get('Content-Type')?.trim().toLowerCase() === 'application/wasm' ? WebAssembly.compileStreaming(response) : WebAssembly.compile(await response.arrayBuffer());
    });
    engines.set(href, module);
    module.catch(() => engines.delete(href));
}
`

/** The generated module with the loader in it. */
export function withLoader(script, packs, table, { runs, reads = [] }, build) {
  const swap = (text, from, to, times) => {
    const parts = text.split(from)
    if (parts.length !== times + 1) throw new Error(`the generated module has ${parts.length - 1} of ${JSON.stringify(from)}, not ${times}: wasm-bindgen writes it differently now`)
    return parts.join(to)
  }
  let out = swap(script, 'const imports = __wbg_get_imports();', 'const imports = __with_packs(__wbg_get_imports());', 2)
  // Before any of it is kept: an engine of another build leaves the module as it was, for the right one.
  out = swap(out, 'function __wbg_finalize_init(instance, module) {', 'function __wbg_finalize_init(instance, module) {\n    __same_build(module);', 1)
  out = swap(out, 'export { initSync, __wbg_init as default };', `${loader(packs, table, runs, reads, build)}\nexport { initSync, __start as default };`, 1)
  return out
}

/** `bytes` with a custom section `name` that says `text`. */
export function withSection(bytes, name, text) {
  const number = (value) => (value < 128 ? [value] : [(value & 127) | 128, ...number(value >>> 7)])
  const content = Buffer.concat([Buffer.from(number(Buffer.byteLength(name))), Buffer.from(name), Buffer.from(text)])
  return Buffer.concat([bytes, Buffer.from([0, ...number(content.length)]), content])
}

/** Which of the named functions in `file` calls which (`readCalls`). */
function callGraph(tool, module, file, work) {
  const reach = readCalls(module, execFileSync(path.join(path.dirname(tool), 'wasm-opt'), [...FEATURES, '--print-call-graph', file, '-o', path.join(work, 'none')], { encoding: 'utf8', maxBuffer: 1 << 29 }))
  // Without them every function the list does not know would end in the last pack, and nobody would hear of it.
  if (!reach.calls.size) throw new Error(`wasm-opt told of no call in ${file}`)
  return reach
}

/** Cuts the engine in `dir`, in place. Answers what it made. */
export async function split({ dir, module: name, list }) {
  const wasmFile = path.join(dir, `${name}_bg.wasm`)
  const scriptFile = path.join(dir, `${name}.js`)
  const { runs, reads, bytes, ...goes } = readList(list)
  const tool = await wasmSplit()
  const module = readModule(fs.readFileSync(wasmFile))
  if (!module.names.size) throw new Error(`${wasmFile} has no function names: build it with wasm-opt -g`)
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-packs-'))
  try {
    const { packs, known, added } = placed(module, callGraph(tool, module, wasmFile, work), goes)
    const tooLarge = outgrown(bytes, bytesOf(module, packs))
    if (tooLarge.length) throw new Error(`${tooLarge.join(' and ')} than when ${list} was made: make it again with \`record\`, and see what new work does not belong there`)
    fs.writeFileSync(path.join(work, 'whole.wasm'), module.nameless)
    fs.writeFileSync(path.join(work, 'manifest'), PACKS.map((pack) => `${pack}\n${packs[pack].join('\n')}\n`).join('\n'))
    execFileSync(tool, ['--multi-split', ...FEATURES, `--manifest=${path.join(work, 'manifest')}`, `--out-prefix=${work}/`, path.join(work, 'whole.wasm'), '-o', path.join(work, 'core.wasm'), '--import-namespace=primary', '--placeholder-namespace-prefix=later'], { stdio: ['ignore', 'ignore', 'inherit'] })
    // The build: the engine that was cut, and where.
    const build = createHash('sha256').update(module.nameless).update(fs.readFileSync(path.join(work, 'manifest'))).digest('hex').slice(0, 16)
    const core = withSection(fs.readFileSync(path.join(work, 'core.wasm')), BUILD_SECTION, build)
    // The table with the functions of the packs: until a pack came, each place holds a call to its reader.
    const slots = WebAssembly.Module.imports(new WebAssembly.Module(core)).filter((item) => item.module.startsWith('later.')).length
    const read = readModule(core)
    const tables = [...read.exportedTables].filter(([, index]) => read.tables[index] === slots)
    if (tables.length !== 1) throw new Error(`${tables.length} of the engine's tables have ${slots} places`)
    for (const old of fs.readdirSync(dir)) if (new RegExp(`^(${PACKS.join('|')})-[0-9a-f]{16}\\.wasm$`).test(old)) fs.rmSync(path.join(dir, old))
    const files = {}
    for (const pack of PACKS) {
      const bytes = fs.readFileSync(path.join(work, `${pack}.wasm`))
      const file = `${pack}-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.wasm`
      fs.writeFileSync(path.join(dir, file), bytes)
      files[pack] = { file }
    }
    fs.writeFileSync(scriptFile, withLoader(fs.readFileSync(scriptFile, 'utf8'), files, tables[0][0], { runs, reads }, build))
    fs.writeFileSync(path.join(dir, 'early.js'), early(path.basename(wasmFile)))
    fs.writeFileSync(wasmFile, core)
    const sizes = { core: core.length, ...Object.fromEntries(PACKS.map((pack) => [pack, fs.statSync(path.join(dir, files[pack].file)).size])) }
    return { known, added, functions: Object.fromEntries(Object.entries(packs).map(([pack, of]) => [pack, of.length])), sizes }
  } finally {
    fs.rmSync(work, { recursive: true })
  }
}

/** Adds to the `functions` of each pack what those there may come to besides (`grown`). */
export function withNext(module, reach, { functions, whole, all, near }) {
  const sets = Object.fromEntries(Object.entries(functions).map(([pack, digests]) => [pack, new Set(digests)]))
  const { packs } = assign(module, { functions: sets, whole })
  for (const [pack, indexes] of Object.entries(grown(module, reach, packs, { all, near }))) {
    const had = new Set(packs[pack])
    for (const index of indexes) if (!had.has(index)) sets[pack].add(digestOf(module.names.get(index + module.importedFunctions)))
  }
  return { core: [...sets.core].sort(), edit: [...sets.edit].filter((digest) => !sets.core.has(digest)).sort() }
}

/** Makes the list: what of the engine runs while the kit's `work` script does each part of its work on the documents. */
export async function record({ dir, module: name, list, work: script, files }) {
  const tool = await wasmSplit()
  const module = readModule(fs.readFileSync(path.join(dir, `${name}_bg.wasm`)))
  if (!module.names.size) throw new Error(`${dir}'s engine has no function names: build it with wasm-opt -g`)
  const { whole = {}, all = {}, near = {}, reads = [], must = {} } = await import(pathToFileURL(path.resolve(script)).href)
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-packs-'))
  try {
    fs.writeFileSync(path.join(work, 'whole.wasm'), module.nameless)
    fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')
    fs.copyFileSync(path.join(dir, `${name}.js`), path.join(work, `${name}.js`))
    execFileSync(tool, ['--instrument', ...FEATURES, path.join(work, 'whole.wasm'), '-o', path.join(work, `${name}_bg.wasm`)])
    const functions = {}
    const runs = {}
    const skipped = []
    const refused = []
    const seen = new Set()
    for (const pack of ['core', 'edit']) {
      const names = new Set()
      const failed = new Map()
      // Each document in an engine of its own, a few at once; one the engine refuses says nothing, and is told.
      const waiting = [...files.entries()]
      const one = async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) {
          const [index, file] = next
          const args = [fileURLToPath(import.meta.url), 'run', path.join(work, `${name}.js`), path.resolve(script), pack, path.resolve(file), path.join(work, `${pack}-${index}`)]
          const { stdout } = await promisify(execFile)(process.execPath, args, { encoding: 'utf8', maxBuffer: 1 << 26 })
          const said = JSON.parse(stdout.trim().split('\n').at(-1))
          for (const run of said.names) names.add(run)
          for (const [run, why] of Object.entries(said.failed ?? {})) failed.set(run, why)
          if (said.refused !== undefined) skipped.push({ pack, file, why: said.refused })
        }
      }
      await Promise.all(Array.from({ length: Math.max(1, Math.floor(os.availableParallelism() / 2)) }, one))
      if (skipped.filter((skip) => skip.pack === pack).length === files.length) throw new Error(`the work \`${pack}\` failed on every document: ${skipped.at(-1).why}`)
      const lost = (must[pack] ?? []).filter((run) => !names.has(run))
      if (lost.length) throw new Error(`the work \`${pack}\` did ${lost.map((run) => `${run} (${failed.get(run) ?? 'not asked for'})`).join(', ')} on no document`)
      for (const [run, why] of failed) if (!names.has(run)) refused.push({ pack, run, why })
      const profiles = files.map((_, index) => path.join(work, `${pack}-${index}`)).filter((profile) => fs.existsSync(profile))
      const merged = path.join(work, `${pack}.all`)
      execFileSync(tool, ['--merge-profiles', ...profiles, '-o', merged])
      const printed = execFileSync(tool, [`--print-profile=${merged}`, ...FEATURES, path.join(work, 'whole.wasm')], { encoding: 'utf8', maxBuffer: 1 << 28 })
      const digests = new Set()
      for (const line of printed.split('\n')) {
        const used = line.match(/^\+ (\d+)$/)
        const of = used && module.names.get(Number(used[1]) + module.importedFunctions)
        if (of) digests.add(digestOf(of))
      }
      functions[pack] = [...digests].filter((digest) => !seen.has(digest)).sort()
      for (const digest of digests) seen.add(digest)
      runs[pack] = [...names].sort()
    }
    const reach = callGraph(tool, module, path.join(dir, `${name}_bg.wasm`), work)
    Object.assign(functions, withNext(module, reach, { functions, whole, all, near }))
    // The others too, so a later build tells which functions are new to the list.
    const sets = Object.fromEntries(['core', 'edit'].map((pack) => [pack, new Set(functions[pack])]))
    const { packs } = assign(module, { functions: sets, whole })
    const bytes = bytesOf(module, packs)
    functions.rare = [...new Set(packs.rare.map((index) => digestOf(module.names.get(index + module.importedFunctions))))].sort()
    const patterns = Object.fromEntries(Object.entries(all).map(([pack, { from, but }]) => [pack, { from: from.source, but: but?.source }]))
    const lines = (digests) => Array.from({ length: Math.ceil(digests.length / 12) }, (_, line) => digests.slice(line * 12, line * 12 + 12).join(' '))
    const note = 'Which functions of the engine go into the packs `core` and `edit`: what documents used and what that may reach next, as digests of their names, and whole modules; `rare` names the rest. A function of a later build that is not in it goes with what calls it, by `all` and `near`; `bytes` is what the first two came to. Made by kition-base tools/engine-packs.mjs record; do not edit.'
    fs.writeFileSync(list, `${JSON.stringify({ note, runs, reads, whole, all: patterns, near, bytes, functions: Object.fromEntries(Object.entries(functions).map(([pack, digests]) => [pack, lines(digests)])) }, null, 1)}\n`)
    return { functions: Object.fromEntries(Object.entries(functions).map(([pack, digests]) => [pack, digests.length])), skipped, refused }
  } finally {
    fs.rmSync(work, { recursive: true })
  }
}

/** One document's part of `record`, in a process of its own. */
async function run([module, script, pack, file, profile]) {
  const started = async (which) => {
    const sdk = await import(`${pathToFileURL(module).href}${which}`)
    return { sdk, wasm: sdk.initSync({ module: fs.readFileSync(module.replace(/\.js$/, '_bg.wasm')) }) }
  }
  const { sdk, wasm } = await started('')
  // An engine beside the recorded one, for what the work needs made and does not do itself.
  const another = async () => (await started('?another')).sdk
  const work = await import(pathToFileURL(script).href)
  const names = new Set()
  const failed = {}
  const ran = (name, error) => {
    if (error === undefined) names.add(name)
    else failed[name] = error instanceof Error ? error.message : String(error)
  }
  try {
    await work[pack](sdk, path.basename(file), new Uint8Array(fs.readFileSync(file)), ran, another)
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error
    return console.log(JSON.stringify({ names: [], refused: error instanceof Error ? error.message : String(error) }))
  }
  const room = 1 << 20
  // An address past 2 GB comes as a negative number.
  const at = wasm.__wbindgen_malloc(room, 8) >>> 0
  fs.writeFileSync(profile, Buffer.from(wasm.memory.buffer, at, wasm.__write_profile(at, room)))
  console.log(JSON.stringify({ names: [...names], failed }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'run') await run(rest)
  else {
    const options = { files: [] }
    for (let index = 0; index < rest.length; index++) {
      if (rest[index].startsWith('--')) options[rest[index].slice(2)] = rest[++index]
      else options.files.push(rest[index])
    }
    const asked = { dir: options.engine, module: options.module, list: options.list, work: options.work, files: options.files }
    if (!['split', 'record'].includes(command) || !asked.dir || !asked.module || !asked.list || (command === 'record' && (!asked.work || !asked.files.length))) {
      console.error('usage: engine-packs.mjs split --engine <dir> --module <name> --list <file>\n       engine-packs.mjs record --engine <dir> --module <name> --list <file> --work <script> <document>...')
      process.exit(2)
    }
    if (command === 'record') {
      const { functions, skipped, refused } = await record(asked)
      console.log(`engine-packs: ${JSON.stringify(functions)} functions listed in ${asked.list}`)
      for (const { pack, file, why } of skipped) console.warn(`engine-packs: ${pack} without ${file}: ${why}`)
      for (const { pack, run, why } of refused) console.warn(`engine-packs: ${pack} without ${run}, refused on every document: ${why}`)
    } else {
      const { known, added, functions, sizes } = await split(asked)
      const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`
      console.log(`engine-packs: ${Object.keys(functions).map((pack) => `${pack} ${functions[pack]} functions, ${mb(sizes[pack])}`).join('; ')}`)
      console.log(`engine-packs: ${(known * 100).toFixed(1)}% of the listed functions are in this engine, and ${added} the list does not know`)
      if (known < 0.95) console.warn(`engine-packs: ${asked.list} is out of date: a page now waits for a later pack more often. Make it again with "record".`)
    }
  }
}
