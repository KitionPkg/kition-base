/**
 * A `ts-worker` engine module for the tests of the font drawn until the kit's came (engine contract E9c):
 * the one of `package_resources_engine.js`, which also says which characters it has no font for yet
 * (`interimText()`) and takes them drawn (`addInterimGlyphs`). `drawn` holds what it was given, by path.
 */
import { files, PackagedDocument } from './package_resources_engine.js'

export { files }
export { default } from './package_resources_engine.js'

export const drawn = new Map()

const given = (path) => files.given.some(([name]) => name === path)

export class InterimDocument extends PackagedDocument {
  static open(_name, bytes) {
    return new InterimDocument(new TextDecoder().decode(bytes))
  }

  static addInterimGlyphs(path, weight, glyphs) {
    if (given(path)) return false
    const all = drawn.get(path) ?? ''
    let text = ''
    for (let at = 0; at < glyphs.length; at += 3) text += String.fromCodePoint(glyphs[at])
    drawn.set(path, all + text)
    return text.length > 0
  }

  interimText() {
    const text = [...new Set(this.title + (this.written ?? ''))]
    const of = (path, family, characters) => ({ path, family, weight: 400, italic: false, characters: characters.filter((c) => !(drawn.get(path) ?? '').includes(c)).join('') })
    const han = (c) => /\p{Script=Han}/u.test(c)
    const all = [of('fonts/Latin.ttf', 'Latin', text.filter((c) => !han(c) && c !== ' ')), of('fonts/Song.ttf', 'Song', text.filter(han))]
    return JSON.stringify(all.filter(({ path, characters }) => characters && !given(path)))
  }
}

/**
 * What the host did for `HostedDocument`: whether it listed its families, how many files of the package had come
 * when it lent each font, which of its fonts the document named, and how many it had lent each time the
 * document was laid out.
 */
export const host = { listed: false, lent: [], named: [], laidOutWith: [] }

/** The fonts of the host Chinese text may be set in, the best first. */
const HOST_FONTS = ['Host Song', 'Host Kai']

/**
 * An {@link InterimDocument} whose Chinese text is set in a font of the host's: it names the best one once the
 * host listed its families, and the next when it is asked again before that one came. Only the font of its Latin
 * text is a file of its package, and that of a `#`, which draws nothing. A command needs the `fonts` it names.
 */
export class HostedDocument extends InterimDocument {
  static open(_name, bytes) {
    return new HostedDocument(new TextDecoder().decode(bytes))
  }

  static setFontFamilies() {
    host.listed = true
  }

  static addFonts(_bytes, lengths) {
    host.lent.push(files.given.length)
    return lengths.length
  }

  get width() {
    host.laidOutWith.push(host.lent.length)
    return 1
  }

  set width(_width) {}

  fontFamilies() {
    const isChinese = /\p{Script=Han}/u.test(this.title + (this.written ?? ''))
    if (host.listed && isChinese && !host.lent.length && host.named.length < HOST_FONTS.length) host.named.push(HOST_FONTS[host.named.length])
    return JSON.stringify(host.named.map((fontFamily) => ({ fontFamily })))
  }

  commandFonts(_command, params) {
    return JSON.stringify((JSON.parse(params).fonts ?? []).map((fontFamily) => ({ fontFamily })))
  }

  packageResources() {
    const wants = ['fonts/Latin.ttf', ...((this.title + (this.written ?? '')).includes('#') ? ['fonts/Mono.ttf'] : [])]
    return JSON.stringify(wants.filter((path) => !given(path)))
  }

  interimText() {
    const latin = JSON.parse(super.interimText()).filter(({ path }) => path === 'fonts/Latin.ttf')
    return JSON.stringify(latin.map((one) => ({ ...one, characters: one.characters.replace('#', '') })).filter(({ characters }) => characters))
  }
}
