// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'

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

it('shows a signed-in player’s display name, and flags the viewer’s own row among ties by name', async () => {
  fetchLeaderboard.mockResolvedValueOnce({
    total: 3,
    scores: [480, 480, 300],
    streaks: [0, 0, 0],
    names: ['Stranger', 'Spicy Al', ''],
  } as never)
  localStorage.setItem(
    'kyc:account',
    JSON.stringify({ token: 'f'.repeat(48), username: 'al', name: 'Spicy Al' }),
  )
  try {
    render(
      <Leaderboard
        cityId="stpete"
        cityShort="St. Pete"
        dateKey="2026-07-08"
        yourScore={480}
        onClose={() => {}}
      />,
    )
    await screen.findByText(/3 players today/)
    const rows = [...document.querySelectorAll('li')].map(
      (li) => li.textContent,
    )
    expect(rows[0]).toContain('· Stranger')
    expect(rows[0]).not.toContain('· you')
    expect(rows[1]).toContain('· Spicy Al · you')
    // An anonymous row stays nameless.
    expect(rows[2]).toMatch(/3rd\s*300/)
  } finally {
    localStorage.clear()
  }
})

it('keeps the local match when the server has no score for a viewer who holds one (submit in flight)', async () => {
  fetchLeaderboard.mockResolvedValueOnce({
    total: 2,
    scores: [480, 300],
    streaks: [0, 0],
    names: ['', ''],
    you: null,
  } as never)
  render(
    <Leaderboard
      cityId="stpete"
      cityShort="St. Pete"
      dateKey="2026-07-08"
      yourScore={300}
      onClose={() => {}}
    />,
  )
  await screen.findByText(/2 players today/)
  const rows = [...document.querySelectorAll('li')].map((li) => li.textContent)
  expect(rows[1]).toContain('you')
})

it('a row with round scores opens to show them — one row at a time — and a row without stays plain', async () => {
  fetchLeaderboard.mockResolvedValueOnce({
    total: 3,
    scores: [400, 300, 200],
    streaks: [0, 0, 0],
    names: ['Al', '', ''],
    rounds: [[100, 100, 100, 60, 40], [80, 70, 60, 50, 40], null],
  } as never)
  render(
    <Leaderboard
      cityId="stpete"
      cityShort="St. Pete"
      dateKey="2026-07-08"
      onClose={() => {}}
    />,
  )
  await screen.findByText(/3 players today/)
  const toggles = screen.getAllByRole('button', { name: /round scores/i })
  // The row with no stored rounds gets no toggle.
  expect(toggles).toHaveLength(2)
  expect(toggles[0].getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByTestId('round-scores')).toBeNull()

  fireEvent.click(toggles[0])
  expect(toggles[0].getAttribute('aria-expanded')).toBe('true')
  // The label still says whose row it is, and points at the opened panel.
  expect(toggles[0].getAttribute('aria-label')).toContain('1st, Al, 400')
  expect(toggles[0].getAttribute('aria-controls')).toBe(
    screen.getByTestId('round-scores').id,
  )
  expect(screen.getByTestId('round-scores').textContent).toMatch(
    /1\s*100.*2\s*100.*3\s*100.*4\s*60.*5\s*40/,
  )

  // Opening another row closes the first.
  fireEvent.click(toggles[1])
  expect(screen.getAllByTestId('round-scores')).toHaveLength(1)
  expect(screen.getByTestId('round-scores').textContent).toMatch(/1\s*80/)

  // Clicking the open row closes it.
  fireEvent.click(toggles[1])
  expect(screen.queryByTestId('round-scores')).toBeNull()
})
