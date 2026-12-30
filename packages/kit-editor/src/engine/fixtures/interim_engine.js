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
