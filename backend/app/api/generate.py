import json
import traceback
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.api.usage import quota_exceeded_http
from app.application.services import usage_service
from app.application.services.cheat_sheet_service import CheatSheetService
from app.application.services.course_service import CourseNotFoundError, resolve_course_id
from app.application.services.usage_service import UsageKind, UsageQuotaExceeded
from app.core.auth import CurrentUserId
from app.infrastructure.cache.redis_cache import get_cheat_sheet_cache, make_cache_key
from app.infrastructure.llm.usage_meter import start_metering
from app.schemas import (
    GenerateOutlineRequest,
    GenerateSheetRequest,
    OutlineResponse,
    RegenerateSectionsRequest,
)

router = APIRouter()

SSE_DONE = "data: [DONE]\n\n"


async def _resolve_course(user_id: str, course_id: Optional[UUID]) -> Optional[str]:
    """第 8 点：校验课程归属（不属于 → 404）；不传 → 默认课程；未接 Supabase → None（检索全部知识库）"""
    try:
        return await resolve_course_id(user_id, str(course_id) if course_id else None)
    except CourseNotFoundError:
        raise HTTPException(status_code=404, detail=f"课程不存在: {course_id}")


async def _check_quota(user_id: str, kind: UsageKind) -> None:
    """上线准备 L-1：超额 → 429（在调用 Gemini 之前检查）。"""
    try:
        await usage_service.check_quota(user_id, kind)
    except UsageQuotaExceeded as e:
        raise quota_exceeded_http(e)


def _model_name(service) -> str:
    return getattr(getattr(service, "gemini", None), "model_name", "unknown")


def _metered_stream(
    events,
    user_id: str,
    kind: UsageKind,
    course_id: Optional[str],
    model: str,
    on_complete=None,
):
    """包装 SSE 生成器：统计 token、是否成功、是否已产出 section，结束时记一条 usage_event。

    - 自然结束：await 记录（客户端此时已收到 [DONE]，不增加感知延迟）
    - 中途异常：await 记录后重新抛出
    - 客户端断开 / 任务取消：finally 里改为后台记录（那里不能可靠地 await）
    on_complete(collected_events) 只在自然结束且收到 [DONE] 时调用（写缓存用）。
    """

    async def gen():
        meter = start_metering()
        collected: list[str] = []
        completed = False
        recorded = False
        try:
            async for sse_line in events:
                if sse_line == SSE_DONE:
                    completed = True
                elif sse_line.startswith("data: "):
                    collected.append(sse_line[len("data: ") :].rstrip("\n"))
                yield sse_line
            produced = _has_section(collected)
            if completed and on_complete is not None:
                await on_complete(collected)
            recorded = True
            await usage_service.record_usage(
                user_id,
                kind,
                course_id=course_id,
                model=model,
                tokens=meter,
                succeeded=completed and produced,
                produced_output=produced,
            )
        except Exception:
            # 生成中途异常：仍在本协程里，可以直接 await 记录，再把异常抛给 Starlette
            recorded = True
            await usage_service.record_usage(
                user_id,
                kind,
                course_id=course_id,
                model=model,
                tokens=meter,
                succeeded=False,
                produced_output=_has_section(collected),
            )
            raise
        finally:
            # 走到这里还没记录 = 客户端断开 / 任务取消（GeneratorExit / CancelledError）
            if not recorded:
                usage_service.record_usage_detached(
                    user_id,
                    kind,
                    course_id=course_id,
                    model=model,
                    tokens=meter,
                    succeeded=False,
                    produced_output=_has_section(collected),
                )

    return gen()


@router.post("/api/outline", response_model=OutlineResponse)
async def generate_outline(
    user_id: CurrentUserId,
    payload: GenerateOutlineRequest = Body(...),
) -> OutlineResponse:
    """
    生成复习大纲，分析对话记录并提取核心考试主题。

    直接在请求内执行（RAG 检索 + LLM），完成后返回大纲，不经过任务队列。
    上线准备 L-1：先查每日大纲限额，结束后记一条 usage_event（含 token）。
    """
    # raw_text is now optional; fall back to user_context then a generic query
    # so the service always receives a non-empty RAG search string
    query_text = payload.raw_text or payload.user_context or "key exam topics"
    course_id = await _resolve_course(user_id, payload.course_id)
    await _check_quota(user_id, UsageKind.outline)
    meter = start_metering()
    service = None
    succeeded = False
    try:
        service = CheatSheetService.default()
        result = await service.generate_outline(
            text=query_text,
            context=payload.user_context,
            exam_type=payload.exam_type,
            user_id=user_id,
            ingest_batch_id=payload.ingest_batch_id,
            course_id=course_id,
        )
        succeeded = True
        return result
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"生成大纲时发生错误: {str(e)}")
    finally:
        await usage_service.record_usage(
            user_id,
            UsageKind.outline,
            course_id=course_id,
            model=_model_name(service),
            tokens=meter,
            succeeded=succeeded,
            produced_output=succeeded,
        )


@router.post("/api/generate/stream")
async def generate_cheat_sheet_stream(
    user_id: CurrentUserId,
    request: Request,
    payload: GenerateSheetRequest = Body(...),
):
    """
    流式版本：直接在 HTTP 请求内执行，不经过 ARQ 队列。
    返回 SSE（text/event-stream）。

    Phase 5：同一用户 + 同一知识库 + 同一请求参数命中 Redis 缓存时直接重放事件（响应头 X-Cache: HIT）。
    只缓存完整成功的生成（收到 [DONE] 且至少 1 个 section）；中途异常 / 客户端断开不缓存。
    第 8 点：只检索 course_id 对应课程的知识库；解析后的 course_id 写回 payload，因而也参与缓存键。
    上线准备 L-1：命中缓存不计入限额（超额也照常重放）；未命中时先查每月生成限额。
    """
    resolved = await _resolve_course(user_id, payload.course_id)
    payload = payload.model_copy(update={"course_id": UUID(resolved) if resolved else None})
    service = CheatSheetService.default()
    cache = get_cheat_sheet_cache()
    model = _model_name(service)
    key = make_cache_key(user_id, payload.model_dump(mode="json", exclude={"no_cache"}), model)
    headers = {
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",  # 关闭 nginx 缓冲，确保实时推送
    }

    cached = None if payload.no_cache else await cache.get(key)
    if cached is not None:
        # 不计入限额，但记一条用于统计缓存命中率
        await usage_service.record_usage(
            user_id,
            UsageKind.generate,
            course_id=resolved,
            model=model,
            tokens=None,
            succeeded=True,
            produced_output=True,
            cached=True,
        )

        async def replay():
            for data in cached:
                yield f"data: {data}\n\n"
            yield SSE_DONE

        return StreamingResponse(
            replay(), media_type="text/event-stream", headers={**headers, "X-Cache": "HIT"}
        )

    await _check_quota(user_id, UsageKind.generate)

    async def store_in_cache(events: list[str]) -> None:
        if _has_section(events):
            await cache.set(user_id, key, events)

    stream = _metered_stream(
        service.stream_cheat_sheet_sections(request_data=payload, user_id=user_id),
        user_id,
        UsageKind.generate,
        resolved,
        model,
        on_complete=store_in_cache,
    )
    return StreamingResponse(
        stream,
        media_type="text/event-stream",
        headers={**headers, "X-Cache": "BYPASS" if payload.no_cache else "MISS"},
    )


@router.post("/api/generate/regenerate")
async def regenerate_sections_stream(
    user_id: CurrentUserId,
    payload: RegenerateSectionsRequest = Body(...),
):
    """
    8-2 部分重新生成（SSE）：只重写选中的 section，事件里的 `_index` 是它要替换的位置。

    不读也不写生成缓存：重新生成本身就是为了换一版；结果由前端保存为新版本
    （origin = regenerate，parent_sheet_id = 当前版本），刷新后按 sheetId 加载即可。
    上线准备 L-1：先查每日重新生成限额，结束后记一条 usage_event。
    """
    resolved = await _resolve_course(user_id, payload.params.course_id)
    params = payload.params.model_copy(update={"course_id": UUID(resolved) if resolved else None})
    payload = payload.model_copy(update={"params": params})
    await _check_quota(user_id, UsageKind.regenerate)
    service = CheatSheetService.default()

    stream = _metered_stream(
        service.stream_regenerated_sections(request_data=payload, user_id=user_id),
        user_id,
        UsageKind.regenerate,
        resolved,
        _model_name(service),
    )
    return StreamingResponse(
        stream,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _has_section(events: list[str]) -> bool:
    """至少有一个非 meta 事件（section）。用于：只缓存有内容的结果；判断是否已产出内容（计费）。"""
    for data in events:
        try:
            obj = json.loads(data)
        except ValueError:
            continue
        if isinstance(obj, dict) and obj.get("_type") != "meta":
            return True
    return False
