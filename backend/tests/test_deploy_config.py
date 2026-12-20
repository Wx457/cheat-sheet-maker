"""L-2 部署加固：CORS 来源与 Qdrant API key。"""

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.infrastructure.rag import qdrant_store


def test_cors_origins_fall_back_to_clerk_authorized_parties():
    s = Settings()
    s.CORS_ALLOWED_ORIGINS = []
    s.CLERK_AUTHORIZED_PARTIES = ["https://app.example.com", "chrome-extension://abc"]
    assert s.cors_origins() == ["https://app.example.com", "chrome-extension://abc"]


def test_cors_origins_explicit_setting_wins():
    s = Settings()
    s.CORS_ALLOWED_ORIGINS = ["https://app.example.com"]
    s.CLERK_AUTHORIZED_PARTIES = ["http://localhost:3000"]
    assert s.cors_origins() == ["https://app.example.com"]


def test_cors_rejects_unknown_origin_and_allows_configured_one():
    from main import app
    from app.core.config import settings

    client = TestClient(app)
    allowed = settings.cors_origins()[0]
    headers = {"Access-Control-Request-Method": "POST"}

    ok = client.options("/api/courses", headers={**headers, "Origin": allowed})
    assert ok.headers.get("access-control-allow-origin") == allowed

    bad = client.options("/api/courses", headers={**headers, "Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad.headers


def _client_kwargs(api_key: str, timeout=None) -> dict:
    with (
        patch.object(qdrant_store.settings, "QDRANT_API_KEY", api_key),
        patch.object(qdrant_store, "QdrantClient") as client_cls,
    ):
        qdrant_store.make_qdrant_client(timeout=timeout)
    return client_cls.call_args.kwargs


def test_qdrant_client_without_api_key_for_local_dev():
    kwargs = _client_kwargs("")
    assert "api_key" not in kwargs
    assert "timeout" not in kwargs


def test_qdrant_client_with_api_key_uses_plain_http_inside_compose():
    kwargs = _client_kwargs("secret", timeout=2)
    assert kwargs["api_key"] == "secret"
    assert kwargs["https"] is False
    assert kwargs["timeout"] == 2


def test_500_hides_raw_error_from_client(monkeypatch, caplog):
    """L-2：500 只返回通用提示，原始错误（可能含表名 / 错误码）只进服务器日志。"""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.api import courses as courses_api
    from conftest import bearer

    class BrokenService:
        async def list_courses(self, user_id):
            raise RuntimeError("permission denied for table users (42501)")

    monkeypatch.setattr(courses_api, "_require_service", lambda: BrokenService())
    app = FastAPI()
    app.include_router(courses_api.router)

    with caplog.at_level("ERROR", logger="app.errors"):
        res = TestClient(app).get("/api/courses", headers=bearer("user_a"))

    assert res.status_code == 500
    assert res.json()["detail"] == "Could not load courses. Please try again later."
    assert "42501" not in res.text
    assert "42501" in caplog.text
