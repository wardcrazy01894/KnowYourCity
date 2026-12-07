/**
 * App shell: pick a city (landing screen), then load that city's locations,
 * compute the day's selection, and render the Game.
 *
 * Modes (see src/lib/devmode.ts): normal (today's 5, persists), ?reset (same 5,
 * wipes progress each refresh), ?shuffle (random 5 each refresh),
 * ?date=YYYY-MM-DD (a specific day). The selection seed is namespaced per city.
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  fetchRemoteHash,
  versionCheckAction,
  shouldDeferReload,
} from './lib/version'
import { loadState, resetForSignOut } from './lib/storage'
import {
  accountsEnabled,
  loadAccount,
  logout,
  saveAccount,
  type Account,
} from './lib/account'
import { syncProgress } from './lib/sync'
import { shouldStartFresh } from './lib/devmode'
import { AccountDialog } from './components/AccountDialog'
import type { LocationsFile, Location } from './types'
import {
  getDateKey,
  selectDailyLocations,
  selectPolygonLocations,
} from './lib/daily'
import { resolveMode, resolveSessionMode, type Mode } from './lib/mode'
import { DAILY_OVERRIDES } from './data/dailyOverrides'
import {
  CITIES,
  getCity,
  cityDataUrl,
  storedCityId,
  CITY_KEY,
} from './lib/cities'
import { isMuted, setMuted } from './lib/sound'
import { log } from './lib/log'
import { Game } from './components/Game'
import { CityPicker } from './components/CityPicker'
import { LeaderboardBrowser } from './components/LeaderboardBrowser'
import { Stats } from './components/Stats'
import { DatasetSearch } from './components/DatasetSearch'
import { BugReport } from './components/BugReport'
import { SiteFooter } from './components/SiteFooter'

// Generated once per page load; in ?shuffle mode this seeds a fresh random set.
const SHUFFLE_SEED = Math.random().toString(36).slice(2)

const BUILD_HASH = import.meta.env.VITE_BUILD_HASH ?? 'dev'

async function loadLocations(cityId: string): Promise<LocationsFile> {
  const url = cityDataUrl(cityId)
  const r = await fetch(url)
  if (!r.ok) throw new Error(`Could not load ${url} (HTTP ${r.status})`)
  const file = (await r.json()) as LocationsFile
  log.info('App', `loaded ${file.locations.length} locations`, { cityId })
  return file
}

function initialCityId(): string | null {
  return typeof window === 'undefined'
    ? null
    : storedCityId(window.location.search)
}

export function App() {
  const [cityId, setCityId] = useState<string | null>(initialCityId)
  // The day's picks, tagged with the seed they were selected for: a render
  // that already has a NEW seed (city changed, day rolled) must not use the
  // previous seed's picks — account sync would compare them against the wrong
  // day. `today` below is null until the picks match the mode on screen.
  const [loaded, setLoaded] = useState<{
    seed: string
    picks: Location[]
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [muted, setMutedState] = useState(isMuted())
  const [searching, setSearching] = useState(false)
  // The standalone leaderboard (any city, no finished game needed).
  const [browsingBoards, setBrowsingBoards] = useState(false)
  // "Your stats": what this device has recorded, per city.
  const [viewingStats, setViewingStats] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reportPrefill, setReportPrefill] = useState('')
  const [attribution, setAttribution] = useState('')
  // Optional account (lib/account.ts): this device's sign-in, the dialog (an
  // overlay, so the game underneath stays mounted), and the counters the sync
  // bumps — `gameEpoch` remounts the Game when today's game was replaced by
  // the one finished on another device; `syncEpoch` tells a mounted Game to
  // re-read the streak; `syncAsk` asks for a sync when the tab comes back.
  const [account, setAccount] = useState<Account | null>(loadAccount)
  const [accountOpen, setAccountOpen] = useState(false)
  const [gameEpoch, setGameEpoch] = useState(0)
  const [syncEpoch, setSyncEpoch] = useState(0)
  const [syncAsk, setSyncAsk] = useState(0)

  // Inline ref — the version-check effect reads the latest game context without
  // re-subscribing. Updated below once a city is known (null on the picker). We
  // keep the timeZone (not a captured dateKey) so the effect can compute the REAL
  // current date itself — correct even for a tab left open past midnight.
  const gameCtxRef = useRef<{ storageCityId: string; timeZone: string } | null>(
    null,
  )

  // Keep players on the latest deploy automatically — no banner, no click. Poll
  // /version.json (served by CF Pages) on tab focus AND on an interval, comparing
  // the build hash embedded at compile time. When it differs we silently reload,
  // EXCEPT when a reload would disrupt the player (see shouldDeferReload): mid-
  // round, or sitting on the results screen after the day has rolled over (a
  // reload would drop them into the new day's game — that should be their click).
  // In those cases we defer; a later check reloads on its own once it's safe. (No
  // service worker, so a reload is all it takes to pick up new code.)
  useEffect(() => {
    if (import.meta.env.DEV) return
    const POLL_MS = 5 * 60_000
    let reloadScheduled = false
    async function checkVersion() {
      if (reloadScheduled) return
      // fetchRemoteHash never throws: it logs its own failures (a persistently
      // broken /version.json must be diagnosable from kycDumpLogs) and returns
      // null, so a failed check simply skips this round.
      const remote = await fetchRemoteHash()
      if (!remote) return
      const ctx = gameCtxRef.current
      const defer = ctx
        ? shouldDeferReload(
            loadState(ctx.storageCityId).current,
            getDateKey(new Date(), ctx.timeZone),
          )
        : false
      const action = versionCheckAction(BUILD_HASH, remote, defer)
      if (action === 'noop') return
      log.info('App', 'new deploy detected', {
        local: BUILD_HASH,
        remote,
        action,
      })
      if (action === 'reload') {
        reloadScheduled = true // guard overlapping checks from double-reloading
        window.location.reload()
      }
    }
    function onVisible() {
      if (!document.hidden) void checkVersion()
    }
    document.addEventListener('visibilitychange', onVisible)
    const timer = setInterval(() => void checkVersion(), POLL_MS)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(timer)
    }
  }, [])

  const city = getCity(cityId)
  const search = typeof window !== 'undefined' ? window.location.search : ''
  // Freeze the mounted session's mode across city-local midnight: re-renders
  // recompute resolveMode with a fresh clock, but a rolled official seed only
  // takes effect when adopting it wouldn't disturb a saved game (mid-round, or
  // sitting on a past day's results) — day-advance stays the player's click
  // (Results shows a "Play today's puzzle" button). See resolveSessionMode.
  const sessionModeRef = useRef<Mode | null>(null)
  const mode = city
    ? resolveSessionMode(
        sessionModeRef.current,
        resolveMode(city, search, new Date(), SHUFFLE_SEED),
        () => loadState(city.id).current,
      )
    : null
  sessionModeRef.current = mode
  // Feed the latest game context to the version-check effect (read via ref).
  gameCtxRef.current =
    city && mode
      ? { storageCityId: mode.storageCityId, timeZone: city.timeZone }
      : null

  const today =
    mode && loaded?.seed === mode.selectionSeed ? loaded.picks : null

  useEffect(() => {
    if (!city || !mode) return
    let live = true // ignore a resolved fetch if the city changed meanwhile
    const seed = mode.selectionSeed
    setLoaded(null)
    setError(null)
    loadLocations(city.id)
      .then((file) => {
        if (!live) return
        setAttribution(file.attribution || '')
        const picks = mode.polygonTest
          ? selectPolygonLocations(file.locations, mode.polygonIds)
          : selectDailyLocations(
              file.locations,
              mode.selectionSeed,
              undefined,
              DAILY_OVERRIDES,
            )
        if (mode.polygonTest && picks.length === 0) {
          throw new Error(`${city.name} has no polygon locations to verify.`)
        }
        log.info('App', 'picks', { picks: picks.map((p) => p.name) })
        setLoaded({ seed, picks })
      })
      .catch((e) => {
        if (!live) return
        log.error('App', 'failed to load puzzle', { error: String(e) })
        setError(String(e))
      })
    return () => {
      live = false
    }
    // mode.selectionSeed captures city + date/shuffle.
  }, [city, mode?.selectionSeed]) // eslint-disable-line react-hooks/exhaustive-deps

  function changeAccount(next: Account) {
    saveAccount(next)
    setAccount(next)
  }

  /** The city in play on its OFFICIAL day — what account sync can apply
   *  today's game to. Null on the picker and in ?shuffle / ?date= / ?polygons
   *  (their games are not the account's). */
  const active =
    city && mode?.official && today
      ? { cityId: city.id, dateKey: mode.dateKey, locations: today }
      : undefined

  /**
   * Sign out. The streaks and today's games are the account's, so the device
   * goes back to a fresh anonymous player in EVERY city
   * (storage.ts:resetForSignOut says why) — but first the account gets
   * whatever only this device has (a streak the server missed, a day finished
   * offline in the city in play). If the server can't be reached for that,
   * nothing is wiped unless the player insists (`force`).
   */
  async function signOut(force: boolean): Promise<'done' | 'unsaved'> {
    if (!account) return 'done'
    const r = await syncProgress({
      token: account.token,
      username: account.username,
      active,
    })
    if (r.status === 'offline' && !force) return 'unsaved'
    // Best effort: with no connection the session lingers on the server, but
    // this device is signed out either way.
    await logout(account.token)
    saveAccount(null)
    setAccount(null)
    for (const c of CITIES) resetForSignOut(c.id)
    setGameEpoch((n) => n + 1)
    log.info('App', 'signed out')
    return 'done'
  }

  // Cross-device sync (lib/sync.ts), signed in only: on load, on signing in,
  // on picking a city, and whenever the tab comes back. Every city's streak
  // syncs; today's game syncs for the city in play, on the official daily
  // only — a ?shuffle/?date session has nothing of the account's, and ?reset
  // is asking to replay.
  const token = account?.token
  const username = account?.username
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) setSyncAsk((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  const syncable = accountsEnabled() && !shouldStartFresh(search)
  // With a city chosen, wait for its official lineup (and skip non-official
  // modes altogether); on the picker, sync the streaks alone.
  const syncReady = city ? active !== undefined : true
  useEffect(() => {
    if (!syncable || !syncReady || !token || !username) return
    // No "is this effect still live?" guard on purpose: the saves are written
    // either way, so the remount/re-read below must follow it.
    void syncProgress({ token, username, active }).then((r) => {
      if (r.status === 'signed-out') {
        // The server no longer knows this session (signed out there, or pushed
        // out by newer sign-ins). Not the player's choice, so the saves are
        // left alone — they stay stamped with their owner, so they are never
        // offered to a different account (sync.ts).
        log.info('App', 'session ended by the server')
        saveAccount(null)
        setAccount((a) => (a?.token === token ? null : a))
        return
      }
      if (r.status !== 'ok') return
      setAccount((a) => {
        if (!a || a.token !== token || !r.username) return a
        if (a.name === r.name && a.username === r.username) return a
        // Renamed on another device.
        const next = { ...a, username: r.username, name: r.name ?? a.name }
        saveAccount(next)
        return next
      })
      if (r.gameReplaced) setGameEpoch((n) => n + 1)
      if (r.changed) setSyncEpoch((n) => n + 1)
    })
    // `active` is rebuilt every render; its parts are the real dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    syncable,
    syncReady,
    token,
    username,
    active?.cityId,
    active?.dateKey,
    active?.locations,
    syncAsk,
  ])

  const accountLabel = account ? account.name : 'sign in / create account'
  // Overlay, not a route: the game (and any unsubmitted pin) stays mounted.
  const accountOverlay = accountOpen && (
    <div style={overlay}>
      <AccountDialog
        account={account}
        onChange={changeAccount}
        onSignOut={signOut}
        onClose={() => setAccountOpen(false)}
      />
    </div>
  )

  function pickCity(id: string) {
    try {
      localStorage.setItem(CITY_KEY, id)
      const url = new URL(window.location.href)
      url.searchParams.set('city', id)
      window.history.replaceState({}, '', url)
    } catch {
      /* ignore */
    }
    setCityId(id)
  }

  function changeCity() {
    try {
      localStorage.removeItem(CITY_KEY)
      const url = new URL(window.location.href)
      url.searchParams.delete('city')
      window.history.replaceState({}, '', url)
    } catch {
      /* ignore */
    }
    setCityId(null)
    setLoaded(null)
  }

  function toggleMute() {
    const next = !muted
    setMuted(next)
    setMutedState(next)
  }

  if (reporting)
    return (
      <BugReport
        onClose={() => {
          setReporting(false)
          setReportPrefill('')
        }}
        context={{ city: city?.name, date: mode?.dateKey }}
        initialMessage={reportPrefill}
      />
    )
  if (searching)
    return (
      <DatasetSearch
        onClose={() => setSearching(false)}
        initialCityId={cityId}
        onRequestAdd={(prefill) => {
          setReportPrefill(prefill)
          setSearching(false)
          setReporting(true)
        }}
      />
    )
  if (viewingStats) return <Stats onClose={() => setViewingStats(false)} />
  if (browsingBoards)
    return (
      <LeaderboardBrowser
        initialCityId={cityId}
        onClose={() => setBrowsingBoards(false)}
      />
    )
  if (!city || !mode)
    return (
      <>
        {accountOverlay}
        <CityPicker
          onPick={pickCity}
          onSearch={() => setSearching(true)}
          onReport={() => {
            setReportPrefill('')
            setReporting(true)
          }}
          onAccount={accountsEnabled() ? () => setAccountOpen(true) : undefined}
          onStats={() => setViewingStats(true)}
          onLeaderboards={
            accountsEnabled() ? () => setBrowsingBoards(true) : undefined
          }
          accountLabel={accountLabel}
        />
      </>
    )
  // The account dialog stays mounted through these (a city loading, the
  // midnight rollover): unmounting it would blank a half-typed form.
  if (error)
    return (
      <main style={{ padding: 24 }}>
        {accountOverlay}
        Failed to load: {error}
      </main>
    )
  if (!today)
    return (
      <main style={{ padding: 24 }}>
        {accountOverlay}
        Loading…
      </main>
    )

  return (
    <main>
      {accountOverlay}
      <header
        style={{
          padding: '12px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 8,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 20 }}>
            Know Your City — {city.short}
          </h1>
          <small style={{ opacity: 0.7 }}>
            <button
              onClick={changeCity}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#7fb2ff',
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              ← change city
            </button>{' '}
            · {mode.label}
            {import.meta.env.DEV && (
              <span style={{ color: '#f4b400' }}>
                {' '}
                · dev: ?reset · ?shuffle · ?polygons
              </span>
            )}
          </small>
          <div
            style={{
              marginTop: 4,
              fontSize: 12,
              display: 'flex',
              flexWrap: 'wrap',
              gap: '4px 12px',
            }}
          >
            <button
              onClick={() => setSearching(true)}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#7fb2ff',
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              🔎 is a place in the game?
            </button>
            <button
              onClick={() => {
                setReportPrefill('')
                setReporting(true)
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#7fb2ff',
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              🐛 report a bug
            </button>
            <button
              onClick={() => setViewingStats(true)}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#7fb2ff',
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              📊 your stats
            </button>
            {accountsEnabled() && (
              <button
                onClick={() => setBrowsingBoards(true)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#7fb2ff',
                  cursor: 'pointer',
                  padding: 0,
                  font: 'inherit',
                }}
              >
                🏆 leaderboards
              </button>
            )}
            {accountsEnabled() && (
              <button
                onClick={() => setAccountOpen(true)}
                title={account ? `Signed in as ${account.username}` : undefined}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#7fb2ff',
                  cursor: 'pointer',
                  padding: 0,
                  font: 'inherit',
                }}
              >
                👤 {accountLabel}
              </button>
            )}
          </div>
        </div>
        <button
          onClick={toggleMute}
          aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
          title={muted ? 'Unmute sounds' : 'Mute sounds'}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--fg)',
            fontSize: 20,
            cursor: 'pointer',
            lineHeight: 1,
          }}
        >
          {muted ? '🔇' : '🔊'}
        </button>
      </header>
      <Game
        // Remount when account sync replaced today's game, or on sign-out.
        key={gameEpoch}
        syncEpoch={syncEpoch}
        signedIn={account !== null}
        onOpenAccount={
          accountsEnabled() ? () => setAccountOpen(true) : undefined
        }
        cityId={mode.storageCityId}
        cityShort={city.short}
        dateKey={mode.dateKey}
        timeZone={city.timeZone}
        bounds={city.bounds}
        locations={today}
        official={mode.official}
      />
      <SiteFooter attribution={attribution} />
    </main>
  )
}

/** Above Leaflet's controls (z-index 1000), so the map never shows through
 *  the account dialog. */
const overlay: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 1100,
  overflowY: 'auto',
  background: 'var(--bg)',
}
