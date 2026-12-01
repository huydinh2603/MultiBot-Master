/**
 * Auto Spotify ID & Metadata Resolver (Enhanced Multi-Source)
 * Tu dong nhan dien Spotify Track ID, Album ID, Artist IDs va Cover Image Hash
 * tu link Spotify, link YouTube/YouTube Music, SoundCloud hoac ten bai hat.
 */

const RESOLVE_CACHE = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000;
const UNWANTED_VARIANT_WORDS = ['nightcore', 'slowed', 'reverb', 'sped up', 'karaoke', 'instrumental', 'accompaniment', '8d audio', 'bass boosted', 'acoustic', 'remix', 'cover'];

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 7000) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return null;
  return res.json();
}

async function fetchTextWithTimeout(url, options = {}, timeoutMs = 7000) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return '';
  return res.text();
}

function normalizeText(str) {
  return (str || '')
    .toLowerCase()
    .replace(/[\(\[\{【「『].*?[\)\]\}】」』]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanArtistNoise(str) {
  return (str || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/\s*(?:Official(?:\s+Channel|\s+Music)?|Records)$/i, '')
    .trim();
}

function cleanTitleNoise(str) {
  return (str || '')
    .replace(/^\s*【[^】]+】\s*/g, '')
    .replace(/\s*【[^】]*(?:MV|OST|PV|EP|Official|Vietsub|Lyrics?|Audio|Full|Short|Ver\.?)[^】]*】/gi, '')
    .replace(/\s*[\(\[\{](?:Official\s*(?:Music\s*Video|Video|Audio|Lyric\s*Video|MV|Live)?|4K|8K|HD|HQ|Remaster(?:ed)?|Lyrics?|Visualizer|Vietsub|Engsub|Kan\/Rom\/Eng|Audio|OST|Original.*|Full\s*Ver\.?|Short\s*Ver\.?|TV\s*Size|Game\s*Ver\.?|Explicit)[\)\]\}]/gi, '')
    .replace(/\b(?:feat\.?|ft\.?)\s+[^-–—|]+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCandidates(title, artist) {
  const list = [];
  const rawTitle = (title || '').trim();
  const cleanTitle = cleanTitleNoise(rawTitle);
  const cleanArtist = cleanArtistNoise(cleanTitleNoise(artist));

  // Neu co dau ngoac CJK 「...」 hoac 『...』 hoac "..." thuong la ten bai hat that trong tieu de YouTube
  const quotedMatch = rawTitle.match(/[「『"']([^「『"'」』]{2,80})[」』"']/);
  if (quotedMatch) {
    const innerTitle = cleanTitleNoise(quotedMatch[1]);
    if (innerTitle) {
      if (cleanArtist) list.push({ track: innerTitle, artist: cleanArtist });
      list.push({ track: innerTitle, artist: '' });
    }
  }

  if (cleanTitle) list.push({ track: cleanTitle, artist: cleanArtist });
  if (rawTitle && rawTitle !== cleanTitle) list.push({ track: rawTitle, artist: (artist || '').trim() });

  // Tach dang "Ca si - Ten bai" hoac "Ten bai - Ca si"
  const splitTarget = cleanTitle || rawTitle;
  const parts = splitTarget.split(/\s+[-–—|:]\s+|[-–—|]/).map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const left = cleanTitleNoise(parts[0]);
    const right = cleanTitleNoise(parts.slice(1).join(' '));
    const leftArtist = cleanArtistNoise(left);
    const rightArtist = cleanArtistNoise(right);

    if (cleanArtist) {
      // Neu da biet ca si tu nguon ngoai (VD: iTunes tra ve "Lamia - Another Mode", artist "Vanguard Sound"), khong dao left thanh artist gia
      if (left) list.push({ track: left, artist: cleanArtist });
      if (right) list.push({ track: right, artist: cleanArtist });
    } else {
      if (right) {
        if (leftArtist) list.push({ track: right, artist: leftArtist });
        list.push({ track: right, artist: '' });
      }
      if (left) {
        if (rightArtist) list.push({ track: left, artist: rightArtist });
        list.push({ track: left, artist: '' });
      }
    }
  }

  // Neu artist gom nhieu ten ("HOYO-MiX, MIREI"), thu them tung nghe si dau tien
  if (cleanTitle && cleanArtist && /[,&×x\/]/.test(cleanArtist)) {
    const primaryArtist = cleanArtist.split(/[,&×\/]/)[0].trim();
    if (primaryArtist) list.push({ track: cleanTitle, artist: primaryArtist });
  }

  // Neu chi nhap 1 chuoi khong co dau gach ngang (VD: "Lamia Vanguard Sound Studio" hoac "Ex Nihilo HOYO-MiX")
  if (!cleanArtist && cleanTitle && !/[-–—|:]/.test(cleanTitle)) {
    const words = cleanTitle.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.length <= 7) {
      for (let splitAt = 1; splitAt <= Math.min(3, words.length - 1); splitAt++) {
        list.push({ track: words.slice(0, splitAt).join(' '), artist: words.slice(splitAt).join(' ') });
      }
    }
  }

  if (cleanTitle && !cleanArtist) list.push({ track: cleanTitle, artist: '' });

  const seen = new Set();
  return list.filter(item => {
    const t = (item.track || '').trim();
    const a = (item.artist || '').trim();
    const key = `${t.toLowerCase()}|${a.toLowerCase()}`;
    if (!t || seen.has(key)) return false;
    seen.add(key);
    item.track = t;
    item.artist = a;
    return true;
  });
}

function extractSpotifyTrackId(input) {
  const str = (input || '').trim();
  if (!str) return null;
  const urlMatch = str.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{22})/i);
  if (urlMatch) return urlMatch[1];
  const uriMatch = str.match(/spotify:track:([a-zA-Z0-9]{22})/i);
  if (uriMatch) return uriMatch[1];
  if (/^[a-zA-Z0-9]{22}$/.test(str)) return str;
  return null;
}

function extractSpotifyImageAsset(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return '';
  const m = imageUrl.match(/\/image\/([a-f0-9]{40})/i) || imageUrl.match(/\/image\/([a-zA-Z0-9]+)/i);
  if (m) return `spotify:${m[1]}`;
  return '';
}

function decodeHtmlEntities(str) {
  return (str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseMetaTags(html) {
  const tags = [];
  const re = /<meta\s+[^>]*?(?:name|property)=["']([^"']+)["'][^>]*?content=["']([^"']*)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    tags.push({ key: m[1], val: decodeHtmlEntities(m[2]) });
  }
  const reRev = /<meta\s+[^>]*?content=["']([^"']*)["'][^>]*?(?:name|property)=["']([^"']+)["'][^>]*>/gi;
  while ((m = reRev.exec(html)) !== null) {
    tags.push({ key: m[2], val: decodeHtmlEntities(m[1]) });
  }
  return tags;
}

async function enrichSpotifyTrackById(trackId) {
  if (!trackId) return null;
  const trackUrl = `https://open.spotify.com/track/${trackId}`;
  const embedUrl = `https://open.spotify.com/embed/track/${trackId}`;
  const headers = { 'User-Agent': 'Mozilla/5.0' };

  const [pageHtml, embedHtml] = await Promise.all([
    fetchTextWithTimeout(trackUrl, { headers }).catch(() => ''),
    fetchTextWithTimeout(embedUrl, { headers }).catch(() => '')
  ]);

  let trackName = '';
  let artistName = '';
  let albumName = '';
  let albumId = '';
  const artistIds = [];
  let imageUrl = '';
  let durationSec = 0;
  let durationMs = 0;

  if (pageHtml) {
    const metas = parseMetaTags(pageHtml);
    for (const { key, val } of metas) {
      if (key === 'og:title' && !trackName) trackName = val;
      if (key === 'music:musician_description' && !artistName) artistName = val;
      if (key === 'og:image' && !imageUrl) imageUrl = val;
      if (key === 'music:duration' && !durationSec) durationSec = parseInt(val, 10) || 0;
      if (key === 'music:album' && !albumId) {
        const am = val.match(/\/album\/([a-zA-Z0-9]{22})/i);
        if (am) albumId = am[1];
      }
      if (key === 'music:musician') {
        const arm = val.match(/\/artist\/([a-zA-Z0-9]{22})/i);
        if (arm && !artistIds.includes(arm[1])) artistIds.push(arm[1]);
      }
      if (key === 'twitter:description' && !albumName && val.includes('·')) {
        const parts = val.split('·').map(p => p.trim());
        if (parts.length >= 3) {
          albumName = parts[1];
          if (!artistName) artistName = parts[0];
        }
      }
    }
  }

  if (embedHtml) {
    const m = embedHtml.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (m) {
      try {
        const data = JSON.parse(m[1]);
        const entity = data.props?.pageProps?.state?.data?.entity;
        if (entity) {
          if (entity.name || entity.title) trackName = entity.name || entity.title || trackName;
          if (entity.duration) {
            durationMs = entity.duration;
            durationSec = Math.round(entity.duration / 1000);
          }
          if (Array.isArray(entity.artists) && entity.artists.length > 0) {
            if (!artistName) artistName = entity.artists.map(a => a.name).join(', ');
            for (const a of entity.artists) {
              const arm = (a.uri || '').match(/spotify:artist:([a-zA-Z0-9]{22})/i);
              if (arm && !artistIds.includes(arm[1])) artistIds.push(arm[1]);
            }
          }
          if (!imageUrl && Array.isArray(entity.visualIdentity?.image) && entity.visualIdentity.image.length > 0) {
            const sortedImgs = [...entity.visualIdentity.image].sort((a, b) => (b.maxWidth || 0) - (a.maxWidth || 0));
            imageUrl = sortedImgs[0].url || '';
          }
        }
      } catch (e) {}
    }
  }

  if (!trackName && !imageUrl && !durationSec) return null;

  return {
    found: true,
    trackId,
    albumId: albumId || '',
    artistIds,
    spotifyImage: extractSpotifyImageAsset(imageUrl),
    previewImage: imageUrl || '',
    trackName: trackName || 'Unknown Track',
    artistName: artistName || '',
    albumName: albumName || '',
    durationSec: durationSec || Math.round(durationMs / 1000) || 0,
    durationMs: durationMs || durationSec * 1000 || 0,
    spotifyUrl: trackUrl
  };
}

function scoreTrackCandidate(item, targetTitle, targetArtist, { expectedDurationSec = 0, rawQuery = '' } = {}) {
  const spId = item?.externalIds?.spotify?.[0];
  if (!spId) return -1;

  const rawItemName = String(item.name || '').toLowerCase();
  const normItemTitle = normalizeText(item.name);
  const normTargetTitle = normalizeText(targetTitle);
  const normTargetArtist = normalizeText(cleanArtistNoise(targetArtist));
  const itemArtists = (item.artists || []).map(a => normalizeText(a.name));

  let score = 30;
  let titleMatched = false;
  let artistMatched = false;

  if (normTargetTitle) {
    if (normItemTitle === normTargetTitle) {
      score += 110;
      titleMatched = true;
    } else if (normItemTitle.includes(normTargetTitle) || normTargetTitle.includes(normItemTitle)) {
      score += 45;
      titleMatched = true;
    } else {
      const targetWords = normTargetTitle.split(' ').filter(w => w.length > 1);
      const hits = targetWords.filter(w => normItemTitle.includes(w)).length;
      if (targetWords.length > 0 && hits / targetWords.length >= 0.6) {
        score += 22;
        titleMatched = true;
      }
    }
  }

  if (!titleMatched) return -1;

  if (normTargetArtist) {
    const artistTokens = normTargetArtist.split(/\s+|,|&|feat|ft/).map(s => s.trim()).filter(s => s.length >= 2);
    for (const aNorm of itemArtists) {
      if (aNorm === normTargetArtist || normTargetArtist.includes(aNorm) || aNorm.includes(normTargetArtist)) {
        score += 90;
        artistMatched = true;
        break;
      }
      if (artistTokens.some(tok => aNorm.includes(tok) || tok.includes(aNorm))) {
        score += 60;
        artistMatched = true;
        break;
      }
    }
    // Phat nang neu nguoi dung da chi dinh ca si nhung ket qua khac hoan toan nghe si do
    if (!artistMatched) {
      score -= 80;
    }
  }

  // Phat cac ban nightcore / slowed / karaoke / cover neu nguoi dung khong tim tu khoa do
  const queryLower = `${targetTitle} ${targetArtist} ${rawQuery}`.toLowerCase();
  for (const bad of UNWANTED_VARIANT_WORDS) {
    if (rawItemName.includes(bad) && !queryLower.includes(bad)) {
      score -= 55;
    }
  }

  // Cong diem neu thoi luong gan khop voi nguon goc (YouTube/iTunes/Deezer)
  const itemDurationSec = Math.round((item.durationMs || 0) / 1000);
  if (expectedDurationSec > 0 && itemDurationSec > 0) {
    const diff = Math.abs(expectedDurationSec - itemDurationSec);
    if (diff <= 4) score += 35;
    else if (diff <= 12) score += 18;
    else if (diff > 45) score -= 25;
  }

  const pop = Number(item.spotifyPopularity || 0);
  score += Math.min(20, pop * 0.2);

  return { score, artistMatched, titleMatched };
}

function buildHitRecord(item, score, artistMatched) {
  return {
    trackId: item.externalIds.spotify[0],
    score,
    artistMatched,
    fallbackName: item.name,
    fallbackArtists: (item.artists || []).map(a => a.name).join(', '),
    fallbackAlbum: item.albums?.[0]?.name || '',
    fallbackImage: item.albums?.[0]?.image || '',
    fallbackDurationMs: item.durationMs || 0
  };
}

async function searchViaStatsFm(candidates, { expectedDurationSec = 0, rawQuery = '' } = {}) {
  const hitsByTrackId = new Map();
  let bestHit = null;
  let bestScore = -999;
  let bestHasArtistMatch = false;

  const registerHit = (hit) => {
    const prev = hitsByTrackId.get(hit.trackId);
    if (!prev || hit.score > prev.score) {
      hitsByTrackId.set(hit.trackId, hit);
    }
    if (hit.score > bestScore) {
      bestScore = hit.score;
      bestHasArtistMatch = hit.artistMatched;
      bestHit = hit;
    }
  };

  // 1. Track-first search
  for (const cand of candidates.slice(0, 8)) {
    try {
      const q = cand.artist ? `${cand.track} ${cand.artist}` : cand.track;
      const url = `https://api.stats.fm/api/v1/search/elastic?query=${encodeURIComponent(q)}&type=track&limit=50`;
      const json = await fetchJsonWithTimeout(url);
      const tracks = json?.items?.tracks || [];

      for (const item of tracks) {
        const resScore = scoreTrackCandidate(item, cand.track, cand.artist, { expectedDurationSec, rawQuery });
        if (resScore === -1) continue;
        registerHit(buildHitRecord(item, resScore.score, resScore.artistMatched));
      }

      if (bestHasArtistMatch && bestScore >= 210) break;
    } catch (e) {}
  }

  // 2. Artist-first fallback neu track search chua dat diem khop chinh xac cao
  const artistCands = candidates.filter(c => cleanArtistNoise(c.artist));
  const fallbackMainTitle = candidates[0]?.track || '';
  if ((!bestHasArtistMatch || bestScore < 190) && artistCands.length > 0) {
    const seenArtists = new Set();

    for (const cPair of artistCands.slice(0, 3)) {
      const artName = cleanArtistNoise(cPair.artist);
      const targetTrack = cPair.track || fallbackMainTitle;
      const normTitle = normalizeText(targetTrack);
      if (!artName || !normTitle || seenArtists.has(`${artName.toLowerCase()}|${normTitle}`)) continue;
      seenArtists.add(`${artName.toLowerCase()}|${normTitle}`);

      try {
        const aJson = await fetchJsonWithTimeout(`https://api.stats.fm/api/v1/search/elastic?query=${encodeURIComponent(artName)}&type=artist&limit=4`);
        const artists = aJson?.items?.artists || [];

        for (const art of artists.slice(0, 3)) {
          if (art.id) {
            const tJson = await fetchJsonWithTimeout(`https://api.stats.fm/api/v1/artists/${art.id}/tracks?limit=150`);
            for (const item of (tJson?.items || [])) {
              const spId = item?.externalIds?.spotify?.[0];
              if (!spId) continue;
              const sc = scoreTrackCandidate(item, targetTrack, artName, { expectedDurationSec, rawQuery });
              if (sc !== -1) {
                registerHit(buildHitRecord(item, sc.score + 15, true));
              }
            }
          }

          const spArtistId = art.externalIds?.spotify?.[0];
          if (spArtistId && bestScore < 200) {
            const html = await fetchTextWithTimeout(`https://open.spotify.com/embed/artist/${spArtistId}`, {
              headers: { 'User-Agent': 'Mozilla/5.0' }
            });
            const m = html && html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
            if (m) {
              const d = JSON.parse(m[1]);
              const trackList = d.props?.pageProps?.state?.data?.entity?.trackList || [];
              for (const t of trackList) {
                const tNorm = normalizeText(t.title);
                const spMatch = (t.uri || '').match(/spotify:track:([a-zA-Z0-9]{22})/i);
                if (spMatch && (tNorm === normTitle || tNorm.includes(normTitle) || normTitle.includes(tNorm))) {
                  const s = tNorm === normTitle ? 215 : 145;
                  registerHit({ trackId: spMatch[1], score: s, artistMatched: true, fallbackName: t.title || targetTrack, fallbackArtists: art.name || artName, fallbackAlbum: '', fallbackImage: '', fallbackDurationMs: 0 });
                }
              }
            }
          }
        }
      } catch (e) {}
      if (bestHasArtistMatch && bestScore >= 210) break;
    }
  }

  const topMatches = [...hitsByTrackId.values()].sort((a, b) => b.score - a.score).slice(0, 5);
  return { bestHit, topMatches };
}

function pickBestCanonicalMatch(rows, rawQuery) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const qLower = String(rawQuery || '').toLowerCase();
  const qNorm = normalizeText(rawQuery);
  const qTokens = qNorm.split(' ').filter(t => t.length >= 2);
  let best = null;
  let bestPts = -999;

  for (const row of rows) {
    const rawT = String(row.track || '').toLowerCase();
    const tNorm = normalizeText(row.track);
    const aNorm = normalizeText(row.artist);
    if (!tNorm) continue;
    let pts = 0;
    for (const tok of qTokens) {
      if (tNorm.includes(tok)) pts += 3;
      if (aNorm.includes(tok)) pts += 2;
    }
    for (const bad of UNWANTED_VARIANT_WORDS) {
      if (rawT.includes(bad) && !qLower.includes(bad)) {
        pts -= 8;
      }
    }
    if (pts > bestPts) {
      bestPts = pts;
      best = row;
    }
  }
  return bestPts >= 2 ? best : null;
}

async function canonicalizeViaItunes(query) {
  if (!query) return null;
  try {
    const data = await fetchJsonWithTimeout(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=5`);
    const rows = (data?.results || []).map(r => ({
      track: r.trackName || '',
      artist: r.artistName || '',
      album: r.collectionName || '',
      artworkUrl: (r.artworkUrl100 || '').replace('100x100bb', '512x512bb'),
      durationMs: r.trackTimeMillis || 0
    }));
    return pickBestCanonicalMatch(rows, query);
  } catch (e) {
    return null;
  }
}

async function canonicalizeViaDeezer(query) {
  if (!query) return null;
  try {
    const data = await fetchJsonWithTimeout(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=5`);
    const rows = (data?.data || []).map(r => ({
      track: r.title_short || r.title || '',
      artist: r.artist?.name || '',
      album: r.album?.title || '',
      artworkUrl: r.album?.cover_xl || r.album?.cover_big || '',
      durationMs: (r.duration || 0) * 1000
    }));
    return pickBestCanonicalMatch(rows, query);
  } catch (e) {
    return null;
  }
}

async function resolveSpotifyMetadata({ url = '', query = '', track = '', artist = '', noCache = false } = {}) {
  const inputUrl = (url || '').trim();
  const inputQuery = (query || '').trim();
  const cacheKey = `${inputUrl}|${inputQuery}|${(track || '').trim()}|${(artist || '').trim()}`.toLowerCase();

  if (!noCache && cacheKey !== '|||') {
    const cached = RESOLVE_CACHE.get(cacheKey);
    if (cached && (Date.now() - cached.savedAt) < CACHE_TTL_MS) {
      return cached.value;
    }
  }

  // 1. Direct Spotify Track URL / URI / 22-char ID
  const directId = extractSpotifyTrackId(inputUrl) || extractSpotifyTrackId(inputQuery);
  if (directId) {
    const enriched = await enrichSpotifyTrackById(directId);
    if (enriched) {
      const out = { ...enriched, source: 'spotify_direct', matchScore: 220, alternatives: [] };
      RESOLVE_CACHE.set(cacheKey, { savedAt: Date.now(), value: out });
      return out;
    }
  }

  let searchTitle = (track || '').trim();
  let searchArtist = cleanArtistNoise((artist || '').trim());
  let youtubeVideoId = '';
  let youtubeDurationSec = 0;
  let sourceType = 'text_search';

  // 2. YouTube / YouTube Music URL parsing
  const ytMatch = inputUrl.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/|music\.youtube\.com\/watch\?v=)([^"&?\/\s]{11})/i);
  if (ytMatch) {
    youtubeVideoId = ytMatch[1];
    sourceType = 'youtube';
    const [oData, ytHtml] = await Promise.all([
      fetchJsonWithTimeout(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${youtubeVideoId}&format=json`).catch(() => null),
      fetchTextWithTimeout(`https://www.youtube.com/watch?v=${youtubeVideoId}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      }).catch(() => '')
    ]);

    if (oData) {
      const fullTitle = oData.title || '';
      searchArtist = cleanArtistNoise(oData.author_name || '');
      searchTitle = fullTitle;
      const dashMatch = fullTitle.match(/^([^-–—|:]+)[\s]*[-–—|:][\s]*(.+)$/);
      if (dashMatch && !/^[【\[]/.test(fullTitle)) {
        searchArtist = cleanArtistNoise(dashMatch[1].trim());
        searchTitle = dashMatch[2].trim();
      }
      searchTitle = cleanTitleNoise(searchTitle);
    }
    if (ytHtml) {
      const secMatch = ytHtml.match(/"lengthSeconds":"(\d+)"/);
      if (secMatch) youtubeDurationSec = parseInt(secMatch[1], 10);
    }
  } else if (inputUrl && inputUrl.includes('soundcloud.com')) {
    sourceType = 'soundcloud';
    const scData = await fetchJsonWithTimeout(`https://soundcloud.com/oembed?url=${encodeURIComponent(inputUrl)}&format=json`).catch(() => null);
    if (scData) {
      searchTitle = cleanTitleNoise(scData.title || '');
      searchArtist = cleanArtistNoise(scData.author_name || '');
    }
  } else if (inputQuery && !searchTitle) {
    searchTitle = inputQuery;
  }

  let candidates = extractCandidates(searchTitle, searchArtist);
  let { bestHit: hit, topMatches } = await searchViaStatsFm(candidates, {
    expectedDurationSec: youtubeDurationSec,
    rawQuery: `${inputQuery} ${searchTitle}`
  });

  // 3. Fallback song song qua iTunes & Deezer canonical metadata neu Stats.fm chua dat khop chinh xac cao (score < 200)
  let fallbackCanonical = null;
  if (!hit || !hit.artistMatched || hit.score < 200) {
    const qStr = `${candidates[0]?.track || searchTitle} ${searchArtist}`.trim() || inputQuery;
    const [itunesInfo, deezerInfo] = await Promise.all([
      canonicalizeViaItunes(qStr),
      canonicalizeViaDeezer(qStr)
    ]);

    for (const ref of [itunesInfo, deezerInfo]) {
      if (!ref || !ref.track) continue;
      if (!fallbackCanonical) fallbackCanonical = ref;
      const refDurationSec = Math.round((ref.durationMs || 0) / 1000) || youtubeDurationSec;
      const refCands = extractCandidates(ref.track, ref.artist);
      const refRes = await searchViaStatsFm(refCands, {
        expectedDurationSec: refDurationSec,
        rawQuery: qStr
      });
      if (refRes.bestHit && (!hit || refRes.bestHit.score > hit.score)) {
        hit = refRes.bestHit;
        if (refRes.topMatches.length > 0) {
          topMatches = refRes.topMatches;
        }
      }
    }
  }

  // Neu ca si bi sai lech hoan toan so voi ban iTunes/Deezer da xac thuc -> khong gan nham Spotify ID cua ca si khac
  if (hit && !hit.artistMatched && fallbackCanonical && fallbackCanonical.artist) {
    hit = null;
  }

  const formatAlternative = (m) => ({
    trackId: m.trackId,
    trackName: m.fallbackName || '',
    artistName: m.fallbackArtists || '',
    albumName: m.fallbackAlbum || '',
    spotifyImage: extractSpotifyImageAsset(m.fallbackImage),
    previewImage: m.fallbackImage || '',
    durationSec: Math.round((m.fallbackDurationMs || 0) / 1000),
    matchScore: m.score
  });

  if (hit && hit.trackId) {
    const enriched = await enrichSpotifyTrackById(hit.trackId);
    const alternatives = topMatches
      .filter(m => m.trackId !== hit.trackId)
      .slice(0, 4)
      .map(formatAlternative);

    const out = enriched
      ? {
          ...enriched,
          source: sourceType,
          matchScore: hit.score,
          youtubeVideoId,
          youtubeDurationSec,
          alternatives
        }
      : {
          found: true,
          trackId: hit.trackId,
          albumId: '',
          artistIds: [],
          spotifyImage: extractSpotifyImageAsset(hit.fallbackImage),
          previewImage: hit.fallbackImage || '',
          trackName: hit.fallbackName || searchTitle,
          artistName: hit.fallbackArtists || searchArtist,
          albumName: hit.fallbackAlbum || '',
          durationSec: Math.round((hit.fallbackDurationMs || 0) / 1000) || youtubeDurationSec,
          durationMs: hit.fallbackDurationMs || youtubeDurationSec * 1000,
          spotifyUrl: `https://open.spotify.com/track/${hit.trackId}`,
          source: sourceType,
          matchScore: hit.score,
          youtubeVideoId,
          youtubeDurationSec,
          alternatives
        };

    RESOLVE_CACHE.set(cacheKey, { savedAt: Date.now(), value: out });
    return out;
  }

  const fallbackTitle = fallbackCanonical?.track || searchTitle || inputQuery;
  const fallbackArtist = fallbackCanonical?.artist || searchArtist;
  const fallbackAlbum = fallbackCanonical?.album || '';
  const fallbackDuration = Math.round((fallbackCanonical?.durationMs || 0) / 1000) || youtubeDurationSec;
  const fallbackArt = (youtubeVideoId ? `https://i.ytimg.com/vi/${youtubeVideoId}/hqdefault.jpg` : '') || fallbackCanonical?.artworkUrl || '';

  return {
    found: false,
    metadataFound: Boolean(fallbackCanonical || youtubeVideoId),
    trackId: '',
    albumId: '',
    artistIds: [],
    spotifyImage: '',
    previewImage: fallbackArt,
    trackName: fallbackTitle,
    artistName: fallbackArtist,
    albumName: fallbackAlbum,
    durationSec: fallbackDuration,
    durationMs: fallbackDuration * 1000,
    spotifyUrl: '',
    source: sourceType,
    matchScore: 0,
    youtubeVideoId,
    youtubeDurationSec,
    alternatives: []
  };
}

module.exports = {
  extractSpotifyTrackId,
  extractSpotifyImageAsset,
  enrichSpotifyTrackById,
  resolveSpotifyMetadata,
  extractCandidates,
  cleanTitleNoise,
  cleanArtistNoise
};
