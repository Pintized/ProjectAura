"""
The error envelope from frontend/docs/API_CONTRACT.md §1.9:

    { "error": { "code": "...", "message": "...", "fieldErrors": { "field": ["..."] } } }

`message` is shown to users as-is, so keep it plain-language. The frontend
branches on `code`, so codes must match the contract's table exactly.
"""
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("aura_economics")


class ApiError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        field_errors: dict[str, list[str]] | None = None,
        headers: dict[str, str] | None = None,
    ):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.field_errors = field_errors
        self.headers = headers


def envelope(
    status: int,
    code: str,
    message: str,
    field_errors: dict[str, list[str]] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    error: dict = {"code": code, "message": message}
    if field_errors:
        error["fieldErrors"] = field_errors
    return JSONResponse({"error": error}, status_code=status, headers=headers)


# Codes for errors raised by the framework itself. ("http_error" is reserved for
# the frontend's own use, §1.9, so it is never sent.)
_FRAMEWORK_ERRORS: dict[int, tuple[str, str]] = {
    400: ("validation_error", "The request couldn't be read. Please try again."),
    401: ("unauthorized", "Please sign in to continue."),
    403: ("forbidden", "You don't have access to this."),
    404: ("not_found", "Not found."),
    405: ("method_not_allowed", "That action isn't supported here."),
    413: ("payload_too_large", "That request is too large."),
    415: ("unsupported_media_type", "Send the request as JSON."),
    429: ("too_many_attempts", "Too many attempts. Wait a few minutes and try again."),
}


def _clean(msg: str) -> str:
    # Pydantic prefixes ValueError messages with "Value error, ".
    return msg.removeprefix("Value error, ")


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError):
        return envelope(exc.status, exc.code, exc.message, exc.field_errors, exc.headers)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, exc: RequestValidationError):
        field_errors: dict[str, list[str]] = {}
        for err in exc.errors():
            if err.get("type") == "json_invalid":
                return envelope(422, "validation_error", "The request body isn't valid JSON.")
            # loc is e.g. ("body", "displayName") or ("body", "goals", 0); aliases are camelCase.
            field = next((str(p) for p in reversed(err["loc"]) if isinstance(p, str) and p != "body"), "body")
            field_errors.setdefault(field, []).append(_clean(err["msg"]))
        return envelope(422, "validation_error", "Please fix the highlighted fields.", field_errors)

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_: Request, exc: StarletteHTTPException):
        status = exc.status_code if exc.status_code != 400 else 422
        code, message = _FRAMEWORK_ERRORS.get(exc.status_code, ("request_error", "That request couldn't be completed."))
        # Keep headers such as Allow (405) or Retry-After (429).
        return envelope(status, code, message, headers=getattr(exc, "headers", None))


def unexpected_error_response() -> JSONResponse:
    """The 500 envelope. Details go to the server log, never to the client."""
    return envelope(500, "internal_error", "Something went wrong on our side. Please try again.")
