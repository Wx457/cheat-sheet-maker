import os
from dotenv import load_dotenv

# 确保加载环境变量
load_dotenv()


class Settings:
    """应用配置类，从环境变量读取配置"""

    # Google API 配置
    GOOGLE_API_KEY: str = os.getenv("GOOGLE_API_KEY", "")
    # 生成用的 Gemini 模型；新建的 Google 项目已不能用 gemini-2.5-flash（404 "no longer available to new users"）
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    # Gemini 3+ 的思考强度：minimal / low / medium / high；空 = 不传（模型默认；2.5 不支持此参数）。
    # 思考 token 按输出价计费，调低可明显省钱，但要先验证小抄质量
    GEMINI_THINKING_LEVEL: str = os.getenv("GEMINI_THINKING_LEVEL", "").strip().upper()

    # Redis 配置
    # ========== [上线检查] localhost 作为默认值 - 生产环境应通过环境变量 REDIS_HOST 配置 ==========
    REDIS_HOST: str = os.getenv("REDIS_HOST", "localhost")
    REDIS_PORT: int = int(os.getenv("REDIS_PORT", "6379"))
    REDIS_DB: int = int(os.getenv("REDIS_DB", "0"))
    REDIS_PASSWORD: str = os.getenv("REDIS_PASSWORD", "")
    # Phase 5：SSE 生成结果缓存的保留时间（秒）；0 = 关闭缓存
    CHEATSHEET_CACHE_TTL_SECONDS: int = int(
        os.getenv("CHEATSHEET_CACHE_TTL_SECONDS", str(24 * 3600))
    )

    # Qdrant vector store
    QDRANT_HOST: str = os.getenv("QDRANT_HOST", "localhost")
    QDRANT_PORT: int = int(os.getenv("QDRANT_PORT", "6333"))
    # 生产（L-2）：与 Qdrant 容器的 QDRANT__SERVICE__API_KEY 相同；空 = 不带 key（本地开发）
    QDRANT_API_KEY: str = os.getenv("QDRANT_API_KEY", "")

    # Supabase Database
    SUPABASE_URL: str = os.getenv("SUPABASE_URL", "")
    SUPABASE_SECRET_KEY: str = os.getenv("SUPABASE_SECRET_KEY", "")

    # Cohere Rerank
    COHERE_API_KEY: str = os.getenv("COHERE_API_KEY", "")

    # Clerk 鉴权（Phase 2）：验证插件 / webapp 发来的 session token
    CLERK_SECRET_KEY: str = os.getenv("CLERK_SECRET_KEY", "")
    # 可选：Dashboard → API Keys → JWT public key（PEM）。配置后验签不再请求 JWKS
    CLERK_JWT_KEY: str = os.getenv("CLERK_JWT_KEY", "").replace("\\n", "\n")
    # token 的 azp（签发来源）白名单，逗号分隔：webapp 源 + chrome-extension://<扩展 ID>
    CLERK_AUTHORIZED_PARTIES: list[str] = [
        p.strip()
        for p in os.getenv("CLERK_AUTHORIZED_PARTIES", "http://localhost:3000").split(",")
        if p.strip()
    ]
    # CORS 允许的来源（L-2），逗号分隔；不设置时沿用 CLERK_AUTHORIZED_PARTIES（同一组：webapp + 扩展）
    CORS_ALLOWED_ORIGINS: list[str] = [
        p.strip() for p in os.getenv("CORS_ALLOWED_ORIGINS", "").split(",") if p.strip()
    ]
    # 允许调用 POST /api/rag/clear（清空所有用户向量数据）的 Clerk user id，逗号分隔；为空则禁用
    ADMIN_USER_IDS: list[str] = [
        p.strip() for p in os.getenv("ADMIN_USER_IDS", "").split(",") if p.strip()
    ]

    # RAG 检索重试配置（处理向量索引最终一致性延迟）
    RAG_RETRY_ATTEMPTS: int = int(os.getenv("RAG_RETRY_ATTEMPTS", "6"))
    RAG_RETRY_DELAY_SECONDS: int = int(os.getenv("RAG_RETRY_DELAY_SECONDS", "2"))

    # LLM / Embedding 调用重试配置
    LLM_MAX_RETRIES: int = int(os.getenv("LLM_MAX_RETRIES", "3"))
    LLM_INITIAL_RETRY_DELAY_SECONDS: float = float(
        os.getenv("LLM_INITIAL_RETRY_DELAY_SECONDS", "1")
    )
    LLM_MAX_RETRY_DELAY_SECONDS: float = float(os.getenv("LLM_MAX_RETRY_DELAY_SECONDS", "60"))
    LLM_REQUEST_TIMEOUT_SECONDS: int = int(os.getenv("LLM_REQUEST_TIMEOUT_SECONDS", "120"))

    # Embedding sub-batching (avoids rate-limit on large ingestions)
    EMBEDDING_BATCH_SIZE: int = int(os.getenv("EMBEDDING_BATCH_SIZE", "100"))
    EMBEDDING_BATCH_DELAY_SECONDS: float = float(os.getenv("EMBEDDING_BATCH_DELAY_SECONDS", "0.5"))

    # Ingestion quota（2026-12-27 按真实学期对话放宽：41.9 万字符 ≈ 930 chunk，见 UPGRADE_PLAN「长对话」；
    # 插件 popup.js 里有同名常量用于提前提示，改这里时一起改）
    MAX_CHUNKS_PER_USER: int = int(os.getenv("MAX_CHUNKS_PER_USER", "2000"))
    MAX_CHUNKS_PER_INGEST: int = int(os.getenv("MAX_CHUNKS_PER_INGEST", "1000"))

    # 用量限额（上线准备 L-1；免费版占位值，0 = 不限；ADMIN_USER_IDS 不受限）
    USAGE_GENERATE_PER_MONTH: int = int(os.getenv("USAGE_GENERATE_PER_MONTH", "20"))
    USAGE_REGENERATE_PER_DAY: int = int(os.getenv("USAGE_REGENERATE_PER_DAY", "10"))
    USAGE_OUTLINE_PER_DAY: int = int(os.getenv("USAGE_OUTLINE_PER_DAY", "20"))
    USAGE_MAX_COURSES: int = int(os.getenv("USAGE_MAX_COURSES", "10"))  # 自建课程，不含默认课程

    def cors_origins(self) -> list[str]:
        """CORS_ALLOWED_ORIGINS > CLERK_AUTHORIZED_PARTIES。鉴权靠 Bearer token，这里只是收紧来源。"""
        return list(self.CORS_ALLOWED_ORIGINS or self.CLERK_AUTHORIZED_PARTIES)


# 创建全局配置实例
settings = Settings()
