#!/usr/bin/env node
/**
 * CLI Tool: Tu dong nhan dien Spotify Track ID, Album ID, Artist IDs & Artwork Hash
 * Su dung:
 *   node spotify-id-tool.js "Ex Nihilo" "HOYO-MiX"
 *   node spotify-id-tool.js "https://www.youtube.com/watch?v=gzS8lB8g5hQ" --apply
 */

const fs = require('fs');
const path = require('path');
const { resolveSpotifyMetadata } = require('./spotify-resolver');

const CONFIG_FILE = path.join(__dirname, 'widget-config.json');
const CLOUD_SYNC_URL = 'https://api.restful-api.dev/objects/ff808181a09d98f701a1b40f1cfd58cc';

async function main() {
  const args = process.argv.slice(2);
  const applyFlag = args.includes('--apply');
  const cleanArgs = args.filter(a => a !== '--apply');

  if (cleanArgs.length === 0) {
    console.log('Cach dung:');
    console.log('  node spotify-id-tool.js "<Ten bai hat hoac Link YouTube/Spotify>" ["Ten ca si"] [--apply]');
    process.exit(1);
  }

  const first = cleanArgs[0];
  const second = cleanArgs[1] || '';
  const isUrl = /^https?:\/\//i.test(first) || first.startsWith('spotify:track:');

  console.log(`Dang nhan dien Spotify ID cho: ${first}${second ? ' - ' + second : ''}...`);
  const result = await resolveSpotifyMetadata(
    isUrl ? { url: first } : (second ? { track: first, artist: second } : { query: first })
  );

  if (!result.found) {
    console.error('Khong tim thay bai hat nay tren Spotify.');
    process.exit(1);
  }

  console.log('\n=== KET QUA NHAN DIEN SPOTIFY ID ===');
  console.log('Bai hat     :', result.trackName);
  console.log('Ca si       :', result.artistName);
  console.log('Album       :', result.albumName || '(N/A)');
  console.log('Track ID    :', result.trackId);
  console.log('Album ID    :', result.albumId || '(N/A)');
  console.log('Artist IDs  :', (result.artistIds || []).join(', ') || '(N/A)');
  console.log('Cover Asset :', result.spotifyImage || '(N/A)');
  console.log('Thoi luong  :', result.durationSec, 'giay');
  console.log('Link Spotify:', result.spotifyUrl);

  if (applyFlag) {
    let existing = {};
    if (fs.existsSync(CONFIG_FILE)) {
      try {
        existing = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      } catch (e) {}
    }

    const updated = {
      ...existing,
      rpcMode: existing.rpcMode || 'custom',
      profileLayout: existing.profileLayout || 'dual_2w3',
      platformName: existing.platformName || 'Spotify',
      type: 'LISTENING',
      name: result.trackName,
      details: result.artistName || existing.details,
      albumName: result.albumName || existing.albumName || '',
      state: '🎵 ♪ ♫ ♪',
      spotifyTrackId: result.trackId,
      spotifyAlbumId: result.albumId || '',
      spotifyArtistIds: result.artistIds || [],
      spotifyImage: result.spotifyImage || '',
      largeImage: result.spotifyImage || existing.largeImage || '',
      largeText: result.albumName || result.trackName,
      previewImage: result.previewImage || existing.previewImage || '',
      duration: result.durationSec || existing.duration || 217,
      showTimestamp: true,
      startTimestamp: existing.startTimestamp || 1794022288011,
      button1Label: 'Nghe trên Spotify',
      button1Url: result.spotifyUrl,
      realtimeLyrics: true,
      loopPlayback: true
    };

    fs.writeFileSync(CONFIG_FILE, JSON.stringify(updated, null, 2));
    console.log('\n[Saved] Da cap nhat widget-config.json (giu nguyen startTimestamp:', updated.startTimestamp + ')');

    const cloudData = { ...updated };
    delete cloudData.syncedLyrics;
    delete cloudData.recentTracks;
    try {
      const r = await fetch(CLOUD_SYNC_URL, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: cloudData })
      });
      console.log('[Cloud Sync] Status:', r.status);
    } catch (e) {
      console.warn('[Cloud Sync] Loi:', e.message);
    }
  }
}

main().catch(err => {
  console.error('Loi:', err.message);
  process.exit(1);
});
