import asyncio
import json
import logging
import os
import random
import re
import tempfile
import time
from typing import Any, Dict, Optional, Tuple
from urllib.parse import unquote, urlparse

import aiohttp
import discord
import discord.http

COOLDOWN_FILE = os.path.join(tempfile.gettempdir(), "multibot_discord_429.json")


def apply_discord_api_base(logger: Optional[logging.Logger] = None) -> Optional[str]:
    """Định tuyến REST API của discord.py sang custom base URL (vd: Cloudflare Worker) nếu có DISCORD_API_BASE."""
    raw = (os.getenv("DISCORD_API_BASE") or os.getenv("DISCORD_REST_PROXY") or "").strip().rstrip("/")
    if not raw:
        return None
    if re.search(r"/v\d+$", raw):
        base = raw
    elif raw.endswith("/api"):
        base = f"{raw}/v10"
    else:
        base = f"{raw}/api/v10"
    discord.http.Route.BASE = base
    if logger:
        logger.info(f"[REST Proxy] Đã chuyển Discord REST API sang: {base}")
    return base


def sanitize_token(raw: Optional[str]) -> str:
    """Làm sạch Discord token khỏi khoảng trắng, dấu ngoặc hoặc tiền tố thừa."""
    if not raw or not isinstance(raw, str):
        return ""
    token = raw.strip().strip("\"'`").strip()
    if token.upper().startswith("DISCORD_TOKEN="):
        token = token.split("=", 1)[1].strip()
    if token.lower().startswith("bot "):
        token = token[4:].strip()
    token = token.strip("\"'`").strip()
    if not token or (token.startswith("your_") and token.endswith("_here")):
        return ""
    return token


def get_bot_proxy_kwargs(logger: Optional[logging.Logger] = None) -> Dict[str, Any]:
    """Tạo tham số proxy/proxy_auth cho discord.py nếu BOT_PROXY được cấu hình."""
    raw_proxy = (os.getenv("BOT_PROXY") or os.getenv("DISCORD_BOT_PROXY") or "").strip()
    if not raw_proxy:
        return {}
    try:
        parsed = urlparse(raw_proxy)
        if not parsed.scheme or not parsed.hostname:
            if logger:
                logger.warning("[Proxy] BOT_PROXY không đúng định dạng URL (vd: http://user:pass@ip:port).")
            return {}
        port_part = f":{parsed.port}" if parsed.port else ""
        clean_url = f"{parsed.scheme}://{parsed.hostname}{port_part}"
        kwargs: Dict[str, Any] = {"proxy": clean_url}
        if parsed.username is not None:
            kwargs["proxy_auth"] = aiohttp.BasicAuth(
                unquote(parsed.username),
                unquote(parsed.password or ""),
            )
        if logger:
            logger.info(f"[Proxy] Đã kích hoạt BOT_PROXY qua {parsed.scheme}://{parsed.hostname}{port_part}")
        return kwargs
    except Exception as exc:
        if logger:
            logger.warning(f"[Proxy] Không thể phân tích BOT_PROXY: {exc}")
        return {}


def read_cooldown_state() -> Dict[str, Any]:
    """Đọc trạng thái khóa 429 dùng chung giữa các bot trong cùng container."""
    try:
        if os.path.exists(COOLDOWN_FILE):
            with open(COOLDOWN_FILE, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def get_remaining_cooldown() -> Tuple[float, Dict[str, Any]]:
    """Trả về số giây còn lại của đợt tạm nghỉ 429 dùng chung."""
    state = read_cooldown_state()
    blocked_until = float(state.get("blocked_until") or 0.0)
    remaining = max(0.0, blocked_until - time.time())
    return remaining, state


def record_rate_limit(
    source: str,
    retry_after: Optional[float] = None,
    reason: str = "",
) -> float:
    """Ghi nhận lỗi 429 và tính thời gian chờ lũy tiến để mọi bot cùng tạm dừng."""
    now = time.time()
    prev = read_cooldown_state()
    prev_updated = float(prev.get("updated_at") or 0.0)
    prev_until = float(prev.get("blocked_until") or 0.0)
    prev_attempts = int(prev.get("attempts") or 0)

    # Nếu một bot khác vừa cập nhật cooldown trong 10 giây gần đây và hạn chờ vẫn còn,
    # giữ nguyên hạn chờ đó để tránh cả 4 bot đẩy số lần đếm lên cùng lúc.
    if prev_until > now + 15.0 and (now - prev_updated) < 10.0:
        return max(15.0, prev_until - now)

    # Reset bộ đếm nếu lần 429 trước đã cách đây hơn 45 phút
    attempts = 1 if (now - prev_updated) > 2700 else (prev_attempts + 1)

    # Lũy tiến: 90s -> 180s -> 360s -> 720s -> tối đa 900s (15 phút)
    base_wait = min(90.0 * (2 ** min(attempts - 1, 3)), 900.0)
    wait_sec = base_wait
    if retry_after is not None and retry_after > 0:
        wait_sec = max(base_wait, min(float(retry_after), 3600.0))

    wait_sec += random.uniform(3.0, 12.0)

    payload = {
        "blocked_until": now + wait_sec,
        "attempts": attempts,
        "source": source,
        "retry_after": round(retry_after, 2) if retry_after is not None else None,
        "wait_seconds": round(wait_sec, 1),
        "reason": reason[:300],
        "updated_at": now,
    }
    tmp_path = f"{COOLDOWN_FILE}.{os.getpid()}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh)
        os.replace(tmp_path, COOLDOWN_FILE)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass
    return wait_sec


def clear_cooldown() -> None:
    """Xóa trạng thái 429 dùng chung khi bot đăng nhập Discord thành công."""
    try:
        if os.path.exists(COOLDOWN_FILE):
            os.remove(COOLDOWN_FILE)
    except Exception:
        pass


def extract_rate_limit_details(exc: BaseException) -> Tuple[Optional[float], str, str]:
    """Trích xuất (retry_after_sec, scope, cf_ray) từ HTTPException/response headers."""
    retry_after: Optional[float] = None
    direct = getattr(exc, "retry_after", None)
    if direct is not None:
        try:
            retry_after = float(direct)
        except (TypeError, ValueError):
            retry_after = None

    scope = ""
    cf_ray = ""
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", None) if response is not None else None
    if headers:
        if retry_after is None:
            raw = headers.get("Retry-After") or headers.get("X-RateLimit-Reset-After")
            if raw is not None:
                try:
                    retry_after = float(raw)
                except (TypeError, ValueError):
                    pass
        scope = str(headers.get("X-RateLimit-Scope") or "")
        cf_ray = str(headers.get("CF-RAY") or headers.get("cf-ray") or "")
    return retry_after, scope, cf_ray


def extract_retry_after(exc: BaseException) -> Optional[float]:
    """Lấy giá trị Retry-After (giây) từ HTTPException hoặc aiohttp response."""
    retry_after, _, _ = extract_rate_limit_details(exc)
    return retry_after


def is_rate_limit_error(exc: BaseException) -> bool:
    """Kiểm tra xem exception có phải do Discord/Cloudflare HTTP 429 không."""
    if isinstance(exc, discord.errors.HTTPException) and getattr(exc, "status", None) == 429:
        return True
    msg = str(exc).lower()
    return "429 too many requests" in msg or "exceeding global rate limits" in msg


async def wait_interruptible(seconds: float, stop_event: Optional[asyncio.Event] = None) -> bool:
    """Ngủ bất đồng bộ nhưng có thể ngắt ngay khi nhận SIGTERM/SIGINT."""
    if seconds <= 0:
        return stop_event.is_set() if stop_event else False
    if stop_event is None:
        await asyncio.sleep(seconds)
        return False
    try:
        await asyncio.wait_for(stop_event.wait(), timeout=seconds)
        return True
    except asyncio.TimeoutError:
        return stop_event.is_set()


async def wait_for_shared_cooldown(
    bot_name: str,
    logger: logging.Logger,
    stop_event: Optional[asyncio.Event] = None,
    stagger_sec: float = 0.0,
) -> bool:
    """Chờ đến khi hết thời gian tạm nghỉ 429 dùng chung trước khi gọi API Discord."""
    while not (stop_event and stop_event.is_set()):
        remaining, state = get_remaining_cooldown()
        if remaining <= 0:
            return False
        total_wait = remaining + max(0.0, stagger_sec) + random.uniform(0.5, 3.0)
        src = state.get("source") or "Bot"
        logger.warning(
            f"[{bot_name}] ⏳ Đang tạm nghỉ chống Cloudflare 429 (phát hiện bởi {src}). "
            f"Sẽ thử kết nối lại sau {total_wait:.0f} giây (không spam API)..."
        )
        if await wait_interruptible(total_wait, stop_event):
            return True
    return True
