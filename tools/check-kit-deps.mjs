#!/usr/bin/env node
// Checks the layers under a kit (docs/architecture/README.md, invariant 8): of Kition's own code a kit
// takes kition-base and nothing else. No other kit: a type two kits need is defined in kition-base, and
// a kit in another kit's build ties their releases together. Not kition-sdk either: the SDK is built on
// the base for the applications that show kits, so a kit that takes it would wait for its own user.
// kition-base takes neither. The SDK, the repository that holds the package `@kition/sdk`, is above the
// base and uses it freely; it takes no kit.
//
//   node tools/check-kit-deps.mjs [--repo <dir>]...     default: this repository
//
// Reads every tracked manifest and lock of the repository:
//   Cargo.toml       the dependency tables (normal, dev, build, of a target, of the workspace),
//                    [patch] and [replace]: a dependency's name, `package`, `git` and `path`
//   Cargo.lock       every resolved package's name and source, so what comes in transitively too
//   package.json     the dependency fields and the overrides: names, npm aliases, git and local specs
//   pnpm-lock.yaml   the packages' keys and the local and git specs
// and refuses in them another kit, and anything of Kition's organizations that is not on the list of
// what is below a kit (BELOW): a new crate or package of the SDK is refused without being named here.
//
// A kit can also reach the SDK past its manifests: a script that runs a tool of the checkout beside it,
// a test that imports the installed package. So the kit's other tracked text files are searched for
// `@kition/sdk`, `KITION_SDK…`, `../kition-sdk`, a quoted "kition-sdk" and a GitHub address of it.
// Markdown is not (a README may point a reader to the SDK), nor is a sentence that only names it.
//
// The kits are published-kits.json's. The repository's own kit is its kit.json's id, published or not
// yet; one without a kit.json (kition-base) may use no kit at all.
//
// Exits 1 naming each file, dependency and what it is of; 2 when a folder has no Cargo.toml or a
// manifest cannot be read. Needs Node and git only (no install): a kit's quality gate, Kition's
// kit-ci.sh and the kit CI run it, the last from a full checkout of the kit.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { PUBLISHED_KITS } from './published-kits.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FILES = new Set(['Cargo.toml', 'Cargo.lock', 'package.json', 'pnpm-lock.yaml'])
const SKIPPED = new Set(['node_modules', 'target', '.git'])
const DEPENDENCY_TABLES = new Set(['dependencies', 'dev-dependencies', 'build-dependencies'])
const NPM_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions']

// ---------------------------------------------------------------------------------------------
// What of Kition a name or a location belongs to
// ---------------------------------------------------------------------------------------------

const KIT = `(${PUBLISHED_KITS.join('|')})`
const CRATE = new RegExp(`^kition-${KIT}(?:-|$)`)
const PACKAGE = new RegExp(`^(?:@kition/|kition-)${KIT}(?:-|$)`)
// A repository or a checkout: `/kition-film`, `/kition-film.git`, `../kition-film/crates/x`.
const LOCATION = new RegExp(`(?:^|[/:])kition-${KIT}(?=$|[/#?@]|\\.git)`)

// What of Kition is below a kit: the base, the design system (Tessera), and the fonts and recordings,
// as repositories and as npm packages. Everything else of the organizations is beside a kit or above it.
const BELOW = { repositories: ['kition-base', 'kition-tessera', 'kition-resources'], packages: /^@kition\/(?:base|tessera|resource-[a-z0-9-]+)$/ }
const REPOSITORY = /(?:github\.com[/:])(KitionAI|KitionPkg)\/([A-Za-z0-9._-]+?)(?=\.git\b|[/#?@]|$)/i
const SDK = /(?:^|[/:])kition-sdk(?=$|[/#?@]|\.git)/

/** A kit, among what `crateOf`, `packageOf` and `locationOf` name. */
const IS_KIT = new RegExp(`^kition-${KIT}$`)

const kitName = (kit) => kit && `kition-${kit}`
const crateOf = (name) => kitName(CRATE.exec(name.replaceAll('_', '-'))?.[1]) ?? (/^kition[-_]sdk(?:[-_]|$)/.test(name) ? 'kition-sdk' : undefined)
const packageOf = (name) => kitName(PACKAGE.exec(name)?.[1]) ?? (/^@kition\//.test(name) && !BELOW.packages.test(name) ? name : undefined)
/** The repository of a git address or a path into a checkout, when it is one a kit may not take. */
function locationOf(text) {
  const kit = kitName(LOCATION.exec(text)?.[1])
  if (kit) return kit
  if (SDK.test(text)) return 'kition-sdk'
  const repository = REPOSITORY.exec(text)?.[2]
  return repository && !BELOW.repositories.includes(repository) ? repository : undefined
}

// ---------------------------------------------------------------------------------------------
// TOML, as Cargo manifests and locks use it
// ---------------------------------------------------------------------------------------------

/** Tables, arrays and strings; any other value (number, boolean, date) is its text. */
export function parseToml(text) {
  let at = 0
  const fail = (what) => {
    throw new Error(`line ${text.slice(0, at).split('\n').length}: ${what}`)
  }
  const skip = (newlines) => {
    for (;;) {
      if (text[at] === ' ' || text[at] === '\t' || (newlines && (text[at] === '\n' || text[at] === '\r'))) at++
      else if (text[at] === '#') while (at < text.length && text[at] !== '\n') at++
      else return
    }
  }
  const escapes = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }
  const string = () => {
    const quote = text[at]
    const long = text.startsWith(quote.repeat(3), at)
    const end = long ? quote.repeat(3) : quote
    at += end.length
    if (long) at += /^\r?\n/.exec(text.slice(at, at + 2))?.[0].length ?? 0
    let out = ''
    while (!text.startsWith(end, at)) {
      if (at >= text.length || (!long && text[at] === '\n')) fail('unterminated string')
      if (quote === '"' && text[at] === '\\') {
        const code = /^\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2}))/.exec(text.slice(at, at + 10))
        const folded = long && /^\\[ \t]*\r?\n\s*/.exec(text.slice(at))
        if (code) {
          out += String.fromCodePoint(parseInt(code[1] ?? code[2] ?? code[3], 16))
          at += code[0].length
        } else if (folded) at += folded[0].length
        else {
          out += escapes[text[at + 1]] ?? fail('unknown escape')
          at += 2
        }
      } else out += text[at++]
    }
    at += end.length
    // Up to two more quotes belong to a long string's text.
    while (long && text[at] === quote) out += text[at++]
    return out
  }
  const key = () => {
    const parts = []
    for (;;) {
      skip(false)
      if (text[at] === '"' || text[at] === "'") parts.push(string())
      else {
        const bare = /^[A-Za-z0-9_-]+/.exec(text.slice(at, at + 200))?.[0] ?? fail('expected a key')
        parts.push(bare)
        at += bare.length
      }
      skip(false)
      if (text[at] !== '.') return parts
      at++
    }
  }
  const table = () => Object.create(null)
  /** The table at `parts` under `from`; the last of an array of tables stands for it. */
  const enter = (from, parts) => {
    let here = from
    for (const part of parts) {
      here[part] ??= table()
      here = Array.isArray(here[part]) ? here[part].at(-1) : here[part]
      if (typeof here !== 'object' || here === null) fail(`${part} is not a table`)
    }
    return here
  }
  const pair = (into) => {
    const parts = key()
    if (text[at++] !== '=') fail('expected =')
    skip(false)
    enter(into, parts.slice(0, -1))[parts.at(-1)] = value()
  }
  const value = () => {
    const c = text[at]
    if (c === '"' || c === "'") return string()
    if (c === '[' || c === '{') {
      const close = c === '[' ? ']' : '}'
      const out = c === '[' ? [] : table()
      at++
      for (;;) {
        skip(true)
        if (text[at] === close) break
        if (at >= text.length) fail(`expected ${close}`)
        if (c === '[') out.push(value())
        else pair(out)
        skip(true)
        if (text[at] === ',') at++
        else if (text[at] !== close) fail(`expected , or ${close}`)
      }
      at++
      return out
    }
    const bare = /^[^\s,\]}#]+/.exec(text.slice(at, at + 200))?.[0] ?? fail('expected a value')
    at += bare.length
    return bare
  }

  const top = table()
  let current = top
  for (;;) {
    skip(true)
    if (at >= text.length) return top
    if (text[at] === '[') {
      const list = text[at + 1] === '['
      at += list ? 2 : 1
      const parts = key()
      if (!text.startsWith(list ? ']]' : ']', at)) fail('expected ]')
      at += list ? 2 : 1
      if (list) {
        const parent = enter(top, parts.slice(0, -1))
        current = table()
        ;(parent[parts.at(-1)] ??= []).push(current)
      } else current = enter(top, parts)
    } else pair(current)
    skip(false)
    if (at < text.length && text[at] !== '\n' && text[at] !== '\r') fail('expected the end of the line')
  }
}

// ---------------------------------------------------------------------------------------------
// The dependencies each kind of file names: `{ what, of }`, `of` undefined when a kit may take it
// ---------------------------------------------------------------------------------------------

const isTable = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

function* cargoTable(deps) {
  for (const [name, spec] of Object.entries(deps ?? {})) {
    const from = isTable(spec) ? [spec.git, spec.path].filter((s) => typeof s === 'string') : []
    const crate = (isTable(spec) && typeof spec.package === 'string' && spec.package) || name
    // A name in [replace] is `crate:version`.
    const of = crateOf(crate) ?? from.map(locationOf).find(Boolean)
    yield { what: [name, crate !== name && `package ${crate}`, ...from].filter(Boolean).join(', '), of }
  }
}

function* cargoManifest(manifest) {
  const scopes = [manifest, manifest.workspace, ...Object.values(manifest.target ?? {})].filter(isTable)
  for (const scope of scopes) {
    for (const [name, deps] of Object.entries(scope)) if (DEPENDENCY_TABLES.has(name.replaceAll('_', '-'))) yield* cargoTable(deps)
  }
  yield* cargoTable(manifest.replace)
  for (const [source, deps] of Object.entries(manifest.patch ?? {})) {
    yield { what: `patch of ${source}`, of: locationOf(source) }
    yield* cargoTable(deps)
  }
}

function* cargoLock(lock) {
  for (const { name, source } of lock.package ?? []) {
    yield { what: source ? `${name}, ${source}` : name, of: crateOf(name) ?? (source && locationOf(source)) }
  }
}

function* npmTable(deps) {
  for (const [name, spec] of Object.entries(deps ?? {})) {
    // An override may be nested: `{ "a": { "b": "1" } }`; its key may be `a>b` or `a@1`.
    const names = name.split('>').map((n) => n.replace(/(?<=.)@.*$/, ''))
    const of = names.map(packageOf).find(Boolean)
    if (isTable(spec)) {
      if (of) yield { what: name, of }
      yield* npmTable(spec)
      continue
    }
    const alias = /^npm:(@?[^@]+)/.exec(spec)?.[1]
    yield { what: `${name}, ${spec}`, of: of ?? (alias && packageOf(alias)) ?? locationOf(spec) }
  }
}

function* npmManifest(manifest) {
  for (const scope of [manifest, manifest.pnpm]) for (const field of NPM_FIELDS) if (scope?.[field]) yield* npmTable(scope[field])
}

/** A pnpm lock's keys and local or git specs, by line: its keys are one a line, and the check needs no more of its YAML. */
function* pnpmLock(text) {
  for (const line of text.split('\n')) {
    const [, whole, key] = /^\s+'?((@?[A-Za-z0-9_./-]+)(?:@[^:]*)?)'?:/.exec(line) ?? []
    const from = /(?:link:|file:|https?:|git\+|git@|github:)\S+/.exec(line)?.[0]
    if (key && packageOf(key)) yield { what: whole.replace(/'$/, ''), of: packageOf(key) }
    else if (from && locationOf(from)) yield { what: from, of: locationOf(from) }
  }
}

const READERS = {
  'Cargo.toml': (text) => cargoManifest(parseToml(text)),
  'Cargo.lock': (text) => cargoLock(parseToml(text)),
  'package.json': (text) => npmManifest(JSON.parse(text)),
  'pnpm-lock.yaml': pnpmLock,
}

// ---------------------------------------------------------------------------------------------
// A repository
// ---------------------------------------------------------------------------------------------

/** The files of the repository: the tracked ones that are there, or, outside git, those on disk. */
function filesOf(dir) {
  if (fs.existsSync(path.join(dir, '.git'))) {
    const git = process.env.GIT || 'git'
    const tracked = execFileSync(git, ['-C', dir, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    // A sparse checkout, and a file removed but not staged, list more than there is to read.
    return tracked.split('\0').filter((file) => file && fs.existsSync(path.join(dir, file)))
  }
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((file) => !file.split('/').some((part) => SKIPPED.has(part)))
}

/** The `name` of a package.json; a file that cannot be read is reported when its dependencies are. */
function nameOf(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).name
  } catch {
    return undefined
  }
}

/** How a file that is no manifest reaches the SDK: the installed package, or a checkout beside the kit. */
const REACHES_SDK = /@kition\/sdk\b|\bKITION_SDK\w*|\.\.\/kition-sdk\b|(["'])kition-sdk\1|github\.com[/:]KitionAI\/kition-sdk\b/
/** Text a kit's build, tests and tools are written in; the rest is documents, pictures and prose. */
const TEXT = /(?:^|\/)(?:Makefile|Dockerfile|\.[a-z]*rc)$|\.(?:rs|toml|c|cc|h|js|mjs|cjs|jsx|ts|mts|cts|tsx|css|html|json|ya?ml|sh|bash|py|ps1)$/

function* sdkUses(dir, files) {
  for (const file of files) {
    if (!TEXT.test(file) || FILES.has(path.posix.basename(file))) continue
    const text = fs.readFileSync(path.join(dir, file), 'utf8')
    if (!REACHES_SDK.test(text)) continue
    for (const [index, line] of text.split('\n').entries()) {
      const what = REACHES_SDK.exec(line)?.[0]
      if (what) yield { file: `${file}:${index + 1}`, what, of: 'kition-sdk' }
    }
  }
}

/** `{ kit, sdk, files, findings: [{ file, what, of }] }`: `kit` the repository's own (or null), `sdk` whether it is the SDK's, `files` the manifests read. */
export function checkRepository(dir) {
  const manifest = path.join(dir, 'kit.json')
  const id = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')).id : null
  const own = id === null ? null : /^kit\.([a-z]+)$/.exec(id)?.[1]
  if (own === undefined) throw new Error(`${manifest}: ${JSON.stringify(id)} is no kit's id`)
  const all = filesOf(dir).sort()
  const files = all.filter((file) => FILES.has(path.posix.basename(file)))
  if (!files.includes('Cargo.toml')) throw new Error(`${dir}: no Cargo.toml at its root`)
  const mine = own && new RegExp(`^(?:kition-|@kition/)${own}(?:-|$)`)
  // The repository's own packages (kition-base's are named @kition/kdm, @kition/kit-editor, ...).
  const packages = new Set(files.filter((file) => path.posix.basename(file) === 'package.json').map((file) => nameOf(path.join(dir, file))))
  const sdk = own === null && packages.has('@kition/sdk')
  const findings = []
  for (const file of files) {
    try {
      const seen = new Set()
      for (const { what, of } of READERS[path.posix.basename(file)](fs.readFileSync(path.join(dir, file), 'utf8'))) {
        if (!of || mine?.test(of) || packages.has(of) || (sdk && !IS_KIT.test(of)) || seen.has(what)) continue
        seen.add(what)
        findings.push({ file, what, of })
      }
    } catch (error) {
      throw new Error(`${path.join(dir, file)}: ${error.message}`)
    }
  }
  if (own) findings.push(...sdkUses(dir, all))
  return { kit: own, sdk, files: files.length, findings }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { repo: { type: 'string', multiple: true } } })
  let failed = 0
  for (const repo of values.repo ?? [root]) {
    try {
      const { kit, sdk, files, findings } = checkRepository(path.resolve(repo))
      const who = kit ? `the ${kit} kit` : sdk ? 'the SDK' : 'a repository that is no kit'
      for (const f of findings) console.error(`FAIL ${path.join(repo, f.file)}: ${f.what} is of ${f.of}`)
      if (findings.length) {
        if (sdk) console.error(`${repo}: the SDK is built on kition-base and takes no kit. Move what it needs into kition-base (docs/architecture/README.md, invariant 8).`)
        else console.error(`${repo}: ${who} may take of Kition only what is below it: kition-base, Tessera, the resources. Move what it needs into kition-base (docs/architecture/README.md, invariant 8).`)
        failed = Math.max(failed, 1)
      } else console.log(`PASS ${repo}: ${who} takes ${sdk ? 'no kit' : 'nothing of Kition above kition-base'} (${files} manifests and locks)`)
    } catch (error) {
      console.error(`FAIL ${error.message}`)
      failed = 2
    }
  }
  process.exitCode = failed
}
