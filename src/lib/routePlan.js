/* "Your route": a road trip typed as places (any address, town or landmark,
   looked up on OpenStreetMap's free Nominatim), turned back into days.

   route = {
     start: { label, town, lat, lng },
     stops: [{ label, town, lat, lng, nights }],   // nights 0 = pass through
   }

   buildRouteDays() drives it leg by leg against the trip's daily limit,
   sleeps in a real town when a leg runs long, and carries over what was
   already planned (activities, booked stays, drive notes) at every place
   that is still on the route. */

import i18n from '../i18n'
import { fetchRoadRoute, reverseTown, haversineKm, bestInsertion } from './geo'
import { pointAlong, lineLengthKm } from './corridor'
import { stayGroups } from './stays'
import { DAY_COLORS, uid } from './utils'

/* ---------- looking places up ---------- */

function regionOf(a) {
  if (a.country_code === 'us') return (a['ISO3166-2-lvl4'] ?? '').split('-')[1] || a.state || ''
  return a.state || a.country || ''
}

const TOWN_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'municipality', 'suburb', 'county', 'state', 'country'])

function toPlace(p) {
  const a = p.address ?? {}
  const city = a.city || a.town || a.village || a.hamlet || a.municipality || a.suburb || a.county || ''
  const region = regionOf(a)
  const town = [city || p.name, region].filter(Boolean).join(', ')
  const street = a.road ? [a.house_number, a.road].filter(Boolean).join(' ') : ''
  const isTown = TOWN_TYPES.has(p.addresstype) || (p.category === 'boundary' && !street)
  const label = street
    ? `${street}, ${town}`
    : isTown ? town : [p.name, town].filter(Boolean).join(', ')
  return { label, town, full: p.display_name, lat: +(+p.lat).toFixed(5), lng: +(+p.lon).toFixed(5) }
}

/* any address, town or place on Earth; one request per lookup (Nominatim's
   policy forbids search-as-you-type, so this runs on Enter) */
export async function searchPlace(q) {
  const r = await fetch(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=${i18n.language}&q=${encodeURIComponent(q)}`,
  )
  if (!r.ok) throw new Error(`nominatim ${r.status}`)
  const seen = new Set()
  return (await r.json()).map(toPlace).filter((p) => !seen.has(p.label) && seen.add(p.label))
}

/* ---------- the route a trip already has ---------- */

const PLAN_TYPES = new Set(['activity', 'food', 'info'])
const norm = (s) => (s ?? '').toLowerCase().split(',')[0].replace(/[^a-z0-9]+/g, ' ').trim()

/* "Leave Miami": only a stop that says it is the departure counts as the start */
const LEAVE = /^(leave from|leave|depart from|depart|partenza da|parti da)\s+/i
function oldStartItem(trip) {
  const d0 = trip.days[0]
  return d0?.items.find((it) => it.routeStart) ?? d0?.items.find((it) => it.lat != null && it.type === 'activity' && LEAVE.test(it.title)) ?? null
}

function plansNear(trip, g) {
  return g.dayIds.some((id) => trip.days.find((d) => d.id === id)?.items.some((it) =>
    PLAN_TYPES.has(it.type) && it.lat != null && g.lat != null && haversineKm([it.lat, it.lng], [g.lat, g.lng]) < 30))
}

/* a saved route still describes the trip if every place you sleep is still there */
function routeStillFits(trip, route) {
  if (!route?.start || !route.stops?.length) return false
  const groups = stayGroups(trip)
  return route.stops.every((s) => s.nights === 0 || matchGroup(s, groups))
}

export function routeFromTrip(trip) {
  if (routeStillFits(trip, trip.route)) return structuredClone(trip.route)
  const s = oldStartItem(trip)
  const label = s?.title.replace(LEAVE, '') ?? ''
  const start = s ? { label, town: label, lat: s.lat, lng: s.lng } : null
  /* a one-night stop with nothing planned there is just an overnight on the way */
  const groups = stayGroups(trip).filter((g) => g.lat != null)
  const stops = groups
    .filter((g, i) => i === groups.length - 1 || g.nights > 1 || plansNear(trip, g))
    .map((g) => ({ label: g.name, town: g.name, lat: +g.lat.toFixed(5), lng: +g.lng.toFixed(5), nights: g.nights }))
  return { start, stops }
}

/* ---------- what a rebuild keeps ---------- */

function matchGroup(stop, groups) {
  return groups.find((g) => (norm(g.name) && norm(g.name) === norm(stop.town || stop.label))
    || (g.lat != null && haversineKm([g.lat, g.lng], [stop.lat, stop.lng]) < 15)) ?? null
}

function oldCheckoutDay(trip) {
  const last = trip.days[trip.days.length - 1]
  return last && !last.night && !last.items.some((it) => it.type === 'hotel') ? last : null
}

/* a plan off the new route by more than this is dropped, not moved */
const FIT_KM = 80

/* the days a rebuild carries over whole, and the plans left over: each with
   whether it still fits along the new route (judged on the places typed) */
function carryOver(trip, route) {
  const groups = stayGroups(trip)
  const keepIds = new Set()
  const kept = []
  for (const stop of route.stops) {
    const g = stop.nights > 0 ? matchGroup(stop, groups) : null
    if (!g) continue
    kept.push(nameOf(stop))
    g.dayIds.slice(0, stop.nights).forEach((id) => keepIds.add(id))
  }
  const co = oldCheckoutDay(trip)
  if (co) keepIds.add(co.id)
  const start = oldStartItem(trip)
  const chain = { days: [{ id: 'route', items: [route.start, ...route.stops].map((x) => ({ lat: x.lat, lng: x.lng })) }] }
  const orphans = []
  for (const d of trip.days) {
    if (keepIds.has(d.id)) continue
    for (const it of d.items) {
      if (!PLAN_TYPES.has(it.type) || it.id === start?.id || it.routeStart || it.routeStop) continue
      const fits = it.lat != null && bestInsertion(chain, { lat: it.lat, lng: it.lng }).addedKm <= FIT_KM
      orphans.push({ it, fits })
    }
  }
  return { keepIds, kept: [...new Set(kept)], orphans }
}

/* which planned places survive, which plans move, and how many are dropped */
export function rebuildPreview(trip, route) {
  const { kept, orphans } = carryOver(trip, route)
  return { kept, moved: orphans.filter((o) => o.fits).length, dropped: orphans.filter((o) => !o.fits).length }
}

/* ---------- building the days ---------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const nameOf = (p) => p.town || p.label

function hotelItem(title, notes, lat, lng) {
  return { id: uid(), type: 'hotel', title, notes, time: '', dur: 0, lat, lng, links: [], noWiki: true, category: 'hotel', price: 0 }
}

/**
 * Days for `route`, Day 1 onward. Throws { from, to } when a leg has no road.
 * onProgress({ from, to }) while routing, ({ town: true }) while finding a bed.
 */
export async function buildRouteDays(trip, route, { onProgress } = {}) {
  const t = i18n.t.bind(i18n)
  const limit = (trip.maxDriveH || 8) * 60
  const style = trip.routeStyle
  const groups = stayGroups(trip)
  const byId = new Map(trip.days.map((d) => [d.id, d]))
  const oldStart = oldStartItem(trip)
  const plansOf = (id) => (byId.get(id)?.items ?? [])
    .filter((it) => PLAN_TYPES.has(it.type) && it.id !== oldStart?.id && !it.routeStart && !it.routeStop)
    .map((it) => ({ ...it, id: uid() }))
  const hotelOf = (id) => {
    const h = (byId.get(id)?.items ?? []).filter((it) => it.type === 'hotel').pop()
    return h ? { ...h, id: uid() } : null
  }

  const days = []
  let cur = null
  let curDrive = 0
  const open = (from) => { cur = { id: uid(), title: '', night: '', items: [], from }; curDrive = 0 }
  const close = (night, title) => {
    cur.night = night
    cur.title = title || `${cur.from} → ${night}`
    delete cur.from
    days.push(cur)
    cur = null
  }
  const addDrive = (from, to, min, notes = '') => {
    const first = !cur.items.some((it) => it.type === 'drive')
    cur.items.push({
      id: uid(), type: 'drive', mode: 'car', title: `${from} → ${to}`, dur: Math.max(1, Math.round(min)),
      time: first ? (cur.items.some((it) => it.routeStart) ? '08:15' : '08:00') : '', notes, links: [],
    })
    curDrive += min
  }

  let here = route.start
  open(nameOf(here))
  cur.items.push({
    id: uid(), type: 'activity', routeStart: true, title: t('route.leave', { place: here.label }),
    time: '08:00', dur: 15, notes: '', lat: here.lat, lng: here.lng, links: [], noWiki: true,
  })

  for (const to of route.stops) {
    onProgress?.({ from: nameOf(here), to: nameOf(to) })
    const r = await fetchRoadRoute([[here.lat, here.lng], [to.lat, to.lng]], 'driving', style)
    if (!r?.latlngs?.length) throw Object.assign(new Error('no route'), { from: nameOf(here), to: nameOf(to) })
    const g = to.nights > 0 ? matchGroup(to, groups) : null
    /* the drive notes you wrote for the way into this stop ride along */
    const arrivalNotes = g ? (byId.get(g.dayIds[0])?.items ?? []).filter((it) => it.type === 'drive').map((it) => it.notes).filter(Boolean).join('\n') : ''
    const lineKm = lineLengthKm(r.latlngs)
    const legMin = Number.isFinite(r.min) && r.min > 0 ? r.min : 0
    let done = 0
    let segFrom = nameOf(here)

    for (;;) {
      if (!cur) open(segFrom)
      const remaining = legMin - done
      const room = limit - curDrive
      if (remaining <= room + 10) { addDrive(segFrom, nameOf(to), remaining, arrivalNotes); break }
      let chunk
      if (curDrive === 0) chunk = remaining / Math.ceil(remaining / limit) // even days
      else if (room >= 45) chunk = room
      else {
        /* today is already full: sleep where you are and drive on tomorrow */
        cur.items.push(hotelItem(t('along.overnightTitle', { town: segFrom }), t('along.overnightNotes'), here.lat, here.lng))
        close(segFrom)
        continue
      }
      const pt = pointAlong(r.latlngs, lineKm * ((done + chunk) / legMin))
      onProgress?.({ town: true })
      await sleep(1100) // Nominatim: at most one request a second
      const town = await reverseTown(pt[0], pt[1]) ?? { name: t('along.overnightFallback'), lat: +pt[0].toFixed(5), lng: +pt[1].toFixed(5) }
      addDrive(segFrom, town.name, chunk)
      done += chunk
      cur.items.push(hotelItem(t('along.overnightTitle', { town: town.name }), t('along.overnightNotes'), town.lat, town.lng))
      close(town.name)
      segFrom = town.name
    }

    if (to.nights === 0) {
      /* a stop along the way: visit, then keep driving the same day.
         routeStop: it belongs to the route, so the next rebuild makes it afresh */
      cur.items.push({ id: uid(), type: 'activity', routeStop: true, title: to.label, time: '', dur: 60, notes: '', lat: to.lat, lng: to.lng, links: [] })
      here = to
      continue
    }
    for (let k = 0; k < to.nights; k++) {
      if (k > 0) open(nameOf(to))
      const id = g?.dayIds[k]
      if (id) cur.items.push(...plansOf(id))
      cur.items.push(hotelOf(id ?? g?.dayIds[0]) ?? hotelItem(t('route.stayIn', { place: nameOf(to) }), t('route.stayNotes'), to.lat, to.lng))
      const oldTitle = id && byId.get(id)?.title
      close(nameOf(to), k > 0 ? (oldTitle && !oldTitle.includes('→') ? oldTitle : nameOf(to).split(',')[0]) : '')
    }
    here = to
  }

  if (cur) {
    /* the last place has no nights (say, back home): the trip ends on arrival */
    cur.night = ''
    cur.title = `${cur.from} → ${nameOf(here)}`
    delete cur.from
    days.push(cur)
  } else {
    const co = oldCheckoutDay(trip)
    const items = co ? co.items.filter((it) => PLAN_TYPES.has(it.type)).map((it) => ({ ...it, id: uid() })) : []
    days.push({
      id: uid(), title: co?.title || t('route.checkoutTitle'), night: '',
      items: items.length ? items : [{ id: uid(), type: 'info', title: t('route.checkout'), notes: '', links: [] }],
    })
  }
  /* plans from travel days that are gone: back in wherever the new road passes closest */
  for (const { it, fits } of carryOver(trip, route).orphans) {
    if (!fits) continue
    const at = bestInsertion({ days }, { lat: it.lat, lng: it.lng })
    const day = days.find((d) => d.id === at?.dayId)
    if (!day) continue
    /* never after the night's hotel */
    const hotelAt = day.items.findIndex((x) => x.type === 'hotel')
    const index = hotelAt >= 0 ? Math.min(at.index, hotelAt) : at.index
    day.items.splice(index, 0, { ...it, id: uid(), time: '' })
  }
  days.forEach((d, i) => { d.color = DAY_COLORS[i % DAY_COLORS.length] })
  return days
}
