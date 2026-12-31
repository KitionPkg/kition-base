/**
 * The places of the editor (protocol section 9): which of them a list arranges, and what a place
 * holds once the host's list and the person's are applied. Pure.
 */
import type { KitUiLayout } from '@kition/kit-ui-protocol'
import { HOST_PREFIX, arrange } from './uiLayout'
import { buttonsAt, type UiConfig } from './uiConfig'

/** The quick access bar. */
export const QUICK = 'quick'

/** A menu path's place: `menu:Insert/Table`, or a pop-up menu's own id (`popup:context/Format`). */
export function placeOf(path: string) {
  return path.startsWith('popup:') ? path : `menu:${path}`
}

/** Whether a list arranges `place`: a menu but File (CM-S1), a pop-up menu, the quick access bar. */
export function isArrangeable(place: string) {
  if (place === QUICK) return true
  if (place.startsWith('menu:')) return place !== 'menu:File' && !place.startsWith('menu:File/')
  return place.startsWith('popup:')
}

const listOf = (layout: KitUiLayout, place: string) => (Object.hasOwn(layout, place) ? layout[place] : undefined)

/** Whether the host or the person arranged `place`. */
export function isArranged(config: Pick<UiConfig, 'layout' | 'personalLayout'>, place: string) {
  return isArrangeable(place) && (listOf(config.layout, place) !== undefined || listOf(config.personalLayout, place) !== undefined)
}

/** The kit's default of `place` as the host has it: with the host's buttons at its end, arranged by the host's list. */
export function hostArranged(config: UiConfig, place: string, defaults: readonly string[]): string[] {
  const all = [...defaults, ...buttonsAt(config, place).map((button) => `${HOST_PREFIX}${button.id}`)]
  return isArrangeable(place) ? arrange(all, listOf(config.layout, place)) : all
}

/** What `place` holds, in order, before what cannot be drawn is left out: the kit's default, the host's list, the person's (UI-C9). */
export function arrangePlace(config: UiConfig, place: string, defaults: readonly string[]): string[] {
  const list = hostArranged(config, place, defaults)
  return isArrangeable(place) ? arrange(list, listOf(config.personalLayout, place), true) : list
}
