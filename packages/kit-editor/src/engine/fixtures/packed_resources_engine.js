/**
 * The engine that asks for files of its package (`package_resources_engine.js`), in packs: its first one opens
 * and draws, `edit` writes. `state.come()` has `edit` arrive; `state.first` is run once before the commands are told.
 */
import { PackagedDocument as Whole } from './package_resources_engine.js'

export { files } from './package_resources_engine.js'
export default async function prepare() {}

let ready = false
let came = () => {}
export const state = {
  first: null,
  start() {
    ready = false
    state.first = null
  },
  come() {
    ready = true
    came()
  },
}

export const packs = {
  names: ['edit'],
  runs: { core: ['version'], edit: ['file.place', 'text.insert', 'typeKeys', 'save'] },
  ready: () => ready,
  load: () => new Promise((resolve) => (came = resolve)),
}

export class PackagedDocument extends Whole {
  static open(name, bytes) {
    return Object.setPrototypeOf(Whole.open(name, bytes), PackagedDocument.prototype)
  }

  commands() {
    const { first } = state
    state.first = null
    first?.()
    return JSON.stringify(['file.place', 'text.insert'].map((id) => ({ id, title: id, menu: ['Edit'], mutates: true, enabled: true })))
  }

  typeKeys(text) {
    this.title += text
  }
}
