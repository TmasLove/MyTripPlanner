/* Shared by the "Along the way" panel and its map pins: turn a scenic stop
   found along the route into an itinerary stop, at the cheapest point. */

import { useTrip, toast } from '../store'
import { bestInsertion, haversineKm } from './geo'
import { wikiUrl } from './corridor'
import { gmapsUrl } from './utils'
import i18n from '../i18n'

const CATEGORY = { viewpoint: 'park', waterfall: 'park', nature: 'park', museum: 'museum', history: 'attraction', attraction: 'attraction' }
const VISIT_MIN = { viewpoint: 20, waterfall: 45, nature: 60, museum: 90, history: 40, attraction: 60 }

export function poiLinks(p) {
  const out = []
  const w = wikiUrl(p.tags ?? {})
  if (w) out.push({ label: 'Wikipedia', url: w })
  const site = p.tags?.website || p.tags?.['contact:website']
  if (site && /^https?:\/\//.test(site)) out.push({ label: i18n.t('along.website'), url: site })
  out.push({ label: 'Google Maps', url: gmapsUrl(p.lat, p.lng) })
  return out
}

/* A stop found along a day's drive belongs to that day: the cheapest gap of
   that day's own route (from where the day starts to each of its stops), so
   it lands between the drive and where you sleep, not on the day before. */
function roadsideInsertion(trip, p) {
  const di = trip.days.findIndex((d) => d.id === p.dayId)
  if (di < 0) return null
  let entry = null
  for (let k = di - 1; k >= 0 && !entry; k--) {
    const located = trip.days[k].items.filter((it) => it.lat != null)
    if (located.length) entry = located[located.length - 1]
  }
  const day = trip.days[di]
  const nodes = day.items.map((it, i) => ({ it, i })).filter(({ it }) => it.lat != null)
  if (!nodes.length) return null
  const pt = [p.lat, p.lng]
  let best = null
  for (let k = 0; k < nodes.length; k++) {
    const a = k === 0 ? entry : nodes[k - 1].it
    if (!a) continue
    const b = nodes[k].it
    const added = haversineKm([a.lat, a.lng], pt) + haversineKm(pt, [b.lat, b.lng]) - haversineKm([a.lat, a.lng], [b.lat, b.lng])
    if (!best || added < best.added) best = { dayId: day.id, index: nodes[k].i, added }
  }
  return best
}

export function addPoiToTrip(trip, p) {
  const spot = roadsideInsertion(trip, p) ?? bestInsertion(trip, p)
  if (!spot) return
  const dayIndex = trip.days.findIndex((d) => d.id === spot.dayId)
  useTrip.getState().insertItemAt(spot.dayId, spot.index, {
    type: 'activity',
    title: p.name,
    time: '',
    dur: VISIT_MIN[p.kind] ?? 45,
    notes: p.tags?.description ?? '',
    links: poiLinks(p).filter((l) => l.label !== 'Google Maps'),
    must: false,
    done: false,
    lat: p.lat,
    lng: p.lng,
    imgs: [],
    noWiki: false,
    sug: null,
    price: 0,
    category: CATEGORY[p.kind] ?? 'attraction',
    osm: p.osm,
  })
  toast(i18n.t('toasts.addedOptimal', { n: dayIndex + 1 }))
}

const norm = (s) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').replace(/^the /, '').trim()

/* An item is this place if it was added from it (same OSM id), or if the
   user put it in by hand: same name (or one contains the other) within ~2 km. */
function sameAs(it, p) {
  if (it.osm) return it.osm === p.osm
  if (it.lat == null || it.lng == null) return false
  if (Math.abs(it.lat - p.lat) > 0.02 || Math.abs(it.lng - p.lng) > 0.025) return false
  const a = norm(it.title), b = norm(p.name)
  if (!a || !b) return false
  return a === b || (b.length >= 5 && a.includes(b)) || (a.length >= 5 && b.includes(a))
}

/* (poi) => boolean, built once per trip render */
export function inTripChecker(trip) {
  const ids = new Set()
  const manual = []
  for (const d of trip.days) for (const it of d.items) {
    if (it.osm) ids.add(it.osm)
    else if (it.lat != null && it.type !== 'drive' && it.type !== 'hotel') manual.push(it)
  }
  return (p) => ids.has(p.osm) || manual.some((it) => sameAs(it, p))
}

export function removePoiFromTrip(trip, p) {
  for (const d of trip.days) {
    const it = d.items.find((x) => x.type !== 'drive' && x.type !== 'hotel' && sameAs(x, p))
    if (it) {
      useTrip.getState().removeItem(d.id, it.id)
      toast(i18n.t('suggestions.removedToast'))
      return
    }
  }
}

export const TOP_STOPS = 6

/* a day's best few by notability and closeness, in driving order */
export function topStops(list, all = false) {
  if (all) return list
  return [...list].sort((a, b) => b.score - a.score).slice(0, TOP_STOPS).sort((a, b) => a.alongKm - b.alongKm)
}

/* the stops each day's list shows, all days together (for the map) */
export function visibleStops(pois, expanded = {}) {
  const byDay = new Map()
  for (const p of pois) {
    if (!byDay.has(p.dayId)) byDay.set(p.dayId, [])
    byDay.get(p.dayId).push(p)
  }
  return [...byDay].flatMap(([dayId, list]) => topStops(list, !!expanded[dayId]))
}
