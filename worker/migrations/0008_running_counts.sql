-- Running counts, so the standing (you placed Nth of Y) never re-reads the day.
--
-- Until now every submit walked one row per player already on that city's
-- board to work out the rank and the field size, so a day cost about players
-- squared rows read per city (D1 bills rows read against a daily allowance
-- shared by every game on the account - see docs/OPERATIONS.md, D1 read
-- budget). After this migration both numbers come from two keyed rows.
--
--   day_best  one row per (city, date, player): that player's best total.
--             The board counts each player once, at their best, even when
--             they hold several rows (a replay on a changed lineup).
--   day_hist  one row per (city, date): `counts` is a JSON object mapping a
--             total (key s450 for 450) to how many players have exactly
--             that best. Field size is the sum of the values. The rank of a
--             total is one more than the sum over higher totals.
--
-- Three triggers on `scores` keep both exact, in the same transaction as the
-- change, whoever makes it: a submit (insert or keep-max upsert), a sign-in
-- folding a device into an account (insert or upsert, then delete), the
-- retention prune (delete), an edit by hand. Each one re-derives the affected
-- player's best from that player's own rows - a keyed lookup - and moves one
-- count.
--
-- Order matters: tables, then triggers, then the backfill. The old worker
-- keeps taking results while this file runs, and with the triggers in place
-- first a result that arrives part-way through is counted by a trigger, and
-- the backfill statements that follow still land on the truth (see below).
--
-- Keep the two trigger-body keywords in upper case and the line endings as
-- LF, keep statement terminators and those keywords out of comments, and use
-- no double quotes and no CASE expression: the remote migration path of D1
-- splits statements itself and has mishandled trigger bodies otherwise. A
-- test pins this (leaderboard-db.test.mjs).

CREATE TABLE IF NOT EXISTS day_best (
  city      TEXT    NOT NULL,
  date      TEXT    NOT NULL,
  client_id TEXT    NOT NULL,
  score     INTEGER NOT NULL,
  PRIMARY KEY (city, date, client_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS day_hist (
  city   TEXT NOT NULL,
  date   TEXT NOT NULL,
  counts TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (city, date)
) WITHOUT ROWID;

-- Each trigger runs the same five steps for one (city, date, player):
--   1. take the player out of the count for their recorded best, if any
--   2. forget the recorded best
--   3. record the best again from the rows that exist now, if any
--   4. make sure the day has a counts row, if the player still has a best
--   5. put the player into the count for that best
-- MAX(+score): the plus keeps the lookup on the primary key instead of the
-- (city, date, score) index, which would walk the day from the top.
-- Step 4 guards with NOT EXISTS, not INSERT OR IGNORE: inside a trigger the
-- conflict handling of the statement that fired it wins, and the submit is
-- an upsert, so OR IGNORE would abort on the second result of a day.

CREATE TRIGGER IF NOT EXISTS scores_counts_insert AFTER INSERT ON scores
BEGIN
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id)), 0) - 1)
    WHERE city = NEW.city AND date = NEW.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id);
  DELETE FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id;
  INSERT INTO day_best (city, date, client_id, score)
    SELECT NEW.city, NEW.date, NEW.client_id, MAX(+score) FROM scores
    WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id
    HAVING COUNT(*) > 0;
  INSERT INTO day_hist (city, date, counts)
    SELECT NEW.city, NEW.date, '{}'
    WHERE EXISTS (SELECT 1 FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id)
      AND NOT EXISTS (SELECT 1 FROM day_hist WHERE city = NEW.city AND date = NEW.date);
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id)), 0) + 1)
    WHERE city = NEW.city AND date = NEW.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id);
END;

CREATE TRIGGER IF NOT EXISTS scores_counts_delete AFTER DELETE ON scores
BEGIN
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id)), 0) - 1)
    WHERE city = OLD.city AND date = OLD.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id);
  DELETE FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id;
  INSERT INTO day_best (city, date, client_id, score)
    SELECT OLD.city, OLD.date, OLD.client_id, MAX(+score) FROM scores
    WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id
    HAVING COUNT(*) > 0;
  INSERT INTO day_hist (city, date, counts)
    SELECT OLD.city, OLD.date, '{}'
    WHERE EXISTS (SELECT 1 FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id)
      AND NOT EXISTS (SELECT 1 FROM day_hist WHERE city = OLD.city AND date = OLD.date);
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id)), 0) + 1)
    WHERE city = OLD.city AND date = OLD.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id);
END;

-- An update can move a row to another player, day or city, so both the old
-- and the new key are re-derived (the same key twice is harmless). The WHEN
-- clause skips an update that changes none of the four columns: the keep-max
-- upsert of a resubmitted result names `score` in its SET list even when the
-- stored score stands, and that must not cost eight row writes.
CREATE TRIGGER IF NOT EXISTS scores_counts_update
AFTER UPDATE OF city, date, client_id, score ON scores
WHEN OLD.score <> NEW.score OR OLD.client_id <> NEW.client_id
  OR OLD.date <> NEW.date OR OLD.city <> NEW.city
BEGIN
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id)), 0) - 1)
    WHERE city = OLD.city AND date = OLD.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id);
  DELETE FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id;
  INSERT INTO day_best (city, date, client_id, score)
    SELECT OLD.city, OLD.date, OLD.client_id, MAX(+score) FROM scores
    WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id
    HAVING COUNT(*) > 0;
  INSERT INTO day_hist (city, date, counts)
    SELECT OLD.city, OLD.date, '{}'
    WHERE EXISTS (SELECT 1 FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id)
      AND NOT EXISTS (SELECT 1 FROM day_hist WHERE city = OLD.city AND date = OLD.date);
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id)), 0) + 1)
    WHERE city = OLD.city AND date = OLD.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = OLD.city AND date = OLD.date AND client_id = OLD.client_id);
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id)), 0) - 1)
    WHERE city = NEW.city AND date = NEW.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id);
  DELETE FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id;
  INSERT INTO day_best (city, date, client_id, score)
    SELECT NEW.city, NEW.date, NEW.client_id, MAX(+score) FROM scores
    WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id
    HAVING COUNT(*) > 0;
  INSERT INTO day_hist (city, date, counts)
    SELECT NEW.city, NEW.date, '{}'
    WHERE EXISTS (SELECT 1 FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id)
      AND NOT EXISTS (SELECT 1 FROM day_hist WHERE city = NEW.city AND date = NEW.date);
  UPDATE day_hist SET counts = json_set(counts,
      '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id),
      COALESCE(json_extract(counts, '$.s' || (SELECT score FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id)), 0) + 1)
    WHERE city = NEW.city AND date = NEW.date
      AND EXISTS (SELECT 1 FROM day_best WHERE city = NEW.city AND date = NEW.date AND client_id = NEW.client_id);
END;

-- Backfill from the rows already stored, AFTER the triggers exist: the old
-- worker keeps taking results while this file runs, and a result that lands
-- between a backfill and the triggers would be missed for good. OR REPLACE
-- because a trigger may already have written a row for a player or a day by
-- the time each statement runs. Safe to run again, and running it again is
-- also the repair if the counts are ever doubted.
DELETE FROM day_best;
INSERT OR REPLACE INTO day_best (city, date, client_id, score)
  SELECT city, date, client_id, MAX(score) FROM scores
  GROUP BY city, date, client_id;

DELETE FROM day_hist;
INSERT OR REPLACE INTO day_hist (city, date, counts)
  SELECT city, date, json_group_object('s' || score, n) FROM (
    SELECT city, date, score, COUNT(*) AS n FROM day_best
    GROUP BY city, date, score
  ) GROUP BY city, date;

-- Backfill from the rows already stored. Four statements, each one atomic
-- and each one correct on its own whatever was written just before it, so a
-- result that arrives between two of them cannot leave a wrong count:
--   1 and 2 make day_best equal to the score rows (from then on the triggers
--     keep every player's row exact, whatever day_hist says)
--   3 rebuilds every day's counts from day_best in one statement
--   4 drops the counts row of a day nobody is on any more
-- These are top-level statements, not trigger bodies, so OR REPLACE is safe
-- here. Safe to run again at any time - it is also the repair if the check
-- in docs/OPERATIONS.md ever finds a difference.
DELETE FROM day_best WHERE NOT EXISTS (
  SELECT 1 FROM scores s
  WHERE s.city = day_best.city AND s.date = day_best.date
    AND s.client_id = day_best.client_id);

INSERT OR REPLACE INTO day_best (city, date, client_id, score)
  SELECT city, date, client_id, MAX(score) FROM scores
  GROUP BY city, date, client_id;

INSERT OR REPLACE INTO day_hist (city, date, counts)
  SELECT city, date, json_group_object('s' || score, n) FROM (
    SELECT city, date, score, COUNT(*) AS n FROM day_best
    GROUP BY city, date, score
  ) GROUP BY city, date;

DELETE FROM day_hist WHERE NOT EXISTS (
  SELECT 1 FROM day_best b
  WHERE b.city = day_hist.city AND b.date = day_hist.date);
