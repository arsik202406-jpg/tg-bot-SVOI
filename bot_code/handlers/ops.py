"""Адмін: маршрут збору й час посадки, оплата, статистика, модерація відгуків."""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta
from html import escape

from aiogram import Bot, F, Router
from aiogram.filters.callback_data import CallbackData
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, InlineKeyboardButton as IB, InlineKeyboardMarkup, Message
from sqlalchemy import func, select

from .. import catalog as cat
from .. import keyboards as kb
from ..ai import get_setting, set_setting
from ..config import settings
from ..db import (Booking, BotUser, DateRequest, Departure, Review, Session, utcnow)
from ..route import RouteError, Stop, build_plan
from ..screens import KeepAll, keep
from ..services import active_bookings, departure_label, full_address, load_booking, map_query

log = logging.getLogger(__name__)
router = Router(name="ops")
router.message.middleware(KeepAll())
router.callback_query.middleware(KeepAll())


class OpsCb(CallbackData, prefix="o"):
    action: str
    id: int = 0


class OpsState(StatesGroup):
    home = State()
    arrive = State()
    destination = State()
    order = State()
    via = State()


TOLL_MODES = {"auto": "🤖 Платні дороги: авто", "allow": "💶 Платні дороги: так", "avoid": "🚫 Платні дороги: ні"}


def get_prefs(dep: Departure) -> dict:
    try:
        return json.loads(dep.route_prefs or "{}") or {}
    except ValueError:
        return {}


async def save_prefs(dep_id: int, **changes) -> dict:
    async with Session() as s:
        dep = await s.get(Departure, dep_id)
        prefs = get_prefs(dep)
        for k, v in changes.items():
            if v in (None, [], "auto") and k != "tolls" or k == "tolls" and v == "auto":
                prefs.pop(k, None)
            else:
                prefs[k] = v
        dep.route_prefs = json.dumps(prefs, ensure_ascii=False) if prefs else None
        await s.commit()
    return prefs


def _admin(user_id: int) -> bool:
    return user_id in settings.admin_ids


# ---------- Маршрут ----------

def dep_destination(dep: Departure) -> str:
    return dep.destination or cat.TRIPS_BY_ID.get(dep.trip_id, {}).get("destination") or dep.trip_id


def dep_arrive_dt(dep: Departure) -> datetime:
    hh, mm = (dep.arrive_time or settings.ARRIVE_TIME).split(":")
    return datetime(dep.date.year, dep.date.month, dep.date.day, int(hh), int(mm), tzinfo=cat.TZ)


async def home_address() -> str:
    return await get_setting("home_address", settings.HOME_ADDRESS)


REGION_HINT = {"Саарланд": "Saarland, Deutschland", "Трір": "Trier, Deutschland", "Люксембург": "Luxembourg"}


def map_address(address: str, city: str) -> str:
    """Додає до адреси регіон латиницею, якщо клієнт не вказав місто (для точного пошуку на карті)."""
    hint = REGION_HINT.get(city)
    low = address.lower()
    if not hint or any(w in low for w in ("saar", "trier", "luxem", "lëtz", "deutschland", "germany")):
        return address
    return f"{address}, {hint}"


def _hm(dt: datetime) -> str:
    return dt.astimezone(cat.TZ).strftime("%H:%M")


_plans: dict[int, object] = {}  # останній розрахований маршрут для кожного рейсу (до затвердження)


def route_kb(dep_id: int, maps_url: str | None, fix: list[tuple[int, str]] | None = None,
             prefs: dict | None = None) -> InlineKeyboardMarkup:
    prefs = prefs or {}
    rows = [[IB(text=f"✏️ Змінити адресу: {name}"[:60], callback_data=f"ea:{bid}")] for bid, name in (fix or [])]
    if maps_url:
        rows.append([IB(text="✅ Затвердити й надіслати час пасажирам", callback_data=OpsCb(action="approve", id=dep_id).pack())])
        rows.append([IB(text="🗺 Відкрити маршрут у Google Maps", url=maps_url)])
    rows += [
        [IB(text="🕚 Час прибуття", callback_data=OpsCb(action="arrive", id=dep_id).pack()),
         IB(text="📍 Пункт призначення", callback_data=OpsCb(action="dest", id=dep_id).pack())],
        [IB(text="🏠 Моя адреса виїзду", callback_data=OpsCb(action="home", id=dep_id).pack()),
         IB(text="🔄 Перерахувати", callback_data=OpsCb(action="route", id=dep_id).pack())],
        [IB(text="🔀 Свій порядок збору", callback_data=OpsCb(action="order", id=dep_id).pack()),
         IB(text="➕ Їхати через…", callback_data=OpsCb(action="via", id=dep_id).pack())],
        [IB(text=TOLL_MODES[prefs.get("tolls", "auto")], callback_data=OpsCb(action="tolls", id=dep_id).pack())],
        *([[IB(text="♻️ Скинути свій маршрут", callback_data=OpsCb(action="reset", id=dep_id).pack())]] if prefs else []),
        [IB(text="✏️ Адреси пасажирів", callback_data=OpsCb(action="addrs", id=dep_id).pack())],
        [IB(text="⬅️ До рейсу", callback_data=kb.AdmCb(action="dep", id=dep_id).pack())],
    ]
    return InlineKeyboardMarkup(inline_keyboard=rows)


async def render_route(dep_id: int) -> tuple[str, InlineKeyboardMarkup]:
    async with Session() as s:
        dep = await s.get(Departure, dep_id)
        bookings = active_bookings(dep)
        label, dest, arrive = departure_label(dep), dep_destination(dep), dep_arrive_dt(dep)
        prefs = get_prefs(dep)
    no_addr = [b.name for b in bookings if not b.address]
    bookings = [b for b in bookings if b.address]
    home = await home_address()
    head = (f"🗺 <b>Маршрут збору</b>\n{escape(label)}\n\n"
            f"🏠 Виїзд: {escape(home) if home else '<i>не вказано</i>'}\n"
            f"🏁 Куди: {escape(dest)}\n🕚 Бути на місці: <b>{arrive.strftime('%H:%M')}</b>\n")
    if no_addr:
        head += f"❗️ Ще без адреси (не в маршруті): {escape(', '.join(no_addr))}\n"
    if not home:
        return head + "\nСпершу вкажіть адресу, звідки ви виїжджаєте 👇", route_kb(dep_id, None, prefs=prefs)
    stops = [Stop(b.id, b.name, map_address(map_query(b), b.city), b.pax, b.phone) for b in bookings]
    try:
        plan = await build_plan(home, stops, dest, arrive, prefs)
    except RouteError as e:
        bad = getattr(e, "address", None)
        fix = [(st.booking_id, st.name) for st in stops if bad and st.address == bad]
        return head + f"\n❌ {escape(str(e))}", route_kb(dep_id, None, fix, prefs)
    except Exception as e:  # noqa: BLE001
        log.exception("Маршрут")
        return head + f"\n❌ Сервіс карт не відповів ({escape(type(e).__name__)}). Спробуйте ще раз.", route_kb(dep_id, None, prefs=prefs)
    _plans[dep_id] = plan
    lines = [head, f"🚐 <b>{_hm(plan.start_time)}</b> — виїзд із дому"]
    for i, (st, t) in enumerate(zip(plan.stops, plan.pickup_times), 1):
        lines.append(f"{i}. <b>{_hm(t)}</b> — {escape(st.name)} ({st.pax} ос.)\n    {escape(st.address)} · {plan.legs_min[i - 1]} хв їзди")
    drive_h, drive_m = divmod(plan.legs_min[-1], 60)
    lines.append(f"🛣 Далі {drive_h} год {drive_m} хв до місця"
                 + (f", зупинок у дорозі: {plan.breaks} × {settings.BREAK_MINUTES} хв" if plan.breaks else ""))
    lines.append(f"🏁 <b>{_hm(plan.arrive_time)}</b> — на місці (запас {plan.buffer_min} хв)")
    lines.append("\n" + ("Розраховано Google Maps з урахуванням заторів." if plan.provider == "google" else
                         "Розраховано за OpenStreetMap (безкоштовно, без урахування заторів). "
                         "Рано вранці заторів майже немає, тож розрахунок близький до реального."))
    lines += route_choice_lines(plan)
    lines += plan.warnings
    return "\n".join(lines), route_kb(dep_id, plan.maps_url, prefs=prefs)


VARIANT_NAME = {"tolls": "з платними дорогами", "notolls": "без платних доріг", "auto": ""}


def route_choice_lines(plan) -> list[str]:
    """Пояснення вибору: гроші, кілометри, час, і чим відрізняється інший варіант."""
    out = []
    own = []
    if plan.fixed_order:
        own.append("свій порядок збору")
    if plan.via:
        own.append("через " + ", ".join(escape(v) for v in plan.via))
    if own:
        out.append("✍️ Ваш маршрут: " + "; ".join(own))
    if plan.provider != "google":
        return out
    total_min = sum(plan.legs_min)
    out.append(f"\n💶 <b>Варіант: {VARIANT_NAME[plan.variant]}</b>\n"
               f"    {plan.distance_km:.0f} км · у дорозі {total_min // 60} год {total_min % 60} хв\n"
               f"    пальне ≈{plan.fuel_eur:.0f} € · платні дороги: {escape(plan.toll_text)}")
    alt = plan.alternative
    if alt:
        dmin = alt["minutes"] - total_min
        dcost = (alt["fuel_eur"] + alt["toll_eur"]) - (plan.fuel_eur + plan.toll_eur)
        time_s = f"на {abs(dmin)} хв {'довше' if dmin > 0 else 'швидше'}" if dmin else "за той самий час"
        cost_s = f"на {abs(dcost):.0f} € {'дорожче' if dcost > 0 else 'дешевше'}" if abs(dcost) >= 1 else "за ті самі гроші"
        out.append(f"↔️ Інший варіант ({VARIANT_NAME[alt['variant']]}): {time_s}, {cost_s} "
                   f"({alt['km']:.0f} км, платні: {escape(alt['toll_text'])})")
    out.append("<i>Час розраховано на ранок поїздки з прогнозом заторів (із запасом).</i>")
    return out


@router.callback_query(OpsCb.filter(F.action == "addrs"))
async def cb_addresses(callback: CallbackQuery, callback_data: OpsCb):
    """Список пасажирів рейсу з кнопкою зміни адреси для кожного."""
    if not _admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    async with Session() as s:
        dep = await s.get(Departure, callback_data.id)
        bookings = active_bookings(dep)
        label = departure_label(dep)
    lines = [f"✏️ <b>Адреси пасажирів</b>\n{escape(label)}\n"]
    rows = []
    for b in bookings:
        lines.append(f"• <b>{escape(b.name)}</b> — {escape(full_address(b))}")
        rows.append([IB(text=f"✏️ {b.name}"[:60], callback_data=f"ea:{b.id}")])
    if not bookings:
        lines.append("Пасажирів поки немає.")
    rows.append([IB(text="⬅️ До маршруту", callback_data=OpsCb(action="route", id=callback_data.id).pack())])
    await callback.message.answer("\n".join(lines), reply_markup=InlineKeyboardMarkup(inline_keyboard=rows))


@router.callback_query(OpsCb.filter(F.action == "route"))
async def cb_route(callback: CallbackQuery, callback_data: OpsCb):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer("Рахую маршрут…")
    msg = await callback.message.answer("⏳ Рахую найкращий маршрут… (до 30 секунд)")
    text, markup = await render_route(callback_data.id)
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


@router.callback_query(OpsCb.filter(F.action == "tolls"))
async def cb_tolls(callback: CallbackQuery, callback_data: OpsCb):
    """Перемикач: авто (обирає вигідніше) → завжди з платними → завжди без платних."""
    if not _admin(callback.from_user.id):
        return await callback.answer()
    async with Session() as s:
        current = get_prefs(await s.get(Departure, callback_data.id)).get("tolls", "auto")
    nxt = {"auto": "allow", "allow": "avoid", "avoid": "auto"}[current]
    await save_prefs(callback_data.id, tolls=nxt)
    await callback.answer(TOLL_MODES[nxt])
    msg = await callback.message.answer("⏳ Перераховую маршрут…")
    text, markup = await render_route(callback_data.id)
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


@router.callback_query(OpsCb.filter(F.action == "reset"))
async def cb_reset(callback: CallbackQuery, callback_data: OpsCb):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    async with Session() as s:
        dep = await s.get(Departure, callback_data.id)
        dep.route_prefs = None
        await s.commit()
    await callback.answer("Повернув автоматичний маршрут")
    msg = await callback.message.answer("⏳ Рахую автоматичний маршрут…")
    text, markup = await render_route(callback_data.id)
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


def _order_stops(dep_id: int, bookings: list[Booking]) -> list[Booking]:
    """Пасажири в порядку останнього розрахованого маршруту (так адміну звичніше нумерувати)."""
    plan = _plans.get(dep_id)
    if plan:
        pos = {st.booking_id: i for i, st in enumerate(plan.stops)}
        return sorted(bookings, key=lambda b: pos.get(b.id, 999))
    return sorted(bookings, key=lambda b: (b.pickup_order or 999, b.id))


@router.callback_query(OpsCb.filter(F.action == "order"))
async def cb_order(callback: CallbackQuery, callback_data: OpsCb, state: FSMContext):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    async with Session() as s:
        bookings = _order_stops(callback_data.id, active_bookings(await s.get(Departure, callback_data.id)))
    if len(bookings) < 2:
        return await callback.message.answer("Для зміни порядку потрібно щонайменше 2 посадки.")
    await state.set_state(OpsState.order)
    await state.update_data(dep_id=callback_data.id, ids=[b.id for b in bookings])
    lines = ["🔀 <b>Свій порядок збору</b>\nЗараз так:"]
    lines += [f"{i}. {escape(b.name)} — {escape(full_address(b))}" for i, b in enumerate(bookings, 1)]
    lines.append("\nНапишіть номери в тому порядку, як хочете забирати, через пробіл.\n"
                 f"Наприклад: <code>{' '.join(str(i) for i in reversed(range(1, len(bookings) + 1)))}</code>\n"
                 "Можна лише перших: <code>3 1</code> — решту бот додасть як зараз.\n/cancel — скасувати")
    await callback.message.answer("\n".join(lines))


@router.message(OpsState.order, F.text, ~F.text.startswith("/"))
async def msg_order(message: Message, state: FSMContext):
    if not _admin(message.from_user.id):
        return
    data = await state.get_data()
    ids = data["ids"]
    try:
        nums = [int(x) for x in message.text.replace(",", " ").replace("-", " ").split()]
    except ValueError:
        return await message.answer("Лише номери через пробіл, наприклад: <code>2 1 3</code>")
    if not nums or len(set(nums)) != len(nums) or any(n < 1 or n > len(ids) for n in nums):
        return await message.answer(f"Номери від 1 до {len(ids)}, без повторів. Спробуйте ще раз.")
    order = [ids[n - 1] for n in nums] + [i for k, i in enumerate(ids, 1) if k not in nums]
    await state.clear()
    await save_prefs(data["dep_id"], order=order)
    msg = await message.answer("✅ Порядок збережено. Рахую час під ваш порядок…")
    text, markup = await render_route(data["dep_id"])
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


@router.callback_query(OpsCb.filter(F.action == "via"))
async def cb_via(callback: CallbackQuery, callback_data: OpsCb, state: FSMContext):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    async with Session() as s:
        current = get_prefs(await s.get(Departure, callback_data.id)).get("via") or []
    await state.set_state(OpsState.via)
    await state.update_data(dep_id=callback_data.id)
    await callback.message.answer(
        "➕ <b>Їхати через…</b>\nПісля збору пасажирів поїдемо через ці місця (як ви хочете, а не як радить карта).\n"
        "Напишіть одне або кілька через <code>;</code>, наприклад:\n<code>Metz; Reims</code>\n"
        "або дорогу/місто: <code>A4 Strasbourg</code>\n\n"
        f"Зараз: {escape('; '.join(current)) if current else '—'}\n"
        "<code>-</code> — прибрати точки «через» · /cancel — скасувати")


@router.message(OpsState.via, F.text, ~F.text.startswith("/"))
async def msg_via(message: Message, state: FSMContext):
    if not _admin(message.from_user.id):
        return
    data = await state.get_data()
    await state.clear()
    raw = message.text.strip()
    via = [] if raw in ("-", "—", "0") else [p.strip()[:120] for p in raw.replace("\n", ";").split(";") if p.strip()][:5]
    await save_prefs(data["dep_id"], via=via)
    msg = await message.answer("✅ Збережено. Рахую маршрут…" if via else "✅ Точки «через» прибрано. Рахую маршрут…")
    text, markup = await render_route(data["dep_id"])
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


@router.callback_query(OpsCb.filter(F.action == "approve"))
async def cb_approve(callback: CallbackQuery, callback_data: OpsCb, bot: Bot):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    plan = _plans.get(callback_data.id)
    if not plan:
        return await callback.answer("Маршрут застарів — натисніть «Перерахувати»", show_alert=True)
    sent = 0
    async with Session() as s:
        dep = await s.get(Departure, callback_data.id)
        by_id = {b.id: b for b in active_bookings(dep)}
        if set(by_id) != {st.booking_id for st in plan.stops}:
            return await callback.answer("Склад пасажирів змінився — натисніть «Перерахувати»", show_alert=True)
        for order, (st, t) in enumerate(zip(plan.stops, plan.pickup_times), 1):
            b = by_id[st.booking_id]
            b.pickup_time, b.pickup_order = _hm(t), order
        dep.start_time = _hm(plan.start_time)
        dep.route_summary = plan.maps_url
        await s.commit()
        trip = cat.TRIPS_BY_ID.get(dep.trip_id, {})
        for b in by_id.values():
            if not b.user_id:
                continue
            try:
                with keep():
                    await bot.send_message(
                        b.user_id,
                        f"🚐 <b>Час посадки на поїздку {trip.get('flag', '')} {escape(trip.get('short_title', ''))}</b>\n"
                        f"📅 {cat.fmt_departure(dep.date, trip.get('days', 1))}\n"
                        f"🕐 Заберемо вас о <b>{b.pickup_time}</b>\n📍 {escape(full_address(b))}\n\n"
                        "Будь ласка, будьте готові за 5 хвилин. Якщо щось зміниться — напишемо тут.")
                sent += 1
            except Exception as e:  # noqa: BLE001
                log.warning("Час посадки клієнту: %s", e)
    no_tg = [b for b in by_id.values() if not b.user_id]
    await callback.answer("Затверджено ✅")
    text = f"✅ Маршрут затверджено. Час надіслано {sent} пасажирам."
    if no_tg:
        text += "\nБез Telegram (зателефонуйте): " + ", ".join(
            f"{escape(b.name)} {b.pickup_time} <code>{escape(b.phone)}</code>" for b in no_tg)
    await callback.message.answer(text)
    from ..jobs import replan
    from .drivers import send_sheet
    if await send_sheet(bot, callback_data.id, intro="✅ <b>Маршрут затверджено</b>"):
        await callback.message.answer("🧑‍✈️ Маршрутний лист надіслано водієві.")
    await replan(bot, callback_data.id)  # пам'ятки в день поїздки — під новий час посадки


@router.callback_query(OpsCb.filter(F.action.in_({"home", "arrive", "dest"})))
async def cb_route_settings(callback: CallbackQuery, callback_data: OpsCb, state: FSMContext):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    await state.update_data(dep_id=callback_data.id)
    if callback_data.action == "home":
        await state.set_state(OpsState.home)
        current = await home_address()
        return await callback.message.answer(
            f"🏠 Напишіть адресу, звідки ви виїжджаєте (вулиця, будинок, місто).\nЗараз: {escape(current) or '—'}\n/cancel — скасувати")
    if callback_data.action == "arrive":
        await state.set_state(OpsState.arrive)
        return await callback.message.answer("🕚 На котру треба бути на місці? Напишіть, наприклад: <code>11:00</code>")
    await state.set_state(OpsState.destination)
    await callback.message.answer("📍 Напишіть адресу або назву місця прибуття (наприклад: <i>Château de Versailles</i>)")


@router.message(OpsState.home, F.text, ~F.text.startswith("/"))
async def msg_home(message: Message, state: FSMContext):
    if not _admin(message.from_user.id):
        return
    data = await state.get_data()
    await state.clear()
    await set_setting("home_address", message.text.strip()[:250])
    msg = await message.answer("✅ Адресу збережено. Рахую маршрут…")
    text, markup = await render_route(data["dep_id"])
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


@router.message(OpsState.arrive, F.text, ~F.text.startswith("/"))
async def msg_arrive(message: Message, state: FSMContext):
    if not _admin(message.from_user.id):
        return
    raw = message.text.strip().replace(".", ":").replace(" ", "")
    try:
        hh, mm = raw.split(":") if ":" in raw else (raw, "00")
        value = f"{int(hh):02d}:{int(mm):02d}"
        datetime.strptime(value, "%H:%M")
    except ValueError:
        return await message.answer("Формат: <code>11:00</code>")
    data = await state.get_data()
    await state.clear()
    async with Session() as s:
        dep = await s.get(Departure, data["dep_id"])
        dep.arrive_time = value
        await s.commit()
    msg = await message.answer(f"✅ Прибуття о {value}. Рахую маршрут…")
    text, markup = await render_route(data["dep_id"])
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


@router.message(OpsState.destination, F.text, ~F.text.startswith("/"))
async def msg_destination(message: Message, state: FSMContext):
    if not _admin(message.from_user.id):
        return
    data = await state.get_data()
    await state.clear()
    async with Session() as s:
        dep = await s.get(Departure, data["dep_id"])
        dep.destination = message.text.strip()[:250]
        await s.commit()
    msg = await message.answer("✅ Збережено. Рахую маршрут…")
    text, markup = await render_route(data["dep_id"])
    await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)


# ---------- Оплата ----------

@router.callback_query(OpsCb.filter(F.action == "paid"))
async def cb_paid(callback: CallbackQuery, callback_data: OpsCb):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    from ..services import booking_admin_text
    async with Session() as s:
        b = await load_booking(s, callback_data.id)
        b.paid = 0 if b.paid else 1
        await s.commit()
        await callback.answer("💶 Оплачено" if b.paid else "Позначку оплати знято")
        await callback.message.edit_text(booking_admin_text(b, "📋 Бронь"), reply_markup=kb.admin_booking_kb(b))


# ---------- Статистика ----------

@router.callback_query(kb.AdmCb.filter(F.action == "stats"))
async def cb_stats(callback: CallbackQuery):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    now = utcnow()
    d7, d30 = now - timedelta(days=7), now - timedelta(days=30)
    async with Session() as s:
        users = await s.scalar(select(func.count(BotUser.user_id))) or 0
        users7 = await s.scalar(select(func.count(BotUser.user_id)).where(BotUser.first_seen >= d7)) or 0
        users30 = await s.scalar(select(func.count(BotUser.user_id)).where(BotUser.first_seen >= d30)) or 0
        referred = await s.scalar(select(func.count(BotUser.user_id)).where(BotUser.referred_by.is_not(None))) or 0
        bookers = await s.scalar(select(func.count(func.distinct(Booking.user_id))).where(Booking.status != "cancelled")) or 0
        rows = (await s.execute(select(Booking.status, func.count(Booking.id), func.coalesce(func.sum(Booking.pax), 0))
                                .group_by(Booking.status))).all()
        by_status = {st: (n, pax) for st, n, pax in rows}
        last30 = await s.scalar(select(func.count(Booking.id)).where(Booking.created_at >= d30)) or 0
        future_money = await s.scalar(select(func.coalesce(func.sum(Booking.price_total), 0)).join(Departure)
                                      .where(Booking.status != "cancelled", Departure.date >= cat.today())) or 0
        past_money = await s.scalar(select(func.coalesce(func.sum(Booking.price_total), 0)).join(Departure)
                                    .where(Booking.status != "cancelled", Departure.date < cat.today(),
                                           Departure.date >= cat.today() - timedelta(days=30))) or 0
        top = (await s.execute(select(Departure.trip_id, func.coalesce(func.sum(Booking.pax), 0)).join(Booking)
                               .where(Booking.status != "cancelled").group_by(Departure.trip_id)
                               .order_by(func.sum(Booking.pax).desc()).limit(5))).all()
        wishes = (await s.execute(select(DateRequest.trip_id, func.count(DateRequest.id))
                                  .where(DateRequest.created_at >= d30).group_by(DateRequest.trip_id)
                                  .order_by(func.count(DateRequest.id).desc()).limit(5))).all()
        rating = (await s.execute(select(func.avg(Review.rating), func.count(Review.id)))).one()
    conv = f"{bookers / users * 100:.0f} %" if users else "—"

    def tname(tid: str) -> str:
        t = cat.TRIPS_BY_ID.get(tid, {})
        return f"{t.get('flag', '')} {t.get('short_title', tid)}"

    text = [
        "📊 <b>Статистика</b> (бачите тільки ви)\n",
        f"👥 Людей у боті: <b>{users}</b> (+{users7} за 7 днів, +{users30} за 30)",
        f"🎁 Прийшли за запрошенням друзів: {referred}",
        f"🎯 Забронювали хоч раз: {bookers} · конверсія {conv}\n",
        f"📝 Заявок за 30 днів: {last30}",
        f"🟢 Підтверджено: {by_status.get('confirmed', (0, 0))[0]} ({by_status.get('confirmed', (0, 0))[1]} ос.)",
        f"🟡 Чекають: {by_status.get('new', (0, 0))[0]} · ⚪️ Скасовано: {by_status.get('cancelled', (0, 0))[0]}\n",
        f"💶 Очікується з майбутніх поїздок (усі активні заявки): <b>{future_money} €</b>",
        f"💶 Поїздки за останні 30 днів: {past_money} €",
    ]
    if rating[1]:
        text.append(f"⭐ Середня оцінка: {float(rating[0]):.1f} (відгуків: {rating[1]})")
    if top:
        text.append("\n<b>Найпопулярніші:</b>\n" + "\n".join(f"• {tname(t)} — {n} ос." for t, n in top))
    if wishes:
        text.append("\n<b>Просять дати (30 днів):</b>\n" + "\n".join(f"• {tname(t)} — {n}" for t, n in wishes))
    markup = InlineKeyboardMarkup(inline_keyboard=[[IB(text="⬅️ Адмін-меню", callback_data=kb.AdmCb(action="menu").pack())]])
    await callback.message.edit_text("\n".join(text), reply_markup=markup)


# ---------- Модерація відгуків ----------

def review_admin_kb(review_id: int, status: str) -> InlineKeyboardMarkup:
    rows = []
    if status != "approved":
        rows.append([IB(text="✅ Показувати клієнтам", callback_data=OpsCb(action="rv_ok", id=review_id).pack())])
    else:
        rows.append([IB(text="📢 Опублікувати в канал", callback_data=OpsCb(action="rv_post", id=review_id).pack())])
    if status != "hidden":
        rows.append([IB(text="🙈 Приховати", callback_data=OpsCb(action="rv_hide", id=review_id).pack())])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def review_text(r: Review) -> str:
    t = cat.TRIPS_BY_ID.get(r.trip_id, {})
    status = {"pending": "🕐 на перевірці", "approved": "✅ показується", "hidden": "🙈 приховано"}[r.status]
    return (f"⭐ <b>Відгук</b> · {status}\n{t.get('flag', '')} {escape(t.get('short_title', r.trip_id))}\n"
            f"{'⭐' * r.rating}{'☆' * (5 - r.rating)} — {escape(r.name)}\n"
            + (f"\n«{escape(r.text)}»" if r.text else "\n(без тексту)"))


@router.callback_query(OpsCb.filter(F.action.in_({"rv_ok", "rv_hide"})))
async def cb_review_mod(callback: CallbackQuery, callback_data: OpsCb):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    async with Session() as s:
        r = await s.get(Review, callback_data.id)
        r.status = "approved" if callback_data.action == "rv_ok" else "hidden"
        await s.commit()
        await callback.answer("Готово")
        await callback.message.edit_text(review_text(r), reply_markup=review_admin_kb(r.id, r.status))


@router.callback_query(OpsCb.filter(F.action == "rv_post"))
async def cb_review_post(callback: CallbackQuery, callback_data: OpsCb, bot: Bot):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    from ..db import KnownChat
    async with Session() as s:
        r = await s.get(Review, callback_data.id)
        channels = list(await s.scalars(select(KnownChat).where(KnownChat.type == "channel")))
    if not channels:
        return await callback.answer("Канал не знайдено: перешліть боту будь-який пост із каналу", show_alert=True)
    t = cat.TRIPS_BY_ID.get(r.trip_id, {})
    me = await bot.me()
    post = (f"💬 <b>Відгук про поїздку {t.get('flag', '')} {escape(t.get('short_title', ''))}</b>\n\n"
            f"{'⭐' * r.rating}\n" + (f"«{escape(r.text)}»\n" if r.text else "") + f"— {escape(r.name.split()[0])}")
    markup = InlineKeyboardMarkup(inline_keyboard=[[IB(text="🗺 Поїздки та дати", url=f"https://t.me/{me.username}?start=trips")]])
    try:
        await bot.send_message(channels[0].chat_id, post, reply_markup=markup)
        await callback.answer("Опубліковано ✅", show_alert=True)
    except Exception as e:  # noqa: BLE001
        await callback.answer(f"Не вдалося: {e}", show_alert=True)


@router.callback_query(kb.AdmCb.filter(F.action == "reviews"))
async def cb_reviews_admin(callback: CallbackQuery):
    if not _admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    async with Session() as s:
        pending = list(await s.scalars(select(Review).where(Review.status == "pending").order_by(Review.id)))
        avg, count = (await s.execute(select(func.avg(Review.rating), func.count(Review.id))
                                      .where(Review.status == "approved"))).one()
    head = (f"⭐ <b>Відгуки</b>\nПоказується клієнтам: {count}" + (f" · середня {float(avg):.1f}" if count else "")
            + f"\nЧекають перевірки: {len(pending)}\n\nБот сам просить оцінку наступного дня після кожної поїздки.")
    await callback.message.answer(head)
    for r in pending[:10]:
        await callback.message.answer(review_text(r), reply_markup=review_admin_kb(r.id, r.status))
