import pytest
from sqlalchemy.ext.asyncio import AsyncEngine

from app.backend_pre_start import init


@pytest.mark.anyio
async def test_init_successful_connection(test_engine: AsyncEngine) -> None:
    await init(test_engine)
