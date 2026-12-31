// @vitest-environment jsdom
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KitEngineRequest, KitEngineResponse } from './kitEngine'
import type { KitModuleManifest } from './kitModule'

type State = { asked: string[]; early: string[]; did: string[]; opening: (() => void) | null; start: () => void; come: (name: string) => void; lose: (name: string, gone?: boolean) => void }

/** The worker with an engine in packs: what it reads when, and what waits for it. */
describe('a worker with an engine in packs', () => {
  const base = pathToFileURL(path.join(import.meta.dirname, 'fixtures') + '/').href
  const manifest: KitModuleManifest = { kitId: 'kit.packed', base, module: 'packed_engine', documentClass: 'PackedDocument', runtime: 'ts-worker' }
  let posted: Record<string, unknown>[] = []
  let next = 1

  beforeEach(() => {
    vi.resetModules()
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

  async function started(): Promise<State> {
    await import('./kitEngine.worker')
    const { loadKitModule } = await import('./kitModule')
    const { state } = (await loadKitModule(manifest)) as unknown as { state: State }
    state.start()
    return state
  }
  const opening = (more: Partial<Extract<KitEngineRequest, { method: 'open' }>> = {}): KitEngineRequest => ({ method: 'open', manifest, name: 'a.notes', bytes: new TextEncoder().encode('A').buffer as ArrayBuffer, lent: null, ...more })
  async function opened(readOnly: boolean, more: Parameters<typeof opening>[0] = {}): Promise<State> {
    const state = await started()
    expect((await ask(opening({ readOnly, ...more }))).ok).toBe(true)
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

  const type = (text: string): KitEngineRequest => ({ method: 'invoke', name: 'typeKeys', args: [text] })
  const unsaved = () => posted.flatMap((message) => ('unsaved' in message ? [message.unsaved] : []))
  const saved = (answer: KitEngineResponse) => (answer.ok === true ? new TextDecoder().decode((answer.value as { bytes: ArrayBuffer }).bytes) : answer.error)

  it('keeps the order of all that waits: commands, typing, what goes to others, and saves', async () => {
    const state = await opened(false)
    await ask(draw)
    send({ method: 'liveStart', seq: 0 })
    send(execute('text.insert', { text: 'b' }))
    send(type('c'))
    send(execute('text.insert', { text: 'd' }))
    const first = send({ method: 'save' })
    const live = send({ method: 'liveExport' })
    // This one needs the last pack: what comes after it waits for that too.
    send(execute('chart.insert', { text: '#' }))
    send(type('e'))
    const second = send({ method: 'save' })
    const last = send(execute('text.insert', { text: 'f' }))
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    state.come('edit')
    expect(saved(await answered(first))).toBe('Abcd')
    const batch = await answered(live)
    expect(batch.ok === true && new TextDecoder().decode((batch.value as { changes: ArrayBuffer }).changes)).toBe('Abcd')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    await quiet()
    expect(second(), 'it waits behind the chart').toBeUndefined()
    state.come('rare')
    expect(result(await answered(last))).toBe('"Abcd#ef"')
    expect(saved(await answered(second))).toBe('Abcd#e')
    expect(state.did).toEqual(['startLive', 'text.insert', 'typeKeys', 'text.insert', 'save', 'exportLive', 'chart.insert', 'typeKeys', 'save', 'text.insert'])
    expect(state.early).toEqual([])
    expect(held()).toBe(0)
  })

  it('has a person write on while an agent waits for the last pack', async () => {
    const state = await opened(false)
    await ask(draw)
    const agent = send({ method: 'execute', command: 'text.insert', params: { text: '!' }, origin: { kind: 'agent', id: 'a' } } as unknown as KitEngineRequest)
    const chart = send({ method: 'execute', command: 'chart.insert', params: { text: '#' }, origin: { kind: 'agent', id: 'a' } } as unknown as KitEngineRequest)
    const typed = send(execute('text.insert', { text: 'b' }))
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    state.come('edit')
    await answered(typed)
    await answered(agent)
    expect(chart()).toBeUndefined()
    expect(result(await ask(execute('text.insert', { text: 'c' })))).toContain('c')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    state.come('rare')
    await answered(chart)
    expect(state.early).toEqual([])
  })

  it('has what is only asked not make the document unsaved, and what is written does as long as it waits', async () => {
    const state = await opened(false)
    await ask(draw)
    const tools = send({ method: 'tool', name: 'tools', args: [], settled: true })
    const copied = send(execute('edit.copy'))
    await quiet()
    expect(unsaved()).toEqual([])
    const typed = send(type('b'))
    await vi.waitFor(() => expect(unsaved()).toEqual([true]))
    state.come('edit')
    await Promise.all([tools, copied, typed].map(answered))
    // What it says then is the engine's own: it has something to save.
    expect(unsaved()).toEqual([true, true])
  })

  it('says of a commenter that a comment waits, and is not kept yet', async () => {
    const state = await opened(true, { canComment: true, manifest: { ...manifest, commentCommands: ['comment.add'] } as KitModuleManifest })
    await ask(draw)
    const refused = send(execute('text.insert', { text: 'b' }))
    await quiet()
    expect(unsaved(), 'nothing else is theirs to change').toEqual([])
    const comment = send(execute('comment.add', { text: '*' }))
    await vi.waitFor(() => expect(unsaved()).toEqual([true]))
    state.come('edit')
    expect((await answered(refused)).ok).toBe(false)
    await answered(comment)
    expect(unsaved()).toEqual([true, false])
    expect(state.asked, 'the last pack stays where it is').toEqual(['edit'])
  })

  it('refuses what waits when the server has the pack no more, and goes on with the rest', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    const chart = send(execute('chart.insert', { text: '#' }))
    const typed = send(type('b'))
    for (let time = 1; time <= 5; time++) {
      await vi.waitFor(() => expect(state.asked).toHaveLength(1 + time))
      state.lose('rare', true)
      await quiet()
      if (time < 5) self.dispatchEvent(new Event('online'))
    }
    expect(await answered(chart)).toMatchObject({ ok: false, reason: 'resources-unavailable' })
    expect((await answered(typed)).ok).toBe(true)
    expect(state.did).toEqual(['typeKeys'])
    expect(held()).toBe(0)
  })

  it('asks nothing more of an engine that stopped, whatever waits', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    const trap = send(execute('engine.trap'))
    const typed = send(type('b'))
    state.come('rare')
    await answered(trap)
    await quiet()
    expect(posted).toContainEqual({ stopped: 'unreachable' })
    expect(typed()).toBeUndefined()
    expect(state.did).toEqual([])
  })

  it('does not take a pack that did not come for stored data that does not open', async () => {
    const state = await started()
    state.opening = () => {
      throw Object.assign(new WebAssembly.RuntimeError("the engine's part rare could not be read (HTTP 503)"), { pack: 'rare' })
    }
    const stored = { snapshot: new ArrayBuffer(1), blobs: new ArrayBuffer(0) }
    expect((await ask(opening({ kdmState: { stored, follow: true } as never }))).ok).toBe(false)
    expect(posted).toContainEqual({ stopped: expect.stringContaining('rare') })
  })
})
