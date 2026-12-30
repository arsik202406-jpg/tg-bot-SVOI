import { Moon, Settings, Sun, Ticket, X } from 'lucide-react';
import type { ReactNode } from 'react';

export const STEP_LABELS = ['Поїздка', 'Дата', 'Місця', 'Адреса', 'Перевірка'];

export function Header({ over, theme, onTheme, onMy, myCount, onAdmin, adminCount }: { over?: boolean; theme: string; onTheme: () => void; onMy: () => void; myCount: number; onAdmin?: () => void; adminCount?: number }) {
  // over — шапка лежить поверх фото: світлий логотип і скляні кнопки
  const btn = over ? 'glass-chip' : 'bg-surface shadow-sm';
  return (
    <header className={`flex items-center justify-between px-5 pt-4 pb-2 ${over ? 'absolute inset-x-0 top-0 z-20 mx-auto max-w-xl text-white' : ''}`}>
      <div className="leading-tight">
        <img
          src={over || theme === 'dark' ? './brand/logo-on-dark.png' : './brand/logo-on-light.png'}
          alt="SVOI Travel"
          className="h-9 w-auto select-none"
          draggable={false}
        />
        <div className={`mt-1 text-[13px] font-semibold ${over ? 'text-white/85' : 'text-muted'}`}>Поїздки по Європі зі своїми</div>
      </div>
      <div className="flex items-center gap-2">
        {onAdmin && (
          <button type="button" onClick={onAdmin} className="relative flex h-11 w-11 items-center justify-center rounded-full bg-ink text-bg shadow-sm" aria-label="Адмін">
            <Settings size={20} />
            {adminCount ? (
              <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-black text-white">{adminCount}</span>
            ) : null}
          </button>
        )}
        <button
          type="button"
          onClick={onMy}
          className={`relative flex h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold ${btn}`}
          aria-label="Мої бронювання"
        >
          <Ticket size={18} />
          Мої
          {myCount > 0 && (
            <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] text-accent-ink">
              {myCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onTheme}
          className={`flex h-11 w-11 items-center justify-center rounded-full ${btn}`}
          aria-label={theme === 'dark' ? 'Світла тема' : 'Темна тема'}
        >
          {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
        </button>
      </div>
    </header>
  );
}

export function Stepper({ step: raw }: { step: number }) {
  // картка поїздки — ще не анкета: рахуємо лише кроки самої броні
  const labels = STEP_LABELS.slice(2);
  const step = raw - 2;
  return (
    <div className="px-5 pt-1 pb-3" aria-label={`Крок ${step + 1} з ${labels.length}`}>
      <div className="flex gap-1.5">
        {labels.map((_, i) => (
          <div key={i} className={`h-1.5 flex-1 rounded-full transition-colors duration-500 ${i <= step ? 'bg-accent' : 'bg-line'}`} />
        ))}
      </div>
      <div className="mt-2 flex items-baseline justify-between text-sm">
        <span className="font-extrabold">{labels[step]}</span>
        <span className="font-semibold text-muted">
          Крок {step + 1} з {labels.length}
        </span>
      </div>
    </div>
  );
}

export function BottomBar({ total, totalLabel = 'Разом', label, disabled, loading, onClick, hint }: {
  total?: number | null;
  totalLabel?: string;
  label: string;
  disabled?: boolean;
  loading?: boolean;
  onClick: () => void;
  hint?: string;
}) {
  return (
    <div className="slide-up fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/95 px-5 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] backdrop-blur">
      <div className="mx-auto flex max-w-xl items-center gap-4">
        {total != null && (
          <div className="shrink-0 leading-tight">
            <div className="text-xs font-semibold text-muted">{totalLabel}</div>
            <div className="text-2xl font-extrabold">{total} €</div>
          </div>
        )}
        <button type="button" className="btn-primary sheen flex-1 px-4" disabled={disabled || loading} onClick={onClick}>
          {loading ? 'Зачекайте…' : label}
        </button>
      </div>
      {hint && <p className="mx-auto mt-2 max-w-xl text-center text-[13px] font-semibold text-muted">{hint}</p>}
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-bg fade-in" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex items-center justify-between px-5 pt-4 pb-3">
        <h2 className="text-xl font-extrabold">{title}</h2>
        <button type="button" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface shadow-sm" aria-label="Закрити">
          <X size={22} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 pb-10">{children}</div>
    </div>
  );
}

export function Choice({ active, onClick, children, disabled }: { active: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active}
      className={`relative w-full rounded-2xl border-2 p-4 text-left transition-all active:scale-[0.99] ${
        active ? 'border-accent bg-accent-soft shadow-[0_0_0_2px_var(--accent)]' : 'border-line bg-surface shadow-sm'
      } ${disabled ? 'opacity-45' : ''}`}
    >
      {active && (
        <span className="absolute -top-2 -right-2 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-[13px] font-black text-accent-ink shadow" aria-hidden>
          ✓
        </span>
      )}
      {children}
    </button>
  );
}

const CONFETTI_COLORS = ['#b84a26', '#f2c066', '#2f7d5b', '#3b6fd4', '#e9a48c'];

/** Конфеті після успішної броні: один раз, без бібліотек. */
export function Confetti() {
  return (
    <div className="confetti pointer-events-none fixed inset-0 z-40 overflow-hidden" aria-hidden>
      {Array.from({ length: 36 }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(i * 37) % 100}%`,
            background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
            animationDelay: `${(i % 9) * 0.07}s`,
            animationDuration: `${2.2 + (i % 5) * 0.35}s`,
            width: 6 + (i % 3) * 3,
            height: 10 + (i % 4) * 3,
            ['--drift' as string]: `${((i * 53) % 120) - 60}px`,
            ['--spin' as string]: `${360 + (i % 4) * 240}deg`,
          }}
        />
      ))}
    </div>
  );
}
