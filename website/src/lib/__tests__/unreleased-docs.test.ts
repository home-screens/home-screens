import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { isReleasedRoute, PARTS, releasedMarkdown } from '../../markdoc/unreleased.mjs'

const waiting = { later: { isOut: false, routes: /^\/api\/later$/ } }
const out = { later: { ...waiting.later, isOut: true } }
const DOCS = path.join(__dirname, '../../../content/docs')

describe('parts of the docs that are not out yet', () => {
  it('leaves out a part on its own lines, or inside a line, and nothing around it', () => {
    expect(releasedMarkdown('a\n<!-- unreleased: later -->\nb\n<!-- /unreleased -->\nc\n', waiting)).toBe('a\nc\n')
    expect(releasedMarkdown('a<!-- unreleased: later -->, b<!-- /unreleased -->.\nc\n', waiting)).toBe('a.\nc\n')
    expect(releasedMarkdown('a<!-- unreleased: later -->, b<!-- /unreleased -->\nc\n', waiting)).toBe('a\nc\n')
  })

  it('shows a part once it is out, without its markers', () => {
    expect(releasedMarkdown('a\n<!-- unreleased: later -->\nb\n<!-- /unreleased -->\nc\n', out)).toBe('a\nb\nc\n')
    expect(releasedMarkdown('a<!-- unreleased: later -->, b<!-- /unreleased -->\nc\n', out)).toBe('a, b\nc\n')
  })

  it('shows the words a part replaces only until it is out', () => {
    const line = 'Click <!-- unreleased: later -->**New**<!-- /unreleased --><!-- until released: later -->**Old**<!-- /until released -->.\n'
    expect(releasedMarkdown(line, waiting)).toBe('Click **Old**.\n')
    expect(releasedMarkdown(line, out)).toBe('Click **New**.\n')
    const list = '- a\n<!-- unreleased: later -->\n- new\n<!-- /unreleased -->\n<!-- until released: later -->\n- old\n<!-- /until released -->\n- c\n'
    expect(releasedMarkdown(list, waiting)).toBe('- a\n- old\n- c\n')
    expect(releasedMarkdown(list, out)).toBe('- a\n- new\n- c\n')
  })

  it('stops the build when a marker is missing or its name is not on the list', () => {
    expect(() => releasedMarkdown('<!-- unreleased: later -->\nb\n', waiting)).toThrow(/only one of its two/)
    expect(() => releasedMarkdown('<!-- unreleased: latter -->\nb\n<!-- /unreleased -->\n', waiting)).toThrow(/no unreleased part called "latter"/)
    expect(() => releasedMarkdown('b\n<!-- /unreleased -->\n', waiting)).toThrow(/only one of its two/)
    expect(() => releasedMarkdown('<!-- unreleased: later -->\n<!-- unreleased: later -->\n<!-- /unreleased -->\n', waiting)).toThrow(/not closed/)
    expect(() => releasedMarkdown('<!-- until released: later -->\nb\n<!-- /unreleased -->\n', waiting)).toThrow(/only one of its two/)
    expect(() => releasedMarkdown('<!-- until released: latter -->\nb\n<!-- /until released -->\n', waiting)).toThrow(/no unreleased part called "latter"/)
    expect(() => releasedMarkdown('<!-- unreleased: later -->\n<!-- until released: later -->\n<!-- /unreleased -->\n', waiting)).toThrow(/not closed/)
  })

  it('keeps its routes out of the list of endpoints, and no others', () => {
    expect(['/api/phone/me', '/api/phones', '/api/phones/{id}', '/api/rewards/ask-first', '/api/rewards/requests/{id}', '/api/calendar/hidden', '/api/calendar/hidden/{id}'].filter((route) => isReleasedRoute(route))).toEqual([])
    expect(['/api/rewards', '/api/rewards/ledger', '/api/phonebook', '/api/calendar'].every((route) => isReleasedRoute(route))).toBe(true)
  })

  it('reads every page, and has no name on the list that nothing uses', () => {
    const pages = readdirSync(DOCS).filter((file) => file.endsWith('.md')).map((file) => readFileSync(path.join(DOCS, file), 'utf8'))
    for (const page of pages) expect(() => releasedMarkdown(page)).not.toThrow()
    for (const name of Object.keys(PARTS)) expect(pages.some((page) => page.includes(`<!-- unreleased: ${name} -->`)), name).toBe(true)
  })
})
