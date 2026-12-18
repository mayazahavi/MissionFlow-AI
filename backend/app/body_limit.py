from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class RequestBodyLimit:
    def __init__(self, app: ASGIApp, maximum: int):
        self.app = app
        self.maximum = maximum

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] not in {"POST", "PATCH", "PUT", "DELETE"}:
            await self.app(scope, receive, send)
            return

        detail = {
            "code": "REQUEST_TOO_LARGE",
            "message": "This request exceeds the upload size limit.",
        }
        content_length = Headers(scope=scope).get("content-length", "")
        if (
            content_length.isascii()
            and content_length.isdecimal()
            and (len(content_length) > 16 or int(content_length) > self.maximum)
        ):
            request_id = scope.get("state", {}).get("request_id")
            response = JSONResponse(
                status_code=413,
                content={"detail": {**detail, "request_id": request_id}},
            )
            await response(scope, receive, send)
            return

        received = 0

        async def bounded_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.maximum:
                    raise HTTPException(status_code=413, detail=detail)
            return message

        await self.app(scope, bounded_receive, send)
