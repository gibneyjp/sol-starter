"""Wyoming speech-to-text endpoint that queues recordings in the voice inbox.

Home Assistant's Wyoming integration treats this service as a speech-to-text engine. Instead of
transcribing, it saves each recording as WAV in the voice inbox, exactly like a capture from the
dashboard, and answers with a fixed phrase that a Home Assistant automation turns into a spoken
confirmation. The PC voice worker transcribes and routes the recording later, so a capture is
never lost when the PC is off.

A clip too short to hold a request, or with essentially no signal (a raised wrist that stopped
at once), is not saved: it answers with the too-short phrase instead, so the watch says to try
again rather than "Saved to Sol" for something the transcriber will find empty.
"""

from __future__ import annotations

import asyncio
import io
import json
import math
import sys
import wave
from array import array
from datetime import UTC, datetime
from functools import partial

from sqlalchemy.orm import Session, sessionmaker
from wyoming.asr import Transcribe, Transcript
from wyoming.audio import AudioChunk, AudioStart, AudioStop
from wyoming.error import Error
from wyoming.event import Event
from wyoming.info import AsrModel, AsrProgram, Attribution, Describe, Info
from wyoming.server import AsyncEventHandler, AsyncServer

from app import __version__
from app.config import Settings
from app.db import build_engine, build_session_factory
from app.services.inbox import CaptureTooLarge, save_capture

WAV_HEADER_BYTES = 44
ATTRIBUTION = Attribution(name="Sol", url="https://github.com/gibneyjp/sol-starter")


def log(event: str, **values: object) -> None:
    print(
        json.dumps({"event": event, "timestamp": datetime.now(UTC).isoformat(), **values}),
        flush=True,
    )


def capture_info() -> Info:
    return Info(
        asr=[
            AsrProgram(
                name="sol-capture",
                attribution=ATTRIBUTION,
                installed=True,
                description="Saves recordings to the Sol voice inbox",
                version=__version__,
                models=[
                    AsrModel(
                        name="sol-voice-inbox",
                        attribution=ATTRIBUTION,
                        installed=True,
                        description="Queued for the Sol voice worker",
                        version=__version__,
                        languages=["en"],
                    )
                ],
            )
        ]
    )


def to_wav(pcm: bytes, *, rate: int, width: int, channels: int) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav_file:
        wav_file.setframerate(rate)
        wav_file.setsampwidth(width)
        wav_file.setnchannels(channels)
        wav_file.writeframes(pcm)
    return buffer.getvalue()


def pcm_rms(pcm: bytes, *, width: int) -> float | None:
    """Root mean square of 16-bit little-endian PCM (Wyoming's format), None for other widths."""
    if width != 2 or len(pcm) < 2:
        return None
    samples = array("h")
    samples.frombytes(pcm[: len(pcm) - len(pcm) % 2])
    if sys.byteorder == "big":
        samples.byteswap()
    return math.sqrt(sum(value * value for value in samples) / len(samples))


def too_short_reason(pcm: bytes, fmt: AudioStart, settings: Settings) -> str | None:
    """Why a recording is not worth saving, or None to save it."""
    bytes_per_second = fmt.rate * fmt.width * fmt.channels
    if len(pcm) < settings.capture_min_seconds * bytes_per_second:
        return "too_short"
    rms = pcm_rms(pcm, width=fmt.width)
    if rms is not None and rms < settings.capture_min_rms:
        return "silent"
    return None


class CaptureHandler(AsyncEventHandler):
    """One Home Assistant connection; each AudioStart to AudioStop is one capture."""

    def __init__(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
        *,
        settings: Settings,
        session_factory: sessionmaker[Session],
    ) -> None:
        super().__init__(reader, writer)
        self.settings = settings
        self.session_factory = session_factory
        self._reset()

    def _reset(self) -> None:
        self.audio_format: AudioStart | None = None
        self.pcm = bytearray()
        self.too_large = False
        self.started_at: datetime | None = None

    async def handle_event(self, event: Event) -> bool:
        if Describe.is_type(event.type):
            await self.write_event(capture_info().event())
        elif Transcribe.is_type(event.type):
            self._reset()
        elif AudioStart.is_type(event.type):
            self._reset()
            self.audio_format = AudioStart.from_event(event)
            self.started_at = datetime.now(UTC)
        elif AudioChunk.is_type(event.type):
            if self.audio_format is None:
                self.audio_format = AudioStart.from_event(event)
                self.started_at = datetime.now(UTC)
            if not self.too_large:
                self.pcm.extend(AudioChunk.from_event(event).audio)
                if WAV_HEADER_BYTES + len(self.pcm) > self.settings.inbox_max_bytes:
                    # Keep reading so the stream ends cleanly, but hold no more audio.
                    self.too_large = True
                    self.pcm.clear()
        elif AudioStop.is_type(event.type):
            await self._finish()
            self._reset()
        return True

    async def _finish(self) -> None:
        if self.too_large:
            log("capture_rejected", reason="too_large")
            await self.write_event(
                Error(text="Recording is too long for the Sol inbox.", code="too_large").event()
            )
            return
        if self.audio_format is None or not self.pcm:
            log("capture_rejected", reason="empty")
            await self.write_event(Error(text="No audio was received.", code="empty").event())
            return

        fmt = self.audio_format
        bytes_per_second = fmt.rate * fmt.width * fmt.channels
        # Pure-Python maths over up to the 6 MB cap: keep it off the event loop.
        reason = await asyncio.to_thread(too_short_reason, bytes(self.pcm), fmt, self.settings)
        if reason is not None:
            log(
                "capture_rejected",
                reason=reason,
                duration_ms=len(self.pcm) * 1000 // bytes_per_second,
            )
            await self.write_event(Transcript(text=self.settings.capture_too_short_reply).event())
            return
        audio = to_wav(bytes(self.pcm), rate=fmt.rate, width=fmt.width, channels=fmt.channels)
        try:
            entry = await asyncio.to_thread(
                partial(
                    self._save,
                    audio=audio,
                    captured_at=self.started_at,
                    duration_ms=len(self.pcm) * 1000 // bytes_per_second,
                )
            )
        except CaptureTooLarge:
            log("capture_rejected", reason="too_large")
            await self.write_event(
                Error(text="Recording is too long for the Sol inbox.", code="too_large").event()
            )
            return
        except Exception as exc:  # noqa: BLE001 - report every failure to Home Assistant
            log("capture_error", error_type=type(exc).__name__, error=str(exc))
            await self.write_event(
                Error(text="Sol could not save the recording.", code="save_failed").event()
            )
            return
        log("capture_saved", entry_id=str(entry.id), size_bytes=entry.size_bytes)
        await self.write_event(Transcript(text=self.settings.capture_reply).event())

    def _save(self, *, audio: bytes, captured_at: datetime | None, duration_ms: int):
        with self.session_factory() as session:
            return save_capture(
                session,
                self.settings,
                audio=audio,
                content_type="audio/wav",
                captured_at=captured_at,
                duration_ms=duration_ms,
            )


async def serve(settings: Settings, session_factory: sessionmaker[Session]) -> None:
    server = AsyncServer.from_uri(settings.capture_uri)
    log("capture_listening", uri=settings.capture_uri)
    await server.run(partial(CaptureHandler, settings=settings, session_factory=session_factory))


def run() -> None:
    settings = Settings()
    settings.validate_runtime()
    factory = build_session_factory(build_engine(settings))
    asyncio.run(serve(settings, factory))


if __name__ == "__main__":
    run()
