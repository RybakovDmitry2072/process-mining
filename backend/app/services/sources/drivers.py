from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from functools import partial
from typing import Any
from uuid import UUID

import sqlglot
from sqlalchemy import Connection, create_engine, inspect
from sqlalchemy.engine import URL
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.pool import NullPool
from sqlglot import exp
from sqlglot.errors import SqlglotError

from app.api.schemas.sources import (
    ConnectionCheck,
    PreviewRequest,
    SourceColumn,
    SourcePreview,
    SourceTable,
)
from app.core.workers import run_heavy_work
from app.models import SourceConnection
from app.services.sources.credentials import decrypt_password
from app.services.sources.errors import InvalidSource, SourceUnavailable

PREVIEW_LIMIT = 50
QUERY_TIMEOUT = 15


@dataclass(frozen=True)
class DatabaseDriver:
    dialect: str
    parser_dialect: str

    def connection_options(
        self, source: SourceConnection
    ) -> tuple[URL, dict[str, Any]]:
        password = decrypt_password(source.encrypted_password)
        url = URL.create(
            self.dialect,
            username=source.username,
            password=password,
            host=source.host,
            port=source.port,
            database=source.database,
        )
        if source.kind == "postgresql":
            return url, {
                "connect_timeout": 10,
                "sslmode": "verify-full" if source.tls else "disable",
                "options": f"-c statement_timeout={QUERY_TIMEOUT * 1000} -c default_transaction_read_only=on",
            }
        if source.kind in {"mysql", "mariadb"}:
            return url, {
                "connect_timeout": 10,
                "read_timeout": QUERY_TIMEOUT,
                "write_timeout": QUERY_TIMEOUT,
                "ssl": {"check_hostname": True} if source.tls else None,
                "ssl_verify_cert": source.tls,
                "ssl_verify_identity": source.tls,
            }
        if source.kind == "mssql":
            return url, {
                "login_timeout": 10,
                "timeout": QUERY_TIMEOUT,
                "encryption": "require" if source.tls else "off",
            }
        oracle_options: dict[str, Any] = {
            "tcp_connect_timeout": 10,
            "retry_count": 0,
            "protocol": "tcps" if source.tls else "tcp",
        }
        if source.oracle_mode == "service":
            url = url.set(database="", query={"service_name": source.database})
        return url, oracle_options

    @contextmanager
    def connect(self, source: SourceConnection) -> Iterator[Connection]:
        url, options = self.connection_options(source)
        try:
            engine = create_engine(
                url,
                connect_args=options,
                poolclass=NullPool,
                hide_parameters=True,
            )
        except (ImportError, ModuleNotFoundError) as error:
            raise SourceUnavailable(
                "На сервере не установлен драйвер выбранной СУБД."
            ) from error
        try:
            with engine.connect() as connection:
                if source.kind in {"mysql", "mariadb"}:
                    connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                elif source.kind == "oracle":
                    connection.connection.driver_connection.call_timeout = (
                        QUERY_TIMEOUT * 1000
                    )
                    connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                yield connection
        except (SQLAlchemyError, OSError, ValueError) as error:
            # Driver messages may contain SQL, credentials or sensitive row values.
            raise SourceUnavailable(
                "Операция с источником не выполнена. Проверьте адрес, реквизиты, "
                "права чтения, сертификат и доступность сервера. "
                "Возможно, превышено время ожидания."
            ) from error
        finally:
            engine.dispose()


DRIVERS = {
    "postgresql": DatabaseDriver("postgresql+psycopg", "postgres"),
    "mysql": DatabaseDriver("mysql+pymysql", "mysql"),
    "mariadb": DatabaseDriver("mariadb+pymysql", "mysql"),
    "mssql": DatabaseDriver("mssql+pymssql", "tsql"),
    "oracle": DatabaseDriver("oracle+oracledb", "oracle"),
}


def source_sql(body: PreviewRequest, dialect: str, limit_rows: int | None = None) -> str:
    if body.mode == "table":
        if not body.table_name.strip():
            raise InvalidSource("Выберите таблицу или представление.")
        table = exp.Table(this=exp.to_identifier(body.table_name, quoted=True))
        if body.schema_name:
            table.set("db", exp.to_identifier(body.schema_name, quoted=True))
        statement = exp.select("*").from_(table)
    else:
        try:
            statements = sqlglot.parse(body.query, read=dialect)
        except SqlglotError as error:
            raise InvalidSource("Проверьте синтаксис SQL-запроса.") from error
        if len(statements) != 1 or not isinstance(statements[0], exp.Query):
            raise InvalidSource("Введите один SELECT-запрос.")
        statement = statements[0]
        if any(
            isinstance(node, (exp.DDL, exp.DML, exp.Into, exp.Lock, exp.Command))
            for node in statement.walk()
        ):
            raise InvalidSource("Запрос должен только читать данные.")
    if limit_rows is None:
        return statement.sql(dialect=dialect)
    # Bound the result at the source, preserving a smaller user-specified limit.
    limit = statement.args.get("limit")
    if limit is None:
        statement = statement.limit(limit_rows)
    else:
        expression = limit.expression
        if not isinstance(expression, exp.Literal) or not expression.is_int:
            raise InvalidSource("Для предпросмотра укажите числовой LIMIT или TOP.")
        statement = statement.limit(min(int(expression.this), limit_rows))
    return statement.sql(dialect=dialect)


def preview_sql(body: PreviewRequest, dialect: str) -> str:
    return source_sql(body, dialect, PREVIEW_LIMIT + 1)


def preview_value(value: Any) -> str | int | float | bool | None:
    if value is None or isinstance(value, (str, int, bool)):
        return value[:4000] if isinstance(value, str) else value
    if isinstance(value, float):
        return str(value) if value != value or abs(value) == float("inf") else value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, (Decimal, UUID)):
        return str(value)
    if isinstance(value, bytes):
        return f"[Двоичные данные, {len(value)} байт]"
    return str(value)[:4000]


def inspect_source(
    source: SourceConnection,
    operation: str,
    schema: str | None,
    body: PreviewRequest | None,
) -> Any:
    driver = DRIVERS[source.kind]
    sql = preview_sql(body, driver.parser_dialect) if body else None
    with driver.connect(source) as connection:
        inspector = inspect(connection)
        if operation == "check":
            connection.exec_driver_sql(
                "SELECT 1 FROM DUAL" if source.kind == "oracle" else "SELECT 1"
            )
            return ConnectionCheck(message="Подключение установлено.")
        if operation == "schemas":
            return sorted(inspector.get_schema_names())
        if operation == "tables":
            return [
                SourceTable(name=name, kind=kind)
                for kind, names in (
                    ("table", inspector.get_table_names(schema=schema)),
                    ("view", inspector.get_view_names(schema=schema)),
                )
                for name in sorted(names)
            ]
        if body is None or sql is None:
            raise InvalidSource("Укажите источник для предпросмотра.")
        columns: list[SourceColumn] = []
        if body.mode == "table":
            columns = [
                SourceColumn(
                    name=column["name"],
                    data_type=str(column["type"]),
                    nullable=column.get("nullable"),
                )
                for column in inspector.get_columns(
                    body.table_name, schema=body.schema_name
                )
            ]
        with connection.execution_options(stream_results=True).exec_driver_sql(
            sql
        ) as result:
            names = list(result.keys())
            if not columns:
                columns = [SourceColumn(name=name, data_type="") for name in names]
            rows = result.fetchmany(PREVIEW_LIMIT + 1)
        return SourcePreview(
            columns=columns,
            rows=[
                [preview_value(value) for value in row] for row in rows[:PREVIEW_LIMIT]
            ],
            truncated=len(rows) > PREVIEW_LIMIT,
        )


async def query_source(
    source: SourceConnection,
    operation: str,
    schema: str | None = None,
    body: PreviewRequest | None = None,
) -> Any:
    return await run_heavy_work(
        partial(inspect_source, source, operation, schema, body)
    )
