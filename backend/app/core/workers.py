from collections.abc import Callable
from typing import TypeVar

from anyio import CapacityLimiter, to_thread
from anyio.lowlevel import RunVar

T = TypeVar("T")
_limiter: RunVar[CapacityLimiter] = RunVar("process_mining_worker_limiter")


async def run_heavy_work(work: Callable[[], T]) -> T:
    limiter = _limiter.get(None)
    if limiter is None:
        limiter = CapacityLimiter(2)
        _limiter.set(limiter)
    return await to_thread.run_sync(work, limiter=limiter)
