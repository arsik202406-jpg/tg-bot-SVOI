"""📣 Пост із кнопкою «Забронювати», що одразу відкриває застосунок (Main Mini App, ?startapp)."""
from __future__ import annotations

import re
from html import escape

from aiogram import Bot, F, Router
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, InlineKeyboardButton as IB, InlineKeyboardMarkup, Message

from sqlalchemy import select

from .. import keyboards as kb
from ..ai import get_setting, set_setting
from ..config import settings
from ..db import KnownChat, Session
from ..screens import KeepAll, keep

router = Router(name="posts")
router.message.middleware(KeepAll())
router.callback_query.middleware(KeepAll())


class PostSt(StatesGroup):
    wait = State()


def is_admin(uid: int) -> bool:
    return uid in settings.admin_ids


GROUP_LINK_RE = re.compile(r"(?:https?://)?t\.me/(?:\+|joinchat/)[\w-]+", re.I)


async def group_link(bot: Bot) -> str:
    """Посилання на групу: збережене, або бот сам бере його з групи, де він адміністратор."""
    link = await get_setting("group_link", "")
    if link:
        return link
    async with Session() as s:
        groups = list(await s.scalars(select(KnownChat).where(
            KnownChat.type.in_(("group", "supergroup")), KnownChat.is_admin == 1)))
    for g in groups:
        try:
            link = await bot.export_chat_invite_link(g.chat_id)
            await set_setting("group_link", link)
            return link
        except Exception:  # noqa: BLE001 — немає права запрошувати
            continue
    return ""


async def book_kb(bot: Bot) -> InlineKeyboardMarkup:
    me = await bot.me()
    row = [IB(text="🚐 Забронювати", url=f"https://t.me/{me.username}?startapp")]
    link = await group_link(bot)
    if link:
        row.append(IB(text="💬 Наша група", url=link if link.startswith("http") else f"https://{link}"))
    return InlineKeyboardMarkup(inline_keyboard=[row])


async def targets() -> list[KnownChat]:
    """Канали й групи, де бот — адміністратор (туди можна публікувати)."""
    async with Session() as s:
        return list(await s.scalars(select(KnownChat).where(KnownChat.is_admin == 1)
                                    .order_by(KnownChat.type.desc(), KnownChat.title)))


@router.message(F.text.startswith("/grouplink"))
async def cmd_group_link(message: Message):
    """/grouplink https://t.me/+xxxx — задати посилання для кнопки «Наша група» (/grouplink off — прибрати)."""
    if not is_admin(message.from_user.id):
        return
    arg = message.text.partition(" ")[2].strip()
    if arg.lower() in ("off", "0", "ні", "-"):
        await set_setting("group_link", "")
        return await message.answer("Кнопку «💬 Наша група» прибрано з постів.")
    m = GROUP_LINK_RE.search(arg) or re.search(r"(?:https?://)?t\.me/[\w+/-]+", arg)
    if not m:
        link = await get_setting("group_link", "")
        return await message.answer(
            f"Зараз кнопка «💬 Наша група» веде сюди: {escape(link) or '— не задано'}\n\n"
            "Щоб змінити: <code>/grouplink https://t.me/+…</code>\nЩоб прибрати: <code>/grouplink off</code>")
    await set_setting("group_link", m.group(0))
    await message.answer(f"✅ Кнопка «💬 Наша група» тепер веде на {escape(m.group(0))}")


@router.message(F.text.in_({"/backup", "/export"}))
async def cmd_backup(message: Message, bot: Bot):
    """Термінова вигрузка всіх майбутніх бронювань у файл (на випадок, якщо щось зламається)."""
    if not is_admin(message.from_user.id):
        return
    from aiogram.types import BufferedInputFile
    from ..admin_api import export_csv
    data, name, n = await export_csv("upcoming")
    with keep():
        await message.answer_document(BufferedInputFile(data, filename=name),
                                      caption=f"📥 Усі майбутні бронювання: {n}. Відкривається в Excel.\n/backup — у будь-який момент.")


@router.callback_query(kb.AdmCb.filter(F.action == "post"))
async def cb_post(callback: CallbackQuery, state: FSMContext):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    await callback.answer()
    await state.set_state(PostSt.wait)
    await callback.message.answer(
        "📣 <b>Пост із кнопкою «Забронювати»</b>\n\n"
        "Надішліть сюди готовий пост: текст або фото/відео з підписом (жирний, емодзі — усе збережеться).\n"
        "Я покажу його з кнопкою 🚐 Забронювати — вона одразу відкриває застосунок.\n\n"
        "/cancel — скасувати\n\n"
        f"<i>Адреса застосунку для BotFather (Configure Mini App):</i>\n<code>{escape(settings.webapp_url)}</code>")


@router.message(PostSt.wait, ~F.text.startswith("/"))
async def got_post(message: Message, state: FSMContext, bot: Bot):
    if not is_admin(message.from_user.id):
        return
    await state.clear()
    # посилання на групу в тексті поста — запам'ятовуємо для кнопки «Наша група»
    m = GROUP_LINK_RE.search((message.text or message.caption or ""))
    if m:
        await set_setting("group_link", m.group(0))
    markup = await book_kb(bot)
    chats = await targets()
    with keep():
        preview = await bot.copy_message(message.chat.id, message.chat.id, message.message_id, reply_markup=markup)
        mid = preview.message_id
        rows = [[IB(text=f"📢 {'Канал' if c.type == 'channel' else 'Група'} «{c.title[:28]}»",
                    callback_data=f"pst:pub:{mid}:{c.chat_id}")] for c in chats[:6]]
        if not chats and settings.CHANNEL_CHAT_ID:
            rows = [[IB(text="📢 Опублікувати в канал", callback_data=f"pst:pub:{mid}:0")]]
        hint = ("Оберіть, куди опублікувати 👇" if chats else
                "⚠️ Бот ще не адміністратор у жодному каналі. Додайте його в канал адміністратором "
                "з правом «Публікація повідомлень» — і канал з'явиться тут сам.")
        await message.answer(
            "👆 Так виглядатиме пост.\n\n" + hint + "\n\n"
            "Або перешліть пост вище вручну (⋯ → Переслати → «Сховати ім'я відправника») — кнопки збережуться."
            + ("" if len(markup.inline_keyboard[0]) > 1 else
               "\n\n💬 Щоб додати кнопку «Наша група», вставте в пост посилання на групу (t.me/+…) або надішліть /grouplink посилання."),
            reply_markup=InlineKeyboardMarkup(inline_keyboard=rows + [[IB(text="✖️ Скасувати", callback_data="pst:no:0:0")]]))


@router.callback_query(F.data.startswith("pst:"))
async def cb_publish(callback: CallbackQuery, bot: Bot):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    parts = callback.data.split(":")
    action, mid = parts[1], parts[2]
    chat_id = int(parts[3]) if len(parts) > 3 and parts[3] not in ("", "0") else settings.CHANNEL_CHAT_ID
    if action == "no":
        await callback.answer("Скасовано")
        return await callback.message.edit_text("Скасовано.")
    try:
        await bot.copy_message(chat_id, callback.message.chat.id, int(mid), reply_markup=await book_kb(bot))
        await callback.answer("Опубліковано ✅", show_alert=True)
        await callback.message.edit_text("✅ Пост опубліковано.")
    except Exception as e:  # noqa: BLE001
        await callback.answer()
        await callback.message.answer(
            f"Не вдалося опублікувати: {escape(str(e))[:200]}\n\n"
            "Перевірте, що бот — адміністратор із правом «Публікація повідомлень». "
            "Або перешліть пост вище вручну — кнопки збережуться.")
