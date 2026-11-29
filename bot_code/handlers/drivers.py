"""Найманий водій: без адмінки, але з усім для поїздки — зупинки, адреси, телефони, маршрут, локації.

Як це працює:
- Адмін: /admin → 🧑‍✈️ Водії → «Запросити водія» → пересилає посилання водієві.
- Водій відкриває посилання → стає водієм (адмінки не бачить).
- Адмін на екрані рейсу натискає «🧑‍✈️ Водій» і обирає, хто їде.
- Водій отримує маршрутний лист (після затвердження маршруту), зранку — кнопку «Режим водія».
"""
from __future__ import annotations

import logging
import secrets
from datetime import timedelta
from html import escape

from aiogram import Bot, F, Router
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.types import CallbackQuery, InlineKeyboardButton as IB, InlineKeyboardMarkup, Message
from sqlalchemy import select

from .. import catalog as cat
from .. import keyboards as kb
from ..ai import get_setting, set_setting
from ..config import settings
from ..db import Departure, Driver, Session
from ..screens import KeepAll, keep
from ..services import active_bookings, children_text, departure_label, full_address, map_query, maps_link, notify_admins

log = logging.getLogger(__name__)
router = Router(name="drivers")
router.message.middleware(KeepAll())
router.callback_query.middleware(KeepAll())


def is_admin(user_id: int) -> bool:
    return user_id in settings.admin_ids


async def get_driver(user_id: int) -> Driver | None:
    async with Session() as s:
        d = await s.get(Driver, user_id)
    return d if d and d.active else None


async def can_drive(user_id: int, dep_id: int) -> bool:
    """Адмін — завжди; водій — лише свій рейс."""
    if is_admin(user_id):
        return True
    async with Session() as s:
        dep = await s.get(Departure, dep_id)
        d = await s.get(Driver, user_id)
    return bool(dep and d and d.active and dep.driver_id == user_id)


async def driver_name(user_id: int | None) -> str | None:
    if not user_id:
        return None
    async with Session() as s:
        d = await s.get(Driver, user_id)
    return d.name if d else None


# ---------- Адмін: список водіїв і запрошення ----------

async def drivers_view() -> tuple[str, InlineKeyboardMarkup]:
    async with Session() as s:
        items = list(await s.scalars(select(Driver).where(Driver.active.is_(True)).order_by(Driver.created_at)))
    lines = ["🧑‍✈️ <b>Водії</b>",
             "Водій бачить лише свої рейси: зупинки, адреси, телефони, маршрут і локації. Адмінки в нього немає.\n"]
    rows = []
    for d in items:
        lines.append(f"• {escape(d.name)}" + (f" @{escape(d.username)}" if d.username else ""))
        rows.append([IB(text=f"❌ Прибрати: {d.name}"[:60], callback_data=f"dv:del:{d.user_id}")])
    if not items:
        lines.append("Поки нікого. Натисніть «Запросити водія» і перешліть посилання.")
    rows.insert(0, [IB(text="➕ Запросити водія", callback_data="dv:invite:0")])
    rows.append([IB(text="⬅️ Меню", callback_data=kb.AdmCb(action="menu").pack())])
    return "\n".join(lines), InlineKeyboardMarkup(inline_keyboard=rows)


@router.callback_query(kb.AdmCb.filter(F.action == "drivers"))
async def cb_drivers(callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    text, markup = await drivers_view()
    await callback.message.answer(text, reply_markup=markup)


@router.callback_query(F.data.startswith("dv:invite:"))
async def cb_invite(callback: CallbackQuery, bot: Bot):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    token = secrets.token_urlsafe(9).replace("-", "x").replace("_", "y")
    await set_setting("driver_invite", token)
    me = await bot.me()
    link = f"https://t.me/{me.username}?start=drv_{token}"
    await callback.message.answer(
        "🧑‍✈️ <b>Запрошення для водія</b>\nПерешліть це посилання водієві. Воно одноразове: "
        "щойно водій його відкриє, посилання перестане діяти.\n\n" + link, disable_web_page_preview=True)


@router.callback_query(F.data.startswith("dv:del:"))
async def cb_del(callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    uid = int(callback.data.split(":")[2])
    async with Session() as s:
        d = await s.get(Driver, uid)
        if d:
            d.active = False
        for dep in await s.scalars(select(Departure).where(Departure.driver_id == uid, Departure.date >= cat.today())):
            dep.driver_id = None
        await s.commit()
    await callback.answer("Водія прибрано — доступу до рейсів більше немає")
    text, markup = await drivers_view()
    await callback.message.edit_text(text, reply_markup=markup)


@router.message(CommandStart(deep_link=True, magic=F.args.startswith("drv_")))
async def start_driver(message: Message, command: CommandObject, bot: Bot):
    token = command.args[4:]
    saved = await get_setting("driver_invite", "")
    if not saved or not secrets.compare_digest(saved, token):
        return await message.answer("Це посилання вже не діє. Попросіть у менеджера нове 🙏")
    await set_setting("driver_invite", "")
    u = message.from_user
    async with Session() as s:
        d = await s.get(Driver, u.id)
        if d:
            d.active, d.name, d.username = True, u.full_name[:128], u.username
        else:
            s.add(Driver(user_id=u.id, name=u.full_name[:128], username=u.username))
        await s.commit()
    await message.answer(
        "🧑‍✈️ <b>Вітаю! Ви — водій SVOI Travel.</b>\n\n"
        "Коли вам призначать поїздку, я надішлю маршрутний лист: час виїзду, усі зупинки з адресами й телефонами, "
        "маршрут у Google Maps і локації на місці.\nУ день поїздки — кнопку «Режим водія».\n\n"
        "/driver — мої поїздки")
    await notify_admins(bot, f"🧑‍✈️ Новий водій: {escape(u.full_name)}" + (f" @{escape(u.username)}" if u.username else "")
                        + "\nПризначити на рейс: екран рейсу → «🧑‍✈️ Водій».")


# ---------- Адмін: призначити водія на рейс ----------

@router.callback_query(F.data.startswith("dv:pick:"))
async def cb_pick(callback: CallbackQuery):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    dep_id = int(callback.data.split(":")[2])
    async with Session() as s:
        dep = await s.get(Departure, dep_id)
        items = list(await s.scalars(select(Driver).where(Driver.active.is_(True)).order_by(Driver.created_at)))
    rows = [[IB(text=("✅ " if dep.driver_id == d.user_id else "") + d.name, callback_data=f"dv:set:{dep_id}:{d.user_id}")]
            for d in items]
    rows.append([IB(text=("✅ " if not dep.driver_id else "") + "Я сам (без найманого водія)", callback_data=f"dv:set:{dep_id}:0")])
    rows.append([IB(text="➕ Запросити нового водія", callback_data="dv:invite:0")])
    rows.append([IB(text="⬅️ До рейсу", callback_data=kb.AdmCb(action="dep", id=dep_id).pack())])
    await callback.message.answer(f"🧑‍✈️ Хто веде рейс {escape(departure_label(dep))}?",
                                  reply_markup=InlineKeyboardMarkup(inline_keyboard=rows))


@router.callback_query(F.data.startswith("dv:set:"))
async def cb_set(callback: CallbackQuery, bot: Bot):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    _, _, dep_raw, uid_raw = callback.data.split(":")
    dep_id, uid = int(dep_raw), int(uid_raw)
    async with Session() as s:
        dep = await s.get(Departure, dep_id)
        old = dep.driver_id
        dep.driver_id = uid or None
        await s.commit()
        label = departure_label(dep)
    if old and old != uid:
        try:
            await bot.send_message(old, f"ℹ️ Рейс {escape(label)} передано іншому водієві.")
        except Exception:  # noqa: BLE001
            pass
    if uid:
        sent = await send_sheet(bot, dep_id, uid, intro="🧑‍✈️ <b>Вам призначено поїздку!</b>")
        await callback.answer("Водія призначено ✅" + ("" if sent else " (але він ще не відкрив бота)"), show_alert=not sent)
        await callback.message.edit_text(f"✅ Рейс {escape(label)} веде {escape(await driver_name(uid) or '')}.\n"
                                         "Маршрутний лист надіслано. Після затвердження маршруту — надішлю оновлений.")
    else:
        await callback.answer("Їдете самі ✅")
        await callback.message.edit_text(f"✅ Рейс {escape(label)} — без найманого водія.")


# ---------- Водій: маршрутний лист і мої поїздки ----------

async def sheet(dep_id: int) -> tuple[str, InlineKeyboardMarkup]:
    from .tripday import _order
    async with Session() as s:
        dep = await s.get(Departure, dep_id)
        await s.refresh(dep, ["bookings"])
    trip = cat.TRIPS_BY_ID.get(dep.trip_id, {})
    from .ops import dep_arrive_dt, dep_destination, home_address
    order = _order(dep)
    lines = [f"🗺 <b>Маршрутний лист</b>\n{escape(departure_label(dep))}"]
    home = await home_address()
    if dep.start_time:
        lines.append(f"\n🚐 <b>{dep.start_time}</b> — виїзд" + (f" ({escape(home)})" if home else ""))
    else:
        lines.append("\n⏳ Час збору ще не затверджено — надішлю, щойно буде готово.")
    for i, b in enumerate(order, 1):
        line = (f"{i}. <b>{b.pickup_time or '—'}</b> · {escape(b.name)} · {b.pax} ос.\n"
                f'    📍 <a href="{maps_link(map_query(b))}">{escape(full_address(b))}</a>\n    📞 {escape(b.phone)}')
        if b.children:
            line += "\n    " + children_text(b)
        if b.comment:
            line += f"\n    💬 {escape(b.comment)}"
        if not b.paid:
            line += f"\n    💶 оплата на місці: {b.price_total} €"
        lines.append(line)
    if not order:
        lines.append("Пасажирів поки немає.")
    lines.append(f"\n🏁 {escape(dep_destination(dep))} — бути о <b>{dep_arrive_dt(dep).strftime('%H:%M')}</b>")
    seats = sum(b.pax for b in order)
    lines.append(f"👥 Разом: {seats} ос.")
    rows = []
    if dep.route_summary and dep.route_summary.startswith("http"):
        rows.append([IB(text="🧭 Весь маршрут у Google Maps", url=dep.route_summary)])
    rows.append([IB(text="▶️ Режим водія", callback_data=f"drv:open:{dep_id}")])
    from .tripday import current_link
    link = await current_link(dep_id)
    if link:
        rows.append([IB(text="👥 Група поїздки", url=link)])
    if trip:
        rows.append([IB(text="📍 Локації поїздки (що де дивитися)", callback_data=f"dv:guide:{dep_id}")])
    return "\n".join(lines)[:4000], InlineKeyboardMarkup(inline_keyboard=rows)


async def send_sheet(bot: Bot, dep_id: int, uid: int | None = None, intro: str = "") -> bool:
    """Надіслати маршрутний лист водієві рейсу (якщо призначено)."""
    if uid is None:
        async with Session() as s:
            dep = await s.get(Departure, dep_id)
            uid = dep.driver_id if dep else None
    if not uid:
        return False
    text, markup = await sheet(dep_id)
    try:
        with keep():
            await bot.send_message(uid, (intro + "\n\n" if intro else "") + text, reply_markup=markup,
                                   disable_web_page_preview=True)
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("Маршрутний лист водієві %s: %s", uid, e)
        return False


async def my_trips(uid: int) -> tuple[str, InlineKeyboardMarkup]:
    async with Session() as s:
        deps = list(await s.scalars(select(Departure).where(
            Departure.driver_id == uid, Departure.status != "cancelled",
            Departure.date >= cat.today() - timedelta(days=1)).order_by(Departure.date)))
    if not deps:
        return "🧑‍✈️ Вам поки не призначено поїздок. Щойно призначать — я напишу.", InlineKeyboardMarkup(inline_keyboard=[])
    rows = [[IB(text=departure_label(d)[:60], callback_data=f"dv:trip:{d.id}")] for d in deps]
    return "🧑‍✈️ <b>Мої поїздки</b>\nНатисніть, щоб відкрити маршрутний лист.", InlineKeyboardMarkup(inline_keyboard=rows)


@router.message(Command("driver"))
async def cmd_driver(message: Message):
    uid = message.from_user.id
    if not await get_driver(uid) and not is_admin(uid):
        return await message.answer("Ця команда — лише для водіїв SVOI Travel.")
    text, markup = await my_trips(uid)
    await message.answer(text, reply_markup=markup)


@router.callback_query(F.data.startswith("dv:mine:"))
async def cb_mine(callback: CallbackQuery):
    await callback.answer()
    text, markup = await my_trips(callback.from_user.id)
    await callback.message.answer(text, reply_markup=markup)


@router.callback_query(F.data.startswith("dv:trip:"))
async def cb_trip(callback: CallbackQuery):
    dep_id = int(callback.data.split(":")[2])
    if not await can_drive(callback.from_user.id, dep_id):
        return await callback.answer("Цей рейс вам не призначено", show_alert=True)
    await callback.answer()
    text, markup = await sheet(dep_id)
    await callback.message.answer(text, reply_markup=markup, disable_web_page_preview=True)


@router.callback_query(F.data.startswith("dv:guide:"))
async def cb_guide(callback: CallbackQuery, bot: Bot):
    """Локації поїздки — ті самі пости, що в групі поїздки (фото, Google Maps, пішохідні маршрути)."""
    dep_id = int(callback.data.split(":")[2])
    if not await can_drive(callback.from_user.id, dep_id):
        return await callback.answer("Цей рейс вам не призначено", show_alert=True)
    await callback.answer("Надсилаю локації…")
    from ..weather import weather_text
    from .tripday import _publish, guide_posts
    async with Session() as s:
        dep = await s.get(Departure, dep_id)
    trip = cat.TRIPS_BY_ID[dep.trip_id]
    posts = guide_posts(trip, dep, await weather_text(trip, dep.date))
    with keep():
        for post in posts[1:] or posts:  # перший пост — привітання для пасажирів, водію не потрібен
            await _publish(bot, callback.from_user.id, post)
