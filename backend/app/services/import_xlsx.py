from collections.abc import Iterator
from contextlib import contextmanager
from io import BytesIO
from itertools import islice
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile
from zlib import error as ZlibError

from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from openpyxl.workbook import Workbook


class XlsxReadError(ValueError):
    pass


@contextmanager
def open_xlsx(content: bytes) -> Iterator[Workbook]:
    try:
        with BytesIO(content) as stream:
            workbook = load_workbook(
                stream, read_only=True, data_only=True, keep_links=False
            )
            try:
                yield workbook
            finally:
                workbook.close()
    except XlsxReadError:
        raise
    except (
        BadZipFile,
        InvalidFileException,
        ParseError,
        SyntaxError,
        ZlibError,
        OSError,
        KeyError,
        IndexError,
        TypeError,
        ValueError,
    ) as error:
        raise XlsxReadError("Не удалось прочитать книгу XLSX.") from error


def xlsx_sheet_names(content: bytes) -> list[str]:
    with open_xlsx(content) as workbook:
        names = [sheet.title for sheet in workbook.worksheets]
        if not names:
            raise XlsxReadError("В книге XLSX нет листов с таблицами.")
        return names


def nonempty_cells(values: tuple[object, ...]) -> list[object]:
    cells = list(values)
    while cells and (cells[-1] is None or cells[-1] == ""):
        cells.pop()
    return cells


@contextmanager
def open_xlsx_rows(
    content: bytes, sheet_name: str, limit: int
) -> Iterator[tuple[list[object], Iterator[tuple[int, list[object]]]]]:
    with open_xlsx(content) as workbook:
        sheet = next(
            (sheet for sheet in workbook.worksheets if sheet.title == sheet_name), None
        )
        if sheet is None:
            raise XlsxReadError(f"Лист «{sheet_name}» не найден в книге.")

        # Some writers save incorrect worksheet dimensions. Read the actual rows.
        sheet.reset_dimensions()
        rows = sheet.iter_rows(values_only=True)
        headers = nonempty_cells(next(rows, ()))
        nonempty_rows = (
            (number, nonempty_cells(values))
            for number, values in enumerate(rows, 2)
            if any(value is not None and str(value).strip() for value in values)
        )
        yield headers, islice(nonempty_rows, limit)
