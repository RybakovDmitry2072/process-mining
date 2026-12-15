from uuid import UUID

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.data_models import (
    ColumnDetails,
    ColumnUpdate,
    DataModelDetails,
    DataModelItem,
    NewTable,
    TableDetails,
    TableUpdate,
)
from app.models import DataModel, DataModelColumn, DataModelTable


class DataModelNotFound(LookupError):
    pass


class InvalidTableDefinition(ValueError):
    pass


class DataModelConflict(ValueError):
    pass


async def _owned_model(
    session: AsyncSession, model_id: UUID, owner_id: UUID
) -> DataModel:
    model = (
        await session.exec(
            select(DataModel).where(
                DataModel.id == model_id, DataModel.owner_id == owner_id
            )
        )
    ).first()
    if model is None:
        raise DataModelNotFound("Модель данных не найдена.")
    return model


async def _owned_table(
    session: AsyncSession, model_id: UUID, table_id: UUID, owner_id: UUID
) -> DataModelTable:
    await _owned_model(session, model_id, owner_id)
    table = await session.get(DataModelTable, table_id)
    if table is None or table.model_id != model_id:
        raise DataModelNotFound("Таблица не найдена.")
    return table


def _table_details(
    table: DataModelTable, columns: list[DataModelColumn]
) -> TableDetails:
    return TableDetails(
        id=table.id,
        name=table.name,
        revision=table.revision,
        columns=[ColumnDetails.model_validate(column) for column in columns],
    )


async def _save_columns(
    session: AsyncSession, table: DataModelTable, body: NewTable | TableUpdate
) -> TableDetails:
    existing = {
        column.id: column
        for column in await session.exec(
            select(DataModelColumn).where(DataModelColumn.table_id == table.id)
        )
    }
    names: set[str] = set()
    seen_ids: set[UUID] = set()
    columns = []
    for position, field in enumerate(body.columns):
        name = field.name.casefold()
        if name in names:
            raise InvalidTableDefinition(f"Колонка «{field.name}» уже существует.")
        names.add(name)
        if field.is_key and field.nullable:
            raise InvalidTableDefinition(
                f"Ключевая колонка «{field.name}» обязательна."
            )

        column_id = field.id if isinstance(field, ColumnUpdate) else None
        values = field.model_dump(exclude={"id"})
        if column_id is None:
            column = DataModelColumn(table_id=table.id, position=position, **values)
        else:
            if column_id in seen_ids or column_id not in existing:
                raise InvalidTableDefinition("Передан неверный идентификатор колонки.")
            seen_ids.add(column_id)
            column = existing[column_id]
            column.sqlmodel_update(values, update={"position": position})
        session.add(column)
        columns.append(column)

    for column_id in existing.keys() - seen_ids:
        await session.delete(existing[column_id])
    await session.commit()
    return _table_details(table, columns)


async def list_data_models(
    session: AsyncSession, owner_id: UUID
) -> list[DataModelItem]:
    models = await session.exec(
        select(DataModel)
        .where(DataModel.owner_id == owner_id)
        .order_by(col(DataModel.name), col(DataModel.id))
    )
    return [DataModelItem.model_validate(model) for model in models]


async def create_data_model(
    name: str, session: AsyncSession, owner_id: UUID
) -> DataModelItem:
    model = DataModel(name=name, owner_id=owner_id)
    session.add(model)
    await session.commit()
    return DataModelItem.model_validate(model)


async def get_data_model(
    model_id: UUID, session: AsyncSession, owner_id: UUID
) -> DataModelDetails:
    model = await _owned_model(session, model_id, owner_id)
    tables = (
        await session.exec(
            select(DataModelTable)
            .where(DataModelTable.model_id == model.id)
            .order_by(col(DataModelTable.name))
        )
    ).all()
    columns_by_table: dict[UUID, list[DataModelColumn]] = {
        table.id: [] for table in tables
    }
    columns = await session.exec(
        select(DataModelColumn)
        .join(DataModelTable)
        .where(DataModelTable.model_id == model.id)
        .order_by(col(DataModelColumn.position))
    )
    for column in columns:
        if column.table_id in columns_by_table:
            columns_by_table[column.table_id].append(column)
    return DataModelDetails(
        id=model.id,
        name=model.name,
        tables=[_table_details(table, columns_by_table[table.id]) for table in tables],
    )


async def rename_data_model(
    model_id: UUID, name: str, session: AsyncSession, owner_id: UUID
) -> DataModelItem:
    model = await _owned_model(session, model_id, owner_id)
    model.name = name
    await session.commit()
    return DataModelItem.model_validate(model)


async def delete_data_model(
    model_id: UUID, session: AsyncSession, owner_id: UUID
) -> None:
    model = await _owned_model(session, model_id, owner_id)
    await session.delete(model)
    await session.commit()


async def create_model_table(
    model_id: UUID, body: NewTable, session: AsyncSession, owner_id: UUID
) -> TableDetails:
    await _owned_model(session, model_id, owner_id)
    table = DataModelTable(model_id=model_id, name=body.name)
    session.add(table)
    try:
        # Insert the parent before the column records.
        await session.flush()
        return await _save_columns(session, table, body)
    except IntegrityError as error:
        raise DataModelConflict(
            "Не удалось создать таблицу. Проверьте её название."
        ) from error


async def update_model_table(
    model_id: UUID,
    table_id: UUID,
    body: TableUpdate,
    session: AsyncSession,
    owner_id: UUID,
) -> TableDetails:
    table = await _owned_table(session, model_id, table_id, owner_id)
    try:
        saved = await session.exec(
            update(DataModelTable)
            .where(
                col(DataModelTable.id) == table_id,
                col(DataModelTable.revision) == body.revision,
            )
            .values(name=body.name, revision=body.revision + 1)
            .returning(col(DataModelTable.id))
        )
        if saved.scalar_one_or_none() is None:
            raise DataModelConflict("Таблица уже изменилась. Откройте её заново.")
        return await _save_columns(session, table, body)
    except IntegrityError as error:
        raise DataModelConflict(
            "В модели уже есть таблица с таким названием."
        ) from error


async def delete_model_table(
    model_id: UUID, table_id: UUID, session: AsyncSession, owner_id: UUID
) -> None:
    table = await _owned_table(session, model_id, table_id, owner_id)
    await session.delete(table)
    await session.commit()
