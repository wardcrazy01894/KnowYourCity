import { describe, it, expect } from 'vitest'
import {
  isAddressName,
  isListingName,
  fameFromViews,
  prescore,
  splitForResearch,
  LOW_VIEWS,
} from './fame-prescore-lib.mjs'

describe('isAddressName', () => {
  it('spots a street address used as a name', () => {
    for (const n of [
      '2014 Princess Anne Avenue',
      '2510 E. Franklin Street',
      '2822 East Marshall Street',
      '411 N. 25th Street',
      '2310 E Grace Street',
    ])
      expect(isAddressName(n), n).toBe(true)
  })
  it('leaves real names alone, even ones with a number or a street word', () => {
    for (const n of [
      'Main Street Station',
      '8:15 Cafe',
      '821 Cafe',
      'Monument Avenue',
      'Adams Row 2310 E. Marshall Street',
      'Belle Isle',
    ])
      expect(isAddressName(n), n).toBe(false)
  })
})

describe('isListingName', () => {
  it('spots private-building register listings', () => {
    for (const n of [
      'Crump Double House',
      'J.L. Cobb Residence',
      'McMinn-Liggan Rowhouse',
      'Anderson Townhouses',
      '2715 E. Grace',
      '208 North 28th',
      'Adams Row 2310 E. Marshall Street',
    ])
      expect(isListingName(n), n).toBe(true)
  })
  it('leaves monuments, sites and businesses alone', () => {
    for (const n of [
      'The Headman',
      'Arthur Ashe Monument',
      'Libby Prison',
      'House of Hope Memorial',
      'Bell Tower',
      '821 Cafe',
    ])
      expect(isListingName(n), n).toBe(false)
  })
})

describe('fameFromViews', () => {
  it('grows with the log of monthly views and stays in 0-100', () => {
    expect(fameFromViews(0)).toBeLessThanOrEqual(8)
    expect(fameFromViews(100)).toBeGreaterThan(fameFromViews(10))
    expect(fameFromViews(10_000)).toBeGreaterThan(fameFromViews(1000))
    expect(fameFromViews(1e9)).toBeLessThanOrEqual(100)
    expect(fameFromViews(0)).toBeGreaterThanOrEqual(0)
  })
})

const loc = (over = {}) => ({
  id: 'x',
  name: 'Crump Double House',
  category: 'landmark',
  ...over,
})

describe('prescore', () => {
  it('scores an address-named landmark low without research', () => {
    const r = prescore(loc({ name: '2510 E. Franklin Street' }), {})
    expect(r).toMatchObject({ id: 'x', status: 'open', isNationalChain: false })
    expect(r.fameScore).toBeLessThan(10)
    expect(r.statusNote).toMatch(/not web-researched/)
  })

  it('scores a landmark with a little-read Wikipedia article from its views', () => {
    const r = prescore(loc(), { article: 'Crump Double House', views: 40 })
    expect(r.hasWikipedia).toBe(true)
    expect(r.fameScore).toBe(fameFromViews(40))
    expect(r.statusNote).toMatch(/40/)
  })

  it('sends a well-read landmark to research', () => {
    expect(
      prescore(loc({ name: 'Virginia State Capitol' }), {
        article: 'Virginia State Capitol',
        views: LOW_VIEWS,
      }),
    ).toBeNull()
  })

  it('scores a private-house listing with no article low, but researches one with a read article', () => {
    expect(prescore(loc(), {}).fameScore).toBeLessThan(10)
    expect(
      prescore(loc({ name: 'Wickham House' }), { article: 'W', views: 900 }),
    ).toBeNull()
  })

  it('sends a landmark with no article to research (it may be a local icon)', () => {
    expect(prescore(loc({ name: 'The Headman' }), {})).toBeNull()
  })

  it('never pre-scores food, drink, parks or venues — their status needs checking', () => {
    for (const category of ['restaurant', 'bar', 'cafe', 'park', 'venue'])
      expect(
        prescore(loc({ category }), { article: 'A', views: 1 }),
        category,
      ).toBeNull()
  })
})

describe('splitForResearch', () => {
  it('partitions every row exactly once and hints views to the researcher', () => {
    const locs = [
      loc({ id: 'a', name: '411 N. 25th Street' }),
      loc({ id: 'b' }),
      loc({ id: 'c', name: 'Maymont', category: 'park' }),
      loc({ id: 'd', name: 'Mama J’s', category: 'restaurant' }),
    ]
    const wiki = {
      b: { article: 'Crump Double House', views: 12 },
      c: { article: 'Maymont', views: 9000 },
    }
    const { prescored, tuples } = splitForResearch(locs, wiki)
    expect(prescored.map((r) => r.id)).toEqual(['a', 'b'])
    expect(tuples).toEqual([
      ['c', 'Maymont', 'park (Wikipedia ~9000 views/mo)'],
      ['d', 'Mama J’s', 'restaurant'],
    ])
  })
})
