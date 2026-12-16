import { ArrowRight, Check, Copy, Gift, RotateCcw, Share2, Trophy, X as XIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import games from '../../bot_code/data/games.json';
import { type DailyRiddle, type GameBoard, type GameResult, dailyRiddle, loadGameBoard, sendGameResult } from '../api';
import { haptic, openLink } from '../tg';
import type { Catalog } from '../types';
import { Sheet } from './ui';

type GameId = 'city' | 'xmas' | 'facts' | 'food';
interface Q { id: string; answer: string; fact: string; img?: string; trip?: string; q?: string; options?: string[] }

const BANK: Record<GameId, Q[]> = { city: games.city as Q[], xmas: games.xmas as Q[], facts: games.facts as Q[], food: games.food as Q[] };
const ROUND = games.round;
const META: Record<GameId, { title: string; emoji: string; sub: string }> = {
  city: { title: 'Вгадай місто', emoji: '🗺', sub: 'Фото з наших поїздок — оберіть, що це за місце' },
  xmas: { title: 'Різдвяний квіз', emoji: '🎄', sub: 'Ярмарки, глінтвейн і традиції Європи' },
  facts: { title: 'Правда чи ні', emoji: '🧠', sub: 'Дивні закони й факти Європи, які мало хто знає' },
  food: { title: 'Смаки Європи', emoji: '🍽', sub: 'Сири, вафлі, штрудель — звідки що родом' },
};

function shuffle<T>(a: T[]): T[] {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

// Питання, які гравець уже бачив, — щоб наступні раунди не повторювались
const seenKey = (g: GameId) => `svoi_seen_${g}`;
function loadSeen(g: GameId): string[] {
  try {
    return JSON.parse(localStorage.getItem(seenKey(g)) || '[]');
  } catch {
    return [];
  }
}
function saveSeen(g: GameId, ids: string[]) {
  try {
    localStorage.setItem(seenKey(g), JSON.stringify(ids));
  } catch {
    /* сховище недоступне — просто без пам'яті */
  }
}

function makeRound(game: GameId): { q: Q; options: string[] }[] {
  const bank = BANK[game];
  let seen = loadSeen(game);
  let fresh = shuffle(bank.filter((q) => !seen.includes(q.id)));
  if (fresh.length < ROUND) {
    // нові питання закінчились — беремо залишок і починаємо коло спочатку
    const rest = shuffle(bank.filter((q) => seen.includes(q.id)));
    fresh = [...fresh, ...rest];
    seen = [];
  }
  const picked: Q[] = [];
  const answers = new Set<string>();
  for (const q of fresh) {
    if (picked.length >= ROUND) break;
    if (game === 'city' && answers.has(q.answer)) continue; // одне місто — один раз за раунд
    picked.push(q);
    answers.add(q.answer);
  }
  saveSeen(game, [...seen, ...picked.map((q) => q.id)]);
  return picked.map((q) => {
    if (game === 'facts') return { q, options: q.options ?? [] };
    if (game === 'xmas' || game === 'food') return { q, options: shuffle(q.options ?? []) };
    const others = shuffle(Array.from(new Set(bank.map((b) => b.answer).filter((a) => a !== q.answer)))).slice(0, 3);
    return { q, options: shuffle([q.answer, ...others]) };
  });
}

function Board({ board, title = 'Загальний рейтинг' }: { board: GameBoard | null; title?: string }) {
  return (
    <>
      <div className="mt-7 mb-1 flex items-center gap-2 text-[17px] font-extrabold">
        <Trophy size={20} className="text-warm" /> {title}
        {board?.season ? <span className="font-semibold text-muted">· {board.season}</span> : null}
      </div>
      <div className="mb-3 text-[13px] font-semibold text-muted">
        Бали з усіх ігор за місяць + 1 бал за кожну розгадану загадку дня.
        {board?.prizes ? ` 1-го числа топ-3 отримують знижки: 🥇 −${board.prizes[0]}% · 🥈 −${board.prizes[1]}% · 🥉 −${board.prizes[2]}%.` : ''}
        {board?.days_left !== undefined ? ` До кінця сезону: ${board.days_left} дн.` : ''}
      </div>
      {!board ? (
        <div className="py-4 text-center text-[14px] font-semibold text-muted">Завантаження…</div>
      ) : board.top.length === 0 ? (
        <div className="py-4 text-center text-[14px] font-semibold text-muted">Ще ніхто не грав цього місяця — будьте першим!</div>
      ) : (
        <div className="space-y-1.5">
          {board.top.map((r, i) => (
            <div key={i} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-[15px] font-bold ${r.me ? 'bg-accent-soft' : 'bg-surface-2'}`}>
              <span className="w-6 text-center">{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
              <span className="flex-1 truncate">{r.name}{r.me ? ' (ви)' : ''}</span>
              <span className="tabular-nums">{r.score} б.</span>
            </div>
          ))}
          {board.me && board.me.rank > 10 && (
            <div className="px-3 pt-1 text-[14px] font-semibold text-muted">Ваше місце: {board.me.rank} з {board.players} · {board.me.score} б.</div>
          )}
        </div>
      )}
    </>
  );
}

function Daily({ onTrip, canGo, onBack }: { onTrip: (id: string) => void; canGo: (id?: string) => boolean; onBack: () => void }) {
  const [riddle, setRiddle] = useState<DailyRiddle | null>(null);
  const [streak, setStreak] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const daily = games.daily as { id: string; q: string; answer: string; fact: string; trip: string }[];
  useEffect(() => {
    dailyRiddle(daily).then((r) => (setRiddle(r.riddle), setStreak(r.streak))).catch((e) => setError(e instanceof Error ? e.message : 'Не вдалося завантажити'));
  }, []);
  const answer = async (o: string) => {
    if (busy || riddle?.answer) return;
    setBusy(true);
    try {
      const r = await dailyRiddle(daily, o);
      setRiddle(r.riddle);
      setStreak(r.streak);
      haptic(r.riddle.correct ? 'success' : 'error');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося надіслати');
    } finally {
      setBusy(false);
    }
  };
  if (error) return <p className="py-10 text-center text-[16px] font-bold text-danger">{error}</p>;
  if (!riddle) return <div className="py-16 text-center text-[16px] font-bold text-muted">Завантаження…</div>;
  return (
    <div className="fade-in">
      <div className="mb-3 flex items-center justify-between text-[14px] font-bold text-muted">
        <span>{new Date().toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })}</span>
        <span>🔥 Серія: {streak} {streak === 1 ? 'день' : streak >= 2 && streak <= 4 ? 'дні' : 'днів'}</span>
      </div>
      <div className="card mb-3 p-5 text-[19px] leading-snug font-extrabold">🧩 {riddle.q}</div>
      <div className="mb-2 text-[15px] font-bold text-muted">Що це за місце?</div>
      <div className="grid grid-cols-2 gap-2">
        {riddle.options.map((o) => {
          const isRight = riddle.answer && o === riddle.right;
          const isWrong = riddle.answer === o && !riddle.correct;
          return (
            <button key={o} type="button" disabled={Boolean(riddle.answer) || busy} onClick={() => answer(o)}
              className={`flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left text-[15px] font-bold transition ${
                isRight ? 'bg-accent text-accent-ink' : isWrong ? 'bg-danger text-white' : riddle.answer ? 'bg-surface opacity-60' : 'bg-surface shadow-sm active:scale-[0.98]'}`}>
              <span>{o}</span>
              {isRight && <Check size={18} className="shrink-0" />}
              {isWrong && <XIcon size={18} className="shrink-0" />}
            </button>
          );
        })}
      </div>
      {riddle.answer && (
        <div className="mt-4 fade-in">
          <div className="rounded-2xl bg-surface-2 p-4 text-[15px] leading-snug font-semibold">
            <b>{riddle.correct ? 'Правильно! +1 бал. ' : `Це ${riddle.right}. `}</b>
            {riddle.fact}
          </div>
          <div className="mt-3 rounded-2xl bg-accent-soft p-4 text-center text-[14px] font-bold">
            🌙 Нова загадка — завтра. Заходьте щодня, щоб не перервати серію!
          </div>
          <div className="mt-3 flex gap-2">
            {canGo(riddle.trip) && (
              <button type="button" onClick={() => onTrip(riddle.trip!)} className="flex-1 rounded-2xl bg-surface py-3.5 text-[15px] font-bold shadow-sm">Хочу туди →</button>
            )}
            <button type="button" onClick={onBack} className="btn-primary flex-1">До ігор</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Games({ catalog, onClose, onTrip }: { catalog: Catalog; onClose: () => void; onTrip: (tripId: string) => void }) {
  const [game, setGame] = useState<GameId | null>(null);
  const [round, setRound] = useState<{ q: Q; options: string[] }[]>([]);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [answers, setAnswers] = useState<{ id: string; answer: string }[]>([]);
  const [result, setResult] = useState<GameResult | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [board, setBoard] = useState<GameBoard | null>(null);
  const [daily, setDaily] = useState(false);
  const [copied, setCopied] = useState(false);

  const openTrips = useMemo(() => new Set(catalog.departures.filter((d) => d.free > 0).map((d) => d.trip_id)), [catalog]);

  useEffect(() => {
    if (game || daily) return;
    loadGameBoard().then(setBoard).catch(() => setBoard({ top: [], me: null, players: 0 }));
  }, [game, daily]);

  const start = (g: GameId) => {
    haptic();
    setGame(g);
    setRound(makeRound(g));
    setIdx(0);
    setPicked(null);
    setAnswers([]);
    setResult(null);
    setError('');
    setCopied(false);
  };

  const pick = (opt: string) => {
    if (picked) return;
    const cur = round[idx];
    setPicked(opt);
    haptic(opt === cur.q.answer ? 'success' : 'error');
    setAnswers((a) => [...a, { id: cur.q.id, answer: opt }]);
  };

  const finish = async (all: { id: string; answer: string }[]) => {
    if (!game) return;
    setSending(true);
    setError('');
    try {
      const r = await sendGameResult(game, all, BANK[game]);
      setResult(r);
      if (r.promo) haptic('success');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не вдалося зберегти результат');
    } finally {
      setSending(false);
    }
  };

  const next = () => {
    haptic();
    if (idx + 1 >= round.length) return finish(answers);
    setIdx(idx + 1);
    setPicked(null);
  };

  const share = () => {
    if (!result || !game) return;
    const bot = catalog.bot_username ? `https://t.me/${catalog.bot_username}?startapp` : '';
    const text = `Я пройшов «${META[game].title}» у SVOI Travel: ${result.score}/${result.total} 🏆 А ти скільки набереш?`;
    openLink(`https://t.me/share/url?url=${encodeURIComponent(bot)}&text=${encodeURIComponent(text)}`);
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      haptic('success');
    } catch {
      /* ignore */
    }
  };

  // ---------- загадка дня ----------
  if (daily) {
    return (
      <Sheet title="Загадка дня" onClose={onClose}>
        <Daily onTrip={onTrip} canGo={(id) => Boolean(id && openTrips.has(id))} onBack={() => setDaily(false)} />
      </Sheet>
    );
  }

  // ---------- меню ----------
  if (!game) {
    return (
      <Sheet title="Ігри" onClose={onClose}>
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-accent-soft px-4 py-3 text-[14px] font-bold">
          <Gift size={22} className="shrink-0 text-accent" />
          Наберіть {games.prize_min} з {ROUND} — отримаєте промокод −{games.prize_percent}% на поїздку
        </div>
        <button type="button" onClick={() => (haptic(), setDaily(true))} className="mb-3 flex w-full items-center gap-4 rounded-2xl border-2 border-accent bg-surface p-4 text-left active:scale-[0.99]">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-3xl">🧩</span>
          <span className="flex-1">
            <span className="block text-[18px] font-extrabold">Загадка дня</span>
            <span className="block text-[14px] font-semibold text-muted">Одна загадка щодня · +1 бал і серія 🔥</span>
          </span>
          <ArrowRight size={20} className="text-accent" />
        </button>
        <div className="space-y-3">
          {(Object.keys(META) as GameId[]).map((g) => (
            <button key={g} type="button" onClick={() => start(g)} className="card flex w-full items-center gap-4 p-4 text-left active:scale-[0.99]">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-2 text-3xl">{META[g].emoji}</span>
              <span className="flex-1">
                <span className="block text-[18px] font-extrabold">{META[g].title}</span>
                <span className="block text-[14px] font-semibold text-muted">{META[g].sub} · {ROUND} питань</span>
              </span>
              <ArrowRight size={20} className="text-muted" />
            </button>
          ))}
        </div>
        <Board board={board} />
      </Sheet>
    );
  }

  // ---------- результат ----------
  if (result || sending || error) {
    return (
      <Sheet title={META[game].title} onClose={onClose}>
        {sending && <div className="py-16 text-center text-[16px] font-bold text-muted">Рахуємо бали…</div>}
        {error && (
          <div className="py-10 text-center">
            <p className="text-[16px] font-bold text-danger">{error}</p>
            <button type="button" className="btn-primary mt-5 w-full" onClick={() => finish(answers)}>Спробувати ще раз</button>
          </div>
        )}
        {result && (
          <div className="fade-in">
            <div className="pt-2 text-center">
              <div className="text-6xl">{result.score >= 9 ? '🏆' : result.score >= games.prize_min ? '🎉' : result.score >= 5 ? '👍' : '🙂'}</div>
              <div className="mt-2 text-[42px] leading-none font-extrabold tabular-nums">{result.score}<span className="text-muted">/{result.total}</span></div>
              <div className="mt-2 text-[15px] font-semibold text-muted">
                {result.me ? `Загальний рейтинг місяця: ${result.me.rank}-е місце з ${result.players} · ${result.me.score} б.` : ''}
              </div>
            </div>
            {result.promo ? (
              <div className="mt-5 rounded-2xl border-2 border-dashed border-accent bg-accent-soft p-4 text-center">
                <div className="text-[14px] font-bold">Ваш промокод −{result.percent}% на будь-яку поїздку</div>
                <button type="button" onClick={() => copy(result.promo!)} className="mt-2 inline-flex items-center gap-2 rounded-xl bg-surface px-4 py-2 text-[22px] font-extrabold tracking-widest">
                  {result.promo} {copied ? <Check size={20} className="text-accent" /> : <Copy size={18} className="text-muted" />}
                </button>
                <div className="mt-2 text-[13px] font-semibold text-muted">Введіть його на останньому кроці бронювання. Діє 90 днів, один раз.</div>
              </div>
            ) : (
              <div className="mt-5 rounded-2xl bg-surface-2 p-4 text-center text-[14px] font-bold">
                Ще {games.prize_min - result.score} правильних — і буде промокод −{games.prize_percent}%. Спробуйте ще раз!
              </div>
            )}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => start(game)} className="flex items-center justify-center gap-2 rounded-2xl bg-surface py-3.5 text-[15px] font-bold shadow-sm">
                <RotateCcw size={18} /> Ще раз
              </button>
              <button type="button" onClick={share} className="flex items-center justify-center gap-2 rounded-2xl bg-surface py-3.5 text-[15px] font-bold shadow-sm">
                <Share2 size={18} /> Поділитися
              </button>
            </div>
            <button type="button" onClick={() => setGame(null)} className="mt-2 w-full py-3 text-[15px] font-bold text-accent">Інші ігри та рейтинг</button>
            <Board board={result} />
          </div>
        )}
      </Sheet>
    );
  }

  // ---------- питання ----------
  const cur = round[idx];
  const right = picked === cur.q.answer;
  const canGo = cur.q.trip && openTrips.has(cur.q.trip);
  return (
    <Sheet title={META[game].title} onClose={onClose}>
      <div className="mb-3 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${((idx + (picked ? 1 : 0)) / round.length) * 100}%` }} />
        </div>
        <span className="text-[14px] font-bold text-muted tabular-nums">{idx + 1}/{round.length}</span>
      </div>
      <div key={cur.q.id} className="fade-in">
        {game === 'city' ? (
          <>
            <img src={`./${cur.q.img}`} alt="Що це за місце?" className="aspect-[4/3] w-full rounded-2xl object-cover shadow-sm" />
            <div className="mt-3 mb-3 text-[18px] font-extrabold">Що це за місце?</div>
          </>
        ) : (
          <div className="card mb-3 p-5 text-[19px] leading-snug font-extrabold">{cur.q.q}</div>
        )}
        <div className={game === 'city' || game === 'facts' ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
          {cur.options.map((o) => {
            const isRight = picked && o === cur.q.answer;
            const isWrong = picked === o && !right;
            return (
              <button
                key={o}
                type="button"
                disabled={Boolean(picked)}
                onClick={() => pick(o)}
                className={`flex min-h-14 w-full items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left text-[15px] font-bold transition ${
                  isRight ? 'bg-accent text-accent-ink' : isWrong ? 'bg-danger text-white' : picked ? 'bg-surface opacity-60' : 'bg-surface shadow-sm active:scale-[0.98]'
                }`}
              >
                <span>{o}</span>
                {isRight && <Check size={18} className="shrink-0" />}
                {isWrong && <XIcon size={18} className="shrink-0" />}
              </button>
            );
          })}
        </div>
        {picked && (
          <div className="mt-4 fade-in">
            <div className="rounded-2xl bg-surface-2 p-4 text-[15px] leading-snug font-semibold">
              <b>{right ? 'Правильно! ' : game === 'facts' ? `Насправді — ${cur.q.answer.toLowerCase()}. ` : `Це ${cur.q.answer}. `}</b>
              {cur.q.fact}
            </div>
            <div className="mt-3 flex gap-2">
              {canGo && (
                <button type="button" onClick={() => onTrip(cur.q.trip!)} className="flex-1 rounded-2xl bg-surface py-3.5 text-[15px] font-bold shadow-sm">
                  Хочу туди →
                </button>
              )}
              <button type="button" onClick={next} className="btn-primary flex-1">
                {idx + 1 >= round.length ? 'Результат' : 'Далі'}
              </button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
