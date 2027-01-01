/** "Customize interface" for this editor: what it lists as it opens, and what saving it changes of the person's. */
import { useState } from 'react'
import type { KitUiElement } from '@kition/kit-ui-protocol'
import { CustomizeDialog, offeredIn, type CustomizePage, type QuickChoice, type QuickPage } from './CustomizeDialog'
import { quickIds, quickLayout, quickRemovable } from './QuickBar'
import { useKitEditor } from './editor'
import { clearStoredMode } from './frame/modes'
import { buttonLabel } from './uiConfig'
import { useUi } from './uiContext'
import { useElementItems } from './uiElements'
import { HOST_PREFIX, tidy } from './uiLayout'
import { QUICK, hostArranged } from './uiPlaces'
import type { PersonalChange } from './uiStore'

/** The menus an element is in, outermost first ("Insert › Notes"). */
function whereOf(element: KitUiElement, byId: ReadonlyMap<string, KitUiElement>) {
  const names: string[] = []
  const seen = new Set<string>()
  for (let parent = element.parent; parent !== null && !seen.has(parent); ) {
    seen.add(parent)
    const above = byId.get(parent)
    if (!above) break
    names.unshift(above.label)
    parent = above.parent
  }
  return names.join(' › ') || undefined
}

export function CustomizeInterface({ catalog, page, onSave, onClose }: { catalog: readonly KitUiElement[]; page?: CustomizePage; onSave: (change: PersonalChange) => void; onClose: () => void }) {
  const { t, host } = useKitEditor()
  const { config, locale } = useUi()
  const { item } = useElementItems()
  // As it opens: the lists stay still under the person's hands.
  const [quick] = useState<QuickPage>(() => {
    const byId = new Map(catalog.map((element) => [element.id, element]))
    const choices: QuickChoice[] = []
    const add = (id: string, where?: string) => {
      const found = item(id, QUICK)
      if (found && !found.render) choices.push({ id, label: found.label, icon: found.icon, where })
    }
    const offered = offeredIn(catalog)
    for (const element of catalog) {
      const inMenu = element.kind === 'command' && element.parent !== null
      if (offered(element) && (inMenu || element.kind === 'control' || element.kind === 'tool')) add(element.id, whereOf(element, byId))
    }
    for (const button of config.add) add(`${HOST_PREFIX}${button.id}`)
    const known = new Map(choices.map((choice) => [choice.id, choice]))
    return {
      ids: quickIds(config),
      defaults: tidy(hostArranged(config, QUICK, [])),
      choices,
      named: (id) => {
        const choice = known.get(id)
        if (choice) return choice
        const button = config.add.find((entry) => `${HOST_PREFIX}${entry.id}` === id)
        if (button) return { id, label: buttonLabel(button, locale) }
        // One the person hid, or that cannot be used now: listed, so that they can take it off.
        const element = byId.get(id)
        return element && !element.hidden ? { id, label: element.label } : null
      },
      removable: (id) => quickRemovable(config, id),
    }
  })
  return (
    <CustomizeDialog
      catalog={catalog}
      personal={config.personal}
      quick={quick}
      page={page}
      labels={{
        title: t('customizeTitle'),
        search: t('customizeSearch'),
        restore: t('customizeRestore'),
        cancel: t('cancel'),
        save: t('customizeSave'),
        quick: { show: t('customizeShow'), page: t('quickAccess'), empty: t('customizeQuickEmpty'), add: t('quickAdd'), up: t('moveUp'), down: t('moveDown'), remove: t('quickRemove'), separator: t('customizeSeparator') },
      }}
      onSave={(hide, bar) => {
        const changed = bar && (bar.restored || bar.ids.join('\n') !== quick.ids.join('\n'))
        if (bar?.restored) clearStoredMode(host.kit.id)
        onSave({ hide, ...(changed ? { layout: quickLayout(bar.restored ? { ...config, personalLayout: {} } : config, bar.ids) } : {}), ...(bar?.restored ? { mode: null } : {}) })
      }}
      onClose={onClose}
    />
  )
}
