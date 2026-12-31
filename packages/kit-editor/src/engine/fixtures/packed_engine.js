/**
 * A `ts-worker` engine module for the tests of an engine in packs (Kition Base `tools/engine-packs.mjs`):
 * its first pack opens and draws, `edit` writes and saves, and `rare` puts charts in. `state.asked` lists
 * the packs read, in order; `state.come(name)` has one arrive, `state.lose(name)` has it fail.
 */
import { NotesDocument } from './notes_engine.js'

const ready = new Set()
const waiting = new Map()
export const state = {
  asked: [],
  /** What ran before its pack was there: an engine would have stopped to read it. */
  early: [],
  /** What the document was asked, in order. */
  did: [],
  /** What opening a document does instead, once. */
  opening: null,
  /** What a member does before its own work, by its name: throws, say. */
  first: {},
  /** Where the pointer only came, in order. */
  moves: [],
  /** What the engine asks of the page with its next answer. */
  requests: [],
  /** Whether something is selected, and where: commands that look for a text go there when it is `find`. */
  selected: false,
  place: 0,
  find: '',
  start() {
    ready.clear()
    waiting.clear()
    state.asked = []
    state.early = []
    state.did = []
    state.opening = null
    state.first = {}
    state.moves = []
    state.requests = []
    state.selected = false
    state.place = 0
    state.find = ''
  },
  /** The engine reads a pack itself, at once, as for a function that was called before it came. */
  readNow: (name) => void ready.add(name),
  come(name) {
    ready.add(name)
    waiting.get(name).resolve()
  },
  lose: (name, gone = false) => waiting.get(name).reject(Object.assign(new Error(gone ? 'HTTP 404' : 'HTTP 503'), gone ? { gone } : {})),
}

export const packs = {
  names: ['edit', 'rare'],
  runs: {
    core: ['edit.copy', 'view.web', 'edit.find', 'select.text', 'version', 'check', 'exportLive', 'receiveLive', 'editorState', 'restoreEditorState', 'caret.right', 'toolState'],
    edit: ['text.insert', 'comment.add', 'typeKeys', 'tools', 'scopes', 'save', 'snapshot', 'blobs', 'blobsSince', 'startLive', 'acceptLive', 'pointer', 'toolKey', 'toolPreedit'],
  },
  reads: ['agentScopes', 'scopes', 'tools', 'chart.list'],
  ready: (name) => ready.has(name),
  load(name) {
    if (ready.has(name)) return Promise.resolve()
    state.asked.push(name)
    return new Promise((resolve, reject) => waiting.set(name, { resolve, reject }))
  },
}

export default async function prepare() {}

const COMMANDS = ['text.insert', 'chart.insert', 'table.insert', 'comment.add', 'edit.undo', 'chart.list', 'view.web'].map((id) => ({ id, title: id, menu: ['Edit'], mutates: !['chart.list', 'view.web'].includes(id), enabled: true }))
const PACK = new Map([...packs.runs.core.map((name) => [name, null]), ...packs.runs.edit.map((name) => [name, 'edit'])])

export class PackedDocument extends NotesDocument {
  static open(_name, bytes) {
    const opening = state.opening
    state.opening = null
    opening?.()
    return new PackedDocument(new TextDecoder().decode(bytes))
  }

  static openWithKdmState(name, bytes) {
    return PackedDocument.open(name, bytes)
  }

  /** The document does something of a pack, which must be there. */
  does(what, text = '') {
    const pack = PACK.has(what.replace(' ended', '')) ? PACK.get(what.replace(' ended', '')) : 'rare'
    if (pack && !ready.has(pack)) state.early.push(what)
    state.did.push(what)
    state.first[what]?.()
    if (!text) return
    this.title += text
    this.revision += 1n
    this.dirty = true
  }

  commands() {
    state.first.commands?.()
    return JSON.stringify(COMMANDS)
  }

  get dirty() {
    state.first.dirty?.()
    return this.changed
  }

  set dirty(changed) {
    this.changed = changed
  }

  /** What is kept of it moves with every change. */
  version() {
    return new Uint8Array(16).fill(1, 15).fill(Number(this.revision), 15)
  }

  scopes() {
    this.does('scopes')
    return '[]'
  }

  check() {
    this.does('check')
    return '[]'
  }

  agentCheck() {
    this.does('agentCheck')
    return '[]'
  }

  modelReply(value) {
    this.does('modelReply')
    return value
  }

  blobsSince() {
    this.does('blobsSince')
    return new Uint8Array()
  }

  editorState() {
    return '{}'
  }

  restoreEditorState() {
    this.does('restoreEditorState')
  }

  setContext() {}

  execute(command, params) {
    if (command === 'engine.trap') throw new WebAssembly.RuntimeError('unreachable')
    if (command === 'edit.find' || command === 'select.text') {
      this.does(command)
      if (JSON.parse(params).text === state.find) state.place++
      return 'null'
    }
    this.does(command, JSON.parse(params).text)
    // The pages are laid out anew.
    if (command === 'edit.undo' || command === 'view.web') state.place++
    return JSON.stringify(this.title)
  }

  typeKeys(text) {
    this.does('typeKeys', text)
    return this.title
  }

  tools() {
    this.does('tools')
    return '[]'
  }

  /** Selected text far on the left, then text, an object on the right: the cursor is that of the pointer's last place, whatever place is asked for. */
  toolState() {
    const cursor = this.at < 0 ? 'default' : this.at < 100 ? 'text' : 'move'
    return JSON.stringify({ requests: state.requests.splice(0), overlays: [{ kind: state.selected ? 'highlight' : 'line', at: state.place }], cursor, busy: false, wantsText: true })
  }

  pointer(event) {
    const { action, x, clicks = 1 } = JSON.parse(event)
    this.at = x
    if (action === 'move') state.moves.push(x)
    if (action !== 'move') this.does(x < 100 && clicks === 1 ? 'pointer' : 'pointer on an object')
    else if (!ready.has('edit')) state.early.push('pointer')
    return this.toolState()
  }

  toolKey() {
    this.does('toolKey')
    return this.toolState()
  }

  toolPreedit(text) {
    this.does(text ? 'toolPreedit' : 'toolPreedit ended')
    return this.toolState()
  }

  save() {
    this.does('save')
    return super.save()
  }

  importChanges() {
    this.does('importChanges')
    return 'null'
  }

  startLive() {
    this.does('startLive')
  }

  exportLive() {
    this.does('exportLive')
    return new TextEncoder().encode(this.title)
  }

  receiveLive() {
    this.does('receiveLive')
    return 'null'
  }

  acceptLive() {
    this.does('acceptLive')
  }
}
