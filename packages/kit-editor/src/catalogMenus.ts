/**
 * An upstream-style menu catalog as menus: rows in catalog order, submenus to any depth where
 * their first row is, or in the order of a menu's list, separators collapsed where hidden rows
 * leave them. Pure.
 */
import { catalogRowId, type MenuRow } from './uiCatalog'
import { SEPARATOR, placeOf } from './uiLayout'

/** A menu's contents: rows, separators, and submenus (`path` is the submenu's `menu:` path). */
export type CatalogNode = { kind: 'row'; row: MenuRow } | { kind: 'separator' } | { kind: 'submenu'; label: string; path: string; children: CatalogNode[] }

export type CatalogMenu = { label: string; children: CatalogNode[] }

/** `nodes` without separators that lead, trail, or follow another separator. */
function collapseSeparators(nodes: readonly CatalogNode[]) {
  const out: CatalogNode[] = []
  for (const node of nodes) {
    if (node.kind === 'separator' && (out.length === 0 || out.at(-1)?.kind === 'separator')) continue
    out.push(node)
  }
  if (out.at(-1)?.kind === 'separator') out.pop()
  return out
}

/** How a menu's contents are chosen and ordered. */
export type MenuDrawing = {
  visible: (row: MenuRow) => boolean
  /** Whether a submenu left empty stays (the host has buttons for it). */
  keepEmpty?: (path: string) => boolean
  /**
   * The ids a menu holds, in order, from those of its default (`uiPlaces.arrangePlace`); `null`
   * leaves the menu as it is. An id that is not of the default is an element brought here.
   */
  arrange?: (path: string, defaults: readonly string[]) => readonly string[] | null
  /** The row of an element brought here from elsewhere in the same pop-up menu: its name and what it does there stay. */
  own?: (id: string) => MenuRow | undefined
}

/** An element a list may bring to a menu it is not in by default; a submenu stays where it is. */
const BROUGHT = /^(command|control|tool|host):/

/** `nodes` in the order of `ids`; an id none of them has is an element brought here. */
function inOrder(ids: readonly string[], nodes: ReadonlyArray<{ id: string; node: CatalogNode }>, path: readonly string[], rowOf: MenuDrawing['own']): CatalogNode[] {
  const byId = new Map<string, CatalogNode[]>()
  for (const { id, node } of nodes) {
    const known = byId.get(id)
    if (known) known.push(node)
    else byId.set(id, [node])
  }
  return ids.flatMap((id): CatalogNode[] => {
    if (id === SEPARATOR) return [{ kind: 'separator' }]
    const own = byId.get(id)
    if (own) return own.length ? [own.shift()!] : []
    if (!BROUGHT.test(id)) return []
    const from = rowOf?.(id)
    return [{ kind: 'row', row: { path, label: id, command: id, element: id, ...(from ? { from } : {}) } }]
  })
}

/**
 * What the menu at `path` holds (`rows` are those at it and below): its rows in order, each submenu
 * where its first row is (as upstream draws them), arranged by the menu's list when it has one,
 * with only visible rows.
 */
export function catalogNodes(rows: readonly MenuRow[], path: readonly string[], drawing: MenuDrawing): CatalogNode[] {
  const { visible, keepEmpty, arrange, own } = drawing
  const depth = path.length
  const nodes: Array<{ id: string; node: CatalogNode }> = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.path.length === depth) {
      if (row.command === SEPARATOR) nodes.push({ id: SEPARATOR, node: { kind: 'separator' } })
      else nodes.push({ id: catalogRowId(row.command), node: { kind: 'row', row } })
      continue
    }
    const name = row.path[depth]
    if (seen.has(name)) continue
    seen.add(name)
    const below = row.path.slice(0, depth + 1)
    const children = catalogNodes(
      rows.filter((item) => item.path.length > depth && item.path[depth] === name),
      below,
      drawing,
    )
    const inside = below.join('/')
    nodes.push({ id: placeOf(inside), node: { kind: 'submenu', label: row.labels?.[depth] ?? name, path: inside, children } })
  }
  const ids = arrange?.(
    path.join('/'),
    nodes.map((entry) => entry.id),
  )
  const ordered = ids ? inOrder(ids, nodes, path, own) : nodes.map((entry) => entry.node)
  return collapseSeparators(ordered.filter((node) => (node.kind === 'row' ? visible(node.row) : node.kind === 'separator' || node.children.length > 0 || keepEmpty?.(node.path) === true)))
}

/**
 * A catalog as menus, in catalog order, with only `visible` rows. Separators collapse where hidden
 * rows leave them leading, trailing, or doubled; a menu or submenu left empty is dropped unless
 * `keepEmpty(path)`.
 */
export function catalogMenuTree(catalog: readonly MenuRow[], visible: (row: MenuRow) => boolean, keepEmpty: (path: string) => boolean = () => false): CatalogMenu[] {
  const tops: string[] = []
  for (const row of catalog) {
    const top = row.path[0]
    if (top && !tops.includes(top)) tops.push(top)
  }
  return tops
    .map((label) => ({ label, children: catalogNodes(catalog.filter((row) => row.path[0] === label), [label], { visible, keepEmpty }) }))
    .filter((menu) => menu.children.length > 0 || keepEmpty(menu.label))
}
