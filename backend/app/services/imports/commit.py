from collections.abc import AsyncIterator, Iterable, Mapping
from datetime import datetime
from functools import partial
from typing import Any
from uuid import UUID

from sqlalchemy.exc import IntegrityError
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.imports_drafts import (
    CellValue,
    ImportCommitRequest,
    ImportFormat,
    ImportPreviewResponse,
    PreviewError,
    PreviewRow,
)
from app.core.workers import run_heavy_work
from app.models import Case, Event, EventLog, ImportDraft
from app.services.imports.preview import ROLE_TYPES, InvalidPreview, parse_import


class InvalidEventRows(InvalidPreview):
    def __init__(self, errors: list[PreviewError]) -> None:
        super().__init__("invalid_event_rows", "Исправьте ошибки в журнале.")
        self.error_count = len(errors)
        self.errors = sorted(errors, key=lambda error: (error.row, error.column_index))[
            :20
        ]


class ImportAlreadyCommitted(InvalidPreview):
    def __init__(self) -> None:
        super().__init__("import_already_committed", "Этот черновик уже импортирован.")


async def existing_log(session: AsyncSession, import_id: UUID) -> EventLog | None:
    return (
        await session.exec(select(EventLog).where(EventLog.import_id == import_id))
    ).first()


def effective_settings(request: ImportCommitRequest) -> dict[str, Any]:
    mapping = request.mapping.model_dump(exclude_none=True)
    for role in ("case_attributes", "event_attributes"):
        mapping[role] = sorted(mapping[role])
    roles = dict(request.mapping.column_roles())
    return {
        "source": request.source.model_dump(),
        "mapping": mapping,
        "timezone": request.timezone,
        "column_types": {
            str(index): option.model_dump(exclude_none=True)
            for index, option in (request.column_types or {}).items()
            if option.datetime_format is not None
            or option.data_type != ROLE_TYPES.get(roles.get(index, ""), "string")
        },
    }


def repeat_commit(log: EventLog, settings: Mapping[str, Any]) -> tuple[EventLog, bool]:
    if log.settings != settings:
        raise ImportAlreadyCommitted
    return log, False


def prepare_import(
    import_id: UUID,
    content: bytes,
    file_format: ImportFormat,
    request: ImportCommitRequest,
    options: dict[str, Any],
) -> tuple[EventLog, list[Case], list[Event]]:
    parsed = parse_import(content, file_format, request, preview=False)
    return prepare_records(import_id, parsed, request, options, parsed.rows)


def prepare_records(
    import_id: UUID,
    parsed: ImportPreviewResponse,
    request: ImportCommitRequest,
    options: dict[str, Any],
    rows_to_validate: Iterable[PreviewRow],
) -> tuple[EventLog, list[Case], list[Event]]:
    attribute_indices = {
        parsed.columns[index].name: index for index in request.mapping.case_attributes
    }
    case_attributes, cases_with_ties = _validate_rows(
        rows_to_validate, attribute_indices
    )

    warnings = []
    if cases_with_ties:
        warnings.append(
            {
                "code": "timestamp_ties",
                "message": "В некоторых экземплярах совпадают временные метки.",
                "case_count": len(cases_with_ties),
            }
        )
    log = EventLog(
        import_id=import_id,
        settings=options,
        event_count=len(parsed.rows),
        case_count=len(case_attributes),
        warnings=warnings,
    )
    cases = {
        case_id: Case(log_id=log.id, case_id=case_id, attributes=attributes)
        for case_id, attributes in case_attributes.items()
    }
    events = [
        Event(
            case_ref=cases[row.event.case_id].id,
            source_row=row.row,
            attributes=row.event.attributes or {},
            **row.event.model_dump(exclude={"case_id", "attributes"}),
        )
        for row in parsed.rows
        if row.event is not None
    ]
    return log, list(cases.values()), events


def _validate_rows(
    rows: Iterable[PreviewRow], attribute_indices: Mapping[str, int]
) -> tuple[dict[str, dict[str, CellValue]], set[str]]:
    errors: list[PreviewError] = []
    case_attributes: dict[str, dict[str, CellValue]] = {}
    timestamps: set[tuple[str, datetime]] = set()
    cases_with_ties: set[str] = set()

    for row in rows:
        errors.extend(row.errors or [])
        event = row.event
        if event is None:
            continue

        case_id = event.case_id
        attributes = case_attributes.setdefault(case_id, {})
        for name, value in (row.case_attributes or {}).items():
            if value is None:
                continue
            if name in attributes and attributes[name] != value:
                errors.append(
                    PreviewError(
                        row=row.row,
                        column_index=attribute_indices[name],
                        field="case_attributes",
                        message=f"Атрибут «{name}» меняется у экземпляра «{case_id}».",
                    )
                )
            else:
                attributes[name] = value

        timestamp = (case_id, event.occurred_at)
        if timestamp in timestamps:
            cases_with_ties.add(case_id)
        timestamps.add(timestamp)

    if errors:
        raise InvalidEventRows(errors)
    return case_attributes, cases_with_ties


async def commit_import_draft(
    session: AsyncSession, draft: ImportDraft, request: ImportCommitRequest
) -> tuple[EventLog, bool]:
    import_id = draft.id
    file_format = draft.format
    options = effective_settings(request)
    committed = await existing_log(session, import_id)
    if committed is not None:
        if committed.settings == options and request.column_types:
            content = draft.content
            session.expunge(committed)
            await session.rollback()
            await run_heavy_work(
                partial(parse_import, content, file_format, request, preview=True)
            )
        return repeat_commit(committed, options)

    content = draft.content
    # Release the read transaction before parsing or trying to insert this log.
    await session.rollback()
    log, cases, events = await run_heavy_work(
        partial(prepare_import, import_id, content, file_format, request, options)
    )

    return await commit_prepared_import(
        session, log, options, write_import_batches(session, log, cases, events)
    )


async def write_import_batches(
    session: AsyncSession, log: EventLog, cases: list[Case], events: list[Event]
) -> AsyncIterator[int]:
    for records in ([log], cases, events):
        for offset in range(0, len(records), 500):
            batch = records[offset : offset + 500]
            session.add_all(batch)
            await session.flush()
            yield len(batch)


async def commit_prepared_import(
    session: AsyncSession,
    log: EventLog,
    options: Mapping[str, Any],
    batches: AsyncIterator[int],
) -> tuple[EventLog, bool]:
    import_id = log.import_id
    try:
        async for _ in batches:
            pass
        await session.commit()
    except IntegrityError:
        await session.rollback()
        committed = await existing_log(session, import_id)
        if committed is None:
            raise
        return repeat_commit(committed, options)

    return log, True
