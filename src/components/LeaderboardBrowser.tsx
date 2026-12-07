/**
 * LeaderboardBrowser — today's leaderboard for any city, opened from the city
 * picker or the game header. Unlike the board on the results screen it needs no
 * finished game: a player can look before playing, or check a city they are not
 * playing today. It is the read-only `Leaderboard` plus a city chooser; each
 * city's board is for that city's own calendar day.
 */

import { useState } from 'react'
import {
  BONUS_CITIES,
  DEFAULT_CITY_ID,
  MAIN_CITIES,
  getCity,
} from '../lib/cities'
import { getDateKey } from '../lib/daily'
import { Leaderboard } from './Leaderboard'

export function LeaderboardBrowser({
  initialCityId,
  now = new Date(),
  onClose,
}: {
  /** The city to open on — the one in play, if any. */
  initialCityId?: string | null
  /** Injectable clock, for tests. */
  now?: Date
  onClose: () => void
}) {
  const [cityId, setCityId] = useState(
    getCity(initialCityId)?.id ?? DEFAULT_CITY_ID,
  )
  const city = getCity(cityId)!

  return (
    <main>
      <div style={{ padding: '16px 16px 0', maxWidth: 560, margin: '0 auto' }}>
        <label style={{ fontSize: 14 }}>
          <span style={{ opacity: 0.7, marginRight: 8 }}>City</span>
          <select
            value={cityId}
            onChange={(e) => setCityId(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: 8,
              background: '#172230',
              color: 'var(--fg)',
              border: '1px solid #2a3543',
            }}
          >
            {MAIN_CITIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.short}
              </option>
            ))}
            {BONUS_CITIES.length > 0 && (
              <optgroup label="Bonus cities">
                {BONUS_CITIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.short}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
      </div>
      {/* Keyed by city: the board fetches once per mount. */}
      <Leaderboard
        key={cityId}
        cityId={cityId}
        cityShort={city.short}
        dateKey={getDateKey(now, city.timeZone)}
        onClose={onClose}
      />
    </main>
  )
}
