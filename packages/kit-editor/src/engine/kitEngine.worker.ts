/// <reference lib="webworker" />
/**
 * One open kit document in its own worker: the kit's SDK decodes, renders,
 * edits, and encodes here, so the page stays responsive however large the
 * file is, and a failing engine cannot take the page down. Requests are
 * answered in the order they arrive.
 */
import { commentsHomeOf, createKitModuleDocument, forkKitModuleKdmState, kitModuleCommands, kitModuleFileEncrypted, kitModuleFontHooks, kitModuleInterim, kitModuleResources, kitModuleResourcesToOpen, loadKitModule, openKitModuleDocument, type KitModuleDocument, type KitModuleManifest, type KitModuleKdmState, type KitSavedKdmState } from './kitModule'
import type { KitCallContext, KitCompiledEngine, KitEngineEvent, KitEngineInfo, KitEngineRequest, KitEngineResponse, KitEngineSchema, KitFontsAnswer, KitModelChanges, KitToolMethod } from './kitEngine'
import { KITION_COMMENTS_FORMAT, checkAxisMoves, fitComments, parseKitionComments, sha256Hex, type KitDiagnostic, type KitionCommentThread, type KitionComments } from '@kition/kit-ui-protocol'
import { mergeComments, sameComments, wording, type CommentsOfOthers } from './commentMerge'
import { LentFonts, parseFontUses, type KitFontAsk, type KitFontHooks } from './lentFonts'
import { parseResources, type Given, type PackageResources } from './packageResources'
import { parseInterimText, type DrawInterim, type InterimFonts } from './interimFont'
import { lendFiles, lendHandle } from './lentFiles'
import { KitModelError, batchWrites, modelSupport } from './kitModel'
import { READ_ONLY_RULES, ReadOnlyError, commentCommands, commentObjectsOf, commenterHistory, editsDocument } from './readOnly'
import { KitCommandFailure, KitEngineRefusal, KitParamsError, KitPlanStepError, RESOURCES_REASON, REVISION_REASON, UNSUPPORTED_REASON, KitPasswordError, commandFailure, encryptedRefusal, paramsRefusal, passwordRefusal } from './refusal'
import type { ChangeAudit, Origin } from '@kition/kdm'
import { EngineLine } from './engineLine'
import { lostPack, watched } from './engineStopped'
import { WRITING_TOOLS, packGate, runsAtOnce, type CursorAt, type PackGate } from './enginePacks'

declare const self: DedicatedWorkerGlobalScope

let doc: KitModuleDocument | null = null
/** The engine's hooks for lent fonts (E9b), and whether the page lends any (`open`'s `lendsFonts`). */
let fontHooks: KitFontHooks | null = null
let lendsFonts = false
/** Gives the engine files of its package's `resources/` folder (E9c); null for one that asks for none. */
let resources: PackageResources | null = null
/** Has the engine the page compiled for this worker (`compiled` in the first request); none outside a worker, as in the tests. */
let pageEngineCame: (engine: WebAssembly.Module | null) => void = () => undefined
function pageEngine() {
  if (typeof self === 'undefined' || typeof window !== 'undefined' || typeof self.postMessage !== 'function') return undefined
  const engine = new Promise<WebAssembly.Module | null>((resolve) => (pageEngineCame = resolve))
  post({ wantsEngine: true })
  return engine
}
/** Draws text with the fonts of the system until those files came; null when the engine or the browser cannot. */
let interim: InterimFonts | null = null
/** Has requests wait for the pack of the engine they need; null for an engine in one piece. */
let packs: PackGate | null = null
/** What it draws with; for the tests, which have no canvas ({@link drawWith}). */
let drawing: DrawInterim | undefined
/** The page's answers to `lendFonts` events, by id. */
const fontAnswers = new Map<number, (answer: Awaited<ReturnType<KitFontAsk>>) => void>()
let nextFontAsk = 1
/**
 * How long the page has to answer a `lendFonts` event (no request waits that long, `FONTS_WAIT_MS`): a host
 * that has not by then counts as one that failed, and is asked again the next time (`LentFonts`).
 */
const FONTS_ASK_MS = 60_000
/** Asks the page, which asks the host (`host/listFonts`, `host/matchFonts`); outside a worker there is no page. */
const askPage: KitFontAsk = (request) => {
  if (typeof self === 'undefined' || typeof self.postMessage !== 'function' || typeof window !== 'undefined') return Promise.resolve({ faces: [] })
  const id = nextFontAsk++
  return new Promise((resolve) => {
    const answered = (answer: Awaited<ReturnType<KitFontAsk>>) => {
      clearTimeout(late)
      // One that comes later is nobody's.
      fontAnswers.delete(id)
      resolve(answer)
    }
    const late = setTimeout(answered, FONTS_ASK_MS, { faces: [], failed: true })
    fontAnswers.set(id, answered)
    post({ lendFonts: { id, ...request } })
  })
}
let lentFonts = new LentFonts(askPage)

/** The requests after which a document may use a family it did not use before; one that opened has had its fonts settled. */
const MAY_USE_FONTS: ReadonlySet<KitEngineRequest['method']> = new Set([
  'execute',
  'invoke',
  'tool',
  'modelBatch',
  'kdmStateImport',
  'kdmStateMerge',
  'kdmStateRestore',
  'liveReceive',
  'liveAccept',
])

/**
 * The commands a request runs, each with its parameters: one command's, a batch's (its operations
 * that are no command as one, `model.batch`, with the whole request), a plan's steps.
 */
function commandsOf(request: KitEngineRequest): { command: string; params: unknown }[] {
  if (request.method === 'execute') return [{ command: request.command, params: request.params }]
  const ops = request.method === 'modelBatch' && Array.isArray(request.request.ops) ? (request.request.ops as ({ op?: unknown; id?: unknown; params?: unknown } | null)[]) : []
  const isCommand = (op: (typeof ops)[number]) => op?.op === 'command'
  const steps: unknown =
    request.method === 'modelBatch'
      ? [...ops.filter(isCommand).map((op) => ({ command: op!.id, params: op!.params })), ...(ops.every(isCommand) ? [] : [{ command: 'model.batch', params: request.request }])]
      : request.method === 'premiseRead' && request.name === 'plan'
        ? request.params.steps
        : undefined
  if (!Array.isArray(steps)) return []
  return (steps as ({ command?: unknown; params?: unknown } | null)[]).flatMap((step) => (typeof step?.command === 'string' ? [{ command: step.command, params: step.params }] : []))
}

/** Whether a document is opening: it has not been laid out yet, so no file changes what the page shows. */
let opening = false
/**
 * Fonts or files of the package came for `open`, and the engine took any or none of them (one that
 * cannot be read, which it does without): it makes again what it keeps of a text it drew without them
 * (`resourcesCame()`), and the page hears that it has something new, to draw again.
 */
function resourcesCame(open: KitModuleDocument, took: boolean) {
  if (doc === open) {
    try {
      open.resourcesCame?.()
    } catch {
      // The text stays as it was drawn until it changes.
    }
  }
  if (took && !opening) post({ resourcesCame: true })
}

/**
 * Lends the engine the fonts `uses` names on the open document that it was not lent yet (E9b); the
 * page hears when it added any, to draw again.
 */
async function lendFonts(uses: (open: KitModuleDocument) => ReturnType<typeof parseFontUses> | null, ahead = false) {
  const open = doc
  if (!open) return
  let wanted: ReturnType<typeof uses>
  try {
    // Asked also when the host lends none: the engine finds out which files of its package it needs.
    wanted = uses(open)
  } catch {
    return
  }
  if (!wanted || !lendsFonts || !fontHooks) return
  const answered = lentFonts.answered
  const added = await lentFonts.lend(wanted, fontHooks, ahead)
  // With what the host lends, the document may use another family.
  if (lentFonts.answered !== answered) look.host = look.families
  if (added > 0) {
    first.lent = true
    resourcesCame(open, true)
  }
}

/** The files the text of `open` is to be drawn with; none when the engine cannot say. */
function textWaitsFor(open: KitModuleDocument): string[] {
  try {
    return parseInterimText(open.interimText?.()).map(({ path }) => path)
  } catch {
    return []
  }
}

/** What a document that is opening has to show: the files its text is to be drawn with, whether the host lent it a font, and who waits to hear that more came. */
const first = { files: new Set<string>(), lent: false, came: () => {} }

/**
 * Whether a document that is opening can be read already though fonts are on their way: text of it is drawn
 * meanwhile, or its font came, and what it waits for draws no text the page could draw (it has the height of a line).
 */
function canBeRead(): boolean {
  if (drawMeanwhile()) return true
  const wanted = wantedResources()
  return wanted.length > 0 && (first.lent || [...first.files].some((path) => !wanted.includes(path)))
}

/**
 * Has the files of its package read that what the engine draws needs (E9c), each given to it when it is in;
 * the page hears when it took any, to draw again. Answers whether any is on its way.
 */
function readResources(): boolean {
  const open = doc
  const from = resources
  const paths = wantedResources()
  if (!from || !open || !paths.length) return false
  const came = ({ added, settled }: Given) => {
    // Another document may be open by then, and wait for the same file.
    const open = doc
    if (settled) {
      look.host = look.families
      look.failedAt = 0
      if (open) resourcesCame(open, added > 0)
    }
    if (open) readAgainLater(open, from)
    first.came()
    // Nobody waited for one the document had stopped needing: with it, it may need something else.
    if (open && settled && !settling) void settleFonts()
    heard()
  }
  if (look.reads < FONT_ROUNDS && from.giveEach(paths, came)) {
    look.reads++
    look.readAt = Date.now()
  }
  // While they are read: an engine may have to lay a long text out to say it.
  if (opening && interim) for (const path of textWaitsFor(open)) first.files.add(path)
  readAgainLater(open, from, paths)
  return from.isComing(paths)
}

/** The files of its package that what the open document draws needs, and that the engine has not got. */
function wantedResources(): string[] {
  try {
    return resources && typeof doc?.packageResources === 'function' ? parseResources(doc.packageResources()) : []
  } catch {
    return []
  }
}

/** Reads again what could not be had: when its wait is over, or the connection is back. */
let readAgain: ReturnType<typeof setTimeout> | undefined
/** What the page was last told cannot be had. */
let toldMissing = '[]'

/**
 * Has the files of the open document that could not be had read again after a while, for as long as it
 * needs them, and tells the page which those are: the text is drawn with the nearest font until then.
 */
function readAgainLater(open: KitModuleDocument, from: PackageResources, paths = wantedResources()) {
  if (doc !== open) return
  clearTimeout(readAgain)
  const wait = from.again(paths)
  if (wait !== null) readAgain = setTimeout(() => void (doc === open && settleFonts(false)), wait)
  const missing = from.missing(paths)
  const told = JSON.stringify(missing)
  if (told === toldMissing) return
  toldMissing = told
  post({ missing })
}

if (typeof self !== 'undefined' && typeof self.addEventListener === 'function') {
  self.addEventListener('online', () => {
    packs?.retry()
    resources?.retry()
    if (doc) void settleFonts(false)
  })
}

/**
 * The files of the package read in the background, by their paths: those on their way, how often
 * reading each of the others failed, and those that wait to be read again.
 */
const noBackground = () => ({ waiting: new Set<string>(), failed: new Map<string, number>(), later: new Set<string>() })
let background = noBackground()
/** How long a file that could not be read waits (milliseconds): twice as long each time, to half a minute. */
const RETRY_MS = 1000
const RETRY_MAX_MS = 30_000

/**
 * Has the files of the package read that the engine needs and nothing it draws depends on (E9c), each
 * by itself, while requests go on; one that cannot be read is read again later, for as long as the
 * document needs it. The page hears which are on their way before this returns, and again as each one
 * is in.
 */
function readInBackground() {
  const open = doc
  const from = resources
  const own = background
  if (!from || typeof open?.backgroundResources !== 'function') return
  let paths: string[]
  try {
    paths = parseResources(open.backgroundResources()).filter((path) => !own.waiting.has(path) && !own.later.has(path))
  } catch {
    return
  }
  if (!paths.length) return
  const tell = () => post({ background: { waiting: [...own.waiting], failed: [...own.failed.keys()] } })
  for (const path of paths) {
    own.waiting.add(path)
    void from.bring(path).then(({ read, added }) => {
      if (own !== background) return
      own.waiting.delete(path)
      if (read) {
        own.failed.delete(path)
        resourcesCame(open, added)
      } else {
        const failed = (own.failed.get(path) ?? 0) + 1
        own.failed.set(path, failed)
        own.later.add(path)
        const again = () => {
          own.later.delete(path)
          if (own === background) readInBackground()
        }
        setTimeout(again, Math.min(RETRY_MS * 2 ** (failed - 1), RETRY_MAX_MS))
      }
      tell()
    })
  }
  tell()
}

/**
 * Has text whose font is still on its way drawn with a font of the system (E9c), and the page draw again;
 * a long text's in more than one turn. Answers whether the document has text drawn so.
 */
function drawMeanwhile(): boolean {
  const open = doc
  if (!interim || typeof open?.interimText !== 'function') return false
  let given: ReturnType<InterimFonts['give']>
  try {
    given = interim.give(open.interimText())
  } catch {
    return false
  }
  if (given.added) resourcesCame(open, true)
  if (given.more) setTimeout(() => void (doc === open && drawMeanwhile()))
  return wantedResources().some((path) => interim?.standsFor(path))
}

/** How often one document is asked again which fonts it needs: more than the stand-ins an engine tries for one family. */
const FONT_ROUNDS = 16

/** How long a file that is on this machine takes: the host is asked meanwhile when one takes longer. */
const FILES_AT_HAND_MS = 50

/** What is looked for while fonts are on their way (`settleFonts`). */
const look = {
  /** The families too, or the files of the package alone. */
  families: false,
  /** Whether the document may use a family the host was not asked for. */
  host: false,
  /** Whether it changed since the host was asked, and answered. */
  changed: false,
  /** When the host failed, asked ahead (0: it did not): it is asked so again for a change after a while, or once a file came. */
  failedAt: 0,
  /** How often the host was asked, and files were read, since somebody last asked for them. */
  asks: 0,
  reads: 0,
  /** When files were last begun to be read. */
  readAt: 0,
}

/** The host being asked for what the open document uses, null while it is not, and until when files wait for its answer. */
let asking: { filesFrom: number } | null = null

/** Tells `fontRounds` that something came, or that something else is needed. */
let heard = () => {}

/**
 * Asks the host for the fonts the open document uses (E9b), one time at a time: a document asked again before
 * the host has answered takes the font it waits for as one it cannot have, and names the next. Files wait for
 * its answer, so none is read to stand in for a font about to be lent; but only a moment when it is asked
 * ahead of time, while others are on their way.
 */
function askHost() {
  const ahead = resources?.busy ?? false
  const own = (asking = { filesFrom: Date.now() + (ahead ? FONTS_NEXT_MS : FONTS_WAIT_MS) })
  Object.assign(look, { host: false, changed: false, asks: look.asks + 1 })
  const { unanswered } = lentFonts
  void lendFonts((open) => (typeof open.fontFamilies === 'function' ? parseFontUses(open.fontFamilies()) : null), ahead).finally(() => {
    if (asking === own) asking = null
    look.failedAt = ahead && lentFonts.unanswered !== unanswered ? Date.now() : 0
    // It is still to be asked, once the files are in at the latest.
    if (look.failedAt) look.host = look.families
    // With its answer the document may need files; what else it may use is asked for after those.
    else look.changed = false
    first.came()
    heard()
  })
}

/** Whether the host is still to be asked for what the open document uses. */
const hostToAsk = () => look.host && look.asks < FONT_ROUNDS

/** In how many milliseconds that is; null when it is not, or not before a file on its way came. */
function hostIn(): number | null {
  if (!hostToAsk() || asking) return null
  if (!resources?.busy) return 0
  if (look.failedAt) return look.changed ? Math.max(0, look.failedAt + RETRY_MS - Date.now()) : null
  // What its answer or a file needs beyond a change waits for the files at hand: one may do instead.
  return look.changed ? 0 : Math.max(0, look.readAt + FILES_AT_HAND_MS - Date.now())
}

/**
 * Gets the engine the fonts the open document uses, until it needs nothing new (the stand-in of a family
 * nobody has, a font for characters the first ones lack): what the host lends, then the files of its own
 * package. Neither waits long for the other: a file may take minutes to download, and a host may not answer.
 */
async function fontRounds() {
  try {
    // `settling` is set before the document is asked: nothing may be on its way.
    await null
    let coming = false
    for (;;) {
      let isHeard = false
      let wake = () => {}
      heard = () => {
        isHeard = true
        wake()
      }
      // What a change needs the host is asked for first.
      if (look.changed && hostIn() === 0) askHost()
      const filesIn = asking ? asking.filesFrom - Date.now() : 0
      if (filesIn <= 0) coming = readResources()
      const wait = hostIn()
      if (wait === 0) {
        askHost()
        continue
      }
      if (!coming && !asking && !hostToAsk()) return
      const waits = [filesIn, wait ?? 0].filter((ms) => ms > 0)
      if (!isHeard) await within(new Promise<void>((resolve) => (wake = resolve)), waits.length ? Math.min(...waits) : null)
    }
  } finally {
    // At once: what is asked for from now on begins anew.
    settling = null
    heard = () => {}
  }
}

/** The fonts on their way to the engine, null while there are none, and since when. */
let settling: Promise<void> | null = null
let settlingSince = 0

/**
 * Settles the open document's fonts (`fontRounds`), one time at a time: asked while fonts are on their way,
 * it looks at once for what else is needed now, and nothing is asked for twice. `families`: the document
 * changed and may use others; without it only the files of the package are looked for.
 */
function settleFonts(families = true): Promise<void> {
  look.reads = 0
  if (!settling) Object.assign(look, { families: false, host: false, changed: false, failedAt: 0 })
  if (families) {
    Object.assign(look, { families: true, host: true, changed: true, asks: 0 })
  }
  if (settling) {
    heard()
    return settling
  }
  settlingSince = Date.now()
  return (settling = fontRounds())
}

/** How long opening a document, and writing a file, wait for the fonts on their way; those that come later are drawn with then. */
const FONTS_WAIT_MS = 3000
/**
 * How long fonts on their way hold back the requests behind them, all together: less than a person
 * notices while typing. The page asks dozens of things after one edit, so none has a wait of its own.
 */
const FONTS_NEXT_MS = 200

/** How long what may not be made without the kit's files waits for them; kition-headless waits as long. */
const RESOURCES_WAIT_MS = 60_000

/** Waits for `work`, `ms` at most (null: for as long as it takes); answers whether it was done in time. */
async function within(work: Promise<unknown>, ms: number | null): Promise<boolean> {
  if (ms === null) return work.then(() => true)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ms)))
  try {
    return await Promise.race([work.then(() => true), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Waits for the fonts on their way, `ms` at most. */
async function fontsWithin(fonts: Promise<void>, ms: number) {
  await within(fonts, ms)
}

/**
 * Waits for the fonts on their way what is left of `FONTS_NEXT_MS`; fonts that need no reading are in then.
 * With nothing left it sets no timer: a browser makes one of no time take five milliseconds, for each request.
 */
async function fontsSoon(fonts: Promise<void>) {
  const left = settlingSince + FONTS_NEXT_MS - Date.now()
  if (left > 0) await fontsWithin(fonts, left)
}

/** The refusal of what needs files of the kit that did not come; `state` says what became of the document. */
function resourcesRefusal(missing: readonly { path: string; why: string }[], state: string): KitEngineRefusal {
  const whys = new Set(missing.map(({ why }) => why))
  const which = missing.length ? `Missing: ${missing.map(({ path }) => path).join(', ')} (${[...whys].join('; ')})` : 'They are still being downloaded'
  return new KitEngineRefusal(RESOURCES_REASON, `${state}: it needs files of the kit that are not on this machine yet; try again once there is a connection. ${which}`)
}

/** Reads the package's files an engine measures text with while it opens this file (E9c), before it does. */
async function settleResourcesToOpen(sdk: Awaited<ReturnType<typeof loadKitModule>>, manifest: KitModuleManifest, name: string, bytes: Uint8Array) {
  if (!resources) return
  const paths = kitModuleResourcesToOpen(sdk, manifest, name, bytes)
  if (!paths.length) return
  // What it measures without them would stay in the document: it opens with them, or not at all.
  const read = resources.give(paths, true)
  const inTime = await within(read, RESOURCES_WAIT_MS)
  const missing = resources.missing(paths)
  if (!inTime || missing.length) throw resourcesRefusal(missing, 'the file was not opened')
}

/**
 * Settles the fonts of the document just opened, before it is first laid out, so that is done once. Fonts the
 * browser has are in within a moment; for others an engine that takes drawn text does not wait: a person reads
 * the document now, and sees it in its own fonts once they came.
 */
async function settleFontsOnOpen() {
  background = noBackground()
  clearTimeout(readAgain)
  toldMissing = '[]'
  readInBackground()
  if (typeof doc?.fontFamilies !== 'function' && typeof doc?.packageResources !== 'function') return
  opening = true
  Object.assign(first, { files: new Set(), lent: false })
  try {
    const fonts = settleFonts()
    if ((await within(fonts, interim ? FONTS_NEXT_MS : FONTS_WAIT_MS)) || !interim || canBeRead()) return
    const read = new Promise<void>((resolve) => (first.came = () => void (canBeRead() && resolve())))
    await within(Promise.race([fonts, read]), FONTS_WAIT_MS - FONTS_NEXT_MS)
  } finally {
    opening = false
    first.came = () => {}
  }
}

/** For the tests: the page to ask instead of a worker's (`handle` runs outside a worker there). */
export function askFontsWith(ask: KitFontAsk) {
  lentFonts = new LentFonts(ask)
}

/** For the tests: what to draw text with instead of a canvas. */
export function drawWith(draw: DrawInterim) {
  drawing = draw
}

/** What is written out or answered to an agent, and so is not made with a stand-in for a font on its way. */
const RESTS_ON_FONTS: ReadonlySet<KitEngineRequest['method']> = new Set(['agentInspect', 'inspectAt', 'check'])

function restsOnFonts(request: KitEngineRequest): boolean {
  return RESTS_ON_FONTS.has(request.method) || commandsOf(request).some(({ command }) => command.startsWith('file.'))
}

/** The wait of a request for the fonts on their way that its result rests on; null when it has none. */
const waitsForFonts = (request: KitEngineRequest) => (settling && restsOnFonts(request) ? fontsWithin(settling, FONTS_WAIT_MS) : null)

/**
 * Has the host lend a command the fonts it needs. It may have been asked for some ahead of time, and not have answered:
 * for those the command waits what is left of the time, so who types on while a host is slow waits once, not for each letter.
 */
async function lendToCommand(uses: ReturnType<typeof parseFontUses>) {
  const before = lentFonts.askedAhead(uses)
  const left = (since: number) => since + FONTS_WAIT_MS - Date.now()
  await Promise.all([lendFonts(() => uses), ...before.filter(({ since }) => left(since) > 0).map(({ since, lent }) => within(lent, left(since)))])
  // One that failed then is asked for again.
  if (before.length) await lendFonts(() => before.map(({ font }) => font))
}

/**
 * Runs what comes before a request: the fonts its commands need while they run. `waited`: it waited
 * for the fonts its result rests on already. Exported for tests.
 */
export async function beforeRequest(request: KitEngineRequest, waited = false) {
  if (!waited) await waitsForFonts(request)
  const commands = commandsOf(request)
  const open = doc
  if (!commands.length || typeof open?.commandFonts !== 'function') return
  let uses: ReturnType<typeof parseFontUses>
  try {
    uses = commands.flatMap(({ command, params }) => parseFontUses(open.commandFonts!(command, JSON.stringify(params ?? {}))))
  } catch {
    return
  }
  if (!uses.length) return fontsSoon(settleFonts(false))
  // The command measures or draws with these. What the host lends is there at once; a file of the kit
  // may take long, or not come at all. A person's typing goes on with the nearest font and is laid out
  // again; whatever may not be made so waits by itself (`answer`), not everyone behind it.
  if (settling) await fontsSoon(settling)
  // A host that does not answer holds nobody up for longer than opening a document: its fonts are drawn with when they come.
  await within(lendToCommand(uses), FONTS_WAIT_MS)
  await fontsSoon(settleFonts(false))
}

/** Whether an agent, a script or the host asks for this, not the person at the document. */
function byAnother(request: KitEngineRequest): boolean {
  if (request.method === 'execute') return request.agent !== undefined || (request.origin !== undefined && request.origin.kind !== 'person')
  return request.method === 'modelBatch' || request.method === 'premiseRead' || request.method === 'modelReply'
}

/** The commands that hand over a file or a picture of the document. */
const WRITES_OUT = /^file\.(export|print|render|package)/

/**
 * Whether a request's result would stay wrong when it was made without a file it needs: a file it
 * writes, text it measures in one it takes in, and what an agent has it measure. A person's own
 * typing does not wait: it is drawn with the nearest font and laid out again once the file is there.
 * What only reads the document (`file.inspect`) is answered with what there is.
 */
function needsItsFiles(request: KitEngineRequest): boolean {
  if (!resources) return false
  const commands = commandsOf(request)
  const another = byAnother(request)
  return commands.some(({ command, params }) => WRITES_OUT.test(command) || ((another || command.startsWith('file.')) && measuresText(command, params)))
}

/** Whether the engine measures or draws text while it runs `command`. */
function measuresText(command: string, params: unknown): boolean {
  try {
    return typeof doc?.commandFonts === 'function' && parseFontUses(doc.commandFonts(command, JSON.stringify(params ?? {}))).length > 0
  } catch {
    return false
  }
}

/** Reads what the open document needs, until it needs nothing more; throws when that cannot be had in time. */
async function allResources(state: string) {
  const open = doc
  const until = Date.now() + RESOURCES_WAIT_MS
  resources?.retry()
  for (let round = 0; round < FONT_ROUNDS && wantedResources().length; round++) {
    const inTime = await within(settleFonts(false), until - Date.now())
    if (doc !== open) throw new Error('the document was closed')
    const missing = resources?.missing(wantedResources()) ?? []
    if (missing.length || !inTime) throw resourcesRefusal(missing, state)
  }
}

/** Whether the request only writes or answers something, so it can be made again: `file.export`, not `file.place`. */
function changesNothing(request: KitEngineRequest): boolean {
  if (request.method !== 'execute' || !request.command.startsWith('file.') || !doc) return false
  return kitModuleCommands(doc.commands()).some((command) => command.id === request.command && !command.mutates)
}

/**
 * Runs what follows a request, before the worker takes its next one: the fonts it made the document
 * use, once it changed; after any other, only the files of the package that text it laid out needed.
 * A font that takes longer comes while the next ones run, and the page then draws again.
 * Exported for tests.
 */
export async function afterRequest(request: KitEngineRequest) {
  // The document is shown: who edits it has the rest of the engine come now; who only looks at it does without.
  if (!readOnly && (request.method === 'render' || request.method === 'renderArea')) packs?.readAll()
  readInBackground()
  await fontsSoon(settleFonts(MAY_USE_FONTS.has(request.method)))
  drawMeanwhile()
}
/**
 * The file name the document was opened or made with. Saves pass it to the engine, which picks
 * the format from its extension (a `.pptx` saves as PowerPoint, not `.kslide`), as the headless
 * host does: a save keeps the file's format.
 */
let docName: string | undefined
/** Whether `info` reports the KDM state's version (the host keeps KDM states). */
let followKdmState = false
/** Whether the document is read-only (`document.readOnly`): edits are refused (see `readOnly.ts`). */
let readOnly = false
/** The comment commands a commenter's read-only session runs (`commentCommands`); empty for a viewer. */
let comments: ReadonlySet<string> = new Set()
/** The objects and fields those commands change besides the comment types (`commentObjects`). */
let commentObjects: Readonly<Record<string, readonly string[]>> = {}
/** What the comment backstop follows the KDM state with, once a comment command ran. */
let audit: ChangeAudit | null = null
/**
 * A commenter's own comment changes that Undo can take back and Redo bring back
 * (`commenterHistory`): counted from their comment commands, so the history of a read-only
 * session never reaches anything but their comments.
 */
const noCommentSteps = () => ({ person: { undo: 0, redo: 0 }, agent: { undo: 0, redo: 0 } })
let commentSteps = noCommentSteps()
/** The schema the engine's KDM state reads and the newest one its changes were written under (M5a). */
let schema: KitEngineSchema | null = null
/** The KDM module the comment backstop reads changes with, loaded on the first comment command. */
let kdm: Promise<typeof import('@kition/kdm')> | null = null
/** Whether each command edits, by id, for the read-only rules; loaded on the first `execute`. */
let editing: Map<string, boolean> | null = null
/** Whether the open document keeps editor state and takes a call context (`agentHooks`), read once it opens. */
let contextHooks = false
/** The open document's module has the static `forkFile` and `instantiateFormat` (`info.templates`). */
let templateStatics = false

/** Whether the module's document class has both static members of a template in the page (TI1, E23). */
function hasTemplateStatics(sdk: Awaited<ReturnType<typeof loadKitModule>>, manifest: KitModuleManifest) {
  const documentClass = (sdk as Record<string, unknown>)[manifest.documentClass] as { forkFile?: unknown; instantiateFormat?: unknown } | undefined
  return typeof documentClass?.forkFile === 'function' && typeof documentClass.instantiateFormat === 'function'
}
/** A premise plan (`premiseRead` `plan`): a fork of the document in an engine of its own, and what its steps changed since it began. */
type PremisePlan = { doc: KitModuleDocument; step: number; beforeState: unknown; before: Uint8Array; changes: unknown; refs: Record<string, unknown>; operations: number; bytes: number }
const premisePlans = new Map<string, PremisePlan>()
let nextPremisePlan = 0
let reopenForPlan: ((source: KitModuleDocument, copied: () => void) => KitModuleDocument) | undefined
/**
 * Live editing's blob cursor: the KDM state version whose blobs every receiver already holds (the
 * version live editing started at, then the version of each batch the host accepted), or `null`
 * before live editing starts. A batch carries only the blobs added since it; a receiver that joins
 * later gets the earlier ones from its checkpoint or seed.
 */
let liveBlobsSince: Uint8Array | null = null
/** The batches exported since the last accepted one and the KDM state version each was taken at. */
let liveExported: { changes: Uint8Array; version: Uint8Array }[] = []

function resetLiveBlobs() {
  liveBlobsSince = null
  liveExported = []
}

/** The KDM state's version for the live blob cursor, or `null` when the engine has none. */
function liveVersion(open: KitModuleDocument): Uint8Array | null {
  return typeof open.version === 'function' && typeof open.blobsSince === 'function' ? new Uint8Array(open.version()) : null
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((byte, i) => byte === b[i])
}

function clearPremisePlans() {
  for (const plan of premisePlans.values()) plan.doc.free()
  premisePlans.clear()
}

/** A batch on a premise plan's fork, through its engine's own object model (`modelBatch`). */
function planBatch(scratch: KitModuleDocument, request: Record<string, unknown>): { refs?: Record<string, unknown> } & Record<string, unknown> {
  if (typeof scratch.modelBatch !== 'function') throw new KitEngineRefusal(UNSUPPORTED_REASON, "the kit's engine has no object model (modelBatch) to plan with")
  try {
    return JSON.parse(scratch.modelBatch(JSON.stringify(request))) as Record<string, unknown>
  } catch (error) {
    throw engineModelError(error) ?? error
  }
}

/** What a premise plan's steps changed since it began (its fork's `changesSince`). */
function planChanges(scratch: KitModuleDocument, before: Uint8Array): unknown {
  if (typeof scratch.changesSince !== 'function') throw new KitEngineRefusal(UNSUPPORTED_REASON, "the kit's engine cannot say what a premise plan changed (changesSince)")
  const answer = JSON.parse(scratch.changesSince(before)) as { changes: unknown; unavailable?: string }
  if (answer.changes === null || answer.changes === undefined) throw new Error(`premise plan changes unavailable: ${answer.unavailable ?? 'no change set'}`)
  return answer.changes
}

/**
 * A premise plan: the agent's operations and steps on a copy of the document. The steps run as
 * `origin`, who the run itself runs them as: a comment of the agent's own is theirs on the copy too.
 */
export async function premisePlan(params: Record<string, unknown>, source?: KitModuleDocument, origin: Origin = { kind: 'agent', principal: 'agent' }): Promise<unknown> {
  if (params.action === 'begin' || params.action === 'advance') {
    const steps = params.steps
    const ops = params.ops
    const bytes = JSON.stringify(params).length
    if (!Array.isArray(steps) || (ops !== undefined && !Array.isArray(ops)) || steps.length + (Array.isArray(ops) ? ops.length : 0) > 256 || bytes > 1_048_576 || params.action === 'begin' && premisePlans.size >= 16) throw new Error('premise plan limit')
    const token = params.action === 'advance' ? String(params.token) : String(++nextPremisePlan)
    const plan: PremisePlan | undefined = params.action === 'advance' ? premisePlans.get(token) : (() => {
      const open = source ?? opened()
      let scratch: KitModuleDocument
      try {
        if (!open.forkForPremises) throw new Error('the kit cannot fork for premise planning')
        scratch = open.forkForPremises()
      } catch (error) {
        if (open !== doc || !reopenForPlan) throw error
        scratch = reopenForPlan(open, () => gaveBytes(open, true))
      }
      try {
        const beforeState = JSON.parse(open.editorState?.() ?? 'null') as unknown
        if (typeof scratch.version !== 'function') throw new Error('the kit cannot fork for premise planning: its fork keeps no KDM state')
        return { doc: scratch, step: 0, beforeState, before: scratch.version(), changes: null as unknown, refs: {} as Record<string, unknown>, operations: 0, bytes: 0 }
      } catch (error) {
        scratch.free()
        throw error
      }
    })()
    if (!plan) throw new Error('premise plan unavailable')
    premisePlans.delete(token)
    try {
      plan.operations += steps.length + (Array.isArray(ops) ? ops.length : 0)
      plan.bytes += bytes
      if (plan.operations > 256 || plan.bytes > 1_048_576) throw new Error('premise plan limit')
      if (Array.isArray(ops)) {
        if (ops.some(op => typeof op?.ref === 'string' && Object.hasOwn(plan.refs, op.ref))) throw new Error('premise batch reference is already bound')
        const resolve = (value: unknown): unknown => {
          if (typeof value === 'string' && Object.hasOwn(plan.refs, value)) return plan.refs[value]
          if (Array.isArray(value)) return value.map(resolve)
          if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item)]))
          return value
        }
        let batch: ReturnType<typeof planBatch>
        try {
          batch = planBatch(plan.doc, { ops: resolve(ops) })
        } catch (error) {
          // An operation's own error names the operation (Kit Process Protocol `data.step`).
          if (error instanceof KitModelError) throw new KitPlanStepError(error.data.index ?? 0, undefined, error)
          throw error
        }
        Object.assign(plan.refs, batch.refs ?? {})
      }
      const scratch = plan.doc
      const firstStep = Array.isArray(ops) ? ops.length : 0
      for (const [index, step] of (steps as { command: string; params?: Record<string, unknown>; context?: KitCallContext }[]).entries()) {
        if (step.context && Object.keys(step.context).length) {
          if (!scratch.setContext) throw new Error('the kit cannot set premise context')
          scratch.setContext(JSON.stringify(step.context))
        }
        if (!scratch.executeAs) throw new Error('the kit cannot execute premise plans as the agent')
        let result: string
        try {
          result = scratch.executeAs(step.command, JSON.stringify(step.params ?? {}), encodeOrigin(origin))
        } catch (error) {
          // The step fails as running it would: its own error, which names the step.
          throw new KitPlanStepError(firstStep + index, step.command, paramsRefusal(error) ?? commandFailure(error) ?? error)
        }
        if (closedResult(result)) {
          scratch.free()
          return { closed: true }
        }
      }
      plan.changes = planChanges(scratch, plan.before)
      plan.step = Number(params.step ?? plan.operations)
      premisePlans.set(token, plan)
      return { token, beforeState: plan.beforeState, state: JSON.parse(scratch.editorState?.() ?? 'null') as unknown, changes: plan.changes, refs: plan.refs }
    } catch (error) {
      plan.doc.free()
      throw error
    }
  }
  const token = String(params.token)
  const plan = premisePlans.get(token)
  if (!plan) throw new Error('premise plan unavailable')
  if (params.action === 'end') {
    premisePlans.delete(token)
    plan.doc.free()
    return {}
  }
  if (params.action !== 'read') throw new Error('premise plan action required')
  const given = (params.params ?? {}) as Record<string, unknown>
  const method = String(params.method)
  if (method === 'model.batch') {
    if (!Array.isArray(given.ops) || given.ops.length) throw new Error('premise plan only accepts model reads')
    return planBatch(plan.doc, given)
  }
  if (method === 'model.describe') {
    if (typeof plan.doc.modelDescribe !== 'function') throw new KitEngineRefusal(UNSUPPORTED_REASON, "the kit's engine has no object model (modelDescribe)")
    return JSON.parse(plan.doc.modelDescribe()) as unknown
  }
  if (!['under', 'covered', 'content', 'state', 'identity', 'derived', 'blob', 'blob-support'].includes(method)) throw new Error('unsupported premise plan read')
  if (method === 'state') return { state: JSON.parse(plan.doc.editorState?.() ?? 'null') as unknown, beforeState: plan.beforeState }
  if (!plan.doc.premiseRead) throw new Error('premise reads unavailable')
  const read = () => JSON.parse(plan.doc.premiseRead!(method, JSON.stringify({ ...given, step: plan.step, changes: plan.changes, state: JSON.parse(plan.doc.editorState?.() ?? 'null') as unknown }))) as unknown
  const { on, part, time } = given as KitCallContext
  const set = { ...(on ? { on } : {}), ...(part ? { part } : {}), ...(time !== undefined ? { time } : {}) }
  return contextHooks ? inAgentState(plan.doc, { state: null, set }, read).value : read()
}

/** Whether the engine's own history can undo (or redo). */
function engineCan(open: KitModuleDocument, what: 'undo' | 'redo') {
  const method = what === 'undo' ? open.canUndo : open.canRedo
  if (typeof method === 'function') return method.call(open)
  const inspected = JSON.parse(open.inspect()) as Record<string, unknown>
  return inspected[what === 'undo' ? 'canUndo' : 'canRedo'] === true
}

/** An origin in the engine's form, `[kind, principal, label]` (`@kition/kdm`'s `encodeOrigin`, which is loaded only when needed). */
const encodeOrigin = (origin: Origin) => JSON.stringify([origin.kind, origin.principal, origin.label ?? null])

/** The shared contract's own methods, which `invoke` must not reach around. */
const CONTRACT = new Set(['free', 'execute', 'undoStep', 'takeBackStep', 'summary', 'agentInspect', 'agentCommands', 'agentCheck', 'invalidValues', 'save', 'markSaved', 'saveDropped', 'constructor', 'open', 'create', 'openWithKdmState', 'takeOutput', 'touchedObjects', 'startLive', 'exportLive', 'exportLiveBatch', 'remoteAxisMoves', 'receiveLive', 'acceptLive'])

const diagnosticsOf = (answer: string) => {
  const { diagnostics } = JSON.parse(answer) as { diagnostics?: unknown }
  return Array.isArray(diagnostics) ? (diagnostics as KitDiagnostic[]) : []
}

/**
 * The stored values the schema does not allow (KitAgent A21a): none from an engine built before
 * `invalidValues`, nor for a document that has made no KDM state yet, which stores none (asking
 * would make it).
 */
function invalidValues(open: KitModuleDocument) {
  return typeof open.invalidValues === 'function' && open.hasKdmState !== false ? diagnosticsOf(open.invalidValues()) : []
}

/** The KDM state's version when followed and made: asking an engine without one would make it. */
function kdmStateVersion(open: KitModuleDocument) {
  if (!followKdmState || typeof open.version !== 'function' || open.hasKdmState === false) return null
  try {
    return open.version()
  } catch {
    return null
  }
}

function supportsLive(doc: KitModuleDocument): doc is KitModuleDocument & Required<Pick<KitModuleDocument, 'startLive' | 'exportLive' | 'receiveLive' | 'acceptLive'>> {
  return typeof doc.importChanges === 'function' && typeof doc.exportChanges === 'function' &&
    typeof doc.startLive === 'function' && typeof doc.exportLive === 'function' && typeof doc.receiveLive === 'function' && typeof doc.acceptLive === 'function'
}

/** The SDK's KDM state member `name`, or an error naming it. */
function member<K extends 'version' | 'exportChanges' | 'importChanges' | 'snapshot' | 'blobs' | 'addBlobs'>(open: KitModuleDocument, name: K) {
  const method = open[name]
  if (typeof method !== 'function') throw new Error(`the kit module has no KDM state (${name})`)
  return method.bind(open) as NonNullable<KitModuleDocument[K]>
}

/**
 * The comments part (`comments.json`, Kit UI protocol UI-R8) of the open document: whether its
 * engine answers `comment.list` (asked once per document), the extensions whose files hold no
 * comments (`commentsHomeOf`, from the kit's `kit.json`), and the SHA-256 of the file's content as last read
 * or saved.
 */
let listsComments: boolean | null = null
let commentsHome: readonly string[] = []
let fileSha256: string | null = null
/** The ids of the comments that changes from elsewhere brought into the open document, or changed there (`meetComments`). */
let commentsMet = new Set<string>()

/** `home` when the extension of the file's name is one of `commentsHome`, and `mirror` otherwise. */
const commentsRole = () => (commentsHome.includes(/\.[^./]+$/.exec(docName ?? '')?.[0].toLowerCase() ?? '') ? 'home' : 'mirror')

/** The comments part of `threads`; `null` when there are none. `what` they are, for a part that does not check. */
function partOf(threads: unknown[], what: string): KitionComments | null {
  if (!threads.length) return null
  const part = parseKitionComments({ format: KITION_COMMENTS_FORMAT, role: commentsRole(), file: { sha256: fileSha256 }, threads: fitComments(threads) })
  if (!part) throw new Error(`${what} is not a kition-comments/1 part`)
  return part
}

/** The document's threads, as its engine lists them; `undefined` where no part is made of them (`commentsPart`). */
function listedThreads(open: KitModuleDocument): unknown[] | undefined {
  listsComments ??= kitModuleCommands(open.commands()).some((command) => command.id === 'comment.list')
  if (!listsComments || !fileSha256) return undefined
  // A kit's comment.list answers `{ threads }` or the bare array of threads (KitCommon CM-C).
  const answer = JSON.parse(open.execute('comment.list', '{}')) as { threads?: unknown[] } | unknown[]
  const threads = Array.isArray(answer) ? answer : answer?.threads
  // An answer without its threads says nothing of them: fail, so the stored part is kept, never deleted.
  if (!Array.isArray(threads)) throw new Error("the kit's comment.list answer has no threads array")
  return threads
}

/**
 * Makes a change from elsewhere in the document (an import, a draft, an earlier state), and notes the comments
 * that it brings in or changes (`commentsMet`).
 */
function meetComments<T>(open: KitModuleDocument, change: () => T): T {
  const said = () => {
    const comments = new Map<string, string>()
    if (commentsRole() !== 'home') return comments
    try {
      for (const thread of (listedThreads(open) ?? []) as KitionCommentThread[]) for (const comment of thread.comments) comments.set(comment.id, JSON.stringify(wording(comment)))
    } catch (error) {
      // A save fails with the same, and says so.
      console.warn('[kit] could not read the comments beside a change from elsewhere', error)
    }
    return comments
  }
  const before = said()
  const answer = change()
  for (const [id, text] of said()) if (before.get(id) !== text) commentsMet.add(id)
  return answer
}

/**
 * The comments part to store with the KDM state, taken now: the engine's `comment.list` answer
 * (the threads, with each comment's mentions), `role` `home` when the file's extension is one of
 * `commentsHome` and `mirror` otherwise, and the file's hash. `null` when the document has none
 * (the stored part is deleted); `undefined` when this save makes no part (the engine lists no
 * comments, or the file's hash is not known: a document never read or saved), so the write leaves
 * the part out and the host keeps the stored one (another kit's, one this engine cannot read). An
 * answer without a threads array, or a part that does not check, fails, so the save reports the
 * KDM state as not kept and the stored part stays as it was.
 *
 * With `others`, in a file whose format holds no comments, it is the part of both (`mergeComments`), and
 * `own` is the document's alone. Where nothing is left of both it is a part without threads: the KDM
 * state beside it may have some, and opens with those that the part names.
 */
function commentsPart(open: KitModuleDocument, others?: CommentsOfOthers): Pick<KitSavedKdmState, 'comments' | 'own'> {
  const threads = listedThreads(open)
  if (!threads) return {}
  const own = partOf(threads, "the kit's comment.list answer")
  if (!others || commentsRole() !== 'home') return { comments: own }
  const both = mergeComments(others.was, own, others.stored, !readOnly, commentsMet)
  if (sameComments(both, own?.threads ?? [])) return { comments: own }
  const none: KitionComments = { format: KITION_COMMENTS_FORMAT, role: 'home', file: { sha256: fileSha256! }, threads: [] }
  return { comments: partOf(both, 'the part of these comments and those that others stored') ?? none, own }
}

/**
 * Brings the opened document's comment threads in line with the stored comments part (UI-R8):
 * the engine's `reconcileComments` (`export_kit_session!`), once, whether or not the stored
 * snapshot opened. An engine without it keeps the threads its open gave (the file's, or the
 * snapshot's), and the part counts as not read (`unconsumed`): the page neither writes a part over
 * it nor deletes it in that session. A failure leaves the document as it opened and is told (`unread`): the stored part
 * may hold comments the document now lacks, so the editor does not write over it (#1).
 */
function reconcileStoredComments(open: KitModuleDocument, stored: KitionComments | null | undefined, unread: (why: string) => void, unconsumed: () => void) {
  if (!stored) return
  // An engine without it cannot take the part in: the part is not read, and the page writes none over it.
  if (typeof open.reconcileComments !== 'function') return unconsumed()
  try {
    open.reconcileComments(JSON.stringify(stored))
  } catch (error) {
    console.warn('[kit] the stored comments part could not be brought into the document', error)
    unread(`the stored comments part could not be brought into the document: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Whether the engine's document can be kept as a KDM state (it has the snapshot members a save takes). */
function keepsKdmState(open: KitModuleDocument) {
  return typeof open.snapshot === 'function' && typeof open.blobs === 'function' && typeof open.version === 'function'
}

/** The SDK's own `docId` (`kdmState/info`), or `null` when the
 * engine's document has none. */
export function kdmStateDocId(open: KitModuleDocument): string | null {
  return typeof open.docId === 'string' ? open.docId : null
}

/**
 * The blobs a `kdmStateExport` sends alongside its changes: only what changed since `since` when
 * the SDK can tell narrower than its whole bundle (`blobsSince`),
 * else every blob the KDM state references.
 */
export function kdmStateBlobsSince(open: KitModuleDocument, since: Uint8Array): Uint8Array {
  return typeof open.blobsSince === 'function' ? open.blobsSince(since) : member(open, 'blobs')()
}

/**
 * The schema the engine's KDM state reads and the newest one its changes were written under
 * (KitModel rule M5a), for an engine that answers both and has made its KDM state (asking
 * would make it); `null` otherwise. Read when a document opens and after imports: the person's
 * own edits are written under the KDM state's own schema.
 */
export function readSchema(open: KitModuleDocument): KitEngineSchema | null {
  if (typeof open.schemaVersion !== 'function' || typeof open.authorSchemaVersion !== 'function' || open.hasKdmState === false) return null
  try {
    const reads = Number(open.schemaVersion())
    const author = open.authorSchemaVersion()
    if (!Number.isFinite(reads)) return null
    return { reads, newestAuthor: typeof author === 'number' && Number.isFinite(author) ? author : null }
  } catch {
    return null
  }
}

/** Whether a read-only session's Undo (or Redo) has a step of the commenter's own to take. */
function commenterCan(open: KitModuleDocument, what: 'undo' | 'redo') {
  if (commentSteps.person[what] === 0) return false
  try {
    return engineCan(open, what)
  } catch {
    return false
  }
}

/**
 * The last `info` made and what it was made for. Geometry metadata can reuse it, but commands
 * and settled gestures must inspect again: selection and prompts need not move the revision.
 */
let infoMade: { key: string; value: KitEngineInfo } | null = null
/** The `info` the page has from this worker: an answer that would repeat it sends `null` instead. */
let infoSent: KitEngineInfo | null = null

/**
 * The file holds another state than the one the engine calls saved: a write ended after the
 * document had moved on. The engine's `dirty` compares with the state it was last told is saved, so
 * an edit undone meanwhile reads as saved there while the file holds the edit.
 */
let fileMovedOn = false

/**
 * Whether something is left to save: a change that still waits for its fonts, files or part of the engine
 * (`turns`) too, which no save holds yet. A viewer has nothing: room imports make the engine unsaved, but
 * not the viewer's edits; a commenter only the comment that waits, as one made is kept by itself.
 */
const unsaved = (open: KitModuleDocument) => !readOnly && (open.dirty || fileMovedOn || changeWaits(open)) || (open === doc && line.changes)

/** What `info` depends on that can change: the size, revision, saved state, KDM state, history, and schema versions. */
function infoKey(open: KitModuleDocument) {
  const kdmState = kdmStateVersion(open)
  return [
    open.revision,
    open.width,
    open.height,
    open.pinnedLeft ?? 0,
    open.pinnedTop ?? 0,
    unsaved(open),
    open.encrypted === true,
    kdmState ? kdmState.join(',') : '',
    JSON.stringify(schema ?? null),
  ].join('|')
}

/** `value`, noted as the page's (it goes to the page). */
function sent(value: KitEngineInfo) {
  infoSent = value
  return value
}

/** `info`, or `null` when the page has this very one already. */
function infoChanged(open: KitModuleDocument, refresh = false): KitEngineInfo | null {
  const value = info(open, refresh)
  if (value === infoSent) return null
  infoSent = value
  return value
}

function info(open: KitModuleDocument, refresh = false): KitEngineInfo {
  const key = infoKey(open)
  if (!refresh && infoMade?.key === key) return infoMade.value
  const value = inspectedInfo(open)
  // Keep duplicate reads off the wire without assuming revision covers transient UI state.
  if (infoMade?.key === key && JSON.stringify(infoMade.value.inspected) === JSON.stringify(value.inspected)) return infoMade.value
  infoMade = { key, value }
  infoSent = null
  return value
}

function inspectedInfo(open: KitModuleDocument): KitEngineInfo {
  const inspected = JSON.parse(open.inspect()) as Record<string, unknown>
  return {
    ...(typeof open.exportChanges === 'function' && typeof open.touchedObjects === 'function' ? { touchedObjects: true } : {}),
    ...(supportsLive(open) ? { liveEditing: true } : {}),
    ...(open.encrypted === true ? { encrypted: true } : {}),
    kdmState: kdmStateVersion(open),
    width: open.width,
    height: open.height,
    pinned: { left: open.pinnedLeft ?? 0, top: open.pinnedTop ?? 0 },
    revision: Number(open.revision),
    dirty: unsaved(open),
    // A read-only session undoes only a commenter's own comment changes.
    canUndo: readOnly ? commenterCan(open, 'undo') : inspected.canUndo === true,
    canRedo: readOnly ? commenterCan(open, 'redo') : inspected.canRedo === true,
    inspected,
    model: modelSupport(open),
    ...(typeof open.executeAs === 'function' ? { origins: true } : {}),
    ...(typeof open.agentInspect === 'function' || typeof open.agentCommands === 'function' || typeof open.agentCheck === 'function' ? { agentFace: true } : {}),
    ...(typeof open.invalidValues === 'function' ? { invalidValues: true } : {}),
    ...(typeof open.summary === 'function' ? { summary: true } : {}),
    ...(contextHooks ? { context: true } : {}),
    ...(keepsChanges(open) ? { changes: true } : {}),
    ...(typeof open.premiseRead === 'function' ? { premises: true } : {}),
    ...(typeof open.takeOutput === 'function' ? { outputs: true } : {}),
    ...(templateStatics ? { templates: true } : {}),
    schema,
  }
}

const TOOL_METHODS = new Set<KitToolMethod>(['tools', 'tool', 'selectTool', 'pointer', 'pointerLeft', 'toolKey', 'toolText', 'toolPreedit', 'toolState'])
/** Tool members a kit may leave out: without one, the call answers nothing and changes nothing. */
const OPTIONAL_TOOL_METHODS = new Set<KitToolMethod>(['pointerLeft', 'toolPreedit'])

/**
 * `info` mid-gesture without reading `inspect()` (KitEngine.tool's `quiet`): the last one, with
 * what `infoKey` follows brought up to date. It is not kept as `infoMade`, so the next `info`
 * (the release's) reads `inspect()` again.
 */
function gestureInfo(open: KitModuleDocument): KitEngineInfo {
  const last = infoMade?.value
  if (!last) return info(open)
  return {
    ...last,
    kdmState: kdmStateVersion(open),
    width: open.width,
    height: open.height,
    pinned: { left: open.pinnedLeft ?? 0, top: open.pinnedTop ?? 0 },
    revision: Number(open.revision),
    dirty: unsaved(open),
  }
}

/** Whether a tool's answer is a gesture's: busy, before the settled event that ends it. */
function midGesture(value: unknown, settled: boolean) {
  return !settled && value !== null && typeof value === 'object' && (value as { busy?: unknown }).busy === true
}

/** The manifest's `setup` calls, on a document just opened or made (an editor's view options). */
function setup(open: KitModuleDocument, manifest: KitModuleManifest) {
  for (const call of manifest.setup ?? []) {
    const method = (open as unknown as Record<string, unknown>)[call.method]
    if (CONTRACT.has(call.method) || typeof method !== 'function') throw new Error(`the kit module has no method ${call.method}`)
    ;(method as (...args: unknown[]) => unknown).apply(open, call.args)
  }
}

/** Opens a document's session: read-only or not (and commenting or not), its commands not yet known. */
/** An event to the page (`KitEngineEvent`); none outside a worker (the tests call `handle`). */
function post(event: KitEngineEvent) {
  if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') self.postMessage(event)
}

/** The comment role a session's person has (`setCommentRole`): edit, or, read-only, comment or view. */
export function commentRole(asReadOnly: boolean, canComment: boolean): 'edit' | 'comment' | 'view' {
  return asReadOnly ? (canComment ? 'comment' : 'view') : 'edit'
}

function start(asReadOnly: boolean, canComment: boolean, manifest: KitModuleManifest, commentName = '') {
  readOnly = asReadOnly
  fileMovedOn = false
  // The engine applies the one comment permission rule by this role (KitCommon CM-C), and owns a
  // comment whose author is only a name by the person's name.
  if (doc && typeof doc.setCommentRole === 'function') doc.setCommentRole(commentRole(asReadOnly, canComment))
  if (doc && typeof doc.setCommentName === 'function') doc.setCommentName(commentName)
  comments = commentCommands(manifest.commentCommands, asReadOnly && canComment)
  commentObjects = commentObjectsOf(manifest.commentObjects)
  audit = null
  commentSteps = noCommentSteps()
  schema = doc ? readSchema(doc) : null
  editing = null
  contextHooks = doc ? agentHooks(doc) : false
}

/**
 * Whether the engine can run an agent's step in an editor state of the agent's own: it answers
 * its editor state, puts one back and takes a call context, and keeps some state (`editorState()`
 * is not `null`). An engine that answers `null` keeps none, and has nothing to keep apart.
 */
function agentHooks(open: KitModuleDocument) {
  if (typeof open.editorState !== 'function' || typeof open.restoreEditorState !== 'function' || typeof open.setContext !== 'function') return false
  try {
    return open.editorState() !== 'null'
  } catch {
    return false
  }
}

/**
 * Runs `run` (an agent's step) in the agent's own editor state, in this one turn of the worker
 * (C3b): the person's state is put aside, the agent's (`agent.state`; `null` before its first step:
 * the person's) put in place and the step's call context set, then the agent's state after the
 * step is kept and the person's put back, however the step ends. A context the kit cannot set is
 * refused (`unsupported`) and nothing runs.
 */
function inAgentState<T>(open: KitModuleDocument, agent: { state: string | null; set: KitCallContext | null }, run: () => T): { value: T; state: string } {
  if (!contextHooks) throw new KitEngineRefusal(UNSUPPORTED_REASON, "this kit's engine keeps no editor state of the agent's own: it does not answer editorState, restoreEditorState and setContext")
  const person = open.editorState!()
  let closed = false
  try {
    if (agent.state !== null) open.restoreEditorState!(agent.state)
    if (agent.set && Object.keys(agent.set).length) {
      const named = Object.keys(agent.set)
        .map((key) => `\`${key}\``)
        .join(', ')
      try {
        open.setContext!(JSON.stringify(agent.set))
      } catch (error) {
        throw new KitEngineRefusal(UNSUPPORTED_REASON, `the kit could not set ${named}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const value = run()
    closed = closedResult(value)
    return { value, state: closed ? 'null' : open.editorState!() }
  } finally {
    if (!closed) open.restoreEditorState!(person)
  }
}


/** Whether `command` edits by the read-only rules; a command the catalog does not list runs under the backstop. */
function commandEdits(open: KitModuleDocument, command: string, params?: Record<string, unknown> | null) {
  // A command that edits only with some parameters is decided per call (`editingParameters`).
  if (READ_ONLY_RULES.editingParameters[command]) return editsDocument({ id: command }, params ?? {})
  if (!editing) editing = new Map(kitModuleCommands(open.commands()).map((item) => [item.id, editsDocument(item)]))
  return editing.get(command) ?? editsDocument({ id: command })
}

/**
 * The KDM state's version as text, or null when there is none: the engine has no KDM state members,
 * or has not made its KDM state yet (asking would make it, and the host decides when that happens).
 */
function currentVersion(open: KitModuleDocument) {
  if (typeof open.version !== 'function' || open.hasKdmState === false) return null
  try {
    return open.version().join(',')
  } catch {
    return null
  }
}

/**
 * Runs `call` under the read-only backstop: when it committed to the KDM state anyway (an engine
 * without one: made the document unsaved), the session's undo reverts it and `what` is refused.
 */
function guarded<T>(open: KitModuleDocument, what: string, call: () => T): T {
  if (!readOnly) return call()
  const version = currentVersion(open)
  const dirty = open.dirty
  const value = call()
  if (closedResult(value)) return value
  const after = currentVersion(open)
  // Without a KDM state before, one made by the call is an edit, and so is a document now unsaved.
  const changed = version != null ? after !== version : after != null || (!dirty && open.dirty)
  if (!changed) return value
  revert(open)
  throw new ReadOnlyError(what)
}

/**
 * Takes back the call that just changed a read-only document, with the session's undo (else the
 * engine's Undo); `redo` takes back an Undo the same way. `own` is the caller's own undo, for a
 * caller whose steps the session's does not take back (an agent).
 */
function revert(open: KitModuleDocument, how: 'undo' | 'redo' = 'undo', own?: (how: 'undo' | 'redo') => void) {
  const method = (open as unknown as Record<string, unknown>)[how]
  try {
    if (own) own(how)
    else if (typeof method === 'function') (method as () => unknown).call(open)
    else open.execute(how === 'undo' ? 'edit.undo' : 'edit.redo', '{}')
  } catch {
    // Refused either way; what could not be undone stays local (the host refuses a viewer's writes).
  }
}

type CommentRules = typeof import('@kition/kdm')

/**
 * What reads and judges a comment command's change; null for an engine without a KDM state. It is
 * loaded before the step: the step itself runs in one turn of the worker, as an agent's does in
 * the agent's own editor state (`inAgentState`).
 */
async function commentRules(open: KitModuleDocument): Promise<CommentRules | null> {
  return typeof open.version === 'function' && typeof open.exportChanges === 'function' ? await (kdm ??= import('@kition/kdm')) : null
}

/** Whether two versions of a KDM state are on one line of changes, which their first 16 bytes name. */
const sameLine = (one: Uint8Array, other: Uint8Array) => one.subarray(0, 16).join() === other.subarray(0, 16).join()

/**
 * Runs a comment command of a commenter's read-only session under the comment backstop: when its
 * change touches anything but `CommentThread` and `Comment` objects and the objects and fields the
 * kit declares its comments change (`commentObjects`), it is undone and refused. Comments live in the KDM state (rule M23), so one
 * not made yet is made first; an engine without one has nowhere for a comment to go, and the
 * read-only backstop applies (`rules` is null then, `commentRules`).
 */
function commentGuarded<T>(open: KitModuleDocument, command: string, call: () => T, rules: CommentRules | null, takeBack: 'undo' | 'redo' = 'undo', own?: (how: 'undo' | 'redo') => void): { value: T; changed: boolean } {
  if (!rules || typeof open.version !== 'function') return { value: guarded(open, `\`${command}\``, call), changed: false }
  try {
    open.version()
  } catch {
    return { value: guarded(open, `\`${command}\``, call), changed: false }
  }
  const { ChangeAudit, touchesOnlyComments } = rules
  const exportChanges = member(open, 'exportChanges')
  // What the KDM state took since (another KDM state's changes, an undo) is not this command's.
  if (!audit) audit = ChangeAudit.load(exportChanges(new Uint8Array(0)))
  else audit.follow(exportChanges(audit.version().encode()))
  const before = currentVersion(open)
  const value = call()
  if (currentVersion(open) === before) return { value, changed: false }
  let comment = false
  try {
    const since = audit.version().encode()
    // While others edit, the first change after what everybody agreed on begins a line of its own: the
    // changes since then are the live ones, the changes since a version would be the whole document.
    const live = typeof open.exportLive === 'function' && !sameLine(since, open.version())
    comment = touchesOnlyComments(audit.touched(live ? open.exportLive!() : exportChanges(since)), commentObjects)
    // The audit is on the agreed line, where another's change may take the number: it starts anew.
    if (live) audit = null
  } catch {
    // A change the backstop cannot read is not taken as a comment.
  }
  if (comment) return { value, changed: true }
  // The audit takes the undo with the next comment command, like any change it did not make.
  revert(open, takeBack, own)
  throw new ReadOnlyError(`\`${command}\``, `\`${command}\` is not allowed: it changed more than comments, and the document is read-only`)
}

type ExecuteRequest = Extract<KitEngineRequest, { method: 'execute' }>

/** The engine call that runs `request` as `origin`; `true` last says its parameters are in the form the kit's tools list (`ai/run`'s `form`). */
const executeAs = (open: KitModuleDocument, { command, params, published }: ExecuteRequest, origin: Origin) =>
  open.executeAs!(command, JSON.stringify(params), encodeOrigin(origin), ...(published ? ([true] as const) : []))

/** Who runs a commenter's command: the person, or their agent (as that origin when the engine can). */
function commentCaller(open: KitModuleDocument, request: ExecuteRequest) {
  const { origin } = request
  if (origin?.kind !== 'agent' || typeof open.executeAs !== 'function') {
    return { steps: commentSteps.person, execute: () => open.execute(request.command, JSON.stringify(request.params)), takeBack: undefined }
  }
  // An agent's step is in no undo of the person's: its own undo takes it back.
  const takeBack = (how: 'undo' | 'redo') => void open.executeAs!(how === 'undo' ? 'edit.undo' : 'edit.redo', JSON.stringify({ scope: 'agent' }), encodeOrigin(origin))
  return { steps: commentSteps.agent, execute: () => executeAs(open, request, origin), takeBack }
}

/**
 * A commenter's Undo or Redo (`commenterHistory`): only while their comment commands left a step
 * to take, and under the comment backstop, so it never takes back or brings back anything but
 * their comments (an engine whose history reaches further is refused, and its step taken back).
 * Their agent's comments are its own steps.
 */
function commenterStep(open: KitModuleDocument, request: ExecuteRequest, what: 'undo' | 'redo', rules: CommentRules | null) {
  const { command } = request
  const { steps, execute, takeBack } = commentCaller(open, request)
  if (steps[what] === 0) throw new ReadOnlyError(`\`${command}\``, `\`${command}\` is not allowed: the document is read-only, and there is no comment of yours to ${what}`)
  const { value, changed } = commentGuarded(open, command, execute, rules, what === 'undo' ? 'redo' : 'undo', takeBack)
  if (changed) {
    steps[what] -= 1
    steps[what === 'undo' ? 'redo' : 'undo'] += 1
  }
  return value
}

/** A commenter's comment command: one step of the caller's own, under the comment backstop. */
function commentStep(open: KitModuleDocument, request: ExecuteRequest, rules: CommentRules | null) {
  const { steps, execute, takeBack } = commentCaller(open, request)
  try {
    const { value, changed } = commentGuarded(open, request.command, execute, rules, 'undo', takeBack)
    // A new step: what was undone cannot be redone any more (the engine dropped it too).
    if (changed) {
      steps.undo += 1
      steps.redo = 0
    }
    return value
  } catch (error) {
    // A refused command was a new edit all the same, taken back: nothing is left to redo.
    if (error instanceof ReadOnlyError) steps.redo = 0
    throw error
  }
}

/** Whether the engine says what changed since a version of its KDM state (`changesSince`, for `modelChanges`). */
function keepsChanges(open: KitModuleDocument) {
  return typeof open.version === 'function' && typeof open.changesSince === 'function'
}

/** Bytes as base64, as the agent's tools carry a KDM state version. */
function base64(bytes: Uint8Array) {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

function fromBase64(text: string) {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
  } catch {
    return new Uint8Array(0)
  }
}

/** The KDM state's version as bytes, or null when there is none (see `currentVersion`). */
function currentVersionBytes(open: KitModuleDocument) {
  if (typeof open.version !== 'function' || open.hasKdmState === false) return null
  try {
    return open.version()
  } catch {
    return null
  }
}

/** A failure of the object model as the protocol answers it. */
function modelError(error: unknown) {
  if (error instanceof KitModelError) return error
  return new KitModelError({ code: 'invalid-value', index: null, message: error instanceof Error ? error.message : String(error) })
}

/** A draft the engine refused to merge or compare, as the protocol answers it. */
function draftRefusal(error: unknown) {
  return new KitModelError({ code: 'invalid-value', index: null, message: `the draft does not merge: ${error instanceof Error ? error.message : String(error)}` })
}

/** The engine's member `name` for drafts and restores, or a refusal naming it: the feature is unavailable, the document still opens and edits. */
function engineMember<K extends 'mergeChanges' | 'compareChanges' | 'restoreState'>(open: KitModuleDocument, name: K, what: string) {
  const method = open[name]
  if (typeof method !== 'function') throw new KitEngineRefusal(UNSUPPORTED_REASON, `this kit's engine cannot ${what}: it has no ${name}`)
  return method.bind(open) as NonNullable<KitModuleDocument[K]>
}

/** An engine's own batch refusal: its message is the protocol's `{code, index, message}`. */
function engineModelError(error: unknown) {
  try {
    const data = JSON.parse(error instanceof Error ? error.message : String(error)) as { code?: unknown; index?: unknown; message?: unknown }
    if (typeof data?.code !== 'string' || typeof data.message !== 'string') return null
    return new KitModelError({ code: data.code as KitModelError['data']['code'], index: typeof data.index === 'number' ? data.index : null, message: data.message })
  } catch {
    return null
  }
}

function opened() {
  if (!doc) throw new Error('no document is open')
  return doc
}

/**
 * The number of the person's last undo step (engine contract E14b), for `what`, a value that takes
 * the place of another. Refused for an engine that does not tell its steps apart: a revision that
 * moved is no proof of a step (a view change moves it too), and Undo would take back whatever step is last.
 */
function lastStep(open: KitModuleDocument, what: string): number {
  const step = typeof open.takeBackStep === 'function' ? open.undoStep?.() : undefined
  if (step == null) throw new KitEngineRefusal(UNSUPPORTED_REASON, `${what} was not run: this kit does not tell its undo steps apart (it answers no undoStep), so one value cannot take the place of another`)
  return Number(step)
}

/** Takes back the person's step `step`, when it is still the last one; nothing of it is left to redo. */
const takeBackStep = (open: KitModuleDocument, step: number | null) => step !== null && open.takeBackStep!(BigInt(step))

/** Runs an engine command (`execute`), as `request.origin` when given. */
async function executeCommand(request: ExecuteRequest): Promise<{ value: unknown }> {
  const open = opened()
  // Compared here, in order with every edit sent before: the page may not have heard of the last one yet.
  if (request.revision !== undefined && request.revision !== Number(open.revision)) throw new KitEngineRefusal(REVISION_REASON, `\`${request.command}\` was not run: the document changed since`)
  const live = request.replaces
  if (live) {
    // A value's step is the person's own: another origin's goes to another history, and a reader makes none.
    if (request.origin || request.agent) throw new KitEngineRefusal(UNSUPPORTED_REASON, `\`${request.command}\` was not run: a value that takes the place of another is the person's own step, not one of another origin or an agent`)
    if (readOnly) throw new ReadOnlyError(`\`${request.command}\``)
  }
  if (readOnly && commandEdits(open, request.command, request.params as Record<string, unknown> | undefined)) {
    const history = commenterHistory(request.command, comments)
    // A host's own change is no step of the commenter's: a read-only document takes none.
    if (!history && (!comments.has(request.command) || request.origin?.kind === 'system')) throw new ReadOnlyError(`\`${request.command}\``)
    const rules = await commentRules(open)
    const step = () => (history ? commenterStep(open, request, history, rules) : commentStep(open, request, rules))
    if (!request.agent) return { value: { result: step(), info: sent(info(open)) } }
    // In the agent's own editor state, as every step of its: the comment lands where its `on` or its selection says.
    const { value: result, state } = inAgentState(open, request.agent, step)
    return { value: { result, info: sent(info(open)), state } }
  }
  // As the origin the editor gives (an `ai/run` step runs as the agent), when the engine can.
  const origin = request.origin
  const asOrigin = origin && typeof open.executeAs === 'function'
  // A host's change (origin `system`) is no undo step in any history: an engine that cannot
  // run it as that origin would make it the person's step, so it is refused (Kit UI protocol
  // 2.7, as Kit Process Protocol's `command.execute` refuses it).
  const system = origin?.kind === 'system'
  if (system && !asOrigin) throw new KitEngineRefusal(UNSUPPORTED_REASON, `\`${request.command}\` was not run: this kit cannot keep a host's change out of the undo history`)
  const execute = asOrigin ? () => executeAs(open, request, origin) : () => open.execute(request.command, JSON.stringify(request.params))
  // The next value of an edit under way (`KitLiveStep`): the step its last one made is taken back in
  // this same turn. Its number says that it is still the person's last one, whatever else moved the document.
  let before = 0
  if (live) {
    before = lastStep(open, `\`${request.command}\``)
    if (takeBackStep(open, live.step)) before = lastStep(open, `\`${request.command}\``)
  }
  const step = () => guarded(open, `\`${request.command}\``, execute)
  if (request.agent) {
    const { value: result, state } = inAgentState(open, request.agent, step)
    if (closedResult(result)) return finishClosed(open, result)
    return { value: { result, info: infoChanged(open, true), state } }
  }
  const result = step()
  if (closedResult(result)) return finishClosed(open, result)
  if (!live) return { value: { result, info: infoChanged(open, true) } }
  // Only a step the command made is the value's: one that changed nothing, or only the view, made none.
  const last = lastStep(open, `\`${request.command}\``)
  return { value: { result, info: infoChanged(open, true), step: last > before ? last : null } }
}

function closedResult(value: unknown): boolean {
  try {
    const result = typeof value === 'string' ? JSON.parse(value) : value
    return result !== null && typeof result === 'object' && result.closed === true
  } catch { return false }
}

/** Whether the file `open` is saved to opens only with a password, as the engine says it now (engine contract E25). */
const isEncrypted = (open: KitModuleDocument) => open.encrypted === true

/**
 * The document whose bytes went out for its file, until the page says what became of them (`markSaved`,
 * `saveDropped`). A copy taken meanwhile tells the engine nothing: what it said would be about the file's.
 */
let unanswered: KitModuleDocument | null = null

/** `open` gave its bytes: for its file, or as a copy, which never reaches the file (engine contract E4). */
function gaveBytes(open: KitModuleDocument, copy: boolean) {
  if (!copy) unanswered = open
  else if (unanswered !== open) open.saveDropped?.()
}

function finishClosed(open: KitModuleDocument, result: unknown) {
  open.free()
  doc = null
  resetLiveBlobs()
  infoMade = null
  infoSent = null
  clearPremisePlans()
  return { value: { result, info: null, closed: true, state: null } }
}

/**
 * Opens file bytes with their stored KDM state when given. A snapshot the engine cannot read opens
 * the file plainly (UI-R1) and is told (`unread`): it may be the only copy of the document's
 * comments and history, so the editor does not write over it in this session (#1). An encrypted
 * file opens with its `password` alone, whatever is stored (document data D21): the engine is asked
 * whether the file is one before it gets anything that is stored.
 */
function openWithStored(sdk: Awaited<ReturnType<typeof loadKitModule>>, manifest: KitModuleManifest, name: string, bytes: Uint8Array, stored: KitModuleKdmState | null, password: string | null, unread: (why: string) => void) {
  if (password !== null || !stored || kitModuleFileEncrypted(sdk, manifest, name, bytes)) {
    const open = openKitModuleDocument(sdk, manifest, name, bytes, null, password)
    if (!stored || open.encrypted === true) return open
    // Not encrypted any more (saved without its password meanwhile): with what is stored, as any file.
    open.free()
  }
  try {
    const open = openKitModuleDocument(sdk, manifest, name, bytes, stored)
    if (!isEncrypted(open)) return open
    // It took what is stored of a file that opens only with a password.
    open.free()
    return openKitModuleDocument(sdk, manifest, name, bytes)
  } catch (error) {
    // A part of the engine did not come: that says nothing of what is stored.
    if (passwordRefusal(error) || lostPack(error) !== null) throw error
    console.warn('[kit] the stored KDM state does not open; the file opens without it', error)
    unread(`the stored KDM state does not open: ${error instanceof Error ? error.message : String(error)}`)
    return openKitModuleDocument(sdk, manifest, name, bytes)
  }
}

/** Answers one request; exported for tests (the worker answers through `onmessage`). */
export async function handle(request: KitEngineRequest): Promise<{ value: unknown; transfer?: Transferable[] }> {
  switch (request.method) {
    case 'open': {
      const sdk = await loadKitModule(request.manifest, request.compiled ? pageEngine() : undefined)
      packs = packGate(sdk)
      lendFiles(request.lent)
      clearPremisePlans()
      leave()
      doc?.free()
      followKdmState = request.kdmState?.follow ?? false
      const opened = new Uint8Array(request.bytes)
      fileSha256 = await sha256Hex(opened)
      commentsMet = new Set()
      listsComments = null
      commentsHome = commentsHomeOf(request.manifest)
      resources = await kitModuleResources(sdk, request.manifest, request.resources)
      interim = kitModuleInterim(sdk, request.manifest, drawing)
      await settleResourcesToOpen(sdk, request.manifest, request.name, opened)
      const unread: string[] = []
      const stored = request.kdmState?.stored ?? null
      try {
        doc = guardedDocument(openWithStored(sdk, request.manifest, request.name, opened, stored, request.password ?? null, (why) => unread.push(why)))
      } catch (error) {
        doc = null
        throw passwordRefusal(error) ?? error
      }
      const encrypted = doc.encrypted === true
      // The part stored with the KDM state, or alone (no KDM state of this kit is stored, #7).
      let partUnread = false
      if (!encrypted) reconcileStoredComments(doc, stored ? stored.comments : request.kdmState?.comments, (why) => unread.push(why), () => void (partUnread = true))
      lendsFonts = request.lendsFonts === true
      fontHooks = lendsFonts ? kitModuleFontHooks(sdk, request.manifest) : null
      resetLiveBlobs()
      reopenForPlan = forkKitModuleKdmState.bind(null, sdk, request.manifest, request.name)
      templateStatics = hasTemplateStatics(sdk, request.manifest)
      docName = request.name
      // Another document: none of the last one's info is its.
      infoMade = null
      infoSent = null
      setup(doc, request.manifest)
      // A commenter's comments are kept beside the file, which an encrypted one has nothing of.
      start(request.readOnly === true, request.canComment === true && !encrypted, request.manifest, request.commentName ?? '')
      await settleFontsOnOpen()
      const value = { ...sent(info(doc)), commandList: kitModuleCommands(doc.commands()) }
      return { value: unread.length || partUnread ? { ...value, ...(unread.length ? { storedUnread: unread.join('; ') } : {}), ...(partUnread ? { partUnread } : {}) } : value }
    }
    case 'create': {
      const sdk = await loadKitModule(request.manifest, request.compiled ? pageEngine() : undefined)
      packs = packGate(sdk)
      lendFiles(request.lent)
      clearPremisePlans()
      leave()
      doc?.free()
      followKdmState = false
      fileSha256 = null
      commentsMet = new Set()
      listsComments = null
      commentsHome = commentsHomeOf(request.manifest)
      doc = guardedDocument(createKitModuleDocument(sdk, request.manifest, request.name, request.width, request.height, request.creation))
      lendsFonts = request.lendsFonts === true
      fontHooks = lendsFonts ? kitModuleFontHooks(sdk, request.manifest) : null
      resources = await kitModuleResources(sdk, request.manifest, request.resources)
      interim = kitModuleInterim(sdk, request.manifest, drawing)
      resetLiveBlobs()
      reopenForPlan = forkKitModuleKdmState.bind(null, sdk, request.manifest, request.name)
      templateStatics = hasTemplateStatics(sdk, request.manifest)
      docName = request.name
      // Another document: none of the last one's info is its.
      infoMade = null
      infoSent = null
      setup(doc, request.manifest)
      start(request.readOnly === true, false, request.manifest)
      await settleFontsOnOpen()
      return { value: { ...sent(info(doc)), commandList: kitModuleCommands(doc.commands()) } }
    }
    case 'execute':
      try {
        return await executeCommand(request)
      } catch (error) {
        // An engine's refusal of the parameters reads as its text, its errors beside it; a failure
        // whose reason the kit gave, as its text with the reason beside it.
        throw paramsRefusal(error) ?? commandFailure(error) ?? error
      }
    case 'takeBack': {
      if (readOnly) throw new ReadOnlyError('taking back a value')
      const open = opened()
      lastStep(open, 'taking back a value')
      return { value: { taken: takeBackStep(open, request.step), info: infoChanged(open, true) } }
    }
    case 'render': {
      const rgba = opened().render(request.x, request.y, request.scale, request.width, request.height)
      return { value: rgba.buffer, transfer: [rgba.buffer] }
    }
    case 'renderArea': {
      const rgba = opened().renderArea(request.x0, request.y0, request.x1, request.y1, request.width, request.height)
      return { value: rgba.buffer, transfer: [rgba.buffer] }
    }
    case 'commands':
      return { value: kitModuleCommands(opened().commands()) }
    case 'summary':
      return { value: opened().summary?.() ?? null }
    case 'agentInspect': {
      // The kit's agent face (what its headless executable serves), else the person's.
      const open = opened()
      return { value: JSON.parse(typeof open.agentInspect === 'function' ? open.agentInspect() : open.inspect()) as Record<string, unknown> }
    }
    case 'agentCommands': {
      const open = opened()
      return { value: kitModuleCommands(typeof open.agentCommands === 'function' ? open.agentCommands() : open.commands()) }
    }
    case 'premiseRead': {
      if (request.name === 'plan') return { value: await premisePlan(request.params, undefined, request.origin) }
      const open = opened()
      if (typeof open.premiseRead !== 'function') throw new KitEngineRefusal(UNSUPPORTED_REASON, 'the kit cannot answer premise reads in its editor')
      const read = () => JSON.parse(open.premiseRead!(request.name, JSON.stringify(request.params))) as unknown
      const { on, part, time } = request.params as KitCallContext
      const set = { ...(on ? { on } : {}), ...(part ? { part } : {}), ...(time !== undefined ? { time } : {}) }
      if (!contextHooks) {
        if (Object.keys(set).length) throw new KitEngineRefusal(UNSUPPORTED_REASON, 'the kit cannot isolate the premise call context')
        return { value: read() }
      }
      return { value: inAgentState(open, { state: null, set }, read).value }
    }
    case 'inspectAt': {
      const open = opened()
      if (!contextHooks) throw new KitEngineRefusal(UNSUPPORTED_REASON, 'the kit cannot isolate the inspection context')
      return { value: inAgentState(open, { state: null, set: request.context }, () => {
        // An agent's read is its face (`agentInspect`), the host's the person's (`inspect`).
        const details = JSON.parse(request.agent === true && typeof open.agentInspect === 'function' ? open.agentInspect() : open.inspect()) as Record<string, unknown>
        const command = request.part === undefined ? undefined : kitModuleCommands(open.commands()).find((command) =>
          ['slide.inspect', 'page.inspect'].includes(command.id) && command.mutates === false)
        const part = command ? JSON.parse(open.execute(command.id, JSON.stringify({ index: request.part! - 1 }))) as unknown : undefined
        return { details, ...(part === undefined ? {} : { part }) }
      }).value }
    }
    case 'disabledCommands': {
      const open = opened()
      // Kits before disabledCommands answer from the full list.
      if (typeof open.disabledCommands !== 'function') return { value: kitModuleCommands(open.commands()).filter((command) => !command.enabled).map((command) => command.id) }
      return { value: JSON.parse(open.disabledCommands()) as string[] }
    }
    case 'check': {
      const open = opened()
      if (typeof open.check !== 'function') return { value: [] }
      // An agent's check is in its face (`agentCheck`) when the engine has one.
      const found = diagnosticsOf(request.agent === true && typeof open.agentCheck === 'function' ? open.agentCheck() : open.check())
      const invalid = invalidValues(open)
      // Errors first, as every answer lists them; the stored values are warnings.
      const errors = found.filter((diagnostic) => diagnostic.severity === 'error')
      return { value: invalid.length ? [...errors, ...invalid, ...found.filter((diagnostic) => diagnostic.severity !== 'error')] : found }
    }
    case 'invalidValues':
      return { value: invalidValues(opened()) }
    case 'lendHandle': {
      lendHandle(request.handle, request.bytes ? new Uint8Array(request.bytes) : null)
      return { value: null }
    }
    case 'takeOutput': {
      const open = opened()
      if (typeof open.takeOutput !== 'function') throw new Error(`there is no output ${request.id}`)
      const bytes = open.takeOutput(request.id, request.max)
      return { value: bytes.buffer, transfer: [bytes.buffer] }
    }
    case 'save': {
      const open = opened()
      const bytes = open.save(docName)
      gaveBytes(open, request.copy === true)
      return { value: { bytes: bytes.buffer, revision: Number(open.revision), encrypted: isEncrypted(open) }, transfer: [bytes.buffer] }
    }
    case 'invoke': {
      const open = opened() as unknown as Record<string, unknown>
      const method = open[request.name]
      if (CONTRACT.has(request.name) || request.name.startsWith('_') || typeof method !== 'function') {
        throw new Error(`the kit module has no method ${request.name}`)
      }
      // These edit around the contract's checks (and the read-only rules): no editor calls them.
      if (READ_ONLY_RULES.refusedMethods.includes(request.name)) throw new Error(`the kit module's ${request.name} is not open to editors`)
      const value = guarded(opened(), request.name, () => (method as (...args: unknown[]) => unknown).apply(open, request.args))
      return ArrayBuffer.isView(value) ? { value, transfer: [value.buffer] } : { value }
    }
    case 'tool': {
      const open = opened()
      const method = (open as unknown as Record<string, unknown>)[request.name]
      if (TOOL_METHODS.has(request.name) && OPTIONAL_TOOL_METHODS.has(request.name) && typeof method !== 'function') return { value: { value: null, info: null } }
      if (!TOOL_METHODS.has(request.name) || typeof method !== 'function') throw new Error(`the kit module has no engine tools (${request.name})`)
      if (readOnly && READ_ONLY_RULES.refusedTools.includes(request.name)) throw new ReadOnlyError(`the engine tools' ${request.name}`)
      const before = open.revision
      const answer = guarded(open, `the engine tools' ${request.name}`, () => (method as (...args: unknown[]) => string).apply(open, request.args))
      // `toolPreedit` answers nothing when the kit shows no composition.
      const value = request.name === 'tool' ? answer : (answer as string | null | undefined) == null ? null : JSON.parse(answer)
      if (owed.length && Array.isArray(value?.requests)) value.requests.unshift(...owed.splice(0))
      if (!request.settled && open.revision === before) return { value: { value, info: null } }
      const quiet = request.quiet === true && midGesture(value, request.settled)
      return { value: { value, info: sent(quiet ? gestureInfo(open) : info(open, request.settled)) } }
    }
    case 'info':
      return { value: info(opened(), true) }
    case 'markSaved': {
      if (readOnly) throw new ReadOnlyError('markSaved')
      const open = opened()
      unanswered = null
      // Bytes taken at an earlier revision do not hold what changed since: that stays unsaved.
      fileMovedOn = request.revision != null && Number(open.revision) !== request.revision
      if (!fileMovedOn) open.markSaved()
      return { value: sent(info(open)) }
    }
    case 'saveDropped': {
      const open = opened()
      unanswered = null
      open.saveDropped?.()
      return { value: sent(info(open)) }
    }
    case 'saveWithKdmState': {
      const open = opened()
      // The file's bytes, then the store's snapshot, its blobs and the version it holds, all in this
      // one step: a checkpoint keeps exactly the saved state (UI-R6), never a later one.
      const bytes = open.save(docName)
      gaveBytes(open, request.copy === true)
      const encrypted = isEncrypted(open)
      let kdmState: KitSavedKdmState | null = null
      let kdmStateError: string | undefined
      // The engine is asked as the bytes are taken: a command before this one may have protected it (D21).
      if (!encrypted && keepsKdmState(open)) {
        try {
          const snapshot = member(open, 'snapshot')().buffer as ArrayBuffer
          const blobs = member(open, 'blobs')().buffer as ArrayBuffer
          const version = member(open, 'version')().buffer as ArrayBuffer
          // The comments part goes with the KDM state in one commit, for the file just saved.
          fileSha256 = await sha256Hex(bytes)
          kdmState = { snapshot, blobs, version, ...commentsPart(open, request.others) }
        } catch (error) {
          // The file still saves; the KDM state is not kept, and the editor says so (`kdmStateError`).
          kdmStateError = error instanceof Error ? error.message : String(error)
        }
      }
      const transfer: Transferable[] = [bytes.buffer, ...(kdmState ? [kdmState.snapshot, kdmState.blobs, kdmState.version] : [])]
      return { value: { bytes: bytes.buffer, kdmState, revision: Number(open.revision), encrypted, ...(kdmStateError !== undefined ? { kdmStateError } : {}) }, transfer }
    }
    case 'kdmStateSnapshot': {
      // The KDM state alone, with the version it holds, and no file bytes: what a commenter's comments
      // are kept in (a read-only document is not saved). Null for an engine that keeps none; an
      // engine that keeps one and fails to take it fails the call, so the comments are not lost unseen.
      const open = opened()
      if (isEncrypted(open) || !keepsKdmState(open)) return { value: null }
      // A commenter's write carries the comments part too, for the file as it was read; none made
      // (`undefined`) leaves the stored one as it is.
      const comments = commentsPart(open, request.others)
      const kdmState: KitSavedKdmState = {
        snapshot: member(open, 'snapshot')().buffer as ArrayBuffer,
        blobs: member(open, 'blobs')().buffer as ArrayBuffer,
        version: member(open, 'version')().buffer as ArrayBuffer,
        ...comments,
      }
      return { value: kdmState, transfer: [kdmState.snapshot, kdmState.blobs, kdmState.version] }
    }
    case 'kdmStateVersion': {
      const version = member(opened(), 'version')()
      return { value: version.buffer, transfer: [version.buffer] }
    }
    case 'kdmStateExport': {
      const open = opened()
      if (isEncrypted(open)) throw encryptedRefusal('its state is not given out')
      const since = new Uint8Array(request.since)
      const changes = member(open, 'exportChanges')(since)
      const blobs = kdmStateBlobsSince(open, since)
      return { value: { changes: changes.buffer, blobs: blobs.buffer }, transfer: [changes.buffer, blobs.buffer] }
    }
    case 'kdmStateImport': {
      const open = opened()
      if (isEncrypted(open)) throw encryptedRefusal('no state from elsewhere comes in')
      if (request.blobs.byteLength) member(open, 'addBlobs')(new Uint8Array(request.blobs))
      const damage = JSON.parse(meetComments(open, () => member(open, 'importChanges')(new Uint8Array(request.changes)))) as unknown
      // Another KDM state's changes may be a newer kit's (M5a).
      schema = readSchema(open) ?? schema
      // Reading the same content again can replace the history without moving the revision.
      return { value: { damage, info: sent(info(open, true)) } }
    }
    case 'touchedObjects': {
      const open = opened()
      if (!open.touchedObjects) throw new KitEngineRefusal(UNSUPPORTED_REASON, 'the engine cannot identify touched objects')
      return { value: JSON.parse(open.touchedObjects(request.batches.map(bytes => new Uint8Array(bytes)))) }
    }
    case 'liveExport':
    case 'liveStart':
    case 'liveReceive':
    case 'liveAccept': {
      const open = opened()
      if (!supportsLive(open)) throw new KitEngineRefusal(UNSUPPORTED_REASON, 'the engine has no live KDM state')
      if (isEncrypted(open)) throw encryptedRefusal('it is not edited with others live')
      if (request.method === 'liveExport') {
        const { changes, axisMoves } = open.exportLiveBatch?.() ?? { changes: open.exportLive() }
        if (axisMoves !== undefined) checkAxisMoves(axisMoves)
        if (!changes.length && axisMoves?.length) throw new Error('empty live batch has axis moves')
        // Only the blobs added since the last accepted batch (or the start of live editing): an
        // exact retry of an unaccepted batch carries the same ones, as its cursor has not moved.
        const blobs = changes.length && (open.blobsSince || open.blobs) ? kdmStateBlobsSince(open, liveBlobsSince ?? new Uint8Array()) : new Uint8Array()
        const version = changes.length && liveBlobsSince ? liveVersion(open) : null
        if (version) liveExported = [...liveExported.slice(-15), { changes: new Uint8Array(changes), version }]
        // Transfer just the exported spans. An engine can reuse either backing buffer on retry.
        const batch = {
          changes: new Uint8Array(changes).buffer,
          blobs: new Uint8Array(blobs).buffer,
          ...(axisMoves?.length && { axisMoves }),
        }
        return { value: batch, transfer: [batch.changes, batch.blobs] }
      }
      if (!Number.isSafeInteger(request.seq) || request.seq < 0) throw new KitParamsError('invalid live sequence', [{ path: 'seq', message: 'expected a nonnegative safe integer' }])
      const seq = BigInt(request.seq)
      let damage: unknown = null
      if (request.method === 'liveStart') {
        open.startLive(seq)
        // A repeated start at the same sequence keeps the cursor: its pending blobs are still unsent.
        liveBlobsSince ??= liveVersion(open)
      } else if (request.method === 'liveAccept') {
        const accepted = new Uint8Array(request.changes)
        open.acceptLive(seq, accepted)
        // Receivers now hold the blobs sent with the batch these bytes were exported in.
        let at = liveExported.length - 1
        while (at >= 0 && !sameBytes(liveExported[at]!.changes, accepted)) at--
        if (at >= 0) {
          liveBlobsSince = liveExported[at]!.version
          liveExported = liveExported.slice(at + 1)
        }
      }
      else {
        if (request.axisMoves !== undefined) checkAxisMoves(request.axisMoves)
        if (request.blobs.byteLength) member(open, 'addBlobs')(new Uint8Array(request.blobs))
        let saved: string | undefined
        try {
          if (open.restoreEditorState) saved = open.editorState?.()
        } catch { /* The kit can still follow the change in its own import. */ }
        damage = JSON.parse(open.receiveLive(seq, new Uint8Array(request.changes)))
        // The kit understands the positions in its saved selection and how its content moved.
        if (saved && saved !== 'null') {
          try { open.restoreEditorState?.(saved) } catch { /* Its selected object may have been deleted. */ }
        }
        if (request.axisMoves?.length) {
          // A view hook runs after commit. Its failure must not ask the host to replay the batch.
          try { open.remoteAxisMoves?.(JSON.stringify(request.axisMoves)) }
          catch (error) { console.warn('[kit] could not move the engine’s remote edit anchors', error) }
        }
        schema = readSchema(open) ?? schema
      }
      return { value: { damage, info: sent(info(open, true)) } }
    }
    case 'kdmStateDocId':
      return { value: kdmStateDocId(opened()) }
    case 'kdmStateMerge': {
      const open = opened()
      if (readOnly) throw new ReadOnlyError('the draft merge')
      if (isEncrypted(open)) throw encryptedRefusal('no draft is merged into it')
      const merge = engineMember(open, 'mergeChanges', 'merge a draft')
      // An engine whose documents carry no media has no blobs to add.
      if (request.blobs.byteLength && typeof open.addBlobs === 'function') open.addBlobs(new Uint8Array(request.blobs))
      let answer: { summary: unknown }
      try {
        answer = JSON.parse(meetComments(open, () => merge(new Uint8Array(request.changes), encodeOrigin(request.origin)))) as { summary: unknown }
      } catch (error) {
        throw draftRefusal(error)
      }
      schema = readSchema(open) ?? schema
      return { value: { summary: answer.summary, info: sent(info(open)) } }
    }
    case 'kdmStateCompare': {
      const compare = engineMember(opened(), 'compareChanges', 'compare a draft')
      try {
        return { value: JSON.parse(compare(new Uint8Array(request.changes))) as unknown }
      } catch (error) {
        throw draftRefusal(error)
      }
    }
    case 'kdmStateRestore': {
      const open = opened()
      if (readOnly) throw new ReadOnlyError('the restore')
      if (isEncrypted(open)) throw encryptedRefusal('no earlier state comes back')
      const restore = engineMember(open, 'restoreState', 'restore an earlier state')
      if (request.blobs.byteLength && typeof open.addBlobs === 'function') open.addBlobs(new Uint8Array(request.blobs))
      const damage = JSON.parse(meetComments(open, () => restore(new Uint8Array(request.snapshot), encodeOrigin(request.origin)))) as unknown
      return { value: { damage, info: sent(info(open)) } }
    }
    case 'modelVersion': {
      // The gateway explicitly requests a baseline here. version() also initializes a lazy KDM state.
      return { value: base64(member(opened(), 'version')()) }
    }
    case 'modelChanges': {
      const open = opened()
      if (!keepsChanges(open)) throw new Error("the kit's engine cannot say what changed (it has no changesSince)")
      const found = JSON.parse(open.changesSince!(fromBase64(request.since))) as KitModelChanges
      return { value: { ...found, version: base64(member(open, 'version')()) } }
    }
    case 'modelReply': {
      // Only the agent's reply is named in tool ids; a reply never fails for want of them.
      const open = opened()
      if (typeof open.modelReply !== 'function') return { value: request.value }
      try {
        return { value: JSON.parse(open.modelReply(JSON.stringify(request.value))) as unknown }
      } catch {
        return { value: request.value }
      }
    }
    case 'modelDescribe': {
      const open = opened()
      if (modelSupport(open) !== 'engine') throw new Error("the kit's engine has no object model")
      return { value: JSON.parse(open.modelDescribe!()) as unknown }
    }
    case 'modelBatch': {
      const open = opened()
      if (modelSupport(open) !== 'engine') throw new Error("the kit's engine has no object model")
      // A viewer may read, never write (the engine's own batch does not know the session is read-only).
      if (readOnly && batchWrites(request.request)) throw new KitModelError({ code: 'read-only', index: null, message: 'the document is read-only' })
      let answer: Record<string, unknown>
      try {
        answer = JSON.parse(open.modelBatch!(JSON.stringify(request.request))) as Record<string, unknown>
      } catch (error) {
        throw engineModelError(error) ?? modelError(error)
      }
      const version = currentVersionBytes(open)
      return { value: { answer: { ...answer, version: version?.buffer ?? null }, info: sent(info(open)) }, transfer: version ? [version.buffer] : [] }
    }
  }
}

/** The page's requests, one after the other. */
let queue = Promise.resolve()
/** The requests that were not answered yet. */
const asked = new Set<number>()

/** Has `work`, a step of request `id`, done after those before it. One that fails answers the request, and what comes after it goes on. */
function inTurn(id: number, work: () => unknown) {
  queue = queue
    .then(async () => void (await work()))
    .catch((error: unknown) => {
      if (asked.has(id)) return refuse(id, error)
      console.warn('[kit] what follows a request failed', error)
    })
}

/** The engine trapped: the page is told, and nothing is asked of it any more. */
let stopped = false

function trapped(error: unknown) {
  if (stopped) return
  stopped = true
  post({ stopped: error instanceof Error ? error.message : String(error) })
  // What still runs, or comes later (a font), finds no document.
  doc = null
}

/** The open document, asked nothing more once its engine stopped. */
const guardedDocument = (open: KitModuleDocument) => watched(open, trapped, () => stopped)

self.onmessage = (event: MessageEvent<{ id: number; request: KitEngineRequest } | KitFontsAnswer | KitCompiledEngine>) => {
  if ('engine' in event.data) return pageEngineCame(event.data.engine)
  // The page's answer to a `lendFonts` event: the worker is waiting for it inside the queue.
  if ('lentFonts' in event.data) {
    const { id, ...answer } = event.data.lentFonts
    fontAnswers.get(id)?.({ fontFamilies: answer.fontFamilies, faces: answer.faces ?? [], failed: answer.failed })
    return
  }
  const { id, request } = event.data
  asked.add(id)
  lastAsked = id
  inTurn(id, () => take(id, request))
}

/** What waits for a part of the engine, and what comes after it. */
const line = new EngineLine()
/** Ends the waits of the open document when another takes its place. */
let closing = new AbortController()

/** Another document takes the place of the open one: what waits to be done in that is refused. */
function leave() {
  closing.abort()
  closing = new AbortController()
  line.clear()
  toldWaiting = false
  astray = null
  owed = []
}

/**
 * What only answers what there is, or writes it out: it holds up nothing that was asked after it. What is kept
 * or sent to others holds what the document was in its turn, so that does (`GIVEN_OUT`, a save, `liveExport`).
 */
const READS: ReadonlySet<KitEngineRequest['method']> = new Set<KitEngineRequest['method']>([
  'agentInspect',
  'agentCommands',
  'disabledCommands',
  'check',
  'invalidValues',
  'inspectAt',
  'takeOutput',
  'premiseRead',
  'touchedObjects',
  'kdmStateDocId',
  'kdmStateCompare',
  'modelChanges',
  'modelDescribe',
  'modelReply',
])
/** What the host asks for to keep or to send on, with the version it is of; it can ask again. */
const GIVEN_OUT: ReadonlySet<KitEngineRequest['method']> = new Set<KitEngineRequest['method']>(['kdmStateSnapshot', 'kdmStateVersion', 'kdmStateExport', 'modelVersion'])

/** Whether the editor asks it for its person, who may have done something already that rests on the answer: which objects a key would touch, whether a shortcut can run. */
const askedFirst = (request: KitEngineRequest) => request.method === 'disabledCommands' || request.method === 'tool' || (request.method === 'invoke' && !request.name.startsWith('agent'))

/** Whether what comes after the request rests on it: its text stands where this one put the caret. */
function holdsUp(request: KitEngineRequest): boolean {
  if (READS.has(request.method) || (request.method === 'modelBatch' && !batchWrites(request.request))) return false
  if (request.method === 'invoke' || request.method === 'tool') return packs?.reads(request.name) !== true
  if (request.method === 'execute' && packs?.reads(request.command)) return false
  return !changesNothing(request)
}

/** Whether the request may change what is kept of the document, which is unsaved then as long as that waits. */
function mayChange(request: KitEngineRequest): boolean {
  if (!doc) return false
  switch (request.method) {
    case 'execute':
      // Of a read-only document only a commenter's own comments change.
      if (readOnly && !comments.has(request.command) && !commenterHistory(request.command, comments)) return false
      return commandEdits(doc, request.command, request.params)
    case 'invoke':
      return !readOnly && packs?.looks(request.name) !== true
    case 'tool':
      return !readOnly && WRITING_TOOLS.has(request.name)
    case 'takeBack':
    case 'kdmStateMerge':
    case 'kdmStateRestore':
      return !readOnly
    case 'modelBatch':
      return !readOnly && batchWrites(request.request)
    default:
      return false
  }
}

/**
 * Something that says where the person writes next was refused, and nothing has said it anew. The caret is
 * still where it was, and all that was selected too: what they write was meant for another place, and would
 * take the place of that. `asked` is the last request that came before they could hear of it; `command`, that
 * it was a command for what is selected, not a place.
 */
let astray: { asked: number; command: boolean } | null = null
/** The last request of the page. */
let lastAsked = 0

/** The keys that move the caret, as the page names them. */
const MOVING_KEYS = /^(Arrow|Home$|End$|Page)/
/** The commands that say where a person writes next; `SURELY`, those that do so whatever they find. */
const PLACES = /^(caret|select)\.|\.((de)?select[A-Z]\w*|find|advancedFind|goto|next|previous)$/
const SURELY = /^caret\.|\.(de)?selectAll$/
/** What the tools show over something that is selected (`ToolOverlay`): what is written takes its place. */
const SELECTED = new Set(['highlight', 'anchor', 'handle'])

/** What a person's request does to where they write next: puts it in a `new` place, or has what is selected go `further`; null for any other. */
function placed(request: KitEngineRequest): 'new' | 'further' | null {
  if (request.method === 'execute') return PLACES.test(request.command) ? (request.params?.extend === true ? 'further' : 'new') : null
  if (request.method !== 'tool') return null
  if (request.name === 'toolKey' && !MOVING_KEYS.test(String(request.args[0]))) return null
  if (request.name !== 'pointer' && request.name !== 'toolKey') return null
  try {
    const { action, mods } = request.name === 'pointer' ? JSON.parse(String(request.args[0])) : { action: 'down', mods: JSON.parse(String(request.args[1])) }
    return action !== 'down' && action !== 'doubleClick' ? null : mods?.shift ? 'further' : 'new'
  } catch {
    return null
  }
}

/** Whether a request takes back what was done, or does it again: that is not written where the caret is. */
const takesBack = (request: KitEngineRequest) => request.method === 'execute' && /^edit\.(un|re)do$/.test(request.command)

/** Whether a person's request writes where the caret is, or over what is selected. The end of a composition does not: its text comes by itself. */
function writesThere(request: KitEngineRequest): boolean {
  if (request.method === 'execute') return !request.command.startsWith('comment.') && !takesBack(request) && mayChange(request)
  if (request.method !== 'tool' && request.method !== 'invoke') return false
  if (request.name === 'toolKey') return request.args[0] !== 'Escape'
  if (request.name === 'toolPreedit' || request.name === 'setPreedit') return request.args[0] !== ''
  return mayChange(request)
}

/** What the tools show over the document now, as `toolState` has it: the caret, what is selected. Null for an engine that does not say. */
function overlays(): { kind?: string }[] | null {
  const open = doc as unknown as { toolState?: (x: number, y: number, mods: string, zoom: number) => string } | null
  if (typeof open?.toolState !== 'function' || packs?.looks('toolState') === false) return null
  try {
    const { overlays, requests } = JSON.parse(open.toolState(0, 0, '{}', 1)) as { overlays?: { kind?: string }[]; requests?: unknown[] }
    owed.push(...(requests ?? []))
    return overlays ?? null
  } catch {
    return null
  }
}

/** Whether what a person writes next is meant for another place than where it would go, now that this request is refused. */
function leadsAstray(request: KitEngineRequest): boolean {
  if (readOnly || byAnother(request)) return false
  // An event of the pointer that is no press waits only where it carries off what is selected.
  if (placed(request) || (request.method === 'tool' && request.name === 'pointer')) return true
  // Another command may put the caret somewhere too (into the note it makes). Where nothing is selected, writing goes on.
  return writesThere(request) && overlays()?.some(({ kind }) => SELECTED.has(kind ?? '')) !== false
}

/** Whether a person asks for a command that is no writing (an early one) after they heard that one for what is selected was refused: they see that, and want it done with it. */
const knowsWhere = (id: number, request: KitEngineRequest) => request.method === 'execute' && !placed(request) && astray!.command && id > astray!.asked && !packs?.early(request.command)

/** Refuses what a person writes behind something that was refused and said where, until they say it anew. */
function follows(id: number, request: KitEngineRequest) {
  if (!astray || readOnly || byAnother(request) || knowsWhere(id, request)) return
  const place = placed(request)
  if (place === 'new' || (!place && !writesThere(request))) return
  throw new KitEngineRefusal(RESOURCES_REASON, 'the document was not changed: what was to say where it goes could not be done, and it would have gone to another place; press where it belongs first')
}

/** Answers a request that says where the person writes next with whether it did: one that looks for something may find nothing. */
async function saysWhere<T>(id: number, request: KitEngineRequest, work: () => Promise<T>): Promise<T> {
  if (!astray || byAnother(request)) return work()
  const said = placed(request) === 'new'
  const surely = said ? request.method !== 'execute' || SURELY.test(request.command) : writesThere(request) && knowsWhere(id, request)
  // Another command may move what the tools show by laying out the pages anew.
  const looks = !surely && (said || takesBack(request))
  const before = looks ? JSON.stringify(overlays()) : ''
  const answer = await work()
  if (surely || (looks && JSON.stringify(overlays()) !== before)) astray = null
  return answer
}

/** Takes a request of the page: it is answered now, or stands in the line. */
function take(id: number, request: KitEngineRequest) {
  // The page answered what waits itself when it heard that the engine stopped.
  if (stopped) return
  if (!packs || runsAtOnce(request)) return answer(id, request)
  if (!line.isBefore(byAnother(request)) && !needs(request).length) {
    // One that is refused answers the request (`inTurn`).
    follows(id, request)
    return answer(id, request)
  }
  void standInLine(id, request).catch((error: unknown) => refuse(id, error))
}

/** The packs of the engine the request needs that are not there yet. */
function needs(request: KitEngineRequest): readonly string[] {
  const open = doc as unknown as Record<string, unknown> | null
  return packs?.needs(request, readOnly, (name) => typeof open?.[name] === 'function', cursorAt) ?? []
}

/** What the engine asked of the page (a dialog, a status) in an answer that did not go to the page. */
let owed: unknown[] = []

/** The engine's cursor where an event of the pointer is: that of a pointer that only comes there, for a finger does not before it presses. */
const cursorAt: CursorAt = (event) => {
  const open = doc as unknown as { pointer?: (event: string) => string } | null
  if (typeof open?.pointer !== 'function') return null
  try {
    const { cursor, requests } = JSON.parse(open.pointer(JSON.stringify({ ...event, action: 'move', clicks: undefined }))) as { cursor?: unknown; requests?: unknown[] }
    owed.push(...(requests ?? []))
    return typeof cursor === 'string' ? cursor : null
  } catch {
    return null
  }
}

/** Answers a request once everybody before it in the line is through and its part of the engine is there. */
async function standInLine(id: number, request: KitEngineRequest) {
  const open = doc
  const { signal } = closing
  const another = byAnother(request)
  const holds = holdsUp(request)
  const change = mayChange(request)
  const mine = line.join(id, { another, holds, change })
  tellWaiting()
  await mine
  if (stopped) return
  if (doc !== open) throw new Error('the document was closed')
  let names = needs(request)
  if (names.length) {
    post({ held: ++held })
    try {
      // What a person did in the document would be lost if it were refused. What is there may tell that it needs more.
      const keep = !another && (holds || askedFirst(request)) && !GIVEN_OUT.has(request.method) && (!readOnly || change)
      for (; names.length; names = needs(request)) await packs!.read(names, keep, signal)
    } catch (error) {
      // In its turn, after what was asked before it.
      if (doc === open && !another)
        return inTurn(id, () => {
          if (doc === open && !stopped && leadsAstray(request)) astray = { asked: lastAsked, command: request.method === 'execute' && !placed(request) && astray?.command !== false }
          throw error
        })
      // Only the agent's reply is named in tool ids; a reply never fails for want of them.
      if (request.method !== 'modelReply' || doc !== open || stopped) throw error
      self.postMessage({ id, ok: true, value: request.value } satisfies KitEngineResponse)
      return answered(id)
    } finally {
      post({ held: --held })
    }
  }
  inTurn(id, () => {
    if (doc === open) follows(id, request)
    return answer(id, request, 0, false, open)
  })
}

/** Whether a request acts on the document in its turn: a command, a tool's call, another state of it. What draws, reads or saves it does not. */
function takesTurns(request: KitEngineRequest): boolean {
  switch (request.method) {
    // A shortcut checks what can run after the person's earlier edits.
    case 'disabledCommands':
    case 'execute':
    case 'takeBack':
    case 'tool':
    case 'kdmStateMerge':
    case 'kdmStateRestore':
      return true
    case 'modelBatch':
      return batchWrites(request.request)
    default:
      return false
  }
}

/**
 * The changes that wait for fonts or files, and the requests that wait behind them (`go`, how each
 * goes on), by their number: a later one does not run before an earlier one, or the text typed after
 * a file was placed would stand before it. Only a person's work goes on while an agent's waits.
 */
const turns = new Map<number, { open: KitModuleDocument | null; another: boolean; go: (() => void) | null }>()

/** Whether a change of `open` waits. */
const changeWaits = (open: KitModuleDocument) => [...turns.values()].some((turn) => turn.open === open)

/** Whether the page knows of a change that waits. */
let toldWaiting = false
/** Tells the page when the first change waits, and when the last one was made or refused: the document is unsaved from then on, or may be saved again. */
function tellWaiting() {
  // The engine is asked nothing any more; the page knows why.
  if (stopped) return
  const waiting = doc !== null && (changeWaits(doc) || line.changes)
  if (waiting === toldWaiting) return
  toldWaiting = waiting
  if (!doc) return
  let now = true
  try {
    now = unsaved(doc)
  } catch (error) {
    console.warn('[kit] the engine cannot say whether the document is saved', error)
  }
  if (!stopped) post({ unsaved: now })
}

/** Whether a change of the open document that came before this request still waits. */
function isBehind(id: number, another: boolean): boolean {
  return [...turns].some(([earlier, turn]) => earlier < id && turn.open === doc && (another || !turn.another))
}

/** The request no longer holds up what came after it: that goes on, in its order. */
function turnOver(id: number) {
  if (!turns.delete(id)) return
  tellWaiting()
  for (const [later, turn] of [...turns].sort(([one], [other]) => one - other)) {
    if (!turn.go || isBehind(later, turn.another)) continue
    const { go } = turn
    turn.go = null
    go()
  }
}

/** Has the request wait by itself for fonts or files; the changes behind it wait too when it is one. */
function waits(id: number, request: KitEngineRequest) {
  if (!takesTurns(request) || changesNothing(request)) return turnOver(id)
  turns.set(id, { open: doc, another: byAnother(request), go: null })
  tellWaiting()
}

/**
 * Answers one request of the page, and what follows it, before the worker takes its next one. One that
 * waited acts on the document it was asked of (`of`), or not at all: another may be open by its turn.
 */
async function answer(id: number, request: KitEngineRequest, tries = 0, waited = false, of?: KitModuleDocument | null) {
  // The page answered what waits itself when it heard that the engine stopped.
  if (stopped) return
  if (of !== undefined && doc !== of) return refuse(id, new Error('the document was closed'))
  const open = doc
  const again = (withFonts: boolean) => () => inTurn(id, () => answer(id, request, tries, withFonts, open))
  if (takesTurns(request) && isBehind(id, byAnother(request))) {
    return void turns.set(id, { open, another: byAnother(request), go: again(waited) })
  }
  const fonts = waited || tries > 0 ? null : waitsForFonts(request)
  // It waits by itself: an agent that reads the document must not hold up who goes on typing.
  if (fonts) {
    waits(id, request)
    // Also when they do not come: what waits behind it goes on.
    return void fonts.then(again(true), again(true))
  }
  try {
    // The fonts the host lends for what the request's commands draw or write (E9b).
    await beforeRequest(request, true)
    if (lacksItsFiles(request, tries)) return void waitThenAnswer(id, request, tries + 1)
    const { value, transfer = [] } = await saysWhere(id, request, () => handle(request))
    // What it drew or wrote without a file it needed is not answered: it is made again with it.
    if (lacksItsFiles(request, tries) && changesNothing(request)) return void waitThenAnswer(id, request, tries + 1)
    self.postMessage({ id, ok: true, value } satisfies KitEngineResponse, transfer)
    answered(id)
  } catch (thrown) {
    // An engine that lost a part while it opened the document stands in the middle of that.
    if (lostPack(thrown) !== null) trapped(thrown)
    refuse(id, thrown)
  }
  // A part the engine read itself is there for who waits for it.
  packs?.look()
  if (stopped) return
  // The fonts the host lends for what the document now uses, before the next request (E9b).
  await afterRequest(request)
}

/** The request was answered: what comes after it goes on. */
function answered(id: number) {
  asked.delete(id)
  line.over(id)
  turnOver(id)
  tellWaiting()
}

/** Whether a request may not be made yet for a file on its way; after so many times it is, with what there is. */
const lacksItsFiles = (request: KitEngineRequest, tries: number) => tries < FONT_ROUNDS && needsItsFiles(request) && wantedResources().length > 0

/** How many requests wait for files of the package, or for a part of the engine, now. */
let held = 0

/** Answers a request once its files are there; what draws, reads or saves the document goes on meanwhile. */
async function waitThenAnswer(id: number, request: KitEngineRequest, tries: number) {
  const open = doc
  try {
    waits(id, request)
    post({ held: ++held })
    try {
      await allResources('the document was not changed')
    } finally {
      post({ held: --held })
    }
  } catch (error) {
    return refuse(id, error)
  }
  inTurn(id, () => answer(id, request, tries, false, open))
}

/** Answers a request with why it was not done. */
function refuse(id: number, thrown: unknown) {
  if (!asked.has(id)) return
  // A premise plan's step that failed on its own is sent as that step's error and its step.
  const step = thrown instanceof KitPlanStepError ? { step: thrown.step, command: thrown.command } : {}
  const error = thrown instanceof KitPlanStepError ? thrown.failure : thrown
  const reason =
    error instanceof ReadOnlyError || error instanceof KitParamsError || error instanceof KitEngineRefusal || error instanceof KitPasswordError || (step.step !== undefined && error instanceof KitCommandFailure)
      ? error.reason
      : undefined
  const data = error instanceof KitModelError ? error.data : undefined
  const errors = error instanceof KitParamsError ? error.errors : undefined
  self.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error), reason, data, errors, ...step } satisfies KitEngineResponse)
  answered(id)
}
