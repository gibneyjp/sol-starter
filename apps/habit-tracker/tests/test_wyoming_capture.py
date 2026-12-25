from __future__ import annotations

import asyncio
import hashlib
import io
import math
import sys
import wave
from array import array
from pathlib import Path

from sqlalchemy import select
from wyoming.asr import Transcribe, Transcript
from wyoming.audio import AudioChunk, AudioStart, AudioStop
from wyoming.error import Error
from wyoming.event import Event
from wyoming.info import Describe, Info

from app.models import VoiceInboxEntry
from app.wyoming_capture import CaptureHandler

RATE, WIDTH, CHANNELS = 16000, 2, 1


def speech(seconds: float, amplitude: int = 3000, offset: int = 0) -> bytes:
    """A 220 Hz tone standing in for speech: 16-bit little-endian mono at RATE."""
    count = int(RATE * seconds)
    samples = array(
        "h",
        (int(amplitude * math.sin(2 * math.pi * 220 * i / RATE)) + offset for i in range(count)),
    )
    if sys.byteorder == "big":
        samples.byteswap()
    return samples.tobytes()


class RecordingHandler(CaptureHandler):
    """Collects replies instead of writing them to a socket."""

    def __init__(self, settings, session_factory) -> None:
        super().__init__(None, None, settings=settings, session_factory=session_factory)
        self.sent: list[Event] = []

    async def write_event(self, event: Event) -> None:
        self.sent.append(event)


def send(handler: CaptureHandler, *events: Event) -> None:
    async def run() -> None:
        for event in events:
            assert await handler.handle_event(event)

    asyncio.run(run())


def recording(pcm: bytes, *, chunk: int = 3200) -> list[Event]:
    events = [
        Transcribe(language="en").event(),
        AudioStart(rate=RATE, width=WIDTH, channels=CHANNELS).event(),
    ]
    for offset in range(0, len(pcm), chunk):
        events.append(
            AudioChunk(
                rate=RATE, width=WIDTH, channels=CHANNELS, audio=pcm[offset : offset + chunk]
            ).event()
        )
    events.append(AudioStop().event())
    return events


def test_describe_advertises_an_english_speech_to_text_engine(settings, session_factory):
    handler = RecordingHandler(settings, session_factory)
    send(handler, Describe().event())
    info = Info.from_event(handler.sent[0])
    assert [program.name for program in info.asr] == ["sol-capture"]
    assert info.asr[0].models[0].languages == ["en"]


def test_recording_is_queued_as_wav_and_answered_with_the_reply(settings, session_factory):
    pcm = bytes(range(256)) * 250  # two seconds of 16 kHz, 16-bit mono audio
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(pcm))

    assert Transcript.from_event(handler.sent[-1]).text == "sol capture saved"
    with session_factory() as session:
        entry = session.scalars(select(VoiceInboxEntry)).one()
    assert entry.status == "queued"
    assert entry.content_type == "audio/wav"
    assert entry.duration_ms == 2000
    stored = (Path(settings.inbox_dir) / entry.audio_filename).read_bytes()
    assert entry.sha256 == hashlib.sha256(stored).hexdigest()
    with wave.open(io.BytesIO(stored)) as wav_file:
        assert (wav_file.getframerate(), wav_file.getsampwidth(), wav_file.getnchannels()) == (
            RATE,
            WIDTH,
            CHANNELS,
        )
        assert wav_file.readframes(wav_file.getnframes()) == pcm


def test_each_recording_on_one_connection_is_a_separate_entry(settings, session_factory):
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(speech(2)), *recording(speech(2, offset=1)))
    with session_factory() as session:
        assert len(session.scalars(select(VoiceInboxEntry)).all()) == 2


def test_oversized_recording_is_rejected_and_leaves_nothing(settings, session_factory):
    settings.inbox_max_bytes = 2048
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(b"\x00" * 4000))

    error = Error.from_event(handler.sent[-1])
    assert error.code == "too_large"
    with session_factory() as session:
        assert session.scalars(select(VoiceInboxEntry)).all() == []
    inbox = Path(settings.inbox_dir)
    assert not inbox.exists() or list(inbox.iterdir()) == []


def test_empty_recording_is_rejected(settings, session_factory):
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(b""))
    assert Error.from_event(handler.sent[-1]).code == "empty"


def test_save_failure_is_reported_without_a_queued_entry(settings, session_factory, monkeypatch):
    def broken(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr("app.wyoming_capture.save_capture", broken)
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(speech(2)))
    assert Error.from_event(handler.sent[-1]).code == "save_failed"
    with session_factory() as session:
        assert session.scalars(select(VoiceInboxEntry)).all() == []


def test_short_clips_are_refused_with_the_too_short_reply(settings, session_factory, capsys):
    """A clip too short to hold speech must not be confirmed as saved."""
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(speech(0.5)), *recording(speech(1.4)))
    replies = [Transcript.from_event(event).text for event in handler.sent]
    assert replies == ["sol capture too short", "sol capture too short"]
    with session_factory() as session:
        assert session.scalars(select(VoiceInboxEntry)).all() == []
    assert '"reason": "too_short"' in capsys.readouterr().out


def test_silent_clips_are_refused_but_quiet_speech_is_kept(settings, session_factory):
    handler = RecordingHandler(settings, session_factory)
    silence = b"\x00\x00" * int(RATE * 2.8)
    send(handler, *recording(silence))
    assert Transcript.from_event(handler.sent[-1]).text == "sol capture too short"
    # Quiet speech (about -40 dBFS) is far above the floor.
    send(handler, *recording(speech(2, amplitude=300)))
    assert Transcript.from_event(handler.sent[-1]).text == "sol capture saved"
    with session_factory() as session:
        assert len(session.scalars(select(VoiceInboxEntry)).all()) == 1


def test_short_clip_limits_follow_settings(settings, session_factory):
    settings.capture_min_seconds = 0
    settings.capture_min_rms = 0
    settings.capture_too_short_reply = "sol capture tiny"
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(speech(0.2)))
    assert Transcript.from_event(handler.sent[-1]).text == "sol capture saved"


def test_short_clip_check_runs_off_the_event_loop(settings, session_factory, monkeypatch):
    import threading

    from app import wyoming_capture

    seen = []
    real = wyoming_capture.too_short_reason

    def recording_thread(*args, **kwargs):
        seen.append(threading.current_thread() is threading.main_thread())
        return real(*args, **kwargs)

    monkeypatch.setattr(wyoming_capture, "too_short_reason", recording_thread)
    handler = RecordingHandler(settings, session_factory)
    send(handler, *recording(speech(2)))
    assert seen == [False]
