-- Keep D1 "rows read" flat as the game grows (docs/OPERATIONS.md §D1 read
-- budget). D1 bills rows READ; the Workers Free plan allows 5,000,000 a day
-- across the whole Cloudflare account, shared with the sibling games, and past
-- it every query fails until 00:00 UTC. A sibling (CampusPin Showdown, ported
-- from this worker) read ~6M rows in 24 h on 2026-12-30 at ~800 players,
-- because each board read re-read the whole day: O(players) per request,
-- O(players²) over a day. This worker had the same shape.

-- 1. One row per (city, date): a snapshot of that day's board, so a board
--    read costs ONE row instead of every score of the day.
--
--    `payload` is JSON: the top list as the read returns it, `cids` (the
--    player key behind each listed row — used only to flag the viewer's own
--    row, never returned) and `bests` (every player's best score, descending)
--    so the field size and the rank of any score come from the snapshot too.
--    `floor` is the lowest score on the top list, or -1 while the list is not
--    full: a submit that beats it drops the row, so a player who makes the
--    list sees themselves at once (leaderboard-lib.mjs: boardSnapshot /
--    dropSnapshotIfListed).
CREATE TABLE IF NOT EXISTS board_cache (
  city       TEXT    NOT NULL,
  date       TEXT    NOT NULL,           -- YYYY-MM-DD
  updated_at INTEGER NOT NULL,           -- epoch ms
  floor      INTEGER NOT NULL,
  payload    TEXT    NOT NULL,
  PRIMARY KEY (city, date)
);

-- 2. An account's (or a device's) streaks across every city are read by
--    player alone on each signed-in app load (/me) and each sign-in. The
--    primary key (city, client_id) cannot serve that, so it scanned the WHOLE
--    streaks table — which is never pruned.
CREATE INDEX IF NOT EXISTS idx_streaks_client ON streaks (client_id, city);

-- 3. /me also reads the account's results still inside a submission window
--    (`client_id = ? AND date >= ?`). idx_scores_client (client_id) made that
--    walk all of the account's rows of the last 90 days; with `date` in the
--    index it reads only the window. The wider index serves everything the
--    old one did, so the old one goes (one index fewer to write per score).
CREATE INDEX IF NOT EXISTS idx_scores_client_date ON scores (client_id, date);
DROP INDEX IF EXISTS idx_scores_client;
