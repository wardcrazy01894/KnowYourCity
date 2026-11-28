import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { GameState, Location } from '../types'
import {
  defaultState,
  loadState,
  saveState,
  type PersistedState,
} from './storage'
import { lineupHash } from './progress'
import { scoreGuess } from './scoring'
import {
  mergeServerStreak,
  roundsOf,
  gameFromDay,
  planSync,
  streakClaim,
  submitClaim,
  streakClaims,
  syncProgress,
  type ServerDay,
} from './sync'

/**
 * Cross-device sync, the pure part: given what this device has saved and what
 * the account has on the server, what should the device's save become?
 */

const place = (id: string, lat: number, lng: number): Location =>
  ({ id, name: id, lat, lng, category: 'landmark' }) as Location
const PLACES = [
  place('a', 27.77, -82.63),
  place('b', 27.78, -82.64),
  place('c', 27.79, -82.65),
  place('d', 27.76, -82.66),
  place('e', 27.75, -82.67),
]
const TODAY = '2026-11-12'
const YESTERDAY = '2026-11-11'
const LINEUP = lineupHash(PLACES)
const ROUNDS: ServerDay['rounds'] = [
  [27.77, -82.63, 100],
  [27.781, -82.64, 90],
  [27.792, -82.65, 80],
  [27.763, -82.66, 70],
  [27.754, -82.67, 60],
]
const DAY: ServerDay = {
  city: 'stpete',
  date: TODAY,
  lineup: LINEUP,
  score: 400,
  rounds: ROUNDS,
}

const finishedGame = (score = 50): GameState => ({
  dateKey: TODAY,
  locations: PLACES,
  roundIndex: 4,
  phase: 'finished',
  results: PLACES.map((t) => ({
    location: t,
    guess: { lat: t.lat + 0.01, lng: t.lng },
    distanceMeters: 1_110,
    score,
  })),
})
const state = (over: Partial<PersistedState> = {}): PersistedState => ({
  ...defaultState(),
  ...over,
})
const streak = (current: number, last: string | null, best = current) => ({
  current,
  best,
  lastPlayedDateKey: last,
})

describe('mergeServerStreak', () => {
  it('takes the longer streak when both last played the same day', () => {
    expect(
      mergeServerStreak(streak(5, TODAY), {
        current: 12,
        best: 12,
        last: TODAY,
      }),
    ).toEqual(streak(12, TODAY))
    expect(
      mergeServerStreak(streak(12, TODAY), {
        current: 5,
        best: 5,
        last: TODAY,
      }),
    ).toEqual(streak(12, TODAY))
  })
  it('follows the account when it played more recently (another device)', () => {
    expect(
      mergeServerStreak(streak(12, YESTERDAY), {
        current: 13,
        best: 13,
        last: TODAY,
      }),
    ).toEqual(streak(13, TODAY))
  })
  it('continues a run the server only partly knows', () => {
    // Local: 12 through yesterday. Server: a fresh "1" for today.
    expect(
      mergeServerStreak(streak(12, YESTERDAY), {
        current: 1,
        best: 1,
        last: TODAY,
      }),
    ).toEqual(streak(13, TODAY))
  })
  it('a lapsed local streak gives way; its best is kept', () => {
    expect(
      mergeServerStreak(streak(12, '2026-11-01'), {
        current: 2,
        best: 2,
        last: TODAY,
      }),
    ).toEqual(streak(2, TODAY, 12))
  })
  it('returns the SAME object when nothing changes, and survives junk', () => {
    const local = streak(12, TODAY)
    expect(
      mergeServerStreak(local, { current: 12, best: 12, last: TODAY }),
    ).toBe(local)
    expect(mergeServerStreak(local, null)).toBe(local)
    expect(
      mergeServerStreak(local, { current: -1, best: 2, last: 'nope' }),
    ).toBe(local)
  })
  it('a device that has never played takes the account streak', () => {
    expect(
      mergeServerStreak(streak(0, null, 0), {
        current: 12,
        best: 14,
        last: TODAY,
      }),
    ).toEqual(streak(12, TODAY, 14))
  })
})

describe('submitClaim', () => {
  const s = streak(5, TODAY, 9)
  const claim = { current: 5, best: 9, last: TODAY }
  it('an anonymous device vouches for its own streak', () => {
    expect(submitClaim({ streak: s })).toEqual(claim)
  })
  it('signed in: only a save that is this account’s (or nobody’s yet)', () => {
    expect(submitClaim({ streak: s }, 'spicy_al')).toEqual(claim)
    expect(submitClaim({ streak: s, owner: 'spicy_al' }, 'spicy_al')).toEqual(
      claim,
    )
    // Someone else's save on a shared device must not inflate this account.
    expect(
      submitClaim({ streak: s, owner: 'someone_else' }, 'spicy_al'),
    ).toBeUndefined()
  })
})

describe('streakClaim', () => {
  it('is the local streak in the wire shape; nothing for a device that never played', () => {
    expect(streakClaim(streak(5, TODAY, 9))).toEqual({
      current: 5,
      best: 9,
      last: TODAY,
    })
    expect(streakClaim(streak(0, null, 0))).toBeUndefined()
  })
})

describe('roundsOf / gameFromDay round-trip', () => {
  it('packs results as [lat, lng, score]', () => {
    const r = roundsOf(finishedGame().results)
    expect(r[0]).toEqual([27.78, -82.63, 50])
    expect(r).toHaveLength(5)
  })

  it('rebuilds the finished game another device played', () => {
    const g = gameFromDay(TODAY, PLACES, DAY)!
    expect(g.phase).toBe('finished')
    expect(g.dateKey).toBe(TODAY)
    expect(g.locations).toBe(PLACES)
    expect(g.results.map((r) => r.score)).toEqual([100, 90, 80, 70, 60])
    expect(g.results[1].guess).toEqual({ lat: 27.781, lng: -82.64 })
    // The distance is recomputed the way a round is scored (so a polygon
    // location shows its edge distance); the score is the stored one.
    expect(g.results[1].distanceMeters).toBeCloseTo(
      scoreGuess(PLACES[1], { lat: 27.781, lng: -82.64 }).distanceMeters,
    )
  })

  it('shows "0 m" for a pin inside a polygon location, as when it was played', () => {
    const park: Location = {
      ...PLACES[0],
      polygon: [
        [27.76, -82.64],
        [27.76, -82.62],
        [27.78, -82.62],
        [27.78, -82.64],
      ],
    }
    const places = [park, ...PLACES.slice(1)]
    const g = gameFromDay(TODAY, places, {
      ...DAY,
      lineup: lineupHash(places),
      rounds: [[27.775, -82.635, 100], ...ROUNDS!.slice(1)],
    })!
    expect(g.results[0].distanceMeters).toBe(0)
  })

  it('refuses a day it cannot show faithfully', () => {
    expect(gameFromDay(TODAY, PLACES, { ...DAY, rounds: null })).toBeNull()
    expect(gameFromDay(TODAY, PLACES, { ...DAY, score: 401 })).toBeNull()
    expect(gameFromDay(TODAY, PLACES, { ...DAY, lineup: 'other' })).toBeNull()
    expect(gameFromDay(YESTERDAY, PLACES, DAY)).toBeNull()
    expect(
      gameFromDay(TODAY, PLACES, { ...DAY, rounds: ROUNDS!.slice(0, 4) }),
    ).toBeNull()
    expect(
      gameFromDay(TODAY, PLACES, {
        ...DAY,
        rounds: [['x', 0, 100], ...ROUNDS!.slice(1)] as never,
      }),
    ).toBeNull()
  })
})

describe('planSync', () => {
  const me = (over = {}) => ({
    streak: { current: 12, best: 12, last: TODAY },
    days: [DAY],
    ...over,
  })

  it('a device that has not played today shows the day finished elsewhere', () => {
    const plan = planSync({
      state: state({ streak: streak(5, YESTERDAY) }),
      me: me(),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.gameReplaced).toBe(true)
    expect(plan.state.current?.phase).toBe('finished')
    expect(plan.state.current?.results.map((r) => r.score)).toEqual([
      100, 90, 80, 70, 60,
    ])
    expect(plan.state.streak).toEqual(streak(12, TODAY))
    expect(plan.state.history).toEqual([
      expect.objectContaining({
        dateKey: TODAY,
        totalScore: 400,
        lineup: LINEUP,
      }),
    ])
    expect(plan.unsent).toBeNull()
  })

  it('the account’s finished day also wins over a game only in progress here', () => {
    const inProgress: GameState = {
      ...finishedGame(),
      phase: 'guessing',
      roundIndex: 2,
      results: finishedGame().results.slice(0, 2),
    }
    const plan = planSync({
      state: state({ current: inProgress }),
      me: me(),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.gameReplaced).toBe(true)
    expect(plan.state.current?.phase).toBe('finished')
  })

  it('never swaps out a day this device already finished', () => {
    const mine = finishedGame()
    const s = state({ current: mine, streak: streak(12, TODAY) })
    const plan = planSync({
      state: s,
      me: me(),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.gameReplaced).toBe(false)
    expect(plan.state).toBe(s) // nothing to write
    expect(plan.unsent).toBeNull()
  })

  it('hands the account a day finished here that it does not have', () => {
    const mine = finishedGame()
    const plan = planSync({
      state: state({ current: mine, streak: streak(3, TODAY) }),
      me: me({ days: [], streak: null }),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.unsent).toEqual({
      dateKey: TODAY,
      lineup: LINEUP,
      score: 250,
      rounds: roundsOf(mine.results),
    })
    expect(plan.gameReplaced).toBe(false)
  })

  it('re-sends a day the server holds without its rounds (played before accounts)', () => {
    const plan = planSync({
      state: state({ current: finishedGame(), streak: streak(12, TODAY) }),
      me: me({ days: [{ ...DAY, rounds: null }] }),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.unsent).not.toBeNull()
  })

  it('ignores a server day for another date or another lineup', () => {
    const s = state()
    const plan = planSync({
      state: s,
      me: me({
        streak: null,
        days: [
          { ...DAY, date: YESTERDAY },
          { ...DAY, lineup: 'changed' },
        ],
      }),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.state).toBe(s)
    expect(plan.gameReplaced).toBe(false)
  })

  it('updates only the streak when that is all that differs', () => {
    const s = state({ streak: streak(5, YESTERDAY) })
    const plan = planSync({
      state: s,
      me: me({ days: [], streak: { current: 12, best: 12, last: YESTERDAY } }),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.gameReplaced).toBe(false)
    expect(plan.state.streak).toEqual(streak(12, YESTERDAY))
    expect(plan.state.current).toBeUndefined()
  })

  it('tolerates a worker that predates accounts (no streak, no days)', () => {
    const s = state({ streak: streak(5, TODAY) })
    const plan = planSync({
      state: s,
      me: {} as never,
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.state).toBe(s)
  })

  it('a streak the server did not count for today is still bumped once', () => {
    // The server's best-effort streak write failed: it has today's score but
    // its streak still ends yesterday.
    const plan = planSync({
      state: state(),
      me: me({ streak: { current: 4, best: 4, last: YESTERDAY } }),
      dateKey: TODAY,
      locations: PLACES,
    })
    expect(plan.state.streak).toEqual(streak(5, TODAY))
  })
})

describe('streakClaims', () => {
  beforeEach(() => {
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  it('is one claim per city this device has a streak in', () => {
    saveState('stpete', state({ streak: streak(7, TODAY) }))
    saveState('chicago', state({ streak: streak(2, YESTERDAY, 4) }))
    saveState('seattle', state())
    expect(streakClaims()).toEqual([
      { city: 'stpete', current: 7, best: 7, last: TODAY },
      { city: 'chicago', current: 2, best: 4, last: YESTERDAY },
    ])
  })
})

describe('syncProgress', () => {
  const TOKEN = 'f'.repeat(48)
  let bodies: Record<string, unknown>[]
  let me: Record<string, unknown>
  let status: number
  beforeEach(() => {
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    })
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    bodies = []
    me = { streaks: [], days: [] }
    status = 200
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)))
        const isMe = String(url).endsWith('/me')
        return {
          ok: status === 200,
          status,
          json: async () =>
            status !== 200
              ? { error: 'signed out' }
              : isMe
                ? { ok: true, username: 'spicy_al', name: 'Al', ...me }
                : { rank: 1, total: 1, streak: { current: 4, best: 4 } },
        }
      }),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })
  const run = (active = true) =>
    syncProgress({
      token: TOKEN,
      username: 'spicy_al',
      active: active
        ? { cityId: 'stpete', dateKey: TODAY, locations: PLACES }
        : undefined,
    })

  it('stamps an unowned save with the account it synced to', async () => {
    saveState('stpete', state({ streak: streak(7, TODAY) }))
    await run()
    expect(bodies[0].streaks).toEqual([
      { city: 'stpete', current: 7, best: 7, last: TODAY },
    ])
    expect(loadState('stpete').owner).toBe('spicy_al')
    expect(loadState('stpete').streak).toEqual(streak(7, TODAY))
  })

  it('never offers ANOTHER account’s streak or finished day as this one’s — in any city', async () => {
    // A shared device: the previous player's session was ended by the server
    // (so nothing was wiped), then someone else signed in.
    saveState(
      'stpete',
      state({
        owner: 'someone_else',
        streak: streak(12, TODAY),
        current: finishedGame(),
      }),
    )
    saveState(
      'chicago',
      state({ owner: 'someone_else', streak: streak(30, TODAY) }),
    )
    const r = await run()
    expect(bodies).toHaveLength(1) // /me only: no day handed over
    expect(bodies[0].streaks).toBeUndefined()
    const saved = loadState('stpete')
    expect(saved.streak.current).toBe(0)
    expect(saved.current).toBeUndefined()
    expect(saved.owner).toBe('spicy_al')
    expect(loadState('chicago').streak.current).toBe(0)
    // The mounted game must be replaced: it was the other player's.
    expect(r.gameReplaced).toBe(true)
  })

  it('brings every city’s streak over, and today’s finished game for the city in play', async () => {
    saveState('seattle', state({ streak: streak(2, YESTERDAY) }))
    me = {
      streaks: [
        { city: 'stpete', current: 12, best: 12, last: TODAY },
        { city: 'seattle', current: 3, best: 9, last: TODAY },
        { city: 'chicago', current: 5, best: 5, last: YESTERDAY },
        { city: 'atlantis', current: 5, best: 5, last: YESTERDAY },
      ],
      // Another city's result must never be taken for this one's.
      days: [{ ...DAY, city: 'seattle', score: 1 }, DAY],
    }
    const r = await run()
    expect(r).toMatchObject({ status: 'ok', changed: true, gameReplaced: true })
    const here = loadState('stpete')
    expect(here.current?.phase).toBe('finished')
    expect(here.streak).toEqual(streak(12, TODAY))
    expect(loadState('seattle').streak).toEqual(streak(3, TODAY, 9))
    expect(loadState('seattle').current).toBeUndefined()
    expect(loadState('seattle').owner).toBe('spicy_al')
    expect(loadState('chicago').streak).toEqual(streak(5, YESTERDAY))
    expect(localStorage.getItem('kyc:v1:atlantis')).toBeNull()
  })

  it('with no city in play (the picker) it syncs streaks only', async () => {
    me = {
      streaks: [{ city: 'stpete', current: 12, best: 12, last: TODAY }],
      days: [DAY],
    }
    const r = await run(false)
    expect(r).toMatchObject({
      status: 'ok',
      changed: true,
      gameReplaced: false,
    })
    expect(loadState('stpete').streak).toEqual(streak(12, TODAY))
    expect(loadState('stpete').current).toBeUndefined()
  })

  it('leaves a never-played city without a save', async () => {
    await run()
    expect(localStorage.getItem('kyc:v1:seattle')).toBeNull()
    // The city in play is stamped even while empty, so a day finished after
    // this sync is already known to be the account's.
    expect(loadState('stpete').owner).toBe('spicy_al')
  })

  it('hands the account a day finished here, once, under the city’s board', async () => {
    const mine = finishedGame()
    saveState('stpete', state({ current: mine, streak: streak(3, TODAY) }))
    await run()
    await run()
    const submits = bodies.filter((b) => 'score' in b)
    expect(submits).toHaveLength(1)
    expect(submits[0]).toMatchObject({
      city: 'stpete',
      date: TODAY,
      score: 250,
      lineup: LINEUP,
      token: TOKEN,
      rounds: roundsOf(mine.results),
    })
    // The submit's streak answer is folded back into the save.
    expect(loadState('stpete').streak).toEqual(streak(4, TODAY))
  })

  it('reports a session the server no longer knows, and an outage, without touching the save', async () => {
    saveState('stpete', state({ streak: streak(7, TODAY) }))
    status = 401
    expect((await run()).status).toBe('signed-out')
    status = 503
    expect(await run()).toMatchObject({ status: 'offline', changed: false })
    expect(loadState('stpete').owner).toBeUndefined()
  })
})
