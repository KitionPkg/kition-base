// @vitest-environment jsdom
/** `ui/places` (protocol section 9): the places a host can fill or arrange, with the ids each holds. */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KitUiHostButton, KitUiPlaces } from '@kition/kit-ui-protocol'
import { KitEditorProvider, type KitEditor } from './editor'
import { EditorFrame } from './frame/EditorFrame'
import { catalogTabs } from './frame/menus'
import type { KitCommand } from './engine/kitModule'
import { defineKitUi, type KitUiDeclaration, type MenuRow } from './uiCatalog'
import { EMPTY_UI_CONFIG, type UiConfig } from './uiConfig'
import { createActionRegistry } from './uiElements'
import { createUiStore } from './uiStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const command = (id: string, menu: string[]): KitCommand => ({ id, title: id, description: null, group: '', mutates: true, enabled: true, menu, shortcut: null })
const ENGINE = [command('table.insert', ['Insert']), command('footnote.insert', ['Insert']), command('format.bold', ['Format']), command('file.properties', ['File'])]
const row = (path: string[], id: string, label = id): MenuRow => ({ path, label, command: id })
const UI = defineKitUi({
  menus: [row(['File'], 'file.properties', 'Properties…'), row(['Insert'], 'table.insert', 'Table'), row(['Insert'], '---'), row(['Insert', 'Notes'], 'footnote.insert', 'Footnote'), row(['Insert'], 'browser.only', 'Scan…')],
  groups: [{ id: 'group:home/font', label: 'Font' }],
  popups: [{ id: 'popup:context', label: 'Context menu', rows: [row(['Format'], 'format.bold', 'Bold')] }],
  modes: ['menus'],
})

let container: HTMLDivElement
let roots: Root[] = []
afterEach(() => {
  for (const root of roots) act(() => root.unmount())
  roots = []
  container?.remove()
  localStorage.clear()
})

type Options = { config?: Partial<UiConfig>; readOnly?: boolean; declaration?: KitUiDeclaration; commands?: KitCommand[] }
function fakeEditor({ config = {}, readOnly = false, declaration = UI, commands = ENGINE }: Options, handlers: Map<string, () => Promise<unknown>>) {
  return {
    session: { doc: { info: { canUndo: true, canRedo: false, dirty: false, revision: 1 } }, dirty: false, saving: false, editedBy: null, commands: async () => ENGINE },
    host: { ui: createUiStore({ ...EMPTY_UI_CONFIG, ...config }, null, vi.fn()), kit: { id: 'kit.test', version: '1' }, display: 'menus', readOnly, init: { locale: 'zh-CN', capabilities: [], shortcuts: [], document: { path: 'a' } }, declaration, peer: { handle: (method: string, handler: () => Promise<unknown>) => handlers.set(method, handler) }, openAgent: vi.fn() },
    commands,
    canUndo: true,
    canRedo: false,
    byId: new Map(commands.map((item) => [item.id, item])),
    enabled: () => true,
    run: vi.fn(),
    ask: vi.fn(),
    query: vi.fn(),
    save: vi.fn(),
    dialog: null,
    setDialog: vi.fn(),
    t: (key: string) => key,
    phrase: (english: string) => ({ Insert: '插入', Notes: '注释' })[english] ?? english,
    testId: 'k',
    actions: createActionRegistry(),
  } as unknown as KitEditor
}
function mount() {
  const handlers = new Map<string, () => Promise<unknown>>()
  container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const draw = (options: Options, children: ReactNode) => act(() => root.render(<KitEditorProvider editor={fakeEditor(options, handlers)}>{children}</KitEditorProvider>))
  return { handlers, draw, places: () => handlers.get('ui/places')!() as Promise<KitUiPlaces> }
}
const TABS = catalogTabs(UI.menus!, { phrase: (english) => (english === 'Insert' ? '插入' : english), hidden: (item) => item.command === 'browser.only' })
async function placesIn(options: Options = {}) {
  const { draw, places } = mount()
  draw(options, <EditorFrame tabs={TABS}>{null}</EditorFrame>)
  const answer = await places()
  return { ...answer, by: Object.fromEntries(answer.places.map((place) => [place.id, place])) }
}
const button = (id: string, place: string): KitUiHostButton => ({ id, place, label: { 'en-US': id } })

describe('ui/places', () => {
  it('lists the menus, pop-up menus, the quick access bar and the places of buttons, with the kit\'s lists', async () => {
    const { modes, places } = await placesIn()
    expect(modes).toEqual(['menus'])
    expect(places.map((place) => [place.id, place.label, place.arrangeable])).toEqual([
      ['menu:File', 'File', false],
      ['menu:Insert', '插入', true],
      ['menu:Insert/Notes', '注释', true],
      ['popup:context', 'Context menu', true],
      ['popup:context/Format', 'Format', true],
      ['quick', 'quickAccess', true],
      ['group:home/font', 'Font', false],
      ['action', 'documentActions', false],
    ])
    // Without the row this kit never shows here.
    expect(places[1].defaults).toEqual(['command:table.insert', '---', 'menu:Insert/Notes'])
    expect(places[1].shown).toEqual(places[1].defaults)
    expect(places[4]).toMatchObject({ defaults: ['command:format.bold'], shown: ['command:format.bold'] })
  })

  it('answers what is drawn: arranged by the lists, with the host\'s buttons, without what is hidden', async () => {
    const { by } = await placesIn({
      config: {
        add: [button('t', 'menu:Insert'), button('own', 'menu:Acme'), button('a', 'action'), button('g', 'group:home/font')],
        menuLabels: { 'menu:Acme': { 'zh-CN': '工单' } },
        layout: { 'menu:Insert': ['command:format.bold', 'host:t', '*'], quick: ['command:format.bold', '---', 'command:gone'] },
        hide: ['command:table.insert', 'popup:context'],
      },
    })
    expect(by['menu:Insert']).toMatchObject({ defaults: ['command:table.insert', '---', 'menu:Insert/Notes'], shown: ['command:format.bold', 'host:t', '---', 'menu:Insert/Notes'] })
    expect(by['menu:Acme']).toEqual({ id: 'menu:Acme', label: '工单', arrangeable: true, defaults: [], shown: ['host:own'] })
    expect(by['popup:context'].shown).toEqual([])
    expect(by.quick.shown).toEqual(['command:format.bold'])
    expect(by.action.shown).toEqual(['host:a'])
    expect(by['group:home/font'].shown).toEqual(['host:g'])
  })

  it('shows nothing of a menu a read-only document does not draw', async () => {
    const { by } = await placesIn({ readOnly: true })
    expect(by['menu:Insert']).toMatchObject({ defaults: ['command:table.insert', '---', 'menu:Insert/Notes'], shown: [] })
  })

  it('shows nothing of a hidden tab or group, and no edit in a read-only document\'s pop-up menu', async () => {
    const add = [button('g', 'group:home/font'), button('t', 'menu:Insert')]
    for (const hide of [['tab:*'], ['tab:Insert', 'tab:home'], ['menu:Insert', 'group:home/font']]) {
      const { by } = await placesIn({ config: { add, hide } })
      expect([by['menu:Insert'].shown, by['group:home/font'].shown]).toEqual([[], []])
    }
    expect((await placesIn({ readOnly: true, config: { add } })).by).toMatchObject({ 'popup:context': { defaults: ['popup:context/Format'], shown: [] }, 'group:home/font': { shown: [] } })
  })

  it('waits for the engine\'s commands, and lists the declared menus of an editor that draws no frame', async () => {
    const { draw, places } = mount()
    draw({ commands: [] }, null)
    const answer = places()
    const settled = vi.fn()
    void answer.then(settled)
    await act(async () => undefined)
    expect(settled).not.toHaveBeenCalled()
    draw({}, null)
    const { places: list } = await answer
    expect(list.slice(0, 3).map((place) => place.label)).toEqual(['File', '插入', '注释'])
    expect(list[1].shown).toEqual(['command:table.insert', '---', 'menu:Insert/Notes', 'command:browser.only'])
  })

  it('names both display modes for a kit that declares none', async () => {
    expect((await placesIn({ declaration: {} })).modes).toEqual(['menus', 'classic'])
  })
})
