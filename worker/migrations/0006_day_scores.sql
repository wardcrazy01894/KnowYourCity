-- Lifetime per-day history for ACCOUNTS (docs/PLAN.md §5.14): one slim row per
-- account, city and day holding that day's best total. `scores` keeps the heavy
-- detail (per-round pins, lineups) and is pruned after RETENTION_DAYS; this
-- table is what survives the prune, so the stats page can show an account's
-- average and high score per city for as long as the account has existed.
--
-- Accounts only: `client_id` is always an `acct:<id>` player key. Anonymous
-- devices keep their own history on the device, and it is uploaded when they
-- sign in.
--
-- Filled three ways (worker/accounts-lib.mjs): copied from `scores` whenever
-- the account's history is read, copied for every account just before the
-- retention prune deletes old rows, and uploaded from a signed-in device's own
-- saved history. All three keep the higher score for a day.
--
-- No backfill here: the first read (or the next prune) copies what `scores`
-- still holds.

CREATE TABLE IF NOT EXISTS day_scores (
  client_id TEXT    NOT NULL,           -- acct:<id>
  city      TEXT    NOT NULL,
  date      TEXT    NOT NULL,           -- YYYY-MM-DD, the city's own day
  score     INTEGER NOT NULL,           -- the day's best total
  PRIMARY KEY (client_id, city, date)
);
