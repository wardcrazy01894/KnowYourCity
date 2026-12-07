import { describe, it, expect } from 'vitest'
import { buildCityStats, buildStats, daysToUpload, RECENT_DAYS } from './stats'
import type { PersistedState } from './storage'

const state = (
  history: Array<[string, number, string?]>,
  streak = { current: 0, best: 0, lastPlayedDateKey: null as string | null },
): PersistedState => ({
  version: 1,
  history: history.map(([dateKey, totalScore, lineup]) => ({
    dateKey,
    totalScore,
    results: [],
    lineup,
  })),
  streak,
})

describe('buildCityStats', () => {
  it('counts days, average and best over finished days', () => {
    const s = buildCityStats(
      state([
        ['2026-12-01', 300],
        ['2026-12-02', 500],
        ['2026-12-04', 400],
      ]),
      '2026-12-04',
    )
    expect(s.played).toBe(3)
    expect(s.average).toBe(400)
    expect(s.best).toBe(500)
    expect(s.perfect).toBe(1)
  })

  it('counts a day replayed on a changed lineup once, at its best score', () => {
    const s = buildCityStats(
      state([
        ['2026-12-01', 200, 'a'],
        ['2026-12-01', 350, 'b'],
      ]),
      '2026-12-01',
    )
    expect(s.played).toBe(1)
    expect(s.average).toBe(350)
    expect(s.best).toBe(350)
  })

  it('shows the stored streak while it is alive (played today or yesterday)', () => {
    const streak = { current: 4, best: 9, lastPlayedDateKey: '2026-12-03' }
    expect(
      buildCityStats(state([['2026-12-03', 100]], streak), '2026-12-04'),
    ).toMatchObject({ currentStreak: 4, bestStreak: 9 })
    expect(
      buildCityStats(state([['2026-12-03', 100]], streak), '2026-12-03')
        .currentStreak,
    ).toBe(4)
  })

  it('shows a lapsed streak as 0 but keeps the best', () => {
    const streak = { current: 4, best: 9, lastPlayedDateKey: '2026-12-01' }
    expect(
      buildCityStats(state([['2026-12-01', 100]], streak), '2026-12-04'),
    ).toMatchObject({ currentStreak: 0, bestStreak: 9 })
  })

  it('lays out the last RECENT_DAYS days oldest first, null where not played', () => {
    const s = buildCityStats(
      state([
        ['2026-12-02', 410],
        ['2026-10-01', 123], // too old for the strip, still counted
      ]),
      '2026-12-04',
    )
    expect(s.recent).toHaveLength(RECENT_DAYS)
    expect(s.recent[RECENT_DAYS - 1]).toEqual({
      dateKey: '2026-12-04',
      score: null,
    })
    expect(s.recent[RECENT_DAYS - 3]).toEqual({
      dateKey: '2026-12-02',
      score: 410,
    })
    expect(s.recent[0].dateKey).toBe('2026-11-05')
    expect(s.recent.filter((d) => d.score !== null)).toHaveLength(1)
    expect(s.played).toBe(2)
  })

  it('is all zeros for a city never played', () => {
    expect(buildCityStats(state([]), '2026-12-04')).toMatchObject({
      played: 0,
      average: 0,
      best: 0,
      perfect: 0,
      currentStreak: 0,
      bestStreak: 0,
    })
  })
})

describe('buildStats', () => {
  it('lists only cities that were played, most-played first, with a summary', () => {
    const stats = buildStats([
      { id: 'a', short: 'A', todayKey: '2026-12-04', state: state([]) },
      {
        id: 'b',
        short: 'B',
        todayKey: '2026-12-04',
        state: state([['2026-12-04', 300]]),
      },
      {
        id: 'c',
        short: 'C',
        todayKey: '2026-12-04',
        state: state([
          ['2026-12-03', 500],
          ['2026-12-04', 400],
        ]),
      },
    ])
    expect(stats.cities.map((c) => c.id)).toEqual(['c', 'b'])
    expect(stats.summary).toEqual({
      games: 3,
      days: 2, // distinct calendar days across cities
      average: 400,
      best: 500,
      perfect: 1,
    })
  })

  it('has an empty summary when nothing was played', () => {
    const stats = buildStats([
      { id: 'a', short: 'A', todayKey: '2026-12-04', state: state([]) },
    ])
    expect(stats.cities).toEqual([])
    expect(stats.summary.games).toBe(0)
    expect(stats.summary.average).toBe(0)
  })
})

describe('account history joined in', () => {
  it('adds days played on other devices and never double-counts a shared day', () => {
    const s = buildCityStats(
      state([
        ['2026-12-03', 300],
        ['2026-12-04', 250],
      ]),
      '2026-12-04',
      [
        { date: '2026-12-02', score: 500 }, // only on another device
        { date: '2026-12-03', score: 300 }, // the same day, same score
        { date: '2026-12-04', score: 420 }, // same day, better on the server
      ],
    )
    expect(s.played).toBe(3)
    expect(s.best).toBe(500)
    expect(s.average).toBe(Math.round((500 + 300 + 420) / 3))
    expect(s.recent[RECENT_DAYS - 3]).toEqual({
      dateKey: '2026-12-02',
      score: 500,
    })
  })

  it('lists a city played only on another device, and sums it into the summary', () => {
    const stats = buildStats([
      {
        id: 'a',
        short: 'A',
        todayKey: '2026-12-04',
        state: state([]),
        serverDays: [{ date: '2026-12-04', score: 450 }],
      },
    ])
    expect(stats.cities.map((c) => c.id)).toEqual(['a'])
    expect(stats.summary).toMatchObject({ games: 1, days: 1, average: 450 })
  })
})

describe('daysToUpload — what this device adds to the account’s history', () => {
  const local = [
    {
      id: 'stpete',
      state: state([
        ['2026-12-03', 300],
        ['2026-06-20', 410],
        ['2026-12-04', 250],
      ]),
    },
    { id: 'seattle', state: state([['2026-07-01', 500]]) },
  ]

  it('sends days the server lacks or has lower, oldest first, and nothing it already has', () => {
    expect(
      daysToUpload(local, [
        { city: 'stpete', date: '2026-12-03', score: 300 }, // same: skip
        { city: 'stpete', date: '2026-12-04', score: 100 }, // lower: send ours
        { city: 'seattle', date: '2026-07-01', score: 500 }, // same: skip
      ]),
    ).toEqual([
      ['stpete', '2026-06-20', 410],
      ['stpete', '2026-12-04', 250],
    ])
  })

  it('sends nothing when the server already has everything at least as good', () => {
    expect(
      daysToUpload(local, [
        { city: 'stpete', date: '2026-12-03', score: 300 },
        { city: 'stpete', date: '2026-06-20', score: 500 },
        { city: 'stpete', date: '2026-12-04', score: 250 },
        { city: 'seattle', date: '2026-07-01', score: 500 },
      ]),
    ).toEqual([])
  })

  it('counts a day replayed on a changed lineup once, at its best', () => {
    expect(
      daysToUpload(
        [
          {
            id: 'stpete',
            state: state([
              ['2026-12-01', 200, 'a'],
              ['2026-12-01', 350, 'b'],
            ]),
          },
        ],
        [],
      ),
    ).toEqual([['stpete', '2026-12-01', 350]])
  })
})
