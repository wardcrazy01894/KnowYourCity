import { describe, it, expect } from 'vitest'
import { buildShareString } from '../lib/share'
import { PERFECT_EMOJIS, perfectEmoji, scoreEmoji } from '../lib/scoring'
import type { RoundResult, Location } from '../types'

function result(score: number, name: string): RoundResult {
  const location: Location = {
    id: name.toLowerCase(),
    name,
    lat: 27.77,
    lng: -82.63,
    category: 'attraction',
    source: 'manual',
    attribution: 't',
  }
  return { location, guess: { lat: 0, lng: 0 }, distanceMeters: 0, score }
}

describe('scoreEmoji', () => {
  it('maps scores to tiers (0-100 scale)', () => {
    expect(scoreEmoji(100)).toBe('🟩')
    expect(scoreEmoji(80)).toBe('🟩')
    expect(scoreEmoji(79)).toBe('🟨')
    expect(scoreEmoji(50)).toBe('🟨')
    expect(scoreEmoji(49)).toBe('🟧')
    expect(scoreEmoji(20)).toBe('🟧')
    expect(scoreEmoji(19)).toBe('⬛')
    expect(scoreEmoji(0)).toBe('⬛')
  })

  it('gives a perfect 100 a special emoji when the day is known', () => {
    expect(PERFECT_EMOJIS).toContain(scoreEmoji(100, '2026-06-06'))
    // Only a true 100 earns it — 99 is still an ordinary green.
    expect(scoreEmoji(99, '2026-06-06')).toBe('🟩')
  })
})

describe('perfectEmoji', () => {
  it('is one emoji per day — every 100 that day gets the same one', () => {
    const perfect = [100, 100, 100].map((sc) => scoreEmoji(sc, '2026-06-06'))
    expect(new Set(perfect).size).toBe(1)
    expect(PERFECT_EMOJIS).toContain(perfect[0])
  })

  it('rotates through the whole list, changing every day', () => {
    const days = Array.from({ length: PERFECT_EMOJIS.length + 1 }, (_, i) =>
      perfectEmoji(`2026-06-${String(i + 1).padStart(2, '0')}`),
    )
    expect(new Set(days.slice(0, -1)).size).toBe(PERFECT_EMOJIS.length)
    expect(days[days.length - 1]).toBe(days[0])
  })

  it('keeps rotating across a month boundary', () => {
    expect(perfectEmoji('2026-06-30')).not.toBe(perfectEmoji('2026-07-01'))
  })

  it('falls back to plain green for an unparseable date key', () => {
    expect(perfectEmoji('not-a-date')).toBe('🟩')
  })

  it('uses single-code-point emojis so the bar is one glyph per round', () => {
    for (const e of PERFECT_EMOJIS) expect([...e].length).toBe(1)
  })

  it('never contains a tier square, so a 100 always stands out', () => {
    for (const e of PERFECT_EMOJIS) expect('🟩🟨🟧⬛').not.toContain(e)
  })
})

describe('buildShareString', () => {
  const results = [
    result(100, 'A'),
    result(85, 'B'),
    result(60, 'C'),
    result(30, 'D'),
    result(10, 'E'),
  ]

  it('has the title (with city), scored line, and an emoji bar', () => {
    const s = buildShareString('Seattle', '2026-06-06', results, 285)
    const lines = s.split('\n')
    expect(lines[0]).toBe('Know Your City — Seattle')
    expect(lines[1]).toBe('2026-06-06 · 285/500')
    // Round 1 was a perfect 100, so it gets the day's special emoji.
    expect(lines[2]).toBe(`${perfectEmoji('2026-06-06')}🟩🟨🟧⬛`)
  })

  it('shows the same emoji for every perfect round of the day', () => {
    const twoPerfect = [result(100, 'A'), result(60, 'B'), result(100, 'C')]
    const bar = buildShareString('Seattle', '2026-06-06', twoPerfect, 260)
    const e = perfectEmoji('2026-06-06')
    expect(bar.split('\n')[2]).toBe(`${e}🟨${e}`)
  })

  it('has one emoji per round', () => {
    const s = buildShareString('St. Pete', '2026-06-06', results, 285)
    expect([...s.split('\n')[2]].length).toBe(results.length)
  })

  it('appends the site URL as one extra last line when given one', () => {
    const url = 'https://knowyourcity.gg/'
    const base = buildShareString('St. Pete', '2026-06-06', results, 285)
    const withUrl = buildShareString(
      'St. Pete',
      '2026-06-06',
      results,
      285,
      url,
    )
    const lines = withUrl.split('\n')
    expect(lines.length).toBe(base.split('\n').length + 1)
    expect(lines[lines.length - 1]).toBe(url)
  })

  it('omits the URL line when none is given', () => {
    const s = buildShareString('St. Pete', '2026-06-06', results, 285)
    expect(s.endsWith('http')).toBe(false)
  })
})
