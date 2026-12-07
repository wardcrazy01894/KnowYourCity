// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'

const { fetchLeaderboard } = vi.hoisted(() => ({
  fetchLeaderboard: vi.fn(async (city: string) => ({
    total: 1,
    scores: [city === 'midlothian' ? 411 : 480],
    streaks: [0],
    names: [city === 'midlothian' ? 'Midlo Al' : 'Spicy Al'],
  })),
}))
vi.mock('../lib/leaderboard', async (importActual) => ({
  ...(await importActual<typeof import('../lib/leaderboard')>()),
  fetchLeaderboard,
}))

import { LeaderboardBrowser } from './LeaderboardBrowser'
import { getDateKey } from '../lib/daily'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/**
 * The standalone board: today's leaderboard for any city, viewable without
 * having played — main cities first, bonus cities in their own group.
 */
it('shows today’s board for the starting city and for any other city picked', async () => {
  const now = new Date('2026-12-06T17:00:00Z')
  render(
    <LeaderboardBrowser initialCityId="seattle" now={now} onClose={() => {}} />,
  )
  await screen.findByText(/Spicy Al/)
  expect(fetchLeaderboard).toHaveBeenLastCalledWith(
    'seattle',
    getDateKey(now, 'America/Los_Angeles'),
    undefined,
  )

  const select = screen.getByLabelText('City') as HTMLSelectElement
  const bonus = select.querySelector('optgroup[label="Bonus cities"]')
  expect([...bonus!.querySelectorAll('option')].map((o) => o.value)).toContain(
    'midlothian',
  )

  fireEvent.change(select, { target: { value: 'midlothian' } })
  await screen.findByText(/Midlo Al/)
  expect(fetchLeaderboard).toHaveBeenLastCalledWith(
    'midlothian',
    getDateKey(now, 'America/New_York'),
    undefined,
  )
  expect(screen.queryByText(/Spicy Al/)).toBeNull()
})

it('uses each city’s own calendar day', async () => {
  // 03:30 UTC on the 7th: still the 6th in Seattle and in St. Pete.
  const now = new Date('2026-12-07T03:30:00Z')
  render(<LeaderboardBrowser now={now} onClose={() => {}} />)
  await screen.findByText(/Spicy Al/)
  expect(fetchLeaderboard).toHaveBeenLastCalledWith(
    'stpete',
    '2026-12-06',
    undefined,
  )
})

it('highlights the viewer’s own row from the server’s `you`, with no score passed in', async () => {
  fetchLeaderboard.mockResolvedValueOnce({
    total: 3,
    scores: [480, 480, 300],
    streaks: [0, 0, 0],
    names: ['', '', ''],
    you: { index: 1, rank: 1, score: 480 },
  } as never)
  render(<LeaderboardBrowser initialCityId="seattle" onClose={() => {}} />)
  await screen.findByText(/3 players today/)
  const rows = [...document.querySelectorAll('li')].map((li) => li.textContent)
  expect(rows[0]).not.toContain('you')
  expect(rows[1]).toContain('you')
})

it('says where the viewer placed when they are below the shown list', async () => {
  fetchLeaderboard.mockResolvedValueOnce({
    total: 250,
    scores: [500],
    streaks: [0],
    names: [''],
    you: { index: null, rank: 180, score: 140 },
  } as never)
  render(<LeaderboardBrowser initialCityId="seattle" onClose={() => {}} />)
  await screen.findByText(/You placed 180th of 250 · 140 pts/)
})
