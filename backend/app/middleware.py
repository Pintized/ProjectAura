"""
HTTP middleware. Order matters (see main.py): CORS is outermost so EVERY
response, including 403s and 500s, carries CORS headers and the browser can
read the error envelope instead of reporting a network error.
"""
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from app.config import settings
from app.errors import envelope, log, unexpected_error_response

_STATE_CHANGING = {"POST", "PUT", "PATCH", "DELETE"}


class CsrfHeaderMiddleware(BaseHTTPMiddleware):
    """
    §1.7: state-changing /api/v1 requests must send `X-Requested-With: aura-economics`.
    An HTML form on another site can't set custom headers, and a cross-origin fetch
    that tries triggers a CORS preflight that our policy refuses. Running as
    middleware means the check happens before the body is even parsed.
    """

    async def dispatch(self, request: Request, call_next):
        if (
            request.method in _STATE_CHANGING
            and request.url.path.startswith("/api/")
            and request.headers.get("x-requested-with") != settings.csrf_header_value
        ):
            return envelope(403, "csrf_failed", "This request was blocked for your security. Reload the page and try again.")
        return await call_next(request)


class CatchUnexpectedErrorsMiddleware(BaseHTTPMiddleware):
    """Turns any unhandled exception into the 500 envelope, inside the CORS layer."""

    async def dispatch(self, request: Request, call_next):
        try:
            return await call_next(request)
        except Exception:
            log.exception("Unhandled error on %s %s", request.method, request.url.path)
            return unexpected_error_response()
