import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PackGate, packGate, type EnginePacks, type HasMember } from './enginePacks'
import type { KitEngineRequest } from './kitEngine'
import { KitEngineRefusal } from './refusal'

/** An engine's packs that come when the test says so (`come`), or are refused (`fail`). */
function fakePacks() {
  const ready = new Set<string>()
  const asked: string[] = []
  const waiting = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
  const signals: AbortSignal[] = []
  const packs: EnginePacks = {
    names: ['edit', 'rare'],
    runs: { core: ['edit.copy', 'contextMenu', 'invalidValues', 'version', 'receiveLive', 'editorState'], edit: ['typeKeys', 'format.bold', 'save', 'snapshot', 'blobs', 'restoreEditorState'] },
    ready: (name) => ready.has(name),
    load(name, signal) {
      if (ready.has(name)) return Promise.resolve()
      asked.push(name)
      return new Promise((resolve, reject) => {
        waiting.set(name, { resolve, reject })
        signals.push(signal!)
        signal!.addEventListener('abort', () => reject(new Error('aborted')))
      })
    },
  }
  return {
    packs,
    asked,
    signals,
    come(name: string) {
      ready.add(name)
      waiting.get(name)!.resolve()
    },
    fail: (name: string, gone = false) => waiting.get(name)!.reject(Object.assign(new Error(gone ? 'HTTP 404' : 'HTTP 503'), gone ? { gone } : {})),
  }
}

const execute = (command: string): KitEngineRequest => ({ method: 'execute', command, params: {} }) as KitEngineRequest
const invoke = (name: string): KitEngineRequest => ({ method: 'invoke', name, args: [] })
const draw: KitEngineRequest = { method: 'render', x: 0, y: 0, scale: 1, width: 1, height: 1 }
/** The wait of a request for what it needs; null when it can run now. */
function waitOf(gate: PackGate, request: KitEngineRequest, readOnly: boolean, keep: boolean, has: HasMember = () => true, signal?: AbortSignal) {
  const names = gate.needs(request, readOnly, has)
  return names.length ? gate.read(names, keep, signal) : null
}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('PackGate', () => {
  it('has nothing for an engine in one piece', () => {
    expect(packGate({})).toBe(null)
  })

  it('draws at once and reads nothing for it', () => {
    const { packs, asked } = fakePacks()
    expect(waitOf(new PackGate(packs), draw, false, false)).toBe(null)
    expect(asked).toEqual([])
  })

  it('answers who only looks at the document with the first pack, and reads a later one only for what needs it', async () => {
    const { packs, asked, come } = fakePacks()
    const gate = new PackGate(packs)
    expect(waitOf(gate, execute('edit.copy'), true, false)).toBe(null)
    expect(waitOf(gate, invoke('contextMenu'), true, false)).toBe(null)
    await settle()
    expect(asked).toEqual([])
    const exported = waitOf(gate, execute('file.export'), true, false)
    expect(exported).not.toBe(null)
    await settle()
    expect(asked).toEqual(['edit'])
    come('edit')
    await settle()
    expect(asked).toEqual(['edit', 'rare'])
    come('rare')
    await exported
    expect(waitOf(gate, execute('file.export'), true, false)).toBe(null)
  })

  it('has everyday editing wait for its pack alone', async () => {
    const { packs, asked, come } = fakePacks()
    const gate = new PackGate(packs)
    const typed = waitOf(gate, invoke('typeKeys'), false, true)
    // Who edits has the first pack's own work wait too: nothing may stop the worker to read a pack at once.
    expect(waitOf(gate, execute('edit.copy'), false, false)).not.toBe(null)
    await settle()
    come('edit')
    await typed
    await settle()
    expect(asked).toEqual(['edit'])
    expect(waitOf(gate, invoke('typeKeys'), false, true)).toBe(null)
  })

  it('knows what a request asks of the engine', () => {
    const { packs } = fakePacks()
    const gate = new PackGate(packs)
    const now = (request: KitEngineRequest) => waitOf(gate, request, true, false) === null
    expect(now({ method: 'invalidValues' })).toBe(true)
    expect(now({ method: 'modelVersion' })).toBe(true)
    // One member of what it does is in a later pack.
    expect(now({ method: 'liveReceive', seq: 1, changes: new ArrayBuffer(0), blobs: new ArrayBuffer(0) } as unknown as KitEngineRequest)).toBe(false)
    expect(now({ method: 'kdmStateSnapshot' })).toBe(false)
    expect(gate.looks('contextMenu')).toBe(true)
    expect(gate.looks('typeKeys')).toBe(false)
  })

  it('has what no recorded work ran wait for every pack, also beside something it knows', async () => {
    const { packs } = fakePacks()
    const gate = new PackGate(packs)
    const has: HasMember = (name) => name !== 'agentCommands'
    expect(gate.needs({ method: 'check', agent: true }, true, has), 'the agent has its own check').toEqual(['edit', 'rare'])
    expect(gate.needs({ method: 'check' }, true, has)).toEqual(['edit', 'rare'])
    expect(gate.needs({ method: 'invalidValues' }, true, () => false), 'an engine without it is not asked').toEqual([])
    expect(gate.needs({ method: 'kdmStateDocId' }, false, has)).toEqual([])
    expect(gate.needs({ method: 'saveWithKdmState' }, false, has)).toEqual(['edit'])
  })

  it('has a single press on text go by its pack alone, and every other press wait for all of them', () => {
    const { packs, come } = fakePacks()
    const gate = new PackGate({ ...packs, runs: { ...packs.runs, edit: [...packs.runs.edit!, 'pointer'] } })
    const arrive = (name: string) => {
      void packs.load(name, new AbortController().signal)
      come(name)
    }
    const none = { shift: false, alt: false, command: false, control: false, space: false }
    /** Text, then what is selected of it, then an object. */
    const cursorAt = ({ x }: Readonly<Record<string, unknown>>) => (x === 10 ? 'text' : x === 20 ? 'default' : 'move')
    const needs = (event: object) => gate.needs({ method: 'tool', name: 'pointer', args: [JSON.stringify({ x: 10, y: 20, zoom: 2, mods: none, ...event })], settled: true }, false, () => true, cursorAt)
    // Only its pack tells what is under the pointer.
    expect([needs({ action: 'down' }), needs({ action: 'down', x: 500 }), needs({ action: 'move' })]).toEqual([['edit'], ['edit'], ['edit']])
    arrive('edit')
    for (const event of [{ action: 'down' }, { action: 'down', clicks: 1 }, { action: 'move', x: 500 }, { action: 'drag', x: 500, mods: { ...none, alt: true } }, { action: 'up', x: 500 }, { action: 'down', x: 20 }, { action: 'up', x: 20 }]) expect(needs(event), JSON.stringify(event)).toEqual([])
    for (const event of [{ action: 'down', clicks: 2 }, { action: 'doubleClick' }, { action: 'down', x: 500 }, { action: 'down', button: 'secondary' }, { action: 'down', mods: { ...none, command: true } }, { action: 'new' }]) expect(needs(event), JSON.stringify(event)).toEqual(['rare'])
    expect(gate.needs({ method: 'tool', name: 'pointer', args: [], settled: true }, false, () => true, cursorAt)).toEqual(['rare'])
    // A drag of the selected text carries it elsewhere; one from anywhere else selects.
    expect([needs({ action: 'down', x: 20 }), needs({ action: 'drag', x: 30 }), needs({ action: 'up', x: 30 })]).toEqual([[], ['rare'], []])
    expect([needs({ action: 'down' }), needs({ action: 'drag', x: 30 })]).toEqual([[], []])
    arrive('rare')
    expect(needs({ action: 'doubleClick' })).toEqual([])
  })

  it('has a key with Cmd or Ctrl held wait for every pack: it runs a command', () => {
    const { packs } = fakePacks()
    const gate = new PackGate({ ...packs, runs: { ...packs.runs, edit: [...packs.runs.edit!, 'toolKey'] } })
    const needs = (mods: object) => gate.needs({ method: 'tool', name: 'toolKey', args: ['Enter', JSON.stringify({ shift: false, alt: false, command: false, control: false, ...mods }), 1], settled: true }, false, () => true)
    expect([needs({}), needs({ shift: true, alt: true })]).toEqual([['edit'], ['edit']])
    expect([needs({ command: true }), needs({ control: true })]).toEqual([['edit', 'rare'], ['edit', 'rare']])
  })

  it('ends the wait of a document that is closed', async () => {
    const { packs, come } = fakePacks()
    const gate = new PackGate(packs)
    const closing = new AbortController()
    const typed = outcome(waitOf(gate, invoke('typeKeys'), false, true, undefined, closing.signal))
    const other = outcome(waitOf(gate, invoke('typeKeys'), false, true))
    await settle()
    closing.abort()
    await settle()
    expect((typed.what as Error).message).toBe('the document was closed')
    expect(outcome(gate.read(['edit'], true, closing.signal)).what).toBe('waits')
    come('edit')
    await settle()
    expect(other.what).toBe('done')
  })

  it('stops reading in the background what the server has no more, until the connection is back', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    gate.readAll()
    await settle()
    await failing(() => fail('edit', true), asked, 5)
    expect(asked, 'the next one is tried').toEqual([...Array<string>(5).fill('edit'), 'rare'])
    come('rare')
    await settle()
    gate.readAll()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked, 'nothing is read for good').toHaveLength(6)
    gate.retry()
    gate.readAll()
    await settle()
    expect(asked).toHaveLength(7)
  })

  it('tells who waits of a pack that came another way', async () => {
    const { packs, asked, fail, come } = fakePacks()
    const gate = new PackGate(packs)
    const typed = outcome(waitOf(gate, invoke('typeKeys'), false, true))
    await settle()
    fail('edit')
    await settle()
    come('edit')
    gate.look()
    await settle()
    expect(typed.what).toBe('done')
    expect(asked).toEqual(['edit'])
  })

  it('reads a pack again that could not be had, later each time, and at once when the connection is back', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    let done = false
    void waitOf(gate, invoke('typeKeys'), false, true)!.then(() => (done = true))
    await settle()
    fail('edit')
    await vi.advanceTimersByTimeAsync(999)
    expect(asked).toEqual(['edit'])
    await vi.advanceTimersByTimeAsync(1)
    expect(asked).toEqual(['edit', 'edit'])
    fail('edit')
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked).toHaveLength(2)
    gate.retry()
    await settle()
    expect(asked).toHaveLength(3)
    expect(done).toBe(false)
    come('edit')
    await settle()
    expect(done).toBe(true)
  })

  it('reads each pack once however many ask', async () => {
    const { packs, asked, come } = fakePacks()
    const gate = new PackGate(packs)
    gate.readAll()
    gate.readAll()
    void waitOf(gate, invoke('typeKeys'), false, true)
    await settle()
    come('edit')
    await settle()
    come('rare')
    await settle()
    expect(asked).toEqual(['edit', 'rare'])
  })

  /** Has the pack fail `times` times, each when it is asked for. */
  async function failing(fail: () => void, asked: string[], times: number) {
    for (let time = 0; time < times; time++) {
      const before = asked.length
      fail()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(asked.length).toBeLessThanOrEqual(before + 1)
    }
  }
  const outcome = (wait: Promise<void> | null) => {
    const told: { what: 'waits' | 'done' | Error } = { what: 'waits' }
    wait!.then(() => (told.what = 'done'), (error: Error) => (told.what = error))
    return told
  }

  it('refuses what can be asked again once its pack failed often enough, and keeps what would be lost', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    const asking = outcome(waitOf(gate, execute('edit.copy'), false, false))
    const typed = outcome(waitOf(gate, invoke('typeKeys'), false, true))
    await settle()
    await failing(() => fail('edit'), asked, 4)
    expect([asking.what, typed.what]).toEqual(['waits', 'waits'])
    await failing(() => fail('edit'), asked, 4)
    expect(asking.what).toBeInstanceOf(KitEngineRefusal)
    expect(typed.what).toBe('waits')
    // The next is refused by one more try, made at once.
    const next = outcome(waitOf(gate, execute('edit.copy'), false, false))
    await settle()
    fail('edit')
    await settle()
    expect(next.what).toBeInstanceOf(KitEngineRefusal)
    await vi.advanceTimersByTimeAsync(30_000)
    come('edit')
    await settle()
    expect(typed.what).toBe('done')
  })

  it('refuses what needs a later pack that cannot be had, also of a person, so the rest goes on', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    const chart = outcome(waitOf(gate, execute('chart.insert'), false, true))
    await settle()
    come('edit')
    await settle()
    await failing(() => fail('rare'), asked, 4)
    expect(chart.what).toBe('waits')
    await failing(() => fail('rare'), asked, 1)
    expect(chart.what).toBeInstanceOf(KitEngineRefusal)
    expect((chart.what as KitEngineRefusal).message).toContain('try again once there is a connection')
  })

  it('refuses everything when the server has the pack no more, and reads it when asked again', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    const typed = outcome(waitOf(gate, invoke('typeKeys'), false, true))
    await settle()
    await failing(() => fail('edit', true), asked, 5)
    expect(typed.what).toBeInstanceOf(KitEngineRefusal)
    expect((typed.what as Error).message).toContain('load the page again')
    expect(asked, 'nobody waits for it now').toHaveLength(5)
    const again = outcome(waitOf(gate, invoke('typeKeys'), false, true))
    await settle()
    come('edit')
    await settle()
    expect(again.what).toBe('done')
  })

  it('tries once for a pack it found gone before, and as often as at first when the connection was away since', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    const missed = async (tries: number, gone: boolean) => {
      const before = asked.length
      const wait = outcome(waitOf(gate, invoke('typeKeys'), false, true))
      await settle()
      await failing(() => fail('edit', gone), asked, tries - 1)
      expect(wait.what).toBe('waits')
      fail('edit', gone)
      await settle()
      expect(asked).toHaveLength(before + tries)
      return wait.what
    }
    expect(await missed(5, true)).toBeInstanceOf(KitEngineRefusal)
    expect(await missed(1, true)).toBeInstanceOf(KitEngineRefusal)
    expect(await missed(1, false), 'a server that only fails now may have it after all').toBe('waits')
    await vi.advanceTimersByTimeAsync(30_000)
    fail('edit', true)
    await settle()
    gate.retry()
    expect(await missed(5, true)).toBeInstanceOf(KitEngineRefusal)
    const last = outcome(waitOf(gate, invoke('typeKeys'), false, true))
    await settle()
    come('edit')
    await settle()
    expect(last.what).toBe('done')
  })

  it('ends a read that stands still, and gives the next one longer', async () => {
    const { packs, asked, signals, come } = fakePacks()
    const typed = outcome(waitOf(new PackGate(packs), invoke('typeKeys'), false, true))
    await vi.advanceTimersByTimeAsync(59_999)
    expect(signals[0]!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signals[0]!.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked).toEqual(['edit', 'edit'])
    await vi.advanceTimersByTimeAsync(119_999)
    expect(signals[1]!.aborted).toBe(false)
    come('edit')
    await vi.advanceTimersByTimeAsync(300_000)
    expect(typed.what).toBe('done')
    expect(signals[1]!.aborted).toBe(false)
  })
})
