from collections.abc import Awaitable, Callable
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.routing import APIRoute

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas.data_models import (
    DataModelDetails,
    DataModelItem,
    ModelName,
    NewTable,
    TableDetails,
    TableUpdate,
)
from app.services.data_models import definitions as data_models


class DataModelsRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except data_models.DataModelNotFound as error:
                raise HTTPException(404, str(error)) from error
            except data_models.DataModelConflict as error:
                raise HTTPException(409, str(error)) from error
            except data_models.InvalidTableDefinition as error:
                raise HTTPException(422, str(error)) from error

        return handle


router = APIRouter(
    prefix="/data-models", tags=["data_models"], route_class=DataModelsRoute
)


@router.get("")
async def list_data_models(
    session: SessionDep, current_user: CurrentUser
) -> list[DataModelItem]:
    return await data_models.list_data_models(session, current_user.id)


@router.post("", status_code=201)
async def create_data_model(
    body: ModelName, session: SessionDep, current_user: CurrentUser
) -> DataModelItem:
    return await data_models.create_data_model(body.name, session, current_user.id)


@router.get("/{model_id}")
async def get_data_model(
    model_id: UUID, session: SessionDep, current_user: CurrentUser
) -> DataModelDetails:
    return await data_models.get_data_model(model_id, session, current_user.id)


@router.put("/{model_id}")
async def rename_data_model(
    model_id: UUID, body: ModelName, session: SessionDep, current_user: CurrentUser
) -> DataModelItem:
    return await data_models.rename_data_model(
        model_id, body.name, session, current_user.id
    )


@router.delete("/{model_id}", status_code=204)
async def delete_data_model(
    model_id: UUID, session: SessionDep, current_user: CurrentUser
) -> Response:
    await data_models.delete_data_model(model_id, session, current_user.id)
    return Response(status_code=204)


@router.post("/{model_id}/tables", status_code=201)
async def create_model_table(
    model_id: UUID, body: NewTable, session: SessionDep, current_user: CurrentUser
) -> TableDetails:
    return await data_models.create_model_table(
        model_id, body, session, current_user.id
    )


@router.put("/{model_id}/tables/{table_id}")
async def update_model_table(
    model_id: UUID,
    table_id: UUID,
    body: TableUpdate,
    session: SessionDep,
    current_user: CurrentUser,
) -> TableDetails:
    return await data_models.update_model_table(
        model_id, table_id, body, session, current_user.id
    )


@router.delete("/{model_id}/tables/{table_id}", status_code=204)
async def delete_model_table(
    model_id: UUID, table_id: UUID, session: SessionDep, current_user: CurrentUser
) -> Response:
    await data_models.delete_model_table(model_id, table_id, session, current_user.id)
    return Response(status_code=204)
