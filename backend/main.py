import asyncio

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.api import generate_router
from app.api.rag import router as rag_router
from app.api.cheat_sheets import router as cheat_sheets_router
from app.api.auth import router as auth_router
from app.api.courses import router as courses_router
from app.api.usage import router as usage_router
from app.core.config import settings
from app.infrastructure.rag.qdrant_store import make_qdrant_client

app = FastAPI(title="Cheat Sheet Maker API")

app.add_middleware(
    CORSMiddleware,
    # L-2：只允许 webapp 与插件的来源（见 settings.cors_origins）；鉴权用 Bearer，不需要 credentials
    allow_origins=settings.cors_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(generate_router)
app.include_router(rag_router, prefix="/api/rag", tags=["RAG"])
app.include_router(cheat_sheets_router, tags=["CheatSheets"])
app.include_router(auth_router, tags=["Auth"])
app.include_router(courses_router, tags=["Courses"])
app.include_router(usage_router, tags=["Usage"])


@app.get("/health")
async def health() -> dict:
    checks: dict[str, str] = {"api": "ok"}
    degraded = False

    # Qdrant 是生成链路的必需依赖（RAG 检索）。
    # Supabase 不在此检查：它是外部托管服务，挂掉只影响保存，且每 20s 的 healthcheck
    # 都去请求它没有必要。
    def _ping_qdrant() -> None:
        client = make_qdrant_client(timeout=2)
        try:
            client.get_collections()
        finally:
            client.close()

    try:
        await asyncio.to_thread(_ping_qdrant)
        checks["qdrant"] = "ok"
    except Exception as exc:
        degraded = True
        checks["qdrant"] = f"error: {exc}"

    if degraded:
        raise HTTPException(
            status_code=503,
            detail={"status": "degraded", "checks": checks},
        )

    return {"status": "ok", "checks": checks}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
