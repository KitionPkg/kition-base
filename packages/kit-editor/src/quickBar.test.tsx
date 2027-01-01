// @vitest-environment jsdom
/** The quick access bar and an element's right-click menu (protocol section 9, UI-C10, UI-C13, UI-C18). */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KitUiHostButton, KitUiPersonal } from '@kition/kit-ui-protocol'
import { CommandButton, KIT_UI_CATALOGS, KitEditorProvider, type KitEditor } from './editor'
import { EditorFrame } from './frame/EditorFrame'
import { catalogTabs } from './frame/menus'
import type { KitCommand } from './engine/kitModule'
import { movedBefore } from './QuickBar'
import type { KitUiDeclaration, MenuRow } from './uiCatalog'
import { EMPTY_UI_CONFIG, type UiConfig } from './uiConfig'
import { createActionRegistry, type KitActions } from './uiElements'
import { createUiStore } from './uiStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// jsdom has no PointerEvent.
class TestPointerEvent extends MouseEvent {
  pointerId: number
  pointerType: string
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init)
    this.pointerId = init.pointerId ?? 1
    this.pointerType = init.pointerType ?? 'mouse'
  }
}
globalThis.PointerEvent ??= TestPointerEvent as unknown as typeof PointerEvent

const command = (id: string, menu: string[], more: Partial<KitCommand> = {}): KitCommand => ({ id, title: id, description: null, group: '', mutates: true, enabled: true, menu, shortcut: null, ...more })
const ENGINE = [command('table.insert', ['Insert']), command('image.insert', ['Insert']), command('format.bold', ['Format'])]
const row = (path: string[], id: string, label: string): MenuRow => ({ path, label, command: id })
const CATALOG = [row(['Insert'], 'table.insert', 'Table'), row(['Insert'], 'image.insert', 'Image'), row(['Insert'], 'kit:colors', 'Colours'), row(['Format'], 'format.bold', 'Bold')]
const TABS = catalogTabs(CATALOG)

let container: HTMLDivElement
let roots: Root[] = []
afterEach(() => {
  for (const root of roots) act(() => root.unmount())
  roots = []
  container?.remove()
  localStorage.clear()
})
function render(node: ReactNode) {
  container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => root.render(node))
}

type Options = { config?: Partial<UiConfig>; keeps?: boolean; disabled?: string[]; actions?: KitActions; declaration?: KitUiDeclaration; children?: ReactNode }
/** An editor in a frame, whose host keeps what the person chooses (`keeps`); answers what it was given to keep. */
function open({ config = {}, keeps = true, disabled = [], actions, declaration, children }: Options = {}) {
  const customize = vi.fn(async (_personal: KitUiPersonal) => undefined)
  const pressed = vi.fn()
  const ui = createUiStore({ ...EMPTY_UI_CONFIG, ...config }, keeps ? customize : null, pressed)
  const strings = KIT_UI_CATALOGS['en-US']
  const editor = {
    session: { doc: { info: { canUndo: true, canRedo: false, dirty: false, revision: 1 } }, dirty: false, saving: false, editedBy: null },
    host: { ui, kit: { id: 'kit.test', version: '1' }, display: 'menus', readOnly: false, init: { locale: 'en-US', capabilities: [], shortcuts: [], document: { path: 'a' } }, declaration: { menus: CATALOG, ...declaration }, peer: { handle() {} }, openAgent: vi.fn() },
    commands: ENGINE,
    canUndo: true,
    canRedo: false,
    byId: new Map(ENGINE.map((item) => [item.id, item])),
    enabled: (id: string) => !disabled.includes(id),
    run: vi.fn(async () => null),
    ask: vi.fn(),
    query: vi.fn(),
    save: vi.fn(async () => undefined),
    dialog: null,
    setDialog: vi.fn(),
    t: (key: string, values: Record<string, string> = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? ''),
    phrase: (english: string) => english,
    testId: 'k',
    actions: createActionRegistry(),
  } as unknown as KitEditor
  if (actions) editor.actions.set({}, actions)
  render(
    <KitEditorProvider editor={editor}>
      <EditorFrame tabs={TABS}>{children}</EditorFrame>
    </KitEditorProvider>,
  )
  return { editor, ui, customize, pressed }
}

const byTestId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = (element: Element | null) => act(async () => void element!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const rightClick = (element: Element | null) => act(async () => void element!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })))
const bar = () => byTestId('k-quick')
/** The bar's buttons in order, `---` for a separator; null when it is not drawn. */
const inBar = () => (bar() ? [...bar()!.children].map((item) => item.getAttribute('data-kit-ui-id') ?? '---') : null)
const quick = (id: string) => bar()!.querySelector<HTMLButtonElement>(`[data-kit-ui-id="${id}"]`)
/** Right-clicks a row of a menu of the frame. */
async function onRow(menu: string, id: string) {
  await click(byTestId(`k-menu-${menu}`))
  await rightClick(document.querySelector(`.kui-popover [data-kit-ui-id="${id}"]`))
}
const offered = () => [...document.querySelectorAll('.kui-hide-menu [role="menuitem"]')].map((item) => item.textContent)
const button = (id: string, place: string): KitUiHostButton => ({ id, place, label: { 'en-US': `Host ${id}` } })

describe('the quick access bar', () => {
  it('is not drawn while it holds nothing, or nothing that can be drawn', () => {
    open()
    expect(bar()).toBeNull()
    open({ config: { layout: { quick: ['command:format.bold', '---', 'command:gone'] }, hide: ['command:format.bold'] } })
    expect(bar()).toBeNull()
  })

  it('draws what the host presets and what the person adds, between the menus and the document actions', () => {
    open({ config: { add: [button('t', 'quick')], layout: { quick: ['command:format.bold', '---', '*'] }, personalLayout: { quick: ['*', '---', 'command:table.insert', '---'] } } })
    expect(inBar()).toEqual(['command:format.bold', '---', 'host:t', '---', 'command:table.insert'])
    const top = [...byTestId('k-top-bar')!.children]
    expect(top.indexOf(bar()!)).toBe(top.findIndex((item) => item.classList.contains('kui-ribbon-end')) - 1)
    expect(bar()!.getAttribute('aria-label')).toBe('Quick access')
  })

  it('presses an element as its menu does, greys what cannot run, and tells the host where its button was pressed', async () => {
    const { editor, pressed } = open({ disabled: ['table.insert'], config: { add: [button('t', 'menu:Insert')], layout: { quick: ['command:format.bold', 'command:table.insert', 'host:t'] } } })
    await click(quick('command:format.bold'))
    expect(editor.run).toHaveBeenCalledWith('format.bold', undefined)
    expect(quick('command:table.insert')!.disabled).toBe(true)
    await click(quick('host:t'))
    expect(pressed).toHaveBeenCalledWith(expect.objectContaining({ id: 't', place: 'quick' }))
  })

  describe('with a row that only a pop-up menu names', () => {
    const declaration = { popups: [{ id: 'popup:cell', label: 'cell', rows: [{ path: [], label: 'Delete row', command: 'kit:delete-row', runs: 'format.bold' }] }] }
    const added = (config: Partial<UiConfig> = {}, disabled: string[] = []) => open({ config: { layout: { quick: ['control:delete-row'] }, ...config }, actions: { 'control:delete-row': { run: () => undefined } }, declaration, disabled })

    it('draws it under its name there', () => {
      added()
      expect(quick('control:delete-row')!.getAttribute('aria-label')).toBe('Delete row')
      expect(quick('control:delete-row')!.disabled).toBe(false)
    })

    it('greys it while the command it ends in cannot run', () => {
      added({}, ['format.bold'])
      expect(quick('control:delete-row')!.disabled).toBe(true)
    })

    it('leaves it out when the host hides that command', () => {
      added({ hide: ['command:format.bold'] })
      expect(bar()).toBeNull()
    })
  })

  it('leaves out a control that a menu draws whole', () => {
    open({ config: { layout: { quick: ['control:colors', 'command:format.bold'] } }, actions: { 'control:colors': { run: () => undefined, render: () => 'grid' } } })
    expect(inBar()).toEqual(['command:format.bold'])
  })
})

describe('dragging along the bar', () => {
  const layout = { quick: ['command:format.bold', '---', 'command:table.insert', 'command:gone', 'command:image.insert'] }
  /** Lays the bar's buttons out 40 px wide, 50 px apart, and answers how to point at them. */
  function pointer() {
    const box = (left: number, width: number) => ({ left, width, top: 0, bottom: 28, right: left + width, height: 28 }) as DOMRect
    const place = () => {
      bar()!.getBoundingClientRect = () => box(0, 400)
      bar()!.querySelectorAll('[data-kit-ui-id]').forEach((item, index) => (item.getBoundingClientRect = () => box(index * 50, 40)))
    }
    const send = (type: string, target: Element, x: number, more: PointerEventInit = {}) => {
      place()
      return act(async () => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, buttons: type === 'pointerup' ? 0 : 1, ...more })))
    }
    return {
      press: (id: string, more?: PointerEventInit) => send('pointerdown', quick(id)!, 0, more),
      move: (x: number, more?: PointerEventInit) => send('pointermove', bar()!, x, more),
      release: (x: number, more?: PointerEventInit) => send('pointerup', bar()!, x, more),
    }
  }

  it('moves a button before another or to the end, and keeps what is not drawn now', async () => {
    const { customize, editor } = open({ config: { layout } })
    const { press, move, release } = pointer()
    await press('command:image.insert')
    await move(10)
    expect(quick('command:format.bold')!.getAttribute('data-drop')).toBe('before')
    expect(quick('command:image.insert')!.getAttribute('data-drop')).toBe('moving')
    await release(10)
    expect(inBar()).toEqual(['command:image.insert', 'command:format.bold', '---', 'command:table.insert'])
    expect(customize).toHaveBeenLastCalledWith({ hide: [], layout: { quick: ['command:image.insert', 'command:format.bold', '---', 'command:table.insert', 'command:gone'] } })
    // The click that ends a drag presses nothing; the next one does.
    await click(quick('command:format.bold'))
    expect(editor.run).not.toHaveBeenCalled()
    await click(quick('command:format.bold'))
    expect(editor.run).toHaveBeenCalledTimes(1)
    await press('command:image.insert')
    await move(200)
    expect(quick('command:table.insert')!.getAttribute('data-drop')).toBe('after')
    await release(200)
    // As the host has it again: nothing of the person's is left to keep.
    expect(customize).toHaveBeenLastCalledWith({ hide: [] })
  })

  it('changes nothing where the button was, off the bar, after Escape, for a small move, or for a finger', async () => {
    const { customize } = open({ config: { layout } })
    const { press, move, release } = pointer()
    await press('command:table.insert')
    // Past the middle of the button before it, and short of the one after: its own place.
    for (const x of [30, 60, 110]) await move(x)
    expect(quick('command:format.bold')!.getAttribute('data-drop')).toBeNull()
    await release(110)
    await press('command:table.insert')
    await move(10)
    await move(10, { clientY: 300 })
    await release(10, { clientY: 300 })
    await press('command:table.insert')
    await move(10)
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(bar()!.querySelector('[data-drop]')).toBeNull()
    await move(10)
    await release(10)
    await press('command:table.insert')
    await move(2)
    expect(bar()!.querySelector('[data-drop]')).toBeNull()
    await release(2)
    await press('command:table.insert', { pointerType: 'touch' })
    await move(10)
    await release(10)
    // Let go outside the window: the next move without a button down ends it.
    await press('command:table.insert')
    await move(10)
    await move(10, { buttons: 0 })
    expect(bar()!.querySelector('[data-drop]')).toBeNull()
    expect(customize).not.toHaveBeenCalled()
  })

  it('is not offered when the host keeps nothing', async () => {
    open({ keeps: false, config: { layout } })
    const { press, move } = pointer()
    await press('command:image.insert')
    await move(10)
    expect(bar()!.querySelector('[data-drop]')).toBeNull()
  })

  it('finds the place in the list', () => {
    expect(movedBefore(['a', '---', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', '---', 'b'])
    expect(movedBefore(['a', 'b'], 'a', null)).toEqual(['b', 'a'])
    expect(movedBefore(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
    expect(movedBefore(['a', 'b'], 'a', 'gone')).toEqual(['a', 'b'])
  })
})

describe('the right-click menu of an element', () => {
  it('puts it in the bar, and takes it off there', async () => {
    const { customize } = open()
    await onRow('Insert', 'command:table.insert')
    expect(offered()).toEqual(['Add to quick access', 'Hide “Table”', 'Customize interface…'])
    await click(byTestId('k-quick-add'))
    expect(inBar()).toEqual(['command:table.insert'])
    expect(customize).toHaveBeenLastCalledWith({ hide: [], layout: { quick: ['command:table.insert'] } })
    await rightClick(quick('command:table.insert'))
    expect(offered()).toEqual(['Remove from quick access', 'Hide “Table”', 'Customize interface…'])
    await click(byTestId('k-quick-remove'))
    expect(bar()).toBeNull()
    expect(customize).toHaveBeenLastCalledWith({ hide: [] })
  })

  it('takes off what the host preset, and a button of the host only where the person put it', async () => {
    const { customize } = open({ config: { add: [button('own', 'quick'), button('t', 'menu:Insert')], layout: { quick: ['command:format.bold', '*'] } } })
    await rightClick(quick('command:format.bold'))
    await click(byTestId('k-quick-remove'))
    expect(inBar()).toEqual(['host:own'])
    expect(customize).toHaveBeenLastCalledWith({ hide: [], layout: { quick: ['host:own', '-command:format.bold'] } })
    await rightClick(quick('host:own'))
    expect(offered()).toEqual(['Customize interface…'])
    await click(document.querySelector('.kui-hide-menu-backdrop'))
    await act(async () => void document.querySelector('.kui-hide-menu-backdrop')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })))
    await onRow('Insert', 'host:t')
    expect(offered()).toEqual(['Add to quick access', 'Customize interface…'])
    await click(byTestId('k-quick-add'))
    expect(inBar()).toEqual(['host:own', 'host:t'])
    await rightClick(quick('host:t'))
    expect(offered()).toEqual(['Remove from quick access', 'Customize interface…'])
  })

  it('does not take off a button the host\'s list put there from another place', async () => {
    open({ config: { add: [button('t', 'menu:Insert')], layout: { quick: ['host:t'] } } })
    await rightClick(quick('host:t'))
    expect(offered()).toEqual(['Customize interface…'])
  })

  it('hides it at once, with a notice that brings it back', async () => {
    const { ui, customize } = open({ config: { personal: ['command:image.insert'] } })
    await onRow('Insert', 'command:table.insert')
    await click(byTestId('k-hide-element'))
    expect(customize).toHaveBeenLastCalledWith({ hide: ['command:image.insert', 'command:table.insert'] })
    expect(document.body.textContent).toContain('“Table” is hidden')
    const undo = [...document.querySelectorAll('button')].filter((item) => item.textContent === 'Undo').at(-1)!
    await click(undo)
    expect(ui.get().personal).toEqual(['command:image.insert'])
  })

  it('does not offer the bar to a button that runs a command with its own parameters, or to a menu', async () => {
    open({ children: <CommandButton command="table.insert" params={{ rows: 3 }} /> })
    await rightClick(document.querySelector('.kui-frame-main [data-kit-ui-id="command:table.insert"], .kui-frame-main button'))
    expect(offered()).toEqual(['Hide “Table”', 'Customize interface…'])
  })
})

describe('the customize dialog\'s quick access page', () => {
  const layout = { quick: ['command:format.bold', '---', 'command:table.insert', 'command:gone'] }
  const page = () => document.querySelector('[data-testid="kit-customize-quick"]')
  const listed = () => (page() ? [...page()!.querySelectorAll('li')].map((item) => item.getAttribute('data-element')) : [])
  const choices = () => [...document.querySelectorAll('[data-testid="kit-customize-choices"] button')].map((item) => item.getAttribute('data-element'))
  const press = (id: string, action: 'up' | 'down' | 'remove') => document.querySelector<HTMLButtonElement>(`[data-testid="kit-customize-quick"] [data-element="${id}"] [data-action="${action}"]`)!
  const add = (id: string) => document.querySelector(`[data-testid="kit-customize-choices"] [data-element="${id}"]`)
  const save = () => click(document.querySelector('.kui-dialog [data-action="save"]'))
  /** Opens it from the right-click menu of the bar's first button, or from a menu row while the bar is empty. */
  async function customize() {
    if (bar()) await rightClick(bar()!.querySelector('[data-kit-ui-id]'))
    else await onRow('Insert', 'command:table.insert')
    await click(byTestId('k-hide-customize'))
    if (!document.querySelector('[data-testid="kit-customize-choices"]')) await click(byTestId('kit-customize-page-quick'))
  }
  async function type(text: string) {
    const field = document.querySelector<HTMLInputElement>('[data-testid="kit-customize-choices"]')!.previousElementSibling as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  it('finds commands by name or menu and adds them, in order', async () => {
    const { customize: kept } = open()
    await customize()
    expect(listed()).toEqual([])
    expect(choices()).toEqual(['command:table.insert', 'command:image.insert', 'command:format.bold'])
    await type('insert im')
    expect(choices()).toEqual(['command:image.insert'])
    await click(add('command:image.insert'))
    await type('bold')
    await click(add('command:format.bold'))
    expect(listed()).toEqual(['command:image.insert', 'command:format.bold'])
    expect(choices()).toEqual([])
    expect(kept).not.toHaveBeenCalled()
    await save()
    expect(kept).toHaveBeenCalledTimes(1)
    expect(kept).toHaveBeenLastCalledWith({ hide: [], layout: { quick: ['command:image.insert', 'command:format.bold'] } })
    expect(inBar()).toEqual(['command:image.insert', 'command:format.bold'])
  })

  it('moves and removes, keeps the keyboard on the button, and keeps what it cannot show', async () => {
    const { customize: kept } = open({ config: { layout, add: [button('t', 'quick')] } })
    await customize()
    expect(listed()).toEqual(['command:format.bold', '---', 'command:table.insert', 'host:t'])
    expect(press('command:format.bold', 'up').disabled).toBe(true)
    expect(press('host:t', 'remove').disabled).toBe(true)
    press('command:table.insert', 'up').focus()
    await click(press('command:table.insert', 'up'))
    expect(document.activeElement).toBe(press('command:table.insert', 'up'))
    await click(press('command:table.insert', 'up'))
    // First now: Up is disabled, so the keyboard goes to the next button of its row.
    expect(document.activeElement).toBe(press('command:table.insert', 'down'))
    await click(press('command:format.bold', 'remove'))
    expect(listed()).toEqual(['command:table.insert', '---', 'host:t'])
    await save()
    expect(kept).toHaveBeenLastCalledWith({ hide: [], layout: { quick: ['command:table.insert', '---', 'command:gone', 'host:t', '-command:format.bold'] } })
  })

  it('restores the host\'s configuration: hides, every arranged place, and the display mode', async () => {
    const { customize: kept, ui } = open({ config: { layout, personal: ['command:image.insert'], personalLayout: { quick: ['-command:format.bold'], 'menu:Insert': ['command:image.insert'] }, personalMode: 'menus' } })
    localStorage.setItem('kui.mode.kit.test', 'menus')
    await customize()
    expect(listed()).toEqual(['command:table.insert'])
    await click(document.querySelector('.kui-dialog [data-action="restore"]'))
    expect(listed()).toEqual(['command:format.bold', '---', 'command:table.insert'])
    expect(kept).not.toHaveBeenCalled()
    await save()
    expect(kept).toHaveBeenLastCalledWith({ hide: [] })
    expect(ui.get()).toMatchObject({ personal: [], personalLayout: {}, personalMode: null })
    expect(localStorage.getItem('kui.mode.kit.test')).toBeNull()
  })

  it('does not offer what is in something the host hides', async () => {
    const declaration = { panels: [{ id: 'panel:side', label: 'Side' }], controls: [{ id: 'control:pin', label: 'Pin', parent: 'panel:side' }] }
    const actions = { 'control:pin': { run: () => undefined } }
    for (const hide of [[], ['panel:side']]) {
      open({ declaration, actions, config: { hide, layout: { quick: ['command:format.bold'] } } })
      await customize()
      expect(choices().includes('control:pin')).toBe(hide.length === 0)
      act(() => roots.pop()!.unmount())
    }
  })

  it('offers what the person hid no more, and lets them take it off', async () => {
    const { customize: kept } = open({ config: { personal: ['command:format.bold'], personalLayout: { quick: ['command:format.bold', 'command:table.insert'] }, hide: ['command:image.insert'] } })
    expect(inBar()).toEqual(['command:table.insert'])
    await customize()
    expect(listed()).toEqual(['command:format.bold', 'command:table.insert'])
    expect(choices()).toEqual([])
    await click(press('command:format.bold', 'remove'))
    await save()
    expect(kept).toHaveBeenLastCalledWith({ hide: ['command:format.bold'], layout: { quick: ['command:table.insert'] } })
  })
})
