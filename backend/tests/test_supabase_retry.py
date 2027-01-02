"""Supabase 空闲断连（RemoteProtocolError: Server disconnected）自动重试。"""

import httpx
import pytest

from app.infrastructure.db import supabase_store as mod


class _FlakyQuery:
    """模拟 client.table(...).select(...)...execute()：前 n 次断连，之后成功。"""

    def __init__(self, failures: int, exc: Exception):
        self.failures = failures
        self.exc = exc
        self.calls = 0

    def __getattr__(self, _name):
        return lambda *a, **k: self

    def execute(self):
        self.calls += 1
        if self.calls <= self.failures:
            raise self.exc
        return type("R", (), {"data": [{"id": "c1", "name": "Calc"}]})()


class _Client:
    def __init__(self, query):
        self.query = query

    def table(self, _name):
        return self.query


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch):
    monkeypatch.setattr(mod.time, "sleep", lambda _s: None)


def test_retries_after_server_disconnected():
    q = _FlakyQuery(1, httpx.RemoteProtocolError("Server disconnected"))
    rows = mod.SupabaseStore(_Client(q)).list_courses("u1")
    assert rows == [{"id": "c1", "name": "Calc", "sheet_count": 0}]
    assert q.calls == 2


def test_gives_up_after_three_attempts():
    q = _FlakyQuery(5, httpx.RemoteProtocolError("Server disconnected"))
    with pytest.raises(httpx.RemoteProtocolError):
        mod.SupabaseStore(_Client(q)).list_courses("u1")
    assert q.calls == 3


def test_does_not_retry_other_errors():
    q = _FlakyQuery(5, ValueError("bad"))
    with pytest.raises(ValueError):
        mod.SupabaseStore(_Client(q)).list_courses("u1")
    assert q.calls == 1
