/**
 * A pressable element by its id, wherever it is drawn (protocol section 9, UI-C18): its name,
 * icon, key, state and what a press does, taken from where the kit has it (a menu row, a control
 * registered with `useKitActions`, a declared control's command, a tool, a host's button), so the
 * same element in a menu, a pop-up menu or the quick access bar is one element.
 */
import { useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import type { IconComponent } from '@kition/tessera/icons/react'
import { needsParams } from './CommandDialog'
import { KitEditorContext, useKitEditor, type KitEditor } from './editor'
import { refusedReadOnly } from './engine/readOnly'
import type { FrameTab, MenuTree } from './frame/menus'
import { hostIcon } from './hostIcons'
import { COMMAND_FALLBACK_ICON, commandIcon, toolIcon } from './toolIcons'
import { KIT_COMMAND_PREFIX, catalogRowId, type KitUiDeclaration, type MenuRow } from './uiCatalog'
import { buttonLabel, buttonsAt, type UiState } from './uiConfig'
import { useUi } from './uiContext'
import { HOST_PREFIX } from './uiLayout'
import { isArranged } from './uiPlaces'

/** What a control of the kit's does now, and how it looks where a menu or the quick access bar draws it. */
export type KitAction = {
  run: () => unknown
  /** Whether it can run now; it can when absent. */
  enabled?: boolean
  /** Makes it a toggle. */
  checked?: boolean
  /** It has nothing to do here (no picture is selected): it is not drawn. */
  hidden?: boolean
  /** Its name now, in the person's language, when that changes (Lock, Unlock). */
  label?: string
  /** What its row in a menu says under the pointer: why it cannot run now. */
  title?: string
  icon?: IconComponent
  /** Draws it whole in a menu, for a part whose content changes (spelling suggestions, a colour grid); `disabled` is what a row of it would be. */
  render?: (drawn: { disabled: boolean }) => ReactNode
}

/** Actions by their element's id (`control:insert-picture`). */
export type KitActions = Readonly<Record<string, KitAction>>

/** The actions registered in an editor, by who registered them. */
export type ActionRegistry = {
  get: (id: string) => KitAction | undefined
  /** Replaces what `owner` registered; `null` removes it. */
  set: (owner: object, actions: KitActions | null) => void
  subscribe: (listener: () => void) => () => void
  /** Moves when what is drawn of an action changes, and not when only its `run` or `render` does. */
  version: () => number
  /** Tells of every registration: for a part drawn by an action's `render`, which is another function each time. */
  watch: (listener: () => void) => () => void
}

const drawnOf = (actions: KitActions) => Object.entries(actions).map(([id, { enabled, checked, hidden, label, title, icon, render }]) => [id, enabled, checked, hidden, label, title, icon, render !== undefined] as const)

/** Whether two sets of actions draw the same (their `run` is read when it is used, their `render` by `ActionPart`). */
function sameDrawn(a: KitActions, b: KitActions) {
  const [one, other] = [drawnOf(a), drawnOf(b)]
  return one.length === other.length && one.every((entry, index) => entry.every((value, at) => Object.is(value, other[index][at])))
}

/** An editor's `actions`; a kit makes one only for a spec that draws its menus around an editor of its own. */
export function createActionRegistry(): ActionRegistry {
  const owners = new Map<object, KitActions>()
  const listeners = new Set<() => void>()
  const watchers = new Set<() => void>()
  let version = 0
  return {
    get: (id) => {
      for (const actions of owners.values()) if (Object.hasOwn(actions, id)) return actions[id]
      return undefined
    },
    set: (owner, actions) => {
      const before = owners.get(owner) ?? {}
      if (actions) owners.set(owner, actions)
      else owners.delete(owner)
      if (!sameDrawn(before, actions ?? {})) {
        version += 1
        for (const listener of listeners) listener()
      }
      for (const watcher of watchers) watcher()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    version: () => version,
    watch: (listener) => {
      watchers.add(listener)
      return () => void watchers.delete(listener)
    },
  }
}

/**
 * What the action of `id` draws whole in a menu. A kit registers its actions after it draws, the
 * menu inside it included, so this is drawn again with the `render` registered then: the one of the
 * object the menu was opened on.
 */
export function ActionPart({ id, disabled }: { id: string; disabled: boolean }) {
  const registry = useKitEditor().actions
  const render = useSyncExternalStore(registry.watch, () => registry.get(id)?.render)
  return <>{render?.({ disabled })}</>
}

/**
 * Registers what the kit's own controls do, for `editor` (`useKitEditorState`'s): called once in
 * the kit's `App`, not in the buttons, so that a control works while its ribbon tab is closed.
 */
export function useKitActions(editor: Pick<KitEditor, 'actions'>, actions: KitActions) {
  const owner = useRef({})
  const registry = editor.actions
  useLayoutEffect(() => registry.set(owner.current, actions))
  useEffect(() => {
    const own = owner.current
    return () => registry.set(own, null)
  }, [registry])
}

/** An element ready to draw and press. */
export type ElementItem = {
  id: string
  label: string
  icon?: IconComponent
  shortcut?: string | null
  checked?: boolean
  disabled: boolean
  title?: string
  /** It destroys (`MenuRow.tone`): a menu draws it in the danger colour. */
  tone?: MenuRow['tone']
  /** Presses it; what it answers settles once a command ran (`null`: refused, failed, or its dialog opened). */
  run: () => unknown
  /** A menu draws it whole (`ActionPart`). */
  whole?: boolean
}

/** A menu row of the kit and how its menu runs it; no tree for a row known only from the declaration. */
export type ElementSource = { row: MenuRow; tree?: Omit<MenuTree, 'rows'>; view: boolean }
type Source = ElementSource

const indexed = new WeakMap<object, Map<string, Source[]>>()

/** The kit's menu rows by element id: the frame's tabs, else the menus it declared. */
function sources(tabs: readonly FrameTab[] | null, declaration: KitUiDeclaration | null | undefined): ReadonlyMap<string, Source[]> {
  const key = tabs ?? declaration?.menus
  if (!key) return new Map()
  let index = indexed.get(key)
  if (index) return index
  index = new Map()
  const all: Source[] = tabs
    ? tabs.flatMap((tab) => (tab.menu ? tab.menu.rows.map((row) => ({ row, tree: tab.menu, view: tab.view === true })) : []))
    : (declaration?.menus ?? []).map((row) => ({ row, view: true }))
  for (const source of all) {
    if (source.row.command === '---') continue
    const id = catalogRowId(source.row.command)
    const known = index.get(id)
    if (known) known.push(source)
    else index.set(id, [source])
  }
  indexed.set(key, index)
  return index
}

/** The row of a pop-up menu that names `id`, for a control nothing else names. */
function popupRow(declaration: KitUiDeclaration | null | undefined, id: string) {
  for (const popup of declaration?.popups ?? []) {
    const row = popup.rows.find((entry) => catalogRowId(entry.command) === id)
    if (row) return row
  }
  return undefined
}

const NO_VERSION = { subscribe: () => () => undefined, version: () => 0 }
const NO_COMMENTS: ReadonlySet<string> = new Set()

/** What hides an element: the host and the person, or for a button of the host's the host alone (UI-C13). */
const hiddenHere = (state: UiState) => state.hidden
const hiddenByHost = (state: UiState) => state.hostHidden

/** An icon a rule names, or none: the generic one says nothing. */
const named = (icon: IconComponent) => (icon === COMMAND_FALLBACK_ICON ? undefined : icon)

/**
 * Looks an element up by its id: `item(id, place)` answers it as `place` draws it, or `null` when
 * there is nothing to draw (hidden, unknown, not offered in a read-only document, nothing to do
 * here). `source` is the row it is drawn from, when that is not the kit's menu row (a pop-up
 * menu's own name for it). `owned(id)`: whether a `kit:` row is drawn from its element, a control
 * whose action the kit registered or that runs a command. `buttons(place)`: the ids of the host's
 * buttons drawn at the end of `place`, none where a list places them. `version` moves when a
 * registered action or the tools change, for what is memoized over `item`.
 */
export type ElementItems = {
  item: (id: string, place?: string, source?: ElementSource) => ElementItem | null
  owned: (id: string) => boolean
  buttons: (place: string) => string[]
  version: string
}

export function useElementItems(): ElementItems {
  const context = useContext(KitEditorContext)
  const ui = useUi()
  const editor = context?.editor ?? null
  const registry = editor?.actions ?? null
  const { subscribe, version: versionOf } = registry ?? NO_VERSION
  const actions = useSyncExternalStore(subscribe, versionOf)
  const version = [actions, ...(context?.tools?.tools ?? []).map((entry) => entry.id)].join(' ')
  const readOnly = editor?.host.readOnly === true
  const comments = editor?.comments ?? NO_COMMENTS
  const frame = context?.frame?.current ?? null
  const declaration = editor?.host.declaration

  /** The kit's menu row for `id`, in a menu that is not hidden if there is one; `null` when it has rows and shows none of them here. */
  const sourceOf = (id: string, hidden = hiddenHere): Source | null | undefined => {
    const rows = sources(frame?.tabs ?? null, declaration).get(id)
    if (!rows) return undefined
    const offered = rows.filter((source) => !source.tree?.hidden?.(source.row) && (!readOnly || source.view || id.startsWith('command:')))
    return offered.find((source) => !hidden(ui.state(id, source.row.path))) ?? offered[0] ?? null
  }

  const command = (id: string, params?: Record<string, unknown>, given?: Source, hidden = hiddenHere): ElementItem | null => {
    if (!editor) return null
    const known = editor.byId.get(id)
    const uiId = `command:${id}`
    const state = ui.state(uiId)
    if (!known || hidden(state) || ui.sessionHidden(id) || (readOnly && refusedReadOnly(known, comments, params))) return null
    const shown = sourceOf(uiId, hidden)
    const source = given ?? shown
    if (source === null) return null
    // The frame's `hiddenCommands` may leave a command's key alone to the kit: one that its menu shows is there.
    if (!shown && frame?.hidden?.(id)) return null
    const under = source ? ui.state(uiId, source.row.path) : null
    if (under && hidden(under)) return null
    const { tree, row } = source ?? {}
    return {
      id: uiId,
      label: editor.phrase(row?.label ?? known.title ?? id),
      icon: named(commandIcon(known)),
      shortcut: row?.shortcut ?? known.shortcut,
      checked: tree?.checked?.(id) ?? (params === undefined ? frame?.checked?.(id) : undefined),
      disabled: !editor.enabled(id) || state.disabled || under?.disabled === true,
      ...(row?.tone ? { tone: row.tone } : {}),
      run: () => {
        if (params === undefined && context?.frame.current?.start?.(id)) return undefined
        if (params === undefined && tree?.onCommand && !needsParams(known)) return tree.onCommand(id)
        return editor.run(id, params)
      },
    }
  }

  const control = (id: string, given?: Source): ElementItem | null => {
    if (!editor) return null
    const declared = declaration?.controls?.find((entry) => entry.id === id)
    const source = given ?? sourceOf(id)
    const state = ui.state(id, source?.row.path)
    if (state.hidden || source === null) return null
    // A control that runs a command is that command to the host: hidden, disabled and refused with it.
    const runs = declared?.command ? command(declared.command, declared.params ?? {}) : undefined
    const row = source?.row
    const inPopup = row ? undefined : popupRow(declaration, id)
    // So is a row that ends in one, which only its own menu or its action can run.
    const ending = (row ?? inPopup)?.runs
    const ends = ending ? command(ending, {}, source) : undefined
    if (runs === null || ends === null) return null
    const action = registry?.get(id)
    if (action?.hidden) return null
    const label = action?.label ?? (row ? editor.phrase(row.label) : declared ? editor.t(declared.label) : editor.phrase(inPopup?.label ?? id))
    const kitRow = `${KIT_COMMAND_PREFIX}${id.slice('control:'.length)}`
    const onKitCommand = source?.tree?.onKitCommand
    const press = action ? () => registry?.get(id)?.run() : onKitCommand ? () => onKitCommand(kitRow) : runs?.run
    if (!press && !action?.render) return null
    return {
      id,
      label,
      icon: action?.icon ?? named(commandIcon({ id: id.slice('control:'.length), title: row?.label ?? declared?.label })) ?? runs?.icon,
      shortcut: row?.shortcut,
      checked: action ? action.checked : (source?.tree?.checked?.(kitRow) ?? runs?.checked),
      disabled: state.disabled || action?.enabled === false || runs?.disabled === true || ends?.disabled === true,
      ...(action?.title ? { title: action.title } : {}),
      ...(row?.tone ? { tone: row.tone } : {}),
      run: () => press?.(),
      ...(action?.render ? { whole: true } : {}),
    }
  }

  const tool = (id: string): ElementItem | null => {
    const tools = context?.tools
    const state = ui.state(id)
    if (!editor || !tools || readOnly || state.hidden) return null
    const name = id.slice('tool:'.length)
    const known = tools.tools.find((entry) => entry.id === name)
    if (!known) return null
    const declared = declaration?.tools?.find((entry) => entry.id === id)
    return {
      id,
      label: declared ? editor.t(declared.label) : editor.phrase(known.label),
      icon: toolIcon(known.icon, name),
      shortcut: known.shortcut,
      checked: tools.active === name,
      disabled: state.disabled,
      run: () => tools.select(name),
    }
  }

  const host = (id: string, place?: string): ElementItem | null => {
    const button = ui.config.add.find((entry) => `${HOST_PREFIX}${entry.id}` === id)
    if (!button) return null
    // A button of the host that runs a command of the kit is drawn, and refused, as the command is
    // (UI-C15), but for what the person hid: they cannot take the host's button away.
    const runs = button.command ? command(button.command, button.params, undefined, hiddenByHost) : undefined
    if (runs === null) return null
    return {
      id,
      label: buttonLabel(button, ui.locale),
      icon: hostIcon(button.icon) ?? runs?.icon,
      shortcut: button.shortcut,
      checked: button.pressed,
      disabled: button.disabled === true || runs?.disabled === true,
      run: runs ? runs.run : () => ui.press(button.id, place ?? button.place),
    }
  }

  const element = (id: string, source?: ElementSource) => {
    if (id.startsWith('command:')) return command(id.slice('command:'.length), undefined, source)
    if (id.startsWith('control:')) return control(id, source)
    return id.startsWith('tool:') ? tool(id) : null
  }

  const item: ElementItems['item'] = (id, place, source) => {
    if (id.startsWith(HOST_PREFIX)) return host(id, place)
    const found = element(id, source)
    // In a menu the host disables, an element brought there is disabled with the menu's own.
    return found && !found.disabled && place && /^(menu|popup):/.test(place) && ui.state(place).disabled ? { ...found, disabled: true } : found
  }

  return {
    version,
    item,
    owned: (id) => registry?.get(id) !== undefined || declaration?.controls?.some((entry) => entry.id === id && entry.command !== undefined) === true,
    buttons: (place) => (isArranged(ui.config, place) ? [] : buttonsAt(ui.config, place).map((button) => `${HOST_PREFIX}${button.id}`).filter((id) => item(id, place) !== null)),
  }
}

/**
 * The right-click of an element drawn at `place`: opens the person's menu for it (Hide, quick
 * access), when the host keeps what they choose; otherwise there is none.
 */
export function useElementMenu() {
  const { offerHide } = useUi()
  return (id: string, place?: string, quick = true) =>
    offerHide
      ? (event: MouseEvent<HTMLElement>) => {
          event.preventDefault()
          event.stopPropagation()
          offerHide(id, event.clientX, event.clientY, { place, quick })
        }
      : undefined
}
