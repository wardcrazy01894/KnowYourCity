import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ordinal,
  percentile,
  formatStanding,
  getClientId,
  buildSubmitPayload,
  readStanding,
  submitDailyScore,
  fetchLeaderboard,
  refreshStanding,
  buildLeaderboardRows,
  mergeStreak,
  PERCENTILE_MIN_TOTAL,
} from './leaderboard'
import { log } from './log'

/**
 * Minimal in-memory localStorage stub — vitest runs in the node environment (no
 * DOM), so we install a Storage-shaped object on globalThis (mirrors
 * storage.test.ts). Each test gets a fresh one.
 */
function makeStorageStub(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v))
    },
    removeItem: (k: string) => {
      map.delete(k)
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    clear: () => map.clear(),
  } as Storage
}

beforeEach(() => {
  vi.stubGlobal('localStorage', makeStorageStub())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ordinal', () => {
  it('handles the common cases', () => {
    expect(ordinal(1)).toBe('1st')
    expect(ordinal(2)).toBe('2nd')
    expect(ordinal(3)).toBe('3rd')
    expect(ordinal(4)).toBe('4th')
    expect(ordinal(21)).toBe('21st')
    expect(ordinal(102)).toBe('102nd')
  })
  it('handles the 11–13 teens exception', () => {
    expect(ordinal(11)).toBe('11th')
    expect(ordinal(12)).toBe('12th')
    expect(ordinal(13)).toBe('13th')
    expect(ordinal(111)).toBe('111th')
  })
})

describe('percentile', () => {
  it('puts the top of the field at a small percent, clamped to ≥1', () => {
    expect(percentile(1, 100)).toBe(1)
    expect(percentile(50, 100)).toBe(50)
    expect(percentile(1, 1)).toBe(100)
  })
})

describe('formatStanding', () => {
  it('celebrates the first finisher (total 1)', () => {
    expect(formatStanding({ rank: 1, total: 1 })).toMatch(/first to finish/i)
  })
  it('shows plain rank for a small field (no noisy percentile)', () => {
    const s = formatStanding({ rank: 3, total: 7 })
    expect(s).toBe('You placed 3rd of 7 today')
    expect(s).not.toMatch(/top/)
  })
  it('adds a percentile once the field is large enough', () => {
    const s = formatStanding({ rank: 5, total: PERCENTILE_MIN_TOTAL })
    expect(s).toMatch(/of 20 today · top \d+%/)
  })
})

describe('getClientId', () => {
  it('mints a stable id and reuses it across calls', () => {
    const a = getClientId()
    const b = getClientId()
    expect(a).toBe(b)
    expect(a.length).toBeGreaterThanOrEqual(8)
  })
})

describe('buildSubmitPayload', () => {
  it('carries city/date/score + the anonymous clientId (no names/PII)', () => {
    const p = buildSubmitPayload({
      cityId: 'stpete',
      dateKey: '2026-06-15',
      score: 420,
      lineup: 'abc123',
      official: true,
    })
    expect(p).toMatchObject({
      city: 'stpete',
      date: '2026-06-15',
      score: 420,
      lineup: 'abc123',
    })
    expect(p.clientId).toBe(getClientId())
    // Nothing that could identify a person.
    expect(JSON.stringify(p)).not.toMatch(/name|email/i)
  })
})

describe('submitDailyScore', () => {
  const args = {
    cityId: 'stpete',
    dateKey: '2026-06-15',
    score: 420,
    lineup: 'abc123',
    official: true,
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('does NOT submit a non-official game (shuffle / date override)', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const r = await submitDailyScore({ ...args, official: false })
    expect(r).toBeNull()
    expect(f).not.toHaveBeenCalled()
  })

  it('does NOT submit when no endpoint is configured', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', '')
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    expect(await submitDailyScore(args)).toBeNull()
    expect(f).not.toHaveBeenCalled()
  })

  it('submits an official game and returns + caches the standing', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    const f = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, rank: 3, total: 47 }),
    }))
    vi.stubGlobal('fetch', f)

    const r = await submitDailyScore(args)
    expect(r).toEqual({ rank: 3, total: 47 })
    expect(f).toHaveBeenCalledOnce()
    // Cached per (city, date, lineup) so a reload won't re-POST.
    expect(readStanding('stpete', '2026-06-15', 'abc123')).toEqual({
      rank: 3,
      total: 47,
    })

    await submitDailyScore(args)
    expect(f).toHaveBeenCalledOnce() // still once — served from cache
  })

  it('re-POSTs when the lineup changed (a replay adds its own row)', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    const f = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, rank: 5, total: 48 }),
    }))
    vi.stubGlobal('fetch', f)

    await submitDailyScore(args) // lineup 'abc123'
    expect(f).toHaveBeenCalledOnce()
    // Same day, DIFFERENT lineup → cache miss → a second POST (a new board row).
    await submitDailyScore({ ...args, lineup: 'def456', score: 380 })
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('resolves null (never throws) when the request fails', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    expect(await submitDailyScore(args)).toBeNull()
  })

  it('logs a warning with the server status + reason when a submit is rejected', async () => {
    // The exact diagnosis we lacked for the negative-lineup 400: surface the
    // status AND the server's error body so it shows up in window.kycDumpLogs().
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: 'invalid lineup' }),
      })),
    )
    const warn = vi.spyOn(log, 'warn')
    expect(await submitDailyScore(args)).toBeNull()
    const call = warn.mock.calls.find((c) => /reject/i.test(String(c[1])))
    expect(call).toBeTruthy()
    expect(JSON.stringify(call?.[2])).toMatch(/400/)
    expect(JSON.stringify(call?.[2])).toMatch(/invalid lineup/)
  })

  it('logs a warning when a submit throws (offline)', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    const warn = vi.spyOn(log, 'warn')
    expect(await submitDailyScore(args)).toBeNull()
    const call = warn.mock.calls.find((c) => /network/i.test(String(c[1])))
    expect(call).toBeTruthy()
    expect(JSON.stringify(call?.[2])).toMatch(/offline/)
  })

  it('parses the server streak into the standing when present', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          rank: 2,
          total: 10,
          streak: { current: 4, best: 7 },
        }),
      })),
    )
    const r = await submitDailyScore(args)
    expect(r).toEqual({ rank: 2, total: 10, streak: { current: 4, best: 7 } })
  })
})

describe('buildLeaderboardRows', () => {
  it('ranks highest-first with ties sharing a rank (competition ranking)', () => {
    expect(buildLeaderboardRows([420, 480, 480, 300])).toEqual([
      { rank: 1, score: 480, name: '', streak: 0, rounds: null, you: false },
      { rank: 1, score: 480, name: '', streak: 0, rounds: null, you: false },
      { rank: 3, score: 420, name: '', streak: 0, rounds: null, you: false },
      { rank: 4, score: 300, name: '', streak: 0, rounds: null, you: false },
    ])
  })

  it('carries each streak on its row, in rank order', () => {
    expect(
      buildLeaderboardRows([420, 480, 300], [], [3, 12]).map((r) => [
        r.score,
        r.streak,
      ]),
    ).toEqual([
      [480, 12],
      [420, 3],
      [300, 0],
    ])
  })

  it('flags the first row matching the viewer’s score as "you"', () => {
    const rows = buildLeaderboardRows([480, 420, 420], [420])
    expect(rows.filter((r) => r.you)).toHaveLength(1)
    expect(rows.find((r) => r.you)).toMatchObject({ rank: 2, score: 420 })
  })

  it('marks nobody when the viewer’s score is absent', () => {
    expect(buildLeaderboardRows([480, 420], [333]).some((r) => r.you)).toBe(
      false,
    )
  })

  // The live board is one-row-per-device now (per-client best), so a viewer
  // passes at most ONE score — but buildLeaderboardRows deliberately keeps its
  // multiset capability as a safety net (see its docstring). These pin that
  // RETAINED capability, not a scenario the deduped board can still produce.
  it('flags both of the viewer’s scores when they have two entries', () => {
    const rows = buildLeaderboardRows([480, 420, 380, 300], [420, 380])
    expect(rows.filter((r) => r.you).map((r) => r.score)).toEqual([420, 380])
  })

  it('flags exactly N rows when the viewer has N tied entries', () => {
    const rows = buildLeaderboardRows([480, 380, 380, 380], [380, 380])
    expect(rows.filter((r) => r.you)).toHaveLength(2)
  })
})

describe('refreshStanding', () => {
  it('refreshes total and recomputes the exact rank for an uncapped field', () => {
    // Cached "2nd of 3" from the morning; the board now has everyone (uncapped)
    // and more players. Your 460 has two higher scores → 3rd.
    const r = refreshStanding(
      { rank: 2, total: 3 },
      { total: 5, scores: [500, 480, 460, 440, 420] },
      460,
    )
    expect(r).toEqual({ rank: 3, total: 5 })
  })

  it('never shows a rank beyond the field, or a field that shrank', () => {
    // The board read comes from a snapshot up to ten minutes old. I finished
    // 161st of 161; the snapshot still says 141 players.
    expect(
      refreshStanding(
        { rank: 161, total: 161 },
        { total: 141, scores: [500, 490, 480] },
        10,
      ),
    ).toEqual({ rank: 161, total: 161 })
    // And never below the rank, whatever the cached total was.
    expect(
      refreshStanding({ rank: 9, total: 3 }, { total: 5, scores: [500] }, 10),
    ).toEqual({ rank: 9, total: 9 })
  })

  it('keeps the cached streak while refreshing the numbers', () => {
    const r = refreshStanding(
      { rank: 1, total: 1, streak: { current: 4, best: 7 } },
      { total: 2, scores: [500, 480] },
      500,
    )
    expect(r.streak).toEqual({ current: 4, best: 7 })
    expect(r).toMatchObject({ rank: 1, total: 2 })
  })

  it('computes the exact rank when the score reaches into a capped window', () => {
    // Server returned only the top 3 of 200, but your 460 == the smallest
    // returned, so every higher score is in the window → rank is exact.
    const r = refreshStanding(
      { rank: 1, total: 50 },
      { total: 200, scores: [500, 480, 460] },
      460,
    )
    expect(r).toEqual({ rank: 3, total: 200 })
  })

  it('keeps the cached rank when the player is below a capped window', () => {
    // Top-3 of 200 returned; your 300 is below the smallest returned (460), so an
    // exact rank can't be derived — keep the cached submit rank, refresh total.
    const r = refreshStanding(
      { rank: 150, total: 80 },
      { total: 200, scores: [500, 480, 460] },
      300,
    )
    expect(r).toEqual({ rank: 150, total: 200 })
  })

  it('floors the fallback rank at the returned window size + 1', () => {
    const r = refreshStanding(
      { rank: 2, total: 10 }, // implausibly good for a below-window score
      { total: 200, scores: [500, 480, 460] },
      300,
    )
    expect(r.rank).toBe(4) // 3 returned → at best 4th
    expect(r.total).toBe(200)
  })
})

describe('fetchLeaderboard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('logs a warning with the status when a read is rejected', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 503, json: async () => null })),
    )
    const warn = vi.spyOn(log, 'warn')
    expect(await fetchLeaderboard('stpete', '2026-06-15')).toBeNull()
    const call = warn.mock.calls.find((c) => /reject/i.test(String(c[1])))
    expect(call).toBeTruthy()
    expect(JSON.stringify(call?.[2])).toMatch(/503/)
  })

  it('logs a warning when a read throws (offline)', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    const warn = vi.spyOn(log, 'warn')
    expect(await fetchLeaderboard('stpete', '2026-06-15')).toBeNull()
    const call = warn.mock.calls.find((c) => /network/i.test(String(c[1])))
    expect(call).toBeTruthy()
    expect(JSON.stringify(call?.[2])).toMatch(/offline/)
  })

  it('returns null when no endpoint is configured', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', '')
    expect(await fetchLeaderboard('stpete', '2026-06-15')).toBeNull()
  })

  it('asks as this viewer first: a POST to /board carrying city, date, device id and token — never in the URL', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({
        ok: true,
        total: 3,
        scores: [480, 480, 300],
        names: ['', '', ''],
        streaks: [0, 0, 0],
        you: { index: 1, rank: 1, score: 480 },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const data = await fetchLeaderboard('stpete', '2026-06-15', 'tok-123')
    expect(data?.you).toEqual({ index: 1, rank: 1, score: 480 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://lb.example/board')
    expect(url).not.toContain('tok-123')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      city: 'stpete',
      date: '2026-06-15',
      token: 'tok-123',
      clientId: expect.any(String),
    })
  })

  it('keeps `you` on the right row when a malformed score above it is dropped', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          total: 3,
          scores: [500, 'junk', 480],
          you: { index: 2, rank: 2, score: 480 },
        }),
      })),
    )
    const data = await fetchLeaderboard('stpete', '2026-06-15')
    expect(data?.scores).toEqual([500, 480])
    expect(data?.you).toEqual({ index: 1, rank: 2, score: 480 })
  })

  it('passes on "not on the board" (you: null) and "placed below the list" (index: null)', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    const answer = (you: unknown) =>
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: true,
          json: async () => ({ total: 200, scores: [500], you }),
        })),
      )
    answer(null)
    expect((await fetchLeaderboard('stpete', '2026-06-15'))?.you).toBeNull()
    answer({ index: null, rank: 150, score: 120 })
    expect((await fetchLeaderboard('stpete', '2026-06-15'))?.you).toEqual({
      index: null,
      rank: 150,
      score: 120,
    })
  })

  it('falls back to the anonymous GET (city/date query params) when the worker predates /board', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        urls.push(url)
        // An old worker reads the POST as a (bad) score submission.
        if (init?.method === 'POST')
          return { ok: false, status: 400, json: async () => ({}) }
        return {
          ok: true,
          json: async () => ({ total: 9, scores: [500, 480] }),
        }
      }),
    )
    const data = await fetchLeaderboard('stpete', '2026-06-15')
    // A worker from before accounts sends no names: every row is anonymous.
    // One from before board streaks sends none either: every streak is 0.
    expect(data).toEqual({
      total: 9,
      scores: [500, 480],
      names: ['', ''],
      streaks: [0, 0],
      rounds: [null, null],
    })
    // …and it says nothing about who the viewer is.
    expect(data && 'you' in data).toBe(false)
    expect(urls[1]).toContain('city=stpete')
    expect(urls[1]).toContain('date=2026-06-15')
  })

  it('keeps each streak paired with its score, and reads a malformed one as 0', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          total: 6,
          scores: [500, 'junk', 480, 460, 440, 420],
          streaks: [12, 99, 3, '7', -2, 2.5],
        }),
      })),
    )
    expect(await fetchLeaderboard('stpete', '2026-06-15')).toEqual({
      total: 6,
      scores: [500, 480, 460, 440, 420],
      names: ['', '', '', '', ''],
      streaks: [12, 3, 0, 0, 0],
      rounds: [null, null, null, null, null],
    })
  })

  it('keeps each display name paired with its score and its streak', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          total: 3,
          scores: [500, 'junk', 480],
          names: ['Spicy Al', 'Dropped', 7],
          streaks: [12, 99, 3],
        }),
      })),
    )
    expect(await fetchLeaderboard('stpete', '2026-06-15')).toEqual({
      total: 3,
      scores: [500, 480],
      names: ['Spicy Al', ''],
      streaks: [12, 3],
      rounds: [null, null],
    })
  })

  it('resolves null (never throws) on a failed request', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example/')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    expect(await fetchLeaderboard('stpete', '2026-06-15')).toBeNull()
  })
})

describe('signed-in submissions', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })
  const args = {
    cityId: 'stpete',
    dateKey: '2026-06-15',
    score: 420,
    lineup: 'abc123',
    official: true,
  }

  it('the payload carries the session token and the rounds', () => {
    const rounds: [number, number, number][] = [[27.77, -82.63, 100]]
    const p = buildSubmitPayload({ ...args, token: 'f'.repeat(48), rounds })
    expect(p.token).toBe('f'.repeat(48))
    expect(p.rounds).toEqual(rounds)
  })

  it('the payload carries the device’s own streak, for the server to reconcile', () => {
    const streak = { current: 5, best: 9, last: '2026-11-12' }
    expect(buildSubmitPayload({ ...args, streak }).streak).toEqual(streak)
  })

  it('`force` re-posts past a cached standing (handing a day to the account)', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    const f = vi.fn(async () => ({
      ok: true,
      json: async () => ({ rank: 1, total: 1 }),
    }))
    vi.stubGlobal('fetch', f)
    await submitDailyScore(args)
    await submitDailyScore(args) // cached: no second POST
    expect(f).toHaveBeenCalledTimes(1)
    await submitDailyScore({ ...args, force: true })
    expect(f).toHaveBeenCalledTimes(2)
  })
})

describe('buildLeaderboardRows with the server’s `you`', () => {
  it('flags exactly the row the server pointed at, among tied anonymous rows', () => {
    // Three anonymous 480s: score matching alone would flag the FIRST.
    const rows = buildLeaderboardRows([480, 480, 480], [480], [], [], '', 2)
    expect(rows.map((r) => r.you)).toEqual([false, false, true])
  })

  it('flags nobody when the server says the viewer is not in the list — even if a score matches', () => {
    const rows = buildLeaderboardRows([480, 300], [480], [], [], 'Al', null)
    expect(rows.some((r) => r.you)).toBe(false)
  })

  it('needs no score from the caller', () => {
    const rows = buildLeaderboardRows([500, 480], [], [], ['A', 'B'], '', 1)
    expect(rows.map((r) => r.you)).toEqual([false, true])
  })
})

describe('buildLeaderboardRows with names', () => {
  it('carries each name and streak on its row, in rank order', () => {
    expect(
      buildLeaderboardRows([420, 480], [], [3, 12], ['Late Larry', 'Spicy Al']),
    ).toEqual([
      {
        rank: 1,
        score: 480,
        name: 'Spicy Al',
        streak: 12,
        rounds: null,
        you: false,
      },
      {
        rank: 2,
        score: 420,
        name: 'Late Larry',
        streak: 3,
        rounds: null,
        you: false,
      },
    ])
  })
  it('among tied scores, highlights the row with the viewer’s own name', () => {
    const rows = buildLeaderboardRows(
      [480, 480, 480],
      [480],
      [],
      ['', 'Stranger', 'Spicy Al'],
      'Spicy Al',
    )
    expect(rows.map((r) => r.you)).toEqual([false, false, true])
  })
  it('falls back to the first equal score when the name is not on the list', () => {
    const rows = buildLeaderboardRows(
      [480, 480],
      [480],
      [],
      ['', ''],
      'Spicy Al',
    )
    expect(rows.map((r) => r.you)).toEqual([true, false])
  })
  it('signed in but not on the list by name: an unnamed tied row, never a named stranger', () => {
    // Renamed since the board was read, or signed in after finishing.
    const rows = buildLeaderboardRows(
      [480, 480],
      [480],
      [],
      ['Stranger', ''],
      'Spicy Al',
    )
    expect(rows.map((r) => r.you)).toEqual([false, true])
    expect(
      buildLeaderboardRows([480], [480], [], ['Stranger'], 'Spicy Al')[0].you,
    ).toBe(false)
  })
  it('anonymous viewer: a named row with the same score is someone else', () => {
    const rows = buildLeaderboardRows([480, 480], [480], [], ['Stranger', ''])
    expect(rows.map((r) => r.you)).toEqual([false, true])
  })
})

describe('mergeStreak (the streak a signed-in player is shown)', () => {
  it('shows the larger of local and server per field, and local alone without a server value', () => {
    expect(
      mergeStreak({ current: 30, best: 30 }, { current: 1, best: 1 }),
    ).toEqual({ current: 30, best: 30 })
    expect(
      mergeStreak({ current: 2, best: 9 }, { current: 5, best: 5 }),
    ).toEqual({ current: 5, best: 9 })
    expect(mergeStreak({ current: 3, best: 4 }, null)).toEqual({
      current: 3,
      best: 4,
    })
  })
})

describe('per-round scores on the board', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })
  const board = (extra: object) => ({
    ok: true,
    total: 2,
    scores: [400, 300],
    names: ['Al', ''],
    streaks: [0, 0],
    you: null,
    ...extra,
  })
  const serve = (body: unknown) => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', 'https://lb.example')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
    )
  }

  it('fetchLeaderboard keeps each row’s round scores paired with its score', async () => {
    serve(
      board({
        rounds: [
          [100, 100, 100, 60, 40],
          [80, 70, 60, 50, 40],
        ],
      }),
    )
    expect((await fetchLeaderboard('stpete', '2026-06-15'))?.rounds).toEqual([
      [100, 100, 100, 60, 40],
      [80, 70, 60, 50, 40],
    ])
  })

  it('drops round scores that are malformed or do not add up to the row’s score', async () => {
    serve(
      board({
        rounds: [
          [100, 100, 100, 100, 100],
          [80, 70, 60, 50, '40'],
        ],
      }),
    )
    expect((await fetchLeaderboard('stpete', '2026-06-15'))?.rounds).toEqual([
      null,
      null,
    ])
  })

  it('an older worker (no rounds) reads as none for every row', async () => {
    serve(board({}))
    expect((await fetchLeaderboard('stpete', '2026-06-15'))?.rounds).toEqual([
      null,
      null,
    ])
  })

  it('buildLeaderboardRows carries each row’s rounds through the sort', () => {
    const rows = buildLeaderboardRows([300, 400], [], [], [], '', null, [
      [80, 70, 60, 50, 40],
      null,
    ])
    expect(rows.map((r) => r.rounds)).toEqual([null, [80, 70, 60, 50, 40]])
    expect(buildLeaderboardRows([300])[0].rounds).toBeNull()
  })
})
