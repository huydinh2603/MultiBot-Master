import os
import sys
import gc
import random
import signal
import asyncio
import logging
from logging.handlers import RotatingFileHandler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common_guard import (
    apply_discord_api_base,
    clear_cooldown,
    extract_rate_limit_details,
    get_bot_proxy_kwargs,
    is_rate_limit_error,
    record_rate_limit,
    sanitize_token,
    wait_for_shared_cooldown,
    wait_interruptible,
)

import certifi
os.environ["SSL_CERT_FILE"] = certifi.where()

from dotenv import load_dotenv
import discord
from discord.ext import commands, tasks
import aiohttp
from aiohttp import web
from database import DatabaseManager

# ---------------------------------------------------------------------------
# Logging — RotatingFileHandler prevents unbounded log growth on VPS
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[
        logging.StreamHandler(sys.stdout),
        RotatingFileHandler(
            "bot.log",
            encoding="utf-8",
            maxBytes=5 * 1024 * 1024,   # 5 MB per file
            backupCount=3,              # keep 3 rotated copies
        ),
    ],
)
logger = logging.getLogger("DiscordBot.Main")

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
load_dotenv()
BOT_TOKEN = sanitize_token(
    os.getenv("AUTORES_TOKEN")
    or os.getenv("TOKEN_AUTORES")
    or os.getenv("DISCORD_BOT_TOKEN")
    or os.getenv("DISCORD_TOKEN")
)
COMMAND_PREFIX = os.getenv("COMMAND_PREFIX", "!")
PORT = int(os.getenv("PORT", "8080"))
STARTUP_DELAY = float(os.getenv("STARTUP_DELAY", "0"))


class CustomCommandsBot(commands.Bot):
    def __init__(self, allow_privileged: bool = True, proxy_kwargs: dict | None = None):
        intents = discord.Intents.default()
        intents.guilds = True
        intents.members = allow_privileged
        intents.messages = True
        intents.message_content = allow_privileged
        super().__init__(
            command_prefix=COMMAND_PREFIX,
            intents=intents,
            max_messages=100,
            chunk_guilds_at_startup=False,
            help_command=commands.DefaultHelpCommand(dm_help=False),
            # Global AllowedMentions — block @everyone/@here/role pings
            # from ALL bot messages. Per-message overrides still work.
            allowed_mentions=discord.AllowedMentions(
                everyone=False,
                roles=False,
                users=True,
                replied_user=True,
            ),
            activity=discord.Activity(
                type=discord.ActivityType.listening,
                name=f"{COMMAND_PREFIX}setup | {COMMAND_PREFIX}addcmd",
            ),
            status=discord.Status.online,
            **(proxy_kwargs or {}),
        )
        self.db = DatabaseManager()

    async def setup_hook(self) -> None:
        await self.db.initialize()
        await self.load_extension("cogs.custom_cmds")
        logger.info("Extension cogs.custom_cmds loaded.")

    async def on_ready(self):
        clear_cooldown()
        logger.info(
            f"Bot online: {self.user} (ID: {self.user.id}) "
            f"| Guilds: {len(self.guilds)} | Port: {PORT}"
        )
        if not memory_watchdog.is_running():
            memory_watchdog.start()

    async def on_guild_join(self, guild: discord.Guild):
        await self.db.get_guild_settings(guild.id)
        target_channel = guild.system_channel
        if not target_channel or not target_channel.permissions_for(guild.me).send_messages:
            for channel in guild.text_channels:
                if channel.permissions_for(guild.me).send_messages:
                    target_channel = channel
                    break
        if target_channel:
            embed = discord.Embed(
                title=f"👋 Xin Chào {guild.name}! Cảm Ơn Đã Thêm Bot",
                description=(
                    "Hệ thống **Auto-Response & Custom Commands** đã sẵn sàng hoạt động!\n\n"
                    "**⚙️ Cài đặt cơ bản:**\n"
                    f"• Gõ '{COMMAND_PREFIX}setup' : Xem bảng điều khiển cấu hình server.\n"
                    f"• Gõ '{COMMAND_PREFIX}setmode <everyone | role | admin>' : Chọn ai được quyền tạo lệnh.\n"
                    f"• Gõ '{COMMAND_PREFIX}setrole @Role1 [@Role2...]' : Cài đặt một hoặc nhiều vai trò được phép tạo lệnh.\n"
                    f"• Gõ '{COMMAND_PREFIX}addcmd <từ_khóa> <nội_dung>' : Tạo phản hồi tự động đầu tiên.\n\n"
                    f"📖 Gõ '{COMMAND_PREFIX}cmdguide' để mở cuốn cẩm nang hướng dẫn chi tiết!"
                ),
                color=discord.Color.brand_green(),
            )
            embed.set_footer(text="Multi-Tenant SQLite • discord.py 2.x")
            try:
                await target_channel.send(embed=embed)
            except Exception as e:
                logger.warning(f"Cannot send welcome embed: {e}")


@tasks.loop(minutes=15)
async def memory_watchdog():
    """Giải phóng RAM định kỳ để ngăn ngừa tràn bộ nhớ 512MB trên Render."""
    try:
        gc.collect()
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Keepalive Web Server — supports GET + HEAD for Render / UptimeRobot
# ---------------------------------------------------------------------------
async def create_keepalive_web_server(bot_instance: CustomCommandsBot) -> web.AppRunner:
    """Create and start the health-check web server. Returns the runner for cleanup."""
    app = web.Application()

    async def handle_health_check(request: web.Request) -> web.Response:
        bot_tag = str(bot_instance.user) if bot_instance.user else "Starting..."
        return web.json_response(
            {
                "status": "healthy",
                "bot": bot_tag,
                "servers_count": len(bot_instance.guilds) if bot_instance.user else 0,
                "message": "Discord Bot running 24/7",
            }
        )

    # Register GET routes on / and /health.
    # Note: aiohttp add_get automatically handles HEAD requests by default,
    # responding with HTTP 200 without a body (adding a separate HEAD route
    # raises RuntimeError: Added route will never be executed).
    for path in ("/", "/health"):
        app.router.add_get(path, handle_health_check)

    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", PORT)
    await site.start()
    logger.info(f"Keepalive web server listening on 0.0.0.0:{PORT}")
    return runner


# ---------------------------------------------------------------------------
# Main entry-point with graceful shutdown
# ---------------------------------------------------------------------------
async def main():
    if not BOT_TOKEN:
        logger.warning("[AutoRes] Chưa cấu hình AUTORES_TOKEN hoặc DISCORD_BOT_TOKEN.")
        logger.warning("[AutoRes] Bot đang chuyển sang chế độ chờ (standby mode)...")
        while True:
            await asyncio.sleep(3600)

    stop_event = asyncio.Event()
    active_bot: CustomCommandsBot | None = None
    web_runner: web.AppRunner | None = None
    status_holder: dict = {"bot": None}

    async def handle_stop() -> None:
        logger.info("🛑 Shutdown signal received — stopping AutoRes bot...")
        stop_event.set()
        if memory_watchdog.is_running():
            memory_watchdog.cancel()
        if active_bot is not None and not active_bot.is_closed():
            await active_bot.close()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(sig, lambda: asyncio.create_task(handle_stop()))
        except NotImplementedError:
            pass

    if not os.getenv("DISABLE_KEEP_ALIVE") and not os.getenv("ORCHESTRATOR"):
        # Web keepalive server chạy bền vững kể cả khi bot đang backoff 429
        class _BotProxy:
            @property
            def user(self):
                b = status_holder.get("bot")
                return b.user if b else None

            @property
            def guilds(self):
                b = status_holder.get("bot")
                return b.guilds if b else []

        web_runner = await create_keepalive_web_server(_BotProxy())  # type: ignore[arg-type]
    else:
        logger.info("Internal keepalive server disabled (managed by Multi-Bot Orchestrator).")

    if STARTUP_DELAY > 0:
        jitter = random.uniform(0.2, 2.0)
        logger.info(f"[AutoRes] Chờ giãn nhịp khởi động {STARTUP_DELAY + jitter:.1f}s để tránh dồn request Discord...")
        if await wait_interruptible(STARTUP_DELAY + jitter, stop_event):
            if web_runner is not None:
                await web_runner.cleanup()
            return

    allow_privileged = True
    apply_discord_api_base(logger)
    proxy_kwargs = get_bot_proxy_kwargs(logger)
    network_backoff = 30.0

    try:
        while not stop_event.is_set():
            if await wait_for_shared_cooldown("AutoRes", logger, stop_event, stagger_sec=STARTUP_DELAY):
                break

            active_bot = CustomCommandsBot(allow_privileged=allow_privileged, proxy_kwargs=proxy_kwargs)
            status_holder["bot"] = active_bot
            should_exit = False

            try:
                async with active_bot:
                    network_backoff = 30.0
                    await active_bot.start(BOT_TOKEN)
                if stop_event.is_set():
                    should_exit = True
                else:
                    logger.warning("[AutoRes] Phiên kết nối Discord vừa đóng. Sẽ kết nối lại sau 15 giây...")
                    await wait_interruptible(15.0, stop_event)
            except discord.LoginFailure:
                logger.error("[AutoRes] ❌ Token Discord không hợp lệ! Chuyển sang standby để tránh vòng lặp restart.")
                while not stop_event.is_set():
                    await wait_interruptible(3600.0, stop_event)
                should_exit = True
            except discord.errors.PrivilegedIntentsRequired:
                if allow_privileged:
                    logger.warning("[AutoRes] ⚠️ Thiếu Privileged Intents trên Portal, tự động chuyển về intents cơ bản...")
                    allow_privileged = False
                    await wait_interruptible(3.0, stop_event)
                else:
                    logger.error("[AutoRes] ❌ Không thể khởi động do thiếu Intents. Chờ 15 phút trước khi thử lại...")
                    await wait_interruptible(900.0, stop_event)
            except discord.errors.HTTPException as exc:
                if is_rate_limit_error(exc):
                    retry_after, scope, cf_ray = extract_rate_limit_details(exc)
                    wait_sec = record_rate_limit("AutoRes", retry_after, str(exc))
                    logger.warning(
                        f"[AutoRes] ⚠️ Discord/Cloudflare 429 (Retry-After={retry_after}s, scope={scope or 'unknown'}, cf-ray={cf_ray or '-'}). "
                        f"Ngủ an toàn {wait_sec:.0f}s (không crash-loop PM2) rồi tự thử lại. "
                        "(Mẹo: chuyển Region sang Singapore/Frankfurt hoặc thêm DISCORD_API_BASE)"
                    )
                    await wait_interruptible(wait_sec, stop_event)
                else:
                    logger.error(f"[AutoRes] Lỗi HTTP Discord ({exc.status}): {exc}. Thử lại sau {network_backoff:.0f}s...")
                    await wait_interruptible(network_backoff, stop_event)
                    network_backoff = min(network_backoff * 2, 300.0)
            except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
                logger.warning(f"[AutoRes] Lỗi mạng khi kết nối Discord: {exc}. Thử lại sau {network_backoff:.0f}s...")
                await wait_interruptible(network_backoff, stop_event)
                network_backoff = min(network_backoff * 2, 300.0)
            finally:
                if memory_watchdog.is_running():
                    memory_watchdog.cancel()
                try:
                    await active_bot.db.close()
                except Exception:
                    pass
                status_holder["bot"] = None
                active_bot = None
                logger.info("✅ Cleanup complete.")

            if should_exit:
                break
    finally:
        if web_runner is not None:
            await web_runner.cleanup()
            logger.info("Web server stopped.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("Bot stopped via KeyboardInterrupt.")

