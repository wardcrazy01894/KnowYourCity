import { describe, it, expect, beforeEach, vi } from 'vitest'
import { freshDb } from './d1-test-helper.mjs'
import {
  upsertAndRank,
  topScores,
  pruneIfDue,
  updateStreak,
  boardSnapshot,
  boardView,
  viewerStanding,
  dropSnapshotIfListed,
  archiveDayScores,
  SNAPSHOT_TTL_MS,
  TOP_SCORES_SQL,
  STANDING_SQL,
  PLAYER_BEST_SQL,
  ARCHIVE_ACCOUNT_SQL,
} from './leaderboard-lib.mjs'

/**
 * SQL-level tests for the standing/board queries against a REAL SQLite with the
 * REAL migrations. The handler tests stub db.batch entirely, so without these
 * the query SEMANTICS (what counts as a competitor, what `total` means) are
 * unpinned — exactly where the replay-inflation bug lived: one device replaying
 * a changed lineup held 2 rows, inflating "of N today" and pushing every other
 * player's rank down by counting the same human twice.
 *
 * Board semantics under test: rows are stored per (client, lineup) — a genuine
 * replay keeps its own stored row — but rank/total/board are computed over each
 * DEVICE's best score for the day, so one human = one competitor.
 */

let db
beforeEach(() => {
  db = freshDb()
})

const NOW = 1_760_000_000_000
const submit = (clientId, score, lineup) =>
  upsertAndRank(
    db,
    { city: 'stpete', date: '2026-07-08', clientId, score, lineup },
    NOW,
  )

describe('replay-aware standing (one human = one competitor)', () => {
  it('a replayer does not inflate the field: total counts devices, not rows', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 300, 'aaaa')
    // A's official set changed mid-day; the replay stores its own row…
    await submit('device-A', 350, 'bbbb')
    // …but B still competes against ONE human A: 2 in the field, B behind A's
    // best only (not behind two copies of A).
    const b = await submit('device-B', 300, 'aaaa')
    expect(b.total).toBe(2)
    expect(b.rank).toBe(2)
  })

  it("rank reflects the device's BEST entry of the day", async () => {
    await submit('device-B', 300, 'aaaa')
    await submit('device-A', 400, 'aaaa')
    // A's replay scored lower, but their standing is still their best (400).
    const a = await submit('device-A', 350, 'bbbb')
    expect(a.rank).toBe(1)
    expect(a.total).toBe(2)
  })

  it('keep-max per lineup still holds (a reload cannot lower a stored score)', async () => {
    await submit('device-A', 400, 'aaaa')
    const again = await submit('device-A', 380, 'aaaa')
    expect(again.rank).toBe(1)
    const { scores } = await topScores(db, 'stpete', '2026-07-08')
    expect(scores).toEqual([400])
  })

  it('ties across devices share a rank (strictly-greater counting)', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 400, 'aaaa')
    const c = await submit('device-C', 300, 'aaaa')
    expect(c.rank).toBe(3)
    expect(c.total).toBe(3)
  })
})

describe('topScores board (deduped to per-device best)', () => {
  it('shows one row per device — the best — and a device-count total', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-A', 350, 'bbbb') // replay row stays stored…
    await submit('device-B', 300, 'aaaa')
    const { scores, total } = await topScores(db, 'stpete', '2026-07-08')
    // …but the public board shows each human once.
    expect(scores).toEqual([400, 300])
    expect(total).toBe(2)
  })

  it('caps the returned rows at the limit but totals the whole field', async () => {
    for (let i = 0; i < 5; i++) await submit(`device-${i}`, 100 + i, 'aaaa')
    const { scores, total } = await topScores(db, 'stpete', '2026-07-08', 3)
    expect(scores).toEqual([104, 103, 102])
    expect(total).toBe(5)
  })

  it("carries each player's current streak, only on the latest day they played", async () => {
    const DAY = '2026-07-08'
    const streak = (clientId, date) =>
      updateStreak(db, { city: 'stpete', clientId, date }, 1_780_000_000_000)
    // A: played yesterday and today → 2 today. B: today only → 1.
    // C: on today's board but its streak row has moved on to tomorrow → 0
    // (streak history is not kept). D: a score but no streak row → 0.
    await submit('device-A', 400, 'aaaa')
    await streak('device-A', '2026-07-07')
    await streak('device-A', DAY)
    await submit('device-B', 300, 'aaaa')
    await streak('device-B', DAY)
    await submit('device-C', 200, 'aaaa')
    await streak('device-C', DAY)
    await streak('device-C', '2026-07-09')
    await submit('device-D', 100, 'aaaa')
    // A replay row must not duplicate or change the player's streak, and
    // another city's streak must not leak onto this board.
    await submit('device-A', 350, 'bbbb')
    await updateStreak(
      db,
      { city: 'tampa', clientId: 'device-D', date: DAY },
      1_780_000_000_000,
    )
    expect(await topScores(db, 'stpete', DAY)).toEqual({
      scores: [400, 300, 200, 100],
      // Anonymous devices have no name ('' → the board shows none).
      names: ['', '', '', ''],
      streaks: [2, 1, 0, 0],
      // Stored without round detail → none to show.
      rounds: [null, null, null, null],
      total: 4,
    })
  })
})

describe('lazy prune (pruneIfDue — replaces the Cron Trigger)', () => {
  const at = (clientId, date) =>
    upsertAndRank(
      db,
      { city: 'stpete', date, clientId, score: 400, lineup: 'aaaa' },
      NOW,
    )
  it('prunes once per UTC day, is a no-op until the next day, never touches streaks', async () => {
    const now = new Date('2026-07-08T12:00:00Z')
    await at('device-A', '2026-01-01') // older than 90 days
    await at('device-A', '2026-07-08')
    // A 2-day streak that must survive: if the prune deleted the row, the
    // same-day replay below would read as a fresh 1/1, not 2/2.
    const who = { city: 'stpete', clientId: 'device-A' }
    await updateStreak(db, { ...who, date: '2026-07-07' }, NOW)
    await updateStreak(db, { ...who, date: '2026-07-08' }, NOW)
    expect(await pruneIfDue(db, now)).toBe(1)
    expect(await updateStreak(db, { ...who, date: '2026-07-08' }, NOW)).toEqual(
      {
        current: 2,
        best: 2,
      },
    )
    await at('device-B', '2026-01-02') // another old row…
    expect(await pruneIfDue(db, now)).toBeNull() // …but today's prune already ran
    expect(await pruneIfDue(db, new Date('2026-07-09T00:00:01Z'))).toBe(1)
    expect((await topScores(db, 'stpete', '2026-07-08')).total).toBe(1)
  })
})

describe('topScores flags the viewer’s own row (server-side "you")', () => {
  it('points at the viewer among TIED rows, and never returns an id', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 400, 'aaaa')
    await submit('device-C', 300, 'aaaa')
    const board = await topScores(db, 'stpete', '2026-07-08', 100, 'device-B')
    expect(board.scores).toEqual([400, 400, 300])
    expect(board.you).toEqual({ index: 1, rank: 1, score: 400 })
    expect(JSON.stringify(board)).not.toContain('device-')
    // The same board for A points at the other tied row.
    expect(
      (await topScores(db, 'stpete', '2026-07-08', 100, 'device-A')).you.index,
    ).toBe(0)
  })

  it('uses the viewer’s BEST score when they replayed a changed lineup', async () => {
    await submit('device-A', 300, 'aaaa')
    await submit('device-A', 450, 'bbbb')
    await submit('device-B', 400, 'aaaa')
    expect(
      (await topScores(db, 'stpete', '2026-07-08', 100, 'device-A')).you,
    ).toEqual({ index: 0, rank: 1, score: 450 })
  })

  it('gives rank and score with no index when the viewer is off the shown list', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 400, 'aaaa')
    await submit('device-C', 300, 'aaaa')
    const board = await topScores(db, 'stpete', '2026-07-08', 2, 'device-C')
    expect(board.scores).toEqual([400, 400])
    expect(board.total).toBe(3)
    expect(board.you).toEqual({ index: null, rank: 3, score: 300 })
  })

  it('is null for a viewer with no score that day, and absent without a viewer', async () => {
    await submit('device-A', 400, 'aaaa')
    expect(
      (await topScores(db, 'stpete', '2026-07-08', 100, 'device-Z')).you,
    ).toBeNull()
    expect('you' in (await topScores(db, 'stpete', '2026-07-08'))).toBe(false)
  })
})

describe('topScores carries each row’s per-round scores (points only)', () => {
  const R = (pts) =>
    JSON.stringify(pts.map((p, i) => [27.7 + i / 100, -82.6, p]))
  const submitRounds = (clientId, score, lineup, rounds) =>
    upsertAndRank(
      db,
      { city: 'stpete', date: '2026-07-08', clientId, score, lineup, rounds },
      NOW,
    )

  it('returns the five round scores parallel to `scores`, and never a coordinate', async () => {
    await submitRounds('device-A', 400, 'aaaa', R([100, 100, 100, 60, 40]))
    await submitRounds('device-B', 300, 'aaaa', R([80, 70, 60, 50, 40]))
    const board = await topScores(db, 'stpete', '2026-07-08')
    expect(board.scores).toEqual([400, 300])
    expect(board.rounds).toEqual([
      [100, 100, 100, 60, 40],
      [80, 70, 60, 50, 40],
    ])
    expect(JSON.stringify(board)).not.toContain('27.7')
    expect(JSON.stringify(board)).not.toContain('-82.6')
  })

  it('is null for a row stored without rounds', async () => {
    await submit('device-A', 400, 'aaaa')
    await submitRounds('device-B', 300, 'aaaa', R([80, 70, 60, 50, 40]))
    const { rounds } = await topScores(db, 'stpete', '2026-07-08')
    expect(rounds).toEqual([null, [80, 70, 60, 50, 40]])
  })

  it('takes the rounds of the player’s BEST row, not a lower replay’s', async () => {
    await submitRounds('device-A', 350, 'aaaa', R([70, 70, 70, 70, 70]))
    await submitRounds('device-A', 400, 'bbbb', R([100, 100, 100, 60, 40]))
    await submitRounds('device-A', 200, 'cccc', R([40, 40, 40, 40, 40]))
    const { scores, rounds } = await topScores(db, 'stpete', '2026-07-08')
    expect(scores).toEqual([400])
    expect(rounds).toEqual([[100, 100, 100, 60, 40]])
  })

  it('serves a stored value that is corrupt, or does not add up to the score, as none', async () => {
    await submitRounds('device-A', 400, 'aaaa', 'not json')
    await submitRounds('device-B', 300, 'aaaa', R([100, 100, 100, 100, 100]))
    await submitRounds('device-C', 200, 'aaaa', JSON.stringify([[1, 2, 200]]))
    const { rounds } = await topScores(db, 'stpete', '2026-07-08')
    expect(rounds).toEqual([null, null, null])
  })
})

/**
 * D1 bills rows READ, against a daily cap the whole Cloudflare account shares
 * (docs/OPERATIONS.md §D1 read budget). These pin the QUERY PLANS of the hot
 * statements, so a later edit cannot quietly turn a keyed lookup back into a
 * walk of the day (or of the table).
 */
const plan = (sql, ...args) =>
  db
    .prepare('EXPLAIN QUERY PLAN ' + sql)
    .bind(...args)
    .all()
    .results.map((r) => r.detail)

describe('query plans (rows read)', () => {
  const DAY_ROWS = '(city=? AND date=?)'
  const PLAYER_ROWS = '(city=? AND date=? AND client_id=?)'

  it('the board list walks the day ONCE; names, streaks and rounds are keyed lookups', () => {
    const p = plan(TOP_SCORES_SQL, 'stpete', '2026-07-08', 100)
    expect(p.filter((d) => d.includes(DAY_ROWS))).toEqual([
      `SEARCH s USING INDEX sqlite_autoindex_scores_1 ${DAY_ROWS}`,
    ])
    expect(p).toContain('SEARCH a USING INTEGER PRIMARY KEY (rowid=?)')
    expect(p).toContain(
      'SEARCH st USING INDEX sqlite_autoindex_streaks_1 (city=? AND client_id=?)',
    )
    expect(p).toContain(
      `SEARCH r USING INDEX sqlite_autoindex_scores_1 ${PLAYER_ROWS}`,
    )
    // The only table-less scan is of the (at most TOP_LIMIT) listed players.
    expect(p.filter((d) => d.startsWith('SCAN'))).toEqual(['SCAN t'])
    expect(p.join('\n')).not.toContain('idx_scores_rank')
  })

  it('the submit standing walks the day ONCE and finds the player by key', () => {
    const p = plan(STANDING_SQL, 'stpete', '2026-07-08', 'device-A')
    expect(p.filter((d) => d.includes(DAY_ROWS))).toHaveLength(1)
    expect(p.join('\n')).toContain(PLAYER_ROWS)
    expect(p.join('\n')).not.toContain('idx_scores_rank')
    expect(p.join('\n')).not.toContain('MATERIALIZE')
  })

  it('a player’s own best reads only that player’s rows', () => {
    expect(plan(PLAYER_BEST_SQL, 'stpete', '2026-07-08', 'device-A')).toEqual([
      `SEARCH scores USING INDEX sqlite_autoindex_scores_1 ${PLAYER_ROWS}`,
    ])
  })

  it('archiving one account’s days reads only that account’s rows, not the table', () => {
    const p = plan(ARCHIVE_ACCOUNT_SQL, 'acct:1')
    expect(p).toContain(
      'SEARCH scores USING INDEX idx_scores_client_date (client_id=?)',
    )
    expect(p.filter((d) => d.startsWith('SCAN'))).toEqual([])
  })
})

describe('archiveDayScores for one account', () => {
  it('copies that account’s best per city-day and nobody else’s; never a device', async () => {
    await submit('acct:1', 300, 'aaaa')
    await submit('acct:1', 450, 'bbbb')
    await submit('acct:2', 400, 'aaaa')
    await submit('device-A', 500, 'aaaa')
    await archiveDayScores(db, { clientId: 'acct:1' })
    await archiveDayScores(db, { clientId: 'device-A' })
    const { results } = db
      .prepare(`SELECT client_id, city, date, score FROM day_scores`)
      .all()
    expect(results).toEqual([
      { client_id: 'acct:1', city: 'stpete', date: '2026-07-08', score: 450 },
    ])
  })
})

describe('board snapshot (one row per board read)', () => {
  const DAY = '2026-07-08'
  const T0 = 1_780_000_000_000
  const stored = () =>
    db.prepare(`SELECT city, date, floor FROM board_cache`).all().results
  const exact = async (limit) => {
    const { you: _you, ...board } = await topScores(db, 'stpete', DAY, limit)
    return board
  }

  it('is the exact board when first built, and stores one row for the day', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-A', 350, 'bbbb')
    await submit('device-B', 300, 'aaaa')
    const snap = await boardSnapshot(db, 'stpete', DAY, T0)
    expect(boardView(snap)).toEqual(await exact())
    // A list with room has no floor yet: any submit belongs on it.
    expect(stored()).toEqual([{ city: 'stpete', date: DAY, floor: -1 }])
  })

  it('the view never carries a player key or the list of bests', async () => {
    await submit('device-A', 400, 'aaaa')
    const view = boardView(await boardSnapshot(db, 'stpete', DAY, T0))
    expect(Object.keys(view).sort()).toEqual([
      'names',
      'rounds',
      'scores',
      'streaks',
      'total',
    ])
    expect(JSON.stringify(view)).not.toContain('device-')
  })

  it('serves the stored snapshot until the TTL, then rebuilds', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 300, 'aaaa')
    await boardSnapshot(db, 'stpete', DAY, T0, 2)
    // Written straight to the table: a score the snapshot has not seen.
    await submit('device-C', 100, 'aaaa')
    const late = T0 + SNAPSHOT_TTL_MS - 1
    expect(boardView(await boardSnapshot(db, 'stpete', DAY, late, 2))).toEqual({
      ...(await exact(2)),
      total: 2,
    })
    const after = await boardSnapshot(
      db,
      'stpete',
      DAY,
      T0 + SNAPSHOT_TTL_MS,
      2,
    )
    expect(boardView(after)).toEqual(await exact(2))
    expect(boardView(after).total).toBe(3)
  })

  it('a served snapshot reads no score rows at all', async () => {
    await submit('device-A', 400, 'aaaa')
    await boardSnapshot(db, 'stpete', DAY, T0)
    const seen = []
    const spy = {
      prepare: (sql) => (seen.push(sql), db.prepare(sql)),
      batch: (stmts) => (seen.push('batch'), db.batch(stmts)),
    }
    await boardSnapshot(spy, 'stpete', DAY, T0 + 1)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatch(/FROM board_cache WHERE city = \?1 AND date = \?2/)
  })

  it('a submit that belongs on the list drops the snapshot; one below a full list does not', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 300, 'aaaa')
    await boardSnapshot(db, 'stpete', DAY, T0, 2)
    expect(stored()).toEqual([{ city: 'stpete', date: DAY, floor: 300 }])
    // 300 ties the floor but finished later: it would not be listed.
    await dropSnapshotIfListed(db, 'stpete', DAY, 300)
    await dropSnapshotIfListed(db, 'stpete', DAY, 120)
    expect(stored()).toHaveLength(1)
    // Another city's or day's submit is not this board's business.
    await dropSnapshotIfListed(db, 'seattle', DAY, 500)
    await dropSnapshotIfListed(db, 'stpete', '2026-07-09', 500)
    expect(stored()).toHaveLength(1)
    await dropSnapshotIfListed(db, 'stpete', DAY, 301)
    expect(stored()).toEqual([])
  })

  it('does not store an empty day (a public read cannot mint rows)', async () => {
    const snap = await boardSnapshot(db, 'stpete', '2020-01-01', T0)
    expect(boardView(snap)).toEqual({
      total: 0,
      scores: [],
      names: [],
      streaks: [],
      rounds: [],
    })
    expect(stored()).toEqual([])
  })

  it('rebuilds over an unreadable or foreign-shaped stored row', async () => {
    await submit('device-A', 400, 'aaaa')
    for (const payload of ['not json', '{"scores":[1]}']) {
      db.prepare(
        `INSERT OR REPLACE INTO board_cache (city, date, updated_at, floor, payload)
         VALUES ('stpete', ?1, ?2, -1, ?3)`,
      )
        .bind(DAY, T0, payload)
        .run()
      const snap = await boardSnapshot(db, 'stpete', DAY, T0 + 1)
      expect(boardView(snap)).toEqual(await exact())
    }
  })

  it('still serves the board when the snapshot cannot be written', async () => {
    await submit('device-A', 400, 'aaaa')
    const readOnly = {
      batch: (stmts) => db.batch(stmts),
      prepare: (sql) => {
        if (/INSERT INTO board_cache/.test(sql)) throw new Error('D1 write')
        return db.prepare(sql)
      },
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const snap = await boardSnapshot(readOnly, 'stpete', DAY, T0)
    expect(boardView(snap).scores).toEqual([400])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('flags the viewer from the snapshot: on the list by key, below it by their own score', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 400, 'aaaa')
    await submit('device-C', 300, 'aaaa')
    await submit('device-D', 200, 'aaaa')
    const snap = await boardSnapshot(db, 'stpete', DAY, T0, 2)
    const you = (key) => viewerStanding(db, 'stpete', DAY, key, snap)
    expect(await you('device-B')).toEqual({ index: 1, rank: 1, score: 400 })
    expect(await you('device-D')).toEqual({ index: null, rank: 4, score: 200 })
    expect(await you('device-Z')).toBeNull()
    // The same answers as the exact read.
    for (const key of ['device-A', 'device-C', 'device-D'])
      expect(await you(key)).toEqual(
        (await topScores(db, 'stpete', DAY, 2, key)).you,
      )
  })

  it('a viewer who finished after the snapshot, below the list, is never ranked past the field', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 300, 'aaaa')
    const snap = await boardSnapshot(db, 'stpete', DAY, T0, 2)
    await submit('device-C', 100, 'aaaa') // below a full list: snapshot kept
    const you = await viewerStanding(db, 'stpete', DAY, 'device-C', snap)
    expect(you).toEqual({ index: null, rank: 3, score: 100 })
    expect(boardView(snap).total).toBe(2)
    expect(boardView(snap, you).total).toBe(3)
    // A viewer already counted changes nothing.
    const a = await viewerStanding(db, 'stpete', DAY, 'device-A', snap)
    expect(boardView(snap, a).total).toBe(2)
  })

  it('the retention prune takes old snapshots with the scores', async () => {
    const at = (date) =>
      upsertAndRank(
        db,
        { city: 'stpete', date, clientId: 'device-A', score: 400 },
        NOW,
      )
    await at('2026-01-01')
    await at(DAY)
    await boardSnapshot(db, 'stpete', '2026-01-01', T0)
    await boardSnapshot(db, 'stpete', DAY, T0)
    await pruneIfDue(db, new Date('2026-07-08T12:00:00Z'))
    expect(stored().map((r) => r.date)).toEqual([DAY])
  })
})
