"""
小抄持久化 API（Supabase，Phase 3 / UPGRADE_PLAN 3-4-b；第 8 点起每次生成 = 课程内一个新版本）

- POST /api/cheat-sheets         SSE onDone 时保存为新版本（课程内 version 递增），返回含 id 的记录
- PUT  /api/cheat-sheets/{id}    用户编辑 / 拖拽 / 删除后覆盖保存当前版本（前端 debounce）
- GET  /api/cheat-sheets/{id}    刷新页面 / 打开历史版本
- DELETE /api/cheat-sheets/{id}  课程页删除单个版本（子版本保留，父版本链接置空）

身份来自 Clerk session token（app.core.auth），映射到 users.clerk_id → users.id。
secret key 绕过 RLS，归属校验由 SupabaseStore 按 user_id 过滤完成：
不属于当前用户的小抄一律返回 404（不区分"不存在"与"无权限"）。
"""

import asyncio
from uuid import UUID

from fastapi import APIRouter, Body, HTTPException

from app.core.auth import CurrentUserId
from app.core.errors import internal_error
from app.infrastructure.db.supabase_store import SupabaseStore, get_supabase_store
from app.schemas import CheatSheetCreateRequest, CheatSheetRecord, CheatSheetSaveRequest

router = APIRouter()


def _require_store() -> SupabaseStore:
    store = get_supabase_store()
    if store is None:
        raise HTTPException(
            status_code=503,
            detail="Saving cheat sheets is not available right now.",
        )
    return store


@router.post("/api/cheat-sheets", response_model=CheatSheetRecord, status_code=201)
async def create_cheat_sheet(
    user_id: CurrentUserId,
    payload: CheatSheetCreateRequest = Body(...),
) -> CheatSheetRecord:
    store = _require_store()
    try:
        db_user_id = await asyncio.to_thread(store.get_or_create_user_id, user_id)
        if payload.course_id:
            course = await asyncio.to_thread(store.get_course, db_user_id, str(payload.course_id))
            if course is None:
                raise HTTPException(status_code=404, detail="Course not found.")
        else:
            course = await asyncio.to_thread(store.get_or_create_default_course, db_user_id)
        parent_id = str(payload.parent_sheet_id) if payload.parent_sheet_id else None
        if (
            parent_id
            and await asyncio.to_thread(store.get_cheat_sheet, db_user_id, parent_id) is None
        ):
            raise HTTPException(status_code=404, detail="The version this was based on no longer exists.")
        row = await asyncio.to_thread(
            store.create_cheat_sheet,
            db_user_id,
            course["id"],
            payload.title,
            [s.model_dump() for s in payload.sections],
            payload.generation_params,
            payload.origin.value,
            parent_id,
            payload.layout.model_dump() if payload.layout else None,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise internal_error("save the cheat sheet") from e
    return CheatSheetRecord(**row)


@router.put("/api/cheat-sheets/{sheet_id}", response_model=CheatSheetRecord)
async def update_cheat_sheet(
    user_id: CurrentUserId,
    sheet_id: UUID,
    payload: CheatSheetSaveRequest = Body(...),
) -> CheatSheetRecord:
    store = _require_store()
    try:
        db_user_id = await asyncio.to_thread(store.get_or_create_user_id, user_id)
        row = await asyncio.to_thread(
            store.update_cheat_sheet,
            db_user_id,
            str(sheet_id),
            payload.title,
            [s.model_dump() for s in payload.sections],
            payload.layout.model_dump() if payload.layout else None,
        )
    except Exception as e:
        raise internal_error("update the cheat sheet") from e
    if row is None:
        raise HTTPException(status_code=404, detail="Cheat sheet not found.")
    return CheatSheetRecord(**row)


@router.get("/api/cheat-sheets/{sheet_id}", response_model=CheatSheetRecord)
async def get_cheat_sheet(
    user_id: CurrentUserId,
    sheet_id: UUID,
) -> CheatSheetRecord:
    store = _require_store()
    try:
        db_user_id = await asyncio.to_thread(store.get_or_create_user_id, user_id)
        row = await asyncio.to_thread(store.get_cheat_sheet, db_user_id, str(sheet_id))
    except Exception as e:
        raise internal_error("load the cheat sheet") from e
    if row is None:
        raise HTTPException(status_code=404, detail="Cheat sheet not found.")
    return CheatSheetRecord(**row)


@router.delete("/api/cheat-sheets/{sheet_id}")
async def delete_cheat_sheet(
    user_id: CurrentUserId,
    sheet_id: UUID,
) -> dict:
    store = _require_store()
    try:
        db_user_id = await asyncio.to_thread(store.get_or_create_user_id, user_id)
        deleted = await asyncio.to_thread(store.delete_cheat_sheet, db_user_id, str(sheet_id))
    except Exception as e:
        raise internal_error("delete the cheat sheet") from e
    if not deleted:
        raise HTTPException(status_code=404, detail="Cheat sheet not found.")
    return {"deleted": True}
