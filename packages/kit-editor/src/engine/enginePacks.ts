import type { KitEngineRequest } from './kitEngine'
import { KitEngineRefusal, RESOURCES_REASON } from './refusal'

/**
 * An engine in packs (Kition Base `tools/engine-packs.mjs`): its module starts with the pack that opens
 * and draws a document, and answers this for the others. An engine in one piece has none of it.
 */
export type EnginePacks = {
  /** The packs after the first, in the order they are read. */
  readonly names: readonly string[]
  /**
   * What a document does with the packs read so far: `core` what runs with the first alone, and by the
   * name of each later one what runs once that is in too. Commands by their ids, the rest by the name
   * of the engine's member. What is in none of them may need every pack.
   */
  readonly runs: Readonly<Record<string, readonly string[]>>
  ready(name: string): boolean
  /**
   * Reads one pack while the engine goes on, until `signal` ends it; tries again when asked again. The
   * error it rejects with is `gone` where the server has nothing in its place, or something else.
   */
  load(name: string, signal?: AbortSignal): Promise<void>
}

type Method = KitEngineRequest['method']

/** What is asked at once, whatever is there: it opens, draws or only describes the document. */
const AT_ONCE: ReadonlySet<Method> = new Set<Method>(['open', 'create', 'render', 'renderArea', 'info', 'commands', 'summary', 'lendHandle', 'modelReply'])

/** Whether a request waits for no part of the engine, and for nothing that does. */
export const runsAtOnce = (request: KitEngineRequest) => AT_ONCE.has(request.method)

/** The engine's members behind a request that is not named after one. */
const MEMBERS: { readonly [method in Method]?: readonly string[] } = {
  takeBack: ['takeBackStep'],
  agentInspect: ['agentInspect'],
  agentCommands: ['agentCommands'],
  disabledCommands: ['disabledCommands'],
  check: ['check', 'invalidValues'],
  invalidValues: ['invalidValues'],
  takeOutput: ['takeOutput'],
  save: ['save'],
  saveWithKdmState: ['save', 'snapshot', 'blobs', 'version'],
  markSaved: ['markSaved'],
  saveDropped: ['saveDropped'],
  kdmStateSnapshot: ['snapshot', 'blobs', 'version'],
  kdmStateVersion: ['version'],
  kdmStateDocId: ['version'],
  kdmStateExport: ['exportChanges', 'blobsSince'],
  kdmStateImport: ['importChanges'],
  kdmStateMerge: ['mergeChanges'],
  kdmStateCompare: ['compareChanges'],
  kdmStateRestore: ['restoreState'],
  touchedObjects: ['touchedObjects'],
  liveStart: ['startLive', 'version'],
  liveExport: ['exportLiveBatch', 'exportLive', 'blobsSince'],
  liveReceive: ['receiveLive', 'editorState', 'restoreEditorState'],
  liveAccept: ['acceptLive'],
  modelVersion: ['version'],
  modelChanges: ['changesSince', 'version'],
  modelDescribe: ['modelDescribe'],
  modelBatch: ['modelBatch'],
  premiseRead: ['premiseRead'],
}

/** The names `runs` knows a request by; none for one it cannot know. */
function namesOf(request: KitEngineRequest): readonly string[] {
  // An agent's step runs in a state of its own, which the everyday work has none of.
  if (request.method === 'execute') return request.agent === undefined ? [request.command] : []
  if (request.method === 'invoke' || request.method === 'tool') return [request.name]
  return MEMBERS[request.method] ?? []
}

/** How long a pack that could not be read waits until it is read again (milliseconds): twice as long each time, to half a minute. */
const RETRY_MS = 1000
const RETRY_MAX_MS = 30_000
/** After so many tries a request that may be refused is. */
const TRIES = 5
/** How long one read may take (milliseconds), twice as long after each that took longer: a connection that stands still ends by itself only after minutes, or never. */
const READ_MS = 60_000
const READ_MAX_MS = 480_000

/** Who waits for a pack, and whether it is refused once that failed often enough: `gone`, that the server has it no more. */
type Waiter = { givesUp: (gone: boolean) => boolean; came: () => void; refused: (error: Error) => void }
/** A pack being read: how often that failed since it was last asked for, who waits for it, and how the pause after a failure ends. */
type Reading = { failed: number; waiters: Set<Waiter>; now: (() => void) | null }

/**
 * Says what a request needs of the engine that is not there yet, and reads it. The pack of everyday editing
 * is read again for as long as it takes, so what a person typed is not lost: it is done once the pack is
 * there. What can be asked again, or needs a later pack, is refused after a while instead, and what came
 * after it goes on; so is everything when the server has no such pack any more.
 */
export class PackGate {
  private readonly runs: ReadonlyMap<string, ReadonlySet<string>>
  private readonly reading = new Map<string, Reading>()
  /** They are read in the background. */
  private all = false

  constructor(private readonly packs: EnginePacks) {
    this.runs = new Map(Object.entries(packs.runs).map(([pack, names]) => [pack, new Set(names)]))
  }

  /**
   * The wait of `request` for what it needs; null when it can run now. Who only looks at the document
   * (`readOnly`) reads no more than what is done needs: the first pack answers what it was seen to
   * answer. `keep`: it would be lost when it is refused, or what comes after it done in another place.
   */
  wait(request: KitEngineRequest, readOnly: boolean, keep: boolean): Promise<void> | null {
    const packs = runsAtOnce(request) ? [] : this.needed(request, readOnly).filter((name) => !this.packs.ready(name))
    return packs.length ? this.read(packs, keep) : null
  }

  /** Whether who only looks at a document asks the engine for this. */
  looks(name: string): boolean {
    return this.runs.get('core')?.has(name) === true
  }

  /** Reads every pack in the background, one after the other. */
  readAll() {
    if (this.all || this.packs.names.every((name) => this.packs.ready(name))) return
    this.all = true
    void (async () => {
      for (const name of this.packs.names) await new Promise<void>((came) => this.bring(name, { givesUp: () => false, came, refused: () => came() }))
      this.all = false
    })()
  }

  /** Reads what could not be had again now: the connection is back. */
  retry() {
    for (const { now } of this.reading.values()) now?.()
  }

  private needed(request: KitEngineRequest, readOnly: boolean): readonly string[] {
    const { names } = this.packs
    const order = ['core', ...names]
    const places = namesOf(request).map((name) => order.findIndex((pack) => this.runs.get(pack)?.has(name))).filter((place) => place >= 0)
    if (!places.length) return names
    // For who edits, the first pack's own work needs the next one too: a document that changes is laid out and followed in other ways.
    return names.slice(0, Math.max(...places, readOnly ? 0 : 1))
  }

  private async read(names: readonly string[], keep: boolean) {
    for (const name of names) await new Promise<void>((came, refused) => this.bring(name, { givesUp: (gone) => gone || !keep || name !== this.packs.names[0], came, refused }))
  }

  private bring(name: string, waiter: Waiter) {
    if (this.packs.ready(name)) return waiter.came()
    let reading = this.reading.get(name)
    if (reading) {
      reading.waiters.add(waiter)
      return reading.now?.()
    }
    reading = { failed: 0, waiters: new Set([waiter]), now: null }
    this.reading.set(name, reading)
    void this.keepReading(name, reading)
  }

  private async keepReading(name: string, reading: Reading) {
    let slow = 0
    while (reading.waiters.size) {
      const deadline = new AbortController()
      const timer = setTimeout(() => {
        slow++
        deadline.abort()
      }, Math.min(READ_MS * 2 ** slow, READ_MAX_MS))
      try {
        await this.packs.load(name, deadline.signal)
        this.reading.delete(name)
        for (const { came } of reading.waiters) came()
        return
      } catch (error) {
        reading.failed++
        this.refuse(name, reading, error)
      } finally {
        clearTimeout(timer)
      }
      if (!reading.waiters.size) break
      await new Promise<void>((resolve) => {
        const go = () => {
          clearTimeout(pause)
          reading.now = null
          resolve()
        }
        const pause = setTimeout(go, Math.min(RETRY_MS * 2 ** (reading.failed - 1), RETRY_MAX_MS))
        reading.now = go
      })
    }
    this.reading.delete(name)
  }

  /** Refuses who has waited long enough for a pack that could not be read again. */
  private refuse(name: string, reading: Reading, error: unknown) {
    if (reading.failed < TRIES) return
    const gone = (error as { gone?: boolean } | null)?.gone === true
    const why = `it needs the engine's part ${name}, which could not be downloaded (${error instanceof Error ? error.message : String(error)})`
    for (const waiter of [...reading.waiters]) {
      if (!waiter.givesUp(gone)) continue
      reading.waiters.delete(waiter)
      waiter.refused(new KitEngineRefusal(RESOURCES_REASON, `the document was not changed: ${why}; ${gone ? 'load the page again' : 'try again once there is a connection'}`))
    }
  }
}

const gates = new WeakMap<EnginePacks, PackGate>()

/** The gate of a loaded engine module, one for each; null for an engine in one piece. */
export function packGate(module: { packs?: EnginePacks }): PackGate | null {
  if (!module.packs) return null
  let gate = gates.get(module.packs)
  if (!gate) gates.set(module.packs, (gate = new PackGate(module.packs)))
  return gate
}
