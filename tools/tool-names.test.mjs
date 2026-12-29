// The programs in tools/ use no name they do not import or define. Some branches run only in another
// repository or only in a release (smoke-sdk-package.mjs checks @kition/sdk in kition-sdk's), so a
// name left behind by a change is found here, not at the run that needs it.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const tools = path.dirname(fileURLToPath(import.meta.url))

/** The names the modules use that nothing gives them: TypeScript's "Cannot find name", with or without a suggestion. */
function unknownNames(files, sources = {}) {
  const options = { allowJs: true, checkJs: true, noEmit: true, noResolve: true, target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: ['node'], typeRoots: [path.resolve(tools, '../node_modules/@types')] }
  const host = ts.createCompilerHost(options)
  const { getSourceFile, fileExists } = host
  host.fileExists = (file) => file in sources || fileExists(file)
  host.getSourceFile = (file, version) => (file in sources ? ts.createSourceFile(file, sources[file], version, true, ts.ScriptKind.JS) : getSourceFile(file, version))
  const program = ts.createProgram(files, options, host)
  return files.flatMap((file) => program.getSemanticDiagnostics(program.getSourceFile(file))
    .filter(({ code }) => [2304, 2552, 18004].includes(code))
    .map(({ start, file: at, messageText }) => `${path.relative(tools, file)}:${at.getLineAndCharacterOfPosition(start).line + 1}: ${ts.flattenDiagnosticMessageText(messageText, '\n')}`))
}

describe('the programs in tools/', () => {
  it('finds a name whose import is gone, in a branch that does not run', () => {
    const file = path.join(tools, 'example.mjs')
    expect(unknownNames([file], { [file]: "import path from 'node:path'\nif (process.argv.includes('--never')) fileURLToPath(path.sep)\n" })).toEqual(["example.mjs:2: Cannot find name 'fileURLToPath'."])
    expect(unknownNames([file], { [file]: "import { fileURLToPath } from 'node:url'\nif (process.argv.includes('--never')) fileURLToPath(import.meta.url)\n" })).toEqual([])
  }, 60_000)

  it('use no name they do not import or define', () => {
    const files = fs.readdirSync(tools, { recursive: true }).filter((file) => file.endsWith('.mjs')).map((file) => path.join(tools, file)).sort()
    expect(files).toContain(path.join(tools, 'smoke-sdk-package.mjs'))
    expect(unknownNames(files)).toEqual([])
  }, 60_000)
})
