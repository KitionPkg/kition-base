/**
 * The font text is drawn with until the kit's own came (engine contract E9c): the page has the fonts of
 * its system, which an engine never sees. The engine says which characters it has no font for yet
 * (`interimText()`); they are drawn here with the nearest font of the system on a canvas, their outlines
 * are followed, and the engine gets those (`addInterimGlyphs`), so text is there as soon as the engine is
 * and nothing in the engine draws it another way. The engine gives them the widths of its own font, and
 * draws again when that is there. What is written out, saved or read by an agent waits for the real font as before.
 */

/** The characters of one font still to come that the document needs. */
export type InterimText = { path: string; family: string; weight: number; italic: boolean; characters: string }

/**
 * Gives the engine what was drawn for the file at `path`: for each glyph its character, its advance, how
 * many outlines, and for each of those how many corners and their x and y, in 2048ths of an em from the
 * baseline up (`kition_fontbook::interim`). Answers whether it took any.
 */
export type AddInterimGlyphs = (path: string, weight: number, glyphs: Int32Array) => boolean

/** Draws the characters of `text`: what `addInterimGlyphs` takes. */
export type DrawInterim = (text: InterimText) => Int32Array

/** The size characters are drawn in, in pixels: text on a page is smaller, and a heading not much larger. */
const EM = 96
/** The em of the outlines, and how many of those units a pixel is. */
const UNITS = 2048 / EM
/** The room a character gets on the canvas, and where in it its origin is. */
const CELL = EM * 1.5
const LEFT = EM / 4
const BASELINE = EM * 1.125
const COLUMNS = 10
const ROWS = 5
/** How far a corner may be left out of an outline, in pixels: nothing a person sees. */
const TOLERANCE = 0.25
/** How many characters are drawn at once: some tens of milliseconds. */
const AT_ONCE = 400

/**
 * What a system may have in place of a font of the kit's: for a stand-in of a well-known font that font, whose
 * widths it has; else the usual one of its kind.
 */
const SYSTEM_FONTS: Readonly<Record<string, string>> = {
  Carlito: 'Calibri, "Helvetica Neue", Arial, sans-serif',
  Caladea: 'Cambria, Georgia, "Times New Roman", serif',
  Arimo: 'Arial, Helvetica, "Liberation Sans", sans-serif',
  Tinos: '"Times New Roman", Times, "Liberation Serif", serif',
  Cousine: '"Courier New", Courier, "Liberation Mono", monospace',
  Inter: 'system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif',
  'JetBrains Mono': 'ui-monospace, Menlo, Consolas, "Liberation Mono", monospace',
  Lora: 'Georgia, "Times New Roman", serif',
  'Droid Sans Fallback': '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", "WenQuanYi Micro Hei", "Hiragino Sans GB", sans-serif',
  'Screen Sans SC': '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", sans-serif',
  'Smiley Sans': '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", sans-serif',
  'Ma Shan Zheng': '"Kaiti SC", KaiTi, STKaiti, "AR PL UKai CN", serif',
  'BIZ UDPGothic': '"Hiragino Sans", "Yu Gothic", Meiryo, "Noto Sans CJK JP", sans-serif',
  'BIZ UDMincho': '"Hiragino Mincho ProN", "Yu Mincho", "MS Mincho", "Noto Serif CJK JP", serif',
  'Shippori Mincho': '"Hiragino Mincho ProN", "Yu Mincho", "MS Mincho", "Noto Serif CJK JP", serif',
  NanumGothic: '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", sans-serif',
  'Nanum Gothic': '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", sans-serif',
}

/** The canvas font for a font of the kit's. */
export function fontOf({ family, weight, italic }: Pick<InterimText, 'family' | 'weight' | 'italic'>): string {
  const kind = /mono|code/i.test(family) ? 'monospace' : /serif|mincho|song/i.test(family) && !/sans/i.test(family) ? 'serif' : 'sans-serif'
  const families = SYSTEM_FONTS[family] ?? `"${family.replace(/["\\]/g, '')}", ${kind}`
  return `${italic ? 'italic ' : ''}${weight} ${EM}px ${families}`
}

/** What an engine says it has no font for yet (`interimText()` as JSON), checked. */
export function parseInterimText(json: unknown): InterimText[] {
  let list: unknown
  try {
    list = typeof json === 'string' ? JSON.parse(json) : null
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return (list as (Partial<InterimText> | null)[]).filter(
    (text): text is InterimText => typeof text?.path === 'string' && typeof text.family === 'string' && Number.isInteger(text.weight) && typeof text.italic === 'boolean' && typeof text.characters === 'string',
  )
}

/** The alpha at which a pixel counts as ink. */
const INK = 127.5

/**
 * The outlines of the ink in one part of a picture, in its pixels: each the corners `[x, y]` around ink with it
 * on the right, so the other way around a hole. An edge lies between two pixels where their alpha says.
 */
export function outlinesOf(picture: { data: Uint8ClampedArray; width: number }, left: number, top: number, width: number, height: number): number[][][] {
  const { data, width: stride } = picture
  // The part's alpha with a row and a column of none on each side, so that every outline closes.
  const across = width + 2
  const alpha = new Uint8Array(across * (height + 2))
  for (let y = 0; y < height; y++) {
    let from = ((top + y) * stride + left) * 4 + 3
    let to = (y + 1) * across + 1
    for (const end = to + width; to < end; to++, from += 4) alpha[to] = data[from]
  }
  // Between four pixels, an outline goes from one side to another. A side is named by the pixel left of
  // it or above it: twice its place for the one to the right, and one more for the one below.
  const next = new Int32Array(alpha.length * 2).fill(-1)
  const starts: number[] = []
  for (let y = 0; y <= height; y++) {
    let above = alpha[y * across] > INK ? 1 : 0
    let below = alpha[(y + 1) * across] > INK ? 1 : 0
    for (let place = y * across, end = place + width; place <= end; place++) {
      const aboveNext = alpha[place + 1] > INK ? 1 : 0
      const belowNext = alpha[place + across + 1] > INK ? 1 : 0
      const corners = (above << 3) | (aboveNext << 2) | (belowNext << 1) | below
      above = aboveNext
      below = belowNext
      if (corners === 0 || corners === 15) continue
      const topSide = place * 2
      const leftSide = topSide + 1
      const bottomSide = topSide + across * 2
      const rightSide = topSide + 3
      starts.push(topSide, leftSide, bottomSide, rightSide)
      switch (corners) {
        case 8: next[topSide] = leftSide; break
        case 4: next[rightSide] = topSide; break
        case 2: next[bottomSide] = rightSide; break
        case 1: next[leftSide] = bottomSide; break
        case 7: next[leftSide] = topSide; break
        case 11: next[topSide] = rightSide; break
        case 13: next[rightSide] = bottomSide; break
        case 14: next[bottomSide] = leftSide; break
        case 12: next[rightSide] = leftSide; break
        case 3: next[leftSide] = rightSide; break
        case 6: next[bottomSide] = topSide; break
        case 9: next[topSide] = bottomSide; break
        case 10: next[topSide] = leftSide; next[bottomSide] = rightSide; break
        case 5: next[rightSide] = topSide; next[leftSide] = bottomSide; break
      }
    }
  }
  const corner = (side: number): number[] => {
    const place = side >> 1
    const x = (place % across) - 0.5
    const y = Math.floor(place / across) - 0.5
    const here = alpha[place]
    const share = (there: number) => (INK - here) / (there - here)
    return side & 1 ? [x, y + share(alpha[place + across])] : [x + share(alpha[place + 1]), y]
  }
  const outlines: number[][][] = []
  for (const start of starts) {
    if (next[start] < 0) continue
    const outline: number[][] = []
    for (let side = start; next[side] >= 0; ) {
      outline.push(corner(side))
      const after = next[side]
      next[side] = -1
      side = after
    }
    if (outline.length > 2) outlines.push(outline)
  }
  return outlines
}

/** A closed outline without the corners that lie within `tolerance` of a line between two others. */
export function simpler(outline: number[][], tolerance: number): number[][] {
  let far = 0
  let most = 0
  outline.forEach(([x, y], at) => {
    const away = (x - outline[0][0]) ** 2 + (y - outline[0][1]) ** 2
    if (away > most) [far, most] = [at, away]
  })
  const keep = new Uint8Array(outline.length + 1)
  keep[0] = keep[far] = 1
  // The outline is closed: its last stretch ends where it began.
  const point = (at: number) => outline[at % outline.length]
  const stretches: [number, number][] = [[0, far], [far, outline.length]]
  for (let stretch = stretches.pop(); stretch; stretch = stretches.pop()) {
    const [from, to] = stretch
    const [ax, ay] = point(from)
    const [bx, by] = point(to)
    const length = Math.hypot(bx - ax, by - ay)
    let furthest = 0
    let split = -1
    for (let at = from + 1; at < to; at++) {
      const [x, y] = point(at)
      const away = length ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length : Math.hypot(x - ax, y - ay)
      if (away > furthest) [furthest, split] = [away, at]
    }
    if (furthest > tolerance) {
      keep[split] = 1
      stretches.push([from, split], [split, to])
    }
  }
  return outline.filter((_, at) => keep[at])
}

let canvas: OffscreenCanvasRenderingContext2D | null = null

/** Draws the characters of `text` with the nearest font of the system and follows their outlines. */
export const drawInterim: DrawInterim = (text) => {
  // Read after each drawing, so it is kept where that is quick.
  canvas ??= new OffscreenCanvas(CELL * COLUMNS, CELL * ROWS).getContext('2d', { willReadFrequently: true })
  const on = canvas
  if (!on) throw new Error('this browser draws no text here')
  on.font = fontOf(text)
  on.textBaseline = 'alphabetic'
  on.fillStyle = '#000'
  const out: number[] = []
  // What the system draws for a character it has no font for, which is worse than nothing.
  let nothing: string | null = null
  const all = ['\u{10FFFF}', ...text.characters]
  for (let first = 0; first < all.length; first += COLUMNS * ROWS) {
    const some = all.slice(first, first + COLUMNS * ROWS)
    on.clearRect(0, 0, CELL * COLUMNS, CELL * ROWS)
    const measured = some.map((character, at) => {
      const box = on.measureText(character)
      const fits = box.actualBoundingBoxLeft < LEFT - 1 && box.actualBoundingBoxRight < CELL - LEFT - 1 && box.actualBoundingBoxAscent < BASELINE - 1 && box.actualBoundingBoxDescent < CELL - BASELINE - 1
      if (fits) on.fillText(character, (at % COLUMNS) * CELL + LEFT, Math.floor(at / COLUMNS) * CELL + BASELINE)
      // The part of its room with ink in it, and a pixel around.
      const [x, y] = [Math.floor(LEFT - box.actualBoundingBoxLeft) - 1, Math.floor(BASELINE - box.actualBoundingBoxAscent) - 1]
      const [right, bottom] = [Math.ceil(LEFT + box.actualBoundingBoxRight) + 1, Math.ceil(BASELINE + box.actualBoundingBoxDescent) + 1]
      return { advance: box.width, fits: fits && right > x && bottom > y, x, y, width: right - x, height: bottom - y }
    })
    const picture = on.getImageData(0, 0, CELL * COLUMNS, CELL * Math.ceil(some.length / COLUMNS))
    some.forEach((character, at) => {
      const { advance, fits, x: left, y: top, width, height } = measured[at]
      const outlines = fits ? outlinesOf(picture, (at % COLUMNS) * CELL + left, Math.floor(at / COLUMNS) * CELL + top, width, height).map((outline) => simpler(outline, TOLERANCE)) : []
      const glyph = [Math.round(advance * UNITS), outlines.length]
      for (const outline of outlines) {
        glyph.push(outline.length)
        for (const [x, y] of outline) glyph.push(Math.round((left + x - LEFT) * UNITS), Math.round((BASELINE - top - y) * UNITS))
      }
      if (nothing === null) {
        nothing = glyph.join()
        return
      }
      const drawn = outlines.length && glyph.join() === nothing ? [glyph[0], 0] : glyph
      out.push(character.codePointAt(0)!)
      for (const number of drawn) out.push(number)
    })
  }
  return Int32Array.from(out)
}

/** The fonts drawn for one engine, for as long as its worker runs. */
export class InterimFonts {
  /** The characters given, by the file and the weight they stand for: an engine that asks again would ask for ever. */
  private readonly given = new Map<string, Set<string>>()
  private readonly paths = new Set<string>()

  constructor(
    private readonly add: AddInterimGlyphs,
    private readonly draw: DrawInterim,
  ) {}

  /** Whether text in the font at `path` is drawn meanwhile. */
  standsFor(path: string): boolean {
    return this.paths.has(path)
  }

  /**
   * Draws what the engine has no font for (`interimText()`), a few hundred characters at most, and gives it to
   * the engine. Answers whether the engine took any, and whether there is `more` to draw.
   */
  give(json: unknown): { added: boolean; more: boolean } {
    let left = AT_ONCE
    let added = false
    let more = false
    for (const text of parseInterimText(json)) {
      const key = `${text.weight} ${text.path}`
      let given = this.given.get(key)
      if (!given) this.given.set(key, (given = new Set()))
      const wanted = [...text.characters].filter((character) => !given.has(character))
      const now = wanted.slice(0, left)
      more ||= now.length < wanted.length
      if (!now.length) continue
      left -= now.length
      for (const character of now) given.add(character)
      try {
        if (!this.add(text.path, text.weight, this.draw({ ...text, characters: now.join('') }))) continue
      } catch {
        // It stays as it is without: its room, and the text once the font is there.
        continue
      }
      this.paths.add(text.path)
      added = true
    }
    return { added, more: more && added }
  }
}
