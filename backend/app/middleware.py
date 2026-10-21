"""HTTP middleware: the CSRF header check, the request-body guard, and the catch-all for unexpected errors.

CSRF (API contract section 1.7): every state-changing request must carry `X-Requested-With: aura-economics`. A form
on another site cannot set that header, and a cross-origin fetch that sets it needs a CORS preflight, which the CORS
policy refuses for unknown origins.
"""

from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.errors import error_response, log, unexpected_error_response

CSRF_HEADER = b"x-requested-with"
CSRF_VALUE = b"aura-economics"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


class CsrfHeaderMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] not in SAFE_METHODS:
            headers = dict(scope["headers"])
            if headers.get(CSRF_HEADER) != CSRF_VALUE:
                response = error_response(
                    403, "csrf_failed", "This request was blocked because it did not come from the Aura Economics app."
                )
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)


MAX_BODY_BYTES = 64 * 1024  # the largest real body (a 1,000-character chat message) is a few kilobytes
BODY_METHODS = {"POST", "PUT", "PATCH"}


class RequestBodyGuardMiddleware:
    """Request bodies must be JSON (415 unsupported_media_type) and small (413 payload_too_large)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] not in BODY_METHODS:
            await self.app(scope, receive, send)
            return
        headers = dict(scope["headers"])
        length = headers.get(b"content-length")
        has_body = (length is not None and length != b"0") or b"chunked" in headers.get(b"transfer-encoding", b"")
        if has_body:
            if length is not None and (not length.isdigit() or int(length) > MAX_BODY_BYTES):
                await error_response(413, "payload_too_large", "That request is too large.")(scope, receive, send)
                return
            media_type = headers.get(b"content-type", b"").split(b";")[0].strip().lower()
            if media_type != b"application/json":
                await error_response(415, "unsupported_media_type", "Send the request body as JSON.")(scope, receive, send)
                return

        received = 0

        async def counted_receive() -> Message:  # a chunked body has no Content-Length to check up front
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > MAX_BODY_BYTES:
                    raise StarletteHTTPException(413)  # FastAPI passes HTTPExceptions through body parsing
            return message

        await self.app(scope, counted_receive, send)


class CatchUnexpectedErrorsMiddleware:
    """Turns an unhandled exception into the 500 envelope inside the CORS layer, so the browser can read the
    message instead of reporting that the server can't be reached."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, tracking_send)
        except Exception:
            log.exception("Unhandled error on %s %s", scope["method"], scope["path"])
            if started:  # too late for a clean error response
                raise
            await unexpected_error_response()(scope, receive, send)
