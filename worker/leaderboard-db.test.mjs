import { readFileSync } from 'node:fs'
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
  dayCounts,
  dayStanding,
  parseCounts,
  dropSnapshotIfListed,
  archiveDayScores,
  pruneOldScores,
  SNAPSHOT_TTL_MS,
  TOP_SCORES_SQL,
  STANDING_SQL,
  PLAYER_BEST_SQL,
  ARCHIVE_ACCOUNT_SQL,
} from './leaderboard-lib.mjs'
import { foldIntoAccount } from './accounts-lib.mjs'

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
const submit = (
  clientId,
  score,
  lineup,
  date = '2026-07-08',
  city = 'stpete',
) => upsertAndRank(db, { city, date, clientId, score, lineup }, NOW)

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

  it('the submit standing reads two keyed rows — never the day', () => {
    const p = plan(STANDING_SQL, 'stpete', '2026-07-08', 'device-A').join('\n')
    expect(p).toContain('day_hist')
    expect(p).toContain('day_best')
    expect(p).not.toMatch(/\bscores\b/)
    expect(p).not.toMatch(/SCAN (?!CONSTANT ROW)/) // two keyed SEARCHes
    expect(p.match(/SEARCH/g)).toHaveLength(2)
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
  const counts = (date = DAY) => dayCounts(db, 'stpete', date)
  const exact = async (limit) => {
    const { you: _you, ...board } = await topScores(db, 'stpete', DAY, limit)
    return board
  }

  it('is the exact board when first built, and stores one row for the day', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-A', 350, 'bbbb')
    await submit('device-B', 300, 'aaaa')
    const snap = await boardSnapshot(db, 'stpete', DAY, T0)
    expect(boardView(snap, await counts())).toEqual(await exact())
    // A list with room has no floor yet: any submit belongs on it.
    expect(stored()).toEqual([{ city: 'stpete', date: DAY, floor: -1 }])
  })

  it('the snapshot holds the list only; the view never carries a player key', async () => {
    await submit('device-A', 400, 'aaaa')
    const snap = await boardSnapshot(db, 'stpete', DAY, T0)
    expect(Object.keys(snap).sort()).toEqual([
      'cids',
      'names',
      'rounds',
      'scores',
      'streaks',
    ])
    const view = boardView(snap, await counts())
    expect(Object.keys(view).sort()).toEqual([
      'names',
      'rounds',
      'scores',
      'streaks',
      'total',
    ])
    expect(JSON.stringify(view)).not.toContain('device-')
  })

  it('the LIST is served until the TTL, then rebuilt; the total is always live', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 300, 'aaaa')
    await boardSnapshot(db, 'stpete', DAY, T0, 2)
    // Below a full list: the snapshot is kept, and has not seen this score.
    await submit('device-C', 100, 'aaaa')
    await dropSnapshotIfListed(db, 'stpete', DAY, 100)
    await updateStreak(
      db,
      { city: 'stpete', clientId: 'device-A', date: DAY },
      NOW,
    )
    const late = T0 + SNAPSHOT_TTL_MS - 1
    const stale = boardView(
      await boardSnapshot(db, 'stpete', DAY, late, 2),
      await counts(),
    )
    // The stored list (A's new streak is not on it yet)…
    expect(stale.streaks).toEqual([0, 0])
    // …but the field size is exact right away.
    expect(stale.total).toBe(3)
    const after = await boardSnapshot(
      db,
      'stpete',
      DAY,
      T0 + SNAPSHOT_TTL_MS,
      2,
    )
    expect(boardView(after, await counts())).toEqual(await exact(2))
    expect(after.streaks).toEqual([1, 0])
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

  it('a rebuild is ONE pass over the day (the list), not two', async () => {
    await submit('device-A', 400, 'aaaa')
    const seen = []
    const spy = {
      prepare: (sql) => (seen.push(sql), db.prepare(sql)),
      batch: (stmts) => (seen.push('batch'), db.batch(stmts)),
    }
    await boardSnapshot(spy, 'stpete', DAY, T0)
    expect(seen.filter((q) => /FROM scores/.test(q))).toEqual([TOP_SCORES_SQL])
    expect(seen).not.toContain('batch')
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
    expect(boardView(snap, await counts('2020-01-01'))).toEqual({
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
      expect(boardView(snap, await counts())).toEqual(await exact())
    }
  })

  it('still serves a snapshot stored before the running counts (it also held `bests`)', async () => {
    await submit('device-A', 400, 'aaaa')
    const old = {
      ...(await boardSnapshot(db, 'stpete', DAY, T0)),
      bests: [400],
    }
    db.prepare(`UPDATE board_cache SET payload = ?1`)
      .bind(JSON.stringify(old))
      .run()
    const view = boardView(
      await boardSnapshot(db, 'stpete', DAY, T0 + 1),
      await counts(),
    )
    expect(view).toEqual(await exact())
    expect('bests' in view).toBe(false)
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
    expect(boardView(snap, {}).scores).toEqual([400])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('flags the viewer from the snapshot: on the list by key, below it by their own best', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 400, 'aaaa')
    await submit('device-C', 300, 'aaaa')
    await submit('device-D', 200, 'aaaa')
    const snap = await boardSnapshot(db, 'stpete', DAY, T0, 2)
    const you = async (key) =>
      viewerStanding(snap, key, await dayStanding(db, 'stpete', DAY, key))
    expect(await you('device-B')).toEqual({ index: 1, rank: 1, score: 400 })
    expect(await you('device-D')).toEqual({ index: null, rank: 4, score: 200 })
    expect(await you('device-Z')).toBeNull()
    // The same answers as the exact read.
    for (const key of ['device-A', 'device-C', 'device-D'])
      expect(await you(key)).toEqual(
        (await topScores(db, 'stpete', DAY, 2, key)).you,
      )
  })

  it('a viewer who finished after the snapshot, below the list, gets the exact rank and total at once', async () => {
    await submit('device-A', 400, 'aaaa')
    await submit('device-B', 300, 'aaaa')
    const snap = await boardSnapshot(db, 'stpete', DAY, T0, 2)
    await submit('device-C', 100, 'aaaa') // below a full list: snapshot kept
    await submit('device-D', 200, 'aaaa') // …and one more above C
    const standing = await dayStanding(db, 'stpete', DAY, 'device-C')
    expect(viewerStanding(snap, 'device-C', standing)).toEqual({
      index: null,
      rank: 4,
      score: 100,
    })
    expect(boardView(snap, standing.counts).total).toBe(4)
  })

  it('the viewer’s standing is two keyed rows: the day’s counts and their own best', async () => {
    await submit('device-A', 400, 'aaaa')
    const seen = []
    const spy = {
      prepare: (sql) => (seen.push(sql), db.prepare(sql)),
      batch: (stmts) => (seen.push('batch'), db.batch(stmts)),
    }
    expect(await dayStanding(spy, 'stpete', DAY, 'device-A')).toEqual({
      counts: { 400: 1 },
      best: 400,
    })
    expect(seen).toEqual([STANDING_SQL])
    // Nobody asking: just the counts row.
    expect(await dayStanding(db, 'stpete', DAY, null)).toEqual({
      counts: { 400: 1 },
      best: null,
    })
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
    // …and the running counts of the pruned days.
    for (const t of ['day_best', 'day_hist'])
      expect(
        db.prepare(`SELECT DISTINCT date FROM ${t}`).all().results,
      ).toEqual([{ date: DAY }])
  })
})

describe('running counts (migration 0008): the standing never re-reads the day', () => {
  const DAY = '2026-07-08'
  const MIGRATION = '0008_running_counts.sql'
  const migrationSql = () =>
    readFileSync(new URL(`./migrations/${MIGRATION}`, import.meta.url), 'utf8')

  /** A bare score row, for a database from before the running counts. */
  const insertRaw = (clientId, score, lineup, date = DAY, city = 'stpete') =>
    db
      .prepare(
        `INSERT INTO scores (city, date, client_id, lineup, score, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`,
      )
      .bind(city, date, clientId, lineup, score, NOW)
      .run()

  /** What the counts must equal, straight from the score rows. */
  const truth = () => {
    const best = db
      .prepare(
        `SELECT city, date, client_id, MAX(score) AS score FROM scores
         GROUP BY city, date, client_id ORDER BY city, date, client_id`,
      )
      .all().results
    const hist = {}
    for (const b of best) {
      const day = (hist[`${b.city}|${b.date}`] ??= {})
      day[b.score] = (day[b.score] ?? 0) + 1
    }
    return { best: best.map((b) => ({ ...b })), hist }
  }
  const stored = () => {
    const best = db
      .prepare(
        `SELECT city, date, client_id, score FROM day_best
         ORDER BY city, date, client_id`,
      )
      .all().results
    const hist = {}
    for (const r of db.prepare('SELECT * FROM day_hist').all().results) {
      const counts = parseCounts(r.counts)
      // A day whose last player left keeps an all-zero row until the prune.
      if (Object.keys(counts).length) hist[`${r.city}|${r.date}`] = counts
    }
    return { best: best.map((b) => ({ ...b })), hist }
  }

  it('rank and total match an exact count for every player', async () => {
    const plays = [
      ['device-A', 400, 'aaaa'],
      ['device-B', 400, 'aaaa'],
      ['device-C', 300, 'aaaa'],
      ['device-A', 350, 'bbbb'], // a lower replay: A stays one competitor at 400
      ['device-C', 450, 'bbbb'], // a higher replay: C moves up
      ['device-D', 0, 'aaaa'],
      ['device-A', 500, 'aaaa', DAY, 'seattle'], // another city: its own field
    ]
    for (const [c, sc, l, d = DAY, city = 'stpete'] of plays) {
      const got = await submit(c, sc, l, d, city)
      const exact = await topScores(db, city, d, 100, c)
      expect(got).toEqual({ rank: exact.you.rank, total: exact.total })
    }
    expect(stored()).toEqual(truth())
    expect(await dayCounts(db, 'stpete', DAY)).toEqual({
      400: 2,
      450: 1,
      0: 1,
    })
    expect(await dayCounts(db, 'seattle', DAY)).toEqual({ 500: 1 })
    expect(await dayCounts(db, 'stpete', '2031-01-01')).toEqual({})
  })

  it('stay exact through every kind of write (randomised), incl. the real sign-in fold and prune', async () => {
    // A small deterministic generator: the same sequence on every run.
    let seed = 20261231
    const rnd = (n) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      // The high bits: the low ones of this generator cycle too quickly.
      return (seed >>> 12) % n
    }
    const devices = ['device-01', 'device-02', 'device-03', 'device-04']
    const clients = [...devices, 'acct:1', 'acct:2']
    const OLD = '2026-01-01'
    const days = [OLD, DAY, '2026-07-09']
    const cities = ['stpete', 'seattle']
    const lineups = ['aaaa', 'bbbb', 'cccc']
    const ops = {}
    for (let step = 0; step < 800; step++) {
      const c = clients[rnd(clients.length)]
      const d = days[rnd(days.length)]
      const city = cities[rnd(cities.length)]
      const l = lineups[rnd(lineups.length)]
      const op = rnd(20)
      ops[op] = (ops[op] ?? 0) + 1
      if (op < 11) await submit(c, rnd(21) * 25, l, d, city)
      else if (op < 13)
        db.prepare(
          `DELETE FROM scores WHERE city = ?4 AND client_id = ?1 AND date = ?2 AND lineup = ?3`,
        )
          .bind(c, d, l, city)
          .run()
      else if (op < 16)
        // Signing in: the REAL fold of a device's rows into an account.
        await foldIntoAccount(
          db,
          1 + rnd(2),
          { clientId: devices[rnd(devices.length)] },
          NOW,
        )
      else if (op === 16)
        // The REAL retention prune (archive, delete, counts).
        await pruneOldScores(db, DAY)
      else if (op === 17)
        // A hand edit of a score, down as well as up…
        db.prepare(
          `UPDATE scores SET score = ?4 WHERE client_id = ?1 AND date = ?2 AND lineup = ?3`,
        )
          .bind(c, d, l, rnd(21) * 25)
          .run()
      else if (op === 18)
        // …a row moved to another day…
        db.prepare(
          `UPDATE OR IGNORE scores SET date = ?4 WHERE client_id = ?1 AND date = ?2 AND lineup = ?3`,
        )
          .bind(c, d, l, days[rnd(days.length)])
          .run()
      // …and to another city.
      else
        db.prepare(
          `UPDATE OR IGNORE scores SET city = ?4 WHERE client_id = ?1 AND date = ?2 AND lineup = ?3`,
        )
          .bind(c, d, l, cities[rnd(cities.length)])
          .run()
      expect(stored(), `after step ${step}`).toEqual(truth())
      if (op === 16)
        // The prune leaves no counts row behind for the days it removed.
        expect(
          db.prepare(`SELECT 1 FROM day_hist WHERE date < ?1`).bind(DAY).all()
            .results,
        ).toEqual([])
    }
    // Every kind of write really ran.
    expect(Object.keys(ops)).toHaveLength(20)
  })

  it('a submit that changes nothing writes nothing but its own row', async () => {
    const changes = () => db.prepare('SELECT total_changes() AS n').first().n
    await submit('device-A', 400, 'aaaa')
    const before = changes()
    await submit('device-A', 400, 'aaaa') // a reload of the same completion
    await submit('device-A', 380, 'aaaa') // keep-max: the stored score stands
    expect(changes() - before).toBe(2)
    expect(stored()).toEqual(truth())
  })

  it('the migration counts the results already stored', async () => {
    db = freshDb({ before: '0008' })
    insertRaw('device-A', 400, 'aaaa')
    insertRaw('device-A', 350, 'bbbb')
    insertRaw('device-B', 400, 'aaaa')
    insertRaw('device-C', 125, 'aaaa', '2026-07-09')
    insertRaw('device-C', 125, 'aaaa', DAY, 'seattle')
    db.applyMigration(MIGRATION)
    expect(stored()).toEqual(truth())
    expect(stored().hist).toEqual({
      [`stpete|${DAY}`]: { 400: 2 },
      'stpete|2026-07-09': { 125: 1 },
      [`seattle|${DAY}`]: { 125: 1 },
    })
    // Applying it again changes nothing (it is safe to re-run).
    db.applyMigration(MIGRATION)
    expect(stored()).toEqual(truth())
    // And from here the triggers carry on.
    await submit('device-D', 500, 'aaaa')
    expect(stored()).toEqual(truth())
  })

  it('re-running the file REPAIRS wrong counts, with results arriving meanwhile', async () => {
    // The four backfill statements at the end of the file.
    const sql = migrationSql()
    const backfill = sql
      .slice(sql.lastIndexOf('END;') + 4)
      .replace(/--.*$/gm, '')
      .split(';')
      .map((q) => q.trim())
      .filter(Boolean)
    expect(backfill).toHaveLength(4)
    const OTHER = '2026-07-09'
    const EMPTY_DAY = '2026-07-10'
    for (let gap = 0; gap <= backfill.length; gap++) {
      db = freshDb()
      await submit('device-0A', 400, 'aaaa')
      await submit('device-0B', 300, 'aaaa')
      await submit('device-0C', 300, 'aaaa', OTHER)
      await submit('device-0D', 250, 'aaaa', DAY, 'annarbor')
      // Corrupt everything a repair is for: a missing best, a stale best for
      // a player with no rows, a WRONG best for a player who has rows, wrong
      // and extra buckets, a day with players
      // and no counts row, and a counts row for a day nobody is on.
      db.exec(`
        DELETE FROM day_best WHERE client_id = 'device-0A';
        INSERT INTO day_best (city, date, client_id, score)
          VALUES ('stpete', '${DAY}', 'ghost', 500);
        UPDATE day_best SET score = 100 WHERE client_id = 'device-0C';
        UPDATE day_hist SET counts = '{"s300":7,"s450":2}'
          WHERE city = 'stpete' AND date = '${DAY}';
        DELETE FROM day_hist WHERE date = '${OTHER}';
        INSERT INTO day_hist (city, date, counts)
          VALUES ('stpete', '${EMPTY_DAY}', '{"s400":3}');
      `)
      for (let i = 0; i <= backfill.length; i++) {
        if (i === gap) {
          // Results land mid-repair — one of them on the day whose stale
          // counts row has nobody behind it.
          await submit('device-0E', 300, 'aaaa', EMPTY_DAY)
          await submit('device-0B', 450, 'bbbb')
          await submit('device-0F', 125, 'aaaa', OTHER)
        }
        if (i < backfill.length) db.exec(backfill[i])
      }
      // ONE pass must be enough, wherever the results landed.
      expect(stored(), `results before repair statement ${gap}`).toEqual(
        truth(),
      )
    }
  })

  it('the backfill is right even when results arrive while it runs', async () => {
    // The old worker stays deployed during the migration, so a write can land
    // between any two of its statements. Run it one statement at a time, with
    // every kind of write in each gap.
    const parts = migrationSql().split(/^-- Backfill\b.*$/m)
    // ONE backfill block (a second, table-emptying one once sat above it and
    // was the only one this test exercised).
    expect(parts).toHaveLength(2)
    const [setup, backfill] = parts
    const steps = backfill
      .replace(/--.*$/gm, '')
      .split(';')
      .map((q) => q.trim())
      .filter(Boolean)
    expect(steps).toHaveLength(4)
    // No statement empties a table: a re-run as a repair, with the new
    // worker live, must never leave a day's counts empty mid-way.
    for (const q of steps)
      expect(q).not.toMatch(/^DELETE FROM day_(best|hist)\s*$/)
    for (let gap = 0; gap <= steps.length; gap++) {
      db = freshDb({ before: '0008' })
      insertRaw('device-01', 400, 'aaaa')
      insertRaw('device-01', 450, 'bbbb')
      insertRaw('device-02', 300, 'aaaa')
      insertRaw('device-03', 300, 'aaaa')
      insertRaw('device-04', 200, 'aaaa')
      insertRaw('acct:1', 100, 'aaaa')
      insertRaw('device-02', 250, 'aaaa', '2026-01-01')
      db.exec(setup) // tables + triggers
      for (let i = 0; i <= steps.length; i++) {
        if (i === gap) {
          await submit('device-05', 300, 'aaaa') // a new player
          await submit('device-02', 500, 'bbbb') // a known one moves up
          await submit('device-03', 300, 'aaaa') // an unchanged resubmit
          await foldIntoAccount(db, 1, { clientId: 'device-04' }, NOW)
          db.prepare(
            `DELETE FROM scores WHERE client_id = 'device-01' AND lineup = 'bbbb'`,
          ).run()
          // What the OLD worker's prune does: scores only, not the counts.
          db.prepare(`DELETE FROM scores WHERE date < '2026-03-01'`).run()
        }
        if (i < steps.length) db.exec(steps[i])
      }
      expect(stored(), `writes before backfill statement ${gap}`).toEqual(
        truth(),
      )
      // No counts row is left for a day that has no players — when the
      // writes came before the last statement. After it, the old worker's
      // prune leaves an all-zero row, which reads as an empty day and goes
      // with the new worker's first prune.
      if (gap < steps.length)
        expect(
          db.prepare(`SELECT date FROM day_hist ORDER BY date`).all().results,
        ).toEqual([{ date: DAY }])
    }
  })

  it('unreadable counts are an empty day, not a crash', () => {
    for (const bad of [null, undefined, '', 'nope', '[1,2]'])
      expect(parseCounts(bad)).toEqual({})
    // Junk entries are dropped; zeros and negatives too.
    expect(
      parseCounts(
        '{"s400":"x","zz":3,"s-1":2,"s300":2,"s250":0,"s501":1,"s200":-1}',
      ),
    ).toEqual({ 300: 2 })
  })

  it('a player is on the board even if the counts row is unreadable', async () => {
    await submit('device-A', 400, 'aaaa')
    db.prepare(`UPDATE day_hist SET counts = 'junk'`).run()
    // Never "1st of 0".
    expect(await submit('device-A', 400, 'aaaa')).toEqual({ rank: 1, total: 1 })
  })

  it('the prune deletes the counts AFTER the scores', async () => {
    const seen = []
    const spy = {
      prepare: (sql) => (seen.push(sql), db.prepare(sql)),
      batch: (stmts) => db.batch(stmts),
    }
    await pruneOldScores(spy, DAY)
    const at = (re) => seen.findIndex((q) => re.test(q))
    expect(at(/DELETE FROM scores/)).toBeGreaterThanOrEqual(0)
    expect(at(/DELETE FROM day_best/)).toBeGreaterThan(at(/DELETE FROM scores/))
    expect(at(/DELETE FROM day_hist/)).toBeGreaterThan(at(/DELETE FROM scores/))
  })

  it('the migration file is written the way D1’s remote splitter needs', () => {
    const sql = migrationSql()
    expect(sql).not.toContain('\r')
    expect(sql).not.toContain('"')
    for (const comment of sql.match(/--.*$/gm) ?? [])
      expect(comment).not.toMatch(/;|\b(begin|end)\b/i)
    expect(sql.match(/^BEGIN$/gm)).toHaveLength(3)
    expect(sql.match(/^END;$/gm)).toHaveLength(3)
    expect(sql).not.toMatch(/\bbegin\b|\bend\b/) // never lower case
    // No CASE expression: its closing keyword would read as a trigger's.
    expect(sql.match(/\bEND\b/g)).toHaveLength(3)
    // Order: tables, then triggers, then the backfill — so a result that
    // arrives while the backfill runs is already counted by a trigger.
    const code = sql.replace(/--.*$/gm, '')
    const lastTable = code.lastIndexOf('CREATE TABLE')
    const firstTrigger = code.indexOf('CREATE TRIGGER')
    const lastTriggerClose = code.lastIndexOf('END;')
    const firstBackfill = code.search(/^INSERT /m)
    expect(lastTable).toBeGreaterThanOrEqual(0)
    expect(firstTrigger).toBeGreaterThan(lastTable)
    expect(firstBackfill).toBeGreaterThan(lastTriggerClose)
    // A trigger body never relies on OR IGNORE / OR REPLACE: inside a trigger
    // the conflict policy of the statement that fired it wins.
    expect(code.slice(firstTrigger, lastTriggerClose)).not.toMatch(
      /\bOR (IGNORE|REPLACE)\b/,
    )
  })
})
