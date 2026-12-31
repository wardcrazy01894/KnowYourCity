import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import handler from './leaderboard.mjs'
import { dateKeyFor, previousDateKey } from './leaderboard-lib.mjs'

/**
 * Handler-level tests for the leaderboard Worker's `fetch`. Pure helpers live in
 * leaderboard.test.mjs; here we drive the whole request path with a mocked `env`
 * (a fake D1 + KV rate limiter) and a mocked global `fetch` (Turnstile), so the
 * abuse-control branches (fail-closed, origin allowlist, rate limit, size cap,
 * Turnstile, validation, D1 outage) can't regress silently.
 */

const ORIGIN = 'https://knowyourcity.gg'
// A real "today" for St. Pete so the date-window check passes whenever this runs.
const TODAY = dateKeyFor(new Date(), 'America/New_York')
const CLIENT = '3f1a9c2e-7b4d-4e1a-9c2e-7b4d4e1a9c2e'

// The standing row the submit reads back (STANDING_SQL): the day's running
// counts and the player's own best. `better` players sit above the 420 that
// goodBody() submits, the rest of `total` tie it.
const standingRow = ({ better, total }) => ({
  counts: JSON.stringify({
    ...(better ? { s500: better } : {}),
    s420: total - better,
  }),
  best: 420,
})

// Fake D1: batch() returns [upsertResult, standingResult]; the standing row is
// configurable so we can assert rank = better + 1. run() serves the board
// snapshot drop that follows a submit.
const fakeDB = (rank = { better: 2, total: 10 }) => {
  const stmt = {
    bind: () => stmt,
    run: async () => ({ meta: { changes: 0 } }),
  }
  return {
    prepare: vi.fn(() => stmt),
    batch: vi.fn(async () => [
      { results: [] },
      { results: [standingRow(rank)] },
    ]),
  }
}

// Fake D1 for the GET view path: no stored snapshot, so the list is rebuilt
// (all() → the list rows) and stored (run()); first() answers the snapshot
// read (no `payload` → rebuild) and the day's running counts, `total`
// players.
const fakeViewDB = (scores = [480, 455, 420], total = scores.length) => {
  const stmt = {
    bind: () => stmt,
    first: async () => ({ counts: JSON.stringify({ s100: total }) }),
    all: async () => ({ results: scores.map((s) => ({ score: s })) }),
    run: async () => ({ meta: { changes: 1 } }),
  }
  return { prepare: vi.fn(() => stmt) }
}

// Fake D1 that also serves the streak read/write (first/run), so the POST path
// returns a streak. `prevStreak` is the stored row (or null for first play).
const fakeDBWithStreak = (
  rank = { better: 2, total: 7 },
  prevStreak = null,
) => {
  const stmt = {
    bind: () => stmt,
    first: async () => prevStreak,
    run: async () => ({ meta: { changes: 1 } }),
  }
  return {
    prepare: vi.fn(() => stmt),
    batch: vi.fn(async () => [
      { results: [] },
      { results: [standingRow(rank)] },
    ]),
  }
}

// KV stub for the per-IP rate limiter fallback (env.RL).
const kv = (count = 0) => ({
  get: vi.fn(async () => (count ? String(count) : null)),
  put: vi.fn(async () => {}),
})

const makeEnv = (over = {}) => ({
  ALLOWED_ORIGIN: ORIGIN,
  DB: fakeDB(),
  RL: kv(0), // an anti-abuse control present -> not fail-closed
  ...over,
})

const post = (body, { origin = ORIGIN, headers = {} } = {}) =>
  new Request('https://worker.example/', {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.7',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const goodBody = (over = {}) => ({
  city: 'stpete',
  date: TODAY,
  score: 420,
  clientId: CLIENT,
  ...over,
})

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      if (String(url).includes('siteverify'))
        return { json: async () => ({ success: globalThis.__turnstileOk }) }
      throw new Error('unexpected fetch ' + url)
    }),
  )
  globalThis.__turnstileOk = true
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete globalThis.__turnstileOk
})

describe('leaderboard worker handler', () => {
  it('answers CORS preflight (OPTIONS) advertising GET + POST', async () => {
    const res = await handler.fetch(
      new Request('https://worker.example/', {
        method: 'OPTIONS',
        headers: { Origin: ORIGIN },
      }),
      makeEnv(),
    )
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('GET')
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST')
  })

  it('rejects an unsupported method (PUT) with 405', async () => {
    const res = await handler.fetch(
      new Request('https://worker.example/', {
        method: 'PUT',
        headers: { Origin: ORIGIN },
      }),
      makeEnv(),
    )
    expect(res.status).toBe(405)
  })

  const get = (qs, { origin = ORIGIN } = {}) =>
    new Request(`https://worker.example/?${qs}`, {
      method: 'GET',
      headers: { Origin: origin, 'CF-Connecting-IP': '203.0.113.7' },
    })

  it('GET returns the day’s top scores + total for a known city', async () => {
    const env = makeEnv({ DB: fakeViewDB([480, 455, 420], 12) })
    const res = await handler.fetch(get(`city=stpete&date=${TODAY}`), env)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      total: 12,
      scores: [480, 455, 420],
      // Anonymous devices have no name ('' → the board shows none).
      names: ['', '', ''],
      // No streak row → 0 (the board shows a streak only above 1).
      streaks: [0, 0, 0],
      // No stored round detail → none to show.
      rounds: [null, null, null],
    })
  })

  it('GET rejects an unknown city with 400', async () => {
    const res = await handler.fetch(
      get(`city=atlantis&date=${TODAY}`),
      makeEnv({ DB: fakeViewDB() }),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/unknown city/)
  })

  it('GET rejects a malformed date with 400', async () => {
    const res = await handler.fetch(
      get('city=stpete&date=nope'),
      makeEnv({ DB: fakeViewDB() }),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/invalid date/)
  })

  it('GET is rate-limited too (shared per-IP budget)', async () => {
    const res = await handler.fetch(
      get(`city=stpete&date=${TODAY}`),
      makeEnv({ RL: kv(30), DB: fakeViewDB() }),
    )
    expect(res.status).toBe(429)
  })

  it('fails CLOSED (503) when no rate-limit or Turnstile is configured', async () => {
    const res = await handler.fetch(
      post(goodBody()),
      makeEnv({ RL: undefined }),
    )
    expect(res.status).toBe(503)
  })

  it('rejects a disallowed Origin with 403', async () => {
    const res = await handler.fetch(
      post(goodBody(), { origin: 'https://evil.example' }),
      makeEnv(),
    )
    expect(res.status).toBe(403)
  })

  it('returns 503 when the D1 binding is missing', async () => {
    const res = await handler.fetch(
      post(goodBody()),
      makeEnv({ DB: undefined }),
    )
    expect(res.status).toBe(503)
  })

  it('rejects an oversized body (413) via Content-Length', async () => {
    const res = await handler.fetch(
      post(goodBody(), { headers: { 'Content-Length': '999999' } }),
      makeEnv(),
    )
    expect(res.status).toBe(413)
  })

  it('rate-limits per IP (429) once the KV counter is at the cap', async () => {
    const res = await handler.fetch(post(goodBody()), makeEnv({ RL: kv(30) }))
    expect(res.status).toBe(429)
  })

  it('rejects invalid JSON with 400', async () => {
    const res = await handler.fetch(post('{ not json'), makeEnv())
    expect(res.status).toBe(400)
  })

  it('rejects a failed Turnstile check with 403 (when configured)', async () => {
    globalThis.__turnstileOk = false
    const res = await handler.fetch(
      post(goodBody({ turnstileToken: 'tok' })),
      makeEnv({ TURNSTILE_SECRET: 'secret' }),
    )
    expect(res.status).toBe(403)
  })

  it('rejects an unknown city with 400', async () => {
    const res = await handler.fetch(
      post(goodBody({ city: 'atlantis' })),
      makeEnv(),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/unknown city/)
  })

  it('rejects an out-of-window date with 400', async () => {
    const res = await handler.fetch(
      post(goodBody({ date: '2020-01-01' })),
      makeEnv(),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/date out of range/)
  })

  it('rejects an out-of-range score with 400', async () => {
    const res = await handler.fetch(post(goodBody({ score: 9999 })), makeEnv())
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/invalid score/)
  })

  it('returns 200 with rank = better + 1 and total on the happy path', async () => {
    const env = makeEnv({ DB: fakeDB({ better: 2, total: 47 }) })
    const res = await handler.fetch(post(goodBody()), env)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, rank: 3, total: 47 })
    // The day's row was upserted + ranked in one atomic batch.
    expect(env.DB.batch).toHaveBeenCalledOnce()
    expect(env.DB.prepare.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('returns a starting streak of 1 for a first-ever play', async () => {
    const env = makeEnv({ DB: fakeDBWithStreak({ better: 0, total: 1 }, null) })
    const res = await handler.fetch(post(goodBody()), env)
    expect(await res.json()).toEqual({
      ok: true,
      rank: 1,
      total: 1,
      streak: { current: 1, best: 1 },
    })
  })

  it('increments the streak when yesterday was played', async () => {
    const prev = {
      current: 3,
      best: 4,
      last_played_date: previousDateKey(TODAY),
    }
    const env = makeEnv({ DB: fakeDBWithStreak({ better: 1, total: 9 }, prev) })
    const res = await handler.fetch(post(goodBody()), env)
    expect((await res.json()).streak).toEqual({ current: 4, best: 4 })
  })

  it('still returns the standing if the streak write fails (best-effort)', async () => {
    // batch (score+rank) works, but the streak statement throws.
    const db = fakeDBWithStreak({ better: 2, total: 7 }, null)
    db.prepare = vi.fn(() => ({
      bind: () => ({
        first: async () => {
          throw new Error('streak D1 error')
        },
        run: async () => ({}),
      }),
    }))
    // Restore batch for the score path.
    db.batch = vi.fn(async () => [
      { results: [] },
      { results: [standingRow({ better: 2, total: 7 })] },
    ])
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res = await handler.fetch(post(goodBody()), makeEnv({ DB: db }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ ok: true, rank: 3, total: 7 })
    expect(body.streak).toBeUndefined()
    // A persistent streak failure must be visible even though it's best-effort.
    expect(spy).toHaveBeenCalled()
    expect(JSON.stringify(spy.mock.calls)).toMatch(/streak/i)
    spy.mockRestore()
  })

  it('ranks a lone player 1st of 1', async () => {
    const env = makeEnv({ DB: fakeDB({ better: 0, total: 1 }) })
    const res = await handler.fetch(post(goodBody()), env)
    expect(await res.json()).toEqual({ ok: true, rank: 1, total: 1 })
  })

  it('degrades to 503 (not 500) when D1 throws, and logs the failure', async () => {
    const broken = fakeDB()
    broken.batch = vi.fn(async () => {
      throw new Error('D1_ERROR')
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await handler.fetch(post(goodBody()), makeEnv({ DB: broken }))
    expect(res.status).toBe(503)
    // The 503 must not be silent — a D1 outage has to be diagnosable from logs.
    expect(spy).toHaveBeenCalled()
    const logged = JSON.stringify(spy.mock.calls)
    expect(logged).toMatch(/submit/i)
    expect(logged).toMatch(/D1_ERROR/)
    expect(logged).toMatch(/stpete/)
    spy.mockRestore()
  })

  it('logs the failure when the GET board read throws', async () => {
    const broken = fakeViewDB()
    broken.prepare = vi.fn(() => {
      throw new Error('READ_D1_ERROR')
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await handler.fetch(
      get(`city=stpete&date=${TODAY}`),
      makeEnv({ DB: broken }),
    )
    expect(res.status).toBe(503)
    expect(spy).toHaveBeenCalled()
    const logged = JSON.stringify(spy.mock.calls)
    expect(logged).toMatch(/read/i)
    expect(logged).toMatch(/READ_D1_ERROR/)
    spy.mockRestore()
  })
})

describe('leaderboard worker lazy prune (no cron slot on the free plan)', () => {
  // A D1 stub whose prepare() answers the streak read/write AND the meta
  // marker read/write, so the POST path completes and the prune can run.
  const dbFor = ({ metaThrows = false } = {}) => {
    const ok = {
      bind: () => ok,
      first: async () => null,
      run: async () => ({ meta: { changes: 1 } }),
    }
    const metaStmt = {
      bind: () => metaStmt,
      first: async () => {
        if (metaThrows) throw new Error('META_D1_ERROR')
        return null
      },
      run: async () => ({ meta: { changes: 1 } }),
    }
    return {
      prepare: vi.fn((sql) => (/meta/.test(sql) ? metaStmt : ok)),
      batch: vi.fn(async () => [
        { results: [] },
        { results: [standingRow({ better: 0, total: 1 })] },
      ]),
    }
  }

  it('kicks the prune via ctx.waitUntil after a successful submit (never on the response path)', async () => {
    const pending = []
    const res = await handler.fetch(
      post(goodBody()),
      makeEnv({ DB: dbFor() }),
      {
        waitUntil: (p) => pending.push(p),
      },
    )
    expect(res.status).toBe(200)
    expect(pending).toHaveLength(1)
    await Promise.allSettled(pending)
  })

  it('still answers 200 when the lazy prune throws (logged, best-effort)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const pending = []
    const res = await handler.fetch(
      post(goodBody()),
      makeEnv({ DB: dbFor({ metaThrows: true }) }),
      { waitUntil: (p) => pending.push(p) },
    )
    expect(res.status).toBe(200)
    await Promise.allSettled(pending)
    expect(JSON.stringify(spy.mock.calls)).toMatch(/lazy prune/)
    spy.mockRestore()
  })
})

describe('leaderboard worker scheduled (retention prune)', () => {
  // Fake D1 recording every prepare().bind().run(), in order.
  const prudeDB = () => {
    const calls = []
    return {
      calls,
      prepare: vi.fn((sql) => {
        const call = { sql, bound: null }
        calls.push(call)
        const stmt = {
          bind: (...args) => {
            call.bound = args
            return stmt
          },
          run: vi.fn(async () => ({ meta: { changes: 4 } })),
        }
        return stmt
      }),
    }
  }
  // Collects what the handler hands to waitUntil so a test can await it.
  const ctx = () => {
    const pending = []
    return { pending, waitUntil: (p) => pending.push(p) }
  }

  it('archives accounts’ days, THEN prunes scores older than the retention cutoff', async () => {
    const db = prudeDB()
    const c = ctx()
    await handler.scheduled({}, { DB: db }, c)
    await Promise.all(c.pending)
    const [archive, prune] = db.calls
    // Lifetime history is saved before anything is deleted (migration 0006).
    expect(archive.sql).toMatch(/INSERT INTO day_scores/)
    expect(prune.sql).toMatch(/DELETE FROM scores WHERE date <\s*\?1/)
    // Bound cutoff is a YYYY-MM-DD date key — the same one for both.
    expect(prune.bound[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(archive.bound).toEqual([null, prune.bound[0]])
  })

  it('deletes NOTHING when the archive fails (e.g. deployed before migration 0006)', async () => {
    const sqls = []
    const db = {
      prepare: vi.fn((sql) => {
        sqls.push(sql)
        return {
          bind: () => ({
            run: async () => {
              if (/day_scores/.test(sql))
                throw new Error('no such table: day_scores')
              return { meta: { changes: 9 } }
            },
          }),
        }
      }),
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = ctx()
    await handler.scheduled({}, { DB: db }, c)
    await Promise.allSettled(c.pending)
    expect(sqls.some((s) => /DELETE FROM scores/.test(s))).toBe(false)
    expect(JSON.stringify(spy.mock.calls)).toMatch(/prune/i)
    spy.mockRestore()
  })

  it('is a no-op when D1 is not bound', async () => {
    // Must not throw.
    await handler.scheduled({}, {}, ctx())
  })

  it('logs when the prune fails (so an unbounded table is visible)', async () => {
    const db = {
      prepare: vi.fn(() => ({
        bind: () => ({
          run: async () => {
            throw new Error('PRUNE_D1_ERROR')
          },
        }),
      })),
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // scheduled() hands the prune to ctx.waitUntil and returns; capture the
    // promise so we can await the (logged) rejection.
    const pending = []
    await handler.scheduled(
      {},
      { DB: db },
      { waitUntil: (p) => pending.push(p) },
    )
    await Promise.allSettled(pending)
    expect(spy).toHaveBeenCalled()
    expect(JSON.stringify(spy.mock.calls)).toMatch(/prune/i)
    spy.mockRestore()
  })
})
