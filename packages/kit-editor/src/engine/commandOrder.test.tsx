// @vitest-environment jsdom
/**
 * A command (a shortcut, a menu) waits for the engine tool events still waiting on the page: the
 * tools send their events one at a time, so with a slow engine Shift+Arrow keys pile up, and Cmd+B
 * pressed right after them must reach the engine after them, or it formats part of the selection.
 */
import { act, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useEngineTools, type EngineToolResponse } from './engineTools'
import type { KitHost } from './kitHost'
import type { KitModuleManifest } from './kitModule'
import { aroundTool, useKitDocument } from './useKitDocument'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const fake = vi.hoisted(() => ({ engine: null as unknown }))
vi.mock('./kitEngine', () => ({ KitEngine: { open: async () => fake.engine } }))
vi.mock('./kdmState', () => ({ kdmStateToOpen: async () => null, writeWithKdmState: async () => null }))

const TEXT: EngineToolResponse = { requests: [], overlays: [], cursor: 'text', busy: false, wantsText: true }

/** An engine whose every answer takes a while, as a loaded worker's does; `posted` is what reached it, in order. */
function slowEngine(delay: number) {
  const posted: string[] = []
  const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), delay))
  const engine = {
    info: { revision: 0, dirty: false, width: 1, height: 1, canUndo: false, canRedo: false, inspected: {} },
    posted,
    tool: vi.fn((name: string, args: unknown[]) => {
      posted.push(name === 'toolKey' || name === 'selectTool' ? `${name} ${String(args[0])}` : name)
      return later({ value: name === 'tools' ? [] : name === 'tool' ? '' : TEXT, changed: false })
    }),
    execute: vi.fn((command: string) => {
      posted.push(`execute ${command}`)
      return later(null)
    }),
    disabledCommands: vi.fn(() => {
      posted.push('disabledCommands')
      return later([] as string[])
    }),
    serialize: vi.fn(() => {
      posted.push('save')
      return later({ bytes: new Uint8Array(), revision: 0 })
    }),
    markSaved: vi.fn(() => later(undefined)),
    dispose: vi.fn(),
  }
  fake.engine = engine
  return engine
}

const host: KitHost = { read: async () => ({ bytes: new ArrayBuffer(1), stamp: null }), stamp: async () => null, write: async () => null } as unknown as KitHost
const manifest = { kitId: 'kit.test' } as KitModuleManifest

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

/** The document alone, as a kit without engine tools has it. */
async function mountDocument() {
  const engine = slowEngine(5)
  const current = {} as { session: ReturnType<typeof useKitDocument<null>> }
  function Probe() {
    current.session = useKitDocument(host, manifest, 'a.kit', false, () => null)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
  cleanups.push(() => act(() => root.unmount()))
  return { engine, current }
}

type Session = ReturnType<typeof useKitDocument<null>>

/** `around`: the editor's own call around the document's `tool`, as one that takes leases before a key has it. */
async function mount(around?: (session: Session) => Session['tool'], prepare?: (engine: ReturnType<typeof slowEngine>) => void) {
  const engine = slowEngine(5)
  prepare?.(engine)
  const current = {} as { session: ReturnType<typeof useKitDocument<null>>; tools: ReturnType<typeof useEngineTools> }
  function Probe() {
    const session = useKitDocument(host, manifest, 'a.kit', false, () => null)
    current.session = session
    const { tool, inOrder } = session
    const own = useMemo(() => (around ? around({ tool, inOrder } as Session) : tool), [tool, inOrder])
    current.tools = useEngineTools(own, session.doc != null, session.change, { initial: 'text' })
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  // The text tool is chosen and answers that it takes text.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
  cleanups.push(() => act(() => root.unmount()))
  return { engine, current }
}

const shiftRight = { key: 'ArrowRight', shiftKey: true, altKey: false, metaKey: false, ctrlKey: false }

describe('commands after engine tool events', () => {
  it('acknowledges a completed tool switch before starting a newer command', async () => {
    const { engine, current } = await mount()
    engine.posted.length = 0
    let release!: () => void
    engine.tool.mockImplementationOnce((name: string) => {
      engine.posted.push(name)
      return new Promise((resolve) => {
        release = () => resolve({ value: { ...TEXT, requests: [{ kind: 'switchTool', id: 'select' }] }, changed: false })
      })
    })
    act(() => current.tools.refresh())
    let ran!: Promise<unknown>
    act(() => { ran = current.session.run('start.next') })
    await act(async () => { release(); await ran })
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(engine.posted.slice(0, 3)).toEqual(['toolState', 'selectTool select', 'execute start.next'])
    expect(engine.posted.filter((entry) => entry === 'selectTool select')).toHaveLength(1)
    expect(current.tools.active).toBe('select')
  })

  it('runs a shortcut after the Shift+Arrow keys pressed before it', async () => {
    const { engine, current } = await mount()
    expect(current.tools.wantsText).toBe(true)
    engine.posted.length = 0
    let ran: Promise<unknown> = Promise.resolve()
    await act(async () => {
      for (let index = 0; index < 4; index += 1) expect(current.tools.keyDown(shiftRight)).toBe(true)
      ran = current.session.run('format.bold', {})
      await ran
    })
    // (The tools then ask for their state after the change.)
    expect(engine.posted.slice(0, 5)).toEqual(['toolKey ArrowRight', 'toolKey ArrowRight', 'toolKey ArrowRight', 'toolKey ArrowRight', 'execute format.bold'])
  })

  it('runs a command at once when no tool event is waiting', async () => {
    const { engine, current } = await mount()
    engine.posted.length = 0
    await act(async () => {
      const ran = current.session.run('format.bold', {})
      // Sent in the same tick, ahead of anything that comes after it.
      expect(engine.posted).toEqual(['execute format.bold'])
      expect(current.tools.keyDown(shiftRight)).toBe(true)
      await ran
    })
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(engine.posted.slice(0, 2)).toEqual(['execute format.bold', 'toolKey ArrowRight'])
  })

  it('sets no state from an engine answer that arrives after the editor closed', async () => {
    const { current } = await mount()
    // The tools' state request is out when the editor closes; its answer comes 5 ms later.
    act(() => current.tools.refresh())
    cleanups.pop()!()
    // React reads `window.event` for each state update: after a test's DOM is torn down that
    // threw "window is not defined" as an unhandled rejection.
    const read = vi.spyOn(window, 'event', 'get')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
  })

  it('holds the keys and commands after a decision made with the engine behind it', async () => {
    // F8 bound to a command the list read after the last change still calls disabled: the frame
    // asks the engine and runs it (`runWhenEnabled`); `a` and Cmd+B pressed meanwhile come after.
    const { engine, current } = await mount()
    engine.posted.length = 0
    const typed = { key: 'a', shiftKey: false, altKey: false, metaKey: false, ctrlKey: false }
    await act(async () => {
      const decided = current.session.inOrder(async () => {
        await engine.disabledCommands()
        return current.session.run('mark.put', {}, null, { inOrder: true })
      })
      expect(current.tools.keyDown(typed)).toBe(true)
      const bold = current.session.run('format.bold', {})
      await Promise.all([decided, bold])
    })
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(engine.posted.slice(0, 4)).toEqual(['disabledCommands', 'execute mark.put', 'toolText', 'execute format.bold'])
  })

  it('holds the commands after a decision made with the engine behind it without engine tools too', async () => {
    const { engine, current } = await mountDocument()
    engine.posted.length = 0
    await act(async () => {
      const decided = current.session.inOrder(async () => {
        await engine.disabledCommands()
        return current.session.run('mark.put', {}, null, { inOrder: true })
      })
      const bold = current.session.run('format.bold', {})
      const italic = current.session.run('format.italic', {})
      await Promise.all([decided, bold, italic])
    })
    expect(engine.posted).toEqual(['disabledCommands', 'execute mark.put', 'execute format.bold', 'execute format.italic'])
  })

  it('decides an Enter the last answer does not take once the events before it are answered', async () => {
    // The click that starts a text frame is still on its way: the answer before it takes no text.
    const { engine, current } = await mount()
    const NO_TEXT: EngineToolResponse = { ...TEXT, wantsText: false }
    engine.tool.mockImplementationOnce((name: string) => {
      engine.posted.push(name)
      return new Promise((resolve) => setTimeout(() => resolve({ value: NO_TEXT, changed: false }), 5))
    })
    act(() => current.tools.refresh())
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(current.tools.wantsText).toBe(false)
    engine.posted.length = 0
    const enter = { key: 'Enter', shiftKey: false, altKey: false, metaKey: false, ctrlKey: false }
    // A held key goes to the page again once the events before it are answered, as the frame's keys do.
    const page = (event: KeyboardEvent) => current.tools.keyDown(event)
    document.body.addEventListener('keydown', page)
    cleanups.push(() => document.body.removeEventListener('keydown', page))
    await act(async () => {
      // The click: its answer takes text.
      current.tools.canvasTool.doubleClick?.({ x: 1, y: 1, pressure: 1 } as never, { viewport: { view: { zoom: 1 } } } as never)
      expect(current.tools.keyDown(enter)).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    expect(engine.posted.slice(0, 2)).toEqual(['pointer', 'toolKey Enter'])
  })

  it('saves after the keys pressed before Save, so the file holds them', async () => {
    const { engine, current } = await mount()
    engine.posted.length = 0
    await act(async () => {
      for (let index = 0; index < 3; index += 1) expect(current.tools.keyDown(shiftRight)).toBe(true)
      await current.session.save()
    })
    expect(engine.posted.slice(0, 4)).toEqual(['toolKey ArrowRight', 'toolKey ArrowRight', 'toolKey ArrowRight', 'save'])
  })

  it('holds what is typed while the engine waits for a part of itself, and a click alone holds nothing', async () => {
    const { engine, current } = await mount()
    const waits = Object.assign(engine, { held: { waiting: 0, refused: 0 }, listeners: new Set<() => void>(), onResources: (listener: () => void) => (waits.listeners.add(listener), () => void waits.listeners.delete(listener)) })
    // The document is opened again, now by an engine that can wait.
    await act(async () => current.session.reopen())
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
    const tell = (waiting: number) => act(async () => {
      waits.held = { ...waits.held, waiting }
      for (const listener of [...waits.listeners]) listener()
    })
    let come!: () => void
    engine.tool.mockImplementationOnce((name: string) => {
      engine.posted.push(name)
      return new Promise((resolve) => (come = () => resolve({ value: TEXT, changed: false })))
    })
    engine.posted.length = 0
    await act(async () => current.tools.canvasTool.doubleClick?.({ x: 1, y: 1, pressure: 1 } as never, { viewport: { view: { zoom: 1 } } } as never))
    await tell(1)
    expect(current.session.held, 'nothing is typed yet').toBe(false)
    // A letter pressed behind the click is kept until the click is answered: the click decides where it goes.
    const letter = { key: 'Q', shiftKey: true, altKey: false, metaKey: false, ctrlKey: false }
    await act(async () => void expect(current.tools.keyDown(letter)).toBe(true))
    expect(current.session.held, 'a letter waits').toBe(true)
    await act(async () => void current.tools.keyDown(shiftRight))
    await act(async () => void current.session.inOrder(async () => void engine.posted.push('typed')))
    expect(engine.posted, 'they wait on the page, where the engine knows nothing of them').toEqual(['pointer'])
    expect(current.session.held).toBe(true)
    let saved!: Promise<unknown>
    act(() => void (saved = current.session.save()))
    await tell(0)
    expect(current.session.held, 'the engine has none of it before the click is answered').toBe(true)
    await act(async () => {
      come()
      await saved
    })
    expect(engine.posted.slice(0, 5)).toEqual(['pointer', 'toolText', 'toolKey ArrowRight', 'typed', 'save'])
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(current.session.held).toBe(false)
  })

  it("keeps the order, and holds what is typed, with an editor's own call around the tool", async () => {
    const asked: string[] = []
    // It asks the engine which objects a key would touch before it sends the key.
    const { engine, current } = await mount(({ tool, inOrder }) => aroundTool(tool, ((name, args, settled) => name !== 'toolKey' ? tool(name, args, settled) : inOrder(async () => {
      asked.push('scopes')
      await new Promise((resolve) => setTimeout(resolve, 5))
      return tool(name, args, settled)
    })) as Session['tool']))
    Object.assign(engine, { held: { waiting: 1, refused: 0 } })
    engine.posted.length = 0
    await act(async () => {
      for (let index = 0; index < 3; index += 1) expect(current.tools.keyDown(shiftRight)).toBe(true)
      void current.session.run('format.bold', {})
    })
    expect(current.session.held, 'the engine has not been given all of it').toBe(true)
    await act(async () => void (await current.session.save()))
    expect(engine.posted.filter((what) => what !== 'toolState').slice(0, 5)).toEqual(['toolKey ArrowRight', 'toolKey ArrowRight', 'toolKey ArrowRight', 'execute format.bold', 'save'])
    expect(asked).toHaveLength(3)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(current.session.held).toBe(false)
  })

  it("holds a person's command that waits on the page behind a click, but not one that changes nothing", async () => {
    const { engine, current } = await mount()
    Object.assign(engine, { held: { waiting: 1, refused: 0 }, commands: async () => [{ id: 'edit.copy', mutates: false }, { id: 'edit.paste', mutates: true }] })
    await act(async () => void (await current.session.commands()))
    let come!: () => void
    engine.tool.mockImplementationOnce((name: string) => {
      engine.posted.push(name)
      return new Promise((resolve) => (come = () => resolve({ value: TEXT, changed: false })))
    })
    engine.posted.length = 0
    await act(async () => current.tools.canvasTool.doubleClick?.({ x: 1, y: 1, pressure: 1 } as never, { viewport: { view: { zoom: 1 } } } as never))
    await act(async () => void current.session.run('edit.copy'))
    expect(current.session.held).toBe(false)
    await act(async () => void current.session.run('edit.paste', { text: 'x' }))
    expect(current.session.held, 'closing the document now would lose it').toBe(true)
    await act(async () => {
      come()
      await new Promise((resolve) => setTimeout(resolve, 80))
    })
    expect(engine.posted.slice(0, 3)).toEqual(['pointer', 'execute edit.copy', 'execute edit.paste'])
    expect(current.session.held).toBe(false)
  })

  it('does not call a document unsaved for what goes to others while the engine waits', async () => {
    const { engine, current } = await mount()
    let sent!: () => void
    const liveExport = vi.fn(() => new Promise((resolve) => (sent = () => resolve(null))))
    Object.assign(engine, { held: { waiting: 1, refused: 0 }, liveExport, info: { ...engine.info, kdmState: new Uint8Array(1) } })
    let exported!: Promise<unknown>
    act(() => void (exported = current.session.kdmState!.liveExport().catch((error: unknown) => error)))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(liveExport).toHaveBeenCalledOnce()
    expect(current.session.held).toBe(false)
    await act(async () => void current.tools.keyDown(shiftRight))
    expect(current.session.held, 'a key behind it is a person\'s').toBe(true)
    await act(async () => {
      sent()
      await exported
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    expect(current.session.held).toBe(false)
  })

  it("sends an agent's work in its place, and what a person types next without waiting for its answer", async () => {
    const { engine, current } = await mount()
    let done!: (answer: string) => void
    engine.execute.mockImplementationOnce((command: string) => {
      engine.posted.push(`execute ${command}`)
      return new Promise<never>((resolve) => (done = resolve as never))
    })
    engine.posted.length = 0
    let ran!: Promise<unknown>
    await act(async () => {
      current.tools.keyDown(shiftRight)
      ran = current.session.run('chart.insert', {}, null, { origin: { kind: 'agent', id: 'a' } as never })
      current.tools.keyDown(shiftRight)
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    expect(engine.posted.slice(0, 3)).toEqual(['toolKey ArrowRight', 'execute chart.insert', 'toolKey ArrowRight'])
    await act(async () => {
      done('made')
      expect(await ran).toBe('made')
    })
  })

  it('asks for the list of tools again after the next change when it could not be had', async () => {
    let there = false
    const { current } = await mount(undefined, ({ tool }) => {
      const answer = tool.getMockImplementation()!
      tool.mockImplementation((name: string, args: unknown[]) => (name !== 'tools' ? answer(name, args) : there ? Promise.resolve({ value: [{ id: 'text' }], changed: false }) as never : Promise.reject(new Error('not there'))))
    })
    expect(current.tools.tools).toEqual([])
    there = true
    await act(async () => void (await current.session.run('format.bold')))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(current.tools.tools).toEqual([{ id: 'text' }])
  })

  it('does not give what a person did in one document to the one opened after it', async () => {
    const { engine, current } = await mount()
    let closed!: () => void
    engine.tool.mockImplementationOnce((name: string) => {
      engine.posted.push(name)
      return new Promise((_, reject) => (closed = () => reject(new Error('the document was closed'))))
    })
    engine.dispose.mockImplementationOnce(() => closed())
    engine.posted.length = 0
    await act(async () => current.tools.canvasTool.doubleClick?.({ x: 1, y: 1, pressure: 1 } as never, { viewport: { view: { zoom: 1 } } } as never))
    await act(async () => void current.tools.keyDown({ key: 'Q', shiftKey: true, altKey: false, metaKey: false, ctrlKey: false }))
    await act(async () => void current.tools.typeText('uick'))
    let ran!: Promise<unknown>
    act(() => void (ran = current.session.run('format.bold')))
    const refused = expect(ran).rejects.toThrow('closed, or opened again')
    // The person loads the file again.
    const next = slowEngine(5)
    await act(async () => current.session.reopen())
    await refused
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(engine.posted).toEqual(['pointer'])
    expect(next.posted.filter((what) => /toolText|format/.test(what))).toEqual([])
    await act(async () => void current.tools.typeText('new'))
    expect(next.posted.at(-1), 'the new one takes what is typed in it').toBe('toolText')
  })
})
