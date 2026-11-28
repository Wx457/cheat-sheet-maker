"""上线准备 L-1：用量统计（usage_events + token）与限额（429）。"""

import asyncio
import json
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import courses as courses_api
from app.api import generate as generate_api
from app.api import usage as usage_api
from app.application.services import course_service, usage_service
from app.core.config import settings
from app.infrastructure.llm import usage_meter
from app.infrastructure.llm.usage_meter import TokenUsage, record_llm_usage, start_metering

from conftest import bearer
from fake_supabase import FakeSupabase

META = {"_type": "meta", "title": "T"}
SECTION = {"title": "S", "items": [{"type": "text", "content": "x"}]}
PAYLOAD = {"page_limit": "1_page", "selected_topics": [{"title": "S", "relevance_score": 0.9}]}


def usage_metadata(prompt=100, output=20, thoughts=5):
    return SimpleNamespace(
        prompt_token_count=prompt, candidates_token_count=output, thoughts_token_count=thoughts
    )


class FakeGemini:
    model_name = "gemini-test"


class Service:
    """模拟真实服务：生成过程中像 GeminiClient 一样把 token 记进当前计量器。"""

    def __init__(self, mode="ok"):
        self.mode = mode
        self.gemini = FakeGemini()
        self.calls = 0

    async def stream_cheat_sheet_sections(self, request_data, user_id):
        self.calls += 1
        # 与 _stream_llm_objects 相同：在线程里调用 Gemini，靠 copy_context 继承计量器
        await asyncio.to_thread(record_llm_usage, usage_metadata())
        yield f"data: {json.dumps(META)}\n\n"
        if self.mode == "fail_early":
            raise RuntimeError("Gemini 500")
        if self.mode == "meta_only":
            yield "data: [DONE]\n\n"
            return
        yield f"data: {json.dumps(SECTION)}\n\n"
        if self.mode == "fail_late":
            raise RuntimeError("stream cut")
        yield "data: [DONE]\n\n"

    async def stream_regenerated_sections(self, request_data, user_id):
        self.calls += 1
        record_llm_usage(usage_metadata(50, 10, 0))
        yield f"data: {json.dumps({'_index': 0, 'title': 'S2', 'items': []})}\n\n"
        yield "data: [DONE]\n\n"

    async def generate_outline(self, **kwargs):
        self.calls += 1
        record_llm_usage(usage_metadata(30, 7, 3))
        return {"topics": [{"title": "A", "relevance_score": 0.9}]}


@pytest.fixture
def env(monkeypatch):
    store = FakeSupabase()
    service = Service()
    monkeypatch.setattr(usage_service, "get_supabase_store", lambda: store)
    monkeypatch.setattr(course_service, "get_supabase_store", lambda: store)
    monkeypatch.setattr(generate_api.CheatSheetService, "default", classmethod(lambda cls: service))
    monkeypatch.setattr(
        usage_api,
        "get_qdrant_store",
        lambda: SimpleNamespace(get_user_chunk_count=lambda user_id, course_id=None: 123),
    )
    monkeypatch.setattr(settings, "USAGE_GENERATE_PER_MONTH", 2)
    monkeypatch.setattr(settings, "USAGE_REGENERATE_PER_DAY", 1)
    monkeypatch.setattr(settings, "USAGE_OUTLINE_PER_DAY", 1)
    monkeypatch.setattr(settings, "USAGE_MAX_COURSES", 1)
    monkeypatch.setattr(settings, "ADMIN_USER_IDS", ["admin-1"])
    app = FastAPI()
    app.include_router(generate_api.router)
    app.include_router(courses_api.router)
    app.include_router(usage_api.router)
    client = TestClient(app, raise_server_exceptions=False)
    return SimpleNamespace(client=client, store=store, service=service)


def generate(client, user="user-1", payload=None, **extra):
    return client.post(
        "/api/generate/stream", headers=bearer(user), json={**(payload or PAYLOAD), **extra}
    )


def regen_body():
    return {"sections": [{"title": "S", "items": []}], "selected_indices": [0]}


# ── 计量器 ────────────────────────────────────────────────────────────────────


def test_meter_accumulates_and_ignores_missing_fields():
    meter = TokenUsage()
    meter.add(usage_metadata(10, 2, 1))
    meter.add(SimpleNamespace(prompt_token_count=5, candidates_token_count=None))
    meter.add(None)
    assert (meter.input_tokens, meter.output_tokens, meter.thinking_tokens, meter.calls) == (
        15,
        2,
        1,
        2,
    )


def test_record_without_meter_is_noop():
    usage_meter._current.set(None)
    record_llm_usage(usage_metadata())  # 不抛错


def test_meter_is_shared_with_worker_threads():
    async def scenario():
        meter = start_metering()
        await asyncio.to_thread(record_llm_usage, usage_metadata(1, 1, 1))
        return meter

    meter = asyncio.run(scenario())
    assert meter.input_tokens == 1


def test_gemini_stream_records_last_cumulative_usage(monkeypatch):
    from app.infrastructure.llm import gemini_client

    chunks = [
        SimpleNamespace(text='{"a"', usage_metadata=usage_metadata(10, 1, 0)),
        SimpleNamespace(text=": 1}", usage_metadata=usage_metadata(10, 4, 2)),
        SimpleNamespace(text=None, usage_metadata=None),
    ]
    client = gemini_client.GeminiClient.__new__(gemini_client.GeminiClient)
    client.model_name = "m"
    client.client = SimpleNamespace(
        models=SimpleNamespace(generate_content_stream=lambda **kw: iter(chunks))
    )
    meter = start_metering()
    assert "".join(client.generate_text_stream("p")) == '{"a": 1}'
    assert (meter.input_tokens, meter.output_tokens, meter.thinking_tokens) == (10, 4, 2)


# ── 记录 ──────────────────────────────────────────────────────────────────────


def test_generation_records_event_with_tokens(env):
    res = generate(env.client)
    assert res.status_code == 200
    [event] = env.store.usage
    assert event["kind"] == "generate"
    assert event["billable"] and event["succeeded"] and not event["cached"]
    assert (event["input_tokens"], event["output_tokens"], event["thinking_tokens"]) == (100, 20, 5)
    assert event["model"] == "gemini-test"
    assert event["user_id"] == "db-user-1"


def test_cache_hit_is_recorded_but_not_billable(env):
    generate(env.client)
    generate(env.client)
    assert env.service.calls == 1
    first, second = env.store.usage
    assert second["cached"] and not second["billable"] and second["input_tokens"] == 0


def test_failure_before_any_section_is_not_billable(env):
    env.service.mode = "fail_early"
    generate(env.client)
    [event] = env.store.usage
    assert not event["succeeded"] and not event["billable"]
    assert event["input_tokens"] == 100  # 已经花掉的 token 照样记


def test_failure_after_sections_is_billable(env):
    env.service.mode = "fail_late"
    generate(env.client)
    [event] = env.store.usage
    assert not event["succeeded"] and event["billable"]


def test_meta_only_result_is_not_billable(env):
    env.service.mode = "meta_only"
    generate(env.client)
    [event] = env.store.usage
    assert not event["succeeded"] and not event["billable"]


def test_outline_and_regenerate_are_recorded(env):
    assert env.client.post("/api/outline", headers=bearer("user-1"), json={}).status_code == 200
    assert (
        env.client.post(
            "/api/generate/regenerate", headers=bearer("user-1"), json=regen_body()
        ).status_code
        == 200
    )
    kinds = [(e["kind"], e["billable"], e["input_tokens"]) for e in env.store.usage]
    assert kinds == [("outline", True, 30), ("regenerate", True, 50)]


# ── 限额 ──────────────────────────────────────────────────────────────────────


def test_generate_monthly_limit_returns_429_with_detail(env):
    generate(env.client, user_context="a")
    generate(env.client, user_context="b")
    res = generate(env.client, user_context="c")
    assert res.status_code == 429
    detail = res.json()["detail"]
    assert detail["code"] == "quota_exceeded"
    assert (detail["kind"], detail["limit"], detail["used"], detail["period"]) == (
        "generate",
        2,
        2,
        "month",
    )
    assert "resets" in detail["message"]
    assert int(res.headers["Retry-After"]) > 0
    assert env.service.calls == 2


def test_cache_hit_still_served_when_over_quota(env):
    generate(env.client, user_context="a")
    generate(env.client, user_context="b")
    res = generate(env.client, user_context="a")
    assert res.status_code == 200 and res.headers["X-Cache"] == "HIT"


def test_no_cache_request_counts_against_quota(env):
    generate(env.client)
    generate(env.client, no_cache=True)
    assert generate(env.client, no_cache=True).status_code == 429


def test_failed_generations_do_not_use_quota(env):
    env.service.mode = "fail_early"
    for i in range(3):
        generate(env.client, user_context=str(i))
    env.service.mode = "ok"
    assert generate(env.client, user_context="ok").status_code == 200


def test_limits_are_per_user(env):
    generate(env.client, user_context="a")
    generate(env.client, user_context="b")
    assert generate(env.client, user="user-2", user_context="a").status_code == 200


def test_regenerate_and_outline_daily_limits(env):
    h = bearer("user-1")
    assert (
        env.client.post("/api/generate/regenerate", headers=h, json=regen_body()).status_code == 200
    )
    res = env.client.post("/api/generate/regenerate", headers=h, json=regen_body())
    assert res.status_code == 429 and res.json()["detail"]["period"] == "day"
    assert env.client.post("/api/outline", headers=h, json={}).status_code == 200
    assert env.client.post("/api/outline", headers=h, json={}).status_code == 429


def test_admin_is_exempt_but_still_recorded(env):
    for i in range(3):
        assert generate(env.client, user="admin-1", user_context=str(i)).status_code == 200
    assert len(env.store.usage) == 3


def test_zero_means_unlimited(env, monkeypatch):
    monkeypatch.setattr(settings, "USAGE_GENERATE_PER_MONTH", 0)
    for i in range(3):
        assert generate(env.client, user_context=str(i)).status_code == 200


def test_course_limit_excludes_default_course(env):
    h = bearer("user-1")
    env.client.get("/api/courses", headers=h)  # 建默认课程
    assert env.client.post("/api/courses", headers=h, json={"name": "CS229"}).status_code == 201
    res = env.client.post("/api/courses", headers=h, json={"name": "CS231n"})
    assert res.status_code == 429
    assert res.json()["detail"]["kind"] == "courses"
    assert "Retry-After" not in res.headers


def test_quota_check_failure_allows_request(env, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("relation usage_events does not exist")

    monkeypatch.setattr(env.store, "count_billable_usage", boom)
    monkeypatch.setattr(env.store, "record_usage_event", boom)
    for i in range(3):
        assert generate(env.client, user_context=str(i)).status_code == 200


def test_no_supabase_means_no_limits(env, monkeypatch):
    monkeypatch.setattr(usage_service, "get_supabase_store", lambda: None)
    for i in range(3):
        assert generate(env.client, user_context=str(i)).status_code == 200


# ── 查询接口 ──────────────────────────────────────────────────────────────────


def test_usage_summary(env):
    h = bearer("user-1")
    generate(env.client)
    generate(env.client)  # 缓存命中：不计次数、不计 token
    env.client.post("/api/outline", headers=h, json={})
    body = env.client.get("/api/usage", headers=h).json()
    quotas = {q["kind"]: q for q in body["quotas"]}
    assert body["plan"] == "free" and body["exempt"] is False
    assert (quotas["generate"]["used"], quotas["generate"]["limit"]) == (1, 2)
    assert quotas["outline"]["used"] == 1
    assert quotas["regenerate"]["used"] == 0
    assert quotas["courses"]["limit"] == 1
    assert (quotas["chunks"]["used"], quotas["chunks"]["limit"]) == (
        123,
        settings.MAX_CHUNKS_PER_USER,
    )
    assert body["tokens_this_month"] == {
        "input_tokens": 130,
        "output_tokens": 27,
        "thinking_tokens": 8,
        "calls": 2,
    }
    resets = datetime.fromisoformat(quotas["generate"]["resets_at"])
    assert resets.day == 1 and resets > datetime.now(timezone.utc)


def test_usage_summary_for_admin_has_no_limits(env):
    body = env.client.get("/api/usage", headers=bearer("admin-1")).json()
    assert body["exempt"] is True
    assert all(q["limit"] is None for q in body["quotas"] if q["kind"] != "chunks")


def test_usage_summary_503_without_supabase(env, monkeypatch):
    monkeypatch.setattr(usage_service, "get_supabase_store", lambda: None)
    assert env.client.get("/api/usage", headers=bearer("user-1")).status_code == 503


def test_admin_report(env):
    generate(env.client, user="user-1")
    generate(env.client, user="user-1")  # cache hit
    generate(env.client, user="user-2")
    assert env.client.get("/api/usage/admin", headers=bearer("user-1")).status_code == 403
    rows = env.client.get("/api/usage/admin?days=7", headers=bearer("admin-1")).json()
    by_user = {r["clerk_id"]: r for r in rows}
    assert by_user["user-1"]["generate"] == 1 and by_user["user-1"]["cache_hits"] == 1
    assert by_user["user-2"]["input_tokens"] == 100
