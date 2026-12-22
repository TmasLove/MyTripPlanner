import i18n from '../i18n'
import { simplifyLine, overpass } from './corridor'
/* Geo helpers: distances, optimal insertion of a stop, free road routing (OSRM) */

export function haversineKm([lat1, lng1], [lat2, lng2]) {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

/**
 * Find the cheapest place to insert a new stop into the whole trip.
 * The trip is treated as one continuous chain of located stops (day after day);
 * for every gap we compute the extra distance the detour adds, and return the
 * day + item-array index of the best gap.
 */
export function bestInsertion(trip, point) {
  const chain = [] // { dayId, itemIndex, coord }
  trip.days.forEach((day) => {
    day.items.forEach((it, itemIndex) => {
      if (it.lat != null) chain.push({ dayId: day.id, itemIndex, coord: [it.lat, it.lng] })
    })
  })
  if (!chain.length) {
    const day = trip.days[0]
    return day ? { dayId: day.id, index: day.items.length, addedKm: 0 } : null
  }

  const p = [point.lat, point.lng]
  let best = null
  for (let k = 0; k < chain.length - 1; k++) {
    const a = chain[k]
    const b = chain[k + 1]
    const addedKm = haversineKm(a.coord, p) + haversineKm(p, b.coord) - haversineKm(a.coord, b.coord)
    if (best && addedKm >= best.addedKm) continue
    /* same-day gap → insert right after a; day boundary → attach to the nearer side */
    let dayId, index
    if (a.dayId === b.dayId || haversineKm(a.coord, p) <= haversineKm(p, b.coord)) {
      dayId = a.dayId
      index = a.itemIndex + 1
    } else {
      dayId = b.dayId
      index = b.itemIndex
    }
    best = { dayId, index, addedKm }
  }
  /* ends of the chain */
  const endpoints = [
    { node: chain[0], index: chain[0].itemIndex, addedKm: haversineKm(chain[0].coord, p) * 2 },
    { node: chain[chain.length - 1], index: chain[chain.length - 1].itemIndex + 1, addedKm: haversineKm(chain[chain.length - 1].coord, p) * 2 },
  ]
  for (const e of endpoints) {
    if (!best || e.addedKm < best.addedKm) best = { dayId: e.node.dayId, index: e.index, addedKm: e.addedKm }
  }
  return { ...best, addedKm: Math.round(best.addedKm) }
}

/**
 * Per-day coordinate chains forming one continuous round trip:
 * each day's leg starts where the previous located day ended (wrapping,
 * so day 1 begins at the end of the last day and the loop closes).
 */
export function chainedDayCoords(trip) {
  const layers = trip.days.map((day) => ({
    day,
    pts: day.items.filter((it) => it.lat != null).map((it) => [it.lat, it.lng]),
  }))
  const withPts = layers.filter((l) => l.pts.length > 0)
  return layers.map((l) => {
    const pos = withPts.indexOf(l)
    if (pos === -1 || withPts.length < 2) return { dayId: l.day.id, coords: l.pts }
    const prev = withPts[(pos - 1 + withPts.length) % withPts.length]
    return { dayId: l.day.id, coords: [prev.pts[prev.pts.length - 1], ...l.pts] }
  })
}

/* straight-line day length × road factor — fallback when OSRM hasn't answered */
export function estimateDayKm(coords) {
  let km = 0
  for (let i = 0; i < coords.length - 1; i++) km += haversineKm(coords[i], coords[i + 1])
  return km * 1.25
}

/* per-leg travel estimate for the agent: real routing for car/bus/walk,
   great-circle distance for train/plane/boat (times must be web-verified) */
export async function estimateTravel(from, to, mode) {
  const pair = [[from.lat, from.lng], [to.lat, to.lng]]
  if (mode === 'car' || mode === 'bus') {
    const r = await fetchRoadRoute(pair, 'driving')
    if (r) return { mode, km: Math.round(r.km * 10) / 10, minutes: Math.round(r.min), source: 'osrm-driving' }
  }
  if (mode === 'walk') {
    const r = await fetchRoadRoute(pair, 'foot')
    if (r) return { mode, km: Math.round(r.km * 10) / 10, minutes: Math.round(r.min), source: 'osrm-foot' }
    const km = haversineKm(pair[0], pair[1]) * 1.3
    return { mode, km: Math.round(km * 10) / 10, minutes: Math.round((km / 4.7) * 60), source: 'stima-4.7km/h' }
  }
  const km = haversineKm(pair[0], pair[1])
  return {
    mode,
    km: Math.round(km),
    minutes: null,
    source: 'distanza in linea d’aria',
    note: 'Durata non stimabile senza orari reali: verifica con una ricerca web (treni/voli/traghetti).',
  }
}

/* ---------- place search (Nominatim, free) ---------- */

export async function searchPlaces(q) {
  const r = await fetch(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=${i18n.language}&q=${encodeURIComponent(q)}`,
  )
  if (!r.ok) return []
  const data = await r.json()
  return data.map((p) => ({
    lat: +(+p.lat).toFixed(5),
    lng: +(+p.lon).toFixed(5),
    name: p.display_name,
    short: p.display_name.split(',')[0],
  }))
}

/* ---------- turn-by-turn directions (OSRM, free) ---------- */

const MOD_IT = {
  left: 'a sinistra',
  right: 'a destra',
  'slight left': 'leggermente a sinistra',
  'slight right': 'leggermente a destra',
  'sharp left': 'decisamente a sinistra',
  'sharp right': 'decisamente a destra',
  straight: 'dritto',
  uturn: 'con inversione a U',
}

function stepText(s) {
  const type = s.maneuver?.type
  const mod = MOD_IT[s.maneuver?.modifier] ?? ''
  const name = s.name ? ` su ${s.name}` : ''
  switch (type) {
    case 'depart': return `Parti${name}`
    case 'arrive': return 'Arrivo a destinazione'
    case 'new name': return `Continua${name}`
    case 'merge': return `Immettiti ${mod}${name}`.trim()
    case 'on ramp': return `Prendi la rampa${name ? ` verso${name.slice(3)}` : ''}`
    case 'off ramp': return `Prendi l'uscita${name ? ` verso${name.slice(3)}` : ''}`
    case 'fork': return `Al bivio tieni ${mod}${name}`.trim()
    case 'roundabout':
    case 'rotary': return `Alla rotonda prendi la ${s.maneuver?.exit ?? 1}ª uscita${name}`
    case 'exit roundabout': return `Esci dalla rotonda${name}`
    case 'continue': return `Prosegui ${mod}${name}`.trim()
    case 'end of road': return `A fine strada svolta ${mod}${name}`.trim()
    case 'turn': return `Svolta ${mod}${name}`.trim()
    default: return `Prosegui${name}`
  }
}

export async function fetchDirections(a, b) {
  const url =
    `https://router.project-osrm.org/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}` +
    `?overview=full&geometries=geojson&steps=true`
  const r = await fetch(url)
  if (!r.ok) return null
  const data = await r.json()
  const route = data?.routes?.[0]
  if (!route?.geometry?.coordinates) return null
  return {
    latlngs: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    km: route.distance / 1000,
    min: route.duration / 60,
    steps: (route.legs?.[0]?.steps ?? []).map((s) => ({
      text: stepText(s),
      km: s.distance / 1000,
    })),
  }
}

/* ---------- overnight towns (OpenStreetMap, free) ---------- */

/* A real place to sleep near a point on the route: the town or city within
   ~25 km that best balances size (more motels) against the detour, from
   OpenStreetMap; if none, whatever Nominatim calls the spot. Returns
   { name: "Ocala, FL", lat, lng } or null. */
export async function reverseTown(lat, lng) {
  let best = null
  try {
    const q = `[out:json][timeout:20];node(around:25000,${lat},${lng})["place"~"^(city|town)$"]["name"];out tags center 40;`
    const ask = () => overpass(q, { timeoutMs: 20_000, staggerMs: 1500 })
    const data = await ask() ?? await ask() // busy mirrors: worth a second try, the fallback can be a county
    for (const el of data?.elements ?? []) {
      const pop = parseInt(String(el.tags.population ?? '').replace(/[^0-9]/g, ''), 10) || (el.tags.place === 'city' ? 50_000 : 5000)
      const km = haversineKm([lat, lng], [el.lat, el.lon])
      const score = Math.log10(pop) - km / 8
      if (!best || score > best.score) best = { score, name: el.tags.name, lat: el.lat, lng: el.lon }
    }
  } catch { /* Overpass busy: fall back to Nominatim below */ }
  try {
    const at = best ?? { lat, lng }
    const r = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=${best ? 5 : 14}&addressdetails=1&accept-language=${i18n.language}&lat=${at.lat}&lon=${at.lng}`,
    )
    const d = r.ok ? await r.json() : {}
    const a = d.address ?? {}
    const region = (a['ISO3166-2-lvl4'] ?? '').split('-')[1] || a.state
    const town = best?.name || a.city || a.town || a.village || a.hamlet || a.municipality || a.county
    if (!town) return null
    return { name: region ? `${town}, ${region}` : town, lat: +(+at.lat).toFixed(5), lng: +(+at.lng).toFixed(5) }
  } catch {
    return best ? { name: best.name, lat: +best.lat.toFixed(5), lng: +best.lng.toFixed(5) } : null
  }
}

/* ---------- main roads of a route ("I 75 → I 24") ---------- */

/* steps/maneuvers → the few roads that carry most of the distance, in the
   order you drive them */
function mainRoads(parts) {
  const byName = new Map()
  let order = 0
  for (const part of parts) {
    /* "I 24; I 40": concurrent routes, keep the first */
    const name = part.name?.split(';')[0].trim()
    const km = part.km
    if (!name) continue
    const cur = byName.get(name) ?? { name, km: 0, order: order++ }
    cur.km += km
    byName.set(name, cur)
  }
  const total = [...byName.values()].reduce((s, r) => s + r.km, 0)
  return [...byName.values()]
    .filter((r) => r.km >= Math.max(3, total * 0.08))
    .sort((a, b) => b.km - a.km)
    .slice(0, 4)
    .sort((a, b) => a.order - b.order)
    .map((r) => r.name)
}

/* drop points that bend the line by < 15 m and round to ~1 m: a long
   interstate leg shrinks ~10×, so the localStorage cache keeps more routes */
const thin = (line) => simplifyLine(line, 0.015).map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)])

/* Valhalla encodes shapes with 6-digit precision */
function decodePolyline6(str) {
  const out = []
  let i = 0, lat = 0, lng = 0
  while (i < str.length) {
    for (const which of [0, 1]) {
      let b, shift = 0, result = 0
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20)
      const d = result & 1 ? ~(result >> 1) : result >> 1
      if (which === 0) lat += d
      else lng += d
    }
    out.push([lat / 1e6, lng / 1e6])
  }
  return out
}

/* Scenic routing on the FOSSGIS Valhalla server (free, no key): the same
   engine TREK uses, told to avoid motorways and tolls where it reasonably
   can. Seasonal closures (snow, ice) are NOT known to it. */
async function valhallaScenic(coords) {
  const body = {
    locations: coords.map(([lat, lng]) => ({ lat, lon: lng })),
    costing: 'auto',
    costing_options: { auto: { use_highways: 0.1, use_tolls: 0.2 } },
    directions_type: 'maneuvers',
    units: 'kilometers',
  }
  const r = await fetch(`https://valhalla1.openstreetmap.de/route?json=${encodeURIComponent(JSON.stringify(body))}`)
  if (!r.ok) return null
  const data = await r.json()
  const legs = data?.trip?.legs
  if (!legs?.length) return null
  const latlngs = legs.flatMap((l) => decodePolyline6(l.shape))
  const parts = legs.flatMap((l) => (l.maneuvers ?? []).map((m) => ({ name: m.street_names?.[0], km: m.length ?? 0 })))
  return {
    latlngs: thin(latlngs),
    km: data.trip.summary.length,
    min: data.trip.summary.time / 60,
    via: mainRoads(parts),
    engine: 'valhalla',
  }
}

/* ---------- free road routing via the public OSRM demo server ---------- */

const OSRM_CACHE_KEY = 'osrm.v4'
let memCache = null
function loadCache() {
  if (!memCache) {
    try { memCache = JSON.parse(localStorage.getItem(OSRM_CACHE_KEY) || '{}') } catch { memCache = {} }
  }
  return memCache
}
function saveCache() {
  try {
    const keys = Object.keys(memCache)
    /* keep the cache bounded */
    if (keys.length > 60) keys.slice(0, keys.length - 60).forEach((k) => delete memCache[k])
    localStorage.setItem(OSRM_CACHE_KEY, JSON.stringify(memCache))
  } catch { /* quota — ignore */ }
}

let queue = Promise.resolve()

/* OSRM endpoints per profile: driving on the official demo, walking on FOSSGIS */
const OSRM_BASES = {
  driving: 'https://router.project-osrm.org/route/v1/driving',
  foot: 'https://routing.openstreetmap.de/routed-foot/route/v1/driving',
}

/**
 * Road-following route through the given [lat,lng] waypoints.
 * Returns { latlngs, km, min, via } or null on failure (caller falls back to straight lines).
 * `style` 'scenic' (driving only) prefers back roads via Valhalla and falls
 * back to the fastest OSRM route if Valhalla doesn't answer (then `scenicFallback`).
 * Cached in localStorage; requests are queued to be gentle with the demo servers.
 */
export function fetchRoadRoute(coords, profile = 'driving', style = 'fastest') {
  if (coords.length < 2) return Promise.resolve(null)
  const scenic = style === 'scenic' && profile === 'driving'
  const key = `${profile === 'foot' ? 'f:' : ''}${scenic ? 's:' : ''}` + coords.map((c) => `${c[0].toFixed(4)},${c[1].toFixed(4)}`).join(';')
  const cache = loadCache()
  if (cache[key]) return Promise.resolve(cache[key])

  const run = async () => {
    if (scenic) {
      const v = await valhallaScenic(coords).catch(() => null)
      if (v) {
        cache[key] = v
        saveCache()
        return v
      }
    }
    const path = coords.map(([lat, lng]) => `${lng},${lat}`).join(';')
    const url = `${OSRM_BASES[profile] ?? OSRM_BASES.driving}/${path}?overview=full&geometries=geojson&steps=true`
    const r = await fetch(url)
    if (!r.ok) return null
    const data = await r.json()
    const route = data?.routes?.[0]
    if (!route?.geometry?.coordinates) return null
    const parts = (route.legs ?? []).flatMap((l) => (l.steps ?? []).map((s) => ({ name: s.ref || s.name, km: s.distance / 1000 })))
    const result = {
      latlngs: thin(route.geometry.coordinates.map(([lng, lat]) => [lat, lng])),
      km: route.distance / 1000,
      min: route.duration / 60,
      via: mainRoads(parts),
      ...(scenic ? { scenicFallback: true } : {}),
    }
    /* a failed scenic try is not cached: Valhalla may answer next time */
    if (!scenic) {
      cache[key] = result
      saveCache()
    }
    return result
  }

  const p = queue.then(run).catch(() => null)
  queue = p.then(() => new Promise((res) => setTimeout(res, 350)))
  return p
}
