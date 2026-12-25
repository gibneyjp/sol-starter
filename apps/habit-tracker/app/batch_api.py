"""Several reads in one request, answered one after another.

The Sol app's dashboard is more than a dozen reads. Sent all at once to one worker they queue behind
each other, and on a small server the last one answers much later than the same reads run in turn.
``GET /api/v1/batch?path=...&path=...`` runs each read through the app itself, in order, and
returns every answer as it would have been sent: the same routes, the same checks, the same JSON.

Only GET, only this API's own read paths, and each inner request carries the caller's own
Authorization header, so a batch can read nothing its caller could not read directly.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

router = APIRouter(prefix="/api/v1", tags=["batch"])
log = logging.getLogger(__name__)

MAX_PATHS = 24
_PREFIX = "/api/v1/"
# Never through a batch: the batch itself, the worker's routes (their own token), and the
# export downloads (large, and not JSON).
_REFUSED = ("batch", "worker/", "export")


async def _get(request: Request, path: str) -> tuple[int, bytes]:
    """One GET through the whole app (middleware included); the status and the JSON body.

    An empty answer or one that is not JSON comes back as ``null``.
    """
    route, _, query = path.partition("?")
    target = _PREFIX + route.lstrip("/")
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": request.url.scheme,
        "path": target,
        "raw_path": target.encode(),
        "query_string": query.encode(),
        "root_path": "",
        "headers": [
            (b"accept", b"application/json"),
            (b"authorization", request.headers.get("authorization", "").encode()),
        ],
        "client": request.scope.get("client"),
        "server": request.scope.get("server"),
    }
    status = 500
    is_json = False
    body = bytearray()
    done = asyncio.Event()
    sent_request = False

    async def receive() -> dict:
        nonlocal sent_request
        if not sent_request:
            sent_request = True
            return {"type": "http.request", "body": b"", "more_body": False}
        await done.wait()
        return {"type": "http.disconnect"}

    async def send(message: dict) -> None:
        nonlocal status, is_json
        if message["type"] == "http.response.start":
            status = message["status"]
            kinds = [v for k, v in message.get("headers", []) if k.lower() == b"content-type"]
            is_json = bool(kinds) and kinds[0].startswith(b"application/json")
        elif message["type"] == "http.response.body":
            body.extend(message.get("body", b""))
            if not message.get("more_body"):
                done.set()

    try:
        await request.app(scope, receive, send)
    except Exception:
        # The app's error middleware answers 500 and then raises again; keep it to this slot so
        # one read that crashes does not fail the whole batch (and the whole dashboard).
        log.exception("batched read failed: %s", route[:80])
        return 500, b'{"detail":"read failed"}'
    finally:
        done.set()
    return status, bytes(body) if is_json and body else b"null"


@router.get("/batch")
async def batch(
    request: Request,
    path: Annotated[list[str], Query(min_length=1, max_length=MAX_PATHS)],
) -> Response:
    """Each ``path`` (relative to ``/api/v1/``, query included) read in order.

    Answers ``{"results": [{"status": 200, "body": ...}, ...]}`` in the order asked. One read
    failing does not fail the others: its own status and error body are in its slot.
    """
    for item in path:
        route = item.partition("?")[0].lstrip("/")
        if not route or ".." in route or "//" in item or route.startswith(_REFUSED):
            raise HTTPException(status_code=422, detail=f"not a batchable read: {item[:80]}")
    parts: list[bytes] = []
    for item in path:
        status, body = await _get(request, item)
        parts.append(b'{"status":%d,"body":%s}' % (status, body))
    return Response(
        content=b'{"results":[' + b",".join(parts) + b"]}", media_type="application/json"
    )
