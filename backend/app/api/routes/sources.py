from collections.abc import Awaitable, Callable
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.routing import APIRoute

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas.sources import (
    ConnectionCheck,
    ConnectionDetails,
    ConnectionInput,
    PreviewRequest,
    SourcePreview,
    SourceTable,
)
from app.services.sources import connections
from app.services.sources.drivers import query_source
from app.services.sources.errors import InvalidSource, SourceNotFound, SourceUnavailable


class SourcesRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except SourceNotFound as error:
                raise HTTPException(404, str(error)) from error
            except InvalidSource as error:
                raise HTTPException(422, str(error)) from error
            except SourceUnavailable as error:
                raise HTTPException(503, str(error)) from error

        return handle


router = APIRouter(prefix="/sources", tags=["sources"], route_class=SourcesRoute)


@router.get("")
async def list_sources(
    session: SessionDep, current_user: CurrentUser
) -> list[ConnectionDetails]:
    return await connections.list_connections(session, current_user.id)


@router.post("", status_code=201)
async def create_source(
    body: ConnectionInput,
    session: SessionDep,
    current_user: CurrentUser,
) -> ConnectionDetails:
    return await connections.save_connection(session, current_user.id, body)


@router.put("/{connection_id}")
async def update_source(
    connection_id: UUID,
    body: ConnectionInput,
    session: SessionDep,
    current_user: CurrentUser,
) -> ConnectionDetails:
    return await connections.save_connection(
        session, current_user.id, body, connection_id
    )


@router.delete("/{connection_id}", status_code=204)
async def delete_source(
    connection_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
) -> Response:
    await connections.delete_connection(session, connection_id, current_user.id)
    return Response(status_code=204)


@router.post("/{connection_id}/check")
async def check_source(
    connection_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
) -> ConnectionCheck:
    source = await connections.owned_connection(session, connection_id, current_user.id)
    return await query_source(source, "check")


@router.get("/{connection_id}/schemas")
async def source_schemas(
    connection_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
) -> list[str]:
    source = await connections.owned_connection(session, connection_id, current_user.id)
    return await query_source(source, "schemas")


@router.get("/{connection_id}/tables")
async def source_tables(
    connection_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    schema_name: str | None = None,
) -> list[SourceTable]:
    source = await connections.owned_connection(session, connection_id, current_user.id)
    return await query_source(source, "tables", schema=schema_name)


@router.post("/{connection_id}/preview")
async def preview_source(
    connection_id: UUID,
    body: PreviewRequest,
    session: SessionDep,
    current_user: CurrentUser,
) -> SourcePreview:
    source = await connections.owned_connection(session, connection_id, current_user.id)
    return await query_source(source, "preview", body=body)
