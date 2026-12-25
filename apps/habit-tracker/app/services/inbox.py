"""Durable storage for captures waiting in the local voice inbox.

Voice notes are audio files. Typed messages (the Sol app's chat) share the same queue without a
schema change: their ``content_type`` is ``text/plain``, the text is the transcript from the
start, and ``audio_filename`` is a synthetic, unique name that is never written or opened (it
also carries the idempotency key, so the unique constraint turns a repeated send into the same
entry). ``size_bytes`` and ``sha256`` describe the UTF-8 text.
"""

from __future__ import annotations

import hashlib
import os
import uuid
from datetime import datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.clock import system_now
from app.config import Settings
from app.models import VoiceInboxEntry
from app.services.habit_day import operational_date

AUDIO_EXTENSIONS = {
    "audio/webm": "webm",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/3gpp": "3gp",
    "audio/3gpp2": "3g2",
}


TEXT_CONTENT_TYPE = "text/plain"
TEXT_MAX_CHARS = 4000


def is_text_entry(entry: VoiceInboxEntry) -> bool:
    """True for a typed message, which has no audio file to open."""
    return entry.content_type.split(";", 1)[0].strip().lower() == TEXT_CONTENT_TYPE


class EmptyCapture(ValueError):
    """The capture held no audio."""


class CaptureTooLarge(ValueError):
    """The capture is larger than the configured inbox limit."""


def save_capture(
    session: Session,
    settings: Settings,
    *,
    audio: bytes,
    content_type: str,
    captured_at: datetime | None = None,
    duration_ms: int | None = None,
) -> VoiceInboxEntry:
    """Write one capture to the inbox directory and queue it for the voice worker.

    The file is fsynced and renamed into place before the row is committed, and both are removed
    if either step fails, so a queued entry always has its audio and no audio is left orphaned.
    """
    if not audio:
        raise EmptyCapture("audio capture is empty")
    if len(audio) > settings.inbox_max_bytes:
        raise CaptureTooLarge("audio capture is too large")

    captured_at = captured_at or system_now()
    media_type = content_type.split(";", 1)[0].strip().lower()
    entry_id = uuid.uuid4()
    filename = f"{entry_id}.{AUDIO_EXTENSIONS[media_type]}"
    inbox_dir = Path(settings.inbox_dir)
    inbox_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    final_path = inbox_dir / filename
    temporary_path = inbox_dir / f".{filename}.uploading"
    entry = VoiceInboxEntry(
        id=entry_id,
        user_id=settings.owner_id,
        captured_at=captured_at,
        habit_day=operational_date(
            captured_at,
            timezone=settings.timezone,
            rollover_time=settings.habit_day_rollover_time,
        ),
        content_type=content_type,
        audio_filename=filename,
        size_bytes=len(audio),
        sha256=hashlib.sha256(audio).hexdigest(),
        duration_ms=duration_ms,
        status="queued",
        proposals=[],
    )
    try:
        with temporary_path.open("xb") as audio_file:
            audio_file.write(audio)
            audio_file.flush()
            os.fsync(audio_file.fileno())
        temporary_path.chmod(0o600)
        os.replace(temporary_path, final_path)
        session.add(entry)
        session.commit()
        session.refresh(entry)
    except Exception:
        session.rollback()
        temporary_path.unlink(missing_ok=True)
        final_path.unlink(missing_ok=True)
        raise
    return entry


def save_text_capture(
    session: Session,
    settings: Settings,
    *,
    text: str,
    captured_at: datetime | None = None,
    idempotency_key: str | None = None,
) -> VoiceInboxEntry:
    """Queue one typed message for routing only (no audio, no transcription).

    With an idempotency key, sending the same message again returns the entry already saved.
    """
    text = text.strip()
    if not text:
        raise EmptyCapture("message is empty")
    if len(text) > TEXT_MAX_CHARS:
        raise CaptureTooLarge("message is too long")
    entry_id = uuid.uuid4()
    if idempotency_key:
        digest = hashlib.sha256(f"{settings.owner_id}:{idempotency_key}".encode()).hexdigest()
        filename = f"text-{digest[:48]}.txt"
        existing = session.scalar(
            select(VoiceInboxEntry).where(VoiceInboxEntry.audio_filename == filename)
        )
        if existing is not None and existing.user_id == settings.owner_id:
            return existing
    else:
        filename = f"text-{entry_id}.txt"
    captured_at = captured_at or system_now()
    encoded = text.encode("utf-8")
    entry = VoiceInboxEntry(
        id=entry_id,
        user_id=settings.owner_id,
        captured_at=captured_at,
        habit_day=operational_date(
            captured_at,
            timezone=settings.timezone,
            rollover_time=settings.habit_day_rollover_time,
        ),
        content_type=TEXT_CONTENT_TYPE,
        audio_filename=filename,
        size_bytes=len(encoded),
        sha256=hashlib.sha256(encoded).hexdigest(),
        duration_ms=None,
        status="queued",
        transcript=text,
        proposals=[],
    )
    session.add(entry)
    try:
        session.commit()
    except IntegrityError:
        # The same key sent twice at once: the other request saved it first.
        session.rollback()
        existing = session.scalar(
            select(VoiceInboxEntry).where(VoiceInboxEntry.audio_filename == filename)
        )
        if existing is None or existing.user_id != settings.owner_id:
            raise
        return existing
    session.refresh(entry)
    return entry
