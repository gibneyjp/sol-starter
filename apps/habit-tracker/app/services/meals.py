"""Meal items from the Voice Inbox: database search, logging, undo, and the Food review queue.

The voice worker parses what was eaten and picks a database match from candidates it fetched
through ``search_candidates``. The Pi then logs the chosen food in SparkyFitness in grams (or
servings) and records the diary entry id so Undo can delete it. Items the worker could not match
with confidence, including whole packages whose package size is unknown, wait in Food review.
There the user pastes the label or macros; the PC parses them and the Pi creates and logs the food.

Food search puts the user's own history first: foods logged in the last 30 days, then foods the
user made (for example from a pasted label), then the public databases. A matched item is logged
automatically only when its amount is known: the user said a weight or volume, the amount is a
serving the food defines and the user named ("the whole bowl"), or the user confirmed that same
amount per item before. Any other gram figure is the worker's guess and waits in Food review with
the guess prefilled.

Proposal states used here, besides those in voice_apply:

- ``parsing``: pasted label text is waiting for the PC to read it (``label_text`` holds it).
- ``label_leased``: the PC is reading it (``label_lease_until`` guards against a stuck worker).

A meal item the user logged from review carries ``confirmed: true``; later guesses that match its
amount per item are trusted.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import system_now
from app.models import VoiceInboxEntry
from app.services.actions import DomainError
from app.services.sparky import SparkyClient, SparkyError

log = logging.getLogger(__name__)

SparkyFactory = Callable[[], SparkyClient | None]
# Providers whose search results carry only a 100 g serving until the detail record is fetched.
DETAIL_PROVIDERS = {"usda"}
DETAILS_PER_PROVIDER = 3
REVIEW_STATES = {"needs_review", "parsing", "label_leased"}
# Label fields stored as the user's SparkyFitness custom nutrients (create them there once).
CUSTOM_NUTRIENTS = {"vitamin_d": "Vitamin D", "added_sugar": "Added Sugars"}
LABEL_LEASE = timedelta(minutes=10)
VARIANT_FIELDS = ("serving_size", "serving_unit", "serving_description", "calories", "protein")
VARIANT_FIELDS += ("carbs", "fat")
# Foods in the user's SparkyFitness library that came from no provider; logged by name.
LIBRARY_PROVIDER = "sparkyfitness"
RECENT_DAYS = 30
RECENT_CANDIDATES = 3
LIBRARY_CANDIDATES = 2
# Words that say nothing about which food was eaten.
STOPWORDS = {
    "a", "an", "and", "another", "brand", "from", "had", "i", "it", "my", "of", "one", "some",
    "that", "the", "this", "with",
}  # fmt: skip
MASS_UNITS = {
    "g", "gram", "grams", "kg", "oz", "ounce", "ounces", "lb", "lbs", "pound", "pounds", "ml",
}  # fmt: skip
# A weight, volume, or energy the user said out loud.
SPOKEN_AMOUNT = re.compile(
    r"\b(\d+(\.\d+)?\s*(g|kg|oz|lbs?|ml)|grams?|kilograms?|ounces?|pounds?|millilit(er|re)s?"
    r"|lit(er|re)s?|cups?|tablespoons?|tbsp|teaspoons?|tsp|calories|kcal)\b"
)
COUNT_WORDS = {
    "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "dozen": 12,
}  # fmt: skip
PART_WORDS = {
    "half": 2, "halves": 2, "third": 3, "thirds": 3, "quarter": 4, "quarters": 4, "fourth": 4,
    "fourths": 4,
}  # fmt: skip
AMOUNT_TOLERANCE = 0.03


def _variant(raw: dict[str, Any]) -> dict[str, Any]:
    return {field: raw.get(field) for field in VARIANT_FIELDS}


def _singular(word: str) -> str:
    if len(word) > 4 and word.endswith("ies"):
        return f"{word[:-3]}y"
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def _tokens(text: str) -> set[str]:
    words = re.findall(r"[a-z]+", text.lower())
    return {_singular(word) for word in words if word not in STOPWORDS and len(word) > 1}


def _name_score(wanted: set[str], name: str) -> float:
    """How well a food name covers the spoken words (0 when they share no word).

    A bracketed note such as "(100 kcal, 20 g protein)" is ignored, so it cannot push a food
    the user logs often below foods that merely have shorter names.
    """
    have = _tokens(re.sub(r"\([^)]*\)", " ", name))
    shared = len(wanted & have)
    return shared / len(have) + shared / len(wanted) if shared and have else 0.0


def _compact_variants(raws: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen, compact = set(), []
    for raw in raws:
        key = (raw.get("serving_size"), raw.get("serving_unit"), raw.get("serving_description"))
        if raw.get("serving_size") and key not in seen:
            seen.add(key)
            compact.append(_variant(raw))
    return compact[:6]


def _library_candidate(
    food: dict[str, Any],
    food_id: str,
    last: dict[str, Any] | None = None,
    times: int = 0,
) -> dict[str, Any]:
    """A candidate for a food already in the user's library, with when it was last eaten."""
    external = food.get("provider_type") and food.get("provider_external_id")
    candidate: dict[str, Any] = {
        "provider_type": food["provider_type"] if external else LIBRARY_PROVIDER,
        "external_id": str(food["provider_external_id"]) if external else food_id,
        "name": food.get("name") or (last or {}).get("food_name"),
        "brand": food.get("brand") or (last or {}).get("brand_name"),
        "variants": _compact_variants([last or {}, food.get("default_variant") or {}]),
        "source": "recent" if last else "your food",
    }
    if last:
        candidate["last_logged"] = {
            "quantity": last.get("quantity"),
            "unit": last.get("unit"),
            "date": str(last.get("entry_date")),
            "times_in_30_days": times,
        }
    return candidate


def owner_candidates(sparky: SparkyClient, query: str, today: date) -> list[dict[str, Any]]:
    """Foods the user logged in the last 30 days, then foods they made, that match ``query``."""
    wanted = _tokens(query)
    if not wanted:
        return []
    start = (today - timedelta(days=RECENT_DAYS)).isoformat()
    try:
        entries = sparky.entries_between(start, today.isoformat())
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not read recent SparkyFitness entries: %s", exc)
        entries = []
    history: dict[str, dict[str, Any]] = {}
    for row in sorted(entries, key=lambda row: str(row.get("entry_date"))):
        if row.get("food_id"):
            item = history.setdefault(str(row["food_id"]), {"times": 0})
            item["times"] += 1
            item["last"] = row
    ranked = sorted(
        (
            (_name_score(wanted, str(item["last"].get("food_name") or "")), item["times"], food_id)
            for food_id, item in history.items()
        ),
        reverse=True,
    )
    candidates = []
    for score, times, food_id in ranked[:RECENT_CANDIDATES]:
        if not score:
            break
        try:
            food = sparky.food(food_id) or {}
        except (SparkyError, OSError, ValueError) as exc:
            log.info("could not read SparkyFitness food %s: %s", food_id, exc)
            food = {}
        candidates.append(_library_candidate(food, food_id, history[food_id]["last"], times))
    try:
        library = sparky.library_search(query)
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not search the SparkyFitness library: %s", exc)
        library = []
    made = [
        food
        for food in library
        if food.get("id")
        and not food.get("provider_type")
        and str(food["id"]) not in history
        and _name_score(wanted, str(food.get("name") or ""))
    ]
    candidates += [_library_candidate(food, str(food["id"])) for food in made[:LIBRARY_CANDIDATES]]
    return candidates


OWN_FOOD_DAYS = 90
OWN_FOOD_LIMIT = 60


def most_logged_foods(sparky: SparkyClient, today: date) -> list[dict[str, Any]]:
    """The foods logged most in the last 90 days: name, brand and how many times.

    The voice worker uses the names as speech-recognition hints and to normalise mishearings
    (a brand name heard as a common word). Empty when SparkyFitness cannot be read.
    """
    start = (today - timedelta(days=OWN_FOOD_DAYS)).isoformat()
    try:
        entries = sparky.entries_between(start, today.isoformat())
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not read SparkyFitness entries for the worker catalog: %s", exc)
        return []
    counts: dict[tuple[str, str], int] = {}
    for row in entries:
        name = str(row.get("food_name") or "").strip()
        if name:
            key = (name[:200], str(row.get("brand_name") or "").strip()[:100])
            counts[key] = counts.get(key, 0) + 1
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [
        {"name": name, "brand": brand or None, "times": times}
        for (name, brand), times in ranked[:OWN_FOOD_LIMIT]
    ]


def search_candidates(
    sparky: SparkyClient,
    query: str,
    providers: list[str],
    limit: int = 6,
    today: date | None = None,
) -> list[dict[str, Any]]:
    """Search the user's history and active providers and return compact candidates.

    With ``today``, the user's own recent and library foods come first. Providers follow in
    ``providers`` order, looked up so each search carries SparkyFitness's provider id (USDA needs
    it); a provider food already offered from the user's history is not repeated.
    """
    candidates = owner_candidates(sparky, query, today) if today else []
    offered = {(c["provider_type"], c["external_id"]) for c in candidates}
    try:
        active = {row["provider_type"]: row["id"] for row in sparky.providers()}
    except SparkyError as exc:
        log.info("could not list SparkyFitness providers: %s", exc)
        active = {}
    for provider in providers:
        if active and provider not in active:
            continue
        try:
            foods = sparky.search(
                provider, query, page_size=limit, provider_id=active.get(provider)
            )
        except SparkyError as exc:
            # An inactive or failing provider must not hide the others' results.
            log.info("food search skipped provider %s: %s", provider, exc)
            continue
        for position, food in enumerate(foods):
            if not food.get("provider_external_id"):
                continue
            key = (food.get("provider_type") or provider, str(food["provider_external_id"]))
            if key in offered:
                continue
            if provider in DETAIL_PROVIDERS and position < DETAILS_PER_PROVIDER:
                try:
                    food = (
                        sparky.details(
                            provider, str(food["provider_external_id"]), active.get(provider)
                        )
                        or food
                    )
                except SparkyError as exc:
                    log.info("detail fetch skipped for %s: %s", provider, exc)
            candidates.append(
                {
                    "provider_type": food.get("provider_type") or provider,
                    "external_id": str(food["provider_external_id"]),
                    "name": food.get("name"),
                    "brand": food.get("brand"),
                    "variants": _compact_variants(
                        [food.get("default_variant") or {}, *(food.get("variants") or [])]
                    ),
                }
            )
    return candidates[: limit * 2]


# --- Known and guessed amounts ----------------------------------------------------------


def spoken_count(spoken: str) -> float:
    """How many of something the user said: "six strawberries" is 6, "a third of a tub" 1/3."""
    words = re.findall(r"\d+(?:\.\d+)?/\d+|\d+(?:\.\d+)?|[a-z]+", spoken.lower().replace("-", " "))
    for position, word in enumerate(words):
        following = words[position + 1] if position + 1 < len(words) else ""
        if "/" in word:
            top, bottom = (float(part) for part in word.split("/"))
            return top / bottom if bottom else 1.0
        if word == "half":
            return 0.5
        value = float(word) if word[0].isdigit() else COUNT_WORDS.get(word)
        if value is None:
            continue
        if value <= 0:
            return 1.0
        return value / PART_WORDS[following] if following in PART_WORDS else value
    return 1.0


def _unit(value: Any) -> str:
    unit = str(value or "").strip().lower()
    return "g" if unit in {"gram", "grams"} else unit


def _serving_amounts(variants: list[dict[str, Any]], unit: str, spoken: str) -> list[float]:
    """The size, in ``unit``, of each serving the food defines that the user named.

    Only servings named in ``spoken`` count ("the whole bowl", "a medium apple"): a food
    defines many sizes, and picking one the user never mentioned is still a guess. A household
    serving such as "1 small" carries no weight, so its weight comes from its calories against
    the food's per-``unit`` calories.
    """
    said = _tokens(spoken)
    density = next(
        (
            float(v["calories"]) / float(v["serving_size"])
            for v in variants
            if _unit(v.get("serving_unit")) == unit and v.get("serving_size") and v.get("calories")
        ),
        None,
    )
    amounts = []
    for v in variants:
        size = float(v.get("serving_size") or 0)
        named = f"{v.get('serving_description') or ''} {v.get('serving_unit') or ''}"
        if not size or not said & (_tokens(named) - MASS_UNITS):
            continue
        if _unit(v.get("serving_unit")) == unit:
            amounts.append(size)
        elif density and v.get("calories"):
            amounts.append(float(v["calories"]) / density / size)
    return amounts


def _match_servings(sparky: SparkyClient, match: dict[str, Any]) -> list[dict[str, Any]]:
    """Every serving the matched food defines, or an empty list when it cannot be read."""
    try:
        if match["provider_type"] == LIBRARY_PROVIDER:
            food = sparky.food(match["external_id"]) or {}
            return [food.get("default_variant") or {}]
        active = {row["provider_type"]: row["id"] for row in sparky.providers()}
        provider_id = active.get(match["provider_type"])
        food = sparky.details(match["provider_type"], match["external_id"], provider_id)
        if not food:
            found = sparky.search(
                match["provider_type"], match["name"], page_size=6, provider_id=provider_id
            )
            food = next(
                (f for f in found if str(f.get("provider_external_id")) == match["external_id"]),
                {},
            )
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not read servings for %s: %s", match.get("name"), exc)
        return []
    return [food.get("default_variant") or {}, *(food.get("variants") or [])]


def _confirmed_amounts(
    session: Session, user_id: str, match: dict[str, Any], unit: str
) -> list[float]:
    """Amounts per item the user confirmed for this food in Food review."""
    entries = session.scalars(
        select(VoiceInboxEntry)
        .where(VoiceInboxEntry.user_id == user_id, VoiceInboxEntry.status != "deleted")
        .order_by(VoiceInboxEntry.captured_at.desc())
        .limit(500)
    ).all()
    wanted = (match["provider_type"], match["external_id"])
    amounts = []
    for entry in entries:
        for proposal in entry.proposals or []:
            earlier = proposal.get("match") or {}
            if (
                proposal.get("kind") == "meal_item"
                and proposal.get("confirmed")
                and proposal.get("state") == "applied"
                and (earlier.get("provider_type"), earlier.get("external_id")) == wanted
                and _unit(proposal.get("unit")) == unit
                and proposal.get("quantity")
            ):
                amounts.append(proposal["quantity"] / spoken_count(proposal.get("spoken") or ""))
    return amounts


def guessed_amount(
    session: Session, sparky: SparkyClient, entry: VoiceInboxEntry, proposal: dict[str, Any]
) -> str | None:
    """Why a matched item's weight is a guess, or None when the amount is known."""
    unit = _unit(proposal.get("unit"))
    spoken = proposal.get("spoken") or ""
    if not proposal.get("quantity") or unit not in MASS_UNITS:
        return None
    if proposal.get("amount_source"):
        # The user's own number or their last entry of this saved food, not a chosen serving.
        return None
    if SPOKEN_AMOUNT.search(spoken.lower()):
        return None
    per_item = float(proposal["quantity"]) / spoken_count(spoken)
    known = _serving_amounts(_match_servings(sparky, proposal["match"]), unit, spoken)
    known += _confirmed_amounts(session, entry.user_id, proposal["match"], unit)
    if any(abs(per_item - amount) <= AMOUNT_TOLERANCE * amount for amount in known):
        return None
    return (
        f"Sol guessed {proposal['quantity']:g} {proposal['unit']} for “{spoken}”. "
        "Check the amount, then log it."
    )


def _entry_date(entry: VoiceInboxEntry) -> str:
    return entry.habit_day.isoformat()


def _entry_ids(sparky: SparkyClient, entry_date: str) -> set[str]:
    return {str(row.get("id")) for row in sparky.entries_on(entry_date)}


def _find_logged_entry(
    sparky: SparkyClient, entry_date: str, food_name: str, before: set[str]
) -> str | None:
    """Return the id of the diary entry that appeared for ``food_name`` since ``before``.

    SparkyFitness entries carry no creation time, so the day's ids are compared against a
    snapshot taken just before logging; an identical food logged by hand is never picked.
    """
    wanted = food_name.strip().lower()
    new = [
        row
        for row in sparky.entries_on(entry_date)
        if str(row.get("id")) not in before
        and wanted in str(row.get("food_name") or row.get("name") or "").lower()
    ]
    return str(new[-1]["id"]) if new else None


def log_meal_item(
    sparky: SparkyClient | None, entry: VoiceInboxEntry, proposal: dict[str, Any]
) -> dict[str, Any]:
    """Log a matched meal item in SparkyFitness and record the diary entry for undo."""
    if sparky is None:
        return {
            **proposal,
            "state": "needs_review",
            "state_reason": "SparkyFitness is not connected",
        }
    match = proposal.get("match")
    if not match or not proposal.get("quantity") or not proposal.get("unit"):
        reason = proposal.get("review_reason") or "no confident database match"
        return {**proposal, "state": "needs_review", "state_reason": reason}
    entry_date = _entry_date(entry)
    try:
        before = _entry_ids(sparky, entry_date)
        if match["provider_type"] == LIBRARY_PROVIDER:
            sparky.log_library_food(
                food_name=match["name"],
                quantity=proposal["quantity"],
                unit=proposal["unit"],
                meal_type=proposal["meal_type"],
                entry_date=entry_date,
            )
        else:
            sparky.log_external_food(
                food_name=match["name"],
                provider_type=match["provider_type"],
                external_id=match["external_id"],
                quantity=proposal["quantity"],
                unit=proposal["unit"],
                meal_type=proposal["meal_type"],
                entry_date=entry_date,
            )
        entry_id = _find_logged_entry(sparky, entry_date, match["name"], before)
    except SparkyError as exc:
        return {**proposal, "state": "needs_review", "state_reason": str(exc)[:200]}
    return {
        **proposal,
        "state": "applied",
        "state_reason": None if entry_id else "logged, but undo could not find the diary entry",
        "applied_ref": {"food_entry_id": entry_id, "entry_date": entry_date},
    }


def log_label_nutrition(
    sparky: SparkyClient | None,
    entry: VoiceInboxEntry,
    proposal: dict[str, Any],
    *,
    nutrition: dict[str, Any],
    quantity: float,
    unit: str,
) -> dict[str, Any]:
    """Create a food from parsed label values and log what was eaten."""
    if sparky is None:
        return {
            **proposal,
            "state": "needs_review",
            "state_reason": "SparkyFitness is not connected",
        }
    entry_date = _entry_date(entry)
    try:
        before = _entry_ids(sparky, entry_date)
        sparky.create_and_log_food(
            nutrition=nutrition,
            quantity=quantity,
            unit=unit,
            meal_type=proposal["meal_type"],
            entry_date=entry_date,
        )
        entry_id = _find_logged_entry(sparky, entry_date, nutrition["name"], before)
    except SparkyError as exc:
        return {
            **proposal,
            "state": "needs_review",
            "state_reason": f"could not log the pasted values: {str(exc)[:160]}",
        }
    custom = {
        name: nutrition[field]
        for field, name in CUSTOM_NUTRIENTS.items()
        if nutrition.get(field) is not None
    }
    if entry_id and custom:
        try:
            sparky.set_custom_nutrients(entry_id, custom)
        except SparkyError as exc:
            # The food is logged; only the extra nutrients are missing, so say so and move on.
            log.info("custom nutrients not saved for %s: %s", entry_id, exc)
    return {
        **proposal,
        "state": "applied",
        "state_reason": None,
        "label_nutrition": nutrition,
        "applied_ref": {"food_entry_id": entry_id, "entry_date": entry_date},
    }


def log_web_meal_item(
    sparky: SparkyClient | None, entry: VoiceInboxEntry, proposal: dict[str, Any]
) -> dict[str, Any]:
    """Log values the PC read from a web page; the source link stays on the proposal."""
    web = proposal["web_nutrition"]
    logged = log_label_nutrition(
        sparky,
        entry,
        proposal,
        nutrition=web["nutrition"],
        quantity=web["quantity"],
        unit=web["unit"],
    )
    if logged["state"] == "applied":
        logged["source"] = "web"
        logged["state_reason"] = f"from the web: {web['source_url'][:200]}"
    return logged


def undo_meal_item(sparky: SparkyClient | None, proposal: dict[str, Any]) -> None:
    entry_id = (proposal.get("applied_ref") or {}).get("food_entry_id")
    if not entry_id:
        raise DomainError(409, "this meal item has no diary entry to remove")
    if sparky is None:
        raise DomainError(503, "SparkyFitness is not connected")
    try:
        sparky.delete_entry(entry_id)
    except SparkyError as exc:
        raise DomainError(502, str(exc)[:200]) from exc


# --- Food review queue ----------------------------------------------------------------


def review_items(session: Session, user_id: str) -> list[dict[str, Any]]:
    entries = session.scalars(
        select(VoiceInboxEntry)
        .where(VoiceInboxEntry.user_id == user_id, VoiceInboxEntry.status != "deleted")
        .order_by(VoiceInboxEntry.captured_at.desc())
        .limit(200)
    ).all()
    items = []
    for entry in entries:
        for index, proposal in enumerate(entry.proposals or []):
            if proposal.get("kind") == "meal_item" and proposal.get("state") in REVIEW_STATES:
                items.append(
                    {
                        "entry_id": str(entry.id),
                        "index": index,
                        "captured_at": entry.captured_at,
                        "habit_day": entry.habit_day,
                        "meal_type": proposal.get("meal_type"),
                        "spoken": proposal.get("spoken"),
                        "state": proposal.get("state"),
                        "state_reason": proposal.get("state_reason"),
                        "match": proposal.get("match"),
                        "quantity": proposal.get("quantity"),
                        "unit": proposal.get("unit"),
                        "candidates": proposal.get("candidates") or [],
                    }
                )
    return items


def submit_label(entry: VoiceInboxEntry, index: int, text: str) -> dict[str, Any]:
    proposal = entry.proposals[index]
    if proposal.get("kind") != "meal_item":
        raise DomainError(422, "only meal items take pasted nutrition")
    if proposal.get("state") not in {"needs_review", "parsing"}:
        raise DomainError(409, "this meal item is not waiting for review")
    return {
        **proposal,
        "state": "parsing",
        "state_reason": "waiting for the PC to read the pasted values",
        "label_text": text,
        "label_lease_until": None,
    }


def lease_label_job(
    session: Session, user_id: str, *, now: datetime | None = None
) -> tuple[VoiceInboxEntry, int] | None:
    """Claim the oldest pasted label waiting for the PC (or one whose lease expired)."""
    now = now or system_now()
    entries = session.scalars(
        select(VoiceInboxEntry)
        .where(VoiceInboxEntry.user_id == user_id, VoiceInboxEntry.status == "review_required")
        .order_by(VoiceInboxEntry.captured_at)
        .with_for_update(skip_locked=True)
    ).all()
    for entry in entries:
        for index, proposal in enumerate(entry.proposals or []):
            if proposal.get("kind") != "meal_item":
                continue
            lease = proposal.get("label_lease_until")
            expired = proposal.get("state") == "label_leased" and (
                not lease or datetime.fromisoformat(lease) <= now
            )
            if proposal.get("state") == "parsing" or expired:
                proposals = list(entry.proposals)
                proposals[index] = {
                    **proposal,
                    "state": "label_leased",
                    "label_lease_until": (now + LABEL_LEASE).isoformat(),
                }
                entry.proposals = proposals
                return entry, index
    return None


# --- Daily totals (read-only) ------------------------------------------------------------

MACROS = ("calories", "protein", "carbs", "fat")
# Label nutrients shown per item on the Meals page: field name -> SparkyFitness entry key.
ITEM_NUTRIENTS = {
    "fiber": "dietary_fiber",
    "sugar": "sugars",
    "saturated_fat": "saturated_fat",
    "sodium": "sodium",
}
MEAL_ORDER = ("breakfast", "lunch", "dinner", "snacks")


def _number(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _rounded(values: dict[str, float]) -> dict[str, float]:
    return {
        key: round(value) if key == "calories" else round(value, 1) for key, value in values.items()
    }


def _day_item(entry: dict[str, Any], meal: str, scale: float) -> dict[str, Any]:
    """One diary entry with the amounts actually eaten (values scaled from per-serving)."""
    eaten = _rounded({key: _number(entry.get(key)) * scale for key in MACROS})
    for field, key in ITEM_NUTRIENTS.items():
        value = entry.get(key)
        eaten[field] = None if value is None else round(_number(value) * scale, 1)
    return {
        "id": str(entry.get("id") or ""),
        "meal_type": meal,
        "name": str(entry.get("food_name") or "Food")[:300],
        "brand": entry.get("brand_name") or None,
        "quantity": round(_number(entry.get("quantity")), 2),
        "unit": str(entry.get("unit") or "")[:60],
        **eaten,
    }


def day_nutrition(sparky: SparkyClient | None, entry_date: str) -> dict[str, Any]:
    """Calories and macros logged in SparkyFitness for one day, plus that day's goals.

    Entries store values per ``serving_size`` and the amount eaten as ``quantity``, the same
    scaling SparkyFitness's own diary uses. A SparkyFitness outage is reported in the result
    rather than raised, so the dashboard keeps working without it.
    """
    result: dict[str, Any] = {
        "day": entry_date,
        "available": False,
        "reason": None,
        "totals": None,
        "goals": None,
        "meals": [],
        "items": [],
        "entry_count": 0,
    }
    if sparky is None:
        result["reason"] = "SparkyFitness is not connected"
        return result
    try:
        entries = sparky.entries_on(entry_date)
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not read SparkyFitness entries for %s: %s", entry_date, exc)
        result["reason"] = "SparkyFitness is unavailable"
        return result

    totals = dict.fromkeys(MACROS, 0.0)
    meals: dict[str, float] = {}
    items = []
    for entry in entries:
        scale = _number(entry.get("quantity")) / (_number(entry.get("serving_size")) or 100)
        for key in MACROS:
            totals[key] += _number(entry.get(key)) * scale
        meal = str(entry.get("meal_type") or "other").lower()
        meals[meal] = meals.get(meal, 0.0) + _number(entry.get("calories")) * scale
        items.append(_day_item(entry, meal, scale))
    rank = {name: index for index, name in enumerate(MEAL_ORDER)}
    # Stable sort: within a meal, items keep SparkyFitness's diary order.
    items.sort(key=lambda item: rank.get(item["meal_type"], len(MEAL_ORDER)))

    goals = None
    try:
        raw = sparky.goals_on(entry_date)
        if _number(raw.get("calories")) > 0:
            goals = _rounded({key: _number(raw.get(key)) for key in MACROS})
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not read SparkyFitness goals for %s: %s", entry_date, exc)

    result.update(
        available=True,
        totals=_rounded(totals),
        goals=goals,
        meals=[{"meal_type": name, "calories": round(value)} for name, value in meals.items()],
        items=items,
        entry_count=len(entries),
    )
    return result


# --- A week of food against the goals (read-only, for Week in review) -------------------
# A day counts only once it is logged (one entry or more) and over: an unlogged day is a gap,
# never a miss, and today is left out until it ends. Protein is met at the goal or above;
# calories count when within CALORIE_BAND of the goal either way. Goals are the week's last
# day's (one read; SparkyFitness goals rarely change).

CALORIE_BAND = 0.10


def _day_totals(entries: list[dict[str, Any]]) -> dict[str, dict[str, float]]:
    """Calories and protein eaten per diary day, scaled the way ``day_nutrition`` scales."""
    out: dict[str, dict[str, float]] = {}
    for entry in entries:
        day = str(entry.get("entry_date") or "")[:10]
        if not day:
            continue
        scale = _number(entry.get("quantity")) / (_number(entry.get("serving_size")) or 100)
        totals = out.setdefault(day, {"calories": 0.0, "protein": 0.0, "entries": 0})
        totals["calories"] += _number(entry.get("calories")) * scale
        totals["protein"] += _number(entry.get("protein")) * scale
        totals["entries"] += 1
    return out


def food_adherence(days: list[dict[str, Any]], goals: dict[str, float] | None) -> dict[str, Any]:
    """Logged days, and on those how many met protein and landed calories in the band."""
    counted = [d for d in days if d["logged"] and d["complete"]]
    n = len(counted)
    protein_goal = (goals or {}).get("protein") or 0
    calorie_goal = (goals or {}).get("calories") or 0
    band = calorie_goal * CALORIE_BAND
    return {
        "days": sum(1 for d in days if d["complete"]),
        "logged_days": n,
        "protein_met_days": (
            sum(1 for d in counted if d["protein"] >= protein_goal) if protein_goal else None
        ),
        "calories_in_band_days": (
            sum(1 for d in counted if abs(d["calories"] - calorie_goal) <= band)
            if calorie_goal
            else None
        ),
        "average_protein": round(sum(d["protein"] for d in counted) / n, 1) if n else None,
        "average_calories": round(sum(d["calories"] for d in counted) / n) if n else None,
    }


def food_week(sparky: SparkyClient | None, day: date, current_day: date) -> dict[str, Any]:
    """The Monday-to-Sunday week holding ``day``, day by day, with the week before's summary."""
    start = day - timedelta(days=day.weekday())
    end = start + timedelta(days=6)
    before = start - timedelta(days=7)
    result: dict[str, Any] = {
        "start": start,
        "end": end,
        "available": False,
        "reason": None,
        "goals": None,
        "calorie_band": CALORIE_BAND,
        "days": [],
        "summary": None,
        "previous": None,
    }
    if sparky is None:
        result["reason"] = "SparkyFitness is not connected"
        return result
    last = min(end, current_day)
    try:
        totals = _day_totals(sparky.entries_between(before.isoformat(), last.isoformat()))
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not read SparkyFitness entries for %s to %s: %s", before, last, exc)
        result["reason"] = "SparkyFitness is unavailable"
        return result
    goals = None
    try:
        raw = sparky.goals_on(last.isoformat())
        if _number(raw.get("calories")) > 0:
            goals = _rounded({key: _number(raw.get(key)) for key in ("calories", "protein")})
    except (SparkyError, OSError, ValueError) as exc:
        log.info("could not read SparkyFitness goals for %s: %s", last, exc)

    def week_days(first: date) -> list[dict[str, Any]]:
        rows = []
        for offset in range(7):
            on = first + timedelta(days=offset)
            got = totals.get(on.isoformat())
            rows.append(
                {
                    "day": on,
                    "logged": bool(got and got["entries"]),
                    "complete": on < current_day,
                    "calories": round(got["calories"]) if got else 0,
                    "protein": round(got["protein"], 1) if got else 0.0,
                }
            )
        return rows

    days = week_days(start)
    result.update(
        available=True,
        goals=goals,
        days=days,
        summary=food_adherence(days, goals),
        previous={"start": before, "summary": food_adherence(week_days(before), goals)},
    )
    return result
