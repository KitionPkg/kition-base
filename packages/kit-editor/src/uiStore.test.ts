import { describe, expect, it } from 'vitest'
import { EMPTY_UI_CONFIG } from './uiConfig'
import { createUiStore } from './uiStore'

describe('the UI store', () => {
  it('replaces the configuration and tells its listeners', () => {
    const store = createUiStore(EMPTY_UI_CONFIG, null, () => undefined)
    let heard = 0
    const stop = store.subscribe(() => (heard += 1))
    store.replace({ ...EMPTY_UI_CONFIG, hide: ['menu:Help'] })
    expect(store.get().hide).toEqual(['menu:Help'])
    expect(heard).toBe(1)
    stop()
    store.replace(EMPTY_UI_CONFIG)
    expect(heard).toBe(1)
  })

  it('applies personal hides at once, then has the host keep them', async () => {
    const kept: string[][] = []
    const store = createUiStore(EMPTY_UI_CONFIG, async ({ hide }) => void kept.push(hide!), () => undefined)
    expect(store.customizable).toBe(true)
    await store.setPersonal(['panel:history', 'panel:history', 'tool:Brush'])
    expect(store.get().personal).toEqual(['panel:history', 'tool:Brush'])
    expect(kept).toEqual([['panel:history', 'tool:Brush']])
  })

  it('keeps a personal hide for the session when the host fails to keep it', async () => {
    const store = createUiStore(EMPTY_UI_CONFIG, async () => {
      throw new Error('disk full')
    }, () => undefined)
    await expect(store.setPersonal(['panel:history'])).rejects.toThrow('disk full')
    expect(store.get().personal).toEqual(['panel:history'])
  })

  it('applies personal hides without a host that keeps them', async () => {
    const store = createUiStore(EMPTY_UI_CONFIG, null, () => undefined)
    expect(store.customizable).toBe(false)
    await store.setPersonal(['panel:history'])
    expect(store.get().personal).toEqual(['panel:history'])
  })

  it('keeps a pending personal hide through a host reconfigure', async () => {
    let resolveCustomize: (() => void) | undefined
    const store = createUiStore(
      EMPTY_UI_CONFIG,
      () => new Promise<void>((resolve) => void (resolveCustomize = resolve)),
      () => undefined,
    )
    const setting = store.setPersonal(['panel:history'])
    store.replace({ ...EMPTY_UI_CONFIG, hide: ['menu:Help'], personal: [] })
    expect(store.get().hide).toEqual(['menu:Help'])
    expect(store.get().personal).toEqual(['panel:history'])
    resolveCustomize?.()
    await setting
    store.replace({ ...EMPTY_UI_CONFIG, personal: ['tool:Brush'] })
    expect(store.get().personal).toEqual(['tool:Brush'])
  })

  it('sends one change at a time: the first, then only the last of those made meanwhile', async () => {
    const sent: unknown[] = []
    const answers: Array<() => void> = []
    const store = createUiStore(EMPTY_UI_CONFIG, (personal) => (sent.push(personal), new Promise<void>((resolve) => void answers.push(resolve))), () => undefined)
    const changes = [store.setPersonal(['panel:a']), store.changePersonal({ layout: { quick: ['command:x'] } }), store.changePersonal({ mode: 'menus' })]
    expect(sent).toEqual([{ hide: ['panel:a'] }])
    expect(store.get()).toMatchObject({ personal: ['panel:a'], personalLayout: { quick: ['command:x'] }, personalMode: 'menus' })
    // The host answers the first with the configuration it had: the person's later choices stay.
    store.replace({ ...EMPTY_UI_CONFIG, personal: ['panel:a'] })
    answers[0]()
    await changes[0]
    expect(sent).toEqual([{ hide: ['panel:a'] }, { hide: ['panel:a'], layout: { quick: ['command:x'] }, mode: 'menus' }])
    store.replace(EMPTY_UI_CONFIG)
    expect(store.get().personalMode).toBe('menus')
    answers[1]()
    await Promise.all(changes)
    store.replace(EMPTY_UI_CONFIG)
    expect(store.get()).toEqual(EMPTY_UI_CONFIG)
  })

  it('sends what waited after a call that failed, and answers each change by its own call', async () => {
    const answers: Array<{ resolve: () => void; reject: (error: unknown) => void }> = []
    const store = createUiStore(EMPTY_UI_CONFIG, () => new Promise<void>((resolve, reject) => void answers.push({ resolve, reject })), () => undefined)
    const first = store.setPersonal(['panel:a'])
    const second = store.setPersonal(['panel:b'])
    answers[0].reject(new Error('offline'))
    await expect(first).rejects.toThrow('offline')
    answers[1].resolve()
    await expect(second).resolves.toBeUndefined()
    expect(store.get().personal).toEqual(['panel:b'])
  })

  it('keeps what the person chose when the host sends none', () => {
    const store = createUiStore({ ...EMPTY_UI_CONFIG, personal: ['panel:a'], personalLayout: { quick: ['command:x'] }, personalMode: 'classic' }, null, () => undefined)
    store.replace({ ...EMPTY_UI_CONFIG, hide: ['menu:Help'] }, { keepPersonal: true })
    expect(store.get()).toMatchObject({ hide: ['menu:Help'], personal: ['panel:a'], personalLayout: { quick: ['command:x'] }, personalMode: 'classic' })
  })

  it('reports host button presses', () => {
    const pressed: unknown[] = []
    const store = createUiStore(EMPTY_UI_CONFIG, null, (params) => pressed.push(params))
    store.action({ id: 'submit', document: { path: 'a.psd', dirty: false, revision: 3 } })
    expect(pressed).toEqual([{ id: 'submit', document: { path: 'a.psd', dirty: false, revision: 3 } }])
  })
})
