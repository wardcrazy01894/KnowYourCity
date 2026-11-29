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
    expect(PERFECT_EMOJIS).toContain(scoreEmoji(100, '2026-06-06', 0))
    // Only a true 100 earns it — 99 is still an ordinary green.
    expect(scoreEmoji(99, '2026-06-06', 0)).toBe('🟩')
  })
})

describe('perfectEmoji', () => {
  it('is stable for a given day + round (same card for everyone)', () => {
    expect(perfectEmoji('2026-06-06', 2)).toBe(perfectEmoji('2026-06-06', 2))
  })

  it('gives every round of one day a different emoji', () => {
    const day = [0, 1, 2, 3, 4].map((i) => perfectEmoji('2026-06-06', i))
    expect(new Set(day).size).toBe(5)
    for (const e of day) expect(PERFECT_EMOJIS).toContain(e)
  })

  it('mixes it up from day to day', () => {
    const firsts = new Set<string>()
    for (let d = 1; d <= 28; d++) {
      firsts.add(perfectEmoji(`2026-06-${String(d).padStart(2, '0')}`, 0))
    }
    expect(firsts.size).toBeGreaterThan(2)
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
    expect(lines[2]).toBe(`${perfectEmoji('2026-06-06', 0)}🟩🟨🟧⬛`)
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
