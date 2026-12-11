import csv
import math
import re
from datetime import datetime, timezone
from io import BytesIO, TextIOWrapper
from itertools import islice
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.api.schemas.imports_drafts import (
    CellValue,
    ColumnDataType,
    ColumnType,
    ImportPreviewRequest,
    ImportPreviewResponse,
    PreviewColumn,
    PreviewError,
    PreviewEvent,
    PreviewRow,
)

TIME_ROLES = ("occurred_at", "started_at", "ended_at")
REQUIRED_ROLES = {"case_id", "activity"}
ROLE_TYPES: dict[str, ColumnDataType] = {
    "case_id": "string",
    "activity": "string",
    "source_event_id": "string",
    "sort_order": "integer",
    **dict.fromkeys(TIME_ROLES, "datetime"),
}
MAX_IMPORT_ROWS = 20_000
PREVIEW_ROWS = 20


class InvalidPreview(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def parse_datetime(value: str, fmt: str | None, zone: ZoneInfo | None) -> str:
    if fmt is not None:
        parsed = datetime.strptime(value, fmt)
    elif re.match(r"^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}", value):
        iso = value[:-1] + "+00:00" if value.endswith("Z") else value
        parsed = datetime.fromisoformat(iso)
    else:
        fmt = "%d.%m.%Y %H:%M:%S" if value.count(":") == 2 else "%d.%m.%Y %H:%M"
        parsed = datetime.strptime(value, fmt)

    if parsed.tzinfo is not None:
        utc = parsed.astimezone(timezone.utc)
    else:
        if zone is None:
            raise ValueError("Нужен часовой пояс.")

        candidates = set()
        for fold in (0, 1):
            candidate = parsed.replace(tzinfo=zone, fold=fold)
            candidate = candidate.astimezone(timezone.utc)
            if candidate.astimezone(zone).replace(tzinfo=None) == parsed:
                candidates.add(candidate)

        if len(candidates) != 1:
            raise ValueError("Неоднозначное или несуществующее локальное время.")
        utc = candidates.pop()

    return utc.isoformat().replace("+00:00", "Z")


def convert_cell(
    value: str | None,
    column: PreviewColumn,
    zone: ZoneInfo | None,
    required: bool,
) -> CellValue:
    if value is None or not value.strip():
        if required:
            raise ValueError("Обязательное значение отсутствует.")
        return None

    text = value.strip()
    if column.data_type == "string":
        return text if required else value

    if column.data_type == "integer":
        if not re.fullmatch(r"[+-]?[0-9]+", text):
            raise ValueError("Ожидалось целое число.")
        return int(text)

    if column.data_type == "number":
        if not re.fullmatch(
            r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?",
            text,
        ):
            raise ValueError("Ожидалось число с десятичной точкой.")
        number = float(text)
        if not math.isfinite(number):
            raise ValueError("Ожидалось конечное число.")
        return number

    if column.data_type == "boolean":
        if text.lower() not in {"true", "false", "0", "1"}:
            raise ValueError("Ожидалось true, false, 0 или 1.")
        return text.lower() in {"true", "1"}

    return parse_datetime(text, column.datetime_format, zone)


def parse_csv_import(
    content: bytes, request: ImportPreviewRequest, *, preview: bool
) -> ImportPreviewResponse:
    encoding = "utf-8-sig" if request.source.encoding == "utf-8" else "cp1251"
    try:
        with TextIOWrapper(BytesIO(content), encoding=encoding, newline="") as stream:
            reader = csv.reader(stream, delimiter=request.source.delimiter, strict=True)
            names = [name.strip() for name in next(reader, [])]
            if not names or not all(names) or len(set(names)) != len(names):
                raise InvalidPreview("invalid_headers", "Проверь заголовки колонок.")

            nonempty_rows = (
                (number, cells)
                for number, cells in enumerate(reader, 2)
                if any(cell.strip() for cell in cells)
            )
            limit = PREVIEW_ROWS if preview else MAX_IMPORT_ROWS + 1
            records = list(islice(nonempty_rows, limit))
    except (UnicodeError, csv.Error) as error:
        raise InvalidPreview("invalid_source", "Не удалось прочитать CSV.") from error

    if not preview and len(records) > MAX_IMPORT_ROWS:
        raise InvalidPreview("row_limit_exceeded", "В журнале больше 20 000 записей.")
    if not preview and not records:
        raise InvalidPreview("empty_log", "В журнале нет событий.")

    assignments = request.mapping.column_roles() if request.mapping is not None else []
    roles = dict(assignments)
    time_indices = [i for i, role in assignments if role in TIME_ROLES]
    if (
        len(roles) != len(assignments)
        or any(not 0 <= i < len(names) for i in roles)
        or (request.mapping is not None and not time_indices)
    ):
        raise InvalidPreview(
            "invalid_mapping",
            "Назначь разные существующие колонки и укажи хотя бы одну роль времени.",
        )

    overrides = request.column_types or {}
    if any(not 0 <= i < len(names) for i in overrides):
        raise InvalidPreview(
            "invalid_column_types", "Указан несуществующий индекс колонки."
        )

    columns = []
    for index, name in enumerate(names):
        role = roles.get(index, "")
        expected_type = ROLE_TYPES.get(role)
        option = overrides.get(index, ColumnType(data_type=expected_type or "string"))

        if expected_type and option.data_type != expected_type:
            raise InvalidPreview(
                "invalid_column_types",
                f"Тип колонки «{name}» не подходит роли {role}.",
            )

        if option.datetime_format is not None:
            tokens = re.findall(r"%(.|$)", option.datetime_format)
            fields = [token for token in tokens if token != "%"]
            if (
                option.data_type != "datetime"
                or not set("YmdHM") <= set(fields)
                or not set(fields) <= set("YmdHMSfz")
                or len(fields) != len(set(fields))
            ):
                raise InvalidPreview(
                    "invalid_column_types", f"Недопустимый формат даты в «{name}»."
                )

        columns.append(
            PreviewColumn(
                index=index, name=name, **option.model_dump(exclude_none=True)
            )
        )

    uses_datetime = any(column.data_type == "datetime" for column in columns)
    if request.timezone is None and uses_datetime:
        raise InvalidPreview(
            "invalid_request", "Укажи часовой пояс, например Europe/Moscow."
        )
    try:
        zone = ZoneInfo(request.timezone) if request.timezone is not None else None
    except (ZoneInfoNotFoundError, ValueError) as error:
        raise InvalidPreview("invalid_request", "Неизвестный часовой пояс.") from error

    typed = request.mapping is not None or request.column_types is not None
    rows = []
    for row_number, cells in records:
        if len(cells) > len(columns):
            raise InvalidPreview(
                "invalid_source", f"В строке {row_number} больше ячеек, чем заголовков."
            )
        values = [cell if cell != "" else None for cell in cells]
        values.extend([None] * (len(columns) - len(values)))
        row = PreviewRow(row=row_number, values=values)
        if typed:
            normalize_row(row, columns, roles, zone)
        rows.append(row)

    return ImportPreviewResponse(columns=columns, rows=rows)


def normalize_row(
    row: PreviewRow,
    columns: list[PreviewColumn],
    roles: dict[int, str],
    zone: ZoneInfo | None,
) -> None:
    typed_values: list[CellValue] = []
    errors = []
    for value, column in zip(row.values, columns, strict=True):
        role = roles.get(column.index)
        try:
            converted = convert_cell(
                value, column, zone, required=role in REQUIRED_ROLES
            )
            if role == "source_event_id" and isinstance(converted, str):
                converted = converted.strip()
            if role == "sort_order" and isinstance(converted, int):
                if not -(2**63) <= converted < 2**63:
                    raise ValueError("Номер шага выходит за пределы целого числа.")
            typed_values.append(converted)
        except (ValueError, OverflowError) as error:
            typed_values.append(None)
            details = {"field": role} if role is not None else {}
            message = str(error)
            if column.data_type == "datetime" and value and value.strip():
                message = "Некорректная дата или время."
            errors.append(
                PreviewError(
                    row=row.row, column_index=column.index, message=message, **details
                )
            )

    row.typed_values = typed_values
    row.errors = errors
    if not roles:
        return

    indices = {role: i for i, role in roles.items() if role in ROLE_TYPES}
    fields = {role: typed_values[index] for role, index in indices.items()}
    row.event = None
    if "case_attributes" in roles.values():
        row.case_attributes = {
            columns[i].name: typed_values[i]
            for i, role in roles.items()
            if role == "case_attributes"
        }

    for role in TIME_ROLES:
        if fields.get(role) is not None:
            fields["occurred_at"] = fields[role]
            break
    else:
        if not any(error.field in TIME_ROLES for error in errors):
            first_time_role = next(role for role in TIME_ROLES if role in indices)
            errors.append(
                PreviewError(
                    row=row.row,
                    column_index=indices[first_time_role],
                    field=first_time_role,
                    message="Укажи хотя бы одну временную отметку.",
                )
            )

    start = fields.get("started_at")
    end = fields.get("ended_at")
    invalid_interval = (
        isinstance(start, str)
        and isinstance(end, str)
        and datetime.fromisoformat(end.replace("Z", "+00:00"))
        < datetime.fromisoformat(start.replace("Z", "+00:00"))
    )
    if invalid_interval:
        errors.append(
            PreviewError(
                row=row.row,
                column_index=indices["ended_at"],
                field="ended_at",
                message="Окончание действия раньше начала.",
            )
        )

    errors.sort(key=lambda error: error.column_index)
    required = REQUIRED_ROLES | {"occurred_at"}
    if all(fields.get(role) is not None for role in required) and not any(
        error.field in TIME_ROLES for error in errors
    ):
        event = {role: value for role, value in fields.items() if value is not None}
        if "event_attributes" in roles.values():
            event["attributes"] = {
                columns[i].name: typed_values[i]
                for i, role in roles.items()
                if role == "event_attributes"
            }
        row.event = PreviewEvent.model_validate(event)


def build_csv_preview(
    content: bytes, request: ImportPreviewRequest
) -> ImportPreviewResponse:
    return parse_csv_import(content, request, preview=True)
