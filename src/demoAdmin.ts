// Демо-дані адмін-сторінки (для перегляду в браузері: ?demo&admin)
import type { AdminBooking, AdminData } from './types';
import trips from '../bot_code/data/trips.json';

const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
const bk = (id: number, name: string, group: AdminBooking['group'], extra: Partial<AdminBooking> = {}): AdminBooking => ({
  id, code: `SVOI-${1000 + id}`, name, username: id % 2 ? 'olena_k' : null, phone: '+49 170 123 45' + id, user_id: id,
  pax: 2, children: '', address: 'Hauptstr. 5, 66111 Saarbrücken', city: 'Саарланд', seats: '3,4', price: 180, paid: false,
  status: group === 'thinking' ? 'new' : group === 'cancelled' ? 'cancelled' : 'confirmed', attend: null, comment: null,
  pickup_time: group === 'going' ? '05:40' : null, source: 'miniapp', created: ago(id * 90), group, ...extra,
});

export function demoAdmin(): AdminData {
  const d = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  return {
    new_count: 4,
    inbox: [
      { id: 9, kind: 'booking', title: '🆕 Нова бронь', ref_id: 5, departure_id: 1, departure: '🇫🇷 Страсбург + Кольмар — сб, 12 грудня', trip: { id: 'alsace_strasbourg', title: 'Страсбург + Кольмар', flag: '🇫🇷' }, user_id: 5, name: 'Ірина Коваль', username: 'iryna_k', phone: '+352 621 555 123', text: 'Їдемо з донькою 7 років', done: false, review_status: null, created: ago(12) },
      { id: 8, kind: 'date_request', title: '📅 Хоче іншу дату', ref_id: 3, departure_id: null, departure: null, trip: { id: 'paris', title: 'Париж', flag: '🇫🇷' }, user_id: 7, name: 'Сергій', username: 'serg', phone: null, text: 'Можна 27 грудня? Нас 4 людини', done: false, review_status: null, created: ago(55) },
      { id: 7, kind: 'question', title: '💬 Питання', ref_id: null, departure_id: null, departure: null, trip: null, user_id: 8, name: 'Марина', username: null, phone: null, text: 'Чи можна взяти собаку? Маленька, 4 кг', done: false, review_status: null, created: ago(140) },
      { id: 6, kind: 'cancel', title: '❌ Скасував', ref_id: 4, departure_id: 2, departure: '🇧🇪 Брюгге + Гент + Брюссель — нд, 13 грудня', trip: null, user_id: 4, name: 'Олег', username: 'oleg', phone: '+49 151 222 33 44', text: null, done: false, review_status: null, created: ago(300) },
      { id: 5, kind: 'review', title: '⭐ Відгук', ref_id: 1, departure_id: null, departure: null, trip: { id: 'paris', title: 'Париж', flag: '🇫🇷' }, user_id: 9, name: 'Анна', username: null, phone: null, text: '⭐⭐⭐⭐⭐ Все супер, Арсен — найкращий водій!', done: true, review_status: 'approved', created: ago(3000) },
    ],
    departures: [
      { id: 1, trip: { id: 'alsace_strasbourg', title: 'Страсбург + Кольмар', flag: '🇫🇷' }, date: d(8), label: '🇫🇷 Страсбург + Кольмар — сб, 12 грудня', status: 'open', busy: 6, capacity: 8, min_pax: 5, start_time: '05:10', route_ok: true, paid_sum: 180, total_sum: 540,
        bookings: [bk(1, 'Олена Кравчук', 'going', { paid: true }), bk(2, 'Петро Іваненко', 'going', { children: '👶 1 дитина (7 р.) — бустер', pax: 2 }), bk(5, 'Ірина Коваль', 'thinking', { comment: 'Їдемо з донькою 7 років' }), bk(6, 'Тарас', 'cancelled', { pax: 1, price: 90 })] },
      { id: 2, trip: { id: 'bruges_ghent_brussels', title: 'Брюгге + Гент + Брюссель', flag: '🇧🇪' }, date: d(9), label: '🇧🇪 Брюгге + Гент + Брюссель — нд, 13 грудня', status: 'open', busy: 2, capacity: 8, min_pax: 5, start_time: null, route_ok: false, paid_sum: 0, total_sum: 240,
        bookings: [bk(3, 'Наталія', 'going', { attend: 'asked', group: 'thinking' }), bk(4, 'Олег', 'cancelled')] },
    ],
    prices: (trips as { id: string; short_title: string; flag: string; price: number; days: number }[]).map((t) => ({
      id: t.id, title: t.short_title, flag: t.flag, price: t.id === 'alsace_strasbourg' ? 90 : t.price, base_price: t.price,
      child_price: t.days > 1 ? Math.round(t.price * 0.9) : t.price - (t.price > 100 ? 20 : 15), days: t.days,
    })),
  };
}
