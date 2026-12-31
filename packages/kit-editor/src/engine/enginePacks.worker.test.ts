// @vitest-environment jsdom
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KitEngineRequest, KitEngineResponse } from './kitEngine'
import { loadKitModule, type KitModuleManifest } from './kitModule'

type State = { asked: string[]; early: string[]; start: () => void; come: (name: string) => void; lose: (name: string) => void }

/** The worker with an engine in packs: what it reads when, and what waits for it. */
describe('a worker with an engine in packs', () => {
  const base = pathToFileURL(path.join(import.meta.dirname, 'fixtures') + '/').href
  const manifest: KitModuleManifest = { kitId: 'kit.packed', base, module: 'packed_engine', documentClass: 'PackedDocument', runtime: 'ts-worker' }
  let posted: Record<string, unknown>[] = []
  let next = 1

  beforeEach(() => {
    posted = []
    vi.spyOn(self, 'postMessage').mockImplementation((message: unknown) => void posted.push(message as Record<string, unknown>))
    vi.stubGlobal('window', undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function send(request: KitEngineRequest) {
    const id = next++
    self.onmessage!.call(self, new MessageEvent('message', { data: { id, request } }))
    return () => posted.find((message) => message.id === id) as KitEngineResponse | undefined
  }
  const ask = (request: KitEngineRequest) => answered(send(request))
  const answered = (answer: () => KitEngineResponse | undefined) =>
    vi.waitFor(() => {
      const now = answer()
      if (!now) throw new Error('no answer yet')
      return now
    }, 5000)
  const execute = (command: string, params: Record<string, unknown> = {}): KitEngineRequest => ({ method: 'execute', command, params })
  const draw: KitEngineRequest = { method: 'render', x: 0, y: 0, scale: 1, width: 1, height: 1 }
  const held = () => posted.flatMap((message) => ('held' in message ? [message.held] : [])).at(-1) ?? 0
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 30))

  async function opened(readOnly: boolean): Promise<State> {
    await import('./kitEngine.worker')
    const { state } = (await loadKitModule(manifest)) as unknown as { state: State }
    state.start()
    expect((await ask({ method: 'open', manifest, name: 'a.notes', bytes: new TextEncoder().encode('A').buffer as ArrayBuffer, lent: null, readOnly })).ok).toBe(true)
    return state
  }
  const result = (answer: KitEngineResponse) => (answer.ok === true ? (answer.value as { result: string }).result : answer.error)

  it('reads no other pack for who only looks at the document', async () => {
    const state = await opened(true)
    expect((await ask(draw)).ok).toBe(true)
    expect((await ask(execute('edit.copy'))).ok).toBe(true)
    await quiet()
    expect(state.asked).toEqual([])
  })

  it('draws first, and then reads the others for who edits it, one after the other', async () => {
    const state = await opened(false)
    expect(state.asked, 'opening reads none').toEqual([])
    expect((await ask(draw)).ok).toBe(true)
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    state.come('rare')
  })

  it('does what was typed before the pack came once it did, in order, and draws meanwhile', async () => {
    const state = await opened(false)
    await ask(draw)
    const typed = [...'bcd'].map((text) => send(execute('text.insert', { text })))
    await vi.waitFor(() => expect(held(), 'the page can say that something is on its way').toBeGreaterThan(0))
    expect((await ask(draw)).ok, 'the document is drawn and scrolled').toBe(true)
    expect(typed.map((answer) => answer())).toEqual([undefined, undefined, undefined])
    state.come('edit')
    expect(result(await answered(typed[2]))).toBe('"Abcd"')
    expect(state.early).toEqual([])
    expect(held()).toBe(0)
    state.come('rare')
  })

  it('loses nothing when a pack cannot be had: it is read again', async () => {
    const state = await opened(false)
    await ask(draw)
    const typed = send(execute('text.insert', { text: 'b' }))
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    state.lose('edit')
    await quiet()
    expect(typed()).toBeUndefined()
    self.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(state.asked, 'at once when the connection is back').toEqual(['edit', 'edit']))
    state.come('edit')
    expect(result(await answered(typed))).toBe('"Ab"')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'edit', 'rare']))
    state.come('rare')
  })
})
