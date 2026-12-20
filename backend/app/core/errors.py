import logging

from fastapi import HTTPException

logger = logging.getLogger("app.errors")


def internal_error(action: str) -> HTTPException:
    """500：原始异常（含 traceback）只进服务器日志，客户端只看到通用提示。

    必须在 except 块里调用（logger.exception 取当前异常）。原始错误可能带数据库 / 第三方 API 的
    内部信息（表名、错误码、调用方 IP 等），不能返回给前端。
    """
    logger.exception("internal error while trying to %s", action)
    return HTTPException(status_code=500, detail=f"Could not {action}. Please try again later.")
