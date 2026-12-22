/* A new trip from facts: where from, where to, which dates. The route is
   built on real roads (lib/routePlan.js); the last place gets whatever
   nights the dates leave. Without places it is an empty plan on those dates. */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, House, MapPin, Flag, Plus, Loader2, Bot, CalendarRange } from 'lucide-react'
import { useTrip, toast } from '../store'
import { buildRouteDays } from '../lib/routePlan'
import { resizeDays } from '../lib/tripDates'
import { normalizeTrip, uid, fmtDate, dayDate, DAY_COLORS } from '../lib/utils'
import { HOSTED } from '../lib/hosted'
import Modal from './Modal'
import RangeCalendar from './RangeCalendar'
import { PlaceField, RowIcon, IconBtn, Counter } from './RouteEditor'

const townOf = (p) => (p.town || p.label).split(',')[0]

export default function NewTrip({ onClose, onChat }) {
  const { t } = useTranslation()
  const addTrip = useTrip((s) => s.addTrip)
  const [title, setTitle] = useState('')
  const [start, setStart] = useState(null)
  const [stops, setStops] = useState(() => [{ key: uid(), place: null, nights: 2 }])
  const [from, setFrom] = useState(null)
  const [to, setTo] = useState(null)
  const [guests, setGuests] = useState(2)
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState('')

  const nDays = from && to ? Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000) + 1 : null
  const ready = !!start && stops.every((s) => s.place)
  const setStop = (key, patch) => setStops((l) => l.map((s) => (s.key === key ? { ...s, ...patch } : s)))
  const pickStart = (iso) => {
    /* keep the length when the start moves; a first pick proposes a week */
    const d = new Date(`${iso}T12:00:00`)
    d.setDate(d.getDate() + (nDays ? nDays - 1 : 6))
    setFrom(iso)
    setTo(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)
  }

  const base = (extra) => normalizeTrip({
    title: title.trim() || t('store.newTrip'), startDate: from ?? '', phase: 'active',
    party: { guests, bedrooms: Math.ceil(guests / 2) }, days: [], checklist: [], ...extra,
  })

  const build = async () => {
    setErr('')
    setBusy({})
    try {
      const last = stops.length - 1
      const route = { start, stops: stops.map((s, i) => ({ ...s.place, nights: i === last ? (nDays ? 1 : s.nights) : s.nights })) }
      const name = title.trim() || [start, ...stops.map((s) => s.place)].map(townOf).join(' → ')
      let days = await buildRouteDays(base({}), route, { onProgress: setBusy })
      const needs = days.length
      if (nDays && nDays > needs) {
        days = resizeDays(days, nDays)
        route.stops[last].nights = 1 + nDays - needs
      }
      addTrip(base({ title: name, days, route }))
      toast(nDays && needs > nDays
        ? t('newTrip.tooShort', { count: needs, date: fmtDate(dayDate(from, needs - 1)) })
        : t('dashboard.toasts.created'))
    } catch (e) {
      setErr(e?.from ? t('route.error', { from: e.from, to: e.to }) : t('route.errorGeneric'))
      setBusy(null)
    }
  }

  const empty = () => {
    addTrip(base({
      days: Array.from({ length: nDays ?? 1 }, (_, i) => ({ title: t('common.dayN', { n: i + 1 }), night: '', color: DAY_COLORS[i % DAY_COLORS.length], items: [] })),
    }))
    toast(t('dashboard.toasts.created'))
  }

  return (
    <Modal wide onClose={() => { if (!busy) onClose() }}>
      <div className="p-5 pb-[calc(env(safe-area-inset-bottom)+20px)]" role="dialog" aria-label={t('store.newTrip')}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-ink-900">{t('store.newTrip')}</h2>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-500">{t('newTrip.intro')}</p>
          </div>
          <IconBtn Icon={X} label={t('common.cancel')} disabled={!!busy} onClick={onClose} />
        </div>

        <fieldset disabled={!!busy} className="mt-4 flex flex-col gap-3 disabled:opacity-60">
          <div className="flex items-start gap-2">
            <RowIcon Icon={House} />
            <PlaceField id="new-start" label={t('route.start')} placeholder={t('route.startPlaceholder')} value={start} onChange={setStart} />
          </div>
          {stops.map((s, i) => {
            const last = i === stops.length - 1
            return (
              <div key={s.key} className="flex items-start gap-2">
                <RowIcon Icon={last ? Flag : MapPin} />
                <div className="min-w-0 flex-1">
                  <PlaceField
                    id={`new-stop-${s.key}`}
                    label={last ? t('route.destination') : t('route.stop', { n: i + 1 })}
                    placeholder={last ? t('route.destPlaceholder') : t('route.stopPlaceholder')}
                    value={s.place}
                    onChange={(place) => setStop(s.key, { place })}
                  />
                  <div className="mt-1.5 flex items-center justify-between">
                    {last && nDays
                      ? <span className="text-[12px] font-semibold text-ink-500">{t('newTrip.restHere')}</span>
                      : (
                        <Counter
                          label={t('route.nightsLabel')} value={s.nights} min={last ? 1 : 0} max={30}
                          text={s.nights === 0 ? t('route.passThrough') : t('stays.nights', { count: s.nights })}
                          onChange={(nights) => setStop(s.key, { nights })}
                        />
                      )}
                    {!last && <IconBtn Icon={X} label={t('route.remove')} onClick={() => setStops((l) => l.filter((x) => x.key !== s.key))} />}
                  </div>
                </div>
              </div>
            )
          })}
          <button
            type="button"
            /* a new stop goes before the destination */
            onClick={() => setStops((l) => [...l.slice(0, -1), { key: uid(), place: null, nights: 1 }, l[l.length - 1]])}
            className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-xl px-2 text-[12.5px] font-bold text-brand-600 hover:text-brand-700"
          >
            <Plus size={14} /> {t('route.addStop')}
          </button>

          <div className="rounded-2xl p-3 ring-1 ring-ink-200">
            <p className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-ink-800">
              <CalendarRange size={15} className="text-brand-500" /> {t('newTrip.dates')}
              {nDays && <span className="font-semibold text-ink-500">· {t('datePicker.length', { count: nDays })}</span>}
            </p>
            <RangeCalendar start={from} end={to} onStart={pickStart} onEnd={setTo} />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] font-bold text-ink-800">{t('stays.guests')}</span>
            <Counter label={t('stays.guests')} value={guests} min={1} max={16} text={String(guests)} onChange={setGuests} />
          </div>
          <label className="text-[13px] font-bold text-ink-800">{t('newTrip.name')}
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('newTrip.namePlaceholder')} className="mt-1 min-h-11 w-full rounded-xl border border-ink-200 px-3 text-[16px] font-semibold outline-none placeholder:font-normal placeholder:text-ink-400 focus:border-brand-400 sm:text-[14px]" />
          </label>
        </fieldset>

        {err && <p role="alert" className="mt-3 text-[12.5px] font-semibold text-rose-700">{err}</p>}
        <button
          onClick={build}
          disabled={!ready || !!busy}
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 text-sm font-bold text-white shadow-md shadow-brand-500/30 transition hover:bg-brand-600 disabled:bg-ink-300 disabled:shadow-none"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {!busy ? t('newTrip.build') : busy.town ? t('route.findingTown') : busy.from ? t('route.routing', { from: busy.from, to: busy.to }) : t('route.starting')}
        </button>
        {!ready && !busy && <p className="mt-1.5 text-center text-[12px] text-ink-500">{t('newTrip.needPlaces')}</p>}
        {!busy && (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4">
            <button onClick={empty} className="min-h-11 text-[12.5px] font-bold text-ink-500 underline decoration-ink-300 underline-offset-2 hover:text-ink-700">{t('newTrip.empty')}</button>
            {!HOSTED && (
              <button onClick={onChat} className="inline-flex min-h-11 items-center gap-1.5 text-[12.5px] font-bold text-violet-700 hover:text-violet-800"><Bot size={15} /> {t('newTrip.chat')}</button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
