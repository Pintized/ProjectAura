"""CSRF header check (API contract section 1.7).

Every state-changing request must carry `X-Requested-With: aura-economics`. A form on another
site cannot set that header, and a cross-origin fetch that sets it needs a CORS preflight,
which the CORS policy refuses for unknown origins.
"""

from starlette.types import ASGIApp, Receive, Scope, Send

from app.errors import error_response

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
