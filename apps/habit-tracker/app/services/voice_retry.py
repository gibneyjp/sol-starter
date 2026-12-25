"""Re-run a Voice Inbox recording through the current PC pipeline without double-logging.

A retry puts the entry back in the queue and parks its current proposals in
``processor_metadata["previous_proposals"]``. When the worker completes it again, proposals that
were already applied, noted, or dismissed are kept as they were, new proposals that repeat them are
dropped, and only the rest go through auto-apply. Idempotency keys carry the retry number so a new
habit completion can never collide with one from an earlier run.
"""

from __future__ import annotations

import re
from typing import Any

from app.models import VoiceInboxEntry
from app.services.actions import DomainError

RETRYABLE_STATUSES = {"transcribed", "review_required", "failed"}
SETTLED_STATES = {"applied", "noted", "dismissed"}
BUSY_STATES = {"parsing", "label_leased"}
WORD = re.compile(r"[a-z0-9]+")
FILLER = {"a", "an", "the", "of", "and", "i", "had", "ate", "my", "some", "another", "that"}


def start_retry(entry: VoiceInboxEntry) -> None:
    if entry.status not in RETRYABLE_STATUSES:
        raise DomainError(409, f"a recording that is {entry.status} cannot be retried")
    if any(p.get("state") in BUSY_STATES for p in entry.proposals or []):
        raise DomainError(409, "wait until the pasted label has been read")
    meta = dict(entry.processor_metadata or {})
    meta["previous_proposals"] = list(entry.proposals or [])
    meta["retry_count"] = int(meta.get("retry_count", 0)) + 1
    entry.processor_metadata = meta
    entry.proposals = []
    entry.status = "queued"
    entry.attempt_count = 0
    entry.error_message = None
    entry.lease_token_sha256 = None
    entry.lease_expires_at = None


def _words(text: Any) -> set[str]:
    return {w for w in WORD.findall(str(text or "").lower()) if w not in FILLER}


def _same_item(new: dict[str, Any], old: dict[str, Any]) -> bool:
    if new.get("kind") != old.get("kind"):
        return False
    kind = new.get("kind")
    if kind == "habit_completion":
        return str(new.get("habit_name")).lower() == str(old.get("habit_name")).lower()
    if kind == "routine_step_completion":
        return (new.get("routine_name"), new.get("step_name")) == (
            old.get("routine_name"),
            old.get("step_name"),
        )
    if kind == "task_completion":
        return new.get("task_id") == old.get("task_id")
    if kind == "task":
        a, b = _words(new.get("title")), _words(old.get("title"))
        return bool(a and b) and len(a & b) / len(a | b) >= 0.5
    if kind == "meal_item":
        new_match, old_match = new.get("match") or {}, old.get("match") or {}
        if new_match.get("external_id") and new_match.get("external_id") == old_match.get(
            "external_id"
        ):
            return True
        a, b = _words(new.get("spoken")), _words(old.get("spoken"))
    else:
        a, b = _words(new.get("text") or new.get("evidence")), _words(old.get("text"))
    return bool(a and b) and len(a & b) / len(a | b) >= 0.5


def split_for_retry(
    previous: list[dict[str, Any]], new: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (kept earlier proposals, new proposals that still need auto-apply)."""
    kept = [p for p in previous if p.get("state") in SETTLED_STATES]
    fresh = [p for p in new if not any(_same_item(p, old) for old in kept)]
    return kept, fresh
