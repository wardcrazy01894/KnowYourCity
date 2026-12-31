/**
 * Daily leaderboard — client side.
 *
 * On finishing the OFFICIAL daily challenge, the app submits the day's total to
 * the leaderboard Worker (see worker/leaderboard.mjs) and shows "you placed Xth
 * of Y today". Identity is an anonymous random UUID kept in localStorage
 * (`kyc:clientId`) — or, when signed in (src/lib/account.ts), the account: the
 * submission then carries the session token and the score is the account's,
 * one row across all its devices, shown under its display name.
 *
 * INTEGRITY: only the official daily challenge counts. Shuffle mode (?shuffle)
 * and date overrides (?date=) are NOT submitted — their scores would pollute the
 * real board with results from a different set of places. That gate is the
 * `official` flag, set by resolveMode (src/lib/mode.ts) and threaded down to here.
 *
 * GRACEFUL: every failure path (endpoint unset, offline, non-official game, bad
 * response) resolves to `null` so the Results screen simply omits the line — the
 * leaderboard can never block or break the game.
 */

import { log } from './log'
import { MAX_ROUND_SCORE } from './scoring'
import { ROUNDS_PER_DAY } from './daily'
import { STANDING_PREFIX } from './storage'
// Type-only (erased at build), so no import cycle with account.ts.
import type { RoundTuple, ServerStreak } from './account'

const CLIENT_ID_KEY = 'kyc:clientId'
const CACHE_PREFIX = STANDING_PREFIX

/** A per-player streak, computed and stored server-side (keyed by the anonymous
 *  device id, or by the account when signed in). */
export interface Streak {
  current: number
  best: number
}

export interface Standing {
  /** 1-based competition rank (ties share a rank). */
  rank: number
  /** Total entries for this city + day. */
  total: number
  /** The player's server-side streak after this submission, when available. */
  streak?: Streak
}

/**
 * The streak to DISPLAY for a signed-in player, given the local one and
 * (maybe) the one a submit returned: the larger of each field. The local
 * streak is the account's as of the last sync (sync.ts merges the two the
 * careful way); a standing cached from a submit made BEFORE signing in still
 * carries the anonymous device's older count, and must not hide it. Pure.
 */
export function mergeStreak(local: Streak, server?: Streak | null): Streak {
  if (!server) return local
  return {
    current: Math.max(local.current, server.current),
    best: Math.max(local.best, server.best),
  }
}

/**
 * Only surface a "top X%" once the field is big enough for a percentile to mean
 * anything (below this, "3rd of 7" is clearer than "top 43%").
 */
export const PERCENTILE_MIN_TOTAL = 20

/** Random id used when crypto.randomUUID or storage is unavailable. */
function fallbackId(): string {
  return (
    'kyc-' +
    Math.random().toString(36).slice(2) +
    Math.random().toString(36).slice(2)
  ).slice(0, 36)
}

/**
 * The stable anonymous device id, created once and reused. Signing in sends it
 * so the account adopts what this device already played (account.ts), so it
 * lives at a top-level key (not per-city/day).
 */
export function getClientId(): string {
  try {
    const existing = localStorage.getItem(CLIENT_ID_KEY)
    if (existing) return existing
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : fallbackId()
    localStorage.setItem(CLIENT_ID_KEY, id)
    return id
  } catch {
    // Storage blocked (private mode) — degrade to an ephemeral id.
    return fallbackId()
  }
}

/** English ordinal: 1 → "1st", 2 → "2nd", 11 → "11th", 23 → "23rd". */
export function ordinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  switch (n % 10) {
    case 1:
      return `${n}st`
    case 2:
      return `${n}nd`
    case 3:
      return `${n}rd`
    default:
      return `${n}th`
  }
}

/** "Top X%" for a rank within a field — rank 1 of 100 → 1, clamped to ≥1. */
export function percentile(rank: number, total: number): number {
  if (total <= 0) return 100
  return Math.min(100, Math.max(1, Math.round((rank / total) * 100)))
}

/** Human standing line for the Results screen. Pure. */
export function formatStanding({ rank, total }: Standing): string {
  if (total <= 1) return 'You’re the first to finish today!'
  const base = `You placed ${ordinal(rank)} of ${total.toLocaleString(
    'en-US',
  )} today`
  return total >= PERCENTILE_MIN_TOTAL
    ? `${base} · top ${percentile(rank, total)}%`
    : base
}

// The cache (and thus the once-per-day no-re-POST guard) is keyed by LINEUP too:
// a reload of the same completion is served from cache, but a replay against a
// CHANGED official set has a different lineup → cache miss → it submits a new
// row. Legacy callers pass '' (the same bucket old clients land in).
const cacheKey = (cityId: string, dateKey: string, lineup = '') =>
  `${CACHE_PREFIX}:${cityId}:${dateKey}:${lineup}`

/** Read a previously-returned standing for this city+day+lineup, or null. */
export function readStanding(
  cityId: string,
  dateKey: string,
  lineup = '',
): Standing | null {
  try {
    const raw = localStorage.getItem(cacheKey(cityId, dateKey, lineup))
    if (!raw) return null
    const s = JSON.parse(raw) as Standing
    return typeof s?.rank === 'number' && typeof s?.total === 'number'
      ? s
      : null
  } catch {
    return null
  }
}

function writeStanding(
  cityId: string,
  dateKey: string,
  lineup: string,
  s: Standing,
): void {
  try {
    localStorage.setItem(cacheKey(cityId, dateKey, lineup), JSON.stringify(s))
  } catch {
    /* best-effort */
  }
}

interface SubmitArgs {
  cityId: string
  dateKey: string
  score: number
  /** Hash of the played lineup (progress.ts:lineupHash) — distinguishes a replay
   *  of a changed official set so it submits its own board row. */
  lineup: string
  /** True only for the real daily challenge — false for shuffle / date override. */
  official: boolean
  /** Cloudflare Turnstile token, when the widget is enabled (optional in v1). */
  turnstileToken?: string
  /** Session token when signed in (account.ts) — the score is then the
   *  account's rather than this device's. */
  token?: string
  /** Each round's pin and points (sync.ts:roundsOf), so the account's other
   *  devices can show this finished day. */
  rounds?: RoundTuple[]
  /** The device's own local streak for this city (sync.ts:submitClaim). The
   *  server merges it into its count, so a day whose submit failed cannot
   *  leave the server — and the board — behind the streak this device has. */
  streak?: ServerStreak
  /** Submit even when a standing is cached for this day + lineup (sync.ts
   *  handing a day played before signing in to the account). */
  force?: boolean
}

/** The JSON body POSTed to the leaderboard endpoint. Pure + testable. */
export function buildSubmitPayload(args: SubmitArgs) {
  return {
    city: args.cityId,
    date: args.dateKey,
    score: args.score,
    clientId: getClientId(),
    lineup: args.lineup,
    rounds: args.rounds,
    streak: args.streak,
    token: args.token,
    turnstileToken: args.turnstileToken,
  }
}

/**
 * Submit today's official score and resolve the player's standing — or `null`
 * when the leaderboard shouldn't/can't run (non-official game, no endpoint,
 * offline, bad response). A cached standing short-circuits the network so a
 * reload doesn't re-POST; the Worker UPSERT is idempotent (keep-max) so even a
 * racing duplicate POST is harmless.
 */
export async function submitDailyScore(
  args: SubmitArgs,
): Promise<Standing | null> {
  if (!args.official) return null
  const endpoint = import.meta.env.VITE_LEADERBOARD_ENDPOINT
  if (!endpoint) return null

  const cached = args.force
    ? null
    : readStanding(args.cityId, args.dateKey, args.lineup)
  if (cached) return cached

  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildSubmitPayload(args)),
    })
    if (!r.ok) {
      // Surface the status AND the server's error reason — this is exactly the
      // signal that was missing when negative-lineup submits silently 400'd. It
      // lands in the log buffer (window.kycDumpLogs()) for after-the-fact triage.
      const body = await r.text().catch(() => '')
      log.warn('leaderboard', 'submit rejected', {
        status: r.status,
        city: args.cityId,
        lineup: args.lineup,
        body: body.slice(0, 200),
      })
      return null
    }
    const data = (await r.json().catch(() => null)) as Standing | null
    if (typeof data?.rank !== 'number' || typeof data?.total !== 'number') {
      log.warn('leaderboard', 'submit: unexpected response shape', {
        city: args.cityId,
        data,
      })
      return null
    }
    const standing: Standing = { rank: data.rank, total: data.total }
    if (
      data.streak &&
      typeof data.streak.current === 'number' &&
      typeof data.streak.best === 'number'
    )
      standing.streak = { current: data.streak.current, best: data.streak.best }
    writeStanding(args.cityId, args.dateKey, args.lineup, standing)
    log.info('leaderboard', 'score submitted', {
      city: args.cityId,
      rank: standing.rank,
      total: standing.total,
    })
    return standing
  } catch (e) {
    log.warn('leaderboard', 'submit failed (network)', {
      city: args.cityId,
      error: String(e),
    })
    return null
  }
}

export interface LeaderboardData {
  /** Total entries for the city + day. */
  total: number
  /** The day's scores, highest first, capped at the server's TOP_LIMIT. */
  scores: number[]
  /** Parallel to `scores`: a signed-in player's display name, '' for an
   *  anonymous one. Absent from a worker that predates accounts. */
  names?: string[]
  /** Parallel to `scores`: the player's current streak as of this day, 0
   *  when they have none to show. Absent from a worker that predates it. */
  streaks?: number[]
  /** Parallel to `scores`: the points the player scored on each round
   *  (`[pts × ROUNDS_PER_DAY]`), or null when the server holds none for that
   *  row. Points only — never where they guessed. All null from a worker
   *  that predates it. */
  rounds?: (number[] | null)[]
  /**
   * Where the VIEWER stands, as the server sees it (it knows whose row is
   * whose; the client only ever sees scores and names): null when they have
   * no score that day. Absent from a worker that predates it, or from the
   * anonymous read — the caller then falls back to matching by score and name.
   */
  you?: ViewerStanding | null
}

/** The viewer's own place on a day's board. */
export interface ViewerStanding {
  /** Their row in `scores`, or null when they placed below the shown list. */
  index: number | null
  /** 1-based competition rank (ties share a rank). */
  rank: number
  /** Their best total that day. */
  score: number
}

/**
 * Fetch the day's leaderboard (top scores + total, with the display names of
 * signed-in players and everyone's streak) for a city. Read-only — the server
 * never returns ids, usernames or tokens. Resolves `null` when the leaderboard
 * is off/unavailable so the caller can show a friendly empty state instead of
 * breaking. `token` is the signed-in session, if any: with it the server flags
 * the account's row; without it, this device's.
 */
export async function fetchLeaderboard(
  cityId: string,
  dateKey: string,
  token?: string,
): Promise<LeaderboardData | null> {
  const endpoint = import.meta.env.VITE_LEADERBOARD_ENDPOINT
  if (!endpoint) return null
  try {
    // Ask as THIS viewer first, so the server can flag our own row (`you`).
    // A POST keeps the device id and token out of the URL.
    const mine = await fetch(`${endpoint.replace(/\/+$/, '')}/board`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        city: cityId,
        date: dateKey,
        clientId: getClientId(),
        token,
      }),
    })
    if (mine.ok) {
      const viewed = parseBoard(await mine.json().catch(() => null))
      if (viewed) return viewed
    }
    // A worker that predates /board answers that POST as a (bad) submission.
    // Fall back to the anonymous GET: the same board, with nobody flagged.
    const u = new URL(endpoint)
    u.searchParams.set('city', cityId)
    u.searchParams.set('date', dateKey)
    const r = await fetch(u.toString())
    if (!r.ok) {
      log.warn('leaderboard', 'read rejected', {
        status: r.status,
        city: cityId,
      })
      return null
    }
    const raw = await r.json().catch(() => null)
    const data = parseBoard(raw)
    if (!data)
      log.warn('leaderboard', 'read: unexpected response shape', {
        city: cityId,
        data: raw,
      })
    return data
  } catch (e) {
    log.warn('leaderboard', 'read failed (network)', {
      city: cityId,
      error: String(e),
    })
    return null
  }
}

/** A board response made safe to render, or null if it is not a board. */
function parseBoard(raw: unknown): LeaderboardData | null {
  const data = raw as (LeaderboardData & { you?: unknown }) | null
  if (!data || !Array.isArray(data.scores) || typeof data.total !== 'number')
    return null
  // Keep score, name and streak paired: drop a malformed score WITH them —
  // and carry the server's "this row is you" mark through the same filter.
  const names = Array.isArray(data.names) ? data.names : []
  const streaks = Array.isArray(data.streaks) ? data.streaks : []
  const rounds: unknown[] = Array.isArray(data.rounds) ? data.rounds : []
  const you = parseYou(data.you)
  const rows = data.scores
    .map((score, i) => ({
      score,
      name: names[i],
      streak: streaks[i],
      rounds: parseRoundScores(rounds[i], score),
      mine: you?.index === i,
    }))
    .filter((r) => typeof r.score === 'number')
  const out: LeaderboardData = {
    total: data.total,
    scores: rows.map((r) => r.score),
    names: rows.map((r) => (typeof r.name === 'string' ? r.name : '')),
    streaks: rows.map((r) =>
      typeof r.streak === 'number' && Number.isInteger(r.streak) && r.streak > 0
        ? r.streak
        : 0,
    ),
    rounds: rows.map((r) => r.rounds),
  }
  if (you !== undefined) {
    const at = rows.findIndex((r) => r.mine)
    out.you = you && { ...you, index: at >= 0 ? at : null }
  }
  return out
}

/** One row's per-round points, or null unless it is exactly one whole-number
 *  score per round, each in range, adding up to the row's total. */
function parseRoundScores(raw: unknown, score: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== ROUNDS_PER_DAY) return null
  let sum = 0
  for (const p of raw) {
    if (!Number.isInteger(p) || p < 0 || p > MAX_ROUND_SCORE) return null
    sum += p
  }
  return sum === score ? (raw as number[]) : null
}

/** The server's `you`: a standing, null (not on the board), or undefined when
 *  the response carries none (an older worker, or the anonymous GET). */
function parseYou(raw: unknown): ViewerStanding | null | undefined {
  if (raw === null) return null
  if (!raw || typeof raw !== 'object') return undefined
  const y = raw as Record<string, unknown>
  if (typeof y.rank !== 'number' || typeof y.score !== 'number')
    return undefined
  return {
    index: typeof y.index === 'number' ? y.index : null,
    rank: y.rank,
    score: y.score,
  }
}

/**
 * Recompute the player's standing for DISPLAY from a fresh read of the board.
 *
 * The submit-time standing is cached write-once (so a reload never re-POSTs),
 * which means "Nth of Y · top Z%" would otherwise freeze at the moment the
 * player finished — stale by evening once hundreds more have played. This keeps
 * the cached submit (and its server streak) but refreshes the numbers:
 *
 *  - `total` is the larger of the fresh read and the cached submit total,
 *    and never below the rank. The worker's total is live and exact (running
 *    counts); this floor is a guard that costs nothing — a response from an
 *    older worker, or one that arrives out of order, must never show the
 *    field shrinking or "151st of 150".
 *  - `rank` is recomputed EXACTLY when the player's score still falls within the
 *    returned top-N window (always true when they placed in the top N): every
 *    score above theirs is then guaranteed to be in the window, so
 *    `1 + count(scores > yourScore)` is their true competition rank.
 *  - When the player placed BELOW the returned (capped) window, an exact rank
 *    can't be derived from a capped list, so the cached submit rank is kept
 *    (floored at window + 1). That branch only happens past the server TOP_LIMIT.
 *
 * Pure.
 */
export function refreshStanding(
  cached: Standing,
  fresh: LeaderboardData,
  yourScore: number,
): Standing {
  const returned = fresh.scores.length
  const greater = fresh.scores.filter((s) => s > yourScore).length
  // Capped iff the server returned fewer rows than the true total.
  const capped = returned < fresh.total
  const smallestReturned = returned > 0 ? Math.min(...fresh.scores) : Infinity
  const inWindow = !capped || yourScore >= smallestReturned
  const rank = inWindow ? greater + 1 : Math.max(cached.rank, returned + 1)
  // A guard, kept although the worker's total is now live: a day's field only
  // grows and the viewer is part of it, so the shown total is never below the
  // one the submit returned, or below the rank.
  const total = Math.max(fresh.total, cached.total, rank, 1)
  const out: Standing = { rank, total }
  if (cached.streak) out.streak = cached.streak
  return out
}

export interface LeaderboardRow {
  /** 1-based competition rank (ties share a rank). */
  rank: number
  score: number
  /** Display name of a signed-in player; '' for an anonymous one. */
  name: string
  /** The player's current streak in days; 0 when there is none to show. */
  streak: number
  /** The points scored on each round, or null when there are none to show. */
  rounds: number[] | null
  /** True for the viewer's own row. */
  you: boolean
}

/**
 * Turn the board's score list into ranked rows. Ties share a rank (standard
 * competition ranking: 480, 480, 420 → ranks 1, 1, 3). `yourScores` are the
 * viewer's own totals for the day — the board is one row per player (their
 * best; see topScores in worker/leaderboard-lib.mjs), so Results passes at
 * most the viewer's single best score. The function stays multiset-capable:
 * each of your scores flags ONE matching row — the one that also carries
 * `yourName` when the viewer is signed in and it is there (so a stranger tied
 * with you is not highlighted in your place), else the first unflagged
 * UNNAMED row with that score (anonymous play can't tell tied players apart;
 * a row under another name is never the viewer's). `streaks`
 * and `names` run parallel to `scores`. Pure.
 */
export function buildLeaderboardRows(
  scores: number[],
  yourScores: number[] = [],
  streaks: number[] = [],
  names: string[] = [],
  yourName = '',
  /**
   * The viewer's row as flagged by the SERVER (`LeaderboardData.you.index`):
   * a row index, or null for "not in this list". When given, it alone decides
   * `you` — exact even among tied anonymous rows — and the score/name
   * matching below is skipped. Undefined = the server did not say.
   */
  youIndex?: number | null,
  /** Parallel to `scores`: each row's per-round points (null = none). */
  rounds: (number[] | null)[] = [],
): LeaderboardRow[] {
  // Stable sort: each score keeps its own name and streak, and ties keep the
  // server's order (earlier finisher first).
  const sorted = scores
    .map((score, i) => ({
      score,
      name: names[i] ?? '',
      streak: streaks[i] ?? 0,
      rounds: rounds[i] ?? null,
      mine: youIndex === i,
    }))
    .sort((a, b) => b.score - a.score)
  let prevScore: number | null = null
  let prevRank = 0
  const rows: LeaderboardRow[] = sorted.map(
    ({ score, name, streak, rounds, mine }, i) => {
      const rank = prevScore !== null && score === prevScore ? prevRank : i + 1
      prevScore = score
      prevRank = rank
      return { rank, score, name, streak, rounds, you: mine }
    },
  )
  if (youIndex !== undefined) return rows
  for (const mine of yourScores) {
    const free = rows.filter((r) => !r.you && r.score === mine)
    // Under the viewer's own name if it is there; otherwise an UNNAMED tied
    // row (anonymous, or finished before signing in / renaming). A row under
    // another name is someone else, whoever the viewer is.
    const row =
      (yourName && free.find((r) => r.name === yourName)) ||
      free.find((r) => r.name === '')
    if (row) row.you = true
  }
  return rows
}
