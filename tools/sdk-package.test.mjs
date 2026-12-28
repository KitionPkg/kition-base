// @kition/base: the mapping from the library packages to its subpaths (merged-package.json, tools/sdk-package.mjs)
// and its package.json. kition-sdk tests @kition/sdk, built by the same tools, the same way.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MERGED, PARTS, TESSERA, editorWorkerProblems, isTessera, manifestOf, mapping, oldNamesIn, renameOldNames, repositoryRoot, sdkBin, sdkExports, sdkSideEffects, sdkSpecifier, subpaths } from './sdk-package.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
const base = read('packages/base/package.json')


describe('@kition/base: one package for the library packages', () => {
  it('maps each library package to one subpath, and mirrors every export they have', () => {
    expect(PARTS.map((part) => part.name).sort()).toEqual(['@kition/kdm', '@kition/kit-dev-host', '@kition/kit-editor', '@kition/kit-host', '@kition/kit-ui-protocol'])
    // Every library package of the repository is in it.
    expect(PARTS.map((part) => part.dir).sort()).toEqual(fs.readdirSync(path.join(root, 'packages')).filter((dir) => dir !== 'base').sort())
    for (const part of PARTS) expect(manifestOf(part).name).toBe(part.name)
    const list = subpaths()
    for (const part of PARTS) {
      const manifest = manifestOf(part)
      const keys = Object.keys(manifest.publishConfig.exports)
      expect(list.filter((entry) => entry.part === part && !entry.sdkOnly).map(({ from }) => from)).toEqual(keys.map((key) => `${part.name}${key === '.' ? '' : key.slice(1)}`))
      expect(manifest.bin, part.name).toBeUndefined()
    }
    const keys = list.map(({ key }) => key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).not.toContain('.')
  })

  it('names each old specifier as a subpath of @kition/base, and a library of kition-sdk as @kition/sdk has it', () => {
    expect(sdkSpecifier('@kition/kit-editor/styles.css')).toBe('@kition/base/editor/styles.css')
    expect(sdkSpecifier('@kition/kit-ui-protocol')).toBe('@kition/base/protocol')
    expect(sdkSpecifier('@kition/kit-dev-host/check-ui-ids')).toBe('@kition/base/dev-host/check-ui-ids')
    expect(sdkSpecifier('@kition/kdm')).toBe('@kition/base/kdm')
    expect(sdkSpecifier('@kition/kit-host')).toBe('@kition/base/host')
    expect(sdkSpecifier('@kition/embed')).toBe('@kition/sdk/embed')
    expect(sdkSpecifier('@kition/embed-server/callbacks')).toBe('@kition/sdk/embed/server/callbacks')
    expect(sdkSpecifier('@kition/script/kits/note')).toBe('@kition/sdk/script/kits/note')
    for (const other of ['@kition/base/editor', '@kition/sdk/embed', '@kition/cli', '@kition/gateway-page', '@kition/tessera/ui', '@kition/note', '@kition/embedded', 'react']) expect(sdkSpecifier(other)).toBeNull()
  })

  it('is of the repository a tool runs in, and of this one in a kit, which has no mapping', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kition-repository-')))
    try {
      fs.mkdirSync(path.join(dir, 'web'))
      expect(repositoryRoot(path.join(dir, 'web'))).toBe(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
      fs.writeFileSync(path.join(dir, 'merged-package.json'), '{}')
      expect(repositoryRoot(path.join(dir, 'web'))).toBe(dir)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('has package.json as the mapping writes it: exports with no root module, no bin, and sideEffects', () => {
    expect(base.name).toBe(MERGED.name)
    expect(base.exports).toEqual(sdkExports())
    expect(sdkBin()).toEqual({})
    expect(base.bin).toBeUndefined()
    expect(base.sideEffects).toEqual(sdkSideEffects())
    expect(base.sideEffects).toEqual(['*.css'])
    expect(base.main).toBeUndefined()
    expect(base.types).toBeUndefined()
    expect(base.exports['./editor']).toEqual({ types: './dist/types/kit-editor/src/index.d.ts', import: './dist/lib/kit-editor/index.js' })
    expect(base.exports['./editor/styles.css']).toBe('./dist/lib/kit-editor/styles.css')
    expect(base.exports['./kdm']).toEqual({ types: './dist/types/kdm/src/index.d.ts', import: './dist/lib/kdm/index.js' })
    expect(JSON.stringify(base.exports)).not.toContain('/dist/standalone/')
    expect(spawnSync(process.execPath, [path.join(root, 'tools/sdk-package.mjs'), '--check'], { cwd: root, encoding: 'utf8' }).status).toBe(0)
  })

  it('depends on no package: React and @kition/tessera optional peers', () => {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) expect(base[field], field).toBeUndefined()
    expect(Object.keys(base.peerDependencies).sort()).toEqual([TESSERA, 'react', 'react-dom'])
    for (const name of Object.keys(base.peerDependencies)) expect(base.peerDependenciesMeta[name], name).toEqual({ optional: true })
    // The editor's Tessera is the package's one peer, at the same range.
    const editor = read('packages/kit-editor/package.json')
    expect(Object.keys(editor.dependencies).filter((name) => name.startsWith('@kition/tessera'))).toEqual([TESSERA])
    expect(base.peerDependencies[TESSERA]).toBe(editor.dependencies[TESSERA])
    for (const name of ['react', 'react-dom']) expect(base.peerDependencies[name]).toBe(editor.peerDependencies[name])
  })

  it("holds, in a repository that includes another's package, that one's libraries beside its own", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merged-package-'))
    const write = (file, value) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), JSON.stringify(value))
    }
    write('base/merged-package.json', { name: '@kition/base', dir: 'base', parts: [{ name: '@kition/kdm', dir: 'kdm', subpath: 'kdm', group: 'lib' }], elsewhere: { '@kition/embed': '@kition/sdk/embed' } })
    write('merged-package.json', { name: '@kition/sdk', dir: 'sdk', includes: 'base', parts: [{ name: '@kition/embed', dir: 'embed', subpath: 'embed', group: 'standalone' }] })
    const merged = mapping(dir)
    expect(merged.parts.map(({ name, folder }) => [name, path.relative(dir, folder)])).toEqual([['@kition/embed', path.join('packages', 'embed')], ['@kition/kdm', path.join('base', 'packages', 'kdm')]])
    expect(sdkSpecifier('@kition/kdm', merged)).toBe('@kition/sdk/kdm')
    expect(sdkSpecifier('@kition/embed', merged)).toBe('@kition/sdk/embed')
    fs.rmSync(dir, { recursive: true })
  })

  it('leaves Tessera, the one package @kition/tessera and its subpaths, to the consumer', () => {
    expect(TESSERA).toBe('@kition/tessera')
    for (const tessera of ['@kition/tessera', '@kition/tessera/ui', '@kition/tessera/ui/styles.css', '@kition/tessera/icons/react']) expect(isTessera(tessera), tessera).toBe(true)
    for (const other of ['@kition/kit-editor', '@kition/tesserae', '@kition/tesserax/ui', 'react']) expect(isTessera(other), other).toBe(false)
  })

  it('renames the old package names in what it ships (comments, messages, declarations) by the same mapping', () => {
    expect(renameOldNames("//   import { runModeSmoke } from '@kition/kit-dev-host/mode-smoke'")).toBe("//   import { runModeSmoke } from '@kition/base/dev-host/mode-smoke'")
    expect(renameOldNames('throw new Error("@kition/embed is not installed next to @kition/embed-server: install it")')).toBe('throw new Error("@kition/sdk/embed is not installed next to @kition/sdk/embed/server: install it")')
    expect(renameOldNames(" * Import `@kition/kit-editor/styles.css` once; Tessera (`@kition/tessera/ui`), `@kition/script/kits/<kit>`, @kition/kdm's changesSince")).toBe(" * Import `@kition/base/editor/styles.css` once; Tessera (`@kition/tessera/ui`), `@kition/sdk/script/kits/<kit>`, @kition/base/kdm's changesSince")
    for (const other of ['@kition/embedded', '@kition/base/editor', '@kition/sdk/embed', '@kition/tessera/ui', '@kition/cli', '@kition/kit-note-ui']) expect(renameOldNames(other)).toBe(other)
    // A client's { name, version } too: what a server sees is the subpath a reader installs.
    expect(renameOldNames('{ name: "@kition/sync", version: 1 }')).toBe('{ name: "@kition/sdk/sync", version: 1 }')
    expect(oldNamesIn('a\n// @kition/kit-host\nconst name = "@kition/script"')).toEqual([{ name: '@kition/kit-host', line: 2 }, { name: '@kition/script', line: 3 }])
    expect(oldNamesIn(renameOldNames('@kition/embed-server @kition/tessera/icons/react @kition/kit-ui-protocol'))).toEqual([])
  })

  it("ships the editor's worker as one file, started as a bundler finds it, with nothing large inlined", () => {
    const worker = 'dist/lib/assets/kitEngine.worker-AbC_1-x.js'
    const editor = 'dist/lib/kit-editor/index.js'
    const good = {
      [worker]: 'self.onmessage = () => undefined\n',
      [editor]: 'const w = new Worker(new URL("../assets/kitEngine.worker-AbC_1-x.js", import.meta.url), { type: "module" })\nconst v = new Worker(new URL(\'../assets/kitEngine.worker-AbC_1-x.js\', import.meta.url), { type: "module" })\n',
    }
    const problems = (files) => editorWorkerProblems(Object.keys(files), (file) => files[file])
    expect(problems(good)).toEqual([])
    // Library mode's inlining: a WebAssembly module as base64 in the worker.
    expect(problems({ ...good, [worker]: `init(new URL("data:application/wasm;base64,${'A'.repeat(70000)}", import.meta.url))\n` })).toEqual([expect.stringMatching(/inlines a large data: URL/)])
    expect(problems({ ...good, [worker]: `const x = "data:font/woff2;base64,${'B'.repeat(70000)}"\n${good[worker]}` })).toEqual([expect.stringMatching(/inlines a large data: URL/)])
    // Library mode's worker URL, which a bundler copies as an opaque file.
    const ignored = 'new Worker(new URL(/* @vite-ignore */ "" + new URL("../assets/kitEngine.worker-AbC_1-x.js", import.meta.url).href, import.meta.url), { type: "module" })'
    expect(problems({ ...good, [editor]: `${good[editor]}${ignored}\n` })).toEqual([expect.stringMatching(/names .* 3 times, 2 of them as new Worker/)])
    expect(problems({ ...good, [editor]: 'nothing' })).toEqual([expect.stringMatching(/no chunk of @kition\/base starts/)])
    expect(problems({ ...good, [worker.replace('AbC', 'Two')]: good[worker] })).toEqual([expect.stringMatching(/2 editor workers/)])
    // The built package, when it is there, is as the check wants it.
    const built = path.join(root, 'packages/base')
    if (fs.existsSync(path.join(built, 'dist/lib/assets'))) {
      const files = fs.readdirSync(path.join(built, 'dist'), { recursive: true }).map((file) => `dist/${file.split(path.sep).join('/')}`).filter((file) => /\.(?:js|wasm)$/.test(file))
      expect(editorWorkerProblems(files, (file) => fs.readFileSync(path.join(built, file), 'utf8'))).toEqual([])
    }
  })
})

it("the merged packages are in the kit naming rules' list of the scope's other packages", () => {
  // A kit's packages are <scope>/<kit>: no kit may be named base or sdk.
  for (const name of ['base', 'sdk']) expect(fs.readFileSync(path.join(root, 'tools/kit-npm.mjs'), 'utf8')).toMatch(new RegExp(`NOT_KIT_NAMES = \\[[^\\]]*'${name}'`))
})
