/* Corridor search: scenic stops, landmarks and places to sleep along the
   road you actually drive. 100% free OpenStreetMap data through Overpass,
   no keys.

   Credits:
   - the line geometry (projection onto the route, simplification) is
     adapted from TREK, shared/src/roadtrip/corridor.ts — AGPL-3.0, the same
     licence as this project — https://github.com/liketrek/TREK
   - the Overpass mirror list, the staggered retry and the OSM tag → kind
     table follow trip-map-skill (MIT) —
     https://github.com/ashmitmittal/trip-map-skill */

import { haversineKm } from './geo'

const KM_PER_DEG = 111.32
const toRad = (d) => (d * Math.PI) / 180

/* ---------- line geometry ([lat, lng] arrays, like the rest of the app) ---------- */

function projectOnSegment(p, a, b) {
  const kx = KM_PER_DEG * Math.cos(toRad((a[0] + b[0]) / 2))
  const ax = a[1] * kx, ay = a[0] * KM_PER_DEG
  const bx = b[1] * kx, by = b[0] * KM_PER_DEG
  const px = p[1] * kx, py = p[0] * KM_PER_DEG
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-12) return { d: Math.hypot(px - ax, py - ay), t: 0 }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
  return { d: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t }
}

/* where p meets the line: how far off it is, and how far into the drive */
export function projectOntoLine(p, line) {
  let best = Infinity
  let along = 0
  let run = 0
  for (let i = 0; i < line.length - 1; i++) {
    const seg = haversineKm(line[i], line[i + 1])
    const { d, t } = projectOnSegment(p, line[i], line[i + 1])
    if (d < best) { best = d; along = run + t * seg }
    run += seg
  }
  return { offKm: best, alongKm: along }
}

export function lineLengthKm(line) {
  let km = 0
  for (let i = 0; i < line.length - 1; i++) km += haversineKm(line[i], line[i + 1])
  return km
}

/* the point `km` into the line */
export function pointAlong(line, km) {
  let run = 0
  for (let i = 0; i < line.length - 1; i++) {
    const seg = haversineKm(line[i], line[i + 1])
    if (run + seg >= km) {
      const t = seg ? (km - run) / seg : 0
      return [line[i][0] + (line[i + 1][0] - line[i][0]) * t, line[i][1] + (line[i + 1][1] - line[i][1]) * t]
    }
    run += seg
  }
  return line[line.length - 1]
}

/* Bounding boxes that together cover the line plus widthKm on each side,
   none wider than maxSpanDeg: bbox queries hit Overpass's spatial index
   directly, far cheaper than an around-a-linestring filter (TREK's approach). */
export function corridorTiles(line, widthKm, maxSpanDeg = 0.3) {
  if (!line.length) return []
  const padLat = widthKm / KM_PER_DEG
  const padded = (b) => {
    const padLng = padLat / Math.max(0.2, Math.cos(toRad((b.n + b.s) / 2)))
    return { s: b.s - padLat, n: b.n + padLat, w: b.w - padLng, e: b.e + padLng }
  }
  /* densify so no step jumps a whole tile */
  const pts = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]]
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / (maxSpanDeg / 2)))
    for (let k = 1; k <= steps; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps])
  }
  const tiles = []
  let cur = null
  let prev = null
  for (const p of pts) {
    if (!cur) { cur = { s: p[0], n: p[0], w: p[1], e: p[1] }; prev = p; continue }
    const next = { s: Math.min(cur.s, p[0]), n: Math.max(cur.n, p[0]), w: Math.min(cur.w, p[1]), e: Math.max(cur.e, p[1]) }
    const g = padded(next)
    if (g.n - g.s > maxSpanDeg || g.e - g.w > maxSpanDeg) {
      tiles.push(padded(cur))
      cur = { s: Math.min(prev[0], p[0]), n: Math.max(prev[0], p[0]), w: Math.min(prev[1], p[1]), e: Math.max(prev[1], p[1]) }
    } else cur = next
    prev = p
  }
  if (cur) tiles.push(padded(cur))
  return tiles
}

/* Douglas–Peucker, iterative (long routes have tens of thousands of points) */
export function simplifyLine(line, tolKm) {
  if (line.length < 3) return line.slice()
  const keep = new Uint8Array(line.length)
  keep[0] = keep[line.length - 1] = 1
  const stack = [[0, line.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    let max = -1, idx = -1
    for (let i = a + 1; i < b; i++) {
      const { d } = projectOnSegment(line[i], line[a], line[b])
      if (d > max) { max = d; idx = i }
    }
    if (max > tolKm) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return line.filter((_, i) => keep[i])
}

/* ---------- Overpass (public mirrors, staggered: polite but resilient) ---------- */

const MIRRORS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

/* First mirror right away; the next one joins only if nobody answered within
   a few seconds. First valid answer wins and cancels the rest. */
export async function overpass(query, { timeoutMs = 75_000, staggerMs = 5000 } = {}) {
  const ctrls = MIRRORS.map(() => new AbortController())
  const timers = []
  let done = false
  const attempt = (url, i) =>
    new Promise((resolve, reject) => {
      timers.push(setTimeout(async () => {
        if (done) return reject(new Error('settled'))
        try {
          const r = await fetch(url, {
            method: 'POST',
            body: new URLSearchParams({ data: query }),
            signal: ctrls[i].signal,
          })
          if (!r.ok) throw new Error(`HTTP ${r.status}`)
          const j = await r.json()
          if (!Array.isArray(j.elements) || /runtime error/i.test(j.remark ?? '')) throw new Error(j.remark || 'no data')
          resolve(j)
        } catch (e) { reject(e) }
      }, i * staggerMs))
    })
  const overall = setTimeout(() => ctrls.forEach((c) => c.abort()), timeoutMs)
  try {
    const j = await Promise.any(MIRRORS.map(attempt))
    return j
  } catch {
    return null
  } finally {
    done = true
    clearTimeout(overall)
    timers.forEach(clearTimeout)
    ctrls.forEach((c) => c.abort())
  }
}

/* ---------- scenic categories ---------- */

/* svg paths are lucide-style icons for the Leaflet pins */
export const SCENIC = {
  viewpoint: {
    color: '#0284c7',
    q: ['["tourism"="viewpoint"]'],
    svg: '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
  },
  waterfall: {
    color: '#0891b2',
    q: ['["waterway"="waterfall"]'],
    svg: '<path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"/>',
  },
  nature: {
    color: '#059669',
    q: [
      '["boundary"="national_park"]',
      '["leisure"="nature_reserve"]',
      '["boundary"="protected_area"]["name"~"Park|Forest|Recreation|Preserve|Gorge|Wilderness|Refuge",i]',
    ],
    area: true,
    svg: '<path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17ZM12 22v-3"/>',
  },
  history: {
    color: '#b45309',
    q: [
      '["historic"~"^(monument|memorial|castle|fort|battlefield|ruins|archaeological_site|ship|mine|manor)$"]',
      '["man_made"="lighthouse"]',
    ],
    svg: '<path d="M3 22h18M6 18v-7m4 7v-7m4 7v-7m4 7v-7M12 2l8 5H4z"/>',
  },
  museum: {
    color: '#d97706',
    q: ['["tourism"="museum"]'],
    svg: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  },
  attraction: {
    color: '#7c3aed',
    q: ['["tourism"~"^(attraction|theme_park|zoo|aquarium)$"]'],
    svg: '<circle cx="12" cy="12" r="4"/><path d="M12 2v4m6.8-1.2-2.9 2.9M22 12h-4m1.2 6.8-2.9-2.9M12 22v-4m-6.8 1.2 2.9-2.9M2 12h4M4.8 5.2l2.9 2.9"/>',
  },
}
export const SCENIC_KEYS = Object.keys(SCENIC)

function kindOf(tags) {
  if (tags.tourism === 'viewpoint') return 'viewpoint'
  if (tags.waterway === 'waterfall') return 'waterfall'
  if (tags.boundary || tags.leisure === 'nature_reserve') return 'nature'
  if (tags.tourism === 'museum') return 'museum'
  if (tags.historic || tags.man_made === 'lighthouse') return 'history'
  return 'attraction'
}

/* how much a stop is worth a detour: notability first (a Wikipedia/Wikidata
   entry is the best free signal there is), then how close it is */
function score(p, widthKm) {
  const t = p.tags
  let s = 0
  if (t.wikidata) s += 3
  if (t.wikipedia) s += 2
  if (t.website || t['contact:website']) s += 1
  if (p.kind === 'viewpoint' || p.kind === 'waterfall') s += 1.5
  if (p.kind === 'nature') s += 1
  if (t.historic === 'manor') s -= 1
  s -= (p.offKm / Math.max(1, widthKm)) * 1.5
  return s
}

export function wikiUrl(tags) {
  const w = tags.wikipedia
  if (!w) return null
  const m = w.match(/^([a-z-]+):(.+)$/)
  return m ? `https://${m[1]}.wikipedia.org/wiki/${encodeURIComponent(m[2].replace(/ /g, '_'))}` : null
}

/* ---------- caching ---------- */

const CACHE_KEY = 'corridor.v2'
let cache = null
function loadCache() {
  if (!cache) {
    try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') } catch { cache = {} }
  }
  return cache
}
function saveCache() {
  try {
    const keys = Object.keys(cache)
    if (keys.length > 16) keys.slice(0, keys.length - 16).forEach((k) => delete cache[k])
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch { /* quota: memory cache still works */ }
}
function hashOf(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

const elCoord = (e) => (e.lat != null ? [e.lat, e.lon] : e.center ? [e.center.lat, e.center.lon] : null)

/**
 * Named scenic places within `widthKm` of the driven line.
 * Returns [{ id, osm, name, kind, lat, lng, offKm, alongKm, detourKm, detourMin, tags, score }]
 * sorted by position along the drive. Null when every Overpass mirror failed.
 */
export async function searchAlongLine(line, { widthKm = 8, kinds = SCENIC_KEYS, onProgress } = {}) {
  if (line.length < 2 || !kinds.length) return []
  const simple = simplifyLine(line, Math.max(0.6, widthKm / 6))
  const key = hashOf(JSON.stringify([simple.map((p) => p.map((v) => v.toFixed(3))), widthKm, [...kinds].sort()]))
  const c = loadCache()
  if (c[key]) return c[key]

  /* a few tiles per request: small enough to answer fast, few enough to be polite */
  const tiles = corridorTiles(simple, widthKm)
  const PER = 4
  const chunks = []
  for (let i = 0; i < tiles.length; i += PER) chunks.push(tiles.slice(i, i + PER))
  const filters = kinds.flatMap((k) => SCENIC[k].q)

  const seen = new Map()
  for (let ci = 0; ci < chunks.length; ci++) {
    onProgress?.(ci, chunks.length)
    const boxes = chunks[ci].map((b) => `(${b.s.toFixed(4)},${b.w.toFixed(4)},${b.n.toFixed(4)},${b.e.toFixed(4)})`)
    const q = `[out:json][timeout:60];(${boxes.flatMap((bx) => filters.map((f) => `nwr${bx}${f}["name"];`)).join('')});out center tags 900;`
    const data = await overpass(q)
    if (!data) {
      if (ci === 0) return null
      continue
    }
    for (const e of data.elements) {
      const pt = elCoord(e)
      if (!pt || !e.tags?.name) continue
      const id = `${e.type}/${e.id}`
      /* the same place mapped as a node and as an area: keep one */
      const dupKey = `${e.tags.name.toLowerCase()}|${pt[0].toFixed(2)}|${pt[1].toFixed(2)}`
      if (seen.has(dupKey)) continue
      seen.set(dupKey, { id, e, pt })
    }
  }

  const out = []
  for (const { id, e, pt } of seen.values()) {
    const kind = kindOf(e.tags)
    const { offKm, alongKm } = projectOntoLine(pt, line)
    /* an area's centre can sit far inside a park the road only grazes */
    const limit = SCENIC[kind].area ? widthKm * 4 : widthKm * 1.15
    if (offKm > limit) continue
    const detourKm = Math.round(offKm * 2 * 1.3 * 10) / 10
    const p = {
      id, osm: id, name: e.tags.name, kind,
      lat: +pt[0].toFixed(5), lng: +pt[1].toFixed(5),
      offKm: Math.round(offKm * 10) / 10, alongKm: Math.round(alongKm),
      detourKm,
      /* back roads off the highway: ~55 km/h average */
      detourMin: Math.round((detourKm / 55) * 60),
      tags: pickTags(e.tags),
    }
    p.score = score(p, widthKm)
    out.push(p)
  }
  out.sort((a, b) => a.alongKm - b.alongKm)
  c[key] = out
  saveCache()
  return out
}

function pickTags(t) {
  const keep = ['wikipedia', 'wikidata', 'website', 'contact:website', 'description', 'ele', 'opening_hours',
    'fee', 'historic', 'tourism', 'operator', 'addr:city', 'addr:state', 'stars', 'phone', 'contact:phone']
  const o = {}
  for (const k of keep) if (t[k]) o[k] = t[k]
  return o
}

/* ---------- places to sleep near a night stop (free, real names, no prices) ---------- */

const LODGING_KINDS = 'hotel|motel|guest_house|chalet|apartment|hostel|camp_site|alpine_hut'

export async function searchLodgingNear({ lat, lng }, radiusKm = 12) {
  const key = hashOf(`lodging|${lat.toFixed(3)}|${lng.toFixed(3)}|${radiusKm}`)
  const c = loadCache()
  if (c[key]) return c[key]
  const q = `[out:json][timeout:30];nwr(around:${Math.round(radiusKm * 1000)},${lat},${lng})["tourism"~"^(${LODGING_KINDS})$"]["name"];out center tags 150;`
  const data = await overpass(q, { timeoutMs: 45_000 })
  if (!data) return null
  const out = []
  const names = new Set()
  for (const e of data.elements) {
    const pt = elCoord(e)
    if (!pt) continue
    const t = e.tags
    const nk = t.name.toLowerCase()
    if (names.has(nk)) continue
    names.add(nk)
    out.push({
      id: `${e.type}/${e.id}`,
      name: t.name,
      kind: t.tourism,
      stars: Number(t.stars) || null,
      website: t.website || t['contact:website'] || null,
      phone: t.phone || t['contact:phone'] || null,
      rooms: Number(t.rooms) || null,
      lat: +pt[0].toFixed(5),
      lng: +pt[1].toFixed(5),
      distKm: Math.round(haversineKm([lat, lng], pt) * 10) / 10,
    })
  }
  /* better-documented places first, then the closest */
  const rank = (p) => (p.website ? 2 : 0) + (p.stars ? 1 : 0) + (p.phone ? 0.5 : 0) - p.distKm / radiusKm
  out.sort((a, b) => rank(b) - rank(a))
  c[key] = out
  saveCache()
  return out
}
