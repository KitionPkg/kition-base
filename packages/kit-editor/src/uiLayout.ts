/**
 * How a place of the editor (a menu, a pop-up menu, the quick access bar) is arranged from lists
 * (Kit UI protocol section 9): the kit's default, then the host's list, then the person's. Pure
 * functions over element ids; `---` is a separator, `*` the rest of the default, `-<id>` and
 * `-<prefix>*` take elements away, and `-*` takes away the rest.
 */
import type { KitUiLayout } from '@kition/kit-ui-protocol'

export const SEPARATOR = '---'
const REST = '*'
const NO_REST = '-*'

/** The prefix of a host button's element id. */
export const HOST_PREFIX = 'host:'

/** A menu path's place: `menu:Insert/Table`, or a pop-up menu's own id (`popup:context/Format`). */
export function placeOf(path: string) {
  return path.startsWith('popup:') ? path : `menu:${path}`
}

type Warn = (message: string) => void

/** Whether `pattern` names `id`: the same id, or a prefix ending in `*`. */
export function matches(pattern: string, id: string) {
  return pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id
}

/** An entry that names an element to draw. */
const names = (entry: string) => entry !== SEPARATOR && entry !== REST && !entry.startsWith('-')

/** A layout, place by place: a place that is not a list and an entry that is not a string are dropped with a warning (UI-C14). */
export function parseLayout(raw: unknown, where: string, warn: Warn): KitUiLayout {
  if (raw === undefined) return {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    warn(`ui.${where} is not an object`)
    return {}
  }
  const out: KitUiLayout = {}
  for (const [place, list] of Object.entries(raw)) {
    if (place === '__proto__') continue
    if (!Array.isArray(list)) {
      warn(`ui.${where}[${JSON.stringify(place)}] is not a list`)
      continue
    }
    out[place] = list.filter((entry): entry is string => {
      const ok = typeof entry === 'string' && entry !== ''
      if (!ok) warn(`ui.${where}[${JSON.stringify(place)}]: ${String(entry)} is not an entry`)
      return ok
    })
  }
  return out
}

/**
 * `defaults` arranged by `list`: the elements it names where it names them (the first time), and
 * the rest of the default at its first `*`, or at the end. In the person's list (`person`) a `-`
 * does not take a host's button away (UI-C13). Separators are left as they come (`tidy`).
 */
export function arrange(defaults: readonly string[], list: readonly string[] | undefined, person = false): string[] {
  if (!list) return [...defaults]
  const named = new Set(list.filter(names))
  const noRest = list.includes(NO_REST)
  const away = list.filter((entry) => entry.startsWith('-') && entry !== SEPARATOR && entry !== NO_REST).map((entry) => entry.slice(1))
  const kept = (id: string) => person && id.startsWith(HOST_PREFIX)
  const rest = defaults.filter((id) => {
    if (named.has(id)) return false
    if (kept(id)) return true
    if (noRest) return false
    return id === SEPARATOR || !away.some((pattern) => matches(pattern, id))
  })
  const out: string[] = []
  const drawn = new Set<string>()
  let placed = false
  for (const entry of list) {
    if (entry === SEPARATOR) out.push(entry)
    else if (entry === REST) {
      if (!placed && !noRest) {
        out.push(...rest)
        placed = true
      }
    } else if (names(entry) && !drawn.has(entry)) {
      drawn.add(entry)
      out.push(entry)
    }
  }
  if (!placed) out.push(...rest)
  return out
}

/** A list without separators that lead, trail, or follow another separator. */
export function tidy(list: readonly string[]): string[] {
  const out: string[] = []
  for (const id of list) {
    if (id === SEPARATOR && (out.length === 0 || out.at(-1) === SEPARATOR)) continue
    out.push(id)
  }
  if (out.at(-1) === SEPARATOR) out.pop()
  return out
}

/**
 * The person's list that draws `wanted` from `defaults` (the kit's and the host's): what is shown,
 * in order, and a `-<id>` for each default element taken away, so that an element the kit adds
 * later still shows (UI-C12). What `before`, their list until now, takes away stays away, also an
 * element that is not there now (UI-C14). `null` when the place is as it was: there is nothing to keep.
 */
export function listFor(defaults: readonly string[], wanted: readonly string[], before: readonly string[] = []): string[] | null {
  const shown = new Set(wanted)
  const taken = before.filter((entry) => entry.startsWith('-') && entry !== SEPARATOR && !shown.has(entry.slice(1)))
  if (!taken.length && defaults.length === wanted.length && defaults.every((id, index) => id === wanted[index])) return null
  return [...wanted, ...new Set([...defaults.filter((id) => id !== SEPARATOR && !shown.has(id)).map((id) => `-${id}`), ...taken])]
}
