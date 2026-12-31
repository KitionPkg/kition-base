/**
 * "Customize interface" (protocol section 9): the editor's elements as a checkbox tree; what
 * the person unchecks becomes their personal hides. Host-hidden elements are not listed (UI-C3).
 * A second page holds the quick access bar: what is in it, in order, and what can be added.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KitUiElement } from '@kition/kit-ui-protocol'
import { ArrowDownIcon, ArrowUpIcon, XIcon, type IconComponent } from '@kition/tessera/icons/react'
import { Button, Dialog, ICON_STROKE, IconButton, Tabs } from '@kition/tessera/ui'
import { MORE_ACTION } from './uiConfig'
import { SEPARATOR } from './uiLayout'

export type CustomizeNode = { element: KitUiElement; children: CustomizeNode[] }

/** Ids already warned about once, so a cyclic declaration does not spam the console on every render. */
const warnedCycles = new Set<string>()

/** Whether the host shows an element of `catalog`: neither it, nor a parent, a grandparent, and so on, is hidden (a parent cycle stops the walk). */
export function offeredIn(catalog: readonly KitUiElement[]) {
  const all = new Map(catalog.map((element) => [element.id, element]))
  return (element: KitUiElement) => {
    const seen = new Set<string>()
    let above: KitUiElement | undefined = element
    while (above && !seen.has(above.id)) {
      if (above.hidden) return false
      seen.add(above.id)
      above = above.parent === null ? undefined : all.get(above.parent)
    }
    return true
  }
}

/**
 * The tree the dialog shows: elements without host hides (`catalog` is built without the
 * person's hides, so `hidden` means hidden by the host) or a host-hidden element above them,
 * without commands outside menus, without More (the way back here), and, with a `query`, only
 * matches and the elements above them.
 *
 * A kit's declared `parent` ids can be wrong and form a cycle (an element that is, directly or
 * through a loop, its own ancestor). Children are indexed once (`O(n)`), and a node's subtree is
 * built while tracking the ids on its current path; a child already on that path is cut (and
 * warned about once) instead of recursed into, so a bad declaration cannot hang the dialog.
 */
export function customizeTree(catalog: readonly KitUiElement[], query: string): CustomizeNode[] {
  const offered = offeredIn(catalog)
  const shown = catalog.filter((element) => offered(element) && element.id !== MORE_ACTION && !(element.kind === 'command' && element.parent === null))
  const byId = new Map(shown.map((element) => [element.id, element]))
  const childrenOf = new Map<string, KitUiElement[]>()
  for (const element of shown) {
    if (element.parent === null) continue
    const siblings = childrenOf.get(element.parent)
    if (siblings) siblings.push(element)
    else childrenOf.set(element.parent, [element])
  }

  const node = (element: KitUiElement, path: ReadonlySet<string>): CustomizeNode => {
    const nextPath = new Set(path)
    nextPath.add(element.id)
    const children = (childrenOf.get(element.id) ?? [])
      .filter((child) => {
        if (!nextPath.has(child.id)) return true
        if (!warnedCycles.has(child.id)) {
          warnedCycles.add(child.id)
          console.warn(`[kit-editor] ${child.id} is its own ancestor in the declared elements`)
        }
        return false
      })
      .map((child) => node(child, nextPath))
    return { element, children }
  }

  // A root is an element with no shown parent, or, when a chain of parents loops back on itself
  // with no such element (a pure cycle), the first element of that loop reached while walking up
  // from it — otherwise its whole cycle would never appear. Each element settles exactly once,
  // so a cycle contributes one entry, not one per member.
  const roots: KitUiElement[] = []
  const settled = new Set<string>()
  for (const start of shown) {
    if (settled.has(start.id)) continue
    const path: string[] = []
    let current: KitUiElement | undefined = start
    while (current !== undefined) {
      const here: KitUiElement = current
      if (settled.has(here.id)) {
        for (const id of path) settled.add(id)
        break
      }
      const loopAt = path.indexOf(here.id)
      if (loopAt !== -1) {
        roots.push(byId.get(path[loopAt])!)
        for (const id of path) settled.add(id)
        break
      }
      path.push(here.id)
      const next: KitUiElement | undefined = here.parent !== null ? byId.get(here.parent) : undefined
      if (next === undefined) {
        roots.push(here)
        for (const id of path) settled.add(id)
        break
      }
      current = next
    }
  }

  const needle = query.trim().toLowerCase()
  const matching = (candidate: CustomizeNode): CustomizeNode | null => {
    const children = candidate.children.map(matching).filter((child): child is CustomizeNode => child !== null)
    if (needle && !candidate.element.label.toLowerCase().includes(needle) && !children.length) return null
    return { element: candidate.element, children }
  }

  return roots.map((element) => matching(node(element, new Set()))).filter((item): item is CustomizeNode => item !== null)
}

/** An element the quick access bar can hold, as the dialog lists it: `where` names the menu it is in. */
export type QuickChoice = { id: string; label: string; where?: string; icon?: IconComponent }

/** The quick access bar as the dialog opens. */
export type QuickPage = {
  /** What it holds, separators included, and ids that are not drawn now: those stay where they are. */
  ids: readonly string[]
  /** What it holds without the person's own changes. */
  defaults: readonly string[]
  /** Everything a person can add. */
  choices: readonly QuickChoice[]
  /** The name of an id it holds; null for one that is not listed (gone, or hidden by the host). */
  named: (id: string) => QuickChoice | null
  /** Whether the person may take it off. */
  removable: (id: string) => boolean
}

export type CustomizePage = 'show' | 'quick'

type QuickLabels = { show: string; page: string; empty: string; add: string; up: string; down: string; remove: string; separator: string }
type Labels = { title: string; search: string; restore: string; cancel: string; save: string; quick?: QuickLabels }

/** `ids` with the entry at `from` moved to `to`'s place. */
function moved(ids: readonly string[], from: number, to: number) {
  const out = [...ids]
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}

/** The bar's buttons in order, with buttons that move and remove them, over what can be added. */
function QuickEditor({ page, ids, labels, search, onChange }: { page: QuickPage; ids: readonly string[]; labels: QuickLabels; search: string; onChange: (ids: string[]) => void }) {
  const [query, setQuery] = useState('')
  const list = useRef<HTMLOListElement>(null)
  /** The entry just moved, whose button keeps the keyboard. */
  const focus = useRef<{ at: number; action: 'up' | 'down' } | null>(null)
  useLayoutEffect(() => {
    if (!focus.current) return
    const { at, action } = focus.current
    focus.current = null
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>(`[data-at="${at}"] button`) ?? [])]
    ;(buttons.find((button) => button.dataset.action === action && !button.disabled) ?? buttons.find((button) => !button.disabled))?.focus()
  }, [ids])
  const shown = ids.flatMap((id, at) => {
    const named = id === SEPARATOR ? { id, label: labels.separator } : page.named(id)
    return named ? [{ ...named, at }] : []
  })
  const held = new Set(ids)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const offered = page.choices.filter((choice) => !held.has(choice.id) && words.every((word) => `${choice.label} ${choice.where ?? ''}`.toLowerCase().includes(word)))
  const move = (index: number, by: 1 | -1) => {
    const to = shown[index + by].at
    focus.current = { at: to, action: by < 0 ? 'up' : 'down' }
    onChange(moved(ids, shown[index].at, to))
  }
  return (
    <>
      {shown.length ? (
        <ol ref={list} className="kui-customize-quick" data-testid="kit-customize-quick">
          {shown.map(({ id, label, icon: Icon, at }, index) => (
            <li key={at} className="kui-customize-row" data-element={id} data-at={at}>
              {Icon ? <Icon size={15} strokeWidth={ICON_STROKE} aria-hidden="true" /> : <span className="kui-customize-blank" />}
              <span className="kui-customize-name">{label}</span>
              <IconButton icon={ArrowUpIcon} label={`${labels.up}: ${label}`} disabled={index === 0} onClick={() => move(index, -1)} data-action="up" />
              <IconButton icon={ArrowDownIcon} label={`${labels.down}: ${label}`} disabled={index === shown.length - 1} onClick={() => move(index, 1)} data-action="down" />
              <IconButton icon={XIcon} label={`${labels.remove}: ${label}`} disabled={!page.removable(id)} onClick={() => onChange(ids.filter((_, other) => other !== at))} data-action="remove" />
            </li>
          ))}
        </ol>
      ) : (
        <p className="kui-customize-empty">{labels.empty}</p>
      )}
      <input data-shell-field="" className="kui-field kui-customize-search" type="search" placeholder={search} aria-label={search} value={query} onChange={(event) => setQuery(event.target.value)} />
      <ul className="kui-customize-tree" data-testid="kit-customize-choices">
        {offered.map(({ id, label, where, icon: Icon }) => (
          <li key={id}>
            <button type="button" className="kui-customize-row kui-customize-add" title={labels.add} onClick={() => onChange([...ids, id])} data-element={id}>
              {Icon ? <Icon size={15} strokeWidth={ICON_STROKE} aria-hidden="true" /> : <span className="kui-customize-blank" />}
              <span className="kui-customize-name">{label}</span>
              {where ? <span className="kui-customize-where">{where}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

/**
 * The dialog; Save answers the person's hides, and with `quick` what the bar holds now and whether
 * they restored the defaults (then everything they chose goes, what this dialog does not show too).
 */
export function CustomizeDialog({ catalog, personal, quick, page: first = 'show', labels, onSave, onClose }: { catalog: readonly KitUiElement[]; personal: readonly string[]; quick?: QuickPage; page?: CustomizePage; labels: Labels; onSave: (hide: string[], bar?: { ids: string[]; restored: boolean }) => void; onClose: () => void }) {
  // Personal hides of elements not listed (gone from the kit, or hidden by the host now) are
  // kept; Restore defaults clears them.
  const [hidden, setHidden] = useState<string[]>([...personal])
  const [bar, setBar] = useState({ ids: [...(quick?.ids ?? [])], restored: false })
  const [page, setPage] = useState<CustomizePage>(first)
  const [query, setQuery] = useState('')
  const tree = useMemo(() => customizeTree(catalog, query), [catalog, query])
  const toggle = (id: string) => setHidden((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  const restore = () => {
    setHidden([])
    setBar({ ids: [...(quick?.defaults ?? [])], restored: true })
  }
  const row = (node: CustomizeNode, parentHidden: boolean) => {
    const off = hidden.includes(node.element.id)
    return (
      <li key={node.element.id}>
        <label className="kui-customize-row">
          <input type="checkbox" checked={!off} disabled={parentHidden} onChange={() => toggle(node.element.id)} data-element={node.element.id} />
          <span>{node.element.label}</span>
        </label>
        {node.children.length ? <ul>{node.children.map((child) => row(child, parentHidden || off))}</ul> : null}
      </li>
    )
  }
  const show = (
    <>
      <input data-shell-field="" className="kui-field kui-customize-search" type="search" placeholder={labels.search} aria-label={labels.search} value={query} onChange={(event) => setQuery(event.target.value)} />
      <ul className="kui-customize-tree" data-testid="kit-customize-tree">
        {tree.map((node) => row(node, false))}
      </ul>
    </>
  )
  return (
    <Dialog
      title={labels.title}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onClick={restore} data-action="restore">
            {labels.restore}
          </Button>
          <span style={{ flex: 1 }} />
          <Button variant="ghost" onClick={onClose}>
            {labels.cancel}
          </Button>
          <Button variant="primary" onClick={() => (quick ? onSave(hidden, bar) : onSave(hidden))} data-action="save">
            {labels.save}
          </Button>
        </>
      }
    >
      {quick && labels.quick ? (
        <Tabs
          activeKey={page}
          onChange={(key) => setPage(key === 'quick' ? 'quick' : 'show')}
          items={[
            { key: 'show', label: labels.quick.show, children: show, testId: 'kit-customize-page-show' },
            { key: 'quick', label: labels.quick.page, children: <QuickEditor page={quick} ids={bar.ids} labels={labels.quick} search={labels.search} onChange={(ids) => setBar((now) => ({ ...now, ids }))} />, testId: 'kit-customize-page-quick' },
          ]}
        />
      ) : (
        show
      )}
    </Dialog>
  )
}
