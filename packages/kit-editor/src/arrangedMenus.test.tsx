// @vitest-environment jsdom
/** Arranged places (protocol section 9): menus in the order of their lists, and an element that is the same wherever it is drawn. */
import { act, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KitUiHostButton } from '@kition/kit-ui-protocol'
import { CommandButton, KitEditorProvider, SubMenu, type KitEditor, type KitTools } from './editor'
import { EditorFrame, type EditorFrameProps } from './frame/EditorFrame'
import { catalogTabs, type FrameTab, type MenuTabOptions } from './frame/menus'
import { ElementButton } from './frame/MenuRibbon'
import type { DisplayMode } from './frame/modes'
import type { KitCommand } from './engine/kitModule'
import type { KitUiDeclaration, MenuRow } from './uiCatalog'
import { EMPTY_UI_CONFIG, type UiConfig } from './uiConfig'
import { createActionRegistry, useElementItems, useKitActions, type ElementItem, type KitActions } from './uiElements'
import { createUiStore } from './uiStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const command = (id: string, menu: string[], more: Partial<KitCommand> = {}): KitCommand => ({ id, title: id, description: null, group: '', mutates: true, enabled: true, menu, shortcut: null, ...more })
const ENGINE = [command('table.insert', ['Insert']), command('image.insert', ['Insert']), command('footnote.insert', ['Insert']), command('format.bold', ['Format'], { shortcut: 'Cmd+B' }), command('sum', ['Formulas']), command('view.zoom', ['View'], { mutates: false })]
const row = (path: string[], id: string, label = id): MenuRow => ({ path, label, command: id })
const CATALOG = [row(['Insert'], 'table.insert', 'Table'), row(['Insert'], 'image.insert', 'Image'), row(['Insert'], '---'), row(['Insert', 'Notes'], 'footnote.insert', 'Footnote'), row(['Insert'], 'kit:symbol', 'Symbol'), row(['Format'], 'format.bold', 'Bold')]

let container: HTMLDivElement
let roots: Root[] = []
afterEach(() => {
  for (const root of roots) act(() => root.unmount())
  roots = []
  container?.remove()
  localStorage.clear()
})
function render(node: ReactNode) {
  container?.remove()
  container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  act(() => root.render(node))
  return root
}

type Options = { config?: Partial<UiConfig>; display?: DisplayMode; readOnly?: boolean; declaration?: KitUiDeclaration; disabled?: string[]; commands?: KitCommand[] }
function fakeEditor({ config = {}, display = 'menus', readOnly = false, declaration = {}, disabled = [], commands = ENGINE }: Options = {}) {
  const action = vi.fn()
  const ui = createUiStore({ ...EMPTY_UI_CONFIG, ...config }, null, action)
  const editor = {
    session: { doc: { info: { canUndo: true, canRedo: false, dirty: false, revision: 1 } }, dirty: false, saving: false, editedBy: null },
    host: { ui, kit: { id: 'kit.test', version: '1' }, display, readOnly, init: { locale: 'zh-CN', capabilities: [], shortcuts: [], document: { path: 'a' } }, declaration, peer: { handle() {} }, openAgent: vi.fn() },
    commands,
    canUndo: true,
    canRedo: false,
    byId: new Map(commands.map((item) => [item.id, item])),
    enabled: (id: string) => !disabled.includes(id),
    run: vi.fn(async () => null),
    ask: vi.fn(),
    query: vi.fn(),
    save: vi.fn(async () => undefined),
    dialog: null,
    setDialog: vi.fn(),
    t: (key: string) => key,
    phrase: (english: string) => english,
    testId: 'k',
    actions: createActionRegistry(),
  } as unknown as KitEditor
  return Object.assign(editor, { pressed: action })
}

const TOOLS = { tools: [{ id: 'pen', label: 'Pen', shortcut: 'P', icon: 'pen', group: 0 }], active: 'select', select: vi.fn(), keyDown: () => false } as unknown as KitTools

function frame(editor: KitEditor, options: MenuTabOptions = {}, children: ReactNode = null, props: Partial<EditorFrameProps> = {}, catalog = CATALOG) {
  return (
    <KitEditorProvider editor={editor}>
      <Frame options={options} catalog={catalog} props={props}>
        {children}
      </Frame>
    </KitEditorProvider>
  )
}
function Frame({ options, catalog, props, children }: { options: MenuTabOptions; catalog: MenuRow[]; props: Partial<EditorFrameProps>; children: ReactNode }) {
  const [tabs] = useState<FrameTab[]>(() => catalogTabs(catalog, options))
  return (
    <EditorFrame tabs={tabs} {...props}>
      {children}
    </EditorFrame>
  )
}

const byTestId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const byUiId = (id: string) => document.querySelector(`[data-kit-ui-id="${id}"]`) as HTMLButtonElement | null
const click = (element: Element | null) => act(() => void element!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
const hover = (element: Element | null) => act(() => void element!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })))
/** What an open menu holds, in order: element ids, and `---` for a separator. */
const held = (menu: Element) =>
  [...menu.querySelectorAll('[data-kit-ui-id], .kui-menu-separator')].filter((item) => item.closest('.kui-popover') === menu).map((item) => (item.classList.contains('kui-menu-separator') ? '---' : item.getAttribute('data-kit-ui-id')))
const menuOf = (name: string) => {
  click(byTestId(`k-menu-${name}`))
  return held(document.querySelector('.kui-popover')!)
}
const button = (id: string, place: string, more: Partial<KitUiHostButton> = {}): KitUiHostButton => ({ id, place, label: { 'en-US': `Host ${id}` }, ...more })

describe('a menu with a list', () => {
  it('draws the default without one, the host\'s buttons at its end', () => {
    render(frame(fakeEditor({ config: { add: [button('t', 'menu:Insert')] } }), { onKitCommand: () => undefined }))
    expect(menuOf('Insert')).toEqual(['command:table.insert', 'command:image.insert', '---', 'menu:Insert/Notes', 'control:symbol', 'host:t'])
  })

  it('draws the host\'s order, its button once, and an element of another menu, which runs as it does there', () => {
    const onCommand = vi.fn()
    const editor = fakeEditor({ config: { add: [button('t', 'menu:Insert')], layout: { 'menu:Insert': ['host:t', 'command:format.bold', '---', 'menu:Insert/Notes', '*', '-command:image.insert'] } } })
    render(frame(editor, { onKitCommand: () => undefined, onCommand }))
    expect(menuOf('Insert')).toEqual(['host:t', 'command:format.bold', '---', 'menu:Insert/Notes', 'command:table.insert', '---', 'control:symbol'])
    const bold = byUiId('command:format.bold')!
    expect(bold.textContent).toContain('Bold')
    click(bold)
    expect(onCommand).toHaveBeenCalledWith('format.bold')
    // It is still in its own menu.
    expect(menuOf('Format')).toEqual(['command:format.bold'])
  })

  it('applies the person\'s list over the host\'s, and never loses the host\'s button', () => {
    const config = { add: [button('t', 'menu:Insert')], layout: { 'menu:Insert': ['command:image.insert'] }, personalLayout: { 'menu:Insert': ['command:table.insert', '-*'] } }
    render(frame(fakeEditor({ config }), { onKitCommand: () => undefined }))
    expect(menuOf('Insert')).toEqual(['command:table.insert', 'host:t'])
  })

  it('arranges a submenu by its own list, and drops a submenu brought from another menu', () => {
    const config = { add: [button('t', 'menu:Insert/Notes')], layout: { 'menu:Insert/Notes': ['host:t', '*'], 'menu:Format': ['menu:Insert/Notes', '*'] } }
    render(frame(fakeEditor({ config }), { onKitCommand: () => undefined }))
    menuOf('Insert')
    hover(byUiId('menu:Insert/Notes')!.closest('.kui-submenu'))
    expect(held(document.querySelector('.kui-submenu-popover')!)).toEqual(['host:t', 'command:footnote.insert'])
    click(byTestId('k-menu-Insert'))
    expect(menuOf('Format')).toEqual(['command:format.bold'])
  })

  it('leaves out what may not be drawn: hidden by the host, unknown, with nothing to do; a menu left empty is not drawn', () => {
    const layout = { 'menu:Format': ['command:table.insert', 'command:nothing', 'control:unknown', 'tool:none', '---', '-command:format.bold'] }
    render(frame(fakeEditor({ config: { layout, hide: ['command:table.insert'] } })))
    expect(byTestId('k-menu-Format')).toBeNull()
  })

  it('disables an element brought to a menu the host disables, and not the host\'s own button', () => {
    const layout = { 'menu:Insert': ['command:format.bold', 'host:t'] }
    render(frame(fakeEditor({ config: { add: [button('t', 'action')], layout, disable: ['menu:Insert'] } })))
    menuOf('Insert')
    const disabled = (id: string) => document.querySelector<HTMLButtonElement>(`.kui-popover [data-kit-ui-id="${id}"]`)!.disabled
    expect([disabled('command:format.bold'), disabled('host:t')]).toEqual([true, false])
    click(byTestId('k-menu-Insert'))
    menuOf('Format')
    expect(disabled('command:format.bold')).toBe(false)
  })

  it('has a tool once the engine lists it', () => {
    const editor = fakeEditor({ config: { layout: { 'menu:Format': ['*', 'tool:pen'] } } })
    const drawn = (tools: KitTools | null) => (
      <KitEditorProvider editor={editor} tools={tools}>
        <Frame options={{}} catalog={CATALOG} props={{}}>
          {null}
        </Frame>
      </KitEditorProvider>
    )
    const root = render(drawn(null))
    expect(menuOf('Format')).toEqual(['command:format.bold'])
    act(() => root.render(drawn(TOOLS)))
    expect(held(document.querySelector('.kui-popover')!)).toEqual(['command:format.bold', 'tool:pen'])
  })

  it('never moves the File menu', () => {
    const catalog = [row(['File'], 'file.properties', 'Properties…'), ...CATALOG]
    const commands = [...ENGINE, command('file.properties', ['File'])]
    const editor = fakeEditor({ commands, config: { add: [button('t', 'menu:File')], layout: { 'menu:File': ['command:format.bold', '-*'] } } })
    render(frame(editor, {}, null, {}, catalog))
    const file = menuOf('File')
    expect(file).toContain('command:file.properties')
    expect(file).toContain('host:t')
    expect(file).not.toContain('command:format.bold')
  })

  it('draws the generated ribbon of Classic in the same order', () => {
    const editor = fakeEditor({ display: 'classic', config: { add: [button('t', 'menu:Insert')], layout: { 'menu:Insert': ['host:t', 'command:format.bold', '*'] } } })
    render(frame(editor, { onKitCommand: () => undefined }))
    const drawn = [...document.querySelectorAll('.kui-ribbon-panel .kui-command-grid [data-kit-ui-id]')].map((item) => item.getAttribute('data-kit-ui-id'))
    expect(drawn).toEqual(['host:t', 'command:format.bold', 'command:table.insert', 'command:image.insert', 'command:footnote.insert', 'control:symbol'])
    expect(document.querySelectorAll('[data-kit-ui-id="host:t"]')).toHaveLength(1)
  })
})

describe('the host\'s own menu', () => {
  const add = [button('ticket', 'menu:Tickets')]

  it('has the name the host gives it in the person\'s language', () => {
    render(frame(fakeEditor({ config: { add, menuLabels: { 'menu:Tickets': { 'en-US': 'Tickets', 'zh-CN': '工单' } } } })))
    expect(byTestId('k-menu-Tickets')?.textContent).toBe('工单')
    expect(menuOf('Tickets')).toEqual(['host:ticket'])
  })

  it('has its buttons in Classic too', () => {
    render(frame(fakeEditor({ display: 'classic', config: { add } }), {}, null, { defaultTab: 'Tickets' }))
    expect(document.querySelector('.kui-ribbon-panel [data-kit-ui-id="host:ticket"]')).not.toBeNull()
  })

  it('stays with the host\'s buttons alone when the person hides a menu of the kit that holds some', () => {
    const config = { add: [button('t', 'menu:Insert')], personal: ['menu:Insert', 'menu:Format'] }
    render(frame(fakeEditor({ config }), { onKitCommand: () => undefined, before: { Insert: [{ label: 'Templates…', onSelect: () => undefined, testId: 'before' }] } }))
    expect(byTestId('k-menu-Format')).toBeNull()
    expect(menuOf('Insert')).toEqual(['host:t'])
    expect(byTestId('before')).toBeNull()
  })

  it('stays too for a button in a submenu, or one a list brought', () => {
    const personal = ['menu:Insert', 'menu:Format']
    render(frame(fakeEditor({ config: { add: [button('t', 'menu:Insert/Notes'), button('a', 'action')], layout: { 'menu:Format': ['*', 'host:a'] }, personal } })))
    expect(menuOf('Insert')).toEqual(['menu:Insert/Notes'])
    hover(byUiId('menu:Insert/Notes')!.closest('.kui-submenu'))
    expect(held(document.querySelector('.kui-submenu-popover')!)).toEqual(['host:t'])
    click(byTestId('k-menu-Insert'))
    expect(menuOf('Format')).toEqual(['host:a'])
  })

  it('is not drawn for a button that cannot be drawn here', () => {
    const gone = { command: 'gone' }
    const config = { add: [button('a', 'menu:Tickets', gone), button('b', 'menu:Insert/Notes', gone), button('c', 'menu:Format', gone)], hide: ['command:footnote.insert'], personal: ['menu:Format'] }
    render(frame(fakeEditor({ config })))
    expect([byTestId('k-menu-Tickets'), byTestId('k-menu-Format')]).toEqual([null, null])
    expect(menuOf('Insert')).not.toContain('menu:Insert/Notes')
  })
})

/** Looks elements up as a place of the frame does. */
let found: Record<string, ElementItem | null> = {}
function Look({ ids }: { ids: string[] }) {
  const { item } = useElementItems()
  found = Object.fromEntries(ids.map((id) => [id, item(id, 'quick')]))
  return null
}
function look(editor: KitEditor, ids: string[], options: MenuTabOptions = {}, tools: KitTools | null = null) {
  render(
    <KitEditorProvider editor={editor} tools={tools}>
      <Frame options={options} catalog={CATALOG} props={{}}>
        <Look ids={ids} />
      </Frame>
    </KitEditorProvider>,
  )
  return found
}

describe('an element by its id', () => {
  it('has the name, key, check mark and state of its menu row', () => {
    const items = look(fakeEditor({ disabled: ['table.insert'] }), ['command:format.bold', 'command:table.insert', 'control:symbol'], { checked: (id) => id === 'format.bold' || undefined, onKitCommand: () => undefined })
    expect(items['command:format.bold']).toMatchObject({ label: 'Bold', shortcut: 'Cmd+B', checked: true, disabled: false })
    expect(items['command:table.insert']).toMatchObject({ label: 'Table', disabled: true })
    expect(items['control:symbol']).toMatchObject({ label: 'Symbol', disabled: false })
  })

  it('is not there when the host hides it, and disabled when the host disables it, by its own id or a menu', () => {
    const items = look(fakeEditor({ config: { hide: ['menu:Insert/Notes', 'control:symbol'], disable: ['menu:Format'] } }), ['command:footnote.insert', 'control:symbol', 'command:format.bold'], { onKitCommand: () => undefined })
    expect(items['command:footnote.insert']).toBeNull()
    expect(items['control:symbol']).toBeNull()
    expect(items['command:format.bold']?.disabled).toBe(true)
  })

  it('is there while one of the menus that hold it is not hidden', () => {
    const catalog = [...CATALOG, row(['Insert'], 'sum', 'Sum'), row(['Format'], 'sum', 'Total')]
    const sum = (personal: string[]) => {
      render(frame(fakeEditor({ config: { personal } }), {}, <Look ids={['command:sum']} />, {}, catalog))
      return found['command:sum']?.label
    }
    expect([sum([]), sum(['menu:Insert']), sum(['menu:Insert', 'menu:Format'])]).toEqual(['Sum', 'Total', undefined])
  })

  it('is not there when a read-only document refuses it, the kit never shows it, or nothing runs it', () => {
    expect(look(fakeEditor({ readOnly: true }), ['command:format.bold', 'command:view.zoom'])).toMatchObject({ 'command:format.bold': null, 'command:view.zoom': { label: 'view.zoom' } })
    expect(look(fakeEditor(), ['command:format.bold', 'control:symbol', 'menu:Insert', 'group:a/b'], { hidden: (item) => item.command === 'format.bold' })).toEqual({ 'command:format.bold': null, 'control:symbol': null, 'menu:Insert': null, 'group:a/b': null })
  })

  it('is there when a menu shows it and the frame only leaves its key alone', () => {
    const keysOnly = (id: string) => id === 'format.bold' || id === 'footnote.insert'
    const inMenu = (item: MenuRow) => item.command === 'footnote.insert'
    render(
      <KitEditorProvider editor={fakeEditor()}>
        <Frame options={{ hidden: inMenu }} catalog={CATALOG} props={{ hiddenCommands: keysOnly }}>
          <Look ids={['command:format.bold', 'command:footnote.insert']} />
        </Frame>
      </KitEditorProvider>,
    )
    expect(found['command:format.bold']).toMatchObject({ label: 'Bold', disabled: false })
    expect(found['command:footnote.insert']).toBeNull()
  })

  it('is started the kit\'s own way wherever it is pressed, when the kit has one for it', () => {
    const editor = fakeEditor({ config: { layout: { quick: ['command:format.bold', 'command:table.insert'] } } })
    const startCommand = vi.fn((id: string) => id === 'format.bold')
    render(
      <KitEditorProvider editor={editor}>
        <Frame options={{}} catalog={CATALOG} props={{ startCommand }}>
          <CommandButton command="format.bold" />
          <CommandButton command="table.insert" params={{ rows: 2 }} />
        </Frame>
      </KitEditorProvider>,
    )
    click(byTestId('k-quick-command-format.bold'))
    click(byTestId('k-cmd-format.bold'))
    click(byTestId('k-menu-Format'))
    click(document.querySelector('.kui-popover [data-kit-ui-id="command:format.bold"]'))
    expect(startCommand.mock.calls).toEqual([['format.bold'], ['format.bold'], ['format.bold']])
    expect(editor.run).not.toHaveBeenCalled()
    click(byTestId('k-quick-command-table.insert'))
    expect(editor.run).toHaveBeenLastCalledWith('table.insert', undefined)
    click(byTestId('k-cmd-table.insert'))
    expect(editor.run).toHaveBeenLastCalledWith('table.insert', { rows: 2 })
    expect(startCommand).toHaveBeenCalledTimes(4)
  })

  it('looks on wherever it is drawn while the kit says so, and a menu\'s own answer goes first', () => {
    const editor = fakeEditor({ config: { layout: { quick: ['command:format.bold', 'command:table.insert'] } } })
    const draw = (bold: boolean, options: MenuTabOptions = {}) => (
      <KitEditorProvider editor={editor}>
        <Frame options={options} catalog={CATALOG} props={{ commandChecked: (id) => (id === 'format.bold' ? bold : undefined) }}>
          <CommandButton command="format.bold" />
          <CommandButton command="table.insert" />
        </Frame>
      </KitEditorProvider>
    )
    const pressed = (testId: string) => document.querySelector(`.kui-button[data-testid="${testId}"], .kui-icon-button[data-testid="${testId}"], .kui-ribbon-button[data-testid="${testId}"]`)!.getAttribute('aria-pressed')
    const row = () => document.querySelector('.kui-popover [data-kit-ui-id="command:format.bold"]')!.getAttribute('aria-checked')
    const root = render(draw(true))
    expect(pressed('k-quick-command-format.bold')).toBe('true')
    expect(pressed('k-cmd-format.bold')).toBe('true')
    expect(pressed('k-quick-command-table.insert')).toBeNull()
    expect(pressed('k-cmd-table.insert')).toBeNull()
    click(byTestId('k-menu-Format'))
    expect(row()).toBe('true')
    act(() => root.render(draw(false)))
    expect(pressed('k-quick-command-format.bold')).toBe('false')
    expect(pressed('k-cmd-format.bold')).toBe('false')
    expect(row()).toBe('false')
    render(draw(false, { checked: (id) => id === 'format.bold' || undefined }))
    expect(pressed('k-quick-command-format.bold')).toBe('true')
    click(byTestId('k-menu-Format'))
    expect(row()).toBe('true')
  })

  it('runs a declared control\'s command with its parameters, and follows that command\'s permission', () => {
    const declaration = { controls: [{ id: 'control:average', label: 'average', command: 'sum', params: { function: 'AVERAGE' } }] }
    const editor = fakeEditor({ declaration })
    look(editor, ['control:average'])['control:average']!.run()
    expect(editor.run).toHaveBeenCalledWith('sum', { function: 'AVERAGE' })
    expect(look(fakeEditor({ declaration, config: { hide: ['command:sum'] } }), ['control:average'])['control:average']).toBeNull()
    expect(look(fakeEditor({ declaration, config: { disable: ['command:sum'] } }), ['control:average'])['control:average']?.disabled).toBe(true)
  })

  it('runs the command of a declared control from its menu row and the generated ribbon, and is hidden there with it', () => {
    const declaration = { controls: [{ id: 'control:symbol', label: 'symbol', command: 'sum', params: { function: 'AVERAGE' } }] }
    for (const display of ['menus', 'classic'] as const) {
      const drawn = (config: Partial<UiConfig> = {}) => {
        const editor = fakeEditor({ declaration, display, config })
        render(frame(editor, {}, null, { defaultTab: 'Insert' }))
        if (display === 'menus') menuOf('Insert')
        return { editor, row: document.querySelector(display === 'menus' ? '.kui-popover [data-kit-ui-id="control:symbol"]' : '.kui-ribbon-panel [data-kit-ui-id="control:symbol"]') }
      }
      const { editor, row: symbol } = drawn()
      expect(symbol!.textContent).toContain('Symbol')
      click(symbol)
      expect(editor.run).toHaveBeenCalledWith('sum', { function: 'AVERAGE' })
      expect(drawn({ hide: ['command:sum'] }).row).toBeNull()
    }
  })

  it('chooses an engine tool', () => {
    look(fakeEditor(), ['tool:pen'], {}, TOOLS)['tool:pen']!.run()
    expect(TOOLS.select).toHaveBeenCalledWith('pen')
    expect(found['tool:pen']).toMatchObject({ label: 'Pen', checked: false })
  })
})

describe('the kit\'s own actions', () => {
  function App({ editor, actions }: { editor: KitEditor; actions: KitActions }) {
    useKitActions(editor, actions)
    return frame(editor, {}, <Look ids={['control:picture']} />)
  }

  it('run what the kit registered last, are drawn as it says now, and go with it', () => {
    const editor = fakeEditor()
    const [first, second] = [vi.fn(), vi.fn()]
    const root = render(<App editor={editor} actions={{ 'control:picture': { label: '图片', run: first } }} />)
    expect(found['control:picture']).toMatchObject({ label: '图片', disabled: false })
    act(() => root.render(<App editor={editor} actions={{ 'control:picture': { label: '图片', run: second, enabled: false, checked: true } }} />))
    expect(found['control:picture']).toMatchObject({ disabled: true, checked: true })
    found['control:picture']!.run()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    act(() => root.render(<App editor={editor} actions={{ 'control:picture': { hidden: true, run: second } }} />))
    expect(found['control:picture']).toBeNull()
    act(() => root.render(<App editor={editor} actions={{}} />))
    expect(editor.actions.get('control:picture')).toBeUndefined()
  })

  it('are drawn again only when something drawn changed', () => {
    const registry = createActionRegistry()
    const owner = {}
    const heard = vi.fn()
    registry.subscribe(heard)
    registry.set(owner, { 'control:a': { run: () => 1 } })
    registry.set(owner, { 'control:a': { run: () => 2 } })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(registry.get('control:a')!.run()).toBe(2)
    registry.set(owner, { 'control:a': { run: () => 2, enabled: false } })
    expect(heard).toHaveBeenCalledTimes(2)
  })
})

describe('a host\'s button that runs a command (UI-C15)', () => {
  const add = [button('warning', 'menu:Insert', { command: 'table.insert', params: { rows: 2 } }), button('plain', 'menu:Insert')]

  it('runs it with its parameters and tells the host nothing; one without tells the host where it was pressed', () => {
    const editor = fakeEditor({ config: { add } })
    render(frame(editor))
    menuOf('Insert')
    click(byUiId('host:warning'))
    expect(editor.run).toHaveBeenCalledWith('table.insert', { rows: 2 })
    expect(editor.pressed).not.toHaveBeenCalled()
    menuOf('Insert')
    click(byUiId('host:plain'))
    expect(editor.pressed).toHaveBeenCalledWith({ id: 'plain', place: 'menu:Insert', document: { path: 'a', dirty: false, revision: 1 } })
  })

  it('is not drawn for a command that is hidden, unknown or refused here, and disabled with it', () => {
    const items = (options: Options) => look(fakeEditor({ ...options, config: { add, ...options.config } }), ['host:warning'])['host:warning']
    expect(items({ config: { hide: ['command:table.insert'] } })).toBeNull()
    expect(items({ commands: ENGINE.slice(1) })).toBeNull()
    expect(items({ readOnly: true })).toBeNull()
    expect(items({ config: { disable: ['command:table.insert'] } })?.disabled).toBe(true)
    expect(items({ disabled: ['table.insert'] })?.disabled).toBe(true)
    expect(items({})?.disabled).toBe(false)
  })

  it('stays when the person hides the command or its menu', () => {
    for (const personal of [['command:table.insert'], ['menu:Insert']]) expect(look(fakeEditor({ config: { add, personal } }), ['host:warning', 'command:table.insert'])).toMatchObject({ 'host:warning': { disabled: false }, 'command:table.insert': null })
  })

  it('does not run by its key while the host denies the command', () => {
    const editor = fakeEditor({ config: { add: [button('w', 'action', { command: 'table.insert', shortcut: 'Alt+W' })], disable: ['command:table.insert'] } })
    render(frame(editor))
    const press = () => act(() => void document.querySelector('.kui-app')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true })))
    press()
    expect(editor.run).not.toHaveBeenCalled()
    act(() => editor.host.ui.replace({ ...editor.host.ui.get(), disable: [] }))
    press()
    expect(editor.run).toHaveBeenCalledWith('table.insert', undefined)
  })
})

describe('an element in a ribbon of the kit\'s own', () => {
  const declaration = { controls: [{ id: 'control:average', label: 'average', command: 'sum', params: { function: 'AVERAGE' } }] }

  it('is drawn and pressed as itself, with the kit\'s own look for the button, and offers the person its menu', () => {
    const editor = fakeEditor({ declaration })
    render(frame(editor, {}, <ElementButton id="control:average" size="large" label="Avg" />))
    const average = byUiId('control:average')!
    expect(average.textContent).toBe('Avg')
    click(average)
    expect(editor.run).toHaveBeenCalledWith('sum', { function: 'AVERAGE' })
    render(frame(fakeEditor({ declaration, config: { hide: ['control:average'] } }), {}, <ElementButton id="control:average" />))
    expect(byUiId('control:average')).toBeNull()
  })

  it('runs the action the kit registered, in the generated ribbon too', () => {
    const symbol = vi.fn()
    const editor = fakeEditor({ display: 'classic' })
    editor.actions.set({}, { 'control:symbol': { run: symbol, checked: true } })
    render(frame(editor, { onKitCommand: () => undefined }, null, { defaultTab: 'Insert' }))
    const button = document.querySelector('.kui-ribbon-panel [data-kit-ui-id="control:symbol"]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    click(button)
    expect(symbol).toHaveBeenCalledTimes(1)
  })
})

describe('a submenu a kit draws itself', () => {
  it('keeps the host\'s buttons at its end, whatever lists say', () => {
    const config = { add: [button('t', 'menu:Insert/Notes')], layout: { 'menu:Insert/Notes': ['host:t'] } }
    render(frame(fakeEditor({ config }), {}, <SubMenu label="Notes" path="Insert/Notes">rows</SubMenu>))
    hover(document.querySelector('.kui-frame-main .kui-submenu'))
    expect(document.querySelectorAll('.kui-submenu-popover [data-kit-ui-id="host:t"]')).toHaveLength(1)
  })
})
