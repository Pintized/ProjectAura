"""The error envelope from the API contract (section 1.9) and the handlers that produce it."""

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


def error_response(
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


def unauthorized() -> ApiError:
    return ApiError(401, "unauthorized", "Please sign in to continue.")


def too_many_attempts(retry_after: int) -> ApiError:
    return ApiError(429, "too_many_attempts", "Too many attempts. Wait a few minutes and try again.",
                    headers={"Retry-After": str(retry_after)})  # fmt: skip


def not_found(message: str) -> ApiError:
    return ApiError(404, "not_found", message)


def validation_failed(field: str, message: str, summary: str = "Please fix the highlighted fields.") -> ApiError:
    return ApiError(422, "validation_error", summary, {field: [message]})


def _clean(message: str) -> str:
    return message.removeprefix("Value error, ")


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def on_api_error(_: Request, exc: ApiError):
        return error_response(exc.status, exc.code, exc.message, exc.field_errors, exc.headers)

    @app.exception_handler(RequestValidationError)
    async def on_validation_error(_: Request, exc: RequestValidationError):
        field_errors: dict[str, list[str]] = {}
        for err in exc.errors():
            field = next((str(p) for p in reversed(err["loc"]) if isinstance(p, str) and p not in ("body", "query")), "body")
            field_errors.setdefault(field, []).append(_clean(err["msg"]))
        return error_response(422, "validation_error", "Please fix the highlighted fields.", field_errors)

    @app.exception_handler(StarletteHTTPException)
    async def on_http_error(_: Request, exc: StarletteHTTPException):
        if exc.status_code == 404:
            return error_response(404, "not_found", "That resource does not exist.")
        if exc.status_code == 405:
            return error_response(405, "method_not_allowed", "That method is not allowed here.")
        return error_response(exc.status_code, "http_error", str(exc.detail))

    @app.exception_handler(Exception)
    async def on_unhandled(_: Request, exc: Exception):
        log.exception("Unhandled error", exc_info=exc)
        return error_response(500, "internal_error", "Something went wrong on our side. Please try again.")
