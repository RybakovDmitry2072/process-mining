from enum import StrEnum
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
]


class DataModelColumnType(StrEnum):
    STRING = "string"
    INTEGER = "integer"
    NUMBER = "number"
    BOOLEAN = "boolean"
    DATE = "date"
    DATETIME = "datetime"


class ModelName(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name


class DataModelItem(ModelName):
    model_config = ConfigDict(from_attributes=True)

    id: UUID


class ColumnDefinition(ModelName):
    data_type: DataModelColumnType
    nullable: bool
    is_key: bool


class NewTable(ModelName):
    columns: Annotated[list[ColumnDefinition], Field(min_length=1)]


class ColumnUpdate(ColumnDefinition):
    id: UUID | None = None


class TableUpdate(ModelName):
    revision: Annotated[int, Field(ge=1)]
    columns: Annotated[list[ColumnUpdate], Field(min_length=1)]


class ColumnDetails(ColumnDefinition):
    model_config = ConfigDict(from_attributes=True)

    id: UUID


class TableDetails(ModelName):
    id: UUID
    revision: int
    columns: list[ColumnDetails]


class DataModelDetails(DataModelItem):
    tables: list[TableDetails]
