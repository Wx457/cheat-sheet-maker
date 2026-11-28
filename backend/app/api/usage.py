"""
用量 API（UPGRADE_PLAN 上线准备 · L-1）

- GET /api/usage             当前用户各项限额的已用 / 上限 / 重置时间 + 本月 token 合计
- GET /api/usage/admin       仅 ADMIN_USER_IDS：最近 days 天按用户汇总（定价参考）

需要 Supabase；未配置时 503。超额统一由 quota_exceeded_http 转成 429。
"""

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query

from app.application.services import usage_service
from app.application.services.usage_service import UsageQuotaExceeded
from app.core.auth import CurrentUserId, require_admin
from app.infrastructure.rag.qdrant_store import get_qdrant_store

logger = logging.getLogger(__name__)

router = APIRouter()


def quota_exceeded_http(exc: UsageQuotaExceeded) -> HTTPException:
    """429 + 结构化 detail（插件 / webapp 显示 detail.message）+ Retry-After（有重置时间时）。"""
    headers = {}
    if exc.resets_at is not None:
        seconds = int((exc.resets_at - datetime.now(timezone.utc)).total_seconds())
        headers["Retry-After"] = str(max(seconds, 1))
    return HTTPException(status_code=429, detail=exc.to_detail(), headers=headers or None)


def _unavailable() -> HTTPException:
    return HTTPException(
        status_code=503, detail="用量统计未配置（缺少 SUPABASE_URL / SUPABASE_SECRET_KEY）"
    )


@router.get("/api/usage")
async def get_usage(user_id: CurrentUserId) -> Dict[str, Any]:
    try:
        chunk_count = await asyncio.to_thread(get_qdrant_store().get_user_chunk_count, user_id)
    except Exception:
        logger.exception("Could not count chunks for usage summary")
        chunk_count = None
    summary = await usage_service.get_usage_summary(user_id, chunk_count)
    if summary is None:
        raise _unavailable()
    return summary


@router.get("/api/usage/admin", dependencies=[Depends(require_admin)])
async def get_usage_admin(days: int = Query(30, ge=1, le=366)) -> List[Dict[str, Any]]:
    report = await usage_service.get_admin_report(days)
    if report is None:
        raise _unavailable()
    return report
