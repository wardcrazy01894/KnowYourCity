import { describe, it, expect, beforeEach } from 'vitest'
import { freshDb } from './d1-test-helper.mjs'
import {
  accountKey,
  isValidToken,
  isValidPass,
  validateName,
  validateUsername,
  validateStreakClaims,
  mergeStreaks,
  hashPass,
  safeEqual,
  createAccount,
  verifyLogin,
  openSession,
  closeSession,
  accountForToken,
  renameAccount,
  foldIntoAccount,
  readProgress,
  readHistory,
  saveHistoryDays,
  validateHistoryDays,
  MAX_SESSIONS_PER_ACCOUNT,
  EPOCH_DATE_KEY,
  STREAK_ROWS_SQL,
  PROGRESS_DAYS_SQL,
  DROP_PLAYER_SNAPSHOTS_SQL,
} from './accounts-lib.mjs'
import {
  isValidClientId,
  validateRounds,
  validateSubmission,
  upsertAndRank,
  updateStreak,
  topScores,
  pruneOldScores,
  boardSnapshot,
  boardView,
} from './leaderboard-lib.mjs'

/**
 * Accounts: validation, the streak merge that lets an account INHERIT the
 * streaks already built on its devices, and the SQL (real node:sqlite, real
 * migrations) behind register / sign in / fold / progress.
 */

const NOW = new Date('2026-11-12T15:00:00Z')
const MS = NOW.getTime()
const PASS = 'a'.repeat(64)
const ROUNDS = [
  [27.7701, -82.6364, 100],
  [27.773, -82.64, 90],
  [27.76, -82.63, 80],
  [27.78, -82.65, 70],
  [27.79, -82.66, 60],
]
const ROUNDS_JSON = JSON.stringify(ROUNDS)

describe('validation', () => {
  it('an account key can never be a browser-minted device id', () => {
    expect(accountKey(12)).toBe('acct:12')
    expect(isValidClientId(accountKey(12))).toBe(false)
  })

  it('tokens are 48 hex chars, password keys 64', () => {
    expect(isValidToken('f'.repeat(48))).toBe(true)
    expect(isValidToken('f'.repeat(47))).toBe(false)
    expect(isValidToken(undefined)).toBe(false)
    expect(isValidPass(PASS)).toBe(true)
    expect(isValidPass('hunter2')).toBe(false)
  })

  it('usernames are 3–20 of a-z 0-9 _, lowercased — an email is refused', () => {
    expect(validateUsername('  Spicy_Al ')).toEqual({
      ok: true,
      value: 'spicy_al',
    })
    expect(validateUsername('al').ok).toBe(false)
    const email = validateUsername('al@example.com')
    expect(email.ok).toBe(false)
    expect(email.error).toMatch(/not an email/i)
    expect(validateUsername('sh1t_head').ok).toBe(false)
  })

  it("display names are 2–20 Latin letters, digits, space and _ . - '", () => {
    expect(validateName("  Spicy   Al's ")).toEqual({
      ok: true,
      value: "Spicy Al's",
    })
    expect(validateName('x').ok).toBe(false)
    expect(validateName('a'.repeat(21)).ok).toBe(false)
    expect(validateName('<b>hi</b>').ok).toBe(false)
    expect(validateName('F.U.C.K').ok).toBe(false)
    // Cyrillic lookalike of "Al".
    expect(validateName('Аl').ok).toBe(false)
  })
})

describe('validateRounds (the per-round detail behind a score)', () => {
  it('normalises five [lat, lng, score] rounds that add up', () => {
    const v = validateRounds(ROUNDS, 400)
    expect(v.ok).toBe(true)
    expect(JSON.parse(v.value)).toEqual(ROUNDS)
  })
  it('absent is fine (older clients send none)', () => {
    expect(validateRounds(undefined, 400)).toEqual({ ok: true, value: null })
  })
  it('rejects a detail that does not add up to the score', () => {
    expect(validateRounds(ROUNDS, 500).ok).toBe(false)
  })
  it('rejects the wrong count, out-of-range coordinates or scores', () => {
    expect(validateRounds(ROUNDS.slice(0, 4), 340).ok).toBe(false)
    const first = (v) => ROUNDS.map((r, n) => (n === 0 ? v : r))
    expect(validateRounds(first([95, 0, 100]), 400).ok).toBe(false)
    expect(validateRounds(first([0, 0, 100.5]), 400).ok).toBe(false)
    expect(validateRounds(first([0, 0, 100, 1]), 400).ok).toBe(false)
    expect(validateRounds(first('x'), 400).ok).toBe(false)
    expect(validateRounds('nope', 400).ok).toBe(false)
  })
  it('validateSubmission carries the normalised rounds', () => {
    const v = validateSubmission(
      {
        city: 'stpete',
        date: '2026-11-12',
        score: 400,
        clientId: 'device-aaaa',
        lineup: 'abc',
        rounds: ROUNDS,
      },
      NOW,
    )
    expect(v.ok).toBe(true)
    expect(v.value.rounds).toBe(ROUNDS_JSON)
  })
})

describe('validateStreakClaims (a device vouching for its local streaks)', () => {
  const claim = (over = {}) => ({
    city: 'stpete',
    current: 5,
    best: 9,
    last: '2026-11-12',
    ...over,
  })
  it('accepts a plausible streak per city', () => {
    expect(
      validateStreakClaims([claim(), claim({ city: 'seattle', best: 5 })], NOW),
    ).toEqual([
      { city: 'stpete', current: 5, best: 9, last_played_date: '2026-11-12' },
      { city: 'seattle', current: 5, best: 5, last_played_date: '2026-11-12' },
    ])
  })
  it('ignores an unknown city, a future day, a pre-launch day and junk', () => {
    const bad = [
      claim({ city: 'atlantis' }),
      claim({ last: '2026-11-20' }),
      claim({ last: '2026-01-01' }),
      claim({ last: 'x' }),
      claim({ current: 0 }),
      claim({ current: 2.5 }),
      claim({ best: 3 }),
      null,
      'x',
    ]
    expect(validateStreakClaims(bad, NOW)).toEqual([])
    expect(validateStreakClaims(null, NOW)).toEqual([])
    expect(validateStreakClaims({ city: 'stpete' }, NOW)).toEqual([])
  })
  it('takes one claim per city (the first), however many are sent', () => {
    const many = Array.from({ length: 500 }, () => claim({ current: 3 }))
    expect(validateStreakClaims([claim(), ...many], NOW)).toHaveLength(1)
    expect(validateStreakClaims([claim(), ...many], NOW)[0].current).toBe(5)
  })
  it('judges "today" in the CITY\'s time zone', () => {
    // 03:00Z on the 13th is still the 12th in Seattle; tomorrow there is the
    // 13th, so the 14th is out of range — but fine for St. Pete an hour on.
    const late = new Date('2026-11-13T03:00:00Z')
    expect(
      validateStreakClaims(
        [claim({ city: 'seattle', last: '2026-11-14' })],
        late,
      ),
    ).toEqual([])
    expect(
      validateStreakClaims(
        [claim({ city: 'seattle', last: '2026-11-13' })],
        late,
      ),
    ).toHaveLength(1)
  })
  it('ignores a streak longer than the game has existed', () => {
    const days =
      Math.round(
        (Date.parse('2026-11-12') - Date.parse(EPOCH_DATE_KEY)) / 86_400_000,
      ) + 1
    expect(
      validateStreakClaims([claim({ current: days, best: days })], NOW),
    ).toHaveLength(1)
    expect(
      validateStreakClaims([claim({ current: days + 1, best: days + 1 })], NOW),
    ).toEqual([])
  })
})

describe('mergeStreaks (two devices, one account)', () => {
  const s = (current, last, best = current) => ({
    current,
    best,
    last_played_date: last,
  })
  it('both played the same last day: the LONGER streak wins', () => {
    expect(mergeStreaks(s(12, '2026-11-12'), s(5, '2026-11-12'))).toEqual(
      s(12, '2026-11-12'),
    )
    expect(mergeStreaks(s(5, '2026-11-11'), s(12, '2026-11-11'))).toEqual(
      s(12, '2026-11-11'),
    )
  })
  it('one device played today, the longer one yesterday: the run continues', () => {
    expect(mergeStreaks(s(12, '2026-11-11'), s(5, '2026-11-12'))).toEqual(
      s(13, '2026-11-12'),
    )
  })
  it('a streak that already lapsed does not come back, but its best counts', () => {
    expect(mergeStreaks(s(12, '2026-11-01'), s(5, '2026-11-12'))).toEqual(
      s(5, '2026-11-12', 12),
    )
  })
  it('a missing side is the other side', () => {
    expect(mergeStreaks(null, s(3, '2026-11-12'))).toEqual(s(3, '2026-11-12'))
    expect(mergeStreaks(s(3, '2026-11-12'), undefined)).toEqual(
      s(3, '2026-11-12'),
    )
  })
})

describe('password hashing', () => {
  it('is salted and compared in constant time', async () => {
    const a = await hashPass(PASS, '00'.repeat(16))
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashPass(PASS, '00'.repeat(16))).toBe(a)
    expect(await hashPass(PASS, '11'.repeat(16))).not.toBe(a)
    expect(safeEqual(a, a)).toBe(true)
    expect(safeEqual(a, a.slice(1) + '0')).toBe(false)
    expect(safeEqual(a, 'short')).toBe(false)
  })
})

describe('accounts in D1', () => {
  let db
  beforeEach(() => {
    db = freshDb()
  })
  const make = (username = 'spicy_al', name = '') =>
    createAccount(db, { username, name, pass: PASS }, MS)

  it('creates an account; the display name defaults to the username', async () => {
    const r = await make()
    expect(r.ok).toBe(true)
    expect(r.value).toMatchObject({ username: 'spicy_al', name: 'spicy_al' })
    expect((await make('other', 'Big Al')).value.name).toBe('Big Al')
  })

  it('refuses a taken username with 409', async () => {
    await make()
    expect(await make()).toMatchObject({ ok: false, status: 409 })
  })

  it('signs in with the right password only, same error either way', async () => {
    await make()
    expect((await verifyLogin(db, 'spicy_al', PASS)).ok).toBe(true)
    const wrong = await verifyLogin(db, 'spicy_al', 'b'.repeat(64))
    const nobody = await verifyLogin(db, 'nobody', PASS)
    expect(wrong).toMatchObject({ ok: false, status: 401 })
    expect(nobody).toEqual(wrong)
  })

  it('never stores the password key itself', async () => {
    await make()
    const row = await db.prepare(`SELECT * FROM accounts`).first()
    expect(JSON.stringify(row)).not.toContain(PASS)
  })

  it('a session token resolves to its account until signed out', async () => {
    const { value: acct } = await make()
    const token = await openSession(db, acct.id, MS)
    expect(isValidToken(token)).toBe(true)
    expect(await accountForToken(db, token)).toMatchObject({
      id: acct.id,
      username: 'spicy_al',
    })
    // Only the hash is at rest.
    const row = await db.prepare(`SELECT * FROM sessions`).first()
    expect(row.token_hash).not.toBe(token)
    await closeSession(db, token)
    expect(await accountForToken(db, token)).toBeNull()
    expect(await accountForToken(db, 'not-a-token')).toBeNull()
  })

  it('keeps only the newest few sessions per account', async () => {
    const { value: acct } = await make()
    const first = await openSession(db, acct.id, MS)
    for (let i = 1; i <= MAX_SESSIONS_PER_ACCOUNT; i++)
      await openSession(db, acct.id, MS + i)
    expect(await accountForToken(db, first)).toBeNull()
    const n = await db.prepare(`SELECT COUNT(*) AS n FROM sessions`).first()
    expect(n.n).toBe(MAX_SESSIONS_PER_ACCOUNT)
  })

  it('renames', async () => {
    const { value: acct } = await make()
    await renameAccount(db, acct.id, 'Big Al')
    const token = await openSession(db, acct.id, MS)
    expect((await accountForToken(db, token)).name).toBe('Big Al')
  })

  describe('foldIntoAccount — inheriting what a device already has', () => {
    const DAY = '2026-11-12'
    const submit = (
      clientId,
      score,
      date = DAY,
      rounds = null,
      city = 'stpete',
    ) =>
      upsertAndRank(
        db,
        { city, date, clientId, score, lineup: 'aaaa', rounds },
        MS,
      )
    const streakOf = (key, city = 'stpete') =>
      db
        .prepare(
          `SELECT city, current, best, last_played_date FROM streaks
           WHERE client_id = ?1 AND city = ?2`,
        )
        .bind(key, city)
        .first()
    const claim = (current, last = DAY, best = current, city = 'stpete') => ({
      city,
      current,
      best,
      last_played_date: last,
    })

    it("moves the device's scores and streaks to the account, in every city (no anonymous twin)", async () => {
      const { value: acct } = await make()
      await submit('device-comp', 400, DAY, ROUNDS_JSON)
      await submit('device-comp', 300, DAY, null, 'seattle')
      for (const date of ['2026-11-11', DAY])
        await updateStreak(
          db,
          { city: 'stpete', clientId: 'device-comp', date },
          MS,
        )
      await updateStreak(
        db,
        { city: 'seattle', clientId: 'device-comp', date: DAY },
        MS,
      )
      await foldIntoAccount(db, acct.id, { clientId: 'device-comp' }, MS)
      expect(await topScores(db, 'stpete', DAY)).toMatchObject({
        total: 1,
        scores: [400],
        names: ['spicy_al'],
        streaks: [2],
      })
      expect(await topScores(db, 'seattle', DAY)).toMatchObject({
        total: 1,
        scores: [300],
        names: ['spicy_al'],
      })
      expect(await streakOf('acct:1')).toEqual(claim(2))
      expect(await streakOf('acct:1', 'seattle')).toEqual(
        claim(1, DAY, 1, 'seattle'),
      )
      expect(await streakOf('device-comp')).toBeNull()
      expect(await streakOf('device-comp', 'seattle')).toBeNull()
    })

    it('two devices with different streaks: the account keeps the longer, city by city', async () => {
      const { value: acct } = await make()
      // The computer vouches for 12 days, the phone for 5 — both played today.
      await foldIntoAccount(
        db,
        acct.id,
        {
          clientId: 'device-comp',
          claims: [claim(12), claim(2, DAY, 2, 'chicago')],
        },
        MS,
      )
      await foldIntoAccount(
        db,
        acct.id,
        {
          clientId: 'device-phone',
          claims: [claim(5, DAY, 7), claim(4, DAY, 4, 'chicago')],
        },
        MS,
      )
      expect(await streakOf('acct:1')).toEqual(claim(12))
      expect(await streakOf('acct:1', 'chicago')).toEqual(
        claim(4, DAY, 4, 'chicago'),
      )
      // And it carries on from there, whichever device plays next.
      expect(
        await updateStreak(
          db,
          { city: 'stpete', clientId: 'acct:1', date: '2026-11-13' },
          MS,
        ),
      ).toEqual({ current: 13, best: 13 })
    })

    it('a streak folded in is consistent with advanceStreak: an older day never rewinds it', async () => {
      const { value: acct } = await make()
      await foldIntoAccount(db, acct.id, { claims: [claim(6)] }, MS)
      // A device whose streak ended earlier (lapsed) changes only `best`.
      await foldIntoAccount(
        db,
        acct.id,
        { claims: [claim(9, '2026-11-05')] },
        MS,
      )
      expect(await streakOf('acct:1')).toEqual(claim(6, DAY, 9))
      // …and so does a late submit for an older day (advanceStreak's guard).
      expect(
        await updateStreak(
          db,
          { city: 'stpete', clientId: 'acct:1', date: '2026-11-11' },
          MS,
        ),
      ).toEqual({ current: 6, best: 9 })
      // Yesterday's longer run plus today: the run is unbroken.
      await foldIntoAccount(
        db,
        acct.id,
        { claims: [claim(8, '2026-11-11')] },
        MS,
      )
      expect(await streakOf('acct:1')).toEqual(claim(9, DAY, 9))
    })

    it('the same day played on both devices is one row, the better score', async () => {
      const { value: acct } = await make()
      await submit('device-comp', 300, DAY, 'LOW')
      await submit('device-phone', 450, DAY, ROUNDS_JSON)
      await foldIntoAccount(db, acct.id, { clientId: 'device-comp' }, MS)
      await foldIntoAccount(db, acct.id, { clientId: 'device-phone' }, MS)
      expect(await topScores(db, 'stpete', DAY)).toMatchObject({
        total: 1,
        scores: [450],
      })
      const row = await db
        .prepare(`SELECT score, rounds FROM scores WHERE client_id = 'acct:1'`)
        .first()
      expect(row).toEqual({ score: 450, rounds: ROUNDS_JSON })
    })

    it('never folds another ACCOUNT, and ignores a junk device id', async () => {
      const { value: a } = await make('first')
      const { value: b } = await make('second')
      await submit(accountKey(a.id), 400)
      await foldIntoAccount(db, b.id, { clientId: accountKey(a.id) }, MS)
      await foldIntoAccount(db, b.id, { clientId: null }, MS)
      expect((await topScores(db, 'stpete', DAY)).names).toEqual(['first'])
    })
  })

  describe('readHistory — every day the account still has, for the stats page', () => {
    it("returns each city-day once at its best score, oldest first, and only the account's own", async () => {
      const { value: acct } = await make()
      const { value: other } = await make('someone_else')
      const put = (clientId, city, date, score, lineup) =>
        upsertAndRank(db, { city, date, clientId, score, lineup }, MS)
      const key = accountKey(acct.id)
      await put(key, 'stpete', '2026-11-12', 400, 'aaaa')
      await put(key, 'stpete', '2026-09-01', 120, 'old') // far outside the sync window
      // A replay on a changed lineup: one day, its best score.
      await put(key, 'seattle', '2026-11-11', 200, 'bbbb')
      await put(key, 'seattle', '2026-11-11', 350, 'cccc')
      await put(accountKey(other.id), 'stpete', '2026-11-12', 500, 'aaaa')
      await put('device-uuid-1234', 'stpete', '2026-11-10', 499, 'aaaa')
      expect(await readHistory(db, acct.id)).toEqual({
        days: [
          { city: 'seattle', date: '2026-11-11', score: 350 },
          { city: 'stpete', date: '2026-09-01', score: 120 },
          { city: 'stpete', date: '2026-11-12', score: 400 },
        ],
      })
    })

    it('is empty for a brand-new account', async () => {
      const { value: acct } = await make()
      expect(await readHistory(db, acct.id)).toEqual({ days: [] })
    })
  })

  describe('lifetime history — day_scores outlives the retention prune', () => {
    const put = (clientId, city, date, score, lineup = 'aaaa') =>
      upsertAndRank(db, { city, date, clientId, score, lineup }, MS)

    it('keeps a day the account read before the prune removed its score row', async () => {
      const { value: acct } = await make()
      const key = accountKey(acct.id)
      await put(key, 'stpete', '2026-07-01', 420)
      expect((await readHistory(db, acct.id)).days).toHaveLength(1)
      await pruneOldScores(db, '2026-11-01')
      expect(await readHistory(db, acct.id)).toEqual({
        days: [{ city: 'stpete', date: '2026-07-01', score: 420 }],
      })
    })

    it('the prune itself archives every account’s days first — even one never read — but not anonymous devices', async () => {
      const { value: acct } = await make()
      const key = accountKey(acct.id)
      await put(key, 'stpete', '2026-07-01', 300, 'aaaa')
      await put(key, 'stpete', '2026-07-01', 410, 'bbbb') // replay: best wins
      await put('device-uuid-1234', 'stpete', '2026-07-01', 499)
      expect(await pruneOldScores(db, '2026-11-01')).toBe(3)
      expect(await readHistory(db, acct.id)).toEqual({
        days: [{ city: 'stpete', date: '2026-07-01', score: 410 }],
      })
      const all = await db.prepare('SELECT client_id FROM day_scores').all()
      expect(all.results.map((r) => r.client_id)).toEqual([key])
    })

    it('stores days a device uploads, keeping the better score either way', async () => {
      const { value: acct } = await make()
      const key = accountKey(acct.id)
      await put(key, 'stpete', '2026-11-12', 400)
      await saveHistoryDays(db, acct.id, [
        { city: 'stpete', date: '2026-06-20', score: 350 }, // only the device knows
        { city: 'stpete', date: '2026-11-12', score: 250 }, // server has better
        { city: 'seattle', date: '2026-06-21', score: 500 },
      ])
      await saveHistoryDays(db, acct.id, [
        { city: 'stpete', date: '2026-06-20', score: 100 }, // never lowers
      ])
      expect(await readHistory(db, acct.id)).toEqual({
        days: [
          { city: 'seattle', date: '2026-06-21', score: 500 },
          { city: 'stpete', date: '2026-06-20', score: 350 },
          { city: 'stpete', date: '2026-11-12', score: 400 },
        ],
      })
    })

    it('re-reading or re-uploading an unchanged history writes no rows', async () => {
      const { value: acct } = await make()
      const key = accountKey(acct.id)
      await put(key, 'stpete', '2026-11-12', 400)
      await readHistory(db, acct.id)
      // Count real row changes by wrapping run(): the second pass must be 0.
      let changes = 0
      const counting = {
        ...db,
        prepare: (sql) => {
          const st = db.prepare(sql)
          const wrap = (x) => ({
            ...x,
            run: () => {
              const r = x.run()
              changes += r.meta.changes
              return r
            },
          })
          return { ...wrap(st), bind: (...a) => wrap(st.bind(...a)) }
        },
      }
      await readHistory(counting, acct.id)
      await saveHistoryDays(counting, acct.id, [
        { city: 'stpete', date: '2026-11-12', score: 400 },
        { city: 'stpete', date: '2026-11-12', score: 120 },
      ])
      expect(changes).toBe(0)
      await saveHistoryDays(counting, acct.id, [
        { city: 'stpete', date: '2026-11-12', score: 450 },
      ])
      expect(changes).toBe(1)
      expect((await readHistory(db, acct.id)).days[0].score).toBe(450)
    })

    it('a day adopted from an anonymous device at sign-in joins the history', async () => {
      const { value: acct } = await make()
      await put('device-uuid-1234', 'stpete', '2026-11-11', 360)
      await foldIntoAccount(db, acct.id, { clientId: 'device-uuid-1234' }, MS)
      expect((await readHistory(db, acct.id)).days).toEqual([
        { city: 'stpete', date: '2026-11-11', score: 360 },
      ])
    })
  })

  describe('validateHistoryDays — an upload is bounded, like a streak claim', () => {
    const ok = ['stpete', '2026-11-10', 400]
    it('accepts [city, date, score] tuples and returns them as rows', () => {
      expect(validateHistoryDays([ok], NOW)).toEqual([
        { city: 'stpete', date: '2026-11-10', score: 400 },
      ])
    })
    it('drops unknown cities, impossible dates and scores, and junk', () => {
      const bad = [
        ['atlantis', '2026-11-10', 400],
        ['stpete', '2026-99-99', 400],
        ['stpete', '2026-05-31', 400], // before the game existed
        ['stpete', '2026-11-14', 400], // in the future (NOW is the 12th)
        ['stpete', '2026-11-10', 501],
        ['stpete', '2026-11-10', -1],
        ['stpete', '2026-11-10', 3.5],
        'nope',
        null,
        { city: 'stpete', date: '2026-11-10', score: 400 },
      ]
      expect(validateHistoryDays([...bad, ok], NOW)).toHaveLength(1)
      expect(validateHistoryDays('nope', NOW)).toEqual([])
    })
    it('keeps one row per city-day (the best) and caps how many it takes', () => {
      expect(
        validateHistoryDays(
          [ok, ['stpete', '2026-11-10', 450], ['stpete', '2026-11-10', 100]],
          NOW,
        ),
      ).toEqual([{ city: 'stpete', date: '2026-11-10', score: 450 }])
      const many = Array.from({ length: 500 }, () => ok)
      expect(validateHistoryDays(many, NOW).length).toBeLessThanOrEqual(1)
    })
  })

  describe('readProgress — what another device needs', () => {
    it("returns every city's streak and the recent days with their rounds", async () => {
      const { value: acct } = await make()
      const key = accountKey(acct.id)
      const put = (city, date, score, lineup, rounds = null) =>
        upsertAndRank(
          db,
          { city, date, clientId: key, score, lineup, rounds },
          MS,
        )
      await put('stpete', '2026-11-12', 400, 'aaaa', ROUNDS_JSON)
      await put('seattle', '2026-11-12', 250, 'bbbb')
      // Outside the submission window: not sent.
      await put('stpete', '2026-11-01', 100, 'old')
      await updateStreak(
        db,
        { city: 'stpete', clientId: key, date: '2026-11-12' },
        MS,
      )
      expect(await readProgress(db, acct.id, NOW)).toEqual({
        streaks: [{ city: 'stpete', current: 1, best: 1, last: '2026-11-12' }],
        days: [
          {
            city: 'seattle',
            date: '2026-11-12',
            lineup: 'bbbb',
            score: 250,
            rounds: null,
          },
          {
            city: 'stpete',
            date: '2026-11-12',
            lineup: 'aaaa',
            score: 400,
            rounds: ROUNDS,
          },
        ],
      })
    })

    it('is empty for a brand-new account', async () => {
      const { value: acct } = await make()
      expect(await readProgress(db, acct.id, NOW)).toEqual({
        streaks: [],
        days: [],
      })
    })
  })
})

describe('upsertAndRank keeps rounds in step with the stored score', () => {
  let db
  beforeEach(() => {
    db = freshDb()
  })
  const put = (score, rounds) =>
    upsertAndRank(
      db,
      {
        city: 'stpete',
        date: '2026-11-12',
        clientId: 'device-aaaa',
        score,
        lineup: 'aaaa',
        rounds,
      },
      MS,
    )
  const stored = () =>
    db.prepare(`SELECT score, rounds FROM scores`).bind().first()

  it('a lower re-submit changes nothing', async () => {
    await put(400, 'A')
    await put(300, 'B')
    expect(await stored()).toEqual({ score: 400, rounds: 'A' })
  })
  it('a higher one replaces both', async () => {
    await put(300, 'B')
    await put(400, 'A')
    expect(await stored()).toEqual({ score: 400, rounds: 'A' })
  })
  it('the same score fills in rounds a pre-accounts row lacked', async () => {
    await put(400, null)
    await put(400, 'A')
    expect(await stored()).toEqual({ score: 400, rounds: 'A' })
  })
})

/**
 * D1 bills rows READ against a daily cap shared by the whole Cloudflare
 * account (docs/OPERATIONS.md §D1 read budget): the by-player reads behind a
 * signed-in app load must stay keyed, not scan a table.
 */
describe('query plans (rows read) — account reads', () => {
  let db
  beforeEach(() => {
    db = freshDb()
  })
  const plan = (sql, ...args) =>
    db
      .prepare('EXPLAIN QUERY PLAN ' + sql)
      .bind(...args)
      .all()
      .results.map((r) => r.detail)

  it('a player’s streaks across cities are an index lookup, already in city order', () => {
    expect(plan(STREAK_ROWS_SQL, 'acct:1')).toEqual([
      'SEARCH streaks USING INDEX idx_streaks_client (client_id=?)',
    ])
    expect(
      plan(`DELETE FROM streaks WHERE client_id = ?1`, 'device-A'),
    ).toEqual(['SEARCH streaks USING INDEX idx_streaks_client (client_id=?)'])
  })

  it('/me reads only the account’s days inside the window', () => {
    const p = plan(PROGRESS_DAYS_SQL, 'acct:1', '2026-11-11')
    expect(p[0]).toBe(
      'SEARCH scores USING INDEX idx_scores_client_date (client_id=? AND date>?)',
    )
    expect(p.filter((d) => d.startsWith('SCAN'))).toEqual([])
  })

  it('dropping a player’s board snapshots is keyed on both tables', () => {
    const p = plan(DROP_PLAYER_SNAPSHOTS_SQL, 'acct:1').join('\n')
    expect(p).toContain('idx_scores_client_date (client_id=?)')
    expect(p).not.toMatch(/SCAN (board_cache|scores)/)
  })
})

describe('board snapshots follow who a row belongs to', () => {
  const DAY = '2026-11-12'
  let db
  beforeEach(() => {
    db = freshDb()
  })
  const submit = (clientId, score, date = DAY, city = 'stpete') =>
    upsertAndRank(db, { city, date, clientId, score }, MS)
  const names = async (city = 'stpete', date = DAY) =>
    boardView(await boardSnapshot(db, city, date, MS)).names

  it('a rename shows on the account’s boards at once, and leaves other boards’ snapshots alone', async () => {
    const { value: acct } = await createAccount(
      db,
      { username: 'spicy_al', name: 'Al', pass: PASS },
      MS,
    )
    await submit(accountKey(acct.id), 400)
    await submit('device-other', 300, DAY, 'seattle')
    expect(await names()).toEqual(['Al'])
    await names('seattle')
    await renameAccount(db, acct.id, 'Big Al')
    expect(await names()).toEqual(['Big Al'])
    const left = db.prepare(`SELECT city FROM board_cache ORDER BY city`).all()
    expect(left.results.map((r) => r.city)).toEqual(['seattle', 'stpete'])
  })

  it('signing in after playing turns the anonymous row into the account’s at once', async () => {
    const { value: acct } = await createAccount(
      db,
      { username: 'spicy_al', name: 'Al', pass: PASS },
      MS,
    )
    await submit('device-comp', 400)
    expect(await names()).toEqual([''])
    await foldIntoAccount(db, acct.id, { clientId: 'device-comp' }, MS)
    expect(await names()).toEqual(['Al'])
  })
})
