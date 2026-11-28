"""
Application Layer: 用量统计与限额（UPGRADE_PLAN 上线准备 · L-1）。

- 每次调用 Gemini 的请求记一条 usage_events（含 token），见 record_usage
- 限额按 UTC 自然月 / 自然日计 billable 事件；超额抛 UsageQuotaExceeded（API 层转 429）
- 课程数限额只数自建课程（默认课程 Uncategorized 不算）
- ADMIN_USER_IDS 不受限额约束（照样记录）
- 未配置 Supabase（本地 / CI）：不检查、不记录
- 套餐：目前所有人都是 free，限额来自 settings；接 Stripe 时只需改 get_user_plan / _limit
- 已知限制：先查后记，同一用户的并发请求可能超出 1~2 次
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Any, Dict, List, Optional

from app.core.config import settings
from app.infrastructure.db.supabase_store import get_supabase_store
from app.infrastructure.llm.usage_meter import TokenUsage

logger = logging.getLogger(__name__)


class UsageKind(str, Enum):
    outline = "outline"
    generate = "generate"
    regenerate = "regenerate"


# 每种调用的限额周期与对应配置项
_PERIODS = {
    UsageKind.generate: ("month", "USAGE_GENERATE_PER_MONTH"),
    UsageKind.regenerate: ("day", "USAGE_REGENERATE_PER_DAY"),
    UsageKind.outline: ("day", "USAGE_OUTLINE_PER_DAY"),
}

_LABELS = {
    "generate": "cheat sheet generations",
    "regenerate": "section regenerations",
    "outline": "outline generations",
    "courses": "courses",
}


@dataclass
class UsageQuotaExceeded(Exception):
    kind: str
    limit: int
    used: int
    period: Optional[str]  # "month" / "day" / None（不随时间重置的数量上限）
    resets_at: Optional[datetime]

    @property
    def message(self) -> str:
        label = _LABELS.get(self.kind, self.kind)
        if self.period is None:
            return f"You have reached the limit of {self.limit} {label}."
        when = self.resets_at.strftime("%Y-%m-%d %H:%M UTC") if self.resets_at else "later"
        per = "this month" if self.period == "month" else "today"
        return f"You have used all {self.limit} {label} {per}. The limit resets at {when}."

    def to_detail(self) -> Dict[str, Any]:
        return {
            "code": "quota_exceeded",
            "kind": self.kind,
            "limit": self.limit,
            "used": self.used,
            "period": self.period,
            "resets_at": self.resets_at.isoformat() if self.resets_at else None,
            "message": self.message,
        }


def get_user_plan(clerk_id: str) -> str:
    """接 Stripe 前所有人都是 free。"""
    return "free"


def is_exempt(clerk_id: str) -> bool:
    return clerk_id in settings.ADMIN_USER_IDS


def _limit(setting_name: str) -> Optional[int]:
    """0（或负数）= 不限，返回 None。"""
    value = int(getattr(settings, setting_name))
    return value if value > 0 else None


def period_bounds(period: str, now: Optional[datetime] = None) -> tuple[datetime, datetime]:
    """UTC 自然月 / 自然日的 [开始, 下次重置)。"""
    now = now or datetime.now(timezone.utc)
    if period == "day":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        return start, start + timedelta(days=1)
    start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    nxt = (start + timedelta(days=32)).replace(day=1)
    return start, nxt


async def _db_user_id(store, clerk_id: str) -> str:
    return await asyncio.to_thread(store.get_or_create_user_id, clerk_id)


async def check_quota(clerk_id: str, kind: UsageKind) -> None:
    """超额抛 UsageQuotaExceeded。查询失败时放行（不能因为统计挂了就不让用）。"""
    period, setting_name = _PERIODS[kind]
    limit = _limit(setting_name)
    store = get_supabase_store()
    if limit is None or store is None or is_exempt(clerk_id):
        return
    start, resets_at = period_bounds(period)
    try:
        user_id = await _db_user_id(store, clerk_id)
        used = await asyncio.to_thread(
            store.count_billable_usage, user_id, kind.value, start.isoformat()
        )
    except Exception:
        logger.exception("Usage quota check failed; allowing request (kind=%s)", kind.value)
        return
    if used >= limit:
        raise UsageQuotaExceeded(kind.value, limit, used, period, resets_at)


def check_course_quota(store, db_user_id: str, clerk_id: str) -> None:
    """同步版（在 CourseService 的线程里调用）：自建课程数已满则抛 UsageQuotaExceeded。"""
    limit = _limit("USAGE_MAX_COURSES")
    if limit is None or is_exempt(clerk_id):
        return
    used = store.count_custom_courses(db_user_id)
    if used >= limit:
        raise UsageQuotaExceeded("courses", limit, used, None, None)


async def record_usage(
    clerk_id: str,
    kind: UsageKind,
    *,
    course_id: Optional[str],
    model: Optional[str],
    tokens: Optional[TokenUsage],
    succeeded: bool,
    produced_output: bool,
    cached: bool = False,
) -> None:
    """写一条 usage_event。失败只记日志，不影响请求本身。

    billable：未命中缓存，且成功或已经产出内容（中途断开也算，防止反复开始再断开白嫖）。
    """
    store = get_supabase_store()
    if store is None:
        return
    tokens = tokens or TokenUsage()
    event = {
        "kind": kind.value,
        "course_id": course_id,
        "model": model,
        "cached": cached,
        "succeeded": succeeded,
        "billable": (not cached) and (succeeded or produced_output),
        "input_tokens": tokens.input_tokens,
        "output_tokens": tokens.output_tokens,
        "thinking_tokens": tokens.thinking_tokens,
    }
    try:
        user_id = await _db_user_id(store, clerk_id)
        await asyncio.to_thread(store.record_usage_event, user_id, event)
    except Exception:
        logger.exception("Failed to record usage event: %s", event)


# 后台记录的任务需要强引用，否则可能在完成前被 GC
_background: set[asyncio.Task] = set()


def record_usage_detached(clerk_id: str, kind: UsageKind, **kwargs: Any) -> None:
    """在后台记录：用于流式生成被中断（客户端断开 / 取消）时的 finally，那里不能可靠地 await。"""
    try:
        task = asyncio.get_running_loop().create_task(record_usage(clerk_id, kind, **kwargs))
    except RuntimeError:
        logger.warning("No running loop; usage event dropped (kind=%s)", kind.value)
        return
    _background.add(task)
    task.add_done_callback(_background.discard)


# ── 查询 ──────────────────────────────────────────────────────────────────────


def _sum_tokens(rows: List[Dict[str, Any]]) -> Dict[str, int]:
    return {
        "input_tokens": sum(int(r.get("input_tokens") or 0) for r in rows),
        "output_tokens": sum(int(r.get("output_tokens") or 0) for r in rows),
        "thinking_tokens": sum(int(r.get("thinking_tokens") or 0) for r in rows),
    }


async def get_usage_summary(clerk_id: str, chunk_count: Optional[int]) -> Optional[Dict[str, Any]]:
    """当前用户的各项限额与已用量 + 本月 token。未配置 Supabase 返回 None。"""
    store = get_supabase_store()
    if store is None:
        return None
    now = datetime.now(timezone.utc)
    user_id = await _db_user_id(store, clerk_id)
    month_start, month_end = period_bounds("month", now)
    rows = await asyncio.to_thread(store.list_user_usage_events, user_id, month_start.isoformat())
    custom_courses = await asyncio.to_thread(store.count_custom_courses, user_id)
    exempt = is_exempt(clerk_id)

    def used(kind: UsageKind, since: datetime) -> int:
        return sum(
            1
            for r in rows
            if r["kind"] == kind.value and r.get("billable") and _parse_ts(r["created_at"]) >= since
        )

    quotas = []
    for kind, (period, setting_name) in _PERIODS.items():
        start, resets_at = period_bounds(period, now)
        quotas.append(
            {
                "kind": kind.value,
                "period": period,
                "limit": None if exempt else _limit(setting_name),
                "used": used(kind, start),
                "resets_at": resets_at.isoformat(),
            }
        )
    quotas.append(
        {
            "kind": "courses",
            "period": None,
            "limit": None if exempt else _limit("USAGE_MAX_COURSES"),
            "used": custom_courses,
            "resets_at": None,
        }
    )
    quotas.append(
        {
            "kind": "chunks",
            "period": None,
            "limit": settings.MAX_CHUNKS_PER_USER,  # 知识库配额对管理员同样生效（qdrant_store 里硬性检查）
            "used": chunk_count,
            "resets_at": None,
        }
    )
    billable_rows = [r for r in rows if not r.get("cached")]
    return {
        "plan": get_user_plan(clerk_id),
        "exempt": exempt,
        "quotas": quotas,
        "tokens_this_month": {**_sum_tokens(billable_rows), "calls": len(billable_rows)},
        "period_start": month_start.isoformat(),
        "period_end": month_end.isoformat(),
    }


async def get_admin_report(days: int) -> Optional[List[Dict[str, Any]]]:
    """最近 days 天按用户汇总：各类调用次数（billable）、缓存命中、失败、token。"""
    store = get_supabase_store()
    if store is None:
        return None
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = await asyncio.to_thread(store.list_usage_events_since, since.isoformat())
    by_user: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        key = r.get("clerk_id") or "(unknown)"
        agg = by_user.setdefault(
            key,
            {
                "clerk_id": key,
                "outline": 0,
                "generate": 0,
                "regenerate": 0,
                "cache_hits": 0,
                "failed": 0,
                "input_tokens": 0,
                "output_tokens": 0,
                "thinking_tokens": 0,
                "last_active": r["created_at"],
            },
        )
        if r.get("billable"):
            agg[r["kind"]] = agg.get(r["kind"], 0) + 1
        if r.get("cached"):
            agg["cache_hits"] += 1
        if not r.get("succeeded"):
            agg["failed"] += 1
        for f in ("input_tokens", "output_tokens", "thinking_tokens"):
            agg[f] += int(r.get(f) or 0)
        if r["created_at"] > agg["last_active"]:
            agg["last_active"] = r["created_at"]
    return sorted(
        by_user.values(),
        key=lambda a: a["input_tokens"] + a["output_tokens"] + a["thinking_tokens"],
        reverse=True,
    )


def _parse_ts(value: str) -> datetime:
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
