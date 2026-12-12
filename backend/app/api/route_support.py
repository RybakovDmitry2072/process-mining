from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute


def not_found(message: str) -> JSONResponse:
    return JSONResponse(
        status_code=404, content={"code": "not_found", "message": message}
    )


class ImportRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as error:
                item = error.errors()[0]
                code = {
                    ("body", "mapping"): "invalid_mapping",
                    ("body", "column_types"): "invalid_column_types",
                    ("body", "source"): "invalid_source",
                }.get(tuple(item["loc"][:2]), "invalid_request")
                return JSONResponse(
                    status_code=422, content={"code": code, "message": item["msg"]}
                )

        return handle


class LogsRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as error:
                if request.method != "POST":
                    raise

                return JSONResponse(
                    status_code=422,
                    content={
                        "code": "invalid_request",
                        "message": error.errors()[0]["msg"],
                    },
                )

        return handle
