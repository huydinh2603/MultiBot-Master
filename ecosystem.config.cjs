// ==============================================================================
// Multi-Bot Master — PM2 Ecosystem Configuration
// Tự động tương thích cả Render.com (512MB RAM) lẫn Termux / Linux VPS
// ==============================================================================
const fs = require('node:fs');
const path = require('node:path');

// Tự động nạp file .env ở thư mục gốc nếu chạy cục bộ (không ghi đè biến đã có sẵn)
function loadRootEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && (process.env[key] === undefined || process.env[key] === '')) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('[PM2 Config] Không thể đọc file .env:', err.message);
  }
}

loadRootEnvFile();

const isRender = process.env.RENDER === 'true';
const runWidgetOnRender =
  process.env.ENABLE_RENDER_WIDGET === 'true' ||
  Boolean(process.env.DISCORD_PROXY || process.env.PROXY_URL || process.env.USER_PROXY);
const includeWidget = process.env.DISABLE_WIDGET !== 'true' && (!isRender || runWidgetOnRender);
const pythonBin = fs.existsSync('/opt/venv/bin/python3') ? '/opt/venv/bin/python3' : 'python3';
const widgetPort = process.env.WIDGET_PORT || (isRender ? '3005' : '3000');
const pyMaxMem = isRender ? '100M' : '160M';

const apps = [
  // --------------------------------------------------------------------------
  // 1. Central Gateway & Keepalive Hub Server
  // --------------------------------------------------------------------------
  {
    name: 'hub-server',
    script: 'hub_server.js',
    cwd: './',
    node_args: '--max-old-space-size=48 --expose-gc',
    env: {
      NODE_ENV: 'production',
      PORT: process.env.PORT || '8080',
      WIDGET_PORT: widgetPort,
      RENDER: process.env.RENDER || '',
    },
    restart_delay: 3000,
    max_restarts: 10,
    max_memory_restart: isRender ? '80M' : '120M',
  },

  // --------------------------------------------------------------------------
  // 2. AutoRes Bot (Python 3)
  // --------------------------------------------------------------------------
  {
    name: 'bot-autores',
    script: 'main.py',
    cwd: './bots/autores',
    interpreter: pythonBin,
    env: {
      PYTHONUNBUFFERED: '1',
      MALLOC_TRIM_THRESHOLD_: '100000',
      ORCHESTRATOR: 'true',
      DISABLE_KEEP_ALIVE: 'true',
      STARTUP_DELAY: '2',
      BOT_PROXY: process.env.BOT_PROXY || process.env.DISCORD_BOT_PROXY || '',
      DISCORD_API_BASE: process.env.DISCORD_API_BASE || process.env.DISCORD_REST_PROXY || '',
      AUTORES_TOKEN: process.env.TOKEN_AUTORES || process.env.AUTORES_TOKEN || process.env.DISCORD_BOT_TOKEN || process.env.DISCORD_TOKEN,
    },
    restart_delay: 15000,
    max_restarts: 10,
    max_memory_restart: pyMaxMem,
  },

  // --------------------------------------------------------------------------
  // 3. VoiceGuard Bot (Python 3)
  // --------------------------------------------------------------------------
  {
    name: 'bot-voiceguard',
    script: 'main.py',
    cwd: './bots/voiceguard',
    interpreter: pythonBin,
    env: {
      PYTHONUNBUFFERED: '1',
      MALLOC_TRIM_THRESHOLD_: '100000',
      ORCHESTRATOR: 'true',
      DISABLE_KEEP_ALIVE: 'true',
      STARTUP_DELAY: '10',
      BOT_PROXY: process.env.BOT_PROXY || process.env.DISCORD_BOT_PROXY || '',
      DISCORD_API_BASE: process.env.DISCORD_API_BASE || process.env.DISCORD_REST_PROXY || '',
      VOICEGUARD_TOKEN: process.env.TOKEN_VOICEGUARD || process.env.VOICEGUARD_TOKEN || process.env.DISCORD_TOKEN,
      VOICEGUARD_CHANNEL_ID: process.env.VOICEGUARD_CHANNEL_ID || process.env.VOICE_CHANNEL_ID,
    },
    restart_delay: 15000,
    max_restarts: 10,
    max_memory_restart: pyMaxMem,
  },

  // --------------------------------------------------------------------------
  // 4. Moderator Bot (Python 3)
  // --------------------------------------------------------------------------
  {
    name: 'bot-moderator',
    script: 'main.py',
    cwd: './bots/moderator',
    interpreter: pythonBin,
    env: {
      PYTHONUNBUFFERED: '1',
      MALLOC_TRIM_THRESHOLD_: '100000',
      ORCHESTRATOR: 'true',
      DISABLE_KEEP_ALIVE: 'true',
      STARTUP_DELAY: '18',
      BOT_PROXY: process.env.BOT_PROXY || process.env.DISCORD_BOT_PROXY || '',
      DISCORD_API_BASE: process.env.DISCORD_API_BASE || process.env.DISCORD_REST_PROXY || '',
      MODERATOR_TOKEN: process.env.TOKEN_MODERATOR || process.env.MODERATOR_TOKEN || process.env.DISCORD_TOKEN,
    },
    restart_delay: 15000,
    max_restarts: 10,
    max_memory_restart: isRender ? '110M' : '160M',
  },

  // --------------------------------------------------------------------------
  // 5. Sheriff Bot (Node.js 20)
  // --------------------------------------------------------------------------
  {
    name: 'bot-sheriff',
    script: 'src/index.js',
    cwd: './bots/sheriff',
    node_args: '--max-old-space-size=64 --expose-gc --dns-result-order=ipv4first',
    env: {
      NODE_ENV: 'production',
      ORCHESTRATOR: 'true',
      DISABLE_KEEP_ALIVE: 'true',
      STARTUP_DELAY: '26',
      DISCORD_API_BASE: process.env.DISCORD_API_BASE || process.env.DISCORD_REST_PROXY || '',
      SHERIFF_TOKEN: process.env.TOKEN_SHERIFF || process.env.SHERIFF_TOKEN || process.env.DISCORD_TOKEN,
    },
    restart_delay: 15000,
    max_restarts: 10,
    max_memory_restart: isRender ? '100M' : '180M',
  },
];

// Chỉ chạy bot-widget trên Render khi bật ENABLE_RENDER_WIDGET=true hoặc cấu hình DISCORD_PROXY
// Khi chạy cục bộ (Termux / PC / VPS), Widget chạy trực tiếp trên cùng máy ở cổng 3000
if (includeWidget) {
  apps.push({
    name: 'bot-widget',
    script: 'index.js',
    cwd: './bots/widget',
    node_args: '--max-old-space-size=96 --expose-gc',
    env: {
      NODE_ENV: 'production',
      ORCHESTRATOR: 'true',
      PORT: widgetPort,
      WIDGET_PORT: widgetPort,
      USER_TOKEN: process.env.USER_TOKEN || process.env.TOKEN_USER || process.env.TOKEN_WIDGET || process.env.WIDGET_TOKEN,
      DISCORD_PROXY: process.env.DISCORD_PROXY || process.env.PROXY_URL || process.env.USER_PROXY,
    },
    restart_delay: 15000,
    max_restarts: 10,
    max_memory_restart: isRender ? '100M' : '160M',
  });
} else if (process.env.DISABLE_WIDGET === 'true') {
  console.log(`[PM2 Config] Bỏ qua bot-widget trong PM2 (DISABLE_WIDGET=true — Widget chạy độc lập tại cổng ${widgetPort}).`);
} else {
  console.log('[PM2 Config] Bỏ qua bot-widget trên Render (Widget đang chạy tại nhà). Đặt ENABLE_RENDER_WIDGET=true nếu muốn chạy trên Render.');
}

module.exports = { apps };
