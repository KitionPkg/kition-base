import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PackGate, packGate, type EnginePacks } from './enginePacks'
import type { KitEngineRequest } from './kitEngine'

/** An engine's packs that come when the test says so (`come`), or are refused (`fail`). */
function fakePacks() {
  const ready = new Set<string>()
  const asked: string[] = []
  const waiting = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
  const packs: EnginePacks = {
    names: ['edit', 'rare'],
    runs: { core: ['edit.copy', 'contextMenu'], edit: ['typeKeys', 'format.bold', 'save'] },
    ready: (name) => ready.has(name),
    load(name) {
      asked.push(name)
      return new Promise((resolve, reject) => waiting.set(name, { resolve, reject }))
    },
  }
  return {
    packs,
    asked,
    come(name: string) {
      ready.add(name)
      waiting.get(name)!.resolve()
    },
    fail: (name: string) => waiting.get(name)!.reject(new Error('HTTP 404')),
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
    expect(new PackGate(packs).wait(draw, false)).toBe(null)
    expect(asked).toEqual([])
  })

  it('answers who only looks at the document with the first pack, and reads a later one only for what needs it', async () => {
    const { packs, asked, come } = fakePacks()
    const gate = new PackGate(packs)
    expect(gate.wait(execute('edit.copy'), true)).toBe(null)
    expect(gate.wait(invoke('contextMenu'), true)).toBe(null)
    await settle()
    expect(asked).toEqual([])
    const exported = gate.wait(execute('file.export'), true)
    expect(exported).not.toBe(null)
    await settle()
    expect(asked).toEqual(['edit'])
    come('edit')
    await settle()
    expect(asked).toEqual(['edit', 'rare'])
    come('rare')
    await exported
    expect(gate.wait(execute('file.export'), true)).toBe(null)
  })

  it('has everyday editing wait for its pack alone', async () => {
    const { packs, asked, come } = fakePacks()
    const gate = new PackGate(packs)
    const typed = gate.wait(invoke('typeKeys'), false)
    // Who edits has the first pack's own work wait too: nothing may stop the worker to read a pack at once.
    expect(gate.wait(execute('edit.copy'), false)).not.toBe(null)
    await settle()
    come('edit')
    await typed
    await settle()
    expect(asked).toEqual(['edit'])
    expect(gate.wait(invoke('typeKeys'), false)).toBe(null)
  })

  it('keeps the order: what is asked after a request that waits comes after it', async () => {
    const { packs, come } = fakePacks()
    const gate = new PackGate(packs)
    const done: string[] = []
    void gate.wait(execute('chart.insert'), false)!.then(() => done.push('chart.insert'))
    void gate.wait(invoke('typeKeys'), false)!.then(() => done.push('typeKeys'))
    await settle()
    come('edit')
    await settle()
    expect(done, 'typing needs only the pack that came, and still waits behind the chart').toEqual([])
    come('rare')
    await settle()
    expect(done).toEqual(['chart.insert', 'typeKeys'])
    expect(gate.wait(invoke('typeKeys'), false)).toBe(null)
  })

  it('reads a pack again that could not be had, later each time, and at once when the connection is back', async () => {
    const { packs, asked, come, fail } = fakePacks()
    const gate = new PackGate(packs)
    let done = false
    void gate.wait(invoke('typeKeys'), false)!.then(() => (done = true))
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
    void gate.wait(invoke('typeKeys'), false)
    await settle()
    come('edit')
    await settle()
    come('rare')
    await settle()
    expect(asked).toEqual(['edit', 'rare'])
  })
})
