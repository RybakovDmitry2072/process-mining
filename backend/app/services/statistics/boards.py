from datetime import datetime, timezone
from functools import partial
from uuid import UUID

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.imports_drafts import ImportPreviewRequest
from app.api.schemas.statistics import (
    MAX_BINS,
    MAX_TOP,
    MAX_WIDGETS,
    CatalogOption,
    CatalogWidget,
    StatisticsBoard,
    StatisticsCatalog,
)
from app.core.workers import run_heavy_work
from app.models import EventLog, ImportDraft, LogStatisticsBoard
from app.services.imports.preview import open_import_rows


async def load_statistics_board(
    session: AsyncSession, log_id: UUID, user_id: UUID
) -> StatisticsBoard:
    row = (
        await session.exec(
            select(LogStatisticsBoard.revision, LogStatisticsBoard.configuration).where(
                LogStatisticsBoard.log_id == log_id,
                LogStatisticsBoard.user_id == user_id,
            )
        )
    ).one_or_none()
    if row is None:
        return StatisticsBoard(revision=0)
    revision, configuration = row
    return StatisticsBoard.model_validate({**configuration, "revision": revision})


async def save_statistics_board(
    session: AsyncSession, log_id: UUID, user_id: UUID, board: StatisticsBoard
) -> StatisticsBoard | None:
    configuration = board.model_dump(mode="json", exclude={"revision"})
    revision = board.revision + 1
    # Release the access check's read transaction before attempting a write.
    await session.rollback()

    if board.revision == 0:
        session.add(
            LogStatisticsBoard(
                log_id=log_id,
                user_id=user_id,
                revision=revision,
                configuration=configuration,
            )
        )
        try:
            await session.commit()
        except IntegrityError:
            await session.rollback()
            existing = await load_statistics_board(session, log_id, user_id)
            if existing.revision == 0:
                raise
            return None
    else:
        statement = (
            update(LogStatisticsBoard)
            .where(
                col(LogStatisticsBoard.log_id) == log_id,
                col(LogStatisticsBoard.user_id) == user_id,
                col(LogStatisticsBoard.revision) == board.revision,
            )
            .values(
                revision=revision,
                configuration=configuration,
                updated_at=datetime.now(timezone.utc),
            )
            .returning(col(LogStatisticsBoard.revision))
        )
        result = await session.exec(statement)
        if result.scalar_one_or_none() is None:
            await session.rollback()
            return None
        await session.commit()

    return board.model_copy(update={"revision": revision})


def read_case_attribute_names(
    content: bytes, file_format: str, request: ImportPreviewRequest, indices: list[int]
) -> list[str]:
    with open_import_rows(content, file_format, request, preview=True) as (names, _):
        return sorted(names[index] for index in indices)


async def case_attribute_names(session: AsyncSession, log: EventLog) -> list[str]:
    indices = log.settings.get("mapping", {}).get("case_attributes", [])
    if not indices:
        return []

    # The source header also identifies mapped attributes whose values are all missing.
    content, file_format = (
        await session.exec(
            select(ImportDraft.content, ImportDraft.format).where(
                ImportDraft.id == log.import_id
            )
        )
    ).one()
    request = ImportPreviewRequest.model_validate({"source": log.settings["source"]})
    return await run_heavy_work(
        partial(read_case_attribute_names, content, file_format, request, indices)
    )


def build_catalog(attributes: list[str]) -> StatisticsCatalog:
    top = CatalogOption(minimum=1, maximum=MAX_TOP, default=10)
    widgets = [
        CatalogWidget(
            type="kpi",
            displays=["number"],
            params={
                "metric": CatalogOption(
                    values=[
                        "case_count",
                        "event_count",
                        "variant_count",
                        "median_duration",
                    ],
                    default="case_count",
                ),
            },
        ),
        CatalogWidget(
            type="case_starts",
            displays=["line", "bar"],
            params={
                "interval": CatalogOption(
                    values=["day", "week", "month"], default="week"
                ),
            },
        ),
        CatalogWidget(
            type="case_duration_histogram",
            displays=["histogram"],
            params={
                "bins": CatalogOption(minimum=1, maximum=MAX_BINS, default=10),
            },
        ),
        CatalogWidget(
            type="activity_frequency",
            displays=["horizontal_bar"],
            params={
                "measure": CatalogOption(
                    values=["event_count", "case_count"], default="event_count"
                ),
                "limit": top,
            },
        ),
        CatalogWidget(
            type="top_variants", displays=["horizontal_bar"], params={"limit": top}
        ),
    ]
    if attributes:
        widgets.append(
            CatalogWidget(
                type="case_attribute",
                displays=["horizontal_bar"],
                params={"attribute": CatalogOption(values=attributes)},
            )
        )
    return StatisticsCatalog(
        widgets=widgets,
        case_attributes=attributes,
        max_widgets=MAX_WIDGETS,
    )
