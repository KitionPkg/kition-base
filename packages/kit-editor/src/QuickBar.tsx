/**
 * The quick access bar (protocol section 9, `quick`): the buttons a host presets and a person adds,
 * between the menus and the document actions; not drawn while it holds none. A person drags a
 * button along the bar to move it, when the host keeps what they choose.
 */
import { useState, type DragEvent } from 'react'
import { IconButton } from '@kition/tessera/ui'
import { useKitEditor } from './editor'
import { useElementItems, useElementMenu, type ElementItem } from './uiElements'
import { useUi } from './uiContext'
import { SEPARATOR, listFor, tidy } from './uiLayout'
import { QUICK, arrangePlace, hostArranged } from './uiPlaces'
import type { UiConfig } from './uiConfig'

/** The bar's list with `ids` in it, kept as the person's own; none when that is what the host has. */
export function quickLayout(config: UiConfig, ids: readonly string[]): UiConfig['personalLayout'] {
  const { [QUICK]: _was, ...rest } = config.personalLayout
  const list = listFor(tidy(hostArranged(config, QUICK, [])), ids)
  return list ? { ...rest, [QUICK]: list } : rest
}

/**
 * What the bar holds, with what is not drawn now (a command that this document does not offer):
 * moving a button keeps that. Without the separator the host's list leaves at the end once the
 * person's has its own, which would part the next button added.
 */
export const quickIds = (config: UiConfig) => tidy(arrangePlace(config, QUICK, []))

/** Whether the person may take `id` off the bar: anything but a button the host put there (UI-C13). */
export const quickRemovable = (config: UiConfig, id: string) => !config.add.some((button) => button.place === QUICK && `host:${button.id}` === id)

/** `ids` with `id` before `target` (`null`: at the end). */
export function movedBefore(ids: readonly string[], id: string, target: string | null): string[] {
  if (id === target) return [...ids]
  const rest = ids.filter((item) => item !== id)
  const at = target === null ? rest.length : rest.indexOf(target)
  return at < 0 ? [...ids] : [...rest.slice(0, at), id, ...rest.slice(at)]
}

export function QuickBar() {
  const { t, testId } = useKitEditor()
  const ui = useUi()
  const { item } = useElementItems()
  const elementMenu = useElementMenu()
  /** The button dragged, and the one it would go before (`null`: after the last). */
  const [drag, setDrag] = useState<{ id: string; before: string | null } | null>(null)
  const ids = quickIds(ui.config)
  const items = new Map<string, ElementItem>()
  for (const id of ids) {
    const found = id === SEPARATOR ? null : item(id, QUICK)
    if (found && !found.render) items.set(id, found)
  }
  const shown = tidy(ids.filter((id) => id === SEPARATOR || items.has(id)))
  if (!shown.length) return null
  const { changePersonal } = ui
  const pressable = shown.filter((id) => id !== SEPARATOR)
  /** The button a drop here goes before: the one under the pointer, or the next when it is past its middle. */
  const placeAt = (event: DragEvent<HTMLElement>, id: string) => {
    const box = event.currentTarget.getBoundingClientRect()
    if (event.clientX <= box.left + box.width / 2) return id
    return pressable[pressable.indexOf(id) + 1] ?? null
  }
  const drop = () => {
    if (drag && drag.before !== drag.id) changePersonal?.({ layout: quickLayout(ui.config, movedBefore(ids, drag.id, drag.before)) })
    setDrag(null)
  }
  const mark = (id: string) => {
    if (!drag || drag.before === drag.id || drag.id === id) return undefined
    if (drag.before === id) return 'before'
    return drag.before === null && id === pressable.at(-1) ? 'after' : undefined
  }
  return (
    <div
      className="kui-quick-bar"
      role="toolbar"
      aria-label={t('quickAccess')}
      data-testid={`${testId}-quick`}
      // The whole bar takes the drop, so one between two buttons is not lost; the buttons say where.
      onDragOver={(event) => {
        if (drag) event.preventDefault()
      }}
      onDrop={(event) => {
        if (!drag) return
        event.preventDefault()
        drop()
      }}
    >
      {shown.map((id, index) => {
        if (id === SEPARATOR) return <span key={`---${index}`} className="kui-action-separator" aria-hidden="true" />
        const { icon: Icon, label, checked, disabled, run } = items.get(id)!
        const props = {
          disabled,
          onClick: run,
          onContextMenu: elementMenu(id, QUICK),
          'data-kit-ui-id': id,
          'data-testid': `${testId}-quick-${id.replace(':', '-')}`,
          'data-drop': mark(id),
          ...(changePersonal && pressable.length > 1
            ? {
                draggable: true,
                onDragStart: (event: DragEvent<HTMLElement>) => {
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('application/x-kition-element', id)
                  setDrag({ id, before: id })
                },
                onDragOver: (event: DragEvent<HTMLElement>) => {
                  if (!drag) return
                  const before = placeAt(event, id)
                  if (before !== drag.before) setDrag({ ...drag, before })
                },
                onDragEnd: () => setDrag(null),
              }
            : {}),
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
