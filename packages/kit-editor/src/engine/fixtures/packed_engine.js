/**
 * A `ts-worker` engine module for the tests of an engine in packs (Kition Base `tools/engine-packs.mjs`):
 * its first pack opens and draws, `edit` inserts text, and `rare` exports. `state.asked` lists the packs
 * read, in order; `state.come(name)` has one arrive, `state.lose(name)` has it fail.
 */
import { NotesDocument } from './notes_engine.js'

const ready = new Set()
const waiting = new Map()
export const state = {
  asked: [],
  /** What ran before its pack was there: an engine would have stopped to read it. */
  early: [],
  start() {
    ready.clear()
    waiting.clear()
    state.asked = []
    state.early = []
  },
  come(name) {
    ready.add(name)
    waiting.get(name).resolve()
  },
  lose: (name) => waiting.get(name).reject(new Error('HTTP 404')),
}

export const packs = {
  names: ['edit', 'rare'],
  runs: { core: ['edit.copy'], edit: ['text.insert'] },
  ready: (name) => ready.has(name),
  load(name) {
    state.asked.push(name)
    return new Promise((resolve, reject) => waiting.set(name, { resolve, reject }))
  },
}

export default async function prepare() {}

const PACK = { 'edit.copy': null, 'text.insert': 'edit' }

export class PackedDocument extends NotesDocument {
  static open(_name, bytes) {
    return new PackedDocument(new TextDecoder().decode(bytes))
  }

  render() {
    return new Uint8Array(4)
  }

  execute(command, params) {
    const pack = command in PACK ? PACK[command] : 'rare'
    if (pack && !ready.has(pack)) state.early.push(command)
    if (command === 'text.insert') this.title += JSON.parse(params).text
    return JSON.stringify(this.title)
  }
}
