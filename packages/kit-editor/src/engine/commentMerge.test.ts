import { describe, expect, it } from 'vitest'
import type { KitionCommentThread, KitionComments } from '@kition/kit-ui-protocol'
import { mergeComments } from './commentMerge'

/** A part of threads given as `{ thread: { comment: text } }`. */
const part = (threads: Record<string, Record<string, string>>, more: Record<string, object> = {}): KitionComments => ({
  format: 'kition-comments/1',
  role: 'home',
  file: { sha256: 'a'.repeat(64) },
  threads: Object.entries(threads).map(([id, comments]) => ({ id, anchor: { page: 'p1' }, resolved: false, comments: Object.entries(comments).map(([comment, body]) => ({ id: comment, author: 'u1', body })), ...more[id] })),
})
/** The threads' texts, by thread and comment, in their order. */
const read = (threads: KitionCommentThread[]) => threads.map(({ id, comments }) => `${id}: ${comments.map((comment) => comment.body).join(', ')}`)
const merge = (was: KitionComments | null, ours: KitionComments | null, theirs: KitionComments | null, edits = true, met: string[] = []) => mergeComments(was, ours, theirs, edits, new Set(met))

describe('mergeComments', () => {
  it.each([
    ['what each wrote anew is kept, theirs first', { t: { a: 'A' } }, { t: { a: 'A', b: 'B' } }, { t: { a: 'A', c: 'C' }, u: { d: 'D' } }, ['t: A, C, B', 'u: D']],
    ['what ours deleted is gone', { t: { a: 'A', b: 'B' }, u: { d: 'D' } }, { t: { a: 'A' } }, { t: { a: 'A', b: 'B' }, u: { d: 'D' } }, ['t: A']],
    ['what ours deleted is gone, whatever its text became', { t: { a: 'A', b: 'B' } }, { t: { a: 'A' } }, { t: { a: 'A', b: 'B2' } }, ['t: A']],
    ['what theirs deleted is gone', { t: { a: 'A', b: 'B' }, u: { d: 'D' } }, { t: { a: 'A', b: 'B' }, u: { d: 'D' } }, { t: { a: 'A' } }, ['t: A']],
    ['a text that one changed counts, on either side', { t: { a: 'A', b: 'B' } }, { t: { a: 'A2', b: 'B' } }, { t: { a: 'A', b: 'B2' } }, ['t: A2, B2']],
    ['ours counts of a text that both changed', { t: { a: 'A' } }, { t: { a: 'A2' } }, { t: { a: 'A3' } }, ['t: A2']],
    ['a text that ours changed stays where theirs deleted it, in its place', { t: { a: 'A', b: 'B' } }, { t: { a: 'A2', b: 'B' } }, { t: { b: 'B' } }, ['t: A2, B']],
    ['a question that ours deleted and brought back stands before its replies again', { t: { b: 'B' } }, { t: { a: 'A', b: 'B', c: 'C' } }, { t: { b: 'B', d: 'D' }, u: { e: 'E' } }, ['t: A, B, D, C', 'u: E']],
    ['a reply to a thread that ours deleted stays', { t: { a: 'A' } }, {}, { t: { a: 'A', b: 'B' } }, ['t: B']],
    ['a reply that ours changed and theirs deleted stays behind its question', { t: { a: 'A', b: 'B' } }, { t: { a: 'A', b: 'B2' } }, { t: { a: 'A', c: 'C' } }, ['t: A, B2, C']],
    ['no comment is left', { t: { a: 'A' } }, {}, { t: { a: 'A' } }, []],
  ] as const)('%s', (_what, was, ours, theirs, merged) => {
    expect(read(merge(part(was), part(ours), part(theirs)))).toEqual(merged)
    if (!Object.keys(ours).length) expect(read(merge(part(was), null, part(theirs)))).toEqual(merged)
  })

  it('writes threads and comments in the order that is stored, commit after commit', () => {
    const [was, ours, theirs] = [part({ t: { a: 'A' } }), part({ t: { a: 'A', b: 'B' }, v: { e: 'E' } }), part({ t: { a: 'A', c: 'C' }, u: { d: 'D' } })]
    const both = merge(was, ours, theirs)
    expect(read(both)).toEqual(['t: A, C, B', 'u: D', 'v: E'])
    expect(merge(ours, ours, { ...ours, threads: both })).toEqual(both)
  })

  it('puts what only ours has where it was written, a question that came back before its replies', () => {
    const at = (comments: Record<string, number>): KitionComments['threads'][number]['comments'] => Object.entries(comments).map(([id, minute]) => ({ id, author: 'u1', body: id, created: `2026-12-30T10:0${minute}:00Z` }))
    const talks = (threads: Record<string, Record<string, number>>) => part(Object.fromEntries(Object.keys(threads).map((id) => [id, {}])), Object.fromEntries(Object.entries(threads).map(([id, comments]) => [id, { comments: at(comments) }])))
    // The person deleted the question, committed, and undid that; another one replied meanwhile.
    expect(read(merge(null, talks({ t: { question: 1 } }), talks({ t: { reply: 2 } })))).toEqual(['t: question, reply'])
    expect(read(merge(talks({ t: { b: 3 } }), talks({ t: { a: 1, b: 3, e: 6 } }), talks({ t: { b: 3, c: 4, d: 7 } })))).toEqual(['t: a, b, c, e, d'])
    expect(read(merge(null, talks({ t: { a: 2 } }), talks({ s: { b: 1 }, u: { c: 3 } })))).toEqual(['s: b', 't: a', 'u: c'])
    // Of a question that has no time.
    const [undated, dated] = [talks({ t: { question: 1 } }), talks({ t: { reply: 2 } })]
    delete undated.threads[0].comments[0].created
    expect(read(merge(null, undated, dated))).toEqual(['t: question, reply'])
    expect(read(merge(null, dated, undated))).toEqual(['t: question, reply'])
    // Written within one second.
    expect(read(merge(null, talks({ t: { question: 1 } }), talks({ t: { reply: 1 } })))).toEqual(['t: question, reply'])
    // Two that stand the other way round there stay as they are stored.
    expect(read(merge(null, talks({ t: { b: 2, a: 1 } }), talks({ t: { a: 1, b: 2 } })))).toEqual(['t: a, b'])
  })

  it('takes from the one who changed it whether a thread is resolved, and for a commenter where it is', () => {
    const was = part({ t: { a: 'A' } })
    const [moved, resolved] = [part({ t: { a: 'A' } }, { t: { anchor: { page: 'p2' }, orphaned: true } }), part({ t: { a: 'A' } }, { t: { resolved: true } })]
    const both = { anchor: { page: 'p2' }, resolved: true, orphaned: true }
    expect(merge(was, moved, resolved, false)[0]).toMatchObject(both)
    expect(merge(was, resolved, moved, false)[0]).toMatchObject(both)
    expect(merge(was, moved, resolved)[0]).toMatchObject(both)
  })

  it('leaves a thread where the document has it whose text is written, whatever the place in the text of others', () => {
    const [was, ours, theirs] = [part({ t: { a: 'A' } }), part({ t: { a: 'A', b: 'B' } }), part({ t: { a: 'A' } }, { t: { anchor: { page: 'p2' } } })]
    expect(merge(was, ours, theirs)[0]).toMatchObject({ anchor: { page: 'p1' }, comments: [{ body: 'A' }, { body: 'B' }] })
    expect(merge(was, ours, theirs, false)[0]).toMatchObject({ anchor: { page: 'p2' } })
  })

  it('leaves a thread that somebody answered meanwhile in its place when a commenter moved it', () => {
    const [was, moved, answered] = [part({ t: { a: 'A' } }), part({ t: { a: 'A' } }, { t: { anchor: { page: 'p2' } } }), part({ t: { a: 'A', b: 'B' } })]
    expect(merge(was, moved, answered, false)[0]).toMatchObject({ anchor: { page: 'p1' } })
    expect(merge(was, moved, answered, true)[0]).toMatchObject({ anchor: { page: 'p2' } })
    expect(merge(was, moved, was, false)[0]).toMatchObject({ anchor: { page: 'p2' } })
  })

  it('has one that came in from elsewhere deleted where ours has it no more, and ours of a text that came in', () => {
    const [was, theirs] = [part({ t: { b: 'B' } }), part({ t: { b: 'B', m: 'M' }, u: { a: 'A', r: 'R' } })]
    const met = ['b', 'm', 'a', 'x']
    expect(read(merge(was, part({ t: { b: 'B' }, v: { x: 'X' } }), theirs, true, met))).toEqual(['t: B', 'u: R', 'v: X'])
    expect(read(merge(was, part({ t: { b: 'B', m: 'M2' }, u: { a: 'A' } }), theirs, true, met))).toEqual(['t: B, M2', 'u: A, R'])
    expect(read(merge(was, part({ t: { b: 'B' }, v: { x: 'X' } }), theirs))).toEqual(['t: B, M', 'u: A, R', 'v: X'])
    // Another text came in, and the person wrote the first one again.
    expect(read(merge(was, was, part({ t: { b: 'B2' } }), true, ['b']))).toEqual(['t: B'])
    expect(read(merge(was, was, part({ t: { b: 'B2' } })))).toEqual(['t: B2'])
  })

  // Every way in which two sides keep, change or delete what they had, and write anew.
  it('loses no comment that somebody wrote anew or that ours has, and brings back none that ours deleted', () => {
    const states = ['kept', 'changed', 'deleted'] as const
    for (const ours of states)
      for (const theirs of states)
        for (const [mine, other] of [[false, false], [true, false], [false, true], [true, true]] as const) {
          const side = (state: (typeof states)[number], who: string, wrote: boolean) => ({ ...(state === 'deleted' ? {} : { a: state === 'changed' ? `A by ${who}` : 'A' }), ...(wrote ? { [who]: who } : {}) })
          const as = (comments: Record<string, string>) => (Object.keys(comments).length ? part({ t: comments }) : null)
          const merged = merge(part({ t: { a: 'A' } }), as(side(ours, 'ours', mine)), as(side(theirs, 'theirs', other)))
          const text = ours === 'changed' ? 'A by ours' : ours === 'deleted' || theirs === 'deleted' ? null : theirs === 'changed' ? 'A by theirs' : 'A'
          const all = [text, other && 'theirs', mine && 'ours'].filter(Boolean)
          expect(read(merged), `${ours}, ${theirs}, ${mine}, ${other}`).toEqual(all.length ? [`t: ${all.join(', ')}`] : [])
        }
  })
})
