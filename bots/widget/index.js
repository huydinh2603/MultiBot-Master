const { Client, RichPresence, Options } = require('discord.js-selfbot-v13');
const WebSocketShard = require('discord.js-selfbot-v13/src/client/websocket/WebSocketShard');
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const SYNC_KEY = process.env.SYNC_KEY || 'LamiaSync2026';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Cho phép CORS
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-sync-key');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// Cấu hình Widget & Bộ đồng bộ Cloud vĩnh viễn (chống reset về Lamia khi Render restart)
const CONFIG_FILE = path.join(__dirname, 'widget-config.json');
const CLOUD_SYNC_URL = 'https://api.restful-api.dev/objects/ff808181a09d98f701a1b40f1cfd58cc';

const defaultRpcConfig = {
  applicationId: '1538109455907033128',
  type: 'LISTENING',
  name: 'Gray Raven OST - Revelation (GhostFinal feat Kinoko)',
  details: 'GhostFinal - Revelation feat Kinoko (Punishing)',
  state: 'YouTube Music',
  showTimestamp: true,
  startTimestamp: 1794022288011,
  duration: 370,
  syncedLyrics: '[04:40.60] Sometimes I think you will follow my pace\n[04:50.19] To the end of the world\n[04:54.72] Every time\n[04:58.07] Every time you go awayyy heyyy\n[05:04.27] I am chasing you\n[05:06.03] You are my Revelation\n[05:12.23] (Music outro)',
  realtimeLyrics: true,
  loopPlayback: true,
  largeImage: 'youtube:1W6B60hoa_Y',
  largeText: 'Gray Raven OST - Revelation',
  smallImage: '',
  smallText: '',
  button1Label: 'Nghe trên YouTube',
  button1Url: 'https://www.youtube.com/watch?v=1W6B60hoa_Y',
  button2Label: '',
  button2Url: '',
  previewImage: 'https://i.ytimg.com/vi/1W6B60hoa_Y/hqdefault.jpg'
};

// Phân giải lời bài hát định dạng LRC sang mảng timestamp [{ time: giây, text: string }]
function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lines = lrcText.split('\n');
  const result = [];
  const timeRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let match;
    const timestamps = [];
    timeRegex.lastIndex = 0;
    while ((match = timeRegex.exec(trimmed)) !== null) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const ms = match[3] ? parseInt(match[3].padEnd(3, '0').substring(0, 3), 10) : 0;
      timestamps.push(min * 60 + sec + ms / 1000);
    }
    const text = trimmed.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim();
    if (timestamps.length > 0 && text) {
      for (const time of timestamps) {
        result.push({ time, text });
      }
    }
  }
  return result.sort((a, b) => a.time - b.time);
}

// Trích xuất các biến thể từ khóa tìm kiếm cho LRCLIB
function extractCandidates(title, artist) {
  const list = [];
  const clean = (s) => (s || '').replace(/\(.*?\)|\[.*?\]|\{.*?\}/g, '').replace(/feat\.?.*$/i, '').replace(/official\s*(video|audio|mv|music\s*video)/gi, '').trim();

  list.push({ track: title, artist: artist });
  list.push({ track: clean(title), artist: clean(artist) });

  const parts = title.split(/[-–—|:]/);
  if (parts.length >= 2) {
    const left = clean(parts[0]);
    const right = clean(parts.slice(1).join(' '));
    list.push({ track: right, artist: left });
    list.push({ track: right, artist: clean(artist) });
    list.push({ track: right, artist: '' });
    list.push({ track: left, artist: right });
  }
  list.push({ track: clean(title), artist: '' });

  const seen = new Set();
  return list.filter(item => {
    const key = `${(item.track || '').toLowerCase()}|${(item.artist || '').toLowerCase()}`;
    if (!item.track || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Tự động tìm kiếm Lời bài hát đồng bộ thời gian thực từ LRCLIB
async function fetchSyncedLyrics(title, artist) {
  try {
    const candidates = extractCandidates(title, artist);
    for (const cand of candidates) {
      if (cand.track && cand.artist) {
        const directUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cand.track)}&artist_name=${encodeURIComponent(cand.artist)}`;
        const res = await fetch(directUrl);
        if (res.ok) {
          const data = await res.json();
          if (data && data.syncedLyrics) {
            return {
              duration: Math.round(data.duration || 0),
              syncedLyrics: data.syncedLyrics,
              trackName: data.trackName,
              artistName: data.artistName
            };
          }
        }
      }

      const q = `${cand.track} ${cand.artist}`.trim();
      if (q) {
        const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
        const sRes = await fetch(searchUrl);
        if (sRes.ok) {
          const items = await sRes.json();
          if (Array.isArray(items)) {
            const found = items.find(i => i.syncedLyrics);
            if (found) {
              return {
                duration: Math.round(found.duration || 0),
                syncedLyrics: found.syncedLyrics,
                trackName: found.trackName,
                artistName: found.artistName
              };
            }
          }
        }
      }
    }
  } catch (err) {
    console.error('[LRCLIB Error]:', err.message);
  }
  return null;
}

// Tạo thanh tiến trình ASCII trực quan hiển thị thời gian phát thực của video
function formatProgressBar(elapsedSec, durationSec, barLength = 9) {
  if (!durationSec || durationSec <= 0) durationSec = 240;
  const progress = Math.min(1, Math.max(0, elapsedSec / durationSec));
  const progressIndex = Math.min(barLength, Math.round(progress * barLength));

  let bar = '';
  for (let i = 0; i <= barLength; i++) {
    if (i === progressIndex) {
      bar += '🔘';
    } else {
      bar += '─';
    }
  }

  const fmt = (s) => {
    const sec = Math.max(0, Math.floor(s));
    const m = Math.floor(sec / 60);
    const rem = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (rem < 10 ? '0' : '') + rem;
  };

  return `[${bar}] ${fmt(elapsedSec)} / ${fmt(durationSec)}`;
}

let playbackStartTime = Date.now();

// Lấy dòng lời bài hát đang phát tại thời điểm hiện tại (theo tiến trình bài hát)
function getCurrentLyricLine(songElapsedSec = null) {
  if (!parsedLyrics || parsedLyrics.length === 0) return null;
  const now = Date.now();
  let elapsedSec = songElapsedSec !== null ? songElapsedSec : Math.max(0, (now - playbackStartTime) / 1000);
  const duration = rpcConfig.duration || 240;

  if (duration > 0 && elapsedSec >= duration) {
    elapsedSec = elapsedSec % duration;
  }

  let active = null;
  for (let i = parsedLyrics.length - 1; i >= 0; i--) {
    if (elapsedSec >= parsedLyrics[i].time) {
      active = parsedLyrics[i];
      break;
    }
  }
  return active || parsedLyrics[0];
}

let parsedLyrics = [];

let rpcConfig = { ...defaultRpcConfig };
if (fs.existsSync(CONFIG_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    rpcConfig = { ...defaultRpcConfig, ...saved };
  } catch (e) {}
}
parsedLyrics = parseLrc(rpcConfig.syncedLyrics || '');

async function syncConfigFromCloud() {
  try {
    const res = await fetch(CLOUD_SYNC_URL, { headers: { 'Accept': 'application/json' } });
    if (res.ok) {
      const json = await res.json();
      if (json && json.data && json.data.name) {
        rpcConfig = { ...defaultRpcConfig, ...json.data };
        parsedLyrics = parseLrc(rpcConfig.syncedLyrics || '');
        try {
          fs.writeFileSync(CONFIG_FILE, JSON.stringify(rpcConfig, null, 2));
        } catch (e) {}
        addLog(`[Cloud Sync] Đã nạp bài hát lưu trên Cloud: "${rpcConfig.name}" (Thời lượng: ${rpcConfig.duration || 0}s, Lời: ${parsedLyrics.length} dòng)`);
        if (currentClient && currentClient.user) {
          applyRPC(currentClient);
        }
      }
    }
  } catch (e) {
    addLog(`[Cloud Sync] Không thể kết nối Cloud Storage: ${e.message}`);
  }
}

function saveRpcConfig(newCfg) {
  rpcConfig = { ...rpcConfig, ...newCfg };
  if (rpcConfig.syncedLyrics !== undefined) {
    parsedLyrics = parseLrc(rpcConfig.syncedLyrics || '');
  }
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(rpcConfig, null, 2));
  } catch (e) {}

  fetch(CLOUD_SYNC_URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'discord_widget_config', data: rpcConfig })
  }).then(r => r.json()).then(() => {
    addLog('[Cloud Sync] Đã sao lưu bài hát mới lên Cloud vĩnh viễn');
  }).catch(err => {
    console.error('[Cloud Sync Error]:', err.message);
  });
}

const botStatus = {
  startedAt: new Date().toISOString(),
  tokenConfigured: false,
  tokenLength: 0,
  tokenPrefix: null,
  isLoggedIn: false,
  userTag: null,
  lastError: null,
  debugMessages: []
};

function addLog(msg) {
  console.log(msg);
  botStatus.debugMessages.push(`[${new Date().toLocaleTimeString('vi-VN')}] ${msg}`);
  if (botStatus.debugMessages.length > 50) botStatus.debugMessages.shift();
}

let currentClient = null;
let activeToken = null;
const TOKEN_FILE = path.join(__dirname, 'widget-token.json');

function saveWorkingToken(tk) {
  try {
    fs.writeFileSync(TOKEN_FILE, JSON.stringify({ token: tk }), 'utf8');
  } catch (e) {}
}

function loadWorkingToken() {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const data = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
      if (data && data.token && typeof data.token === 'string') return data.token.trim();
    }
  } catch (e) {}
  return null;
}

function safelyDestroyClient(clientInstance) {
  if (!clientInstance) return;
  try {
    clientInstance.removeAllListeners();
    if (clientInstance.ws) {
      clientInstance.ws.removeAllListeners();
      if (clientInstance.ws.shards) {
        for (const shard of clientInstance.ws.shards.values()) {
          shard.removeAllListeners();
          if (shard.connection) {
            try {
              if (typeof shard.connection.terminate === 'function') {
                shard.connection.terminate();
              } else if (typeof shard.connection.close === 'function') {
                shard.connection.close(1000);
              }
            } catch (e) {}
          }
          try {
            shard.destroy({ reset: true, emit: false, log: false });
          } catch (e) {}
        }
        clientInstance.ws.shards.clear();
      }
      if (clientInstance.ws.shardQueue) {
        clientInstance.ws.shardQueue.clear();
      }
    }
    clientInstance.destroy();
  } catch (e) {
    console.error('[Cleanup Error]:', e);
  }
}

function applyRPC(client) {
  if (!client || !client.user) return;
  try {
    const rpc = new RichPresence(client)
      .setApplicationId(rpcConfig.applicationId || '1538109455907033128')
      .setType(rpcConfig.type || 'LISTENING')
      .setName(rpcConfig.name || 'Music');

    // 1. Tính toán tiến trình thời gian thực của bài hát hiện tại
    const now = Date.now();
    const duration = rpcConfig.duration || 240;
    let songElapsed = Math.max(0, (now - playbackStartTime) / 1000);
    if (duration > 0 && songElapsed >= duration) {
      songElapsed = songElapsed % duration;
    }

    // 2. DÒNG 1 (Details): Hiển thị Thanh tiến trình trực quan [🔘────────] 01:24 / 04:00
    const progressBar = formatProgressBar(songElapsed, duration, 9);
    let rawArtist = rpcConfig.details && rpcConfig.details.trim() ? rpcConfig.details.trim() : '';
    let displayDetails = progressBar;
    if (rawArtist) {
      if (rawArtist.length <= 16) {
        displayDetails = `${rawArtist} • ${progressBar}`;
      } else {
        displayDetails = progressBar;
      }
    }
    rpc.setDetails(displayDetails.substring(0, 128));

    // 3. DÒNG 2 (State): Hiển thị Lời bài hát Karaoke thời gian thực 🎤
    let displayState = '';
    const activeLine = getCurrentLyricLine(songElapsed);
    if (rpcConfig.realtimeLyrics !== false && activeLine && activeLine.text) {
      displayState = `🎤 ${activeLine.text}`;
    } else {
      displayState = rpcConfig.state && rpcConfig.state.trim() ? rpcConfig.state.trim() : (rawArtist || 'YouTube Music');
    }
    if (displayState) {
      rpc.setState(displayState.substring(0, 128));
    }

    // 4. MỐC THỜI GIAN: BẢO VỆ 100% SỐ GIỜ TÍCH LŨY (553+ GIỜ)
    // Luôn giữ startTimestamp gốc (1794022288011 từ ngày 07/11/2026)
    // KHÔNG setEndTimestamp để Discord không bị biến thành countdown và không mất giờ tích lũy!
    if (rpcConfig.showTimestamp !== false) {
      const permanentStart = rpcConfig.startTimestamp || 1794022288011;
      rpc.setStartTimestamp(permanentStart);
    }

    // 5. Ảnh bìa & Tooltip
    if (rpcConfig.largeImage && rpcConfig.largeImage.trim()) {
      try {
        rpc.setAssetsLargeImage(rpcConfig.largeImage.trim());
        const tooltip = `${rpcConfig.name} - ${rawArtist || 'Music'}`.trim();
        rpc.setAssetsLargeText(tooltip.substring(0, 128));
      } catch (imgErr) {
        addLog(`[Cảnh báo Large Image]: ${imgErr.message}`);
      }
    }

    if (rpcConfig.smallImage && rpcConfig.smallImage.trim()) {
      try {
        rpc.setAssetsSmallImage(rpcConfig.smallImage.trim());
        if (rpcConfig.smallText && rpcConfig.smallText.trim()) {
          rpc.setAssetsSmallText(rpcConfig.smallText.trim().substring(0, 128));
        }
      } catch (smErr) {
        addLog(`[Cảnh báo Small Image]: ${smErr.message}`);
      }
    }

    if (rpcConfig.button1Label && rpcConfig.button1Url && rpcConfig.button1Label.trim() && rpcConfig.button1Url.trim()) {
      rpc.addButton(rpcConfig.button1Label.trim(), rpcConfig.button1Url.trim());
    }
    if (rpcConfig.button2Label && rpcConfig.button2Url && rpcConfig.button2Label.trim() && rpcConfig.button2Url.trim()) {
      rpc.addButton(rpcConfig.button2Label.trim(), rpcConfig.button2Url.trim());
    }

    client.user.setActivity(rpc);
  } catch (error) {
    botStatus.lastError = error.message;
    addLog(`[Lỗi Rich Presence]: ${error.message}`);
  }
}

// Bộ giám sát thời gian thực (Lựa chọn B): Cập nhật tiến trình & Lời bài hát mượt mà
let lastBroadcastKey = null;
let lastBroadcastTime = 0;

setInterval(() => {
  if (!currentClient || !currentClient.user || !botStatus.isLoggedIn) return;
  const now = Date.now();
  if (now - lastBroadcastTime < 4500) return; // Bảo vệ Discord rate limit

  const duration = rpcConfig.duration || 240;
  let songElapsed = Math.max(0, (now - playbackStartTime) / 1000);

  // Nếu bài hát phát hết thời lượng -> Loop lại lượt phát mới
  if (songElapsed >= duration) {
    if (rpcConfig.loopPlayback !== false) {
      playbackStartTime = now;
      songElapsed = 0;
    }
  }

  // Tạo khóa nhận diện để cập nhật tiến trình và lời bài hát
  const activeLine = getCurrentLyricLine(songElapsed);
  const curLyric = activeLine ? activeLine.text : '';
  const curBarIndex = Math.round((Math.min(1, songElapsed / (duration || 1))) * 9);
  const broadcastKey = `${curBarIndex}|${curLyric}`;

  if (broadcastKey !== lastBroadcastKey) {
    lastBroadcastKey = broadcastKey;
    lastBroadcastTime = now;
    applyRPC(currentClient);
  }
}, 3000).unref();

async function connectWithToken(token) {
  const cleanToken = (token || '').trim().replace(/^["']|["']$/g, '');
  if (!cleanToken) {
    throw new Error('Token rỗng');
  }

  if (currentClient) {
    addLog('[Discord] Đang dọn dẹp và ngắt kết nối phiên cũ...');
    safelyDestroyClient(currentClient);
    currentClient = null;
  }

  botStatus.isLoggedIn = false;
  botStatus.userTag = null;
  botStatus.tokenConfigured = true;
  botStatus.tokenLength = cleanToken.length;
  botStatus.tokenPrefix = cleanToken.substring(0, 10) + '...';
  botStatus.lastError = null;

  const client = new Client({
    checkUpdate: false,
    makeCache: Options.cacheWithLimits({
      ApplicationCommandManager: 0,
      BaseGuildEmojiManager: 0,
      GuildBanManager: 0,
      GuildInviteManager: 0,
      GuildMemberManager: 0,
      GuildEmojiManager: 0,
      GuildStickerManager: 0,
      GuildScheduledEventManager: 0,
      MessageManager: 0,
      PresenceManager: 0,
      ReactionManager: 0,
      ReactionUserManager: 0,
      StageInstanceManager: 0,
      ThreadMemberManager: 0,
      UserManager: 0,
      VoiceStateManager: 0
    })
  });
  currentClient = client;

  client.ws.connect = async function() {
    this.gateway = 'wss://gateway.discord.gg/';
    const shards = [0];
    this.totalShards = 1;
    this.debug('Đang kết nối WebSocket Gateway...');
    this.shardQueue = new Set(shards.map(id => new WebSocketShard(this, id)));
    return this.createShards();
  };

  client.on('debug', (msg) => {
    if (!msg.toLowerCase().includes('heartbeat')) addLog(`[Debug] ${msg}`);
  });

  client.on('error', (err) => {
    botStatus.lastError = err.message;
    addLog(`[Discord Client Error]: ${err.message}`);
  });

  client.on('ready', () => {
    botStatus.isLoggedIn = true;
    botStatus.userTag = client.user.tag;
    activeToken = cleanToken;
    saveWorkingToken(cleanToken);
    addLog(`[Discord] Đã kết nối thành công tới tài khoản: ${client.user.tag}`);
    applyRPC(client);
  });

  client.on('invalidated', () => {
    botStatus.isLoggedIn = false;
    addLog('[Discord] Phiên kết nối bị hủy (invalidated). Đang kết nối lại sau 5s...');
    setTimeout(() => {
      if (activeToken) {
        connectWithToken(activeToken).catch(err => {
          addLog(`[Tự động kết nối lại thất bại]: ${err.message}`);
        });
      }
    }, 5000);
  });

  try {
    addLog(`[Discord] Đang tiến hành kết nối WebSocket Gateway...`);
    await client.login(cleanToken);
    addLog('[Discord] Token hợp lệ, đang đồng bộ dữ liệu...');
    return client;
  } catch (loginErr) {
    botStatus.lastError = loginErr.message;
    if (currentClient === client) {
      safelyDestroyClient(client);
      currentClient = null;
    }
    throw loginErr;
  }
}

// Hàm nhận diện metadata bài hát từ Link kèm Thời lượng (Duration) và Lời đồng bộ (LRCLIB)
async function parseMusicUrl(inputUrl) {
  const url = (inputUrl || '').trim();
  if (!url) throw new Error('Vui lòng cung cấp link bài hát');

  let songName = '';
  let artist = '';
  let fullTitle = '';
  let largeImage = '';
  let previewImage = '';
  let button1Label = '';
  let button1Url = '';
  let detectedDuration = 0;

  // 1. YouTube hoặc YouTube Music
  const ytMatch = url.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/|music\.youtube\.com\/watch\?v=)([^"&?\/\s]{11})/i);
  if (ytMatch) {
    const videoId = ytMatch[1];
    const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`;
    const res = await fetch(oembedUrl);
    if (!res.ok) throw new Error('Không thể lấy thông tin video YouTube');
    const data = await res.json();

    fullTitle = data.title || '';
    artist = data.author_name || 'YouTube';
    songName = fullTitle;

    const dashMatch = fullTitle.match(/^([^-–—|:]+)[\s]*[-–—|:][\s]*(.+)$/);
    if (dashMatch) {
      artist = dashMatch[1].trim();
      songName = dashMatch[2].trim();
    }

    const cleanRe = /\s*[\(\[\{](?:Official\s*(?:Music\s*Video|Video|Audio|Lyric\s*Video|MV)?|4K|HD|Remaster(?:ed)?|Lyrics?|Visualizer|Vietsub|Audio)[\)\]\}]/gi;
    songName = songName.replace(cleanRe, '').trim();

    largeImage = `youtube:${videoId}`;
    previewImage = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    button1Label = 'Nghe trên YouTube';
    button1Url = `https://www.youtube.com/watch?v=${videoId}`;

    // Cố gắng trích xuất chính xác thời lượng video (seconds) từ mã nguồn trang YouTube
    try {
      const ytPage = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      });
      if (ytPage.ok) {
        const html = await ytPage.text();
        const secMatch = html.match(/"lengthSeconds":"(\d+)"/);
        if (secMatch) {
          detectedDuration = parseInt(secMatch[1], 10);
        }
      }
    } catch (e) {}
  }
  // 2. Spotify Track
  else if (url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/([a-zA-Z0-9]+)/i)) {
    const spotifyMatch = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/([a-zA-Z0-9]+)/i);
    const trackId = spotifyMatch[1];
    const oembedUrl = `https://open.spotify.com/oembed?url=https://open.spotify.com/track/${trackId}`;
    const res = await fetch(oembedUrl);
    if (!res.ok) throw new Error('Không thể lấy thông tin từ Spotify');
    const data = await res.json();

    fullTitle = data.title || 'Spotify Track';
    songName = fullTitle;
    artist = 'Spotify Artist';
    largeImage = `spotify:${trackId}`;
    previewImage = data.thumbnail_url || 'https://assets-global.website-files.com/6257adef93867e50d84d30e2/636e0a6a49cf127bf92de1e2_icon_clyde_blurple_RGB.png';
    button1Label = 'Nghe trên Spotify';
    button1Url = `https://open.spotify.com/track/${trackId}`;
  }
  // 3. SoundCloud
  else if (url.includes('soundcloud.com')) {
    const oembedUrl = `https://soundcloud.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const res = await fetch(oembedUrl);
    if (!res.ok) throw new Error('Không thể lấy thông tin từ SoundCloud');
    const data = await res.json();

    fullTitle = data.title || 'SoundCloud Track';
    songName = fullTitle;
    artist = data.author_name || 'SoundCloud';
    largeImage = data.thumbnail_url || '';
    previewImage = data.thumbnail_url || '';
    button1Label = 'Nghe trên SoundCloud';
    button1Url = url;
  } else {
    throw new Error('Định dạng link không được hỗ trợ (Hãy dán link YouTube, YouTube Music hoặc Spotify)');
  }

  // Tự động tìm kiếm Lời bài hát đồng bộ từ LRCLIB
  let syncedLyrics = '';
  try {
    const lyricsData = await fetchSyncedLyrics(songName, artist);
    if (lyricsData && lyricsData.syncedLyrics) {
      syncedLyrics = lyricsData.syncedLyrics;
      if (!detectedDuration && lyricsData.duration) {
        detectedDuration = lyricsData.duration;
      }
    }
  } catch (lErr) {}

  return {
    type: 'LISTENING',
    name: songName || fullTitle,
    details: artist,
    state: 'YouTube Music',
    largeImage,
    previewImage,
    largeText: fullTitle,
    button1Label,
    button1Url,
    button2Label: '',
    button2Url: '',
    showTimestamp: true,
    startTimestamp: Date.now(),
    duration: detectedDuration || 240,
    syncedLyrics,
    realtimeLyrics: !!syncedLyrics,
    loopPlayback: true
  };
}

// API tự động nhận diện bài hát từ Link
app.post('/api/parse-music', async (req, res) => {
  try {
    const url = req.body.url;
    const info = await parseMusicUrl(url);

    if (req.body.autoApply) {
      saveRpcConfig(info);
      addLog(`[Auto-Music] Đã tự động nhận diện bài hát: "${info.name}" (${info.details}) - Thời lượng: ${info.duration}s, Lời: ${parsedLyrics.length} dòng`);
      if (currentClient && currentClient.user) {
        applyRPC(currentClient);
      }
    }

    return res.json({ success: true, data: info });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

app.get('/api/update-token', async (req, res) => {
  if (req.query.token && req.query.key) {
    if (req.query.key !== SYNC_KEY) {
      return res.status(401).send('Sai mã bảo mật (SYNC_KEY)');
    }
    try {
      await connectWithToken(req.query.token);
      return res.redirect('/?token_updated=true');
    } catch (e) {
      return res.status(500).send(`Lỗi kết nối: ${e.message}`);
    }
  }
  res.redirect('/');
});

app.post('/api/update-token', async (req, res) => {
  const providedKey = req.headers['x-sync-key'] || (req.body && req.body.key) || req.query.key;
  if (!providedKey || providedKey !== SYNC_KEY) {
    return res.status(401).json({ success: false, error: 'Sai Secret Key (Mã bảo mật)' });
  }

  const newToken = (req.body && req.body.token) ? req.body.token : req.query.token;
  if (!newToken || newToken.trim().length < 20) {
    return res.status(400).json({ success: false, error: 'Token không hợp lệ hoặc quá ngắn' });
  }

  addLog('[Tự động] Nhận được Token mới. Đang làm mới kết nối...');
  try {
    await connectWithToken(newToken);
    return res.json({
      success: true,
      message: 'Đã cập nhật Token và duy trì Rich Presence thành công!',
      userTag: botStatus.userTag
    });
  } catch (err) {
    botStatus.lastError = err.message;
    return res.status(500).json({
      success: false,
      error: `Không thể kết nối với token mới: ${err.message}`
    });
  }
});

// API điều chỉnh thanh tiến trình Timeline (Seek) - Bảo toàn số giờ tích lũy gốc
app.post('/api/lyrics/seek', (req, res) => {
  const seekTime = parseFloat(req.body.seekTime);
  if (isNaN(seekTime) || seekTime < 0) {
    return res.status(400).json({ success: false, error: 'Thời gian seek không hợp lệ' });
  }

  playbackStartTime = Date.now() - Math.round(seekTime * 1000);
  if (currentClient && currentClient.user) {
    applyRPC(currentClient);
  }
  return res.json({ success: true, seekTime, playbackStartTime });
});

// API tìm kiếm lời bài hát tự động theo tên bài & ca sĩ
app.post('/api/lyrics/search', async (req, res) => {
  try {
    const track = req.body.track || rpcConfig.name;
    const artist = req.body.artist || rpcConfig.details;
    const data = await fetchSyncedLyrics(track, artist);
    if (!data || !data.syncedLyrics) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy lời bài hát đồng bộ trên LRCLIB' });
    }
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// API cập nhật lời bài hát và thời lượng trực tiếp
app.post('/api/lyrics/update', (req, res) => {
  const { syncedLyrics, duration, realtimeLyrics, loopPlayback } = req.body;
  const updates = {};
  if (syncedLyrics !== undefined) updates.syncedLyrics = syncedLyrics;
  if (duration !== undefined) updates.duration = parseInt(duration, 10) || 0;
  if (realtimeLyrics !== undefined) updates.realtimeLyrics = realtimeLyrics === true || realtimeLyrics === 'true';
  if (loopPlayback !== undefined) updates.loopPlayback = loopPlayback === true || loopPlayback === 'true';

  saveRpcConfig(updates);
  if (currentClient && currentClient.user) {
    applyRPC(currentClient);
  }
  return res.json({ success: true, message: 'Đã cập nhật Lời & Thời lượng thành công!', linesCount: parsedLyrics.length });
});

// API lấy trạng thái tiến trình và lời bài hát thời gian thực (Live Timeline & Lyrics)
app.get('/api/lyrics/live', (req, res) => {
  const now = Date.now();
  const start = rpcConfig.startTimestamp || now;
  const duration = rpcConfig.duration || 0;
  let elapsed = Math.max(0, (now - start) / 1000);
  if (duration > 0 && elapsed >= duration) {
    elapsed = elapsed % duration;
  }
  const currentLine = getCurrentLyricLine();
  res.json({
    name: rpcConfig.name,
    details: rpcConfig.details,
    duration,
    elapsed,
    startTimestamp: rpcConfig.startTimestamp,
    realtimeLyrics: rpcConfig.realtimeLyrics !== false,
    loopPlayback: rpcConfig.loopPlayback !== false,
    currentLine,
    parsedLyrics
  });
});

app.post('/api/update-config', (req, res) => {
  const providedKey = req.headers['x-sync-key'] || req.body.key || req.query.key;
  if (!providedKey || providedKey !== SYNC_KEY) {
    return res.status(401).json({ success: false, error: 'Sai Secret Key (SYNC_KEY)' });
  }

  const updates = {
    applicationId: req.body.applicationId || rpcConfig.applicationId,
    type: req.body.type || rpcConfig.type,
    name: req.body.name || rpcConfig.name,
    details: req.body.details !== undefined ? req.body.details : rpcConfig.details,
    state: req.body.state !== undefined ? req.body.state : rpcConfig.state,
    showTimestamp: req.body.showTimestamp === 'true' || req.body.showTimestamp === true,
    largeImage: req.body.largeImage !== undefined ? req.body.largeImage : rpcConfig.largeImage,
    largeText: req.body.largeText !== undefined ? req.body.largeText : rpcConfig.largeText,
    smallImage: req.body.smallImage !== undefined ? req.body.smallImage : rpcConfig.smallImage,
    smallText: req.body.smallText !== undefined ? req.body.smallText : rpcConfig.smallText,
    button1Label: req.body.button1Label !== undefined ? req.body.button1Label : rpcConfig.button1Label,
    button1Url: req.body.button1Url !== undefined ? req.body.button1Url : rpcConfig.button1Url,
    button2Label: req.body.button2Label !== undefined ? req.body.button2Label : rpcConfig.button2Label,
    button2Url: req.body.button2Url !== undefined ? req.body.button2Url : rpcConfig.button2Url,
    duration: req.body.duration !== undefined ? (parseInt(req.body.duration, 10) || 0) : rpcConfig.duration,
    syncedLyrics: req.body.syncedLyrics !== undefined ? req.body.syncedLyrics : rpcConfig.syncedLyrics,
    realtimeLyrics: req.body.realtimeLyrics !== undefined ? (req.body.realtimeLyrics === 'true' || req.body.realtimeLyrics === true) : rpcConfig.realtimeLyrics,
    loopPlayback: req.body.loopPlayback !== undefined ? (req.body.loopPlayback === 'true' || req.body.loopPlayback === true) : rpcConfig.loopPlayback
  };

  saveRpcConfig(updates);
  addLog(`[Cấu hình] Đã cập nhật Widget: "${updates.name}"`);

  if (currentClient && currentClient.user) {
    applyRPC(currentClient);
    return res.json({ success: true, message: 'Đã cập nhật Widget lên Discord ngay lập tức!' });
  } else {
    return res.json({ success: true, message: 'Đã lưu cấu hình (Đang chờ tài khoản kết nối).' });
  }
});

app.get('/status', (req, res) => {
  res.json({ botStatus, rpcConfig });
});

// Giao diện Web Control Panel
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="vi">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Discord Widget Control Panel & Presets</title>
      <style>
        :root {
          --bg-dark: #1e1f22;
          --card-bg: #2b2d31;
          --input-bg: #1e1f22;
          --border: #3f4147;
          --text-main: #f2f3f5;
          --text-muted: #949ba4;
          --accent: #5865f2;
          --accent-hover: #4752c4;
          --green: #23a55a;
          --green-hover: #1f8b4d;
          --yellow: #f0b232;
        }
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
          background: var(--bg-dark);
          color: var(--text-main);
          padding: 20px 10px;
          margin: 0;
        }
        .container { max-width: 900px; margin: auto; }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 20px;
          border-bottom: 1px solid var(--border);
          padding-bottom: 15px;
        }
        .title { font-size: 22px; font-weight: bold; color: var(--text-main); }
        .badge {
          display: inline-block;
          padding: 6px 12px;
          border-radius: 20px;
          font-size: 13px;
          font-weight: bold;
        }
        .badge-live { background: var(--green); color: #fff; }
        .badge-wait { background: var(--yellow); color: #000; }
        .card {
          background: var(--card-bg);
          border-radius: 12px;
          padding: 24px;
          margin-bottom: 24px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.25);
        }
        .card-magic {
          border: 2px solid var(--green);
          background: #23272d;
        }
        .grid-2 {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px;
        }
        @media (max-width: 768px) {
          .grid-2 { grid-template-columns: 1fr; }
        }
        label {
          display: block;
          font-size: 13px;
          font-weight: bold;
          color: var(--text-muted);
          text-transform: uppercase;
          margin-bottom: 6px;
        }
        input, select {
          width: 100%;
          box-sizing: border-box;
          background: var(--input-bg);
          border: 1px solid var(--border);
          border-radius: 6px;
          padding: 10px 12px;
          color: var(--text-main);
          font-size: 14px;
          margin-bottom: 14px;
          outline: none;
        }
        input:focus, select:focus { border-color: var(--accent); }
        .btn-submit {
          background: var(--accent);
          color: #fff;
          border: none;
          padding: 14px 28px;
          font-size: 15px;
          font-weight: bold;
          border-radius: 8px;
          cursor: pointer;
          width: 100%;
          transition: background 0.2s;
        }
        .btn-submit:hover { background: var(--accent-hover); }
        .btn-magic {
          background: var(--green);
          color: #fff;
          border: none;
          padding: 12px 24px;
          font-size: 14px;
          font-weight: bold;
          border-radius: 6px;
          cursor: pointer;
          white-space: nowrap;
          transition: background 0.2s;
        }
        .btn-magic:hover { background: var(--green-hover); }
        .btn-row {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 16px;
        }
        .btn-sm {
          padding: 8px 16px;
          font-size: 13px;
          font-weight: bold;
          border-radius: 6px;
          cursor: pointer;
          border: none;
          color: #fff;
          transition: opacity 0.2s;
        }
        .btn-sm:hover { opacity: 0.85; }
        .btn-save-preset { background: var(--green); }
        .btn-del-preset { background: #f23f43; }
        .btn-export { background: #4e5058; }
        .preview-box {
          background: #111214;
          border-radius: 10px;
          padding: 16px;
          display: flex;
          gap: 16px;
          align-items: center;
          margin-bottom: 10px;
          border: 1px solid #3f4147;
        }
        .preview-img {
          width: 75px;
          height: 75px;
          border-radius: 8px;
          object-fit: cover;
          background: #2b2d31;
        }
        .preview-info { flex: 1; }
        .preview-type { font-size: 11px; font-weight: bold; color: #949ba4; text-transform: uppercase; }
        .preview-name { font-size: 15px; font-weight: bold; color: #fff; }
        .preview-details { font-size: 13px; color: #dbdee1; }
        .preview-state { font-size: 13px; color: #949ba4; }
        .preview-btn {
          display: inline-block;
          background: #4e5058;
          color: #fff;
          padding: 6px 14px;
          border-radius: 4px;
          font-size: 13px;
          font-weight: 500;
          margin-top: 8px;
        }
        pre {
          background: #111214;
          padding: 12px;
          border-radius: 6px;
          color: #dbdee1;
          font-size: 12px;
          max-height: 180px;
          overflow-y: auto;
        }
        .toast {
          position: fixed;
          top: 20px;
          right: 20px;
          background: var(--green);
          color: #fff;
          padding: 14px 24px;
          border-radius: 8px;
          font-weight: bold;
          display: none;
          z-index: 999;
          box-shadow: 0 4px 16px rgba(0,0,0,0.5);
        }

        /* STYLES FOR REAL-TIME PLAYER & KARAOKE LYRICS */
        .card-player {
          border: 1px solid #5865f2;
          background: linear-gradient(145deg, #23252b 0%, #1e1f23 100%);
          box-shadow: 0 8px 30px rgba(0, 0, 0, 0.4);
          position: relative;
          overflow: hidden;
        }
        .card-player::before {
          content: '';
          position: absolute;
          top: 0; left: 0; right: 0;
          height: 3px;
          background: linear-gradient(90deg, #5865f2, #eb459e, #23a55a);
        }
        .player-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 12px;
          margin-bottom: 18px;
          border-bottom: 1px solid rgba(255,255,255,0.08);
          padding-bottom: 14px;
        }
        .sync-toggles {
          display: flex;
          gap: 16px;
          align-items: center;
          flex-wrap: wrap;
        }
        .toggle-label {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          font-size: 13px;
          font-weight: 600;
          color: #dbdee1;
          cursor: pointer;
          background: rgba(255,255,255,0.06);
          padding: 6px 12px;
          border-radius: 20px;
          border: 1px solid rgba(255,255,255,0.1);
          transition: all 0.2s ease;
        }
        .toggle-label:hover {
          background: rgba(88, 101, 242, 0.2);
          border-color: #5865f2;
        }
        .timeline-wrapper {
          background: rgba(0,0,0,0.25);
          padding: 16px;
          border-radius: 10px;
          margin-bottom: 14px;
          border: 1px solid rgba(255,255,255,0.05);
        }
        .timeline-labels {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 8px;
        }
        .time-text {
          font-family: 'SF Mono', Consolas, monospace;
          font-size: 14px;
          font-weight: bold;
          color: #00ffff;
          min-width: 45px;
        }
        .player-song-title {
          font-size: 14px;
          font-weight: bold;
          color: #f2f3f5;
          text-align: center;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          padding: 0 10px;
          flex: 1;
        }
        .timeline-slider {
          -webkit-appearance: none;
          width: 100%;
          height: 8px;
          border-radius: 5px;
          background: #3f4147;
          outline: none;
          cursor: pointer;
          transition: background 0.2s;
        }
        .timeline-slider::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: #5865f2;
          cursor: pointer;
          box-shadow: 0 0 10px rgba(88, 101, 242, 0.8);
          transition: transform 0.1s;
        }
        .timeline-slider::-webkit-slider-thumb:hover {
          transform: scale(1.25);
          background: #eb459e;
        }
        .player-controls {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 18px;
        }
        .btn-ctrl {
          background: rgba(255,255,255,0.08);
          color: #f2f3f5;
          border: 1px solid rgba(255,255,255,0.12);
          padding: 8px 16px;
          border-radius: 6px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.2s;
        }
        .btn-ctrl:hover {
          background: #5865f2;
          color: #fff;
          border-color: #5865f2;
          box-shadow: 0 0 10px rgba(88, 101, 242, 0.5);
        }
        .btn-replay {
          background: rgba(35, 165, 90, 0.2);
          border-color: #23a55a;
          color: #23a55a;
        }
        .btn-replay:hover {
          background: #23a55a;
          color: #fff;
        }

        /* KARAOKE LYRICS BOX */
        .lyrics-wrapper {
          background: #141517;
          border-radius: 12px;
          border: 1px solid #35373c;
          padding: 16px;
          margin-bottom: 14px;
        }
        .lyrics-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 12px;
          font-weight: bold;
          color: #949ba4;
          margin-bottom: 12px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        .lyrics-box {
          height: 260px;
          overflow-y: auto;
          scroll-behavior: smooth;
          padding: 10px 14px;
          border-radius: 8px;
          background: rgba(0,0,0,0.3);
          border: 1px solid rgba(255,255,255,0.04);
        }
        .lyrics-box::-webkit-scrollbar {
          width: 6px;
        }
        .lyrics-box::-webkit-scrollbar-thumb {
          background: #3f4147;
          border-radius: 3px;
        }
        .lyric-line {
          padding: 8px 12px;
          border-radius: 8px;
          margin-bottom: 6px;
          font-size: 14px;
          color: #80848e;
          cursor: pointer;
          transition: all 0.25s ease;
          display: flex;
          gap: 12px;
          align-items: center;
        }
        .lyric-line:hover {
          background: rgba(255,255,255,0.05);
          color: #dbdee1;
        }
        .lyric-line.active {
          color: #ffffff;
          font-size: 16px;
          font-weight: bold;
          background: linear-gradient(90deg, rgba(88,101,242,0.3) 0%, rgba(235,69,158,0.2) 100%);
          border-left: 4px solid #00ffff;
          padding-left: 14px;
          box-shadow: 0 0 16px rgba(0, 255, 255, 0.2);
          transform: scale(1.01);
        }
        .lyric-timestamp {
          font-family: 'SF Mono', Consolas, monospace;
          font-size: 12px;
          opacity: 0.6;
          min-width: 44px;
        }
        .lyric-line.active .lyric-timestamp {
          color: #00ffff;
          opacity: 1;
        }
        .lyric-text {
          flex: 1;
        }
        .badge-mini {
          font-size: 11px;
          padding: 2px 8px;
          background: rgba(255,255,255,0.1);
          border-radius: 10px;
          color: #dbdee1;
        }
        .lrc-editor-box {
          background: #1e1f22;
          padding: 14px;
          border-radius: 8px;
          border: 1px solid #3f4147;
          margin-top: 10px;
        }
        .pv-timeline-container {
          margin-top: 8px;
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .pv-time {
          font-size: 11px;
          color: #949ba4;
          font-family: monospace;
        }
        .pv-progress-bar {
          flex: 1;
          height: 4px;
          background: #3f4147;
          border-radius: 2px;
          overflow: hidden;
        }
        .pv-progress-fill {
          height: 100%;
          width: 0%;
          background: #5865f2;
          transition: width 0.2s linear;
        }
      </style>
    </head>
    <body>
      <div id="toast" class="toast">Đã cập nhật thành công!</div>
      <div class="container">
        
        <div class="header">
          <div class="title">
            🎮 Bảng Điều Khiển Discord Widget
          </div>
          <div>
            ${botStatus.isLoggedIn 
              ? '<span class="badge badge-live">● Đang phát: ' + botStatus.userTag + '</span>' 
              : '<span class="badge badge-wait">⏳ Đang chờ Token...</span>'}
          </div>
        </div>

        <!-- Khung xem trước trực quan -->
        <div class="card">
          <label>Mô phỏng hiển thị trên Discord (Live Preview):</label>
          <div class="preview-box">
            <img id="pvImage" class="preview-img" src="${rpcConfig.largeImage || ''}" onerror="this.src='https://assets-global.website-files.com/6257adef93867e50d84d30e2/636e0a6a49cf127bf92de1e2_icon_clyde_blurple_RGB.png'" />
            <div class="preview-info">
              <div id="pvType" class="preview-type">Đang nghe</div>
              <div id="pvName" class="preview-name">${rpcConfig.name}</div>
              <div id="pvDetails" class="preview-details">${rpcConfig.details || ''}</div>
              <div id="pvState" class="preview-state">${rpcConfig.state || ''}</div>
              <div id="pvTimeline" class="pv-timeline-container">
                <span id="pvTimeElapsed" class="pv-time">0:00</span>
                <div class="pv-progress-bar"><div id="pvProgressFill" class="pv-progress-fill"></div></div>
                <span id="pvTimeTotal" class="pv-time">0:00</span>
              </div>
              <div id="pvBtn1" class="preview-btn" style="${rpcConfig.button1Label ? '' : 'display:none;'}">${rpcConfig.button1Label || 'Nút bấm'}</div>
            </div>
          </div>
        </div>

        <!-- BẢNG ĐIỀU KHIỂN TIẾN TRÌNH & LỜI BÀI HÁT THỜI GIAN THỰC -->
        <div class="card card-player">
          <div class="player-header">
            <div style="display: flex; align-items: center; gap: 10px;">
              <span style="font-size: 24px;">🎧</span>
              <div>
                <h3 style="margin: 0; color: #5865f2;">Tiến Trình & Lời Bài Hát Thời Gian Thực (Timeline & Lyrics)</h3>
                <div style="font-size: 12px; color: var(--text-muted);">Tự động phát lời bài hát karaoke & tạo thanh thời gian chạy trực tiếp trên Discord</div>
              </div>
            </div>
            <div class="sync-toggles">
              <label class="toggle-label" title="Tự động phát câu hát hiện tại lên dòng trạng thái Discord">
                <input type="checkbox" id="chkRealtimeLyrics" ${rpcConfig.realtimeLyrics !== false ? 'checked' : ''} />
                🎤 Đồng bộ Lời lên Discord
              </label>
              <label class="toggle-label" title="Tự động lặp lại bài hát khi phát hết">
                <input type="checkbox" id="chkLoopPlayback" ${rpcConfig.loopPlayback !== false ? 'checked' : ''} />
                🔁 Lặp lại 24/7
              </label>
            </div>
          </div>

          <div class="player-body">
            <!-- Thanh tiến trình Timeline -->
            <div class="timeline-wrapper">
              <div class="timeline-labels">
                <span id="playerCurrentTime" class="time-text">00:00</span>
                <span id="playerSongInfo" class="player-song-title">${rpcConfig.name}</span>
                <span id="playerTotalTime" class="time-text">00:00</span>
              </div>
              <input type="range" id="timelineScrubber" min="0" max="${rpcConfig.duration || 370}" value="0" step="1" class="timeline-slider" />
            </div>

            <!-- Các nút điều khiển tua & tìm kiếm -->
            <div class="player-controls">
              <button type="button" class="btn-ctrl" id="btnRewind10" title="Tua lùi 10 giây">⏪ -10s</button>
              <button type="button" class="btn-ctrl btn-replay" id="btnRestartSong" title="Phát lại bài hát từ đầu">🔄 Về 0:00</button>
              <button type="button" class="btn-ctrl" id="btnForward10" title="Tua tiến 10 giây">⏩ +10s</button>
              <button type="button" class="btn-ctrl" id="btnFetchLyrics" title="Tự động tìm kiếm lời bài hát trên LRCLIB">🔍 Tự Tìm Lời LRCLIB</button>
              <button type="button" class="btn-ctrl" id="btnToggleLrcEditor" title="Mở khung chỉnh sửa hoặc dán file lời bài hát">✏️ Sửa / Dán Lời (LRC)</button>
            </div>

            <!-- Hộp Karaoke Lời bài hát thời gian thực -->
            <div class="lyrics-wrapper">
              <div class="lyrics-header">
                <span>🎤 LỜI BÀI HÁT ĐỒNG BỘ (Bấm vào câu hát bất kỳ để nhảy tới đoạn đó):</span>
                <span id="lyricsCountBadge" class="badge-mini">Đang nạp...</span>
              </div>
              <div id="lyricsBox" class="lyrics-box">
                <!-- Nội dung lời sẽ được render ở đây -->
              </div>
            </div>

            <!-- Khung chỉnh sửa Lời bài hát (Collapsible) -->
            <div id="lrcEditorContainer" class="lrc-editor-box" style="display: none;">
              <label style="font-weight: bold; margin-bottom: 6px; display: block;">Nội dung Lời bài hát (.lrc hoặc dán lời có timestamp):</label>
              <textarea id="taSyncedLyrics" rows="6" placeholder="[00:15.20] Câu hát đầu tiên...&#10;[00:20.50] Câu hát thứ hai..." style="width: 100%; font-family: monospace; font-size: 13px;"></textarea>
              <div style="display: flex; gap: 10px; align-items: center; margin-top: 8px; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 6px;">
                  <label style="margin: 0; font-size: 13px;">Thời lượng (giây):</label>
                  <input type="number" id="inpPlayerDuration" value="${rpcConfig.duration || 370}" style="width: 90px; margin: 0; padding: 6px;" />
                </div>
                <button type="button" id="btnSaveLyricsDirect" class="btn-sm btn-save-preset">💾 Lưu Lời & Đồng Bộ</button>
                <button type="button" id="btnClearLyrics" class="btn-sm btn-del-preset">🗑️ Xóa Lời</button>
              </div>
            </div>
          </div>
        </div>

        <!-- TÍNH NĂNG MỚI: DÁN LINK TỰ ĐỘNG NHẬN DIỆN BÀI HÁT -->
        <div class="card card-magic">
          <h3 style="margin-top: 0; color: #23a55a; display: flex; align-items: center; gap: 8px;">
            ✨ Tự Động Nhận Diện Bài Hát Bằng Link (1-Click)
          </h3>
          <p style="color: var(--text-muted); font-size: 13px; margin-bottom: 14px;">
            Chỉ cần dán link <b>YouTube</b>, <b>YouTube Music</b> hoặc <b>Spotify</b> vào ô dưới đây. Hệ thống sẽ <b>tự động trích xuất tên bài hát, ca sĩ, ảnh bìa và tạo nút nghe nhạc lên Discord chỉ trong 1 giây!</b>
          </p>

          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            <input type="text" id="musicUrlInput" placeholder="Dán link bài hát vào đây (VD: https://www.youtube.com/watch?v=... hoặc Spotify...)" style="flex: 1; margin-bottom: 0;" />
            <button type="button" id="btnParseMusic" class="btn-magic">⚡ Nhận Diện & Đổi Bài Ngay</button>
          </div>
          <div style="margin-top: 8px;">
            <label style="text-transform: none; font-size: 12px; cursor: pointer;">
              <input type="checkbox" id="chkAutoApply" checked style="width: auto; margin-right: 6px; vertical-align: middle;" />
              Tự động áp dụng lên Discord ngay sau khi nhận diện
            </label>
          </div>
        </div>

        <!-- KHU VỰC QUẢN LÝ PRESET VĨNH VIỄN -->
        <div class="card" style="border: 1px solid #5865f2;">
          <h3 style="margin-top: 0; color: #5865f2;">📁 Bộ Quản Lý Preset (Lưu trữ vĩnh viễn không sợ mất)</h3>
          <p style="color: var(--text-muted); font-size: 13px;">
            Mọi bài hát bạn lưu thành Preset sẽ được giữ lại vĩnh viễn trên trình duyệt của bạn và tự động tải lại mỗi khi mở trang.
          </p>

          <label>Chọn Preset để nạp nhanh:</label>
          <div class="btn-row">
            <select id="presetSelect" style="flex: 1; margin-bottom: 0;">
              <!-- Sẽ được nạp tự động từ localStorage -->
            </select>
            <button type="button" id="btnLoadPreset" class="btn-sm" style="background: var(--accent);">⚡ Nạp Preset Này</button>
            <button type="button" id="btnDeletePreset" class="btn-sm btn-del-preset">🗑️ Xóa</button>
          </div>

          <div class="btn-row" style="margin-top: 15px;">
            <input type="text" id="newPresetName" placeholder="Đặt tên Preset mới (VD: Bài hát yêu thích, Chill, HSR...)" style="flex: 1; margin-bottom: 0;" />
            <button type="button" id="btnSavePreset" class="btn-sm btn-save-preset">💾 Lưu Cấu Hình Này Thành Preset Mới</button>
          </div>

          <div class="btn-row" style="margin-top: 15px; margin-bottom: 0;">
            <button type="button" id="btnExportPresets" class="btn-sm btn-export">📥 Xuất file Preset (.json)</button>
            <label class="btn-sm btn-export" style="cursor: pointer; margin-bottom: 0; display: inline-flex; align-items: center;">
              📤 Nhập file Preset (.json)
              <input type="file" id="fileImportPresets" accept=".json" style="display: none;" />
            </label>
          </div>
        </div>

        <!-- Form chỉnh sửa thông số Widget -->
        <div class="card">
          <h3 style="margin-top: 0; color: #5865f2;">⚡ Tùy chỉnh chi tiết thông tin bài hát</h3>

          <form id="configForm">
            <input type="hidden" name="key" value="${SYNC_KEY}" />

            <div class="grid-2">
              <div>
                <label>Tên Bài Hát (Name):</label>
                <input type="text" id="inpName" name="name" value="${rpcConfig.name}" required />
              </div>
              <div>
                <label>Loại Hoạt Động (Activity Type):</label>
                <select id="inpType" name="type">
                  <option value="LISTENING" ${rpcConfig.type === 'LISTENING' ? 'selected' : ''}>LISTENING (Đang nghe)</option>
                  <option value="PLAYING" ${rpcConfig.type === 'PLAYING' ? 'selected' : ''}>PLAYING (Đang chơi)</option>
                  <option value="WATCHING" ${rpcConfig.type === 'WATCHING' ? 'selected' : ''}>WATCHING (Đang xem)</option>
                  <option value="COMPETING" ${rpcConfig.type === 'COMPETING' ? 'selected' : ''}>COMPETING (Đang thi đấu)</option>
                  <option value="STREAMING" ${rpcConfig.type === 'STREAMING' ? 'selected' : ''}>STREAMING (Trực tiếp)</option>
                </select>
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Ca sĩ / Nghệ sĩ (Details):</label>
                <input type="text" id="inpDetails" name="details" placeholder="VD: Rick Astley / Lost Lullaby" value="${rpcConfig.details || ''}" />
              </div>
              <div>
                <label>Nền tảng / Album (State):</label>
                <input type="text" id="inpState" name="state" placeholder="VD: YouTube Music / Spotify" value="${rpcConfig.state || ''}" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Ảnh bìa (Large Image Key / URL):</label>
                <input type="text" id="inpImage" name="largeImage" placeholder="youtube:ID hoặc link ảnh..." value="${rpcConfig.largeImage || ''}" />
              </div>
              <div>
                <label>Chú thích ảnh bìa (Tooltip):</label>
                <input type="text" id="inpImageText" name="largeText" placeholder="VD: Tên bài hát" value="${rpcConfig.largeText || ''}" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Nút bấm 1 - Tên nút (Label):</label>
                <input type="text" id="inpBtn1" name="button1Label" placeholder="VD: Nghe trên YouTube" value="${rpcConfig.button1Label || ''}" />
              </div>
              <div>
                <label>Nút bấm 1 - Link nghe (URL):</label>
                <input type="text" id="inpBtn1Url" name="button1Url" placeholder="https://youtube.com/..." value="${rpcConfig.button1Url || ''}" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Nút bấm 2 - Tên nút (Tùy chọn):</label>
                <input type="text" id="inpBtn2" name="button2Label" placeholder="VD: YouTube" value="${rpcConfig.button2Label || ''}" />
              </div>
              <div>
                <label>Nút bấm 2 - Link nghe (Tùy chọn):</label>
                <input type="text" id="inpBtn2Url" name="button2Url" placeholder="https://..." value="${rpcConfig.button2Url || ''}" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Thời lượng bài hát (giây - tạo Timeline bar):</label>
                <input type="number" id="inpDuration" name="duration" placeholder="VD: 215" value="${rpcConfig.duration || 370}" />
              </div>
              <div>
                <label>Tùy chọn Đồng bộ thời gian thực:</label>
                <div style="margin-top: 8px; display: flex; gap: 15px;">
                  <label style="cursor: pointer; font-size: 13px;">
                    <input type="checkbox" id="inpRealtimeLyrics" name="realtimeLyrics" value="true" ${rpcConfig.realtimeLyrics !== false ? 'checked' : ''} style="width: auto; vertical-align: middle;" />
                    Phát lời lên trạng thái Discord
                  </label>
                  <label style="cursor: pointer; font-size: 13px;">
                    <input type="checkbox" id="inpLoopPlayback" name="loopPlayback" value="true" ${rpcConfig.loopPlayback !== false ? 'checked' : ''} style="width: auto; vertical-align: middle;" />
                    Lặp lại 24/7
                  </label>
                </div>
              </div>
            </div>
            <input type="hidden" id="inpSyncedLyrics" name="syncedLyrics" value="${(rpcConfig.syncedLyrics || '').replace(/"/g, '&quot;')}" />

            <button type="submit" class="btn-submit">🚀 Áp Dụng Lên Discord Ngay Lập Tức</button>
          </form>
        </div>

        <!-- Form cập nhật Token dự phòng -->
        <div class="card">
          <h3 style="margin-top: 0; color: #23a55a;">🔑 Cập nhật Discord Token (Khi cần đổi tài khoản)</h3>
          <form id="tokenForm">
            <input type="hidden" name="key" value="${SYNC_KEY}" />
            <label>Discord Token mới:</label>
            <input type="password" name="token" placeholder="Chỉ dán vào khi muốn đổi token mới..." required />
            <button type="submit" class="btn-submit" style="background: var(--green);">🔄 Cập Nhật Token</button>
          </form>
        </div>

        <!-- Nhật ký -->
        <div class="card">
          <label>📋 Nhật ký máy chủ (Logs):</label>
          <pre>${botStatus.debugMessages.join('\n') || 'Chưa có nhật ký'}</pre>
        </div>

      </div>

      <script>
        const defaultPresetLamia = {
          name: 'Lamia_X_3.14',
          type: 'PLAYING',
          details: '',
          state: 'Vanguard Sound Studio',
          largeImage: 'https://media.discordapp.net/attachments/1504440289606111353/1566607690615099573/b095a8c70de8503d649c594d7eaad1f5.png?ex=6ae9289b&is=6ae7d71b&hm=10c9e6964c551a16febd71cf8f5508c7b4ca33e9468dda3dd87e93aa53284221&=&format=webp&quality=lossless',
          largeText: 'Lamia - Lost Lullaby',
          button1Label: 'Play ?',
          button1Url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1',
          button2Label: '',
          button2Url: ''
        };

        function getStoredPresets() {
          try {
            const raw = localStorage.getItem('discord_widget_presets');
            if (raw) return JSON.parse(raw);
          } catch (e) {}
          return { 'Lamia (Mặc định)': defaultPresetLamia };
        }

        function saveStoredPresets(presets) {
          localStorage.setItem('discord_widget_presets', JSON.stringify(presets));
          renderPresetOptions();
        }

        function renderPresetOptions() {
          const presets = getStoredPresets();
          const select = document.getElementById('presetSelect');
          select.innerHTML = '';
          for (let name in presets) {
            const opt = document.createElement('option');
            opt.value = name;
            opt.innerText = name;
            select.appendChild(opt);
          }
          const active = localStorage.getItem('discord_widget_active_preset');
          if (active && presets[active]) select.value = active;
        }

        function resolvePreviewImage(imgVal, rawPreviewUrl) {
          if (rawPreviewUrl) return rawPreviewUrl;
          if (imgVal && imgVal.startsWith('youtube:')) {
            const id = imgVal.replace('youtube:', '');
            return 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
          }
          return imgVal || '';
        }

        function fillFormWithPreset(data, previewUrl) {
          document.getElementById('inpName').value = data.name || '';
          document.getElementById('inpType').value = data.type || 'LISTENING';
          document.getElementById('inpDetails').value = data.details || '';
          document.getElementById('inpState').value = data.state || '';
          document.getElementById('inpImage').value = data.largeImage || '';
          document.getElementById('inpImageText').value = data.largeText || '';
          document.getElementById('inpBtn1').value = data.button1Label || '';
          document.getElementById('inpBtn1Url').value = data.button1Url || '';
          document.getElementById('inpBtn2').value = data.button2Label || '';
          document.getElementById('inpBtn2Url').value = data.button2Url || '';
          updateLivePreview(previewUrl);
        }

        function updateLivePreview(forcedImg) {
          const name = document.getElementById('inpName').value;
          const details = document.getElementById('inpDetails').value;
          const state = document.getElementById('inpState').value;
          const imgVal = document.getElementById('inpImage').value;
          const btn1 = document.getElementById('inpBtn1').value;
          const type = document.getElementById('inpType').value;

          document.getElementById('pvName').innerText = name || 'Tên bài hát';
          document.getElementById('pvDetails').innerText = details;
          document.getElementById('pvState').innerText = state;
          document.getElementById('pvImage').src = resolvePreviewImage(imgVal, forcedImg);
          const b1 = document.getElementById('pvBtn1');
          b1.innerText = btn1 || 'Nút bấm';
          b1.style.display = btn1 ? 'inline-block' : 'none';

          const types = { PLAYING: 'Đang chơi', LISTENING: 'Đang nghe', WATCHING: 'Đang xem', COMPETING: 'Đang thi đấu', STREAMING: 'Đang phát trực tiếp' };
          document.getElementById('pvType').innerText = types[type] || 'Đang nghe';
        }

        ['inpName', 'inpDetails', 'inpState', 'inpImage', 'inpBtn1'].forEach(id => {
          document.getElementById(id).addEventListener('input', () => updateLivePreview());
        });
        document.getElementById('inpType').addEventListener('change', () => updateLivePreview());

        function showToast(msg, isError = false) {
          const toast = document.getElementById('toast');
          toast.innerText = msg;
          toast.style.background = isError ? '#f23f43' : '#23a55a';
          toast.style.display = 'block';
          setTimeout(() => toast.style.display = 'none', 4000);
        }

        // TỰ ĐỘNG NHẬN DIỆN BÀI HÁT TỪ LINK
        async function handleParseMusic() {
          const urlInput = document.getElementById('musicUrlInput');
          const url = (urlInput.value || '').trim();
          if (!url) {
            alert('Vui lòng dán link YouTube hoặc Spotify vào ô trước!');
            return;
          }

          const autoApply = document.getElementById('chkAutoApply').checked;
          showToast('⏳ Đang nhận diện bài hát từ đường link...');

          try {
            const res = await fetch('/api/parse-music', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url, autoApply })
            });
            const json = await res.json();
            if (json.success && json.data) {
              const info = json.data;
              fillFormWithPreset(info, info.previewImage);

              // Tự động lưu bài này vào Preset & LocalStorage
              localStorage.setItem('discord_widget_last_applied', JSON.stringify(info));
              const presets = getStoredPresets();
              presets[info.name] = info;
              localStorage.setItem('discord_widget_active_preset', info.name);
              saveStoredPresets(presets);

              if (autoApply) {
                showToast('✨ Đã nhận diện & cập nhật bài hát "' + info.name + '" lên Discord!');
              } else {
                showToast('✅ Đã nhận diện thông tin! Hãy bấm nút Áp Dụng Lên Discord.');
              }
              urlInput.value = '';
            } else {
              showToast('❌ ' + (json.error || 'Không thể nhận diện bài hát'), true);
            }
          } catch (err) {
            showToast('❌ Không thể kết nối tới server nhận diện', true);
          }
        }

        document.getElementById('btnParseMusic').onclick = handleParseMusic;

        // Tự động nhận diện ngay khi dán link (Paste)
        document.getElementById('musicUrlInput').addEventListener('paste', () => {
          setTimeout(handleParseMusic, 150);
        });

        // Nạp Preset
        document.getElementById('btnLoadPreset').onclick = () => {
          const select = document.getElementById('presetSelect');
          const presets = getStoredPresets();
          if (presets[select.value]) {
            fillFormWithPreset(presets[select.value]);
            localStorage.setItem('discord_widget_active_preset', select.value);
            showToast('✅ Đã nạp thông tin Preset: ' + select.value);
          }
        };

        // Lưu Preset mới
        document.getElementById('btnSavePreset').onclick = () => {
          const nameInput = document.getElementById('newPresetName');
          const presetName = nameInput.value.trim();
          if (!presetName) {
            alert('Vui lòng nhập tên cho Preset mới!');
            return;
          }

          const currentConfig = {
            name: document.getElementById('inpName').value,
            type: document.getElementById('inpType').value,
            details: document.getElementById('inpDetails').value,
            state: document.getElementById('inpState').value,
            largeImage: document.getElementById('inpImage').value,
            largeText: document.getElementById('inpImageText').value,
            button1Label: document.getElementById('inpBtn1').value,
            button1Url: document.getElementById('inpBtn1Url').value,
            button2Label: document.getElementById('inpBtn2').value,
            button2Url: document.getElementById('inpBtn2Url').value
          };

          const presets = getStoredPresets();
          presets[presetName] = currentConfig;
          localStorage.setItem('discord_widget_active_preset', presetName);
          saveStoredPresets(presets);
          nameInput.value = '';
          showToast('💾 Đã lưu thành Preset "' + presetName + '" vĩnh viễn!');
        };

        // Xóa Preset
        document.getElementById('btnDeletePreset').onclick = () => {
          const select = document.getElementById('presetSelect');
          if (select.value === 'Lamia (Mặc định)') {
            alert('Không thể xóa Preset mặc định!');
            return;
          }
          if (confirm('Bạn có chắc muốn xóa Preset: ' + select.value + '?')) {
            const presets = getStoredPresets();
            delete presets[select.value];
            saveStoredPresets(presets);
            showToast('🗑️ Đã xóa Preset');
          }
        };

        // Xuất file JSON
        document.getElementById('btnExportPresets').onclick = () => {
          const presets = getStoredPresets();
          const blob = new Blob([JSON.stringify(presets, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'discord_widget_presets.json';
          a.click();
          URL.revokeObjectURL(url);
        };

        // Nhập file JSON
        document.getElementById('fileImportPresets').onchange = (e) => {
          const file = e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (event) => {
            try {
              const imported = JSON.parse(event.target.result);
              const current = getStoredPresets();
              const merged = { ...current, ...imported };
              saveStoredPresets(merged);
              showToast('📥 Đã nhập thành công các Preset từ file!');
            } catch (err) {
              alert('File JSON không hợp lệ!');
            }
          };
          reader.readAsText(file);
        };

        // Gửi áp dụng lên Discord
        document.getElementById('configForm').onsubmit = async (e) => {
          e.preventDefault();
          const formData = new FormData(e.target);
          const data = Object.fromEntries(formData.entries());
          data.showTimestamp = true;

          localStorage.setItem('discord_widget_last_applied', JSON.stringify(data));

          try {
            const res = await fetch('/api/update-config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data)
            });
            const json = await res.json();
            if (json.success) {
              showToast('🚀 ' + json.message);
            } else {
              showToast('❌ ' + (json.error || 'Lỗi không xác định'), true);
            }
          } catch (err) {
            showToast('❌ Không thể kết nối tới server', true);
          }
        };

        // Form Token
        document.getElementById('tokenForm').onsubmit = async (e) => {
          e.preventDefault();
          const formData = new FormData(e.target);
          const data = Object.fromEntries(formData.entries());

          showToast('⏳ Đang kết nối với Token mới...');
          try {
            const res = await fetch('/api/update-token', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data)
            });
            const json = await res.json();
            if (json.success) {
              showToast('✅ ' + json.message);
              setTimeout(() => location.reload(), 2000);
            } else {
              showToast('❌ ' + (json.error || 'Lỗi không xác định'), true);
            }
          } catch (err) {
            showToast('❌ Không thể kết nối tới server', true);
          }
        };


        // --- REAL-TIME TIMELINE & KARAOKE LYRICS ENGINE (CLIENT-SIDE) ---
        let currentDuration = parseInt("${rpcConfig.duration || 370}", 10);
        let startTimestampClient = "${rpcConfig.startTimestamp || Date.now()}";
        let parsedLyricsClient = [];
        let isScrubbing = false;
        let lastActiveLyricIdx = -1;

        function parseLrcClient(text) {
          if (!text) return [];
          const lines = text.split('\n');
          const res = [];
          const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
          for (const line of lines) {
            const tr = line.trim();
            if (!tr) continue;
            let m;
            const times = [];
            regex.lastIndex = 0;
            while ((m = regex.exec(tr)) !== null) {
              const min = parseInt(m[1], 10);
              const sec = parseInt(m[2], 10);
              const ms = m[3] ? parseInt(m[3].padEnd(3, '0').substring(0, 3), 10) : 0;
              times.push(min * 60 + sec + ms / 1000);
            }
            const cleanText = tr.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').trim();
            if (times.length > 0 && cleanText) {
              for (const t of times) res.push({ time: t, text: cleanText });
            }
          }
          return res.sort((a, b) => a.time - b.time);
        }

        function formatTime(seconds) {
          const s = Math.max(0, Math.floor(seconds));
          const m = Math.floor(s / 60);
          const rem = s % 60;
          return (m < 10 ? '0' : '') + m + ':' + (rem < 10 ? '0' : '') + rem;
        }

        function renderLyricsBox() {
          const box = document.getElementById('lyricsBox');
          const badge = document.getElementById('lyricsCountBadge');
          box.innerHTML = '';
          if (!parsedLyricsClient || parsedLyricsClient.length === 0) {
            box.innerHTML = '<div style="text-align: center; color: #949ba4; padding: 40px 0; font-size: 14px;">Chưa có lời đồng bộ cho bài hát này.<br><span style="font-size: 12px; color: #5865f2;">Hãy bấm nút <b>🔍 Tự Tìm Lời LRCLIB</b> hoặc dán lời để hiển thị karaoke!</span></div>';
            badge.innerText = '0 câu';
            return;
          }
          badge.innerText = parsedLyricsClient.length + ' câu';
          parsedLyricsClient.forEach((item, index) => {
            const div = document.createElement('div');
            div.className = 'lyric-line';
            div.id = 'lyricLine_' + index;
            div.innerHTML = '<span class="lyric-timestamp">[' + formatTime(item.time) + ']</span><span class="lyric-text">' + item.text + '</span>';
            div.onclick = () => seekToTimestamp(item.time);
            box.appendChild(div);
          });
        }

        async function seekToTimestamp(sec) {
          const seekTime = Math.max(0, Math.min(sec, currentDuration || 9999));
          startTimestampClient = Date.now() - Math.round(seekTime * 1000);
          document.getElementById('timelineScrubber').value = seekTime;
          showToast('⏩ Đã chuyển bài hát đến: ' + formatTime(seekTime));
          try {
            await fetch('/api/lyrics/seek', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ seekTime })
            });
          } catch (e) {}
        }

        // Vòng lặp cập nhật tiến trình & karaoke mượt mà (mỗi 100ms)
        setInterval(() => {
          const now = Date.now();
          const start = parseInt(startTimestampClient, 10) || now;
          const duration = currentDuration || 370;
          let elapsed = (now - start) / 1000;

          // Xử lý Loop bài hát
          if (elapsed >= duration && document.getElementById('chkLoopPlayback').checked) {
            startTimestampClient = now;
            elapsed = 0;
          }

          const curTimeStr = formatTime(elapsed);
          const totalTimeStr = formatTime(duration);

          document.getElementById('playerCurrentTime').innerText = curTimeStr;
          document.getElementById('playerTotalTime').innerText = totalTimeStr;
          document.getElementById('pvTimeElapsed').innerText = curTimeStr;
          document.getElementById('pvTimeTotal').innerText = totalTimeStr;

          const pct = Math.min(100, Math.max(0, (elapsed / (duration || 1)) * 100));
          document.getElementById('pvProgressFill').style.width = pct + '%';

          if (!isScrubbing) {
            document.getElementById('timelineScrubber').value = elapsed;
          }

          // Cập nhật câu hát Karaoke active
          if (parsedLyricsClient.length > 0) {
            let activeIdx = -1;
            for (let i = parsedLyricsClient.length - 1; i >= 0; i--) {
              if (elapsed >= parsedLyricsClient[i].time) {
                activeIdx = i;
                break;
              }
            }

            if (activeIdx !== -1 && activeIdx !== lastActiveLyricIdx) {
              if (lastActiveLyricIdx !== -1) {
                const prevEl = document.getElementById('lyricLine_' + lastActiveLyricIdx);
                if (prevEl) prevEl.classList.remove('active');
              }
              const curEl = document.getElementById('lyricLine_' + activeIdx);
              if (curEl) {
                curEl.classList.add('active');
                curEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                // Cập nhật State trong preview
                if (document.getElementById('chkRealtimeLyrics').checked) {
                  document.getElementById('pvState').innerText = '🎤 ' + parsedLyricsClient[activeIdx].text;
                }
              }
              lastActiveLyricIdx = activeIdx;
            }
          }
        }, 100);

        // Xử lý kéo thanh Scrubber
        const scrubber = document.getElementById('timelineScrubber');
        scrubber.addEventListener('mousedown', () => { isScrubbing = true; });
        scrubber.addEventListener('touchstart', () => { isScrubbing = true; });
        scrubber.addEventListener('change', () => {
          isScrubbing = false;
          seekToTimestamp(parseFloat(scrubber.value));
        });

        // Nút điều khiển
        document.getElementById('btnRewind10').onclick = () => {
          const now = Date.now();
          const start = parseInt(startTimestampClient, 10) || now;
          const cur = Math.max(0, (now - start) / 1000);
          seekToTimestamp(cur - 10);
        };
        document.getElementById('btnForward10').onclick = () => {
          const now = Date.now();
          const start = parseInt(startTimestampClient, 10) || now;
          const cur = Math.max(0, (now - start) / 1000);
          seekToTimestamp(cur + 10);
        };
        document.getElementById('btnRestartSong').onclick = () => {
          seekToTimestamp(0);
        };

        // Bật/tắt editor LRC
        document.getElementById('btnToggleLrcEditor').onclick = () => {
          const ed = document.getElementById('lrcEditorContainer');
          ed.style.display = ed.style.display === 'none' ? 'block' : 'none';
        };

        // Tự tìm lời LRCLIB
        document.getElementById('btnFetchLyrics').onclick = async () => {
          const track = document.getElementById('inpName').value;
          const artist = document.getElementById('inpDetails').value;
          showToast('⏳ Đang tìm kiếm lời bài hát trên LRCLIB...');
          try {
            const res = await fetch('/api/lyrics/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ track, artist })
            });
            const json = await res.json();
            if (json.success && json.data) {
              const d = json.data;
              document.getElementById('taSyncedLyrics').value = d.syncedLyrics;
              document.getElementById('inpSyncedLyrics').value = d.syncedLyrics;
              if (d.duration) {
                document.getElementById('inpDuration').value = d.duration;
                document.getElementById('inpPlayerDuration').value = d.duration;
                currentDuration = d.duration;
                document.getElementById('timelineScrubber').max = d.duration;
              }
              parsedLyricsClient = parseLrcClient(d.syncedLyrics);
              renderLyricsBox();
              showToast('✨ Đã nạp thành công ' + parsedLyricsClient.length + ' câu hát từ LRCLIB!');
            } else {
              showToast('❌ ' + (json.error || 'Không tìm thấy lời'), true);
            }
          } catch (e) {
            showToast('❌ Lỗi kết nối tới máy chủ lời bài hát', true);
          }
        };

        // Lưu trực tiếp từ Editor
        document.getElementById('btnSaveLyricsDirect').onclick = async () => {
          const syncedLyrics = document.getElementById('taSyncedLyrics').value;
          const duration = parseInt(document.getElementById('inpPlayerDuration').value, 10) || currentDuration;
          const realtimeLyrics = document.getElementById('chkRealtimeLyrics').checked;
          const loopPlayback = document.getElementById('chkLoopPlayback').checked;

          try {
            const res = await fetch('/api/lyrics/update', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ syncedLyrics, duration, realtimeLyrics, loopPlayback })
            });
            const json = await res.json();
            if (json.success) {
              document.getElementById('inpDuration').value = duration;
              document.getElementById('inpSyncedLyrics').value = syncedLyrics;
              currentDuration = duration;
              document.getElementById('timelineScrubber').max = duration;
              parsedLyricsClient = parseLrcClient(syncedLyrics);
              renderLyricsBox();
              showToast('✅ ' + json.message);
            } else {
              showToast('❌ Lỗi lưu lời bài hát', true);
            }
          } catch (e) {
            showToast('❌ Không thể lưu', true);
          }
        };

        // Xóa lời
        document.getElementById('btnClearLyrics').onclick = () => {
          if (confirm('Bạn có chắc muốn xóa lời bài hát này?')) {
            document.getElementById('taSyncedLyrics').value = '';
            document.getElementById('inpSyncedLyrics').value = '';
            parsedLyricsClient = [];
            renderLyricsBox();
            document.getElementById('btnSaveLyricsDirect').click();
          }
        };

        // Khi toggle các tùy chọn đồng bộ
        document.getElementById('chkRealtimeLyrics').onchange = (e) => {
          document.getElementById('inpRealtimeLyrics').checked = e.target.checked;
          fetch('/api/lyrics/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ realtimeLyrics: e.target.checked })
          }).then(() => showToast('Đã ' + (e.target.checked ? 'BẬT' : 'TẮT') + ' đồng bộ lời lên Discord'));
        };
        document.getElementById('chkLoopPlayback').onchange = (e) => {
          document.getElementById('inpLoopPlayback').checked = e.target.checked;
          fetch('/api/lyrics/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ loopPlayback: e.target.checked })
          }).then(() => showToast('Đã ' + (e.target.checked ? 'BẬT' : 'TẮT') + ' lặp lại 24/7'));
        };

        // Khởi tạo lời bài hát khi trang nạp
        const initialLyrics = ${JSON.stringify(rpcConfig.syncedLyrics || '')};
        parsedLyricsClient = parseLrcClient(initialLyrics);
        document.getElementById('taSyncedLyrics').value = initialLyrics;
        renderLyricsBox();

        window.onload = () => {
          renderPresetOptions();
          const lastApplied = localStorage.getItem('discord_widget_last_applied');
          if (lastApplied) {
            try {
              const parsed = JSON.parse(lastApplied);
              fillFormWithPreset(parsed);
              fetch('/status').then(r => r.json()).then(st => {
                if (st.rpcConfig && st.rpcConfig.name !== parsed.name) {
                  document.getElementById('configForm').dispatchEvent(new Event('submit'));
                }
              }).catch(() => {});
            } catch (e) {}
          }
        };
      </script>
    </body>
    </html>
  `);
});

// Bảo vệ tiến trình khỏi crash do unhandled rejection hoặc uncaught exception (tránh lỗi status 134)
process.on('unhandledRejection', (reason) => {
  const msg = reason?.stack || reason?.message || String(reason);
  console.error('[Unhandled Rejection]:', msg);
  addLog(`[Cảnh báo hệ thống]: ${reason?.message || msg}`);
});

process.on('uncaughtException', (err) => {
  const msg = err?.stack || err?.message || String(err);
  console.error('[Uncaught Exception]:', msg);
  addLog(`[Lỗi hệ thống]: ${err?.message || msg}`);
});

// Giám sát và dọn dẹp RAM định kỳ ngăn ngừa tràn 512MB RAM của Render (ngăn lỗi exit code 134)
setInterval(() => {
  if (global.gc) {
    try { global.gc(); } catch (e) {}
  }
  const mem = process.memoryUsage();
  if (mem.rss > 320 * 1024 * 1024) {
    console.warn(`[Cảnh báo RAM] Bộ nhớ đạt ${(mem.rss / 1024 / 1024).toFixed(1)}MB. Đang giải phóng caches...`);
    if (currentClient) {
      if (currentClient.users?.cache) currentClient.users.cache.clear();
      if (currentClient.guilds?.cache) {
        currentClient.guilds.cache.forEach(g => {
          if (g.members?.cache) g.members.cache.clear();
          if (g.presences?.cache) g.presences.cache.clear();
          if (g.voiceStates?.cache) g.voiceStates.cache.clear();
          if (g.channels?.cache) {
            g.channels.cache.forEach(ch => {
              if (ch.messages?.cache) ch.messages.cache.clear();
            });
          }
        });
      }
    }
  }
}, 10 * 60 * 1000).unref();

app.listen(PORT, async () => {
  addLog(`[Web Server] Đang lắng nghe trên cổng ${PORT}`);
  addLog(`[Bảo mật] SYNC_KEY hiện tại là: ${SYNC_KEY}`);

  // Nạp cấu hình bài hát lưu trên Cloud trước khi kết nối Discord
  await syncConfigFromCloud();

  const startupToken = loadWorkingToken() || process.env.DISCORD_TOKEN;
  if (startupToken) {
    connectWithToken(startupToken).catch((err) => {
      addLog(`[Khởi động] Token không hợp lệ (${err.message}). Vui lòng cập nhật Token mới.`);
    });
  } else {
    addLog('[Thông báo] Đang chờ Token...');
  }
});
