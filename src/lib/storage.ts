/**
 * localStorage persistence for streaks, history, and resume-in-progress.
 *
 * VERSIONING: bump STORAGE_VERSION whenever the persisted shape changes.
 * `loadState` MUST tolerate older/missing/corrupt data by returning a fresh
 * default rather than throwing — otherwise a schema change bricks returning
 * players. Treat any parse error or version mismatch as "no saved data".
 */

import type { DayRecord, GameState } from '../types'
import { log } from './log'
import { shouldStartFresh } from './devmode'

export const STORAGE_VERSION = 1
const PREFIX = 'kyc:v' + STORAGE_VERSION
/** Streak/history/resume are per-city, so the key is namespaced by city id. */
const keyFor = (cityId: string) => `${PREFIX}:${cityId}`

export interface PersistedState {
  version: number
  /** In-progress game, if the player hasn't finished today. */
  current?: GameState
  /** Completed days, newest last. */
  history: DayRecord[]
  streak: { current: number; best: number; lastPlayedDateKey: string | null }
  /**
   * Username of the account this save was last synced to (lib/sync.ts).
   * Absent for a device that has never signed in. It stops one player's
   * streak and finished day being offered to a DIFFERENT account that signs
   * in on the same device later.
   */
  owner?: string
}

/** Returns persisted state for a city, or a fresh default on miss/corruption. */
export function loadState(cityId: string): PersistedState {
  try {
    const raw = localStorage.getItem(keyFor(cityId))
    if (!raw) return defaultState()
    const parsed = JSON.parse(raw) as PersistedState
    if (parsed?.version !== STORAGE_VERSION) {
      log.warn('storage', 'version mismatch — resetting saved state', {
        found: parsed?.version,
        expected: STORAGE_VERSION,
      })
      return defaultState()
    }
    return parsed
  } catch (e) {
    // Corrupt JSON, disabled storage, etc. — never throw on read.
    log.warn('storage', 'load failed — using defaults', { error: String(e) })
    return defaultState()
  }
}

/** Persists a city's state. Swallow quota/serialization errors (best-effort). */
export function saveState(cityId: string, state: PersistedState): void {
  try {
    localStorage.setItem(keyFor(cityId), JSON.stringify(state))
  } catch (e) {
    // Quota exceeded / private mode — best-effort, ignore.
    log.warn('storage', 'save failed (quota/private mode?)', {
      error: String(e),
    })
  }
}

export function defaultState(): PersistedState {
  return {
    version: STORAGE_VERSION,
    history: [],
    streak: { current: 0, best: 0, lastPlayedDateKey: null },
  }
}

/**
 * Remove the persisted game state for ONE storage namespace (a city id, or an
 * isolated mode namespace like `<city>__shuffle`). Scoped on purpose: a blanket
 * wipe would also destroy the official daily when resetting a non-official mode,
 * and clobber other cities' streaks. Best-effort — never throws.
 */
export function clearState(cityId: string): void {
  try {
    localStorage.removeItem(keyFor(cityId))
  } catch (e) {
    log.warn('storage', 'clear failed', { error: String(e), cityId })
  }
}

/** localStorage prefix of the cached leaderboard standings
 *  (`<prefix>:<city>:<date>:<lineup>`, written by lib/leaderboard.ts). It lives
 *  here so the sign-out reset below can clear them without importing that
 *  module. */
export const STANDING_PREFIX = 'kyc:lb:v1'

/**
 * Signing out hands the device back to a fresh anonymous player: the streak
 * and today's game belong to the ACCOUNT (they are safe on the server and
 * return on the next sign-in), so they are dropped here — otherwise the next
 * person to sign in on this device would inherit them (sync.ts sends each
 * city's local streak to the account as a claim). The history stays — it
 * never leaves the device — except the dropped game's own day: left in, a
 * replay of that day would count as "already recorded"
 * (progress.ts:recordCompletion) and finish with no history row and a streak
 * of 0. Called once per city (App: every city's save is the account's); a
 * city with no save is left without one.
 */
export function resetForSignOut(cityId: string): void {
  try {
    // The cached leaderboard standings for this city were the account's too.
    // Left behind, whoever plays here next would be shown that rank and —
    // since a cached standing short-circuits the submit — never post a score.
    const prefix = `${STANDING_PREFIX}:${cityId}:`
    const stale: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k?.startsWith(prefix)) stale.push(k)
    }
    for (const k of stale) localStorage.removeItem(k)
    if (localStorage.getItem(keyFor(cityId)) === null) return
  } catch {
    return
  }
  const state = loadState(cityId)
  const dropped = state.current?.dateKey
  saveState(cityId, {
    ...defaultState(),
    history: state.history.filter((h) => h.dateKey !== dropped),
  })
}

/**
 * Clears saved progress on load when the URL asks for it (`?reset`/`?fresh`/
 * `?shuffle`) — see src/lib/devmode.ts. Default loads persist. Returns true if
 * it cleared. Call once at startup, before any component reads state.
 *
 * `storageCityId` is the ACTIVE mode's namespace (from resolveMode): `?reset`/
 * `?fresh` resolve to the official `<city>` (replay today's set fresh), while
 * `?shuffle` resolves to `<city>__shuffle` — so a shuffle reset clears only the
 * shuffle scratch and leaves the real in-progress daily intact. `null` (no city
 * resolved yet) clears nothing.
 */
export function applyStartupReset(storageCityId: string | null): boolean {
  if (typeof window === 'undefined') return false
  if (!shouldStartFresh(window.location.search)) return false
  if (!storageCityId) return false
  clearState(storageCityId)
  log.info('storage', 'startup reset: cleared saved state', { storageCityId })
  return true
}
