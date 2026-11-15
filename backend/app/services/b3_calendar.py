"""B3 pregão calendar: which weekdays have a session.

Rules, checked against every weekday without a close in the quotes table
from 2022 on (tests/test_b3_calendar.py holds that list):

- national holidays: 01/01, 21/04, 01/05, 07/09, 12/10, 02/11, 15/11, 25/12,
  and 20/11 from 2024 (national since Law 14.759/2023);
- movable: Carnaval Monday and Tuesday, Good Friday, Corpus Christi;
- B3's own: 24/12 and 31/12, and when 31/12 falls on a weekend the last
  weekday of the year instead (30/12/2022, 29/12/2023).

São Paulo's city and state holidays (25/01, 09/07) closed the exchange until
2021 and no longer do — the data shows sessions on both from 2022. Earlier
years are out of scope: the calendar only drives the COTAHIST job, which
starts in 2026.
"""

from datetime import date, timedelta
from functools import lru_cache


def _easter(year: int) -> date:
    # Anonymous Gregorian algorithm (Meeus/Jones/Butcher).
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


@lru_cache(maxsize=None)
def holidays(year: int) -> frozenset[date]:
    easter = _easter(year)
    days = {
        date(year, 1, 1),
        date(year, 4, 21),
        date(year, 5, 1),
        date(year, 9, 7),
        date(year, 10, 12),
        date(year, 11, 2),
        date(year, 11, 15),
        date(year, 12, 24),
        date(year, 12, 25),
        easter - timedelta(days=48),  # Carnaval Monday
        easter - timedelta(days=47),  # Carnaval Tuesday
        easter - timedelta(days=2),  # Good Friday
        easter + timedelta(days=60),  # Corpus Christi
    }
    if year >= 2024:
        days.add(date(year, 11, 20))
    year_end = date(year, 12, 31)
    while year_end.weekday() >= 5:
        year_end -= timedelta(days=1)
    days.add(year_end)
    return frozenset(days)


def is_session(day: date) -> bool:
    return day.weekday() < 5 and day not in holidays(day.year)


def previous_session(day: date) -> date:
    """Last session strictly before `day`."""
    day -= timedelta(days=1)
    while not is_session(day):
        day -= timedelta(days=1)
    return day


def sessions_between(after: date, upto: date) -> list[date]:
    """Sessions in (after, upto], ascending."""
    out = []
    day = after + timedelta(days=1)
    while day <= upto:
        if is_session(day):
            out.append(day)
        day += timedelta(days=1)
    return out
