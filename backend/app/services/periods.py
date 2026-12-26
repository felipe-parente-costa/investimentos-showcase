"""One vocabulary of time windows for every screen.

Each analysis used to accept its own subset (returns had no 2A, CAPM no
3M or YTD, correlation neither), so a page with two charts needed two
selectors. All of them now read the same codes, or an ISO date meaning
"from this day on". Every window ends on the last day of the data.
"""

from datetime import date, timedelta

PERIODS = ("1M", "3M", "6M", "YTD", "1A", "2A", "MAX")
PERIOD_DAYS = {"1M": 30, "3M": 91, "6M": 182, "1A": 365, "2A": 730}
PERIOD_LABEL = {
    "1M": "1 mês",
    "3M": "3 meses",
    "6M": "6 meses",
    "YTD": "no ano",
    "1A": "1 ano",
    "2A": "2 anos",
    "MAX": "desde o início",
}
BEGINNING = date(2000, 1, 1)


def _custom_start(period: str) -> date | None:
    try:
        return date.fromisoformat(period)
    except ValueError:
        return None


def normalize_period(raw: str, default: str) -> str:
    """The code in upper case or the ISO date; anything else, `default`."""
    period = raw.strip().upper()
    if period in PERIODS:
        return period
    start = _custom_start(period)
    return start.isoformat() if start is not None else default


def window_start(period: str, end: date) -> date:
    """First day of the window. A date after `end` is an empty question:
    it falls back to the last month instead of a window with no days."""
    if period == "MAX":
        return BEGINNING
    if period == "YTD":
        return date(end.year, 1, 1)
    custom = _custom_start(period)
    if custom is not None:
        return custom if custom < end else end - timedelta(days=PERIOD_DAYS["1M"])
    return end - timedelta(days=PERIOD_DAYS[period])


def period_label(period: str) -> str:
    custom = _custom_start(period)
    if custom is not None:
        return f"desde {custom:%d/%m/%Y}"
    return PERIOD_LABEL[period]


def full_months(period: str, end: date) -> int | None:
    """How many complete calendar months the window asks for, counting back
    from the last complete one; None means all there are. Month-based
    metrics (capture, batting average) read this, not the day window: "1
    year" is the twelve complete months before today."""
    if period == "MAX":
        return None
    fixed = {"1M": 1, "3M": 3, "6M": 6, "1A": 12, "2A": 24}.get(period)
    if fixed is not None:
        return fixed
    start = window_start(period, end)
    first = start.year * 12 + start.month + (1 if start.day > 1 else 0)
    return max(0, end.year * 12 + end.month - first)
