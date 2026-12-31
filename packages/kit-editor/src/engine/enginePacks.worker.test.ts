// @vitest-environment jsdom
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KitEngineRequest, KitEngineResponse } from './kitEngine'
import type { KitModuleManifest } from './kitModule'

type State = { asked: string[]; early: string[]; did: string[]; opening: (() => void) | null; first: Record<string, () => void>; moves: number[]; requests: unknown[]; selected: boolean; find: string; readNow: (name: string) => void; start: () => void; come: (name: string) => void; lose: (name: string, gone?: boolean) => void }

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
    expect(state.did).toEqual(['startLive', 'text.insert', 'typeKeys', 'text.insert', 'save', 'exportLive', 'blobsSince', 'chart.insert', 'typeKeys', 'save', 'text.insert'])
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

  /** A KDM state whose changes are all comments, as the worker's comment backstop reads them. */
  const onlyComments = () =>
    vi.doMock('@kition/kdm', () => ({
      ChangeAudit: { load: () => ({ version: () => ({ encode: () => new Uint8Array(17) }), follow: () => undefined, touched: () => new Set(['CommentThread']) }) },
      touchesOnlyComments: () => true,
    }))

  it('says of a commenter that a comment waits, and is not kept yet', async () => {
    onlyComments()
    const state = await opened(true, { canComment: true, manifest: { ...manifest, commentCommands: ['comment.add'] } as KitModuleManifest })
    await ask(draw)
    const refused = send(execute('text.insert', { text: 'b' }))
    await quiet()
    expect(unsaved(), 'nothing else is theirs to change').toEqual([])
    const comment = send(execute('comment.add', { text: '*' }))
    await vi.waitFor(() => expect(unsaved()).toEqual([true]))
    state.come('edit')
    expect((await answered(refused)).ok).toBe(false)
    expect(result(await answered(comment)), 'it is made').toBe('"A*"')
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

  it("keeps a commenter's comment for as long as its pack cannot be had, and refuses what they can ask again", async () => {
    onlyComments()
    const state = await opened(true, { canComment: true, manifest: { ...manifest, commentCommands: ['comment.add'] } as KitModuleManifest })
    await ask(draw)
    const comment = send(execute('comment.add', { text: '*' }))
    const version = send({ method: 'kdmStateSnapshot' })
    for (let time = 1; time <= 6; time++) {
      await vi.waitFor(() => expect(state.asked).toHaveLength(time))
      state.lose('edit')
      await quiet()
      self.dispatchEvent(new Event('online'))
    }
    expect(comment()).toBeUndefined()
    await vi.waitFor(() => expect(state.asked).toHaveLength(7))
    state.come('edit')
    expect(result(await answered(comment))).toBe('"A*"')
    await answered(version)
  })

  it('keeps what the editor asks before it does what a person did, and refuses what an agent can ask again', async () => {
    const state = await opened(false)
    await ask(draw)
    // Which objects a typed key would touch: refused, the key would be gone.
    const asked = [send({ method: 'invoke', name: 'scopes', args: [] }), send({ method: 'tool', name: 'tools', args: [], settled: false }), send({ method: 'disabledCommands' })]
    const agent = send({ method: 'agentInspect' } as unknown as KitEngineRequest)
    const agents = send({ method: 'invoke', name: 'agentScopes', args: [] })
    for (let time = 1; time <= 6; time++) {
      await vi.waitFor(() => expect(state.asked).toHaveLength(time))
      state.lose('edit')
      await quiet()
      self.dispatchEvent(new Event('online'))
    }
    for (const answer of [agent, agents]) expect(await answered(answer)).toMatchObject({ ok: false, reason: 'resources-unavailable' })
    expect(asked.map((answer) => answer())).toEqual([undefined, undefined, undefined])
    await vi.waitFor(() => expect(state.asked).toHaveLength(7))
    state.come('edit')
    for (const answer of asked.slice(0, 2)) expect((await answered(answer)).ok).toBe(true)
    state.come('rare')
    expect((await answered(asked[2])).ok).toBe(true)
  })

  it('answers each request once, and goes on, when the engine fails while something waits', async () => {
    const state = await opened(false)
    await ask(draw)
    const throws = (name: string) => () => {
      delete state.first[name]
      throw new Error(`no ${name}`)
    }
    state.first.commands = throws('commands')
    const catalog = send(execute('text.insert', { text: 'b' }))
    expect(result(await answered(catalog))).toBe('no commands')
    const typed = send(execute('text.insert', { text: 'c' }))
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    state.come('edit')
    // The document cannot say whether it is saved, once the text is in.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const chart = send(execute('chart.insert', { text: '#' }))
    const save = send({ method: 'save' })
    await answered(typed)
    state.first['chart.insert'] = () => void (state.first.dirty = () => {
      throw new Error('no dirty')
    })
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    state.come('rare')
    await answered(chart)
    expect(saved(await answered(save))).toMatch(/^Ac#$|no dirty/)
    delete state.first.dirty
    expect(result(await ask(execute('text.insert', { text: 'd' })))).toBe('"Ac#d"')
    const ids = posted.flatMap((message) => ('id' in message ? [message.id] : []))
    expect(new Set(ids).size, 'one answer to each').toBe(ids.length)
    warn.mockRestore()
  })

  it('asks a document whose engine stopped nothing more, also from what was under way', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    state.come('rare')
    state.first['text.insert'] = () => {
      throw new WebAssembly.RuntimeError('unreachable')
    }
    await ask({ method: 'execute', command: 'text.insert', params: { text: '!' }, agent: { state: null, set: null }, origin: { kind: 'agent', id: 'a' } } as unknown as KitEngineRequest)
    expect(state.did, "not even the person's state is put back").toEqual(['text.insert'])
    expect(posted).toContainEqual({ stopped: 'unreachable' })
  })

  it('has typing go on past what only reads the document', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    const check = send({ method: 'check', agent: true } as KitEngineRequest)
    expect(result(await ask(type('b')))).toBeUndefined()
    expect(state.did).toEqual(['typeKeys'])
    expect(check(), 'an agent has its own check, which no recorded work ran').toBeUndefined()
    state.come('rare')
    expect((await answered(check)).ok).toBe(true)
    expect(state.early).toEqual([])
  })

  it('has typing go on past a command that only answers something, which waits for the last pack', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    // The editor asks it after every change: where the charts are.
    const charts = send(execute('chart.list'))
    expect(result(await ask(execute('text.insert', { text: 'b' })))).toBe('"Ab"')
    expect(charts()).toBeUndefined()
    state.come('rare')
    expect((await answered(charts)).ok).toBe(true)
    expect(state.early).toEqual([])
  })

  it('has a question that changes nothing leave the document as saved as it was, and typing not wait for it', async () => {
    const state = await opened(false)
    await ask(draw)
    const scopes = send({ method: 'invoke', name: 'scopes', args: [] })
    await vi.waitFor(() => expect(held()).toBe(1))
    expect(unsaved()).toEqual([])
    state.come('edit')
    expect((await answered(scopes)).ok).toBe(true)
  })

  it("follows others' work for who only looks, with the first pack alone", async () => {
    const state = await opened(true)
    await ask(draw)
    const none = new ArrayBuffer(0)
    // `liveStart` is not in what the first pack did here; the others are.
    expect((await ask({ method: 'liveExport' })).ok).toBe(true)
    expect((await ask({ method: 'liveReceive', seq: 1, changes: none, blobs: none } as KitEngineRequest)).ok).toBe(true)
    await quiet()
    expect(state.asked).toEqual([])
    // A picture that comes with them goes in by a member that is not in it.
    send({ method: 'liveReceive', seq: 2, changes: none, blobs: new ArrayBuffer(1) } as KitEngineRequest)
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
  })

  it('refuses what waits when another document takes the place of its own, and holds nothing of that one', async () => {
    const state = await opened(false)
    await ask(draw)
    const typed = [send(type('b')), send(type('c')), send({ method: 'save' })]
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    expect((await ask(opening({ name: 'b.notes', bytes: new TextEncoder().encode('Other').buffer as ArrayBuffer }))).ok).toBe(true)
    for (const answer of typed) expect(await answered(answer)).toMatchObject({ ok: false, error: 'the document was closed' })
    expect(held()).toBe(0)
    const next = send(type('d'))
    await vi.waitFor(() => expect(unsaved(), 'the page hears of the new one too').toEqual([true, true]))
    state.come('edit')
    await answered(next)
    expect(saved(await ask({ method: 'save' }))).toBe('Otherd')
  })

  it('goes on at once with a pack the engine read itself', async () => {
    const state = await opened(false)
    await ask(draw)
    const typed = send(type('b'))
    await vi.waitFor(() => expect(held()).toBe(1))
    state.lose('edit')
    await quiet()
    state.readNow('edit')
    const started = Date.now()
    await ask(draw)
    await answered(typed)
    expect(Date.now() - started, 'not at the end of the pause').toBeLessThan(700)
  })

  it('saves and sends to others exactly what was there when that was asked', async () => {
    const state = await opened(false)
    await ask(draw)
    send(type('b'))
    const save = send({ method: 'saveWithKdmState' })
    send(type('c'))
    const live = send({ method: 'liveExport' })
    const version = send({ method: 'kdmStateVersion' })
    const last = send(type('d'))
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    state.come('edit')
    await answered(last)
    expect(saved(await answered(save))).toBe('Ab')
    expect(state.did.filter((what) => !['snapshot', 'blobs', 'blobsSince'].includes(what)).slice(0, 5)).toEqual(['typeKeys', 'save', 'typeKeys', 'exportLive', 'typeKeys'])
    expect((await answered(live)).ok).toBe(true)
    const at = await answered(version)
    expect(at.ok === true && new Uint8Array(at.value as ArrayBuffer).at(-1), 'after two changes, not three').toBe(2)
  })

  it("answers an agent as it is when its reply's pack cannot be had, and the engine goes on", async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    const reply = send({ method: 'modelReply', value: { block: 1 } } as KitEngineRequest)
    for (let time = 1; time <= 5; time++) {
      await vi.waitFor(() => expect(state.asked).toHaveLength(1 + time))
      expect((await ask(type('b'))).ok, 'who types does not wait for it').toBe(true)
      state.lose('rare')
      await quiet()
      self.dispatchEvent(new Event('online'))
    }
    expect(await answered(reply)).toMatchObject({ ok: true, value: { block: 1 } })
    expect(state.early).toEqual([])
    expect(posted.filter((message) => 'stopped' in message)).toEqual([])
  })

  it('puts the caret in the text without the last pack, and has a press on an object wait for it, with what is typed after it', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    const at = (action: string, x: number, clicks?: number): KitEngineRequest => ({ method: 'tool', name: 'pointer', args: [JSON.stringify({ action, x, y: 1, zoom: 1, clicks, mods: {} })], settled: true })
    const press = (x: number, clicks = 1) => at('down', x, clicks)
    // The mouse was over the object last: what is under the press counts.
    expect((await ask(at('move', 150))).ok).toBe(true)
    state.did = []
    expect((await ask(press(50))).ok).toBe(true)
    expect((await ask(type('b'))).ok).toBe(true)
    const twice = send(press(50, 2))
    const object = send(press(150))
    const typed = send(type('c'))
    await quiet()
    expect([twice(), object(), typed()]).toEqual([undefined, undefined, undefined])
    expect(state.did).toEqual(['pointer', 'typeKeys'])
    state.come('rare')
    await answered(typed)
    expect(state.did).toEqual(['pointer', 'typeKeys', 'pointer on an object', 'pointer on an object', 'typeKeys'])
    expect(state.early).toEqual([])
  })

  const press = (x: number, clicks = 1): KitEngineRequest => ({ method: 'tool', name: 'pointer', args: [JSON.stringify({ action: 'down', x, y: 1, zoom: 1, clicks, mods: {} })], settled: true })
  const pressKey = (name: string, mods = {}): KitEngineRequest => ({ method: 'tool', name: 'toolKey', args: [name, JSON.stringify(mods), 1], settled: true })

  it('has a press asked before any pack came wait for the last one too when it turns out to be on an object, and what is typed after it', async () => {
    const state = await opened(false)
    await ask(draw)
    const object = send(press(150))
    const typed = send(type('b'))
    await vi.waitFor(() => expect(state.asked).toEqual(['edit']))
    expect(state.moves, 'the pointer is not asked before its pack is there').toEqual([])
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    await quiet()
    expect([object(), typed(), state.did]).toEqual([undefined, undefined, []])
    state.come('rare')
    await answered(typed)
    expect(state.did).toEqual(['pointer on an object', 'typeKeys'])
    expect(state.early).toEqual([])
    expect(held()).toBe(0)
    state.moves = []
    await ask(press(50))
    expect(state.moves, 'nothing is asked of the pointer once all is there').toEqual([])
  })

  /** Has the last pack found gone, as often as whoever waits for it tries. */
  function goneOf(state: State) {
    let asked = 1
    return async (answer: () => KitEngineResponse | undefined) => {
      while (!answer()) {
        await vi.waitFor(() => expect(answer() ?? state.asked.length > asked).toBeTruthy())
        if (answer()) break
        asked = state.asked.length
        state.lose('rare', true)
        await quiet()
        if (!answer()) self.dispatchEvent(new Event('online'))
      }
      return answer()
    }
  }

  it('refuses what is written behind a press that was refused, until the person says anew where', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    expect((await ask(execute('caret.right'))).ok).toBe(true)
    const refused = { ok: false, reason: 'resources-unavailable' }
    const gone = goneOf(state)
    state.did = []
    const object = send(press(150))
    const behind = [send(type('b')), send(pressKey('Backspace')), send(execute('text.insert', { text: 'c' })), send(pressKey('ArrowRight', { shift: true })), send(execute('caret.right', { extend: true })), send(type('d'))]
    expect(await gone(object)).toMatchObject(refused)
    for (const answer of behind) expect(await answered(answer)).toMatchObject(refused)
    expect((await ask(type('e'))).ok, 'nor later').toBe(false)
    expect(state.did, 'nothing took the place of what was selected').toEqual([])
    expect((await ask(execute('comment.add', { text: '*' }))).ok, 'a comment takes no place').toBe(true)
    expect((await ask({ method: 'save' })).ok).toBe(true)
    expect((await ask(press(50))).ok).toBe(true)
    expect((await ask(type('f'))).ok).toBe(true)
    // The same with a key: Cmd and an arrow, then an arrow alone.
    expect(await gone(send(pressKey('ArrowRight', { command: true })))).toMatchObject(refused)
    expect(await ask(type('g'))).toMatchObject(refused)
    expect((await ask(pressKey('ArrowRight'))).ok).toBe(true)
    expect((await ask(type('h'))).ok).toBe(true)
    // And with a command. One that is refused holds up nothing where only the caret stands.
    expect(await gone(send(press(150, 2)))).toMatchObject(refused)
    expect((await ask(execute('caret.right'))).ok).toBe(true)
    expect(await gone(send(execute('chart.insert', { text: '#' })))).toMatchObject(refused)
    expect((await ask(type('i'))).ok).toBe(true)
    expect(state.did.filter((what) => what !== 'blobs' && what !== 'snapshot')).toEqual(['comment.add', 'save', 'pointer', 'typeKeys', 'toolKey', 'typeKeys', 'caret.right', 'typeKeys'])
    expect(state.early).toEqual([])
  })

  it('refuses it also once the whole engine came: the place is still the old one', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    const object = send(press(150))
    for (let time = 1; time <= 5; time++) {
      await vi.waitFor(() => expect(state.asked).toHaveLength(1 + time))
      state.lose('rare')
      await quiet()
      self.dispatchEvent(new Event('online'))
    }
    expect((await answered(object)).ok).toBe(false)
    expect((await ask(type('b'))).ok).toBe(false)
    await vi.waitFor(() => expect(state.asked).toHaveLength(7))
    state.come('rare')
    await quiet()
    expect(await ask(type('c'))).toMatchObject({ ok: false, reason: 'resources-unavailable', error: expect.stringContaining('press where it belongs') })
    // Nor does another way to look at the document say where, or a command that writes there.
    expect((await ask(execute('view.web'))).ok).toBe(true)
    expect((await ask(type('c'))).ok).toBe(false)
    expect((await ask(execute('table.insert', { text: '%' }))).ok).toBe(false)
    expect((await ask(press(150))).ok).toBe(true)
    expect((await ask(type('d'))).ok).toBe(true)
    expect(state.did).toEqual(['view.web', 'pointer on an object', 'typeKeys'])
  })

  it('refuses it behind a command that was refused where something is selected, and behind a drag that carries that off', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    const gone = goneOf(state)
    state.selected = true
    state.did = []
    const chart = send(execute('chart.insert', { text: '#' }))
    const typed = send(type('b'))
    expect((await gone(chart))?.ok).toBe(false)
    expect((await answered(typed)).ok).toBe(false)
    // The end of a composition is no writing: the page would show it on.
    const compose = (text: string): KitEngineRequest => ({ method: 'tool', name: 'toolPreedit', args: [text, 0, 1], settled: true })
    expect((await ask(compose('n'))).ok).toBe(false)
    expect((await ask(compose(''))).ok).toBe(true)
    expect((await ask(press(50))).ok).toBe(true)
    expect((await ask(type('c'))).ok).toBe(true)
    // A press on what is selected goes by, the drag that carries it waits.
    expect((await ask(press(-10))).ok).toBe(true)
    const drag: KitEngineRequest = { method: 'tool', name: 'pointer', args: [JSON.stringify({ action: 'drag', x: 50, y: 1, zoom: 1, mods: {} })], settled: false }
    expect((await gone(send(drag)))?.ok).toBe(false)
    expect((await ask(type('d'))).ok).toBe(false)
    expect(state.did).toEqual(['toolPreedit ended', 'pointer', 'typeKeys', 'pointer'])
    expect(state.early).toEqual([])
  })

  it('does a command with what is selected again once it can, and writes on where that put the caret', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    state.selected = true
    state.did = []
    const chart = send(execute('chart.insert', { text: '#' }))
    const behind = send(execute('table.insert', { text: '%' }))
    for (let reads = 2; !chart(); reads = state.asked.length) {
      state.lose('rare')
      await quiet()
      if (chart()) break
      self.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(state.asked.length).toBeGreaterThan(reads))
    }
    expect(chart()?.ok).toBe(false)
    self.dispatchEvent(new Event('online'))
    await quiet()
    state.come('rare')
    expect((await answered(behind)).ok, 'asked before the person could hear of it').toBe(false)
    expect((await ask(type('b'))).ok).toBe(false)
    expect((await ask(execute('chart.insert', { text: '#' }))).ok).toBe(true)
    expect((await ask(type('c'))).ok).toBe(true)
    expect(state.did).toEqual(['chart.insert', 'typeKeys'])
  })

  it('takes a command that looks for something as saying where only when it found it', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    const gone = goneOf(state)
    state.find = 'here'
    for (const command of ['edit.find', 'select.text']) {
      expect((await gone(send(press(150))))?.ok).toBe(false)
      expect((await ask(execute(command, { text: 'nowhere' }))).ok).toBe(true)
      expect((await ask(type('b'))).ok, `${command} found nothing`).toBe(false)
      expect((await ask(execute(command, { text: 'here' }))).ok).toBe(true)
      expect((await ask(type('c'))).ok, `${command} found it`).toBe(true)
    }
    expect((await gone(send(press(150))))?.ok).toBe(false)
    expect((await ask(type('d'))).ok).toBe(false)
    // What takes a step back is no writing either, and shows where that was.
    const reads = state.asked.length
    const undo = send(execute('edit.undo'))
    await vi.waitFor(() => expect(state.asked.length).toBeGreaterThan(reads))
    state.come('rare')
    expect((await answered(undo)).ok).toBe(true)
    expect((await ask(type('e'))).ok).toBe(true)
  })

  it('has the page hear what the engine asks of it while a press is looked at', async () => {
    const state = await opened(false)
    await ask(draw)
    state.come('edit')
    await vi.waitFor(() => expect(state.asked).toEqual(['edit', 'rare']))
    state.requests = [{ kind: 'status', text: 'Not found' }]
    const requests = (answer: KitEngineResponse) => answer.ok === true && (answer.value as { value: { requests: unknown[] } }).value.requests
    expect(requests(await ask(press(50)))).toEqual([{ kind: 'status', text: 'Not found' }])
    expect(requests(await ask(press(50))), 'once').toEqual([])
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
