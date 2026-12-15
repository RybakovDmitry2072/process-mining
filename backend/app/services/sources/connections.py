from uuid import UUID

from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.sources import ConnectionDetails, ConnectionInput
from app.models import SourceConnection
from app.services.sources.credentials import encrypt_password
from app.services.sources.errors import SourceNotFound


def connection_details(connection: SourceConnection) -> ConnectionDetails:
    return ConnectionDetails(
        **connection.model_dump(exclude={"owner_id", "encrypted_password"}),
        has_password=bool(connection.encrypted_password),
    )


async def owned_connection(
    session: AsyncSession, connection_id: UUID, owner_id: UUID
) -> SourceConnection:
    connection = (
        await session.exec(
            select(SourceConnection).where(
                SourceConnection.id == connection_id,
                SourceConnection.owner_id == owner_id,
            )
        )
    ).first()
    if connection is None:
        raise SourceNotFound("Подключение не найдено.")
    return connection


async def list_connections(
    session: AsyncSession, owner_id: UUID
) -> list[ConnectionDetails]:
    rows = await session.exec(
        select(SourceConnection)
        .where(SourceConnection.owner_id == owner_id)
        .order_by(col(SourceConnection.name), col(SourceConnection.id))
    )
    return [connection_details(row) for row in rows]


async def save_connection(
    session: AsyncSession,
    owner_id: UUID,
    body: ConnectionInput,
    connection_id: UUID | None = None,
) -> ConnectionDetails:
    values = body.model_dump(exclude={"password"})
    if connection_id is None:
        connection = SourceConnection(
            **values,
            owner_id=owner_id,
            encrypted_password=encrypt_password(
                body.password.get_secret_value() if body.password else ""
            ),
        )
    else:
        connection = await owned_connection(session, connection_id, owner_id)
        connection.sqlmodel_update(values)
        if body.password is not None:
            connection.encrypted_password = encrypt_password(
                body.password.get_secret_value()
            )
    session.add(connection)
    await session.commit()
    return connection_details(connection)


async def delete_connection(
    session: AsyncSession, connection_id: UUID, owner_id: UUID
) -> None:
    connection = await owned_connection(session, connection_id, owner_id)
    await session.delete(connection)
    await session.commit()
