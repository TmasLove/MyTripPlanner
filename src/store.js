import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import seedIt from './data/seed.it.json'
import seedEn from './data/seed.en.json'
import seedBeech from './data/seed.beech.en.json'
import { normalizeTrip, uid, DAY_COLORS, isoDate } from './lib/utils'
/* i18n is initialized before this module (see main.jsx import order):
   defaults below are evaluated lazily, but the seed language is read here */
import i18n from './i18n'
import { DEMO, NO_SERVER } from './lib/hosted'
import { resizeDays } from './lib/tripDates'

const seedData = i18n.language === 'it' ? seedIt : seedEn
const seed = () => normalizeTrip(structuredClone(seedData))
/* the sample road trip: Miami → Nashville → Beech Mountain */
const seedRoadTrip = () => {
  const t = normalizeTrip(structuredClone(seedBeech))
  if (NO_SERVER) {
    /* a hosted demo outlives any fixed date: start on a Monday about six
       weeks out, so the stay searches always open with bookable dates */
    const d = new Date()
    d.setDate(d.getDate() + 42 + ((8 - d.getDay()) % 7))
    t.startDate = isoDate(d)
  }
  return t
}

const blankTrip = (title, phase = 'active') =>
  normalizeTrip({
    title: title || i18n.t('store.newTrip'),
    subtitle: '',
    startDate: '',
    phase,
    days: phase === 'interview' ? [] : [{ title: i18n.t('common.dayN', { n: 1 }), night: '', color: DAY_COLORS[0], items: [] }],
    checklist: [],
  })

/* default nightly prices used when migrating older saves without prices */
const LEGACY_HOTEL_PRICES = [180, 220, 230, 230, 250, 170, 0]

export const activeTrip = (s) => s.trips.find((t) => t.id === s.activeId)

/* apply fn to the active trip */
const upd = (s, fn) => ({ trips: s.trips.map((t) => (t.id === s.activeId ? fn(t) : t)) })

export const useTrip = create(
  persist(
    (set) => ({
      trips: [seedRoadTrip(), seed()],
      activeId: null,

      /* ---------- trips (dashboard) ---------- */
      openTrip: (id) => set({ activeId: id }),
      closeTrip: () => set({ activeId: null }),
      createTrip: (title, phase = 'active') => {
        const t = blankTrip(title, phase)
        set((s) => ({ trips: [...s.trips, t], activeId: t.id }))
        return t.id
      },
      addTrip: (t) => set((s) => ({ trips: [...s.trips, t], activeId: t.id })),
      setPhase: (phase) => set((s) => upd(s, (t) => ({ ...t, phase }))),
      setBrief: (brief) => set((s) => upd(s, (t) => ({ ...t, brief }))),
      setNotes: (notes) => set((s) => upd(s, (t) => ({ ...t, notes }))),
      addSuggestion: (sug) => set((s) => upd(s, (t) => ({ ...t, suggestions: [...t.suggestions, sug] }))),
      removeSuggestion: (id) => set((s) => upd(s, (t) => ({ ...t, suggestions: t.suggestions.filter((x) => x.id !== id) }))),
      setTransport: (transport) => set((s) => upd(s, (t) => ({ ...t, transport }))),
      setSubtitle: (subtitle) => set((s) => upd(s, (t) => ({ ...t, subtitle }))),
      deleteTrip: (id) =>
        set((s) => ({
          trips: s.trips.filter((t) => t.id !== id),
          activeId: s.activeId === id ? null : s.activeId,
        })),
      duplicateTrip: (id) =>
        set((s) => {
          const src = s.trips.find((t) => t.id === id)
          if (!src) return {}
          const copy = normalizeTrip({ ...structuredClone(src), id: undefined, title: `${src.title} ${i18n.t('store.copySuffix')}` })
          copy.id = uid()
          copy.days.forEach((d) => { d.id = uid(); d.items.forEach((it) => { it.id = uid() }) })
          copy.checklist.forEach((c) => { c.id = uid() })
          return { trips: [...s.trips, copy] }
        }),
      importNewTrip: (raw) => {
        const t = normalizeTrip({ ...raw, id: undefined })
        t.id = uid()
        set((s) => ({ trips: [...s.trips, t] }))
        return t.id
      },

      /* ---------- trip meta ---------- */
      setTitle: (title) => set((s) => upd(s, (t) => ({ ...t, title: title.trim() || i18n.t('store.myTrip') }))),
      setStartDate: (startDate) => set((s) => upd(s, (t) => ({ ...t, startDate }))),
      /* longer or shorter trip: nights change at the last place you sleep */
      setTripLength: (n) => set((s) => upd(s, (t) => {
        const days = resizeDays(t.days, n)
        const by = days.length - t.days.length
        const stops = t.route?.stops
        const route = stops?.length && by
          ? { ...t.route, stops: stops.map((x, i) => (i === stops.length - 1 && x.nights > 0 ? { ...x, nights: Math.max(1, x.nights + by) } : x)) }
          : t.route
        return { ...t, days, route }
      })),
      setCar: (patch) => set((s) => upd(s, (t) => ({ ...t, car: { ...t.car, ...patch } }))),
      setCurrency: (currency) => set((s) => upd(s, (t) => ({ ...t, currency }))),
      setCenter: (center) => set((s) => upd(s, (t) => ({ ...t, center }))),
      setRouteStyle: (routeStyle) => set((s) => upd(s, (t) => ({ ...t, routeStyle }))),
      setMaxDriveH: (maxDriveH) => set((s) => upd(s, (t) => ({ ...t, maxDriveH }))),
      setParty: (patch) => set((s) => upd(s, (t) => ({ ...t, party: { ...t.party, ...patch } }))),

      /* split a too-long driving day at an overnight stop: the day keeps
         everything before the leg's drive, then drives to the overnight town
         and sleeps there; a new day picks up from the town. Following days
         shift by one date, which is the truth of a slower trip. */
      splitDayForOvernight: (dayId, toItemId, stop) =>
        set((s) => upd(s, (t) => {
          const i = t.days.findIndex((d) => d.id === dayId)
          if (i < 0) return t
          const day = t.days[i]
          const j = day.items.findIndex((it) => it.id === toItemId)
          if (j < 0) return t
          let cut = j
          while (cut > 0 && day.items[cut - 1].type === 'drive') cut--
          const before = day.items.slice(0, cut)
          const drives = day.items.slice(cut, j)
          const after = day.items.slice(j)
          const toTitle = day.items[j].title
          const lastStop = [...before].reverse().find((it) => it.lat != null)
          /* "Miami → Tifton, GA" becomes "Miami → Ocala, FL" and "Ocala, FL → Tifton, GA" */
          const swapDest = (title) => (title?.includes('→') ? title.replace(/→[^→]*$/, `→ ${stop.town}`) : null)
          const swapOrigin = (title) => (title?.includes('→') ? title.replace(/^[^→]*→/, `${stop.town} →`) : null)
          const firstHalf = drives.map((d) => ({
            ...d, id: uid(),
            title: swapDest(d.title) ?? `${lastStop?.title ?? d.title} → ${stop.town}`,
            dur: stop.firstMin ?? Math.round(d.dur / 2),
          }))
          const secondHalf = drives.map((d) => ({
            ...d,
            title: swapOrigin(d.title) ?? `${stop.town} → ${toTitle}`,
            dur: stop.secondMin ?? Math.max(0, d.dur - Math.round(d.dur / 2)),
            time: '',
          }))
          const hotel = {
            id: uid(), type: 'hotel', time: '', dur: 0, title: stop.title ?? stop.town, notes: stop.notes ?? '',
            links: [], must: false, done: false, lat: stop.lat, lng: stop.lng, imgs: [], noWiki: true, sug: null, price: 0,
            category: 'hotel',
          }
          const next = {
            id: uid(),
            title: `${stop.town} → ${day.night || toTitle}`,
            night: day.night,
            color: DAY_COLORS[(i + 1) % DAY_COLORS.length],
            items: [...secondHalf, ...after],
          }
          const days = [...t.days]
          days.splice(i, 1, { ...day, title: swapDest(day.title) ?? day.title, night: stop.town, items: [...before, ...firstHalf, hotel] }, next)
          return { ...t, days }
        })),

      /* "Your route" rebuilt the days (or an undo puts the old ones back) */
      replaceRoute: (days, route) => set((s) => upd(s, (t) => normalizeTrip({ ...t, days, route }))),

      /* book a stay for a run of nights: each night's hotel item carries the
         nightly price (that is how the budget counts hotels) */
      setStay: (dayIds, hotel) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: t.days.map((d) => {
            if (!dayIds.includes(d.id)) return d
            const idx = d.items.findIndex((it) => it.type === 'hotel')
            const base = idx >= 0 ? d.items[idx] : { id: uid(), type: 'hotel', time: '', dur: 0, must: false, done: false, imgs: [], noWiki: true, sug: null, category: 'hotel' }
            const item = { ...base, title: hotel.name, notes: hotel.notes ?? base.notes ?? '', price: hotel.pricePerNight ?? 0, lat: hotel.lat ?? base.lat ?? null, lng: hotel.lng ?? base.lng ?? null, links: hotel.url ? [{ label: hotel.source ?? 'Link', url: hotel.url }] : base.links ?? [] }
            const items = [...d.items]
            if (idx >= 0) items[idx] = item
            else items.push(item)
            return { ...d, items }
          }),
        }))),

      /* ---------- days ---------- */
      addDay: (data) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: [...t.days, {
            id: uid(),
            title: data.title || i18n.t('store.newDay'),
            night: data.night || '',
            color: data.color || DAY_COLORS[t.days.length % DAY_COLORS.length],
            items: [],
          }],
        }))),
      updateDay: (dayId, patch) =>
        set((s) => upd(s, (t) => ({
          ...t, days: t.days.map((d) => (d.id === dayId ? { ...d, ...patch } : d)),
        }))),
      removeDay: (dayId) =>
        set((s) => upd(s, (t) => ({ ...t, days: t.days.filter((d) => d.id !== dayId) }))),
      insertDayAt: (index, day) =>
        set((s) => upd(s, (t) => {
          const days = [...t.days]
          days.splice(Math.max(0, Math.min(index, days.length)), 0, day)
          return { ...t, days }
        })),
      moveDay: (dayId, dir) =>
        set((s) => upd(s, (t) => {
          const days = [...t.days]
          const i = days.findIndex((d) => d.id === dayId)
          const j = i + dir
          if (i < 0 || j < 0 || j >= days.length) return t
          ;[days[i], days[j]] = [days[j], days[i]]
          return { ...t, days }
        })),

      /* ---------- items ---------- */
      addItem: (dayId, item) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: t.days.map((d) => (d.id === dayId ? { ...d, items: [...d.items, { ...item, id: item.id ?? uid() }] } : d)),
        }))),
      insertItemAt: (dayId, index, item) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: t.days.map((d) => {
            if (d.id !== dayId) return d
            const items = [...d.items]
            items.splice(Math.max(0, Math.min(index, items.length)), 0, { ...item, id: item.id ?? uid() })
            return { ...d, items }
          }),
        }))),
      updateItem: (dayId, itemId, patch) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: t.days.map((d) =>
            d.id === dayId
              ? { ...d, items: d.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) }
              : d),
        }))),
      removeItem: (dayId, itemId) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: t.days.map((d) => (d.id === dayId ? { ...d, items: d.items.filter((it) => it.id !== itemId) } : d)),
        }))),
      removeSuggestionItem: (sugId) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: t.days.map((d) => ({ ...d, items: d.items.filter((it) => it.sug !== sugId) })),
        }))),
      toggleDone: (dayId, itemId) =>
        set((s) => upd(s, (t) => ({
          ...t,
          days: t.days.map((d) =>
            d.id === dayId
              ? { ...d, items: d.items.map((it) => (it.id === itemId ? { ...it, done: !it.done } : it)) }
              : d),
        }))),
      relocateItem: (itemId, targetDayId, targetIndex) =>
        set((s) => upd(s, (t) => {
          const days = t.days.map((d) => ({ ...d, items: [...d.items] }))
          const from = days.find((d) => d.items.some((it) => it.id === itemId))
          const to = days.find((d) => d.id === targetDayId)
          if (!from || !to) return t
          const idx = from.items.findIndex((it) => it.id === itemId)
          const [moved] = from.items.splice(idx, 1)
          to.items.splice(Math.max(0, Math.min(targetIndex, to.items.length)), 0, moved)
          return { ...t, days }
        })),

      /* ---------- checklist ---------- */
      addCheck: (text, id) =>
        set((s) => upd(s, (t) => ({
          ...t, checklist: [...t.checklist, { id: id ?? uid(), text, done: false, link: '' }],
        }))),
      insertCheckAt: (index, item) =>
        set((s) => upd(s, (t) => {
          const checklist = [...t.checklist]
          checklist.splice(Math.max(0, Math.min(index, checklist.length)), 0, item)
          return { ...t, checklist }
        })),
      toggleCheck: (id) =>
        set((s) => upd(s, (t) => ({
          ...t, checklist: t.checklist.map((c) => (c.id === id ? { ...c, done: !c.done } : c)),
        }))),
      removeCheck: (id) =>
        set((s) => upd(s, (t) => ({ ...t, checklist: t.checklist.filter((c) => c.id !== id) }))),

      /* ---------- import / reset (active trip) ---------- */
      importTrip: (raw) =>
        set((s) => upd(s, (t) => {
          const next = normalizeTrip({ ...raw, id: undefined })
          next.id = t.id
          return next
        })),
      resetTrip: () =>
        set((s) => upd(s, (t) => {
          const next = seed()
          next.id = t.id
          return next
        })),
    }),
    {
      name: 'tripplanner.v2',
      version: 11,
      /* demo builds keep everything per-session: every visit starts pristine */
      storage: createJSONStorage(() => (DEMO ? sessionStorage : localStorage)),
      partialize: (s) => ({ trips: s.trips, activeId: s.activeId }),
      migrate: (persisted, fromVersion) => {
        /* v≤3 stored a single { trip } */
        let trips
        if (persisted?.trip) trips = [normalizeTrip(persisted.trip)]
        else trips = (persisted?.trips ?? [seedData]).map((t) => normalizeTrip(t))

        if (fromVersion < 3) {
          for (const t of trips) {
            const d1 = t.days[0]
            if (d1 && !d1.items.some((it) => it.title === 'Partenza da Pasadena')) {
              d1.items.unshift({
                id: uid(), type: 'activity', time: '06:45', dur: 15,
                title: 'Partenza da Pasadena',
                notes: "Punto di partenza e di arrivo dell'anello. Benzina piena, caffè in mano e via sulla US-101.",
                links: [], must: false, done: false,
                lat: 34.1478, lng: -118.1445, img: '', sug: null, price: 0,
              })
            }
            if (!t.startDate || t.startDate === '2026-07-02') t.startDate = '2026-07-25'
          }
        }
        if (fromVersion < 4) {
          /* give pre-existing hotel nights a sensible default price */
          for (const t of trips) {
            t.days.forEach((d, di) => {
              d.items.forEach((it) => {
                if (it.type === 'hotel' && !it.price) it.price = LEGACY_HOTEL_PRICES[di] ?? 0
              })
            })
          }
        }
        if (fromVersion < 7) {
          /* suggestions became per-trip: only the California seed keeps the catalog */
          for (const t of trips) {
            if (!t.suggestions?.length) {
              const isCA = t.title?.includes('California') || t.days.some((d) => d.items.some((it) => it.sug))
              t.suggestions = isCA ? structuredClone(seedData.suggestions ?? []) : []
            }
          }
        }
        if (fromVersion < 5) {
          /* copy the seed's known fees/meal estimates onto matching items */
          const seedCosts = new Map()
          for (const d of seedData.days) for (const it of d.items) if (it.price) seedCosts.set(it.title, it.price)
          for (const t of trips) {
            for (const d of t.days) {
              for (const it of d.items) {
                if (!it.price && seedCosts.has(it.title)) it.price = seedCosts.get(it.title)
              }
            }
          }
        }
        return { trips, activeId: null }
      },
    },
  ),
)

/* road distances published by the map (dayId -> km, from OSRM) */
/* also per-day drive minutes and every leg's real geometry (dayId, latlngs,
   km, min, via) — the along-the-way search runs on these lines */
export const useRoutes = create(() => ({ byDay: {}, minByDay: {}, lines: {} }))

/* ---------- ephemeral UI state (not persisted) ---------- */
const isMobile = () => window.innerWidth < 1024

export const useUI = create((set) => ({
  tab: 'itinerary',            // itinerary | suggestions | checklist (sheet segments / desktop tabs)
  setTab: (tab) => set({ tab }),

  /* mobile bottom sheet snap; the planner map lives behind it */
  sheet: 'half',               // peek | half | full
  setSheet: (sheet) => set({ sheet }),
  sheetBeforePick: null,       // snap to restore after a map-pick / show-on-map

  /* "the user wants to look at the map": collapse the sheet, remember where it was */
  revealMap: () => {
    if (isMobile()) set((s) => ({ sheetBeforePick: s.sheet, sheet: 'peek' }))
  },
  /* "the user wants a list item": raise the sheet enough to read it */
  revealList: (tab = 'itinerary') =>
    set((s) => ({ tab, sheet: isMobile() && s.sheet === 'peek' ? 'half' : s.sheet })),

  mapFilter: null,
  setMapFilter: (mapFilter) => set({ mapFilter }),

  flyTo: null,
  setFlyTo: (flyTo) => set({ flyTo }),

  /* chat-proposed place preview pin (hotel or restaurant):
     { kind: 'hotel'|'restaurant', lat, lng, name, url, ...kind-specific } */
  placePreview: null,
  setPlacePreview: (placePreview) => set({ placePreview }),

  focusItemId: null,
  focusColor: null,
  setFocusItem: (focusItemId, focusColor) => set({ focusItemId, focusColor }),

  detail: null,                // { dayId, itemId } — item detail card with photo carousel
  openDetail: (dayId, itemId) => set({ detail: { dayId, itemId } }),
  closeDetail: () => set({ detail: null }),

  editor: null,                // { dayId, itemId|null, draft|null }
  openEditor: (dayId, itemId = null, draft = null) => set({ editor: { dayId, itemId, draft }, detail: null }),
  closeEditor: () => set({ editor: null, picking: false }),

  dayEditor: null,
  openDayEditor: (dayId = null) => set({ dayEditor: { dayId } }),
  closeDayEditor: () => set({ dayEditor: null }),

  picking: false,
  /* picking needs the map: park the sheet at peek, restore it afterwards */
  setPicking: (picking) =>
    set((s) =>
      picking
        ? { picking, sheetBeforePick: s.sheet, sheet: isMobile() ? 'peek' : s.sheet }
        : { picking, sheet: s.sheetBeforePick ?? s.sheet, sheetBeforePick: null },
    ),

  confirm: null,
  ask: (message, onYes) => set({ confirm: { message, onYes } }),
  closeConfirm: () => set({ confirm: null }),

  toast: null,
  toastTimer: null,
}))

export function toast(message) {
  const { toastTimer } = useUI.getState()
  if (toastTimer) clearTimeout(toastTimer)
  const timer = setTimeout(() => useUI.setState({ toast: null, toastTimer: null }), 2600)
  useUI.setState({ toast: message, toastTimer: timer })
}
