/**
 * Auto Spotify ID & Metadata Resolver
 * Tu dong nhan dien Spotify Track ID, Album ID, Artist IDs va Cover Image Hash
 * tu link Spotify, link YouTube/YouTube Music, SoundCloud hoac ten bai hat.
 */

function normalizeText(str) {
  return (str || '')
    .toLowerCase()
    .replace(/[\(\[\{].*?[\)\]\}]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTitleNoise(str) {
  return (str || '')
    .replace(/\s*[\(\[\{](?:Official\s*(?:Music\s*Video|Video|Audio|Lyric\s*Video|MV)?|4K|HD|Remaster(?:ed)?|Lyrics?|Visualizer|Vietsub|Audio|OST|Original.*)[\)\]\}]/gi, '')
    .replace(/\b(?:feat\.?|ft\.?)\s+[^-–—|]+$/i, '')
    .trim();
}

function extractCandidates(title, artist) {
  const list = [];
  const cleanTitle = cleanTitleNoise(title);
  const cleanArtist = cleanTitleNoise(artist);

  if (title) list.push({ track: title.trim(), artist: (artist || '').trim() });
  if (cleanTitle) list.push({ track: cleanTitle, artist: cleanArtist });

  const parts = (title || '').split(/[-–—|:]/);
  if (parts.length >= 2) {
    const left = cleanTitleNoise(parts[0]);
    const right = cleanTitleNoise(parts.slice(1).join(' '));
    if (right) {
      list.push({ track: right, artist: left });
      if (cleanArtist) list.push({ track: right, artist: cleanArtist });
      list.push({ track: right, artist: '' });
    }
    if (left) {
      list.push({ track: left, artist: right });
      list.push({ track: left, artist: '' });
    }
  }
  if (cleanTitle) list.push({ track: cleanTitle, artist: '' });

  const seen = new Set();
  return list.filter(item => {
    const key = `${(item.track || '').toLowerCase()}|${(item.artist || '').toLowerCase()}`;
    if (!item.track || seen.has(key)) return false;
    seen.add(key);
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

function decodeHtmlEntities(str) {
  return (str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * Lay day du Spotify Album ID, Artist IDs, Cover Hash va Duration tu 1 Spotify Track ID
 */
async function enrichSpotifyTrackById(trackId) {
  if (!trackId) return null;
  const trackUrl = `https://open.spotify.com/track/${trackId}`;
  const embedUrl = `https://open.spotify.com/embed/track/${trackId}`;
  const headers = {
    'User-Agent': 'Mozilla/5.0'
  };

  const [pageRes, embedRes] = await Promise.allSettled([
    fetch(trackUrl, { headers }),
    fetch(embedUrl, { headers })
  ]);

  let trackName = '';
  let artistName = '';
  let albumName = '';
  let albumId = '';
  const artistIds = [];
  let imageUrl = '';
  let durationSec = 0;
  let durationMs = 0;

  if (pageRes.status === 'fulfilled' && pageRes.value.ok) {
    const html = await pageRes.value.text();
    const metas = parseMetaTags(html);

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

  if (embedRes.status === 'fulfilled' && embedRes.value.ok) {
    const html = await embedRes.value.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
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

function scoreTrackCandidate(item, targetTitle, targetArtist) {
  const spId = item?.externalIds?.spotify?.[0];
  if (!spId) return -1;

  const normItemTitle = normalizeText(item.name);
  const normTargetTitle = normalizeText(targetTitle);
  const normTargetArtist = normalizeText(targetArtist);
  const itemArtists = (item.artists || []).map(a => normalizeText(a.name));

  let score = 30;
  let titleMatched = false;
  let artistMatched = false;

  if (normTargetTitle) {
    if (normItemTitle === normTargetTitle) {
      score += 100;
      titleMatched = true;
    } else if (normItemTitle.includes(normTargetTitle) || normTargetTitle.includes(normItemTitle)) {
      score += 35;
      titleMatched = true;
    } else {
      const targetWords = normTargetTitle.split(' ').filter(w => w.length > 1);
      const hits = targetWords.filter(w => normItemTitle.includes(w)).length;
      if (targetWords.length > 0 && hits / targetWords.length >= 0.6) {
        score += 20;
        titleMatched = true;
      }
    }
  }

  if (!titleMatched) return -1;

  if (normTargetArtist) {
    const artistTokens = normTargetArtist.split(/\s+|,|&|feat|ft/).map(s => s.trim()).filter(s => s.length >= 2);
    for (const aNorm of itemArtists) {
      if (aNorm === normTargetArtist || normTargetArtist.includes(aNorm) || aNorm.includes(normTargetArtist)) {
        score += 85;
        artistMatched = true;
        break;
      }
      if (artistTokens.some(tok => aNorm.includes(tok) || tok.includes(aNorm))) {
        score += 55;
        artistMatched = true;
        break;
      }
    }
  }

  const pop = Number(item.spotifyPopularity || 0);
  score += Math.min(20, pop * 0.2);

  return { score, artistMatched, titleMatched };
}

async function searchViaStatsFm(candidates) {
  let bestHit = null;
  let bestScore = -1;
  let bestHasArtistMatch = false;

  // 1. Track-first search
  for (const cand of candidates.slice(0, 6)) {
    try {
      const url = `https://api.stats.fm/api/v1/search/elastic?query=${encodeURIComponent(cand.track)}&type=track&limit=50`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const json = await res.json();
      const tracks = json.items?.tracks || [];

      for (const item of tracks) {
        const resScore = scoreTrackCandidate(item, cand.track, cand.artist);
        if (resScore === -1) continue;
        if (resScore.score > bestScore) {
          bestScore = resScore.score;
          bestHasArtistMatch = resScore.artistMatched;
          bestHit = {
            trackId: item.externalIds.spotify[0],
            score: resScore.score,
            artistMatched: resScore.artistMatched,
            fallbackName: item.name,
            fallbackArtists: (item.artists || []).map(a => a.name).join(', '),
            fallbackAlbum: item.albums?.[0]?.name || '',
            fallbackImage: item.albums?.[0]?.image || '',
            fallbackDurationMs: item.durationMs || 0
          };
        }
      }

      if (bestHasArtistMatch && bestScore >= 120) break;
    } catch (e) {}
  }

  // 2. Artist-first fallback neu track search chua khop nghe si
  const artistCandidates = [...new Set(candidates.map(c => c.artist).filter(Boolean))];
  if (!bestHasArtistMatch && artistCandidates.length > 0) {
    const mainTitle = candidates[0]?.track || '';
    const normTitle = normalizeText(mainTitle);

    for (const artName of artistCandidates.slice(0, 2)) {
      try {
        const aRes = await fetch(`https://api.stats.fm/api/v1/search/elastic?query=${encodeURIComponent(artName)}&type=artist&limit=3`);
        if (!aRes.ok) continue;
        const aJson = await aRes.json();
        const artists = aJson.items?.artists || [];

        for (const art of artists.slice(0, 2)) {
          // Check Stats.fm artist catalog
          if (art.id) {
            const tRes = await fetch(`https://api.stats.fm/api/v1/artists/${art.id}/tracks?limit=150`);
            if (tRes.ok) {
              const tJson = await tRes.json();
              for (const item of (tJson.items || [])) {
                const spId = item?.externalIds?.spotify?.[0];
                if (!spId) continue;
                const itemNorm = normalizeText(item.name);
                if (itemNorm === normTitle || itemNorm.includes(normTitle) || normTitle.includes(itemNorm)) {
                  const s = itemNorm === normTitle ? 160 : 125;
                  if (s > bestScore) {
                    bestScore = s;
                    bestHasArtistMatch = true;
                    bestHit = {
                      trackId: spId,
                      score: s,
                      artistMatched: true,
                      fallbackName: item.name,
                      fallbackArtists: (item.artists || []).map(a => a.name).join(', '),
                      fallbackAlbum: item.albums?.[0]?.name || '',
                      fallbackImage: item.albums?.[0]?.image || '',
                      fallbackDurationMs: item.durationMs || 0
                    };
                  }
                }
              }
            }
          }

          // Also check Spotify artist embed top tracks
          const spArtistId = art.externalIds?.spotify?.[0];
          if (!bestHasArtistMatch && spArtistId) {
            const embRes = await fetch(`https://open.spotify.com/embed/artist/${spArtistId}`, {
              headers: { 'User-Agent': 'Mozilla/5.0' }
            });
            if (embRes.ok) {
              const html = await embRes.text();
              const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
              if (m) {
                const d = JSON.parse(m[1]);
                const trackList = d.props?.pageProps?.state?.data?.entity?.trackList || [];
                for (const t of trackList) {
                  const tNorm = normalizeText(t.title);
                  const spMatch = (t.uri || '').match(/spotify:track:([a-zA-Z0-9]{22})/i);
                  if (spMatch && (tNorm === normTitle || tNorm.includes(normTitle) || normTitle.includes(tNorm))) {
                    const s = tNorm === normTitle ? 155 : 120;
                    if (s > bestScore) {
                      bestScore = s;
                      bestHasArtistMatch = true;
                      bestHit = { trackId: spMatch[1], score: s, artistMatched: true };
                    }
                  }
                }
              }
            }
          }

          if (bestHasArtistMatch) break;
        }
      } catch (e) {}
      if (bestHasArtistMatch) break;
    }
  }

  return bestHit;
}

async function canonicalizeViaItunes(query) {
  if (!query) return null;
  try {
    const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=3`);
    if (!res.ok) return null;
    const data = await res.json();
    const first = data.results?.[0];
    if (!first) return null;
    return {
      track: first.trackName || '',
      artist: first.artistName || '',
      album: first.collectionName || '',
      artworkUrl: (first.artworkUrl100 || '').replace('100x100bb', '512x512bb'),
      durationMs: first.trackTimeMillis || 0
    };
  } catch (e) {
    return null;
  }
}

/**
 * Ham hop nhat: nhan Link Spotify, Link YouTube/SoundCloud, hoac Ten bai hat / Ca si
 * -> Tu dong nhan dien & tra ve day du Spotify Track ID, Album ID, Artist IDs, Image Asset Hash.
 */
async function resolveSpotifyMetadata({ url = '', query = '', track = '', artist = '' } = {}) {
  const inputUrl = (url || '').trim();
  const inputQuery = (query || '').trim();

  // 1. Direct Spotify Track URL / URI / 22-char ID
  const directId = extractSpotifyTrackId(inputUrl) || extractSpotifyTrackId(inputQuery);
  if (directId) {
    const enriched = await enrichSpotifyTrackById(directId);
    if (enriched) {
      return { ...enriched, source: 'spotify_direct', matchScore: 200 };
    }
  }

  let searchTitle = (track || '').trim();
  let searchArtist = (artist || '').trim();
  let youtubeVideoId = '';
  let youtubeDurationSec = 0;
  let youtubeImage = '';
  let sourceType = 'text_search';

  // 2. YouTube / YouTube Music URL parsing
  const ytMatch = inputUrl.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/|music\.youtube\.com\/watch\?v=)([^"&?\/\s]{11})/i);
  if (ytMatch) {
    youtubeVideoId = ytMatch[1];
    sourceType = 'youtube';
    youtubeImage = `youtube:${youtubeVideoId}`;
    try {
      const oRes = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${youtubeVideoId}&format=json`);
      if (oRes.ok) {
        const oData = await oRes.json();
        const fullTitle = oData.title || '';
        searchArtist = oData.author_name || '';
        searchTitle = fullTitle;
        const dashMatch = fullTitle.match(/^([^-–—|:]+)[\s]*[-–—|:][\s]*(.+)$/);
        if (dashMatch) {
          searchArtist = dashMatch[1].trim();
          searchTitle = dashMatch[2].trim();
        }
        searchTitle = cleanTitleNoise(searchTitle);
      }
      const ytPage = await fetch(`https://www.youtube.com/watch?v=${youtubeVideoId}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      });
      if (ytPage.ok) {
        const html = await ytPage.text();
        const secMatch = html.match(/"lengthSeconds":"(\d+)"/);
        if (secMatch) youtubeDurationSec = parseInt(secMatch[1], 10);
      }
    } catch (e) {}
  } else if (inputUrl && inputUrl.includes('soundcloud.com')) {
    sourceType = 'soundcloud';
    try {
      const scRes = await fetch(`https://soundcloud.com/oembed?url=${encodeURIComponent(inputUrl)}&format=json`);
      if (scRes.ok) {
        const scData = await scRes.json();
        searchTitle = cleanTitleNoise(scData.title || '');
        searchArtist = scData.author_name || '';
      }
    } catch (e) {}
  } else if (inputQuery && !searchTitle) {
    searchTitle = inputQuery;
  }

  let candidates = extractCandidates(searchTitle, searchArtist);
  let hit = await searchViaStatsFm(candidates);

  // 3. Fallback qua iTunes canonical metadata neu Stats.fm chua khop artist
  if (!hit || !hit.artistMatched) {
    const qStr = inputQuery || `${searchTitle} ${searchArtist}`.trim();
    const itunesInfo = await canonicalizeViaItunes(qStr);
    if (itunesInfo && itunesInfo.track) {
      const itunesCands = extractCandidates(itunesInfo.track, itunesInfo.artist);
      const itunesHit = await searchViaStatsFm(itunesCands);
      if (itunesHit && (!hit || itunesHit.score > hit.score)) {
        hit = itunesHit;
      }
    }
  }

  if (hit && hit.trackId) {
    const enriched = await enrichSpotifyTrackById(hit.trackId);
    if (enriched) {
      return {
        ...enriched,
        source: sourceType,
        matchScore: hit.score,
        youtubeVideoId,
        youtubeDurationSec
      };
    }
    return {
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
      youtubeDurationSec
    };
  }

  return {
    found: false,
    trackId: '',
    albumId: '',
    artistIds: [],
    spotifyImage: '',
    previewImage: youtubeVideoId ? `https://i.ytimg.com/vi/${youtubeVideoId}/hqdefault.jpg` : '',
    trackName: searchTitle || inputQuery,
    artistName: searchArtist,
    albumName: '',
    durationSec: youtubeDurationSec,
    durationMs: youtubeDurationSec * 1000,
    spotifyUrl: '',
    source: sourceType,
    matchScore: 0,
    youtubeVideoId,
    youtubeDurationSec
  };
}

module.exports = {
  extractSpotifyTrackId,
  extractSpotifyImageAsset,
  enrichSpotifyTrackById,
  resolveSpotifyMetadata,
  extractCandidates,
  cleanTitleNoise
};
