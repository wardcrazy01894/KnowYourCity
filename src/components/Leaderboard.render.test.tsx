// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'

const { fetchLeaderboard } = vi.hoisted(() => ({
  fetchLeaderboard: vi.fn(async () => ({
    total: 3,
    scores: [480, 420, 300],
    streaks: [12, 2, 1],
  })),
}))
vi.mock('../lib/leaderboard', async (importActual) => ({
  ...(await importActual<typeof import('../lib/leaderboard')>()),
  fetchLeaderboard,
}))

import { Leaderboard } from './Leaderboard'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('shows a streak of 2 or more on its row, and none below that', async () => {
  render(
    <Leaderboard
      cityId="stpete"
      cityShort="St. Pete"
      dateKey="2026-07-08"
      onClose={() => {}}
    />,
  )
  await screen.findByText(/3 players today/)
  const rows = [...document.querySelectorAll('li')].map((li) => li.textContent)
  expect(rows[0]).toContain('1st 🔥12')
  expect(rows[1]).toContain('2nd 🔥2')
  // A first day is not a streak yet.
  expect(rows[2]).not.toContain('🔥')
})
