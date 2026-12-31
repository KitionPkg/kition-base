/** The host's buttons (protocol section 9) where a shared container draws them. */
import { createContext, useContext } from 'react'
import { Button, ICON_STROKE, MenuItem, RibbonButton } from '@kition/tessera/ui'
import { useUi } from './uiContext'
import { HOST_PREFIX } from './uiLayout'
import { isArranged } from './uiPlaces'
import { useElementItems, useElementMenu } from './uiElements'

export { HOST_ICONS, hostIcon } from './hostIcons'

/**
 * Inside a menu drawn from its arranged list (`useVisibleMenus`, `KitPopup`): a place with a list
 * holds the host's buttons where the list has them, so they are not drawn at its end too.
 */
export const ArrangedMenu = createContext(false)

/** The host buttons at `place`, as menu items, ribbon buttons, or document action buttons. */
export function HostButtons({ place, as }: { place: string; as: 'menu' | 'ribbon' | 'action' }) {
  const ui = useUi()
  const { item: itemOf } = useElementItems()
  const elementMenu = useElementMenu()
  if (useContext(ArrangedMenu) && isArranged(ui.config, place)) return null
  return (
    <>
      {ui.buttons(place).map((button) => {
        const item = itemOf(`${HOST_PREFIX}${button.id}`, place)
        if (!item) return null
        const { icon: Icon, label, disabled, id: uiId } = item
        const onContextMenu = elementMenu(uiId, place)
        if (as === 'menu')
          return (
            <div key={button.id} onContextMenu={onContextMenu} style={{ display: 'contents' }}>
              <MenuItem icon={Icon} label={label} shortcut={item.shortcut} disabled={disabled} onSelect={item.run} uiId={uiId} />
            </div>
          )
        if (as === 'ribbon') return <RibbonButton key={button.id} icon={Icon} label={label} pressed={button.pressed} disabled={disabled} onClick={item.run} onContextMenu={onContextMenu} data-kit-ui-id={uiId} />
        return (
          <Button key={button.id} variant="ghost" aria-pressed={button.pressed} disabled={disabled} onClick={item.run} onContextMenu={onContextMenu} data-kit-ui-id={uiId}>
            {Icon ? <Icon size={15} strokeWidth={ICON_STROKE} aria-hidden="true" /> : null}
            {label}
          </Button>
        )
      })}
    </>
  )
}
