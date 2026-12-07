/**
 * Stats — "📊 Your stats": what this device has recorded, per city. A thin
 * shell over lib/stats.ts (the numbers) and lib/storage.ts (the saved days).
 * Works with or without an account or the leaderboard worker; finished days
 * are kept per device, so the page says so.
 */

import { CITIES } from '../lib/cities'
import { getDateKey, ROUNDS_PER_DAY } from '../lib/daily'
import { MAX_ROUND_SCORE } from '../lib/scoring'
import { loadState } from '../lib/storage'
import { buildStats, type CityStats } from '../lib/stats'

const MAX_TOTAL = ROUNDS_PER_DAY * MAX_ROUND_SCORE

/** A day's color on the strip: strong / fair / rough, or unplayed. */
function dayColor(score: number | null): string {
  if (score === null) return '#1d2733'
  if (score >= 0.8 * MAX_TOTAL) return '#2e9e5b'
  if (score >= 0.5 * MAX_TOTAL) return '#f4b400'
  return '#d9534f'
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
  const stats = buildStats(
    CITIES.map((c) => ({
      id: c.id,
      short: c.short,
      todayKey: getDateKey(now, c.timeZone),
      state: loadState(c.id),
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
        Daily games finished on this device. Streaks follow your account when
        you are signed in; the day-by-day history stays on each device.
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
