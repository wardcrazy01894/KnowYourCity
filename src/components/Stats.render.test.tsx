// @vitest-environment jsdom
import { it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'

const { fetchHistory } = vi.hoisted(() => ({ fetchHistory: vi.fn() }))
vi.mock('../lib/account', async (importActual) => ({
  ...(await importActual<typeof import('../lib/account')>()),
  fetchHistory,
}))

import { Stats } from './Stats'
import { saveState, defaultState } from '../lib/storage'
import { WAIT_MS } from '../test/setup'

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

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

  expect(screen.getByText(/finished on this device/)).toBeTruthy()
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

const signIn = () =>
  localStorage.setItem(
    'kyc:account',
    JSON.stringify({ token: 'f'.repeat(48), username: 'al', name: 'Spicy Al' }),
  )

it('signed out, never asks the server', () => {
  render(<Stats now={now} onClose={() => {}} />)
  expect(fetchHistory).not.toHaveBeenCalled()
  expect(screen.getByText(/Sign in to include/)).toBeTruthy()
})

it('signed in, adds the account’s days from other devices', async () => {
  signIn()
  saveState('seattle', {
    ...defaultState(),
    history: [{ dateKey: '2026-12-06', totalScore: 300, results: [] }],
    streak: { current: 1, best: 1, lastPlayedDateKey: '2026-12-06' },
  })
  fetchHistory.mockResolvedValue({
    ok: true,
    username: 'al',
    name: 'Spicy Al',
    days: [
      { city: 'seattle', date: '2026-12-06', score: 300 }, // this device's day
      { city: 'seattle', date: '2026-12-05', score: 500 }, // another device
      { city: 'chicago', date: '2026-12-05', score: 200 }, // a city never played here
    ],
  })
  render(<Stats now={now} onClose={() => {}} />)

  await screen.findByText(/your whole history, from every device/)
  expect(fetchHistory).toHaveBeenCalledWith('f'.repeat(48))
  const headings = screen
    .getAllByRole('heading', { level: 3 })
    .map((h) => h.textContent)
  expect(headings).toEqual(['Seattle', 'Chicago'])
  const seattle = screen.getByLabelText('Seattle stats')
  expect(
    seattle.querySelectorAll('[data-day][data-played="true"]').length,
  ).toBe(2)
  expect(screen.getByLabelText('All cities').textContent).toContain('3')
})

it('signed in but offline, keeps the device’s numbers and says so', async () => {
  signIn()
  saveState('seattle', {
    ...defaultState(),
    history: [{ dateKey: '2026-12-06', totalScore: 300, results: [] }],
    streak: { current: 1, best: 1, lastPlayedDateKey: '2026-12-06' },
  })
  fetchHistory.mockResolvedValue({ ok: false, error: 'network error' })
  render(<Stats now={now} onClose={() => {}} />)
  await screen.findByText(/Couldn’t reach the server/)
  expect(screen.getByLabelText('Seattle stats')).toBeTruthy()
})

it('leaves out days this device recorded for a DIFFERENT account', async () => {
  signIn() // signed in as "al"
  saveState('seattle', {
    ...defaultState(),
    owner: 'someone_else',
    history: [{ dateKey: '2026-12-06', totalScore: 500, results: [] }],
    streak: { current: 9, best: 9, lastPlayedDateKey: '2026-12-06' },
  })
  // Never synced to anyone: signing in adopts these, so they count.
  saveState('chicago', {
    ...defaultState(),
    history: [{ dateKey: '2026-12-06', totalScore: 200, results: [] }],
    streak: { current: 1, best: 1, lastPlayedDateKey: '2026-12-06' },
  })
  fetchHistory.mockResolvedValue({
    ok: true,
    username: 'al',
    name: 'Spicy Al',
    days: [],
  })
  render(<Stats now={now} onClose={() => {}} />)
  await screen.findByText(/your whole history, from every device/)
  const headings = screen
    .getAllByRole('heading', { level: 3 })
    .map((h) => h.textContent)
  expect(headings).toEqual(['Chicago'])
  expect(screen.queryByLabelText('Seattle stats')).toBeNull()
})

it('says the sign-in ended when the server refuses the session', async () => {
  signIn()
  fetchHistory.mockResolvedValue({
    ok: false,
    error: 'unauthorized',
    status: 401,
  })
  render(<Stats now={now} onClose={() => {}} />)
  await screen.findByText(/Your sign-in has ended on this device/)
})

it('uploads the days only this device remembers — and never another account’s', async () => {
  signIn() // "al"
  saveState('seattle', {
    ...defaultState(),
    owner: 'al',
    history: [
      { dateKey: '2026-07-04', totalScore: 440, results: [] }, // server lacks it
      { dateKey: '2026-12-06', totalScore: 300, results: [] }, // server has it
    ],
    streak: { current: 1, best: 3, lastPlayedDateKey: '2026-12-06' },
  })
  saveState('chicago', {
    ...defaultState(),
    owner: 'someone_else',
    history: [{ dateKey: '2026-07-04', totalScore: 500, results: [] }],
    streak: { current: 0, best: 1, lastPlayedDateKey: '2026-07-04' },
  })
  const serverHas = [{ city: 'seattle', date: '2026-12-06', score: 300 }]
  fetchHistory
    .mockResolvedValueOnce({
      ok: true,
      username: 'al',
      name: 'Al',
      days: serverHas,
    })
    .mockResolvedValueOnce({
      ok: true,
      username: 'al',
      name: 'Al',
      days: [...serverHas, { city: 'seattle', date: '2026-07-04', score: 440 }],
    })
  render(<Stats now={now} onClose={() => {}} />)
  await screen.findByText(/your whole history, from every device/)
  await vi.waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2), {
    timeout: WAIT_MS,
  })
  expect(fetchHistory.mock.calls[0]).toEqual(['f'.repeat(48)])
  expect(fetchHistory.mock.calls[1]).toEqual([
    'f'.repeat(48),
    [['seattle', '2026-07-04', 440]],
  ])
})

it('asks once and uploads nothing when the server already has every day', async () => {
  signIn()
  saveState('seattle', {
    ...defaultState(),
    history: [{ dateKey: '2026-12-06', totalScore: 300, results: [] }],
    streak: { current: 1, best: 1, lastPlayedDateKey: '2026-12-06' },
  })
  fetchHistory.mockResolvedValue({
    ok: true,
    username: 'al',
    name: 'Al',
    days: [{ city: 'seattle', date: '2026-12-06', score: 300 }],
  })
  render(<Stats now={now} onClose={() => {}} />)
  await screen.findByText(/your whole history, from every device/)
  await new Promise((r) => setTimeout(r, 20))
  expect(fetchHistory).toHaveBeenCalledTimes(1)
})
