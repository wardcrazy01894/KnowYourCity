// @vitest-environment jsdom
import { it, expect, afterEach, beforeEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import { Stats } from './Stats'
import { saveState, defaultState } from '../lib/storage'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const now = new Date('2026-12-06T17:00:00Z')

it('invites a first game when nothing has been played', () => {
  render(<Stats now={now} onClose={() => {}} />)
  expect(screen.getByText(/No finished games yet/)).toBeTruthy()
})

it('shows the summary and one card per played city, from this device', () => {
  saveState('seattle', {
    ...defaultState(),
    history: [
      { dateKey: '2026-12-05', totalScore: 500, results: [] },
      { dateKey: '2026-12-06', totalScore: 300, results: [] },
    ],
    streak: { current: 2, best: 7, lastPlayedDateKey: '2026-12-06' },
  })
  saveState('midlothian', {
    ...defaultState(),
    history: [{ dateKey: '2026-12-06', totalScore: 400, results: [] }],
    streak: { current: 1, best: 1, lastPlayedDateKey: '2026-12-06' },
  })
  render(<Stats now={now} onClose={() => {}} />)

  expect(screen.getByText(/on this device/)).toBeTruthy()
  const summary = screen.getByLabelText('All cities')
  expect(summary.textContent).toContain('3')
  expect(summary.textContent).toContain('400') // average of 500, 300, 400

  const headings = screen
    .getAllByRole('heading', { level: 3 })
    .map((h) => h.textContent)
  expect(headings).toEqual(['Seattle', 'Midlothian']) // most-played first

  const seattle = screen.getByLabelText('Seattle stats')
  expect(seattle.textContent).toContain('🔥 2')
  expect(seattle.textContent).toContain('7')
  // The recent-days strip: one cell per day, two of them played.
  const cells = seattle.querySelectorAll('[data-day]')
  expect(cells.length).toBe(30)
  expect(
    seattle.querySelectorAll('[data-day][data-played="true"]').length,
  ).toBe(2)
})
