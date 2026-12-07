/**
 * Player stats — pure summaries of what this device has saved (lib/storage.ts)
 * for the "📊 Your stats" page, optionally joined with the account's days from
 * the server. Nothing here touches the network (Stats.tsx fetches). A city's
 * finished days (`history`) are kept per device and are not part of account
 * sync (PLAN §11.7); signed in, the page adds the days the server still has
 * for the account, so other devices' games count too. The streak
 * numbers ARE the synced ones when signed in, since sync writes the merged
 * streak into the same saved state.
 */

import { ROUNDS_PER_DAY } from './daily'
import { MAX_ROUND_SCORE } from './scoring'
import { previousDateKey } from './progress'
import type { PersistedState } from './storage'

/** Days shown in a city's recent-days strip, ending today. */
export const RECENT_DAYS = 30

const MAX_TOTAL = ROUNDS_PER_DAY * MAX_ROUND_SCORE

export interface CityStats {
  /** Finished days (a day replayed on a changed lineup counts once). */
  played: number
  /** Mean of each day's best total, rounded; 0 when nothing was played. */
  average: number
  best: number
  /** Days with a perfect total. */
  perfect: number
  /** The streak if still alive (last played today or yesterday), else 0. */
  currentStreak: number
  bestStreak: number
  /** The last RECENT_DAYS days, oldest first; `score` null = not played. */
  recent: Array<{ dateKey: string; score: number | null }>
}

/** A day the account has on the server (lib/account.ts fetchHistory). */
export interface ServerDay {
  date: string
  score: number
}

/**
 * Each played day's best total, keyed by date: the UNION of what this device
 * saved and what the account has on the server (days played on other devices,
 * within the server's retention). A day both know counts once, at the better
 * score — so nothing the device remembers is lost and nothing is doubled.
 */
function bestByDay(
  state: PersistedState,
  serverDays: readonly ServerDay[] = [],
): Map<string, number> {
  const days = new Map<string, number>()
  const add = (dateKey: string, score: number) =>
    days.set(dateKey, Math.max(days.get(dateKey) ?? 0, score))
  for (const h of state.history) add(h.dateKey, h.totalScore)
  for (const d of serverDays) add(d.date, d.score)
  return days
}

/** One city's stats as of `todayKey` (that city's own calendar day). */
export function buildCityStats(
  state: PersistedState,
  todayKey: string,
  serverDays: readonly ServerDay[] = [],
): CityStats {
  const days = bestByDay(state, serverDays)
  const scores = [...days.values()]
  const { current, best, lastPlayedDateKey: last } = state.streak
  const alive = last === todayKey || last === previousDateKey(todayKey)

  const recent: CityStats['recent'] = []
  for (let key = todayKey, i = 0; i < RECENT_DAYS; i++) {
    recent.unshift({ dateKey: key, score: days.get(key) ?? null })
    key = previousDateKey(key)
  }

  return {
    played: scores.length,
    average: scores.length
      ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
      : 0,
    best: scores.length ? Math.max(...scores) : 0,
    perfect: scores.filter((s) => s === MAX_TOTAL).length,
    currentStreak: alive ? current : 0,
    bestStreak: best,
    recent,
  }
}

/**
 * The days this device should add to the account's history: every saved day
 * the server does not have yet, or has at a lower total. `[city, date, score]`
 * tuples (lib/account.ts HistoryTuple), oldest first so that when an upload is
 * chunked, the days closest to falling out of reach go first.
 */
export function daysToUpload(
  local: ReadonlyArray<{ id: string; state: PersistedState }>,
  serverDays: ReadonlyArray<ServerDay & { city: string }>,
): Array<[string, string, number]> {
  const known = new Map(serverDays.map((d) => [`${d.city}|${d.date}`, d.score]))
  const out: Array<[string, string, number]> = []
  for (const { id, state } of local)
    for (const [date, score] of bestByDay(state))
      if ((known.get(`${id}|${date}`) ?? -1) < score)
        out.push([id, date, score])
  return out.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
}

export interface StatsInput {
  id: string
  short: string
  /** The city's own "today". */
  todayKey: string
  state: PersistedState
  /** The account's days for this city, when signed in and loaded. */
  serverDays?: readonly ServerDay[]
}

export interface PlayerStats {
  summary: {
    /** Finished dailies across every city. */
    games: number
    /** Distinct calendar days with at least one finished daily. */
    days: number
    average: number
    best: number
    perfect: number
  }
  /** Cities with at least one finished day, most-played first. */
  cities: Array<CityStats & { id: string; short: string }>
}

/** Everything the stats page shows, across the given cities. */
export function buildStats(inputs: StatsInput[]): PlayerStats {
  const dates = new Set<string>()
  let total = 0
  const cities = inputs
    .map(({ id, short, todayKey, state, serverDays }) => {
      for (const [dateKey, score] of bestByDay(state, serverDays)) {
        dates.add(dateKey)
        total += score
      }
      return { id, short, ...buildCityStats(state, todayKey, serverDays) }
    })
    .filter((c) => c.played > 0)
    .sort((a, b) => b.played - a.played)
  const games = cities.reduce((n, c) => n + c.played, 0)
  return {
    summary: {
      games,
      days: dates.size,
      average: games ? Math.round(total / games) : 0,
      best: Math.max(0, ...cities.map((c) => c.best)),
      perfect: cities.reduce((n, c) => n + c.perfect, 0),
    },
    cities,
  }
}
