// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { CityPicker } from './CityPicker'
import { BONUS_CITIES } from '../lib/cities'

/**
 * Structural test for the landing picker: the main cities are offered
 * directly, the bonus cities sit in their own collapsed "Bonus cities"
 * drop-down, and a bonus city is picked exactly like a main one.
 */

afterEach(cleanup)

const noop = () => {}
const renderPicker = (onPick: (id: string) => void = noop) =>
  render(<CityPicker onPick={onPick} onSearch={noop} onReport={noop} />)

describe('CityPicker', () => {
  it('keeps bonus cities out of the main list, in a closed drop-down', () => {
    renderPicker()
    const dropdown = screen.getByText(/Bonus cities/).closest('details')
    expect(dropdown).toBeTruthy()
    expect(dropdown!.open).toBe(false)

    const midlothian = screen.getByRole('button', { name: /Midlothian/ })
    expect(dropdown!.contains(midlothian)).toBe(true)

    const stpete = screen.getByRole('button', { name: /St\. Pete/ })
    expect(dropdown!.contains(stpete)).toBe(false)
    expect(dropdown!.querySelectorAll('button').length).toBe(
      BONUS_CITIES.length,
    )
  })

  it('picks a bonus city like any other', () => {
    const onPick = vi.fn()
    renderPicker(onPick)
    fireEvent.click(screen.getByRole('button', { name: /Midlothian/ }))
    expect(onPick).toHaveBeenCalledWith('midlothian')
    fireEvent.click(screen.getByRole('button', { name: /Seattle/ }))
    expect(onPick).toHaveBeenCalledWith('seattle')
  })

  it('offers the leaderboards only when the leaderboard is on', () => {
    renderPicker()
    expect(screen.queryByRole('button', { name: /Leaderboards/ })).toBeNull()
    cleanup()
    const onLeaderboards = vi.fn()
    render(
      <CityPicker
        onPick={noop}
        onSearch={noop}
        onReport={noop}
        onLeaderboards={onLeaderboards}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Leaderboards/ }))
    expect(onLeaderboards).toHaveBeenCalled()
  })
})
