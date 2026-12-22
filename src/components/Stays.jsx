/* "Stays": who is travelling and the nightly budget, then every night of
   the trip with free ways to find a bed there — live Booking.com, Vacasa and
   Vrbo (via Holidu) homes (local headless search), real lodging from OpenStreetMap,
   and prefilled Airbnb / Vrbo / Booking.com / Google searches. */

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import { Users, BedDouble, Wallet, Star, Minus, Plus, Loader2, ExternalLink, MapPin, CalendarX, Check } from 'lucide-react'
import { useTrip, useUI, activeTrip, toast } from '../store'
import { stayGroups, stayLinks, searchBookingLive, searchRentalsLive, fits, stayPinsFrom, stayMapUrl, LIVE_STAYS } from '../lib/stays'
import { NO_SERVER } from '../lib/hosted'
import { readStayLink } from '../lib/staySites'
import { searchLodgingNear } from '../lib/corridor'
import { dayDate, fmtDate, fmtMoney, fmtKm } from '../lib/utils'
import { useCorridor } from './CorridorLayer'

export default function Stays() {
  const { t } = useTranslation()
  const trip = useTrip((s) => activeTrip(s))
  const groups = useMemo(() => stayGroups(trip), [trip])
  /* stay pins belong to this panel: clear them when it closes */
  useEffect(() => () => useCorridor.getState().patch({ stayPins: [] }), [])
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <PartyCard trip={trip} />
      {!trip.startDate && (
        <p className="flex gap-2 rounded-2xl bg-amber-50 p-3 text-[12.5px] leading-relaxed text-amber-900 ring-1 ring-amber-500/25">
          <CalendarX size={15} className="mt-0.5 shrink-0" /> {t('stays.noDates')}
        </p>
      )}
      {groups.length === 0 && (
        <div className="rounded-2xl border border-ink-200 bg-white p-6 text-center">
          <p className="text-sm font-semibold text-ink-700">{t('stays.emptyTitle')}</p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-ink-400">{t('stays.emptyBody')}</p>
        </div>
      )}
      {groups.map((g) => <StayCard key={g.key} g={g} trip={trip} />)}
      <p className="px-1 text-[11px] leading-relaxed text-ink-400">{t('stays.credit')}</p>
    </div>
  )
}

function Stepper({ id, label, Icon, value, min, max, onChange }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center justify-between gap-3">
      <span id={id} className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-700">
        <Icon size={15} className="text-ink-400" /> {label}
      </span>
      <div className="flex items-center gap-1" role="group" aria-labelledby={id}>
        <button onClick={() => onChange(Math.max(min, value - 1))} aria-label={t('stays.less')} className="grid size-11 place-items-center rounded-xl bg-ink-100 text-ink-700 hover:bg-ink-200">
          <Minus size={16} />
        </button>
        <span className="w-9 text-center font-display text-[15px] font-bold text-ink-900">{value}</span>
        <button onClick={() => onChange(Math.min(max, value + 1))} aria-label={t('stays.more')} className="grid size-11 place-items-center rounded-xl bg-ink-100 text-ink-700 hover:bg-ink-200">
          <Plus size={16} />
        </button>
      </div>
    </div>
  )
}

function PartyCard({ trip }) {
  const { t } = useTranslation()
  const setParty = useTrip((s) => s.setParty)
  const p = trip.party
  const cur = trip.currency ?? 'USD'
  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm">
      <h3 className="font-display text-[15px] font-bold text-ink-900">{t('stays.partyTitle')}</h3>
      <div className="mt-3 flex flex-col gap-2">
        <Stepper id="party-guests" label={t('stays.guests')} Icon={Users} value={p.guests} min={1} max={16} onChange={(guests) => setParty({ guests })} />
        <Stepper id="party-bedrooms" label={t('stays.bedrooms')} Icon={BedDouble} value={p.bedrooms} min={1} max={8} onChange={(bedrooms) => setParty({ bedrooms })} />
        <label className="flex items-center justify-between gap-3 text-[13px] font-semibold text-ink-700">
          <span className="flex items-center gap-1.5"><Wallet size={15} className="text-ink-400" /> {t('stays.maxNight', { cur })}</span>
          <input
            id="party-max-night"
            type="number"
            inputMode="numeric"
            min="0"
            step="10"
            value={p.maxNight || ''}
            placeholder={t('stays.noLimit')}
            onChange={(e) => setParty({ maxNight: Math.max(0, Number(e.target.value) || 0) })}
            className="min-h-11 w-28 rounded-xl border border-ink-200 bg-white px-3 text-right text-[16px] font-semibold text-ink-800"
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-[13px] font-semibold text-ink-700">
          <span className="flex items-center gap-1.5"><Star size={15} className="text-ink-400" /> {t('stays.minScore')}</span>
          <select
            id="party-min-score"
            value={p.minScore}
            onChange={(e) => setParty({ minScore: Number(e.target.value) })}
            className="min-h-11 rounded-xl border border-ink-200 bg-white px-3 text-[16px] font-semibold text-ink-800"
          >
            {[0, 7, 8, 8.5, 9].map((v) => <option key={v} value={v}>{v ? `${v}+ / 10` : t('stays.anyScore')}</option>)}
          </select>
        </label>
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">{t('stays.bedroomsHint')}</p>
    </section>
  )
}

function StayCard({ g, trip }) {
  const { t } = useTranslation()
  const setStay = useTrip((s) => s.setStay)
  const setFlyTo = useUI((s) => s.setFlyTo)
  const revealMap = useUI((s) => s.revealMap)
  const patchCorridor = useCorridor((s) => s.patch)
  const [live, setLive] = useState({ status: 'idle' })
  const [osm, setOsm] = useState({ status: 'idle' })
  const cur = trip.currency ?? 'USD'
  const party = trip.party
  const day = trip.days.find((d) => d.id === g.dayIds[0])
  const ci = dayDate(trip.startDate, g.dayIndexes[0])
  const co = dayDate(trip.startDate, g.dayIndexes[0] + g.nights)
  const links = stayLinks(g, party, cur)
  const booked = g.hotel && (g.hotel.price > 0 || g.hotel.links?.length) ? g.hotel : null

  const showPins = (list, kind) => {
    patchCorridor({ stayPins: stayPinsFrom(g, list, kind, cur) })
    if (g.lat != null) { revealMap(); setFlyTo({ lat: g.lat, lng: g.lng }) }
  }

  const loadLive = async () => {
    setLive({ status: 'loading' })
    /* one site failing must not hide the others */
    const [booking, rentals] = await Promise.allSettled([searchBookingLive(g, party, cur), searchRentalsLive(g, party, cur)])
    if (booking.status === 'rejected' && rentals.status === 'rejected') {
      const e = booking.reason
      setLive({ status: 'error', offline: e.message === 'NO_SERVER' || e instanceof TypeError })
      return
    }
    const b = booking.value
    const r = rentals.value
    const sources = [
      { id: 'booking', label: 'Booking.com', status: b && !b.hint ? 'ok' : 'error', count: b?.properties?.length ?? 0, search_url: b?.search_url ?? links.find((l) => l.id === 'booking')?.url },
      ...(r?.sources ?? [{ id: 'rentals', label: 'Vacasa / Vrbo', status: 'error', count: 0 }]),
    ]
    const properties = [...(b?.properties ?? []), ...(r?.properties ?? [])]
    setLive({ status: 'done', data: { properties, sources, results_found: b?.results_found, bookingCount: b?.properties?.length ?? 0 } })
    showPins(properties, 'booking')
  }
  const loadOsm = async () => {
    if (g.lat == null) return
    setOsm({ status: 'loading' })
    const list = await searchLodgingNear({ lat: g.lat, lng: g.lng })
    if (!list) { setOsm({ status: 'error' }); return }
    setOsm({ status: 'done', list })
    showPins(list, 'osm')
  }

  const use = (h) => {
    setStay(g.dayIds, h)
    toast(t('stays.usedToast', { name: h.name, n: g.nights }))
  }

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-display text-[15px] font-bold text-ink-900">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: day?.color }} />
            <span className="truncate">{g.name || t('stays.unnamed')}</span>
          </h3>
          <p className="mt-0.5 text-[12px] font-semibold text-ink-500">
            {ci && co ? `${fmtDate(ci)} → ${fmtDate(co)} · ` : ''}{t('stays.nights', { count: g.nights })}
            {' · '}{t('common.dayN', { n: g.dayIndexes[0] + 1 })}
          </p>
        </div>
        {g.lat != null && (
          <button onClick={() => { revealMap(); setFlyTo({ lat: g.lat, lng: g.lng }) }} title={t('along.onMap')} aria-label={t('along.onMap')} className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink-100 text-ink-600 hover:bg-ink-200">
            <MapPin size={16} />
          </button>
        )}
      </div>

      <div className={`mt-3 rounded-xl p-3 text-[12.5px] ring-1 ${booked ? 'bg-emerald-50/60 ring-emerald-300' : 'bg-ink-50 ring-ink-200'}`}>
        {booked ? (
          <span className="font-semibold text-ink-800">
            <Check size={13} strokeWidth={3} className="mr-1 inline text-emerald-600" />
            {booked.title}
            {booked.price > 0 && <span className="text-ink-500"> · {fmtMoney(booked.price, cur)}{t('hotels.perNight')} · {t('stays.totalN', { total: fmtMoney(booked.price * g.nights, cur) })}</span>}
          </span>
        ) : (
          <span className="font-semibold text-ink-500">{t('stays.notBooked')}</span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {links.map((l) => (
          <a key={l.id} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-ink-900 px-3 text-[12px] font-bold !text-white hover:bg-ink-700">
            <ExternalLink size={12} /> {l.label}
          </a>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-ink-400">{t('stays.linksHint', { guests: party.guests, bedrooms: party.bedrooms })}</p>

      <StayMap g={g} party={party} cur={cur} />
      <AddFound g={g} cur={cur} onUse={use} />

      {/* live prices: need a server with Chrome (local, or VITE_STAYS_API when hosted) */}
      {LIVE_STAYS && <div className="mt-4 border-t border-ink-100 pt-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[13px] font-bold text-ink-800">{t('stays.liveTitle')}</h4>
          {live.status !== 'loading' && (
            <button
              onClick={loadLive}
              disabled={!g.checkin}
              className="min-h-10 rounded-xl bg-violet-600 px-3 text-[12px] font-bold text-white hover:bg-violet-700 disabled:opacity-40"
            >
              {live.status === 'done' ? t('stays.refresh') : t('stays.liveGo')}
            </button>
          )}
        </div>
        {live.status === 'loading' && <p className="mt-2 flex items-center gap-2 text-[12px] font-semibold text-ink-500"><Loader2 size={14} className="animate-spin" /> {t('stays.liveLoading')}</p>}
        {live.status === 'error' && <p className="mt-2 text-[12px] font-semibold text-rose-700">{live.offline ? t(NO_SERVER ? 'stays.liveHostedOffline' : 'stays.liveOffline') : t('stays.liveError')}</p>}
        {live.status === 'done' && <LiveList data={live.data} party={party} cur={cur} onUse={use} />}
      </div>}

      {/* OpenStreetMap */}
      {g.lat != null && (
        <div className="mt-4 border-t border-ink-100 pt-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[13px] font-bold text-ink-800">{t('stays.osmTitle')}</h4>
            {osm.status !== 'loading' && osm.status !== 'done' && (
              <button onClick={loadOsm} className="min-h-10 rounded-xl bg-ink-100 px-3 text-[12px] font-bold text-ink-700 hover:bg-ink-200">
                {t('stays.osmGo')}
              </button>
            )}
          </div>
          {osm.status === 'loading' && <p className="mt-2 flex items-center gap-2 text-[12px] font-semibold text-ink-500"><Loader2 size={14} className="animate-spin" /> {t('stays.osmLoading')}</p>}
          {osm.status === 'error' && <p className="mt-2 text-[12px] font-semibold text-rose-700">{t('along.error')}</p>}
          {osm.status === 'done' && (
            osm.list.length === 0
              ? <p className="mt-2 text-[12px] text-ink-500">{t('stays.osmNone')}</p>
              : (
                <ul className="mt-2 flex flex-col gap-1.5">
                  {osm.list.slice(0, 12).map((p) => (
                    <li key={p.id} className="flex items-center gap-3 rounded-xl bg-ink-50 px-3 py-2 ring-1 ring-ink-200">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-bold text-ink-900">{p.name}</div>
                        <div className="text-[11.5px] font-semibold text-ink-500">
                          {t(`stays.kinds.${p.kind}`, { defaultValue: p.kind })}
                          {p.stars ? ` · ${'★'.repeat(Math.min(5, p.stars))}` : ''} · {fmtKm(p.distKm, 1)}
                          {p.phone ? ` · ${p.phone}` : ''}
                        </div>
                      </div>
                      {p.website && /^https?:\/\//.test(p.website) && (
                        <a href={p.website} target="_blank" rel="noopener noreferrer" className="shrink-0 text-[12px] font-bold text-brand-600 hover:text-brand-700">{t('along.website')}</a>
                      )}
                      <button
                        onClick={() => use({ name: p.name, lat: p.lat, lng: p.lng, url: p.website, source: t('along.website'), notes: p.phone ? `☎ ${p.phone}` : '' })}
                        className="min-h-9 shrink-0 rounded-lg bg-white px-2.5 text-[12px] font-bold text-ink-700 ring-1 ring-ink-200 hover:bg-ink-100"
                      >
                        {t('stays.use')}
                      </button>
                    </li>
                  ))}
                </ul>
              )
          )}
        </div>
      )}
    </section>
  )
}

/* Booking.com, Vrbo and Expedia prices on one map, in the visitor's browser */
function StayMap({ g, party, cur }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const url = stayMapUrl(g, party, cur, i18n.language)
  if (!url) return null
  return (
    <div className="mt-3">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-[13px] font-bold text-white hover:bg-emerald-800">
        <MapPin size={15} /> {open ? t('stays.mapClose') : t('stays.mapOpen')}
      </button>
      {open && (
        <>
          <iframe src={url} title={t('stays.mapOpen')} loading="lazy" className="mt-2 h-[460px] w-full rounded-xl border-0 bg-ink-50" />
          <p className="mt-1 text-[11px] text-ink-500">{t('stays.mapNote')}</p>
        </>
      )}
    </div>
  )
}

/* a place found on one of those sites, brought back by hand: works on any
   device, with the price the site showed to this visitor */
function AddFound({ g, cur, onUse }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState('')
  const [name, setName] = useState('')
  const [total, setTotal] = useState('')
  const found = readStayLink(link)
  const title = name.trim() || found?.name || ''
  const amount = Number(total)
  const ready = title && amount > 0 && (!link.trim() || found)
  const field = 'mt-1 min-h-11 w-full rounded-xl border border-ink-200 bg-white px-3 text-[16px] font-semibold text-ink-800'

  const add = (e) => {
    e.preventDefault()
    if (!ready) return
    /* the hotel item stores a nightly price: keep the cents so the total survives */
    onUse({ name: title, url: found?.url, source: found?.source, pricePerNight: Math.round((amount / g.nights) * 100) / 100, notes: '' })
    setOpen(false); setLink(''); setName(''); setTotal('')
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 text-[13px] font-bold text-white hover:bg-violet-700">
        <Plus size={15} /> {t('stays.foundOpen')}
      </button>
    )
  }
  return (
    <form onSubmit={add} className="mt-3 flex flex-col gap-2.5 rounded-xl bg-ink-50 p-3 text-[12.5px] font-semibold text-ink-700 ring-1 ring-ink-200">
      <label>{t('stays.foundLink')}
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" autoCapitalize="off" autoCorrect="off" className={field} />
      </label>
      {link.trim() && <p className={`-mt-1 text-[11.5px] ${found ? 'text-emerald-700' : 'text-rose-700'}`}>{found ? found.source : t('stays.foundBadLink')}</p>}
      <label>{t('stays.foundName')}
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={found?.name ?? ''} className={field} />
      </label>
      <label>{t('stays.foundTotal', { count: g.nights, cur })}
        <input value={total} onChange={(e) => setTotal(e.target.value)} type="number" inputMode="decimal" min="0" step="any" className={field} />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={!ready} className="min-h-11 flex-1 rounded-xl bg-violet-600 px-3 text-[13px] font-bold text-white hover:bg-violet-700 disabled:opacity-40">{t('stays.foundAdd')}</button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-xl bg-white px-3 text-[13px] font-bold text-ink-600 ring-1 ring-ink-200 hover:bg-ink-100">{t('stays.foundCancel')}</button>
      </div>
    </form>
  )
}

function LiveList({ data, party, cur, onUse }) {
  const { t, i18n } = useTranslation()
  const [source, setSource] = useState('all')
  const [all, setAll] = useState(false)
  const props = data.properties ?? []
  const sources = (data.sources ?? []).filter((s) => s.status !== 'unsupported')
  const problems = sources.filter((s) => s.status !== 'ok')
  if (!props.length) {
    return (
      <>
        <p className="mt-2 text-[12px] text-ink-500">{problems.length === sources.length ? t('stays.liveFallback') : t('stays.liveNone')}</p>
        <SourceProblems list={problems} />
      </>
    )
  }
  /* what fits first; then exact prices before typical ones */
  const rank = (p) => (fits(p, party, cur) === 'ok' ? 0 : 2) + (p.price_is_typical ? 1 : 0)
  const names = [...new Set(props.map((p) => p.source))]
  const sorted = props.filter((p) => source === 'all' || p.source === source).sort((a, b) => rank(a) - rank(b))
  const shown = all ? sorted : sorted.slice(0, 10)
  return (
    <>
      <SourceProblems list={problems} />
      {names.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {['all', ...names].map((n) => (
            <button
              key={n}
              onClick={() => { setSource(n); setAll(false) }}
              aria-pressed={source === n}
              className={`min-h-9 rounded-lg px-2.5 text-[12px] font-bold ring-1 ${source === n ? 'bg-ink-900 text-white ring-ink-900' : 'bg-white text-ink-600 ring-ink-200 hover:bg-ink-100'}`}
            >
              {n === 'all' ? t('stays.allSites') : n} {n === 'all' ? props.length : props.filter((p) => p.source === n).length}
            </button>
          ))}
        </div>
      )}
      {/* the count is read off Booking's page heading: trust it only when it is consistent */}
      {data.results_found > 0 && data.results_found >= data.bookingCount && data.results_found < 15 && (
        <p className="mt-2 text-[12px] font-semibold text-amber-800">{t('stays.fewLeft', { n: data.results_found })}</p>
      )}
      <ul className="mt-2 flex flex-col gap-1.5">
        {shown.map((p) => {
          const verdict = fits(p, party, cur)
          return (
            <li key={p.url ?? p.name} className={`flex items-center gap-3 rounded-xl px-3 py-2 ring-1 ${verdict === 'ok' ? 'bg-white ring-ink-200' : 'bg-ink-50 opacity-70 ring-ink-200'}`}>
              <div className="min-w-0 flex-1">
                <a href={p.url} target="_blank" rel="noopener noreferrer" className="block truncate text-[13px] font-bold text-ink-900 hover:text-violet-700">{p.name}</a>
                <div className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] font-semibold text-ink-500">
                  <span className="text-violet-700">{p.source} ·</span>
                  {p.price_per_night != null && <span className="text-ink-800">{p.price_is_typical ? '~' : ''}{fmtMoney(p.price_per_night, p.currency ?? cur)}{t('hotels.perNight')}</span>}
                  {p.total_price != null && <span>· {t('stays.totalN', { total: fmtMoney(p.total_price, p.currency ?? cur) })}</span>}
                  {p.review_score != null && (
                    <span className={`rounded px-1 text-white ${p.review_score >= 8.5 ? 'bg-emerald-600' : p.review_score >= 7.5 ? 'bg-sky-600' : 'bg-ink-500'}`}>
                      {p.review_score.toLocaleString(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                    </span>
                  )}
                  {p.review_count != null && <span>{t('hotels.reviews', { count: p.review_count, n: p.review_count.toLocaleString(i18n.language) })}</span>}
                  {p.bedrooms != null && <span>· {t('stays.beds', { n: p.bedrooms })}</span>}
                  {p.distKm != null && <span>· {fmtKm(p.distKm, 1)}</span>}
                  {p.price_is_typical && <span className="text-amber-800">· {t('stays.typical')}</span>}
                  {verdict !== 'ok' && <span className="text-rose-700">· {t(`stays.verdict.${verdict}`)}</span>}
                </div>
              </div>
              {p.available && (
                <button
                  onClick={() => onUse({ name: p.name, lat: p.lat, lng: p.lng, url: p.url, source: p.source, pricePerNight: p.price_per_night, ...(p.price_is_typical ? { notes: t('stays.typicalNote') } : {}) })}
                  className="min-h-9 shrink-0 rounded-lg bg-white px-2.5 text-[12px] font-bold text-ink-700 ring-1 ring-ink-200 hover:bg-ink-100"
                >
                  {t('stays.use')}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {sorted.length > shown.length && (
        <button onClick={() => setAll(true)} className="mt-2 min-h-10 w-full rounded-xl bg-ink-100 text-[12px] font-bold text-ink-700 hover:bg-ink-200">
          {t('stays.showAll', { n: sorted.length })}
        </button>
      )}
    </>
  )
}

function SourceProblems({ list }) {
  const { t } = useTranslation()
  return list.map((s) => (
    <p key={s.id} className="mt-2 text-[12px] text-ink-500">
      {t('stays.sourceDown', { name: s.label })}{' '}
      {s.search_url && <a href={s.search_url} target="_blank" rel="noopener noreferrer" className="font-bold text-violet-700 underline">{t('stays.openSite')}</a>}
    </p>
  ))
}
