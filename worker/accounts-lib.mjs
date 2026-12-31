/**
 * Optional accounts for the leaderboard Worker: a username, a password and a
 * display name (no email). Validation, password hashing, sessions, and the
 * fold that lets an account INHERIT what its devices already have. Ported
 * from CampusPinShowdown's accounts-lib.mjs; where that game has one board,
 * this one has a board and a streak PER CITY, so the streak claims, the fold
 * and the progress read all work on lists (YourSchoolAllStars' shape).
 *
 * How an account sits in the existing schema: its scores and streaks are
 * ordinary `scores` / `streaks` rows whose `client_id` is the player key
 * `acct:<id>` (accountKey). A browser-minted device id cannot contain ':'
 * (isValidClientId), so the key cannot be forged, and rank / total / board /
 * keep-max / streak all treat a signed-in player on three devices as ONE
 * competitor with no change to those queries.
 *
 * Kept out of the entry module for the same reason as leaderboard-lib.mjs
 * (the Workers runtime rejects non-handler exports on the entry).
 *
 * Trust model (docs/PLAN.md §11.7): scores and streaks are computed in
 * the browser, so anti-cheat stays a non-goal. The controls here stop
 * accidents, drive-by abuse and account takeover.
 */

import {
  CITY_TZ,
  archiveDayScores,
  dateKeyFor,
  isValidClientId,
  isValidDateKey,
  isValidScore,
  previousDateKey,
  validDateKeys,
} from './leaderboard-lib.mjs'

export const MAX_SESSIONS_PER_ACCOUNT = 10
/** Server half of the split KDF — small because Workers Free allows ~10 ms CPU. */
export const SERVER_KDF_ITERATIONS = 1000
/**
 * No streak can predate the game. The game has no puzzle #1 constant, so this
 * is a deliberately early floor (the first dated entry in the docs is
 * 2026-06-06); it only bounds how long a claimed streak can be.
 */
export const EPOCH_DATE_KEY = '2026-06-01'

const fail = (status, error) => ({ ok: false, status, error })

/** The `client_id` under which an account's scores and streaks are stored. */
export function accountKey(id) {
  return `acct:${id}`
}

// ---- Validation ---------------------------------------------------------------

/** A session token: 48 hex chars (24 random bytes). */
export function isValidToken(t) {
  return typeof t === 'string' && /^[0-9a-f]{48}$/.test(t)
}

/** The client-derived password key: 64 hex chars (PBKDF2-SHA256 output). */
export function isValidPass(p) {
  return typeof p === 'string' && /^[0-9a-f]{64}$/.test(p)
}

/**
 * Words a display name or username may not contain (matched on the letters
 * only, so "f.u.c.k" and "FUCK" are caught). Deliberately short, and free of
 * fragments that sit inside real names (Hancock, Dickinson, "Spicy"): it
 * stops the obvious, it is not a moderation system (an admin can rename by
 * hand — docs/OPERATIONS.md).
 */
const BLOCKED = [
  'fuck',
  'shit',
  'cunt',
  'nigg',
  'faggot',
  'bitch',
  'whore',
  'slut',
  'rapist',
  'nazi',
  'hitler',
  'kike',
  'porn',
  'pussy',
]
/** Digits and symbols commonly swapped in for letters. */
const LEET = {
  0: 'o',
  1: 'i',
  3: 'e',
  4: 'a',
  5: 's',
  7: 't',
  '@': 'a',
  $: 's',
  '!': 'i',
}

export function isClean(text) {
  // Fold compatibility forms and accents, undo leetspeak, then match on the
  // bare letters. Names are Latin-script only (validateName), so lookalike
  // letters from other scripts never get here.
  const letters = text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[0134578@$!]/g, (c) => LEET[c])
    .replace(/[^a-z]/g, '')
  return !BLOCKED.some((w) => letters.includes(w))
}

/**
 * Display name: 2–20 chars of Latin letters (accents allowed), digits, space
 * and _ . - '. NFKC first, so fullwidth forms become plain characters;
 * Latin-only, so a Cyrillic or Greek lookalike cannot impersonate another
 * player or slip a blocked word past the filter. The charset also keeps
 * markup out of the leaderboard.
 */
export function validateName(raw) {
  if (typeof raw !== 'string') return fail(400, 'invalid name')
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (name.length < 2 || name.length > 20)
    return fail(400, 'name must be 2 to 20 characters')
  if (!/^[\p{Script=Latin}0-9 _.'-]+$/u.test(name))
    return fail(400, "name can use letters, numbers, spaces and _ . - '")
  if (!isClean(name)) return fail(400, 'pick a different name')
  return { ok: true, value: name }
}

/** Username: 3–20 of a-z 0-9 _ (stored lowercased). Never an email. */
export function validateUsername(raw) {
  if (typeof raw !== 'string') return fail(400, 'invalid username')
  const username = raw.trim().toLowerCase()
  if (username.includes('@'))
    return fail(
      400,
      'a username is not an email: use 3 to 20 letters, numbers or _',
    )
  if (!/^[a-z0-9_]{3,20}$/.test(username))
    return fail(400, 'username must be 3 to 20 letters, numbers or _')
  if (!isClean(username)) return fail(400, 'pick a different username')
  return { ok: true, value: username }
}

const isCount = (n) => Number.isInteger(n) && n >= 1
const DAY_MS = 86_400_000

/**
 * A device vouching for the streaks in its localStorage — one per city — so
 * an account created today inherits streaks built before accounts existed
 * (the server's own table missed every day a submit failed, and all of them
 * before the leaderboard was switched on). Unverifiable, like the scores
 * themselves — so each is only bounded: a known city, a real day no later
 * than that city's submission window, no earlier than the game, and no longer
 * than the game has existed. `raw` is `[{ city, current, best, last }, …]`.
 * Returns the streak rows; anything else — junk, an unknown city, a second
 * claim for the same city — is dropped (that claim is then ignored).
 */
export function validateStreakClaims(raw, now) {
  if (!Array.isArray(raw)) return []
  const out = new Map()
  // One per city is all a device has; the cap bounds the loop on junk.
  for (const c of raw.slice(0, 4 * Object.keys(CITY_TZ).length)) {
    if (!c || typeof c !== 'object') continue
    const { city, current, best, last } = c
    const timeZone = typeof city === 'string' ? CITY_TZ[city] : undefined
    if (!timeZone || out.has(city)) continue
    if (!isCount(current) || !isCount(best) || best < current) continue
    if (typeof last !== 'string' || !isValidDateKey(last)) continue
    const latest = [...validDateKeys(now, timeZone)].sort().pop()
    if (last < EPOCH_DATE_KEY || last > latest) continue
    const possible =
      Math.round((Date.parse(last) - Date.parse(EPOCH_DATE_KEY)) / DAY_MS) + 1
    if (best > possible) continue
    out.set(city, { city, current, best, last_played_date: last })
  }
  return [...out.values()]
}

// ---- Crypto -------------------------------------------------------------------

const hex = (buf) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  )

export async function sha256Hex(text) {
  return hex(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  )
}

export function randomHex(bytes) {
  const b = new Uint8Array(bytes)
  crypto.getRandomValues(b)
  return hex(b)
}

/**
 * Passwords use a SPLIT KDF: the browser stretches the password (PBKDF2,
 * 150k iterations, salted with the username — src/lib/account.ts) and sends
 * only that derived key; the server stretches it again with a random
 * per-account salt before storing. The plaintext password never leaves the
 * device, the expensive part runs on the client (Workers Free = ~10 ms CPU),
 * and the stored hash is not replayable as a login.
 */
export async function hashPass(pass, saltHex) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(pass),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: enc.encode(saltHex),
      iterations: SERVER_KDF_ITERATIONS,
    },
    key,
    256,
  )
  return hex(bits)
}

/** Constant-time comparison of two equal-length hex strings. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length)
    return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// ---- Accounts + sessions ------------------------------------------------------

/**
 * Create an account. 409 when the username is taken (the UNIQUE constraint
 * decides a race). An empty display name defaults to the username.
 */
export async function createAccount(db, { username, name, pass }, now) {
  const taken = await db
    .prepare(`SELECT 1 AS x FROM accounts WHERE username = ?1`)
    .bind(username)
    .first()
  if (taken) return fail(409, 'that username is taken')
  const salt = randomHex(16)
  const hash = await hashPass(pass, salt)
  const shown = name || username
  let row
  try {
    row = await db
      .prepare(
        `INSERT INTO accounts (username, name, pass_salt, pass_hash, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id`,
      )
      .bind(username, shown, salt, hash, now)
      .first()
  } catch {
    return fail(409, 'that username is taken')
  }
  return { ok: true, value: { id: row.id, username, name: shown } }
}

/** A salt to burn equal work on when the username does not exist. */
const DUMMY_SALT = '00000000000000000000000000000000'

/**
 * Check a username + password key. The same error and the same amount of
 * hashing whether the username exists or not.
 */
export async function verifyLogin(db, username, pass) {
  const row = await db
    .prepare(
      `SELECT id, username, name, pass_salt, pass_hash FROM accounts WHERE username = ?1`,
    )
    .bind(username)
    .first()
  const hash = await hashPass(pass, row?.pass_salt ?? DUMMY_SALT)
  if (!row || !safeEqual(hash, row.pass_hash))
    return fail(401, 'wrong username or password')
  return {
    ok: true,
    value: { id: row.id, username: row.username, name: row.name },
  }
}

/** Mint a session token for one device; keeps only the newest few. */
export async function openSession(db, accountId, now) {
  const token = randomHex(24)
  await db
    .prepare(
      `INSERT INTO sessions (token_hash, account_id, created_at) VALUES (?1, ?2, ?3)`,
    )
    .bind(await sha256Hex(token), accountId, now)
    .run()
  await db
    .prepare(
      `DELETE FROM sessions WHERE account_id = ?1 AND token_hash NOT IN (
         SELECT token_hash FROM sessions WHERE account_id = ?1
         ORDER BY created_at DESC, token_hash LIMIT ?2)`,
    )
    .bind(accountId, MAX_SESSIONS_PER_ACCOUNT)
    .run()
  return token
}

export async function closeSession(db, token) {
  if (!isValidToken(token)) return
  await db
    .prepare(`DELETE FROM sessions WHERE token_hash = ?1`)
    .bind(await sha256Hex(token))
    .run()
}

/** The account behind a session token, or null. */
export async function accountForToken(db, token) {
  if (!isValidToken(token)) return null
  const row = await db
    .prepare(
      `SELECT a.id, a.username, a.name FROM sessions s
       JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?1`,
    )
    .bind(await sha256Hex(token))
    .first()
  return row ?? null
}

/**
 * Replace an account's password (a fresh salt each time) and sign it out
 * everywhere except the session behind `keepToken` — one atomic batch, so a
 * changed password never leaves the old sessions alive.
 */
export async function changeAccountPassword(db, accountId, pass, keepToken) {
  const salt = randomHex(16)
  const hash = await hashPass(pass, salt)
  await db.batch([
    db
      .prepare(
        `DELETE FROM sessions WHERE account_id = ?1 AND token_hash != ?2`,
      )
      .bind(accountId, await sha256Hex(keepToken)),
    db
      .prepare(
        `UPDATE accounts SET pass_salt = ?1, pass_hash = ?2 WHERE id = ?3`,
      )
      .bind(salt, hash, accountId),
  ])
}

/**
 * Drop the stored board snapshots (leaderboard-lib.mjs: boardSnapshot) of
 * every city-day player `?1` has a score on, so a change to WHO a row belongs
 * to — a new display name, a device's rows moving to an account — shows on
 * the next read instead of after the snapshot's TTL. Reads only that
 * player's own score rows (idx_scores_client_date).
 */
export const DROP_PLAYER_SNAPSHOTS_SQL = `
  DELETE FROM board_cache WHERE (city, date) IN (
    SELECT city, date FROM scores WHERE client_id = ?1)`

export async function renameAccount(db, accountId, name) {
  await db.batch([
    db
      .prepare(`UPDATE accounts SET name = ?1 WHERE id = ?2`)
      .bind(name, accountId),
    db.prepare(DROP_PLAYER_SNAPSHOTS_SQL).bind(accountKey(accountId)),
  ])
}

// ---- Inheriting a device's progress -------------------------------------------

/**
 * Two streaks for the same player, as one. The later last-played day decides
 * the count — on the same day, the LONGER one (the owner's rule: two devices
 * with different streaks become the longer). When the two days are
 * consecutive the run is unbroken, so it is at least the earlier count + 1.
 * A streak whose last day is older than that has lapsed and does not come
 * back; `best` only ever grows.
 *
 * Consistent with advanceStreak's guard (leaderboard-lib.mjs: a day older than
 * the last one counted changes nothing): the side with the OLDER last day
 * never moves `last_played_date` back and never lowers the count — it can
 * only raise `best`, or extend the run when it ends the day before. The
 * client applies the same rule (src/lib/sync.ts: mergeServerStreak).
 */
export function mergeStreaks(a, b) {
  if (!a) return b ?? null
  if (!b) return a
  const [older, newer] =
    a.last_played_date <= b.last_played_date ? [a, b] : [b, a]
  let current
  if (older.last_played_date === newer.last_played_date)
    current = Math.max(older.current, newer.current)
  else if (previousDateKey(newer.last_played_date) === older.last_played_date)
    current = Math.max(newer.current, older.current + 1)
  else current = newer.current
  return {
    current,
    best: Math.max(a.best, b.best, current),
    last_played_date: newer.last_played_date,
  }
}

/**
 * Merge `incoming` (a validated streak claim for `city`) into the streak
 * stored for player `key` (mergeStreaks) and write the result. Runs on every
 * submit that carries the device's own local streak — so a day whose submit
 * never reached the server (offline, rate-limited, an outage) cannot leave
 * the server's count behind the player's real one. Unverifiable, like the
 * scores; bounded by validateStreakClaims. Returns `{ current, best }`.
 */
export async function absorbStreak(db, city, key, incoming, now) {
  const stored = await db
    .prepare(
      `SELECT current, best, last_played_date
       FROM streaks WHERE city = ?1 AND client_id = ?2`,
    )
    .bind(city, key)
    .first()
  const next = mergeStreaks(stored, incoming)
  // The usual case on a submit: the claim adds nothing — skip the write.
  if (
    stored &&
    stored.current === next.current &&
    stored.best === next.best &&
    stored.last_played_date === next.last_played_date
  )
    return { current: next.current, best: next.best }
  await db
    .prepare(
      `INSERT INTO streaks (city, client_id, current, best, last_played_date, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(city, client_id) DO UPDATE SET
         current = excluded.current,
         best = excluded.best,
         last_played_date = excluded.last_played_date,
         updated_at = excluded.updated_at`,
    )
    .bind(city, key, next.current, next.best, next.last_played_date, now)
    .run()
  return { current: next.current, best: next.best }
}

/**
 * One player's streak in every city. By player alone, which the streaks
 * primary key (city, client_id) cannot serve: idx_streaks_client (migration
 * 0007) does — without it this scanned the whole, never-pruned table on every
 * signed-in app load. accounts.test.mjs pins the plan.
 */
export const STREAK_ROWS_SQL = `
  SELECT city, current, best, last_played_date
  FROM streaks WHERE client_id = ?1 ORDER BY city`

const streakRows = (db, clientId) => db.prepare(STREAK_ROWS_SQL).bind(clientId)

/**
 * Fold what a device already has into account `accountId`, across every city:
 *
 * - `clientId` — the device's ANONYMOUS id. Its score rows move to the
 *   account (where both have one for the same city, day and lineup, the
 *   better score stands, with its rounds) and its server streaks are merged,
 *   then the anonymous rows are deleted — so signing in after playing leaves
 *   one row on each board, not an anonymous twin. Knowing the id is the proof
 *   of owning it (the board never shows ids). Anything that is not a device
 *   id — junk, or another account's key — is ignored: accounts never merge.
 * - `claims` — the device's local streaks (validateStreakClaims), merged too.
 *
 * Bounded D1 work whatever the number of cities: the streaks are read once,
 * merged here (mergeStreaks), and written in one batch.
 *
 * @param {{ clientId?: unknown, claims?: Array<{ city: string, current: number, best: number, last_played_date: string }> }} from
 */
export async function foldIntoAccount(db, accountId, from, now) {
  const key = accountKey(accountId)
  const incoming = []
  const cleanup = []
  if (isValidClientId(from.clientId)) {
    const device = from.clientId
    await db.batch([
      // The boards these rows are on change hands: drop their snapshots
      // (before the rows move — it finds them by the device's id).
      db.prepare(DROP_PLAYER_SNAPSHOTS_SQL).bind(device),
      db
        .prepare(
          `INSERT INTO scores (city, date, client_id, lineup, score, rounds, created_at, updated_at)
           SELECT city, date, ?2, lineup, score, rounds, created_at, updated_at
             FROM scores WHERE client_id = ?1
           ON CONFLICT(city, date, client_id, lineup) DO UPDATE SET
             rounds = CASE
               WHEN excluded.score > score THEN excluded.rounds
               WHEN rounds IS NULL AND excluded.score = score THEN excluded.rounds
               ELSE rounds END,
             score = MAX(score, excluded.score),
             updated_at = MAX(updated_at, excluded.updated_at)`,
        )
        .bind(device, key),
      db.prepare(`DELETE FROM scores WHERE client_id = ?1`).bind(device),
    ])
    incoming.push(...(await streakRows(db, device).all()).results)
    cleanup.push(
      db.prepare(`DELETE FROM streaks WHERE client_id = ?1`).bind(device),
    )
  }
  incoming.push(...(from.claims ?? []))
  if (incoming.length === 0) return

  const mine = new Map(
    (await streakRows(db, key).all()).results.map((r) => [r.city, r]),
  )
  const changed = new Map()
  for (const row of incoming) {
    const before = mine.get(row.city) ?? null
    const next = mergeStreaks(before, row)
    if (
      before &&
      before.current === next.current &&
      before.best === next.best &&
      before.last_played_date === next.last_played_date
    )
      continue
    const merged = { city: row.city, ...next }
    mine.set(row.city, merged)
    changed.set(row.city, merged)
  }
  const writes = [...changed.values()].map((r) =>
    db
      .prepare(
        `INSERT INTO streaks (city, client_id, current, best, last_played_date, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(city, client_id) DO UPDATE SET
           current = excluded.current,
           best = MAX(best, excluded.best),
           last_played_date = excluded.last_played_date,
           updated_at = excluded.updated_at
         -- The merge above was computed from a row read a moment ago. If a
         -- score submit advanced the streak since, never write over it with
         -- the older picture (the same rule as advanceStreak's guard).
         WHERE excluded.last_played_date >= last_played_date`,
      )
      .bind(r.city, key, r.current, r.best, r.last_played_date, now),
  )
  // The device's streak rows go in the SAME batch as the account's new ones,
  // so a failure can never delete a streak that was not carried over.
  if (writes.length + cleanup.length > 0)
    await db.batch([...writes, ...cleanup])
}

function parseRounds(text) {
  if (typeof text !== 'string') return null
  try {
    const v = JSON.parse(text)
    return Array.isArray(v) ? v : null
  } catch {
    return null
  }
}

/**
 * What another device needs to pick up where this account left off: every
 * city's streak, and the results still inside a submission window (so
 * "today", in whichever city) with their per-round detail. Best score first
 * within a city's day. Only ever the caller's own rows.
 */
/** The most uploaded days one request may carry (the body cap is ~4 kB). */
export const MAX_HISTORY_DAYS = 100

/**
 * A signed-in device's own saved days, as it uploads them for the account's
 * lifetime history: `[city, date, score]` tuples. Like a streak claim this is
 * unverifiable — the scores themselves are client-computed — so it is only
 * BOUNDED: a known city, a real day no earlier than the game's first
 * (EPOCH_DATE_KEY) and no later than that city's today, an integer total in
 * range, one row per city-day (the best), at most MAX_HISTORY_DAYS a request.
 */
export function validateHistoryDays(raw, now) {
  if (!Array.isArray(raw)) return []
  const out = new Map()
  for (const d of raw.slice(0, MAX_HISTORY_DAYS)) {
    if (!Array.isArray(d)) continue
    const [city, date, score] = d
    const timeZone = typeof city === 'string' ? CITY_TZ[city] : undefined
    if (!timeZone) continue
    if (typeof date !== 'string' || !isValidDateKey(date)) continue
    if (date < EPOCH_DATE_KEY || date > dateKeyFor(now, timeZone)) continue
    if (!isValidScore(score)) continue
    const key = `${city}|${date}`
    const prev = out.get(key)
    if (!prev || score > prev.score) out.set(key, { city, date, score })
  }
  return [...out.values()]
}

/** Store validated uploaded days for an account; a day keeps its best score. */
export async function saveHistoryDays(db, accountId, days) {
  if (days.length === 0) return
  // One statement for the whole upload (the days travel as a JSON array), so
  // it stays far inside D1's per-query parameter and per-request query limits.
  await db
    .prepare(
      `INSERT INTO day_scores (client_id, city, date, score)
       SELECT ?1, value ->> 0, value ->> 1, value ->> 2 FROM json_each(?2)
       WHERE true
       ON CONFLICT(client_id, city, date) DO UPDATE SET
         score = excluded.score
       WHERE excluded.score > day_scores.score`,
    )
    .bind(
      accountKey(accountId),
      JSON.stringify(days.map((d) => [d.city, d.date, d.score])),
    )
    .run()
}

/**
 * The account's lifetime history for the stats page (src/lib/stats.ts): one
 * row per city and date at the day's best total, from every device, for as
 * long as the account has existed. Reads `day_scores` (migration 0006) after
 * first copying in whatever `scores` holds for this account, so a day played a
 * moment ago — or adopted from an anonymous device at sign-in — is already
 * there. Totals only: no rounds, ids or lineups.
 */
export async function readHistory(db, accountId) {
  const key = accountKey(accountId)
  await archiveDayScores(db, { clientId: key })
  const { results } = await db
    .prepare(
      `SELECT city, date, score FROM day_scores
       WHERE client_id = ?1
       ORDER BY city, date`,
    )
    .bind(key)
    .all()
  return {
    days: results.map((r) => ({
      city: r.city,
      date: r.date,
      score: Number(r.score),
    })),
  }
}

/**
 * An account's results from date ?2 on (the days still inside a submission
 * window). idx_scores_client_date (client_id, date — migration 0007) makes
 * this read only those few days; on client_id alone it walked every row the
 * account had in the last 90 days, on every signed-in app load.
 * accounts.test.mjs pins the plan.
 */
export const PROGRESS_DAYS_SQL = `
  SELECT city, date, lineup, score, rounds FROM scores
  WHERE client_id = ?1 AND date >= ?2
  ORDER BY city, date, score DESC, lineup`

export async function readProgress(db, accountId, now) {
  const key = accountKey(accountId)
  // The earliest day any city still accepts.
  const since = Object.values(CITY_TZ)
    .flatMap((timeZone) => [...validDateKeys(now, timeZone)])
    .sort()[0]
  const days = db.prepare(PROGRESS_DAYS_SQL).bind(key, since)
  const [st, sc] = await db.batch([streakRows(db, key), days])
  return {
    streaks: st.results.map((s) => ({
      city: s.city,
      current: Number(s.current),
      best: Number(s.best),
      last: s.last_played_date,
    })),
    days: sc.results.map((r) => ({
      city: r.city,
      date: r.date,
      lineup: r.lineup,
      score: Number(r.score),
      rounds: parseRounds(r.rounds),
    })),
  }
}
