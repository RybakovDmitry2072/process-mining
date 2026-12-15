import logging
from collections.abc import AsyncIterator, Callable, Iterable, Iterator
from functools import partial
from time import monotonic
from typing import TypeVar
from uuid import UUID, uuid4

import anyio
from anyio import from_thread
from redis.asyncio import Redis
from redis.exceptions import RedisError, ResponseError
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.imports_drafts import (
    ImportCommitRequest,
    ImportCommitResponse,
    ImportCounter,
    ImportJobResponse,
    ImportProgress,
    ImportStage,
    ImportUploadError,
    InvalidEventRowsResponse,
)
from app.core.db import session_factory
from app.core.workers import run_heavy_work
from app.models import Case, Event, EventLog
from app.services.imports.commit import (
    InvalidEventRows,
    commit_import_draft,
    commit_prepared_import,
    effective_settings,
    existing_log,
    prepare_records,
    write_import_batches,
)
from app.services.imports.drafts import get_owned_draft
from app.services.imports.preview import (
    InvalidPreview,
    normalize_import,
    open_import_rows,
)

logger = logging.getLogger(__name__)
STREAM = "process-mining:import-jobs"
GROUP = "import-workers"
TERMINAL_TTL = 3600
CLAIM_IDLE_MS = 60_000
T = TypeVar("T")
SessionFactory = Callable[[], AsyncSession]


class ImportJob(ImportJobResponse):
    owner_id: UUID
    import_id: UUID
    request: ImportCommitRequest


def job_key(job_id: UUID) -> str:
    return f"{STREAM}:{job_id}"


async def enqueue_import(
    redis: Redis, import_id: UUID, owner_id: UUID, request: ImportCommitRequest
) -> ImportJob:
    job = ImportJob(
        job_id=uuid4(), import_id=import_id, owner_id=owner_id, request=request
    )
    async with redis.pipeline() as transaction:
        transaction.set(job_key(job.job_id), job.model_dump_json())
        transaction.xadd(STREAM, {"job_id": str(job.job_id)})
        await transaction.execute()
    return job


async def load_import_job(redis: Redis, job_id: UUID) -> ImportJob | None:
    data = await redis.get(job_key(job_id))
    return ImportJob.model_validate_json(data) if data else None


def count_rows(rows: Iterable[T], report: Callable[[int], None]) -> Iterator[T]:
    count = 0
    last_report = monotonic()
    for row in rows:
        yield row
        count += 1
        now = monotonic()
        if now - last_report >= 0.2:
            report(count)
            last_report = now
    report(count)


def prepare_job_records(
    job: ImportJob,
    content: bytes,
    file_format: str,
    update: Callable[[ImportStage, int, int | None], None],
) -> tuple[EventLog, list[Case], list[Event]]:
    with open_import_rows(content, file_format, job.request, preview=False) as (
        headers,
        source_rows,
    ):
        rows = list(count_rows(source_rows, lambda done: update("reading", done, None)))

    count = len(rows)
    update("reading", count, count)
    update("validating", 0, 2 * count)
    parsed = normalize_import(
        headers,
        count_rows(rows, lambda done: update("validating", done, 2 * count)),
        job.request,
        row_count=count,
        preview=False,
    )
    return prepare_records(
        job.import_id,
        parsed,
        job.request,
        effective_settings(job.request),
        count_rows(
            parsed.rows,
            lambda done: update("validating", count + done, 2 * count),
        ),
    )


async def run_import_job(
    redis: Redis,
    job: ImportJob,
    new_session: SessionFactory = session_factory,
) -> None:
    async def publish() -> None:
        await redis.set(
            job_key(job.job_id),
            job.model_dump_json(),
            ex=TERMINAL_TTL if job.status in {"completed", "failed"} else None,
        )

    async def update(stage: ImportStage, done: int, total: int | None) -> None:
        job.stage = stage
        setattr(job.progress, stage, ImportCounter(done=done, total=total))
        await publish()

    def update_from_thread(stage: ImportStage, done: int, total: int | None) -> None:
        from_thread.run(update, stage, done, total)

    job.status = "running"
    job.stage = "reading"
    job.progress = ImportProgress()
    await publish()
    try:
        async with new_session() as session:
            draft = await get_owned_draft(session, job.import_id, job.owner_id)
            if draft is None:
                raise InvalidPreview("not_found", "Черновик импорта не найден.")

            if await existing_log(session, job.import_id) is not None:
                saved, _ = await commit_import_draft(session, draft, job.request)
            else:
                content, file_format = draft.content, draft.format
                await session.rollback()
                log, cases, events = await run_heavy_work(
                    partial(
                        prepare_job_records,
                        job,
                        content,
                        file_format,
                        update_from_thread,
                    )
                )
                total = 1 + len(cases) + len(events)
                await update("saving", 0, total)

                async def monitored_batches() -> AsyncIterator[int]:
                    done = 0
                    async for count in write_import_batches(
                        session, log, cases, events
                    ):
                        done += count
                        await update("saving", done, total)
                        yield count

                saved, _ = await commit_prepared_import(
                    session, log, log.settings, monitored_batches()
                )

            job.result = ImportCommitResponse(
                log_id=saved.id,
                case_count=saved.case_count,
                event_count=saved.event_count,
                warnings=saved.warnings,
            )
    except RedisError:
        # Keep the queue entry pending. A retry can recover a committed journal.
        raise
    except InvalidEventRows as error:
        job.error = InvalidEventRowsResponse(
            code=error.code,
            message=str(error),
            error_count=error.error_count,
            errors=error.errors,
        )
    except InvalidPreview as error:
        job.error = ImportUploadError(code=error.code, message=str(error))
    except Exception:
        logger.exception("Import job %s failed", job.job_id)
        job.error = ImportUploadError(
            code="import_failed", message="Не удалось сохранить журнал."
        )

    if job.result is None:
        job.status = "failed"
    else:
        job.status = "completed"
        job.stage = "saving"
        data = job.result
        total = 1 + data.case_count + data.event_count
        job.progress = ImportProgress(
            reading=ImportCounter(done=data.event_count, total=data.event_count),
            validating=ImportCounter(
                done=data.event_count * 2, total=data.event_count * 2
            ),
            saving=ImportCounter(done=total, total=total),
        )
    await publish()


async def import_worker(redis: Redis) -> None:
    consumer = str(uuid4())
    group_ready = False
    while True:
        try:
            if not group_ready:
                try:
                    await redis.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
                except ResponseError as error:
                    if not str(error).startswith("BUSYGROUP"):
                        raise
                group_ready = True

            _, messages, _ = await redis.xautoclaim(
                STREAM, GROUP, consumer, CLAIM_IDLE_MS, "0-0", count=1
            )
            if not messages:
                received = await redis.xreadgroup(
                    GROUP, consumer, {STREAM: ">"}, count=1, block=1000
                )
                if not received:
                    continue
                _, messages = received[0]

            for entry_id, data in messages:
                job = await load_import_job(redis, UUID(data["job_id"]))
                if job and job.status in {"queued", "running"}:
                    retry = False
                    async with anyio.create_task_group() as keepalive:
                        keepalive.start_soon(refresh_claim, redis, consumer, entry_id)
                        try:
                            await run_import_job(redis, job)
                        except RedisError:
                            retry = True
                        finally:
                            keepalive.cancel_scope.cancel()
                    if retry:
                        continue

                async with redis.pipeline() as transaction:
                    transaction.xack(STREAM, GROUP, entry_id)
                    transaction.xdel(STREAM, entry_id)
                    await transaction.execute()
        except RedisError:
            group_ready = False
            logger.warning("Import worker cannot access Redis", exc_info=True)
            await anyio.sleep(2)


async def refresh_claim(redis: Redis, consumer: str, entry_id: str) -> None:
    while True:
        await anyio.sleep(CLAIM_IDLE_MS / 3000)
        try:
            await redis.xclaim(STREAM, GROUP, consumer, 0, [entry_id], justid=True)
        except RedisError:
            logger.warning("Could not renew import queue claim", exc_info=True)
