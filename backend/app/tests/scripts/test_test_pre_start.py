import runpy
from unittest.mock import AsyncMock, patch


def test_pre_start_command() -> None:
    with patch("app.backend_pre_start.main", new_callable=AsyncMock) as main:
        runpy.run_module("app.tests_pre_start", run_name="__main__")

    main.assert_awaited_once_with()
