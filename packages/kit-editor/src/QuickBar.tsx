/**
 * The quick access bar (protocol section 9, `quick`): the buttons a host presets and a person adds,
 * between the menus and the document actions; not drawn while it holds none. A person drags a
 * button along the bar to move it, when the host keeps what they choose.
 */
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { IconButton } from '@kition/tessera/ui'
import { useKitEditor } from './editor'
import { useElementItems, useElementMenu, type ElementItem } from './uiElements'
import { useUi } from './uiContext'
import { HOST_PREFIX, SEPARATOR, listFor, tidy } from './uiLayout'
import { QUICK, arrangePlace, hostArranged } from './uiPlaces'
import type { UiConfig } from './uiConfig'

/** The bar's list with `ids` in it, kept as the person's own; none when that is what the host has. */
export function quickLayout(config: UiConfig, ids: readonly string[]): UiConfig['personalLayout'] {
  const { [QUICK]: before, ...rest } = config.personalLayout
  const list = listFor(tidy(hostArranged(config, QUICK, [])), ids, before)
  return list ? { ...rest, [QUICK]: list } : rest
}

/**
 * What the bar holds, with what is not drawn now (a command that this document does not offer):
 * moving a button keeps that. Without the separator the host's list leaves at the end once the
 * person's has its own, which would part the next button added.
 */
export const quickIds = (config: UiConfig) => tidy(arrangePlace(config, QUICK, []))

/** Whether the person may take `id` off the bar: anything but a button the host put there, by its place or its list (UI-C13). */
export const quickRemovable = (config: UiConfig, id: string) => !id.startsWith(HOST_PREFIX) || !hostArranged(config, QUICK, []).includes(id)

/** `ids` with `id` before `target` (`null`: at the end). */
export function movedBefore(ids: readonly string[], id: string, target: string | null): string[] {
  if (id === target) return [...ids]
  const rest = ids.filter((item) => item !== id)
  const at = target === null ? rest.length : rest.indexOf(target)
  return at < 0 ? [...ids] : [...rest.slice(0, at), id, ...rest.slice(at)]
}

/** The button dragged, and the one it would go before (`null`: after the last; itself: nowhere else). */
type Drag = { id: string; before: string | null }

/** How far the pointer moves before a press is a drag, and how far off the bar it lets go of it, in pixels. */
const DRAG_FROM = 4
const DROP_BAND = 40

/**
 * Dragging a button along the bar, with pointer events: while the person types, a press leaves the
 * keyboard in the document (`TextSink`), which keeps the browser's own dragging from starting. A
 * finger scrolls the bar instead. Escape, or letting go away from the bar, changes nothing.
 */
function useBarDrag(drop: ((id: string, before: string | null) => void) | null) {
  const bar = useRef<HTMLDivElement>(null)
  const [drag, drawDrag] = useState<Drag | null>(null)
  // What the handlers read: the last move may not be drawn yet when the pointer is let go.
  const now = useRef<Drag | null>(null)
  const pressed = useRef<{ id: string; x: number; y: number } | null>(null)
  /** The press became a drag: its click is no press of the button. */
  const dragged = useRef(false)
  const set = (next: Drag | null) => drawDrag((now.current = next))
  const over = ({ clientX, clientY }: PointerEvent, id: string): string | null => {
    const box = bar.current!.getBoundingClientRect()
    if (clientY < box.top - DROP_BAND || clientY > box.bottom + DROP_BAND) return id
    const buttons = [...bar.current!.querySelectorAll<HTMLElement>('[data-kit-ui-id]')]
    const at = buttons.findIndex((button) => {
      const { left, width } = button.getBoundingClientRect()
      return clientX < left + width / 2
    })
    // Before the button after its own place is where it is.
    const own = buttons.findIndex((button) => button.dataset.kitUiId === id)
    return at === own + 1 || (at < 0 && own === buttons.length - 1) ? id : (buttons[at]?.dataset.kitUiId ?? null)
  }
  const dragging = drag !== null
  useEffect(() => {
    if (!dragging) return undefined
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      pressed.current = null
      drawDrag((now.current = null))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [dragging])
  const end = (kept: boolean) => {
    const was = now.current
    pressed.current = null
    if (!was) return
    set(null)
    if (kept && was.before !== was.id) drop?.(was.id, was.before)
  }
  return {
    drag,
    props: {
      ref: bar,
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        dragged.current = false
        const id = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-kit-ui-id]')?.dataset.kitUiId : undefined
        pressed.current = drop && id && event.button === 0 && event.pointerType !== 'touch' ? { id, x: event.clientX, y: event.clientY } : null
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        const press = pressed.current
        if (!press) return
        // Let go where the bar did not hear it.
        if (event.buttons === 0) return end(false)
        if (!now.current) {
          if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_FROM) return
          dragged.current = true
          event.currentTarget.setPointerCapture?.(event.pointerId)
        }
        const before = over(event, press.id)
        if (before !== now.current?.before) set({ id: press.id, before })
      },
      onPointerUp: () => end(true),
      onPointerCancel: () => end(false),
      onClickCapture: (event: MouseEvent) => {
        if (!dragged.current) return
        dragged.current = false
        event.preventDefault()
        event.stopPropagation()
      },
    },
  }
}

export function QuickBar() {
  const { t, testId } = useKitEditor()
  const ui = useUi()
  const { item } = useElementItems()
  const elementMenu = useElementMenu()
  const ids = quickIds(ui.config)
  const items = new Map<string, ElementItem>()
  for (const id of ids) {
    const found = id === SEPARATOR ? null : item(id, QUICK)
    if (found && !found.render) items.set(id, found)
  }
  const shown = tidy(ids.filter((id) => id === SEPARATOR || items.has(id)))
  const { changePersonal } = ui
  const { drag, props: bar } = useBarDrag(changePersonal && items.size > 1 ? (id, before) => changePersonal({ layout: quickLayout(ui.config, movedBefore(ids, id, before)) }) : null)
  if (!shown.length) return null
  const last = shown.filter((id) => id !== SEPARATOR).at(-1)
  const mark = (id: string) => {
    if (!drag) return undefined
    if (drag.id === id) return 'moving'
    if (drag.before === id) return 'before'
    return drag.before === null && id === last ? 'after' : undefined
  }
  return (
    <div className="kui-quick-bar" role="toolbar" aria-label={t('quickAccess')} data-testid={`${testId}-quick`} data-dragging={drag ? '' : undefined} {...bar}>
      {shown.map((id, index) => {
        if (id === SEPARATOR) return <span key={`---${index}`} className="kui-action-separator" aria-hidden="true" />
        const { icon: Icon, label, checked, disabled, run } = items.get(id)!
        const props = {
          disabled,
          onClick: () => void run(),
          onContextMenu: elementMenu(id, QUICK),
          'data-kit-ui-id': id,
          'data-testid': `${testId}-quick-${id.replace(':', '-')}`,
          'data-drop': mark(id),
        }
        return Icon ? (
          <IconButton key={id} icon={Icon} label={label} pressed={checked} {...props} />
        ) : (
          <button key={id} type="button" className="kui-button" data-variant="ghost" aria-pressed={checked} {...props}>
            {label}
          </button>
        )
      })}
    </div>
  )
}
