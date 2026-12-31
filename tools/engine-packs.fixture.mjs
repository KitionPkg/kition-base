// An engine in packs made by hand, for the tests of the tools that make and check one.
import { BUILD_SECTION, withSection } from './engine-packs.mjs'

/** WebAssembly by hand: a vector, a name and a section. */
export const vec = (items) => [items.length, ...items.flat()]
export const text = (value) => vec([...Buffer.from(value)])
export const section = (id, body) => [id, body.length, ...body]
export const wasm = (...sections) => Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sections.flat()])
export const names = (entries) => section(0, [...text('name'), 1, ...(([body]) => [body.length, ...body])([vec(entries.map(([index, name]) => [index, ...text(name)]))])])
export const INT = [0x60, 0, 1, 0x7f] // () -> i32

/** The first pack of an engine: `answer` calls the function at place 0 of the table, which the pack `edit` holds. */
export const plain = wasm(
  section(1, vec([INT])),
  section(2, vec([[...text('later.edit'), ...text('0'), 0, 0]])),
  section(3, vec([[0]])),
  section(4, vec([[0x70, 1, 1, 1]])),
  section(7, vec([[...text('answer'), 0, 1], [...text('table'), 1, 0]])),
  section(9, vec([[0, 0x41, 0, 0x0b, ...vec([[0]])]])),
  section(10, vec([[7, 0, 0x41, 0, 0x11, 0, 0, 0x0b]])),
  names([[0, 'taken in'], [1, 'answer::h0123456789abcdef']]),
)
export const first = withSection(plain, BUILD_SECTION, 'build one')
/** The pack `edit`: puts its one function, which answers 42, at place 0 of the first pack's table. */
export const second = wasm(
  section(1, vec([INT])),
  section(2, vec([[...text('primary'), ...text('table'), 1, 0x70, 0, 1]])),
  section(3, vec([[0]])),
  section(9, vec([[0, 0x41, 0, 0x0b, ...vec([[0]])]])),
  section(10, vec([[4, 0, 0x41, 42, 0x0b]])),
)
/** What wasm-bindgen makes of an engine, as far as the tool changes it. */
export const generated = `let wasm, wasmModule;
function __wbg_get_imports() { return {}; }
export function answer() { return wasm.answer(); }
function __wbg_finalize_init(instance, module) {
    wasm = instance.exports;
    wasmModule = module;
    return wasm;
}
function initSync({ module }) {
    if (wasm !== undefined) return wasm;
    const imports = __wbg_get_imports();
    module = new WebAssembly.Module(module);
    return __wbg_finalize_init(new WebAssembly.Instance(module, imports), module);
}
async function __wbg_init(input) {
    if (wasm !== undefined) return wasm;
    const imports = __wbg_get_imports();
    const { instance, module } = await WebAssembly.instantiate(input.module_or_path ?? input, imports);
    return __wbg_finalize_init(instance, module);
}
export { initSync, __wbg_init as default };`
