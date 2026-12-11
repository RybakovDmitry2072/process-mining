import csv
import math
import re
from datetime import datetime, timezone
from io import BytesIO, TextIOWrapper
from itertools import islice
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.api.schemas.imports_drafts import (
    ColumnType,
    ImportPreviewRequest,
    ImportPreviewResponse,
    PreviewColumn,
    PreviewError,
    PreviewRow,
)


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
) -> str | int | float | bool | None:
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


def build_csv_preview(
    content: bytes, request: ImportPreviewRequest
) -> ImportPreviewResponse:
    encoding = "utf-8-sig" if request.source.encoding == "utf-8" else "cp1251"

    try:
        with TextIOWrapper(BytesIO(content), encoding=encoding, newline="") as stream:
            reader = csv.reader(
                stream, delimiter=request.source.delimiter, strict=True
            )
            names = [name.strip() for name in next(reader, [])]
            if not names or not all(names) or len(set(names)) != len(names):
                raise InvalidPreview("invalid_headers", "Проверь заголовки колонок.")

            nonempty_rows = (
                (number, cells)
                for number, cells in enumerate(reader, 2)
                if any(cell.strip() for cell in cells)
            )
            records = list(islice(nonempty_rows, 20))
    except (UnicodeError, csv.Error) as error:
        raise InvalidPreview("invalid_source", "Не удалось прочитать CSV.") from error

    mapping = request.mapping.model_dump() if request.mapping is not None else {}
    roles = {index: role for role, index in mapping.items()}
    if len(roles) != len(mapping) or any(not 0 <= i < len(names) for i in roles):
        raise InvalidPreview(
            "invalid_mapping", "Для ролей нужны разные существующие колонки."
        )

    overrides = request.column_types or {}
    if any(not 0 <= i < len(names) for i in overrides):
        raise InvalidPreview(
            "invalid_column_types", "Указан несуществующий индекс колонки."
        )

    columns = []
    for index, name in enumerate(names):
        role = roles.get(index)
        default_type = "datetime" if role == "occurred_at" else "string"
        option = overrides.get(index, ColumnType(data_type=default_type))

        if role and option.data_type != default_type:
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
    if request.timezone is None and (mapping or uses_datetime):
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
            typed_values = []
            errors = []

            for value, column in zip(values, columns, strict=True):
                role = roles.get(column.index)
                try:
                    typed_values.append(
                        convert_cell(value, column, zone, required=role is not None)
                    )
                except (ValueError, OverflowError) as error:
                    typed_values.append(None)
                    details = {"field": role} if role is not None else {}
                    message = str(error)
                    if column.data_type == "datetime" and value and value.strip():
                        message = "Некорректная дата или время."
                    errors.append(
                        PreviewError(
                            row=row_number,
                            column_index=column.index,
                            message=message,
                            **details,
                        )
                    )

            row.typed_values = typed_values
            row.errors = errors
            if mapping:
                event = {role: typed_values[index] for role, index in mapping.items()}
                row.event = (
                    {role: str(value) for role, value in event.items()}
                    if all(value is not None for value in event.values())
                    else None
                )

        rows.append(row)

    return ImportPreviewResponse(columns=columns, rows=rows)