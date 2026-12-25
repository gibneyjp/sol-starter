"""Money analytics for the Sol app: where the user's spending goes, from Sure.

Read-only, built on the same Sure client and read key as Money's balances. One answer
covers the last ``months`` calendar months (the current one included) and holds, all in cents:

- each month's and each Monday-to-Sunday week's spending by category, income and net;
- per category: the total, this month, this week, the mean and median of full months and full
  weeks, a trend, and a suggested monthly and weekly limit (``suggest_month_limit``,
  ``suggest_week_limit``);
- income by source, inflows Sol could not place, the top payees and the largest purchases.

What counts. Sure's own budget rules: rows of the kinds ``funds_movement``, ``cc_payment`` and
``one_time`` (moves between the user's own accounts, card payments, one-offs the user set
aside) are left out, as are excluded rows and split parents (their children carry the amount).
``investment_contribution`` rows are counted as invested, not spent. Sure's sign: a positive
amount is money out. A row in the Income category (or one under it) is income; an inflow with no
category is "unplaced" (shown, never called income); everything else is spending by its
top-level category, where an inflow (a refund, a friend paying back) lowers that category.

A month or week is "full" when it has ended and the bank history reaches its first day; only
full periods feed the averages, medians, trends and suggested limits, so a half month at either
end never drags them down. Nothing here logs amounts or the key.

This month's pace (``month_pace``) follows how the full months actually ran, not a straight
line: "typical by today" is the median of what each full month had spent by the same day of the
month, and the month-end forecast is this month so far plus the median of what the full months
spent from the next day to their end (with the lowest and highest of those as its range). Rent
and subscriptions that land early in a month therefore never read as being far over pace.
"""

from __future__ import annotations

import math
import statistics
import threading
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from app.services.finance import MIN_REFRESH_SECONDS, NOT_CONNECTED
from app.services.sure import SureClient, SureError

CACHE_SECONDS = 300
DEFAULT_MONTHS = 6
MAX_MONTHS = 24
LEFT_OUT_KINDS = {"funds_movement", "cc_payment", "one_time"}
INVESTED_KINDS = {"investment_contribution"}
INCOME_NAME = "Income"
UNCATEGORIZED = "uncategorized"
TOP_PAYEES = 12
TOP_PURCHASES = 10
# Sure joins Plaid's cleaned merchant name to the bank's own text with this (PlaidEntry::Processor).
NAME_SEPARATOR = " - "
# Recurring charges (find_recurring): cadences as (name, typical days, lowest gap, highest gap,
# charges in an average month).
CADENCES = (
    ("weekly", 7, 5, 9, 52 / 12),
    ("every 2 weeks", 14, 11, 17, 26 / 12),
    ("monthly", 30, 26, 35, 1),
)
RECURRING_MIN = 3
RECURRING_AMOUNT_BAND = 0.10
# Unusual purchases: in the last UNUSUAL_DAYS, a charge over UNUSUAL_PAYEE_TIMES the
# payee's median of at least UNUSUAL_PAYEE_MIN earlier charges, or, for a payee too new for that,
# over the 95th percentile of at least UNUSUAL_CATEGORY_MIN earlier charges in its category; never
# under UNUSUAL_FLOOR_CENTS. At most UNUSUAL_TOP, the largest first.
UNUSUAL_DAYS = 30
UNUSUAL_PAYEE_TIMES = 3
UNUSUAL_PAYEE_MIN = 4
UNUSUAL_CATEGORY_MIN = 20
UNUSUAL_FLOOR_CENTS = 5000
UNUSUAL_TOP = 5
# A trend needs this change between the last full month and the ones before it.
TREND_BAND = 0.15
WEEKS_PER_MONTH = 52 / 12
DAYS_PER_MONTH = 365.25 / 12


@dataclass
class AnalyticsCache:
    lock: threading.Lock = field(default_factory=threading.Lock)
    entries: dict[int, tuple[datetime, dict[str, Any]]] = field(default_factory=dict)


def _cents(value: Any) -> int:
    try:
        return int((Decimal(str(value)) * 100).to_integral_value())
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise SureError("Sure's transaction list had an unexpected shape") from exc


def _day(value: Any) -> date:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError as exc:
        raise SureError("Sure's transaction list had an unexpected shape") from exc


def _month_key(day: date) -> str:
    return f"{day.year:04d}-{day.month:02d}"


def _month_start(day: date) -> date:
    return day.replace(day=1)


def _next_month(day: date) -> date:
    return date(day.year + (day.month == 12), day.month % 12 + 1, 1)


def _week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def ceil_to(cents: float, step_dollars: int) -> int:
    """Rounds up to the next whole ``step_dollars`` (in cents); never below zero."""
    step = step_dollars * 100
    return max(0, math.ceil(cents / step) * step) if cents > 0 else 0


def suggest_month_limit(full_months: list[int], spent: int, covered_days: int) -> tuple[int, str]:
    """A starting point for a monthly limit, not advice: the median of the full months rounded
    up to the next $10. With no full month yet, the spending so far per day times an average
    month (365.25 / 12 days), rounded up the same way, and said to be an estimate."""
    if full_months:
        return ceil_to(statistics.median(full_months), 10), "median"
    if covered_days > 0 and spent > 0:
        return ceil_to(spent / covered_days * DAYS_PER_MONTH, 10), "estimate"
    return 0, "none"


def suggest_week_limit(month_limit: int) -> int:
    """The monthly limit spread over an average month's weeks (52 / 12), rounded up to the next
    $5, so the weekly and monthly limits always agree. (A median week is $0 for anything not
    bought most weeks, which would make a useless limit.)"""
    return ceil_to(month_limit / WEEKS_PER_MONTH, 5) if month_limit else 0


def month_pace(spent: int, full_totals: list[int], full_by_day: list[int]) -> dict[str, Any]:
    """This month against the full months, cut at the same day of the month.

    ``full_totals`` are the full months' spending and ``full_by_day`` what each had spent by
    today's day of the month (the whole month when it is shorter). Returns ``typical_by_today``
    (the median of ``full_by_day``), and ``forecast`` (``spent`` plus the median of what the full
    months spent after that day) with ``forecast_low`` and ``forecast_high`` (plus the least and
    the most). All None with no full month, so nothing is guessed from a straight line.
    """
    if not full_totals:
        return {"typical_by_today": None, "forecast": None, "low": None, "high": None}
    rest = [total - by_day for total, by_day in zip(full_totals, full_by_day, strict=True)]
    return {
        "typical_by_today": round(statistics.median(full_by_day)),
        "forecast": spent + round(statistics.median(rest)),
        "low": spent + min(rest),
        "high": spent + max(rest),
    }


def find_unusual(purchases: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """Recent charges far above what that payee, or else that category, usually costs.

    Each charge is measured only against charges before it, so one big purchase never lowers
    its own bar. ``typical_cents`` is the payee's median or the category's 95th percentile.
    """
    since = (today - timedelta(days=UNUSUAL_DAYS - 1)).isoformat()
    ordered = sorted((p for p in purchases if p["amount_cents"] > 0), key=lambda p: p["date"])
    found = []
    for i, p in enumerate(ordered):
        if p["date"] < since or p["amount_cents"] < UNUSUAL_FLOOR_CENTS:
            continue
        earlier = [q for q in ordered[:i] if q["date"] < p["date"]]
        same = [q["amount_cents"] for q in earlier if q["name"] == p["name"]]
        if len(same) >= UNUSUAL_PAYEE_MIN:
            typical = round(statistics.median(same))
            if p["amount_cents"] > UNUSUAL_PAYEE_TIMES * typical:
                found.append({**p, "basis": "payee", "typical_cents": typical, "of": len(same)})
            continue
        cat = [q["amount_cents"] for q in earlier if q["category"] == p["category"]]
        if len(cat) >= UNUSUAL_CATEGORY_MIN:
            p95 = round(statistics.quantiles(cat, n=20, method="inclusive")[-1])
            if p["amount_cents"] > p95:
                found.append({**p, "basis": "category", "typical_cents": p95, "of": len(cat)})
    found.sort(key=lambda u: (-u["amount_cents"], u["date"]))
    return found[:UNUSUAL_TOP]


def find_recurring(purchases: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """Charges that repeat: the same payee at a steady amount on a steady schedule, still going.

    Per payee, the charges within ±10% of its median amount are kept (so a shop visited every week
    for different baskets never qualifies); there must be at least 3, and every gap between them
    must fall in one cadence's band (weekly 5-9 days, every 2 weeks 11-17, monthly 26-35), so one
    skipped month or a second charge in a month breaks it rather than guessing. It must still be
    going: the last charge no older than the cadence's longest gap plus half its typical gap. A
    strict rule on purpose: a missed subscription is better than a false one. The largest monthly
    cost first.
    """
    by_payee: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for p in purchases:
        if p["amount_cents"] > 0:
            by_payee[p["name"]].append(p)
    found = []
    for name, rows in by_payee.items():
        if len(rows) < RECURRING_MIN:
            continue
        typical = statistics.median(r["amount_cents"] for r in rows)
        kept = sorted(
            (
                r
                for r in rows
                if abs(r["amount_cents"] - typical) <= RECURRING_AMOUNT_BAND * typical
            ),
            key=lambda r: r["date"],
        )
        if len(kept) < RECURRING_MIN:
            continue
        days = [date.fromisoformat(r["date"]) for r in kept]
        gaps = [(b - a).days for a, b in zip(days, days[1:], strict=False)]
        cadence = next((c for c in CADENCES if all(c[2] <= g <= c[3] for g in gaps)), None)
        if cadence is None:
            continue
        label, every, _low, high, per_month = cadence
        if (today - days[-1]).days > high + every // 2:
            continue
        amount = round(statistics.median(r["amount_cents"] for r in kept))
        # Half a day rounds up (as the app's Math.round), so an even count of gaps is not banker's.
        gap = math.floor(statistics.median(gaps) + 0.5)
        cats = defaultdict(int)
        for r in kept:
            cats[r["category"]] += 1
        found.append(
            {
                "name": name,
                "category": max(cats, key=cats.get),
                "amount_cents": amount,
                "cadence": label,
                "every_days": gap,
                "count": len(kept),
                "first": days[0].isoformat(),
                "last": days[-1].isoformat(),
                "next": (days[-1] + timedelta(days=gap)).isoformat(),
                "monthly_cents": round(amount * per_month),
            }
        )
    found.sort(key=lambda r: (-r["monthly_cents"], r["name"]))
    return found


def _trend(values: list[int]) -> str | None:
    """``up``, ``down`` or ``flat`` for the last full month against the mean of the earlier ones."""
    if len(values) < 2:
        return None
    before = sum(values[:-1]) / len(values[:-1])
    last = values[-1]
    if before <= 0:
        return "up" if last > 0 else "flat"
    ratio = last / before
    return "up" if ratio > 1 + TREND_BAND else "down" if ratio < 1 - TREND_BAND else "flat"


def _payee(row: dict[str, Any]) -> str:
    merchant = row.get("merchant")
    if isinstance(merchant, dict) and merchant.get("name"):
        return str(merchant["name"])[:80]
    name = str(row.get("name") or "Unknown").strip()
    return (name.split(NAME_SEPARATOR, 1)[0].strip() or name)[:80]


def _categories(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        parent = row.get("parent") if isinstance(row.get("parent"), dict) else None
        out[str(row["id"])] = {
            "name": str(row.get("name") or "")[:80],
            "color": row.get("color") or None,
            "parent_id": str(parent["id"]) if parent and parent.get("id") else None,
            "parent_name": str(parent.get("name") or "")[:80] if parent else None,
        }
    return out


def _periods(first: date, today: date, covered_from: date) -> tuple[list[dict], list[dict]]:
    months, weeks = [], []
    m = _month_start(first)
    while m <= today:
        end = _next_month(m) - timedelta(days=1)
        months.append(
            {
                "month": _month_key(m),
                "start": m.isoformat(),
                "end": end.isoformat(),
                "full": m >= covered_from and end < today,
                "current": m <= today <= end,
            }
        )
        m = _next_month(m)
    w = _week_start(first)
    while w <= today:
        end = w + timedelta(days=6)
        weeks.append(
            {
                "week": w.isoformat(),
                "end": end.isoformat(),
                "full": w >= covered_from and end < today,
                "current": w <= today <= end,
            }
        )
        w += timedelta(days=7)
    return months, weeks


def build_analytics(client: SureClient, *, today: date, months: int) -> dict[str, Any]:
    start = _month_start(today)
    for _ in range(months - 1):
        start = _month_start(start - timedelta(days=1))
    rows = client.transactions(start.isoformat(), today.isoformat())
    categories = _categories(client.categories())
    # The bank history reaches the range's first day when Sure has anything older; otherwise it
    # starts at the oldest row in the range.
    older = client.has_transactions_before((start - timedelta(days=1)).isoformat())

    dates = [_day(r.get("date")) for r in rows if isinstance(r, dict)]
    covered_from = start if older or not dates else min(dates)
    if covered_from < start:
        covered_from = start
    # Months and weeks before the bank history are not drawn: they would read as $0 spent.
    month_list, week_list = _periods(max(start, covered_from), today, covered_from)

    spend_m: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    spend_w: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    # Spending up to and including today's day of the month, per month and category (the pace).
    by_day_m: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    income_m: dict[str, int] = defaultdict(int)
    unplaced_m: dict[str, int] = defaultdict(int)
    invested_m: dict[str, int] = defaultdict(int)
    income_src: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    subs: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    counts: dict[str, int] = defaultdict(int)
    names: dict[str, dict[str, Any]] = {}
    payees: dict[str, dict[str, Any]] = {}
    purchases: list[dict[str, Any]] = []
    unplaced: list[dict[str, Any]] = []
    currency = None
    left_out = 0

    for row in rows:
        if not isinstance(row, dict):
            continue
        kind = row.get("kind") or "standard"
        if row.get("excluded") or row.get("split_parent") or kind in LEFT_OUT_KINDS:
            left_out += 1
            continue
        day = _day(row.get("date"))
        if day < start or day > today:
            continue
        amount = _cents(row.get("amount_decimal", row.get("amount")))
        currency = currency or str(row.get("currency") or "USD")
        mk, wk = _month_key(day), _week_start(day).isoformat()
        if kind in INVESTED_KINDS:
            invested_m[mk] += amount
            continue
        cat = row.get("category") if isinstance(row.get("category"), dict) else None
        info = categories.get(str(cat["id"])) if cat and cat.get("id") else None
        if cat and not info:
            info = {
                "name": str(cat.get("name") or "")[:80],
                "color": cat.get("color"),
                "parent_id": None,
                "parent_name": None,
            }
        top_id = (info["parent_id"] or str(cat["id"])) if info else None
        top_name = (info["parent_name"] or info["name"]) if info else None
        if top_name == INCOME_NAME:
            source = info["name"] if info["parent_id"] else _payee(row)
            income_m[mk] -= amount
            income_src[source][mk] -= amount
            continue
        if info is None and amount < 0:
            unplaced_m[mk] -= amount
            unplaced.append(
                {
                    "date": day.isoformat(),
                    "name": _payee(row),
                    "amount_cents": -amount,
                    "account": str((row.get("account") or {}).get("name") or "")[:80],
                }
            )
            continue
        key = top_id or UNCATEGORIZED
        if key not in names:
            names[key] = {
                "key": key,
                "name": top_name or "Uncategorized",
                "sure_color": ((categories.get(top_id) or info or {}).get("color") or None)
                if top_id
                else None,
            }
        spend_m[mk][key] += amount
        spend_w[wk][key] += amount
        if day.day <= today.day:
            by_day_m[mk][key] += amount
        counts[key] += 1
        if info and info["parent_id"]:
            subs[key][info["name"]] += amount
        if amount > 0:
            payee = _payee(row)
            p = payees.setdefault(
                payee,
                {"name": payee, "total_cents": 0, "count": 0, "by_category": defaultdict(int)},
            )
            p["total_cents"] += amount
            p["count"] += 1
            p["by_category"][key] += amount
            purchases.append(
                {
                    "date": day.isoformat(),
                    "name": payee,
                    "amount_cents": amount,
                    "category": key,
                    "account": str((row.get("account") or {}).get("name") or "")[:80],
                }
            )

    this_month = _month_key(today)
    this_week = _week_start(today).isoformat()
    full_months = [m["month"] for m in month_list if m["full"]]
    full_weeks = [w["week"] for w in week_list if w["full"]]
    covered_days = (today - covered_from).days + 1
    days_left = (_next_month(today) - today).days - 1

    stats = []
    for key, meta in names.items():
        per_month = [spend_m[m].get(key, 0) for m in full_months]
        per_week = [spend_w[w].get(key, 0) for w in full_weeks]
        total = sum(spend_m[m["month"]].get(key, 0) for m in month_list)
        limit, basis = suggest_month_limit(per_month, total, covered_days)
        pace = month_pace(
            spend_m[this_month].get(key, 0),
            per_month,
            [by_day_m[m].get(key, 0) for m in full_months],
        )
        stats.append(
            {
                **meta,
                "total_cents": total,
                "count": counts[key],
                "this_month_cents": spend_m[this_month].get(key, 0),
                "this_week_cents": spend_w[this_week].get(key, 0),
                "avg_month_cents": round(statistics.mean(per_month)) if per_month else None,
                "median_month_cents": round(statistics.median(per_month)) if per_month else None,
                "avg_week_cents": round(statistics.mean(per_week)) if per_week else None,
                "median_week_cents": round(statistics.median(per_week)) if per_week else None,
                "typical_by_today_cents": pace["typical_by_today"],
                "forecast_month_cents": pace["forecast"],
                "trend": _trend(per_month),
                "suggested_month_cents": limit,
                "suggested_week_cents": suggest_week_limit(limit),
                "limit_basis": basis,
                "subcategories": sorted(
                    ({"name": n, "total_cents": v} for n, v in subs[key].items()),
                    key=lambda s: -s["total_cents"],
                ),
            }
        )
    stats.sort(key=lambda s: (-s["total_cents"], s["name"]))

    month_rows = []
    for m in month_list:
        mk = m["month"]
        spent = sum(spend_m[mk].values())
        month_rows.append(
            {
                **m,
                "spending_cents": spent,
                "income_cents": income_m[mk],
                "unplaced_in_cents": unplaced_m[mk],
                "invested_cents": invested_m[mk],
                "net_cents": income_m[mk] - spent,
                "by_category": {k: v for k, v in spend_m[mk].items() if v},
            }
        )
    week_rows = [
        {
            **w,
            "spending_cents": sum(spend_w[w["week"]].values()),
            "by_category": {k: v for k, v in spend_w[w["week"]].items() if v},
        }
        for w in week_list
    ]
    month_totals = [r["spending_cents"] for r in month_rows if r["full"]]
    week_totals = [r["spending_cents"] for r in week_rows if r["full"]]
    total_spent = sum(r["spending_cents"] for r in month_rows)
    total_limit, total_basis = suggest_month_limit(month_totals, total_spent, covered_days)
    this_spent = next((r["spending_cents"] for r in month_rows if r["month"] == this_month), 0)
    pace = month_pace(this_spent, month_totals, [sum(by_day_m[m].values()) for m in full_months])

    top_payees = sorted(payees.values(), key=lambda p: (-p["total_cents"], p["name"]))[:TOP_PAYEES]
    recurring = find_recurring(purchases, today)
    return {
        "currency": currency or "USD",
        "months_asked": months,
        "start": start.isoformat(),
        "today": today.isoformat(),
        "covered_from": covered_from.isoformat(),
        "full_months": len(full_months),
        "full_weeks": len(full_weeks),
        "months": month_rows,
        "weeks": week_rows,
        "categories": stats,
        "income_sources": sorted(
            (
                {"name": n, "total_cents": sum(v.values()), "by_month": dict(v)}
                for n, v in income_src.items()
            ),
            key=lambda s: -s["total_cents"],
        ),
        "payees": [
            {
                "name": p["name"],
                "total_cents": p["total_cents"],
                "count": p["count"],
                "category": max(p["by_category"], key=p["by_category"].get),
            }
            for p in top_payees
        ],
        "recurring": recurring,
        "unusual": find_unusual(purchases, today),
        "largest": sorted(purchases, key=lambda p: (-p["amount_cents"], p["date"]))[:TOP_PURCHASES],
        "unplaced": sorted(unplaced, key=lambda u: u["date"], reverse=True),
        "totals": {
            "spending_cents": total_spent,
            "income_cents": sum(r["income_cents"] for r in month_rows),
            "unplaced_in_cents": sum(r["unplaced_in_cents"] for r in month_rows),
            "invested_cents": sum(r["invested_cents"] for r in month_rows),
            "this_month_cents": this_spent,
            "this_week_cents": next(
                (r["spending_cents"] for r in week_rows if r["week"] == this_week), 0
            ),
            "avg_month_cents": round(statistics.mean(month_totals)) if month_totals else None,
            "median_month_cents": round(statistics.median(month_totals)) if month_totals else None,
            "avg_week_cents": round(statistics.mean(week_totals)) if week_totals else None,
            # "Typical" is the median everywhere, the week as well as the month.
            "median_week_cents": round(statistics.median(week_totals)) if week_totals else None,
            "typical_by_today_cents": pace["typical_by_today"],
            "forecast_month_cents": pace["forecast"],
            "forecast_low_cents": pace["low"],
            "forecast_high_cents": pace["high"],
            "days_left": days_left,
            "recurring_month_cents": sum(r["monthly_cents"] for r in recurring),
            "suggested_month_cents": total_limit,
            "suggested_week_cents": suggest_week_limit(total_limit),
            "limit_basis": total_basis,
            "left_out_rows": left_out,
        },
    }


def _empty(months: int) -> dict[str, Any]:
    return {
        "currency": None,
        "months_asked": months,
        "start": None,
        "today": None,
        "covered_from": None,
        "full_months": 0,
        "full_weeks": 0,
        "months": [],
        "weeks": [],
        "categories": [],
        "income_sources": [],
        "payees": [],
        "recurring": [],
        "unusual": [],
        "largest": [],
        "unplaced": [],
        "totals": None,
    }


def analytics(
    client: SureClient | None,
    cache: AnalyticsCache,
    *,
    now: datetime,
    today: date | None = None,
    months: int = DEFAULT_MONTHS,
    refresh: bool = False,
    public_url: str = "",
) -> dict[str, Any]:
    months = max(1, min(MAX_MONTHS, int(months)))
    base = {"open_url": public_url or None}
    if client is None:
        return {
            **_empty(months),
            **base,
            "connected": False,
            "stale": False,
            "error": NOT_CONNECTED,
            "fetched_at": None,
        }
    with cache.lock:
        held = cache.entries.get(months)
        if held:
            at, data = held
            limit = timedelta(seconds=MIN_REFRESH_SECONDS if refresh else CACHE_SECONDS)
            # A new day (the user's) starts a new answer: this week and this month move.
            if now - at < limit and data.get("today") == (today or now.date()).isoformat():
                return {
                    **data,
                    **base,
                    "connected": True,
                    "stale": False,
                    "error": None,
                    "fetched_at": at.isoformat(),
                }
        try:
            data = build_analytics(client, today=today or now.date(), months=months)
        except SureError as exc:
            if held:
                at, old = held
                return {
                    **old,
                    **base,
                    "connected": True,
                    "stale": True,
                    "error": str(exc)[:200],
                    "fetched_at": at.isoformat(),
                }
            return {
                **_empty(months),
                **base,
                "connected": True,
                "stale": False,
                "error": str(exc)[:200],
                "fetched_at": None,
            }
        cache.entries[months] = (now, data)
        return {
            **data,
            **base,
            "connected": True,
            "stale": False,
            "error": None,
            "fetched_at": now.isoformat(),
        }
