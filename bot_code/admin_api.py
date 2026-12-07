"""API адмін-сторінки Mini App. Доступ — лише для ADMIN_IDS (перевіряється підпис Telegram)."""
from __future__ import annotations

import json
import logging
from datetime import timedelta

from aiohttp import web
from sqlalchemy import select

from . import catalog as cat
from .config import settings
from .db import Booking, ClientNote, Departure, Inbox, PromoCode, Review, Session, utcnow
from .services import booking_client_text, cancel_booking, children_text, departure_label, full_address

log = logging.getLogger(__name__)

KIND_TITLE = {"booking": "🆕 Нова бронь", "cancel": "❌ Скасував", "attend_no": "🙅 Не поїде",
              "date_request": "📅 Хоче іншу дату", "waitlist": "🔔 Лист очікування", "review": "⭐ Відгук",
              "question": "💬 Питання"}


async def load_prices() -> None:
    from .ai import get_setting
    cat.HIDE_LOAD = (await get_setting("hide_load", "1")) == "1"
    try:
        cat.apply_prices(json.loads(await get_setting("price_overrides", "{}") or "{}"))
    except Exception as e:  # noqa: BLE001
        log.warning("Ціни: %s", e)


def _admin(request: web.Request, body: dict | None = None) -> dict | None:
    from .api import get_user
    user = get_user(request, body)
    return user if user and int(user.get("id", 0)) in settings.admin_ids else None


def _deny() -> web.Response:
    return web.json_response({"ok": False, "error": "Немає доступу"}, status=403)


def _trip(trip_id: str | None) -> dict:
    t = cat.TRIPS_BY_ID.get(trip_id or "", {})
    return {"id": trip_id, "title": t.get("short_title", trip_id or ""), "flag": t.get("flag", "")}


def _booking(b: Booking) -> dict:
    if b.status == "cancelled":
        group = "cancelled"
    elif b.attend == "no":
        group = "cancelled"
    elif b.status == "new" or b.attend == "asked":
        group = "thinking"
    else:
        group = "going"
    return {"id": b.id, "code": b.code, "name": b.name, "username": b.username, "phone": b.phone,
            "user_id": b.user_id, "pax": b.pax, "children": children_text(b), "address": full_address(b),
            "city": b.city, "seats": b.seats, "price": b.price_total, "paid": bool(b.paid), "status": b.status,
            "attend": b.attend, "comment": b.comment, "pickup_time": b.pickup_time, "source": b.source,
            "created": b.created_at.isoformat() if b.created_at else None, "group": group,
            "promo_code": b.promo_code, "boarded": b.boarded}


async def get_overview(request: web.Request) -> web.Response:
    if not _admin(request):
        return _deny()
    async with Session() as s:
        inbox = list(await s.scalars(select(Inbox).order_by(Inbox.done, Inbox.id.desc()).limit(1500)))
        rng = request.query.get("range", "upcoming")
        q = select(Departure)
        if rng == "upcoming":
            q = q.where(Departure.date >= cat.today() - timedelta(days=2)).order_by(Departure.date)
        elif rng == "past":
            q = q.where(Departure.date < cat.today()).order_by(Departure.date.desc()).limit(150)
        else:
            q = q.order_by(Departure.date.desc()).limit(300)
        deps = list(await s.scalars(q))
        for d in deps:
            await s.refresh(d, ["bookings"])
        reviews = {r.id: r.status for r in await s.scalars(select(Review).where(
            Review.id.in_([i.ref_id for i in inbox if i.kind == "review" and i.ref_id])))}
    labels = {d.id: departure_label(d) for d in deps}
    items = [{"id": i.id, "kind": i.kind, "title": KIND_TITLE.get(i.kind, i.kind), "ref_id": i.ref_id,
              "departure_id": i.departure_id, "departure": labels.get(i.departure_id or 0),
              "trip": _trip(i.trip_id) if i.trip_id else None, "user_id": i.user_id, "name": i.name,
              "username": i.username, "phone": i.phone, "text": i.text, "done": bool(i.done),
              "review_status": reviews.get(i.ref_id) if i.kind == "review" else None,
              "created": i.created_at.isoformat() if i.created_at else None} for i in inbox]
    out_deps = []
    for d in deps:
        bs = [_booking(b) for b in sorted(d.bookings, key=lambda b: (b.pickup_order or 99, b.id))]
        busy = sum(b["pax"] for b in bs if b["group"] != "cancelled")
        out_deps.append({"id": d.id, "trip": _trip(d.trip_id), "date": d.date.isoformat(), "label": labels[d.id],
                         "status": d.status, "busy": busy, "capacity": cat.CAPACITY, "min_pax": settings.MIN_PAX,
                         "start_time": d.start_time, "route_ok": bool(d.route_summary), "bookings": bs,
                         "paid_sum": sum(b["price"] for b in bs if b["paid"] and b["group"] != "cancelled"),
                         "total_sum": sum(b["price"] for b in bs if b["group"] != "cancelled")})
    prices = [{"id": t["id"], "title": t["short_title"], "flag": t.get("flag", ""), "price": t["price"],
               "base_price": t.get("base_price", t["price"]), "child_price": t["child_price"], "days": t.get("days", 1)}
              for t in cat.TRIPS]
    async with Session() as s:
        promos = [_promo(p) for p in await s.scalars(select(PromoCode).order_by(PromoCode.id.desc()))]
    return web.json_response({"ok": True, "inbox": items, "departures": out_deps, "prices": prices, "promos": promos,
                              "hide_load": cat.HIDE_LOAD, "new_count": sum(1 for i in items if not i["done"])})


def _promo(p: PromoCode) -> dict:
    return {"id": p.id, "code": p.code, "percent": p.percent, "amount": p.amount, "scope": p.scope,
            "once_per_user": bool(p.once_per_user), "max_uses": p.max_uses, "uses": p.uses,
            "valid_until": p.valid_until.isoformat() if p.valid_until else None, "active": bool(p.active), "note": p.note}


async def post_promo(request: web.Request) -> web.Response:
    """Створити / вимкнути / увімкнути промокод."""
    from datetime import date as _date
    body = await request.json()
    if not _admin(request, body):
        return _deny()
    async with Session() as s:
        if body.get("id"):
            p = await s.get(PromoCode, int(body["id"]))
            if not p:
                return web.json_response({"ok": False, "error": "Не знайдено"})
            p.active = 1 if body.get("active") else 0
            await s.commit()
            return web.json_response({"ok": True})
        code = "".join(ch for ch in str(body.get("code", "")).upper() if ch.isalnum() or ch in "-_")[:32]
        if len(code) < 3:
            return web.json_response({"ok": False, "error": "Код — щонайменше 3 літери або цифри"})
        if await s.scalar(select(PromoCode.id).where(PromoCode.code == code)):
            return web.json_response({"ok": False, "error": "Такий код уже є"})
        try:
            percent = int(body["percent"]) if body.get("percent") not in (None, "") else None
            amount = int(body["amount"]) if body.get("amount") not in (None, "") else None
            max_uses = int(body["max_uses"]) if body.get("max_uses") not in (None, "") else None
            until = _date.fromisoformat(body["valid_until"]) if body.get("valid_until") else None
        except (TypeError, ValueError):
            return web.json_response({"ok": False, "error": "Перевірте числа й дату"})
        if not percent and not amount:
            return web.json_response({"ok": False, "error": "Вкажіть знижку у % або в €"})
        if percent and not 1 <= percent <= 100:
            return web.json_response({"ok": False, "error": "Відсоток — від 1 до 100"})
        s.add(PromoCode(code=code, percent=percent or None, amount=None if percent else amount,
                        scope="all" if body.get("scope") == "all" else "seat", once_per_user=1 if body.get("once_per_user", True) else 0,
                        max_uses=max_uses, valid_until=until, note=(body.get("note") or "")[:200] or None))
        await s.commit()
    return web.json_response({"ok": True})


async def post_settings(request: web.Request) -> web.Response:
    body = await request.json()
    if not _admin(request, body):
        return _deny()
    from .ai import set_setting
    if "hide_load" in body:
        cat.HIDE_LOAD = bool(body["hide_load"])
        await set_setting("hide_load", "1" if cat.HIDE_LOAD else "0")
    return web.json_response({"ok": True, "hide_load": cat.HIDE_LOAD})


def _client_key(b: Booking) -> str:
    from .services import digits
    d = digits(b.phone)
    return d[-9:] if len(d) >= 7 else f"u{b.user_id or b.id}"


async def get_clients(request: web.Request) -> web.Response:
    """Картки клієнтів: усі поїздки людини, скасування, неявки, сума, нотатка."""
    if not _admin(request):
        return _deny()
    async with Session() as s:
        rows = list(await s.scalars(select(Booking).order_by(Booking.id)))
        notes = {n.key: n.note for n in await s.scalars(select(ClientNote))}
        reviews = list(await s.scalars(select(Review)))
    by: dict[str, dict] = {}
    uid_key: dict[int, str] = {}
    for b in rows:
        k = uid_key.get(b.user_id) if b.user_id else None
        k = k or _client_key(b)
        if b.user_id:
            uid_key.setdefault(b.user_id, k)
        c = by.setdefault(k, {"key": k, "name": b.name, "phone": b.phone, "username": b.username, "user_id": b.user_id,
                              "city": b.city, "address": "", "trips": [], "spent": 0, "count": 0, "cancelled": 0,
                              "noshow": 0, "last": None, "note": notes.get(k, ""), "reviews": []})
        c["name"] = b.name or c["name"]
        c["phone"] = b.phone or c["phone"]
        c["username"] = b.username or c["username"]
        c["user_id"] = b.user_id or c["user_id"]
        if b.address and b.address != "видалено":
            c["address"] = f"{b.city}: {b.address}"
        d = b.departure
        t = _trip(d.trip_id if d else None)
        st = "cancelled" if b.status == "cancelled" or b.attend == "no" else ("noshow" if b.boarded == "noshow" else b.status)
        c["trips"].append({"booking_id": b.id, "code": b.code, "date": d.date.isoformat() if d else None,
                           "trip": f"{t['flag']} {t['title']}", "pax": b.pax, "price": b.price_total, "paid": bool(b.paid),
                           "status": st, "promo": b.promo_code, "comment": b.comment})
        if st == "cancelled":
            c["cancelled"] += 1
        elif st == "noshow":
            c["noshow"] += 1
        else:
            c["count"] += 1
            if b.paid:
                c["spent"] += b.price_total
        if d and (not c["last"] or d.date.isoformat() > c["last"]):
            c["last"] = d.date.isoformat()
    for r in reviews:
        k = uid_key.get(r.user_id)
        if k in by:
            by[k]["reviews"].append({"rating": r.rating, "text": r.text, "trip": _trip(r.trip_id)["title"]})
    out = sorted(by.values(), key=lambda c: (c["last"] or ""), reverse=True)
    return web.json_response({"ok": True, "clients": out})


async def post_client_note(request: web.Request) -> web.Response:
    body = await request.json()
    if not _admin(request, body):
        return _deny()
    key = str(body.get("key", ""))[:32]
    async with Session() as s:
        n = await s.get(ClientNote, key)
        if not n:
            n = ClientNote(key=key)
            s.add(n)
        n.note = str(body.get("note") or "")[:2000]
        await s.commit()
    return web.json_response({"ok": True})


async def export_csv(what: str = "upcoming") -> tuple[bytes, str, int]:
    """CSV усіх бронювань (майбутні або всі) — щоб працювати вручну, якщо бот ляже."""
    import csv
    import io
    from .services import STATUS_UA, seats_text, full_address
    async with Session() as s:
        q = select(Booking).join(Departure)
        if what == "upcoming":
            q = q.where(Departure.date >= cat.today())
        rows = list(await s.scalars(q.order_by(Departure.date, Booking.pickup_order, Booking.id)))
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(["Дата", "Поїздка", "Порядок", "Час посадки", "Бронь", "Статус", "Ім'я", "Telegram", "Телефон", "Адреса",
                "Пасажирів", "Дітей", "Місця", "Сума €", "Промокод", "Оплачено", "Коментар"])
    for b in rows:
        t = cat.TRIPS_BY_ID.get(b.departure.trip_id, {})
        w.writerow([b.departure.date.strftime("%d.%m.%Y"), t.get("short_title", b.departure.trip_id), b.pickup_order or "",
                    b.pickup_time or "", b.code, STATUS_UA.get(b.status, b.status), b.name,
                    f"@{b.username}" if b.username else "", b.phone, f"{b.city}: {full_address(b)}", b.pax, b.children or 0,
                    seats_text(b), b.price_total, f"{b.promo_code} −{b.discount}€" if b.promo_code else "",
                    "так" if b.paid else "ні", b.comment or ""])
    stamp = utcnow().strftime("%Y-%m-%d_%H%M")
    return ("\ufeff" + buf.getvalue()).encode("utf-8"), f"svoi_{what}_{stamp}.csv", len(rows)


async def post_export(request: web.Request) -> web.Response:
    """Бот надсилає адміну файл Excel (CSV) у чат."""
    from aiogram.types import BufferedInputFile
    body = await request.json()
    admin = _admin(request, body)
    if not admin:
        return _deny()
    what = "all" if body.get("what") == "all" else "upcoming"
    data, name, n = await export_csv(what)
    await request.app["bot"].send_document(int(admin["id"]), BufferedInputFile(data, filename=name),
                                           caption=f"📥 {'Усі' if what == 'all' else 'Майбутні'} бронювання: {n}. Відкривається в Excel.")
    return web.json_response({"ok": True, "count": n})


async def post_inbox(request: web.Request) -> web.Response:
    body = await request.json()
    if not _admin(request, body):
        return _deny()
    ids = body.get("ids") or [body.get("id")]
    async with Session() as s:
        for i in await s.scalars(select(Inbox).where(Inbox.id.in_([int(x) for x in ids if x]))):
            i.done = 1 if body.get("done", True) else 0
        await s.commit()
    return web.json_response({"ok": True})


async def post_booking(request: web.Request) -> web.Response:
    body = await request.json()
    admin = _admin(request, body)
    if not admin:
        return _deny()
    bot = request.app["bot"]
    action = body.get("action")
    async with Session() as s:
        b = await s.get(Booking, int(body.get("id", 0)))
        if not b:
            return web.json_response({"ok": False, "error": "Бронь не знайдено"}, status=404)
        await s.refresh(b, ["departure"])
        msg = None
        if action == "confirm":
            if b.status != "new":
                return web.json_response({"ok": False, "error": "Вже оброблено"})
            b.status = "confirmed"
            await s.commit()
            msg = ("✅ <b>Вашу бронь підтверджено!</b>\n\n" + booking_client_text(b) +
                   "\n\nНапередодні ввечері напишемо точний час, коли під'їдемо 🚐")
        elif action == "cancel":
            if b.status == "cancelled":
                return web.json_response({"ok": False, "error": "Вже скасовано"})
            await cancel_booking(s, b)
            msg = f"Вашу бронь <code>{b.code}</code> скасовано. Якщо це помилка — просто напишіть нам тут."
        elif action == "paid":
            b.paid = 0 if b.paid else 1
            await s.commit()
        else:
            return web.json_response({"ok": False, "error": "Невідома дія"})
        # пов'язані записи «Нове» про цю бронь — оброблено
        if action in ("confirm", "cancel"):
            for i in await s.scalars(select(Inbox).where(Inbox.ref_id == b.id, Inbox.kind == "booking", Inbox.done == 0)):
                i.done = 1
            await s.commit()
        uid = b.user_id
    if msg and uid:
        try:
            await bot.send_message(uid, msg)
        except Exception as e:  # noqa: BLE001
            log.warning("Клієнту %s: %s", uid, e)
    return web.json_response({"ok": True})


async def post_review(request: web.Request) -> web.Response:
    body = await request.json()
    if not _admin(request, body):
        return _deny()
    async with Session() as s:
        r = await s.get(Review, int(body.get("id", 0)))
        if not r:
            return web.json_response({"ok": False, "error": "Відгук не знайдено"}, status=404)
        r.status = "approved" if body.get("action") == "approve" else "hidden"
        for i in await s.scalars(select(Inbox).where(Inbox.ref_id == r.id, Inbox.kind == "review")):
            i.done = 1
        await s.commit()
    return web.json_response({"ok": True})


async def post_price(request: web.Request) -> web.Response:
    body = await request.json()
    if not _admin(request, body):
        return _deny()
    from .ai import get_setting, set_setting
    trip_id = str(body.get("trip_id", ""))
    if trip_id not in cat.TRIPS_BY_ID:
        return web.json_response({"ok": False, "error": "Немає такої поїздки"})
    overrides = json.loads(await get_setting("price_overrides", "{}") or "{}")
    if body.get("reset"):
        overrides.pop(trip_id, None)
    else:
        try:
            price = int(body.get("price"))
        except (TypeError, ValueError):
            return web.json_response({"ok": False, "error": "Ціна — ціле число в євро"})
        if not 10 <= price <= 5000:
            return web.json_response({"ok": False, "error": "Ціна має бути від 10 до 5000 €"})
        overrides[trip_id] = price
    await set_setting("price_overrides", json.dumps(overrides))
    cat.apply_prices(overrides)
    t = cat.TRIPS_BY_ID[trip_id]
    return web.json_response({"ok": True, "price": t["price"], "child_price": t["child_price"]})


def add_routes(app: web.Application) -> None:
    app.router.add_get("/api/admin/overview", get_overview)
    app.router.add_post("/api/admin/inbox", post_inbox)
    app.router.add_post("/api/admin/booking", post_booking)
    app.router.add_post("/api/admin/review", post_review)
    app.router.add_post("/api/admin/price", post_price)
    app.router.add_post("/api/admin/promo", post_promo)
    app.router.add_post("/api/admin/settings", post_settings)
    app.router.add_get("/api/admin/clients", get_clients)
    app.router.add_post("/api/admin/client-note", post_client_note)
    app.router.add_post("/api/admin/export", post_export)
