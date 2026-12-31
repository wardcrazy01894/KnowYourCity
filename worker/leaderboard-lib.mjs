/**
 * Pure helpers + constants for the leaderboard Worker.
 *
 * These live in a SEPARATE module (not the Worker entry) on purpose: the Workers
 * runtime enumerates the *entry* module's named exports and rejects any that
 * aren't a function/ExportedHandler — so a `export const MAX_TOTAL = 500` in the
 * entry crashes the worker at boot. Keeping constants + validation here lets the
 * entry (leaderboard.mjs) export only `default`, and keeps everything unit
 * testable without a Worker or a database (leaderboard.test.mjs).
 */

/** Perfect day = 5 rounds × 100. Kept in step with the client's
 *  ROUNDS_PER_DAY × MAX_ROUND_SCORE (src/lib/daily.ts, src/lib/scoring.ts). */
export const MAX_TOTAL = 500
/** Rounds in a day and the most one is worth (client: ROUNDS_PER_DAY,
 *  MAX_ROUND_SCORE). */
export const ROUNDS_PER_DAY = 5
export const MAX_ROUND_SCORE = 100

/**
 * City → IANA timezone. The worker recomputes the city-local date itself to
 * validate submissions, so this MUST be kept in step with cities.json — a test
 * (leaderboard.test.mjs) compares the two, and the worker must be REDEPLOYED
 * after a city is added or its leaderboard answers "unknown city". (Only the
 * timezone is needed here; the rest of a city's config stays client-side.)
 */
export const CITY_TZ = {
  stpete: 'America/New_York',
  statecollege: 'America/New_York',
  annarbor: 'America/Detroit',
  seattle: 'America/Los_Angeles',
  chicago: 'America/Chicago',
  richmond: 'America/New_York',
  midlothian: 'America/New_York',
}

/** City-local calendar day ("YYYY-MM-DD") for `now` — mirrors the client's
 *  getDateKey (src/lib/daily.ts) so client and server agree on the rollover. */
export function dateKeyFor(now, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now)
}

/**
 * The set of city-local date keys we accept for `now`: yesterday, today, and
 * tomorrow in the city's timezone. The ±1-day window tolerates clock skew, the
 * midnight rollover (a player who started before and finished after), and DST
 * transitions, while still rejecting attempts to seed arbitrary days.
 */
export function validDateKeys(now, timeZone) {
  const DAY = 86_400_000
  return new Set([
    dateKeyFor(new Date(now.getTime() - DAY), timeZone),
    dateKeyFor(now, timeZone),
    dateKeyFor(new Date(now.getTime() + DAY), timeZone),
  ])
}

/** True for a real integer total in [0, MAX_TOTAL]. Rejects NaN/floats/strings. */
export function isValidScore(score) {
  return Number.isInteger(score) && score >= 0 && score <= MAX_TOTAL
}

/** Anonymous device id shape: UUID-ish, kept short and charset-safe. It can
 *  never contain ':', so it can never be an account's player key
 *  (accounts-lib.mjs: accountKey). */
export function isValidClientId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id)
}

/**
 * Lineup hash shape (see client progress.ts:lineupHash — base36 of a 32-bit
 * hash). Identifies WHICH official set a completion was for, so a player who
 * replays a CHANGED set gets a distinct row. Empty string is the legacy bucket
 * (rows from before lineups existed, and old clients that don't send one).
 */
export function isValidLineup(v) {
  return typeof v === 'string' && /^[0-9a-z]{0,16}$/.test(v)
}

/**
 * The per-round detail behind a score: `[[lat, lng, score], …]`, one entry per
 * round — the guess pin and the round's points. It is what lets an account's
 * OTHER device show the finished day (src/lib/sync.ts). Optional (clients from
 * before accounts send none → `null`); when present it must be well-formed
 * and add up to `score`. Returns the normalised JSON text to store.
 */
export function validateRounds(raw, score) {
  if (raw == null) return { ok: true, value: null }
  const bad = { ok: false, status: 400, error: 'invalid rounds' }
  if (!Array.isArray(raw) || raw.length !== ROUNDS_PER_DAY) return bad
  const out = []
  let sum = 0
  for (const r of raw) {
    if (!Array.isArray(r) || r.length !== 3) return bad
    const [lat, lng, pts] = r
    if (typeof lat !== 'number' || !(lat >= -90 && lat <= 90)) return bad
    if (typeof lng !== 'number' || !(lng >= -180 && lng <= 180)) return bad
    if (!Number.isInteger(pts) || pts < 0 || pts > MAX_ROUND_SCORE) return bad
    // ~0.1 m: finer than a tap on a city map can be.
    out.push([+lat.toFixed(6), +lng.toFixed(6), pts])
    sum += pts
  }
  if (sum !== score) return bad
  return { ok: true, value: JSON.stringify(out) }
}

/**
 * The points a player scored on each round, read back from a stored `rounds`
 * text for the PUBLIC board: `[pts, …]`, one per round — the guess
 * coordinates are dropped here and never leave the server on a board read.
 * A stored value is re-checked on the way out (not trusted because it was
 * valid on the way in): anything malformed, or that does not add up to the
 * row's `score`, reads as null and the row simply shows no detail.
 */
export function roundPoints(text, score) {
  if (typeof text !== 'string') return null
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  const v = validateRounds(raw, score)
  if (!v.ok || v.value === null) return null
  return JSON.parse(v.value).map((r) => r[2])
}

/** True if `key` is a REAL calendar date in YYYY-MM-DD form (mirrors the
 *  client's isValidDateKey — rejects 2026-99-99 etc. via a UTC round-trip). */
export function isValidDateKey(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false
  const d = new Date(key + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === key
}

/** Max rows the view endpoint returns — caps the read so a busy day stays cheap
 *  and the anonymous list can't be scraped wholesale. */
export const TOP_LIMIT = 100

/**
 * Validate a leaderboard VIEW query (read-only). Any real past/today/future date
 * is allowed (read-only, capped), but the city must be known. Pure.
 */
export function validateView(query) {
  const city = String(query?.city ?? '')
  if (!CITY_TZ[city]) return { ok: false, status: 400, error: 'unknown city' }
  const date = String(query?.date ?? '')
  if (!isValidDateKey(date))
    return { ok: false, status: 400, error: 'invalid date' }
  return { ok: true, value: { city, date } }
}

/**
 * Validate + normalize a submission against the server's clock. Returns
 * `{ ok: true, value }` or `{ ok: false, status, error }`. Pure given `now`, so
 * every branch (unknown city, out-of-window date, bad score/id) is unit-testable
 * without a Worker or a database.
 */
export function validateSubmission(body, now = new Date()) {
  const city = String(body?.city ?? '')
  const timeZone = CITY_TZ[city]
  if (!timeZone) return { ok: false, status: 400, error: 'unknown city' }

  const date = String(body?.date ?? '')
  if (!validDateKeys(now, timeZone).has(date))
    return { ok: false, status: 400, error: 'date out of range' }

  const score = body?.score
  if (!isValidScore(score))
    return { ok: false, status: 400, error: 'invalid score' }

  const clientId = body?.clientId
  if (!isValidClientId(clientId))
    return { ok: false, status: 400, error: 'invalid clientId' }

  // Optional: absent (old clients) → '' legacy bucket. A replay against a
  // changed official set sends a different hash → a distinct row that day.
  const lineup = body?.lineup == null ? '' : String(body.lineup)
  if (!isValidLineup(lineup))
    return { ok: false, status: 400, error: 'invalid lineup' }

  const rounds = validateRounds(body?.rounds, score)
  if (!rounds.ok) return rounds

  return {
    ok: true,
    value: { city, date, score, clientId, lineup, rounds: rounds.value },
  }
}

/**
 * A player's best score on a day's board (?1 city, ?2 date, ?3 player key),
 * NULL when they have none. `MAX(+score)`: the `+` keeps SQLite from answering
 * MAX() off idx_scores_rank (city, date, score), which walks the day's scores
 * from the top until it meets this player — the primary-key prefix
 * (city, date, client_id) reads only the player's own rows.
 * leaderboard-db.test.mjs pins the plan. Used by the exact read (topScores)
 * only: the worker reads a player's best from `day_best` (STANDING_SQL).
 */
export const PLAYER_BEST_SQL = `
  SELECT MAX(+score) AS score FROM scores
  WHERE city = ?1 AND date = ?2 AND client_id = ?3`

/**
 * What a standing is worked out from (?1 city, ?2 date, ?3 player key): the
 * day's running `counts` and the player's own `best` — two keyed rows from
 * the tables migration 0008 keeps with triggers on `scores`. It never reads
 * the day's score rows: the query it replaces walked one row per player on
 * the board on EVERY submit, so a day cost about players² rows per city (D1
 * bills rows read). leaderboard-db.test.mjs pins the plan.
 */
export const STANDING_SQL = `
  SELECT
    (SELECT counts FROM day_hist WHERE city = ?1 AND date = ?2) AS counts,
    (SELECT score FROM day_best
       WHERE city = ?1 AND date = ?2 AND client_id = ?3) AS best`

/**
 * `day_hist.counts` (JSON text, {"s450": 3, …}) → { 450: 3, … }: how many
 * players have exactly that best total. Anything unreadable is an empty day;
 * junk entries and zero counts are dropped. Pure.
 */
export function parseCounts(text) {
  const out = {}
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return out
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, n] of Object.entries(raw)) {
    const m = /^s(\d{1,3})$/.exec(key)
    if (!m || !isValidScore(+m[1])) continue
    if (Number.isInteger(n) && n > 0) out[+m[1]] = n
  }
  return out
}

/** Players on the day's board, from its counts. Pure. */
function fieldSize(counts) {
  let total = 0
  for (const n of Object.values(counts)) total += n
  return total
}

/** 1-based rank of `score`: players whose best beats it, + 1 (ties share a
 *  rank — the same counting the exact read uses). Pure. */
function rankOf(counts, score) {
  let better = 0
  for (const [s, n] of Object.entries(counts)) if (+s > score) better += n
  return better + 1
}

/** The day's running counts (one keyed row), parsed. */
export async function dayCounts(db, city, date) {
  const row = await db
    .prepare(`SELECT counts FROM day_hist WHERE city = ?1 AND date = ?2`)
    .bind(city, date)
    .first()
  return parseCounts(row?.counts)
}

/**
 * The day's running counts and, with a `playerKey`, that player's best score
 * of the day (null when they have none): `{ counts, best }`. Two keyed rows
 * in one statement — or just the counts row when nobody is asking.
 */
export async function dayStanding(db, city, date, playerKey = null) {
  if (!playerKey) return { counts: await dayCounts(db, city, date), best: null }
  const row = await db.prepare(STANDING_SQL).bind(city, date, playerKey).first()
  return {
    counts: parseCounts(row?.counts),
    best: Number.isInteger(row?.best) ? row.best : null,
  }
}

/**
 * UPSERT the player's score for a (city, date, client_id, LINEUP) and read back
 * the standing in one atomic D1 batch. Keying on `lineup` means a replay against
 * a CHANGED official set inserts its OWN row (a device can hold more than one
 * stored entry that day), while a reload of the SAME completion keeps-max in
 * place — a replay can't lower a given lineup's stored score.
 *
 * `clientId` is the PLAYER KEY: an anonymous device id, or `acct:<id>` for a
 * signed-in player (accounts-lib.mjs: accountKey) — so an account on several
 * devices is one competitor. `rounds` always describes the stored score: it
 * is replaced when the score rises, and filled in when an equal score arrives
 * for a row that had none.
 *
 * The STANDING, though, treats one human as one competitor (scan fix): rank and
 * `total` are computed over each device's BEST score for the day, not raw rows —
 * otherwise a single replayer holds 2+ rows, inflating "of N today" and pushing
 * every other player's rank down by counting the same human twice. Ties share a
 * rank (strictly-greater counting), rank = better + 1; `total` is the number of
 * distinct devices on the day's board. Both come from the running counts
 * (STANDING_SQL) the upsert's triggers have just brought up to date, in the
 * same batch — exact, without reading the day's rows.
 */
export async function upsertAndRank(
  db,
  { city, date, clientId, score, lineup = '', rounds = null },
  now,
) {
  const upsert = db
    .prepare(
      `INSERT INTO scores (city, date, client_id, lineup, score, rounds, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?7, ?6, ?6)
       ON CONFLICT(city, date, client_id, lineup) DO UPDATE SET
         rounds = CASE
           WHEN excluded.score > score THEN excluded.rounds
           WHEN rounds IS NULL AND excluded.score = score THEN excluded.rounds
           ELSE rounds END,
         score = MAX(score, excluded.score),
         updated_at = excluded.updated_at`,
    )
    .bind(city, date, clientId, lineup, score, now, rounds)
  const standing = db.prepare(STANDING_SQL).bind(city, date, clientId)
  const results = await db.batch([upsert, standing])
  const row = results[1].results[0]
  const counts = parseCounts(row?.counts)
  // The player's best for the day as the server holds it — for a replayer or
  // an account that also finished on another device it can be higher than
  // the score just sent, and it is the score the rank is for.
  const best = Number.isInteger(row?.best) ? row.best : score
  // At least 1: the player is on the board, whatever the counts row says.
  const total = Math.max(fieldSize(counts), 1)
  return { rank: Math.min(rankOf(counts, best), total), total }
}

/**
 * How long a day's scores are kept. Old daily boards have no value once the day
 * passes, so a scheduled prune (see the worker's `scheduled` handler) deletes
 * rows older than this, keeping the table bounded no matter how busy it gets.
 * NOTE: this only prunes `scores`; per-player streaks live in their own table so
 * a long streak survives even after its early daily rows are pruned.
 */
export const RETENTION_DAYS = 90

/**
 * The oldest date key to KEEP — anything strictly before this is pruned. Uses a
 * UTC-based offset; a few hours of timezone slack is irrelevant at a 90-day
 * horizon, and date keys are ISO strings so a lexical `<` compares correctly.
 * Pure given `now`.
 */
export function cutoffDateKey(now, days = RETENTION_DAYS) {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * Copy accounts' days from `scores` into `day_scores` (migration 0006), one row
 * per account, city and date at the day's best total; a day already there
 * keeps the higher score. With `clientId` it copies ONE account's days (every
 * /history read does this) — its own statement, ARCHIVE_ACCOUNT_SQL, because
 * a shared one filtering on `?1 IS NULL OR client_id = ?1` cannot use an
 * index and scanned the whole `scores` table per read. Without it, every
 * account's days older than `before` (the once-a-day prune). Idempotent.
 * Anonymous devices are never archived — their history lives on the device.
 */
export const ARCHIVE_ACCOUNT_SQL = `
  INSERT INTO day_scores (client_id, city, date, score)
  SELECT client_id, city, date, MAX(score) FROM scores
  WHERE client_id = ?1
  GROUP BY city, date
  ON CONFLICT(client_id, city, date) DO UPDATE SET
    score = excluded.score
  -- Only a BETTER score writes. An unchanged day is skipped outright, so
  -- re-reading a history costs no row writes (D1's free tier meters them).
  WHERE excluded.score > day_scores.score`

export async function archiveDayScores(db, { clientId = null, before = null }) {
  if (clientId !== null) {
    if (!clientId.startsWith('acct:')) return
    await db.prepare(ARCHIVE_ACCOUNT_SQL).bind(clientId).run()
    return
  }
  await db
    .prepare(
      `INSERT INTO day_scores (client_id, city, date, score)
       SELECT client_id, city, date, MAX(score) FROM scores
       WHERE client_id LIKE 'acct:%'
         AND (?1 IS NULL OR client_id = ?1)
         AND (?2 IS NULL OR date < ?2)
       GROUP BY client_id, city, date
       ON CONFLICT(client_id, city, date) DO UPDATE SET
         score = excluded.score
       -- Only a BETTER score writes. An unchanged day is skipped outright, so
       -- re-archiving costs no row writes (D1's free tier meters them).
       WHERE excluded.score > day_scores.score`,
    )
    .bind(null, before)
    .run()
}

/** Delete daily scores (with their board snapshots and running counts) older than `cutoff`
 *  (YYYY-MM-DD). Returns score rows removed. */
export async function pruneOldScores(db, cutoff) {
  // Before anything is deleted, every ACCOUNT's days go into day_scores (one
  // slim row per city-day, the best total) — the lifetime history the stats
  // page reads. If this throws, nothing is deleted: the caller treats the
  // prune as best-effort and it runs again on the next due submit.
  await archiveDayScores(db, { before: cutoff })
  const res = await db
    .prepare(`DELETE FROM scores WHERE date < ?1`)
    .bind(cutoff)
    .run()
  // Their board snapshots go with them (one row per city-day).
  await db.prepare(`DELETE FROM board_cache WHERE date < ?1`).bind(cutoff).run()
  // The running counts of those days. AFTER the scores: deleting a score
  // fires the trigger that keeps them, which would re-create a day's row.
  await db.prepare(`DELETE FROM day_best WHERE date < ?1`).bind(cutoff).run()
  await db.prepare(`DELETE FROM day_hist WHERE date < ?1`).bind(cutoff).run()
  return res?.meta?.changes ?? 0
}

/**
 * Lazy retention: run pruneOldScores at most once per UTC day, from the submit
 * path, using the `meta.last_prune` marker (migration 0004). This replaced the
 * Cron Trigger: the Cloudflare account is on the Workers Free plan (5 cron
 * triggers per account) and every slot was in use. Two submits racing on the
 * day boundary may both prune — harmless (same DELETE). The marker is written
 * only AFTER a successful delete, so a failing delete is retried on the next
 * submit rather than silently skipped for the day. Returns the rows removed,
 * or null when not due. Throws on D1 errors; the caller treats it as
 * best-effort.
 */
export async function pruneIfDue(db, now) {
  const today = now.toISOString().slice(0, 10)
  const row = await db
    .prepare(`SELECT value FROM meta WHERE key = 'last_prune'`)
    .first()
  if (row?.value === today) return null
  const removed = await pruneOldScores(db, cutoffDateKey(now))
  await db
    .prepare(
      `INSERT INTO meta (key, value, updated_at) VALUES ('last_prune', ?1, ?2)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(today, now.getTime())
    .run()
  return removed
}

/** The calendar day before `dateKey` ("YYYY-MM-DD"), via a UTC round-trip.
 *  Mirrors the client's previousDateKey (src/components/Game.tsx). */
export function previousDateKey(dateKey) {
  const d = new Date(dateKey + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/**
 * Advance a per-player streak to account for playing `dateKey`. Mirrors the
 * client's nextStreak: same-day replay keeps the count, the immediately previous
 * day increments, any other gap resets to 1; `best` is the running max. One
 * server-only addition: a day older than the last one counted is ignored. Pure —
 * `prev` is the stored row (or null for a first-ever play).
 */
export function advanceStreak(prev, dateKey) {
  // An OLDER day than the last one counted (a late or replayed submit inside
  // the accepted date window) must never rewind the streak: keep it as is.
  // The client never hits this — it only ever completes its current day.
  if (prev && dateKey < prev.last_played_date)
    return {
      current: prev.current,
      best: prev.best,
      last_played_date: prev.last_played_date,
    }
  let current
  if (!prev) current = 1
  else if (prev.last_played_date === dateKey)
    current = prev.current // replay safety
  else if (prev.last_played_date === previousDateKey(dateKey))
    current = prev.current + 1
  else current = 1
  return {
    current,
    best: Math.max(prev?.best ?? 0, current),
    last_played_date: dateKey,
  }
}

/**
 * Read → advance → upsert the player's streak for (city, client_id) on a daily
 * submission. Returns `{ current, best }`. Separate from the score write so a
 * streak hiccup never blocks the score; SQLite serializes the read/write and a
 * same-device double-submit converges to the same value.
 */
export async function updateStreak(db, { city, clientId, date }, now) {
  const prev = await db
    .prepare(
      `SELECT current, best, last_played_date FROM streaks
       WHERE city = ?1 AND client_id = ?2`,
    )
    .bind(city, clientId)
    .first()
  const next = advanceStreak(prev, date)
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
    .bind(city, clientId, next.current, next.best, next.last_played_date, now)
    .run()
  return { current: next.current, best: next.best }
}

/**
 * Read the day's top scores (desc, capped at TOP_LIMIT) plus the total entry
 * count for a city + date. One row per PLAYER — their best score of the day —
 * matching upsertAndRank's standing semantics (a replayer's stored second row
 * never occupies a second board slot). The client assigns display ranks (ties
 * share a rank) and highlights the player's own row. `names` runs parallel to
 * `scores`: the display name of a signed-in player, '' for an anonymous
 * device (an account created without one shows its username — the player's
 * choice). Never ids or tokens: `cid` is read only to find the viewer's row
 * and is never returned. The name lookup resolves the account id FROM the
 * score row (a primary-key lookup); matching on `'acct:' || a.id` would scan
 * every account for every score. `streaks` runs parallel too: the
 * player's current streak, but only on the latest day they played — an older
 * day's board, or a player with no streak row, gets 0, since streak history
 * is not kept. Equal scores keep a stable order (earlier finisher first), so
 * the lists stay paired the same way on every read. `rounds` runs parallel
 * as well: the points the player scored on each round of their BEST row
 * (`[pts × 5]`), or null when that row has none stored — points only, never
 * the guess coordinates (see roundPoints).
 *
 * Shape matters for cost — D1 bills rows READ:
 *   1. `top` makes ONE pass over the day's rows to find each player's best
 *      and keeps the first ?3.
 *   2. Everything else is looked up BY KEY for those ?3 players only: the
 *      account name (integer primary key), the streak (primary key) and the
 *      best row's rounds (the scores primary-key prefix city, date,
 *      client_id). The joined form did all three for EVERY player of the day.
 * The `+` in `ORDER BY +r.score` is deliberate: without it SQLite may pick
 * idx_scores_rank (city, date, score) to satisfy the ORDER BY and walk the
 * whole day's scores for every listed player. leaderboard-db.test.mjs pins
 * the query plan.
 */
export const TOP_SCORES_SQL = `
  WITH top AS (
    SELECT s.client_id AS client_id, MAX(s.score) AS score,
           MIN(s.created_at) AS first_at
    FROM scores s
    WHERE s.city = ?1 AND s.date = ?2
    GROUP BY s.client_id
    ORDER BY score DESC, first_at, s.client_id LIMIT ?3
  )
  SELECT t.score AS score, t.client_id AS cid,
    COALESCE((SELECT a.name FROM accounts a
              WHERE t.client_id LIKE 'acct:%'
                AND a.id = CAST(substr(t.client_id, 6) AS INTEGER)), '') AS name,
    COALESCE((SELECT st.current FROM streaks st
              WHERE st.city = ?1 AND st.client_id = t.client_id
                AND st.last_played_date = ?2), 0) AS streak,
    (SELECT r.rounds FROM scores r
       WHERE r.city = ?1 AND r.date = ?2 AND r.client_id = t.client_id
       ORDER BY +r.score DESC, r.rounds IS NULL, r.created_at LIMIT 1) AS rounds
  FROM top t
  ORDER BY t.score DESC, t.first_at, t.client_id`

/** A TOP_SCORES_SQL result → the snapshot's parallel lists. */
function listPayload(listRes) {
  const rows = listRes.results
  return {
    scores: rows.map((r) => Number(r.score)),
    names: rows.map((r) => (typeof r.name === 'string' ? r.name : '')),
    streaks: rows.map((r) => Number(r.streak) || 0),
    rounds: rows.map((r) => roundPoints(r.rounds, Number(r.score))),
    // Never leaves the server: the player key behind each listed row, to
    // flag the viewer's own.
    cids: rows.map((r) => (typeof r.cid === 'string' ? r.cid : '')),
  }
}

/** A day's top list read straight from the scores: ONE pass over the day's
 *  rows, plus keyed lookups for the listed players (see TOP_SCORES_SQL). */
async function readList(db, city, date, limit) {
  return listPayload(
    await db.prepare(TOP_SCORES_SQL).bind(city, date, limit).all(),
  )
}

/** How long a stored board snapshot (the top list) is served before it is
 *  rebuilt. Ten minutes: a rebuild walks the day's rows once, so at one a
 *  minute the rebuilds alone could spend the daily D1 allowance. */
export const SNAPSHOT_TTL_MS = 10 * 60_000

/**
 * The day's top LIST from the `board_cache` snapshot (migration 0007) —
 * rebuilt from the scores when it is missing, unreadable or older than
 * SNAPSHOT_TTL_MS. This is what both board routes use: a fresh snapshot costs
 * ONE row, where an exact read (topScores) walks every score of the day. D1
 * bills rows read against a daily cap shared by the whole Cloudflare account,
 * and with an exact read per request the cost grew with the SQUARE of a
 * day's player count (see the migration).
 *
 * The snapshot is the list only (plus `cids`, server-side). The field size
 * and every rank do NOT come from it: they are read live from the day's
 * running counts (dayStanding / boardView / viewerStanding, migration 0008),
 * so they are always exact. What can trail reality by up to the TTL is the
 * list itself — a streak or a display name on it. What must be immediate
 * drops the snapshot instead: a submit that belongs on the list
 * (dropSnapshotIfListed), and a sign-in or rename that changes whose row is
 * whose (accounts-lib.mjs: DROP_PLAYER_SNAPSHOTS_SQL). A rebuild costs one
 * pass over the day's rows.
 *
 * Two requests racing on an expired snapshot may both rebuild it — harmless.
 * A failed write is logged and ignored: the board is still served.
 */
export async function boardSnapshot(db, city, date, now, limit = TOP_LIMIT) {
  const row = await db
    .prepare(
      `SELECT updated_at, payload FROM board_cache WHERE city = ?1 AND date = ?2`,
    )
    .bind(city, date)
    .first()
  const age = row ? now - Number(row.updated_at) : Infinity
  if (age >= 0 && age < SNAPSHOT_TTL_MS) {
    try {
      const snap = JSON.parse(row.payload)
      // (A snapshot stored before migration 0008 also carries `bests`; it
      // is ignored — boardView picks the fields it returns.)
      if (Array.isArray(snap?.scores) && Array.isArray(snap?.cids)) return snap
    } catch {
      // unreadable → rebuild below
    }
  }
  const snap = await readList(db, city, date, limit)
  // An empty day is not stored: it costs nothing to rebuild, and a public
  // read for any date must not be able to mint rows.
  if (snap.scores.length === 0) return snap
  // The lowest listed score once the list is full; -1 while there is room.
  const floor = snap.scores.length >= limit ? snap.scores.at(-1) : -1
  try {
    await db
      .prepare(
        `INSERT INTO board_cache (city, date, updated_at, floor, payload)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(city, date) DO UPDATE SET
           updated_at = excluded.updated_at,
           floor = excluded.floor,
           payload = excluded.payload`,
      )
      .bind(city, date, now, floor, JSON.stringify(snap))
      .run()
  } catch (e) {
    console.warn('leaderboard snapshot write failed', {
      city,
      error: String(e),
    })
  }
  return snap
}

/**
 * What a board read returns: the lists from a snapshot, plus the field size
 * from the day's live `counts` (dayStanding) — exact however old the list
 * is. The player keys stay behind. Pure.
 */
export function boardView(snap, counts = {}) {
  return {
    total: fieldSize(counts),
    scores: snap.scores,
    names: snap.names,
    streaks: snap.streaks,
    rounds: snap.rounds,
  }
}

/**
 * After a submit: drop the day's snapshot if `score` beats the lowest listed
 * score (or the list still has room), so the next read shows the new entry
 * straight away. Everything else waits out the TTL. One keyed row.
 */
export async function dropSnapshotIfListed(db, city, date, score) {
  await db
    .prepare(
      `DELETE FROM board_cache WHERE city = ?1 AND date = ?2 AND floor < ?3`,
    )
    .bind(city, date, score)
    .run()
}

/**
 * The EXACT board, read straight from the scores — never from the snapshot
 * or the running counts (see the comment above TOP_SCORES_SQL). The worker
 * serves boardSnapshot + dayStanding instead; this is what both are checked
 * against in the tests. Two passes over the day's rows.
 */
export async function topScores(
  db,
  city,
  date,
  limit = TOP_LIMIT,
  viewerKey = null,
) {
  const snap = await readList(db, city, date, limit)
  const bests = await db
    .prepare(
      `SELECT MAX(score) AS score FROM scores
       WHERE city = ?1 AND date = ?2
       GROUP BY client_id`,
    )
    .bind(city, date)
    .all()
  const counts = {}
  for (const r of bests.results) counts[r.score] = (counts[r.score] ?? 0) + 1
  const board = boardView(snap, counts)
  if (!viewerKey) return board
  const mine = await db
    .prepare(PLAYER_BEST_SQL)
    .bind(city, date, viewerKey)
    .first()
  const best = mine?.score == null ? null : Number(mine.score)
  return { ...board, you: viewerStanding(snap, viewerKey, { counts, best }) }
}

/**
 * Where the viewer stands on a day's board: `{ index, rank, score }`, or null
 * if they have no score that day. `snap` is the list being shown (an exact
 * read or a stored snapshot); `counts` and `best` are the day's live counts
 * and the viewer's own best (dayStanding). `index` is their position in the
 * shown list (so the client can flag exactly that row, even among tied
 * scores) or null when they placed below it; `rank` is the competition rank
 * over each player's best score (ties share a rank) — from the live counts,
 * so it is exact even when the list is ten minutes old. The key itself never
 * leaves the server. Pure.
 */
export function viewerStanding(snap, viewerKey, { counts, best }) {
  if (best == null) return null
  const index = snap.cids.indexOf(viewerKey)
  return {
    index: index >= 0 ? index : null,
    rank: rankOf(counts, best),
    score: best,
  }
}
