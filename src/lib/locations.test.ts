import { describe, it, expect } from 'vitest'
import type { LocationsFile } from '../types'
import { ROUNDS_PER_DAY, selectDailyLocations } from './daily'
import { CITIES } from './cities'
import { DAILY_OVERRIDES } from '../data/dailyOverrides'
import pointOnlyByDesign from '../../data/point-only-by-design.json'
import stpete from '../../public/locations.stpete.json'
import statecollege from '../../public/locations.statecollege.json'
import annarbor from '../../public/locations.annarbor.json'
import seattle from '../../public/locations.seattle.json'
import chicago from '../../public/locations.chicago.json'
import richmond from '../../public/locations.richmond.json'
import midlothian from '../../public/locations.midlothian.json'

const DATASETS: Record<string, LocationsFile> = {
  stpete: stpete as unknown as LocationsFile,
  statecollege: statecollege as unknown as LocationsFile,
  annarbor: annarbor as unknown as LocationsFile,
  seattle: seattle as unknown as LocationsFile,
  chicago: chicago as unknown as LocationsFile,
  richmond: richmond as unknown as LocationsFile,
  midlothian: midlothian as unknown as LocationsFile,
}

const FOOD = new Set(['cafe', 'restaurant', 'bar'])
const DIFFICULTIES = new Set(['easy', 'medium', 'hard'])

describe('city/dataset registry sync', () => {
  it('every city in cities.json has a bundled dataset (and vice versa)', () => {
    expect(Object.keys(DATASETS).sort()).toEqual(CITIES.map((c) => c.id).sort())
  })
})

for (const city of CITIES) {
  describe(`dataset: ${city.id}`, () => {
    const data = DATASETS[city.id]

    it('exists and has at least a full day of locations', () => {
      expect(data, `no dataset bundled for ${city.id}`).toBeTruthy()
      expect(data.locations.length).toBeGreaterThanOrEqual(ROUNDS_PER_DAY)
    })

    it('has unique ids', () => {
      const ids = data.locations.map((l) => l.id)
      expect(new Set(ids).size).toBe(ids.length)
    })

    it('has no two in-play locations with an identical display name', () => {
      // A multi-location local chain (Top Pot, Ivar's Fish Bar, Daniel's
      // Broiler…) must carry a neighborhood so the player can tell which branch
      // a pin is — see scripts/detect-chains.mjs + normalize-chains.mjs and
      // issues #139/#140/#142. Two in-play pins sharing an identical name are
      // the bug; benched rows never reach the player so they're exempt.
      const names = data.locations
        .filter((l) => l.inPlay !== false)
        .map((l) => l.name)
      const dups = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))]
      expect(
        dups,
        `${city.id}: identical in-play names need a neighborhood: ${dups.join(', ')}`,
      ).toEqual([])
    })

    it('every location is inside the city bounds with finite coords', () => {
      const [[s, w], [n, e]] = city.bounds
      for (const l of data.locations) {
        expect(Number.isFinite(l.lat) && Number.isFinite(l.lng)).toBe(true)
        expect(l.lat, `${l.name} lat`).toBeGreaterThanOrEqual(s)
        expect(l.lat, `${l.name} lat`).toBeLessThanOrEqual(n)
        expect(l.lng, `${l.name} lng`).toBeGreaterThanOrEqual(w)
        expect(l.lng, `${l.name} lng`).toBeLessThanOrEqual(e)
        expect(l.id && l.name).toBeTruthy()
      }
    })

    it('has an attribution string', () => {
      expect(data.attribution).toBeTruthy()
    })

    it('polygons are well-formed open rings (≥3 points, first ≠ last, finite)', () => {
      // The polygon contract (types.ts) and the backfill pipeline use OPEN
      // rings: ≥3 distinct points, first point NOT repeated at the end. A
      // closed ring still scores correctly (geo.ts treats rings as implicitly
      // closed) but violates the convention — guard against drift so a future
      // hand-edit or pipeline change can't silently reintroduce one.
      for (const l of data.locations) {
        if (l.polygon == null) continue
        const ring = l.polygon
        expect(
          ring.length,
          `${l.name} polygon too short`,
        ).toBeGreaterThanOrEqual(3)
        for (const [lat, lng] of ring) {
          expect(
            Number.isFinite(lat) && Number.isFinite(lng),
            `${l.name} polygon has a non-finite coord`,
          ).toBe(true)
        }
        const [fLat, fLng] = ring[0]
        const [lLat, lLng] = ring[ring.length - 1]
        expect(
          fLat !== lLat || fLng !== lLng,
          `${l.name} polygon is a CLOSED ring (first point repeated at end) — drop the duplicate`,
        ).toBe(true)
      }
    })

    // Only in-play rows are eligible for the daily game (daily.ts filters on
    // `inPlay !== false`). A capped city keeps benched rows in the file with NO
    // difficulty, so "enriched" is judged over the IN-PLAY set, mirroring the
    // runtime predicate `playable.every(l => l.difficulty != null)`.
    const playable = data.locations.filter((l) => l.inPlay !== false)
    const benched = data.locations.filter((l) => l.inPlay === false)
    const playableWithDifficulty = playable.filter(
      (l) => l.difficulty != null,
    ).length
    const enriched =
      playable.length > 0 && playableWithDifficulty === playable.length

    it('difficulty is all-or-nothing across the in-play set', () => {
      // A partially-enriched in-play set would silently fall back to the legacy
      // category plan in production (daily.ts uses `.every()`), so the difficulty
      // data would be ignored without warning. Fail loudly instead.
      expect(
        playableWithDifficulty === 0 ||
          playableWithDifficulty === playable.length,
        `${city.id}: ${playableWithDifficulty}/${playable.length} in-play locations have a difficulty — must be all or none`,
      ).toBe(true)
    })

    it('benched (inPlay:false) rows carry no difficulty', () => {
      // The play cap strips difficulty from benched rows (they keep only fame),
      // so they never leak into the difficulty plan. See apply-difficulty.mjs.
      for (const l of benched) {
        expect(
          l.difficulty == null,
          `${l.name} is benched but has difficulty=${l.difficulty}`,
        ).toBe(true)
      }
    })

    it('difficulty, when used, is present and valid on every in-play location', () => {
      if (!enriched) return // city not yet run through the fame pass
      for (const l of playable) {
        expect(
          DIFFICULTIES.has(l.difficulty as string),
          `${l.name} difficulty=${l.difficulty}`,
        ).toBe(true)
      }
    })

    it('respects its playCap: in-play count = min(playCap, total)', () => {
      if (city.playCap == null) return
      const expected = Math.min(city.playCap, data.locations.length)
      expect(playable.length).toBe(expected)
    })

    it('its play set IS the most-famous rows: no benched row outranks an in-play one', () => {
      // The cap is a top-N-by-fame RANK, not a flag anyone sets by hand, so the
      // two sets must not interleave. They drift apart silently when rows are
      // added to a capped city (a new local-chain branch, say) without re-running
      // `apply-difficulty` — the row lands benched no matter how famous it is.
      // Ann Arbor benched 7 rows that outranked its in-play floor (fame 59
      // benched while fame-12 parks played) and State College 2, all from
      // chain-branch adds; Seattle benched 69 for a different reason — the
      // `byFameRank` tie-break landed after its file was last written.
      // Fame is a coarse 0-100 score, so equal-fame rows straddling the cut are
      // expected — `byFameRank` breaks those ties on review count, which the
      // shipped dataset does not carry. Only a STRICT inversion is the bug.
      if (city.playCap == null) return
      const benched = data.locations.filter((l) => l.inPlay === false)
      if (benched.length === 0) return
      const floor = Math.min(...playable.map((l) => l.fameScore ?? 0))
      const over = benched
        .filter((l) => (l.fameScore ?? 0) > floor)
        .map((l) => `${l.id} (${l.fameScore})`)
      expect(
        over,
        `${city.id}: benched rows outrank the in-play floor (fame ${floor}) — ` +
          `re-run \`node scripts/apply-difficulty.mjs ${city.id}\``,
      ).toEqual([])
    })

    it('fills a valid daily plan across dates', () => {
      for (const dateKey of ['2026-06-06', '2026-09-01', '2026-12-25']) {
        const picks = selectDailyLocations(
          data.locations,
          `${city.id}:${dateKey}`,
        )
        expect(picks).toHaveLength(5)
        expect(new Set(picks.map((p) => p.id)).size).toBe(5)
        if (enriched) {
          // Difficulty plan: two easy, two medium, one hard.
          expect(picks.map((p) => p.difficulty)).toEqual([
            'easy',
            'easy',
            'medium',
            'medium',
            'hard',
          ])
        } else {
          // Legacy category plan: cafe → restaurant → bar → landmark → wildcard.
          expect(picks[0].category).toBe('cafe')
          expect(picks[1].category).toBe('restaurant')
          expect(picks[2].category).toBe('bar')
          expect(FOOD.has(picks[3].category)).toBe(false)
        }
      }
    })
  })
}

describe('DAILY_OVERRIDES — integration', () => {
  it('every override ID resolves to an in-play location in its city dataset', () => {
    for (const [seed, ids] of Object.entries(DAILY_OVERRIDES)) {
      const cityId = seed.split(':')[0]
      const data = DATASETS[cityId]
      expect(
        data,
        `no dataset for city "${cityId}" (seed: "${seed}")`,
      ).toBeTruthy()
      const inPlayIds = new Set(
        data.locations.filter((l) => l.inPlay !== false).map((l) => l.id),
      )
      for (const id of ids) {
        expect(
          inPlayIds.has(id),
          `override "${seed}": id "${id}" not found in in-play locations`,
        ).toBe(true)
      }
    }
  })

  // Shape guard: an override must be exactly one full day's worth of DISTINCT
  // ids. A short/long list or a duplicate id would still "resolve" past the
  // existence check above (filter keeps duplicates), but produce a malformed
  // day — or, if short, silently fall through to the PRNG. Catch it here.
  it('every override is exactly ROUNDS_PER_DAY distinct ids', () => {
    for (const [seed, ids] of Object.entries(DAILY_OVERRIDES)) {
      expect(ids.length, `override "${seed}": wrong length`).toBe(
        ROUNDS_PER_DAY,
      )
      expect(
        new Set(ids).size,
        `override "${seed}": contains a duplicate id`,
      ).toBe(ids.length)
    }
  })

  // Cross-day uniqueness: a location should not be curated onto two different
  // days within the same city. The per-entry "distinct ids" guard above only
  // catches a repeat WITHIN a single day; a location reused across days (e.g.
  // the same easy pin on Wed and Sun) slips past it but plays as a stale repeat
  // for anyone who plays the streak. Guard per city so unrelated cities never
  // collide on a shared slug.
  it('never reuses a location across a city’s override days', () => {
    const seenByCity: Record<string, Map<string, string>> = {}
    for (const [seed, ids] of Object.entries(DAILY_OVERRIDES)) {
      const cityId = seed.split(':')[0]
      const seen = (seenByCity[cityId] ??= new Map())
      for (const id of ids) {
        const prev = seen.get(id)
        expect(
          prev,
          `${cityId}: id "${id}" appears on both "${prev}" and "${seed}"`,
        ).toBeUndefined()
        seen.set(id, seed)
      }
    }
  })

  // The bug that shipped (hurricane-bar incident, 2026-06-16): when ANY override
  // id fails to resolve, selectDailyLocations silently discards the WHOLE day's
  // curation and returns a random PRNG selection (daily.ts), warning only to the
  // console. This asserts the real selection path — fed the real DAILY_OVERRIDES
  // — returns each override VERBATIM and in order, i.e. the override is actually
  // USED, never silently dropped. Goes red the instant a committed override and
  // its dataset drift apart.
  it('selectDailyLocations returns each override verbatim (no silent PRNG fallback)', () => {
    for (const [seed, ids] of Object.entries(DAILY_OVERRIDES)) {
      const cityId = seed.split(':')[0]
      const data = DATASETS[cityId]
      const picks = selectDailyLocations(
        data.locations,
        seed,
        undefined,
        DAILY_OVERRIDES,
      )
      expect(
        picks.map((p) => p.id),
        `override "${seed}" was not used — selection fell back to the PRNG`,
      ).toEqual([...ids])
    }
  })
})

// The point-only-by-design ledger (data/point-only-by-design.json) records the
// in-play park/golf rows we DELIBERATELY leave without a polygon (sub-facilities
// or features with no distinct OSM boundary). It's the "checked off as done"
// signal: a city's polygons are complete when every in-play park/golf either has
// a polygon or is listed here. This guard keeps the ledger honest so it can't
// quietly drift — every listed id must still be a real, in-play park/golf that
// lacks a polygon (if one ever gets a polygon, drop it from the ledger).
describe('point-only-by-design ledger', () => {
  const POLY_CATS = new Set(['park', 'golf_course'])
  const cities = pointOnlyByDesign.cities as Record<
    string,
    Record<string, string>
  >

  for (const [cityId, entries] of Object.entries(cities)) {
    it(`${cityId}: every listed id is a real, in-play park/golf still lacking a polygon`, () => {
      const data = DATASETS[cityId]
      expect(data, `ledger names unknown city "${cityId}"`).toBeTruthy()
      const byId = new Map(data.locations.map((l) => [l.id, l]))
      for (const [id, reason] of Object.entries(entries)) {
        expect(reason, `${cityId}:${id} needs a reason`).toBeTruthy()
        const loc = byId.get(id)
        expect(loc, `${cityId}: ledger id "${id}" not in dataset`).toBeTruthy()
        if (!loc) continue
        expect(
          loc.inPlay !== false,
          `${cityId}: "${id}" is benched — the ledger is for in-play rows only`,
        ).toBe(true)
        expect(
          POLY_CATS.has(loc.category),
          `${cityId}: "${id}" is ${loc.category}, not a park/golf_course`,
        ).toBe(true)
        expect(
          !(Array.isArray(loc.polygon) && loc.polygon.length > 0),
          `${cityId}: "${id}" now HAS a polygon — remove it from the ledger`,
        ).toBe(true)
      }
    })
  }

  // Completeness: for every city flagged `complete`, the polygon backfill is
  // FINISHED — so every in-play park/golf must EITHER have a polygon or be
  // ledgered above. This is the "checked off as done" contract; it goes red if
  // a later dataset change adds an in-play park/golf to a done city without a
  // polygon (and without a ledger entry). All seven cities are currently in
  // `complete`; a city is only added once its backfill is finished and any
  // genuine point-only rows are ledgered.
  for (const cityId of pointOnlyByDesign.complete as string[]) {
    it(`${cityId}: is polygon-complete (every in-play park/golf has a polygon or is ledgered)`, () => {
      const data = DATASETS[cityId]
      expect(data, `complete names unknown city "${cityId}"`).toBeTruthy()
      const ledgered = new Set(Object.keys(cities[cityId] ?? {}))
      const gaps = data.locations.filter(
        (l) =>
          l.inPlay !== false &&
          POLY_CATS.has(l.category) &&
          !(Array.isArray(l.polygon) && l.polygon.length > 0) &&
          !ledgered.has(l.id),
      )
      expect(
        gaps.length,
        `${cityId}: ${gaps.length} in-play park/golf lack a polygon and aren't ledgered: ${gaps
          .map((g) => g.id)
          .join(', ')}`,
      ).toBe(0)
    })
  }
})
