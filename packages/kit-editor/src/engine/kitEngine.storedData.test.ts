// @vitest-environment jsdom
/**
 * The engine worker with the document data the host stored (document-data-1218 review fixes #1,
 * #7): a stored snapshot that does not open, or a comments part that cannot be reconciled, is
 * told to the page (`storedUnread`), which then writes nothing over it; a comments part stored
 * without a KDM state of this kit is reconciled into the document opened from its file; and a save
 * that makes no comments part leaves it out rather than deleting the stored one.
 */
import { describe, expect, it, vi } from 'vitest'
import type { KitionComments } from '@kition/kit-ui-protocol'
import type { KitEngineKdmState } from './kitEngine'
import type { KitModuleManifest } from './kitModule'

const fake = vi.hoisted(() => ({ doc: null as unknown, refuseStored: false, module: null as null | Record<string, unknown> }))
vi.mock('./kitModule', async (actual) => {
  const real = await actual<typeof import('./kitModule')>()
  return {
    ...real,
    loadKitModule: async () => fake.module ?? {},
    openKitModuleDocument: (sdk: never, manifest: never, name: never, bytes: never, stored: never, password: never) => {
      // An engine module of its own: the real opening, with what that module has.
      if (fake.module) return real.openKitModuleDocument(sdk, manifest, name, bytes, stored, password)
      if (stored && fake.refuseStored) throw new Error('schema 9 is newer than this engine')
      return fake.doc
    },
  }
})

const { handle } = await import('./kitEngine.worker')

const part = (threads: unknown[]): KitionComments => ({ format: 'kition-comments/1', role: 'home', file: { sha256: 'a'.repeat(64) }, threads }) as KitionComments
const thread = { id: 'thread:t1', anchor: { page: 'p1' }, resolved: false, comments: [{ id: 'comment:c1', author: 'u1', body: 'Why?' }] }

/** A document that lists `threads` (or no comments at all), keeps a KDM state, and records reconciles. */
function fakeDocument(threads: unknown[] | null, reconcile?: (part: string) => string) {
  const reconciled: string[] = []
  fake.doc = {
    width: 1,
    height: 1,
    revision: 0n,
    dirty: false,
    render: () => new Uint8Array(),
    renderArea: () => new Uint8Array(),
    execute: (command: string) => (command === 'comment.list' ? JSON.stringify({ threads: threads ?? [] }) : '{}'),
    inspect: () => '{}',
    commands: () => JSON.stringify(threads ? [{ id: 'comment.list', title: 'Comments', menu: [], shortcut: null, enabled: true, mutates: false }] : []),
    save: () => new Uint8Array([1]),
    markSaved: () => undefined,
    free: () => undefined,
    snapshot: () => new Uint8Array([7]),
    blobs: () => new Uint8Array(0),
    version: () => new Uint8Array([1]),
    reconcileComments: (text: string) => {
      reconciled.push(text)
      return reconcile ? reconcile(text) : '{}'
    },
  }
  return reconciled
}

const stored = (comments?: KitionComments | null) => ({ snapshot: new Uint8Array([7]).buffer, blobs: new ArrayBuffer(0), ...(comments !== undefined ? { comments } : {}) })

async function open(kdmState: KitEngineKdmState, manifest = { kitId: 'kit.test' } as KitModuleManifest) {
  return (await handle({ method: 'open', manifest, name: 'a.md', bytes: new ArrayBuffer(1), lent: null, kdmState })).value as { storedUnread?: string; partUnread?: boolean }
}

describe('the engine worker and the stored document data', () => {
  it('opens a file and keeps its comments on a page without HTTPS, where the browser has no crypto.subtle', async () => {
    fakeDocument([thread])
    const kept = async () => ((await handle({ method: 'saveWithKdmState' })).value as { kdmState: { comments?: KitionComments | null } }).kdmState.comments
    await open({ stored: stored(null), follow: true })
    const secure = await kept()
    vi.stubGlobal('crypto', {})
    try {
      await open({ stored: stored(null), follow: true })
      expect(await kept()).toEqual(secure)
      expect(secure?.file.sha256).toBe('4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('tells the page a stored snapshot that does not open (#1)', async () => {
    fakeDocument([])
    fake.refuseStored = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const answer = await open({ stored: stored(null), follow: true })
      expect(answer.storedUnread).toContain('schema 9 is newer')
    } finally {
      fake.refuseStored = false
      warn.mockRestore()
    }
  })

  it('tells the page a comments part it could not reconcile (#1)', async () => {
    fakeDocument([], () => {
      throw new Error('anchor names no page')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const answer = await open({ stored: stored(part([thread])), follow: true })
      expect(answer.storedUnread).toContain('anchor names no page')
    } finally {
      warn.mockRestore()
    }
  })

  it('tells the page a stored snapshot an engine without openWithKdmState cannot take in, and opens the file plainly', async () => {
    fakeDocument([])
    let plain = 0
    fake.module = { Doc: { open: () => ((plain += 1), fake.doc) } }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const answer = await open({ stored: stored(null), follow: true }, { kitId: 'kit.test', module: 'kit_test.js', documentClass: 'Doc' } as KitModuleManifest)
      expect(answer.storedUnread).toContain('openWithKdmState')
      expect(plain).toBe(1)
    } finally {
      fake.module = null
      warn.mockRestore()
    }
  })

  it('opens with the stored data as before, and says nothing', async () => {
    fakeDocument([thread])
    const answer = await open({ stored: stored(part([thread])), follow: true })
    expect(answer.storedUnread).toBeUndefined()
  })

  it('reconciles a comments part stored without a KDM state of this kit into the file it opened (#7)', async () => {
    const reconciled = fakeDocument([thread])
    const answer = await open({ stored: null, follow: true, comments: part([thread]) })
    expect(reconciled).toEqual([JSON.stringify(part([thread]))])
    expect(answer.storedUnread).toBeUndefined()
  })

  it('tells the page a comments part an engine without reconcileComments could not take in (D11)', async () => {
    for (const kdmState of [{ stored: stored(part([thread])), follow: true }, { stored: null, follow: true, comments: part([thread]) }]) {
      fakeDocument([])
      delete (fake.doc as { reconcileComments?: unknown }).reconcileComments
      expect((await open(kdmState)).partUnread).toBe(true)
    }
    fakeDocument([thread])
    expect((await open({ stored: stored(part([thread])), follow: true })).partUnread).toBeUndefined()
  })

  it('leaves the comments part out of a save that makes none, and deletes it when the document has none (#7)', async () => {
    fakeDocument(null)
    await open({ stored: null, follow: true })
    const unmade = (await handle({ method: 'saveWithKdmState' })).value as { kdmState: Record<string, unknown> }
    expect('comments' in unmade.kdmState).toBe(false)
    expect('comments' in ((await handle({ method: 'kdmStateSnapshot' })).value as Record<string, unknown>)).toBe(false)
    fakeDocument([])
    await open({ stored: null, follow: true })
    const none = (await handle({ method: 'saveWithKdmState' })).value as { kdmState: Record<string, unknown> }
    expect(none.kdmState.comments).toBeNull()
    fakeDocument([thread])
    await open({ stored: null, follow: true })
    const kept = (await handle({ method: 'saveWithKdmState' })).value as { kdmState: { comments: KitionComments } }
    expect(kept.kdmState.comments.threads).toHaveLength(1)
  })

  it('fails the KDM state of a save whose comment.list answer has no threads array, so the stored part is kept (review 2 #10)', async () => {
    for (const answer of ['{}', '{"threads":null}', 'null']) {
      fakeDocument([thread])
      ;(fake.doc as { execute: (command: string) => string }).execute = (command) => (command === 'comment.list' ? answer : '{}')
      await open({ stored: null, follow: true })
      const saved = (await handle({ method: 'saveWithKdmState' })).value as { bytes: ArrayBuffer; kdmState: unknown; kdmStateError?: string }
      expect(saved.bytes.byteLength).toBe(1)
      expect(saved.kdmState).toBeNull()
      expect(saved.kdmStateError).toMatch(/no threads array/)
      await expect(handle({ method: 'kdmStateSnapshot' })).rejects.toThrow(/no threads array/)
    }
    // The bare array of threads is still an answer (KitCommon CM-C).
    fakeDocument([thread])
    ;(fake.doc as { execute: (command: string) => string }).execute = (command) => (command === 'comment.list' ? JSON.stringify([thread]) : '{}')
    await open({ stored: null, follow: true })
    expect(((await handle({ method: 'saveWithKdmState' })).value as { kdmState: { comments: KitionComments } }).kdmState.comments.threads).toHaveLength(1)
  })

  it("writes the part as the home of an extension the kit's kit.json names in collaboration.comments.home (#19)", async () => {
    const role = async (manifest: KitModuleManifest) => {
      fakeDocument([thread])
      await open({ stored: null, follow: true }, manifest)
      return ((await handle({ method: 'saveWithKdmState' })).value as { kdmState: { comments: KitionComments } }).kdmState.comments.role
    }
    expect(await role({ kitId: 'kit.test', module: 'kit', documentClass: 'Doc', collaboration: { comments: { home: ['.MD'] } } })).toBe('home')
    expect(await role({ kitId: 'kit.test', module: 'kit', documentClass: 'Doc', collaboration: { comments: { home: ['.html'] } } })).toBe('mirror')
    expect(await role({ kitId: 'kit.test' } as KitModuleManifest)).toBe('mirror')
  })

  // regressions/issue-comments-written-at-once
  it('puts what others stored into the part it gives, and leaves the document as it is', async () => {
    const home = { kitId: 'kit.test', module: 'kit', documentClass: 'Doc', collaboration: { comments: { home: ['.md'] } } } as KitModuleManifest
    const said = (id: string, body: string, page = 'p1') => ({ id: `thread:${id}`, anchor: { page }, resolved: false, comments: [{ id: `comment:${id}`, author: 'u1', body }] })
    const answered = { ...said('a', 'A'), comments: [...said('a', 'A').comments, { id: 'comment:r', author: 'u2', body: 'Reply' }] }
    /** The part that a save and a commenter's write give for a document with the threads `held`, and the document's own. */
    const given = async (manifest: KitModuleManifest, held: unknown[], theirs: KitionComments | null, readOnly = false) => {
      const reconciled = fakeDocument(held)
      await handle({ method: 'open', manifest, name: 'a.md', bytes: new ArrayBuffer(1), lent: null, kdmState: { stored: stored(null), follow: true }, readOnly, canComment: readOnly })
      const others = { was: part([said('a', 'A')]), stored: theirs }
      const { comments, own } = (await handle({ method: 'kdmStateSnapshot', others })).value as { comments: KitionComments | null; own?: KitionComments | null }
      const saved = (await handle({ method: 'saveWithKdmState', others })).value as { kdmState: { comments: KitionComments | null; own?: KitionComments | null } }
      expect([saved.kdmState.comments?.threads, saved.kdmState.own?.threads]).toEqual([comments?.threads, own?.threads])
      expect(reconciled).toEqual([])
      return { comments, own }
    }
    const [mine, theirs] = [[said('a', 'A'), said('b', 'B')], part([said('a', 'A2'), said('c', 'C')])]
    const both = await given(home, mine, theirs)
    expect(both.comments).toMatchObject({ role: 'home', threads: [said('a', 'A2'), said('c', 'C'), said('b', 'B')] })
    expect(both.own).toMatchObject({ role: 'home', threads: mine })
    // The others deleted the last comment, which the document's state still has: a part without threads says so.
    expect(await given(home, [said('a', 'A')], null)).toMatchObject({ comments: { role: 'home', threads: [] }, own: { threads: [said('a', 'A')] } })
    // The document has none, and the others wrote one.
    expect(await given(home, [], part([said('a', 'A'), said('c', 'C')]))).toMatchObject({ comments: { threads: [said('c', 'C')] }, own: null })
    // Nothing in it that the document has not.
    expect(await given(home, mine, part([said('a', 'A')]))).toMatchObject({ comments: { threads: mine }, own: undefined })
    // Who may only comment moves no thread that somebody answered meanwhile.
    expect((await given(home, [said('a', 'A', 'p2')], part([answered]), true)).comments?.threads).toEqual([answered])
    expect((await given(home, [said('a', 'A', 'p2')], part([answered]))).comments?.threads).toEqual([{ ...answered, anchor: { page: 'p2' } }])
    // A file that holds its comments itself is written as it is.
    expect(await given({ ...home, collaboration: undefined }, mine, theirs)).toMatchObject({ comments: { role: 'mirror', threads: mine }, own: undefined })
  })

  // regressions/issue-comments-written-at-once
  it('has a comment that came with an earlier state, a draft or an import deleted where the person deletes it', async () => {
    const home = { kitId: 'kit.test', module: 'kit', documentClass: 'Doc', collaboration: { comments: { home: ['.md'] } } } as KitModuleManifest
    const said = (id: string) => ({ ...thread, id: `thread:${id}`, comments: [{ ...thread.comments[0], id: `comment:${id}` }] })
    const none = new ArrayBuffer(0)
    const ways: Array<Parameters<typeof handle>[0]> = [
      { method: 'kdmStateRestore', snapshot: none, blobs: none, origin: { kind: 'person', principal: 'u1' } },
      { method: 'kdmStateMerge', changes: none, blobs: none, origin: { kind: 'agent', principal: 'agent:a1' } },
      { method: 'kdmStateImport', changes: none, blobs: none },
    ]
    for (const way of ways) {
      const held = [said('b')]
      fakeDocument(held)
      const comes = () => {
        held.push(said('a'))
        return '{"summary":{}}'
      }
      Object.assign(fake.doc!, { restoreState: comes, mergeChanges: comes, importChanges: comes })
      await open({ stored: null, follow: true }, home)
      const others = { was: part([said('b')]), stored: part([said('a'), said('b')]) }
      const given = async () => ((await handle({ method: 'kdmStateSnapshot', others })).value as { comments: KitionComments }).comments.threads.map(({ id }) => id)
      expect(await given(), way.method).toEqual(['thread:a', 'thread:b'])
      await handle(way)
      expect(await given(), way.method).toEqual(['thread:a', 'thread:b'])
      held.pop()
      expect(await given(), way.method).toEqual(['thread:b'])
      // Another document had none of them.
      await open({ stored: null, follow: true }, home)
      expect(await given(), way.method).toEqual(['thread:a', 'thread:b'])
    }
  })

  // regressions/issue-comments-written-at-once
  it('writes the text a person gives a comment after an earlier state brought another, though it is the first one again', async () => {
    const home = { kitId: 'kit.test', module: 'kit', documentClass: 'Doc', collaboration: { comments: { home: ['.md'] } } } as KitModuleManifest
    const said = (body: string) => ({ ...thread, comments: [{ ...thread.comments[0], body }] })
    const held = [said('Monday')]
    fakeDocument(held)
    Object.assign(fake.doc!, { restoreState: () => {
      held[0] = said('Tuesday')
      return '{}'
    } })
    await open({ stored: null, follow: true }, home)
    const others = { was: part([said('Monday')]), stored: part([said('Tuesday')]) }
    const given = async () => ((await handle({ method: 'kdmStateSnapshot', others })).value as { comments: KitionComments }).comments.threads[0].comments[0].body
    expect(await given()).toBe('Tuesday')
    await handle({ method: 'kdmStateRestore', snapshot: new ArrayBuffer(0), blobs: new ArrayBuffer(0), origin: { kind: 'person', principal: 'u1' } })
    held[0] = said('Monday')
    expect(await given()).toBe('Monday')
  })

  // regressions/issue-comments-written-at-once
  it('has a thread that came with more comments than a part holds deleted where the person deletes it', async () => {
    const home = { kitId: 'kit.test', module: 'kit', documentClass: 'Doc', collaboration: { comments: { home: ['.md'] } } } as KitModuleManifest
    const long = (many: number) => ({ ...thread, comments: Array.from({ length: many }, (_, at) => ({ id: `comment:${at}`, author: 'u1', body: 'Reply' })) })
    const held = [long(999)]
    fakeDocument(held)
    Object.assign(fake.doc!, { importChanges: () => {
      held[0] = long(1001)
      return '{}'
    } })
    await open({ stored: null, follow: true }, home)
    await handle({ method: 'kdmStateImport', changes: new ArrayBuffer(0), blobs: new ArrayBuffer(0) })
    held.pop()
    const { comments } = (await handle({ method: 'kdmStateSnapshot', others: { was: part([long(999)]), stored: part([long(1000)]) } })).value as { comments: KitionComments | null }
    // None is left, in the document either.
    expect(comments).toBeNull()
  })

  // regressions/issue-comments-written-at-once
  it('fails the KDM state of a save whose comments and those of others are more than a part holds', async () => {
    const home = { kitId: 'kit.test', module: 'kit', documentClass: 'Doc', collaboration: { comments: { home: ['.md'] } } } as KitModuleManifest
    const replies = (who: string) => ({ ...thread, comments: [...thread.comments, ...Array.from({ length: 600 }, (_, at) => ({ id: `comment:${who}${at}`, author: who, body: 'Reply' }))] })
    fakeDocument([replies('u1')])
    await open({ stored: null, follow: true }, home)
    const saved = (await handle({ method: 'saveWithKdmState', others: { was: part([thread]), stored: part([replies('u2')]) } })).value as { bytes: ArrayBuffer; kdmState: unknown; kdmStateError?: string }
    expect(saved.bytes.byteLength).toBe(1)
    expect(saved.kdmState).toBeNull()
    expect(saved.kdmStateError).toMatch(/those that others stored is not a kition-comments\/1 part/)
  })
})

/** Document data D21: nothing of an encrypted file's content is kept beside it, whenever it was protected. */
describe('the engine worker and a file that opens only with a password', () => {
  // regressions/issue-encrypted-stored-data
  it('gives the engine nothing that is stored for it: asked first, or told by the document it opened', async () => {
    for (const asks of [true, false]) {
      fakeDocument([thread])
      Object.assign(fake.doc as object, { encrypted: true })
      const calls: string[] = []
      const opener = (name: string) => () => (calls.push(name), fake.doc)
      fake.module = { Doc: { ...(asks ? { fileEncrypted: () => true } : {}), openWithPassword: opener('password'), openWithKdmState: opener('stored'), open: opener('plain') } }
      try {
        const answer = await open({ stored: stored(part([thread])), follow: true }, { kitId: 'kit.test', module: 'kit_test.js', documentClass: 'Doc' } as KitModuleManifest)
        expect(calls, asks ? 'the file was asked' : 'what was opened with it was let go').toEqual(asks ? ['password'] : ['stored', 'password'])
        expect(answer).toMatchObject({ encrypted: true })
      } finally {
        fake.module = null
      }
    }
  })

  // regressions/issue-encrypted-stored-data
  it('keeps nothing beside a document from the moment it is protected, and shares nothing of it', async () => {
    fakeDocument([thread])
    const given: string[] = []
    const gives = (name: string) => () => (given.push(name), name === 'importChanges' || name === 'mergeChanges' || name === 'restoreState' ? '{}' : new Uint8Array([7]))
    Object.assign(fake.doc as object, { encrypted: false, ...Object.fromEntries(['snapshot', 'exportChanges', 'importChanges', 'mergeChanges', 'restoreState', 'exportLive', 'receiveLive'].map((name) => [name, gives(name)])) })
    await open({ stored: null, follow: true })
    expect((await handle({ method: 'saveWithKdmState' })).value).toMatchObject({ encrypted: false, kdmState: { snapshot: new Uint8Array([7]).buffer } })

    // A command protects it: the engine says so before the page has heard.
    given.length = 0
    ;(fake.doc as { encrypted: boolean }).encrypted = true
    expect((await handle({ method: 'saveWithKdmState' })).value).toMatchObject({ encrypted: true, kdmState: null })
    expect((await handle({ method: 'save' })).value).toMatchObject({ encrypted: true })
    expect((await handle({ method: 'kdmStateSnapshot' })).value).toBeNull()
    const none = new ArrayBuffer(0)
    const origin = { kind: 'human', principal: 'person' } as const
    for (const request of [
      { method: 'kdmStateExport', since: none },
      { method: 'kdmStateImport', changes: none, blobs: none },
      { method: 'kdmStateMerge', changes: none, blobs: none, origin },
      { method: 'kdmStateRestore', snapshot: none, blobs: none, origin },
    ] as Parameters<typeof handle>[0][]) {
      await expect(handle(request), request.method).rejects.toMatchObject({ reason: 'unsupported', message: expect.stringContaining('encrypted') })
    }
    expect(given, 'the engine gave and took nothing').toEqual([])
  })
})
