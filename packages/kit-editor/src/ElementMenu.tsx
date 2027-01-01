/**
 * What a person can do with an element, on a right-click (protocol section 9): put it in the quick
 * access bar or take it off, hide it (a notice can bring it back), and open Customize.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MenuItem, MenuSeparator, toast } from '@kition/tessera/ui'
import { useKitEditor } from './editor'
import { useElementItems } from './uiElements'
import { useUi } from './uiContext'
import { HOST_PREFIX } from './uiLayout'
import { QUICK } from './uiPlaces'
import { quickIds, quickLayout, quickRemovable } from './QuickBar'

export type ElementMenuState = { id: string; x: number; y: number; place?: string; quick?: boolean }

/** At a screen point, kept inside the window; Escape or a press elsewhere closes it. `label` is the element's name, when known. */
export function ElementMenu({ at, label, onClose }: { at: ElementMenuState; label: string | null; onClose: () => void }) {
  const { t, testId } = useKitEditor()
  const ui = useUi()
  const { item } = useElementItems()
  const popover = useRef<HTMLDivElement>(null)
  const { id, x, y } = at
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const width = popover.current?.offsetWidth ?? 160
    const height = popover.current?.offsetHeight ?? 40
    setPosition({ left: Math.max(4, Math.min(x, window.innerWidth - width - 4)), top: Math.max(4, Math.min(y, window.innerHeight - height - 4)) })
  }, [x, y])
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  const found = item(id, at.place)
  const name = found?.label ?? label
  const inBar = quickIds(ui.config).includes(id)
  const { changePersonal, openCustomize } = ui
  // A control drawn whole in its menu (a colour grid) is no button for the bar.
  const canAdd = !inBar && at.quick !== false && found !== null && !found.render
  const canRemove = inBar && quickRemovable(ui.config, id)
  // The host's own buttons stay (UI-C13): a person moves them, and takes off a copy they made.
  // A kit's own row it did not declare stays too: it is not in Customize, which could not bring it back.
  const canHide = !id.startsWith(HOST_PREFIX) && !(id.startsWith('control:') && label === null)
  const act = (change: () => void) => () => {
    onClose()
    change()
  }
  const hide = () => {
    const before = ui.store.get().personal
    changePersonal?.({ hide: [...before, id] })
    if (before.includes(id)) return
    toast.info(name === null ? t('elementHidden') : t('elementHiddenNamed', { name }), { action: { label: t('undo'), onClick: () => changePersonal?.({ hide: ui.store.get().personal.filter((item) => item !== id) }) } })
  }
  return (
    <div className="kui-dialog-backdrop kui-hide-menu-backdrop" onPointerDown={onClose} onContextMenu={(event) => event.preventDefault()}>
      <div ref={popover} className="kui-popover kui-hide-menu" role="menu" style={position ?? { left: x, top: y, visibility: 'hidden' }} onPointerDown={(event) => event.stopPropagation()}>
        {canAdd ? <MenuItem label={t('quickAdd')} onSelect={act(() => changePersonal?.({ layout: quickLayout(ui.config, [...quickIds(ui.config), id]) }))} testId={`${testId}-quick-add`} /> : null}
        {canRemove ? <MenuItem label={t('quickRemove')} onSelect={act(() => changePersonal?.({ layout: quickLayout(ui.config, quickIds(ui.config).filter((item) => item !== id)) }))} testId={`${testId}-quick-remove`} /> : null}
        {canHide ? <MenuItem label={name === null ? t('hideElement') : t('hideElementNamed', { name })} onSelect={act(hide)} testId={`${testId}-hide-element`} /> : null}
        {canAdd || canRemove || canHide ? <MenuSeparator /> : null}
        <MenuItem label={t('customize')} onSelect={act(() => openCustomize?.(at.place === QUICK ? 'quick' : undefined))} testId={`${testId}-hide-customize`} />
      </div>
    </div>
  )
}
