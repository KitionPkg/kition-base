// @vitest-environment jsdom
/** A kit's pop-up menus (protocol section 9, `popup:`, UI-C16): arranged and hidden as a menu, their commands run as in one. */
import { act, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KitUiHostButton, KitUiPersonal } from '@kition/kit-ui-protocol'
import { KIT_UI_CATALOGS, KitEditorProvider, useKitEditor, useKitEditorState, type KitEditor, type KitSession } from './editor'
import { EditorFrame } from './frame/EditorFrame'
import { catalogTabs } from './frame/menus'
import type { KitCommand } from './engine/kitModule'
import type { HostConnection } from './host'
import { KitPopup, usePopupRows, type KitPopupProps, type PopupOptions, type PopupRow } from './KitPopup'
import { clipboardItems } from './shellHabits'
import { buildCatalog, declaredIds, defineKitUi, type MenuRow } from './uiCatalog'
import { EMPTY_UI_CONFIG, idsFor, uiState, type UiConfig } from './uiConfig'
import { createActionRegistry, useKitActions, type KitActions } from './uiElements'
import { createUiStore } from './uiStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const command = (id: string, menu: string[], more: Partial<KitCommand> = {}): KitCommand => ({ id, title: id, description: null, group: '', mutates: true, enabled: true, menu, shortcut: null, ...more })
const ENGINE = [command('edit.copy', ['Edit'], { mutates: false }), command('edit.paste', ['Edit']), command('table.insert', ['Insert']), command('format.bold', ['Format']), command('format.link', []), command('edit.selectAll', ['Edit'], { mutates: false })]
const row = (path: string[], id: string, label = id, more: Partial<MenuRow> = {}): MenuRow => ({ path, label, command: id, ...more })
const UI = defineKitUi({
  menus: [row(['Insert'], 'table.insert', 'Table'), row(['Format'], 'format.bold', 'Bold')],
  popups: [
    { id: 'popup:context', label: 'contextMenu', rows: [row([], 'kit:spelling', 'Spelling'), row([], '---'), row([], 'edit.selectAll', 'Select all'), row(['Format'], 'format.bold', 'Bold text'), row(['Format'], 'format.link', 'Link'), row([], 'kit:reveal', 'Reveal')] },
    { id: 'popup:slash', label: 'slashMenu', rows: [row([], 'table.insert', 'Table', { keywords: 'grid' }), row(['Text'], 'format.bold', 'Bold'), row([], 'kit:date', 'Date')] },
  ],
})
const TABS = catalogTabs(UI.menus!)
/** A menu of a cell: a row that destroys and ends in a command, a row of the kit's alone, and a command that destroys. */
const CELLS = defineKitUi({ menus: UI.menus, popups: [{ id: 'popup:cell', label: 'contextMenu', rows: [row([], 'kit:cell-delete', 'Delete row', { runs: 'format.bold', tone: 'danger' }), row([], 'kit:cell-clear', 'Clear'), row([], 'table.insert', 'Table', { tone: 'danger' })] }] })

let container: HTMLDivElement
let roots: Root[] = []
function close() {
  for (const root of roots) act(() => root.unmount())
  roots = []
  container?.remove()
  localStorage.clear()
}
afterEach(close)

type Options = { config?: Partial<UiConfig>; readOnly?: boolean; actions?: KitActions; popup?: Partial<KitPopupProps>; keeps?: boolean; ui?: typeof UI }
function open({ config = {}, readOnly = false, actions, keeps = false, ui = UI }: Options, children: ReactNode) {
  const customize = vi.fn(async (_personal: KitUiPersonal) => undefined)
  const strings: Record<string, string> = { ...KIT_UI_CATALOGS['en-US'], contextMenu: 'Context menu', slashMenu: 'Insert' }
  const editor = {
    session: { doc: { info: { canUndo: true, canRedo: false, dirty: false, revision: 1 } }, dirty: false, saving: false, editedBy: null },
    host: { ui: createUiStore({ ...EMPTY_UI_CONFIG, ...config }, keeps ? customize : null, vi.fn()), kit: { id: 'kit.test', version: '1' }, display: 'menus', readOnly, init: { locale: 'en-US', capabilities: [], shortcuts: [], document: { path: 'a' } }, declaration: ui, peer: { handle() {} }, openAgent: vi.fn() },
    commands: ENGINE,
    canUndo: true,
    canRedo: false,
    byId: new Map(ENGINE.map((item) => [item.id, item])),
    enabled: () => true,
    run: vi.fn(async (id: string) => (id === 'format.bold' ? null : '{}')),
    ask: vi.fn(),
    query: vi.fn(),
    save: vi.fn(async () => undefined),
    dialog: null,
    setDialog: vi.fn(),
    dialogAnswer: () => null,
    t: (key: string, values: Record<string, string> = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? ''),
    phrase: (english: string) => english,
    testId: 'k',
    actions: createActionRegistry(),
  } as unknown as KitEditor
  if (actions) editor.actions.set({}, actions)
  container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  act(() =>
    root.render(
      <KitEditorProvider editor={editor}>
        <EditorFrame tabs={TABS}>{children}</EditorFrame>
      </KitEditorProvider>,
    ),
  )
  return { editor, customize }
}

const POINT = { x: 10, y: 10 }
/** Opens the context menu and answers the editor, what closed it, and what it holds. */
function context({ popup = {}, ...options }: Options = {}) {
  const onClose = vi.fn()
  const opened = open(options, <KitPopup id="popup:context" at={POINT} onClose={onClose} {...popup} />)
  return { ...opened, onClose, held: held() }
}
const menu = () => document.querySelector('.kui-popover[data-kit-ui-id="popup:context"]')
function held(within = menu()) {
  if (!within) return null
  return [...within.querySelectorAll('[data-kit-ui-id], .kui-menu-separator')].filter((item) => item.closest('.kui-popover') === within).map((item) => (item.classList.contains('kui-menu-separator') ? '---' : item.getAttribute('data-kit-ui-id')))
}
const click = (element: Element | null) => act(async () => void element!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const hover = (element: Element | null) => act(() => void element!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })))
const inMenu = (id: string) => menu()!.querySelector(`[data-kit-ui-id="${id}"]`)
const button = (id: string, place: string, more: Partial<KitUiHostButton> = {}): KitUiHostButton => ({ id, place, label: { 'en-US': `Host ${id}` }, ...more })
const REVEAL: KitActions = { 'control:reveal': { run: () => undefined } }

describe('a pop-up menu', () => {
  it('draws what the kit declared, with the clipboard rows fixed at its top and the host\'s buttons at its end', () => {
    const { held } = context({ config: { add: [button('t', 'popup:context')] }, actions: REVEAL, popup: { top: clipboardItems(), hidden: (item) => item.command === 'kit:spelling' } })
    expect(held).toEqual(['command:edit.copy', 'command:edit.paste', '---', 'command:edit.selectAll', 'popup:context/Format', 'control:reveal', 'host:t'])
    expect(menu()!.getAttribute('aria-label')).toBe('Context menu')
  })

  it('follows its list, which cannot move the clipboard rows', () => {
    const layout = { 'popup:context': ['host:t', 'command:table.insert', '---', 'command:edit.paste', '*', '-popup:context/Format'] }
    const { held } = context({ config: { add: [button('t', 'popup:context')], layout }, actions: REVEAL, popup: { top: clipboardItems() } })
    expect(held).toEqual(['command:edit.copy', 'command:edit.paste', '---', 'host:t', 'command:table.insert', '---', 'command:edit.paste', 'control:spelling', '---', 'command:edit.selectAll', 'control:reveal'])
    expect(document.querySelectorAll('[data-kit-ui-id="host:t"]')).toHaveLength(1)
  })

  it('arranges a submenu by its own list, with its own names for the rows', () => {
    context({ config: { layout: { 'popup:context/Format': ['command:format.link', '*'] } } })
    hover(inMenu('popup:context/Format')!.closest('.kui-submenu'))
    const submenu = document.querySelector('.kui-submenu-popover')!
    expect(held(submenu)).toEqual(['command:format.link', 'command:format.bold'])
    expect(submenu.textContent).toContain('Bold text')
  })

  it('keeps a row\'s name, what it does and when it is there, brought out of its submenu', async () => {
    const onCommand = vi.fn()
    const options = { config: { layout: { 'popup:context': ['command:format.bold', '-*'] } } }
    expect(context({ ...options, popup: { hidden: (item) => item.command === 'format.bold' } }).held).toBeNull()
    expect(context({ ...options, popup: { onCommand } }).held).toEqual(['command:format.bold'])
    expect(inMenu('command:format.bold')!.textContent).toContain('Bold text')
    await click(inMenu('command:format.bold'))
    expect(onCommand).toHaveBeenCalledWith('format.bold')
  })

  it('draws a row that destroys in the danger colour, and one that ends in a command as the host has that command', async () => {
    const rows = ['control:cell-delete', 'control:cell-clear', 'command:table.insert']
    const shown = (config: Partial<UiConfig>, more: Options = {}) => {
      const onKitCommand = vi.fn()
      open({ config, ui: CELLS, ...more }, <KitPopup id="popup:cell" at={POINT} onClose={() => undefined} onKitCommand={onKitCommand} />)
      const found = [...document.querySelectorAll<HTMLButtonElement>('.kui-popover[data-kit-ui-id="popup:cell"] [data-kit-ui-id]')]
      const answer = { ids: found.map((item) => item.dataset.kitUiId), danger: found.filter((item) => item.dataset.tone === 'danger').map((item) => item.dataset.kitUiId), off: found.filter((item) => item.disabled).map((item) => item.dataset.kitUiId), found, onKitCommand }
      return answer
    }
    const first = shown({})
    expect(first).toMatchObject({ ids: rows, danger: ['control:cell-delete', 'command:table.insert'], off: [] })
    await click(first.found[0])
    expect(first.onKitCommand).toHaveBeenCalledWith('kit:cell-delete')
    close()
    expect(shown({ hide: ['command:format.bold'] }).ids).toEqual(rows.slice(1))
    close()
    expect(shown({ disable: ['command:format.bold'] }).off).toEqual(['control:cell-delete'])
    close()
    expect(shown({ disable: ['popup:cell'] }).off).toEqual(rows)
    close()
    expect(shown({}, { readOnly: true }).ids).toEqual(['control:cell-clear'])
  })

  it('runs a command as a menu does, a kit row through its action, and draws a part whole', async () => {
    const reveal = vi.fn()
    const { editor } = context({ actions: { 'control:reveal': { run: reveal, label: 'Reveal now' }, 'control:spelling': { run: () => undefined, render: () => <em>words</em> } } })
    expect(menu()!.querySelector('em')?.textContent).toBe('words')
    expect(inMenu('control:reveal')!.textContent).toContain('Reveal now')
    await click(inMenu('control:reveal'))
    expect(reveal).toHaveBeenCalledTimes(1)
    await click(inMenu('command:edit.selectAll'))
    expect(editor.run).toHaveBeenCalledWith('edit.selectAll', undefined)
    close()
    context({ actions: { 'control:reveal': { run: reveal, enabled: false, title: 'Nothing is covered' } } })
    expect(inMenu('control:reveal')!.getAttribute('title')).toBe('Nothing is covered')
  })

  it('tells a part drawn whole whether it is disabled, by its action, the host, or its menu', () => {
    const drawn = (config: Partial<UiConfig> = {}, enabled = true) => {
      const actions: KitActions = { 'control:spelling': { run: () => undefined, enabled, render: ({ disabled }) => <em>{disabled ? 'off' : 'on'}</em> } }
      context({ actions, config })
      const text = menu()!.querySelector('em')!.textContent
      close()
      return text
    }
    expect(drawn()).toBe('on')
    expect(drawn({}, false)).toBe('off')
    expect(drawn({ disable: ['control:spelling'] })).toBe('off')
    expect(drawn({ disable: ['popup:context'] })).toBe('off')
  })

  it('leaves out a row whose action has nothing to do, and a kit row nothing runs passes to the kit', async () => {
    const onKitCommand = vi.fn()
    const { held } = context({ actions: { 'control:spelling': { run: () => undefined, hidden: true } }, popup: { onKitCommand } })
    expect(held).toEqual(['command:edit.selectAll', 'popup:context/Format', 'control:reveal'])
    await click(inMenu('control:reveal'))
    expect(onKitCommand).toHaveBeenCalledWith('kit:reveal')
  })

  it('opens with actions the kit registers as it opens it, and closes once those have nothing to do', () => {
    const onClose = vi.fn()
    let press: (cell: { fits: boolean } | null) => void = () => undefined
    function Cell() {
      const [cell, setCell] = useState<{ fits: boolean } | null>(null)
      press = setCell
      // Nothing is pressed, so there is nothing to clear, until the press that opens the menu.
      useKitActions(useKitEditor(), { 'control:cell-clear': { run: () => undefined, hidden: !cell?.fits } })
      return <KitPopup id="popup:cell" at={cell && POINT} onClose={onClose} hidden={(item) => item.command !== 'kit:cell-clear'} />
    }
    const rows = () => held(document.querySelector('.kui-popover[data-kit-ui-id="popup:cell"]'))
    open({ ui: CELLS }, <Cell />)
    act(() => press({ fits: true }))
    expect(rows()).toEqual(['control:cell-clear'])
    expect(onClose).not.toHaveBeenCalled()
    act(() => press({ fits: false }))
    expect(rows()).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('draws a part whole for the object it is opened on, in the menu that opens with it', async () => {
    const cleared: number[] = []
    let press: (row: number | null) => void = () => undefined
    function Cell() {
      const [row, setRow] = useState<number | null>(null)
      press = setRow
      const clear = () => void cleared.push(row ?? 0)
      useKitActions(useKitEditor(), { 'control:cell-clear': { run: clear, render: () => <button type="button" data-testid="part" onClick={clear}>{`Clear ${row}`}</button> } })
      return <KitPopup id="popup:cell" at={row === null ? null : POINT} onClose={() => undefined} hidden={(item) => item.command !== 'kit:cell-clear'} />
    }
    open({ ui: CELLS }, <Cell />)
    const part = () => document.querySelector('[data-testid="part"]')!
    for (const row of [1, 3]) {
      act(() => press(row))
      expect(part().textContent).toBe(`Clear ${row}`)
      await click(part())
    }
    expect(cleared).toEqual([1, 3])
  })

  it('holds no edit in a read-only document', () => {
    expect(context({ readOnly: true, popup: { hidden: (item) => item.command.startsWith('kit:') } }).held).toEqual(['command:edit.selectAll'])
  })

  it('does not open when hidden or empty, and tells the kit it closed', () => {
    const hidden = context({ config: { hide: ['popup:context'], add: [button('t', 'popup:context')] }, popup: { top: clipboardItems() } })
    expect(hidden.held).toBeNull()
    expect(hidden.onClose).toHaveBeenCalled()
    const empty = context({ popup: { hidden: () => true } })
    expect(empty.held).toBeNull()
    expect(empty.onClose).toHaveBeenCalled()
  })

  it('keeps the host\'s button when the person hides the menu', () => {
    const config = { personal: ['popup:context'], add: [button('t', 'popup:context')] }
    expect(context({ config, popup: { top: clipboardItems() } }).held).toEqual(['host:t'])
  })

  it('offers the person the quick access bar for its rows', async () => {
    const { customize } = context({ keeps: true, actions: REVEAL })
    await act(async () => void inMenu('control:reveal')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
    await click(document.querySelector('[data-testid="k-quick-add"]'))
    expect(customize).toHaveBeenLastCalledWith({ hide: [], layout: { quick: ['control:reveal'] } })
    expect(document.querySelector('[data-testid="k-quick"] [data-kit-ui-id="control:reveal"]')!.getAttribute('aria-label')).toBe('Reveal')
  })
})

let rows: PopupRow[] = []
function Slash(options: PopupOptions) {
  rows = usePopupRows('popup:slash', options)
  return null
}
const ids = () => rows.map((item) => item.id)

describe('a pop-up menu as a list', () => {
  const actions: KitActions = { 'control:date': { run: () => 'today' } }

  it('is the rows in order, submenus where they are, with the declared words that find them', () => {
    open({ actions, config: { add: [button('w', 'popup:slash', { command: 'table.insert', params: { rows: 1 } })] } }, <Slash />)
    expect(ids()).toEqual(['command:table.insert', 'command:format.bold', 'control:date', 'host:w'])
    expect(rows[0]).toMatchObject({ label: 'Table', keywords: 'grid', disabled: false })
  })

  it('follows its list, and is empty when the host or the person hides it', () => {
    open({ actions, config: { layout: { 'popup:slash': ['control:date', 'command:edit.selectAll', '-*'] } } }, <Slash />)
    expect(ids()).toEqual(['control:date', 'command:edit.selectAll'])
    open({ actions, config: { hide: ['popup:slash'] } }, <Slash />)
    expect(ids()).toEqual([])
    open({ actions, config: { personal: ['popup:slash'] } }, <Slash />)
    expect(ids()).toEqual([])
  })

  it('does nothing for a disabled row, and answers null', async () => {
    const { editor } = open({ config: { disable: ['command:table.insert'] } }, <Slash />)
    expect(rows[0]).toMatchObject({ id: 'command:table.insert', disabled: true })
    expect(await rows[0].run()).toBeNull()
    expect(editor.run).not.toHaveBeenCalled()
  })

  it('answers what a run came to', async () => {
    const onKitCommand = vi.fn(() => undefined)
    open({}, <Slash onKitCommand={onKitCommand} />)
    expect(await rows[0].run()).toBe('{}')
    expect(await rows[1].run()).toBeNull()
    rows[2].run()
    expect(onKitCommand).toHaveBeenCalledWith('kit:date')
  })
})

describe('a row that asks for values', () => {
  const table = command('table.insert', ['Insert'], { schema: { rows: { type: 'integer', required: true, default: 2 } } })
  const strings: Record<string, string> = KIT_UI_CATALOGS['en-US']

  /** The slash menu in an editor of its own, whose engine answers `answer`; it opens the dialog of the first row. */
  async function asked(answer: () => Promise<string>) {
    const run = vi.fn(answer)
    const doc = { info: { canUndo: false, canRedo: false, dirty: false, revision: 1 }, commandList: [table], disabledCommands: async () => [] }
    const session = { doc, dirty: false, saving: false, editedBy: null, change: { revision: 0 }, run }
    const host = { ui: createUiStore(EMPTY_UI_CONFIG, null, vi.fn()), kit: { id: 'kit.test', version: '1' }, display: 'menus', readOnly: false, init: { locale: 'en-US', capabilities: [], shortcuts: [], document: { path: 'a' } }, declaration: UI, peer: { handle() {} }, kitFiles: {} }
    function Live() {
      const editor = useKitEditorState(session as unknown as KitSession<unknown>, host as unknown as HostConnection, (key) => strings[key] ?? key, 'k')
      return (
        <KitEditorProvider editor={editor}>
          <EditorFrame tabs={TABS}>
            <Slash />
          </EditorFrame>
        </KitEditorProvider>
      )
    }
    container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    await act(async () => root.render(<Live />))
    const ended = vi.fn()
    await act(async () => void rows[0].run().then(ended))
    expect(document.querySelector('.kui-dialog')).not.toBeNull()
    expect(ended).not.toHaveBeenCalled()
    return { run, ended }
  }
  const press = (label: string) => click([...document.querySelectorAll('.kui-dialog button')].find((item) => item.textContent === label)!)

  it('answers what its command did once the dialog ran it', async () => {
    const { run, ended } = await asked(async () => '{"done":true}')
    await press('Run')
    expect(run).toHaveBeenCalledWith('table.insert', { rows: 2 })
    expect(ended).toHaveBeenCalledWith('{"done":true}')
  })

  it('answers null when the person cancels the dialog, or its command fails', async () => {
    const cancelled = await asked(async () => '{}')
    await press('Cancel')
    expect(cancelled.ended).toHaveBeenCalledWith(null)
    expect(cancelled.run).not.toHaveBeenCalled()
    act(() => roots.pop()!.unmount())
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failed = await asked(async () => Promise.reject(new Error('no room')))
    await press('Run')
    expect(failed.ended).toHaveBeenCalledWith(null)
    logged.mockRestore()
  })
})

describe('pop-up menus among the elements', () => {
  const t = (key: string) => key
  const catalog = (config: Partial<UiConfig> = {}) => buildCatalog({ commands: ENGINE, declaration: UI, engineTools: [], agent: false, t, phrase: t, config: { ...EMPTY_UI_CONFIG, ...config } })

  it('are listed with the rows no menu holds', () => {
    const listed = catalog().filter((element) => element.kind === 'popup' || element.parent?.startsWith('popup:'))
    expect(listed.map((element) => [element.id, element.kind, element.parent])).toEqual([
      ['popup:context', 'popup', null],
      ['control:spelling', 'control', 'popup:context'],
      ['popup:context/Format', 'popup', 'popup:context'],
      ['command:format.link', 'command', 'popup:context/Format'],
      ['control:reveal', 'control', 'popup:context'],
      ['popup:slash', 'popup', null],
      ['popup:slash/Text', 'popup', 'popup:slash'],
      ['control:date', 'control', 'popup:slash'],
    ])
    expect(declaredIds(UI)!.has('popup:context/Format')).toBe(true)
    expect(declaredIds(UI)!.has('control:date')).toBe(true)
  })

  it('stop their menu when hidden, and not its commands', () => {
    const config = { ...EMPTY_UI_CONFIG, hide: ['popup:slash'] }
    expect(uiState(config, 'popup:slash').denied).toBe(true)
    expect(uiState(config, 'command:table.insert', ['Insert']).denied).toBe(false)
    const listed = new Map(catalog({ hide: ['popup:slash'] }).map((element) => [element.id, element.hidden]))
    expect([listed.get('popup:slash'), listed.get('popup:slash/Text'), listed.get('command:table.insert'), listed.get('control:date')]).toEqual([true, true, false, false])
    expect(idsFor('popup:context/Format')).toEqual(['popup:context/Format', 'popup:context'])
    expect(idsFor('command:format.bold', ['popup:context', 'Format'])).toEqual(['command:format.bold', 'popup:context', 'popup:context/Format'])
  })
})
