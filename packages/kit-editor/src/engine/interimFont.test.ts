// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InterimFonts, fontOf, outlinesOf, parseInterimText, simpler, type InterimText } from './interimFont'
import type { KitEngineRequest, KitEngineResponse } from './kitEngine'
import { loadKitModule, type KitModuleManifest } from './kitModule'

/** A picture whose alpha is `ink(x, y)`, 0 to 1, at each pixel. */
function picture(width: number, height: number, ink: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[(y * width + x) * 4 + 3] = Math.round(ink(x, y) * 255)
  return { data, width, height }
}
type Point = [number, number]
/** Twice the area an outline runs around, with a sign for its direction. */
const area = (outline: Point[]) => outline.reduce((sum, [x, y], at) => sum + x * outline[(at + 1) % outline.length][1] - outline[(at + 1) % outline.length][0] * y, 0) / 2

/** The outlines of what the page draws: a font of the system, as shapes (engine contract E9c). */
describe('the outlines of a drawn character', () => {
  it('run around its ink one way and around a hole the other', () => {
    const inside = (x: number, y: number, by: number) => x >= 10 + by && x < 40 - by && y >= 10 + by && y < 30 - by
    const found = outlinesOf(picture(50, 40, (x, y) => (inside(x, y, 0) && !inside(x, y, 5) ? 1 : 0)), 0, 0, 50, 40) as Point[][]
    expect(found).toHaveLength(2)
    const [ink, hole] = found.map(area).sort((a, b) => Math.abs(b) - Math.abs(a))
    expect(Math.abs(ink)).toBeCloseTo(600, -1)
    expect(Math.abs(hole)).toBeCloseTo(200, -1)
    expect(Math.sign(ink)).toBe(-Math.sign(hole))
  })

  it('lie between two pixels where the ink of the edge says', () => {
    // A quarter of the last column is covered: the edge is where half the ink would be.
    const found = outlinesOf(picture(20, 20, (x, y) => (y < 5 || y >= 15 || x < 5 || x > 10 ? 0 : x === 10 ? 0.25 : 1)), 0, 0, 20, 20) as Point[][]
    const right = Math.max(...found[0].map(([x]) => x))
    expect(right).toBeGreaterThan(9.8)
    expect(right).toBeLessThan(10.4)
  })

  it('of two characters beside each other are each their own, also where two corners touch', () => {
    const both = picture(40, 20, (x, y) => (y >= 5 && y < 10 && ((x >= 5 && x < 10) || (x >= 25 && x < 30)) ? 1 : 0))
    expect(outlinesOf(both, 0, 0, 20, 20)).toHaveLength(1)
    expect(outlinesOf(both, 20, 0, 20, 20)).toHaveLength(1)
    const touching = picture(20, 20, (x, y) => ((x >= 5 && x < 10 && y >= 5 && y < 10) || (x >= 10 && x < 15 && y >= 10 && y < 15) ? 1 : 0))
    expect((outlinesOf(touching, 0, 0, 20, 20) as Point[][]).reduce((sum, outline) => sum + Math.abs(area(outline)), 0)).toBeCloseTo(50, -1)
  })

  it('have a corner only where they turn', () => {
    const circle = Array.from({ length: 360 }, (_, at): Point => [50 + 40 * Math.cos((at * Math.PI) / 180), 50 + 40 * Math.sin((at * Math.PI) / 180)])
    const less = simpler(circle, 0.25) as Point[]
    expect(less.length).toBeLessThan(40)
    expect(Math.abs(area(less))).toBeGreaterThan(0.98 * Math.PI * 1600)
    const square: Point[] = [[0, 0], [5, 0], [10, 0], [10, 10], [4, 10], [0, 10], [0, 3]]
    expect((simpler(square, 0.25) as Point[]).length).toBeLessThanOrEqual(5)
  })
})

describe('the font of the system a character is drawn with', () => {
  it('is one of the same kind, the one with the same widths first', () => {
    expect(fontOf({ family: 'Carlito', weight: 700, italic: true })).toMatch(/^italic 700 96px Calibri, .*sans-serif$/)
    expect(fontOf({ family: 'Droid Sans Fallback', weight: 400, italic: false })).toMatch(/^400 96px "PingFang SC", "Microsoft YaHei"/)
    expect(fontOf({ family: 'Some Serif', weight: 400, italic: false })).toBe('400 96px "Some Serif", serif')
    expect(fontOf({ family: 'Quote " Mono', weight: 400, italic: false })).toBe('400 96px "Quote  Mono", monospace')
  })
})

describe('what an engine has no font for yet', () => {
  const text = (characters: string, path = 'fonts/a.ttf'): InterimText => ({ path, family: 'A', weight: 400, italic: false, characters })
  const boxes = (one: InterimText) => Int32Array.from([...one.characters].flatMap((c) => [c.codePointAt(0)!, 1000, 0]))

  it('is read as far as it can be', () => {
    expect(parseInterimText(JSON.stringify([text('A'), { path: 'fonts/b.ttf' }, null, { ...text('B'), weight: 'x' }]))).toEqual([text('A')])
    expect(parseInterimText('no')).toEqual([])
    expect(parseInterimText(undefined)).toEqual([])
  })

  it('is drawn a few hundred characters at a time, each once', () => {
    const many = Array.from({ length: 1000 }, (_, at) => String.fromCodePoint(0x4e00 + at)).join('')
    const given: number[] = []
    const fonts = new InterimFonts((_path, _weight, glyphs) => given.push(glyphs.length / 3) > 0, boxes)
    let rounds = 0
    let left = many
    for (let more = true; more; rounds++) {
      const taken = fonts.give(JSON.stringify([text(left)]))
      expect(taken.added).toBe(true)
      more = taken.more
      left = left.slice(given.at(-1))
    }
    expect(given.reduce((a, b) => a + b, 0)).toBe(1000)
    expect(rounds).toBeGreaterThan(1)
    expect(fonts.give(JSON.stringify([text(many)])), 'an engine that asks again is not answered again').toEqual({ added: false, more: false })
    expect(fonts.standsFor('fonts/a.ttf')).toBe(true)
    expect(fonts.standsFor('fonts/b.ttf')).toBe(false)
  })

  it('is left out when it cannot be drawn', () => {
    const fonts = new InterimFonts(() => true, () => { throw new Error('no canvas') })
    expect(fonts.give(JSON.stringify([text('A')]))).toEqual({ added: false, more: false })
  })
})

describe('a worker with an engine that takes a drawn font', () => {
  const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
  const FILES = { 'fonts/Latin.ttf': new Uint8Array([1]), 'fonts/Song.ttf': new Uint8Array([2]) }
  const LOCK = JSON.stringify({ format: 1, files: Object.entries(FILES).map(([path, bytes]) => ({ path, sha256: sha256(bytes), size: 1, install: 'use', from: '@kition/resource-x@1.0.0' })) })
  const base = pathToFileURL(path.join(import.meta.dirname, 'fixtures') + '/').href
  let posted: Record<string, unknown>[] = []
  /** Has the files come, all together. */
  let arrive = () => {}

  beforeEach(() => {
    posted = []
    const come = new Promise<void>((resolve) => (arrive = resolve))
    vi.stubGlobal('fetch', async (url: string | URL) => {
      if (String(url).endsWith('/resources.lock.json')) return new Response(LOCK)
      await come
      const bytes = Object.values(FILES).find((bytes) => String(url).includes(sha256(bytes)))!
      return new Response(bytes.slice().buffer as ArrayBuffer)
    })
    vi.spyOn(self, 'postMessage').mockImplementation((message: unknown) => void posted.push(message as Record<string, unknown>))
    vi.stubGlobal('window', undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  let next = 1
  function ask(request: KitEngineRequest): Promise<KitEngineResponse> {
    const id = next++
    self.onmessage!.call(self, new MessageEvent('message', { data: { id, request } }))
    return vi.waitFor(() => {
      const answer = posted.find((message) => message.id === id)
      if (!answer) throw new Error(`no answer to ${request.method}`)
      return answer as KitEngineResponse
    }, 5000)
  }
  async function opened(kitId: string, text: string) {
    const manifest: KitModuleManifest = { kitId, base, module: 'interim_engine', documentClass: 'InterimDocument', runtime: 'ts-worker' }
    const { drawWith } = await import('./kitEngine.worker')
    const texts: InterimText[] = []
    drawWith((one) => {
      texts.push(one)
      return Int32Array.from([...one.characters].flatMap((c) => [c.codePointAt(0)!, 1000, 0]))
    })
    const { files, drawn } = (await loadKitModule(manifest)) as unknown as { files: { given: unknown[]; came: number[]; laidOutWith: number[] }; drawn: Map<string, string> }
    Object.assign(files, { given: [], laidOutWith: [], came: [] })
    drawn.clear()
    const started = Date.now()
    const answer = await ask({ method: 'open', manifest, name: 'a.notes', bytes: new TextEncoder().encode(text).buffer as ArrayBuffer, lent: null, resources: 'https://host.example/resources/' })
    expect(answer.ok).toBe(true)
    return { files, drawn, texts, took: Date.now() - started }
  }
  const told = () => posted.filter((message) => message.resourcesCame === true).length

  it('opens with the text drawn meanwhile instead of waiting for the files, and tells the page when they came', async () => {
    const { files, drawn, took } = await opened('kit.interimOpen', '\u4e09A')
    expect(took, 'a moment for files that are in the cache, not three seconds').toBeLessThan(1500)
    expect(Object.fromEntries(drawn)).toEqual({ 'fonts/Latin.ttf': 'A', 'fonts/Song.ttf': '\u4e09' })
    expect(files.came, 'the engine lays its text out again with it, before it is first shown').toEqual([0])
    expect(told()).toBe(0)
    arrive()
    await vi.waitFor(() => expect(files.given).toEqual([['fonts/Latin.ttf', 1], ['fonts/Song.ttf', 2]]))
    await vi.waitFor(() => expect(told(), 'the page draws again with the real ones').toBeGreaterThan(0))
  })

  it('draws nothing when the files are in at once', async () => {
    arrive()
    const { drawn, texts } = await opened('kit.interimCached', '\u4e09A')
    expect([drawn.size, texts.length]).toEqual([0, 0])
  })

  it('draws what is typed while they are on their way, and the page draws again', async () => {
    const { drawn } = await opened('kit.interimTyped', 'A')
    const before = told()
    expect((await ask({ method: 'execute', command: 'text.insert', params: { text: '\u4e8c' } })).ok).toBe(true)
    await vi.waitFor(() => expect(drawn.get('fonts/Song.ttf')).toBe('\u4e8c'))
    await vi.waitFor(() => expect(told()).toBeGreaterThan(before))
    arrive()
  })

  it('holds no request back once the moment for them is over: a page asks dozens of things after one edit', async () => {
    await opened('kit.interimQuick', '\u4e09A')
    await new Promise((resolve) => setTimeout(resolve, 250))
    const timers = vi.spyOn(globalThis, 'setTimeout')
    for (let at = 0; at < 5; at++) await ask({ method: 'info' })
    // A browser makes a timer of no time take some milliseconds.
    expect(timers.mock.calls.filter(([, ms]) => ms === 0)).toEqual([])
    arrive()
  })

  it('has a file that is written, and an agent, wait for the real ones', async () => {
    const { files } = await opened('kit.interimWrites', '\u4e09')
    const written = ask({ method: 'execute', command: 'file.export', params: { text: '' } })
    await ask({ method: 'info' })
    expect(files.given).toEqual([])
    arrive()
    expect((await written).ok).toBe(true)
    expect(files.given).toHaveLength(2)
  })
})
