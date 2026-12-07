"""📣 Пост із кнопкою «Забронювати», що одразу відкриває застосунок (Main Mini App, ?startapp)."""
from __future__ import annotations

from html import escape

from aiogram import Bot, F, Router
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, InlineKeyboardButton as IB, InlineKeyboardMarkup, Message

from .. import keyboards as kb
from ..config import settings
from ..screens import KeepAll, keep

router = Router(name="posts")
router.message.middleware(KeepAll())
router.callback_query.middleware(KeepAll())


class PostSt(StatesGroup):
    wait = State()


def is_admin(uid: int) -> bool:
    return uid in settings.admin_ids


async def book_kb(bot: Bot) -> InlineKeyboardMarkup:
    me = await bot.me()
    return InlineKeyboardMarkup(inline_keyboard=[[IB(text="🚐 Забронювати", url=f"https://t.me/{me.username}?startapp")]])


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
    markup = await book_kb(bot)
    with keep():
        preview = await bot.copy_message(message.chat.id, message.chat.id, message.message_id, reply_markup=markup)
        await message.answer(
            "👆 Так виглядатиме пост.\n\n"
            "• «📢 Опублікувати» — бот сам викладе його в канал.\n"
            "• Або перешліть пост вище в канал/групу (⋯ → Переслати → «Сховати ім'я відправника») — кнопка збережеться.",
            reply_markup=InlineKeyboardMarkup(inline_keyboard=[
                [IB(text="📢 Опублікувати в канал", callback_data=f"pst:pub:{preview.message_id}")],
                [IB(text="✖️ Скасувати", callback_data="pst:no:0")]]))


@router.callback_query(F.data.startswith("pst:"))
async def cb_publish(callback: CallbackQuery, bot: Bot):
    if not is_admin(callback.from_user.id):
        return await callback.answer()
    _, action, mid = callback.data.split(":")
    if action == "no":
        await callback.answer("Скасовано")
        return await callback.message.edit_text("Скасовано.")
    try:
        await bot.copy_message(settings.CHANNEL_CHAT_ID, callback.message.chat.id, int(mid),
                               reply_markup=await book_kb(bot))
        await callback.answer("Опубліковано ✅", show_alert=True)
        await callback.message.edit_text("✅ Пост опубліковано в каналі.")
    except Exception as e:  # noqa: BLE001
        await callback.answer()
        await callback.message.answer(
            f"Не вдалося опублікувати в {escape(settings.CHANNEL_CHAT_ID)}: {escape(str(e))[:200]}\n\n"
            "Найпростіше — перешліть пост вище в канал вручну, кнопка збережеться. "
            "Або додайте бота в канал адміністратором.")
