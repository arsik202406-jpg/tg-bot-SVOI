import { Check, ChevronDown, Phone, RefreshCw, Send, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminBooking, adminInbox, adminOverview, adminPrice, adminReview } from '../api';
import { haptic, onBackButton, openLink } from '../tg';
import type { AdminBooking, AdminData, AdminDeparture, AdminInboxItem } from '../types';
import { ClientsTab, PromosTab, SearchBox, SettingsTab } from './AdminExtra';

type Tab = 'new' | 'deps' | 'clients' | 'wishes' | 'promos' | 'prices' | 'settings';
type Range = 'upcoming' | 'past' | 'all';
const WISH_KINDS = ['date_request', 'question', 'review', 'waitlist'] as const;
const WISH_LABEL: Record<string, string> = { all: 'Усе', date_request: '📅 Дати', question: '💬 Питання', review: '⭐ Відгуки', waitlist: '🔔 Очікують' };

function ago(iso: string | null): string {
  if (!iso) return '';
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'щойно';
  if (min < 60) return `${min} хв тому`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} год тому`;
  const d = new Date(iso);
  return `${d.getDate()}.${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function Contact({ username, phone, userId }: { username: string | null; phone: string | null; userId?: number | null }) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {username && (
        <button type="button" onClick={() => openLink(`https://t.me/${username}`)} className="flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1.5 text-sm font-bold text-accent">
          <Send size={15} /> @{username}
        </button>
      )}
      {phone && (
        <a href={`tel:${phone.replace(/\s/g, '')}`} className="flex items-center gap-1.5 rounded-full border-2 border-line px-3 py-1 text-sm font-bold">
          <Phone size={15} /> {phone}
        </a>
      )}
      {!username && !phone && userId ? <span className="text-sm font-semibold text-muted">Відповісти — у боті (Reply на питання)</span> : null}
    </div>
  );
}

export default function Admin({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('new');
  const [busy, setBusy] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [wish, setWish] = useState<string>('all');
  const [open, setOpen] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [toast, setToast] = useState('');
  const [range, setRange] = useState<Range>('upcoming');
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await adminOverview(range);
      setData(d);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося завантажити');
    }
  }, [range]);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => onBackButton(onClose), [onClose]);

  const flash = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(''), 2200);
  };

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      haptic('success');
      flash(ok);
      await load();
    } catch (e) {
      haptic('error');
      flash(e instanceof Error ? e.message : 'Помилка');
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const bookingsById = useMemo(() => {
    const m = new Map<number, AdminBooking>();
    data?.departures.forEach((d) => d.bookings.forEach((b) => m.set(b.id, b)));
    return m;
  }, [data]);

  const markDone = (i: AdminInboxItem, done = true) => run(`in${i.id}`, () => adminInbox([i.id], done), done ? 'Оброблено ✓' : 'Повернуто в «Нове»');

  const bookingActions = (b: AdminBooking) => (
    <div className="mt-3 flex flex-wrap gap-2">
      {b.status === 'new' && (
        <button type="button" disabled={busy !== null} onClick={() => run(`c${b.id}`, () => adminBooking(b.id, 'confirm'), 'Підтверджено, клієнту надіслано ✅')} className="rounded-xl bg-accent px-4 py-2.5 text-sm font-extrabold text-accent-ink">
          ✅ Підтвердити
        </button>
      )}
      {b.status !== 'cancelled' && (
        <button type="button" disabled={busy !== null} onClick={() => run(`p${b.id}`, () => adminBooking(b.id, 'paid'), b.paid ? 'Оплату знято' : 'Оплачено 💶')} className={`rounded-xl px-4 py-2.5 text-sm font-extrabold ${b.paid ? 'bg-accent-soft text-accent' : 'border-2 border-line'}`}>
          {b.paid ? '💶 Оплачено ✓' : '💶 Оплатив'}
        </button>
      )}
      {b.status !== 'cancelled' &&
        (confirm === b.id ? (
          <span className="flex gap-2">
            <button type="button" disabled={busy !== null} onClick={() => run(`x${b.id}`, () => adminBooking(b.id, 'cancel'), 'Скасовано, клієнту надіслано')} className="rounded-xl bg-danger px-4 py-2.5 text-sm font-extrabold text-white">
              Так, скасувати
            </button>
            <button type="button" onClick={() => setConfirm(null)} className="rounded-xl bg-surface-2 px-4 py-2.5 text-sm font-bold">
              Ні
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirm(b.id)} className="rounded-xl border-2 border-line px-4 py-2 text-sm font-bold text-danger">
            Скасувати
          </button>
        ))}
    </div>
  );

  const inboxCard = (i: AdminInboxItem) => {
    const b = i.kind === 'booking' && i.ref_id ? bookingsById.get(i.ref_id) : undefined;
    return (
      <div key={i.id} className={`card p-4 ${i.done ? 'opacity-60' : ''}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="text-[16px] font-extrabold">{i.title}</div>
          <div className="shrink-0 text-xs font-semibold text-muted">{ago(i.created)}</div>
        </div>
        <div className="mt-1 text-[15px] font-bold">{i.name}</div>
        {(i.departure || i.trip) && <div className="text-sm font-semibold text-muted">{i.departure || `${i.trip?.flag} ${i.trip?.title}`}</div>}
        {b && (
          <div className="mt-1 text-sm font-semibold text-muted">
            👥 {b.pax} ос.{b.children ? ` · ${b.children}` : ''} · {b.price} € · {b.address}
          </div>
        )}
        {i.text && <div className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-[15px] font-medium whitespace-pre-line">{i.text}</div>}
        <Contact username={i.username} phone={i.phone} userId={i.user_id} />
        {b && b.status === 'new' && bookingActions(b)}
        {b && b.status !== 'new' && <div className="mt-2 text-sm font-bold text-accent">{b.status === 'confirmed' ? '✅ Підтверджено' : '❌ Скасовано'}</div>}
        {i.kind === 'review' && i.ref_id && (
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy !== null} onClick={() => run(`r${i.id}`, () => adminReview(i.ref_id!, 'approve'), 'Відгук показується ✅')} className={`rounded-xl px-4 py-2.5 text-sm font-extrabold ${i.review_status === 'approved' ? 'bg-accent text-accent-ink' : 'bg-surface-2'}`}>
              👁 Показувати
            </button>
            <button type="button" disabled={busy !== null} onClick={() => run(`h${i.id}`, () => adminReview(i.ref_id!, 'hide'), 'Відгук приховано')} className={`rounded-xl px-4 py-2.5 text-sm font-extrabold ${i.review_status === 'hidden' ? 'bg-ink text-bg' : 'bg-surface-2'}`}>
              🙈 Приховати
            </button>
          </div>
        )}
        <button type="button" disabled={busy !== null} onClick={() => markDone(i, !i.done)} className={`mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-3 text-[15px] font-extrabold ${i.done ? 'bg-surface-2 text-muted' : 'border-2 border-accent text-accent'}`}>
          {i.done ? 'Повернути в «Нове»' : <><Check size={18} /> Оброблено</>}
        </button>
      </div>
    );
  };

  const depCard = (d: AdminDeparture) => {
    const groups = {
      going: d.bookings.filter((b) => b.group === 'going'),
      thinking: d.bookings.filter((b) => b.group === 'thinking'),
      cancelled: d.bookings.filter((b) => b.group === 'cancelled'),
    };
    const pct = Math.min(100, Math.round((d.busy / d.capacity) * 100));
    const low = d.busy < d.min_pax;
    const isOpen = open === d.id || Boolean(term && d.bookings.some(matchB));
    return (
      <div key={d.id} className="card overflow-hidden">
        <button type="button" onClick={() => setOpen(isOpen ? null : d.id)} className="w-full p-4 text-left" aria-expanded={isOpen}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[16px] font-extrabold">{d.label}</div>
              <div className="mt-0.5 text-sm font-semibold text-muted">
                ✅ {groups.going.reduce((s, b) => s + b.pax, 0)} · 🟡 {groups.thinking.reduce((s, b) => s + b.pax, 0)} · ❌ {groups.cancelled.length}
                {d.status === 'closed' ? ' · 🔒 набір закрито' : ''}
              </div>
            </div>
            <div className="text-right">
              <div className={`text-2xl font-extrabold ${low ? 'text-warm' : 'text-accent'}`}>
                {d.busy}/{d.capacity}
              </div>
              <ChevronDown size={18} className={`ml-auto transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </div>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
            <div className={`h-full rounded-full ${low ? 'bg-warm' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-semibold text-muted">
            {low && <span className="text-warm">мінімум {d.min_pax} — бракує {d.min_pax - d.busy}</span>}
            <span>💶 оплачено {d.paid_sum} з {d.total_sum} €</span>
            <span>{d.route_ok ? `🗺 маршрут готовий, виїзд ${d.start_time}` : '🗺 маршрут ще не затверджено'}</span>
          </div>
        </button>
        {isOpen && (
          <div className="border-t border-line px-4 pt-2 pb-4 fade-in">
            {(['going', 'thinking', 'cancelled'] as const).map((g) =>
              groups[g].length ? (
                <div key={g} className="mt-3">
                  <div className="mb-2 text-sm font-extrabold tracking-wide text-muted uppercase">
                    {g === 'going' ? '✅ Їдуть' : g === 'thinking' ? '🟡 Думають / не підтверджено' : '❌ Скасували / не поїдуть'} ({groups[g].length})
                  </div>
                  <div className="grid gap-2 lg:grid-cols-2">
                    {groups[g].filter((b) => !term || matchB(b) || d.label.toLowerCase().includes(term)).map((b) => (
                      <div key={b.id} className={`rounded-2xl bg-surface-2 p-3 ${g === 'cancelled' ? 'opacity-60' : ''}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-[15px] font-extrabold">
                            {b.pickup_time && <span className="text-accent">{b.pickup_time} · </span>}
                            {b.name}
                          </div>
                          <div className="shrink-0 text-sm font-bold">
                            {b.pax} ос. · {b.price} €{b.paid ? ' ✓' : ''}
                          </div>
                        </div>
                        <div className="mt-1 text-sm font-semibold text-muted">📍 {b.address}</div>
                        {b.children && <div className="text-sm font-semibold text-muted">{b.children}</div>}
                        {b.comment && <div className="text-sm font-semibold">💬 {b.comment}</div>}
                        {b.attend === 'asked' && <div className="text-sm font-bold text-warm">Ще не відповів, чи їде</div>}
                        {b.promo_code && <div className="text-sm font-bold text-accent">🎟 {b.promo_code}</div>}
                        {b.boarded === 'noshow' && <div className="text-sm font-bold text-danger">🚫 Не прийшов на посадку</div>}
                        {b.boarded === 'yes' && <div className="text-sm font-bold text-accent">✅ Сів у бус</div>}
                        <Contact username={b.username} phone={b.phone} />
                        {g !== 'cancelled' && bookingActions(b)}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null,
            )}
            {d.bookings.length === 0 && <p className="mt-3 text-sm font-semibold text-muted">Ще ніхто не забронював.</p>}
          </div>
        )}
      </div>
    );
  };

  const term = q.trim().toLowerCase();
  const tDigits = term.replace(/\D/g, '');
  const hit = (...parts: (string | null | undefined)[]) =>
    !term || parts.some((x) => (x ?? '').toLowerCase().includes(term)) || (tDigits.length >= 3 && parts.some((x) => (x ?? '').replace(/\D/g, '').includes(tDigits)));
  const matchB = (b: AdminBooking) => hit(b.name, b.phone, b.username, b.address, b.code, b.comment);
  const matchI = (i: AdminInboxItem) => hit(i.name, i.phone, i.username, i.text, i.departure, i.trip?.title);
  const fresh = data?.inbox.filter((i) => !i.done) ?? [];
  const newList = (showDone ? data?.inbox ?? [] : fresh).filter(matchI);
  const wishes = (data?.inbox ?? []).filter((i) => (WISH_KINDS as readonly string[]).includes(i.kind) && (wish === 'all' || i.kind === wish) && matchI(i));
  const deps = (data?.departures ?? []).filter((d) => !term || d.label.toLowerCase().includes(term) || d.bookings.some(matchB));

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'new', label: 'Нове', badge: fresh.length },
    { id: 'deps', label: 'Рейси' },
    { id: 'clients', label: 'Клієнти' },
    { id: 'wishes', label: 'Побажання' },
    { id: 'promos', label: 'Промокоди' },
    { id: 'prices', label: 'Ціни' },
    { id: 'settings', label: 'Налаштування' },
  ];

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg fade-in" role="dialog" aria-modal="true" aria-label="Адмін">
      <div className="mx-auto w-full max-w-xl lg:max-w-6xl">
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="text-xl font-extrabold">⚙️ Адмін</h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => (haptic(), load())} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface shadow-sm" aria-label="Оновити">
              <RefreshCw size={20} />
            </button>
            <button type="button" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface shadow-sm" aria-label="Закрити">
              <X size={22} />
            </button>
          </div>
        </div>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-5 pt-1 pb-3" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => (haptic('select'), setTab(t.id))}
              className={`relative shrink-0 rounded-xl px-3.5 py-2.5 text-[13.5px] font-extrabold whitespace-nowrap transition-colors lg:flex-1 ${tab === t.id ? 'bg-ink text-bg' : 'bg-surface text-ink shadow-sm'}`}
            >
              {t.label}
              {t.badge ? <span className="absolute -top-1.5 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-black text-white">{t.badge}</span> : null}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-xl space-y-3 px-5 pb-16 lg:max-w-6xl">
          {error && (
            <div className="card p-4 text-[15px] font-bold text-danger">
              {error}
              <button type="button" onClick={load} className="btn-primary mt-3 w-full">
                Спробувати ще раз
              </button>
            </div>
          )}
          {!data && !error && <div className="mx-auto mt-16 h-10 w-10 animate-spin rounded-full border-4 border-line border-t-accent" aria-label="Завантаження" />}

          {data && ['new', 'deps', 'wishes'].includes(tab) && (
            <SearchBox value={q} onChange={setQ} placeholder="Пошук: ім'я, телефон, адреса, номер броні" />
          )}

          {data && tab === 'new' && (
            <>
              {newList.length === 0 && <p className="pt-10 text-center text-[16px] font-bold text-muted">🎉 Усе оброблено. Нових заявок немає.</p>}
              <div className="grid gap-3 lg:grid-cols-2">{newList.map(inboxCard)}</div>
              {fresh.length > 1 && !showDone && (
                <button type="button" disabled={busy !== null} onClick={() => run('all', () => adminInbox(fresh.filter((i) => i.kind !== 'booking').map((i) => i.id)), 'Позначено ✓')} className="w-full py-2 text-sm font-bold text-muted">
                  Позначити все, крім броней, обробленим
                </button>
              )}
              <button type="button" onClick={() => setShowDone(!showDone)} className="w-full py-3 text-[15px] font-bold text-accent">
                {showDone ? 'Сховати оброблені' : 'Показати також оброблені'}
              </button>
            </>
          )}

          {data && tab === 'deps' && (
            <>
              <div className="flex gap-1.5">
                {(
                  [
                    ['upcoming', 'Майбутні'],
                    ['past', 'Минулі'],
                    ['all', 'Усі'],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setRange(k)} className={`flex-1 rounded-xl py-2.5 text-sm font-extrabold lg:flex-none lg:px-6 ${range === k ? 'bg-accent text-accent-ink' : 'bg-surface shadow-sm'}`}>
                    {l}
                  </button>
                ))}
              </div>
              {deps.length === 0 && (
                <p className="pt-10 text-center text-[16px] font-bold text-muted">
                  {term ? 'Нічого не знайдено.' : range === 'past' ? 'Минулих рейсів ще немає.' : 'Майбутніх рейсів немає. Додайте дати в боті: /admin → «Додати дати поїздок».'}
                </p>
              )}
              {deps.map(depCard)}
            </>
          )}

          {data && tab === 'clients' && <ClientsTab run={run} />}
          {data && tab === 'promos' && <PromosTab promos={data.promos ?? []} run={run} />}
          {data && tab === 'settings' && <SettingsTab hideLoad={data.hide_load ?? true} run={run} />}

          {data && tab === 'wishes' && (
            <>
              <div className="flex flex-wrap gap-2">
                {['all', ...WISH_KINDS].map((k) => (
                  <button key={k} type="button" onClick={() => setWish(k)} className={`rounded-full px-3.5 py-2 text-sm font-bold ${wish === k ? 'bg-accent text-accent-ink' : 'bg-surface shadow-sm'}`}>
                    {WISH_LABEL[k]}
                  </button>
                ))}
              </div>
              {wishes.length === 0 && <p className="pt-8 text-center text-[15px] font-bold text-muted">Поки нічого.</p>}
              <div className="grid gap-3 lg:grid-cols-2">{wishes.map(inboxCard)}</div>
            </>
          )}

          {data && tab === 'prices' && (
            <>
              <p className="px-1 text-sm font-semibold text-muted">Нова ціна одразу діє в боті й застосунку. Уже зроблені броні не змінюються. Дитяча ціна рахується сама.</p>
              {data.prices.map((p) => {
                const val = prices[p.id] ?? String(p.price);
                const changed = val !== String(p.price);
                return (
                  <div key={p.id} className="card flex items-center gap-3 p-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-extrabold">
                        {p.flag} {p.title}
                      </div>
                      <div className="text-[13px] font-semibold text-muted">
                        дитина {p.child_price} €{p.days > 1 ? ` · ${p.days} дні` : ''}
                        {p.price !== p.base_price && (
                          <button type="button" className="ml-2 font-bold text-accent" onClick={() => run(`pr${p.id}`, () => adminPrice(p.id, null), `Повернуто ${p.base_price} €`)}>
                            ↺ було {p.base_price} €
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      className="field text-center text-lg font-extrabold"
                      style={{ width: 84, minWidth: 84, padding: '10px 6px' }}
                      inputMode="numeric"
                      aria-label={`Ціна ${p.title}`}
                      value={val}
                      onChange={(e) => setPrices({ ...prices, [p.id]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                    />
                    <span className="font-extrabold">€</span>
                    <button
                      type="button"
                      disabled={!changed || !val || busy !== null}
                      onClick={() => run(`pr${p.id}`, async () => {
                        await adminPrice(p.id, Number(val));
                        setPrices((x) => { const n = { ...x }; delete n[p.id]; return n; });
                      }, 'Ціну збережено ✅')}
                      className="rounded-xl bg-accent px-3 py-2.5 text-sm font-extrabold text-accent-ink disabled:opacity-30"
                    >
                      OK
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-5">
          <div className="rounded-2xl bg-ink px-5 py-3 text-[15px] font-bold text-bg shadow-lg fade-in">{toast}</div>
        </div>
      )}
    </div>
  );
}
