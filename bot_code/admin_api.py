"""API адмін-сторінки Mini App. Доступ — лише для ADMIN_IDS (перевіряється підпис Telegram)."""
from __future__ import annotations

import json
import logging
from datetime import timedelta

from aiohttp import web
from sqlalchemy import select

from . import catalog as cat
from .config import settings
from .db import Booking, Departure, Inbox, Review, Session, utcnow
from .services import booking_client_text, cancel_booking, children_text, departure_label, full_address

log = logging.getLogger(__name__)

KIND_TITLE = {"booking": "🆕 Нова бронь", "cancel": "❌ Скасував", "attend_no": "🙅 Не поїде",
              "date_request": "📅 Хоче іншу дату", "waitlist": "🔔 Лист очікування", "review": "⭐ Відгук",
              "question": "💬 Питання"}


async def load_prices() -> None:
    from .ai import get_setting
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
            "created": b.created_at.isoformat() if b.created_at else None, "group": group}


async def get_overview(request: web.Request) -> web.Response:
    if not _admin(request):
        return _deny()
    async with Session() as s:
        inbox = list(await s.scalars(select(Inbox).order_by(Inbox.done, Inbox.id.desc()).limit(400)))
        deps = list(await s.scalars(select(Departure).where(Departure.date >= cat.today() - timedelta(days=2))
                                    .order_by(Departure.date)))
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
    return web.json_response({"ok": True, "inbox": items, "departures": out_deps, "prices": prices,
                              "new_count": sum(1 for i in items if not i["done"])})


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
