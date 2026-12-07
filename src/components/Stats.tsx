/**
 * Stats — "📊 Your stats": what this device has recorded, per city. A thin
 * shell over lib/stats.ts (the numbers) and lib/storage.ts (the saved days).
 * Works with or without an account or the leaderboard worker. Signed out it
 * shows what this device recorded; signed in it also fetches the account's
 * days from the server (the last 90, from every device) and shows the union.
 * The fetch is best-effort: if it fails the page stays on the device's own
 * numbers and says so.
 */

import { useEffect, useState } from 'react'
import {
  fetchHistory,
  HISTORY_UPLOAD_CHUNK,
  loadAccount,
  type HistoryDay,
} from '../lib/account'

import { CITIES } from '../lib/cities'
import { getDateKey, ROUNDS_PER_DAY } from '../lib/daily'
import { MAX_ROUND_SCORE } from '../lib/scoring'
import { defaultState, loadState, type PersistedState } from '../lib/storage'
import { buildStats, daysToUpload, type CityStats } from '../lib/stats'

const MAX_TOTAL = ROUNDS_PER_DAY * MAX_ROUND_SCORE
/** Upload requests per visit, at most (HISTORY_UPLOAD_CHUNK days each). */
const MAX_UPLOADS = 5

/** A day's color on the strip: strong / fair / rough, or unplayed. */
function dayColor(score: number | null): string {
  if (score === null) return '#1d2733'
  if (score >= 0.8 * MAX_TOTAL) return '#2e9e5b'
  if (score >= 0.5 * MAX_TOTAL) return '#f4b400'
  return '#d9534f'
}

/**
 * A saved city as it counts toward the signed-in account's stats. Sign-out
 * deliberately leaves a city's finished days on the device (storage.ts
 * resetForSignOut), tagged with the account they were synced to — so when a
 * DIFFERENT account is signed in, those days are someone else's and are left
 * out. Days never synced to any account (no owner) are kept: signing in adopts
 * them. Signed out, everything on the device counts.
 */
function ownState(state: PersistedState, username?: string): PersistedState {
  if (!username || state.owner === undefined || state.owner === username)
    return state
  return { ...state, history: [], streak: defaultState().streak }
}

function Figure({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ minWidth: 72 }}>
      <div style={{ fontSize: 20, fontWeight: 700 }}>{value}</div>
      <div style={{ fontSize: 12, opacity: 0.65 }}>{label}</div>
    </div>
  )
}

const FIGURES = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '12px 20px',
} as const

function CityCard({ city }: { city: CityStats & { short: string } }) {
  return (
    <section
      aria-label={`${city.short} stats`}
      style={{
        border: '1px solid #2a3543',
        borderRadius: 12,
        padding: 14,
        marginTop: 12,
      }}
    >
      <h3 style={{ margin: '0 0 10px' }}>{city.short}</h3>
      <div style={FIGURES}>
        <Figure label="days played" value={city.played} />
        <Figure label="average" value={city.average} />
        <Figure label="best" value={city.best} />
        <Figure label="streak" value={`🔥 ${city.currentStreak}`} />
        <Figure label="best streak" value={city.bestStreak} />
        <Figure label="perfect days" value={city.perfect} />
      </div>
      <div
        aria-label={`Last ${city.recent.length} days`}
        style={{ display: 'flex', gap: 3, marginTop: 12, flexWrap: 'wrap' }}
      >
        {city.recent.map((d) => (
          <span
            key={d.dateKey}
            data-day={d.dateKey}
            data-played={d.score !== null}
            title={
              d.score === null
                ? `${d.dateKey}: not played`
                : `${d.dateKey}: ${d.score}/${MAX_TOTAL}`
            }
            style={{
              width: 12,
              height: 12,
              borderRadius: 3,
              background: dayColor(d.score),
            }}
          />
        ))}
      </div>
      <div style={{ fontSize: 11, opacity: 0.5, marginTop: 4 }}>
        last {city.recent.length} days · today on the right
      </div>
    </section>
  )
}

export function Stats({
  now = new Date(),
  onClose,
}: {
  /** Injectable clock, for tests. */
  now?: Date
  onClose: () => void
}) {
  const account = loadAccount()
  // The account's days: null while loading or signed out, 'failed' if the
  // server could not be reached.
  const [server, setServer] = useState<
    HistoryDay[] | 'failed' | 'signed-out' | null
  >(null)
  useEffect(() => {
    if (!account) return
    let live = true
    const run = async () => {
      const first = await fetchHistory(account.token)
      if (!live) return
      if (!first.ok) {
        // 401: the session ended elsewhere (password changed, signed out of
        // all devices). The app's own sync handles the sign-out; just say so.
        setServer(first.status === 401 ? 'signed-out' : 'failed')
        return
      }
      setServer(first.days)
      // Add what only this device remembers to the account's history, so it
      // shows on the account's other devices too. Never another account's
      // days (ownState). Chunked to the server's per-request cap; anything
      // past MAX_UPLOADS chunks goes up on a later visit. Best-effort: the
      // page already shows these days from local storage either way.
      const mine = daysToUpload(
        CITIES.map((c) => ({
          id: c.id,
          state: ownState(loadState(c.id), account.username),
        })),
        first.days,
      )
      for (
        let i = 0;
        i < mine.length && i < MAX_UPLOADS * HISTORY_UPLOAD_CHUNK;
        i += HISTORY_UPLOAD_CHUNK
      ) {
        const r = await fetchHistory(
          account.token,
          mine.slice(i, i + HISTORY_UPLOAD_CHUNK),
        )
        if (!live || !r.ok) return
        setServer(r.days)
      }
    }
    run()
    return () => {
      live = false
    }
    // One fetch per open; the token is stable for a given mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const serverDays = Array.isArray(server) ? server : []

  const stats = buildStats(
    CITIES.map((c) => ({
      id: c.id,
      short: c.short,
      todayKey: getDateKey(now, c.timeZone),
      state: ownState(loadState(c.id), account?.username),
      serverDays: serverDays.filter((d) => d.city === c.id),
    })),
  )
  const { summary } = stats

  return (
    <main style={{ padding: 16, maxWidth: 560, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
        }}
      >
        <h2 style={{ marginBottom: 4 }}>📊 Your stats</h2>
        <button
          onClick={onClose}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#7fb2ff',
            cursor: 'pointer',
            font: 'inherit',
          }}
        >
          ← back
        </button>
      </div>
      <p style={{ marginTop: 0, opacity: 0.7, fontSize: 14 }}>
        {Array.isArray(server)
          ? `Daily games on ${account?.name ?? 'your account'}: your whole history, from every device you have signed in on.`
          : server === 'failed'
            ? 'Couldn’t reach the server, so this shows only the games finished on this device.'
            : server === 'signed-out'
              ? 'Your sign-in has ended on this device, so this shows only the games finished here. Sign in again to include your other devices.'
              : account
                ? 'Daily games finished on this device. Loading the rest of your account…'
                : 'Daily games finished on this device. Sign in to include games from your other devices.'}
      </p>

      {summary.games === 0 ? (
        <p>No finished games yet — play today’s five to start your stats.</p>
      ) : (
        <>
          <section aria-label="All cities" style={FIGURES}>
            <Figure label="games" value={summary.games} />
            <Figure label="days" value={summary.days} />
            <Figure label="average" value={summary.average} />
            <Figure label="best" value={summary.best} />
            <Figure label="perfect days" value={summary.perfect} />
          </section>
          {stats.cities.map((c) => (
            <CityCard key={c.id} city={c} />
          ))}
        </>
      )}
    </main>
  )
}
