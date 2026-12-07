/**
 * CityPicker — the landing screen. Pick which city to play; the choice is saved
 * (localStorage + ?city= in the URL) so you go straight into it next time.
 */

import { BONUS_CITIES, MAIN_CITIES, type City } from '../lib/cities'

const GRID = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
  gap: 12,
  width: '100%',
} as const

function CityButton({
  city,
  onPick,
}: {
  city: City
  onPick: (id: string) => void
}) {
  return (
    <button
      onClick={() => onPick(city.id)}
      style={{
        padding: '18px 14px',
        borderRadius: 12,
        border: '1px solid #2a3543',
        background: '#172230',
        color: 'var(--fg)',
        cursor: 'pointer',
        fontSize: 18,
        fontWeight: 700,
      }}
    >
      {city.short}
      <div style={{ fontSize: 12, fontWeight: 400, opacity: 0.6 }}>
        {city.name}
      </div>
    </button>
  )
}

export function CityPicker({
  onPick,
  onSearch,
  onReport,
  onAccount,
  accountLabel,
  onLeaderboards,
  onStats,
}: {
  onPick: (id: string) => void
  onSearch: () => void
  onReport: () => void
  /** Opens the account dialog. Absent when accounts are off (no worker). */
  onAccount?: () => void
  /** The signed-in display name, or the sign-in invitation. */
  accountLabel?: string
  /** Opens today's leaderboards. Absent when the leaderboard is off. */
  onLeaderboards?: () => void
  /** Opens "Your stats". */
  onStats?: () => void
}) {
  return (
    <main
      style={{
        minHeight: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        textAlign: 'center',
      }}
    >
      <h1 style={{ fontSize: 32, margin: '0 0 4px' }}>🗺️ Know Your City</h1>
      <p style={{ opacity: 0.75, marginTop: 0 }}>
        A daily map-guessing game for local spots. Pick your city:
      </p>
      <div style={{ ...GRID, maxWidth: 560, marginTop: 16 }}>
        {MAIN_CITIES.map((c) => (
          <CityButton key={c.id} city={c} onPick={onPick} />
        ))}
      </div>

      {BONUS_CITIES.length > 0 && (
        <details style={{ width: '100%', maxWidth: 560, marginTop: 16 }}>
          <summary
            style={{
              cursor: 'pointer',
              padding: '10px 14px',
              borderRadius: 12,
              border: '1px solid #2a3543',
              fontSize: 15,
              fontWeight: 600,
              opacity: 0.85,
            }}
          >
            Bonus cities ({BONUS_CITIES.length})
          </summary>
          <div style={{ ...GRID, marginTop: 12 }}>
            {BONUS_CITIES.map((c) => (
              <CityButton key={c.id} city={c} onPick={onPick} />
            ))}
          </div>
        </details>
      )}

      <div
        style={{
          marginTop: 20,
          fontSize: 14,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: 16,
        }}
      >
        <button
          onClick={onSearch}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#7fb2ff',
            cursor: 'pointer',
            font: 'inherit',
          }}
        >
          🔎 Is a place in the game?
        </button>
        <button
          onClick={onReport}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#7fb2ff',
            cursor: 'pointer',
            font: 'inherit',
          }}
        >
          🐛 Report a bug
        </button>
        {onStats && (
          <button
            onClick={onStats}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#7fb2ff',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            📊 Your stats
          </button>
        )}
        {onLeaderboards && (
          <button
            onClick={onLeaderboards}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#7fb2ff',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            🏆 Leaderboards
          </button>
        )}
        {onAccount && (
          <button
            onClick={onAccount}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#7fb2ff',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            👤 {accountLabel}
          </button>
        )}
      </div>
    </main>
  )
}
