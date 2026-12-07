import { Download, Phone, Search, Send, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { adminClients, adminExport, adminNote, adminPromo, adminSettings } from '../api';
import { openLink } from '../tg';
import type { AdminClient, AdminPromo } from '../types';

type Run = (key: string, fn: () => Promise<unknown>, ok: string) => Promise<void>;

const STATUS: Record<string, string> = { new: '🟡 заявка', confirmed: '✅ їздив', cancelled: '❌ скасував', noshow: '🚫 не прийшов' };

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y.slice(2)}`;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="flex items-center gap-2 rounded-2xl bg-surface px-3.5 py-2.5 shadow-sm">
      <Search size={18} className="shrink-0 text-muted" />
      <input className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} aria-label={placeholder} />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="Очистити">
          <X size={18} className="text-muted" />
        </button>
      )}
    </label>
  );
}

// ---------- Клієнти ----------

export function ClientsTab({ run }: { run: Run }) {
  const [list, setList] = useState<AdminClient[] | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'last' | 'trips' | 'spent'>('last');
  const [sel, setSel] = useState<AdminClient | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const load = () => adminClients().then(setList).catch((e) => setErr(e instanceof Error ? e.message : 'Помилка'));
  useEffect(() => {
    load();
  }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const digits = t.replace(/\D/g, '');
    const out = (list ?? []).filter(
      (c) => !t || c.name.toLowerCase().includes(t) || (c.username ?? '').toLowerCase().includes(t.replace('@', '')) || (digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits)) || c.address.toLowerCase().includes(t),
    );
    return out.sort((a, b) => (sort === 'trips' ? b.count - a.count : sort === 'spent' ? b.spent - a.spent : (b.last ?? '').localeCompare(a.last ?? '')));
  }, [list, q, sort]);

  if (err) return <p className="card p-4 font-bold text-danger">{err}</p>;
  if (!list) return <div className="mx-auto mt-16 h-10 w-10 animate-spin rounded-full border-4 border-line border-t-accent" aria-label="Завантаження" />;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="space-y-3">
        <SearchBox value={q} onChange={setQ} placeholder="Ім'я, телефон, @нік або місто" />
        <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
          <span className="text-muted">Спершу:</span>
          {(
            [
              ['last', 'нещодавні'],
              ['trips', 'більше поїздок'],
              ['spent', 'більше оплатили'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setSort(k)} className={`rounded-full px-3 py-1.5 ${sort === k ? 'bg-ink text-bg' : 'bg-surface shadow-sm'}`}>
              {l}
            </button>
          ))}
          <span className="ml-auto text-muted">{shown.length} клієнтів</span>
        </div>
        <div className="card divide-y divide-line overflow-hidden">
          {shown.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => {
                setSel(c);
                setNote(c.note);
                if (window.innerWidth < 1024) setTimeout(() => document.getElementById('client-card')?.scrollIntoView({ behavior: 'smooth' }), 50);
              }}
              className={`flex w-full items-center gap-3 px-4 py-3 text-left ${sel?.key === c.key ? 'bg-accent-soft' : ''}`}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-extrabold">
                  {c.name} {c.note && <span title="Є нотатка">📝</span>}
                </div>
                <div className="truncate text-[13px] font-semibold text-muted">
                  {c.phone} · останній рейс {fmtDate(c.last)}
                </div>
              </div>
              <div className="shrink-0 text-right text-[13px] font-bold">
                <div>🚐 {c.count}</div>
                {(c.cancelled > 0 || c.noshow > 0) && <div className="text-warm">{c.cancelled ? `❌${c.cancelled} ` : ''}{c.noshow ? `🚫${c.noshow}` : ''}</div>}
              </div>
            </button>
          ))}
          {shown.length === 0 && <p className="p-6 text-center font-bold text-muted">Нікого не знайдено</p>}
        </div>
      </div>

      {sel ? (
        <div id="client-card" className="card h-fit space-y-4 p-5 lg:sticky lg:top-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-xl font-extrabold">{sel.name}</h3>
              <div className="text-sm font-semibold text-muted">{sel.address || sel.city}</div>
            </div>
            <button type="button" onClick={() => setSel(null)} aria-label="Закрити картку" className="rounded-full bg-surface-2 p-2">
              <X size={18} />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {sel.username && (
              <button type="button" onClick={() => openLink(`https://t.me/${sel.username}`)} className="flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1.5 text-sm font-bold text-accent">
                <Send size={15} /> @{sel.username}
              </button>
            )}
            {sel.phone && (
              <a href={`tel:${sel.phone.replace(/\s/g, '')}`} className="flex items-center gap-1.5 rounded-full border-2 border-line px-3 py-1 text-sm font-bold">
                <Phone size={15} /> {sel.phone}
              </a>
            )}
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            {(
              [
                ['поїздок', sel.count],
                ['оплатив', `${sel.spent} €`],
                ['скасував', sel.cancelled],
                ['не прийшов', sel.noshow],
              ] as const
            ).map(([l, v]) => (
              <div key={l} className="rounded-2xl bg-surface-2 py-2.5">
                <div className="text-lg font-extrabold">{v}</div>
                <div className="text-[12px] font-semibold text-muted">{l}</div>
              </div>
            ))}
          </div>
          <div>
            <div className="mb-1.5 text-sm font-extrabold text-muted">Нотатка (бачите лише ви)</div>
            <textarea className="field min-h-20" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Наприклад: любить місце спереду, їде з собакою, платить готівкою…" />
            {note !== sel.note && (
              <button
                type="button"
                className="btn-primary mt-2 w-full"
                onClick={() =>
                  run(`note${sel.key}`, async () => {
                    await adminNote(sel.key, note);
                    setSel({ ...sel, note });
                    setList((l) => (l ?? []).map((c) => (c.key === sel.key ? { ...c, note } : c)));
                  }, 'Нотатку збережено ✅')
                }
              >
                Зберегти нотатку
              </button>
            )}
          </div>
          <div>
            <div className="mb-1.5 text-sm font-extrabold text-muted">Поїздки ({sel.trips.length})</div>
            <div className="divide-y divide-line rounded-2xl bg-surface-2">
              {[...sel.trips].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).map((t) => (
                <div key={t.booking_id} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-[14px]">
                  <div className="min-w-0">
                    <div className="font-bold">
                      {fmtDate(t.date)} · {t.trip}
                    </div>
                    <div className="text-[13px] font-semibold text-muted">
                      {t.code} · {t.pax} ос.{t.promo ? ` · 🎟 ${t.promo}` : ''}{t.comment ? ` · 💬 ${t.comment}` : ''}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-[13px] font-bold">
                    <div>{STATUS[t.status] ?? t.status}</div>
                    <div className="text-muted">
                      {t.price} €{t.paid ? ' ✓' : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          {sel.reviews.length > 0 && (
            <div>
              <div className="mb-1.5 text-sm font-extrabold text-muted">Відгуки</div>
              {sel.reviews.map((r, i) => (
                <p key={i} className="rounded-2xl bg-surface-2 px-3.5 py-2.5 text-[14px] font-semibold">
                  {'⭐'.repeat(r.rating)} {r.trip}: {r.text}
                </p>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="hidden pt-16 text-center font-bold text-muted lg:block">Оберіть клієнта зліва — тут буде його картка</p>
      )}
    </div>
  );
}

// ---------- Промокоди ----------

export function PromosTab({ promos, run }: { promos: AdminPromo[]; run: Run }) {
  const [f, setF] = useState({ code: '', kind: 'percent', value: '', scope: 'seat', once: true, max: '', until: '', note: '' });
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const create = () =>
    run(
      'promo',
      async () => {
        await adminPromo({
          code: f.code,
          percent: f.kind === 'percent' ? f.value : null,
          amount: f.kind === 'amount' ? f.value : null,
          scope: f.scope,
          once_per_user: f.once,
          max_uses: f.max || null,
          valid_until: f.until || null,
          note: f.note,
        });
        setF({ ...f, code: '', value: '', max: '', note: '' });
      },
      'Промокод створено ✅',
    );
  const seg = (on: boolean) => `flex-1 rounded-xl py-2.5 text-sm font-extrabold ${on ? 'bg-ink text-bg' : 'bg-surface-2'}`;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className="card h-fit space-y-3 p-5">
        <h3 className="text-lg font-extrabold">Новий промокод</h3>
        <input className="field uppercase" placeholder="Код, напр. СВОЇ" value={f.code} onChange={(e) => set({ code: e.target.value })} aria-label="Код" />
        <div className="flex gap-2">
          <button type="button" className={seg(f.kind === 'percent')} onClick={() => set({ kind: 'percent' })}>
            у відсотках %
          </button>
          <button type="button" className={seg(f.kind === 'amount')} onClick={() => set({ kind: 'amount' })}>
            у євро €
          </button>
        </div>
        <input className="field" inputMode="numeric" placeholder={f.kind === 'percent' ? 'Знижка, %: напр. 30' : 'Знижка, €: напр. 10'} value={f.value} onChange={(e) => set({ value: e.target.value.replace(/\D/g, '').slice(0, 4) })} aria-label="Розмір знижки" />
        <div className="flex gap-2">
          <button type="button" className={seg(f.scope === 'seat')} onClick={() => set({ scope: 'seat' })}>
            на одне місце
          </button>
          <button type="button" className={seg(f.scope === 'all')} onClick={() => set({ scope: 'all' })}>
            на всю бронь
          </button>
        </div>
        <label className="flex items-center gap-3 text-[15px] font-bold">
          <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={f.once} onChange={(e) => set({ once: e.target.checked })} />
          Один раз на людину (за телефоном)
        </label>
        <div className="grid grid-cols-2 gap-2">
          <input className="field" inputMode="numeric" placeholder="Ліміт разів" value={f.max} onChange={(e) => set({ max: e.target.value.replace(/\D/g, '') })} aria-label="Ліміт використань" />
          <input className="field" type="date" value={f.until} onChange={(e) => set({ until: e.target.value })} aria-label="Діє до" />
        </div>
        <input className="field" placeholder="Нотатка для себе (необов'язково)" value={f.note} onChange={(e) => set({ note: e.target.value })} aria-label="Нотатка" />
        <button type="button" className="btn-primary w-full" disabled={f.code.trim().length < 3 || !f.value} onClick={create}>
          Створити промокод
        </button>
        <p className="text-[13px] font-semibold text-muted">Клієнт вводить код у застосунку на останньому кроці або пише його в коментарі — знижка рахується сама, і ви бачите її в броні.</p>
      </div>
      <div className="space-y-2">
        {promos.length === 0 && <p className="pt-10 text-center font-bold text-muted">Промокодів ще немає</p>}
        {promos.map((p) => (
          <div key={p.id} className={`card flex items-center gap-3 p-4 ${p.active ? '' : 'opacity-55'}`}>
            <div className="min-w-0 flex-1">
              <div className="text-[16px] font-extrabold">
                🎟 {p.code} <span className="text-accent">{p.percent ? `−${p.percent} %` : `−${p.amount} €`}</span>
              </div>
              <div className="text-[13px] font-semibold text-muted">
                {p.scope === 'seat' ? 'на одне місце' : 'на всю бронь'}
                {p.once_per_user ? ' · раз на людину' : ''}
                {p.valid_until ? ` · до ${fmtDate(p.valid_until)}` : ''}
                {p.note ? ` · ${p.note}` : ''}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-lg font-extrabold">
                {p.uses}
                {p.max_uses ? `/${p.max_uses}` : ''}
              </div>
              <div className="text-[12px] font-semibold text-muted">використано</div>
            </div>
            <button type="button" onClick={() => run(`pa${p.id}`, () => adminPromo({ id: p.id, active: !p.active }), p.active ? 'Вимкнено' : 'Увімкнено')} className="rounded-xl border-2 border-line px-3 py-2 text-sm font-bold">
              {p.active ? 'Вимкнути' : 'Увімкнути'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Налаштування й резервна копія ----------

export function SettingsTab({ hideLoad, run }: { hideLoad: boolean; run: Run }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card space-y-3 p-5">
        <h3 className="text-lg font-extrabold">🕵️ Приховати завантаженість</h3>
        <p className="text-[15px] font-semibold text-muted">
          Коли увімкнено, клієнти й конкуренти бачать «є місця» або «останні місця» замість «вільно 3 з 8», і не бачать, скільки людей уже записалось. Ви в адмінці бачите все.
        </p>
        <button
          type="button"
          onClick={() => run('hide', () => adminSettings({ hide_load: !hideLoad }), !hideLoad ? 'Завантаженість приховано' : 'Завантаженість показується')}
          className={`w-full rounded-2xl py-3.5 text-[16px] font-extrabold ${hideLoad ? 'bg-accent text-accent-ink' : 'bg-surface-2'}`}
        >
          {hideLoad ? '✅ Приховано' : 'Показується всім — приховати'}
        </button>
        <p className="text-[13px] font-semibold text-muted">Схема місць у бусі при бронюванні все одно показує зайняті крісла — інакше не вибрати місце.</p>
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="text-lg font-extrabold">💾 Резервна копія</h3>
        <p className="text-[15px] font-semibold text-muted">Бот надішле вам у чат файл для Excel з усіма адресами, телефонами, часом посадки й оплатами. Якщо бот колись ляже — працюєте з файлу вручну.</p>
        <button type="button" className="btn-primary flex w-full items-center justify-center gap-2" onClick={() => run('exp1', () => adminExport('upcoming'), 'Файл надіслано в чат з ботом 📥')}>
          <Download size={18} /> Майбутні поїздки
        </button>
        <button type="button" className="flex w-full items-center justify-center gap-2 rounded-2xl bg-surface-2 py-3.5 font-extrabold" onClick={() => run('exp2', () => adminExport('all'), 'Файл надіслано в чат з ботом 📥')}>
          <Download size={18} /> Уся історія
        </button>
        <p className="text-[13px] font-semibold text-muted">Ще: напередодні кожної поїздки о 20:00 файл рейсу приходить сам, а в боті команда /backup працює будь-коли.</p>
      </div>
    </div>
  );
}
