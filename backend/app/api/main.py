from fastapi import APIRouter

from app.api.routes import (
    data_models,
    imports,
    login,
    logs,
    private,
    sources,
    statistics,
    users,
    utils,
)
from app.core.config import settings

api_router = APIRouter()
api_router.include_router(login.router)
api_router.include_router(users.router)
api_router.include_router(utils.router)
api_router.include_router(imports.router)
api_router.include_router(data_models.router)
api_router.include_router(sources.router)
api_router.include_router(logs.router)
api_router.include_router(statistics.router)


if settings.ENVIRONMENT == "local":
    api_router.include_router(private.router)
