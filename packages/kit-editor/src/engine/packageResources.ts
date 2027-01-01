/**
 * The files a kit brings that not every document needs, the worker side (engine contract E9c,
 * docs/standards/kit-resources.md): its fonts, the recordings of its instruments. The engine names a
 * file it needs and has not got by its path (`packageResources()`, `backgroundResources()`); the
 * `resources.lock.json` beside the kit's `kit.json` says which bytes that is; and the file is read under
 * its kind and content, `<kind>/<sha256>.<extension>`, from the folder the host gives, which every kit
 * shares, or from the package's own `resources/`. A document that needs no Chinese so never loads a
 * Chinese font, and is laid out as with every font loaded.
 *
 * A file is there, on its way, or cannot be had for now. Only one the lock does not list is given up:
 * without a connection the engine is not told that a font does not exist, and the file is read again
 * later, for as long as the document needs it.
 */

/** Gives the engine one file the kit brings, empty for one its lock does not list; answers whether it has something new. */
export type AddPackageResource = (path: string, bytes: Uint8Array) => boolean

/** One file of the lock, as far as a page needs it. */
export type LockedFile = { path: string; sha256: string; size: number }

/** What became of a file: its bytes, or why there are none; `gone` when asking again changes nothing. */
export type ResourceAnswer = { bytes: Uint8Array } | { why: string; gone: boolean }

/** Reads the file at `url`, which has the SHA-256 `sha256`. */
export type ReadLocked = (url: string, sha256: string) => Promise<ResourceAnswer>

const HEX = /^[0-9a-f]{64}$/

/** A SHA-256 in hexadecimal as the integrity a browser checks a response with. */
export function integrityOf(sha256: string): string {
  const bytes = sha256.match(/../g)!.map((pair) => String.fromCharCode(parseInt(pair, 16)))
  return `sha256-${btoa(bytes.join(''))}`
}

async function fetchLocked(url: string, sha256: string): Promise<ResourceAnswer> {
  try {
    // The browser refuses other bytes than the lock's, and keeps the right ones for every kit.
    const response = await fetch(url, { integrity: integrityOf(sha256) })
    if (response.ok) return { bytes: new Uint8Array(await response.arrayBuffer()) }
    const why = response.headers.get('content-type')?.startsWith('text/plain') ? (await response.text().catch(() => '')).slice(0, 500) : ''
    return { why: why || `HTTP ${response.status}`, gone: false }
  } catch (error) {
    return { why: error instanceof Error ? error.message : String(error), gone: false }
  }
}

/** Whether `path` names a file below the folder: names between single slashes, none of them hidden or `..`. */
const isPath = (path: string) => !/[\\:]/.test(path) && path.split('/').every((name) => name !== '' && !name.startsWith('.'))

/** The files a document says it needs (`packageResources()` as JSON), checked: paths in the folder, nothing else. */
export function parseResources(json: unknown): string[] {
  let list: unknown
  try {
    list = typeof json === 'string' ? JSON.parse(json) : null
  } catch {
    return []
  }
  return Array.isArray(list) ? list.filter((path): path is string => typeof path === 'string' && isPath(path)) : []
}

/** The files of a lock's text by their paths; throws when it is no lock this page can read. */
export function parseLock(text: string): Map<string, LockedFile> {
  const lock = JSON.parse(text) as { format?: unknown; files?: unknown }
  if (lock.format !== 1 || !Array.isArray(lock.files)) throw new Error(`resources.lock.json has the format ${String(lock.format)}, and this editor reads 1`)
  const files = new Map<string, LockedFile>()
  for (const file of lock.files as (Partial<LockedFile> | null)[]) {
    if (typeof file?.path !== 'string' || typeof file.sha256 !== 'string' || !HEX.test(file.sha256) || typeof file.size !== 'number') throw new Error('resources.lock.json lists a file without its path, sha256 and size')
    files.set(file.path, { path: file.path, sha256: file.sha256, size: file.size })
  }
  return files
}

/** The name of `file` in a folder of resources: its kind, then its content (`fonts/29160a80….ttf`). */
export const nameOf = (file: { path: string; sha256: string }) =>
  `${file.path.slice(0, file.path.indexOf('/'))}/${file.sha256}.${file.path.slice(file.path.lastIndexOf('.') + 1)}`

/** How long a file that could not be read is not asked for again (milliseconds): twice as long each time, to half a minute. */
const RETRY_MS = 1000
const RETRY_MAX_MS = 30_000

/**
 * How long files asked for together wait for each other (milliseconds), from when the first of them is in: those on this
 * machine come together so, and an engine that lays its text out again each time does so less
 * often: twice as long after each time it got some.
 */
const TOGETHER_MS = 50
const TOGETHER_MAX_MS = 400

/** What the engine was given: how many files it took, and whether it was told anything new. */
export type Given = { added: number; settled: boolean }

export class PackageResources {
  /** The files that could not be had, by their paths: why, how often in a row, and when to ask again. */
  private readonly failed = new Map<string, { why: string; times: number; again: number }>()
  /** The files {@link giveEach} has on their way, until the engine has them. */
  private readonly coming = new Set<string>()

  /** `folder`: the URL of the folder of resources, its files named by {@link nameOf}. */
  constructor(
    private readonly files: ReadonlyMap<string, LockedFile>,
    private readonly folder: URL,
    private readonly add: AddPackageResource,
    private readonly read: ReadLocked = fetchLocked,
  ) {}

  /** Those of `paths` that were asked for and could not be had, with why. */
  missing(paths: Iterable<string>): { path: string; why: string }[] {
    return [...paths].flatMap((path) => (this.failed.has(path) ? [{ path, why: this.failed.get(path)!.why }] : []))
  }

  /** In how many milliseconds the first of `paths` that could not be had may be asked for again; null when all were had or are on their way. */
  again(paths: Iterable<string>): number | null {
    const times = [...paths].flatMap((path) => (this.coming.has(path) ? [] : (this.failed.get(path)?.again ?? [])))
    return times.length ? Math.max(0, Math.min(...times) - Date.now()) : null
  }

  /** The connection is back: what could not be had is asked for again at once. */
  retry() {
    for (const failure of this.failed.values()) Object.assign(failure, { times: 0, again: 0 })
  }

  /**
   * Reads the files at `paths` at once and gives them to the engine in the order it listed them. Those
   * that could not be had a moment ago are only asked for again when `now`. Answers how many the engine
   * took, and whether it was told anything new: it hears nothing of a file that cannot be had for now
   * ({@link missing}), and one the kit does not list is empty.
   */
  async give(paths: readonly string[], now = false): Promise<Given> {
    const asked = paths.filter((path) => now || (this.failed.get(path)?.again ?? 0) <= Date.now())
    const answers = await Promise.all(asked.map((path) => this.answer(path)))
    return this.hand(asked.map((path, at) => [path, answers[at]]))
  }

  /**
   * Has the files at `paths` read that are not on their way and could not be had a moment ago, and gives
   * the engine each one soon after it is in, so none waits for a slow one; those that are in by then go
   * together, in the order it listed them. `came` hears what the engine was given each time, also when a
   * file could not be had. Answers whether it began to read any.
   */
  giveEach(paths: readonly string[], came: (given: Given) => void): boolean {
    const asked = paths.filter((path) => !this.coming.has(path) && (this.failed.get(path)?.again ?? 0) <= Date.now())
    const here = new Map<string, ResourceAnswer>()
    const hand = () => {
      const those = asked.flatMap((path): [string, ResourceAnswer][] => (here.has(path) ? [[path, here.get(path)!]] : []))
      here.clear()
      for (const [path] of those) this.coming.delete(path)
      came(this.hand(those))
    }
    let left = asked.length
    let wait = TOGETHER_MS
    let together: ReturnType<typeof setTimeout> | undefined
    for (const path of asked) {
      this.coming.add(path)
      void this.answer(path).then((answer) => {
        here.set(path, answer)
        if (--left === 0) {
          clearTimeout(together)
          hand()
        } else {
          together ??= setTimeout(() => {
            together = undefined
            wait = Math.min(wait * 2, TOGETHER_MAX_MS)
            hand()
          }, wait)
        }
      })
    }
    return asked.length > 0
  }

  /** Whether any file is on its way ({@link giveEach}), needed still or not. */
  get busy(): boolean {
    return this.coming.size > 0
  }

  /** Whether one of `paths` is on its way ({@link giveEach}). */
  isComing(paths: Iterable<string>): boolean {
    return [...paths].some((path) => this.coming.has(path))
  }

  /** Gives the engine what became of files, but nothing of one that cannot be had for now. */
  private hand(answers: readonly [string, ResourceAnswer][]): Given {
    let added = 0
    let settled = false
    for (const [path, answer] of answers) {
      if (!('bytes' in answer) && !answer.gone) continue
      settled = true
      try {
        if (this.add(path, 'bytes' in answer ? answer.bytes : new Uint8Array(0))) added++
      } catch {
        // A file the engine cannot take: it goes on with what it has.
      }
    }
    return { added, settled }
  }

  /** Reads the file at `path` and gives it to the engine; answers whether it was read, and whether the engine then had something new. */
  async bring(path: string): Promise<{ read: boolean; added: boolean }> {
    const answer = await this.answer(path)
    if (!('bytes' in answer)) return { read: false, added: false }
    try {
      return { read: true, added: this.add(path, answer.bytes) }
    } catch {
      return { read: true, added: false }
    }
  }

  private async answer(path: string): Promise<ResourceAnswer> {
    const file = this.files.get(path)
    if (!file) return { why: 'the kit does not list it', gone: true }
    const answer = await this.read(new URL(nameOf(file), this.folder).href, file.sha256).catch((error: unknown) => ({ why: String(error), gone: false }))
    if ('bytes' in answer) {
      this.failed.delete(path)
      return answer
    }
    // The kit lists it, so it exists: a host that does not know it now may know it later.
    const times = (this.failed.get(path)?.times ?? 0) + 1
    this.failed.set(path, { why: answer.why, times, again: Date.now() + Math.min(RETRY_MS * 2 ** (times - 1), RETRY_MAX_MS) })
    return { why: answer.why, gone: false }
  }
}
