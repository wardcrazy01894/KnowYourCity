// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import {
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react'

// The map is Leaflet (covered by MapGuess.render.test); here a button stands
// in for "the player tapped the map", so the game can be played in jsdom.
vi.mock('./components/MapGuess', () => ({
  MapGuess: ({
    onGuessChange,
  }: {
    onGuessChange: (g: { lat: number; lng: number }) => void
  }) => (
    <button onClick={() => onGuessChange({ lat: 27.77, lng: -82.64 })}>
      drop a pin
    </button>
  ),
}))

import { App } from './App'
import type { Location, LocationsFile } from './types'
import { getDateKey, selectDailyLocations } from './lib/daily'
import { DAILY_OVERRIDES } from './data/dailyOverrides'
import { CITY_KEY } from './lib/cities'
import { lineupHash } from './lib/progress'
import { loadState, saveState, defaultState } from './lib/storage'
import { loadAccount, saveAccount } from './lib/account'

/**
 * Accounts in the app shell: the entry points (header and city picker), and
 * the cross-device story — sign in on a second device and today's daily,
 * finished on the first, is already done here with its score, and each city's
 * streak is the account's.
 */

const place = (
  id: string,
  category: Location['category'],
  difficulty: Location['difficulty'],
  n: number,
): Location =>
  ({
    id,
    name: id,
    lat: 27.76 + n * 0.005,
    lng: -82.64,
    category,
    difficulty,
    source: 'manual',
    attribution: 't',
  }) as Location

const FILE: LocationsFile = {
  version: 1,
  city: 'stpete',
  attribution: 'Locations © test',
  locations: [
    place('pier', 'landmark', 'easy', 0),
    place('dali', 'museum', 'easy', 1),
    place('gardens', 'park', 'easy', 2),
    place('bodega', 'restaurant', 'medium', 3),
    place('brewery', 'bar', 'medium', 4),
    place('cafe', 'cafe', 'medium', 5),
    place('plaza', 'plaza', 'hard', 6),
    place('venue', 'venue', 'hard', 7),
  ],
}

const ENDPOINT = 'https://lb.example'
const TOKEN = 'f'.repeat(48)
const AL = { token: TOKEN, username: 'spicy_al', name: 'Spicy Al' }
const TODAY = getDateKey(new Date(), 'America/New_York')
const PICKS = selectDailyLocations(
  FILE.locations,
  `stpete:${TODAY}`,
  undefined,
  DAILY_OVERRIDES,
)
const LINEUP = lineupHash(PICKS)
const claim = (current: number, best = current, city = 'stpete') => ({
  city,
  current,
  best,
  last: TODAY,
})

/** What the worker answers on /me; each test sets it. */
let me: { status: number; body: object }
let posts: { url: string; body: Record<string, unknown> }[]

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(CITY_KEY, 'stpete')
  vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', ENDPOINT)
  posts = []
  me = {
    status: 200,
    body: { ok: true, username: 'spicy_al', name: 'Spicy Al', streaks: [] },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      if (!u.startsWith(ENDPOINT))
        return { ok: true, status: 200, json: async () => FILE }
      if (init?.method === 'POST')
        posts.push({ url: u, body: JSON.parse(String(init.body)) })
      if (u.endsWith('/me'))
        return {
          ok: me.status === 200,
          status: me.status,
          json: async () => me.body,
        }
      // Score submit / board read.
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, rank: 1, total: 1, scores: [] }),
        text: async () => '',
      }
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('App — account entry point', () => {
  it('offers sign-in from the header and opens the account dialog', async () => {
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    fireEvent.click(
      screen.getByRole('button', { name: /sign in \/ create account/ }),
    )
    expect(screen.getByRole('dialog', { name: 'Your account' })).toBeTruthy()
    // The game underneath stays mounted (an overlay, not a route).
    expect(screen.getByText(/Round 1 of 5/)).toBeTruthy()
  })

  it('offers it on the city picker too', async () => {
    localStorage.removeItem(CITY_KEY)
    render(<App />)
    fireEvent.click(
      screen.getByRole('button', { name: /sign in \/ create account/ }),
    )
    expect(screen.getByRole('dialog', { name: 'Your account' })).toBeTruthy()
  })

  it('has no account UI when there is no leaderboard worker', async () => {
    vi.stubEnv('VITE_LEADERBOARD_ENDPOINT', '')
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    expect(screen.queryByRole('button', { name: /sign in/i })).toBeNull()
  })

  it('shows the display name when signed in', async () => {
    saveAccount(AL)
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    expect(screen.getByRole('button', { name: /👤 Spicy Al/ })).toBeTruthy()
  })

  it('keeps the studio credit as the last line of the footer', async () => {
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    const footer = document.querySelector('footer')!
    expect(footer.lastElementChild?.textContent).toBe(
      'A Spicy Al Software Solution',
    )
  })
})

describe('App — cross-device sync', () => {
  it('a daily finished on another device is already done here, with its score and the account streak', async () => {
    saveAccount(AL)
    me.body = {
      ...me.body,
      streaks: [claim(12), claim(3, 3, 'seattle')],
      days: [
        {
          city: 'stpete',
          date: TODAY,
          lineup: LINEUP,
          score: 400,
          rounds: [100, 90, 80, 70, 60].map((pts, i) => [
            PICKS[i].lat + 0.001,
            PICKS[i].lng,
            pts,
          ]),
        },
      ],
    }
    render(<App />)
    expect(await screen.findByText(/Done for today!/)).toBeTruthy()
    expect(screen.getByText('400')).toBeTruthy()
    expect(screen.getByText(/Streak 12 \(best 12\)/)).toBeTruthy()
    // And it is saved, so a reload (even offline) still shows it.
    const saved = loadState('stpete')
    expect(saved.current?.phase).toBe('finished')
    expect(saved.streak).toEqual({
      current: 12,
      best: 12,
      lastPlayedDateKey: TODAY,
    })
    // The other city's streak came over too.
    expect(loadState('seattle').streak.current).toBe(3)
    // The token went in a POST body, never a URL.
    const call = posts.find((p) => p.url.endsWith('/me'))!
    expect(call.body.token).toBe(TOKEN)
  })

  it('vouches for this device’s own streaks, every city, so the account can inherit them', async () => {
    saveAccount(AL)
    saveState('stpete', {
      ...defaultState(),
      streak: { current: 7, best: 9, lastPlayedDateKey: TODAY },
    })
    saveState('chicago', {
      ...defaultState(),
      streak: { current: 2, best: 2, lastPlayedDateKey: TODAY },
    })
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    await waitFor(() =>
      expect(posts.find((p) => p.url.endsWith('/me'))?.body.streaks).toEqual(
        expect.arrayContaining([claim(7, 9), claim(2, 2, 'chicago')]),
      ),
    )
  })

  it('leaves a game alone when the account has nothing new', async () => {
    saveAccount(AL)
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    await waitFor(() =>
      expect(posts.some((p) => p.url.endsWith('/me'))).toBe(true),
    )
    expect(screen.getByText(/Round 1 of 5/)).toBeTruthy()
  })

  it('syncs streaks from the city picker, before any city is chosen', async () => {
    localStorage.removeItem(CITY_KEY)
    saveAccount(AL)
    me.body = { ...me.body, streaks: [claim(12)] }
    render(<App />)
    await waitFor(() => expect(loadState('stpete').streak.current).toBe(12))
  })

  it('signs the device out when the server no longer knows the session', async () => {
    saveAccount(AL)
    me = { status: 401, body: { error: 'signed out' } }
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    expect(
      await screen.findByRole('button', { name: /sign in \/ create account/ }),
    ).toBeTruthy()
    expect(loadAccount()).toBeNull()
  })

  it('does not sync a ?shuffle session', async () => {
    saveAccount(AL)
    window.history.replaceState(null, '', '/?shuffle')
    try {
      render(<App />)
      await screen.findByText(/Round 1 of 5/)
      await new Promise((r) => setTimeout(r, 20))
      expect(posts.some((p) => p.url.endsWith('/me'))).toBe(false)
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })
})

describe('App — whose save', () => {
  it('stamps the save with the account, and playing on keeps the stamp', async () => {
    saveAccount(AL)
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    await waitFor(() => expect(loadState('stpete').owner).toBe('spicy_al'))
    // Any game transition rewrites the save; the stamp must survive it.
    fireEvent.click(screen.getByRole('button', { name: 'drop a pin' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit guess' }))
    expect(loadState('stpete').current?.results).toHaveLength(1)
    expect(loadState('stpete').owner).toBe('spicy_al')
  })
})

describe('App — signing out', () => {
  const signOut = async (label = 'Sign out') => {
    if (!screen.queryByRole('dialog'))
      fireEvent.click(screen.getByRole('button', { name: /👤 Spicy Al/ }))
    fireEvent.click(await screen.findByRole('button', { name: label }))
  }
  const withStreaks = () => {
    for (const city of ['stpete', 'seattle'])
      saveState(city, {
        ...defaultState(),
        streak: { current: 12, best: 12, lastPlayedDateKey: TODAY },
      })
  }

  it('saves progress to the account, then returns the device to a fresh anonymous player in every city', async () => {
    saveAccount(AL)
    withStreaks()
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    await waitFor(() => expect(posts.length).toBeGreaterThan(0))
    posts.length = 0
    await signOut()
    await waitFor(() => expect(loadAccount()).toBeNull())
    expect(loadState('stpete').streak.current).toBe(0)
    expect(loadState('seattle').streak.current).toBe(0)
    // The last word to the server before /logout is the device's streaks.
    const routes = posts.map((p) => p.url.split('/').pop())
    expect(routes.indexOf('me')).toBeGreaterThanOrEqual(0)
    expect(routes.indexOf('me')).toBeLessThan(routes.indexOf('logout'))
    expect(posts.find((p) => p.url.endsWith('/me'))?.body.streaks).toEqual(
      expect.arrayContaining([claim(12), claim(12, 12, 'seattle')]),
    )
  })

  it('does not wipe unsaved progress when the server cannot be reached — unless asked twice', async () => {
    saveAccount(AL)
    withStreaks()
    me = { status: 503, body: { error: 'accounts unavailable' } }
    render(<App />)
    await screen.findByText(/Round 1 of 5/)
    await signOut()
    expect((await screen.findByRole('alert')).textContent).toMatch(
      /hasn’t been saved/,
    )
    expect(loadAccount()).not.toBeNull()
    expect(loadState('stpete').streak.current).toBe(12)
    await signOut('Sign out anyway')
    await waitFor(() => expect(loadAccount()).toBeNull())
    expect(loadState('stpete').streak.current).toBe(0)
    expect(loadState('seattle').streak.current).toBe(0)
  })
})
