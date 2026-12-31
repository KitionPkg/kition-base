import type { KitEngineRequest } from './kitEngine'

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
  /** Reads one pack while the engine goes on; rejects when it cannot be had, and tries again when asked again. */
  load(name: string): Promise<void>
}

/** What is asked at once, whatever is there: it opens, draws or only describes the document. */
const AT_ONCE: ReadonlySet<KitEngineRequest['method']> = new Set(['open', 'create', 'render', 'renderArea', 'info', 'commands', 'summary', 'lendHandle', 'modelReply'])

/** The engine's member behind a request, where the request is not named after it. */
const MEMBER: { readonly [method in KitEngineRequest['method']]?: string } = {
  save: 'save',
  saveWithKdmState: 'snapshot',
  markSaved: 'markSaved',
  saveDropped: 'saveDropped',
  disabledCommands: 'disabledCommands',
  kdmStateSnapshot: 'snapshot',
  kdmStateVersion: 'version',
  kdmStateDocId: 'version',
  liveStart: 'startLive',
  liveExport: 'exportLive',
  liveReceive: 'receiveLive',
}

/** The name `runs` knows a request by; null for one it cannot know. */
function nameOf(request: KitEngineRequest): string | null {
  // An agent's step runs in a state of its own, which the everyday work has none of.
  if (request.method === 'execute') return request.agent === undefined ? request.command : null
  if (request.method === 'invoke' || request.method === 'tool') return request.name
  return MEMBER[request.method] ?? null
}

/** How long a pack that could not be read waits until it is read again (milliseconds): twice as long each time, to half a minute. */
const RETRY_MS = 1000
const RETRY_MAX_MS = 30_000

/**
 * Has requests wait for the pack they need, in the order they were asked, while the document is drawn
 * and scrolled. A pack that cannot be had is read again for as long as it takes, so what a person typed
 * is not lost: it is done once the pack is there.
 */
export class PackGate {
  private readonly runs: ReadonlyMap<string, ReadonlySet<string>>
  private readonly reading = new Map<string, Promise<void>>()
  /** Ends the wait of the packs that could not be read. */
  private readonly again = new Set<() => void>()
  /** The request that waits last: whatever is asked now comes after it. */
  private last: Promise<void> | null = null

  constructor(private readonly packs: EnginePacks) {
    this.runs = new Map(Object.entries(packs.runs).map(([pack, names]) => [pack, new Set(names)]))
  }

  /**
   * What `request` waits for; null when it can run now. Who only looks at the document (`readOnly`) reads
   * no more than what is done needs: the first pack answers what it was seen to answer.
   */
  wait(request: KitEngineRequest, readOnly: boolean): Promise<void> | null {
    if (AT_ONCE.has(request.method)) return null
    const packs = this.needed(request, readOnly)
    if (!this.last && packs.every((name) => this.packs.ready(name))) return null
    const turn: Promise<void> = Promise.all([this.last, this.read(packs)]).then(() => {
      if (this.last === turn) this.last = null
    })
    this.last = turn
    return turn
  }

  /** Reads every pack in the background, one after the other. */
  readAll() {
    void this.read(this.packs.names)
  }

  /** Reads what could not be had again now: the connection is back. */
  retry() {
    for (const again of [...this.again]) again()
  }

  private needed(request: KitEngineRequest, readOnly: boolean): readonly string[] {
    const name = nameOf(request)
    const { names } = this.packs
    if (name === null) return names
    if (readOnly && this.runs.get('core')?.has(name)) return []
    const last = names.findIndex((pack, index) => this.runs.get(pack)?.has(name) || (index === 0 && this.runs.get('core')?.has(name)))
    return last < 0 ? names : names.slice(0, last + 1)
  }

  private async read(names: readonly string[]) {
    for (const name of names) if (!this.packs.ready(name)) await this.bring(name)
  }

  private bring(name: string): Promise<void> {
    let reading = this.reading.get(name)
    if (!reading) {
      reading = this.keepReading(name).finally(() => this.reading.delete(name))
      this.reading.set(name, reading)
    }
    return reading
  }

  private async keepReading(name: string) {
    for (let failed = 0; ; failed++) {
      try {
        return await this.packs.load(name)
      } catch {
        await new Promise<void>((resolve) => {
          const go = () => {
            clearTimeout(timer)
            this.again.delete(go)
            resolve()
          }
          const timer = setTimeout(go, Math.min(RETRY_MS * 2 ** failed, RETRY_MAX_MS))
          this.again.add(go)
        })
      }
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
