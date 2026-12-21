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
 * distinct devices on the day's board.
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
  const standing = db
    .prepare(
      `WITH best AS (
         SELECT client_id, MAX(score) AS score FROM scores
         WHERE city = ?1 AND date = ?2
         GROUP BY client_id
       )
       SELECT
         (SELECT COUNT(*) FROM best
            WHERE score > (SELECT score FROM best WHERE client_id = ?3)
         ) AS better,
         (SELECT COUNT(*) FROM best) AS total`,
    )
    .bind(city, date, clientId)
  const results = await db.batch([upsert, standing])
  const row = results[1].results[0]
  return { rank: Number(row.better) + 1, total: Number(row.total) }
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

/** Delete daily scores older than `cutoff` (YYYY-MM-DD). Returns rows removed. */
/**
 * Copy accounts' days from `scores` into `day_scores` (migration 0006), one row
 * per account, city and date at the day's best total; a day already there
 * keeps the higher score. `clientId` limits it to one account's player key;
 * `before` to days older than a date key. Idempotent. Anonymous devices are
 * never archived — their history lives on the device.
 */
export async function archiveDayScores(db, { clientId = null, before = null }) {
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
       -- re-reading a history costs no row writes (D1's free tier meters them).
       WHERE excluded.score > day_scores.score`,
    )
    .bind(clientId, before)
    .run()
}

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
 * choice). Never ids or tokens. The join resolves the account id FROM the
 * score row (a primary-key lookup per row); joining on `'acct:' || a.id`
 * would scan every account for every score. `streaks` runs parallel too: the
 * player's current streak, but only on the latest day they played — an older
 * day's board, or a player with no streak row, gets 0, since streak history
 * is not kept. Equal scores keep a stable order (earlier finisher first), so
 * the lists stay paired the same way on every read. `rounds` runs parallel
 * as well: the points the player scored on each round of their BEST row
 * (`[pts × 5]`), or null when that row has none stored — points only, never
 * the guess coordinates (see roundPoints).
 */
export async function topScores(
  db,
  city,
  date,
  limit = TOP_LIMIT,
  viewerKey = null,
) {
  // `cid` is read only to find the viewer's row below; it is never returned.
  const list = db
    .prepare(
      `SELECT MAX(s.score) AS score, COALESCE(a.name, '') AS name,
         COALESCE(MAX(CASE WHEN st.last_played_date = s.date
                           THEN st.current END), 0) AS streak,
         s.client_id AS cid,
         -- The rounds of the row the MAX came from, picked explicitly: a
         -- player who replayed a changed lineup holds several rows.
         (SELECT r.rounds FROM scores r
            WHERE r.city = s.city AND r.date = s.date
              AND r.client_id = s.client_id
            ORDER BY r.score DESC, r.rounds IS NULL, r.created_at
            LIMIT 1) AS rounds
       FROM scores s LEFT JOIN accounts a
           ON s.client_id LIKE 'acct:%'
          AND a.id = CAST(substr(s.client_id, 6) AS INTEGER)
         LEFT JOIN streaks st
           ON st.city = s.city AND st.client_id = s.client_id
       WHERE s.city = ?1 AND s.date = ?2
       GROUP BY s.client_id
       ORDER BY score DESC, MIN(s.created_at), s.client_id LIMIT ?3`,
    )
    .bind(city, date, limit)
  const count = db
    .prepare(
      `SELECT COUNT(DISTINCT client_id) AS total FROM scores
       WHERE city = ?1 AND date = ?2`,
    )
    .bind(city, date)
  const [listRes, countRes] = await db.batch([list, count])
  const board = {
    total: Number(countRes.results[0].total) || 0,
    scores: listRes.results.map((r) => Number(r.score)),
    names: listRes.results.map((r) =>
      typeof r.name === 'string' ? r.name : '',
    ),
    streaks: listRes.results.map((r) => Number(r.streak) || 0),
    rounds: listRes.results.map((r) => roundPoints(r.rounds, Number(r.score))),
  }
  if (!viewerKey) return board
  return {
    ...board,
    you: await viewerStanding(db, city, date, viewerKey, listRes.results),
  }
}

/**
 * Where the viewer stands on a day's board: `{ index, rank, score }`, or null
 * if they have no score that day. `index` is their position in the shown list
 * (so the client can flag exactly that row, even among tied scores) or null
 * when they placed below it; `rank` is the competition rank over each player's
 * best score (ties share a rank). The key itself never leaves the server.
 */
async function viewerStanding(db, city, date, viewerKey, shown) {
  const index = shown.findIndex((r) => r.cid === viewerKey)
  if (index >= 0) {
    const score = Number(shown[index].score)
    // The list is complete above the viewer, so the rank can be read off it.
    const rank = shown.filter((r) => Number(r.score) > score).length + 1
    return { index, rank, score }
  }
  const mine = await db
    .prepare(
      `SELECT MAX(score) AS score FROM scores
       WHERE city = ?1 AND date = ?2 AND client_id = ?3`,
    )
    .bind(city, date, viewerKey)
    .first()
  if (mine?.score == null) return null
  const score = Number(mine.score)
  const above = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT MAX(score) AS best FROM scores
         WHERE city = ?1 AND date = ?2 GROUP BY client_id
       ) WHERE best > ?3`,
    )
    .bind(city, date, score)
    .first()
  return { index: null, rank: Number(above?.n || 0) + 1, score }
}
