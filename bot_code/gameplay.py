"""Ігри застосунку: питання, загадка дня, загальний рейтинг сезону (місяць) і призи переможцям."""
from __future__ import annotations

import json
import random
import secrets
from datetime import date, datetime, timedelta
from pathlib import Path

from sqlalchemy import select

from . import catalog as cat
from .db import DailyAnswer, GameScore, PromoCode

GAMES = json.loads((Path(__file__).resolve().parent / "data" / "games.json").read_text(encoding="utf-8"))
QUIZ_GAMES = ("city", "xmas", "facts", "food")
GAME_ANSWERS = {g: {q["id"]: q["answer"] for q in GAMES[g]} for g in QUIZ_GAMES}
ROUND = int(GAMES.get("round", 10))
PRIZE_MIN = int(GAMES.get("prize_min", 8))
PRIZE_PERCENT = int(GAMES.get("prize_percent", 5))
SEASON_PRIZES = [15, 10, 7]          # 🥇 🥈 🥉 — знижка в % для призерів місяця
MONTHS = ["січень", "лютий", "березень", "квітень", "травень", "червень", "липень", "серпень", "вересень",
          "жовтень", "листопад", "грудень"]
_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

# Порядок загадок перемішано один раз і назавжди — кожен день наступна
_DAILY = list(GAMES["daily"])
random.Random(2026).shuffle(_DAILY)
_DAILY_START = date(2026, 12, 1)
_PLACES = sorted({c["answer"] for c in GAMES["city"]} | {d["answer"] for d in _DAILY})


def player_name(user: dict) -> str:
    first = (user.get("first_name") or "").strip()[:20]
    last = (user.get("last_name") or "").strip()
    return (f"{first} {last[0]}." if last else first) or "Гравець"


def season_bounds(d: date) -> tuple[datetime, datetime]:
    start = datetime(d.year, d.month, 1, tzinfo=cat.TZ)
    end = datetime(d.year + (d.month == 12), d.month % 12 + 1, 1, tzinfo=cat.TZ)
    return start, end


def season_label(d: date) -> str:
    return f"{MONTHS[d.month - 1]} {d.year}"


# ---------- загадка дня ----------
def daily_for(d: date) -> dict:
    q = _DAILY[(d - _DAILY_START).days % len(_DAILY)]
    rnd = random.Random(f"{d.isoformat()}-{q['id']}")
    others = rnd.sample([p for p in _PLACES if p != q["answer"]], 3)
    options = others + [q["answer"]]
    rnd.shuffle(options)
    return {**q, "options": options}


async def streak(s, user_id: int, today: date) -> int:
    days = set(await s.scalars(select(DailyAnswer.day).where(
        DailyAnswer.user_id == user_id, DailyAnswer.day >= today - timedelta(days=400))))
    d = today if today in days else today - timedelta(days=1)
    n = 0
    while d in days:
        n += 1
        d -= timedelta(days=1)
    return n


# ---------- рейтинг сезону ----------
async def season_table(s, d: date) -> list[dict]:
    """Бали за місяць: найкращий результат у кожній грі + 1 бал за кожну правильну загадку дня."""
    start, end = season_bounds(d)
    pts: dict[int, dict] = {}
    rows = await s.scalars(select(GameScore).where(GameScore.created_at >= start, GameScore.created_at < end)
                           .order_by(GameScore.created_at))
    best: dict[tuple[int, str], GameScore] = {}
    for r in rows:
        k = (r.user_id, r.game)
        if k not in best or r.score > best[k].score:
            best[k] = r
    for (uid, _), r in best.items():
        p = pts.setdefault(uid, {"user_id": uid, "name": r.name, "score": 0, "at": r.created_at})
        p["score"] += r.score
        p["at"] = max(p["at"], r.created_at)
        p["name"] = r.name
    daily = await s.scalars(select(DailyAnswer).where(
        DailyAnswer.day >= start.date(), DailyAnswer.day < end.date(), DailyAnswer.correct.is_(True)))
    for a in daily:
        p = pts.setdefault(a.user_id, {"user_id": a.user_id, "name": a.name, "score": 0, "at": a.created_at})
        p["score"] += 1
        p["at"] = max(p["at"], a.created_at)
    # більше балів — вище; при рівності вище той, хто набрав їх раніше
    return sorted((p for p in pts.values() if p["score"] > 0), key=lambda p: (-p["score"], p["at"]))


async def board(s, user_id: int | None, d: date | None = None) -> dict:
    d = d or cat.today()
    table = await season_table(s, d)
    _, end = season_bounds(d)
    top = [{"name": p["name"], "score": p["score"], "me": p["user_id"] == user_id} for p in table[:10]]
    me = next(({"rank": i + 1, "score": p["score"]} for i, p in enumerate(table) if p["user_id"] == user_id), None)
    return {"top": top, "me": me, "players": len(table), "season": season_label(d),
            "days_left": (end.date() - d).days, "prizes": SEASON_PRIZES}


# ---------- промокоди ----------
async def new_code(s, prefix: str) -> str:
    while True:
        code = prefix + "".join(secrets.choice(_CODE_CHARS) for _ in range(5))
        if not (await s.execute(select(PromoCode).where(PromoCode.code == code))).scalars().first():
            return code


async def game_prize(s, user_id: int) -> str:
    """−5 % за 8+ у будь-якій грі: один код на людину, діє 90 днів."""
    note = f"game:{user_id}"
    old = (await s.execute(select(PromoCode).where(PromoCode.note == note))).scalars().first()
    if old:
        return old.code
    code = await new_code(s, "GRA")
    s.add(PromoCode(code=code, percent=PRIZE_PERCENT, scope="all", once_per_user=1, max_uses=1,
                    valid_until=cat.today() + timedelta(days=90), note=note))
    return code


async def award_season(s, d: date) -> list[dict]:
    """Нагородити топ-3 сезону, що містить дату d. Повертає переможців із кодами."""
    table = await season_table(s, d)
    key = f"{d.year}-{d.month:02d}"
    winners = []
    for place, (p, percent) in enumerate(zip(table[:3], SEASON_PRIZES), start=1):
        code = await new_code(s, f"TOP{place}")
        s.add(PromoCode(code=code, percent=percent, scope="all", once_per_user=1, max_uses=1,
                        valid_until=cat.today() + timedelta(days=60), note=f"season:{key}:{place}:{p['user_id']}"))
        winners.append({**p, "place": place, "percent": percent, "code": code})
    await s.commit()
    return winners
