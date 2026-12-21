/**
 * Leaderboard — the day's top scores for one city.
 *
 * A signed-in player's row carries their display name; an anonymous one shows
 * the rank, streak and score only (the server never returns ids). We rank
 * them (ties share a rank), show a current streak of 2+ days as 🔥N next to
 * the rank, and highlight the viewer's own score. If the viewer placed
 * outside the shown top-N, their standing is shown as a separate line so they can
 * always see where they landed. A row whose per-round scores the server holds
 * is a toggle: tapping it opens what that player scored on each round (points
 * only — never where they guessed), one row at a time. Read-only and best-effort: a load failure shows a
 * friendly empty state, never an error that blocks the results screen.
 */

import { useEffect, useState } from 'react'
import { MAX_ROUND_SCORE } from '../lib/scoring'
import { ROUNDS_PER_DAY } from '../lib/daily'
import {
  fetchLeaderboard,
  buildLeaderboardRows,
  refreshStanding,
  ordinal,
  type LeaderboardRow,
  type Standing,
} from '../lib/leaderboard'
import { loadAccount } from '../lib/account'

export interface LeaderboardProps {
  cityId: string
  cityShort: string
  dateKey: string
  /** The viewer's BEST total today — the board is one-row-per-device (its
   *  best), so both the "you placed Xth" refresh and the caption must speak in
   *  the best score, not a lower replay's. */
  yourScore?: number
  /** The viewer's own totals today for row-flagging — with the best-of-device
   *  board this is at most [best]. Defaults to [yourScore]. */
  yourScores?: number[]
  /** The viewer's standing, for the "you placed Xth" line when off the shown list. */
  yourStanding?: Standing | null
  onClose: () => void
}

type LoadState =
  | { phase: 'loading' }
  | { phase: 'empty' }
  | {
      phase: 'ready'
      rows: LeaderboardRow[]
      total: number
      /** The viewer's standing, refreshed against this fresh read. */
      you: Standing | null
      /** The viewer's best total, for the off-list line. */
      yourScore?: number
    }

export function Leaderboard({
  cityId,
  cityShort,
  dateKey,
  yourScore,
  yourScores,
  yourStanding,
  onClose,
}: LeaderboardProps) {
  const [state, setState] = useState<LoadState>({ phase: 'loading' })
  /** The row whose round scores are open, if any (one at a time). */
  const [opened, setOpened] = useState<number | null>(null)
  const maxTotal = ROUNDS_PER_DAY * MAX_ROUND_SCORE

  useEffect(() => {
    let live = true
    fetchLeaderboard(cityId, dateKey, loadAccount()?.token).then((data) => {
      if (!live) return
      if (!data || data.scores.length === 0) {
        setState({ phase: 'empty' })
        return
      }
      const own = yourScores ?? (yourScore !== undefined ? [yourScore] : [])
      // The server said where we stand (it knows whose row is whose): use
      // exactly that — right among tied rows, and with no score passed in
      // (the standalone leaderboards screen).
      // …unless it says "no score from you" while this screen HOLDS one (the
      // submit is still in flight, or failed): then keep the local match below
      // rather than show a finisher no row at all.
      if (data.you || (data.you === null && yourScore === undefined)) {
        setState({
          phase: 'ready',
          rows: buildLeaderboardRows(
            data.scores,
            own,
            data.streaks,
            data.names,
            '',
            data.you?.index ?? null,
            data.rounds,
          ),
          total: data.total,
          you: data.you ? { rank: data.you.rank, total: data.total } : null,
          yourScore: data.you?.score,
        })
        return
      }
      // An older worker: fall back to matching our score (then name).
      // Refresh the viewer's standing against this fresh read so the off-list
      // "You placed Nth of Y" line matches the fresh header (not the frozen
      // submit-time snapshot).
      const you =
        yourStanding && yourScore !== undefined
          ? refreshStanding(yourStanding, data, yourScore)
          : (yourStanding ?? null)
      setState({
        phase: 'ready',
        rows: buildLeaderboardRows(
          data.scores,
          own,
          data.streaks,
          data.names,
          // Signed in: among tied scores, the row with our own name is ours.
          loadAccount()?.name,
          undefined,
          data.rounds,
        ),
        total: data.total,
        you,
        yourScore,
      })
    })
    return () => {
      live = false
    }
    // One fetch per open; inputs are stable for a given mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Did the viewer's own row appear in the shown list? If not (off the top-N),
  // we still show their standing below.
  const youShown = state.phase === 'ready' && state.rows.some((r) => r.you)

  return (
    <section style={{ padding: 16, maxWidth: 560, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
        }}
      >
        <h2 style={{ marginBottom: 4 }}>🏆 Leaderboard — {cityShort}</h2>
        <button
          onClick={onClose}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#7fb2ff',
            cursor: 'pointer',
            font: 'inherit',
          }}
        >
          ← back
        </button>
      </div>
      <p style={{ marginTop: 0, opacity: 0.7, fontSize: 14 }}>
        {dateKey}
        {state.phase === 'ready' && (
          <>
            {' · '}
            {state.total.toLocaleString('en-US')}{' '}
            {state.total === 1 ? 'player' : 'players'} today
          </>
        )}
      </p>

      {state.phase === 'loading' && <p style={{ opacity: 0.7 }}>Loading…</p>}

      {state.phase === 'empty' && (
        <p style={{ opacity: 0.7 }}>
          No scores yet today — be the first to finish!
        </p>
      )}

      {state.phase === 'ready' && (
        <>
          <ol style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
            {state.rows.map((r, i) => {
              const open = opened === i
              const summary = (
                <>
                  <span style={{ opacity: 0.85 }}>
                    {medal(r.rank)} {ordinal(r.rank)}
                    {/* A first day is not a streak yet: shown from 2 up. */}
                    {r.streak > 1 && (
                      <span
                        style={{ whiteSpace: 'nowrap' }}
                        title={`${r.streak}-day streak`}
                      >
                        {' '}
                        🔥{r.streak}
                      </span>
                    )}
                    {r.name && <span> · {r.name}</span>}
                    {r.you && <span style={{ color: '#7fb2ff' }}> · you</span>}
                  </span>
                  <span>
                    {r.score.toLocaleString('en-US')}{' '}
                    <span style={{ opacity: 0.5 }}>
                      / {maxTotal.toLocaleString('en-US')}
                    </span>
                    {r.rounds && (
                      <span aria-hidden style={{ opacity: 0.5 }}>
                        {' '}
                        {open ? '▾' : '▸'}
                      </span>
                    )}
                  </span>
                </>
              )
              return (
                <li
                  key={i}
                  style={{
                    borderRadius: 6,
                    marginBottom: 2,
                    background: r.you
                      ? 'rgba(127,178,255,0.18)'
                      : 'transparent',
                    fontWeight: r.you ? 700 : 400,
                  }}
                >
                  {r.rounds ? (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${ordinal(r.rank)}${r.streak > 1 ? `, ${r.streak}-day streak` : ''}${r.name ? `, ${r.name}` : ''}${r.you ? ', you' : ''}, ${r.score} points — ${open ? 'hide' : 'show'} round scores`}
                      aria-controls={open ? `round-scores-${i}` : undefined}
                      onClick={() => setOpened(open ? null : i)}
                      style={{ ...rowStyle, ...rowButtonStyle }}
                    >
                      {summary}
                    </button>
                  ) : (
                    <div style={rowStyle}>{summary}</div>
                  )}
                  {open && r.rounds && (
                    <div
                      id={`round-scores-${i}`}
                      data-testid="round-scores"
                      style={{
                        display: 'flex',
                        gap: 6,
                        padding: '2px 10px 8px',
                        fontWeight: 400,
                      }}
                    >
                      {r.rounds.map((pts, n) => (
                        <span
                          key={n}
                          title={`Round ${n + 1}: ${pts} points`}
                          style={{
                            flex: 1,
                            textAlign: 'center',
                            padding: '4px 0',
                            borderRadius: 6,
                            background: 'rgba(255,255,255,0.07)',
                          }}
                        >
                          <span
                            style={{
                              display: 'block',
                              fontSize: 11,
                              opacity: 0.6,
                            }}
                          >
                            {n + 1}
                          </span>{' '}
                          {pts}
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
          {state.total > state.rows.length && (
            <p style={{ opacity: 0.55, fontSize: 12, marginTop: 8 }}>
              Showing the top {state.rows.length} of{' '}
              {state.total.toLocaleString('en-US')}.
            </p>
          )}
          {!youShown && state.you && (
            <p style={{ marginTop: 8, fontWeight: 600, color: '#7fb2ff' }}>
              You placed {ordinal(state.you.rank)} of{' '}
              {state.you.total.toLocaleString('en-US')}
              {state.yourScore !== undefined &&
                ` · ${state.yourScore.toLocaleString('en-US')} pts`}
            </p>
          )}
        </>
      )}
    </section>
  )
}

const rowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  padding: '6px 10px',
}

/** A row that opens: a button that still reads as a plain row. */
const rowButtonStyle: React.CSSProperties = {
  width: '100%',
  background: 'transparent',
  border: 'none',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
}

/** A medal for the podium, a bullet otherwise. */
function medal(rank: number): string {
  if (rank === 1) return '🥇'
  if (rank === 2) return '🥈'
  if (rank === 3) return '🥉'
  return '•'
}
