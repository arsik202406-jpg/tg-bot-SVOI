import type { AdminClient, AdminData, Catalog, Departure, MyBooking, SavedContact } from './types';
import { demoAdmin, demoClients } from './demoAdmin';
import { tg } from './tg';
import demoTrips from '../bot_code/data/trips.json';

const params = new URLSearchParams(window.location.search);
// Адресу сервера бот передає в посиланні (?api=...). Запасний варіант — змінна збірки.
export const API_URL = (params.get('api') || import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const DEMO = params.has('demo');

const initData = (): string => tg?.initData || '';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json', 'X-Init-Data': initData() } : initData() ? { 'X-Init-Data': initData() } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({ ok: false, error: 'Сервер не відповідає' }));
  if (!res.ok || !data.ok) throw new Error(data.error || 'Щось пішло не так');
  return data as T;
}

// ---------- Демо-дані, щоб подивитись застосунок у браузері без сервера ----------

function demoCatalog(): Catalog {
  const d = new Date();
  const addDays = (n: number) => {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  };
  const months = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
  const wd = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const mk = (id: number, trip: string, n: number, taken: number[]): Departure => {
    const x = addDays(n);
    return { id, trip_id: trip, date: x.toISOString().slice(0, 10), label: `${wd[x.getDay()]}, ${x.getDate()} ${months[x.getMonth()]}`, free: 8 - taken.length, booked: taken.length, taken, status: 'open' };
  };
  return {
    trips: demoTrips as Catalog['trips'],
    departures: [mk(1, 'paris', 8, [1, 2, 7]), mk(2, 'paris', 22, []), mk(3, 'bruges', 9, [3, 4]), mk(4, 'neuschwanstein', 15, [1, 2, 3, 4, 5, 6, 7, 8]), mk(5, 'como_milan', 29, [5])],
    seats: [
      { no: 1, row: 1, label: 'Спереду, біля вікна', fee: 5 },
      { no: 2, row: 1, label: 'Спереду, біля водія', fee: 5 },
      { no: 3, row: 2, label: '2-й ряд, вікно', fee: 5 },
      { no: 4, row: 2, label: '2-й ряд, центр', fee: 5 },
      { no: 5, row: 2, label: '2-й ряд, вікно', fee: 5 },
      { no: 6, row: 3, label: '3-й ряд, вікно', fee: 5 },
      { no: 7, row: 3, label: '3-й ряд, центр', fee: 0 },
      { no: 8, row: 3, label: '3-й ряд, вікно', fee: 5 },
    ],
    capacity: 8,
    pickup_cities: [
      { id: 'saarland', name: 'Саарланд', hint: 'забираємо від дому' },
      { id: 'trier', name: 'Трір', hint: 'забираємо від дому' },
      { id: 'luxembourg', name: 'Люксембург', hint: 'забираємо від дому' },
      { id: 'other', name: 'Інше місто', hint: 'Хомбург, Кайзерслаутерн, Мангейм… уточнимо' },
    ],
    manager: 'SVOI_travel_admin',
    min_pax: 5,
    bot_username: 'Svoi_TravelEU_bot',
    reviews: { paris: { avg: 5, count: 1, items: [{ name: 'Приклад', rating: 5, text: 'Так виглядатиме відгук пасажира (демо).' }] } },
  };
}

// ---------- Публічні функції ----------

export async function loadCatalog(): Promise<Catalog> {
  if (DEMO) return demoCatalog();
  if (!API_URL) throw new Error('Відкрийте застосунок через кнопку «Забронювати» в нашому Telegram-боті @Svoi_TravelEU_bot.');
  return request<Catalog>('/api/catalog');
}

export interface RefInfo { percent: number; invited: number; rewards: { code: string; used: boolean }[]; friend_discount: number; inviter: string | null }

export async function loadMe(): Promise<{ saved: SavedContact | null; bookings: MyBooking[]; is_admin?: boolean; ref?: RefInfo }> {
  if (DEMO) return { saved: null, bookings: [], is_admin: params.has('admin'), ref: { percent: 10, invited: 2, rewards: [{ code: 'DRUGDEMO', used: false }], friend_discount: params.has('friend') ? 10 : 0, inviter: params.has('friend') ? 'Ірина' : null } };
  if (!initData()) return { saved: null, bookings: [] };
  return request('/api/me', { initData: initData() });
}

export interface BookingPayload {
  departure_id: number;
  pax: number;
  children: number;
  child_ages: number[];
  seats: number[] | null;
  city: string;
  address: string;
  postcode: string;
  district: string;
  phone: string;
  name: string;
  comment: string;
  promo?: string;
}

export interface PromoResult {
  code: string;
  discount: number;
  text: string;
}

export async function checkPromo(code: string, departureId: number, pax: number, children: number, phone: string): Promise<PromoResult> {
  if (DEMO) {
    if (code.trim().toUpperCase() !== 'СВОЇ') throw new Error('Такого промокоду немає або він уже не діє.');
    return { code: 'СВОЇ', discount: 27, text: '−30 % на одне місце' };
  }
  const res = await request<{ ok: boolean; error?: string } & PromoResult>('/api/promo', {
    code, departure_id: departureId, pax, children, phone, initData: initData(),
  });
  return res;
}

export async function createBooking(p: BookingPayload): Promise<{ code: string; total: number; seats: number[] }> {
  if (DEMO) {
    await new Promise((r) => setTimeout(r, 700));
    return { code: 'SVOI-DEMO', total: 0, seats: p.seats || [] };
  }
  const data = await request<{ booking: { code: string; total: number; seats: number[] } }>('/api/bookings', { ...p, initData: initData() });
  return data.booking;
}

export async function joinWaitlist(tripId: string): Promise<void> {
  if (DEMO) return;
  await request('/api/waitlist', { trip_id: tripId, initData: initData() });
}

export async function sendDateRequest(tripId: string, text: string): Promise<void> {
  if (DEMO) {
    await new Promise((r) => setTimeout(r, 500));
    return;
  }
  await request('/api/date-request', { trip_id: tripId, text, initData: initData() });
}

export async function cancelBooking(code: string): Promise<void> {
  if (DEMO) return;
  await request('/api/bookings/cancel', { code, initData: initData() });
}

export async function loadPrivacy(): Promise<string> {
  if (DEMO || !API_URL) return 'Політика конфіденційності доступна в боті: команда /privacy';
  const res = await fetch(`${API_URL}/api/privacy`);
  const data = await res.json();
  return data.text || '';
}

export async function updateAddress(code: string, address: string, postcode: string, district: string): Promise<void> {
  if (DEMO) return;
  await request('/api/bookings/address', { code, address, postcode, district, initData: initData() });
}

/** Поштовий індекс: 4–5 цифр, для Люксембургу можна «L-1234». */
export function postcodeOk(v: string): boolean {
  return /^(?:[A-Za-z]{1,2}-?)?\d{4,5}$/.test(v.replace(/\s/g, ''));
}

// Дитячий квиток (до 12 років). Сервер рахує так само: багатоденна −10 %, одноденна >100 € — −20 €, інакше −15 €.
export function childPrice(trip: { price: number; days: number; child_price?: number }): number {
  if (typeof trip.child_price === 'number') return trip.child_price;
  if (trip.days > 1) return trip.price - Math.round(trip.price * 0.1);
  return trip.price - (trip.price > 100 ? 20 : 15);
}

export function childMaxAge(trip: { child_max_age?: number }): number {
  return trip.child_max_age ?? 11;
}

// ---------- Адмін-сторінка ----------

export async function adminOverview(range: 'upcoming' | 'past' | 'all' = 'upcoming'): Promise<AdminData> {
  if (DEMO) return demoAdmin(range);
  return request<AdminData>(`/api/admin/overview?range=${range}`);
}

export async function adminClients(): Promise<AdminClient[]> {
  if (DEMO) return demoClients();
  return (await request<{ clients: AdminClient[] }>('/api/admin/clients')).clients;
}

export async function adminNote(key: string, note: string): Promise<void> {
  if (DEMO) return;
  await request('/api/admin/client-note', { key, note, initData: initData() });
}

export async function adminPromo(body: Record<string, unknown>): Promise<void> {
  if (DEMO) return;
  await request('/api/admin/promo', { ...body, initData: initData() });
}

export async function adminSettings(body: { hide_load?: boolean }): Promise<void> {
  if (DEMO) return;
  await request('/api/admin/settings', { ...body, initData: initData() });
}

export async function adminExport(what: 'upcoming' | 'all'): Promise<number> {
  if (DEMO) return 12;
  return (await request<{ count: number }>('/api/admin/export', { what, initData: initData() })).count;
}

export async function adminInbox(ids: number[], done = true): Promise<void> {
  if (DEMO) return;
  await request('/api/admin/inbox', { ids, done, initData: initData() });
}

export async function adminBooking(id: number, action: 'confirm' | 'cancel' | 'paid'): Promise<void> {
  if (DEMO) return;
  await request('/api/admin/booking', { id, action, initData: initData() });
}

export async function adminReview(id: number, action: 'approve' | 'hide'): Promise<void> {
  if (DEMO) return;
  await request('/api/admin/review', { id, action, initData: initData() });
}

export async function adminPrice(tripId: string, price: number | null): Promise<{ price: number; child_price: number }> {
  if (DEMO) return { price: price ?? 0, child_price: (price ?? 0) - 15 };
  return request('/api/admin/price', price === null ? { trip_id: tripId, reset: true, initData: initData() } : { trip_id: tripId, price, initData: initData() });
}

// ---------- Ігри ----------
export interface BoardRow { name: string; score: number; me: boolean }
export interface GameBoard { top: BoardRow[]; me: { rank: number; score: number } | null; players: number; season?: string; days_left?: number; prizes?: number[] }
export interface GameResult extends GameBoard { score: number; total: number; promo: string | null; percent: number }
export interface DailyRiddle { id: string; q: string; options: string[]; answer?: string; correct?: boolean; right?: string; fact?: string; trip?: string }

const demoBoard = (extra: BoardRow[] = []): GameBoard => ({
  top: [{ name: 'Ірина К.', score: 27, me: false }, { name: 'Тарас', score: 19, me: false }, ...extra].sort((a, b) => b.score - a.score),
  me: null,
  players: 2 + extra.length,
  season: 'грудень 2026',
  days_left: 16,
  prizes: [15, 10, 7],
});

export async function sendGameResult(game: string, answers: { id: string; answer: string }[], bank: { id: string; answer: string }[]): Promise<GameResult> {
  if (DEMO || !initData()) {
    const score = answers.filter((a) => bank.find((q) => q.id === a.id)?.answer === a.answer).length;
    return { ...demoBoard([{ name: 'Гравець', score, me: true }]), score, total: answers.length, promo: score >= 8 ? 'GRADEMO1' : null, percent: 5 };
  }
  return request('/api/game/result', { game, answers, initData: initData() });
}

export async function loadGameBoard(): Promise<GameBoard> {
  if (DEMO) return demoBoard();
  return request('/api/game/board', { initData: initData() });
}

let demoDaily: DailyRiddle | null = null;
export async function dailyRiddle(daily: { id: string; q: string; answer: string; fact: string; trip: string }[], answer?: string): Promise<{ riddle: DailyRiddle; streak: number }> {
  if (DEMO || !initData()) {
    const q = daily[new Date().getDate() % daily.length];
    if (!demoDaily) demoDaily = { id: q.id, q: q.q, options: [q.answer, 'Прага', 'Люцерн', 'Гент'].sort() };
    if (answer && !demoDaily.answer) demoDaily = { ...demoDaily, answer, correct: answer === q.answer, right: q.answer, fact: q.fact, trip: q.trip };
    return { riddle: demoDaily, streak: demoDaily.answer ? 3 : 2 };
  }
  return request('/api/game/daily', { answer, initData: initData() });
}
