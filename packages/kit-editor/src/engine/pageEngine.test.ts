// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KitEngine } from './kitEngine'
import { loadKitModule, type KitModuleManifest } from './kitModule'

/** The smallest engine there is. */
const WASM = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])
const ANSWER = { ok: true, value: { width: 1, height: 1, commandList: [] } }

/** A worker that asks its page for the engine, as the first request says it can, and then opens. */
class AskingWorker {
  static given: unknown[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  private first = 0
  postMessage(message: { id: number; request: { compiled?: boolean } } | { engine: unknown }) {
    if ('engine' in message) {
      AskingWorker.given.push(message.engine)
      return this.onmessage?.({ data: { id: this.first, ...ANSWER } } as MessageEvent)
    }
    this.first = message.id
    expect(message.request.compiled).toBe(true)
    queueMicrotask(() => this.onmessage?.({ data: { wantsEngine: true } } as MessageEvent))
  }
  terminate() {}
}

describe('the engine a page compiles for its workers', () => {
  let next = 0
  const manifestOf = (): KitModuleManifest => ({ kitId: `kit.page${++next}`, base: `https://kits.example/${next}/`, module: 'some_kit', documentClass: 'SomeDocument' }) as KitModuleManifest
  const open = (manifest: KitModuleManifest) => KitEngine.open(manifest, 'a.docx', new ArrayBuffer(1))
  const served = (answer: () => Response) => {
    const asked: string[] = []
    vi.stubGlobal('Worker', AskingWorker)
    vi.stubGlobal('fetch', async (url: string) => (asked.push(url), answer()))
    return asked
  }
  afterEach(() => {
    AskingWorker.given = []
    delete (globalThis as { kitionEngines?: unknown }).kitionEngines
    vi.unstubAllGlobals()
  })

  it('is read once, whatever type the server gives it, and handed to every worker', async () => {
    const asked = served(() => new Response(WASM))
    const manifest = manifestOf()
    await open(manifest)
    await open(manifest)
    expect(asked).toEqual([`${manifest.base}some_kit_bg.wasm`])
    expect(AskingWorker.given.map((engine) => engine instanceof WebAssembly.Module)).toEqual([true, true])
  })

  it('is the one the page began to read before its own scripts came', async () => {
    const asked = served(() => new Response(WASM))
    const manifest = manifestOf()
    const module = await WebAssembly.compile(WASM)
    Object.assign(globalThis, { kitionEngines: new Map([[`${manifest.base}some_kit_bg.wasm`, Promise.resolve(module)]]) })
    await open(manifest)
    expect(asked).toEqual([])
    expect(AskingWorker.given).toEqual([module])
  })

  it('is read again when what the page began failed', async () => {
    const asked = served(() => new Response(WASM))
    const manifest = manifestOf()
    const failed = Promise.reject(new Error('HTTP 503'))
    Object.assign(globalThis, { kitionEngines: new Map([[`${manifest.base}some_kit_bg.wasm`, failed]]) })
    await open(manifest)
    expect(AskingWorker.given).toEqual([null])
    await open(manifest)
    expect(asked).toHaveLength(1)
    expect(AskingWorker.given[1]).toBeInstanceOf(WebAssembly.Module)
  })

  it('is left to the worker when the page cannot have it, and read again for the next', async () => {
    let answer = () => new Response('', { status: 503 })
    const asked = served(() => answer())
    const manifest = manifestOf()
    await open(manifest)
    expect(AskingWorker.given).toEqual([null])
    answer = () => new Response(WASM)
    await open(manifest)
    expect(asked).toHaveLength(2)
    expect(AskingWorker.given[1]).toBeInstanceOf(WebAssembly.Module)
  })

  it('starts the module, which reads the file itself without it', async () => {
    const started: unknown[] = []
    const module = await WebAssembly.compile(WASM)
    const kit = (kitId: string) => ({ kitId, base: 'https://kits.example/', module: 'x', documentClass: 'D' }) as KitModuleManifest
    vi.doMock('https://kits.example/x.js', () => ({ default: async (init: { module_or_path: unknown }) => void started.push(init.module_or_path) }))
    await loadKitModule(kit('kit.started1'), Promise.resolve(module))
    await loadKitModule(kit('kit.started2'), Promise.resolve(null))
    expect(started[0]).toBe(module)
    expect(String(started[1])).toBe('https://kits.example/x_bg.wasm')
  })

  it('reads the engine past the cache when the one it has is of an earlier build, and no other failure again', async () => {
    const asked = served(() => new Response(WASM))
    const caches: unknown[] = []
    const fetched = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (caches.push(init?.cache), fetched(url)))
    const started: unknown[] = []
    const kit = (kitId: string, module: string) => ({ kitId, base: 'https://kits.example/', module, documentClass: 'D' }) as KitModuleManifest
    const refusing = (error: Error) => ({ default: async (init: { module_or_path: unknown }) => {
      started.push(init.module_or_path)
      if (started.length === 1) throw error
    } })
    vi.doMock('https://kits.example/old.js', () => refusing(Object.assign(new Error('two builds'), { builds: true })))
    vi.doMock('https://kits.example/broken.js', () => refusing(new Error('no memory')))
    const old = await WebAssembly.compile(WASM)
    await loadKitModule(kit('kit.old', 'old'), Promise.resolve(old))
    expect(started).toEqual([old, expect.any(Response)])
    expect([asked, caches]).toEqual([[expect.objectContaining({ href: 'https://kits.example/old_bg.wasm' })], ['reload']])
    started.length = 0
    await expect(loadKitModule(kit('kit.broken', 'broken'), Promise.resolve(old))).rejects.toThrow('no memory')
    expect(asked).toHaveLength(1)
  })
})
