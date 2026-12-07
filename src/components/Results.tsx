/**
 * Results — end-of-day summary + Wordle-style shareable string.
 *
 * Shows total score (x / 500), a per-round breakdown (distance + score),
 * current/best streak, and a "Copy result" button — plus the big
 * "Learn about today's locations" entry point to the DayRecap (all guesses on
 * one map + a blurb per place).
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { RoundResult } from '../types'
import { MAX_ROUND_SCORE, formatDistance, scoreEmoji } from '../lib/scoring'
import { buildShareString } from '../lib/share'
import { ROUNDS_PER_DAY, getDateKey } from '../lib/daily'
import { log } from '../lib/log'
import { shouldCelebrate, countGreens } from '../lib/celebrate'
import { isCelebrateTest } from '../lib/devmode'
import { fireConfetti } from '../lib/confetti'
import { playCheer } from '../lib/sound'
import { loadState } from '../lib/storage'
import {
  submitDailyScore,
  fetchLeaderboard,
  refreshStanding,
  formatStanding,
  readStanding,
  mergeStreak,
  type Standing,
} from '../lib/leaderboard'
import { accountsEnabled, loadAccount } from '../lib/account'
import { roundsOf, submitClaim } from '../lib/sync'
import { Leaderboard } from './Leaderboard'
import { DayRecap } from './DayRecap'

/** Whether the leaderboard endpoint is configured at build time. */
const LEADERBOARD_ENABLED = Boolean(import.meta.env.VITE_LEADERBOARD_ENDPOINT)

export interface ResultsProps {
  /** City id — namespaces the leaderboard submission/cache. */
  cityId: string
  /** City label for the share card, e.g. "Seattle". */
  cityShort: string
  dateKey: string
  /** City IANA timezone — detects the day rolling over under an open tab. */
  timeZone: string
  /** City play bounds — the recap map's widest view. */
  bounds: [[number, number], [number, number]]
  results: RoundResult[]
  totalScore: number
  /** Hash of the lineup just played (progress.ts:lineupHash) — keys the
   *  leaderboard submission/cache so a changed-set replay adds its own row. */
  lineup: string
  streak: { current: number; best: number }
  /** True only for the official daily challenge — gates leaderboard submission. */
  official: boolean
  /** True when signed in to an account (lib/account.ts). */
  signedIn?: boolean
  /** Opens the account dialog. When given and signed out, the streak line
   *  offers to keep the streak across devices. */
  onOpenAccount?: () => void
}

// Re-exported for existing callers; the pure pieces live in lib/scoring and
// lib/share so tests (Node env) and the recap screen can use them without
// importing this Leaflet-bearing component tree.
export { scoreEmoji, buildShareString }

/**
 * The game's own absolute URL, for the share text. Uses the current origin +
 * Vite `base`, so it's correct on the custom domain (`knowyourcity.gg`) and on a
 * future custom domain without hardcoding.
 */
function shareSiteUrl(): string {
  return window.location.origin + import.meta.env.BASE_URL
}

export function Results({
  cityId,
  cityShort,
  dateKey,
  timeZone,
  bounds,
  results,
  totalScore,
  lineup,
  streak,
  official,
  signedIn = false,
  onOpenAccount,
}: ResultsProps) {
  const [copied, setCopied] = useState(false)
  const [showRecap, setShowRecap] = useState(false)
  // Leaderboard standing: seed from any cached value (instant on reload), then
  // submit once on mount. Stays null when the leaderboard is off/unavailable, in
  // which case nothing renders — the feature never blocks the results screen.
  const [standing, setStanding] = useState<Standing | null>(() =>
    official ? readStanding(cityId, dateKey, lineup) : null,
  )
  // The viewer's BEST total for the day. The board shows one row per device
  // (its best score — see topScores in worker/leaderboard-lib.mjs), so even a
  // changed-set replayer has exactly one row to highlight; passing a lower
  // replay score too would mis-flag another player's tied row as "you". Read
  // once from history, which already holds this completion's record by now.
  const [yourScores] = useState<number[]>(() => {
    if (!official) return []
    const totals = loadState(cityId)
      .history.filter((h) => h.dateKey === dateKey)
      .map((h) => h.totalScore)
    return totals.length ? [Math.max(...totals)] : []
  })
  const [showBoard, setShowBoard] = useState(false)
  // Day rollover under an open tab — OFFICIAL sessions only: App freezes the
  // official mode across midnight (resolveSessionMode), so advancing is THIS
  // click; the reload re-resolves the mode fresh (and picks up any pending
  // deploy with it). Non-official modes (?date=/?shuffle) keep their fixed or
  // per-load seed across a reload, so the button would be a lie there.
  const [rolled, setRolled] = useState(false)
  useEffect(() => {
    if (!official) return
    const check = () => setRolled(getDateKey(new Date(), timeZone) !== dateKey)
    check()
    const t = setInterval(check, 30_000)
    return () => clearInterval(t)
    // official/dateKey/timeZone are fixed for this mounted results screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Anonymous: prefer the server-computed streak when the submission returns
  // one; otherwise fall back to the local streak. Signed in: the local streak
  // is the account's (lib/sync.ts keeps it merged with the server's), and a
  // standing cached from before signing in may still carry the anonymous
  // device's older count — so show the larger of the two.
  const shownStreak = signedIn
    ? mergeStreak(streak, standing?.streak)
    : (standing?.streak ?? streak)
  // Every standing computation must speak in the viewer's BEST score of the
  // day — the board is one-row-per-device (its best), so feeding a lower
  // replay's score to refreshStanding would count the viewer's own better row
  // as a competitor ("2nd of 2" while their row shows rank 1).
  const bestScore = yourScores[0] ?? totalScore

  useEffect(() => {
    let live = true
    async function run() {
      const s = await submitDailyScore({
        cityId,
        dateKey,
        score: totalScore,
        lineup,
        official,
        // Signed in → the score is the account's; the rounds let its other
        // devices show this finished day (lib/sync.ts).
        token: loadAccount()?.token,
        rounds: roundsOf(results),
        // The local streak rides along so the server's count (the one the
        // board shows) can never fall behind it after a failed submit.
        streak: official
          ? submitClaim(loadState(cityId), loadAccount()?.username)
          : undefined,
      })
      if (!live || !s) return
      setStanding(s)
      // Submit caches its standing write-once (no re-POST on reload), so the
      // rank/total would otherwise freeze at finish time. Refresh them against a
      // fresh read so "Nth of Y · top Z%" stays current as more players finish.
      const fresh = await fetchLeaderboard(
        cityId,
        dateKey,
        loadAccount()?.token,
      )
      if (live && fresh) setStanding(refreshStanding(s, fresh, bestScore))
    }
    // Best-effort: any failure leaves the cached standing in place — the
    // leaderboard never blocks or breaks the results screen.
    run().catch(() => {})
    return () => {
      live = false
    }
    // Submit once for this finished day; inputs are stable for a given render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Celebrate a strong finish (4+ greens or a total over 400): confetti + a crowd
  // cheer, once when the results screen first mounts. Confetti is visual so it
  // ignores the mute toggle; the cheer is gated by mute inside playCheer(). The
  // ref guard makes it fire exactly once even under StrictMode's dev double-mount
  // (so it also can't be re-forced by `?celebrate` mid-lifetime — fine for a
  // preview flag). cancelConfetti stops the shower when the leaderboard opens.
  const celebratedRef = useRef(false)
  const cancelConfettiRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (celebratedRef.current) return
    // `?celebrate` forces it on for previewing/tuning (see lib/devmode.ts).
    const forced = isCelebrateTest(window.location.search)
    if (!forced && !shouldCelebrate(results, totalScore)) return
    celebratedRef.current = true
    log.info('Results', 'celebrating strong finish', {
      greens: countGreens(results),
      totalScore,
    })
    cancelConfettiRef.current = fireConfetti()
    playCheer()
    // Fire once on mount; results/totalScore are fixed for this finished day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Open the leaderboard, first stopping any still-raining confetti shower. */
  function openBoard() {
    cancelConfettiRef.current?.()
    setShowBoard(true)
  }

  /** Open the day recap (map of every guess + blurbs), stopping confetti too. */
  function openRecap() {
    cancelConfettiRef.current?.()
    log.info('Results', 'opened day recap')
    setShowRecap(true)
  }

  const maxTotal = ROUNDS_PER_DAY * MAX_ROUND_SCORE
  // Compute once so the copied text and the preview below can never diverge.
  const shareText = buildShareString(
    cityShort,
    dateKey,
    results,
    totalScore,
    shareSiteUrl(),
  )

  async function copy() {
    try {
      await navigator.clipboard.writeText(shareText)
      log.info('Results', 'copied share string')
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (e) {
      // Clipboard blocked — no-op; the text is visible below anyway.
      log.warn('Results', 'clipboard copy failed', { error: String(e) })
    }
  }

  if (showRecap) {
    return (
      <DayRecap
        cityId={cityId}
        cityShort={cityShort}
        dateKey={dateKey}
        bounds={bounds}
        results={results}
        onClose={() => setShowRecap(false)}
      />
    )
  }

  if (showBoard) {
    return (
      <Leaderboard
        cityId={cityId}
        cityShort={cityShort}
        dateKey={dateKey}
        yourScore={official ? bestScore : undefined}
        yourScores={yourScores}
        yourStanding={standing}
        onClose={() => setShowBoard(false)}
      />
    )
  }

  return (
    <section style={{ padding: 16, maxWidth: 560, margin: '0 auto' }}>
      <h2 style={{ marginBottom: 4 }}>
        {rolled ? `Done for ${dateKey}!` : 'Done for today!'}
      </h2>
      {rolled && (
        <button
          onClick={() => window.location.reload()}
          style={{
            padding: '10px 16px',
            fontSize: 16,
            fontWeight: 700,
            borderRadius: 8,
            border: 'none',
            background: '#2ecc71',
            color: '#0f1720',
            cursor: 'pointer',
            marginBottom: 8,
          }}
        >
          ▶ Play today’s puzzle
        </button>
      )}
      <p style={{ fontSize: 28, fontWeight: 700, margin: '4px 0' }}>
        {totalScore.toLocaleString('en-US')}{' '}
        <span style={{ fontSize: 16, opacity: 0.6 }}>
          / {maxTotal.toLocaleString('en-US')}
        </span>
      </p>
      <p style={{ opacity: 0.8, marginTop: 0 }}>
        🔥 Streak {shownStreak.current} (best {shownStreak.best})
        {official && !signedIn && onOpenAccount && accountsEnabled() && (
          <>
            {' · '}
            <button type="button" onClick={onOpenAccount} style={streakLink}>
              keep it on all your devices
            </button>
          </>
        )}
      </p>
      {standing && (
        <p
          style={{
            marginTop: 0,
            fontWeight: 600,
            color: '#7fb2ff',
          }}
        >
          🏆 {formatStanding(standing)}
        </p>
      )}

      {/* Deliberately LARGE and above the breakdown: regulars who've seen the
          results screen a hundred times should still notice it (owner ask). */}
      <button onClick={openRecap} style={recapButton}>
        <span style={{ fontSize: 18, fontWeight: 700 }}>
          📍 Learn about today’s locations
        </span>
        <span style={{ fontSize: 13, opacity: 0.8, fontWeight: 500 }}>
          See every guess on one map + the story behind each spot
        </span>
      </button>

      <ol style={{ paddingLeft: 20, lineHeight: 1.6 }}>
        {results.map((r) => (
          <li key={r.location.id}>
            {scoreEmoji(r.score, dateKey)} <strong>{r.location.name}</strong> —{' '}
            {formatDistance(r.distanceMeters)} ·{' '}
            {r.score.toLocaleString('en-US')} pts
          </li>
        ))}
      </ol>

      <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          onClick={copy}
          style={{
            padding: '10px 16px',
            fontSize: 16,
            fontWeight: 600,
            borderRadius: 8,
            border: 'none',
            background: '#f4b400',
            color: '#0f1720',
            cursor: 'pointer',
          }}
        >
          {copied ? 'Copied!' : 'Copy result'}
        </button>
        {LEADERBOARD_ENABLED && (
          <button
            onClick={openBoard}
            style={{
              padding: '10px 16px',
              fontSize: 16,
              fontWeight: 600,
              borderRadius: 8,
              border: '1px solid #7fb2ff',
              background: 'transparent',
              color: '#7fb2ff',
              cursor: 'pointer',
            }}
          >
            🏆 View leaderboard
          </button>
        )}
      </div>

      <pre
        style={{
          marginTop: 16,
          padding: 12,
          background: '#0b1118',
          borderRadius: 8,
          whiteSpace: 'pre-wrap',
          fontSize: 14,
        }}
      >
        {shareText}
      </pre>
    </section>
  )
}

const streakLink: CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: '#7fb2ff',
  cursor: 'pointer',
  padding: 0,
  font: 'inherit',
  textDecoration: 'underline',
}

const recapButton: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 2,
  width: '100%',
  margin: '12px 0 4px',
  padding: '14px 16px',
  borderRadius: 12,
  border: '2px solid #2ecc71',
  background:
    'linear-gradient(135deg, rgba(46,204,113,0.22), rgba(127,178,255,0.18))',
  color: '#f5f7fa',
  cursor: 'pointer',
  textAlign: 'center',
}
