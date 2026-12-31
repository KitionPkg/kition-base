import { describe, expect, it } from 'vitest'
import { arrange, listFor, parseLayout, tidy } from './uiLayout'

const DEFAULTS = ['a', 'b', '---', 'c', 'd']

/** A place as it is drawn: the kit's default, the host's list, the person's, without what does not exist. */
function drawn(defaults: readonly string[], host?: readonly string[], person?: readonly string[], known = 'abcdex'): string[] {
  const list = arrange(arrange(defaults, host), person, true)
  return tidy(list.filter((id) => id === '---' || id.startsWith('host:') || known.includes(id)))
}

describe('arranging a place (protocol section 9, lists)', () => {
  it.each([
    ['nothing written', undefined, 'a b --- c d'],
    ['an empty list', [], 'a b --- c d'],
    ['one first, the rest after', ['c', '*'], 'c a b --- d'],
    ['no star is a star at the end', ['c'], 'c a b --- d'],
    ['one last', ['*', 'a'], 'b --- c d a'],
    ['an element of another place', ['x', '---', '*'], 'x --- a b --- c d'],
    ['two taken away', ['-c', '-d'], 'a b'],
    ['only what is named', ['d', 'a', '-*'], 'd a'],
    ['only what is named, whatever a star says', ['d', '*', '-*'], 'd'],
    ['an element that does not exist', ['zz', 'b'], 'b a --- c d'],
    ['the first of a repeated id counts', ['d', 'a', 'd', '-*'], 'd a'],
    ['the first star counts', ['*', 'a', '*'], 'b --- c d a'],
    ['a named element stays though its prefix goes', ['c', '-*'], 'c'],
  ])('%s', (_name, host, expected) => {
    expect(drawn(DEFAULTS, host as string[] | undefined).join(' ')).toBe(expected)
  })

  it('takes elements away by a prefix', () => {
    expect(arrange(['command:list.bullet', 'command:list.task', 'command:table.insert'], ['-command:list.*'])).toEqual(['command:table.insert'])
  })

  it('arranges the person\'s list over the host\'s', () => {
    expect(drawn([...DEFAULTS, 'host:t'], ['host:t', '*'], ['d', '*']).join(' ')).toBe('d host:t a b --- c')
  })

  it('never lets the person take away a host\'s button', () => {
    expect(drawn([...DEFAULTS, 'host:t'], ['host:t', '*'], ['d', '-*']).join(' ')).toBe('d host:t')
    expect(drawn([...DEFAULTS, 'host:t'], undefined, ['-host:t', '-host:*']).join(' ')).toBe('a b --- c d host:t')
    expect(drawn([...DEFAULTS, 'host:t'], ['-host:t']).join(' ')).toBe('a b --- c d')
  })

  it('shows what the kit adds later in a place the person arranged', () => {
    expect(drawn(['a', 'b', 'e', '---', 'c', 'd'], undefined, ['b', 'a', '---', 'd', 'c']).join(' ')).toBe('b a --- d c e')
  })
})

describe('separators', () => {
  it('drops those that lead, trail or double', () => {
    expect(tidy(['---', 'a', '---', '---', 'b', '---'])).toEqual(['a', '---', 'b'])
    expect(tidy(['---'])).toEqual([])
  })
})

describe('the list that keeps what a person arranged', () => {
  const shown = (wanted: string[]) => tidy(arrange(DEFAULTS, listFor(DEFAULTS, wanted) ?? undefined, true))

  it('draws again what the person made', () => {
    for (const wanted of [['b', 'a', '---', 'd', 'c'], ['c'], ['x', 'a', 'b', '---', 'c', 'd'], ['a', 'b', 'c', 'd'], []]) expect(shown(wanted)).toEqual(wanted)
  })

  it('is nothing when the place is as it was', () => {
    expect(listFor(DEFAULTS, DEFAULTS)).toBeNull()
  })

  it('names what was taken away, so a later addition of the kit still shows', () => {
    const list = listFor(['a', 'b'], ['b'])!
    expect(list).toEqual(['b', '-a'])
    expect(arrange(['a', 'b', 'new'], list, true)).toEqual(['b', 'new'])
  })

  it('still takes away what the person took away and is not there now', () => {
    const list = listFor(['a', 'b'], ['b', 'a'], ['-gone', '-a', '-tool:*', '---', 'b'])!
    expect(list).toEqual(['b', 'a', '-gone', '-tool:*'])
    expect(arrange(['a', 'b', 'gone', 'tool:x'], list, true)).toEqual(['b', 'a'])
    expect(listFor(['a', 'b'], ['a', 'b'], ['-gone'])).toEqual(['a', 'b', '-gone'])
    expect(listFor(['a', 'b'], ['a', 'b'], ['b', 'a', '-a'])).toBeNull()
  })
})

describe('reading a layout', () => {
  it('keeps the entries that are strings, place by place', () => {
    const warnings: string[] = []
    expect(parseLayout({ 'menu:Insert': ['command:table.insert', 3, '*'], quick: 'no' }, 'layout', (message) => warnings.push(message))).toEqual({ 'menu:Insert': ['command:table.insert', '*'] })
    expect(warnings).toEqual(['ui.layout["menu:Insert"]: 3 is not an entry', 'ui.layout["quick"] is not a list'])
  })

  it('reads nothing from a layout that is not an object', () => {
    const warnings: string[] = []
    expect(parseLayout(['quick'], 'personal.layout', (message) => warnings.push(message))).toEqual({})
    expect(parseLayout(undefined, 'layout', (message) => warnings.push(message))).toEqual({})
    expect(warnings).toEqual(['ui.personal.layout is not an object'])
  })

  it('takes a place named as an own key of an object, and no other', () => {
    expect(Object.keys(parseLayout(JSON.parse('{"__proto__": ["a"], "quick": ["b"]}'), 'layout', () => undefined))).toEqual(['quick'])
  })
})
