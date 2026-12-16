export interface Trip {
  id: string;
  title: string;
  short_title: string;
  country: string;
  flag: string;
  price: number;
  duration: string;
  days: number;
  image: string;
  thumb?: string;
  child_price?: number;
  child_max_age?: number;
  gallery?: string[];
  highlights: string[];
  description: string;
  program: string[];
  pickup_time: string;
  notes?: string[];
  included?: string[];
  excluded?: string[];
}

export interface Departure {
  id: number;
  trip_id: string;
  date: string;
  label: string;
  free: number;
  free_label?: string;
  booked?: number | null;
  taken: number[];
  status: string;
}

export interface Seat {
  no: number;
  row: number;
  label: string;
  fee: number;
}

export interface PickupCity {
  id: string;
  name: string;
  hint: string;
}

export interface Catalog {
  trips: Trip[];
  departures: Departure[];
  seats: Seat[];
  capacity: number;
  pickup_cities: PickupCity[];
  manager: string;
  van_photos?: string[];
  min_pax?: number;
  hide_load?: boolean;
  bot_username?: string;
  reviews?: Record<string, { avg: number; count: number; items: { name: string; rating: number; text: string }[] }>;
}

export interface MyBooking {
  code: string;
  status: string;
  trip_id: string;
  date: string;
  label: string;
  pax: number;
  seats: number[];
  auto: boolean;
  total: number;
  city: string;
  address: string;
  postcode?: string | null;
  district?: string | null;
  pickup_time?: string | null;
  children?: number;
}

export interface SavedContact {
  phone: string | null;
  city: string | null;
  address: string | null;
  postcode?: string | null;
  district?: string | null;
}

export interface Draft {
  tripId: string | null;
  departureId: number | null;
  pax: number;
  kids: number;
  kidAges: (number | null)[];
  seats: number[];
  auto: boolean;
  city: string;
  address: string;
  postcode: string;
  district: string;
  phone: string;
  name: string;
  comment: string;
}

// ---------- Адмін ----------
export interface AdminInboxItem {
  id: number;
  kind: 'booking' | 'cancel' | 'attend_no' | 'date_request' | 'waitlist' | 'review' | 'question';
  title: string;
  ref_id: number | null;
  departure_id: number | null;
  departure: string | null;
  trip: { id: string; title: string; flag: string } | null;
  user_id: number | null;
  name: string;
  username: string | null;
  phone: string | null;
  text: string | null;
  done: boolean;
  review_status: string | null;
  created: string | null;
}

export interface AdminBooking {
  id: number;
  code: string;
  name: string;
  username: string | null;
  phone: string;
  user_id: number | null;
  pax: number;
  children: string;
  address: string;
  city: string;
  seats: string;
  price: number;
  paid: boolean;
  status: string;
  attend: string | null;
  comment: string | null;
  pickup_time: string | null;
  source: string;
  created: string | null;
  group: 'going' | 'thinking' | 'cancelled';
  promo_code?: string | null;
  boarded?: string | null;
}

export interface AdminDeparture {
  id: number;
  trip: { id: string; title: string; flag: string };
  date: string;
  label: string;
  status: string;
  busy: number;
  capacity: number;
  min_pax: number;
  start_time: string | null;
  route_ok: boolean;
  bookings: AdminBooking[];
  paid_sum: number;
  total_sum: number;
}

export interface AdminPrice {
  id: string;
  title: string;
  flag: string;
  price: number;
  base_price: number;
  child_price: number;
  days: number;
}

export interface AdminPromo {
  id: number;
  code: string;
  percent: number | null;
  amount: number | null;
  scope: 'seat' | 'all';
  once_per_user: boolean;
  max_uses: number | null;
  uses: number;
  valid_until: string | null;
  active: boolean;
  note: string | null;
}

export interface AdminClientTrip {
  booking_id: number;
  code: string;
  date: string | null;
  trip: string;
  pax: number;
  price: number;
  paid: boolean;
  status: string;
  promo: string | null;
  comment: string | null;
}

export interface AdminClient {
  key: string;
  name: string;
  phone: string;
  username: string | null;
  user_id: number | null;
  city: string;
  address: string;
  trips: AdminClientTrip[];
  spent: number;
  count: number;
  cancelled: number;
  noshow: number;
  last: string | null;
  note: string;
  reviews: { rating: number; text: string | null; trip: string }[];
}

export interface AdminData {
  inbox: AdminInboxItem[];
  departures: AdminDeparture[];
  prices: AdminPrice[];
  promos?: AdminPromo[];
  hide_load?: boolean;
  new_count: number;
}
