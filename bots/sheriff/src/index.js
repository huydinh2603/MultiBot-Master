import dns from 'node:dns';
try {
  dns.setDefaultResultOrder('ipv4first');
} catch (e) {
  // Ignored if older node
}

import { Client, Collection, Events, GatewayIntentBits, MessageFlags, Options } from 'discord.js';
import dotenv from 'dotenv';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleChatMessage } from './services/economy.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const COOLDOWN_FILE = path.join(os.tmpdir(), 'multibot_discord_429.json');
const STARTUP_DELAY_SEC = Math.max(0, Number(process.env.STARTUP_DELAY || 0) || 0);

function resolveDiscordApiBase() {
  const raw = (process.env.DISCORD_API_BASE || process.env.DISCORD_REST_PROXY || '').trim().replace(/\/+$/, '');
  if (!raw) return 'https://discord.com/api';
  let base = raw.replace(/\/v\d+$/i, '');
  if (!base.endsWith('/api')) base = `${base}/api`;
  return base;
}

const DISCORD_API_BASE = resolveDiscordApiBase();
if (DISCORD_API_BASE !== 'https://discord.com/api') {
  console.log(`[Sheriff] [REST Proxy] Sử dụng Discord API Base: ${DISCORD_API_BASE}/v10`);
}

// Biến lưu trạng thái chẩn đoán hệ thống
let currentBotStatus = 'INITIALIZING';
let lastLoginError = null;
let activeClient = null;
let hasSyncedCommands = false;
let networkFailureCount = 0;

// Xử lý và làm sạch Token tránh lỗi người dùng copy dính khoảng trắng hoặc dấu ngoặc kép
let token = process.env.SHERIFF_TOKEN || process.env.TOKEN_SHERIFF || process.env.DISCORD_TOKEN;
if (!token) {
  console.log('[Sheriff] Chưa cấu hình SHERIFF_TOKEN hoặc DISCORD_TOKEN trong biến môi trường.');
  console.log('[Sheriff] Bot đang ở chế độ chờ (standby mode)...');
  currentBotStatus = 'WAITING_FOR_TOKEN';
} else {
  token = token.trim().replace(/^["'`]|["'`]$/g, '');
  if (token.startsWith('DISCORD_TOKEN=')) {
    token = token.replace('DISCORD_TOKEN=', '').trim();
  }
  if (token.startsWith('Bot ')) {
    token = token.replace(/^Bot\s+/i, '').trim();
  }
  token = token.replace(/^["'`]|["'`]$/g, '').trim();
}

// 1. Khởi động Web Server nếu không chạy dưới Orchestrator
const PORT = process.env.PORT || 3000;
const isOrchestrator = process.env.ORCHESTRATOR || process.env.DISABLE_KEEP_ALIVE;
const server = http.createServer(async (req, res) => {
  if (req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      botStatus: currentBotStatus,
      isOnline: activeClient ? activeClient.isReady() : false,
      botUser: activeClient?.user ? `${activeClient.user.tag} (ID: ${activeClient.user.id})` : null,
      serverCount: activeClient?.guilds ? activeClient.guilds.cache.size : 0,
      serverList: activeClient?.guilds ? activeClient.guilds.cache.map(g => g.name) : [],
      lastError: lastLoginError ? `${lastLoginError.name || 'Error'}: ${lastLoginError.message}` : null,
      tokenLength: token ? token.length : 0,
    }, null, 2));
  }

  // Endpoint test kết nối trực tiếp tới Discord API
  if (req.url === '/test-discord') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    const start = Date.now();
    try {
      const resGateway = await fetch(`${DISCORD_API_BASE}/v10/gateway/bot`, {
        headers: { Authorization: `Bot ${token}` },
      });
      const body = await resGateway.text();
      return res.end(JSON.stringify({
        durationMs: Date.now() - start,
        status: resGateway.status,
        statusText: resGateway.statusText,
        body: body.length > 500 ? body.slice(0, 500) + '...' : body,
      }, null, 2));
    } catch (err) {
      return res.end(JSON.stringify({
        durationMs: Date.now() - start,
        error: err.message,
        code: err.code,
      }, null, 2));
    }
  }

  // Endpoint yêu cầu bot kết nối lại ngay lập tức
  if (req.url === '/reconnect') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (activeClient && activeClient.isReady()) {
      return res.end(JSON.stringify({ message: 'Bot is already ONLINE!', isOnline: true }, null, 2));
    }
    console.log('[Web Reconnect] Nhận yêu cầu kết nối lại...');
    initBot([GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]);
    return res.end(JSON.stringify({
      message: 'Reconnection attempt initiated. Check /status in 15 seconds.',
      botStatus: currentBotStatus,
    }, null, 2));
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Sheriff Bot Web Server is running! Status: ${currentBotStatus}. (Visit /status or /test-discord)`);
});

if (!isOrchestrator) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Web Server] Đang lắng nghe tại cổng: ${PORT}`);
  });
} else {
  console.log('[Web Server] Standalone web server disabled (managed by Multi-Bot Orchestrator).');
}

// Dọn dẹp RAM định kỳ ngăn ngừa tràn 512MB RAM của Render (ngăn lỗi exit code 134)
setInterval(() => {
  if (global.gc) {
    try { global.gc(); } catch (e) {}
  }
  const mem = process.memoryUsage();
  if (mem.rss > 320 * 1024 * 1024) {
    console.warn(`[Cảnh báo RAM] Bộ nhớ đạt ${(mem.rss / 1024 / 1024).toFixed(1)}MB. Đang giải phóng cache...`);
    if (activeClient && activeClient.channels) {
      activeClient.channels.cache.forEach(ch => {
        if (ch.messages && ch.messages.cache) ch.messages.cache.clear();
      });
    }
  }
}, 10 * 60 * 1000).unref();

// Bắt các lỗi toàn cục
process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]:', err);
});

// Nạp các lệnh Slash từ thư mục commands
const commands = new Collection();
const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));

console.log(`[Khởi động] Đang nạp ${commandFiles.length} file lệnh...`);
for (const file of commandFiles) {
  const filePath = path.join(commandsPath, file);
  try {
    const fileUrl = pathToFileURL(filePath).href;
    const command = await import(fileUrl);
    if ('data' in command && 'execute' in command) {
      commands.set(command.data.name, command);
      console.log(` -> Đã nạp lệnh: /${command.data.name}`);
    } else {
      console.warn(`[CẢNH BÁO] Lệnh tại ${filePath} thiếu thuộc tính "data" hoặc "execute".`);
    }
  } catch (err) {
    console.error(`[Lỗi nạp lệnh ${file}]:`, err);
  }
}

/**
 * Quản lý trạng thái kết nối và cơ chế chống 429 dùng chung
 */
let isConnecting = false;
let reconnectTimer = null;

function readSharedCooldown() {
  try {
    if (fs.existsSync(COOLDOWN_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(COOLDOWN_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {
    // Ignore malformed/racing file reads
  }
  return {};
}

function getRemainingCooldownMs() {
  const state = readSharedCooldown();
  const blockedUntilSec = Number(state.blocked_until || 0);
  const remMs = blockedUntilSec * 1000 - Date.now();
  return { remainingMs: Math.max(0, remMs), state };
}

function recordRateLimit(retryAfterSec = null, reason = '') {
  const nowSec = Date.now() / 1000;
  const prev = readSharedCooldown();
  const prevUpdated = Number(prev.updated_at || 0);
  const prevUntil = Number(prev.blocked_until || 0);
  const prevAttempts = Number(prev.attempts || 0);

  if (prevUntil > nowSec + 15 && (nowSec - prevUpdated) < 10) {
    return Math.max(15, prevUntil - nowSec);
  }

  const attempts = (nowSec - prevUpdated) > 2700 ? 1 : (prevAttempts + 1);
  const baseWait = Math.min(90 * Math.pow(2, Math.min(attempts - 1, 3)), 900);
  let waitSec = baseWait;
  if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
    waitSec = Math.max(baseWait, Math.min(retryAfterSec, 3600));
  }
  waitSec += 3 + Math.random() * 9;

  const payload = {
    blocked_until: nowSec + waitSec,
    attempts,
    source: 'Sheriff',
    retry_after: Number.isFinite(retryAfterSec) ? Math.round(retryAfterSec * 100) / 100 : null,
    wait_seconds: Math.round(waitSec * 10) / 10,
    reason: String(reason || '').slice(0, 300),
    updated_at: nowSec,
  };

  const tmpPath = `${COOLDOWN_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, COOLDOWN_FILE);
  } catch (e) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
  return waitSec;
}

function clearSharedCooldown() {
  try {
    if (fs.existsSync(COOLDOWN_FILE)) fs.unlinkSync(COOLDOWN_FILE);
  } catch {}
}

function safeDestroyClient(client) {
  if (!client) return;
  try {
    client.removeAllListeners();
    if (client.rest && typeof client.rest.removeAllListeners === 'function') {
      client.rest.removeAllListeners();
    }
    client.destroy();
  } catch (e) {
    // Ignored
  }
  if (activeClient === client) {
    activeClient = null;
  }
}

function scheduleReconnect(intents, isFallback = false, delayMs = 30000) {
  if (reconnectTimer) return;
  const safeDelay = Math.max(5000, Math.round(delayMs));
  console.log(`[Discord] Sẽ tự động thử kết nối lại sau ${Math.round(safeDelay / 1000)} giây...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!activeClient || !activeClient.isReady()) {
      console.log('[Discord] Bắt đầu tự động kết nối lại...');
      initBot(intents, isFallback);
    }
  }, safeDelay);
}

/**
 * Hàm khởi tạo và kết nối Client với cơ chế Fallback thông minh
 */
async function initBot(intents, isFallback = false) {
  if (isConnecting) {
    console.log('[Discord] Đang có một tiến trình kết nối đang chạy...');
    return;
  }
  if (activeClient && activeClient.isReady()) {
    console.log('[Discord] Bot đã ở trạng thái Ready.');
    return;
  }

  // Kiểm tra cooldown 429 dùng chung trước khi tạo Client hoặc gọi bất kỳ request nào tới Discord
  const { remainingMs, state } = getRemainingCooldownMs();
  if (remainingMs > 0) {
    const staggerMs = (STARTUP_DELAY_SEC * 1000) + 500 + Math.random() * 2500;
    const waitMs = remainingMs + staggerMs;
    currentBotStatus = 'COOLDOWN_429';
    console.warn(
      `[Sheriff] ⏳ Đang tạm nghỉ chống Cloudflare 429 (nguồn: ${state.source || 'Bot'}). ` +
      `Chờ ${Math.round(waitMs / 1000)}s trước khi kết nối lại (không spam API)...`
    );
    scheduleReconnect(intents, isFallback, waitMs);
    return;
  }

  isConnecting = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (activeClient) {
    safeDestroyClient(activeClient);
  }

  // Kiểm tra nhanh tình trạng rate limit từ Discord trước khi khởi tạo Client
  try {
    const preCheck = await fetch(`${DISCORD_API_BASE}/v10/gateway`, { signal: AbortSignal.timeout(5000) });
    if (preCheck.status === 429) {
      const rawRa = preCheck.headers.get('retry-after') || preCheck.headers.get('x-ratelimit-reset-after');
      const scope = preCheck.headers.get('x-ratelimit-scope') || 'unknown';
      const retryAfterSec = rawRa ? Number(rawRa) : null;
      const waitSec = recordRateLimit(retryAfterSec, `Sheriff gateway pre-check HTTP 429 (Retry-After=${rawRa}, scope=${scope})`);
      console.error('================================================================');
      console.error(`[CẢNH BÁO RATE LIMIT 429]: IP của máy chủ Render đang bị Discord Cloudflare chặn! (Retry-After=${rawRa}s, scope=${scope})`);
      console.error(`Bot KHÔNG gọi thêm login() mà tạm nghỉ an toàn ${Math.round(waitSec)} giây trước khi thử lại.`);
      console.error('GIẢI PHÁP TRIỆT ĐỂ: Chuyển Render sang Region Singapore/Frankfurt hoặc cấu hình DISCORD_API_BASE.');
      console.error('================================================================');
      currentBotStatus = 'BLOCKED_BY_CLOUDFLARE_429';
      isConnecting = false;
      scheduleReconnect(intents, isFallback, waitSec * 1000);
      return;
    }
  } catch (e) {
    // Bỏ qua lỗi timeout kiểm tra
  }

  const client = new Client({
    intents,
    makeCache: Options.cacheWithLimits({
      MessageManager: 25,
      StageInstanceManager: 0,
      ThreadMemberManager: 0,
      PresenceManager: 0,
      VoiceStateManager: 0,
      ReactionManager: 0,
    }),
    sweepers: {
      ...Options.DefaultSweeperSettings,
      messages: {
        interval: 1800,
        lifetime: 900,
      },
    },
    rest: {
      api: DISCORD_API_BASE,
      timeout: 15000,
      retries: 1,
    },
  });
  activeClient = client;
  client.commands = commands;

  let sawGlobalRateLimit = false;
  let rateLimitRetryAfterSec = null;

  client.rest.on('rateLimited', info => {
    console.warn(`[Discord REST RateLimit] Rate limited: reset in ${info.timeToReset}ms, global: ${info.global}`);
    if (info.global) {
      sawGlobalRateLimit = true;
      rateLimitRetryAfterSec = Math.ceil((info.timeToReset || 60000) / 1000);
    }
  });

  client.on('error', err => {
    console.error('[Discord Client Error]:', err);
  });
  client.on('shardError', (err, shardId) => {
    console.error(`[Discord Shard ${shardId} Error]:`, err);
  });
  client.on('shardDisconnect', (event, shardId) => {
    console.warn(`[Discord Shard ${shardId}] Mất kết nối Gateway:`, event);
    currentBotStatus = 'DISCONNECTED';
    scheduleReconnect(intents, isFallback, 15000);
  });
  client.on('shardResume', (shardId, replayedEvents) => {
    console.log(`[Discord Shard ${shardId}] Đã khôi phục kết nối thành công! (${replayedEvents} sự kiện)`);
    currentBotStatus = 'ONLINE';
    networkFailureCount = 0;
  });

  client.on('debug', info => {
    if (info.includes('Heartbeat') || info.includes('heartbeat')) return;
    console.log(`[Discord WS Debug] ${info}`);
  });

  // Ready event
  client.once(Events.ClientReady, async () => {
    isConnecting = false;
    networkFailureCount = 0;
    currentBotStatus = 'ONLINE';
    lastLoginError = null;
    clearSharedCooldown();

    console.log(`=============================================`);
    console.log(`Sheriff Bot đã ONLINE thành công!`);
    console.log(`Tên Bot: ${client.user.tag} (ID: ${client.user.id})`);
    console.log(`Số lượng Server tham gia: ${client.guilds.cache.size}`);

    if (client.guilds.cache.size === 0) {
      console.warn(`[CẢNH BÁO] Bot chưa có mặt trong server nào! Hãy dùng link OAuth2 để mời bot vào server.`);
    } else {
      client.guilds.cache.forEach(guild => {
        console.log(` - Server: ${guild.name} (ID: ${guild.id})`);
      });
    }
    console.log(`=============================================`);

    // Tự động đồng bộ Slash Commands 1 lần mỗi tiến trình
    if (!hasSyncedCommands) {
      try {
        const commandsData = client.commands.map(cmd => cmd.data.toJSON());
        const guildId = process.env.GUILD_ID?.trim();

        if (guildId) {
          const guild = client.guilds.cache.get(guildId);
          if (guild) {
            await guild.commands.set(commandsData);
            console.log(`[Slash Commands] Đã đồng bộ ${commandsData.length} lệnh tới Guild: ${guild.name}`);
          } else {
            await client.application.commands.set(commandsData);
            console.log(`[Slash Commands] Đã đồng bộ ${commandsData.length} lệnh toàn cầu (Global)`);
          }
        } else {
          await client.application.commands.set(commandsData);
          console.log(`[Slash Commands] Đã đồng bộ ${commandsData.length} lệnh toàn cầu (Global)`);
        }
        hasSyncedCommands = true;
      } catch (error) {
        console.error('[Slash Commands] Lỗi khi tự động đồng bộ lệnh:', error);
      }
    }
  });

  // Message event for Chat-to-Earn
  client.on('messageCreate', async message => {
    try {
      handleChatMessage(message);
    } catch (error) {
      console.error('Lỗi trong xử lý chat-to-earn:', error);
    }
  });

  // Interaction event for Slash Commands
  client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);
    if (!command) {
      console.error(`Không tìm thấy lệnh: ${interaction.commandName}`);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`Lỗi khi thực thi lệnh /${interaction.commandName}:`, error);
      const replyContent = { content: 'Đã có lỗi xảy ra khi thực thi lệnh này.', flags: MessageFlags.Ephemeral };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(replyContent).catch(() => null);
      } else {
        await interaction.reply(replyContent).catch(() => null);
      }
    }
  });

  // Kết nối tới Gateway với Timeout bảo vệ & dọn dẹp Client nếu thất bại
  console.log(`[Discord] Đang kết nối tới Discord Gateway (Chế độ: ${isFallback ? 'Cơ bản' : 'Đầy đủ'})...`);
  let timeoutId = null;
  try {
    const loginPromise = client.login(token);
    loginPromise.catch(() => {});
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error('Discord Gateway không phản hồi sau 25 giây (Có thể do mạng hoặc Cloudflare rate limit 429)')),
        25000
      );
    });

    await Promise.race([loginPromise, timeoutPromise]);
    clearTimeout(timeoutId);
    console.log('[Discord] Đã gửi thông tin đăng nhập thành công!');
  } catch (err) {
    if (timeoutId) clearTimeout(timeoutId);
    isConnecting = false;
    lastLoginError = err;
    currentBotStatus = `LOGIN_FAILED: ${err.message}`;
    console.error('[Discord Lỗi Đăng Nhập]:', err.message);

    // Luôn dọn dẹp Client vừa fail để tránh leak background retry của discord.js
    safeDestroyClient(client);

    // Nếu lỗi do Privileged Intents chưa bật trên Discord Developer Portal
    if (err.message && (err.message.includes('disallowed intents') || err.code === 'DisallowedIntents')) {
      if (!isFallback) {
        console.warn('==> Phát hiện thiếu quyền Message Content Intent trên Discord Developer Portal.');
        console.log('==> Đang tự động kết nối lại ở chế độ cơ bản để Bot Online ngay lập tức...');
        return initBot([GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages], true);
      }
    }

    if (err.code === 'TokenInvalid' || err.message?.includes('401')) {
      currentBotStatus = 'TOKEN_INVALID';
      console.error('==> NGUYÊN NHÂN: Token Discord không chính xác hoặc đã bị Reset trên Discord Developer Portal!');
      console.error('==> HÃY VÀO THẺ BOT TRÊN DISCORD DEV PORTAL, BẤM RESET TOKEN VÀ CẬP NHẬT LẠI TRÊN RENDER.');
      return;
    }

    const msgLower = String(err.message || '').toLowerCase();
    if (sawGlobalRateLimit || err.status === 429 || msgLower.includes('429') || msgLower.includes('rate limit')) {
      const waitSec = recordRateLimit(rateLimitRetryAfterSec, err.message);
      currentBotStatus = 'BLOCKED_BY_CLOUDFLARE_429';
      scheduleReconnect(intents, isFallback, waitSec * 1000);
      return;
    }

    networkFailureCount += 1;
    const netDelayMs = Math.min(30000 * Math.pow(2, Math.min(networkFailureCount - 1, 3)), 300000);
    scheduleReconnect(intents, isFallback, netDelayMs);
  }
}

// Bắt đầu kết nối (kèm giãn nhịp STARTUP_DELAY để tránh dồn request)
if (token) {
  const initialIntents = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ];
  if (STARTUP_DELAY_SEC > 0) {
    const waitMs = STARTUP_DELAY_SEC * 1000 + Math.round(200 + Math.random() * 1800);
    console.log(`[Sheriff] Chờ giãn nhịp khởi động ${(waitMs / 1000).toFixed(1)}s để tránh dồn request Discord...`);
    setTimeout(() => initBot(initialIntents), waitMs);
  } else {
    initBot(initialIntents);
  }
} else {
  // Giữ event loop mở ở chế độ standby khi chạy dưới Orchestrator (tránh PM2 restart liên tục)
  setInterval(() => {}, 3600 * 1000);
}