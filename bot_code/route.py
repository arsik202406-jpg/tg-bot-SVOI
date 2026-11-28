"""Маршрут збору пасажирів.

Бот бере вашу адресу (точку виїзду), адреси всіх пасажирів і пункт призначення,
знаходить найшвидший порядок об'їзду і рахує час у зворотному напрямку від часу прибуття:

  прибуття 11:00
  − зупинки в дорозі (1–2 по 15 хв)
  − дорога від останнього пасажира до місця
  − для кожної адреси: посадка (1 хв на людину) + дорога від попередньої адреси
  − невеликий запас на непередбачене
  = час виїзду з дому і час, коли забираємо кожного

Google Routes API (якщо задано GOOGLE_MAPS_API_KEY) враховує затори на дату поїздки.
Без ключа — безкоштовні OpenStreetMap (Nominatim + OSRM): без урахування заторів.
"""
from __future__ import annotations

import asyncio
import re
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlencode

import aiohttp

from .config import settings

log = logging.getLogger(__name__)
USER_AGENT = "SVOI-Travel-bot/2.0 (Telegram bot for small group trips)"


class RouteError(Exception):
    """Помилка, текст якої можна показати адміну."""


@dataclass
class Stop:
    booking_id: int
    name: str
    address: str
    pax: int
    phone: str = ""


@dataclass
class Plan:
    stops: list[Stop]                 # у порядку об'їзду
    pickup_times: list[datetime]      # час посадки для кожної зупинки
    start_time: datetime              # виїзд із дому
    arrive_time: datetime             # прибуття на місце
    legs_min: list[int]               # хвилини дороги: дім→1, 1→2, …, останній→місце
    breaks: int                       # кількість зупинок у дорозі
    buffer_min: int                   # запас
    provider: str                     # google / osm
    home: str = ""
    destination: str = ""
    warnings: list[str] = field(default_factory=list)
    variant: str = "auto"             # tolls / notolls / auto (OSM)
    distance_km: float = 0
    toll_text: str = ""               # «≈ 38 €» або «немає»
    toll_eur: float = 0
    fuel_eur: float = 0
    alternative: dict | None = None   # короткий підсумок іншого варіанта
    via: list[str] = field(default_factory=list)
    fixed_order: bool = False

    @property
    def maps_url(self) -> str:
        params = {"api": "1", "origin": self.home, "destination": self.destination, "travelmode": "driving",
                  "waypoints": "|".join([*(s.address for s in self.stops), *self.via])}
        if self.variant == "notolls":
            params["avoid"] = "tolls"
        return "https://www.google.com/maps/dir/?" + urlencode(params, quote_via=quote)

    @property
    def total_drive_min(self) -> int:
        return sum(self.legs_min)


def plan_breaks(main_leg_min: int) -> int:
    """Скільки зупинок по 15 хв на основній ділянці дороги."""
    if main_leg_min < 150:
        return 0
    return 1 if main_leg_min <= 270 else 2


def round_down_5(dt: datetime) -> datetime:
    return dt.replace(minute=dt.minute - dt.minute % 5, second=0, microsecond=0)


def schedule(stops: list[Stop], legs_min: list[int], arrive: datetime, provider: str) -> Plan:
    """Зворотний розрахунок часу від прибуття."""
    if len(legs_min) != len(stops) + 1:
        raise RouteError("Сервіс карт повернув неповний маршрут.")
    main_leg = legs_min[-1]
    breaks = plan_breaks(main_leg)
    total = sum(legs_min)
    # Запас на непередбачене — фіксований (ROUTE_BUFFER_MIN, за замовчуванням 10 хв).
    # Зупинки в дорозі (1–2 по 15 хв) — окремо, вони теж дають резерв.
    buffer_min = settings.ROUTE_BUFFER_MIN
    t = arrive - timedelta(minutes=breaks * settings.BREAK_MINUTES + main_leg + buffer_min)
    times: list[datetime] = []
    for i in range(len(stops) - 1, -1, -1):
        pickup = t - timedelta(minutes=settings.PICKUP_MINUTES * max(1, stops[i].pax))
        times.append(pickup)
        t = pickup - timedelta(minutes=legs_min[i])
    times.reverse()
    times = [round_down_5(x) for x in times]
    return Plan(stops=stops, pickup_times=times, start_time=round_down_5(t), arrive_time=arrive,
                legs_min=legs_min, breaks=breaks, buffer_min=buffer_min, provider=provider)


# ---------- Google Routes API ----------

def _money(m: dict) -> float:
    return int(m.get("units", 0) or 0) + (m.get("nanos", 0) or 0) / 1e9


async def _google(home: str, stops: list[Stop], destination: str, depart: datetime, *, optimize: bool = True,
                  avoid_tolls: bool = False, via: list[str] | None = None, optimal: bool = False) -> dict:
    """Один запит до Google Routes. Повертає order, legs (хв), km, tolls ({валюта: сума}), minutes."""
    intermediates = [{"address": clean_query(s.address)} for s in stops]
    intermediates += [{"address": clean_query(v), "via": True} for v in (via or [])]
    body = {
        "origin": {"address": clean_query(home)},
        "destination": {"address": clean_query(destination)},
        "intermediates": intermediates,
        "travelMode": "DRIVE",
        "routingPreference": "TRAFFIC_AWARE_OPTIMAL" if optimal else "TRAFFIC_AWARE",
        "departureTime": depart.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "extraComputations": ["TOLLS"],
        "routeModifiers": {"avoidTolls": avoid_tolls, "vehicleInfo": {"emissionType": "DIESEL"}},
        "languageCode": "uk",
        "units": "METRIC",
    }
    if optimal:
        body["trafficModel"] = settings.TRAFFIC_MODEL  # прогноз ранкових заторів
    elif optimize and stops and not via:
        body["optimizeWaypointOrder"] = True
    headers = {
        "X-Goog-Api-Key": settings.GOOGLE_MAPS_API_KEY,
        "X-Goog-FieldMask": ("routes.optimizedIntermediateWaypointIndex,routes.legs.duration,routes.distanceMeters,"
                             "routes.duration,routes.travelAdvisory.tollInfo"),
        "Content-Type": "application/json",
    }
    async with aiohttp.ClientSession() as http:
        async with http.post("https://routes.googleapis.com/directions/v2:computeRoutes", json=body,
                             headers=headers, timeout=aiohttp.ClientTimeout(total=30)) as r:
            data = await r.json(content_type=None)
    if "routes" not in data or not data["routes"]:
        msg = (data.get("error") or {}).get("message") or "Google не знайшов маршрут. Перевірте адреси."
        raise RouteError(f"Google Maps: {msg}")
    route = data["routes"][0]
    order = route.get("optimizedIntermediateWaypointIndex") or list(range(len(stops)))
    if order == [-1] or len(order) != len(stops):
        order = list(range(len(stops)))
    legs = [max(1, round(int(str(leg.get("duration", "0s")).rstrip("s") or 0) / 60)) for leg in route.get("legs", [])]
    tolls: dict[str, float] = {}
    for m in ((route.get("travelAdvisory") or {}).get("tollInfo") or {}).get("estimatedPrice") or []:
        tolls[m.get("currencyCode", "EUR")] = tolls.get(m.get("currencyCode", "EUR"), 0) + _money(m)
    return {"order": order, "legs": legs, "km": (route.get("distanceMeters") or 0) / 1000, "tolls": tolls,
            "has_tolls": "tollInfo" in (route.get("travelAdvisory") or {})}


# ---------- OpenStreetMap (безкоштовно) ----------

_geo_cache: dict[str, tuple[float, float]] = {}

# Службові слова, які клієнти пишуть в адресі, але карта їх не розуміє
_FILLER = re.compile(r"(?<![\w-])(вулиця|вулица|улица|вул|ул|номер|будинок|буд|дом|кв|квартира|індекс|индекс|"
                     r"поштовий|почтовый|місто|город|отель|готель|гостиница|hotel)(?![\w-])\.?", re.I)
# Часті помилки в назвах вулиць
_TYPOS = [
    (re.compile(r"\b(?:builevard|bulevard|boulvard|boulevar|boulevrad|bulvar|boulevad|bouleward)\b", re.I), "Boulevard"),
    (re.compile(r"\bavenu\b", re.I), "Avenue"),
    (re.compile(r"\b(?:strase|strasse|strabe)\b", re.I), "Straße"),
    (re.compile(r"(\w)(?:strase|strabe)\b", re.I), r"\1straße"),
]
COUNTRIES = "de,lu,fr,be,nl,ch,at,it,cz"
# Міста, які клієнти пишуть кирилицею
_CITIES = {"люксембург": "Luxembourg", "саарбрюккен": "Saarbrücken", "саарбрюкен": "Saarbrücken", "заарбрюккен": "Saarbrücken",
           "трір": "Trier", "трир": "Trier", "саарлуїс": "Saarlouis", "саарлуис": "Saarlouis", "саарлуиз": "Saarlouis",
           "заарлуис": "Saarlouis", "ділінген": "Dillingen/Saar", "дилинген": "Dillingen/Saar", "діллінген": "Dillingen/Saar",
           "фельклінген": "Völklingen", "фёльклинген": "Völklingen", "фельклинген": "Völklingen", "нойнкірхен": "Neunkirchen",
           "нойнкирхен": "Neunkirchen", "хомбург": "Homburg", "мерціг": "Merzig", "мерциг": "Merzig",
           "санкт-інгберт": "St. Ingbert", "санкт-ингберт": "St. Ingbert", "кірхберг": "Kirchberg", "кирхберг": "Kirchberg",
           "еш-сюр-альзет": "Esch-sur-Alzette", "эш-сюр-альзет": "Esch-sur-Alzette"}
_CITY_RX = re.compile(r"(?<![\w-])(" + "|".join(map(re.escape, sorted(_CITIES, key=len, reverse=True))) + r")(?![\w-])", re.I)


def clean_query(address: str) -> str:
    """Адреса для пошуку на карті: без «вулиця/номер», без «L-» в індексі, з виправленими помилками."""
    a = _FILLER.sub(" ", address)
    a = _CITY_RX.sub(lambda m: _CITIES[m.group(1).lower()], a)
    a = re.sub(r"\b[Ll]-?\s?(\d{4})\b", r"\1", a)          # L-1115 → 1115 (Люксембург)
    a = re.sub(r"\b[Dd]-\s?(\d{5})\b", r"\1", a)            # D-66111 → 66111
    for rx, good in _TYPOS:
        a = rx.sub(good, a)
    a = re.sub(r"\.(\s|$)", r",\1", a)                      # «Adenauer. 90» → «Adenauer, 90»
    a = re.sub(r"\s*,\s*(,\s*)+", ", ", a)
    a = re.sub(r"\s+", " ", a).strip(" ,")
    return a


def _variants(address: str) -> list[str]:
    """Від точного до грубішого: повна адреса → без індексу → «вулиця будинок» поруч → лише вулиця + місто."""
    a = clean_query(address)
    parts = [p.strip() for p in a.split(",") if p.strip()]
    out = [a]
    no_zip = ", ".join(p for p in parts if not re.fullmatch(r"\d{4,5}", p))
    out.append(no_zip)
    # «Boulevard Konrad Adenauer, 90, ...» → «90 Boulevard Konrad Adenauer, ...»
    if len(parts) >= 2 and re.fullmatch(r"\d+\s?[a-zA-Z]?", parts[1]):
        out.append(", ".join([f"{parts[1]} {parts[0]}", *parts[2:]]))
    # без номера будинку — хоча б вулиця
    out.append(re.sub(r"\s\d+\s?[a-zA-Z]?\b(?=,|$)", "", no_zip))
    seen, res = set(), []
    for v in out:
        v = v.strip(" ,")
        if v and v.lower() not in seen:
            seen.add(v.lower())
            res.append(v)
    return res


def _structured(address: str) -> dict | None:
    """Окремо вулиця + номер + індекс — карта знаходить навіть без міста й зайвих слів."""
    a = clean_query(address)
    zip_m = re.search(r"\b(\d{4,5})\b", a)
    street_m = re.search(r"([A-Za-zÀ-ÿßÄÖÜäöüëé][^\d,]*?)\s*,?\s*(\d{1,4}\s?[a-zA-Z]?)(?=[\s,]|$)", a)
    if not zip_m or not street_m or street_m.group(2) == zip_m.group(1):
        return None
    street = street_m.group(1).strip(" ,.")
    return {"street": f"{street_m.group(2).strip()} {street}", "postalcode": zip_m.group(1)}


async def _geocode(http: aiohttp.ClientSession, address: str) -> tuple[float, float]:
    if address in _geo_cache:
        return _geo_cache[address]
    tries: list[dict] = [{"q": v} for v in _variants(address)]
    st = _structured(address)
    if st:
        tries.insert(1, st)
    for t in tries:
        q = t.get("q") or f"{t['street']}, {t['postalcode']}"
        params = {**t, "format": "json", "limit": "1", "countrycodes": COUNTRIES}
        async with http.get("https://nominatim.openstreetmap.org/search", params=params,
                            headers={"User-Agent": USER_AGENT, "Accept-Language": "de,en"},
                            timeout=aiohttp.ClientTimeout(total=20)) as r:
            data = await r.json(content_type=None)
        await asyncio.sleep(1.1)  # правила Nominatim: не частіше 1 запиту на секунду
        if data:
            lat, lon = float(data[0]["lat"]), float(data[0]["lon"])
            _geo_cache[address] = (lat, lon)
            if q != address:
                log.info("Адресу «%s» знайдено як «%s»", address, q)
            return lat, lon
    err = RouteError(f"Не знайшов адресу на карті: «{address}». Уточніть її (вулиця, будинок, індекс, місто) — "
                     "виправте кнопкою «✏️» нижче.")
    err.address = address
    raise err


async def _osm(home: str, stops: list[Stop], destination: str) -> tuple[list[int], list[int]]:
    async with aiohttp.ClientSession() as http:
        points = [await _geocode(http, a) for a in [home, *[s.address for s in stops], destination]]
        coords = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in points)
        url = (f"https://router.project-osrm.org/trip/v1/driving/{coords}"
               "?source=first&destination=last&roundtrip=false&overview=false")
        async with http.get(url, headers={"User-Agent": USER_AGENT}, timeout=aiohttp.ClientTimeout(total=30)) as r:
            data = await r.json(content_type=None)
    if data.get("code") != "Ok":
        raise RouteError(f"Сервіс маршрутів недоступний ({data.get('code')}). Спробуйте за хвилину.")
    # waypoint_index — позиція кожної точки (у вхідному порядку) в оптимальному маршруті
    positions = [w["waypoint_index"] for w in data["waypoints"]]
    middle = sorted(range(len(stops)), key=lambda i: positions[i + 1])
    legs = [max(1, round(leg["duration"] / 60)) for leg in data["trips"][0]["legs"]]
    return middle, legs


async def _osm_route(home: str, ordered: list[Stop], destination: str, via: list[str]) -> list[int]:
    """Маршрут у заданому порядку (свій порядок або точки «через»). Ділянки після останньої посадки — одна."""
    async with aiohttp.ClientSession() as http:
        pts = [await _geocode(http, a) for a in [home, *[s.address for s in ordered], *via, destination]]
        coords = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in pts)
        url = f"https://router.project-osrm.org/route/v1/driving/{coords}?overview=false"
        async with http.get(url, headers={"User-Agent": USER_AGENT}, timeout=aiohttp.ClientTimeout(total=30)) as r:
            data = await r.json(content_type=None)
    if data.get("code") != "Ok":
        raise RouteError(f"Сервіс маршрутів недоступний ({data.get('code')}). Спробуйте за хвилину.")
    legs = [max(1, round(leg["duration"] / 60)) for leg in data["routes"][0]["legs"]]
    n = len(ordered)
    return legs[:n] + [sum(legs[n:])]


# ---------- Публічна функція ----------

async def build_plan(home: str, stops: list[Stop], destination: str, arrive: datetime, prefs: dict | None = None) -> Plan:
    """prefs: {"order": [id броні…], "via": ["Metz", …], "tolls": "auto" | "allow" | "avoid"}."""
    prefs = prefs or {}
    if not home:
        raise RouteError("Не вказано адресу виїзду (ваш дім).")
    if not stops:
        raise RouteError("На рейсі ще немає пасажирів.")
    if len(stops) > 23:
        raise RouteError("Забагато адрес для одного маршруту.")
    plan = None
    if settings.GOOGLE_MAPS_API_KEY:
        try:
            plan = await _google_plan(home, stops, destination, arrive, prefs)
        except Exception as e:  # noqa: BLE001 — Google недоступний (ключ, оплата) → рахуємо безкоштовно
            log.warning("Google Routes недоступний, рахую через OpenStreetMap: %s", e)
    if plan is None:
        ordered = _apply_order(stops, prefs.get("order"))
        via = prefs.get("via") or []
        if ordered is None:
            order, legs = await _osm(home, stops, destination)
            ordered = [stops[i] for i in order]
            if via:
                legs = await _osm_route(home, ordered, destination, via)
        else:
            legs = await _osm_route(home, ordered, destination, via)
        plan = schedule(ordered, legs, arrive, "osm")
        plan.via, plan.fixed_order = via, bool(prefs.get("order"))
    plan.home, plan.destination = home, destination
    if plan.start_time.hour < 3 or plan.start_time.date() < arrive.date():
        plan.warnings.append("⚠️ Виїзд виходить дуже рано — можливо, варто перенести час прибуття.")
    return plan


def _fuel_eur(km: float) -> float:
    return km * settings.FUEL_L_PER_100KM / 100 * settings.FUEL_PRICE_EUR


def _toll_eur(tolls: dict[str, float]) -> float:
    rate = {"EUR": 1.0, "CHF": 1.05, "CZK": 0.04, "GBP": 1.17}
    return sum(v * rate.get(c, 1.0) for c, v in tolls.items())


def _toll_text(res: dict) -> str:
    if not res["tolls"]:
        return "платних ділянок немає" if not res["has_tolls"] else "є платні ділянки (ціну Google не вказав)"
    return " + ".join(f"≈{round(v)} {'€' if c == 'EUR' else c}" for c, v in res["tolls"].items())


def _score(res: dict) -> float:
    """Що вигідніше: гроші (пальне + платні дороги) + час у дорозі, переведений у гроші."""
    return _fuel_eur(res["km"]) + _toll_eur(res["tolls"]) + sum(res["legs"]) / 60 * settings.TIME_VALUE_EUR_H


def _apply_order(stops: list[Stop], order_ids: list[int] | None) -> list[Stop] | None:
    if not order_ids:
        return None
    by_id = {s.booking_id: s for s in stops}
    ordered = [by_id[i] for i in order_ids if i in by_id]
    ordered += [s for s in stops if s.booking_id not in order_ids]  # нові пасажири — в кінець
    return ordered


async def _google_plan(home: str, stops: list[Stop], destination: str, arrive: datetime, prefs: dict) -> Plan:
    """1) Порядок збору: свій (якщо задано) або оптимальний від Google.
    2) Для цього порядку — точний прогноз ранкових заторів на реальний час виїзду, два варіанти:
       з платними дорогами і без. Обираємо вигідніший за грошима й часом (або той, що задав адмін)."""
    now = datetime.now(timezone.utc) + timedelta(minutes=5)
    via = prefs.get("via") or []
    ordered = _apply_order(stops, prefs.get("order"))
    est = max(arrive - timedelta(hours=6), now)
    if ordered is None:
        first = await _google(home, stops, destination, est, optimize=True)
        ordered = [stops[i] for i in first["order"]]
        est_plan = schedule(ordered, first["legs"], arrive, "google")
    else:
        first = await _google(home, ordered, destination, est, optimize=False, via=via)
        est_plan = schedule(ordered, first["legs"], arrive, "google")
    depart = max(est_plan.start_time, now)
    mode = prefs.get("tolls", "auto")
    variants = {}
    for name, avoid in (("tolls", False), ("notolls", True)):
        if mode == "allow" and avoid or mode == "avoid" and not avoid:
            continue
        for optimal in (True, False):  # найточніший прогноз заторів; якщо Google не прийняв — звичайний
            try:
                variants[name] = await _google(home, ordered, destination, depart, optimize=False,
                                               avoid_tolls=avoid, via=via, optimal=optimal)
                break
            except RouteError as e:
                log.warning("Варіант %s (optimal=%s): %s", name, optimal, e)
    if not variants:
        raise RouteError("Google не зміг розрахувати маршрут для цього порядку й точок.")
    if mode == "auto" and len(variants) == 2:
        same = abs(variants["tolls"]["km"] - variants["notolls"]["km"]) < 1 and not variants["tolls"]["tolls"]
        chosen = "notolls" if same or _score(variants["notolls"]) <= _score(variants["tolls"]) else "tolls"
    else:
        chosen = next(iter(variants))
    res = variants[chosen]
    if len(res["legs"]) != len(ordered) + 1:  # про всяк випадок (точки «через» не діляться на ділянки)
        res["legs"] = res["legs"][:len(ordered)] + [sum(res["legs"][len(ordered):])]
    plan = schedule(ordered, res["legs"], arrive, "google")
    plan.variant, plan.via, plan.fixed_order = chosen, via, bool(prefs.get("order"))
    plan.distance_km, plan.toll_eur, plan.fuel_eur = res["km"], _toll_eur(res["tolls"]), _fuel_eur(res["km"])
    plan.toll_text = _toll_text(res)
    other = "notolls" if chosen == "tolls" else "tolls"
    if other in variants and not (chosen == "notolls" and mode == "auto" and abs(variants["tolls"]["km"] - variants["notolls"]["km"]) < 1
                                  and not variants["tolls"]["tolls"]):
        o = variants[other]
        plan.alternative = {"variant": other, "minutes": sum(o["legs"]), "km": o["km"], "toll_eur": _toll_eur(o["tolls"]),
                            "toll_text": _toll_text(o), "fuel_eur": _fuel_eur(o["km"])}
    return plan
