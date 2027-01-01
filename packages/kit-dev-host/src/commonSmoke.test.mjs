import { describe, expect, it, vi } from 'vitest'
import { checkCommonEditor, fileMenuOutOfOrder } from './commonSmoke.mjs'

describe('fileMenuOutOfOrder (CM-S1)', () => {
  it('passes the shared rows in their order, with the kit rows anywhere between', () => {
    expect(fileMenuOutOfOrder(['Save a Copy…', 'Import…', 'Export…', 'Print…', 'Render Queue', 'Properties…'])).toBeNull()
    expect(fileMenuOutOfOrder(['导出…', '打印…', '属性…'])).toBeNull()
    // Export ▸ (the formats' submenu), and the host's rows (Share…, Delete) anywhere.
    expect(fileMenuOutOfOrder(['New', 'Open…', 'Save a Copy…', 'Place…', 'Export', 'Print…', 'Share…', 'Delete', 'Properties…'])).toBeNull()
  })

  it('names the first pair out of order', () => {
    expect(fileMenuOutOfOrder(['Export…', 'Save a Copy…', 'Properties…'])).toEqual(['Export…', 'Save a Copy…'])
    expect(fileMenuOutOfOrder(['Properties…', 'Print…'])).toEqual(['Properties…', 'Print…'])
    expect(fileMenuOutOfOrder(['Import…', 'Save a Copy…'])).toEqual(['Import…', 'Save a Copy…'])
    expect(fileMenuOutOfOrder(['打印…', '导出'])).toEqual(['打印…', '导出'])
  })
})

/** A frame that has only the given selectors, each with a count, and records the keys pressed. */
function fakeFrame(counts) {
  const pressed = []
  const clicked = []
  let typed
  let open = true
  const host = { exportNames: [] }
  const hostPage = { evaluate: (fn, arg) => {
    vi.stubGlobal('window', { devHost: host })
    try { return fn(arg) } finally { vi.unstubAllGlobals() }
  } }
  const locator = (selector) => ({
    first: () => locator(selector),
    count: async () => counts[selector] ?? 0,
    waitFor: async ({ state }) => {
      if (state === 'visible' && !counts[selector]) throw new Error(`${selector} does not show`)
    },
    focus: async () => undefined,
    getAttribute: async (name) => (name === 'aria-haspopup' ? (counts.exportSubmenu ? 'menu' : null) : (counts.ceded ?? null)),
    hover: async () => undefined,
    press: async (keys) => void pressed.push(keys),
    isVisible: async () => selector.endsWith('-file-name"]') ? counts.nameField !== false : open,
    fill: async value => { typed = value },
    click: async () => {
      clicked.push(selector)
      if (selector.endsWith('-dialog-export"]')) {
        host.exportNames.push(counts.received ?? typed + '.png')
        open = false
      }
    },
    locator: (inner) => locator(`${selector} ${inner}`),
    evaluate: async () => selector.endsWith('-file-name"]') ? '.png' : true,
    evaluateAll: async () => [],
    inputValue: async () => '100%',
  })
  return { pressed, clicked, frame: { page: () => hostPage, evaluate: vi.fn(async () => false), locator } }
}

const FILE_MENU = '.kui-frame-top [data-kit-ui-id="menu:File"]'
const FILE_EXPORT = '.kui-popover [data-testid$="-file-export-menu"], .kui-popover [data-kit-ui-id="command:file.export"]'
const FORMATS = '[data-testid$="-export-dialog"] [data-testid$="-export-dialog-format"] button, [data-testid$="-export-dialog-format"] option'

describe('checkCommonEditor', () => {
  it('reports each step from what the frame draws, with the platform modifier', async () => {
    const { frame, pressed } = fakeFrame({
      '.kui-app': 1,
      '.kui-app .kui-status-bar': 1,
      [FILE_MENU]: 1,
      [FILE_EXPORT]: 1,
      '[data-testid$="-export-dialog"]': 1,
      [FORMATS]: 2,
      '[data-testid$="-palette"]': 1,
    })
    const results = await checkCommonEditor(frame, { exports: 2 })
    expect(results.map((result) => [result.step, result.ok])).toEqual([
      ['status-bar', true],
      ['export-menu', true],
      ['export-key', true],
      ['export-dialog', true],
      ['export-buttons', true],
      ['file-menu', true],
      ['palette-key', true],
    ])
    // Escape closes the File menu after each look.
    expect(pressed).toEqual(['Escape', 'Control+Shift+KeyE', 'Escape', 'Control+Shift+KeyP', 'Escape'])
  })

  it('does not press a key the kit command holds (CM-T4)', async () => {
    const { frame, pressed, clicked } = fakeFrame({ ceded: 'Cmd+Shift+P Cmd+Shift+E', '.kui-app': 1, '.kui-app .kui-status-bar': 1, [FILE_MENU]: 1, [FILE_EXPORT]: 1, '[data-testid$="-export-dialog"]': 1, [FORMATS]: 1 })
    const results = await checkCommonEditor(frame, { exports: 1 })
    expect(results.find((result) => result.step === 'palette-key')).toEqual({ step: 'palette-key', ok: true, detail: "CM-S8: Cmd+Shift+P is the kit's own command's (CM-T4)" })
    expect(results.find((result) => result.step === 'export-key')?.ok).toBe(true)
    expect(results.find((result) => result.step === 'export-dialog')?.ok).toBe(true)
    // No shared key pressed, only Escape closing the File menu; the dialog opened from File ▸ Export….
    expect(pressed).toEqual(['Escape', 'Escape'])
    expect(clicked).toContain(FILE_EXPORT)
  })

  it('opens the dialog from File ▸ Export ▸ More Export Options… when Export lists the formats and the key is ceded', async () => {
    const { frame, clicked } = fakeFrame({ ceded: 'Cmd+Shift+E', exportSubmenu: true, '.kui-app': 1, '.kui-app .kui-status-bar': 1, [FILE_MENU]: 1, [FILE_EXPORT]: 1, '[data-testid$="-export-dialog"]': 1, [FORMATS]: 2, '[data-testid$="-palette"]': 1 })
    const results = await checkCommonEditor(frame, { exports: 2 })
    expect(results.filter((result) => !result.ok)).toEqual([])
    expect(clicked).toContain('.kui-popover [data-testid$="-file-export-more"]')
    expect(clicked).not.toContain(FILE_EXPORT)
  })

  it('fails export-menu when File has no Export for a kit with exports, or the top bar has an export button', async () => {
    const missing = fakeFrame({ '.kui-app': 1, '.kui-app .kui-status-bar': 1, [FILE_MENU]: 1, '[data-testid$="-palette"]': 1 })
    expect((await checkCommonEditor(missing.frame, { exports: 1 })).find((result) => result.step === 'export-menu')?.ok).toBe(false)
    const topBar = fakeFrame({ '.kui-app': 1, '.kui-app .kui-status-bar': 1, [FILE_MENU]: 1, [FILE_EXPORT]: 1, '.kui-ribbon-end [data-kit-ui-id="command:file.export"]': 1, '[data-testid$="-export-dialog"]': 1, [FORMATS]: 1, '[data-testid$="-palette"]': 1 })
    expect((await checkCommonEditor(topBar.frame, { exports: 1 })).find((result) => result.step === 'export-menu')?.ok).toBe(false)
  })

  it('fails a step the frame does not meet', async () => {
    const { frame } = fakeFrame({ '.kui-app': 1, [FILE_MENU]: 1, [FILE_EXPORT]: 1 })
    const results = await checkCommonEditor(frame, {})
    expect(results.filter((result) => !result.ok).map((result) => result.step)).toEqual(['status-bar', 'export-menu', 'palette-key'])
  })
})

describe('the common export file name check', () => {
  it.each([{ nameField: false }, { received: 'Wrong.png' }, { received: 'Common export.pdf' }])('fails when the field or the host name is wrong', async extra => {
    const { frame } = fakeFrame({ '.kui-app': 1, '[data-testid$="-export-dialog"]': 1,
      '[data-testid$="-export-dialog"] [data-testid$="-export-dialog-format"] button, [data-testid$="-export-dialog-format"] option': 1, ...extra })
    const results = await checkCommonEditor(frame, { exports: 1 })
    expect(results.find(item => item.step === 'export-dialog')?.ok).toBe(false)
  })
})

/** A frame of a kit whose menus follow lists; each option spoils one thing a step looks at. */
function layoutFrame({ capabilities = ['ai', 'ui-layout'], ids = {}, ignoresOrder = false, drawsHidden = false, missing = [], context = [] } = {}) {
  const insert = ids.insert ?? 'menu:Insert'
  const defaults = ['command:table', '---', 'command:image']
  const own = { modes: { default: 'menus' }, personal: {} }
  const sent = []
  let ui = own
  const hidden = (id) => !drawsHidden && (ui.hide ?? []).includes(id)
  const shown = (place, list) => (ignoresOrder ? list : (ui.layout?.[place] ?? list).flatMap((id) => (id === '*' ? list.filter((item) => !ui.layout[place].includes(item)) : [id]))).filter((id) => !hidden(id))
  const devHost = {
    uiConfig: () => own,
    connection: () => ({
      capabilities,
      configure: (next) => void sent.push((ui = next)),
      places: async () => ({
        modes: ['menus'],
        places: [
          { id: 'menu:File', arrangeable: false, defaults: ['command:a', 'command:b'], shown: ['command:a', 'command:b'] },
          { id: insert, arrangeable: true, defaults, shown: shown(insert, defaults) },
          { id: 'popup:context', arrangeable: true, defaults: context, shown: shown('popup:context', context) },
          { id: 'quick', arrangeable: true, defaults: [], shown: shown('quick', []) },
        ].filter((place) => !missing.includes(place.id)),
      }),
    }),
  }
  const page = { evaluate: async (fn, arg) => {
    vi.stubGlobal('window', { devHost })
    try { return await fn(arg) } finally { vi.unstubAllGlobals() }
  } }
  const clicked = []
  const inBar = (selector) => shown('quick', []).some((id) => selector === `.kui-quick-bar [data-kit-ui-id="${id}"]`)
  const locator = (selector) => ({
    first: () => locator(selector),
    count: async () => (selector.startsWith('.kui-quick-bar') ? Number(inBar(selector)) : 0),
    waitFor: async ({ state }) => {
      if (state === 'visible' && !inBar(selector)) throw new Error('not shown')
    },
    focus: async () => undefined,
    press: async () => undefined,
    getAttribute: async () => null,
    click: async () => void clicked.push(selector),
    evaluateAll: async () => shown(insert, defaults).filter((id) => id !== '---').slice(0, 2),
  })
  return { sent, clicked, own, frame: { page: () => page, evaluate: async () => false, locator } }
}

describe('menus that follow lists (UI-C20)', () => {
  const steps = async (options) => {
    const made = layoutFrame(options)
    const results = await checkCommonEditor(made.frame, {})
    return { ...made, by: Object.fromEntries(results.map((result) => [result.step, result])) }
  }

  it('arranges a menu and the quick access bar, hides, and gives the configuration back', async () => {
    const { by, sent, own, clicked } = await steps()
    expect([by.places.ok, by.layout.ok, by['quick-access'].ok, by['layout-hidden'].ok]).toEqual([true, true, true, true])
    expect(sent[1]).toMatchObject({ modes: { default: 'menus' }, layout: { 'menu:Insert': ['command:image', 'host:common-check', '---', '*'], quick: ['command:image'] } })
    expect(sent.at(-1)).toBe(own)
    expect(clicked).toContain('.kui-frame-top [data-kit-ui-id="menu:Insert"]')
  })

  it('arranges the context menu of an editor whose tabs are ribbons, by what the editor answers', async () => {
    const ribbon = { missing: ['menu:Insert'], context: ['command:copy', '---', 'command:paste'] }
    const { by, sent, own, clicked } = await steps(ribbon)
    expect([by.places.ok, by.layout.ok, by['quick-access'].ok, by['layout-hidden'].ok]).toEqual([true, true, true, true])
    expect(sent[1]).toMatchObject({ layout: { 'popup:context': ['command:paste', 'host:common-check', '---', '*'], quick: ['command:paste'] } })
    expect(sent.at(-1)).toBe(own)
    expect(clicked.filter((selector) => selector.includes('.kui-frame-top [data-kit-ui-id='))).toEqual([])
    const ignored = await steps({ ...ribbon, ignoresOrder: true })
    expect([ignored.by.layout.ok, ignored.by['quick-access'].ok]).toEqual([false, false])
    expect((await steps({ ...ribbon, drawsHidden: true })).by['layout-hidden']).toMatchObject({ ok: false, detail: expect.stringContaining('popup:context, quick') })
    // One command has no order to follow.
    expect((await steps({ ...ribbon, context: ['command:copy'] })).by.layout.ok).toBe(false)
  })

  it('has no steps for a kit that does not list `ui-layout`', async () => {
    expect(Object.keys((await steps({ capabilities: ['ai'] })).by)).not.toContain('places')
  })

  it('fails a kit that ignores the list, draws what is hidden, translates an id, or has no context menu', async () => {
    const ignored = await steps({ ignoresOrder: true })
    expect([ignored.by.layout.ok, ignored.by['quick-access'].ok]).toEqual([false, false])
    expect(ignored.sent.at(-1)).toBe(ignored.own)
    expect((await steps({ drawsHidden: true })).by['layout-hidden']).toMatchObject({ ok: false, detail: expect.stringContaining('menu:Insert, quick') })
    expect((await steps({ ids: { insert: 'menu:插入' } })).by.places).toMatchObject({ ok: false, detail: expect.stringContaining('menu:插入') })
    expect((await steps({ missing: ['popup:context'] })).by.places).toMatchObject({ ok: false, detail: expect.stringContaining('no popup:context') })
  })
})
