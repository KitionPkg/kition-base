// tools/check-kit-deps.mjs: a kit takes of Kition only what is below it: no other kit, and not the SDK; kition-base
// takes neither (map invariant 8).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { checkRepository, parseToml } from './check-kit-deps.mjs'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const tool = path.join(root, 'tools/check-kit-deps.mjs')
const BASE = 'https://github.com/KitionPkg/kition-base'
const REV = 'a'.repeat(40)

const made = []
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

/** A repository on disk: the Motion kit (or, with `kit: null`, one that is no kit) and `files`. */
function repository(files, kit = 'motion') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-deps-'))
  made.push(dir)
  const all = {
    ...(kit ? { 'kit.json': JSON.stringify({ id: `kit.${kit}` }) } : {}),
    'Cargo.toml': `[workspace]\nmembers = ["crates/*"]\n\n[workspace.dependencies]\nkition-kit = { git = "${BASE}", rev = "${REV}" }\n`,
    ...files,
  }
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  return dir
}
const crate = (deps) => `[package]\nname = "kition-motion-interchange"\n\n${deps}\n`
const findings = (files, kit) => checkRepository(repository(files, kit)).findings

describe('check-kit-deps', () => {
  it('passes a kit that depends on kition-base, on its own crates and on other packages', () => {
    const files = {
      'crates/interchange/Cargo.toml': crate(
        '[dependencies]\nkition-motion-project = { path = "../project" }\nkition-kit = { workspace = true }\nserde = "1"\nkition-document-store = "1"',
      ),
      'Cargo.lock': `version = 4\n\n[[package]]\nname = "kition-motion-project"\nversion = "0.2.7"\n\n[[package]]\nname = "kition-kit"\nversion = "0.2.11"\nsource = "git+${BASE}?rev=${REV}#${REV}"\n`,
      'web/package.json': JSON.stringify({ name: 'kition-motion-ui', dependencies: { '@kition/base': '0.2.11', '@kition/tessera': '0.2.6', '@kition/resource-fonts-core': '0.1.0' } }),
      'web/pnpm-lock.yaml': "importers:\n\n  .:\n    dependencies:\n      '@kition/base':\n        specifier: 0.2.11\n\npackages:\n\n  '@kition/base@0.2.11':\n",
    }
    expect(findings(files)).toEqual([])
  })

  it('fails a kit whose workspace takes a crate of another kit from git', () => {
    const found = findings({
      'Cargo.toml': `[workspace.dependencies]\nkition-film-project = { git = "https://github.com/KitionAI/kition-film", rev = "${REV}" }\n`,
    })
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ file: 'Cargo.toml', of: 'kition-film' })
    expect(found[0].what).toContain('kition-film-project')
  })

  it.each([
    ['dev-dependencies', '[dev-dependencies]\nkition-film-geom = "1"'],
    ['build-dependencies', '[build-dependencies]\nkition-film-geom = "1"'],
    ['a target table', `[target.'cfg(target_os = "macos")'.dependencies]\nkition-film-geom = "1"`],
    ['a table of its own', '[dependencies.kition-film-geom]\nversion = "1"'],
    ['a renamed package', '[dependencies]\ngeom = { version = "1", package = "kition-film-geom" }'],
    ['a dotted key', '[dependencies]\ngeom.git = "ssh://git@github.com/KitionAI/kition-film.git"'],
    ['an unrelated name from its repository', '[dependencies]\ngeom = { git = "https://github.com/KitionAI/kition-film.git" }'],
    ['a path into its checkout', '[dependencies]\ngeom = { path = "../../../kition-film/crates/support/geom" }'],
    ['an inline table over several lines', '[dependencies]\ngeom = { version = "1", features = [\n  "a", # one\n  "b",\n], package = "kition-film-geom" }'],
    ['a patch', '[patch.crates-io]\ngeom = { git = "https://github.com/KitionAI/kition-film" }'],
  ])('fails on another kit in %s', (_, deps) => {
    const found = findings({ 'crates/interchange/Cargo.toml': crate(deps) })
    expect(found.map((f) => [f.file, f.of])).toEqual([['crates/interchange/Cargo.toml', 'kition-film']])
  })

  it('fails on a crate of another kit that only the lock names', () => {
    const lock = `[[package]]\nname = "kition-film-cfb"\nversion = "0.2.6"\nsource = "git+https://github.com/KitionAI/kition-film?rev=${REV}#${REV}"\n`
    expect(findings({ 'Cargo.lock': lock }).map((f) => [f.file, f.of])).toEqual([['Cargo.lock', 'kition-film']])
  })

  it.each([
    ['a dependency', { dependencies: { '@kition/film': '0.2.6' } }],
    ['a platform package', { optionalDependencies: { '@kition/film-darwin-arm64': '0.2.6' } }],
    ['an npm alias', { devDependencies: { timeline: 'npm:@kition/film@0.2.6' } }],
    ['a linked checkout', { dependencies: { timeline: 'link:../../kition-film/web' } }],
    ['an override', { pnpm: { overrides: { '@kition/film': '0.2.6' } } }],
  ])('fails on another kit in package.json: %s', (_, manifest) => {
    const found = findings({ 'web/package.json': JSON.stringify({ name: 'kition-motion-ui', ...manifest }) })
    expect(found.map((f) => [f.file, f.of])).toEqual([['web/package.json', 'kition-film']])
  })

  it('fails on a kit package that only the pnpm lock names', () => {
    const lock = "packages:\n\n  '@kition/film@0.2.6':\n    resolution: {integrity: sha512-x}\n\nsnapshots:\n\n  '@kition/film@0.2.6': {}\n"
    expect(findings({ 'web/pnpm-lock.yaml': lock }).map((f) => [f.file, f.of])).toEqual([['web/pnpm-lock.yaml', 'kition-film']])
  })

  it.each([
    ['its crate from git', { 'Cargo.toml': `[workspace.dependencies]\nkition-kit = { git = "https://github.com/KitionAI/kition-sdk", rev = "${REV}" }\n` }, 'Cargo.toml', 'kition-sdk'],
    ['its checkout by path', { 'crates/x/Cargo.toml': crate('[dev-dependencies]\nkition-cli = { path = "../../../kition-sdk/crates/kition-cli" }') }, 'crates/x/Cargo.toml', 'kition-sdk'],
    ['its crate through the lock alone', { 'Cargo.lock': `[[package]]\nname = "kition-kit"\nversion = "0.2.6"\nsource = "git+https://github.com/KitionAI/kition-sdk?rev=${REV}#${REV}"\n` }, 'Cargo.lock', 'kition-sdk'],
    ['its npm package, for tests alone', { 'web/package.json': JSON.stringify({ name: 'kition-motion-ui', devDependencies: { '@kition/sdk': '0.2.11' } }) }, 'web/package.json', '@kition/sdk'],
    ['its npm package under another name', { 'web/package.json': JSON.stringify({ name: 'kition-motion-ui', dependencies: { viewer: 'npm:@kition/sdk@0.2.11' } }) }, 'web/package.json', '@kition/sdk'],
    ['its npm package through the lock alone', { 'web/pnpm-lock.yaml': "packages:\n\n  '@kition/sdk@0.2.11':\n    resolution: {integrity: sha512-x}\n" }, 'web/pnpm-lock.yaml', '@kition/sdk'],
    ['another repository of the organization', { 'Cargo.toml': `[workspace.dependencies]\nx = { git = "https://github.com/KitionAI/kition-console.git", rev = "${REV}" }\n` }, 'Cargo.toml', 'kition-console'],
    ['the command line', { 'package.json': JSON.stringify({ name: 'kition-motion', devDependencies: { '@kition/cli': '0.2.11' } }) }, 'package.json', '@kition/cli'],
  ])('fails a kit that takes the SDK or what is built on it: %s', (_, files, file, of) => {
    expect(findings(files).map((f) => [f.file, f.of])).toEqual([[file, of]])
  })

  it.each([
    ['a test that imports the installed package', 'web/tests/viewer.mjs', "await import('/node_modules/@kition/sdk/dist/standalone/index.js')"],
    ['a tool run from the checkout beside the kit', 'tools/run.sh', 'node ../kition-sdk/tools/eval-cases.mjs'],
    ['a path joined from its parts', 'tools/xtask/src/main.rs', 'let sdk = root.join("..").join("kition-sdk");'],
    ['a variable that names its checkout', 'tools/xtask/src/main.rs', 'std::env::var_os("KITION_SDK_DIR")'],
    ['a workflow that checks it out', '.github/workflows/x.yml', '  - run: git clone https://github.com/KitionAI/kition-sdk'],
    ['the schema of its manifest', 'web/schema.json', '{ "$schema": "https://github.com/KitionAI/kition-sdk/schemas/kit.schema.json" }'],
  ])('fails a kit that reaches the SDK past its manifests: %s', (_, file, text) => {
    expect(findings({ [file]: `\n${text}\n` })).toMatchObject([{ file: `${file}:2`, of: 'kition-sdk' }])
  })

  it('lets a document point a reader to the SDK, and a comment name it', () => {
    const files = {
      'README.md': 'Show it with [`@kition/sdk`](https://github.com/KitionAI/kition-sdk).\n',
      'bindings/wasm/src/lib.rs': "// What `kition-sdk`'s viewer shows is this kit's own page.\n",
    }
    expect(findings(files)).toEqual([])
  })

  it('takes the crates of the design system, which is below the kits', () => {
    expect(findings({ 'crates/x/Cargo.toml': crate(`[dependencies]\nkition-tessera-icons = { git = "https://github.com/KitionAI/kition-tessera", rev = "${REV}" }`) })).toEqual([])
  })

  it('lets a repository use the packages it holds, and kition-base not the SDK', () => {
    const own = { 'packages/kdm/package.json': JSON.stringify({ name: '@kition/kdm' }), 'packages/kit-editor/package.json': JSON.stringify({ name: '@kition/kit-editor', dependencies: { '@kition/kdm': 'workspace:*' } }) }
    expect(findings(own, null)).toEqual([])
    expect(findings({ 'package.json': JSON.stringify({ name: 'kition-base', devDependencies: { '@kition/sdk': '0.2.11' } }) }, null).map((f) => f.of)).toEqual(['@kition/sdk'])
  })

  it('lets the SDK build on the base and on its own packages, and refuses it a kit', () => {
    const sdk = {
      'packages/sdk/package.json': JSON.stringify({ name: '@kition/sdk', dependencies: { '@kition/kdm': 'workspace:*', '@kition/kit-host': 'workspace:*' } }),
      'pnpm-lock.yaml': "packages:\n\n  '@kition/kit-ui-protocol@0.2.11':\n",
    }
    expect(findings(sdk, null)).toEqual([])
    const taken = { 'packages/x/package.json': JSON.stringify({ name: '@kition/x', dependencies: { '@kition/film': '0.2.11' } }), 'crates/x/Cargo.toml': '[dependencies]\nkition-motion-project = "1"\n' }
    expect(findings({ ...sdk, ...taken }, null).map((f) => f.of)).toEqual(['kition-motion', 'kition-film'])
    // Holding a package of that name does not let a kit past the rule.
    expect(findings(sdk).map((f) => f.of)).toContain('@kition/kdm')
  })

  it('does not read a comment or a string of another table as a dependency', () => {
    const text = '[package]\nname = "x"\ndescription = "not kition-film" # kition-film = "1"\n\n[package.metadata]\nkition-film = "1"\n'
    expect(findings({ 'crates/x/Cargo.toml': text })).toEqual([])
  })

  it('lets no kit into a repository that is no kit (kition-base)', () => {
    const files = { 'crates/x/Cargo.toml': '[dependencies]\nkition-motion-project = "1"\n' }
    expect(findings(files, null).map((f) => f.of)).toEqual(['kition-motion'])
  })

  it('checks a kit that is not published yet, and refuses an id that is no kit\'s', () => {
    expect(findings({ 'crates/x/Cargo.toml': '[dependencies]\nkition-newkit-model = "1"\n' }, 'newkit')).toEqual([])
    expect(findings({ 'crates/x/Cargo.toml': '[dependencies]\nkition-film-geom = "1"\n' }, 'newkit').map((f) => f.of)).toEqual(['kition-film'])
    expect(() => findings({}, 'New Kit')).toThrow(/no kit's id/)
  })

  it('refuses a folder without a manifest, and a manifest it cannot read, instead of passing them', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-deps-'))
    made.push(empty)
    expect(() => checkRepository(empty)).toThrow(/no Cargo.toml/)
    expect(() => findings({ 'crates/x/Cargo.toml': '[dependencies]\nserde = {' })).toThrow(/crates\/x\/Cargo.toml/)
  })

  it('exits 1 naming the file and the kit, and 0 when there is nothing to report', () => {
    const run = (dir) => {
      try {
        return { code: 0, out: execFileSync('node', [tool, '--repo', dir], { encoding: 'utf8', stdio: 'pipe' }) }
      } catch (e) {
        return { code: e.status, out: e.stdout + e.stderr }
      }
    }
    expect(run(repository({}))).toMatchObject({ code: 0 })
    const bad = run(repository({ 'crates/x/Cargo.toml': '[dependencies]\nkition-film-geom = "1"\n' }))
    expect(bad.code).toBe(1)
    expect(bad.out).toContain('crates/x/Cargo.toml')
    expect(bad.out).toContain('kition-film')
  })
})

describe('parseToml', () => {
  it('reads the forms Cargo manifests use', () => {
    const text = [
      'a = "x\\"y" # comment',
      "b = 'c:\\d'",
      'n = 1_000',
      'list = [1, "two", { k = true }, ]',
      '[t.u."v.w"]',
      'x.y = "z"',
      'm = """',
      'line # not a comment',
      '"""',
      '[[p]]',
      'name = "one"',
      '[[p]]',
      'name = "two"',
      '[p.sub]',
      'k = false',
    ].join('\r\n')
    expect(parseToml(text)).toEqual({
      a: 'x"y',
      b: 'c:\\d',
      n: '1_000',
      list: ['1', 'two', { k: 'true' }],
      t: { u: { 'v.w': { x: { y: 'z' }, m: 'line # not a comment\r\n' } } },
      p: [{ name: 'one' }, { name: 'two', sub: { k: 'false' } }],
    })
  })
})
