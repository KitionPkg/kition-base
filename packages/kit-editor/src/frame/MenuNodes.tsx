/**
 * A menu tab's rows as menu items, and which rows of each menu tab are drawn: rows, separators,
 * and submenus to any depth, in the order of the menu's list when the host or the person gave one;
 * `kit:` rows run by the kit, engine rows through the editor.
 */
import { useMemo, useRef, type ReactNode } from 'react'
import { MenuItem, MenuSeparator } from '@kition/tessera/ui'
import { CommandItem, SubMenu, useKitEditor } from '../editor'
import type { KitCommand } from '../engine/kitModule'
import { useUi, warnUndeclared } from '../uiContext'
import { uiState, type UiConfig } from '../uiConfig'
import { ActionPart, useElementItems, useElementMenu, type ElementItems, type ElementSource } from '../uiElements'
import { HOST_PREFIX, placeOf } from '../uiLayout'
import { arrangePlace, isArranged } from '../uiPlaces'
import { ArrangedMenu } from '../HostButtons'
import { KIT_COMMAND_PREFIX, catalogRowId, type MenuRow } from '../uiCatalog'
import { catalogNodes, type CatalogNode, type MenuDrawing } from '../catalogMenus'
import { COMMAND_FALLBACK_ICON, commandIcon } from '../toolIcons'

/** A row's icon: its command's, or none (a blank) when no rule names one. */
function rowIcon(command: { id: string; title?: string | null }) {
  const icon = commandIcon(command)
  return icon === COMMAND_FALLBACK_ICON ? undefined : icon
}
import type { FrameTab, MenuTree } from './menus'

/** An element as a menu item, by its id: one a list brought here, or a kit row drawn from its element (`source`); `place` is the menu it is in. */
export function ElementMenuItem({ id, place, icons = true, source }: { id: string; place: string; icons?: boolean; source?: ElementSource }) {
  const { testId } = useKitEditor()
  const item = useElementItems().item(id, place, source)
  const onContextMenu = useElementMenu()(id, place)
  if (!item) return null
  return (
    <div onContextMenu={onContextMenu} style={{ display: 'contents' }}>
      {item.whole ? <ActionPart id={id} disabled={item.disabled} /> : <MenuItem icon={icons ? item.icon : undefined} label={item.label} shortcut={item.shortcut} disabled={item.disabled} title={item.title} checked={item.checked} tone={item.tone} onSelect={item.run} testId={`${testId}-${id.replace(':', '-')}`} uiId={id} />}
    </div>
  )
}

/**
 * A `kit:` row: the kit runs it. It is the kit's own element `control:<name>`, under the catalog's
 * menus for hides and disables.
 */
function KitRow({ row, checked, onKitCommand, icons }: { row: MenuRow; checked?: boolean; onKitCommand?: (command: string) => void; icons?: boolean }) {
  const { phrase, testId } = useKitEditor()
  const ui = useUi()
  const id = catalogRowId(row.command)
  warnUndeclared(id, ui.declared)
  const state = ui.state(id, row.path)
  const onContextMenu = useElementMenu()(id, placeOf(row.path.join('/')))
  const item = <MenuItem icon={icons ? rowIcon({ id: row.command.slice(KIT_COMMAND_PREFIX.length), title: row.label }) : undefined} label={phrase(row.label)} shortcut={row.shortcut} disabled={state.disabled} checked={checked} tone={row.tone} onSelect={() => !state.denied && onKitCommand?.(row.command)} testId={`${testId}-${id.replace(':', '-')}`} uiId={id} />
  return (
    <div onContextMenu={onContextMenu} style={{ display: 'contents' }}>
      {item}
    </div>
  )
}

/** `icons`: each row shows its command's icon; a row no rule names keeps a blank. */
export function Nodes({ nodes, checked, onKitCommand, onCommand, icons }: { nodes: readonly CatalogNode[]; checked?: MenuTree['checked']; onKitCommand?: (command: string) => void; onCommand?: (command: string) => void; icons?: boolean }) {
  const { phrase, byId } = useKitEditor()
  const { owned } = useElementItems()
  const source = (row: MenuRow): ElementSource => ({ row, tree: { checked, onKitCommand, onCommand }, view: true })
  return (
    <>
      {nodes.map((node, index) => {
        if (node.kind === 'separator') return <MenuSeparator key={`---${index}`} />
        if (node.kind === 'submenu')
          return (
            <SubMenu key={`menu:${node.path}`} label={node.label} path={node.path} uiId={placeOf(node.path)} icon={icons ? rowIcon({ id: node.path, title: node.label }) : undefined}>
              <Nodes nodes={node.children} checked={checked} onKitCommand={onKitCommand} onCommand={onCommand} icons={icons} />
            </SubMenu>
          )
        const { row } = node
        const key = `${row.command}@${index}`
        if (row.element) return <ElementMenuItem key={key} id={row.element} place={placeOf(row.path.join('/'))} icons={icons} source={row.from && source(row.from)} />
        const kitId = row.command.startsWith(KIT_COMMAND_PREFIX) ? catalogRowId(row.command) : null
        if (kitId && (row.runs || owned(kitId))) return <ElementMenuItem key={key} id={kitId} place={placeOf(row.path.join('/'))} icons={icons} source={source(row)} />
        if (kitId) return <KitRow key={key} row={row} checked={checked?.(row.command)} onKitCommand={onKitCommand} icons={icons} />
        // A row the engine lacks is drawn disabled (`enabled` is false for a command it does not
        // know); a read-only document leaves it out (`useVisibleMenus`).
        return <CommandItem key={key} command={row.command} path={row.path} label={phrase(row.label)} icon={icons ? rowIcon(byId.get(row.command) ?? { id: row.command, title: row.label }) : undefined} shortcut={row.shortcut ?? undefined} checked={checked?.(row.command)} tone={row.tone} onRun={onCommand} />
      })}
    </>
  )
}

/** A menu tab's drop-down: the kit's `before` actions, its rows, then `children` (the host's buttons, unless the menu's list placed them). */
export function MenuNodes({ tree, nodes, children }: { tree: MenuTree; nodes: readonly CatalogNode[]; children?: ReactNode }) {
  return (
    <ArrangedMenu.Provider value={true}>
      {tree.before?.map((action) => <MenuItem key={action.label} icon={action.icon} label={action.label} onSelect={action.onSelect} testId={action.testId} />)}
      {tree.before?.length && nodes.length ? <MenuSeparator /> : null}
      <Nodes nodes={nodes} checked={tree.checked} onKitCommand={tree.onKitCommand} onCommand={tree.onCommand} icons />
      {children}
    </ArrangedMenu.Provider>
  )
}

const MENU_RUNS = { onKitCommand: () => undefined }

/** What decides which rows of a menu are drawn, and in which order. */
type Drawing = Pick<ElementItems, 'item' | 'owned' | 'buttons'> & {
  config: UiConfig
  byId: ReadonlyMap<string, KitCommand>
  sessionHidden: (command: string) => boolean
  readOnly: boolean
}

/**
 * How a menu's or a pop-up menu's rows are drawn: not hidden by the kit (`hidden`, or the action or
 * command of its control), the host, the person (under the catalog's menus or the engine's own), or
 * the session (the history in a read-only document, a commenter's edits). A read-only document also
 * leaves out the rows of commands the engine lacks, once it listed its commands. A submenu left
 * empty stays when the host has buttons drawn in it (also one the person hid, UI-C13).
 */
export function menuDrawing({ config, byId, sessionHidden, readOnly, item, owned, buttons }: Drawing, hidden?: (row: MenuRow) => boolean): MenuDrawing {
  return {
    keepEmpty: (path) => buttons(placeOf(path)).length > 0 && !uiState(config, placeOf(path)).hostHidden,
    arrange: (path, defaults) => (isArranged(config, placeOf(path)) ? arrangePlace(config, placeOf(path), defaults) : null),
    visible: (row) => {
      if (row.element) {
        const place = placeOf(row.path.join('/'))
        if (row.from && hidden?.(row.from)) return false
        return (row.element.startsWith(HOST_PREFIX) || !uiState(config, place).hidden) && item(row.element, place, row.from && { row: row.from, view: true }) !== null
      }
      if (hidden?.(row)) return false
      const id = catalogRowId(row.command)
      if (row.command.startsWith(KIT_COMMAND_PREFIX)) {
        // A row that ends in a command is run by the menu that draws it, whatever that does.
        const source = { row, view: true, ...(row.runs ? { tree: MENU_RUNS } : {}) }
        if ((row.runs || owned(id)) && !item(id, placeOf(row.path.join('/')), source)) return false
      } else if (sessionHidden(row.command) || (readOnly && byId.size > 0 && !byId.has(row.command))) return false
      return !uiState(config, id, row.path).hidden && !uiState(config, id, byId.get(row.command)?.menu ?? []).hidden
    },
  }
}

type Built = { hidden: MenuTree['hidden']; config: UiConfig; byId: unknown; sessionHidden: unknown; readOnly: boolean; version: string; nodes: CatalogNode[] }

/**
 * Each menu tab's rows that are drawn (`menuDrawing`). A menu the host or the person arranged
 * (`ui.layout`, `personal.layout`) is in that order, with the host's buttons among its nodes. A
 * menu is built again only when its rows, `hidden`, the configuration, the commands, the kit's
 * registered actions, or the engine's tools change.
 */
export function useVisibleMenus(tabs: readonly FrameTab[]): ReadonlyMap<string, CatalogNode[]> {
  const { byId, host } = useKitEditor()
  const readOnly = host.readOnly === true
  const { config, sessionHidden } = useUi()
  const built = useRef(new WeakMap<readonly MenuRow[], Built>())
  const items = useElementItems()
  const { version } = items
  const latest = useRef(items)
  latest.current = items
  return useMemo(() => {
    const out = new Map<string, CatalogNode[]>()
    const arranged = Object.keys(config.layout).length > 0 || Object.keys(config.personalLayout).length > 0
    for (const tab of tabs) {
      if (!tab.menu) continue
      const { rows, hidden } = tab.menu
      const known = built.current.get(rows)
      if (!arranged && known && known.hidden === hidden && known.config === config && known.byId === byId && known.sessionHidden === sessionHidden && known.readOnly === readOnly && known.version === version) {
        out.set(tab.id, known.nodes)
        continue
      }
      const own = rows.filter((row) => row.path[0] === tab.id)
      const nodes = catalogNodes(own, [tab.id], menuDrawing({ config, byId, sessionHidden, readOnly, ...latest.current }, hidden))
      built.current.set(rows, { hidden, config, byId, sessionHidden, readOnly, version, nodes })
      out.set(tab.id, nodes)
    }
    return out
  }, [byId, config, readOnly, sessionHidden, tabs, version])
}
