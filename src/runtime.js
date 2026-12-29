// Host contract: QuickJS, fetch and Browser.resolve. Never return a player page as a video.
const videoPath = /\.(m3u8|mpd|mp4|webm|mkv)$/i;
const subtitlePath = /\.(vtt|srt|ass)$/i;

function isMediaLink(url, pattern) {
  if (typeof url !== 'string' || url.length > 8192 || /[\s\\\u0000-\u001f]/.test(url)) return false;
  const parts = /^https:\/\/((?:[a-z0-9-]+\.)+[a-z]{2,63})(\/[^?#]*)(?:[?#].*)?$/i.exec(url);
  if (!parts || /(?:^|\.)(?:local|internal|localhost|lan|home|arpa|localdomain)$/i.test(parts[1])) return false;
  if (/(?:^|[./_-])(?:ads?|advert|adserver|doubleclick|trailer|teaser|promo|preview|samples?|preroll|adult|xxx|18\+|youtube|googlevideo)(?:[./_-]|$)/i.test(parts[1]+parts[2])) return false;
  return pattern.test(parts[2]);
}

async function render(path, options) {
  if (!path || !/^\/[^/\\]/.test(path)) return null;
  const target = site + path;
  const page = await Browser.resolve(Object.assign({
    url:target, autoClickPlaySelectors:false, autoClickServers:false
  }, options));
  if (!page || page.error) return null;
  const current = page.finalUrl || target;
  const key = u => u.split(/[?#]/)[0].replace(/\/$/,'');
  if (key(current) !== key(target)) return null;
  // Some sites keep episodes on the same path and use just a query for selection.
  const requested = target.match(/[?&](?:s|season|e|episode)=\d+/g) || [];
  for (const part of requested) {
    if (!current.split(/[?&#]/).slice(1).includes(part.slice(1))) return null;
  }
  if (/<title[^>]*>\s*(?:Just a moment|Access denied|Attention Required|Sign in|Not found|404\b)/i.test(page.html || '')) return null;
  return page;
}

function safeHeaders(source) {
  // The host may supply cookies, authorization and page-specific session data.
  // Never forward them, even on an initial media probe.
  const headers = {};
  for (const k of Object.keys(source || {})) {
    const v = source[k];
    if (typeof v !== 'string' || /[\r\n]/.test(v)) continue;
    if (k.toLowerCase() === 'user-agent') headers['User-Agent'] = v;
    if (/^(origin|referer)$/i.test(k)) {
      const base = /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}(?=\/|$)/i.exec(v);
      if (base) {
        if (k.toLowerCase() === 'referer') headers.Referer = base[0] + '/';
        else headers.Origin = base[0];
      }
    }
  }
  return headers;
}

function captions(page, media) {
  const seen = new Set(), subs = [];
  for (const track of (page.sniffedSubtitles || []).concat(media)) {
    if (!track || !isMediaLink(track.url,subtitlePath) || seen.has(track.url)) continue;
    seen.add(track.url);
    const language = String(track.lang || track.language || track.name || 'und').slice(0,64);
    subs.push({url:track.url,language,headers:safeHeaders(track.headers)});
    if (subs.length === 30) break;
  }
  return subs;
}

async function probe(item, title, subtitles) {
  try {
    const url = item.url, headers = safeHeaders(item.headers);
    const path = url.split(/[?#]/)[0], ext = path.match(videoPath)[1].toLowerCase();
    const playlist = ext === 'm3u8' || ext === 'mpd';
    const res = await fetch(url, {method:playlist ? 'GET':'HEAD', redirect:'manual', headers});
    if (!res.ok || res.status === 204 || (res.url && res.url !== url)) return null;
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (playlist) {
      const text = (await res.text()).trim();
      if (ext === 'm3u8') {
        if (!/^#EXTM3U[\r\n]/.test(text) || !/^#(?:EXT-X-STREAM-INF|EXTINF):/m.test(text) ||
            !/^[^#\s]/m.test(text) || /^#EXT-X-I-FRAMES-ONLY/m.test(text)) return null;
        if (/^#EXT-X-(?:SESSION-)?KEY:.*KEYFORMAT="(?!identity")/mi.test(text)) return null;
      } else if (!/<MPD(?:\s|>)/i.test(text) || !/<(?:AdaptationSet|Representation)\b/i.test(text) ||
                 /<ContentProtection\b/i.test(text)) return null;
    } else {
      if (!/^(?:video\/(?:mp4|webm|x-matroska)|application\/(?:octet-stream|mp4))$/.test(mime)) return null;
      const size = res.headers.get('content-length');
      if (size && Number(size) < 1024 * 1024) return null;
    }
    const height = path.match(/(?:^|[_.\/-])(2160|1440|1080|720|540|480|360|240)p\b/i);
    return {url, name:provider.name, server:provider.name, title:title || provider.name,
      quality:height ? height[1] + 'p' : 'Auto', headers, subtitles};
  } catch (_) { return null; }
}

async function getStreams(tmdbId, mediaType, season, episode, args) {
  try {
    args = args || {};
    const tv = mediaType === 'tv' || mediaType === 'series';
    if ((!tv && mediaType !== 'movie') || (tv && !provider.tv) || args.adult || args.isAdult) return [];
    if (typeof Browser === 'undefined' || typeof Browser.resolve !== 'function') return [];
    const id = String(tmdbId), s = String(season), e = String(episode);
    if (!/^[1-9]\d{0,9}$/.test(id)) return [];
    if (tv && (!/^[1-9]\d{0,3}$/.test(s) || !/^[1-9]\d{0,5}$/.test(e))) return [];
    const title = String(args.title || args.originalTitle || '').trim().slice(0,200);
    const year = /^\d{4}$/.test(String(args.year)) ? String(args.year) : '';
    const path = await locate({id,tv,s,e,title,year});
    if (!path) return [];
    const page = await render(path, {
      timeoutMs:8500, extraDelayAfterLoadMs:4700, autoClickPlaySelectors:provider.click,
      stopOnFirstMediaMatch:true,
      urlSniffRegex:'\\.(?:m3u8|mpd|mp4|mkv|webm)(?:[?#]|$)'
    });
    if (!page) return [];
    const media = (page.sniffedMedia || []).concat((page.sniffedUrls || []).map(url => ({url})));
    const subtitles = captions(page,media), seen = new Set(), pending = [];
    for (const item of media) {
      if (!item || item.isSubtitles || seen.has(item.url) || !isMediaLink(item.url,videoPath)) continue;
      seen.add(item.url);
      pending.push(probe(item,title,subtitles));
      if (pending.length === 3) break;
    }
    return (await Promise.all(pending)).filter(Boolean);
  } catch (_) {
    // A broken provider should not interrupt results from other providers.
    return [];
  }
}
module.exports = {getStreams};
