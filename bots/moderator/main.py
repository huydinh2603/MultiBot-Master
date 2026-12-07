import os
import sys
import gc
import random
import signal
import logging
import asyncio

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common_guard import (
    apply_discord_api_base,
    clear_cooldown,
    extract_rate_limit_details,
    get_bot_proxy_kwargs,
    is_rate_limit_error,
    record_rate_limit,
    wait_for_shared_cooldown,
    wait_interruptible,
)

try:
    import certifi
    os.environ["SSL_CERT_FILE"] = certifi.where()
except ImportError:
    pass

import aiohttp
import discord
from discord.ext import commands, tasks
from discord import app_commands

from config import DISCORD_TOKEN, COMMAND_PREFIX, BOT_NAME, BOT_VERSION, make_embed, COLOR_ERROR
from database import db
from keep_alive import start_web_server

STARTUP_DELAY = float(os.getenv("STARTUP_DELAY", "0"))

# Thiết lập hệ thống ghi log trên console
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [Moderator] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S"
)
logger = logging.getLogger("ModeratorBot")

class GuardianBot(commands.Bot):
    def __init__(self, intents: discord.Intents | None = None, proxy_kwargs: dict | None = None):
        # Yêu cầu Intents cần thiết, tối ưu bộ nhớ
        if intents is None:
            intents = discord.Intents.all()

        super().__init__(
            command_prefix=commands.when_mentioned_or(COMMAND_PREFIX),
            intents=intents,
            max_messages=50,
            chunk_guilds_at_startup=False,
            help_command=None,
            **(proxy_kwargs or {}),
        )
        self._web_runner = None

    async def setup_hook(self):
        """Khởi tạo tài nguyên trước khi bot kết nối Discord Gateway"""
        # 1. Khởi động Web Server (Keep-Alive) nếu không chạy trong Orchestrator
        try:
            self._web_runner = await start_web_server(self)
        except Exception as e:
            logger.error(f"Lỗi khi khởi động Web Server: {e}")

        logger.info("Đang khởi tạo cơ sở dữ liệu SQLite...")
        await db.init_db()
        logger.info("Cơ sở dữ liệu đã sẵn sàng!")

        # Tự động nạp toàn bộ các cogs trong thư mục cogs/
        cogs_dir = os.path.join(os.path.dirname(__file__), "cogs")
        if os.path.exists(cogs_dir):
            for filename in os.listdir(cogs_dir):
                if filename.endswith(".py") and not filename.startswith("__"):
                    cog_name = f"cogs.{filename[:-3]}"
                    try:
                        await self.load_extension(cog_name)
                        logger.info(f"Đã nạp module: {cog_name}")
                    except Exception as e:
                        logger.error(f"Lỗi khi nạp module {cog_name}: {e}", exc_info=True)

        # Đồng bộ lệnh Slash Command (/) toàn cầu
        try:
            logger.info("Đang đồng bộ các lệnh Slash Command...")
            synced = await self.tree.sync()
            logger.info(f"Đã đồng bộ thành công {len(synced)} lệnh Slash Command!")
        except Exception as e:
            logger.error(f"Lỗi khi đồng bộ Slash Command: {e}")

    async def on_ready(self):
        """Sự kiện kích hoạt khi bot sẵn sàng nhận lệnh"""
        clear_cooldown()
        logger.info("=" * 50)
        logger.info(f" Bot đã đăng nhập thành công với tên: {self.user.name}#{self.user.discriminator}")
        logger.info(f" Bot ID: {self.user.id}")
        logger.info(f" Đang phục vụ {len(self.guilds)} máy chủ với tổng cộng {sum(g.member_count or 0 for g in self.guilds)} thành viên.")
        logger.info(f" Phiên bản Bot: {BOT_VERSION}")
        logger.info("=" * 50)

        activity = discord.Activity(
            type=discord.ActivityType.watching,
            name=f"bảo vệ {len(self.guilds)} servers | /help"
        )
        await self.change_presence(status=discord.Status.online, activity=activity)

        if not memory_watchdog.is_running():
            memory_watchdog.start()

    async def on_guild_join(self, guild: discord.Guild):
        """Khởi tạo cài đặt mặc định khi được mời vào server mới"""
        logger.info(f"Đã tham gia server mới: {guild.name} (ID: {guild.id})")
        await db.get_guild_settings(guild.id)
        activity = discord.Activity(
            type=discord.ActivityType.watching,
            name=f"bảo vệ {len(self.guilds)} servers | /help"
        )
        await self.change_presence(status=discord.Status.online, activity=activity)

@tasks.loop(minutes=15)
async def memory_watchdog():
    """Giai phong RAM dinh ky de ngan ngua tran bo nho 512MB tren Render."""
    try:
        gc.collect()
    except Exception:
        pass

def create_bot(allow_privileged: bool = True, proxy_kwargs: dict | None = None) -> GuardianBot:
    """Khởi tạo instance GuardianBot và đăng ký toàn bộ handler lỗi/lệnh quản trị."""
    intents = discord.Intents.all()
    if not allow_privileged:
        intents.presences = False
        intents.members = False
        intents.message_content = False

    bot_instance = GuardianBot(intents=intents, proxy_kwargs=proxy_kwargs)

    @bot_instance.tree.error
    async def on_app_command_error(interaction: discord.Interaction, error: app_commands.AppCommandError):
        if isinstance(error, app_commands.MissingPermissions):
            missing = [f"`{p.replace('_', ' ').title()}`" for p in error.missing_permissions]
            desc = f"Bạn không có quyền cần thiết để thực hiện lệnh này!\nQuyền còn thiếu: {', '.join(missing)}"
            embed = make_embed("⛔ Thiếu Quyền Truy Cập", desc, COLOR_ERROR)
            if interaction.response.is_done():
                await interaction.followup.send(embed=embed, ephemeral=True)
            else:
                await interaction.response.send_message(embed=embed, ephemeral=True)

        elif isinstance(error, app_commands.BotMissingPermissions):
            missing = [f"`{p.replace('_', ' ').title()}`" for p in error.missing_permissions]
            desc = f"Bot không có đủ quyền hạn trên server để thực thi lệnh này!\nVui lòng cấp thêm quyền: {', '.join(missing)}"
            embed = make_embed("⚠️ Bot Thiếu Quyền Hạn", desc, COLOR_ERROR)
            if interaction.response.is_done():
                await interaction.followup.send(embed=embed, ephemeral=True)
            else:
                await interaction.response.send_message(embed=embed, ephemeral=True)

        elif isinstance(error, app_commands.CommandOnCooldown):
            embed = make_embed(
                "⏳ Lệnh Đang Trong Thời Gian Chờ",
                f"Vui lòng đợi `{error.retry_after:.1f}` giây trước khi dùng lại lệnh này.",
                COLOR_ERROR
            )
            if interaction.response.is_done():
                await interaction.followup.send(embed=embed, ephemeral=True)
            else:
                await interaction.response.send_message(embed=embed, ephemeral=True)

        else:
            logger.error(
                f"Lỗi không xử lý được tại lệnh /{interaction.command.name if interaction.command else 'Unknown'}: {error}",
                exc_info=True,
            )
            embed = make_embed(
                "❌ Có Lỗi Xảy Ra",
                f"Đã xảy ra sự cố kỹ thuật trong quá trình xử lý lệnh: `{str(error)}`",
                COLOR_ERROR
            )
            try:
                if interaction.response.is_done():
                    await interaction.followup.send(embed=embed, ephemeral=True)
                else:
                    await interaction.response.send_message(embed=embed, ephemeral=True)
            except Exception:
                pass

    @bot_instance.command(name="sync")
    @commands.is_owner()
    async def sync_prefix_command(ctx: commands.Context):
        """Lệnh quản trị để ép buộc đồng bộ lại Slash Commands nếu cần"""
        msg = await ctx.send("Đang đồng bộ các lệnh Slash Command...")
        synced = await bot_instance.tree.sync()
        await msg.edit(content=f"✅ Đã đồng bộ thành công `{len(synced)}` lệnh Slash Command toàn cầu!")

    return bot_instance


async def async_main():
    if not DISCORD_TOKEN:
        logger.warning("[Moderator] Chưa cấu hình MODERATOR_TOKEN hoặc DISCORD_TOKEN.")
        logger.warning("[Moderator] Bot đang chuyển sang chế độ chờ (standby mode)...")
        while True:
            await asyncio.sleep(3600)

    stop_event = asyncio.Event()
    active_bot: GuardianBot | None = None

    async def handle_stop() -> None:
        logger.info("🛑 Shutdown signal received — stopping Moderator bot...")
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

    if STARTUP_DELAY > 0:
        jitter = random.uniform(0.2, 2.0)
        logger.info(f"[Moderator] Chờ giãn nhịp khởi động {STARTUP_DELAY + jitter:.1f}s để tránh dồn request Discord...")
        if await wait_interruptible(STARTUP_DELAY + jitter, stop_event):
            return

    allow_privileged = True
    apply_discord_api_base(logger)
    proxy_kwargs = get_bot_proxy_kwargs(logger)
    network_backoff = 30.0

    while not stop_event.is_set():
        if await wait_for_shared_cooldown("Moderator", logger, stop_event, stagger_sec=STARTUP_DELAY):
            break

        active_bot = create_bot(allow_privileged=allow_privileged, proxy_kwargs=proxy_kwargs)
        should_exit = False

        try:
            logger.info("logging in using static token")
            async with active_bot:
                network_backoff = 30.0
                await active_bot.start(DISCORD_TOKEN)
            if stop_event.is_set():
                should_exit = True
            else:
                logger.warning("[Moderator] Phiên kết nối Discord vừa đóng. Sẽ kết nối lại sau 15 giây...")
                await wait_interruptible(15.0, stop_event)
        except discord.LoginFailure:
            logger.error("[Moderator] ❌ Token Discord không hợp lệ! Chuyển sang standby để tránh vòng lặp restart.")
            while not stop_event.is_set():
                await wait_interruptible(3600.0, stop_event)
            should_exit = True
        except discord.errors.PrivilegedIntentsRequired:
            if allow_privileged:
                logger.warning("[Moderator] ⚠️ Thiếu Privileged Intents trên Discord Portal, chuyển về intents cơ bản...")
                allow_privileged = False
                await wait_interruptible(3.0, stop_event)
            else:
                logger.error("[Moderator] ❌ Không thể khởi động do thiếu Intents. Chờ 15 phút trước khi thử lại...")
                await wait_interruptible(900.0, stop_event)
        except discord.errors.HTTPException as exc:
            if is_rate_limit_error(exc):
                retry_after, scope, cf_ray = extract_rate_limit_details(exc)
                wait_sec = record_rate_limit("Moderator", retry_after, str(exc))
                logger.warning(
                    f"[Moderator] ⚠️ Discord/Cloudflare 429 (Retry-After={retry_after}s, scope={scope or 'unknown'}, cf-ray={cf_ray or '-'}). "
                    f"Ngủ an toàn {wait_sec:.0f}s (không crash-loop PM2) rồi tự thử lại."
                )
                await wait_interruptible(wait_sec, stop_event)
            else:
                logger.error(f"[Moderator] Lỗi HTTP Discord ({exc.status}): {exc}. Thử lại sau {network_backoff:.0f}s...")
                await wait_interruptible(network_backoff, stop_event)
                network_backoff = min(network_backoff * 2, 300.0)
        except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
            logger.warning(f"[Moderator] Lỗi mạng khi kết nối Discord: {exc}. Thử lại sau {network_backoff:.0f}s...")
            await wait_interruptible(network_backoff, stop_event)
            network_backoff = min(network_backoff * 2, 300.0)
        except Exception as exc:
            logger.error(f"[Moderator] Lỗi không mong đợi: {exc}. Thử lại sau {network_backoff:.0f}s...", exc_info=True)
            await wait_interruptible(network_backoff, stop_event)
            network_backoff = min(network_backoff * 2, 300.0)
        finally:
            if memory_watchdog.is_running():
                memory_watchdog.cancel()
            if active_bot and getattr(active_bot, "_web_runner", None) is not None:
                try:
                    await active_bot._web_runner.cleanup()
                except Exception:
                    pass
            active_bot = None

        if should_exit:
            break


def main():
    try:
        asyncio.run(async_main())
    except KeyboardInterrupt:
        logger.info("Bot stopped via KeyboardInterrupt.")


if __name__ == "__main__":
    main()
