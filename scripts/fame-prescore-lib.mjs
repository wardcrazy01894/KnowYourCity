// Pure logic for the fame PRE-score (scripts/fame-prescore.mjs): decide which
// rows of a raw OSM pull can be scored from free, measured signals — so the
// web-research agents are spent only on rows that need them.
//
// Why: a historic city's `historic=*` / wikidata pull is dominated by National
// Register houses and address-named listings (Richmond: ~390 of 1254 rows).
// Nobody can place "2510 E. Franklin Street" on a map from its name and there
// is nothing to look up about whether it is "open". Wikipedia pageviews (free,
// no key) measure how little-known such a row is far better than an agent's
// guess. Everything a player might plausibly be asked — and every business,
// whose status goes stale — still goes to research.

/** Monthly Wikipedia views below which a landmark is scored without research. */
export const LOW_VIEWS = 150

const STREET =
  '(street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|place|pl|way|terrace|alley|row|highway|hwy|turnpike|pike)'
const ADDRESS = new RegExp(
  `^\\d+[a-z]?(-\\d+)?\\s+((n|s|e|w|north|south|east|west)\\.?\\s+)?[\\w.' ]+?\\s+${STREET}\\.?$`,
  'i',
)

/** True when a "name" is just a street address ("2510 E. Franklin Street"). */
export function isAddressName(name) {
  return ADDRESS.test(String(name).trim())
}

const RESIDENCE =
  /\b(house|residence|rowhouses?|townhouses?|cottages?|carriage house)$/i
const BARE_ADDRESS =
  /^\d+\s+((n|s|e|w|north|south|east|west)\.?\s+[\w.]+|\d+(st|nd|rd|th))$/i
const EMBEDDED_ADDRESS = /\b\d{3,5}\s+(n|s|e|w|north|south|east|west)\.?\s+\w+/i

/**
 * True when a landmark's name marks it as a private-building register listing
 * rather than a place people know: "Crump Double House", "J.L. Cobb
 * Residence", "2715 E. Grace", "Adams Row 2310 E. Marshall Street". Only used
 * for rows with NO Wikipedia article — a house with one (Agecroft Hall, the
 * Wickham House) is judged by its views or by research instead.
 */
export function isListingName(name) {
  const n = String(name).trim()
  return (
    isAddressName(n) ||
    RESIDENCE.test(n) ||
    BARE_ADDRESS.test(n) ||
    EMBEDDED_ADDRESS.test(n)
  )
}

/**
 * Map average monthly Wikipedia views onto the 0-100 fame scale, by decade:
 * 10 → 8, 100 → 26, 1000 → 44, 10k → 62, 100k → 80. Only the low end is ever
 * used as a final score (see prescore); higher numbers are a hint to research.
 */
export function fameFromViews(views) {
  const v = Math.max(Number(views) || 0, 1)
  return Math.max(0, Math.min(100, Math.round(8 + 18 * Math.log10(v / 10))))
}

/**
 * A finished fame record for a row that needs no research, or `null` if it
 * does. `wiki` is `{ article?, views? }` for the row (views = monthly average).
 * Only the `landmark` category (the wikidata/`historic=*` bucket) is eligible.
 */
export function prescore(loc, wiki = {}) {
  if (loc.category !== 'landmark') return null
  const base = {
    id: loc.id,
    status: 'open',
    currentName: '',
    reviewCount: 0,
    isNationalChain: false,
  }
  if (isAddressName(loc.name))
    return {
      ...base,
      fameScore: 3,
      hasWikipedia: Boolean(wiki.article),
      statusNote:
        'pre-scored: a street address as a name (historic listing); not web-researched',
    }
  if (!wiki.article && isListingName(loc.name))
    return {
      ...base,
      fameScore: 5,
      hasWikipedia: false,
      statusNote:
        'pre-scored: private-building historic listing with no Wikipedia article; not web-researched',
    }
  if (wiki.article && Number.isFinite(wiki.views) && wiki.views < LOW_VIEWS)
    return {
      ...base,
      fameScore: fameFromViews(wiki.views),
      hasWikipedia: true,
      statusNote: `pre-scored from Wikipedia pageviews (~${Math.round(wiki.views)}/mo); not web-researched`,
    }
  return null
}

/**
 * Partition a city's rows into `prescored` fame records and research `tuples`
 * (`[id, name, category]`, the shape gen-fame-workflow.mjs takes). A researched
 * row with a Wikipedia article carries its view count in the category slot, so
 * independent batches calibrate against the same measured number.
 */
export function splitForResearch(locations, wikiById = {}) {
  const prescored = []
  const tuples = []
  for (const loc of locations) {
    const wiki = wikiById[loc.id] || {}
    const done = prescore(loc, wiki)
    if (done) {
      prescored.push(done)
      continue
    }
    const hint =
      wiki.article && Number.isFinite(wiki.views)
        ? ` (Wikipedia ~${Math.round(wiki.views)} views/mo)`
        : ''
    tuples.push([loc.id, loc.name, loc.category + hint])
  }
  return { prescored, tuples }
}
