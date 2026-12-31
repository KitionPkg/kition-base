/**
 * The editor's live UI configuration (protocol section 9): the host's, replaced by `ui/configure`,
 * and what the person chose (hides, arranged places, the display mode), applied at once and kept
 * by the host (`host/customize`).
 */
import type { KitNotifications, KitUiLayout, KitUiPersonal } from '@kition/kit-ui-protocol'
import type { DisplayMode } from './frame/modes'
import { personalOf, type UiConfig } from './uiConfig'

/** What a person may change of their own: only the members given change. */
export type PersonalChange = { hide?: string[]; layout?: KitUiLayout; mode?: DisplayMode | null }

export type UiStore = {
  get: () => UiConfig
  /** For `useSyncExternalStore`. */
  subscribe: (listener: () => void) => () => void
  /**
   * Replaces the host's configuration. The person's choices stay as they are while a change of
   * theirs is being kept, and with `keepPersonal` (the host sent none).
   */
  replace: (config: UiConfig, options?: { keepPersonal?: boolean }) => void
  /** Whether the host keeps what the person chooses (capability `customize`). */
  customizable: boolean
  /** Sets the person's hides; rejects when the host could not keep them (they still apply). */
  setPersonal: (hide: string[]) => Promise<void>
  /** Changes what the person chose; rejects as `setPersonal` does. */
  changePersonal: (change: PersonalChange) => Promise<void>
  /** A host button was pressed (`ui/action`). */
  action: (params: KitNotifications['ui/action']) => void
}

type Waiter = { resolve: () => void; reject: (error: unknown) => void }

/**
 * Has the host keep the person's choices, one call at a time: a change made while a call runs
 * waits, and only the last of those is sent, so an older one never lands on a newer. Every change
 * is answered by the call that kept it, or a later one. `idle` hears when nothing is left to keep.
 */
function keeper(customize: (personal: KitUiPersonal) => Promise<void>, idle: () => void) {
  let running = false
  let next: { personal: KitUiPersonal; waiters: Waiter[] } | null = null
  const send = async (personal: KitUiPersonal, waiters: Waiter[]) => {
    running = true
    try {
      await customize(personal)
      for (const waiter of waiters) waiter.resolve()
    } catch (error) {
      for (const waiter of waiters) waiter.reject(error)
    }
    running = false
    const queued = next
    next = null
    if (queued) void send(queued.personal, queued.waiters)
    else idle()
  }
  return (personal: KitUiPersonal) =>
    new Promise<void>((resolve, reject) => {
      const waiter = { resolve, reject }
      if (running) next = { personal, waiters: [...(next?.waiters ?? []), waiter] }
      else void send(personal, [waiter])
    })
}

export function createUiStore(
  initial: UiConfig,
  customize: ((personal: KitUiPersonal) => Promise<void>) | null,
  action: (params: KitNotifications['ui/action']) => void,
): UiStore {
  let config = initial
  /** A change of the person's the host has not finished keeping: a `replace` leaves their choices alone meanwhile. */
  let pending = false
  const keep = customize ? keeper(customize, () => void (pending = false)) : null
  const listeners = new Set<() => void>()
  const set = (next: UiConfig) => {
    config = next
    for (const listener of listeners) listener()
  }
  const changePersonal = async ({ hide, layout, mode }: PersonalChange) => {
    pending = keep !== null
    set({
      ...config,
      ...(hide ? { personal: [...new Set(hide)] } : {}),
      ...(layout ? { personalLayout: layout } : {}),
      ...(mode !== undefined ? { personalMode: mode } : {}),
    })
    await keep?.(personalOf(config))
  }
  return {
    get: () => config,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    replace: (next, { keepPersonal = false } = {}) => set(pending || keepPersonal ? { ...next, personal: config.personal, personalLayout: config.personalLayout, personalMode: config.personalMode } : next),
    customizable: customize !== null,
    setPersonal: (hide) => changePersonal({ hide }),
    changePersonal,
    action,
  }
}
