/**
 * Player stats — pure summaries of what this device has saved (lib/storage.ts)
 * for the "📊 Your stats" page. Nothing here touches the network: a city's
 * finished days (`history`) are kept per device and are deliberately not part
 * of account sync (PLAN §11.7), so the page says "on this device". The streak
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

/** Each played day's best total, keyed by date. */
function bestByDay(state: PersistedState): Map<string, number> {
  const days = new Map<string, number>()
  for (const h of state.history)
    days.set(h.dateKey, Math.max(days.get(h.dateKey) ?? 0, h.totalScore))
  return days
}

/** One city's stats as of `todayKey` (that city's own calendar day). */
export function buildCityStats(
  state: PersistedState,
  todayKey: string,
): CityStats {
  const days = bestByDay(state)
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

export interface StatsInput {
  id: string
  short: string
  /** The city's own "today". */
  todayKey: string
  state: PersistedState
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
    .map(({ id, short, todayKey, state }) => {
      for (const [dateKey, score] of bestByDay(state)) {
        dates.add(dateKey)
        total += score
      }
      return { id, short, ...buildCityStats(state, todayKey) }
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
