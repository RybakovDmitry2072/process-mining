from datetime import datetime
from functools import partial
from typing import get_args

from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.exploration import (
    ExploreCatalog,
    ExploreDisplay,
    ExploreField,
    ExploreFilter,
    ExploreKind,
    ExploreOperator,
    ExploreParams,
    ExploreSource,
    ExploreStep,
)
from app.api.schemas.imports_drafts import ImportPreviewRequest
from app.core.workers import run_heavy_work
from app.models import EventLog, ImportDraft
from app.services.imports.preview import open_import_rows

ALL_SOURCES: list[ExploreSource] = ["cases", "events", "transitions", "segments"]


class InvalidExploration(ValueError):
    pass


def field(
    name: str,
    label: str,
    kind: ExploreKind,
    sources: list[ExploreSource],
    *,
    duration: bool = False,
) -> ExploreField:
    operators: list[ExploreOperator] = ["eq", "neq", "missing"]
    if kind in {"number", "datetime"}:
        operators.extend(["gte", "lte"])
    if kind == "text":
        operators.extend(["contains", "in"])
    if kind == "activity_list":
        operators = ["contains"]
    return ExploreField(
        id=name,
        label=label,
        kind=kind,
        sources=sources,
        operators=operators,
        duration=duration,
    )


BUILTIN_FIELDS = [
    field("case.start", "Начало экземпляра", "datetime", ALL_SOURCES),
    field("case.end", "Последнее событие экземпляра", "datetime", ALL_SOURCES),
    field(
        "case.duration", "Длительность экземпляра", "number", ALL_SOURCES, duration=True
    ),
    field("case.activity", "Экземпляр содержит операцию", "activity_list", ALL_SOURCES),
    field("case.route", "Маршрут", "text", ALL_SOURCES),
    field("case.steps", "Количество шагов экземпляра", "number", ALL_SOURCES),
    field("event.time", "Время события", "datetime", ["events"]),
    field("event.activity", "Операция события", "text", ["events"]),
    field(
        "event.duration", "Длительность операции", "number", ["events"], duration=True
    ),
    field("transition.time", "Время следующего события", "datetime", ["transitions"]),
    field("transition.from", "Исходная операция", "text", ["transitions"]),
    field("transition.to", "Следующая операция", "text", ["transitions"]),
    field("transition.name", "Переход", "text", ["transitions"]),
    field(
        "transition.interval",
        "Интервал между событиями",
        "number",
        ["transitions"],
        duration=True,
    ),
    field("segment.start", "Начало участка", "datetime", ["segments"]),
    field("segment.end", "Конец участка", "datetime", ["segments"]),
    field(
        "segment.duration",
        "Длительность участка",
        "number",
        ["segments"],
        duration=True,
    ),
]


def imported_fields(
    content: bytes,
    file_format: str,
    request: ImportPreviewRequest,
) -> list[ExploreField]:
    mapping = request.mapping
    if mapping is None:
        return []
    types: dict[str, ExploreKind] = {
        "string": "text",
        "integer": "number",
        "number": "number",
        "boolean": "boolean",
        "datetime": "datetime",
    }
    attributes: list[tuple[list[int], str, list[ExploreSource]]] = [
        (mapping.case_attributes, "case", ALL_SOURCES),
        (mapping.event_attributes, "event", ["events"]),
    ]
    with open_import_rows(content, file_format, request, preview=True) as (names, _):
        result = []
        for indices, prefix, sources in attributes:
            for index in indices:
                column = (request.column_types or {}).get(index)
                kind = types[column.data_type] if column else "text"
                name = names[index]
                caption = "Экземпляр" if prefix == "case" else "Событие"
                result.append(
                    field(f"{prefix}.attr.{name}", f"{name} · {caption}", kind, sources)
                )
        return result


async def explore_catalog(session: AsyncSession, log: EventLog) -> ExploreCatalog:
    mapping = log.settings.get("mapping", {})
    fields = list(BUILTIN_FIELDS)
    if mapping.get("case_attributes") or mapping.get("event_attributes"):
        content, file_format = (
            await session.exec(
                select(ImportDraft.content, ImportDraft.format).where(
                    ImportDraft.id == log.import_id
                )
            )
        ).one()
        request = ImportPreviewRequest.model_validate(log.settings)
        fields.extend(
            await run_heavy_work(
                partial(imported_fields, content, file_format, request)
            )
        )

    return ExploreCatalog(
        fields=fields,
        displays=list(get_args(ExploreDisplay)),
        intervals=list(get_args(ExploreStep)),
    )


def parse_timestamp(value: str) -> datetime:
    try:
        timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise InvalidExploration(
            "Некорректное время. Укажи дату, время и часовой пояс."
        ) from error
    if timestamp.tzinfo is None or timestamp.utcoffset() is None:
        raise InvalidExploration("Укажи часовой пояс для времени.")
    return timestamp


def validate_filter(condition: ExploreFilter, spec: ExploreField) -> None:
    if condition.operator not in spec.operators:
        raise InvalidExploration(f"Этот оператор недоступен для поля «{spec.label}».")
    value = condition.value
    if condition.operator == "missing":
        if value is not None:
            raise InvalidExploration("Для проверки пропуска значение не требуется.")
        return
    if condition.operator == "in":
        if not isinstance(value, list) or any(not item.strip() for item in value):
            raise InvalidExploration("Укажи хотя бы одно непустое значение.")
        return
    if spec.kind == "number" and type(value) not in {int, float}:
        raise InvalidExploration(f"Поле «{spec.label}» требует число.")
    if spec.kind == "boolean" and not isinstance(value, bool):
        raise InvalidExploration(f"Поле «{spec.label}» требует логическое значение.")
    if spec.kind in {"text", "datetime", "activity_list"} and not isinstance(
        value, str
    ):
        raise InvalidExploration(f"Заполни поле «{spec.label}».")
    if spec.kind == "datetime" and isinstance(value, str):
        parse_timestamp(value)


def explore_fields(
    params: ExploreParams, catalog: ExploreCatalog
) -> dict[str, ExploreField]:
    fields = {item.id: item for item in catalog.fields if params.source in item.sources}
    names = {condition.field for condition in [*params.filters, *params.numerator]}
    if params.field:
        names.add(params.field)
    if params.group:
        names.add(params.group.field)
    if params.period_field:
        names.add(params.period_field)
    if unknown := names.difference(fields):
        raise InvalidExploration(f"Недоступные поля: {', '.join(sorted(unknown))}.")
    if params.field and fields[params.field].kind != "number":
        raise InvalidExploration("Для этого показателя выбери числовое поле.")
    if params.period_field and fields[params.period_field].kind != "datetime":
        raise InvalidExploration("Для периода выбери поле даты и времени.")
    if params.group:
        kind = fields[params.group.field].kind
        allowed = {
            "category": {"text", "number", "boolean"},
            "time": {"datetime"},
            "bins": {"number"},
        }
        if kind not in allowed[params.group.kind]:
            raise InvalidExploration("Выбранное поле не подходит для группировки.")
        if (
            params.group.kind == "bins"
            and params.group.histogram_width_seconds() is not None
            and not fields[params.group.field].duration
        ):
            raise InvalidExploration(
                "Фиксированная ширина в секундах доступна для полей длительности."
            )
    for condition in [*params.filters, *params.numerator]:
        validate_filter(condition, fields[condition.field])
    return fields
