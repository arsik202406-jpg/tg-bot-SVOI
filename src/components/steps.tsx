import { ArrowRight, Baby, Bell, Bus, CalendarPlus, Hand, Info, Check, ChevronDown, Clock, MapPin, Minus, Phone, Plus, Share2, Star, Users, Home, Wallet } from 'lucide-react';
import { checkPromo, childMaxAge, childPrice, postcodeOk, sendDateRequest, type PromoResult } from '../api';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Catalog, Departure, Draft, Trip } from '../types';
import { haptic, openLink, requestPhone, tg } from '../tg';
import Hero from './Hero';
import RoadScene from './RoadScene';
import VanMap from './VanMap';
import { Choice } from './ui';

function Placeholder({ trip, className, hero }: { trip: Trip; className?: string; hero?: boolean }) {
  return (
    <div className={`flex items-center justify-center bg-gradient-to-br from-accent-soft via-surface-2 to-surface-2 ${className ?? ''}`} aria-hidden>
      <div className={`text-center ${hero ? '-mt-16' : ''}`}>
        <div className="text-6xl leading-none">{trip.flag}</div>
        {!hero && <div className="mt-2 text-xs font-extrabold tracking-[0.2em] text-muted uppercase">{trip.country}</div>}
      </div>
    </div>
  );
}

// Обкладинка в списку: власне фото адміна або легке превʼю з каталогу
function TripImage({ trip, className }: { trip: Trip; className?: string }) {
  const [broken, setBroken] = useState(false);
  const src = trip.image || trip.thumb || trip.gallery?.[0];
  if (!src || broken) return <Placeholder trip={trip} className={className} />;
  return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className={`object-cover ${className ?? ''}`} />;
}

// Гортання фото локацій пальцем, з крапками-індикаторами
function TripGallery({ trip, className, quiet }: { trip: Trip; className?: string; quiet?: boolean }) {
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const [index, setIndex] = useState(0);
  const all = [trip.image, ...(trip.gallery ?? [])].filter((s): s is string => !!s && !broken.has(s));
  const photos = [...new Set(all)];
  const box = useRef<HTMLDivElement>(null);
  const [auto, setAuto] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const count = photos.length;
  // фото гортаються самі, доки людина не торкнеться
  useEffect(() => {
    if (!auto || count < 2) return;
    const t = setTimeout(() => {
      const el = box.current;
      if (el) el.scrollTo({ left: ((index + 1) % count) * el.clientWidth, behavior: 'smooth' });
    }, 4200);
    return () => clearTimeout(t);
  }, [auto, index, count]);
  if (photos.length === 0) return <Placeholder trip={trip} className={className} hero />;
  return (
    <div className={`relative ${className ?? ''}`}>
      <div
        ref={box}
        onPointerDown={() => setAuto(false)}
        className="no-scrollbar flex h-full w-full snap-x snap-mandatory overflow-x-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          setIndex(Math.round(el.scrollLeft / Math.max(el.clientWidth, 1)));
        }}
      >
        {photos.map((src, i) => (
          <div key={src} className="h-full w-full shrink-0 snap-center overflow-hidden">
            <img
              src={src}
              alt=""
              loading={i <= index + 1 ? 'eager' : 'lazy'}
              decoding="async"
              draggable={false}
              onError={() => setBroken((b) => new Set(b).add(src))}
              className={`h-full w-full object-cover ${i === index ? 'on' : ''}`}
            />
          </div>
        ))}
      </div>
      {photos.length > 1 && !quiet && (
        <div className="pointer-events-none absolute right-0 bottom-[60px] left-0 z-10 flex justify-center gap-1.5">
          {photos.map((src, i) => (
            <span key={src} className={`h-1.5 rounded-full bg-white shadow transition-all ${i === index ? 'w-5 opacity-100' : 'w-1.5 opacity-60'}`} />
          ))}
        </div>
      )}
    </div>
  );
}

function reviewWord(n: number): string {
  const d = n % 10, h = n % 100;
  if (d === 1 && h !== 11) return 'відгук';
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return 'відгуки';
  return 'відгуків';
}

// ---------- Крок 1: список поїздок ----------

const MON = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];
const WD = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export function TripList({ catalog, onPick, middle, friend }: { catalog: Catalog; onPick: (t: Trip, dep?: Departure) => void; middle?: ReactNode; friend?: ReactNode }) {
  const [country, setCountry] = useState<string | null>(null);
  const byId = new Map(catalog.trips.map((t) => [t.id, t]));
  const next = new Map<string, Departure>();
  for (const d of catalog.departures) {
    if (d.free > 0 && !next.has(d.trip_id)) next.set(d.trip_id, d);
  }
  // Найближчі виїзди — кожна дата окремою карткою
  const upcoming = catalog.departures
    .filter((d) => d.free > 0 && byId.has(d.trip_id))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 12);
  const mainCountry = (t: Trip) => t.country.split(',')[0].trim();
  // фільтр за основною країною поїздки, найпопулярніші — першими
  const countCount = new Map<string, number>();
  for (const t of catalog.trips) countCount.set(mainCountry(t), (countCount.get(mainCountry(t)) ?? 0) + 1);
  const countries = Array.from(new Map(catalog.trips.map((t) => [mainCountry(t), t.flag])).entries()).sort((a, b) => (countCount.get(b[0]) ?? 0) - (countCount.get(a[0]) ?? 0));
  const list = catalog.trips
    .filter((t) => !country || mainCountry(t) === country)
    .sort((a, b) => {
      const da = next.get(a.id)?.date ?? '9999';
      const db = next.get(b.id)?.date ?? '9999';
      return da.localeCompare(db);
    });

  const main = upcoming[0];
  const lead = main ? byId.get(main.trip_id)! : list[0];
  const when = (d: Departure) => {
    const days = Math.round((new Date(d.date + 'T12:00:00').getTime() - new Date(new Date().toDateString()).getTime() - 12 * 3600e3) / 864e5);
    return days <= 0 ? 'сьогодні' : days === 1 ? 'завтра' : days <= 21 ? `через ${days} ${days < 5 || days === 21 ? (days === 21 ? 'день' : 'дні') : 'днів'}` : '';
  };

  return (
    <div>
      <Hero
        key={lead.id}
        glow={lead.thumb || lead.image}
        media={<TripGallery trip={lead} className="ken-burns h-full w-full" quiet />}
        title={
          <>
            <div className="t-cap mb-1.5 flex items-center gap-1.5 opacity-95">
              {main ? <><Clock size={14} /> Найближчий виїзд{when(main) && ` · ${when(main)}`}</> : <>{lead.flag} {lead.country}</>}
            </div>
            <h1 className="t-display">{lead.short_title}</h1>
          </>
        }
        panel={
          <>
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="t-title">{main ? main.label : lead.duration}</div>
                <div className="t-cap mt-1 text-muted">{main ? main.free_label ?? `вільно ${main.free} з 8` : 'збираємо групу'}</div>
              </div>
              <div className="text-right">
                <div className="t-title text-accent">{lead.price} €</div>
                <div className="t-cap mt-1 text-muted">з людини</div>
              </div>
            </div>
            <button type="button" onClick={() => onPick(lead, main)} className="btn-primary sheen mt-3.5 flex w-full items-center justify-center gap-2">
              {main ? 'Забронювати' : 'Хочу поїхати'} <ArrowRight size={19} />
            </button>
          </>
        }
      />
      <div className="t-cap mt-5 flex justify-between gap-2 px-1 whitespace-nowrap">
        <span className="flex items-center gap-1"><Users size={15} className="text-accent" /> до 8 людей</span>
        <span className="flex items-center gap-1"><Home size={15} className="text-accent" /> від дому</span>
        <span className="flex items-center gap-1"><Wallet size={15} className="text-accent" /> оплата при посадці</span>
      </div>
      {upcoming.length > 1 && (
        <>
          <h2 className="t-title mt-7 mb-3 px-1">Найближчі виїзди</h2>
          <div className="-mx-5 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 pb-5 [scrollbar-width:none]">
            {upcoming.slice(1).map((d, i) => {
              const t = byId.get(d.trip_id)!;
              const dt = new Date(d.date + 'T12:00:00');
              const few = d.free_label ? false : d.free <= 3;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onPick(t, d)}
                  className="fade-in relative aspect-[4/5] w-[70%] max-w-[270px] shrink-0 snap-start overflow-hidden rounded-[26px] text-left shadow-[var(--glass-shadow)] transition-transform active:scale-[0.98]"
                  style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }}
                >
                  <TripImage trip={t} className="zoom-in absolute inset-0 h-full w-full" />
                  <div className="glass-chip absolute top-3 left-3 flex flex-col items-center rounded-2xl px-3 py-2 leading-none">
                    <span className="text-[13px] font-bold">{WD[dt.getDay()]}</span>
                    <span className="t-title my-0.5">{dt.getDate()}</span>
                    <span className="text-[13px] font-bold">{MON[dt.getMonth()]}</span>
                  </div>
                  <div className={`t-cap absolute top-3 right-3 flex items-center gap-1.5 rounded-full px-3 py-1.5 ${few ? 'bg-danger text-white' : 'glass-chip'}`}>
                    {few && <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-white" />}
                    {d.free_label ?? (few ? `лишилось ${d.free}` : `вільно ${d.free}`)}
                  </div>
                  <div className="glass !absolute inset-x-2.5 bottom-2.5 !rounded-[18px] p-3 !shadow-none">
                    <div className="line-clamp-2 text-[16px] leading-tight font-extrabold">{t.short_title}</div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="t-title">{t.price} €</span>
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-accent-ink"><ArrowRight size={18} /></span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {middle}
      {friend}

      <div className="mt-6"><RoadScene /></div>
      <h2 className="t-title mt-5 mb-3 px-1">Усі напрямки</h2>
      <div className="-mx-5 mb-3 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
        <button type="button" onClick={() => setCountry(null)} className={`shrink-0 rounded-full px-4 py-2 text-[14px] font-bold ${!country ? 'bg-ink text-bg' : 'bg-surface shadow-sm'}`}>
          Усі
        </button>
        {countries.map(([c, flag]) => (
          <button key={c} type="button" onClick={() => setCountry(country === c ? null : c)} className={`shrink-0 rounded-full px-4 py-2 text-[14px] font-bold ${country === c ? 'bg-ink text-bg' : 'bg-surface shadow-sm'}`}>
            {flag} {c}
          </button>
        ))}
      </div>
      <div className="space-y-2.5">
        {list.map((t, i) => {
          const d = next.get(t.id);
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onPick(t)}
              className="card fade-in flex w-full items-center gap-3 overflow-hidden p-2.5 text-left transition-transform active:scale-[0.99]"
              style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
            >
              <div className="h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-surface-2">
                <TripImage trip={t} className="h-full w-full" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="line-clamp-2 text-[16px] leading-snug font-extrabold">{t.short_title}</h3>
                  <span className="shrink-0 text-[16px] font-extrabold text-accent">{t.price} €</span>
                </div>
                <div className="mt-0.5 text-[13px] font-semibold text-muted">{t.flag} {t.country} · {t.duration}</div>
                <div className={`mt-1 inline-flex items-center gap-1 text-[13px] font-bold ${d ? 'text-accent' : 'text-muted'}`}>
                  {d ? <><Clock size={13} /> {d.label}</> : <span className="inline-flex items-center gap-1 text-accent"><Hand size={13} /> Хочу поїхати <ArrowRight size={13} /></span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------- Крок 2: тур, дата, кількість людей ----------

export function TripStep({ trip, catalog, departures, draft, setDraft, onWaitlist, waitlisted }: {
  trip: Trip;
  catalog: Catalog;
  departures: Departure[];
  draft: Draft;
  setDraft: (d: Partial<Draft>) => void;
  onWaitlist: () => void;
  waitlisted: boolean;
}) {
  const [showProgram, setShowProgram] = useState(false);
  const dep = departures.find((d) => d.id === draft.departureId);
  const minPax = catalog.min_pax ?? 5;
  const reviews = catalog.reviews?.[trip.id];
  const maxPax = dep ? dep.free : 8;

  return (
    <div className="space-y-5">
      <Hero
        glow={trip.thumb || trip.image}
        media={<TripGallery trip={trip} className="ken-burns h-full w-full" />}
        title={
          <>
            <div className="t-cap mb-1.5 opacity-95">{trip.flag} {trip.country}</div>
            <h1 className={trip.short_title.length > 22 ? 't-display !text-[30px]' : 't-display'}>{trip.short_title}</h1>
          </>
        }
        panel={
          <div className="grid grid-cols-3 text-center">
            <div><div className="t-title text-accent">{trip.price} €</div><div className="t-cap mt-0.5 text-muted">з людини</div></div>
            <div className="border-x border-ink/10"><div className="t-title">{trip.duration}</div><div className="t-cap mt-0.5 text-muted">у дорозі</div></div>
            <div><div className="t-title">від {minPax}</div><div className="t-cap mt-0.5 text-muted">людей, і їдемо</div></div>
          </div>
        }
      />
      <div className="card overflow-hidden">
        <div className="p-4">
          <ul className="space-y-2">
            {trip.highlights.map((h) => (
              <li key={h} className="t-body flex gap-2.5">
                <Check size={20} className="mt-0.5 shrink-0 text-accent" />
                {h}
              </li>
            ))}
          </ul>
          {trip.program.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowProgram(!showProgram)}
                className="mt-4 flex w-full items-center justify-between rounded-xl bg-surface-2 px-4 py-3 text-[15px] font-bold"
                aria-expanded={showProgram}
              >
                Програма по годинах
                <ChevronDown size={20} className={`transition-transform ${showProgram ? 'rotate-180' : ''}`} />
              </button>
              {showProgram && (
                <ol className="mt-3 space-y-3 border-l-2 border-accent-soft pl-4 fade-in">
                  {trip.program.map((p) => (
                    <li key={p} className="text-[15px] leading-snug font-medium">
                      {p}
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
          {trip.included && (
            <div className="mt-4 grid gap-3 rounded-xl bg-surface-2 px-4 py-3">
              <div>
                <div className="text-[15px] font-bold">✅ Входить у вартість</div>
                <ul className="mt-1.5 space-y-1">
                  {trip.included.map((n) => (
                    <li key={n} className="text-[14px] leading-snug">• {n}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-[15px] font-bold">➖ Оплачуєте самі</div>
                <ul className="mt-1.5 space-y-1">
                  {(trip.excluded ?? []).map((n) => (
                    <li key={n} className="text-[14px] leading-snug">• {n}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {trip.notes && trip.notes.length > 0 && (
            <div className="mt-4 rounded-xl bg-surface-2 px-4 py-3">
              <div className="flex items-center gap-1.5 text-[15px] font-bold"><Info size={17} className="text-accent" /> Корисно знати</div>
              <ul className="mt-2 space-y-1.5">
                {trip.notes.map((n) => (
                  <li key={n} className="text-[14px] leading-snug">
                    {n}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {catalog.bot_username && (
            <button
              type="button"
              onClick={() => {
                const link = `https://t.me/${catalog.bot_username}?start=trip_${trip.id}`;
                openLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`Поїхали разом: ${trip.flag} ${trip.short_title} 🚐`)}`);
              }}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-line py-3 text-[15px] font-bold"
            >
              <Share2 size={18} /> Поділитися з друзями
            </button>
          )}
        </div>
      </div>

      {reviews && reviews.count > 0 && (
        <section className="card p-4">
          <div className="flex items-center gap-2">
            <Star size={20} className="fill-current text-warm" />
            <span className="text-lg font-extrabold">{reviews.avg.toFixed(1)}</span>
            <span className="text-[15px] font-semibold text-muted">· {reviews.count} {reviewWord(reviews.count)}</span>
          </div>
          <div className="mt-3 space-y-3">
            {reviews.items.map((r, i) => (
              <div key={i} className="border-t border-line pt-3 first:border-0 first:pt-0">
                <div className="text-sm font-bold">
                  {'⭐'.repeat(r.rating)} <span className="text-muted">{r.name}</span>
                </div>
                {r.text && <p className="mt-1 text-[15px] leading-snug font-medium">«{r.text}»</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      <section id="dates" className="scroll-mt-4">
        <h3 className="t-title mb-3 px-1">Оберіть дату</h3>
        {departures.length === 0 ? (
          <div className="card p-5 text-center">
            <p className="text-[15px] font-semibold text-muted">Дати на цю поїздку ще не призначені.</p>
            <button
              type="button"
              disabled={waitlisted}
              onClick={onWaitlist}
              className="btn-primary mt-4 flex w-full items-center justify-center gap-2"
            >
              <Hand size={19} />
              {waitlisted ? 'Готово! Напишемо вам першими' : 'Хочу поїхати'}
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {departures.map((d) => (
              <Choice
                key={d.id}
                active={d.id === draft.departureId}
                disabled={d.free <= 0}
                onClick={() => {
                  haptic('select');
                  {
                    const pax = Math.min(draft.pax, Math.max(d.free, 1));
                    const kids = Math.max(0, Math.min(draft.kids, pax - 1));
                    setDraft({ departureId: d.id, pax, kids, kidAges: draft.kidAges.slice(0, kids), seats: [] });
                  }
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[17px] font-extrabold">{d.label}</span>
                  <span className={`text-sm font-bold ${d.free <= 2 ? 'text-warm' : 'text-muted'}`}>
                    {d.free_label ?? (d.free > 0 ? `вільно ${d.free} з 8` : 'місць немає')}
                  </span>
                </div>
                {d.free > 0 && d.booked != null && d.booked < minPax && (
                  <div className="mt-1 text-[13px] font-semibold text-muted">
                    {(d.booked ?? 0) === 0 ? `Станьте першим — їдемо від ${minPax} людей` : `Ще ${minPax - (d.booked ?? 0)} — і поїздка гарантована`}
                  </div>
                )}
              </Choice>
            ))}
          </div>
        )}
      </section>

      {dep && dep.booked != null && <GroupProgress key={dep.id} catalog={catalog} dep={dep} pax={draft.pax} minPax={minPax} />}

      {departures.length > 0 && <ProposeDate tripId={trip.id} />}

      {dep && (
        <section className="fade-in">
          <h3 className="t-title mb-3 px-1">Скільки людей поїде?</h3>
          <div className="card flex items-center justify-between p-3">
            <button
              type="button"
              aria-label="Менше"
              disabled={draft.pax <= 1}
              onClick={() => {
                haptic();
                const pax = draft.pax - 1;
                const kids = Math.min(draft.kids, pax - 1);
                setDraft({ pax, kids, kidAges: draft.kidAges.slice(0, kids), seats: [] });
              }}
              className="flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-2 disabled:opacity-35"
            >
              <Minus size={24} />
            </button>
            <div className="text-center">
              <div className="text-3xl font-extrabold">{draft.pax}</div>
              <div className="text-sm font-semibold text-muted">
                <Users size={14} className="mr-1 inline" />
                {draft.pax === 1 ? 'людина' : draft.pax < 5 ? 'людини' : 'людей'}
              </div>
            </div>
            <button
              type="button"
              aria-label="Більше"
              disabled={draft.pax >= maxPax}
              onClick={() => {
                haptic();
                setDraft({ pax: draft.pax + 1, seats: [] });
              }}
              className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-accent-ink disabled:opacity-35"
            >
              <Plus size={24} />
            </button>
          </div>
          {draft.pax >= 2 && <KidsPicker trip={trip} draft={draft} setDraft={setDraft} />}
        </section>
      )}
    </div>
  );
}

// Діти до 12 років: кількість і вік кожної дитини (для автокрісла)
function KidsPicker({ trip, draft, setDraft }: { trip: Trip; draft: Draft; setDraft: (d: Partial<Draft>) => void }) {
  const maxKids = draft.pax - 1;
  const maxAge = childMaxAge(trip);
  const setKids = (n: number) => {
    haptic();
    const ages = draft.kidAges.slice(0, n);
    while (ages.length < n) ages.push(null);
    setDraft({ kids: n, kidAges: ages });
  };
  return (
    <div className="card mt-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[15px] font-extrabold">
            <Baby size={18} className="text-accent" /> З них дітей до {maxAge + 1} років
          </div>
          <div className="mt-0.5 text-[13px] font-semibold text-muted">
            Дитячий квиток: <b className="text-accent">{childPrice(trip)} €</b> замість {trip.price} €
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" aria-label="Менше дітей" disabled={draft.kids <= 0} onClick={() => setKids(draft.kids - 1)}
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-2 disabled:opacity-35">
            <Minus size={20} />
          </button>
          <div className="w-6 text-center text-xl font-extrabold">{draft.kids}</div>
          <button type="button" aria-label="Більше дітей" disabled={draft.kids >= maxKids} onClick={() => setKids(draft.kids + 1)}
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-accent-ink disabled:opacity-35">
            <Plus size={20} />
          </button>
        </div>
      </div>
      {draft.kids > 0 && (
        <div className="mt-4 space-y-2.5 fade-in">
          <p className="text-[13px] leading-snug font-semibold text-muted">Вік потрібен, щоб підготувати дитяче автокрісло або бустер.</p>
          {Array.from({ length: draft.kids }, (_, i) => (
            <label key={i} className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-2.5">
              <span className="text-[15px] font-bold">{draft.kids > 1 ? `Вік ${i + 1}-ї дитини` : 'Вік дитини'}</span>
              <select
                value={draft.kidAges[i] ?? ''}
                onChange={(e) => {
                  const ages = [...draft.kidAges];
                  while (ages.length < draft.kids) ages.push(null);
                  ages[i] = e.target.value === '' ? null : Number(e.target.value);
                  setDraft({ kidAges: ages });
                }}
                className="rounded-lg border-2 border-line bg-surface px-3 py-1.5 text-[15px] font-bold"
              >
                <option value="">— оберіть —</option>
                {Array.from({ length: maxAge + 1 }, (_, a) => (
                  <option key={a} value={a}>
                    {a === 0 ? 'до 1 року' : `${a} ${a === 1 ? 'рік' : a < 5 ? 'роки' : 'років'}`}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

// Наочно: хто вже їде, де сядете ви і скільки бракує до гарантованої поїздки
function GroupProgress({ catalog, dep, pax, minPax }: { catalog: Catalog; dep: Departure; pax: number; minPax: number }) {
  const booked = dep.booked ?? 0;
  const [shown, setShown] = useState(0); // місця «сідають» по одному
  useEffect(() => {
    if (shown >= booked) return;
    const t = setTimeout(() => setShown((n) => n + 1), shown === 0 ? 350 : 170);
    return () => clearTimeout(t);
  }, [shown, booked]);
  const takenNos = dep.taken.slice(0, shown);
  const mine = catalog.seats.map((s) => s.no).filter((no) => !dep.taken.includes(no)).slice(-pax);
  const withMe = booked + pax;
  const left = Math.max(0, minPax - withMe);
  const cap = catalog.seats.length || 8;
  const rows = [1, 2, 3].map((r) => catalog.seats.filter((s) => s.row === r));
  const seat = (no: number) => {
    const isTaken = takenNos.includes(no);
    const isMine = mine.includes(no);
    return (
      <span
        key={no}
        className={`flex h-7 flex-1 items-center justify-center rounded-lg text-[11px] font-extrabold transition-all duration-300 ${
          isTaken ? 'seat-pop bg-ink text-bg' : isMine ? 'seat-mine bg-accent text-accent-ink' : 'bg-surface text-muted'
        }`}
      >
        {isMine ? 'ви' : isTaken ? '✓' : ''}
      </span>
    );
  };
  return (
    <section className="card fade-in flex items-center gap-4 p-4" aria-label={`Зайнято ${booked} з ${cap}`}>
      <div className="w-[104px] shrink-0 rounded-[18px] border-2 border-line bg-surface-2 p-1.5" aria-hidden>
        <div className="mx-4 mb-1.5 h-1 rounded-full bg-line" />
        <div className="flex gap-1">
          <span className="flex h-7 flex-1 items-center justify-center rounded-lg border border-dashed border-line text-[12px]">🧑‍✈️</span>
          {rows[0].map((s) => seat(s.no))}
        </div>
        <div className="mt-1 flex gap-1">{rows[1].map((s) => seat(s.no))}</div>
        <div className="mt-1 flex gap-1">{rows[2].map((s) => seat(s.no))}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] leading-snug font-extrabold">
          {left > 0 ? `З вами буде ${withMe}. Ще ${left} — і їдемо!` : booked >= minPax ? 'Поїздка гарантована' : 'З вами поїздка гарантована!'}
        </div>
        <div className="relative mt-2.5 h-2.5 overflow-hidden rounded-full bg-line">
          <div className="absolute inset-y-0 left-0 rounded-full bg-accent/35 transition-all duration-500" style={{ width: `${(Math.min(withMe, cap) / cap) * 100}%` }} />
          <div className="absolute inset-y-0 left-0 rounded-full bg-accent transition-all duration-700" style={{ width: `${(Math.min(shown, cap) / cap) * 100}%` }} />
          <div className="absolute inset-y-0 w-0.5 bg-ink/60" style={{ left: `${(minPax / cap) * 100}%` }} />
        </div>
        <div className="mt-1.5 text-[13px] font-semibold text-muted">
          Уже їде {booked} з {cap} · їдемо від {minPax} людей
        </div>
      </div>
    </section>
  );
}

function ProposeDate({ tripId }: { tripId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [error, setError] = useState('');

  if (state === 'done') {
    return (
      <div className="rounded-2xl bg-accent-soft p-4 text-[15px] font-bold text-accent fade-in">
        ✓ Дякуємо! Передали менеджеру. Якщо збереться група — додамо дату й напишемо вам першими.
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line py-3.5 text-[15px] font-bold text-muted">
        <CalendarPlus size={19} /> Не підходить дата? Запропонуйте свою
      </button>
    );
  }
  return (
    <div className="card space-y-3 p-4 fade-in">
      <label className="block">
        <span className="mb-2 block text-[15px] font-extrabold">Яка дата вам зручна і скільки вас буде?</span>
        <textarea className="field min-h-[80px] resize-none" value={text} onChange={(e) => setText(e.target.value)} placeholder="Наприклад: 14 або 21 грудня, нас 4" />
      </label>
      {state === 'error' && <p className="text-sm font-bold text-danger">{error}</p>}
      <button
        type="button"
        className="btn-primary w-full"
        disabled={text.trim().length < 2 || state === 'sending'}
        onClick={async () => {
          setState('sending');
          try {
            await sendDateRequest(tripId, text.trim());
            haptic('success');
            setState('done');
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Помилка');
            setState('error');
          }
        }}
      >
        {state === 'sending' ? 'Надсилаємо…' : 'Надіслати менеджеру'}
      </button>
    </div>
  );
}

// ---------- Крок 3: місця ----------

export function SeatStep({ catalog, dep, draft, setDraft }: { catalog: Catalog; dep: Departure; draft: Draft; setDraft: (d: Partial<Draft>) => void }) {
  const need = draft.pax;
  const left = need - draft.seats.length;

  const toggle = (no: number) => {
    let seats = [...draft.seats];
    if (seats.includes(no)) seats = seats.filter((s) => s !== no);
    else if (seats.length < need) seats.push(no);
    else if (need === 1) seats = [no];
    else {
      haptic('error');
      return;
    }
    setDraft({ seats, auto: false });
  };

  const photos = catalog.van_photos ?? [];
  return (
    <div className="space-y-5">
      {photos.length > 0 && (
        <div>
          <h3 className="mb-2 px-1 text-[15px] font-extrabold">📸 Наш Opel Vivaro</h3>
          <div className="-mx-5 flex snap-x gap-2.5 overflow-x-auto px-5 pb-1">
            {photos.map((src) => (
              <img key={src} src={src} alt="Салон мінівена" loading="lazy" className="h-36 w-56 shrink-0 snap-start rounded-2xl object-cover" />
            ))}
          </div>
        </div>
      )}
      <Choice active={draft.auto} onClick={() => setDraft({ auto: true, seats: [] })}>
        <div className="flex items-center gap-3">
          <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${draft.auto ? 'border-accent bg-accent text-accent-ink' : 'border-line'}`}>
            {draft.auto && <Check size={16} strokeWidth={3} />}
          </div>
          <div>
            <div className="text-[17px] font-extrabold">Будь-які вільні місця</div>
            <div className="text-sm font-semibold text-muted">Без доплати — водій посадить на вільні</div>
          </div>
        </div>
      </Choice>
      <Choice active={!draft.auto} onClick={() => setDraft({ auto: false })}>
        <div className="flex items-center gap-3">
          <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${!draft.auto ? 'border-accent bg-accent text-accent-ink' : 'border-line'}`}>
            {!draft.auto && <Check size={16} strokeWidth={3} />}
          </div>
          <div>
            <div className="text-[17px] font-extrabold">Хочу обрати місце</div>
            <div className="text-sm font-semibold text-muted">+5 € за місце · місце 7 безкоштовно</div>
          </div>
        </div>
      </Choice>

      {!draft.auto && (
        <div className="fade-in">
          <p className="mb-3 text-center text-[15px] font-bold" aria-live="polite">
            {left > 0 ? `Оберіть ще ${left} ${left === 1 ? 'місце' : left < 5 ? 'місця' : 'місць'}` : '✓ Усі місця обрано'}
          </p>
          <VanMap seats={catalog.seats} taken={dep.taken} selected={draft.seats} onToggle={toggle} />
        </div>
      )}
    </div>
  );
}

// ---------- Крок 4: адреса і контакти ----------

export function PickupStep({ catalog, draft, setDraft }: { catalog: Catalog; draft: Draft; setDraft: (d: Partial<Draft>) => void }) {
  const [asking, setAsking] = useState(false);
  const canRequest = Boolean(tg?.requestContact);

  return (
    <div className="space-y-6">
      <section>
        <h3 className="t-title mb-3 px-1">Звідки вас забрати?</h3>
        <div className="grid grid-cols-2 gap-2.5">
          {catalog.pickup_cities.map((c) => (
            <Choice key={c.id} active={draft.city === c.id} onClick={() => setDraft({ city: c.id })}>
              <div className="text-[16px] font-extrabold">{c.name}</div>
              <div className="mt-0.5 text-[13px] leading-snug font-semibold text-muted">{c.hint}</div>
            </Choice>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <label className="block">
          <span className="mb-2 flex items-center gap-1.5 px-1 text-[15px] font-extrabold">
            <MapPin size={17} /> Адреса <span className="font-semibold text-muted">(можна пізніше)</span>
          </span>
          <input
            className="field"
            value={draft.address}
            onChange={(e) => setDraft({ address: e.target.value })}
            placeholder="Вулиця, будинок, місто"
            autoComplete="street-address"
          />
        </label>

        <div className="grid grid-cols-[2fr_3fr] gap-2.5">
          <label className="block">
            <span className="mb-2 block px-1 text-[15px] font-extrabold">Індекс</span>
            <input
              className={`field ${draft.postcode && !postcodeOk(draft.postcode) ? 'border-danger' : ''}`}
              value={draft.postcode}
              onChange={(e) => setDraft({ postcode: e.target.value.toUpperCase().slice(0, 8) })}
              placeholder="66111"
              inputMode="numeric"
              autoComplete="postal-code"
            />
          </label>
          <label className="block">
            <span className="mb-2 block px-1 text-[15px] font-extrabold">
              Район <span className="font-semibold text-muted">(необов’язково)</span>
            </span>
            <input className="field" value={draft.district} onChange={(e) => setDraft({ district: e.target.value })} placeholder="напр. Burbach" />
          </label>
        </div>
        <p className="-mt-1 px-1 text-[13px] font-semibold text-muted">Адресу можна додати потім у «Мої». Якщо пишете адресу, вкажіть і індекс.</p>

        <label className="block">
          <span className="mb-2 block px-1 text-[15px] font-extrabold">Ім’я</span>
          <input className="field" value={draft.name} onChange={(e) => setDraft({ name: e.target.value })} placeholder="Як до вас звертатись" autoComplete="name" />
        </label>

        <div>
          <span className="mb-2 flex items-center gap-1.5 px-1 text-[15px] font-extrabold">
            <Phone size={17} /> Телефон
          </span>
          <input
            className="field"
            type="tel"
            inputMode="tel"
            value={draft.phone}
            onChange={(e) => setDraft({ phone: e.target.value })}
            placeholder="+49 170 1234567"
            autoComplete="tel"
          />
          {canRequest && (
            <button
              type="button"
              disabled={asking}
              onClick={async () => {
                setAsking(true);
                const p = await requestPhone();
                setAsking(false);
                if (p) {
                  haptic('success');
                  setDraft({ phone: p });
                }
              }}
              className="mt-2 w-full rounded-xl bg-accent-soft py-3 text-[15px] font-bold text-accent"
            >
              📱 Взяти номер із Telegram
            </button>
          )}
        </div>

        <label className="block">
          <span className="mb-2 block px-1 text-[15px] font-extrabold">
            Побажання <span className="font-semibold text-muted">(необов’язково)</span>
          </span>
          <textarea
            className="field min-h-[88px] resize-none"
            value={draft.comment}
            onChange={(e) => setDraft({ comment: e.target.value })}
            placeholder="Наприклад: з дитиною 5 років, велика валіза"
          />
        </label>
      </section>
    </div>
  );
}

// ---------- Крок 5: перевірка ----------

function PromoBox({ dep, draft, promo, onPromo }: { dep: Departure; draft: Draft; promo: PromoResult | null; onPromo: (p: PromoResult | null) => void }) {
  const [code, setCode] = useState(promo?.code ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(Boolean(promo));
  if (promo) {
    return (
      <div className="card flex items-center justify-between gap-3 p-4">
        <div className="text-[15px] font-bold">
          🎟 Промокод <span className="text-accent">{promo.code}</span>
          <div className="text-[13px] font-semibold text-muted">{promo.text}</div>
        </div>
        <button type="button" onClick={() => onPromo(null)} className="text-sm font-bold text-muted underline">
          Прибрати
        </button>
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full py-1 text-[15px] font-bold text-accent">
        🎟 Маю промокод
      </button>
    );
  }
  const apply = async () => {
    setBusy(true);
    setError('');
    try {
      onPromo(await checkPromo(code.trim(), dep.id, draft.pax, draft.kids, draft.phone));
      haptic('success');
    } catch (e) {
      haptic('error');
      setError(e instanceof Error ? e.message : 'Не вдалося перевірити код');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card p-4">
      <div className="flex gap-2">
        <input
          className="field flex-1 uppercase"
          placeholder="Промокод, напр. СВОЇ"
          value={code}
          autoFocus
          aria-label="Промокод"
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && code.trim() && apply()}
        />
        <button type="button" disabled={!code.trim() || busy} onClick={apply} className="rounded-2xl bg-accent px-4 text-[15px] font-extrabold text-accent-ink disabled:opacity-40">
          {busy ? '…' : 'OK'}
        </button>
      </div>
      {error && <p className="mt-2 text-sm font-bold text-danger">{error}</p>}
    </div>
  );
}

export function ReviewStep({ trip, dep, draft, catalog, total, onPrivacy, promo, onPromo, refPercent = 0, refInviter = null }: { trip: Trip; dep: Departure; draft: Draft; catalog: Catalog; total: number; onPrivacy: () => void; promo: PromoResult | null; onPromo: (p: PromoResult | null) => void; refPercent?: number; refInviter?: string | null }) {
  const city = catalog.pickup_cities.find((c) => c.id === draft.city)?.name ?? draft.city;
  const fee = draft.auto ? 0 : draft.seats.reduce((s, n) => s + (catalog.seats.find((x) => x.no === n)?.fee ?? 0), 0);
  const refOff = refPercent ? Math.round(((trip.price * (draft.pax - draft.kids) + childPrice(trip) * draft.kids + fee) * refPercent) / 100) : 0;
  const rows: [string, string][] = [
    ['Поїздка', `${trip.flag} ${trip.short_title}`],
    ['Дата', dep.label],
    ['Пасажирів', draft.kids ? `${draft.pax} (з них дітей: ${draft.kids}, вік ${draft.kidAges.slice(0, draft.kids).join(', ')})` : String(draft.pax)],
    ['Місця', draft.auto ? 'будь-які вільні' : [...draft.seats].sort((a, b) => a - b).join(', ')],
    ['Звідки', draft.address.trim() ? `${city}, ${draft.address}, ${draft.postcode.toUpperCase()}${draft.district.trim() ? `, район ${draft.district.trim()}` : ''}` : `${city}, адресу додасте пізніше`],
    ['Ім’я', draft.name],
    ['Телефон', draft.phone],
  ];
  if (draft.comment.trim()) rows.push(['Побажання', draft.comment.trim()]);

  return (
    <div className="space-y-4">
      <div className="card divide-y divide-line">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-4 px-4 py-3.5">
            <span className="w-28 shrink-0 text-[15px] font-semibold text-muted">{k}</span>
            <span className="text-[15px] font-bold break-words">{v}</span>
          </div>
        ))}
      </div>
      <div className="card space-y-1.5 p-4 text-[15px] font-semibold">
        <div className="flex justify-between">
          <span className="text-muted">
            {trip.price} € × {draft.pax - draft.kids}
          </span>
          <span>{trip.price * (draft.pax - draft.kids)} €</span>
        </div>
        {draft.kids > 0 && (
          <div className="flex justify-between">
            <span className="text-muted">
              👶 {childPrice(trip)} € × {draft.kids}
            </span>
            <span>{childPrice(trip) * draft.kids} €</span>
          </div>
        )}
        {fee > 0 && (
          <div className="flex justify-between">
            <span className="text-muted">Вибір місць</span>
            <span>{fee} €</span>
          </div>
        )}
        {promo && (
          <div className="flex justify-between text-accent">
            <span>🎟 {promo.code}</span>
            <span>−{promo.discount} €</span>
          </div>
        )}
        {refOff > 0 && (
          <div className="flex justify-between text-accent">
            <span>🎁 Знижка від друга{refInviter ? ` (${refInviter})` : ''} −{refPercent}%</span>
            <span>−{refOff} €</span>
          </div>
        )}
        <div className="flex justify-between border-t border-line pt-2 text-lg font-extrabold">
          <span>Разом</span>
          <span>{total} €</span>
        </div>
      </div>
      <PromoBox dep={dep} draft={draft} promo={promo} onPromo={onPromo} />
      <p className="rounded-2xl bg-accent-soft p-4 text-[15px] leading-snug font-semibold">
        {trip.days > 1
          ? '🏨 Менеджер зв’яжеться щодо передоплати за готель, решта — при посадці.'
          : '💶 Передоплата не потрібна — оплата водію при посадці.'}{' '}
        Напередодні напишемо точний час, коли під’їдемо.
      </p>
      <p className="px-1 text-center text-[13px] leading-snug font-semibold text-muted">
        Натискаючи «Забронювати», ви погоджуєтесь з обробкою даних для організації поїздки.{' '}
        <button type="button" onClick={onPrivacy} className="font-bold text-accent underline">
          Політика конфіденційності
        </button>
      </p>
    </div>
  );
}
