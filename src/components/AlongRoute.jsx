/* "Along the way": how each day is driven (fastest or scenic back roads,
   against a daily driving limit, with an overnight finder for days that
   run long) and the scenic stops and landmarks within reach of the road. */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Gauge, Mountain, Zap, Minus, Plus, AlertTriangle, Moon, Loader2, Eye, EyeOff,
  MapPin, ExternalLink, Check, Scissors,
} from 'lucide-react'
import { useTrip, useRoutes, useUI, activeTrip, toast } from '../store'
import { searchAlongLine, SCENIC, SCENIC_KEYS, pointAlong, lineLengthKm } from '../lib/corridor'
import { fetchRoadRoute, reverseTown } from '../lib/geo'
import { fmtDur, fmtKm, inMiles, KM_PER_MI } from '../lib/utils'
import { addPoiToTrip, removePoiFromTrip, poiLinks, inTripChecker, topStops, TOP_STOPS } from '../lib/alongActions'
import { useCorridor } from './CorridorLayer'
import RouteEditor from './RouteEditor'

/* corridor widths offered, in km (shown as miles in English) */
const WIDTHS_KM = [3.2, 8, 16, 24]
const PREFS_KEY = 'ui.along'
const loadPrefs = () => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
    return {
      widthKm: WIDTHS_KM.includes(p.widthKm) ? p.widthKm : 8,
      kinds: Array.isArray(p.kinds) && p.kinds.every((k) => SCENIC[k]) ? p.kinds : ['viewpoint', 'waterfall', 'nature', 'history', 'museum'],
    }
  } catch {
    return { widthKm: 8, kinds: ['viewpoint', 'waterfall', 'nature', 'history', 'museum'] }
  }
}

/* each day's driving, from the legs the map has routed */
function useDayDrives(trip) {
  const lines = useRoutes((s) => s.lines)
  return useMemo(() => trip.days.map((day, index) => {
    const legs = Object.values(lines).filter((l) => l.dayId === day.id && (l.mode === 'car' || l.mode === 'bus'))
    const km = legs.reduce((s, l) => s + l.km, 0)
    const min = legs.reduce((s, l) => s + (l.min ?? (l.km / 70) * 60), 0)
    const via = [...new Set(legs.flatMap((l) => l.via))].slice(0, 4)
    return {
      day, index, legs, km, min, via,
      real: legs.length > 0 && legs.every((l) => l.real),
      fallback: legs.some((l) => l.scenicFallback),
    }
  }), [trip.days, lines])
}

export default function AlongRoute() {
  const trip = useTrip((s) => activeTrip(s))
  const drives = useDayDrives(trip)
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <RouteEditor trip={trip} />
      <RouteCard trip={trip} drives={drives} />
      <ScenicCard trip={trip} drives={drives} />
    </div>
  )
}

/* ---------- how you drive ---------- */

function RouteCard({ trip, drives }) {
  const { t } = useTranslation()
  const setRouteStyle = useTrip((s) => s.setRouteStyle)
  const setMaxDriveH = useTrip((s) => s.setMaxDriveH)
  const style = trip.routeStyle
  const limitMin = trip.maxDriveH * 60
  const driving = drives.filter((d) => d.km > 1)
  const other = useOtherStyle(driving, style)

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm">
      <h3 className="font-display text-[15px] font-bold text-ink-900">{t('along.routeTitle')}</h3>
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1" role="radiogroup" aria-label={t('along.routeTitle')}>
        {[
          ['fastest', Zap, t('along.fastest')],
          ['scenic', Mountain, t('along.scenic')],
        ].map(([key, Icon, label]) => (
          <button
            key={key}
            role="radio"
            aria-checked={style === key}
            onClick={() => setRouteStyle(key)}
            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-[10px] px-2 text-[13px] font-bold transition ${
              style === key ? 'bg-white text-brand-600 shadow-sm' : 'text-ink-500 hover:text-ink-700'
            }`}
          >
            <Icon size={15} strokeWidth={2.4} /> {label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-ink-500">
        {style === 'scenic' ? t('along.scenicHint') : t('along.fastestHint')}
      </p>
      {style === 'scenic' && (
        <p className="mt-2 flex gap-2 rounded-xl bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-500/25">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>
            {t('along.winter')}{' '}
            <a className="font-bold underline" href="https://drivenc.gov" target="_blank" rel="noreferrer">DriveNC</a>
            {' · '}
            <a className="font-bold underline" href="https://www.nps.gov/blri/planyourvisit/roadclosures.htm" target="_blank" rel="noreferrer">
              {t('along.parkway')}
            </a>
          </span>
        </p>
      )}

      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-700">
          <Gauge size={15} className="text-ink-400" /> {t('along.limit')}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setMaxDriveH(Math.max(2, trip.maxDriveH - 1))}
            aria-label={t('along.limitLess')}
            className="grid size-11 place-items-center rounded-xl bg-ink-100 text-ink-700 hover:bg-ink-200"
          >
            <Minus size={16} />
          </button>
          <span className="w-16 text-center font-display text-[15px] font-bold text-ink-900">{t('along.hours', { h: trip.maxDriveH })}</span>
          <button
            onClick={() => setMaxDriveH(Math.min(16, trip.maxDriveH + 1))}
            aria-label={t('along.limitMore')}
            className="grid size-11 place-items-center rounded-xl bg-ink-100 text-ink-700 hover:bg-ink-200"
          >
            <Plus size={16} />
          </button>
        </div>
      </div>

      {driving.length === 0 ? (
        <p className="mt-3 text-xs text-ink-400">{t('along.noDriving')}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2.5">
          {driving.map((d) => (
            <DayDrive key={d.day.id} d={d} trip={trip} limitMin={limitMin} otherMin={other[d.day.id]} style={style} />
          ))}
        </ul>
      )}
    </section>
  )
}

/* the same legs in the other style, to say what scenic costs (or saves) */
function useOtherStyle(driving, style) {
  const [out, setOut] = useState({})
  const sig = JSON.stringify(driving.map((d) => [d.day.id, d.legs.map((l) => [l.from, l.to])]))
  useEffect(() => {
    let dead = false
    setOut({})
    const otherStyle = style === 'scenic' ? 'fastest' : 'scenic'
    ;(async () => {
      for (const d of driving) {
        let total = 0
        for (const l of d.legs) {
          if (!l.from || !l.to) return
          const r = await fetchRoadRoute([l.from, l.to], 'driving', otherStyle)
          if (dead) return
          if (!r || r.scenicFallback) { total = null; break }
          total += r.min
        }
        if (total != null) setOut((o) => ({ ...o, [d.day.id]: total }))
      }
    })()
    return () => { dead = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, style])
  return out
}

function DayDrive({ d, trip, limitMin, otherMin, style }) {
  const { t } = useTranslation()
  const splitDay = useTrip((s) => s.splitDayForOvernight)
  const [plan, setPlan] = useState(null) // { status: 'finding'|'found'|'none', ... }
  const over = d.real && d.min > limitMin + 10
  const pct = Math.min(100, (d.min / Math.max(limitMin, d.min)) * 100)
  const limitPct = Math.min(100, (limitMin / Math.max(limitMin, d.min)) * 100)
  const diff = otherMin != null ? Math.round(otherMin - d.min) : null

  const find = async () => {
    setPlan({ status: 'finding' })
    const parts = Math.ceil(d.min / limitMin)
    const target = d.min / parts
    let acc = 0
    for (const leg of d.legs) {
      const lm = leg.min ?? (leg.km / 70) * 60
      if (acc + lm >= target) {
        const frac = (target - acc) / lm
        const pt = pointAlong(leg.latlngs, lineLengthKm(leg.latlngs) * frac)
        const town = await reverseTown(pt[0], pt[1])
        setPlan({
          status: 'found', leg,
          town: town?.name ?? t('along.overnightFallback'),
          lat: town?.lat ?? +pt[0].toFixed(5), lng: town?.lng ?? +pt[1].toFixed(5),
          firstMin: Math.round(target - acc), secondMin: Math.round(lm - (target - acc)), at: Math.round(target),
        })
        return
      }
      acc += lm
    }
    setPlan({ status: 'none' })
  }

  const split = () => {
    splitDay(d.day.id, plan.leg.toId, {
      town: plan.town,
      title: t('along.overnightTitle', { town: plan.town }),
      notes: t('along.overnightNotes'),
      lat: plan.lat, lng: plan.lng,
      firstMin: plan.firstMin, secondMin: plan.secondMin,
    })
    toast(t('along.splitToast', { n: d.index + 1, town: plan.town }))
    setPlan(null)
  }

  return (
    <li className={`rounded-xl p-3 ring-1 ${over ? 'bg-rose-50/60 ring-rose-300' : 'bg-ink-50 ring-ink-200'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-[13px] font-bold text-ink-800">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: d.day.color }} />
          <span className="truncate">{t('common.dayN', { n: d.index + 1 })} · {d.day.title}</span>
        </span>
        <span className={`shrink-0 font-display text-[14px] font-bold ${over ? 'text-rose-700' : 'text-ink-900'}`}>
          {d.real ? fmtDur(Math.round(d.min)) : '…'}
        </span>
      </div>
      <div className="relative mt-2 h-2 rounded-full bg-ink-200" aria-hidden="true">
        <div className={`h-2 rounded-full ${over ? 'bg-rose-500' : 'bg-brand-500'}`} style={{ width: `${pct}%` }} />
        {over && <div className="absolute -top-1 h-4 w-0.5 rounded bg-ink-900" style={{ left: `${limitPct}%` }} />}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] font-semibold text-ink-500">
        <span>{fmtKm(d.km)}</span>
        {d.via.length > 0 && <span>· {t('along.via', { roads: d.via.join(' → ') })}</span>}
        {/* the two free routers estimate speeds differently: a scenic route
            "faster" than the fastest one is noise, shown as about the same */}
        {diff != null && (
          <span className={style === 'scenic' ? 'text-emerald-700' : 'text-ink-500'}>
            · {style === 'scenic'
              ? (-diff >= 5 ? t('along.vsFastest', { d: fmtDur(-diff) }) : t('along.sameAsFastest'))
              : (diff >= 5 ? t('along.vsScenic', { d: fmtDur(diff) }) : t('along.scenicSame'))}
          </span>
        )}
        {d.fallback && <span className="text-amber-700">· {t('along.scenicFallback')}</span>}
      </div>

      {over && !plan && (
        <button
          onClick={find}
          className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-ink-900 px-3 text-[12.5px] font-bold text-white hover:bg-ink-700"
        >
          <Moon size={14} /> {t('along.findOvernight', { h: trip.maxDriveH })}
        </button>
      )}
      {plan?.status === 'finding' && (
        <p className="mt-2.5 flex items-center gap-2 text-[12px] font-semibold text-ink-500">
          <Loader2 size={14} className="animate-spin" /> {t('along.finding')}
        </p>
      )}
      {plan?.status === 'none' && <p className="mt-2.5 text-[12px] text-ink-500">{t('along.noSplit')}</p>}
      {plan?.status === 'found' && (
        <div className="mt-2.5 rounded-xl bg-white p-3 ring-1 ring-ink-200">
          <p className="text-[13px] leading-snug text-ink-700">
            {t('along.proposal', { town: plan.town, at: fmtDur(plan.at) })}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button onClick={split} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-500 px-3 text-[12.5px] font-bold text-white hover:bg-brand-600">
              <Scissors size={14} /> {t('along.splitHere', { town: plan.town })}
            </button>
            <button onClick={() => setPlan(null)} className="min-h-11 rounded-xl bg-ink-100 px-3 text-[12.5px] font-bold text-ink-700 hover:bg-ink-200">
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

/* ---------- scenic stops along the road ---------- */

function ScenicCard({ trip, drives }) {
  const { t } = useTranslation()
  const [prefs, setPrefs] = useState(loadPrefs)
  const { pois, status, progress, tripId, showOnMap, patch } = useCorridor()
  const searchable = drives.filter((d) => d.km > 3)
  const ready = searchable.length > 0 && searchable.every((d) => d.real)
  const lineSig = JSON.stringify(searchable.map((d) => [d.day.id, d.km.toFixed(1)]))
  const runId = useRef(0)

  /* scenic pins are this panel's: on the map only while it is open */
  useEffect(() => {
    patch({ alongOpen: true })
    return () => patch({ alongOpen: false })
  }, [patch])

  const savePrefs = (p) => {
    setPrefs(p)
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)) } catch { /* private mode */ }
  }

  useEffect(() => {
    if (!ready) return
    const id = ++runId.current
    let failed = 0
    ;(async () => {
      /* a re-search (stop added, width changed) keeps the old list on screen and
         swaps each day in as its new results arrive */
      const cur = useCorridor.getState()
      const prev = cur.tripId === trip.id ? cur.pois : []
      patch({ status: 'loading', tripId: trip.id, pois: prev, progress: { k: 0, of: searchable.length } })
      const all = []
      const seen = new Set()
      const doneDays = new Set()
      const merged = () => [...all, ...prev.filter((p) => !doneDays.has(p.dayId) && searchable.some((d) => d.day.id === p.dayId))]
      for (let k = 0; k < searchable.length; k++) {
        const d = searchable[k]
        patch({ progress: { k: k + 1, of: searchable.length, day: d.index + 1 } })
        const line = d.legs.flatMap((l) => l.latlngs)
        const res = await searchAlongLine(line, { widthKm: prefs.widthKm, kinds: prefs.kinds })
        if (id !== runId.current) return
        if (res === null) { failed++; continue }
        for (const p of res) {
          if (seen.has(p.osm)) continue
          seen.add(p.osm)
          all.push({ ...p, dayId: d.day.id, dayIndex: d.index })
        }
        doneDays.add(d.day.id)
        patch({ pois: merged() })
      }
      patch({ pois: merged(), status: failed && failed === searchable.length ? 'error' : 'done', progress: null })
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, lineSig, prefs.widthKm, prefs.kinds.join(','), trip.id])

  const mine = tripId === trip.id ? pois : []
  const inTrip = useMemo(() => inTripChecker(trip), [trip])
  const toggleKind = (k) => {
    const kinds = prefs.kinds.includes(k) ? prefs.kinds.filter((x) => x !== k) : [...prefs.kinds, k]
    if (kinds.length) savePrefs({ ...prefs, kinds })
  }
  const widthLabel = (km) => (inMiles() ? t('along.withinMi', { n: Math.round(km / KM_PER_MI) }) : t('along.withinKm', { n: Math.round(km) }))

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-[15px] font-bold text-ink-900">{t('along.scenicTitle')}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-500">{t('along.scenicIntro')}</p>
        </div>
        <button
          onClick={() => patch({ showOnMap: !showOnMap })}
          aria-pressed={showOnMap}
          title={showOnMap ? t('along.hidePins') : t('along.showPins')}
          className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink-100 text-ink-600 hover:bg-ink-200"
        >
          {showOnMap ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {SCENIC_KEYS.map((k) => {
          const on = prefs.kinds.includes(k)
          return (
            <button
              key={k}
              onClick={() => toggleKind(k)}
              aria-pressed={on}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold ring-1 transition ${
                on ? 'text-white ring-transparent' : 'bg-white text-ink-500 ring-ink-200 hover:ring-ink-300'
              }`}
              style={on ? { background: SCENIC[k].color } : undefined}
            >
              {t(`along.kinds.${k}`)}
            </button>
          )
        })}
      </div>
      <label className="mt-3 flex items-center justify-between gap-3 text-[13px] font-semibold text-ink-700">
        {t('along.width')}
        <select
          id="along-width"
          value={prefs.widthKm}
          onChange={(e) => savePrefs({ ...prefs, widthKm: Number(e.target.value) })}
          className="min-h-11 rounded-xl border border-ink-200 bg-white px-3 text-[16px] font-semibold text-ink-800 sm:text-[14px]"
        >
          {WIDTHS_KM.map((km) => <option key={km} value={km}>{widthLabel(km)}</option>)}
        </select>
      </label>

      {!ready && <p className="mt-4 text-[12.5px] text-ink-400">{searchable.length ? t('along.waitingRoads') : t('along.noDriving')}</p>}
      {status === 'loading' && progress && (
        <p className="mt-4 flex items-center gap-2 text-[12.5px] font-semibold text-ink-500">
          <Loader2 size={14} className="animate-spin" />
          {t('along.searching', { k: progress.k, of: progress.of })}
        </p>
      )}
      {status === 'error' && tripId === trip.id && <p className="mt-4 text-[12.5px] font-semibold text-rose-700">{t('along.error')}</p>}

      {searchable.map((d) => {
        const list = mine.filter((p) => p.dayId === d.day.id)
        if (!list.length) return null
        return <DayStops key={d.day.id} d={d} list={list} inTrip={inTrip} trip={trip} />
      })}
      {status === 'done' && tripId === trip.id && mine.length === 0 && (
        <p className="mt-4 text-[12.5px] text-ink-500">{t('along.none')}</p>
      )}
      <p className="mt-4 text-[11px] leading-relaxed text-ink-400">{t('along.credit')}</p>
    </section>
  )
}

function DayStops({ d, list, inTrip, trip }) {
  const { t } = useTranslation()
  const expanded = useCorridor((s) => s.expanded)
  const all = !!expanded[d.day.id]
  const setAll = (v) => useCorridor.getState().patch({ expanded: { ...expanded, [d.day.id]: v } })
  const top = topStops(list, all)
  return (
    <div className="mt-4">
      <h4 className="flex items-center gap-2 text-[12.5px] font-bold text-ink-700">
        <span className="size-2.5 rounded-full" style={{ background: d.day.color }} />
        {t('common.dayN', { n: d.index + 1 })} · {d.day.title}
        <span className="font-semibold text-ink-400">({list.length})</span>
      </h4>
      <ul className="mt-2 flex flex-col gap-2">
        {top.map((p) => <StopRow key={p.osm} p={p} on={inTrip(p)} trip={trip} />)}
      </ul>
      {list.length > TOP_STOPS && (
        <button onClick={() => setAll(!all)} className="mt-2 min-h-11 text-[12.5px] font-bold text-brand-600 hover:text-brand-700">
          {all ? t('along.showTop') : t('along.showAll', { n: list.length })}
        </button>
      )}
    </div>
  )
}

function StopRow({ p, on, trip }) {
  const { t } = useTranslation()
  const setFlyTo = useUI((s) => s.setFlyTo)
  const revealMap = useUI((s) => s.revealMap)
  const k = SCENIC[p.kind]
  return (
    <li className={`rounded-xl p-3 ring-1 transition ${on ? 'bg-emerald-50/50 ring-emerald-300' : 'bg-white ring-ink-200'}`}>
      <div className="flex items-start gap-3">
        <span
          className="grid size-8 shrink-0 place-items-center rounded-lg text-white"
          style={{ background: k.color }}
          dangerouslySetInnerHTML={{ __html: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${k.svg}</svg>` }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[13.5px] font-bold leading-snug text-ink-900">{p.name}</span>
            <button
              onClick={() => (on ? removePoiFromTrip(trip, p) : addPoiToTrip(trip, p))}
              aria-label={on ? t('suggestions.removeFromTrip') : t('common.addToTrip')}
              title={on ? t('suggestions.removeFromTrip') : t('common.addToTrip')}
              className={`grid size-9 shrink-0 place-items-center rounded-lg transition ${on ? 'bg-emerald-500 text-white hover:bg-emerald-600' : 'bg-brand-500 text-white hover:bg-brand-600'}`}
            >
              {on ? <Check size={16} strokeWidth={3} /> : <Plus size={16} strokeWidth={3} />}
            </button>
          </div>
          <p className="mt-0.5 text-[11.5px] font-semibold text-ink-500">
            {t(`along.kinds.${p.kind}`)} · {t('along.intoDay', { d: fmtKm(p.alongKm) })} · {t('along.offRoute', { d: fmtKm(p.offKm, 1) })} · {t('along.detour', { min: p.detourMin })}
          </p>
          {p.tags.description && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-500">{p.tags.description}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              onClick={() => { revealMap(); setFlyTo({ lat: p.lat, lng: p.lng }) }}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-ink-100 px-2 text-[11px] font-semibold text-ink-600 hover:bg-ink-200"
            >
              <MapPin size={11.5} /> {t('along.onMap')}
            </button>
            {poiLinks(p).map((l) => (
              <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-ink-100 px-2 text-[11px] font-semibold text-ink-600 hover:bg-ink-200">
                <ExternalLink size={11.5} /> {l.label}
              </a>
            ))}
          </div>
        </div>
      </div>
    </li>
  )
}
