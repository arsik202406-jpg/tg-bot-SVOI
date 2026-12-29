"""Разове додавання дат на січень–лютий 2027 (на прохання власника). Без сповіщень; видалене адміном не повертається."""
from datetime import date

from sqlalchemy import select

from . import catalog as cat
from .db import Booking, Departure, Session, job_done
from .services import add_departures

DATES = [
    ("montreux_lavey", date(2027, 1, 2)), ("alsace_strasbourg", date(2027, 1, 3)),
    ("paris", date(2027, 1, 9)), ("heidelberg_baden", date(2027, 1, 10)),
    ("neuschwanstein", date(2027, 1, 16)), ("brussels", date(2027, 1, 17)),
    ("swiss_rhine_zurich", date(2027, 1, 23)), ("amsterdam", date(2027, 1, 24)),
    ("bruges", date(2027, 1, 30)), ("stuttgart_tour", date(2027, 2, 7)),
    ("como_milan", date(2027, 2, 6)), ("montreux_lavey", date(2027, 2, 13)),
]


async def seed_dates() -> None:
    async with Session() as s:
        if await job_done(s, "seed:stuttgart-fix"):
            # 31.01 музей Porsche зачинений на ремонт — переносимо на 07.02, якщо ніхто ще не записався
            dep = await s.scalar(select(Departure).where(Departure.trip_id == "stuttgart_tour",
                                                         Departure.date == date(2027, 1, 31)))
            if dep and not await s.scalar(select(Booking.id).where(Booking.departure_id == dep.id).limit(1)):
                dep.status = "cancelled"
                await s.commit()
                await add_departures(s, "stuttgart_tour", [date(2027, 2, 7)])
        if not await job_done(s, "seed:dates-2027-01"):
            return
        for trip_id, d in DATES:
            if trip_id in cat.TRIPS_BY_ID and d >= cat.today():
                await add_departures(s, trip_id, [d])
