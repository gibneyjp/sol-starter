"""Move a morning's alarm earlier when the calendar has an early event.

Home Assistant reads the user's calendars and hands this module the timed events of one calendar
morning. The first event that starts before noon sets a target wake time ``lead`` minutes earlier.
When the usual alarm is later than that target, the morning gets an override marked with a
``Calendar:`` note; when the event moves, the override follows it, and when the early event goes
away the override is removed. An override without that note was set by the user and is never
touched, so a hand-set time or "no alarm" always wins. In travel mode nothing is changed.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import WakeOverride, WakeScheduleDay
from app.services.scheduler import as_utc, scheduled_instant
from app.services.travel_days import is_travel_day

NOTE_PREFIX = "Calendar: "
# Events from 04:30 until noon count as "early"; an event in the small hours is a late night,
# not a reason to wake up.
WINDOW_START = time(4, 30)
WINDOW_END = time(12, 0)
# Never ring before this, whatever the calendar says.
EARLIEST = time(5, 0)


@dataclass(frozen=True)
class CalendarEvent:
    title: str
    start: datetime


@dataclass(frozen=True)
class CalendarWakeResult:
    action: str  # set, unchanged, cleared, none, manual, too_late
    wake_date: date
    wake_time: time | None
    usual_time: time | None
    note: str | None
    event_title: str | None
    event_start: datetime | None


def clock(value: time) -> str:
    hour = value.hour % 12 or 12
    return f"{hour}:{value.minute:02d} {'AM' if value.hour < 12 else 'PM'}"


def first_early_event(
    events: list[CalendarEvent], *, wake_date: date, timezone: str
) -> tuple[CalendarEvent, datetime] | None:
    zone = ZoneInfo(timezone)
    early = []
    for event in events:
        local = as_utc(event.start).astimezone(zone)
        if local.date() == wake_date and WINDOW_START <= local.time() < WINDOW_END:
            early.append((local, event))
    if not early:
        return None
    local, event = min(early, key=lambda item: item[0])
    return event, local


def target_time(local_start: datetime, lead_minutes: int) -> time:
    target = local_start - timedelta(minutes=lead_minutes)
    # Round down to five minutes so a 7:55 class gives a 6:25 alarm, not 6:25 and 30 seconds.
    target = target.replace(minute=target.minute - target.minute % 5, second=0, microsecond=0)
    if target.date() < local_start.date() or target.time() < EARLIEST:
        return EARLIEST
    return target.time()


def apply_calendar(
    session: Session,
    *,
    user_id: str,
    timezone: str,
    wake_date: date,
    events: list[CalendarEvent],
    lead_minutes: int,
    now: datetime,
) -> CalendarWakeResult:
    override = session.scalar(
        select(WakeOverride).where(
            WakeOverride.user_id == user_id, WakeOverride.wake_date == wake_date
        )
    )
    usual = session.scalar(
        select(WakeScheduleDay.wake_time).where(
            WakeScheduleDay.user_id == user_id, WakeScheduleDay.weekday == wake_date.weekday()
        )
    )
    found = first_early_event(events, wake_date=wake_date, timezone=timezone)

    def result(action, wake_time=None, note=None):
        return CalendarWakeResult(
            action=action,
            wake_date=wake_date,
            wake_time=wake_time,
            usual_time=usual,
            note=note,
            event_title=found[0].title if found else None,
            event_start=found[1] if found else None,
        )

    if is_travel_day(session, user_id, wake_date):
        return result("none")

    def passed(wake_time: time | None) -> bool:
        return wake_time is not None and scheduled_instant(wake_date, wake_time, timezone) <= now

    ours = override is not None and (override.note or "").startswith(NOTE_PREFIX)
    if override is not None and not ours:
        return result("manual", override.wake_time, override.note)
    current = override.wake_time if ours else usual
    if passed(current):
        # The alarm for this morning already went off; changing it now would only confuse.
        return result("too_late", current, override.note if ours else None)

    if found is not None:
        event, local = found
        wanted = target_time(local, lead_minutes)
        if usual is None or wanted < usual:
            if passed(wanted):
                return result("too_late", current, override.note if ours else None)
            note = f"{NOTE_PREFIX}{event.title.strip() or 'Event'} at {clock(local.time())}"[:200]
            if ours and override.wake_time == wanted and override.note == note:
                return result("unchanged", wanted, note)
            if override is None:
                override = WakeOverride(user_id=user_id, wake_date=wake_date)
                session.add(override)
            override.wake_time = wanted
            override.note = note
            session.flush()
            return result("set", wanted, note)

    if ours:
        session.delete(override)
        session.flush()
        return result("cleared", usual)
    return result("none", usual)
