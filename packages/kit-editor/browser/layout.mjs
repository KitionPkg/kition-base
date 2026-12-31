#!/usr/bin/env node
/**
 * Menus that follow a host's lists and a person's (Kit UI protocol section 9), in a browser: the
 * typing kit with menus (`?menus=1`) in kit-dev-host. First what every kit is checked for
 * (`checkCommonEditor`), then what a person does with the mouse: puts commands in the quick access
 * bar, drags them, presses one while typing, hides one and takes that back, chooses them in
 * Customize, and finds all of it again when the document is reopened.
 *
 * `node layout.mjs [chromium|webkit|all]` (default: chromium) runs it on the sources under Vite's
 * development server; `--shots <dir>` also keeps pictures of the steps.
 */
import fs from 'node:fs'
import path from 'node:path'
import { checkCommonEditor } from '../../kit-dev-host/src/commonSmoke.mjs'
import { runOnTypingKit } from './typing-kit.mjs'

const shots = process.argv.includes('--shots') ? path.resolve(process.argv[process.argv.indexOf('--shots') + 1]) : null

async function layoutSession(page, origin) {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const check = (what, actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
  let taken = 0
  const shot = async (name) => {
    if (!shots) return
    fs.mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: path.join(shots, `${String((taken += 1)).padStart(2, '0')}-${name}.png`) })
  }
  const opened = async () => {
    await page.waitForFunction(() => document.getElementById('status')?.textContent?.includes(' open in '), null, { timeout: 60_000 })
    await page.frameLocator('#kit').getByTestId('typing-canvas').waitFor({ timeout: 30_000 })
    await page.frameLocator('#kit').locator('.kui-app[data-ready]').waitFor({ timeout: 30_000 })
  }
  await page.goto(new URL('host.html?menus=1&modes=menus', origin).href)
  await opened()

  // What every kit's CI checks.
  const frame = await (await page.waitForSelector('#kit')).contentFrame()
  const common = await checkCommonEditor(frame, {})
  check('the shared checks', common.filter((step) => !step.ok), [])
  check('the shared layout checks ran', ['places', 'layout', 'quick-access', 'layout-hidden'].filter((name) => !common.some((step) => step.step === name)), [])

  const kit = page.frameLocator('#kit')
  const bar = kit.getByTestId('typing-quick')
  const inBar = () => bar.locator('[data-kit-ui-id]').evaluateAll((items) => items.map((item) => item.getAttribute('data-kit-ui-id')))
  const kept = () => page.evaluate(() => window.devHost.uiConfig().personal)
  const text = () => page.evaluate(async () => (await window.devHost.connection().ai.run([{ command: 'text.read', params: {} }], false)).completed[0].result.text)
  /** Waits until `read` answers `expected`: a choice is drawn, sent and kept one after the other. */
  const until = async (what, read, expected) => {
    const end = Date.now() + 10_000
    for (;;) {
      const now = await read()
      if (JSON.stringify(now) === JSON.stringify(expected)) return
      if (Date.now() > end) return check(what, now, expected)
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  /** Right-clicks a row of the Insert menu and presses `choice` in the element's menu. */
  const onRow = async (id, choice) => {
    await kit.locator('.kui-frame-top [data-kit-ui-id="menu:Insert"]').click()
    await kit.locator(`.kui-popover [data-kit-ui-id="${id}"]`).click({ button: 'right' })
    await shot(`right-click-${id.replace(':', '-')}`)
    await kit.getByTestId(choice).click()
    await page.keyboard.press('Escape')
  }

  // Added from a menu, in the bar at once, and kept.
  check('the bar before', await bar.count(), 0)
  await onRow('command:mark.arm', 'typing-quick-add')
  await onRow('control:hello', 'typing-quick-add')
  await until('the bar', inBar, ['command:mark.arm', 'control:hello'])
  await until('what the host keeps', kept, { hide: [], layout: { quick: ['command:mark.arm', 'control:hello'] } })
  await shot('quick-bar')

  // Pressed while typing: it does what the kit's row does, and the next letters go on in the text.
  const canvas = await kit.getByTestId('typing-canvas').boundingBox()
  await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2)
  await page.keyboard.type('A')
  await until('typed', text, 'SampleA')
  await bar.locator('[data-kit-ui-id="control:hello"]').click()
  await until('pressed', text, 'SampleA hello')
  const typing = await kit.locator('body').evaluate((body) => body.ownerDocument.activeElement?.getAttribute('data-testid') ?? body.ownerDocument.activeElement?.className)
  await page.keyboard.type('B')
  await until(`typing goes on after a press in the bar (the keyboard was at ${typing})`, async () => (await text()).includes('B'), true)

  // Dragged along the bar.
  await bar.locator('[data-kit-ui-id="control:hello"]').dragTo(bar.locator('[data-kit-ui-id="command:mark.arm"]'), { targetPosition: { x: 3, y: 10 } })
  await until('dragged', inBar, ['control:hello', 'command:mark.arm'])
  await until('kept after the drag', async () => (await kept()).layout.quick, ['control:hello', 'command:mark.arm'])

  // Hidden, and back from the notice.
  await onRow('command:mark.note', 'typing-hide-element')
  await until('hidden', async () => (await kept()).hide, ['command:mark.note'])
  await shot('hidden-notice')
  await kit.getByRole('button', { name: 'Undo', exact: true }).last().click()
  await until('back', async () => (await kept()).hide, [])

  // Customize: a control that runs a command with parameters joins the bar.
  await bar.locator('[data-kit-ui-id="control:hello"]').click({ button: 'right' })
  await kit.getByTestId('typing-hide-customize').click()
  await kit.locator('[data-testid="kit-customize-choices"] [data-element="control:exclaim"]').click()
  await shot('customize-quick')
  await kit.getByTestId('kit-customize-page-show').click()
  await shot('customize-show')
  await kit.locator('.kui-dialog [data-action="save"]').click()
  await until('chosen in Customize', inBar, ['control:hello', 'command:mark.arm', 'control:exclaim'])
  const before = await text()
  await bar.locator('[data-kit-ui-id="control:exclaim"]').click()
  await until('runs with its parameters', text, `${before}!`)

  // The context menu: the host's list, its own button, and the person's quick access.
  await page.evaluate(() => window.devHost.configure({ add: [{ id: 'ticket', place: 'popup:context', label: { 'en-US': 'Link a ticket…' }, icon: 'link' }], layout: { 'popup:context': ['host:ticket', '---', 'control:hello', '-command:mark.note'] } }))
  await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2, { button: 'right' })
  const popup = kit.locator('.kui-popover[data-kit-ui-id="popup:context"]')
  await popup.waitFor()
  check('the context menu', await popup.locator('[data-kit-ui-id]').evaluateAll((items) => items.map((item) => item.getAttribute('data-kit-ui-id'))), ['host:ticket', 'control:hello'])
  await shot('context-menu')
  await popup.locator('[data-kit-ui-id="host:ticket"]').click()
  await until('the host hears where its button was pressed', () => page.evaluate(() => window.devHost.actions.at(-1)?.place), 'popup:context')

  // Reopened: the person's choices are the host's to give back.
  await page.evaluate(() => window.devHost.reload())
  await opened()
  await until('the bar after reopening', inBar, ['control:hello', 'command:mark.arm', 'control:exclaim'])

  // In Classic, and in the dark.
  await page.evaluate(() => {
    window.devHost.setScheme('dark')
    window.devHost.configure({ modes: { default: 'classic' }, layout: { 'menu:Insert': ['control:exclaim', '*'] } })
  })
  await kit.locator('.kui-ribbon-panel').waitFor().catch(() => shot('no-ribbon'))
  await until('the ribbon in the order of the list', () => kit.locator('.kui-ribbon-panel .kui-command-grid [data-kit-ui-id]').evaluateAll((items) => items.slice(0, 3).map((item) => item.getAttribute('data-kit-ui-id'))), ['control:exclaim', 'command:mark.arm', 'command:mark.note'])
  await shot('classic-dark')
  check('page errors', errors, [])
  return `${common.length} shared checks, added, pressed, dragged, hidden and back, customized, context menu, reopened, Classic`
}

const which = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'chromium'
process.exit((await runOnTypingKit(which, layoutSession)) ? 1 : 0)
