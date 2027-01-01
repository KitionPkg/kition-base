/**
 * The frame's layout state: the person's display mode (kept by the host, or per kit in the page's
 * storage; within what the kit draws and the host allows), the mode that fits the frame's width (step-down), and touch sizing.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import type { HostConnection } from '../host'
import { allowedModes, chosenMode, readStoredMode, stepDown, writeStoredMode, type DisplayMode } from './modes'

export type DisplayModeState = {
  /** The mode the person chose (or the default), before fitting. */
  chosen: DisplayMode
  allowed: readonly DisplayMode[]
  /** Chooses a mode, kept for the kit. */
  choose: (mode: DisplayMode) => void
}

/**
 * The person's display mode: one of their choices the host keeps (capability `customize`), else the
 * value in the page's storage (UI-C7), which is written either way: a host may not have a mode yet,
 * or not keep it. `failed` hears that the host could not keep it. `areas` is false for a frame
 * without tabs, where Menus and Classic draw the same: it then shows Menus, and offers no choice.
 */
export function useDisplayMode(host: HostConnection, areas = true, failed?: (error: unknown) => void): DisplayModeState {
  const { modes, personalMode } = useSyncExternalStore(host.ui.subscribe, host.ui.get)
  const kit = host.kit.id
  const keeps = host.ui.customizable
  const [stored, setStored] = useState(() => readStoredMode(kit))
  // Restore defaults clears the page's value as it changes the store.
  const own = keeps ? (personalMode ?? readStoredMode(kit)) : stored
  const supported = host.declaration?.modes
  const allowed = areas ? allowedModes(modes, supported) : (['menus'] as const)
  const chosen = areas ? chosenMode({ stored: own, rules: modes, kit: host.display, readOnly: host.readOnly === true, ...(supported ? { supported } : {}) }) : 'menus'
  const { ui } = host
  const latest = useRef(failed)
  latest.current = failed
  const choose = useCallback(
    (mode: DisplayMode) => {
      writeStoredMode(kit, mode)
      if (keeps) ui.changePersonal({ mode }).catch((error: unknown) => latest.current?.(error))
      else setStored(mode)
    },
    [keeps, kit, ui],
  )
  return { chosen, allowed, choose }
}

/**
 * The mode that fits: the frame's width (a `ResizeObserver` on its root; unbounded without one),
 * and per tab the width Classic's ribbon needed when it last overflowed. `measure` reads the
 * shown ribbon: one that overflows needs the frame's width plus what did not fit; one that
 * fits needs no more than the frame's width, and records nothing more.
 */
export function useStepDown(root: RefObject<HTMLElement | null>, chosen: DisplayMode, tab: string, allowed: readonly DisplayMode[]) {
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY)
  const [needs, setNeeds] = useState<ReadonlyMap<string, number>>(() => new Map())
  useLayoutEffect(() => {
    const node = root.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width
      if (next != null) setWidth(next)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [root])
  const effective = stepDown(chosen, width, { classic: needs.get(tab) }, allowed)
  const measure = useCallback(
    (panel: HTMLElement | null) => {
      const frame = root.current
      if (!panel || !frame || typeof ResizeObserver === 'undefined') return
      // The border box's width, as fractional as the observer's (clientWidth rounds).
      const frameWidth = frame.getBoundingClientRect().width
      const overflow = panel.scrollWidth - panel.clientWidth
      setNeeds((known) => {
        const had = known.get(tab)
        // Overflowing (1 px of slack for rounding): it needs the frame's width plus what did not fit.
        if (overflow > 1) {
          const need = Math.ceil(frameWidth + overflow)
          return had !== undefined && Math.abs(had - need) <= 1 ? known : new Map(known).set(tab, need)
        }
        // It fits: a need above this width was too high (the content shrank); a fit records none.
        if (had === undefined || had <= frameWidth) return known
        return new Map(known).set(tab, Math.floor(frameWidth))
      })
    },
    [root, tab],
  )
  return { effective, measure }
}

const COARSE = '(pointer: coarse)'

/** Whether the main pointer is coarse (a finger): the frame then sizes for touch. */
export function useTouchDensity() {
  const [touch, setTouch] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(COARSE).matches)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia(COARSE)
    const update = () => setTouch(query.matches)
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])
  return touch
}
