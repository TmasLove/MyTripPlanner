/* "Your route": type the start (any street address works), the stops with
   how many nights each, and the destination. Every place is looked up on
   OpenStreetMap; "Rebuild the trip" turns the route back into days. */

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { House, MapPin, Flag, ArrowUp, ArrowDown, X, Search, Check, Loader2, Undo2, Plus, Minus, RefreshCw } from 'lucide-react'
import { useTrip, activeTrip, toast } from '../store'
import { searchPlace, routeFromTrip, rebuildPreview, buildRouteDays } from '../lib/routePlan'
import { uid } from '../lib/utils'

const toDraft = (route) => ({
  start: route?.start ?? null,
  stops: route?.stops?.length
    ? route.stops.map(({ nights, ...place }) => ({ key: uid(), place, nights }))
    : [{ key: uid(), place: null, nights: 1 }],
})
const fromDraft = (d) => ({ start: d.start, stops: d.stops.map((s) => ({ ...s.place, nights: s.nights })) })
const sig = (r) => JSON.stringify([r.start && [r.start.lat, r.start.lng], r.stops.map((s) => [s.lat, s.lng, s.nights])])

export default function RouteEditor({ trip }) {
  const { t } = useTranslation()
  const replaceRoute = useTrip((s) => s.replaceRoute)
  const base = useMemo(() => routeFromTrip(trip), [trip])
  const [draft, setDraft] = useState(() => toDraft(base))
  const [phase, setPhase] = useState('idle') // idle | confirm | building | error
  const [progress, setProgress] = useState(null)
  const [err, setErr] = useState(null)
  const [undo, setUndo] = useState(null)

  /* another trip opened: start from its route */
  useEffect(() => {
    setDraft(toDraft(routeFromTrip(trip)))
    setPhase('idle')
    setUndo(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id])

  const valid = !!draft.start && draft.stops.length > 0 && draft.stops.every((s) => s.place)
  const changed = valid && sig(fromDraft(draft)) !== sig({ start: base.start, stops: base.stops })
  const preview = useMemo(() => (phase === 'confirm' && valid ? rebuildPreview(trip, fromDraft(draft)) : null), [phase, valid, trip, draft])

  const setStop = (key, patch) => setDraft((d) => ({ ...d, stops: d.stops.map((s) => (s.key === key ? { ...s, ...patch } : s)) }))
  const move = (i, by) => setDraft((d) => {
    const stops = [...d.stops]
    const [s] = stops.splice(i, 1)
    stops.splice(i + by, 0, s)
    return { ...d, stops }
  })
  const touch = (fn) => { setPhase('idle'); fn() }

  const rebuild = async () => {
    const route = fromDraft(draft)
    const before = { days: trip.days, route: trip.route ?? null }
    setPhase('building')
    setErr(null)
    try {
      const days = await buildRouteDays(trip, route, { onProgress: setProgress })
      replaceRoute(days, route)
      setUndo(before)
      setPhase('idle')
      toast(t('route.done', { n: days.length }))
    } catch (e) {
      setErr(e)
      setPhase('error')
    } finally {
      setProgress(null)
    }
  }

  const undoRebuild = () => {
    replaceRoute(undo.days, undo.route)
    setUndo(null)
    setDraft(toDraft(routeFromTrip(activeTrip(useTrip.getState()))))
    toast(t('route.undone'))
  }

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm">
      <h3 className="font-display text-[15px] font-bold text-ink-900">{t('route.title')}</h3>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-500">{t('route.intro')}</p>

      <ol className="mt-3 flex flex-col gap-2">
        <li className="flex items-start gap-2">
          <RowIcon Icon={House} />
          <PlaceField
            id="route-start"
            label={t('route.start')}
            placeholder={t('route.startPlaceholder')}
            value={draft.start}
            onChange={(p) => touch(() => setDraft((d) => ({ ...d, start: p })))}
          />
        </li>
        {draft.stops.map((s, i) => {
          const last = i === draft.stops.length - 1
          return (
            <li key={s.key} className="flex items-start gap-2">
              <RowIcon Icon={last ? Flag : MapPin} />
              <div className="min-w-0 flex-1">
                <PlaceField
                  id={`route-stop-${s.key}`}
                  label={last ? t('route.destination') : t('route.stop', { n: i + 1 })}
                  placeholder={last ? t('route.destPlaceholder') : t('route.stopPlaceholder')}
                  value={s.place}
                  onChange={(p) => touch(() => setStop(s.key, { place: p }))}
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <div className="flex items-center gap-1" role="group" aria-label={t('route.nightsLabel')}>
                    <button onClick={() => touch(() => setStop(s.key, { nights: Math.max(0, s.nights - 1) }))} aria-label={t('stays.less')} className="grid size-9 place-items-center rounded-lg bg-ink-100 text-ink-700 hover:bg-ink-200">
                      <Minus size={14} />
                    </button>
                    <span className="min-w-20 text-center text-[12.5px] font-bold text-ink-700">
                      {s.nights === 0 ? t('route.passThrough') : t('stays.nights', { count: s.nights })}
                    </span>
                    <button onClick={() => touch(() => setStop(s.key, { nights: Math.min(30, s.nights + 1) }))} aria-label={t('stays.more')} className="grid size-9 place-items-center rounded-lg bg-ink-100 text-ink-700 hover:bg-ink-200">
                      <Plus size={14} />
                    </button>
                  </div>
                  <span className="ml-auto flex items-center gap-1">
                    <IconBtn Icon={ArrowUp} label={t('route.moveUp')} disabled={i === 0} onClick={() => touch(() => move(i, -1))} />
                    <IconBtn Icon={ArrowDown} label={t('route.moveDown')} disabled={last} onClick={() => touch(() => move(i, 1))} />
                    <IconBtn Icon={X} label={t('route.remove')} disabled={draft.stops.length === 1} onClick={() => touch(() => setDraft((d) => ({ ...d, stops: d.stops.filter((x) => x.key !== s.key) })))} />
                  </span>
                </div>
              </div>
            </li>
          )
        })}
      </ol>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          onClick={() => touch(() => setDraft((d) => ({ ...d, stops: [...d.stops, { key: uid(), place: null, nights: 1 }] })))}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-[12.5px] font-bold text-brand-600 hover:text-brand-700"
        >
          <Plus size={14} /> {t('route.addStop')}
        </button>
        {changed && phase !== 'building' && (
          <button onClick={() => touch(() => setDraft(toDraft(base)))} className="min-h-11 px-2 text-[12.5px] font-bold text-ink-500 hover:text-ink-700">
            {t('route.reset')}
          </button>
        )}
      </div>

      {!valid && <p className="mt-1 text-[12px] font-semibold text-amber-800">{t('route.needPick')}</p>}

      {phase === 'confirm' && preview && (
        <div className="mt-3 rounded-xl bg-ink-50 p-3 text-[12.5px] leading-relaxed text-ink-700 ring-1 ring-ink-200">
          <p>{t('route.confirmBody', { h: trip.maxDriveH })}</p>
          {preview.kept.length > 0 && <p className="mt-1">{t('route.keeps', { places: preview.kept.join(' · ') })}</p>}
          {preview.moved > 0 && <p className="mt-1">{t('route.moves', { count: preview.moved })}</p>}
          {preview.dropped > 0 && <p className="mt-1 font-semibold text-rose-700">{t('route.drops', { count: preview.dropped })}</p>}
          <p className="mt-1 text-ink-500">{t('route.undoHint')}</p>
          <div className="mt-2 flex gap-2">
            <button onClick={rebuild} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-600 px-3 text-[12.5px] font-bold text-white hover:bg-brand-700">
              <RefreshCw size={14} /> {t('route.confirmGo')}
            </button>
            <button onClick={() => setPhase('idle')} className="min-h-11 rounded-xl bg-ink-100 px-3 text-[12.5px] font-bold text-ink-700 hover:bg-ink-200">
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {phase === 'building' && (
        <p className="mt-3 flex items-center gap-2 text-[12.5px] font-semibold text-ink-500" role="status">
          <Loader2 size={14} className="animate-spin" />
          {progress?.town ? t('route.findingTown') : progress ? t('route.routing', { from: progress.from, to: progress.to }) : t('route.starting')}
        </p>
      )}

      {phase === 'error' && (
        <p className="mt-3 text-[12.5px] font-semibold text-rose-700" role="alert">
          {err?.from ? t('route.error', { from: err.from, to: err.to }) : t('route.errorGeneric')}
        </p>
      )}

      {(phase === 'idle' || phase === 'error') && (
        <button
          onClick={() => setPhase('confirm')}
          disabled={!valid}
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-ink-900 px-3 text-[13px] font-bold text-white hover:bg-ink-800 disabled:cursor-not-allowed disabled:bg-ink-300"
        >
          <RefreshCw size={14} /> {t('route.rebuild')}
        </button>
      )}

      {undo && phase === 'idle' && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-600/20">
          <span className="text-[12.5px] font-semibold text-emerald-900">{t('route.rebuilt')}</span>
          <button onClick={undoRebuild} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-[12.5px] font-bold text-emerald-800 ring-1 ring-emerald-600/30 hover:bg-emerald-50">
            <Undo2 size={14} /> {t('route.undo')}
          </button>
        </div>
      )}
    </section>
  )
}

export function RowIcon({ Icon }) {
  return (
    <span className="mt-1 grid size-9 shrink-0 place-items-center rounded-full bg-ink-100 text-ink-500">
      <Icon size={15} />
    </span>
  )
}

export function IconBtn({ Icon, label, disabled, onClick }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className="grid size-9 place-items-center rounded-lg text-ink-500 hover:bg-ink-100 disabled:opacity-30">
      <Icon size={15} />
    </button>
  )
}

export function Counter({ label, value, min, max, text, onChange }) {
  const { t } = useTranslation()
  const btn = 'grid size-9 place-items-center rounded-lg bg-ink-100 text-ink-700 hover:bg-ink-200 disabled:opacity-40'
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <button type="button" disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={t('stays.less')} className={btn}><Minus size={14} /></button>
      <span className="min-w-20 text-center text-[12.5px] font-bold text-ink-700">{text}</span>
      <button type="button" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={t('stays.more')} className={btn}><Plus size={14} /></button>
    </div>
  )
}

export function PlaceField({ id, label, placeholder, value, onChange }) {
  const { t } = useTranslation()
  const [q, setQ] = useState(value?.label ?? '')
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  /* a place picked or reset from outside shows its name; clearing keeps what you typed */
  useEffect(() => { if (value?.label) setQ(value.label) }, [value?.label])

  const run = async () => {
    const text = q.trim()
    if (!text || busy) return
    setBusy(true)
    setMsg('')
    try {
      const r = await searchPlace(text)
      if (r.length === 1) pick(r[0])
      else setResults(r)
      if (!r.length) setMsg(t('route.noResults'))
    } catch {
      setMsg(t('route.lookupError'))
    } finally {
      setBusy(false)
    }
  }
  const pick = (p) => {
    setResults(null)
    setQ(p.label)
    onChange(p)
  }
  const resolved = !!value && q === value.label

  return (
    <div className="relative min-w-0 flex-1">
      <label htmlFor={id} className="text-[11px] font-bold uppercase tracking-normal text-ink-400">{label}</label>
      <div className={`mt-0.5 flex min-h-11 items-center gap-1 rounded-xl bg-white pl-3 pr-1 ring-1 transition focus-within:ring-2 focus-within:ring-brand-400 ${resolved ? 'ring-emerald-500/40' : 'ring-ink-200'}`}>
        <input
          id={id}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setResults(null)
            setMsg('')
            if (value) onChange(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); run() }
            if (e.key === 'Escape') setResults(null)
          }}
          onBlur={() => { if (!resolved && !results && !msg) run() }}
          placeholder={placeholder}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-[16px] font-semibold text-ink-800 outline-none placeholder:font-normal placeholder:text-ink-400 sm:text-[14px]"
        />
        {busy ? (
          <Loader2 size={16} className="mx-2.5 shrink-0 animate-spin text-brand-600" />
        ) : resolved ? (
          <Check size={16} className="mx-2.5 shrink-0 text-emerald-600" aria-label={t('route.found')} />
        ) : (
          <button type="button" onClick={run} disabled={!q.trim()} aria-label={t('route.search')} title={t('route.search')} className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-500 hover:bg-ink-100 disabled:opacity-30">
            <Search size={16} />
          </button>
        )}
      </div>
      {resolved && value.full && <p className="mt-0.5 truncate text-[11px] text-ink-400" title={value.full}>{value.full}</p>}
      {!resolved && q.trim() && !results && !busy && !msg && <p className="mt-0.5 text-[11px] text-ink-400">{t('route.pressEnter')}</p>}
      {msg && <p className="mt-0.5 text-[12px] font-semibold text-rose-700">{msg}</p>}
      {results?.length > 0 && (
        <ul className="absolute inset-x-0 z-30 mt-1 max-h-72 overflow-auto rounded-xl bg-white py-1 shadow-lg ring-1 ring-ink-200">
          {results.map((p) => (
            <li key={`${p.lat},${p.lng},${p.label}`}>
              <button type="button" onClick={() => pick(p)} className="block min-h-11 w-full px-3 py-1.5 text-left hover:bg-ink-50">
                <span className="block text-[13px] font-bold text-ink-800">{p.label}</span>
                <span className="block truncate text-[11.5px] text-ink-400">{p.full}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
