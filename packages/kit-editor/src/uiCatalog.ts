/**
 * A kit editor's elements (protocol section 9, `ui/elements`). Commands and menus come from the
 * engine; tools, panels, ribbon tabs and groups, and a kit's own controls are declared with
 * `defineKitUi`, because closed menus and inactive tabs are never rendered to be found.
 */
import type { KitDisplayMode, KitUiElement } from '@kition/kit-ui-protocol'
import type { KitCommand } from './engine/kitModule'
import { idsFor, uiState, type UiConfig } from './uiConfig'
import { placeOf } from './uiLayout'

/** A declared element: its full id (`panel:layers`), a key the kit's strings translate, and the element it sits in. */
export type KitUiItem = { id: string; label: string; parent?: string }

/**
 * A control of the kit's own. One that runs a command with parameters names both, so that the
 * button works wherever a person or a host puts it (Average: `formula.autoSum` with
 * `{ function: 'AVERAGE' }`); one that does more is registered with `useKitActions`.
 */
export type KitUiControl = KitUiItem & { command?: string; params?: Record<string, unknown> }

/**
 * A pop-up menu of the document (`popup:context`, `popup:slash`): its name's key, and its rows as a
 * menu catalog, a row's `path` naming the submenu it is in (`[]` for the menu itself).
 */
export type KitUiPopup = { id: string; label: string; rows: readonly MenuRow[] }

/**
 * One row of an upstream-style menu catalog; `command: "---"` is a separator, and a `kit:` command is the kit's own.
 * `path` names the menus the row is in and makes their ids, so it is the same in every language;
 * `labels` are those menus' names where they are not the English of `path` (`undefined` for one that is).
 * `element` is set on a row that a list brought from elsewhere: that element's id, drawn as itself,
 * and `from` its row where the same pop-up menu has it.
 * `keywords` are other words that find it in a pop-up menu filtered by typing (`usePopupRows`).
 * `runs` is the engine command a `kit:` row ends in, on what its menu opened on (Delete row, on a
 * table's cell): the row is hidden and disabled with it (UI-C10), and runs as any `kit:` row.
 * `tone: 'danger'` draws a row that destroys in the danger colour.
 */
export type MenuRow = { path: readonly string[]; label: string; shortcut?: string | null; command: string; labels?: readonly (string | undefined)[]; element?: string; from?: MenuRow; keywords?: string; runs?: string; tone?: 'danger' }

/**
 * A kit's elements. `menus` is the menu catalog the kit passes to `catalogTabs`, so its menus, commands,
 * and kit rows are listed even while closed. `popups` are its pop-up menus, drawn with `KitPopup`;
 * `modes` the display modes it draws, both when absent.
 */
export type KitUiDeclaration = {
  tools?: KitUiItem[]
  panels?: KitUiItem[]
  tabs?: KitUiItem[]
  groups?: KitUiItem[]
  controls?: KitUiControl[]
  menus?: readonly MenuRow[]
  popups?: readonly KitUiPopup[]
  modes?: readonly KitDisplayMode[]
}

/** The prefix of a catalog row the kit runs itself (Window toggles, Help). */
export const KIT_COMMAND_PREFIX = 'kit:'

/** A catalog row's element id: `control:<name>` for a `kit:<name>` row, `command:<id>` for an engine row. */
export function catalogRowId(command: string) {
  return command.startsWith(KIT_COMMAND_PREFIX) ? `control:${command.slice(KIT_COMMAND_PREFIX.length)}` : `command:${command}`
}

type CatalogElement = { id: string; kind: 'menu' | 'popup' | 'command' | 'control'; label: string; parent: string | null; menu: readonly string[] }

/** A menu catalog's elements in catalog order: each menu before its first row, then the rows (separators skipped), labels untranslated. */
function catalogElements(rows: readonly MenuRow[]): CatalogElement[] {
  const out: CatalogElement[] = []
  const menus = new Set<string>()
  for (const row of rows) {
    for (let depth = 1; depth <= row.path.length; depth += 1) {
      const id = placeOf(row.path.slice(0, depth).join('/'))
      if (menus.has(id)) continue
      menus.add(id)
      out.push({ id, kind: id.startsWith('popup:') ? 'popup' : 'menu', label: row.labels?.[depth - 1] ?? row.path[depth - 1], parent: depth > 1 ? placeOf(row.path.slice(0, depth - 1).join('/')) : null, menu: [] })
    }
    if (row.command === '---') continue
    const id = catalogRowId(row.command)
    out.push({ id, kind: id.startsWith('control:') ? 'control' : 'command', label: row.label, parent: row.path.length ? placeOf(row.path.join('/')) : null, menu: row.path })
  }
  return out
}

const popupRowsOf = new WeakMap<KitUiPopup, readonly MenuRow[]>()

/** A pop-up menu's rows with its own id first in their paths, as a menu's have the menu's name; the same list for the same menu. */
export function popupRows(popup: KitUiPopup): readonly MenuRow[] {
  let rows = popupRowsOf.get(popup)
  if (!rows) popupRowsOf.set(popup, (rows = popup.rows.map((row) => ({ ...row, path: [popup.id, ...row.path], ...(row.labels ? { labels: [undefined, ...row.labels] } : {}) }))))
  return rows
}

/**
 * The menus of a kit's declared catalog that hold each engine command, with the menus above them
 * (`command:format.link` to `menu:Insert`), for `UiConfig.menusOf`; undefined when it declares none.
 * A kit may draw a command in another menu than the engine's own.
 */
export function commandMenus(declaration: KitUiDeclaration | null | undefined): UiConfig['menusOf'] {
  const out = new Map<string, string[]>()
  for (const { id, kind, menu } of catalogElements(declaration?.menus ?? [])) {
    if (kind !== 'command') continue
    const menus = idsFor(id, menu).filter((name) => name.startsWith('menu:'))
    out.set(id, [...new Set([...(out.get(id) ?? []), ...menus])])
  }
  return out.size ? out : undefined
}

/** A kit's elements, declared once next to its `connectHost` call. */
export function defineKitUi(declaration: KitUiDeclaration): KitUiDeclaration {
  return declaration
}

/** The document actions every shell draws, labeled with the shell's own strings. */
export const DOCUMENT_ACTIONS: KitUiItem[] = [
  { id: 'action:undo', label: 'undo' },
  { id: 'action:redo', label: 'redo' },
  { id: 'action:agent', label: 'askAgent' },
  { id: 'action:mode', label: 'modeMenu' },
  { id: 'action:save', label: 'save' },
  { id: 'action:more', label: 'more' },
]

const KINDS: Record<Exclude<keyof KitUiDeclaration, 'menus' | 'popups' | 'modes'>, string> = { tools: 'tool', panels: 'panel', tabs: 'tab', groups: 'group', controls: 'control' }

/** Every id a kit declared, with the document actions; null when it declared nothing (no warnings then). */
export function declaredIds(declaration: KitUiDeclaration | null): ReadonlySet<string> | null {
  if (!declaration) return null
  const items = (Object.keys(KINDS) as Array<keyof typeof KINDS>).flatMap((key) => (declaration[key] ?? []).map((item) => item.id))
  const popups = (declaration.popups ?? []).flatMap((popup) => [popup.id, ...catalogElements(popupRows(popup)).map((element) => element.id)])
  return new Set([...catalogElements(declaration.menus ?? []).map((element) => element.id), ...popups, ...items, ...DOCUMENT_ACTIONS.map((item) => item.id)])
}

export type CatalogInput = {
  commands: readonly KitCommand[]
  declaration: KitUiDeclaration | null
  /** The engine's own tools (engine-tools capability), by their engine ids. */
  engineTools: ReadonlyArray<{ id: string; label: string }>
  /** Whether the host has an agent (capability `agent`): without one, Ask Agent is not an element. */
  agent: boolean
  t: (key: string) => string
  phrase: (english: string) => string
  config: UiConfig
}

/**
 * The editor's elements in declared menu catalog, pop-up menu, engine menu and command, tool,
 * declared, action order; each id once (the first listing wins). A pop-up menu lists the rows no
 * menu holds; hiding it stops the menu, not their commands (UI-C16).
 */
export function buildCatalog({ commands, declaration, engineTools, agent, t, phrase, config }: CatalogInput): KitUiElement[] {
  const out: KitUiElement[] = []
  const seen = new Set<string>()
  const engineMenus = new Map(commands.map((command) => [`command:${command.id}`, command.menu]))
  const add = (id: string, kind: string, label: string, parent: string | null, menu: readonly string[] = []) => {
    if (seen.has(id)) return
    seen.add(id)
    const drawn = uiState(config, id, menu)
    // The host's word on a command counts by the engine's own menu too, as where it runs.
    const engine = uiState(config, id, engineMenus.get(id) ?? menu)
    const hidden = drawn.hidden || engine.hostHidden
    out.push({ id, kind, label, parent, hidden, disabled: !hidden && (drawn.disabled || engine.disabled) })
  }
  for (const element of catalogElements(declaration?.menus ?? [])) add(element.id, element.kind, phrase(element.label), element.parent, element.menu)
  const controls = new Set((declaration?.controls ?? []).map((item) => item.id))
  for (const popup of declaration?.popups ?? []) {
    add(popup.id, 'popup', t(popup.label), null)
    for (const element of catalogElements(popupRows(popup))) {
      if (engineMenus.get(element.id)?.length || controls.has(element.id)) continue
      add(element.id, element.kind, phrase(element.label), element.parent)
    }
  }
  for (const command of commands) {
    for (let depth = 1; depth <= command.menu.length; depth += 1) {
      const parent = depth > 1 ? `menu:${command.menu.slice(0, depth - 1).join('/')}` : null
      add(`menu:${command.menu.slice(0, depth).join('/')}`, 'menu', phrase(command.menu[depth - 1]), parent)
    }
    add(`command:${command.id}`, 'command', phrase(command.title), command.menu.length ? `menu:${command.menu.join('/')}` : null, command.menu)
  }
  for (const tool of engineTools) add(`tool:${tool.id}`, 'tool', phrase(tool.label), null)
  for (const key of Object.keys(KINDS) as Array<keyof typeof KINDS>) {
    for (const item of declaration?.[key] ?? []) add(item.id, KINDS[key], t(item.label), item.parent ?? null)
  }
  for (const item of DOCUMENT_ACTIONS) if (agent || item.id !== 'action:agent') add(item.id, 'action', t(item.label), null)
  return out
}

/**
 * The elements a read-only session offers (UI-K7), which Customize lists: no engine command it
 * does not offer (`offered`: one the read-only rules refuse, one the engine lacks), no tool (a
 * read-only document draws no tool rail), no Save, Undo and Redo only where the session may undo
 * (`history`: a commenter's own comments), and no menu left without the elements it held.
 */
export function readOnlyElements(elements: readonly KitUiElement[], offered: (command: string) => boolean, history: boolean): KitUiElement[] {
  const kept = elements.filter((element) => {
    if (element.kind === 'tool' || element.id === 'action:save') return false
    if (element.id === 'action:undo' || element.id === 'action:redo') return history
    return !element.id.startsWith('command:') || offered(element.id.slice('command:'.length))
  })
  // A menu whose every element went goes too, from the deepest up.
  const held = (list: readonly KitUiElement[]) => new Set(list.flatMap((element) => (element.parent === null ? [] : [element.parent])))
  const hadChildren = held(elements)
  let out = kept
  for (;;) {
    const parents = held(out)
    const next = out.filter((element) => element.kind !== 'menu' || !hadChildren.has(element.id) || parents.has(element.id))
    if (next.length === out.length) return next
    out = next
  }
}
