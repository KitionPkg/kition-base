import type { KitEngineRequest, KitToolMethod } from './kitEngine'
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
   * of the engine's member. What is in none of them may need every pack; so may a press that is not a
   * single one on text without a modifier key, though `pointer` is in them (`PackGate`'s `plain`), and a
   * key with Cmd or Ctrl held, though `toolKey` is: it runs a command of the kit's.
   */
  readonly runs: Readonly<Record<string, readonly string[]>>
  /** The members an editor calls, and the commands it queries, that only read the document: what comes after one does not wait for it. */
  readonly reads?: readonly string[]
  ready(name: string): boolean
  /**
   * Reads one pack while the engine goes on, until `signal` ends it; tries again when asked again. The
   * error it rejects with is `gone` where the server has nothing in its place, or something else.
   */
  load(name: string, signal?: AbortSignal): Promise<void>
}

type Method = KitEngineRequest['method']

/** What is asked at once, whatever is there: it opens, draws or only describes the document. */
const AT_ONCE: ReadonlySet<Method> = new Set<Method>(['open', 'create', 'render', 'renderArea', 'info', 'commands', 'summary', 'lendHandle'])

/** Whether a request waits for no part of the engine, and for nothing that does. */
export const runsAtOnce = (request: KitEngineRequest) => AT_ONCE.has(request.method)

/** What a person writes with in the engine's own tools; the others choose, point or say something. */
export const WRITING_TOOLS: ReadonlySet<KitToolMethod> = new Set<KitToolMethod>(['toolText', 'toolKey', 'toolPreedit'])

/** Whether the open document has a member of this name. */
export type HasMember = (name: string) => boolean
/** The engine's cursor at the place of an event of the pointer; null where it says none. */
export type CursorAt = (event: Readonly<Record<string, unknown>>) => string | null

/** Whether a key with these modifiers held is a shortcut, whose command the engine runs. */
function runsCommand(mods: unknown): boolean {
  try {
    const { command, control } = (JSON.parse(mods as string) ?? {}) as { command?: unknown; control?: unknown }
    return Boolean(command) || Boolean(control)
  } catch {
    return true
  }
}

/** The members of the engine a request calls, a command by its id; null where that cannot be told. */
function membersOf(request: KitEngineRequest, readOnly: boolean, has: HasMember): readonly string[] | null {
  /** Those of them the engine has. */
  const there = (...names: string[]) => names.filter(has)
  /** The first of them the engine has; the last one is asked for in any case. */
  const one = (...names: string[]) => [names.find(has) ?? names.at(-1)!]
  switch (request.method) {
    // An agent's step runs in a state of its own, which the everyday work has none of.
    case 'execute':
      return request.agent === undefined ? [request.command] : null
    case 'tool':
    case 'invoke':
      return [request.name]
    case 'takeBack':
      return ['takeBackStep']
    case 'agentInspect':
      return one('agentInspect', 'inspect')
    case 'agentCommands':
      return one('agentCommands', 'commands')
    case 'disabledCommands':
      return one('disabledCommands', 'commands')
    case 'check':
      return [...(request.agent === true ? one('agentCheck', 'check') : ['check']), ...there('invalidValues')]
    case 'invalidValues':
      return there('invalidValues')
    case 'save':
      return ['save']
    case 'saveWithKdmState':
      return ['save', ...there('snapshot', 'blobs', 'version')]
    case 'markSaved':
      return ['markSaved']
    case 'saveDropped':
      return there('saveDropped')
    case 'kdmStateSnapshot':
      return there('snapshot', 'blobs', 'version')
    case 'kdmStateVersion':
    case 'modelVersion':
      return ['version']
    case 'kdmStateDocId':
      return []
    case 'kdmStateExport':
      return ['exportChanges', ...one('blobsSince', 'blobs')]
    case 'kdmStateImport':
      return [...added(request.blobs), 'importChanges']
    case 'kdmStateMerge':
      return [...added(request.blobs), 'mergeChanges']
    case 'kdmStateCompare':
      return ['compareChanges']
    case 'kdmStateRestore':
      return [...added(request.blobs), 'restoreState']
    case 'liveStart':
      return ['startLive', ...there('version')]
    // Who only looks at the document has no change to send, and no picture that goes with one.
    case 'liveExport':
      return [...one('exportLiveBatch', 'exportLive'), ...(readOnly ? [] : one('blobsSince', 'blobs'))]
    case 'liveReceive':
      return [...added(request.blobs), 'receiveLive', ...there('editorState', 'restoreEditorState', 'version'), ...(request.axisMoves?.length ? there('remoteAxisMoves') : [])]
    case 'liveAccept':
      return ['acceptLive']
    case 'modelChanges':
      return ['changesSince', 'version']
    case 'modelReply':
      return there('modelReply')
    default:
      return null
  }
}

/** The member the blobs that come with a request go in by; none without any. */
const added = (blobs: ArrayBuffer) => (blobs.byteLength ? ['addBlobs'] : [])

/** How long a pack that could not be read waits until it is read again (milliseconds): twice as long each time, to half a minute. */
const RETRY_MS = 1000
const RETRY_MAX_MS = 30_000
/** After so many tries a request that may be refused is; after one for a pack that was found gone before. */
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
  private readonly pure: ReadonlySet<string>
  private readonly reading = new Map<string, Reading>()
  /** The packs the server was found to have no more. */
  private readonly missing = new Set<string>()
  /** They are read in the background; or the server has one of them no more, until the connection is back. */
  private all = false
  /** The last press was on the selected text, which a drag then carries elsewhere. */
  private carries = false

  constructor(private readonly packs: EnginePacks) {
    this.runs = new Map(Object.entries(packs.runs).map(([pack, names]) => [pack, new Set(names)]))
    this.pure = new Set(packs.reads)
  }

  /**
   * The packs `request` needs that are not there yet, in the order they are read. Who only looks at the
   * document (`readOnly`) needs no more than what is done does: the first pack answers what it was seen to
   * answer. What no work of the list did may need them all. Asked again once those are there: only the
   * pack of an event of the pointer tells what is under it, and so whether the event needs more.
   */
  needs(request: KitEngineRequest, readOnly: boolean, has: HasMember, cursorAt: CursorAt = () => null): readonly string[] {
    const { names } = this.packs
    if (runsAtOnce(request) || this.whole) return []
    const members = request.method === 'tool' && request.name === 'toolKey' && runsCommand(request.args[1]) ? null : membersOf(request, readOnly, has)
    if (members?.length === 0) return []
    const order = ['core', ...names]
    const places = (members ?? []).map((name) => order.findIndex((pack) => this.runs.get(pack)?.has(name)))
    // For who edits, the first pack's own work needs the next one too: a document that changes is laid out and followed in other ways.
    const needed = members === null || places.includes(-1) ? names : names.slice(0, Math.max(...places, readOnly ? 0 : 1))
    const missing = (of: readonly string[]) => of.filter((name) => !this.packs.ready(name))
    if (request.method === 'tool' && request.name === 'pointer' && !missing(needed).length && !this.plain(request.args[0], cursorAt)) return missing(names)
    return missing(needed)
  }

  /**
   * Whether an event of the pointer is one of those everyday work is full of: a move, a drag that selects, a
   * release, or a press that puts the caret in the text. What any other press does is in what is under it and
   * which key is held (an object of any kind, a table's border, the header, a word of a link), what a drag of
   * the selected text does in what is selected, and no recorded one tells that of the next.
   */
  private plain(event: unknown, cursorAt: CursorAt): boolean {
    let at: Record<string, unknown>
    try {
      at = (JSON.parse(event as string) ?? {}) as Record<string, unknown>
    } catch {
      return false
    }
    if (at.action === 'move' || at.action === 'up') return true
    if (at.action === 'drag') return !this.carries
    this.carries = false
    if (at.action !== 'down' || Number(at.clicks ?? 1) > 1 || at.button !== undefined || Object.values(at.mods ?? {}).some(Boolean)) return false
    const cursor = cursorAt(at)
    // The arrow is over the selected text, where a press puts the caret when it is let go.
    this.carries = cursor === 'default'
    return this.carries || cursor === 'text'
  }

  /** Whether every pack is there. */
  get whole(): boolean {
    return this.packs.names.every((name) => this.packs.ready(name))
  }

  /** Reads `names`; `keep`: what waits for them would be lost if it were refused. `signal` ends the wait: the document was closed. */
  async read(names: readonly string[], keep: boolean, signal?: AbortSignal): Promise<void> {
    for (const name of names) {
      await new Promise<void>((resolve, reject) => {
        const left = () => {
          this.reading.get(name)?.waiters.delete(waiter)
          reject(new Error('the document was closed'))
        }
        const end = () => signal?.removeEventListener('abort', left)
        const waiter: Waiter = { givesUp: (gone) => gone || !keep || name !== this.packs.names[0], came: () => (end(), resolve()), refused: (error) => (end(), reject(error)) }
        if (signal?.aborted) return left()
        signal?.addEventListener('abort', left)
        this.bring(name, waiter)
      })
    }
  }

  /** Whether the engine's member or command `name` runs before the last pack is there. */
  early(name: string): boolean {
    return [...this.runs.values()].some((names) => names.has(name))
  }

  /** Whether the engine's member `name` changes nothing of the document, as far as is known. */
  looks(name: string): boolean {
    return this.reads(name) || this.runs.get('core')?.has(name) === true
  }

  /** Whether the engine's member or command `name` only reads the document. */
  reads(name: string): boolean {
    return this.pure.has(name)
  }

  /** Reads every pack in the background, one after the other. */
  readAll() {
    if (this.all || this.whole) return
    this.all = true
    void (async () => {
      let gone = false
      for (const name of this.packs.names) await new Promise<void>((came) => this.bring(name, { givesUp: (missing) => missing, came, refused: () => ((gone = true), came()) }))
      this.all = gone
    })()
  }

  /** Reads what could not be had again now: the connection is back. */
  retry() {
    if (!this.reading.size) this.all = false
    this.missing.clear()
    for (const { now } of [...this.reading.values()]) now?.()
  }

  /** Tells who waits of a pack that came another way: the engine read it itself, at once. */
  look() {
    for (const [name, { now }] of [...this.reading]) if (this.packs.ready(name)) now?.()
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
        this.missing.delete(name)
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
    const gone = (error as { gone?: boolean } | null)?.gone === true
    if (reading.failed < (gone && this.missing.has(name) ? 1 : TRIES)) return
    if (gone) this.missing.add(name)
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
