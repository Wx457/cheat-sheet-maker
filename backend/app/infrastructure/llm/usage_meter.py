"""LLM token 计量（上线准备 L-1）。

端点在调用服务层之前 `start_metering()`，GeminiClient 每次调用后 `record_llm_usage()`
把 response.usage_metadata 累加进当前计量器。计量器放在 ContextVar 里，服务层签名不用改：
- asyncio.to_thread 会复制 context，自动继承
- run_in_executor 不会：调用方需用 contextvars.copy_context().run 包一层（见 _stream_llm_objects）
复制的 context 共享同一个计量器对象（可变），所以线程里累加的结果端点能看到。
"""

from __future__ import annotations

import threading
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass
class TokenUsage:
    input_tokens: int = 0
    output_tokens: int = 0
    thinking_tokens: int = 0  # 2.5 Flash 的 thinking token：按输出计费，单独记
    calls: int = 0
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False, compare=False)

    def add(self, metadata: Any) -> None:
        """累加 Gemini usage_metadata（字段可能为 None）。"""
        if metadata is None:
            return
        with self._lock:
            self.input_tokens += int(getattr(metadata, "prompt_token_count", None) or 0)
            self.output_tokens += int(getattr(metadata, "candidates_token_count", None) or 0)
            self.thinking_tokens += int(getattr(metadata, "thoughts_token_count", None) or 0)
            self.calls += 1


_current: ContextVar[Optional[TokenUsage]] = ContextVar("llm_token_usage", default=None)


def start_metering() -> TokenUsage:
    """为当前 context 开一个新计量器并返回它。"""
    meter = TokenUsage()
    _current.set(meter)
    return meter


def record_llm_usage(metadata: Any) -> None:
    """GeminiClient 调用：没有计量器（脚本、测试）时什么也不做。"""
    meter = _current.get()
    if meter is not None:
        meter.add(metadata)
