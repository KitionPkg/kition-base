/**
 * The comments of a document whose stored part another window wrote since the document read it (two
 * people commenting at once). A file whose format holds no comments has them in the part alone (`home`),
 * and a part is written whole: a document that is kept over the newer part is committed with what others
 * wrote in it. The open document stays as it is, with its own comments and its undo steps: it shows the
 * others' when it is opened again, as every document opens with the comments of its part.
 */
import type { KitionComment, KitionComments, KitionCommentThread } from '@kition/kit-ui-protocol'

/**
 * What others stored that the open document does not have: `stored` is the part that the host has, and
 * `was` the document's own part when both were last brought together (it was opened with the stored one,
 * or committed).
 */
export type CommentsOfOthers = { was: KitionComments | null; stored: KitionComments | null }

/** Whether two values are the same as JSON; the order of members does not count, nor does one left out against `null`. */
export function sameComments(a: unknown, b: unknown): boolean {
  if (a === b || (a ?? null) === (b ?? null)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>]
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => sameComments(left[key], right[key]))
}

const byId = <T extends { id: string }>(items: readonly T[] | undefined) => new Map((items ?? []).map((item) => [item.id, item]))

/**
 * The ids of both in the order of `kept`, what is stored, so that each commit writes them in the same one.
 * What only `mine` has stands between those it stands between there, and among what `kept` has in that
 * place by when it was written (`time`, in seconds), as a question that a person deletes and brings back stands before
 * its replies. One without a time is older than those with one; of two without, what `before` had is.
 */
function idsOf<T>(before: Map<string, T>, mine: Map<string, T>, kept: Map<string, T>, time: (item: T) => string | undefined): string[] {
  const stored = [...kept.keys()]
  const place = new Map(stored.map((id, at) => [id, at]))
  const older = (id: string, other: string) => {
    const [a, b] = [Date.parse(time(mine.get(id)!) ?? ''), Date.parse(time(kept.get(other)!) ?? '')]
    return Number.isNaN(b) ? Number.isNaN(a) && before.has(id) : !(a > b)
  }
  const ids: string[] = []
  let next = 0
  let run: string[] = []
  /** Puts what waits among the stored ones up to the one at `end`. */
  const upTo = (end: number) => {
    for (const id of run) {
      while (next < end && !older(id, stored[next])) ids.push(stored[next++])
      ids.push(id)
    }
    while (next < end) ids.push(stored[next++])
    run = []
  }
  for (const id of mine.keys()) {
    const at = place.get(id)
    if (at === undefined) run.push(id)
    else {
      upTo(at)
      upTo(at + 1)
    }
  }
  upTo(stored.length)
  return ids
}

/** What a comment says, and to whom. */
export const wording = ({ body, mentions }: KitionComment) => ({ body, mentions: mentions?.length ? mentions : null })

/** One thread's comments: as `mergeComments` says for each. */
function mergeThread(was: readonly KitionComment[] | undefined, ours: readonly KitionComment[] | undefined, theirs: readonly KitionComment[] | undefined, met: ReadonlySet<string>): KitionComment[] {
  const [before, mine, kept] = [byId(was), byId(ours), byId(theirs)]
  return idsOf(before, mine, kept, ({ created }) => created).flatMap((id) => {
    const [old, own, other] = [before.get(id), mine.get(id), kept.get(id)]
    if (!own) return old || met.has(id) || !other ? [] : [other]
    const changed = !old || met.has(id) || !sameComments(wording(old), wording(own))
    return changed ? [own] : other ? [other] : []
  })
}

/**
 * The comments that are to be stored: `ours`, what the document has now, with what others changed in
 * `theirs`, what is stored now, since `was`, which both began from. Each comment is looked at on its own,
 * by its id: one that others wrote is added, one that ours deleted stays deleted, one that others deleted
 * goes unless ours changed its text, and a text that both changed is ours. `met` are the comments that came
 * into ours meanwhile, or got another text there, by changes from elsewhere: one that ours has no more was
 * deleted there, and the text of one that it has is ours.
 *
 * Whether a thread is resolved is ours where ours changed it. A thread that both have is where ours has it
 * when the document's own text is written with it (`edits`): others' place is one in their text. For a
 * commenter, whose document is not written, it is where others have it, unless the commenter moved it and
 * nobody wrote in it meanwhile.
 */
export function mergeComments(was: KitionComments | null, ours: KitionComments | null, theirs: KitionComments | null, edits: boolean, met: ReadonlySet<string> = new Set()): KitionCommentThread[] {
  const [before, mine, kept] = [byId(was?.threads), byId(ours?.threads), byId(theirs?.threads)]
  return idsOf(before, mine, kept, ({ comments }) => comments[0]?.created).flatMap((id): KitionCommentThread[] => {
    const [old, own, other] = [before.get(id), mine.get(id), kept.get(id)]
    const comments = mergeThread(old?.comments, own?.comments, other?.comments, met)
    if (!comments.length) return []
    if (!own || !other) return [{ ...(own ?? other)!, comments }]
    const known = byId(old?.comments)
    const answered = other.comments.some((comment) => !known.has(comment.id))
    const placed = edits || (!answered && !sameComments(old?.anchor, own.anchor)) ? own : other
    const resolved = sameComments(old?.resolved, own.resolved) ? other.resolved : own.resolved
    return [{ id, anchor: placed.anchor, resolved, ...(placed.orphaned ? { orphaned: true } : {}), comments }]
  })
}
