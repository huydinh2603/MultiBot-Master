const { Client, RichPresence, SpotifyRPC, Options } = require('discord.js-selfbot-v13');
const ClientPresence = require('discord.js-selfbot-v13/src/structures/ClientPresence');
const WebSocketShard = require('discord.js-selfbot-v13/src/client/websocket/WebSocketShard');
const express = require('express');
const fs = require('fs');
const path = require('path');
const { resolveSpotifyMetadata, enrichSpotifyTrackById, extractSpotifyTrackId, extractCandidates, cleanTitleNoise, cleanArtistNoise } = require('./spotify-resolver');

// Giu nguyen status_display_type (0=Name, 1=State, 2=Details) va created_at qua Discord Gateway OP 3
ClientPresence.prototype.set = function (presence) {
  const displayTypes = (presence?.activities || []).map(a =>
    a && typeof a.status_display_type === 'number' ? a.status_display_type : undefined
  );
  const createdAts = (presence?.activities || []).map(a =>
    a && typeof a.createdTimestamp === 'number' ? a.createdTimestamp : undefined
  );
  const packet = this._parse(presence);
  this._patch(packet);
  packet.activities = this.activities.map((a, idx) => {
    const json = a.toJSON();
    if (typeof displayTypes[idx] === 'number') {
      json.status_display_type = displayTypes[idx];
    }
    if (typeof createdAts[idx] === 'number') {
      json.created_at = createdAts[idx];
    }
    return json;
  });
  this.client.ws.broadcast({ op: 3, d: packet });
  return this;
};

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

// Cấu hình Widget & Bộ đồng bộ Cloud vĩnh viễn (chống reset về Lamia khi restart)
const CONFIG_FILE = path.join(__dirname, 'widget-config.json');
const PRESETS_FILE = path.join(__dirname, 'widget-presets.json');
const CLOUD_SYNC_URL = 'https://api.restful-api.dev/objects/ff808181a09d98f701a1b40f1cfd58cc';

const defaultRpcConfig = {
  applicationId: '1538109455907033128',
  widget2ApplicationId: '463151177836658699',
  rpcMode: 'custom',
  profileLayout: 'dual_2w3',
  platformName: 'Spotify',
  widget2Image: '',
  type: 'LISTENING',
  name: 'Ex Nihilo',
  details: 'HOYO-MiX, MIREI',
  albumName: 'Honkai: Star Rail - Let There Be Laughter (Part 3)',
  state: '♪♪♪',
  showTimestamp: true,
  startTimestamp: 1794022288011,
  duration: 217,
  spotifyTrackId: '616SbqaHgfOlrHV9KfrKi1',
  spotifyAlbumId: '6IR9yubTDgxoRwgRRZoBPh',
  spotifyArtistIds: ['2YvlK6lKiKVjXxsjvNbnqg', '7Lb6KifoVBVM3cAXiDvirw'],
  spotifyImage: 'spotify:ab67616d0000b2734199ac448b383a22482bd097',
  syncedLyrics: '',
  realtimeLyrics: true,
  loopPlayback: true,
  mergeShortLyrics: true,
  lyricOffsetSec: 0.35,
  largeImage: 'spotify:ab67616d0000b2734199ac448b383a22482bd097',
  largeText: 'Honkai: Star Rail - Let There Be Laughter (Part 3)',
  smallImage: '',
  smallText: '',
  button1Label: 'Nghe trên Spotify',
  button1Url: 'https://open.spotify.com/track/616SbqaHgfOlrHV9KfrKi1',
  button2Label: '',
  button2Url: '',
  previewImage: 'https://i.scdn.co/image/ab67616d0000b2734199ac448b383a22482bd097',
  ledPreset: 'equalizer',
  ledType: 'PLAYING',
  ledHeader: 'Standby',
  ledTitle: 'LED Matrix Idle',
  ledImage: '',
  ledIntervalSec: 5.0,
  ledShowW2: false,
  autoIdleOnPause: false,
  ledFrames: '▁ ▂ ▄ ▆ █ ▆ ▄ ▂ ▁\n▃ ▅ █ ▇ ▅ ▃ ▆ █ ▄\n▆ █ ▅ ▃ ▂ ▅ █ ▇ ▅\n▂ ▄ ▆ █ ▆ ▄ ▂ ▅ ▃',
  recentTracks: []
};

const LED_IDLE_PRESETS = {
  equalizer: {
    label: '🎹 Sóng Equalizer',
    header: 'Audio Visualizer',
    title: 'LED Spectrum Idle',
    frames: '▁ ▂ ▄ ▆ █ ▆ ▄ ▂ ▁\n▃ ▅ █ ▇ ▅ ▃ ▆ █ ▄\n▆ █ ▅ ▃ ▂ ▅ █ ▇ ▅\n▂ ▄ ▆ █ ▆ ▄ ▂ ▅ ▃'
  },
  scanner: {
    label: '📡 Thanh Quét Scanner',
    header: 'System Standby',
    title: 'LED Matrix Scanner',
    frames: '[■□□□□□□□] IDLE\n[□□■□□□□□] IDLE\n[□□□□■□□□] IDLE\n[□□□□□□■□] IDLE\n[□□□□□□□■] IDLE'
  },
  clock_pulse: {
    label: '🕒 Đồng Hồ LED',
    header: 'Always-On Display',
    title: 'Digital Clock • {DATE}',
    frames: '◈ {TIME} │ IDLE ◈\n◇ {TIME} │ {DATE} ◇\n◈ STANDBY │ {UPTIME} ◈'
  },
  cyber_marquee: {
    label: '🌆 Cyber Blink',
    header: 'Desk Terminal',
    title: 'Cyberpunk LED Display',
    frames: '▸ SYSTEM IDLE ◂\n▹ ＩＤＬＥ ＭＯＤＥ ◃\n▸ AFK • {TIME} ◂\n▹ STANDBY ▓▓░ ◃'
  },
  notes_wave: {
    label: '🎵 Sóng Nốt Nhạc',
    header: 'Ambient Sound',
    title: 'Chill Standby',
    frames: '♪ ♪ ♪\n♫ ♪ ♫\n♪ ♫ ♪\n♫ ♫ ♫'
  }
};

function normalizePresetObject(raw = {}) {
  const layout = raw.profileLayout || 'dual_2w3';
  const rawArtistIds = Array.isArray(raw.spotifyArtistIds)
    ? raw.spotifyArtistIds
    : String(raw.spotifyArtistIds || '').split(',').map(s => s.trim()).filter(Boolean);
  const rawOffset = raw.lyricOffsetSec !== undefined ? parseFloat(raw.lyricOffsetSec) : 0.35;
  return {
    applicationId: raw.applicationId || defaultRpcConfig.applicationId,
    widget2ApplicationId: raw.widget2ApplicationId || defaultRpcConfig.widget2ApplicationId,
    rpcMode: raw.rpcMode || (layout === 'spotify_clean' ? 'spotify' : 'custom'),
    profileLayout: layout,
    platformName: raw.platformName !== undefined ? String(raw.platformName) : 'Spotify',
    widget2Image: raw.widget2Image !== undefined ? String(raw.widget2Image).trim() : '',
    type: raw.type || 'LISTENING',
    name: raw.name || '',
    details: raw.details !== undefined ? String(raw.details) : '',
    albumName: raw.albumName !== undefined ? String(raw.albumName) : '',
    state: raw.state !== undefined ? String(raw.state) : '♪♪♪',
    showTimestamp: raw.showTimestamp !== false && raw.showTimestamp !== 'false',
    spotifyTrackId: raw.spotifyTrackId !== undefined ? String(raw.spotifyTrackId).trim() : '',
    spotifyAlbumId: raw.spotifyAlbumId !== undefined ? String(raw.spotifyAlbumId).trim() : '',
    spotifyArtistIds: rawArtistIds,
    spotifyImage: raw.spotifyImage !== undefined ? String(raw.spotifyImage).trim() : '',
    largeImage: raw.largeImage !== undefined ? String(raw.largeImage).trim() : '',
    largeText: raw.largeText !== undefined ? String(raw.largeText) : '',
    smallImage: raw.smallImage !== undefined ? String(raw.smallImage) : '',
    smallText: raw.smallText !== undefined ? String(raw.smallText) : '',
    previewImage: raw.previewImage !== undefined ? String(raw.previewImage).trim() : '',
    button1Label: raw.button1Label !== undefined ? String(raw.button1Label) : '',
    button1Url: raw.button1Url !== undefined ? String(raw.button1Url) : '',
    button2Label: raw.button2Label !== undefined ? String(raw.button2Label) : '',
    button2Url: raw.button2Url !== undefined ? String(raw.button2Url) : '',
    duration: parseInt(raw.duration, 10) || 217,
    syncedLyrics: raw.syncedLyrics !== undefined ? String(raw.syncedLyrics) : '',
    realtimeLyrics: raw.realtimeLyrics !== false && raw.realtimeLyrics !== 'false',
    loopPlayback: raw.loopPlayback !== false && raw.loopPlayback !== 'false',
    mergeShortLyrics: raw.mergeShortLyrics !== false && raw.mergeShortLyrics !== 'false',
    lyricOffsetSec: !isNaN(rawOffset) ? Math.max(-10, Math.min(10, Math.round(rawOffset * 100) / 100)) : 0.35,
    ledPreset: raw.ledPreset || 'equalizer',
    ledType: raw.ledType || 'PLAYING',
    ledHeader: raw.ledHeader !== undefined ? String(raw.ledHeader) : 'Standby',
    ledTitle: raw.ledTitle !== undefined ? String(raw.ledTitle) : 'LED Matrix Idle',
    ledImage: raw.ledImage !== undefined ? String(raw.ledImage).trim() : '',
    ledIntervalSec: Math.max(4.2, Math.min(60, parseFloat(raw.ledIntervalSec) || 5.0)),
    ledShowW2: raw.ledShowW2 === true || raw.ledShowW2 === 'true',
    autoIdleOnPause: raw.autoIdleOnPause === true || raw.autoIdleOnPause === 'true',
    ledFrames: raw.ledFrames !== undefined ? String(raw.ledFrames) : defaultRpcConfig.ledFrames
  };
}

function getDefaultPresetsMap() {
  return {
    'Ex Nihilo (Mặc định)': normalizePresetObject(defaultRpcConfig),
    'Lamia (Mặc định)': normalizePresetObject({
      rpcMode: 'custom',
      profileLayout: 'dual_2w3',
      platformName: 'Spotify',
      name: 'Lamia_X_3.14',
      type: 'PLAYING',
      details: 'Lamia - Lost Lullaby',
      albumName: 'Lost Lullaby',
      state: 'Vanguard Sound Studio',
      largeImage: 'spotify:ab67616d0000b2734199ac448b383a22482bd097',
      largeText: 'Lamia - Lost Lullaby',
      button1Label: 'Play ?',
      button1Url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1',
      duration: 215,
      realtimeLyrics: false,
      loopPlayback: true
    })
  };
}

function loadServerPresets() {
  const defaults = getDefaultPresetsMap();
  try {
    if (fs.existsSync(PRESETS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PRESETS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (k && v && typeof v === 'object') out[k] = normalizePresetObject(v);
        }
        if (Object.keys(out).length > 0) return out;
      }
    }
  } catch (e) {}
  return defaults;
}

function saveServerPresets(map) {
  const clean = {};
  if (map && typeof map === 'object') {
    for (const [k, v] of Object.entries(map)) {
      const name = String(k || '').trim();
      if (name && v && typeof v === 'object') {
        clean[name] = normalizePresetObject(v);
      }
    }
  }
  try {
    fs.writeFileSync(PRESETS_FILE, JSON.stringify(clean, null, 2));
  } catch (e) {}
  return clean;
}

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
    if (timestamps.length > 0) {
      for (const time of timestamps) {
        result.push({ time, text });
      }
    }
  }
  return result.sort((a, b) => a.time - b.time);
}

// Tự động tìm kiếm Lời bài hát đồng bộ thời gian thực từ LRCLIB (ưu tiên khớp tên + ca sĩ + thời lượng)
async function fetchSyncedLyrics(title, artist, expectedDurationSec = 0) {
  try {
    const candidates = extractCandidates(title, artist);
    const norm = (s) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

    for (const cand of candidates.slice(0, 8)) {
      if (cand.track && cand.artist) {
        const directUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cand.track)}&artist_name=${encodeURIComponent(cand.artist)}`;
        const res = await fetch(directUrl, { signal: AbortSignal.timeout(6000) });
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
        const sRes = await fetch(searchUrl, { signal: AbortSignal.timeout(6000) });
        if (sRes.ok) {
          const items = await sRes.json();
          if (Array.isArray(items)) {
            const withLrc = items.filter(i => i.syncedLyrics);
            if (withLrc.length > 0) {
              const tNorm = norm(cand.track);
              const aNorm = norm(cand.artist);
              let best = withLrc[0];
              let bestScore = -999;

              for (const item of withLrc) {
                let sc = 0;
                const itNorm = norm(item.trackName);
                const iaNorm = norm(item.artistName);
                if (itNorm === tNorm) sc += 100;
                else if (itNorm.includes(tNorm) || tNorm.includes(itNorm)) sc += 45;
                if (aNorm && (iaNorm === aNorm || iaNorm.includes(aNorm) || aNorm.includes(iaNorm))) sc += 70;
                if (expectedDurationSec > 0 && item.duration) {
                  const diff = Math.abs(expectedDurationSec - Math.round(item.duration));
                  if (diff <= 4) sc += 40;
                  else if (diff <= 10) sc += 20;
                  else if (diff > 35) sc -= 35;
                }
                if (sc > bestScore) {
                  bestScore = sc;
                  best = item;
                }
              }

              return {
                duration: Math.round(best.duration || 0),
                syncedLyrics: best.syncedLyrics,
                trackName: best.trackName,
                artistName: best.artistName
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

// Tính thời gian tích lũy (H:MM:SS) từ startTimestamp gốc (554+ giờ)
function formatAccumulatedTime(startMs) {
  const base = Number(startMs) || 1794022288011;
  const elapsedTotalSec = Math.max(0, Math.floor((Date.now() - base) / 1000));
  const hrs = Math.floor(elapsedTotalSec / 3600);
  const mins = Math.floor((elapsedTotalSec % 3600) / 60);
  const secs = elapsedTotalSec % 60;
  const pad = (n) => (n < 10 ? '0' : '') + n;
  return `${hrs}:${pad(mins)}:${pad(secs)}`;
}

let playbackStartTime = Date.now();

// Lấy dòng lời bài hát đang phát tại thời điểm hiện tại (kèm index để hẹn giờ kế tiếp chính xác)
function getCurrentLyricEntry(songElapsedSec = null, sourceLyrics = parsedLyrics) {
  if (!sourceLyrics || sourceLyrics.length === 0) return { index: -1, line: null };
  const now = Date.now();
  let elapsedSec = songElapsedSec !== null ? songElapsedSec : Math.max(0, (now - playbackStartTime) / 1000);
  const duration = rpcConfig.duration || 217;

  if (duration > 0 && elapsedSec >= duration) {
    elapsedSec = elapsedSec % duration;
  }

  for (let i = sourceLyrics.length - 1; i >= 0; i--) {
    if (elapsedSec >= sourceLyrics[i].time) {
      return { index: i, line: sourceLyrics[i] };
    }
  }
  return { index: -1, line: null };
}

function getCurrentLyricLine(songElapsedSec = null, sourceLyrics = parsedLyrics) {
  return getCurrentLyricEntry(songElapsedSec, sourceLyrics).line;
}

function isInstrumentalLineText(text) {
  if (!text || !String(text).trim()) return true;
  const trimmed = String(text).trim();
  if (/^(?:🎵\s*)?\[Nhạc/i.test(trimmed)) return true;
  const stripped = trimmed.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F♪♫⏸▶•\s]+/gu, '');
  return stripped.length === 0;
}

// Tu dong gop cac cau lyric ngan lien tiep (< 4.05s) khi day len Discord de tranh Discord gop/nuot mat cau do rate limit 5/20s
function buildRpcGroupedLyrics(lines, enabled = true) {
  if (!lines || lines.length === 0) return [];
  if (!enabled) return lines.map(l => ({ time: l.time, text: l.text }));

  const MIN_HOLD_SEC = 4.05;
  const MAX_CHARS = 92;
  const MAX_LINES = 3;
  const grouped = [];

  let i = 0;
  while (i < lines.length) {
    const startItem = lines[i];
    if (isInstrumentalLineText(startItem.text)) {
      grouped.push({ time: startItem.time, text: startItem.text });
      i++;
      continue;
    }

    let combined = String(startItem.text).trim();
    let count = 1;
    let j = i + 1;

    while (j < lines.length && count < MAX_LINES) {
      const nextItem = lines[j];
      if (isInstrumentalLineText(nextItem.text)) break;
      if ((nextItem.time - startItem.time) >= MIN_HOLD_SEC) break;

      const candidate = `${combined} / ${String(nextItem.text).trim()}`;
      if (candidate.length > MAX_CHARS) break;

      combined = candidate;
      count++;
      j++;
    }

    grouped.push({ time: startItem.time, text: combined });
    i = j;
  }

  return grouped;
}

let parsedLyrics = [];
let rpcLyrics = [];

function rebuildLyricsCache() {
  parsedLyrics = parseLrc(rpcConfig.syncedLyrics || '');
  rpcLyrics = buildRpcGroupedLyrics(parsedLyrics, rpcConfig.mergeShortLyrics !== false);
}

let hasLocalConfig = false;
let rpcConfig = { ...defaultRpcConfig };
if (fs.existsSync(CONFIG_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    if (saved && saved.name) {
      rpcConfig = { ...defaultRpcConfig, ...saved };
      hasLocalConfig = true;
    }
  } catch (e) {}
}
rebuildLyricsCache();

async function syncConfigFromCloud() {
  if (hasLocalConfig) {
    addLog(`[Config] Đã nạp cấu hình cục bộ: "${rpcConfig.name}" (Mode: ${rpcConfig.rpcMode || 'spotify'}, Spotify ID: ${rpcConfig.spotifyTrackId || 'Auto'}, Lời: ${parsedLyrics.length} dòng)`);
  } else {
    try {
      const res = await fetch(CLOUD_SYNC_URL, { headers: { 'Accept': 'application/json' } });
      if (res.ok) {
        const json = await res.json();
        if (json && json.data && json.data.name) {
          rpcConfig = { ...defaultRpcConfig, ...json.data };
          if (!rpcConfig.startTimestamp) rpcConfig.startTimestamp = 1794022288011;
          rebuildLyricsCache();
          addLog(`[Cloud Sync] Đã khôi phục bài hát từ Cloud: "${rpcConfig.name}"`);
        }
      }
    } catch (e) {
      addLog(`[Cloud Sync] Không thể kết nối Cloud Storage (${e.message}), dùng cấu hình mặc định.`);
    }
  }

  // Tự động nhận diện Spotify ID nếu đang bật Spotify Mode mà chưa có ID
  if (rpcConfig.rpcMode !== 'custom' && !rpcConfig.spotifyTrackId && rpcConfig.name) {
    try {
      const resolved = await resolveSpotifyMetadata({ track: rpcConfig.name, artist: rpcConfig.details });
      if (resolved && resolved.found) {
        rpcConfig.spotifyTrackId = resolved.trackId;
        rpcConfig.spotifyAlbumId = resolved.albumId || '';
        rpcConfig.spotifyArtistIds = resolved.artistIds || [];
        rpcConfig.spotifyImage = resolved.spotifyImage || '';
        if (resolved.albumName && !rpcConfig.albumName) rpcConfig.albumName = resolved.albumName;
        if (!rpcConfig.duration && resolved.durationSec) rpcConfig.duration = resolved.durationSec;
        addLog(`[Auto-ID] Đã tự nhận diện Spotify Track ID cho "${rpcConfig.name}": ${resolved.trackId}`);
      }
    } catch (err) {}
  }

  // Tự động nạp Lyric từ LRCLIB nếu chưa có lời đồng bộ local
  if ((!rpcConfig.syncedLyrics || parsedLyrics.length === 0) && rpcConfig.name) {
    try {
      const lrc = await fetchSyncedLyrics(rpcConfig.name, rpcConfig.details, rpcConfig.duration);
      if (lrc && lrc.syncedLyrics) {
        rpcConfig.syncedLyrics = lrc.syncedLyrics;
        rebuildLyricsCache();
        addLog(`[Auto-Lyrics] Đã tự nạp ${parsedLyrics.length} dòng lời bài hát từ LRCLIB`);
      }
    } catch (err) {}
  }

  if (!Array.isArray(rpcConfig.recentTracks) || rpcConfig.recentTracks.length === 0) {
    pushRecentTrack(rpcConfig);
  }

  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(rpcConfig, null, 2));
  } catch (e) {}

  if (currentClient && currentClient.user) {
    applyRPC(currentClient);
  }
}

function pushRecentTrack(track) {
  if (!track || !track.name) return;
  const list = Array.isArray(rpcConfig.recentTracks) ? [...rpcConfig.recentTracks] : [];
  const key = (track.spotifyTrackId || track.name || '').toLowerCase().trim();
  const filtered = list.filter(item => ((item.spotifyTrackId || item.name || '').toLowerCase().trim()) !== key);
  filtered.unshift({
    name: track.name,
    details: track.details || '',
    albumName: track.albumName || '',
    spotifyTrackId: track.spotifyTrackId || '',
    spotifyAlbumId: track.spotifyAlbumId || '',
    spotifyArtistIds: Array.isArray(track.spotifyArtistIds) ? track.spotifyArtistIds : [],
    spotifyImage: track.spotifyImage || '',
    largeImage: track.largeImage || track.spotifyImage || '',
    previewImage: track.previewImage || '',
    duration: Number(track.duration) || 217,
    button1Label: track.button1Label || '',
    button1Url: track.button1Url || '',
    syncedLyrics: track.syncedLyrics || ''
  });
  rpcConfig.recentTracks = filtered.slice(0, 12);
}

function saveRpcConfig(newCfg) {
  rpcConfig = { ...rpcConfig, ...newCfg };
  if (!rpcConfig.startTimestamp) rpcConfig.startTimestamp = 1794022288011;
  if (!Array.isArray(rpcConfig.recentTracks)) rpcConfig.recentTracks = [];
  if (rpcConfig.syncedLyrics !== undefined || newCfg.mergeShortLyrics !== undefined) {
    rebuildLyricsCache();
  }
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(rpcConfig, null, 2));
  } catch (e) {}

  // Loai bo chuoi lyric qua dai (>400 ky tu) va recentTracks khi day len restful-api.dev
  const cloudPayload = { ...rpcConfig };
  delete cloudPayload.recentTracks;
  if (cloudPayload.syncedLyrics && cloudPayload.syncedLyrics.length > 400) {
    delete cloudPayload.syncedLyrics;
  }
  if (Array.isArray(cloudPayload.spotifyArtistIds)) {
    cloudPayload.spotifyArtistIds = cloudPayload.spotifyArtistIds.join(',');
  }

  fetch(CLOUD_SYNC_URL, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'discord_widget_config', data: cloudPayload })
  }).then(r => {
    if (!r.ok) return null;
    return r.json();
  }).then((j) => {
    if (j && j.id) addLog('[Cloud Sync] Đã sao lưu cấu hình lên Cloud thành công');
  }).catch(() => {});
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

let playbackPaused = false;
let pausedElapsedSec = 0;
let lastPcSyncAt = 0;
let lastPcSyncSource = '';
let discordServerClockOffsetMs = 0; // Bu lech dong ho he thong Android/Termux so voi chuan UTC Discord/PC
const sseClients = new Set();

async function syncDiscordClockOffset() {
  try {
    const t0 = Date.now();
    const res = await fetch('https://discord.com/api/v10/gateway', {
      method: 'HEAD',
      signal: AbortSignal.timeout(5000)
    });
    const t1 = Date.now();
    const dateStr = res.headers.get('date');
    if (dateStr) {
      // HTTP Date lam tron xuong giay -> +500ms de lay trung diem giay chinh xac
      const discordMidMs = new Date(dateStr).getTime() + 500;
      const localMidMs = Math.round((t0 + t1) / 2);
      const offset = discordMidMs - localMidMs;
      const targetOffset = Math.abs(offset) > 1500 ? offset : 0;
      if (Math.abs(targetOffset - discordServerClockOffsetMs) > 600) {
        discordServerClockOffsetMs = targetOffset;
        addLog(`[Clock Sync] Cân chỉnh lệch đồng hồ hệ thống ${targetOffset > 0 ? '+' : ''}${(targetOffset / 1000).toFixed(2)}s so với Discord UTC!`);
        if (currentClient && currentClient.user) applyRPC(currentClient, { force: true, reason: 'clock_sync' });
      }
    }
  } catch (e) {}
}
setInterval(syncDiscordClockOffset, 10 * 60 * 1000).unref();

function buildLiveSyncPayload(event = 'sync', now = Date.now(), includeFullLyrics = false) {
  const { duration, songElapsed } = syncPlaybackWindow(now);
  const currentLine = getCurrentLyricLine(songElapsed);
  return {
    event,
    serverNow: now,
    rpcMode: rpcConfig.rpcMode || 'custom',
    profileLayout: rpcConfig.profileLayout || 'dual_2w3',
    platformName: rpcConfig.platformName || 'Spotify',
    type: rpcConfig.type || 'LISTENING',
    name: rpcConfig.name,
    details: rpcConfig.details || '',
    albumName: rpcConfig.albumName || '',
    state: rpcConfig.state || '',
    spotifyTrackId: rpcConfig.spotifyTrackId || '',
    spotifyAlbumId: rpcConfig.spotifyAlbumId || '',
    spotifyArtistIds: rpcConfig.spotifyArtistIds || [],
    previewImage: rpcConfig.previewImage || '',
    largeImage: rpcConfig.largeImage || '',
    largeText: rpcConfig.largeText || '',
    spotifyImage: rpcConfig.spotifyImage || '',
    widget2Image: rpcConfig.widget2Image || '',
    button1Label: rpcConfig.button1Label || '',
    button1Url: rpcConfig.button1Url || '',
    button2Label: rpcConfig.button2Label || '',
    button2Url: rpcConfig.button2Url || '',
    syncedLyrics: rpcConfig.syncedLyrics || '',
    duration,
    elapsed: songElapsed,
    playbackPaused,
    lyricOffsetSec: Number(rpcConfig.lyricOffsetSec ?? 0.35),
    clockOffsetMs: discordServerClockOffsetMs,
    playbackStartTime,
    startTimestamp: rpcConfig.startTimestamp,
    accumulatedTime: formatAccumulatedTime(rpcConfig.startTimestamp || 1794022288011),
    lastSentLyric: lastSentLyricText,
    lastBroadcastAt,
    nextSyncInMs: scheduledSyncAt > now ? scheduledSyncAt - now : 0,
    realtimeLyrics: rpcConfig.realtimeLyrics !== false,
    loopPlayback: rpcConfig.loopPlayback !== false,
    mergeShortLyrics: rpcConfig.mergeShortLyrics !== false,
    rpcLyricsCount: rpcLyrics.length,
    ledPreset: rpcConfig.ledPreset || 'equalizer',
    ledType: rpcConfig.ledType || 'PLAYING',
    ledHeader: rpcConfig.ledHeader || 'Standby',
    ledTitle: rpcConfig.ledTitle || 'LED Matrix Idle',
    ledImage: rpcConfig.ledImage || '',
    ledIntervalSec: Math.max(4.2, Math.min(60, parseFloat(rpcConfig.ledIntervalSec) || 5.0)),
    ledShowW2: rpcConfig.ledShowW2 === true,
    autoIdleOnPause: rpcConfig.autoIdleOnPause === true,
    ledFrames: rpcConfig.ledFrames || defaultRpcConfig.ledFrames,
    ledActive: isLedIdleActive(),
    recentTracks: rpcConfig.recentTracks || [],
    pcSyncConnected: (now - lastPcSyncAt) < 12000,
    pcSyncSource: lastPcSyncSource,
    ...(includeFullLyrics ? { currentLine, parsedLyrics, rpcLyrics } : {})
  };
}

function notifyDashboardClients(event = 'sync') {
  if (sseClients.size === 0) return;
  const data = JSON.stringify(buildLiveSyncPayload(event, Date.now(), false));
  for (const res of sseClients) {
    try {
      res.write(`data: ${data}\n\n`);
    } catch (e) {
      sseClients.delete(res);
    }
  }
}

function syncPlaybackWindow(now = Date.now()) {
  const duration = Math.max(1, Number(rpcConfig.duration) || 217);
  if (playbackPaused) {
    const clamped = Math.max(0, Math.min(duration, pausedElapsedSec));
    return { now, duration, songElapsed: clamped };
  }
  let songElapsed = Math.max(0, (now - playbackStartTime) / 1000);
  if (songElapsed >= duration) {
    if (rpcConfig.loopPlayback !== false) {
      playbackStartTime = now - ((now - playbackStartTime) % (duration * 1000));
      songElapsed = Math.max(0, (now - playbackStartTime) / 1000);
    } else {
      songElapsed = duration;
    }
  }
  return { now, duration, songElapsed };
}

const NO_LYRIC_NOTES = '♪♪♪';
const externalAssetCache = new Map();
const externalAssetPending = new Map();

function formatResolvedExternalPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  if (rawPath.startsWith('mp:')) return rawPath;
  if (rawPath.startsWith('external/')) return `mp:${rawPath}`;
  return `mp:external/${rawPath}`;
}

function isDirectDiscordAsset(img) {
  if (!img || typeof img !== 'string') return false;
  const s = img.trim();
  if (!s) return false;
  if (/^[0-9]{17,19}$/.test(s)) return true;
  if (['mp:', 'youtube:', 'spotify:', 'twitch:', 'external/'].some(p => s.startsWith(p))) return true;
  if (/^https?:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\//i.test(s)) return true;
  return false;
}

function fetchExternalWithFallback(client, appId, img) {
  const primaryApp = (appId && String(appId).trim()) || '1538109455907033128';
  const fallbackApp = (defaultRpcConfig.applicationId || '1538109455907033128').trim();
  return RichPresence.getExternal(client, primaryApp, img).catch(err => {
    if (primaryApp !== fallbackApp) {
      return RichPresence.getExternal(client, fallbackApp, img);
    }
    throw err;
  });
}

function resolveRpcImageSync(client, applicationId, rawImg) {
  if (!rawImg || typeof rawImg !== 'string') return '';
  const img = rawImg.trim();
  if (!img) return '';
  if (isDirectDiscordAsset(img)) return img;
  if (!/^https?:\/\//i.test(img)) return img;

  const appKey = (applicationId && String(applicationId).trim()) || '1538109455907033128';
  const cacheKey = `${appKey}|${img}`;
  if (externalAssetCache.has(cacheKey)) return externalAssetCache.get(cacheKey);
  if (externalAssetCache.has(`global|${img}`)) return externalAssetCache.get(`global|${img}`);

  if (client && client.token && client.api && !externalAssetPending.has(cacheKey)) {
    const p = fetchExternalWithFallback(client, appKey, img)
      .then(list => {
        const assetPath = Array.isArray(list) && list[0]?.external_asset_path
          ? formatResolvedExternalPath(list[0].external_asset_path)
          : '';
        if (assetPath) {
          externalAssetCache.set(cacheKey, assetPath);
          externalAssetCache.set(`global|${img}`, assetPath);
          addLog(`[External Asset] Đã chuyển ảnh bìa Discord: ${assetPath.slice(0, 56)}...`);
          if (currentClient && currentClient.user) {
            applyRPC(currentClient, { force: true, reason: 'external_asset_ready' });
          }
        } else {
          externalAssetCache.set(cacheKey, '');
          setTimeout(() => externalAssetCache.delete(cacheKey), 60000).unref();
        }
      })
      .catch(err => {
        addLog(`[External Asset] Lỗi tải ảnh ngoài (${err.message}): ${img.slice(0, 60)}`);
        setTimeout(() => externalAssetCache.delete(cacheKey), 60000).unref();
      })
      .finally(() => {
        externalAssetPending.delete(cacheKey);
      });
    externalAssetPending.set(cacheKey, p);
  }
  return '';
}

function resolveLyricText(activeLine, rawArtist) {
  if (rpcConfig.realtimeLyrics !== false && parsedLyrics.length > 0) {
    if (activeLine && activeLine.text) {
      if (isInstrumentalLineText(activeLine.text)) return NO_LYRIC_NOTES;
      return activeLine.text.startsWith('🎵') ? activeLine.text : `🎤 ${activeLine.text}`;
    }
    return NO_LYRIC_NOTES;
  }
  return rpcConfig.state && rpcConfig.state.trim() && !isInstrumentalLineText(rpcConfig.state)
    ? rpcConfig.state.trim()
    : NO_LYRIC_NOTES;
}

function stripPureLyricIcons(text) {
  if (!text) return '';
  return String(text)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F♪♫⏸▶•]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolvePureLyricText(activeLine) {
  if (rpcConfig.realtimeLyrics !== false && parsedLyrics.length > 0) {
    if (activeLine && activeLine.text && !isInstrumentalLineText(activeLine.text)) {
      const cleaned = stripPureLyricIcons(activeLine.text);
      if (cleaned) return cleaned;
    }
    return NO_LYRIC_NOTES;
  }
  if (rpcConfig.state && rpcConfig.state.trim() && !isInstrumentalLineText(rpcConfig.state)) {
    const cleanedState = stripPureLyricIcons(rpcConfig.state);
    if (cleanedState) return cleanedState;
  }
  return NO_LYRIC_NOTES;
}

function buildSpotifyActivity(client, { songTitle, rawArtist, albumPart, stateText, duration }) {
  const spotify = new SpotifyRPC(client)
    .setSongId(rpcConfig.spotifyTrackId.trim());

  if (rpcConfig.spotifyAlbumId && rpcConfig.spotifyAlbumId.trim()) {
    spotify.setAlbumId(rpcConfig.spotifyAlbumId.trim());
  }

  const artistIdsArr = Array.isArray(rpcConfig.spotifyArtistIds)
    ? rpcConfig.spotifyArtistIds
    : String(rpcConfig.spotifyArtistIds || '').split(',').map(s => s.trim()).filter(Boolean);
  if (artistIdsArr.length > 0) {
    spotify.setArtistIds(...artistIdsArr);
  }

  const coverImg = (rpcConfig.spotifyImage && rpcConfig.spotifyImage.trim()) ||
    (rpcConfig.largeImage && rpcConfig.largeImage.trim()) || '';
  const resolvedCover = resolveRpcImageSync(client, rpcConfig.applicationId || '1538109455907033128', coverImg);
  if (resolvedCover) {
    try {
      spotify.setAssetsLargeImage(resolvedCover);
    } catch (imgErr) {
      addLog(`[Cảnh báo Spotify Image]: ${imgErr.message}`);
    }
  }

  // Details CHỈ giữ tên bài hát sạch để Thẻ tên (Ảnh 2) hiển thị duy nhất: 🎵 Ex Nihilo
  spotify.setDetails(String(songTitle || 'Music').substring(0, 128));
  spotify.setState(String(stateText || rawArtist || '♪♪♪').substring(0, 128));

  const largeTextStr = albumPart && albumPart !== songTitle ? `${rawArtist} • ${albumPart}` : rawArtist;
  spotify.setAssetsLargeText(largeTextStr.substring(0, 128));

  const trackStartMs = Math.floor(playbackStartTime + discordServerClockOffsetMs);
  const trackEndMs = Math.floor(playbackStartTime + discordServerClockOffsetMs + duration * 1000);
  spotify.setStartTimestamp(trackStartMs).setEndTimestamp(trackEndMs);

  // status_display_type: 2 = DETAILS (Thẻ tên chỉ lấy trường details -> tên bài hát)
  spotify.status_display_type = 2;
  return spotify;
}

function buildListeningRichPresence(client, { headerName, detailsText, stateText, largeTextStr, statusDisplayType }) {
  const rpc = new RichPresence(client)
    .setApplicationId(rpcConfig.applicationId || '1538109455907033128')
    .setType(rpcConfig.type || 'LISTENING')
    .setName(String(headerName || 'YouTube Music').substring(0, 128));

  if (detailsText) rpc.setDetails(detailsText.substring(0, 128));
  if (stateText) rpc.setState(stateText.substring(0, 128));

  if (rpcConfig.showTimestamp !== false) {
    rpc.setStartTimestamp(rpcConfig.startTimestamp || 1794022288011);
  }

  const appId = rpcConfig.applicationId || '1538109455907033128';
  const img = (rpcConfig.spotifyImage && rpcConfig.spotifyImage.trim()) ||
    (rpcConfig.largeImage && rpcConfig.largeImage.trim()) || '';
  const resolvedImg = resolveRpcImageSync(client, appId, img);
  if (resolvedImg) {
    try {
      rpc.setAssetsLargeImage(resolvedImg);
      if (largeTextStr) rpc.setAssetsLargeText(largeTextStr.substring(0, 128));
    } catch (imgErr) {}
  }

  if (rpcConfig.smallImage && rpcConfig.smallImage.trim()) {
    const resolvedSmall = resolveRpcImageSync(client, appId, rpcConfig.smallImage.trim());
    if (resolvedSmall) {
      try {
        rpc.setAssetsSmallImage(resolvedSmall);
        if (rpcConfig.smallText && rpcConfig.smallText.trim()) {
          rpc.setAssetsSmallText(rpcConfig.smallText.trim().substring(0, 128));
        }
      } catch (smErr) {}
    }
  }

  rpc.status_display_type = typeof statusDisplayType === 'number' ? statusDisplayType : 2;
  return rpc;
}

function buildDual2w3Activities(client, { songTitle, platformTitle, rawArtist, albumPart, lyricText, duration, nametagLyricMode = false }) {
  const coverImg = (rpcConfig.spotifyImage && rpcConfig.spotifyImage.trim()) ||
    (rpcConfig.largeImage && rpcConfig.largeImage.trim()) || '';
  const trackStartMs = Math.floor(playbackStartTime + discordServerClockOffsetMs);
  const trackEndMs = Math.floor(playbackStartTime + discordServerClockOffsetMs + duration * 1000);
  const appId = (rpcConfig.applicationId && rpcConfig.applicationId.trim()) || '1538109455907033128';
  let w2AppId = (rpcConfig.widget2ApplicationId && rpcConfig.widget2ApplicationId.trim()) || '463151177836658699';
  if (w2AppId === appId) {
    w2AppId = appId === '463151177836658699' ? '1538109455907033128' : '463151177836658699';
  }

  // Widget 1: Ten bai hat -> Lyric -> Thanh truot 1s (status_display_type=1 de hien chi Lyric o the ten khi nametagLyricMode=true)
  const w1 = new RichPresence(client)
    .setApplicationId(appId)
    .setType('LISTENING')
    .setName(String(platformTitle || 'Spotify').substring(0, 128))
    .setDetails(String(songTitle || 'Music').substring(0, 128))
    .setState(String(lyricText || NO_LYRIC_NOTES).substring(0, 128))
    .setStartTimestamp(trackStartMs)
    .setEndTimestamp(trackEndMs);

  const resolvedW1Img = resolveRpcImageSync(client, appId, coverImg);
  if (resolvedW1Img) {
    try {
      w1.setAssetsLargeImage(resolvedW1Img);
      const tooltip = rawArtist || albumPart || '';
      if (tooltip) w1.setAssetsLargeText(tooltip.substring(0, 128));
    } catch (e) {}
  }
  w1.status_display_type = nametagLyricMode ? 1 : 2;
  w1.createdTimestamp = Math.floor(Date.now() + discordServerClockOffsetMs);

  // Widget 2: Dung type WATCHING (3) + createdTimestamp cu hon de Discord luon xep Widget 1 (LISTENING) NAM BEN TREN
  const w2 = new RichPresence(client)
    .setApplicationId(w2AppId)
    .setType('WATCHING')
    .setName(String(songTitle || 'Music').substring(0, 128))
    .setStartTimestamp(rpcConfig.startTimestamp || 1794022288011);

  const w2Bg = (rpcConfig.widget2Image && rpcConfig.widget2Image.trim()) || coverImg;
  const resolvedW2Img = resolveRpcImageSync(client, w2AppId, w2Bg);
  if (resolvedW2Img) {
    try { w2.setAssetsLargeImage(resolvedW2Img); } catch (e) {}
  }
  w2.status_display_type = 2;
  w2.createdTimestamp = rpcConfig.startTimestamp || 1794022288011;

  return [w1, w2];
}

function buildDual2w2Activities(client, { songTitle, rawArtist, albumPart, lyricText, duration }) {
  const coverImg = (rpcConfig.spotifyImage && rpcConfig.spotifyImage.trim()) ||
    (rpcConfig.largeImage && rpcConfig.largeImage.trim()) || '';
  const appId = (rpcConfig.applicationId && rpcConfig.applicationId.trim()) || '1538109455907033128';

  const w1 = buildSpotifyActivity(client, {
    songTitle: lyricText || '♪♪♪',
    rawArtist,
    albumPart,
    stateText: songTitle,
    duration
  });
  w1.createdTimestamp = Date.now();

  const w2 = new RichPresence(client)
    .setApplicationId(appId)
    .setType('WATCHING')
    .setName(String(songTitle || 'Music').substring(0, 128))
    .setStartTimestamp(rpcConfig.startTimestamp || 1794022288011);

  const w2Bg = (rpcConfig.widget2Image && rpcConfig.widget2Image.trim()) || coverImg;
  const resolvedW2Img = resolveRpcImageSync(client, appId, w2Bg);
  if (resolvedW2Img) {
    try { w2.setAssetsLargeImage(resolvedW2Img); } catch (e) {}
  }
  w2.status_display_type = 2;
  w2.createdTimestamp = rpcConfig.startTimestamp || 1794022288011;

  return [w1, w2];
}

const DISCORD_RL_WINDOW_MS = 20200;
const recentRpcBroadcasts = [];
let nextRpcSyncTimer = null;
let lastBroadcastSignature = '';
let lastBroadcastAt = 0;
let lastSentLyricText = '';
let scheduledSyncAt = 0;

function pruneRpcWindow(now = Date.now()) {
  while (recentRpcBroadcasts.length > 0 && now - recentRpcBroadcasts[0] >= DISCORD_RL_WINDOW_MS) {
    recentRpcBroadcasts.shift();
  }
}

function isLedIdleActive() {
  return rpcConfig.profileLayout === 'led_idle' || (rpcConfig.autoIdleOnPause === true && playbackPaused === true);
}

function formatLedTokens(rawText, now = Date.now()) {
  const vnTime = new Date(now + 7 * 3600 * 1000);
  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  const hhmm = `${pad2(vnTime.getUTCHours())}:${pad2(vnTime.getUTCMinutes())}`;
  const hhmmss = `${hhmm}:${pad2(vnTime.getUTCSeconds())}`;
  const ddmm = `${pad2(vnTime.getUTCDate())}/${pad2(vnTime.getUTCMonth() + 1)}`;
  const acc = formatAccumulatedTime(rpcConfig.startTimestamp || 1794022288011);
  return String(rawText || '')
    .replace(/\{TIME\}/gi, hhmm)
    .replace(/\{SEC\}/gi, hhmmss)
    .replace(/\{DATE\}/gi, ddmm)
    .replace(/\{UPTIME\}/gi, acc);
}

function getLedIdleStateFrame(now = Date.now()) {
  const rawList = String(rpcConfig.ledFrames || defaultRpcConfig.ledFrames)
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  const frames = rawList.length > 0 ? rawList : ['▁ ▂ ▄ ▆ █ ▆ ▄ ▂ ▁', '▃ ▅ █ ▇ ▅ ▃ ▆ █ ▄'];
  const intervalMs = Math.round(Math.max(4.2, Math.min(60, parseFloat(rpcConfig.ledIntervalSec) || 5.0)) * 1000);
  const tickIdx = Math.floor(now / intervalMs) % frames.length;
  return {
    frameText: formatLedTokens(frames[tickIdx], now).substring(0, 128),
    intervalMs,
    tickIdx,
    totalFrames: frames.length
  };
}

function buildLedIdleActivities(client, now = Date.now()) {
  const appId = (rpcConfig.applicationId && rpcConfig.applicationId.trim()) || '1538109455907033128';
  let w2AppId = (rpcConfig.widget2ApplicationId && rpcConfig.widget2ApplicationId.trim()) || '463151177836658699';
  if (w2AppId === appId) {
    w2AppId = appId === '463151177836658699' ? '1538109455907033128' : '463151177836658699';
  }
  const { frameText } = getLedIdleStateFrame(now);
  const headerName = formatLedTokens(rpcConfig.ledHeader || 'Standby', now).substring(0, 128) || 'Standby';
  const detailsText = formatLedTokens(rpcConfig.ledTitle || 'LED Matrix Idle', now).substring(0, 128);
  const rawImg = (rpcConfig.ledImage && rpcConfig.ledImage.trim()) ||
    (rpcConfig.spotifyImage && rpcConfig.spotifyImage.trim()) ||
    (rpcConfig.largeImage && rpcConfig.largeImage.trim()) || '';

  const wLed = new RichPresence(client)
    .setApplicationId(appId)
    .setType(rpcConfig.ledType || 'PLAYING')
    .setName(headerName)
    .setState(frameText || '♪♪♪')
    .setStartTimestamp(rpcConfig.startTimestamp || 1794022288011);

  if (detailsText) wLed.setDetails(detailsText);
  const resolvedImg = resolveRpcImageSync(client, appId, rawImg);
  if (resolvedImg) {
    try {
      wLed.setAssetsLargeImage(resolvedImg);
      if (headerName) wLed.setAssetsLargeText(headerName);
    } catch (e) {}
  }
  // status_display_type = 1 (STATE) -> Animation LED hien truc tiep o Nametag Discord!
  wLed.status_display_type = 1;
  wLed.createdTimestamp = Math.floor(now + discordServerClockOffsetMs);

  if (rpcConfig.ledShowW2 !== true) {
    return [wLed];
  }

  const w2 = new RichPresence(client)
    .setApplicationId(w2AppId)
    .setType('WATCHING')
    .setName(detailsText || headerName)
    .setStartTimestamp(rpcConfig.startTimestamp || 1794022288011);
  const w2Raw = (rpcConfig.widget2Image && rpcConfig.widget2Image.trim()) || rawImg;
  const resolvedW2 = resolveRpcImageSync(client, w2AppId, w2Raw);
  if (resolvedW2) {
    try { w2.setAssetsLargeImage(resolvedW2); } catch (e) {}
  }
  w2.status_display_type = 2;
  w2.createdTimestamp = rpcConfig.startTimestamp || 1794022288011;
  return [wLed, w2];
}

function getNextLyricDelayMs(songElapsed, duration, syncOffsetSec, layout) {
  if (isLedIdleActive()) {
    const intervalMs = Math.round(Math.max(4.2, Math.min(60, parseFloat(rpcConfig.ledIntervalSec) || 5.0)) * 1000);
    const rem = intervalMs - (Date.now() % intervalMs);
    return Math.max(120, rem + 45);
  }
  const isTextTimerLayout = layout === 'spotify_clean' || layout === 'single_4line';
  const idleFallbackMs = isTextTimerLayout ? 8000 : 90000;
  const activeLyrics = rpcLyrics.length > 0 ? rpcLyrics : parsedLyrics;

  if (rpcConfig.realtimeLyrics === false || playbackPaused || !activeLyrics || activeLyrics.length === 0) {
    return idleFallbackMs;
  }

  const shiftedElapsed = duration > 0
    ? (((songElapsed + syncOffsetSec) % duration) + duration) % duration
    : songElapsed + syncOffsetSec;
  const currentEntry = getCurrentLyricEntry(shiftedElapsed, activeLyrics);
  const curTime = currentEntry.index >= 0 ? activeLyrics[currentEntry.index].time : -1;

  // Chon dung cum lyric ke tiep theo index
  let nextLine = null;
  for (let i = currentEntry.index + 1; i < activeLyrics.length; i++) {
    if (activeLyrics[i].time > Math.max(shiftedElapsed, curTime + 0.05)) {
      nextLine = activeLyrics[i];
      break;
    }
  }

  let deltaSec;
  if (nextLine) {
    deltaSec = nextLine.time - shiftedElapsed;
  } else if (rpcConfig.loopPlayback !== false) {
    deltaSec = (duration - shiftedElapsed) + (activeLyrics[0]?.time || 0);
  } else {
    return idleFallbackMs;
  }

  // Cong +40ms dem de setTimeout khong bao gio thuc day som 1-30ms truoc moc LRC
  let delayMs = Math.max(50, Math.round(deltaSec * 1000) + 40);
  if (isTextTimerLayout && delayMs > 8000) delayMs = 8000;
  return delayMs;
}

function scheduleNextRpcSync(overrideDelayMs = null) {
  if (nextRpcSyncTimer) {
    clearTimeout(nextRpcSyncTimer);
    nextRpcSyncTimer = null;
  }
  if (!currentClient || !currentClient.user || !botStatus.isLoggedIn) {
    scheduledSyncAt = 0;
    return;
  }

  const { duration, songElapsed } = syncPlaybackWindow();
  const syncOffsetSec = Number(rpcConfig.lyricOffsetSec ?? 0.35) || 0;
  const layout = rpcConfig.profileLayout || 'dual_2w3';
  const delayMs = overrideDelayMs !== null
    ? Math.max(60, Math.round(overrideDelayMs))
    : getNextLyricDelayMs(songElapsed, duration, syncOffsetSec, layout);

  scheduledSyncAt = Date.now() + delayMs;
  nextRpcSyncTimer = setTimeout(() => {
    nextRpcSyncTimer = null;
    if (currentClient && currentClient.user && botStatus.isLoggedIn) {
      applyRPC(currentClient, { reason: 'lrc_schedule' });
    }
  }, delayMs).unref();
}

function applyRPC(client, { force = false, reason = 'manual' } = {}) {
  if (!client || !client.user) return false;
  try {
    const now = Date.now();
    if (client.presence) {
      client.presence.userId = client.user.id;
    }

    const { duration, songElapsed } = syncPlaybackWindow(now);
    const syncOffsetSec = Number(rpcConfig.lyricOffsetSec ?? 0.35) || 0;
    const lyricCursor = duration > 0
      ? (((songElapsed + syncOffsetSec) % duration) + duration) % duration
      : songElapsed + syncOffsetSec;
    const activeLine = getCurrentLyricLine(lyricCursor, rpcLyrics.length > 0 ? rpcLyrics : parsedLyrics);
    const songTitle = rpcConfig.name || 'Ex Nihilo';
    const platformTitle = (rpcConfig.platformName && rpcConfig.platformName.trim()) || 'Spotify';
    const rawArtist = rpcConfig.details && rpcConfig.details.trim() ? rpcConfig.details.trim().split('•')[0].trim() : 'Music';
    const albumPart = rpcConfig.albumName || rpcConfig.largeText || '';
    const accTime = formatAccumulatedTime(rpcConfig.startTimestamp || 1794022288011);
    const layout = rpcConfig.profileLayout || 'dual_2w3';
    const ledActive = isLedIdleActive();

    if (ledActive) {
      const { frameText, intervalMs } = getLedIdleStateFrame(now);
      const ledSig = `led_idle|${rpcConfig.ledType}|${rpcConfig.ledHeader}|${rpcConfig.ledTitle}|${rpcConfig.ledImage}|${rpcConfig.ledShowW2}|${intervalMs}|${frameText}`;
      const ledKeepaliveDue = (now - lastBroadcastAt) >= 90000;
      if (!force && ledSig === lastBroadcastSignature && !ledKeepaliveDue) {
        scheduleNextRpcSync();
        return false;
      }
      pruneRpcWindow(now);
      if (recentRpcBroadcasts.length >= 5) {
        const waitMs = (recentRpcBroadcasts[0] + DISCORD_RL_WINDOW_MS + 40) - now;
        scheduleNextRpcSync(Math.max(80, waitMs));
        return false;
      }
      recentRpcBroadcasts.push(now);
      lastBroadcastAt = now;
      lastBroadcastSignature = ledSig;
      lastSentLyricText = frameText;
      const ledActivities = buildLedIdleActivities(client, now);
      client.user.setPresence({ activities: ledActivities, afk: false });
      scheduleNextRpcSync();
      return true;
    }

    const isNametagLyric = layout === 'dual_2w3_lyric';
    const lyricText = isNametagLyric
      ? resolvePureLyricText(activeLine)
      : (playbackPaused
        ? `⏸️ ${resolveLyricText(activeLine, rawArtist).replace(/^🎤\s*/, '')}`
        : resolveLyricText(activeLine, rawArtist));

    const isTextTimerLayout = layout === 'spotify_clean' || layout === 'single_4line';
    const signature = isTextTimerLayout
      ? `${layout}|${songTitle}|${lyricText}|${accTime}|${playbackPaused}|${Math.floor(playbackStartTime)}|${rpcConfig.spotifyTrackId || ''}|${rpcConfig.largeImage || ''}`
      : `${layout}|${songTitle}|${lyricText}|${playbackPaused}|${Math.floor(playbackStartTime)}|${rpcConfig.spotifyTrackId || ''}|${rpcConfig.largeImage || ''}|${rpcConfig.widget2Image || ''}`;

    const keepaliveIntervalMs = isTextTimerLayout ? 45000 : 90000;
    const keepaliveDue = (now - lastBroadcastAt) >= keepaliveIntervalMs;
    if (!force && signature === lastBroadcastSignature && !keepaliveDue) {
      scheduleNextRpcSync();
      return false;
    }

    // Cua so truot Discord Gateway OP 3: mo du 5 slot / 20.2s + dieu tiet nhip thong minh tranh can burst dot ngot
    pruneRpcWindow(now);
    const maxSlots = 5;
    if (recentRpcBroadcasts.length >= maxSlots) {
      const waitMs = (recentRpcBroadcasts[0] + DISCORD_RL_WINDOW_MS + 40) - now;
      scheduleNextRpcSync(Math.max(80, waitMs));
      return false;
    }
    // Khi da dung >= 4/5 slot trong cua so 20.2s, giu khoang cach toi thieu 1.6s cho luot cuoi (tru thao tac force)
    if (!force && recentRpcBroadcasts.length >= 4 && lastBroadcastAt > 0) {
      const sinceLastMs = now - lastBroadcastAt;
      if (sinceLastMs < 1600) {
        const untilSlotFree = (recentRpcBroadcasts[0] + DISCORD_RL_WINDOW_MS + 40) - now;
        scheduleNextRpcSync(Math.min(1600 - sinceLastMs, Math.max(80, untilSlotFree)));
        return false;
      }
    }

    recentRpcBroadcasts.push(now);
    lastBroadcastAt = now;
    lastBroadcastSignature = signature;
    lastSentLyricText = lyricText;

    if (layout === 'dual_2w2' && rpcConfig.spotifyTrackId && rpcConfig.spotifyTrackId.trim()) {
      const [w1, w2] = buildDual2w2Activities(client, {
        songTitle,
        rawArtist,
        albumPart,
        lyricText,
        duration
      });
      client.user.setPresence({ activities: [w1, w2], afk: false });
      scheduleNextRpcSync();
      return true;
    }

    if (layout === 'dual_2w3' || layout === 'dual_2w3_lyric') {
      const [w1, w2] = buildDual2w3Activities(client, {
        songTitle,
        platformTitle,
        rawArtist,
        albumPart,
        lyricText,
        duration,
        nametagLyricMode: layout === 'dual_2w3_lyric'
      });
      client.user.setPresence({ activities: [w1, w2], afk: false });
      scheduleNextRpcSync();
      return true;
    }

    const useSpotifyCard = (rpcConfig.rpcMode === 'spotify' || layout === 'spotify_clean') &&
      layout !== 'single_4line' &&
      rpcConfig.spotifyTrackId && rpcConfig.spotifyTrackId.trim();

    if (useSpotifyCard) {
      const cleanState = rpcConfig.showTimestamp !== false
        ? `🟢 ${accTime} | ${lyricText}`
        : lyricText;

      const spotifyClean = buildSpotifyActivity(client, {
        songTitle,
        rawArtist,
        albumPart,
        stateText: cleanState,
        duration
      });

      client.user.setPresence({ activities: [spotifyClean], afk: false });
      scheduleNextRpcSync();
      return true;
    }

    // single_4line: 1 the tach 4 dong + bo dem xanh native
    const progressBar = formatProgressBar(songElapsed, duration, 7);
    const row3Text = rawArtist ? `${progressBar} • ${rawArtist}` : progressBar;

    const singleCard = buildListeningRichPresence(client, {
      headerName: platformTitle,
      detailsText: songTitle,
      stateText: lyricText,
      largeTextStr: row3Text,
      statusDisplayType: 2
    });

    if (rpcConfig.button1Label && rpcConfig.button1Url && rpcConfig.button1Label.trim() && rpcConfig.button1Url.trim()) {
      singleCard.addButton(rpcConfig.button1Label.trim(), rpcConfig.button1Url.trim());
    }
    if (rpcConfig.button2Label && rpcConfig.button2Url && rpcConfig.button2Label.trim() && rpcConfig.button2Url.trim()) {
      singleCard.addButton(rpcConfig.button2Label.trim(), rpcConfig.button2Url.trim());
    }

    client.user.setPresence({ activities: [singleCard], afk: false });
    scheduleNextRpcSync();
    return true;
  } catch (error) {
    botStatus.lastError = error.message;
    addLog(`[Lỗi Rich Presence]: ${error.message}`);
    return false;
  }
}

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
    if (client.settings && client.settings.status && client.presence) {
      client.presence.status = client.settings.status;
    }
    addLog(`[Discord] Đã kết nối thành công tới tài khoản: ${client.user.tag} (Trạng thái: ${client.presence?.status || 'online'})`);
    applyRPC(client, { force: true, reason: 'ready' });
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

// Hàm nhận diện metadata bài hát từ Link kèm Auto-ID Spotify & Lời đồng bộ (LRCLIB)
async function parseMusicUrl(inputUrl) {
  const url = (inputUrl || '').trim();
  if (!url) throw new Error('Vui lòng cung cấp link bài hát');

  let songName = '';
  let artist = '';
  let fullTitle = '';
  let albumName = '';
  let largeImage = '';
  let previewImage = '';
  let button1Label = '';
  let button1Url = '';
  let detectedDuration = 0;

  // Chạy nhận diện Spotify ID & Metadata đa nền tảng
  const spMeta = await resolveSpotifyMetadata({ url });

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

    largeImage = spMeta.found && spMeta.spotifyImage ? spMeta.spotifyImage : `youtube:${videoId}`;
    previewImage = (spMeta.found && spMeta.previewImage) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    button1Label = spMeta.found ? 'Nghe trên Spotify' : 'Nghe trên YouTube';
    button1Url = spMeta.found && spMeta.spotifyUrl ? spMeta.spotifyUrl : `https://www.youtube.com/watch?v=${videoId}`;
    detectedDuration = spMeta.youtubeDurationSec || spMeta.durationSec || 0;
  }
  // 2. Spotify Track
  else if (extractSpotifyTrackId(url)) {
    if (!spMeta || !spMeta.found) {
      throw new Error('Không thể lấy thông tin từ link Spotify này');
    }
    songName = spMeta.trackName;
    artist = spMeta.artistName || 'Spotify Artist';
    albumName = spMeta.albumName || '';
    fullTitle = `${songName} - ${artist}`;
    largeImage = spMeta.spotifyImage || '';
    previewImage = spMeta.previewImage || '';
    button1Label = 'Nghe trên Spotify';
    button1Url = spMeta.spotifyUrl;
    detectedDuration = spMeta.durationSec || 0;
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
    largeImage = (spMeta.found && spMeta.spotifyImage) || data.thumbnail_url || '';
    previewImage = (spMeta.found && spMeta.previewImage) || data.thumbnail_url || '';
    button1Label = 'Nghe trên SoundCloud';
    button1Url = url;
    detectedDuration = spMeta.durationSec || 0;
  } else {
    throw new Error('Định dạng link không được hỗ trợ (Hãy dán link YouTube, YouTube Music hoặc Spotify)');
  }

  if (spMeta.found) {
    if (spMeta.trackName) songName = spMeta.trackName;
    if (spMeta.artistName) artist = spMeta.artistName;
    if (spMeta.albumName) albumName = spMeta.albumName;
  }

  // Tự động tìm kiếm Lời bài hát đồng bộ từ LRCLIB
  let syncedLyrics = '';
  try {
    const lyricsData = await fetchSyncedLyrics(songName, artist, detectedDuration);
    if (lyricsData && lyricsData.syncedLyrics) {
      syncedLyrics = lyricsData.syncedLyrics;
      if (!detectedDuration && lyricsData.duration) {
        detectedDuration = lyricsData.duration;
      }
    }
  } catch (lErr) {}

  const activeLayout = rpcConfig.profileLayout || 'dual_2w3';
  return {
    rpcMode: activeLayout === 'spotify_clean' && spMeta.found ? 'spotify' : (rpcConfig.rpcMode || 'custom'),
    profileLayout: activeLayout,
    platformName: rpcConfig.platformName || (spMeta.found ? 'Spotify' : 'YouTube Music'),
    type: 'LISTENING',
    name: songName || fullTitle,
    details: artist,
    albumName: albumName || spMeta.albumName || '',
    state: '♪♪♪',
    spotifyTrackId: spMeta.trackId || '',
    spotifyAlbumId: spMeta.albumId || '',
    spotifyArtistIds: spMeta.artistIds || [],
    spotifyImage: spMeta.spotifyImage || '',
    largeImage,
    previewImage,
    largeText: albumName || fullTitle || songName,
    button1Label,
    button1Url,
    button2Label: '',
    button2Url: '',
    showTimestamp: true,
    // BẢO TOÀN 100% MỐC THỜI GIAN TÍCH LŨY GỐC (KHÔNG RESET VỀ Date.now())
    startTimestamp: rpcConfig.startTimestamp || 1794022288011,
    duration: detectedDuration || 217,
    syncedLyrics,
    realtimeLyrics: !!syncedLyrics,
    loopPlayback: true
  };
}

function applyResolvedTrack(updates, logLabel = 'Track', customPlaybackStartMs = null) {
  playbackPaused = false;
  pausedElapsedSec = 0;
  playbackStartTime = typeof customPlaybackStartMs === 'number' ? customPlaybackStartMs : Date.now();
  pushRecentTrack({ ...rpcConfig, ...updates });
  saveRpcConfig(updates);
  addLog(`[${logLabel}] Đã chuyển sang "${updates.name}" (${updates.details || ''}) | Spotify ID: ${updates.spotifyTrackId || 'N/A'} | Lời: ${parsedLyrics.length} dòng`);
  if (currentClient && currentClient.user) {
    applyRPC(currentClient, { force: true, reason: logLabel });
  }
  notifyDashboardClients('track_change');
}

// API tự động nhận diện bài hát từ Link
app.post('/api/parse-music', async (req, res) => {
  try {
    const url = req.body.url;
    const info = await parseMusicUrl(url);

    if (req.body.autoApply) {
      applyResolvedTrack(info, 'Auto-Music');
    }

    return res.json({ success: true, data: info, recentTracks: rpcConfig.recentTracks || [] });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// API Công cụ Tự Động Nhận Diện Spotify ID & Metadata (Hỗ trợ cả gợi ý nhiều bản)
app.post('/api/spotify/resolve', async (req, res) => {
  try {
    const { url, query, track, artist, autoApply, fetchLyrics } = req.body || {};
    if (!url && !query && !track) {
      return res.status(400).json({ success: false, error: 'Vui lòng nhập tên bài hát hoặc dán link Spotify / YouTube!' });
    }

    const meta = await resolveSpotifyMetadata({ url, query, track, artist });
    if (!meta || (!meta.found && !meta.metadataFound)) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy thông tin phù hợp cho bài hát này.', partial: meta });
    }

    let syncedLyrics = '';
    if (fetchLyrics !== false) {
      try {
        const lrc = await fetchSyncedLyrics(meta.trackName, meta.artistName, meta.durationSec);
        if (lrc && lrc.syncedLyrics) {
          syncedLyrics = lrc.syncedLyrics;
        }
      } catch (e) {}
    }

    const payload = {
      ...meta,
      syncedLyrics
    };

    if (autoApply) {
      const activeLayout = rpcConfig.profileLayout || 'dual_2w3';
      const cover = meta.spotifyImage || meta.previewImage || rpcConfig.largeImage;
      const updates = {
        rpcMode: activeLayout === 'spotify_clean' && meta.found ? 'spotify' : 'custom',
        profileLayout: activeLayout,
        platformName: rpcConfig.platformName || 'Spotify',
        type: 'LISTENING',
        name: meta.trackName,
        details: meta.artistName || rpcConfig.details,
        albumName: meta.albumName || '',
        state: '♪♪♪',
        spotifyTrackId: meta.trackId || '',
        spotifyAlbumId: meta.albumId || '',
        spotifyArtistIds: meta.artistIds || [],
        spotifyImage: meta.spotifyImage || '',
        largeImage: cover,
        largeText: meta.albumName || meta.trackName,
        previewImage: meta.previewImage || rpcConfig.previewImage,
        duration: meta.durationSec || rpcConfig.duration || 217,
        startTimestamp: rpcConfig.startTimestamp || 1794022288011,
        button1Label: meta.spotifyUrl ? 'Nghe trên Spotify' : (meta.youtubeVideoId ? 'Nghe trên YouTube' : ''),
        button1Url: meta.spotifyUrl || (meta.youtubeVideoId ? `https://www.youtube.com/watch?v=${meta.youtubeVideoId}` : '')
      };
      if (syncedLyrics) {
        updates.syncedLyrics = syncedLyrics;
        updates.realtimeLyrics = true;
      } else {
        updates.syncedLyrics = '';
        updates.realtimeLyrics = false;
      }
      applyResolvedTrack(updates, 'Auto-ID');
    }

    return res.json({ success: true, data: payload, recentTracks: rpcConfig.recentTracks || [] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// API chuyển nhanh 1-click theo Track ID gợi ý hoặc bài trong lịch sử Dashboard
app.post('/api/quick-switch', async (req, res) => {
  try {
    const body = req.body || {};
    let trackData = { ...body };

    if (body.spotifyTrackId && !body.name) {
      const enriched = await enrichSpotifyTrackById(body.spotifyTrackId);
      if (!enriched || !enriched.found) {
        return res.status(404).json({ success: false, error: 'Không lấy được metadata từ Spotify Track ID này' });
      }
      trackData = {
        name: enriched.trackName,
        details: enriched.artistName,
        albumName: enriched.albumName,
        spotifyTrackId: enriched.trackId,
        spotifyAlbumId: enriched.albumId,
        spotifyArtistIds: enriched.artistIds,
        spotifyImage: enriched.spotifyImage,
        largeImage: enriched.spotifyImage || enriched.previewImage,
        previewImage: enriched.previewImage,
        duration: enriched.durationSec || 217,
        button1Label: 'Nghe trên Spotify',
        button1Url: enriched.spotifyUrl
      };
    }

    if (!trackData.name) {
      return res.status(400).json({ success: false, error: 'Thiếu tên bài hát để chuyển đổi' });
    }

    if (!trackData.syncedLyrics) {
      try {
        const lrc = await fetchSyncedLyrics(trackData.name, trackData.details, trackData.duration);
        if (lrc && lrc.syncedLyrics) {
          trackData.syncedLyrics = lrc.syncedLyrics;
          if (!trackData.duration && lrc.duration) trackData.duration = lrc.duration;
        }
      } catch (e) {}
    }

    const activeLayout = trackData.profileLayout || rpcConfig.profileLayout || 'dual_2w3';
    const updates = {
      rpcMode: trackData.rpcMode || (activeLayout === 'spotify_clean' && trackData.spotifyTrackId ? 'spotify' : 'custom'),
      profileLayout: activeLayout,
      platformName: trackData.platformName !== undefined ? trackData.platformName : (rpcConfig.platformName || 'Spotify'),
      widget2Image: trackData.widget2Image !== undefined ? String(trackData.widget2Image).trim() : (rpcConfig.widget2Image || ''),
      type: trackData.type || 'LISTENING',
      name: trackData.name,
      details: trackData.details || '',
      albumName: trackData.albumName || '',
      state: trackData.state || '♪♪♪',
      spotifyTrackId: trackData.spotifyTrackId || '',
      spotifyAlbumId: trackData.spotifyAlbumId || '',
      spotifyArtistIds: Array.isArray(trackData.spotifyArtistIds) ? trackData.spotifyArtistIds : String(trackData.spotifyArtistIds || '').split(',').map(s => s.trim()).filter(Boolean),
      spotifyImage: trackData.spotifyImage || '',
      largeImage: trackData.largeImage || trackData.spotifyImage || trackData.previewImage || '',
      largeText: trackData.largeText || trackData.albumName || trackData.name,
      previewImage: trackData.previewImage || '',
      duration: Number(trackData.duration) || 217,
      syncedLyrics: trackData.syncedLyrics || '',
      realtimeLyrics: trackData.realtimeLyrics !== undefined ? (trackData.realtimeLyrics === true || trackData.realtimeLyrics === 'true') : Boolean(trackData.syncedLyrics),
      loopPlayback: trackData.loopPlayback !== undefined ? (trackData.loopPlayback === true || trackData.loopPlayback === 'true') : (rpcConfig.loopPlayback !== false),
      button1Label: trackData.button1Label !== undefined ? trackData.button1Label : (trackData.spotifyTrackId ? 'Nghe trên Spotify' : ''),
      button1Url: trackData.button1Url !== undefined ? trackData.button1Url : (trackData.spotifyTrackId ? `https://open.spotify.com/track/${trackData.spotifyTrackId}` : ''),
      button2Label: trackData.button2Label !== undefined ? trackData.button2Label : '',
      button2Url: trackData.button2Url !== undefined ? trackData.button2Url : '',
      startTimestamp: rpcConfig.startTimestamp || 1794022288011
    };

    applyResolvedTrack(updates, 'QuickSwitch');
    return res.json({ success: true, message: `Đã chuyển sang "${updates.name}"`, rpcConfig, recentTracks: rpcConfig.recentTracks || [] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// API đổi nhanh kiểu hiển thị Widget (2W-3 / 2W-2 / Spotify Clean / Single 4-Line) và ảnh nền Widget 2
app.post('/api/quick-layout', (req, res) => {
  const { profileLayout, platformName, widget2Image, widget2ApplicationId } = req.body || {};
  const validLayouts = ['dual_2w3', 'dual_2w3_lyric', 'dual_2w2', 'spotify_clean', 'single_4line', 'led_idle'];
  const updates = {};

  if (profileLayout && validLayouts.includes(profileLayout)) {
    updates.profileLayout = profileLayout;
    updates.rpcMode = profileLayout === 'spotify_clean' ? 'spotify' : 'custom';
  }
  if (platformName !== undefined) updates.platformName = String(platformName).trim() || 'Spotify';
  if (widget2Image !== undefined) updates.widget2Image = String(widget2Image).trim();
  if (widget2ApplicationId !== undefined) updates.widget2ApplicationId = String(widget2ApplicationId).trim();

  saveRpcConfig(updates);
  addLog(`[Layout] Chuyển kiểu hiển thị -> ${rpcConfig.profileLayout}`);
  if (currentClient && currentClient.user) applyRPC(currentClient, { force: true, reason: 'quick_layout' });

  return res.json({ success: true, rpcConfig });
});

app.get('/api/recent-tracks', (req, res) => {
  res.json({ success: true, recentTracks: rpcConfig.recentTracks || [] });
});

app.post('/api/recent-tracks/delete', (req, res) => {
  const key = String(req.body?.key || '').toLowerCase().trim();
  const next = (rpcConfig.recentTracks || []).filter(item => ((item.spotifyTrackId || item.name || '').toLowerCase().trim()) !== key);
  saveRpcConfig({ recentTracks: next });
  res.json({ success: true, recentTracks: rpcConfig.recentTracks || [] });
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

  playbackPaused = false;
  pausedElapsedSec = seekTime;
  playbackStartTime = Date.now() - Math.round(seekTime * 1000);
  if (currentClient && currentClient.user) {
    applyRPC(currentClient, { force: true, reason: 'seek' });
  }
  notifyDashboardClients('seek');
  return res.json({ success: true, seekTime, playbackStartTime, serverNow: Date.now() });
});

// API Dong Bo Tuyet Doi Tu Spotify PC / Media Session (SMTC Bridge)
let inFlightSyncKey = '';
app.post('/api/spotify/sync-playback', async (req, res) => {
  try {
    const providedKey = req.headers['x-sync-key'] || req.body?.key || req.query?.key;
    if (providedKey !== SYNC_KEY) {
      return res.status(401).json({ success: false, error: 'Sai Secret Key (SYNC_KEY)' });
    }

    const body = req.body || {};
    const title = String(body.title || '').trim();
    const artist = String(body.artist || '').trim();
    const album = String(body.album || '').trim();
    const positionSec = Math.max(0, Number(body.positionSec) || 0);
    const durationSec = Math.max(0, Math.round(Number(body.durationSec) || 0));
    const isPlaying = body.isPlaying !== false && body.isPlaying !== 'false';
    const sourceApp = String(body.source || 'Spotify PC').trim();
    const now = Date.now();

    const wasConnected = (now - lastPcSyncAt) < 12000;
    lastPcSyncAt = now;
    lastPcSyncSource = sourceApp;

    // Neu nhan duoc clientSentAt tu Windows PC -> tinh chinh xac tung mili-giay do lech dong ho Android vs PC/Discord
    let clockSkewChanged = false;
    if (body.clientSentAt && Number(body.clientSentAt) > 1700000000000) {
      const measuredSkew = Number(body.clientSentAt) - now;
      if (Math.abs(measuredSkew) > 1200 && Math.abs(measuredSkew - discordServerClockOffsetMs) > 600) {
        discordServerClockOffsetMs = measuredSkew;
        clockSkewChanged = true;
        addLog(`[Clock Sync] Cân chỉnh lệch đồng hồ Termux vs PC: ${(measuredSkew / 1000).toFixed(2)}s`);
      }
    }

    if (!title) {
      if (clockSkewChanged && currentClient && currentClient.user) {
        applyRPC(currentClient, { force: true, reason: 'pc_clock_skew' });
      }
      if (!wasConnected) notifyDashboardClients('pc_sync_ping');
      return res.json({ success: true, synced: false, reason: 'empty_title' });
    }

    const normSimple = (s) => cleanTitleNoise(String(s || '')).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const currentNorm = normSimple(rpcConfig.name);
    const incomingNorm = normSimple(title);
    const sameTrack = Boolean(currentNorm && incomingNorm && (currentNorm === incomingNorm || currentNorm.includes(incomingNorm) || incomingNorm.includes(currentNorm)));

    // 1. Phat hien bai hat moi tu Spotify -> tu dong nhan dien ID, anh bia, lyric & khoa dung giay dang phat
    if (!sameTrack) {
      const reqKey = `${incomingNorm}|${normSimple(artist)}`;
      if (inFlightSyncKey === reqKey) {
        return res.json({ success: true, synced: false, pending: true });
      }
      inFlightSyncKey = reqKey;
      try {
        const cleanTitle = cleanTitleNoise(title) || title;
        const cleanArt = cleanArtistNoise(artist);
        const meta = await resolveSpotifyMetadata({ track: cleanTitle, artist: cleanArt, query: `${cleanTitle} ${cleanArt}`.trim() });
        const targetTrack = (meta && (meta.found || meta.metadataFound) && meta.trackName) ? meta.trackName : cleanTitle;
        const targetArtist = (meta && (meta.found || meta.metadataFound) && meta.artistName) ? meta.artistName : cleanArt;
        const targetDur = durationSec || meta?.durationSec || 217;

        let syncedLyrics = '';
        try {
          const lrc = await fetchSyncedLyrics(targetTrack, targetArtist, targetDur);
          if (lrc && lrc.syncedLyrics) syncedLyrics = lrc.syncedLyrics;
        } catch (e) {}

        const activeLayout = rpcConfig.profileLayout || 'dual_2w3';
        const cover = meta?.spotifyImage || meta?.previewImage || rpcConfig.largeImage || '';
        const updates = {
          rpcMode: activeLayout === 'spotify_clean' && meta?.found ? 'spotify' : 'custom',
          profileLayout: activeLayout,
          type: 'LISTENING',
          name: targetTrack,
          details: targetArtist,
          albumName: meta?.albumName || album || '',
          state: '♪♪♪',
          spotifyTrackId: meta?.trackId || '',
          spotifyAlbumId: meta?.albumId || '',
          spotifyArtistIds: meta?.artistIds || [],
          spotifyImage: meta?.spotifyImage || '',
          largeImage: cover,
          largeText: meta?.albumName || album || targetTrack,
          previewImage: meta?.previewImage || '',
          duration: targetDur,
          syncedLyrics,
          realtimeLyrics: Boolean(syncedLyrics),
          button1Label: meta?.spotifyUrl ? 'Nghe trên Spotify' : '',
          button1Url: meta?.spotifyUrl || '',
          startTimestamp: rpcConfig.startTimestamp || 1794022288011
        };

        const customStartMs = Date.now() - Math.round(positionSec * 1000);
        applyResolvedTrack(updates, 'PC-Spotify', customStartMs);
        if (!isPlaying) {
          playbackPaused = true;
          pausedElapsedSec = positionSec;
          if (currentClient && currentClient.user) applyRPC(currentClient, { force: true, reason: 'pc_pause' });
          notifyDashboardClients('pc_pause');
        }
        return res.json({ success: true, action: 'track_switched', name: updates.name, elapsed: positionSec, isPlaying });
      } finally {
        inFlightSyncKey = '';
      }
    }

    // 2. Cung bai hat: dong bo Play/Pause va do lech Timeline (> 0.45s)
    let changed = false;
    let action = 'in_sync';

    if (!isPlaying) {
      if (!playbackPaused || Math.abs(pausedElapsedSec - positionSec) > 0.6) {
        playbackPaused = true;
        pausedElapsedSec = positionSec;
        playbackStartTime = now - Math.round(positionSec * 1000);
        changed = true;
        action = 'paused';
      }
    } else {
      const wasPaused = playbackPaused;
      const currentPosMs = now - playbackStartTime;
      const targetPosMs = Math.round(positionSec * 1000);
      const driftMs = Math.abs(currentPosMs - targetPosMs);

      if (wasPaused || driftMs > 450) {
        playbackPaused = false;
        pausedElapsedSec = positionSec;
        playbackStartTime = now - targetPosMs;
        changed = true;
        action = wasPaused ? 'resumed' : 'realigned';
      }
    }

    if (changed || clockSkewChanged) {
      if (currentClient && currentClient.user) {
        applyRPC(currentClient, { force: true, reason: changed ? `pc_${action}` : 'pc_clock_skew' });
      }
      if (changed) notifyDashboardClients(`pc_${action}`);
    } else if (!wasConnected) {
      notifyDashboardClients('pc_sync_ping');
    }

    return res.json({
      success: true,
      action,
      name: rpcConfig.name,
      elapsed: syncPlaybackWindow(now).songElapsed,
      playbackPaused
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Stream SSE realtime cho Dashboard (cap nhat ngay lap tuc khi Spotify tua / doi bai / pause)
app.get('/api/lyrics/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  sseClients.add(res);
  const now = Date.now();
  const { duration, songElapsed } = syncPlaybackWindow(now);
  res.write(`data: ${JSON.stringify(buildLiveSyncPayload('hello', now, false))}\n\n`);

  const hb = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (e) {}
  }, 25000).unref();

  req.on('close', () => {
    clearInterval(hb);
    sseClients.delete(res);
  });
});

// API tìm kiếm lời bài hát tự động theo tên bài & ca sĩ
app.post('/api/lyrics/search', async (req, res) => {
  try {
    const track = req.body.track || rpcConfig.name;
    const artist = req.body.artist || rpcConfig.details;
    const dur = parseInt(req.body.duration, 10) || rpcConfig.duration || 0;
    const data = await fetchSyncedLyrics(track, artist, dur);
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
  const { syncedLyrics, duration, realtimeLyrics, loopPlayback, mergeShortLyrics, lyricOffsetSec } = req.body;
  const updates = {};
  if (syncedLyrics !== undefined) updates.syncedLyrics = syncedLyrics;
  if (duration !== undefined) updates.duration = parseInt(duration, 10) || 0;
  if (realtimeLyrics !== undefined) updates.realtimeLyrics = realtimeLyrics === true || realtimeLyrics === 'true';
  if (loopPlayback !== undefined) updates.loopPlayback = loopPlayback === true || loopPlayback === 'true';
  if (mergeShortLyrics !== undefined) updates.mergeShortLyrics = mergeShortLyrics === true || mergeShortLyrics === 'true';
  if (lyricOffsetSec !== undefined && !isNaN(parseFloat(lyricOffsetSec))) {
    updates.lyricOffsetSec = Math.max(-10, Math.min(10, Math.round(parseFloat(lyricOffsetSec) * 100) / 100));
  }

  saveRpcConfig(updates);
  if (currentClient && currentClient.user) {
    applyRPC(currentClient, { force: true, reason: 'lyrics_update' });
  }
  notifyDashboardClients('lyrics_update');
  return res.json({
    success: true,
    message: 'Đã cập nhật Lời & Đồng bộ!',
    linesCount: parsedLyrics.length,
    rpcLinesCount: rpcLyrics.length,
    mergeShortLyrics: rpcConfig.mergeShortLyrics !== false,
    lyricOffsetSec: Number(rpcConfig.lyricOffsetSec ?? 0.35)
  });
});

// API cập nhật cấu hình hoạt ảnh LED Idle cho Nametag
app.post('/api/idle/update', (req, res) => {
  const b = req.body || {};
  const updates = {};
  if (b.ledPreset !== undefined) updates.ledPreset = String(b.ledPreset).trim() || 'equalizer';
  if (b.ledType !== undefined) updates.ledType = String(b.ledType).trim() || 'PLAYING';
  if (b.ledHeader !== undefined) updates.ledHeader = String(b.ledHeader);
  if (b.ledTitle !== undefined) updates.ledTitle = String(b.ledTitle);
  if (b.ledImage !== undefined) updates.ledImage = String(b.ledImage).trim();
  if (b.ledIntervalSec !== undefined && !isNaN(parseFloat(b.ledIntervalSec))) {
    updates.ledIntervalSec = Math.max(4.2, Math.min(60, Math.round(parseFloat(b.ledIntervalSec) * 10) / 10));
  }
  if (b.ledShowW2 !== undefined) updates.ledShowW2 = b.ledShowW2 === true || b.ledShowW2 === 'true';
  if (b.autoIdleOnPause !== undefined) updates.autoIdleOnPause = b.autoIdleOnPause === true || b.autoIdleOnPause === 'true';
  if (b.ledFrames !== undefined) updates.ledFrames = String(b.ledFrames);
  if (b.activate === true || b.activate === 'true') {
    updates.profileLayout = 'led_idle';
    updates.rpcMode = 'custom';
  }

  saveRpcConfig(updates);
  addLog(`[LED Idle] Đã cập nhật hoạt ảnh Nametag (Nhịp ${rpcConfig.ledIntervalSec || 5}s, Active=${isLedIdleActive()})`);
  if (currentClient && currentClient.user) {
    applyRPC(currentClient, { force: true, reason: 'led_idle_update' });
  }
  notifyDashboardClients('led_idle_update');
  return res.json({ success: true, message: 'Đã cập nhật LED Animation lên Nametag!', rpcConfig });
});

// API lấy trạng thái tiến trình và lời bài hát thời gian thực (Live Timeline & Lyrics)
app.get('/api/lyrics/live', (req, res) => {
  res.json(buildLiveSyncPayload('live', Date.now(), true));
});

// --- API QUAN LY PRESET VINH VIEN TREN SERVER (WIDGET-PRESETS.JSON) ---
app.get('/api/presets', (req, res) => {
  return res.json({ success: true, presets: loadServerPresets() });
});

app.post('/api/presets', (req, res) => {
  try {
    const body = req.body || {};
    const current = loadServerPresets();
    if (body.presets && typeof body.presets === 'object' && !Array.isArray(body.presets)) {
      const merged = body.replaceAll ? {} : { ...current };
      for (const [k, v] of Object.entries(body.presets)) {
        const keyName = String(k || '').trim();
        if (keyName && v && typeof v === 'object') {
          merged[keyName] = normalizePresetObject(v);
        }
      }
      const saved = saveServerPresets(merged);
      addLog(`[Preset] Đã đồng bộ ${Object.keys(saved).length} Preset lên server`);
      return res.json({ success: true, presets: saved });
    }
    const presetName = String(body.name || '').trim();
    if (!presetName || !body.preset || typeof body.preset !== 'object') {
      return res.status(400).json({ success: false, error: 'Thiếu tên hoặc dữ liệu Preset' });
    }
    const next = { ...current, [presetName]: normalizePresetObject(body.preset) };
    const saved = saveServerPresets(next);
    addLog(`[Preset] Đã lưu Preset "${presetName}"`);
    return res.json({ success: true, name: presetName, presets: saved });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/presets/delete', (req, res) => {
  try {
    const presetName = String(req.body?.name || '').trim();
    if (!presetName) return res.status(400).json({ success: false, error: 'Thiếu tên Preset cần xóa' });
    if (presetName === 'Lamia (Mặc định)' || presetName === 'Ex Nihilo (Mặc định)') {
      return res.status(400).json({ success: false, error: 'Không thể xóa Preset mặc định!' });
    }
    const next = loadServerPresets();
    delete next[presetName];
    const saved = saveServerPresets(next);
    addLog(`[Preset] Đã xóa Preset "${presetName}"`);
    return res.json({ success: true, presets: saved });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/presets/apply', (req, res) => {
  try {
    const body = req.body || {};
    const presets = loadServerPresets();
    const rawPreset = (body.preset && typeof body.preset === 'object')
      ? body.preset
      : (body.name && presets[body.name] ? presets[body.name] : null);
    if (!rawPreset) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy dữ liệu Preset để nạp' });
    }
    const norm = normalizePresetObject(rawPreset);
    if (!norm.name) {
      return res.status(400).json({ success: false, error: 'Preset thiếu tên bài hát (name)' });
    }
    const updates = {
      ...norm,
      startTimestamp: rpcConfig.startTimestamp || 1794022288011
    };
    applyResolvedTrack(updates, body.name ? `Preset:${body.name}` : 'Preset');
    return res.json({ success: true, message: `Đã nạp & áp dụng Preset "${body.name || updates.name}" lên Discord!`, rpcConfig, recentTracks: rpcConfig.recentTracks || [] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/update-config', async (req, res) => {
  const providedKey = req.headers['x-sync-key'] || req.body.key || req.query.key;
  if (!providedKey || providedKey !== SYNC_KEY) {
    return res.status(401).json({ success: false, error: 'Sai Secret Key (SYNC_KEY)' });
  }

  let rawArtistIds = rpcConfig.spotifyArtistIds || [];
  if (req.body.spotifyArtistIds !== undefined) {
    rawArtistIds = Array.isArray(req.body.spotifyArtistIds)
      ? req.body.spotifyArtistIds
      : String(req.body.spotifyArtistIds).split(',').map(s => s.trim()).filter(Boolean);
  }

  const nextLayout = req.body.profileLayout || rpcConfig.profileLayout || 'dual_2w3';
  const updates = {
    applicationId: req.body.applicationId || rpcConfig.applicationId,
    rpcMode: req.body.rpcMode || (nextLayout === 'spotify_clean' ? 'spotify' : 'custom'),
    profileLayout: nextLayout,
    platformName: req.body.platformName !== undefined ? req.body.platformName : (rpcConfig.platformName || 'Spotify'),
    widget2Image: req.body.widget2Image !== undefined ? String(req.body.widget2Image).trim() : (rpcConfig.widget2Image || ''),
    type: req.body.type || rpcConfig.type,
    name: req.body.name || rpcConfig.name,
    details: req.body.details !== undefined ? req.body.details : rpcConfig.details,
    albumName: req.body.albumName !== undefined ? req.body.albumName : rpcConfig.albumName,
    state: req.body.state !== undefined ? req.body.state : rpcConfig.state,
    showTimestamp: req.body.showTimestamp === undefined ? rpcConfig.showTimestamp : (req.body.showTimestamp === 'true' || req.body.showTimestamp === true),
    spotifyTrackId: req.body.spotifyTrackId !== undefined ? String(req.body.spotifyTrackId).trim() : rpcConfig.spotifyTrackId,
    spotifyAlbumId: req.body.spotifyAlbumId !== undefined ? String(req.body.spotifyAlbumId).trim() : rpcConfig.spotifyAlbumId,
    spotifyArtistIds: rawArtistIds,
    spotifyImage: req.body.spotifyImage !== undefined ? String(req.body.spotifyImage).trim() : rpcConfig.spotifyImage,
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
    loopPlayback: req.body.loopPlayback !== undefined ? (req.body.loopPlayback === 'true' || req.body.loopPlayback === true) : rpcConfig.loopPlayback,
    mergeShortLyrics: req.body.mergeShortLyrics !== undefined ? (req.body.mergeShortLyrics === 'true' || req.body.mergeShortLyrics === true) : rpcConfig.mergeShortLyrics,
    lyricOffsetSec: req.body.lyricOffsetSec !== undefined && !isNaN(parseFloat(req.body.lyricOffsetSec))
      ? Math.max(-10, Math.min(10, Math.round(parseFloat(req.body.lyricOffsetSec) * 100) / 100))
      : rpcConfig.lyricOffsetSec,
    previewImage: req.body.previewImage !== undefined ? String(req.body.previewImage).trim() : rpcConfig.previewImage
  };

  // Neu doi bai hat moi ma chua co Spotify ID -> tu dong tim Spotify ID & artwork chuan
  const trackChanged = updates.name && updates.name !== rpcConfig.name && !req.body.spotifyTrackId;
  if (!updates.spotifyTrackId || trackChanged) {
    try {
      const autoRes = await resolveSpotifyMetadata({ track: updates.name, artist: updates.details });
      if (autoRes && (autoRes.found || autoRes.metadataFound)) {
        updates.spotifyTrackId = autoRes.trackId || '';
        updates.spotifyAlbumId = autoRes.albumId || '';
        updates.spotifyArtistIds = autoRes.artistIds || [];
        updates.spotifyImage = autoRes.spotifyImage || '';
        if (autoRes.albumName && !updates.albumName) updates.albumName = autoRes.albumName;
        if (!updates.largeImage || trackChanged) updates.largeImage = autoRes.spotifyImage || autoRes.previewImage || updates.largeImage;
        if (trackChanged && autoRes.durationSec) updates.duration = autoRes.durationSec;
        addLog(`[Auto-ID] Tự động nhận diện "${updates.name}": ${autoRes.trackId || 'Fallback Art'}`);
      }
    } catch (e) {}
  } else if (updates.spotifyTrackId && updates.spotifyTrackId !== rpcConfig.spotifyTrackId) {
    try {
      const enriched = await enrichSpotifyTrackById(updates.spotifyTrackId);
      if (enriched && enriched.found) {
        if (!updates.spotifyAlbumId) updates.spotifyAlbumId = enriched.albumId || '';
        if (!updates.spotifyArtistIds?.length) updates.spotifyArtistIds = enriched.artistIds || [];
        if (!updates.spotifyImage) updates.spotifyImage = enriched.spotifyImage || '';
      }
    } catch (e) {}
  }

  pushRecentTrack(updates);
  saveRpcConfig(updates);
  addLog(`[Cấu hình] Đã cập nhật Widget (${updates.profileLayout}): "${updates.name}"`);

  if (currentClient && currentClient.user) {
    applyRPC(currentClient, { force: true, reason: 'update_config' });
    return res.json({ success: true, message: 'Đã cập nhật Widget lên Discord ngay lập tức!', rpcConfig });
  } else {
    return res.json({ success: true, message: 'Đã lưu cấu hình (Đang chờ tài khoản kết nối).', rpcConfig });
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
        .layout-pills {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 12px;
        }
        .layout-pill {
          background: #2b2d31;
          color: #dbdee1;
          border: 1px solid #3f4147;
          padding: 7px 12px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.15s ease;
        }
        .layout-pill:hover {
          border-color: #5865f2;
        }
        .layout-pill.active {
          background: #5865f2;
          color: #ffffff;
          border-color: #5865f2;
        }
        .quick-tracks-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
          gap: 8px;
          margin-top: 10px;
        }
        .track-chip {
          display: flex;
          align-items: center;
          gap: 10px;
          background: #1e1f22;
          border: 1px solid #35373e;
          border-radius: 8px;
          padding: 8px;
          cursor: pointer;
          transition: all 0.15s ease;
          position: relative;
        }
        .track-chip:hover {
          border-color: #1DB954;
          background: #26282e;
        }
        .track-chip.active {
          border-color: #23a55a;
          background: rgba(35, 165, 90, 0.12);
        }
        .track-chip img {
          width: 40px;
          height: 40px;
          border-radius: 6px;
          object-fit: cover;
          flex-shrink: 0;
        }
        .track-chip-del {
          background: transparent;
          border: none;
          color: #949ba4;
          font-size: 12px;
          cursor: pointer;
          padding: 2px 5px;
        }
        .track-chip-del:hover {
          color: #f23f43;
        }
        .alt-matches {
          margin-top: 10px;
          display: none;
          gap: 8px;
          flex-direction: column;
          background: #1e1f22;
          border: 1px solid #35373e;
          border-radius: 8px;
          padding: 10px;
        }
        .alt-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 6px 8px;
          border-radius: 6px;
          background: #2b2d31;
          cursor: pointer;
        }
        .alt-item:hover {
          background: #35373e;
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
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            <span id="pcSyncBadge" class="badge badge-wait" style="font-size:12px;">⚪ Spotify PC Sync: Đang chờ</span>
            ${botStatus.isLoggedIn 
              ? '<span class="badge badge-live">● Đang phát: ' + botStatus.userTag + '</span>' 
              : '<span class="badge badge-wait">⏳ Đang chờ Token...</span>'}
          </div>
        </div>

        <!-- Khung xem trước trực quan + Chuyển nhanh chế độ -->
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <label style="margin:0;">Mô phỏng hiển thị trên Discord (Live Preview):</label>
            <span id="pvNameplate" style="font-size:12px; background:#1e1f22; border:1px solid #35373e; padding:4px 10px; border-radius:20px; color:#dbdee1;">
              Thẻ tên: <b style="color:#23a55a;">🎵</b> <span id="pvNameplateText">${rpcConfig.name}</span> <span id="pvNameplatePlus" style="color:#949ba4;">${(rpcConfig.profileLayout || 'dual_2w3').startsWith('dual_') ? '+1' : ''}</span>
            </span>
          </div>

          <div class="preview-box">
            <img id="pvImage" class="preview-img" src="${rpcConfig.previewImage || (rpcConfig.largeImage && rpcConfig.largeImage.startsWith('spotify:') ? 'https://i.scdn.co/image/' + rpcConfig.largeImage.slice(8) : (rpcConfig.largeImage || ''))}" onerror="this.src='https://assets-global.website-files.com/6257adef93867e50d84d30e2/636e0a6a49cf127bf92de1e2_icon_clyde_blurple_RGB.png'" />
            <div class="preview-info">
              <div id="pvType" class="preview-type">${rpcConfig.profileLayout === 'spotify_clean' ? '🟢 Listening to Spotify' : 'Listening to ' + (rpcConfig.platformName || 'Spotify')}</div>
              <div id="pvName" class="preview-name">${rpcConfig.name}</div>
              <div id="pvDetails" class="preview-details">${rpcConfig.details || ''}</div>
              <div id="pvState" class="preview-state">♪♪♪</div>
              <div id="pvTimeline" class="pv-timeline-container">
                <span id="pvTimeElapsed" class="pv-time">0:00</span>
                <div class="pv-progress-bar"><div id="pvProgressFill" class="pv-progress-fill" style="background:#ffffff;"></div></div>
                <span id="pvTimeTotal" class="pv-time">0:00</span>
              </div>
              <div id="pvSingleAccRow" style="margin-top:6px; font-size:12px; color:#23a55a; font-weight:bold; display:${rpcConfig.profileLayout === 'single_4line' ? 'block' : 'none'};">${formatAccumulatedTime(rpcConfig.startTimestamp || 1794022288011)}</div>
              <div id="pvBtn1" class="preview-btn" style="${rpcConfig.button1Label ? '' : 'display:none;'}">${rpcConfig.button1Label || 'Nút bấm'}</div>
            </div>
          </div>

          <!-- Preview Widget 2 (Chi hien thi o che do 2W-3 / 2W-2: Chi ten bai hat, anh nen, thoi gian) -->
          <div id="pvWidget2Box" class="preview-box" style="margin-top:8px; padding:10px 14px; background:#2b2d31; display:${(rpcConfig.profileLayout || 'dual_2w3').startsWith('dual_') ? 'flex' : 'none'};">
            <img id="pvWidget2Image" class="preview-img" style="width:52px; height:52px;" src="${rpcConfig.widget2Image || rpcConfig.previewImage || (rpcConfig.largeImage && rpcConfig.largeImage.startsWith('spotify:') ? 'https://i.scdn.co/image/' + rpcConfig.largeImage.slice(8) : (rpcConfig.largeImage || ''))}" onerror="this.src='https://assets-global.website-files.com/6257adef93867e50d84d30e2/636e0a6a49cf127bf92de1e2_icon_clyde_blurple_RGB.png'" />
            <div class="preview-info">
              <div id="pvWidget2Name" class="preview-name" style="font-size:14px;">${rpcConfig.name}</div>
              <div id="pvWidget2Time" style="margin-top:4px; font-size:12px; color:#23a55a; font-weight:bold; font-family:monospace;">${formatAccumulatedTime(rpcConfig.startTimestamp || 1794022288011)}</div>
            </div>
          </div>

          <!-- Chuyen nhanh kieu trinh bay 1-Click -->
          <div class="layout-pills">
            <button type="button" class="layout-pill ${(rpcConfig.profileLayout || 'dual_2w3') === 'dual_2w3' ? 'active' : ''}" data-layout="dual_2w3" onclick="switchQuickLayout('dual_2w3')">✨ 2W-3 · 2 Widget Tách Biệt</button>
            <button type="button" class="layout-pill ${rpcConfig.profileLayout === 'dual_2w3_lyric' ? 'active' : ''}" data-layout="dual_2w3_lyric" onclick="switchQuickLayout('dual_2w3_lyric')">📝 2W-3 Lyric · Lời Sạch Ở Thẻ Tên</button>
            <button type="button" class="layout-pill ${rpcConfig.profileLayout === 'dual_2w2' ? 'active' : ''}" data-layout="dual_2w2" onclick="switchQuickLayout('dual_2w2')">🟢 2W-2 · SpotifyRPC + 555h</button>
            <button type="button" class="layout-pill ${rpcConfig.profileLayout === 'spotify_clean' ? 'active' : ''}" data-layout="spotify_clean" onclick="switchQuickLayout('spotify_clean')">🎧 Spotify Clean (1 Thẻ)</button>
            <button type="button" class="layout-pill ${rpcConfig.profileLayout === 'single_4line' ? 'active' : ''}" data-layout="single_4line" onclick="switchQuickLayout('single_4line')">🎵 Single 4-Line (1 Thẻ)</button>
            <button type="button" class="layout-pill ${rpcConfig.profileLayout === 'led_idle' ? 'active' : ''}" data-layout="led_idle" onclick="switchQuickLayout('led_idle')">📺 LED Idle (Nametag)</button>
          </div>

          <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <input type="text" id="inpWidget2ImageQuick" placeholder="Ảnh nền riêng cho Widget 2 (để trống = tự theo ảnh bìa bài hát)..." value="${rpcConfig.widget2Image || ''}" style="flex:1; margin-bottom:0; padding:8px 10px; font-size:12px;" />
            <button type="button" id="btnApplyWidget2Bg" class="btn-sm" style="background:#3f4147; color:#fff;">🖼️ Đặt Ảnh Nền W2</button>
          </div>
        </div>

        <!-- CHUYỂN BÀI NHANH & NHẬN DIỆN THÔNG MINH ĐA NGUỒN -->
        <div class="card card-magic" style="border-color: #1DB954;">
          <h3 style="margin-top: 0; color: #1DB954; display: flex; align-items: center; gap: 8px;">
            ⚡ Nhận Diện & Chuyển Bài Hát Nhanh (1-Click Switcher)
          </h3>
          <p style="color: var(--text-muted); font-size: 13px; margin-bottom: 12px;">
            Nhập <b>Tên bài hát - Ca sĩ</b> hoặc dán link <b>YouTube / Spotify / SoundCloud</b>. Hệ thống tự lọc nhiễu tiêu đề, đối chiếu iTunes/Deezer/Stats.fm và tự nạp lời LRCLIB.
          </p>

          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            <input type="text" id="spotifyQueryInput" placeholder="Nhập tên bài hát (VD: Wildfire - HOYO-MiX) hoặc dán link YouTube / Spotify..." style="flex: 1; margin-bottom: 0;" />
            <button type="button" id="btnResolveSpotify" class="btn-magic" style="background: #1DB954;">🔍 Tìm & Đổi Bài Ngay</button>
          </div>
          <div style="margin-top: 8px; display: flex; gap: 16px; align-items: center; flex-wrap: wrap;">
            <label style="text-transform: none; font-size: 12px; cursor: pointer;">
              <input type="checkbox" id="chkSpotifyAutoApply" checked style="width: auto; margin-right: 6px; vertical-align: middle;" />
              Tự động áp dụng lên Discord &amp; tìm lời LRCLIB ngay
            </label>
            <span id="spotifyResolveResult" style="font-size: 12px; color: #1DB954; font-family: monospace;">
              ${rpcConfig.spotifyTrackId ? 'ID hiện tại: ' + rpcConfig.spotifyTrackId : 'Sẵn sàng nhận diện'}
            </span>
          </div>

          <!-- Gợi ý các phiên bản khớp khác (bấm 1-click để đổi nếu #1 chưa đúng ý) -->
          <div id="altMatchesBox" class="alt-matches"></div>

          <!-- Kệ bài hát gần đây: 1 click chuyển bài ngay -->
          <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.08);">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <label style="margin:0;">🎵 Bài Hát Gần Đây (Bấm 1-Click để chuyển ngay):</label>
            </div>
            <div id="recentTracksGrid" class="quick-tracks-grid"></div>
          </div>

          <!-- Tùy chọn phụ tách link trực tiếp -->
          <details style="margin-top:12px;">
            <summary style="cursor:pointer; font-size:12px; color:#949ba4;">🔗 Dùng trình bóc link trực tiếp (nếu muốn giữ nguyên metadata gốc YouTube/SoundCloud)</summary>
            <div style="display: flex; gap: 10px; flex-wrap: wrap; margin-top:8px;">
              <input type="text" id="musicUrlInput" placeholder="Dán link YouTube, YouTube Music hoặc Spotify..." style="flex: 1; margin-bottom: 0;" />
              <button type="button" id="btnParseMusic" class="btn-magic">⚡ Đổi Theo Link</button>
            </div>
            <label style="text-transform: none; font-size: 12px; cursor: pointer; display:inline-block; margin-top:6px;">
              <input type="checkbox" id="chkAutoApply" checked style="width: auto; margin-right: 6px; vertical-align: middle;" />
              Tự động áp dụng lên Discord ngay
            </label>
          </details>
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
              <label class="toggle-label" title="Tự động ghép các câu hát ngắn sát nhau (< 4s) trên Discord để không bị Discord bỏ sót câu">
                <input type="checkbox" id="chkMergeShortLyrics" ${rpcConfig.mergeShortLyrics !== false ? 'checked' : ''} />
                🧩 Gộp câu ngắn Discord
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

            <!-- Các nút điều khiển tua & đồng bộ lyric -->
            <div class="player-controls">
              <button type="button" class="btn-ctrl" id="btnRewind10" title="Tua lùi 10 giây">⏪ -10s</button>
              <button type="button" class="btn-ctrl btn-replay" id="btnRestartSong" title="Phát lại bài hát từ đầu">🔄 Về 0:00</button>
              <button type="button" class="btn-ctrl" id="btnForward10" title="Tua tiến 10 giây">⏩ +10s</button>
              <button type="button" class="btn-ctrl" id="btnOffsetMinus" title="Phát lời lên Discord chậm lại 0.5 giây">⏱️ Lời -0.5s</button>
              <span id="lyricOffsetBadge" class="badge-mini" style="font-family:monospace; cursor:pointer;" title="Bấm để đưa về mặc định +0.35s">Bù trễ Discord: +${Number(rpcConfig.lyricOffsetSec ?? 0.35)}s</span>
              <button type="button" class="btn-ctrl" id="btnOffsetPlus" title="Phát lời lên Discord sớm hơn 0.5 giây">⏱️ Lời +0.5s</button>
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

        <!-- XƯỞNG HOẠT ẢNH LED IDLE CHO NAMETAG DISCORD -->
        <div class="card" style="border: 1px solid #00f0ff; background: linear-gradient(145deg, rgba(0, 240, 255, 0.06), rgba(88, 101, 242, 0.05));">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <h3 style="margin: 0; color: #00e5ff;">📺 Hoạt Ảnh LED Idle Trên Nametag Discord</h3>
            <label style="cursor:pointer; font-size:12px; color:#dbdee1; margin:0; text-transform:none;">
              <input type="checkbox" id="chkAutoIdleOnPause" ${rpcConfig.autoIdleOnPause === true ? 'checked' : ''} style="width:auto; vertical-align:middle; margin-right:5px;" />
              💤 Tự chuyển sang LED Idle khi Spotify Pause
            </label>
          </div>
          <p style="color: var(--text-muted); font-size: 13px; margin-top: 0;">
            Chạy hoạt ảnh chuỗi LED trực tiếp lên <b>Thẻ tên (Nametag)</b> qua <code>status_display_type = 1</code>. Nhịp tối thiểu <code>4.2s/khung</code> để luân chuyển mượt 24/7 mà không bị Discord nuốt frame. Hỗ trợ biến động: <code>{TIME}</code>, <code>{DATE}</code>, <code>{UPTIME}</code>.
          </p>

          <div class="layout-pills" style="margin-top: 8px; margin-bottom: 12px;">
            <button type="button" class="layout-pill ${rpcConfig.ledPreset === 'equalizer' ? 'active' : ''}" data-led-preset="equalizer" onclick="selectLedPreset('equalizer')">🎹 Sóng Equalizer</button>
            <button type="button" class="layout-pill ${rpcConfig.ledPreset === 'scanner' ? 'active' : ''}" data-led-preset="scanner" onclick="selectLedPreset('scanner')">📡 Thanh Quét Scanner</button>
            <button type="button" class="layout-pill ${rpcConfig.ledPreset === 'clock_pulse' ? 'active' : ''}" data-led-preset="clock_pulse" onclick="selectLedPreset('clock_pulse')">🕒 Đồng Hồ LED ({TIME})</button>
            <button type="button" class="layout-pill ${rpcConfig.ledPreset === 'cyber_marquee' ? 'active' : ''}" data-led-preset="cyber_marquee" onclick="selectLedPreset('cyber_marquee')">🌆 Cyber Blink</button>
            <button type="button" class="layout-pill ${rpcConfig.ledPreset === 'notes_wave' ? 'active' : ''}" data-led-preset="notes_wave" onclick="selectLedPreset('notes_wave')">🎵 Sóng Nốt Nhạc</button>
          </div>

          <div class="grid-2">
            <div>
              <label>Kiểu Hoạt Động LED (Icon Nametag):</label>
              <select id="inpLedType">
                <option value="PLAYING" ${(rpcConfig.ledType || 'PLAYING') === 'PLAYING' ? 'selected' : ''}>🎮 PLAYING (Chơi game)</option>
                <option value="LISTENING" ${rpcConfig.ledType === 'LISTENING' ? 'selected' : ''}>🎧 LISTENING (Nốt nhạc xanh)</option>
                <option value="WATCHING" ${rpcConfig.ledType === 'WATCHING' ? 'selected' : ''}>📺 WATCHING (Màn hình xanh)</option>
                <option value="COMPETING" ${rpcConfig.ledType === 'COMPETING' ? 'selected' : ''}>🏆 COMPETING (Cúp)</option>
              </select>
            </div>
            <div>
              <label>Tốc Độ Đổi Khung (giây/frame, tối thiểu 4.2s):</label>
              <input type="number" id="inpLedIntervalSec" min="4.2" max="60" step="0.1" value="${Math.max(4.2, parseFloat(rpcConfig.ledIntervalSec) || 5.0)}" />
            </div>
          </div>

          <div class="grid-2">
            <div>
              <label>Tên Ứng Dụng LED (Header):</label>
              <input type="text" id="inpLedHeader" placeholder="VD: Standby / Always-On LED" value="${rpcConfig.ledHeader || 'Standby'}" />
            </div>
            <div>
              <label>Tiêu Đề Trong Profile Card:</label>
              <input type="text" id="inpLedTitle" placeholder="VD: LED Matrix Idle" value="${rpcConfig.ledTitle || 'LED Matrix Idle'}" />
            </div>
          </div>

          <div class="grid-2">
            <div>
              <label>Ảnh Nền / GIF LED Riêng (URL ngoài hoặc asset key):</label>
              <input type="text" id="inpLedImage" placeholder="Để trống = lấy ảnh bài hiện tại" value="${rpcConfig.ledImage || ''}" />
            </div>
            <div style="display:flex; align-items:center; padding-top:16px;">
              <label style="cursor:pointer; font-size:13px; text-transform:none;">
                <input type="checkbox" id="chkLedShowW2" ${rpcConfig.ledShowW2 === true ? 'checked' : ''} style="width:auto; vertical-align:middle; margin-right:6px;" />
                Hiện thêm Widget 2 (+1) khi đang bật LED Idle
              </label>
            </div>
          </div>

          <label>Danh Sách Các Khung Animation (Mỗi dòng = 1 khung phát tuần tự lên Nametag):</label>
          <textarea id="taLedFrames" rows="4" style="width:100%; font-family:monospace; font-size:13px;" placeholder="▁ ▂ ▄ ▆ █ ▆ ▄ ▂ ▁&#10;▃ ▅ █ ▇ ▅ ▃ ▆ █ ▄"></textarea>

          <div class="btn-row" style="margin-top: 8px; margin-bottom: 0;">
            <button type="button" id="btnApplyLedIdle" class="btn-submit" style="margin-top:0; background: linear-gradient(90deg, #00b8d4, #5865f2);">📺 Bật &amp; Phát LED Animation Lên Nametag Ngay</button>
          </div>
        </div>

        <!-- KHU VỰC QUẢN LÝ PRESET VĨNH VIỄN -->
        <div class="card" style="border: 1px solid #5865f2;">
          <h3 style="margin-top: 0; color: #5865f2;">📁 Bộ Quản Lý Preset (Lưu trữ vĩnh viễn không sợ mất)</h3>
          <p style="color: var(--text-muted); font-size: 13px;">
            Mọi cấu hình bài hát (Layout 2W-3/2W-2, ảnh riêng Widget 2, Lyric LRC, Timeline, Spotify ID) được lưu đồng bộ trên cả Server (<code>widget-presets.json</code>) lẫn trình duyệt. Bấm <b>Nạp Preset Này</b> sẽ áp dụng ngay lên Discord.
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
                <label>Kiểu Thẻ Profile:</label>
                <select id="inpProfileLayout" name="profileLayout" onchange="document.getElementById('inpRpcMode').value = this.value === 'spotify_clean' ? 'spotify' : 'custom'; updateLivePreview();">
                  <option value="dual_2w3" ${(rpcConfig.profileLayout || 'dual_2w3') === 'dual_2w3' ? 'selected' : ''}>✨ 2W-3 · 2 Widget Tách Biệt (Lyric + Slider 1s &amp; Tên + Ảnh + 555h)</option>
                  <option value="dual_2w3_lyric" ${rpcConfig.profileLayout === 'dual_2w3_lyric' ? 'selected' : ''}>📝 2W-3 Lyric · Giống 2W-3 + Hiện Chỉ Lyric Ở Thẻ Tên</option>
                  <option value="dual_2w2" ${rpcConfig.profileLayout === 'dual_2w2' ? 'selected' : ''}>🟢 2W-2 · SpotifyRPC Slider 1s + Widget 2 (555h)</option>
                  <option value="spotify_clean" ${rpcConfig.profileLayout === 'spotify_clean' ? 'selected' : ''}>🎧 1 Thẻ Spotify Native (Thanh trượt 1s/lần + Đồng hồ ghép)</option>
                  <option value="single_4line" ${rpcConfig.profileLayout === 'single_4line' ? 'selected' : ''}>🎵 1 Thẻ Tách 4 Dòng + Đồng Hồ Xanh 555h (Progress Text 5s)</option>
                  <option value="led_idle" ${rpcConfig.profileLayout === 'led_idle' ? 'selected' : ''}>📺 LED Idle · Animation Đèn LED Ở Thẻ Tên (Nametag)</option>
                </select>
                <input type="hidden" id="inpRpcMode" name="rpcMode" value="${rpcConfig.rpcMode || 'custom'}" />
              </div>
              <div>
                <label>Tên Nền Tảng / Header (Listening to ...):</label>
                <input type="text" id="inpPlatformName" name="platformName" placeholder="VD: Spotify / YouTube Music" value="${rpcConfig.platformName || 'Spotify'}" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Ảnh Nền Riêng Cho Widget 2 (Tùy chọn):</label>
                <input type="text" id="inpWidget2Image" name="widget2Image" placeholder="Để trống = dùng ảnh bìa bài hát" value="${rpcConfig.widget2Image || ''}" />
              </div>
              <div>
                <label>Spotify Track ID (Tự động hoặc nhập tay):</label>
                <input type="text" id="inpSpotifyTrackId" name="spotifyTrackId" placeholder="VD: 616SbqaHgfOlrHV9KfrKi1" value="${rpcConfig.spotifyTrackId || ''}" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Tên Album (Album Name):</label>
                <input type="text" id="inpAlbumName" name="albumName" placeholder="VD: Let There Be Laughter" value="${rpcConfig.albumName || ''}" />
              </div>
              <div>
                <label>Spotify Album ID:</label>
                <input type="text" id="inpSpotifyAlbumId" name="spotifyAlbumId" placeholder="VD: 6IR9yubTDgxoRwgRRZoBPh" value="${rpcConfig.spotifyAlbumId || ''}" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Spotify Image Asset (spotify:...):</label>
                <input type="text" id="inpSpotifyImage" name="spotifyImage" placeholder="VD: spotify:ab67616d..." value="${rpcConfig.spotifyImage || ''}" />
              </div>
              <div>
                <label>Chú thích ảnh bìa (Large Text):</label>
                <input type="text" id="inpLargeTextQuick" placeholder="Tự động theo Album" value="${rpcConfig.largeText || ''}" oninput="document.getElementById('inpImageText').value = this.value" />
              </div>
            </div>

            <div class="grid-2">
              <div>
                <label>Spotify Artist IDs (Ngăn cách dấu phẩy):</label>
                <input type="text" id="inpSpotifyArtistIds" name="spotifyArtistIds" placeholder="VD: 2YvlK6lKiKVjXxsjvNbnqg, ..." value="${Array.isArray(rpcConfig.spotifyArtistIds) ? rpcConfig.spotifyArtistIds.join(', ') : (rpcConfig.spotifyArtistIds || '')}" />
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
                <label>Tên Bài Hát (Name):</label>
                <input type="text" id="inpName" name="name" value="${rpcConfig.name}" required />
              </div>
              <div>
                <label>Ca sĩ / Nghệ sĩ (Details):</label>
                <input type="text" id="inpDetails" name="details" placeholder="VD: HOYO-MiX, MIREI" value="${rpcConfig.details || ''}" />
              </div>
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
                  <label style="cursor: pointer; font-size: 13px;">
                    <input type="checkbox" id="inpMergeShortLyrics" name="mergeShortLyrics" value="true" ${rpcConfig.mergeShortLyrics !== false ? 'checked' : ''} style="width: auto; vertical-align: middle;" />
                    Gộp câu ngắn Discord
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
        const serverPresetsSeed = ${JSON.stringify(loadServerPresets()).replace(/</g, '\\u003c')};
        let presetsCache = null;

        function normalizeClientPreset(raw) {
          const d = raw || {};
          const nextLayout = d.profileLayout || 'dual_2w3';
          const rawArtists = Array.isArray(d.spotifyArtistIds)
            ? d.spotifyArtistIds.join(', ')
            : String(d.spotifyArtistIds || '');
          const off = d.lyricOffsetSec !== undefined ? parseFloat(d.lyricOffsetSec) : 0.35;
          return {
            rpcMode: d.rpcMode || (nextLayout === 'spotify_clean' ? 'spotify' : 'custom'),
            profileLayout: nextLayout,
            platformName: d.platformName !== undefined ? d.platformName : 'Spotify',
            widget2Image: d.widget2Image !== undefined ? String(d.widget2Image).trim() : '',
            albumName: d.albumName || '',
            spotifyTrackId: d.spotifyTrackId || '',
            spotifyAlbumId: d.spotifyAlbumId || '',
            spotifyArtistIds: rawArtists,
            spotifyImage: d.spotifyImage || '',
            name: d.name || '',
            type: d.type || 'LISTENING',
            details: d.details || '',
            state: d.state !== undefined ? d.state : '♪♪♪',
            largeImage: d.largeImage || '',
            largeText: d.largeText || '',
            previewImage: d.previewImage || '',
            button1Label: d.button1Label || '',
            button1Url: d.button1Url || '',
            button2Label: d.button2Label || '',
            button2Url: d.button2Url || '',
            duration: parseInt(d.duration, 10) || 217,
            syncedLyrics: d.syncedLyrics !== undefined ? String(d.syncedLyrics) : '',
            realtimeLyrics: d.realtimeLyrics !== false && d.realtimeLyrics !== 'false',
            loopPlayback: d.loopPlayback !== false && d.loopPlayback !== 'false',
            mergeShortLyrics: d.mergeShortLyrics !== false && d.mergeShortLyrics !== 'false',
            lyricOffsetSec: !isNaN(off) ? Math.max(-10, Math.min(10, Math.round(off * 100) / 100)) : 0.35,
            ledPreset: d.ledPreset || 'equalizer',
            ledType: d.ledType || 'PLAYING',
            ledHeader: d.ledHeader !== undefined ? d.ledHeader : 'Standby',
            ledTitle: d.ledTitle !== undefined ? d.ledTitle : 'LED Matrix Idle',
            ledImage: d.ledImage || '',
            ledIntervalSec: Math.max(4.2, Math.min(60, parseFloat(d.ledIntervalSec) || 5.0)),
            ledShowW2: d.ledShowW2 === true || d.ledShowW2 === 'true',
            autoIdleOnPause: d.autoIdleOnPause === true || d.autoIdleOnPause === 'true',
            ledFrames: d.ledFrames !== undefined ? String(d.ledFrames) : ''
          };
        }

        function getStoredPresets() {
          if (presetsCache) return presetsCache;
          let local = {};
          try {
            const raw = localStorage.getItem('discord_widget_presets');
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && typeof parsed === 'object') local = parsed;
            }
          } catch (e) {}
          const merged = { ...serverPresetsSeed, ...local };
          for (const k in merged) {
            merged[k] = normalizeClientPreset(merged[k]);
          }
          presetsCache = merged;
          return presetsCache;
        }

        function saveStoredPresets(presets, syncServer = true) {
          const clean = {};
          for (const k in (presets || {})) {
            if (presets[k] && typeof presets[k] === 'object') {
              clean[k] = normalizeClientPreset(presets[k]);
            }
          }
          presetsCache = clean;
          try {
            localStorage.setItem('discord_widget_presets', JSON.stringify(clean));
          } catch (e) {}
          renderPresetOptions();
          if (syncServer) {
            fetch('/api/presets', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ presets: clean })
            }).catch(() => {});
          }
        }

        function collectCurrentFormConfig() {
          const imgVal = document.getElementById('inpImage').value;
          const spImgVal = document.getElementById('inpSpotifyImage').value;
          const lrcText = document.getElementById('inpSyncedLyrics').value || document.getElementById('taSyncedLyrics').value || '';
          return normalizeClientPreset({
            rpcMode: document.getElementById('inpRpcMode').value,
            profileLayout: document.getElementById('inpProfileLayout').value,
            platformName: document.getElementById('inpPlatformName').value,
            widget2Image: document.getElementById('inpWidget2Image').value,
            albumName: document.getElementById('inpAlbumName').value,
            spotifyTrackId: document.getElementById('inpSpotifyTrackId').value,
            spotifyAlbumId: document.getElementById('inpSpotifyAlbumId').value,
            spotifyArtistIds: document.getElementById('inpSpotifyArtistIds').value,
            spotifyImage: spImgVal,
            name: document.getElementById('inpName').value,
            type: document.getElementById('inpType').value,
            details: document.getElementById('inpDetails').value,
            state: document.getElementById('inpState').value,
            largeImage: imgVal,
            largeText: document.getElementById('inpImageText').value,
            previewImage: resolvePreviewImage(imgVal || spImgVal),
            button1Label: document.getElementById('inpBtn1').value,
            button1Url: document.getElementById('inpBtn1Url').value,
            button2Label: document.getElementById('inpBtn2').value,
            button2Url: document.getElementById('inpBtn2Url').value,
            duration: document.getElementById('inpDuration').value,
            syncedLyrics: lrcText,
            realtimeLyrics: document.getElementById('inpRealtimeLyrics').checked,
            loopPlayback: document.getElementById('inpLoopPlayback').checked,
            mergeShortLyrics: document.getElementById('inpMergeShortLyrics').checked,
            lyricOffsetSec: typeof lyricOffsetClient === 'number' ? lyricOffsetClient : 0.35,
            ledPreset: currentLedPresetKey,
            ledType: document.getElementById('inpLedType').value,
            ledHeader: document.getElementById('inpLedHeader').value,
            ledTitle: document.getElementById('inpLedTitle').value,
            ledImage: document.getElementById('inpLedImage').value,
            ledIntervalSec: document.getElementById('inpLedIntervalSec').value,
            ledShowW2: document.getElementById('chkLedShowW2').checked,
            autoIdleOnPause: document.getElementById('chkAutoIdleOnPause').checked,
            ledFrames: document.getElementById('taLedFrames').value
          });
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
          if (imgVal && imgVal.startsWith('spotify:')) {
            const id = imgVal.replace('spotify:', '');
            return 'https://i.scdn.co/image/' + id;
          }
          return imgVal || '';
        }

        let recentTracksClient = ${JSON.stringify(rpcConfig.recentTracks || [])};
        const accBaseTimestamp = ${Number(rpcConfig.startTimestamp) || 1794022288011};

        function formatAccClient(baseMs) {
          const total = Math.max(0, Math.floor((Date.now() - baseMs) / 1000));
          const h = Math.floor(total / 3600);
          const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
          const s = String(total % 60).padStart(2, '0');
          return h + ':' + m + ':' + s;
        }

        function escHtml(str) {
          return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        }

        function fillFormWithPreset(data, previewUrl) {
          const nextLayout = data.profileLayout || 'dual_2w3';
          document.getElementById('inpRpcMode').value = data.rpcMode || (nextLayout === 'spotify_clean' ? 'spotify' : 'custom');
          document.getElementById('inpProfileLayout').value = nextLayout;
          document.getElementById('inpPlatformName').value = data.platformName !== undefined ? data.platformName : 'Spotify';
          const w2Img = data.widget2Image || '';
          document.getElementById('inpWidget2Image').value = w2Img;
          document.getElementById('inpWidget2ImageQuick').value = w2Img;
          document.getElementById('inpAlbumName').value = data.albumName || '';
          document.getElementById('inpSpotifyTrackId').value = data.spotifyTrackId || '';
          document.getElementById('inpSpotifyAlbumId').value = data.spotifyAlbumId || '';
          document.getElementById('inpSpotifyArtistIds').value = Array.isArray(data.spotifyArtistIds) ? data.spotifyArtistIds.join(', ') : (data.spotifyArtistIds || '');
          document.getElementById('inpSpotifyImage').value = data.spotifyImage || '';
          document.getElementById('inpName').value = data.name || '';
          document.getElementById('inpType').value = data.type || 'LISTENING';
          document.getElementById('inpDetails').value = data.details || '';
          document.getElementById('inpState').value = data.state !== undefined ? data.state : '';
          document.getElementById('inpImage').value = data.largeImage || '';
          const nextLargeText = data.largeText || '';
          document.getElementById('inpImageText').value = nextLargeText;
          const quickLt = document.getElementById('inpLargeTextQuick');
          if (quickLt) quickLt.value = nextLargeText;
          document.getElementById('inpBtn1').value = data.button1Label || '';
          document.getElementById('inpBtn1Url').value = data.button1Url || '';
          document.getElementById('inpBtn2').value = data.button2Label || '';
          document.getElementById('inpBtn2Url').value = data.button2Url || '';
          if (data.duration) {
            document.getElementById('inpDuration').value = data.duration;
            document.getElementById('inpPlayerDuration').value = data.duration;
            currentDuration = parseInt(data.duration, 10) || currentDuration;
            document.getElementById('timelineScrubber').max = currentDuration;
          }
          const rtEnabled = data.realtimeLyrics !== false && data.realtimeLyrics !== 'false';
          const loopEnabled = data.loopPlayback !== false && data.loopPlayback !== 'false';
          const mergeEnabled = data.mergeShortLyrics !== false && data.mergeShortLyrics !== 'false';
          document.getElementById('inpRealtimeLyrics').checked = rtEnabled;
          document.getElementById('chkRealtimeLyrics').checked = rtEnabled;
          document.getElementById('inpLoopPlayback').checked = loopEnabled;
          document.getElementById('chkLoopPlayback').checked = loopEnabled;
          document.getElementById('inpMergeShortLyrics').checked = mergeEnabled;
          document.getElementById('chkMergeShortLyrics').checked = mergeEnabled;
          if (data.ledPreset !== undefined) {
            currentLedPresetKey = data.ledPreset || 'equalizer';
          }
          if (data.ledType !== undefined) document.getElementById('inpLedType').value = data.ledType || 'PLAYING';
          if (data.ledHeader !== undefined) document.getElementById('inpLedHeader').value = data.ledHeader || 'Standby';
          if (data.ledTitle !== undefined) document.getElementById('inpLedTitle').value = data.ledTitle || 'LED Matrix Idle';
          if (data.ledImage !== undefined) document.getElementById('inpLedImage').value = data.ledImage || '';
          if (data.ledIntervalSec !== undefined) document.getElementById('inpLedIntervalSec').value = Math.max(4.2, parseFloat(data.ledIntervalSec) || 5.0);
          if (data.ledShowW2 !== undefined) document.getElementById('chkLedShowW2').checked = data.ledShowW2 === true || data.ledShowW2 === 'true';
          if (data.autoIdleOnPause !== undefined) document.getElementById('chkAutoIdleOnPause').checked = data.autoIdleOnPause === true || data.autoIdleOnPause === 'true';
          if (data.ledFrames !== undefined && data.ledFrames) document.getElementById('taLedFrames').value = data.ledFrames;
          if (typeof data.lyricOffsetSec === 'number' && !isNaN(data.lyricOffsetSec)) {
            lyricOffsetClient = data.lyricOffsetSec;
            const badge = document.getElementById('lyricOffsetBadge');
            if (badge) badge.innerText = 'Bù trễ Discord: ' + (lyricOffsetClient >= 0 ? '+' : '') + lyricOffsetClient.toFixed(2) + 's';
          }
          if (data.syncedLyrics !== undefined) {
            const nextLrc = data.syncedLyrics || '';
            document.getElementById('taSyncedLyrics').value = nextLrc;
            document.getElementById('inpSyncedLyrics').value = nextLrc;
            parsedLyricsClient = parseLrcClient(nextLrc);
            lastActiveLyricIdx = -1;
            renderLyricsBox();
          }
          updateLivePreview(previewUrl || data.previewImage);
          renderRecentTracks();
        }

        function cleanClientPureLyric(txt) {
          const cleaned = String(txt || '').replace(/[🎤🎵🎶🎧⏸▶•♪♫]/g, ' ').replace(/\\s+/g, ' ').trim();
          return cleaned || '♪♪♪';
        }

        const ledPresetsClient = ${JSON.stringify(LED_IDLE_PRESETS).replace(/</g, '\\u003c')};
        let currentLedPresetKey = ${JSON.stringify(rpcConfig.ledPreset || 'equalizer')};
        const initialLedFramesClient = ${JSON.stringify(rpcConfig.ledFrames || defaultRpcConfig.ledFrames).replace(/</g, '\\u003c')};

        function formatClientLedTokens(txt) {
          const d = new Date(Date.now() + 7 * 3600 * 1000);
          const pad2 = (n) => (n < 10 ? '0' : '') + n;
          const hhmm = pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
          const ddmm = pad2(d.getUTCDate()) + '/' + pad2(d.getUTCMonth() + 1);
          const acc = formatAccClient(accBaseTimestamp);
          return String(txt || '')
            .replace(/\\{TIME\\}/gi, hhmm)
            .replace(/\\{DATE\\}/gi, ddmm)
            .replace(/\\{UPTIME\\}/gi, acc);
        }

        function getClientCurrentLedFrame() {
          const ta = document.getElementById('taLedFrames');
          const raw = ta ? ta.value : initialLedFramesClient;
          const frames = String(raw || '').split('\\n').map(s => s.trim()).filter(Boolean);
          const list = frames.length > 0 ? frames : ['▁ ▂ ▄ ▆ █ ▆ ▄ ▂ ▁'];
          const secEl = document.getElementById('inpLedIntervalSec');
          const ms = Math.round(Math.max(4.2, parseFloat(secEl?.value) || 5.0) * 1000);
          const idx = Math.floor(Date.now() / ms) % list.length;
          return formatClientLedTokens(list[idx]);
        }

        function selectLedPreset(key) {
          const p = ledPresetsClient[key];
          if (!p) return;
          currentLedPresetKey = key;
          document.getElementById('inpLedHeader').value = p.header;
          document.getElementById('inpLedTitle').value = p.title;
          document.getElementById('taLedFrames').value = p.frames;
          document.querySelectorAll('[data-led-preset]').forEach(btn => {
            if (btn.dataset.ledPreset === key) btn.classList.add('active');
            else btn.classList.remove('active');
          });
          updateLivePreview();
        }

        function updateLivePreview(forcedImg) {
          const name = document.getElementById('inpName').value;
          const details = document.getElementById('inpDetails').value;
          const state = document.getElementById('inpState').value;
          const imgVal = document.getElementById('inpImage').value;
          const spImg = document.getElementById('inpSpotifyImage').value;
          const w2ImgVal = (document.getElementById('inpWidget2Image')?.value || '').trim();
          const btn1 = document.getElementById('inpBtn1').value;
          const type = document.getElementById('inpType').value;
          const layout = document.getElementById('inpProfileLayout').value || 'dual_2w3';
          const platformName = document.getElementById('inpPlatformName').value || 'Spotify';

          const ledImgVal = (document.getElementById('inpLedImage')?.value || '').trim();
          const coverSrc = layout === 'led_idle' && ledImgVal
            ? resolvePreviewImage(ledImgVal, '')
            : resolvePreviewImage(spImg || imgVal, forcedImg);
          const w2Src = w2ImgVal ? resolvePreviewImage(w2ImgVal, '') : coverSrc;

          if (layout === 'led_idle') {
            const ledFrame = getClientCurrentLedFrame();
            const ledType = document.getElementById('inpLedType')?.value || 'PLAYING';
            const ledHeader = formatClientLedTokens(document.getElementById('inpLedHeader')?.value || 'Standby');
            const ledTitle = formatClientLedTokens(document.getElementById('inpLedTitle')?.value || 'LED Matrix Idle');
            const ledShowW2 = Boolean(document.getElementById('chkLedShowW2')?.checked);
            const ledTypesMap = { PLAYING: 'Playing ' + ledHeader, LISTENING: 'Listening to ' + ledHeader, WATCHING: 'Watching ' + ledHeader, COMPETING: 'Competing in ' + ledHeader };
            document.getElementById('pvType').innerText = ledTypesMap[ledType] || ledHeader;
            document.getElementById('pvName').innerText = ledTitle || ledHeader;
            document.getElementById('pvDetails').style.display = 'none';
            document.getElementById('pvState').innerText = ledFrame;
            document.getElementById('pvImage').src = coverSrc;
            document.getElementById('pvBtn1').style.display = 'none';
            document.getElementById('pvSingleAccRow').style.display = 'block';
            document.getElementById('pvSingleAccRow').innerText = formatAccClient(accBaseTimestamp);
            document.getElementById('pvWidget2Box').style.display = ledShowW2 ? 'flex' : 'none';
            document.getElementById('pvWidget2Name').innerText = ledTitle || ledHeader;
            document.getElementById('pvWidget2Image').src = w2Src;
            document.getElementById('pvWidget2Time').innerText = formatAccClient(accBaseTimestamp);
            document.getElementById('pvNameplateText').innerText = ledFrame;
            document.getElementById('pvNameplatePlus').innerText = ledShowW2 ? '+1' : '';
            document.querySelectorAll('.layout-pill[data-layout]').forEach(btn => {
              if (btn.dataset.layout === layout) btn.classList.add('active');
              else btn.classList.remove('active');
            });
            return;
          }

          const isDual = layout.startsWith('dual_');
          const pureLyricPreview = cleanClientPureLyric(
            (typeof lastActiveLyricIdx === 'number' && lastActiveLyricIdx >= 0 && parsedLyricsClient[lastActiveLyricIdx])
              ? parsedLyricsClient[lastActiveLyricIdx].text
              : state
          );
          document.getElementById('pvName').innerText = layout === 'dual_2w2' ? (state || '♪♪♪') : (name || 'Tên bài hát');
          document.getElementById('pvDetails').innerText = isDual ? '' : details;
          document.getElementById('pvDetails').style.display = isDual ? 'none' : 'block';
          document.getElementById('pvState').innerText = layout === 'dual_2w2'
            ? (name || 'Tên bài hát')
            : (layout === 'dual_2w3_lyric' ? pureLyricPreview : (state || '♪♪♪'));
          document.getElementById('pvImage').src = coverSrc;
          document.getElementById('pvProgressFill').style.background = layout === 'spotify_clean' || isDual ? '#ffffff' : '#1DB954';
          const b1 = document.getElementById('pvBtn1');
          b1.innerText = btn1 || 'Nút bấm';
          b1.style.display = btn1 ? 'inline-block' : 'none';

          const types = { PLAYING: 'Đang chơi', LISTENING: 'Listening to ' + platformName, WATCHING: 'Đang xem', COMPETING: 'Đang thi đấu', STREAMING: 'Đang phát trực tiếp' };
          document.getElementById('pvType').innerText = (layout === 'spotify_clean' || layout === 'dual_2w2') ? '🟢 Listening to Spotify' : (types[type] || 'Listening to Spotify');

          // Cap nhat Widget 2 & The ten preview
          const w2Box = document.getElementById('pvWidget2Box');
          w2Box.style.display = isDual ? 'flex' : 'none';
          document.getElementById('pvWidget2Name').innerText = name || 'Tên bài hát';
          document.getElementById('pvWidget2Image').src = w2Src;
          document.getElementById('pvWidget2Time').innerText = formatAccClient(accBaseTimestamp);
          document.getElementById('pvSingleAccRow').style.display = layout === 'single_4line' ? 'block' : 'none';
          document.getElementById('pvNameplateText').innerText = layout === 'dual_2w3_lyric' ? pureLyricPreview : (name || 'Tên bài hát');
          document.getElementById('pvNameplatePlus').innerText = isDual ? '+1' : '';

          document.querySelectorAll('.layout-pill[data-layout]').forEach(btn => {
            if (btn.dataset.layout === layout) btn.classList.add('active');
            else btn.classList.remove('active');
          });
        }

        ['inpName', 'inpDetails', 'inpState', 'inpImage', 'inpBtn1', 'inpSpotifyImage', 'inpAlbumName', 'inpPlatformName', 'inpWidget2Image'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.addEventListener('input', () => updateLivePreview());
        });
        document.getElementById('inpWidget2ImageQuick').addEventListener('input', (e) => {
          document.getElementById('inpWidget2Image').value = e.target.value;
          updateLivePreview();
        });
        document.getElementById('inpType').addEventListener('change', () => updateLivePreview());
        document.getElementById('inpProfileLayout').addEventListener('change', () => updateLivePreview());

        async function switchQuickLayout(layout) {
          document.getElementById('inpProfileLayout').value = layout;
          document.getElementById('inpRpcMode').value = layout === 'spotify_clean' ? 'spotify' : 'custom';
          updateLivePreview();
          try {
            const res = await fetch('/api/quick-layout', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                profileLayout: layout,
                platformName: document.getElementById('inpPlatformName').value,
                widget2Image: document.getElementById('inpWidget2ImageQuick').value
              })
            });
            const json = await res.json();
            if (json.success) {
              showToast('✨ Đã chuyển chế độ hiển thị: ' + layout);
            }
          } catch (e) {
            showToast('❌ Lỗi đổi kiểu hiển thị', true);
          }
        }

        document.getElementById('btnApplyWidget2Bg').onclick = async () => {
          const w2Img = document.getElementById('inpWidget2ImageQuick').value.trim();
          document.getElementById('inpWidget2Image').value = w2Img;
          updateLivePreview();
          try {
            const res = await fetch('/api/quick-layout', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ widget2Image: w2Img })
            });
            const json = await res.json();
            if (json.success) showToast(w2Img ? '🖼️ Đã đặt ảnh nền riêng cho Widget 2!' : '🖼️ Đã đưa Widget 2 về dùng ảnh bìa bài hát!');
          } catch (e) {
            showToast('❌ Lỗi cập nhật ảnh nền Widget 2', true);
          }
        };

        async function quickSwitchTrack(trackPayload) {
          showToast('⚡ Đang chuyển sang "' + (trackPayload.name || trackPayload.trackName || '...') + '"...');
          try {
            const res = await fetch('/api/quick-switch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(trackPayload)
            });
            const json = await res.json();
            if (json.success && json.rpcConfig) {
              if (Array.isArray(json.recentTracks)) recentTracksClient = json.recentTracks;
              startTimestampClient = Date.now();
              fillFormWithPreset(json.rpcConfig, json.rpcConfig.previewImage);
              showToast('🎵 ' + json.message);
            } else {
              showToast('❌ ' + (json.error || 'Không thể chuyển bài'), true);
            }
          } catch (e) {
            showToast('❌ Lỗi kết nối khi chuyển bài', true);
          }
        }

        function renderRecentTracks() {
          const grid = document.getElementById('recentTracksGrid');
          if (!grid) return;
          const activeId = (document.getElementById('inpSpotifyTrackId')?.value || '').trim().toLowerCase();
          const activeName = (document.getElementById('inpName')?.value || '').trim().toLowerCase();
          if (!recentTracksClient || recentTracksClient.length === 0) {
            grid.innerHTML = '<div style="font-size:12px; color:#949ba4;">Chưa có lịch sử bài hát. Hãy tìm hoặc dán link ở trên để tự động lưu.</div>';
            return;
          }
          grid.innerHTML = '';
          recentTracksClient.forEach(item => {
            const itemKey = (item.spotifyTrackId || item.name || '').trim().toLowerCase();
            const isActive = (activeId && itemKey === activeId) || (!activeId && item.name && item.name.toLowerCase() === activeName);
            const chip = document.createElement('div');
            chip.className = 'track-chip' + (isActive ? ' active' : '');
            const cover = resolvePreviewImage(item.spotifyImage || item.largeImage, item.previewImage);
            chip.innerHTML =
              '<img src="' + escHtml(cover) + '" onerror="this.hidden=true" />' +
              '<div style="min-width:0; flex:1;">' +
                '<div style="font-size:13px; font-weight:600; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">' + escHtml(item.name) + '</div>' +
                '<div style="font-size:11px; color:#b5bac1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">' + escHtml(item.details || 'Music') + ' · ' + formatTime(item.duration || 0) + '</div>' +
              '</div>' +
              '<button type="button" class="track-chip-del" title="Xóa khỏi kệ">✕</button>';

            chip.onclick = (e) => {
              if (e.target.classList.contains('track-chip-del')) return;
              quickSwitchTrack(item);
            };
            chip.querySelector('.track-chip-del').onclick = async (e) => {
              e.stopPropagation();
              try {
                const res = await fetch('/api/recent-tracks/delete', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ key: item.spotifyTrackId || item.name })
                });
                const json = await res.json();
                if (json.success) {
                  recentTracksClient = json.recentTracks || [];
                  renderRecentTracks();
                }
              } catch (err) {}
            };
            grid.appendChild(chip);
          });
        }

        function renderAlternatives(alts) {
          const box = document.getElementById('altMatchesBox');
          if (!box) return;
          if (!Array.isArray(alts) || alts.length === 0) {
            box.style.display = 'none';
            box.innerHTML = '';
            return;
          }
          box.style.display = 'flex';
          box.innerHTML = '<div style="font-size:12px; font-weight:600; color:#b5bac1;">🔎 Kết quả tương tự (bấm 1-click để đổi nếu bản trên chưa đúng):</div>';
          alts.forEach(alt => {
            const row = document.createElement('div');
            row.className = 'alt-item';
            row.innerHTML =
              '<div style="min-width:0; flex:1;">' +
                '<div style="font-size:12px; font-weight:600; color:#fff;">' + escHtml(alt.trackName) + '</div>' +
                '<div style="font-size:11px; color:#949ba4;">' + escHtml(alt.artistName) + (alt.durationSec ? ' · ' + formatTime(alt.durationSec) : '') + '</div>' +
              '</div>' +
              '<span style="font-size:11px; color:#1DB954; font-weight:bold;">▶ Chọn bản này</span>';
            row.onclick = () => quickSwitchTrack({ spotifyTrackId: alt.trackId });
            box.appendChild(row);
          });
        }

        function showToast(msg, isError = false) {
          const toast = document.getElementById('toast');
          toast.innerText = msg;
          toast.style.background = isError ? '#f23f43' : '#23a55a';
          toast.style.display = 'block';
          setTimeout(() => toast.style.display = 'none', 4000);
        }

        // CÔNG CỤ HỢP NHẤT NHẬN DIỆN BÀI HÁT & SPOTIFY ID (LINK HOẶC TÊN BÀI)
        async function handleResolveSpotify() {
          const q = (document.getElementById('spotifyQueryInput').value || '').trim();
          const autoApply = document.getElementById('chkSpotifyAutoApply').checked;
          if (!q) {
            alert('Vui lòng nhập tên bài hát hoặc dán link Spotify / YouTube!');
            return;
          }

          const qLower = q.toLowerCase();
          const isUrl = qLower.startsWith('http://') || qLower.startsWith('https://') || qLower.startsWith('spotify:track:');
          const resEl = document.getElementById('spotifyResolveResult');
          resEl.innerText = '⏳ Đang nhận diện đa nguồn (Spotify / iTunes / Deezer / Stats.fm)...';
          showToast('🔍 Đang nhận diện bài hát...');

          try {
            const res = await fetch('/api/spotify/resolve', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(isUrl ? { url: q, autoApply, fetchLyrics: true } : { query: q, autoApply, fetchLyrics: true })
            });
            const json = await res.json();
            if (json.success && json.data) {
              const d = json.data;
              if (Array.isArray(json.recentTracks)) recentTracksClient = json.recentTracks;
              resEl.innerText = (d.trackId ? '✅ Spotify ID: ' + d.trackId : '✅ Đã nhận diện metadata (Ảnh & Thời lượng)') + (d.albumName ? ' | Album: ' + d.albumName : '');
              const activeLayout = document.getElementById('inpProfileLayout').value || 'dual_2w3';
              const formPayload = {
                rpcMode: activeLayout === 'spotify_clean' && d.trackId ? 'spotify' : 'custom',
                profileLayout: activeLayout,
                platformName: document.getElementById('inpPlatformName').value || 'Spotify',
                type: 'LISTENING',
                name: d.trackName,
                details: d.artistName,
                albumName: d.albumName,
                state: '♪♪♪',
                spotifyTrackId: d.trackId || '',
                spotifyAlbumId: d.albumId || '',
                spotifyArtistIds: d.artistIds || [],
                spotifyImage: d.spotifyImage || '',
                largeImage: d.spotifyImage || d.previewImage || '',
                largeText: d.albumName || d.trackName,
                button1Label: d.spotifyUrl ? 'Nghe trên Spotify' : '',
                button1Url: d.spotifyUrl || '',
                duration: d.durationSec,
                syncedLyrics: d.syncedLyrics || ''
              };
              renderAlternatives(d.alternatives || []);
              fillFormWithPreset(formPayload, d.previewImage);
              if (autoApply) {
                startTimestampClient = Date.now();
                localStorage.setItem('discord_widget_last_applied', JSON.stringify(formPayload));
                showToast('⚡ Đã chuyển sang "' + d.trackName + '"!');
              } else {
                showToast('✅ Đã tìm thấy "' + d.trackName + '"! Bấm Áp Dụng hoặc chọn bản gợi ý.');
              }
            } else {
              renderAlternatives([]);
              resEl.innerText = '❌ Không tìm thấy bài hát phù hợp';
              showToast('❌ ' + (json.error || 'Không tìm thấy bài hát'), true);
            }
          } catch (e) {
            resEl.innerText = '❌ Lỗi kết nối';
            showToast('❌ Không thể kết nối API nhận diện bài hát', true);
          }
        }

        document.getElementById('btnResolveSpotify').onclick = handleResolveSpotify;
        document.getElementById('spotifyQueryInput').addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); handleResolveSpotify(); }
        });
        document.getElementById('spotifyQueryInput').addEventListener('paste', () => {
          setTimeout(() => {
            const val = (document.getElementById('spotifyQueryInput').value || '').trim();
            const valLower = val.toLowerCase();
            if (valLower.startsWith('http://') || valLower.startsWith('https://') || valLower.startsWith('spotify:track:')) {
              handleResolveSpotify();
            }
          }, 150);
        });

        // TỰ ĐỘNG NHẬN DIỆN BÀI HÁT TỪ LINK TRỰC TIẾP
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
              if (Array.isArray(json.recentTracks)) recentTracksClient = json.recentTracks;
              fillFormWithPreset(info, info.previewImage);
              if (autoApply) startTimestampClient = Date.now();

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

        // Nạp Preset & Áp dụng ngay lên Discord
        document.getElementById('btnLoadPreset').onclick = async () => {
          const select = document.getElementById('presetSelect');
          const presetName = select.value;
          const presets = getStoredPresets();
          const chosen = presets[presetName];
          if (!chosen) return;
          fillFormWithPreset(chosen, chosen.previewImage);
          localStorage.setItem('discord_widget_active_preset', presetName);
          showToast('⏳ Đang nạp & áp dụng Preset "' + presetName + '" lên Discord...');
          try {
            const res = await fetch('/api/presets/apply', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: presetName, preset: chosen })
            });
            const json = await res.json();
            if (json.success && json.rpcConfig) {
              if (Array.isArray(json.recentTracks)) recentTracksClient = json.recentTracks;
              startTimestampClient = Date.now();
              playbackPausedClient = false;
              pausedElapsedClient = 0;
              fillFormWithPreset(json.rpcConfig, json.rpcConfig.previewImage);
              showToast('⚡ ' + (json.message || ('Đã nạp Preset "' + presetName + '" lên Discord!')));
            } else {
              showToast('⚠️ Đã điền vào form, nhưng áp dụng server lỗi: ' + (json.error || 'Unknown'), true);
            }
          } catch (e) {
            showToast('❌ Lỗi kết nối khi nạp Preset lên Discord', true);
          }
        };

        // Lưu Preset mới (đầy đủ toàn bộ tính năng mới + đồng bộ lên server)
        document.getElementById('btnSavePreset').onclick = async () => {
          const nameInput = document.getElementById('newPresetName');
          const presetName = nameInput.value.trim();
          if (!presetName) {
            alert('Vui lòng nhập tên cho Preset mới!');
            return;
          }

          const currentConfig = collectCurrentFormConfig();
          const presets = getStoredPresets();
          presets[presetName] = currentConfig;
          localStorage.setItem('discord_widget_active_preset', presetName);
          saveStoredPresets(presets, false);

          try {
            const res = await fetch('/api/presets', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: presetName, preset: currentConfig })
            });
            const json = await res.json();
            if (json.success && json.presets) {
              presetsCache = json.presets;
              try { localStorage.setItem('discord_widget_presets', JSON.stringify(presetsCache)); } catch (e) {}
              renderPresetOptions();
              document.getElementById('presetSelect').value = presetName;
            }
          } catch (e) {}

          nameInput.value = '';
          showToast('💾 Đã lưu Preset "' + presetName + '" (gồm Widget 2, Lyric & Layout) vĩnh viễn!');
        };

        // Xóa Preset
        document.getElementById('btnDeletePreset').onclick = async () => {
          const select = document.getElementById('presetSelect');
          const targetName = select.value;
          if (targetName === 'Lamia (Mặc định)' || targetName === 'Ex Nihilo (Mặc định)') {
            alert('Không thể xóa Preset mặc định!');
            return;
          }
          if (confirm('Bạn có chắc muốn xóa Preset: ' + targetName + '?')) {
            const presets = getStoredPresets();
            delete presets[targetName];
            saveStoredPresets(presets, false);
            try {
              await fetch('/api/presets/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: targetName })
              });
            } catch (e) {}
            showToast('🗑️ Đã xóa Preset "' + targetName + '"');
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
          reader.onload = async (event) => {
            try {
              const imported = JSON.parse(event.target.result);
              if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
                throw new Error('Invalid JSON');
              }
              const current = getStoredPresets();
              const merged = { ...current };
              for (const k in imported) {
                if (imported[k] && typeof imported[k] === 'object') {
                  merged[k] = normalizeClientPreset(imported[k]);
                }
              }
              saveStoredPresets(merged, true);
              showToast('📥 Đã nhập & đồng bộ thành công các Preset từ file!');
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
          data.widget2Image = document.getElementById('inpWidget2Image').value.trim();
          data.syncedLyrics = document.getElementById('inpSyncedLyrics').value || document.getElementById('taSyncedLyrics').value || '';
          data.realtimeLyrics = document.getElementById('inpRealtimeLyrics').checked;
          data.loopPlayback = document.getElementById('inpLoopPlayback').checked;
          data.mergeShortLyrics = document.getElementById('inpMergeShortLyrics').checked;
          data.lyricOffsetSec = typeof lyricOffsetClient === 'number' ? lyricOffsetClient : 0.35;
          data.previewImage = resolvePreviewImage(data.largeImage || data.spotifyImage);

          localStorage.setItem('discord_widget_last_applied', JSON.stringify(data));

          try {
            const res = await fetch('/api/update-config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data)
            });
            const json = await res.json();
            if (json.success) {
              if (json.rpcConfig) fillFormWithPreset(json.rpcConfig, json.rpcConfig.previewImage);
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
        let currentDuration = parseInt("${rpcConfig.duration || 217}", 10);
        let startTimestampClient = "${playbackStartTime || Date.now()}";
        let playbackPausedClient = false;
        let pausedElapsedClient = 0;
        let parsedLyricsClient = [];
        let isScrubbing = false;
        let lastActiveLyricIdx = -1;

        function parseLrcClient(text) {
          if (!text) return [];
          const lines = String(text).split('\\n');
          const res = [];
          const regex = /\\[(\\d{1,2}):(\\d{2})(?:\\.(\\d{1,3}))?\\]/g;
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
            const cleanText = tr.replace(/\\[\\d{1,2}:\\d{2}(?:\\.\\d{1,3})?\\]/g, '').trim();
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
          let elapsed = playbackPausedClient ? pausedElapsedClient : (now - start) / 1000;

          // Xử lý Loop bài hát
          if (!playbackPausedClient && elapsed >= duration && document.getElementById('chkLoopPlayback').checked) {
            startTimestampClient = now;
            elapsed = 0;
          }

          const curTimeStr = formatTime(elapsed);
          const totalTimeStr = formatTime(duration);

          document.getElementById('playerCurrentTime').innerText = curTimeStr;
          document.getElementById('playerTotalTime').innerText = totalTimeStr;
          document.getElementById('pvTimeElapsed').innerText = curTimeStr;
          document.getElementById('pvTimeTotal').innerText = totalTimeStr;

          const accText = formatAccClient(accBaseTimestamp);
          const w2TimeEl = document.getElementById('pvWidget2Time');
          if (w2TimeEl) w2TimeEl.innerText = accText;
          const sAccEl = document.getElementById('pvSingleAccRow');
          if (sAccEl) sAccEl.innerText = accText;

          if ((document.getElementById('inpProfileLayout')?.value || '') === 'led_idle') {
            const curFrame = getClientCurrentLedFrame();
            const pvStateEl = document.getElementById('pvState');
            const pvNpEl = document.getElementById('pvNameplateText');
            if (pvStateEl && pvStateEl.innerText !== curFrame) pvStateEl.innerText = curFrame;
            if (pvNpEl && pvNpEl.innerText !== curFrame) pvNpEl.innerText = curFrame;
          }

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
                const lyricsContainer = document.getElementById('lyricsBox');
                if (lyricsContainer && !lyricsContainer.matches(':hover')) {
                  const boxRect = lyricsContainer.getBoundingClientRect();
                  const curRect = curEl.getBoundingClientRect();
                  const targetTop = lyricsContainer.scrollTop + (curRect.top - boxRect.top) - (lyricsContainer.clientHeight / 2) + (curEl.clientHeight / 2);
                  lyricsContainer.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
                }
                // Cập nhật State trong preview
                if (document.getElementById('chkRealtimeLyrics').checked) {
                  const activeLayout = document.getElementById('inpProfileLayout').value || 'dual_2w3';
                  if (activeLayout === 'dual_2w3_lyric') {
                    const pureLine = cleanClientPureLyric(parsedLyricsClient[activeIdx].text);
                    document.getElementById('pvState').innerText = pureLine;
                    document.getElementById('pvNameplateText').innerText = pureLine;
                  } else {
                    document.getElementById('pvState').innerText = '🎤 ' + parsedLyricsClient[activeIdx].text;
                  }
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
          const mergeShortLyrics = document.getElementById('chkMergeShortLyrics').checked;

          try {
            const res = await fetch('/api/lyrics/update', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ syncedLyrics, duration, realtimeLyrics, loopPlayback, mergeShortLyrics })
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
        document.getElementById('chkMergeShortLyrics').onchange = (e) => {
          document.getElementById('inpMergeShortLyrics').checked = e.target.checked;
          fetch('/api/lyrics/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mergeShortLyrics: e.target.checked })
          }).then(r => r.json()).then((j) => showToast('Đã ' + (e.target.checked ? 'BẬT' : 'TẮT') + ' gộp câu ngắn (' + (j.rpcLinesCount || 0) + ' cụm Discord)')).catch(() => {});
        };

        document.getElementById('taLedFrames').value = initialLedFramesClient;
        ['inpLedType', 'inpLedHeader', 'inpLedTitle', 'inpLedImage', 'inpLedIntervalSec', 'taLedFrames'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.addEventListener('input', () => updateLivePreview());
        });
        document.getElementById('chkLedShowW2').onchange = () => updateLivePreview();
        document.getElementById('chkAutoIdleOnPause').onchange = (e) => {
          fetch('/api/idle/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ autoIdleOnPause: e.target.checked })
          }).then(() => showToast(e.target.checked ? '💤 Đã BẬT tự chuyển LED Idle khi Spotify Pause' : 'Đã TẮT tự chuyển LED Idle khi Pause')).catch(() => {});
        };
        document.getElementById('btnApplyLedIdle').onclick = async () => {
          const payload = {
            ledPreset: currentLedPresetKey,
            ledType: document.getElementById('inpLedType').value,
            ledHeader: document.getElementById('inpLedHeader').value,
            ledTitle: document.getElementById('inpLedTitle').value,
            ledImage: document.getElementById('inpLedImage').value,
            ledIntervalSec: document.getElementById('inpLedIntervalSec').value,
            ledShowW2: document.getElementById('chkLedShowW2').checked,
            autoIdleOnPause: document.getElementById('chkAutoIdleOnPause').checked,
            ledFrames: document.getElementById('taLedFrames').value,
            activate: true
          };
          document.getElementById('inpProfileLayout').value = 'led_idle';
          document.getElementById('inpRpcMode').value = 'custom';
          updateLivePreview();
          try {
            const res = await fetch('/api/idle/update', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (json.success) showToast('📺 ' + json.message);
            else showToast('❌ ' + (json.error || 'Lỗi bật LED Idle'), true);
          } catch (e) {
            showToast('❌ Không thể kết nối server', true);
          }
        };

        // Khởi tạo lời bài hát khi trang nạp
        const initialLyrics = ${JSON.stringify(rpcConfig.syncedLyrics || '')};
        parsedLyricsClient = parseLrcClient(initialLyrics);
        document.getElementById('taSyncedLyrics').value = initialLyrics;
        renderLyricsBox();

        let lyricOffsetClient = Number(${Number(rpcConfig.lyricOffsetSec ?? 0.35)});

        function updatePcSyncBadge(connected, source, paused) {
          const el = document.getElementById('pcSyncBadge');
          if (!el) return;
          if (connected) {
            el.className = 'badge badge-live';
            el.innerText = (paused ? '⏸️ ' : '🟢 ') + (source || 'Spotify PC') + (paused ? ' (Tạm dừng)' : ' (Đang đồng bộ)');
          } else {
            el.className = 'badge badge-wait';
            el.innerText = '⚪ Spotify PC Sync: Chờ bridge PC';
          }
        }

        function applyRemoteSyncState(live, rttMs = 0) {
          if (!live) return;
          updatePcSyncBadge(Boolean(live.pcSyncConnected), live.pcSyncSource, Boolean(live.playbackPaused));
          playbackPausedClient = Boolean(live.playbackPaused);
          if (typeof live.elapsed === 'number') {
            pausedElapsedClient = live.elapsed;
            if (!playbackPausedClient) {
              startTimestampClient = Date.now() - Math.round((live.elapsed + rttMs / 2000) * 1000);
            }
          }
          if (live.duration) {
            currentDuration = parseInt(live.duration, 10) || currentDuration;
            document.getElementById('timelineScrubber').max = currentDuration;
          }
          if (typeof live.lyricOffsetSec === 'number') {
            lyricOffsetClient = live.lyricOffsetSec;
            const badge = document.getElementById('lyricOffsetBadge');
            if (badge) badge.innerText = 'Bù trễ Discord: ' + (lyricOffsetClient >= 0 ? '+' : '') + lyricOffsetClient.toFixed(2) + 's';
          }
          if (Array.isArray(live.recentTracks)) {
            recentTracksClient = live.recentTracks;
          }
          if (live.name && (live.name !== document.getElementById('inpName').value || (live.syncedLyrics !== undefined && live.syncedLyrics !== document.getElementById('inpSyncedLyrics').value))) {
            fillFormWithPreset(live, live.previewImage);
            const songTitleEl = document.getElementById('playerSongInfo');
            if (songTitleEl) songTitleEl.innerText = live.name;
          } else {
            renderRecentTracks();
          }
        }

        async function syncFromServerLive() {
          try {
            const t0 = Date.now();
            const res = await fetch('/api/lyrics/live');
            if (!res.ok) return;
            const live = await res.json();
            const rtt = Date.now() - t0;
            applyRemoteSyncState(live, rtt);
          } catch (e) {}
        }

        function connectLiveSse() {
          try {
            if (!window.EventSource) return;
            const es = new EventSource('/api/lyrics/stream');
            es.onmessage = (ev) => {
              try {
                const payload = JSON.parse(ev.data);
                applyRemoteSyncState(payload, 20);
              } catch (err) {}
            };
          } catch (e) {}
        }

        async function adjustLyricOffset(delta) {
          const next = Math.max(-10, Math.min(10, Math.round((lyricOffsetClient + delta) * 100) / 100));
          lyricOffsetClient = next;
          const badge = document.getElementById('lyricOffsetBadge');
          if (badge) badge.innerText = 'Bù trễ Discord: ' + (next >= 0 ? '+' : '') + next.toFixed(2) + 's';
          try {
            const res = await fetch('/api/lyrics/update', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ lyricOffsetSec: next })
            });
            const json = await res.json();
            if (json.success) {
              showToast('⚡ Bù trễ Discord: ' + (next >= 0 ? '+' : '') + next.toFixed(2) + 's');
            }
          } catch (e) {}
        }

        document.getElementById('btnOffsetMinus').onclick = () => adjustLyricOffset(-0.5);
        document.getElementById('btnOffsetPlus').onclick = () => adjustLyricOffset(0.5);
        document.getElementById('lyricOffsetBadge').onclick = () => adjustLyricOffset(0.35 - lyricOffsetClient);
        setInterval(syncFromServerLive, 10000);

        window.onload = async () => {
          const allPresets = getStoredPresets();
          try {
            const rawLocal = localStorage.getItem('discord_widget_presets');
            if (rawLocal) {
              const parsedLocal = JSON.parse(rawLocal);
              const hasUnsynced = parsedLocal && Object.keys(parsedLocal).some(k => !serverPresetsSeed[k]);
              if (hasUnsynced) {
                fetch('/api/presets', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ presets: allPresets })
                }).catch(() => {});
              }
            }
          } catch (e) {}
          renderPresetOptions();
          renderRecentTracks();
          updateLivePreview();
          syncFromServerLive();
          connectLiveSse();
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

  // Dong bo dong ho he thong voi may chu Discord UTC ngay khi khoi dong
  syncDiscordClockOffset().catch(() => {});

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
