import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PackGate, packGate, type EnginePacks } from './enginePacks'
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
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('PackGate', () => {
  it('has nothing for an engine in one piece', () => {
    expect(packGate({})).toBe(null)
  })

  it('draws at once and reads nothing for it', () => {
    const { packs, asked } = fakePacks()
    expect(new PackGate(packs).wait(draw, false, false)).toBe(null)
    expect(asked).toEqual([])
  })

  it('answers who only looks at the document with the first pack, and reads a later one only for what needs it', async () => {
    const { packs, asked, come } = fakePacks()
    const gate = new PackGate(packs)
    expect(gate.wait(execute('edit.copy'), true, false)).toBe(null)
    expect(gate.wait(invoke('contextMenu'), true, false)).toBe(null)
    await settle()
    expect(asked).toEqual([])
    const exported = gate.wait(execute('file.export'), true, false)
    expect(exported).not.toBe(null)
    await settle()
    expect(asked).toEqual(['edit'])
    come('edit')
    await settle()
    expect(asked).toEqual(['edit', 'rare'])
    come('rare')
    await exported
    expect(gate.wait(execute('file.export'), true, false)).toBe(null)
  })

  it('has everyday editing wait for its pack alone', async () => {
    const { packs, asked, come } = fakePacks()
    const gate = new PackGate(packs)
    const typed = gate.wait(invoke('typeKeys'), false, true)
    // Who edits has the first pack's own work wait too: nothing may stop the worker to read a pack at once.
    expect(gate.wait(execute('edit.copy'), false, false)).not.toBe(null)
    await settle()
    come('edit')
    await typed
    await settle()
    expect(asked).toEqual(['edit'])
    expect(gate.wait(invoke('typeKeys'), false, true)).toBe(null)
  })

  it('knows what a request asks of the engine', () => {
    const { packs } = fakePacks()
    const gate = new PackGate(packs)
    const now = (request: KitEngineRequest) => gate.wait(request, true, false) === null
    expect(now({ method: 'invalidValues' })).toBe(true)
    expect(now({ method: 'modelVersion' })).toBe(true)
    // One member of what it does is in a later pack.
    expect(now({ method: 'liveReceive', seq: 1, changes: new ArrayBuffer(0), blobs: new ArrayBuffer(0) } as unknown as KitEngineRequest)).toBe(false)
    expect(now({ method: 'kdmStateSnapshot' })).toBe(false)
    expect(gate.looks('contextMenu')).toBe(true)
    expect(gate.looks('typeKeys')).toBe(false)
  })

  it('reads a pack again that could not be had, later each time, and at once when the connection is back', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    let done = false
    void gate.wait(invoke('typeKeys'), false, true)!.then(() => (done = true))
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
    void gate.wait(invoke('typeKeys'), false, true)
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
    const asking = outcome(gate.wait(execute('edit.copy'), false, false))
    const typed = outcome(gate.wait(invoke('typeKeys'), false, true))
    await settle()
    await failing(() => fail('edit'), asked, 4)
    expect([asking.what, typed.what]).toEqual(['waits', 'waits'])
    await failing(() => fail('edit'), asked, 4)
    expect(asking.what).toBeInstanceOf(KitEngineRefusal)
    expect(typed.what).toBe('waits')
    // The next is refused by one more try, made at once.
    const next = outcome(gate.wait(execute('edit.copy'), false, false))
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
    const chart = outcome(gate.wait(execute('chart.insert'), false, true))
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
    const typed = outcome(gate.wait(invoke('typeKeys'), false, true))
    await settle()
    await failing(() => fail('edit', true), asked, 5)
    expect(typed.what).toBeInstanceOf(KitEngineRefusal)
    expect((typed.what as Error).message).toContain('load the page again')
    expect(asked, 'nobody waits for it now').toHaveLength(5)
    const again = outcome(gate.wait(invoke('typeKeys'), false, true))
    await settle()
    come('edit')
    await settle()
    expect(again.what).toBe('done')
  })

  it('ends a read that stands still, and gives the next one longer', async () => {
    const { packs, asked, signals, come } = fakePacks()
    const typed = outcome(new PackGate(packs).wait(invoke('typeKeys'), false, true))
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
