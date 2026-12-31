/**
 * Answers `ui/places` (protocol section 9): the display modes the kit supports, and the places a
 * host can put a button in or arrange, each with the kit's own list and the one drawn now.
 */
import { useEffect, useRef } from 'react'
import type { KitUiPlace, KitUiPlaces } from '@kition/kit-ui-protocol'
import { catalogNodes, type CatalogNode } from './catalogMenus'
import { useKitEditor } from './editor'
import type { FrameTab } from './frame/menus'
import { menuDrawing } from './frame/MenuNodes'
import { catalogRowId, popupRows, type MenuRow } from './uiCatalog'
import { buttonsAt } from './uiConfig'
import { useUi } from './uiContext'
import { useElementItems } from './uiElements'
import { HOST_PREFIX, SEPARATOR, placeOf, tidy } from './uiLayout'
import { QUICK, arrangePlace, isArrangeable, isArranged } from './uiPlaces'

const idOf = (node: CatalogNode) => (node.kind === 'separator' ? SEPARATOR : node.kind === 'submenu' ? placeOf(node.path) : (node.row.element ?? catalogRowId(node.row.command)))

/** A menu as the list walks it: its place, its name, and its rows with their paths under it. */
type Menu = { path: string; label: string; rows: readonly MenuRow[]; hidden?: (row: MenuRow) => boolean; drawn: boolean }

/** The menus of a kit that draws no frame yet: those it declared, by their first name. */
function declaredMenus(rows: readonly MenuRow[], phrase: (english: string) => string): Menu[] {
  const tops = [...new Set(rows.flatMap((row) => row.path.slice(0, 1)))]
  return tops.map((path) => ({ path, label: phrase(rows.find((row) => row.path[0] === path)?.labels?.[0] ?? path), rows: rows.filter((row) => row.path[0] === path), drawn: true }))
}

/** Rendered inside the editor's providers, it draws nothing: it keeps the answer to `ui/places` current. */
export function PlaceList({ tabs }: { tabs: () => readonly FrameTab[] | null }) {
  const editor = useKitEditor()
  const ui = useUi()
  const { item } = useElementItems()
  const { host, byId, actions, phrase, t } = editor

  const list = (): KitUiPlaces => {
    const { config } = ui
    const declaration = host.declaration
    const readOnly = host.readOnly === true
    const buttons = (place: string) => buttonsAt(config, place).map((button) => `${HOST_PREFIX}${button.id}`).filter((id) => item(id, place) !== null)
    const places: KitUiPlace[] = []
    const add = (id: string, label: string, defaults: readonly string[], shown: readonly string[]) => places.push({ id, label, arrangeable: isArrangeable(id), defaults: tidy(defaults), shown: tidy(shown) })

    const addMenu = ({ path, label, rows, hidden, drawn }: Menu) => {
      const held = new Map<string, string[]>()
      const walk = (at: string, nodes: readonly CatalogNode[]) => {
        const place = placeOf(at)
        held.set(place, [...nodes.map(idOf), ...(isArranged(config, place) ? [] : buttons(place))])
        for (const node of nodes) if (node.kind === 'submenu') walk(node.path, node.children)
      }
      if (drawn && !ui.state(placeOf(path)).hostHidden) walk(path, catalogNodes(rows, [path], menuDrawing({ config, byId, actions, sessionHidden: ui.sessionHidden, readOnly, item }, hidden)))
      const names = (at: string, name: string, nodes: readonly CatalogNode[]) => {
        add(placeOf(at), name, nodes.map(idOf), held.get(placeOf(at)) ?? [])
        for (const node of nodes) if (node.kind === 'submenu') names(node.path, phrase(node.label), node.children)
      }
      names(path, label, catalogNodes(rows, [path], { visible: (row) => !hidden?.(row) }))
    }

    const framed = tabs()
    const menus = framed
      ? framed.flatMap((tab): Menu[] => (tab.menu ? [{ path: tab.id, label: tab.label, rows: tab.menu.rows.filter((row) => row.path[0] === tab.id), hidden: tab.menu.hidden, drawn: !readOnly || tab.view === true }] : []))
      : declaredMenus(declaration?.menus ?? [], phrase)
    for (const menu of menus) addMenu(menu)
    for (const popup of declaration?.popups ?? []) addMenu({ path: popup.id, label: t(popup.label), rows: popupRows(popup), drawn: true })
    add(
      QUICK,
      t('quickAccess'),
      [],
      arrangePlace(config, QUICK, []).filter((id) => {
        const found = id === SEPARATOR || item(id, QUICK)
        return found === true || (found !== null && !found.render)
      }),
    )
    // Places that take a host's button at their end and no list: what the kit draws there is not listed.
    for (const group of declaration?.groups ?? []) add(group.id, t(group.label), [], buttons(group.id))
    add('action', t('documentActions'), [], buttons('action'))
    return { modes: [...(declaration?.modes ?? (['menus', 'classic'] as const))], places }
  }

  const latest = useRef({ list, editor })
  latest.current = { list, editor }
  /** Those who asked before the editor had the engine's commands: without them no command can be drawn. */
  const waiting = useRef<Array<() => void>>([])
  const loaded = editor.commands.length > 0
  useEffect(() => {
    if (loaded) for (const go of waiting.current.splice(0)) go()
  }, [loaded])
  useEffect(() => {
    if (!host.declaration) return
    host.peer.handle('ui/places', async () => {
      const now = latest.current.editor
      if (!now.commands.length && (await now.session.commands()).length && !latest.current.editor.commands.length) await new Promise<void>((resolve) => waiting.current.push(resolve))
      return latest.current.list()
    })
  }, [host])
  return null
}
