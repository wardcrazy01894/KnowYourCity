import { describe, it, expect, beforeEach, vi } from 'vitest'
import handler from './leaderboard.mjs'
import { dateKeyFor, previousDateKey } from './leaderboard-lib.mjs'
import { freshDb } from './d1-test-helper.mjs'

/**
 * The account routes end to end: the Worker's `fetch` against a real SQLite
 * with the real migrations. The story under test is the owner's: a streak on
 * the computer, a shorter one on the phone, one account — both devices end up
 * on the longer streak and each knows what the other finished today.
 */

const ORIGIN = 'https://knowyourcity.gg'
// A real "today" for St. Pete so the date-window check passes whenever this runs.
const TODAY = dateKeyFor(new Date(), 'America/New_York')
const YESTERDAY = previousDateKey(TODAY)
const PASS = 'a'.repeat(64)
const COMPUTER = 'device-computer-0001'
const PHONE = 'device-phone-0002'
const ROUNDS = [
  [27.7701, -82.6364, 100],
  [27.773, -82.64, 90],
  [27.76, -82.63, 80],
  [27.78, -82.65, 70],
  [27.79, -82.66, 60],
]
const claim = (current, best = current, last = TODAY, city = 'stpete') => ({
  city,
  current,
  best,
  last,
})

let env
beforeEach(() => {
  env = {
    ALLOWED_ORIGIN: ORIGIN,
    DB: freshDb(),
    RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
    LOGIN_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
  }
})

async function call(path, body, method = 'POST') {
  const res = await handler.fetch(
    new Request(`https://worker.example${path}`, {
      method,
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.7',
      },
      body: method === 'POST' ? JSON.stringify(body) : undefined,
    }),
    env,
  )
  return { status: res.status, ...(await res.json()) }
}
const submit = (over) =>
  call('/', {
    city: 'stpete',
    date: TODAY,
    score: 400,
    lineup: 'aaaa',
    rounds: ROUNDS,
    ...over,
  })
const board = (city = 'stpete') =>
  call(`/?city=${city}&date=${TODAY}`, null, 'GET')

describe('a submit carries the device’s own streak for that city', () => {
  const mine = (current, best = current, last = TODAY) => ({
    current,
    best,
    last,
  })
  it('a streak the server missed days of is restored — and shows on the board', async () => {
    // Five days running on the device, but only today's submit got through.
    const r = await submit({ clientId: COMPUTER, streak: mine(5, 9) })
    expect(r.streak).toEqual({ current: 5, best: 9 })
    expect(await board()).toMatchObject({ scores: [400], streaks: [5] })
    // Another city's board and streak are untouched.
    expect((await board('annarbor')).scores).toEqual([])
  })

  it('yesterday’s local streak (sent before today was counted) continues it', async () => {
    const r = await submit({
      clientId: COMPUTER,
      streak: mine(4, 4, YESTERDAY),
    })
    expect(r.streak).toEqual({ current: 5, best: 5 })
  })

  it('the claim is for the SUBMIT’s city, whatever the body says', async () => {
    const r = await submit({
      clientId: COMPUTER,
      streak: { ...mine(5), city: 'annarbor', last_played_date: '2999-01-01' },
    })
    expect(r.streak).toEqual({ current: 5, best: 5 })
    // Ann Arbor got nothing: a first play there today starts at 1.
    const other = await submit({ clientId: COMPUTER, city: 'annarbor' })
    expect(other.streak).toEqual({ current: 1, best: 1 })
  })

  it('a late submit for yesterday with today’s streak keeps today’s', async () => {
    // The sync resubmit: an older day handed over after today was played.
    const r = await submit({
      clientId: COMPUTER,
      date: YESTERDAY,
      streak: mine(5),
    })
    expect(r.streak).toEqual({ current: 5, best: 5 })
    // Today's own submit then changes nothing.
    expect((await submit({ clientId: COMPUTER })).streak).toEqual({
      current: 5,
      best: 5,
    })
  })

  it('never lowers what the server has, and ignores junk or an impossible streak', async () => {
    await submit({ clientId: COMPUTER, streak: mine(6) })
    const lower = await submit({ clientId: COMPUTER, streak: mine(1) })
    expect(lower.streak).toEqual({ current: 6, best: 6 })
    for (const streak of [
      'nope',
      mine(99999), // longer than the game has existed
      mine(3, 2), // best below current
      mine(3, 3, '2999-01-01'), // the future
    ]) {
      const r = await submit({ clientId: PHONE, streak })
      expect(r.status).toBe(200)
      expect(r.streak).toEqual({ current: 1, best: 1 })
    }
  })

  it('a failure while merging the claim keeps the streak the server already advanced', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prepare = env.DB.prepare
    let streakReads = 0
    env.DB.prepare = (sql) => {
      // 1st streak read = updateStreak's; the 2nd is the claim merge's.
      if (/SELECT current, best, last_played_date\s+FROM streaks/.test(sql))
        if (++streakReads === 2) throw new Error('D1 hiccup')
      return prepare(sql)
    }
    const r = await submit({ clientId: COMPUTER, streak: mine(5) })
    expect(r).toMatchObject({ status: 200, rank: 1, total: 1 })
    expect(r.streak).toEqual({ current: 1, best: 1 })
    expect(streakReads).toBe(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a claim that adds nothing costs no extra write', async () => {
    const prepare = env.DB.prepare
    let streakWrites = 0
    env.DB.prepare = (sql) => {
      if (/INSERT INTO streaks/.test(sql)) streakWrites++
      return prepare(sql)
    }
    const r = await submit({ clientId: COMPUTER, streak: mine(1) })
    expect(r.streak).toEqual({ current: 1, best: 1 })
    expect(streakWrites).toBe(1) // updateStreak's own
  })

  it('a signed-in submit folds the claim into the ACCOUNT’s streak', async () => {
    const reg = await call('/register', { username: 'spicy_al', pass: PASS })
    const r = await submit({
      token: reg.token,
      clientId: COMPUTER,
      streak: mine(5),
    })
    expect(r.streak).toEqual({ current: 5, best: 5 })
    const me = await call('/me', { token: reg.token })
    expect(me.streaks).toMatchObject([{ city: 'stpete', current: 5, best: 5 }])
  })
})

describe('board — the day’s leaderboard with the viewer’s own row flagged', () => {
  const view = (over) =>
    call('/board', { city: 'stpete', date: TODAY, ...over })

  it('flags an anonymous device’s row by its device id', async () => {
    await submit({ clientId: COMPUTER })
    await submit({ clientId: 'device-phone-00002' })
    const b = await view({ clientId: 'device-phone-00002' })
    expect(b).toMatchObject({ status: 200, ok: true, total: 2 })
    expect(b.scores).toEqual([400, 400])
    expect(b.you).toMatchObject({ rank: 1, score: 400 })
    expect(b.scores[b.you.index]).toBe(400)
    expect((await view({ clientId: COMPUTER })).you.index).not.toBe(b.you.index)
    expect(JSON.stringify(b)).not.toContain('device-')
  })

  it('flags a signed-in player’s row by the account, whatever device asks', async () => {
    const reg = await call('/register', {
      username: 'spicy_al',
      pass: PASS,
      name: 'Spicy Al',
    })
    await submit({ token: reg.token, clientId: COMPUTER })
    const b = await view({ token: reg.token, clientId: 'a-brand-new-device-1' })
    expect(b.names[b.you.index]).toBe('Spicy Al')
  })

  it('answers the plain board (you: null) for a viewer who has not played, or sends no identity', async () => {
    await submit({ clientId: COMPUTER })
    expect((await view({ clientId: 'device-other-000003' })).you).toBeNull()
    const anon = await view({})
    expect(anon).toMatchObject({ status: 200, total: 1, you: null })
    // A dead token is not an error for a read: the board still shows.
    expect((await view({ token: 'f'.repeat(48) })).status).toBe(200)
  })

  it('is served from the stored snapshot, and a new score on the list shows at once', async () => {
    await submit({ clientId: COMPUTER })
    expect((await view({})).total).toBe(1)
    const cached = () =>
      env.DB.prepare(`SELECT COUNT(*) AS n FROM board_cache`).first().n
    expect(cached()).toBe(1)
    // The GET reads the same stored row.
    const get = await call(`/?city=stpete&date=${TODAY}`, null, 'GET')
    expect(get).toMatchObject({ status: 200, total: 1, scores: [400] })
    expect('you' in get).toBe(false)
    // A submit that belongs on the list drops it…
    await submit({ clientId: 'device-phone-00002' })
    expect(cached()).toBe(0)
    // …so the next read has both, and flags the newcomer.
    const b = await view({ clientId: 'device-phone-00002' })
    expect(b).toMatchObject({ total: 2, scores: [400, 400] })
    expect(b.you).toMatchObject({ rank: 1, score: 400 })
  })

  it('the total and the viewer’s rank are live, even while the list is the stored one', async () => {
    await submit({ clientId: COMPUTER })
    await view({}) // stores the snapshot: one listed score
    // Two results the stored list has not seen (as when they land below a
    // full list, which keeps the snapshot).
    for (const [id, score] of [
      ['device-late-000004', 300],
      ['device-late-000005', 200],
    ])
      env.DB.prepare(
        `INSERT INTO scores (city, date, client_id, lineup, score, created_at, updated_at)
         VALUES ('stpete', ?1, ?2, 'aaaa', ?3, 1, 1)`,
      )
        .bind(TODAY, id, score)
        .run()
    const b = await view({ clientId: 'device-late-000005' })
    expect(b.scores).toEqual([400]) // the stored list
    expect(b.total).toBe(3)
    expect(b.you).toEqual({ index: null, rank: 3, score: 200 })
    const get = await call(`/?city=stpete&date=${TODAY}`, null, 'GET')
    expect(get).toMatchObject({ total: 3, scores: [400] })
    // And a submit's own standing is exact too.
    expect(await submit({ clientId: 'device-late-000006' })).toMatchObject({
      rank: 1,
      total: 4,
    })
  })

  it('validates city and date like the GET', async () => {
    expect((await view({ city: 'atlantis' })).status).toBe(400)
    expect((await view({ date: '2026-99-99' })).status).toBe(400)
  })
})

describe('history — the account’s past days, for the stats page', () => {
  it('returns each day the account played, signed in only', async () => {
    const reg = await call('/register', { username: 'spicy_al', pass: PASS })
    await submit({ token: reg.token, clientId: COMPUTER })
    const h = await call('/history', { token: reg.token })
    expect(h).toMatchObject({
      status: 200,
      ok: true,
      username: 'spicy_al',
      days: [{ city: 'stpete', date: TODAY, score: 400 }],
    })
    // Never ids, tokens, lineups or rounds.
    expect(Object.keys(h.days[0]).sort()).toEqual(['city', 'date', 'score'])
  })

  it('takes the device’s own saved days and answers with the merged history', async () => {
    const reg = await call('/register', { username: 'spicy_al', pass: PASS })
    await submit({ token: reg.token, clientId: COMPUTER })
    const h = await call('/history', {
      token: reg.token,
      days: [
        ['seattle', '2026-06-15', 455],
        ['atlantis', '2026-06-15', 455],
      ],
    })
    expect(h.days).toEqual([
      { city: 'seattle', date: '2026-06-15', score: 455 },
      { city: 'stpete', date: TODAY, score: 400 },
    ])
  })

  it('refuses a missing or unknown token', async () => {
    expect((await call('/history', {})).status).toBe(401)
    expect((await call('/history', { token: 'f'.repeat(48) })).status).toBe(401)
  })
})

describe('register', () => {
  it('creates the account and signs this device in', async () => {
    const r = await call('/register', {
      username: 'Spicy_Al',
      pass: PASS,
      name: 'Spicy Al',
    })
    expect(r).toMatchObject({
      status: 200,
      ok: true,
      username: 'spicy_al',
      name: 'Spicy Al',
    })
    expect(r.token).toMatch(/^[0-9a-f]{48}$/)
    const me = await call('/me', { token: r.token })
    expect(me).toMatchObject({
      status: 200,
      username: 'spicy_al',
      name: 'Spicy Al',
      streaks: [],
      days: [],
    })
  })

  it('says a username is not an email', async () => {
    const r = await call('/register', { username: 'al@umich.edu', pass: PASS })
    expect(r.status).toBe(400)
    expect(r.error).toMatch(/not an email/)
  })

  it('rejects a bad display name, a raw password and a taken username', async () => {
    expect(
      (await call('/register', { username: 'al_one', pass: PASS, name: '<i>' }))
        .status,
    ).toBe(400)
    expect(
      (await call('/register', { username: 'al_one', pass: 'hunter2' })).status,
    ).toBe(400)
    await call('/register', { username: 'al_one', pass: PASS })
    expect(
      (await call('/register', { username: 'AL_ONE', pass: PASS })).status,
    ).toBe(409)
  })

  it('fails closed without the login limiter, and honours it', async () => {
    env.LOGIN_LIMITER = undefined
    expect(
      (await call('/register', { username: 'al_one', pass: PASS })).status,
    ).toBe(503)
    env.LOGIN_LIMITER = { limit: vi.fn(async () => ({ success: false })) }
    expect(
      (await call('/register', { username: 'al_one', pass: PASS })).status,
    ).toBe(429)
    expect(
      (await call('/login', { username: 'al_one', pass: PASS })).status,
    ).toBe(429)
    expect(env.LOGIN_LIMITER.limit).toHaveBeenLastCalledWith({
      key: '203.0.113.7|al_one',
    })
  })
})

describe('login / logout / name', () => {
  beforeEach(async () => {
    await call('/register', { username: 'spicy_al', pass: PASS })
  })

  it('signs in with the right password; one error for every failure', async () => {
    const ok = await call('/login', { username: 'spicy_al', pass: PASS })
    expect(ok).toMatchObject({ status: 200, username: 'spicy_al' })
    const wrong = await call('/login', {
      username: 'spicy_al',
      pass: 'b'.repeat(64),
    })
    const nobody = await call('/login', { username: 'nobody', pass: PASS })
    const junk = await call('/login', { username: '!', pass: 'x' })
    for (const r of [wrong, nobody, junk])
      expect(r).toMatchObject({
        status: 401,
        error: 'wrong username or password',
      })
  })

  it('logout ends the session: /me then answers 401', async () => {
    const { token } = await call('/login', { username: 'spicy_al', pass: PASS })
    expect((await call('/logout', { token })).status).toBe(200)
    expect((await call('/me', { token })).status).toBe(401)
  })

  it('sets the display name, which the board then shows', async () => {
    const { token } = await call('/login', { username: 'spicy_al', pass: PASS })
    const r = await call('/name', { token, name: '  Big   Al ' })
    expect(r).toMatchObject({ status: 200, name: 'Big Al' })
    expect((await call('/name', { token, name: 'x' })).status).toBe(400)
    expect(
      (await call('/name', { token: 'f'.repeat(48), name: 'Big Al' })).status,
    ).toBe(401)
    await submit({ clientId: COMPUTER, token })
    expect(await board()).toMatchObject({ scores: [400], names: ['Big Al'] })
  })
})

describe('change password (signed in)', () => {
  const NEW = 'c'.repeat(64)
  let token
  beforeEach(async () => {
    token = (await call('/register', { username: 'spicy_al', pass: PASS }))
      .token
  })

  it('needs the current password, then only the new one signs in', async () => {
    const wrong = await call('/password', {
      token,
      pass: 'b'.repeat(64),
      newPass: NEW,
    })
    expect(wrong).toMatchObject({ status: 401, error: 'wrong password' })
    const ok = await call('/password', { token, pass: PASS, newPass: NEW })
    expect(ok).toMatchObject({ status: 200, ok: true, username: 'spicy_al' })
    expect(
      (await call('/login', { username: 'spicy_al', pass: PASS })).status,
    ).toBe(401)
    expect(
      (await call('/login', { username: 'spicy_al', pass: NEW })).status,
    ).toBe(200)
  })

  it('keeps this device signed in and signs every other device out', async () => {
    const other = await call('/login', { username: 'spicy_al', pass: PASS })
    await call('/password', { token, pass: PASS, newPass: NEW })
    expect((await call('/me', { token })).status).toBe(200)
    expect((await call('/me', { token: other.token })).status).toBe(401)
  })

  it('rejects a malformed new password, a dead session, and is rate limited like login', async () => {
    expect(
      (await call('/password', { token, pass: PASS, newPass: 'hunter2' }))
        .status,
    ).toBe(400)
    expect(
      (
        await call('/password', {
          token: 'f'.repeat(48),
          pass: PASS,
          newPass: NEW,
        })
      ).status,
    ).toBe(401)
    env.LOGIN_LIMITER = { limit: vi.fn(async () => ({ success: false })) }
    expect(
      (await call('/password', { token, pass: PASS, newPass: NEW })).status,
    ).toBe(429)
    expect(env.LOGIN_LIMITER.limit).toHaveBeenLastCalledWith({
      key: '203.0.113.7|spicy_al',
    })
  })
})

describe('one account, two devices', () => {
  it('a signed-in score is one board row however many devices post it', async () => {
    const { token } = await call('/register', {
      username: 'spicy_al',
      pass: PASS,
    })
    const phone = await call('/login', { username: 'spicy_al', pass: PASS })
    await submit({ clientId: COMPUTER, token })
    const again = await submit({ clientId: PHONE, token: phone.token })
    expect(again).toMatchObject({ rank: 1, total: 1 })
    expect(await board()).toMatchObject({ total: 1, names: ['spicy_al'] })
  })

  it('the other device learns today is done, with the score and rounds', async () => {
    const { token } = await call('/register', {
      username: 'spicy_al',
      pass: PASS,
    })
    await submit({ clientId: COMPUTER, token })
    const phone = await call('/login', {
      username: 'spicy_al',
      pass: PASS,
      clientId: PHONE,
    })
    const me = await call('/me', { token: phone.token })
    expect(me.days).toEqual([
      {
        city: 'stpete',
        date: TODAY,
        lineup: 'aaaa',
        score: 400,
        rounds: ROUNDS,
      },
    ])
    expect(me.streaks).toEqual([claim(1)])
  })

  it('inherits the LONGER of two device streaks and keeps them in step', async () => {
    // Both devices played anonymously before the account existed. The
    // computer's local streak is 12, the phone's 5 (the server's own table
    // only saw today, so the devices vouch for the rest).
    await submit({ clientId: COMPUTER })
    await submit({ clientId: PHONE, score: 300, rounds: undefined })
    const reg = await call('/register', {
      username: 'spicy_al',
      pass: PASS,
      clientId: COMPUTER,
    })
    const a = await call('/me', {
      token: reg.token,
      streaks: [claim(12)],
    })
    expect(a.streaks).toEqual([claim(12)])

    const phone = await call('/login', {
      username: 'spicy_al',
      pass: PASS,
      clientId: PHONE,
    })
    const b = await call('/me', {
      token: phone.token,
      streaks: [claim(5, 8)],
    })
    expect(b.streaks).toEqual([claim(12)])
    // The two anonymous rows became the account's single row.
    expect(await board()).toMatchObject({
      total: 1,
      scores: [400],
      names: ['spicy_al'],
    })
  })

  it('keeps a separate streak and board per city, all under the one account', async () => {
    // Anonymous play in two cities, then an account: both cities' rows move.
    await submit({ clientId: COMPUTER })
    await submit({
      clientId: COMPUTER,
      city: 'chicago',
      score: 300,
      rounds: undefined,
    })
    const reg = await call('/register', {
      username: 'spicy_al',
      pass: PASS,
      clientId: COMPUTER,
    })
    const me = await call('/me', {
      token: reg.token,
      streaks: [
        claim(4),
        claim(9, 9, TODAY, 'chicago'),
        claim(3, 3, TODAY, 'atlantis'),
      ],
    })
    expect(me.streaks).toEqual([claim(9, 9, TODAY, 'chicago'), claim(4)])
    expect(me.days.map((d) => [d.city, d.score])).toEqual([
      ['chicago', 300],
      ['stpete', 400],
    ])
    expect(await board()).toMatchObject({ names: ['spicy_al'], streaks: [4] })
    expect(await board('chicago')).toMatchObject({
      total: 1,
      scores: [300],
      names: ['spicy_al'],
      streaks: [9],
    })
  })

  it('a read never exposes ids, usernames or tokens', async () => {
    const reg = await call('/register', {
      username: 'spicy_al',
      pass: PASS,
      name: 'Big Al',
    })
    await submit({ clientId: COMPUTER, token: reg.token })
    const text = JSON.stringify(await board())
    expect(text).toContain('Big Al')
    for (const secret of ['spicy_al', 'acct:', COMPUTER, reg.token])
      expect(text).not.toContain(secret)
  })

  it('a phone that last played yesterday continues the run, not restarts it', async () => {
    const reg = await call('/register', { username: 'spicy_al', pass: PASS })
    await call('/me', {
      token: reg.token,
      streaks: [claim(7, 7, YESTERDAY)],
    })
    const done = await submit({ clientId: PHONE, token: reg.token })
    expect(done.streak).toEqual({ current: 8, best: 8 })
  })

  it('ignores an impossible streak claim', async () => {
    const reg = await call('/register', { username: 'spicy_al', pass: PASS })
    const me = await call('/me', {
      token: reg.token,
      streaks: [claim(9999)],
    })
    expect(me.streaks).toEqual([])
  })

  it('a submit with a dead token still counts, as the anonymous device', async () => {
    const r = await submit({ clientId: COMPUTER, token: 'f'.repeat(48) })
    expect(r).toMatchObject({ status: 200, rank: 1 })
    expect(await board()).toMatchObject({ names: [''] })
  })
})

describe('register is not left half-done', () => {
  it('still signs in when folding the device’s rows fails (the next sign-in folds them)', async () => {
    const real = env.DB
    env.DB = {
      ...real,
      prepare: (sql) => {
        if (/DELETE FROM scores WHERE client_id/.test(sql))
          throw new Error('FOLD_D1_ERROR')
        return real.prepare(sql)
      },
    }
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r = await call('/register', {
      username: 'spicy_al',
      pass: PASS,
      clientId: COMPUTER,
    })
    expect(r).toMatchObject({ status: 200, username: 'spicy_al' })
    expect(r.token).toMatch(/^[0-9a-f]{48}$/)
    expect(JSON.stringify(spy.mock.calls)).toMatch(/FOLD_D1_ERROR/)
    spy.mockRestore()
  })
})

describe('routing', () => {
  it('account routes are POST-only JSON and share the abuse controls', async () => {
    env.RATE_LIMITER = { limit: vi.fn(async () => ({ success: false })) }
    expect((await call('/me', { token: 'f'.repeat(48) })).status).toBe(429)
  })

  it('works behind a path prefix (the last segment is the route)', async () => {
    const r = await call('/api/register', { username: 'spicy_al', pass: PASS })
    expect(r.status).toBe(200)
  })

  it('an account-route DB failure is a logged 503, never a 500', async () => {
    env.DB = {
      prepare: () => {
        throw new Error('D1_DOWN')
      },
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await call('/register', { username: 'spicy_al', pass: PASS })
    expect(r.status).toBe(503)
    expect(JSON.stringify(spy.mock.calls)).toMatch(/D1_DOWN/)
    spy.mockRestore()
  })
})
