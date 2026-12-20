import json
import os
from typing import Iterator, Optional

from dotenv import load_dotenv
from google import genai
from google.genai import types

from app.core.config import settings
from app.infrastructure.llm.retry_utils import run_with_exponential_backoff
from app.infrastructure.llm.usage_meter import record_llm_usage

load_dotenv()


class GeminiClient:
    """Gemini 文本/JSON 生成客户端（google-genai SDK），封装模型配置与重试。"""

    def __init__(self, model_name: Optional[str] = None):
        api_key = os.getenv("GOOGLE_API_KEY")
        if not api_key:
            raise ValueError("GOOGLE_API_KEY not found in environment variables")
        self.model_name = model_name or settings.GEMINI_MODEL
        # 重试由 run_with_exponential_backoff 统一负责，SDK 自身不重试；timeout 单位是毫秒
        self.client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=settings.LLM_REQUEST_TIMEOUT_SECONDS * 1000),
        )

    def _thinking_config(self) -> Optional[types.ThinkingConfig]:
        level = settings.GEMINI_THINKING_LEVEL
        return types.ThinkingConfig(thinking_level=level) if level else None

    def _call(self, prompt: str, response_schema: Optional[object] = None):
        config = types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=response_schema,  # 可传 Pydantic 模型；None 表示只要求合法 JSON
            thinking_config=self._thinking_config(),
        )

        def _wrapped():
            try:
                return self.client.models.generate_content(
                    model=self.model_name, contents=prompt, config=config
                )
            except Exception as exc:  # noqa: PERF203
                if "timeout" in str(exc).lower() or "deadline" in str(exc).lower():
                    raise TimeoutError(
                        f"Request timed out (over {settings.LLM_REQUEST_TIMEOUT_SECONDS}s)"
                    ) from exc
                raise

        response = run_with_exponential_backoff("Gemini generate_content", _wrapped)
        record_llm_usage(getattr(response, "usage_metadata", None))
        return response

    def generate_text(self, prompt: str, response_schema: Optional[object] = None) -> str:
        """JSON 模式生成，返回原始文本；传 response_schema（Pydantic 模型）时由服务端约束结构。"""
        response = self._call(prompt, response_schema)
        return response.text or ""

    def generate_text_stream(self, prompt: str) -> Iterator[str]:
        """同步流式生成器，逐 chunk 返回文本片段。

        - 不用 response_schema / JSON 模式：JSON 模式下模型会缓冲完整响应再一次性吐出，
          破坏流式效果；格式约束由 prompt 承担（NDJSON，见 REPO.md §1）。
        - 流末尾常有只带 finish_reason、没有文本 Part 的 chunk，此时 chunk.text 为 None，跳过。
        - usage_metadata 是累计值，取最后一个；调用方提前停止（客户端断开）时在 finally 里照样记录。
        """
        stream = self.client.models.generate_content_stream(
            model=self.model_name,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="text/plain", thinking_config=self._thinking_config()
            ),
        )
        usage = None
        try:
            for chunk in stream:
                usage = getattr(chunk, "usage_metadata", None) or usage
                text = chunk.text
                if text:
                    yield text
        finally:
            record_llm_usage(usage)

    def generate_json(self, prompt: str) -> dict:
        response_text = self.generate_text(prompt)
        try:
            return json.loads(response_text)
        except json.JSONDecodeError as exc:
            print(f"❌ JSON Decode Error in GeminiClient: {exc}")
            raise
