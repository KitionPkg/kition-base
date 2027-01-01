/**
 * A kit's pop-up menus (protocol section 9, `popup:`): the document's context menu and any other
 * the kit declares (`defineKitUi({ popups })`), arranged and hidden by the host and the person as a
 * menu is. `KitPopup` draws one at a point; `usePopupRows` answers one as a list, for a menu
 * filtered by what is typed (the slash menu).
 */
import { useEffect, type ComponentProps, type ReactNode } from 'react'
import { ContextMenu } from '@kition/tessera/ui'
import { ArrangedMenu, HostButtons } from './HostButtons'
import { useKitEditor, type KitEditor } from './editor'
import { refusedReadOnly } from './engine/readOnly'
import type { MenuTree } from './frame/menus'
import { Nodes, menuDrawing } from './frame/MenuNodes'
import { catalogNodes, type CatalogNode, type MenuDrawing } from './catalogMenus'
import { catalogRowId, popupRows, type KitUiPopup, type MenuRow } from './uiCatalog'
import { useUi, warnUndeclared } from './uiContext'
import { useElementItems, type ElementItem, type ElementItems } from './uiElements'
import { placeOf } from './uiLayout'

/** How a pop-up menu's rows run, as a menu tab's do; `hidden` leaves out rows that have nothing to do with what was pressed. */
export type PopupOptions = Pick<MenuTree, 'hidden' | 'onKitCommand' | 'onCommand' | 'checked'>

const NO_COMMENTS: ReadonlySet<string> = new Set()

/** How a pop-up menu's rows are drawn: as a menu's (`menuDrawing`), an element of one of its submenus that a list brings elsewhere in it still being the row it is there. */
export function popupDrawing(popup: KitUiPopup, editor: Pick<KitEditor, 'host' | 'byId' | 'comments'>, ui: Pick<ReturnType<typeof useUi>, 'config' | 'sessionHidden'>, items: ElementItems, hidden?: PopupOptions['hidden']): MenuDrawing {
  const { host, byId, comments = NO_COMMENTS } = editor
  const readOnly = host.readOnly === true
  // A read-only document's menu holds no edit, where a menu tab of edits is not drawn at all.
  const refused = (row: MenuRow) => readOnly && refusedReadOnly(byId.get(row.command) ?? { id: row.command }, comments)
  const drawing = menuDrawing({ config: ui.config, byId, sessionHidden: ui.sessionHidden, readOnly, ...items }, (row) => hidden?.(row) === true || (row.command !== '---' && catalogRowId(row.command).startsWith('command:') && refused(row)))
  return {
    ...drawing,
    own: (id) => {
      const rows = popupRows(popup).filter((row) => catalogRowId(row.command) === id)
      return rows.find(drawing.visible) ?? rows[0]
    },
  }
}

/** What the pop-up menu `id` holds now, in order; nothing when the host hides it. */
function usePopupNodes(id: string, hidden: PopupOptions['hidden']) {
  const editor = useKitEditor()
  const ui = useUi()
  const items = useElementItems()
  const popup = editor.host.declaration?.popups?.find((entry) => entry.id === id)
  warnUndeclared(id, ui.declared)
  return { label: popup ? editor.t(popup.label) : id, nodes: popup ? catalogNodes(popupRows(popup), [id], popupDrawing(popup, editor, ui, items, hidden)) : [] }
}

export type KitPopupProps = Omit<ComponentProps<typeof ContextMenu>, 'children' | 'label'> &
  PopupOptions & {
    /** Its declared id (`popup:context`). */
    id: string
    /** What stays at its top whatever the lists say: the clipboard rows (`clipboardItems()`, CM-S4). */
    top?: ReactNode
    /** Each row shows its icon. */
    icons?: boolean
    /** Its name for a screen reader; the declared one by default. */
    label?: string
  }

/**
 * A pop-up menu of the kit's at a point (`at`), open while that is set; a `ContextMenu`, whose
 * other options it takes. One with nothing to draw, or that the host or the person hid, does not
 * open: it is closed through `onClose` at once.
 */
export function KitPopup({ id, top, icons = false, label, hidden, onKitCommand, onCommand, checked, ...menu }: KitPopupProps) {
  const ui = useUi()
  const { buttons } = useElementItems()
  const { label: name, nodes } = usePopupNodes(id, hidden)
  const { hostHidden, personalHidden } = ui.state(id)
  const open = menu.at != null || menu.anchor != null
  // Hidden by the person, a menu keeps only the host's own buttons (UI-C13).
  const fixed = personalHidden ? null : (top ?? null)
  const empty = hostHidden || (fixed === null && !nodes.length && !buttons(id).length)
  const { onClose } = menu
  // Actions registered since this was drawn (by the kit as it opens the menu) draw it again: only then is it known to be empty.
  const { actions } = useKitEditor()
  const drawn = actions?.version()
  useEffect(() => {
    if (open && empty && actions?.version() === drawn) onClose()
  }, [open, empty, onClose, actions, drawn])
  if (!open || empty) return null
  return (
    <ContextMenu {...menu} label={label ?? name} data-kit-ui-id={id}>
      <ArrangedMenu.Provider value={true}>
        {fixed}
        <Nodes nodes={nodes} checked={checked} onKitCommand={onKitCommand} onCommand={onCommand} icons={icons} />
        <HostButtons place={id} as="menu" />
      </ArrangedMenu.Provider>
    </ContextMenu>
  )
}

/**
 * A row of a pop-up menu as a list draws it; `keywords` are the declared words that also find it.
 * `run` answers once it is done: a row that asks for values, when its dialog is closed. A `disabled`
 * row does nothing and answers `null`.
 */
export type PopupRow = Omit<ElementItem, 'run'> & { keywords?: string; run: () => Promise<unknown> }

/**
 * The pop-up menu `id` as a flat list (a submenu's rows where it is, no separators), for a menu the
 * kit draws and filters by what is typed; empty when the host or the person hid it. A row's `run()`
 * answers `null` when its command was refused or failed, or the person cancelled its parameters
 * dialog or file picker: the menu then puts back what was typed (UI-C16). A dialog of the kit's own
 * (`opens`) answers `null` as it opens.
 */
export function usePopupRows(id: string, { hidden, ...run }: PopupOptions = {}): PopupRow[] {
  const { dialogAnswer } = useKitEditor()
  const { state } = useUi()
  const { item, buttons } = useElementItems()
  const { nodes } = usePopupNodes(id, hidden)
  /** The row as a list has it: its run lasts as long as the dialog it opened. */
  const listed = (found: ElementItem | null, keywords?: string): PopupRow | null =>
    found && {
      ...found,
      ...(keywords ? { keywords } : {}),
      run: async () => {
        if (found.disabled) return null
        const before = dialogAnswer()
        const answer = await found.run()
        const opened = dialogAnswer()
        return answer === null && opened !== before ? opened : answer
      },
    }
  const source = (row: MenuRow) => ({ row, tree: run, view: true })
  const flat = (list: readonly CatalogNode[], place: string): Array<PopupRow | null> => [
    ...list.flatMap((node): Array<PopupRow | null> => {
      if (node.kind === 'separator') return []
      if (node.kind === 'submenu') return flat(node.children, placeOf(node.path))
      const { row } = node
      if (row.element) return [listed(item(row.element, place, row.from && source(row.from)), row.from?.keywords)]
      return [listed(item(catalogRowId(row.command), place, source(row)), row.keywords)]
    }),
    ...buttons(place).map((button) => listed(item(button, place))),
  ]
  return state(id).hostHidden ? [] : flat(nodes, id).filter((row): row is PopupRow => row !== null && !row.render)
}
