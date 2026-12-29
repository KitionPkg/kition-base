#!/usr/bin/env node
// Writes a built kit engine's command catalogue (`commands()`: each id, its description and its
// parameters) as `<out>/<kit>.json`, the export tools/vocabulary.mjs reads with `--catalogue <out>`.
// The commands are the ones of the engine given, a kit's own build (`web/public/engine`) or its npm
// package's `engine/`: the check needs the kit and kition-base, and nothing that is built on them.
//
//   node tools/kit-catalogue.mjs --engine <folder> --kit <kit> --out <dir>
//
// What the reads answer (`outputSchema`) is left out: the vocabulary reads it from the kits that keep
// their `outputs.json`, and has never seen the others'. Needs Node only (no install).
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

/** The commands of the engine in `dir`: the module that exports a document class with `commands()`. */
export async function engineCommands(dir) {
  const engine = path.resolve(dir)
  const files = readdirSync(engine).sort()
  for (const script of files.filter((name) => name.endsWith('.js'))) {
    const wasm = `${script.slice(0, -'.js'.length)}_bg.wasm`
    const module = await import(pathToFileURL(path.join(engine, script)).href).catch(() => null)
    if (!module) continue
    // A wasm-pack module takes its WebAssembly; a TypeScript engine prepares itself.
    if (typeof module.initSync === 'function' && files.includes(wasm)) module.initSync({ module: readFileSync(path.join(engine, wasm)) })
    else if (typeof module.default === 'function') {
      await module.default({ base: pathToFileURL(`${engine}${path.sep}`).href, read: async (name) => new Uint8Array(readFileSync(path.join(engine, name))) }).catch(() => {})
    }
    const Document = Object.values(module).find((value) => typeof value === 'function' && typeof value.create === 'function' && 'commands' in (value.prototype ?? {}))
    if (!Document) continue
    const document = Document.create('untitled', 960, 540)
    const commands = JSON.parse(document.commands())
    document.free?.()
    if (!Array.isArray(commands) || commands.length === 0) throw new Error(`${script} lists no commands`)
    return commands
  }
  throw new Error(`${dir}: no engine module with a document class that lists its commands`)
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { engine: { type: 'string' }, kit: { type: 'string' }, out: { type: 'string' } } })
  if (!values.engine || !values.kit || !values.out) {
    console.error('usage: kit-catalogue.mjs --engine <web/public/engine> --kit <kit> --out <dir>')
    process.exit(2)
  }
  const commands = (await engineCommands(values.engine)).map(({ id, description, schema, params }) => ({ id, description, schema: schema ?? params }))
  mkdirSync(values.out, { recursive: true })
  const file = path.join(values.out, `${values.kit}.json`)
  writeFileSync(file, `${JSON.stringify(commands, null, 1)}\n`)
  console.log(`${file}: ${commands.length} commands`)
}
