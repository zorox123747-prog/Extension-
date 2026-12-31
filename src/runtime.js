// Host contract: QuickJS, fetch and Browser.resolve. Never return a player page as a video.
const videoPath = /\.(m3u8|mpd|mp4|webm|mkv)$/i;
const subtitlePath = /\.(vtt|srt|ass)$/i;

function isMediaLink(url, pattern) {
  if (typeof url !== 'string' || url.length > 8192 || /[\s\\\u0000-\u001f]/.test(url)) return false;
  const parts = /^https:\/\/((?:[a-z0-9-]+\.)+[a-z]{2,63})(\/[^?#]*)(?:[?#].*)?$/i.exec(url);
  if (/\/screenshare\.webm(?:[?#]|$)/i.test(url)) return false;
  if (!parts || /(?:^|\.)(?:local|internal|localhost|lan|home|arpa|localdomain)$/i.test(parts[1])) return false;
  if (/(?:^|[./_-])(?:ads?|advert|adserver|doubleclick|trailer|teaser|promo|preview|samples?|preroll|adult|xxx|18\+|youtube|googlevideo)(?:[./_-]|$)/i.test(parts[1]+parts[2])) return false;
  return !pattern || pattern.test(parts[2]);
}

// Use the same URL for the probe and native playback. The Android player
// treats a literal pipe as an inline header separator and escapes brackets.
// Preserve query order, repeated parameters and existing percent escapes.
function playbackUrl(raw) {
  if (!isMediaLink(raw)) return null;
  const value = raw.split('#')[0];
  if (/\|[^&|?]*=/.test(value)) return null;
  const start = value.indexOf('/',8);
  const origin = value.slice(0,start).toLowerCase();
  const query = value.indexOf('?',start);
  const path = value.slice(start+1,query<0 ? value.length : query);
  const out = [];
  for (const part of path.split('/')) {
    const dot = part.replace(/%2e/gi,'.');
    if (dot === '..') {
      if (!out.length) return null;
      out.pop();
    } else if (dot !== '.') out.push(part);
  }
  if (/^(?:\.|%2e){1,2}$/i.test(path.slice(path.lastIndexOf('/')+1))) out.push('');
  const clean = (origin+'/'+out.join('/')+(query<0 ? '' : value.slice(query)))
    .replace(/\|/g,'%7C').replace(/\[/g,'%5B').replace(/\]/g,'%5D');
  return isMediaLink(clean) ? clean : null;
}

// Resolve a media reference against the URL of its
// containing document. QuickJS here does not resolve dot segments.
function resolveMediaReference(base,uri) {
  if (!uri || /[\\\s#]/.test(uri) || uri.startsWith('//')) return null;
  const origin = base.slice(0,base.indexOf('/',8));
  const clean = base.split(/[?#]/)[0];
  const raw = uri.startsWith('/') ? origin+uri :
    uri.startsWith('?') ? clean+uri :
    /^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : clean.slice(0,clean.lastIndexOf('/')+1)+uri;
  const url = playbackUrl(raw);
  return url === base ? null : url;
}

// Some installed Android versions send a literal Kotlin placeholder to
// querySelector and never finish a selector/text wait. Use the resolver's
// bounded media wait for dynamic pages and check the resulting HTML ourselves.
function dynamicPage(timeoutMs) {
  return {timeoutMs,extraDelayAfterLoadMs:3500,stopOnFirstMediaMatch:false,
    urlSniffRegex:'\\.(?:m3u8|mpd|mp4|mkv)(?:[?#]|$)'};
}

async function render(path, options) {
  if (!path || !/^\/[^/\\]/.test(path)) return null;
  const target = site + path;
  const page = await Browser.resolve(Object.assign({
    url:target, autoClickPlaySelectors:false, autoClickServers:false
  }, options));
  if (!page || page.error) return null;
  // WebView can escape angle brackets in the serialized outerHTML. The
  // installed bridge restores quotes but leaves these escapes in place.
  if (typeof page.html==='string' && !page.html.includes('<') && /\\u003c/i.test(page.html)) {
    page.html=page.html.replace(/\\u003c/gi,'<').replace(/\\u003e/gi,'>').replace(/\\u0026/g,'&');
  }
  const current = page.finalUrl || target;
  const key = u => u.split('?')[0].replace(/\/$/,'');
  if (key(current) !== key(target)) {
    // 1Waves can canonicalize a localized slug. It must still be the same
    // media type and numeric ID on the same site, in watch mode.
    const identity = u => /^https:\/\/www\.1waves\.gd\/(movies|tv)\/(\d+)-[a-z0-9-]+$/i.exec(key(u));
    const a = identity(target), b = identity(current);
    if (!a || !b || a[1] !== b[1] || a[2] !== b[2] || !/[?&]streaming=true(?:&|$)/.test(current)) return null;
  }
  // Match both query spellings used by the TV players. Do not accept
  // missing or conflicting episode selectors after navigation.
  for (const field of [/^(?:s|season)=/i,/^(?:e|episode)=/i]) {
    const values = u => u.split(/[?&#]/).slice(1).filter(v=>field.test(v)).map(v=>v.split('=')[1]);
    const expected = values(target), actual = values(current);
    if (expected.length && (!actual.length || actual.some(v=>v !== expected[0]))) return null;
  }
  if (site === 'https://cinejoy.pk' && (page.jsResult === 'service-unavailable' || /<title[^>]*>\s*(?:50[0234]\b|service unavailable|bad gateway)/i.test(page.html || ''))) return null;
  if (site === 'https://aether.st' && page.jsResult === 'verification-required') return null;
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
    const url = track && playbackUrl(track.url);
    if (!url || !isMediaLink(url,subtitlePath) || seen.has(url)) continue;
    seen.add(url);
    const language = String(track.lang || track.language || track.name || 'und').slice(0,64);
    subs.push({url,language,headers:safeHeaders(track.headers)});
    if (subs.length === 30) break;
  }
  return subs;
}

function mediaFormat(item) {
  if (!item || item.isSubtitles || !isMediaLink(item.url)) return null;
  const path = item.url.split(/[?#]/)[0];
  // A fragmented MP4 initialization segment isn't a playable movie.
  if (/\/(?:init|initialization)(?:[_.-][^/]*)?\.mp4$/i.test(path)) return null;
  const ext = path.match(videoPath);
  if (ext) return ext[1].toLowerCase();
  // Android's resolver can return an HLS manifest as an untyped URL.
  // probe() still checks the actual playlist before exposing it to playback.
  if (/\/(?:master|playlist|index)\.txt$/i.test(path)) return 'm3u8';
  // WebView can report the request before it has a response MIME type.
  // Keep this limited to playlist names and require a valid HLS body in probe().
  if (site === 'https://www.1waves.gd' && !item.mimeType && /\/hls\/(?:master|playlist|index)$/i.test(path)) return 'm3u8';
  if (/\.(?:ts|m4s|vtt|srt|ass|aac|mp3|html?|js|css|webp|png|jpg)$/i.test(path)) return null;
  const mime = String(item.mimeType || '').split(';')[0].trim().toLowerCase();
  if (/^(?:application|audio)\/(?:x-|vnd\.apple\.)?mpegurl$/.test(mime)) return 'm3u8';
  if (mime === 'application/dash+xml') return 'mpd';
  if (mime === 'video/mp4') return 'mp4';
  if (mime === 'video/webm') return 'webm';
  if (mime === 'video/x-matroska') return 'mkv';
  return null;
}

function validFile(res, partial) {
  const mime = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!/^(?:video\/(?:mp4|webm|x-matroska)|application\/mp4)$/i.test(mime)) return false;
  if (partial) {
    const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(res.headers.get('content-range') || '');
    return res.status === 206 && range && Number(range[1]) === 2047 && Number(range[2]) >= 1048576;
  }
  const size = res.headers.get('content-length');
  return res.status === 200 && (!size || Number(size) >= 1048576);
}

// QuickJS has no DOMParser. Inspect the video declarations only and leave
// representation selection, segment templates and audio to Android Media3.
function dashVideo(text) {
  if (text.length>1500000 || /<!DOCTYPE|<!ENTITY|<(?:[\w.-]+:)?(?:ContentProtection|pssh|html|script)\b/i.test(text)) return null;
  const xml = text.replace(/<!--[\s\S]*?-->/g,'').replace(/<(\/?)[\w.-]+:/g,'<$1').trim();
  if (!/^(?:<\?xml\b[^>]*>\s*)?<MPD\b/.test(xml) || !/<\/MPD\s*>$/.test(xml) ||
      !/<Period\b/.test(xml) || !/<\/Period\s*>/.test(xml)) return null;
  const groups = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet\s*>/g;
  const video = /\b(?:contentType\s*=\s*["']video["']|mimeType\s*=\s*["']video\/|height\s*=\s*["'][1-9]|codecs\s*=\s*["'](?:avc[13]|hvc1|hev1|av01|vp0?9))/i;
  let group, count=0;
  while ((group=groups.exec(xml))) {
    if (/\b(?:contentType|mimeType)\s*=\s*["'](?:audio|text)\b/i.test(group[1])) continue;
    const reps = group[2].match(/<Representation\b[^>]*>/g) || [];
    if (!reps.length) continue;
    const tracks = video.test(group[1]) ? reps : reps.filter(tag=>video.test(tag));
    count = Math.max(count,tracks.length);
  }
  if (!count || !/<(?:SegmentTemplate\b[^>]*\bmedia\s*=|SegmentURL\b|BaseURL\b[^>]*>\s*[^<\s])/.test(xml)) return null;
  return {isAdaptive:count>1};
}

async function probe(item, ext, title, subtitles, denied, until) {
  try {
    let url = item.url, selectedQuality, fixed, isAdaptive;
    const headers = safeHeaders(item.headers);
    const playlist = ext === 'm3u8' || ext === 'mpd';
    const options = {method:playlist ? 'GET':'HEAD', redirect:'manual', headers};
    const origin = url.slice(0,url.indexOf('/',8));
    if (denied.has(origin)) return null;
    const request = async opts => {
      if (denied.has(origin)) throw new Error('Origin unavailable');
      const response = await fetch(url,opts);
      if ([401,403,429].includes(response.status) || response.headers?.get('cf-mitigated')==='challenge') {
        denied.add(origin);
        throw new Error('Origin unavailable');
      }
      return response;
    };
    let res = await request(options);
    if (res.url && res.url !== url) return null;
    if ([301,302,307,308].includes(res.status)) {
      // One same-origin canonical redirect only. No cross-site header forwarding.
      const location = res.headers.get('location') || '';
      const next = playbackUrl(/^\/[^/]/.test(location) ? origin + location : location);
      if (!next || !next.startsWith(origin + '/') || next === url) return null;
      url = next;
      res = await request(options);
      if (res.url && res.url !== url) return null;
    }
    const path = url.split(/[?#]/)[0];
    if (playlist) {
      if (!res.ok || res.status !== 200) return null;
      const text = (await res.text()).trim();
      if (ext === 'm3u8') {
        if (!/^#EXTM3U[\r\n]/.test(text) || !/^#(?:EXT-X-STREAM-INF|EXTINF):/m.test(text) ||
            !/^[^#\s]/m.test(text) || /^#EXT-X-I-FRAMES-ONLY/m.test(text)) return null;
        if (/^#EXT-X-(?:SESSION-)?KEY:.*KEYFORMAT="(?!identity")/mi.test(text)) return null;
        const checkStart = typeof item.checkStart === 'function' ? item.checkStart :
          typeof wavesStart === 'function' ? wavesStart : null;
        const selection = await checkHls(url,text,headers,denied,checkStart,until);
        if (!selection) return null;
        isAdaptive = selection.url === url && /^#EXT-X-STREAM-INF:/m.test(text);
        url = selection.url;
        selectedQuality = selection.quality;
        fixed = selection.fixed;
      } else {
        const dash = dashVideo(text);
        if (!dash) return null;
        isAdaptive = dash.isAdaptive;
      }
    } else if (res.status === 405 || res.status === 501) {
      // Some CDNs support GET only. Keep the range on the probe, never on the player.
      const partial = Object.assign({}, headers, {Range:'bytes=0-2047'});
      res = await request({method:'GET',redirect:'manual',headers:partial});
      if (!res.ok || (res.url && res.url !== url) || !validFile(res,true)) return null;
    } else if (!res.ok || !validFile(res,false)) return null;
    const height = path.match(/(?:^|[_.\/-])(2160|1440|1080|720|540|480|360|240)p\b/i);
    const stream = {url, fixed, format:ext, name:provider.name, server:provider.name, title:title || provider.name,
      quality:selectedQuality || (height ? height[1] + 'p' : 'Auto'), headers, subtitles};
    if (ext === 'm3u8') Object.assign(stream,{type:'hls',streamType:'hls',isAdaptive});
    if (ext === 'mpd') Object.assign(stream,{type:'dash',streamType:'dash',isAdaptive});
    return stream;
  } catch (_) { return null; }
}

// currentSrc is a DOM property, so it may be missing from outerHTML.
// Read only a single ordinary movie player on the title page.
function activePlayer() {
  // CineJoy may display a server error inside an HTTP 200 document.
  if (typeof location !== 'undefined' && location.hostname === 'cinejoy.pk' &&
      /\b50[0234]\s+Something went wrong\b/i.test((document.body?.innerText || '').slice(0,500))) return 'service-unavailable';
  if (typeof location !== 'undefined' && location.hostname === 'aether.st') {
    for (const heading of document.querySelectorAll('h2')) {
      if (heading.getClientRects().length && /^Are you a robot/i.test(heading.textContent.trim())) return 'verification-required';
    }
  }
  const list = document.querySelectorAll('video');
  if (list.length !== 1) return '';
  const video = list[0];
  if (video.hidden || video.loop || !video.currentSrc || video.error ||
      video.closest('[hidden],[aria-hidden="true"]') ||
      /trailer|promo|preview|teaser/i.test(video.className + ' ' + video.id + ' ' + video.getAttribute('aria-label'))) return '';
  return encodeURIComponent(video.currentSrc);
}

// Some native video elements expose a source before issuing any media requests.
// Only consider the one visible player. Never treat trailer cards or an iframe as a file.
function playerSources(page) {
  if (!page.html || !/<video\b/i.test(page.html)) return [];
  const html = String(page.html).replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
  const players = html.match(/<video\b[^>]*>[\s\S]*?<\/video>/gi) || [];
  if (players.length !== 1) return [];
  const tags = players[0].match(/<(?:video|source)\b[^>]*>/gi) || [];
  if (!tags.length || /\b(?:trailer|preview|promo|teaser|hidden|loop)\b/i.test(tags[0])) return [];
  const list = [];
  if (typeof page.jsResult === 'string' && page.jsResult.length <= 24576) {
    try {
      const url = decodeURIComponent(page.jsResult);
      if (mediaFormat({url})) list.push({url,headers:{Referer:site+'/'}});
    } catch (_) { /* Keep checking declared sources. */ }
  }
  let base = page.finalUrl || site+'/';
  const declared = /<base\b[^>]*\shref\s*=\s*["']([^"']*)["']/i.exec(html);
  if (declared && declared[1]) {
    const resolved = resolveMediaReference(base,declared[1].replace(/&amp;/gi,'&'));
    base = resolved && resolved.startsWith(site+'/') ? resolved : null;
  }
  for (const tag of tags) {
    const src = /\ssrc\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!src) continue;
    const value = src[1].replace(/&amp;/gi,'&');
    const url = value.startsWith('//') ? 'https:' + value :
      /^https:\/\//i.test(value) ? value : base && resolveMediaReference(base,value);
    const type = /\stype\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (isMediaLink(url)) list.push({url,mimeType:type && type[1],headers:{Referer:site+'/'}});
  }
  return list;
}

function streamChoices(streams) {
  const out = new Map();
  for (const stream of streams) {
    const fixed = stream.fixed;
    delete stream.fixed;
    out.set(stream.url,stream);
    if (fixed && !out.has(fixed.url)) {
      out.set(fixed.url,Object.assign({},stream,{url:fixed.url,quality:fixed.height+'p',
        subServer:stream.subServer+' Fixed',streamType:'hls',isAdaptive:false}));
    }
  }
  return Array.from(out.values());
}

// Preserve fast alternate qualities, but never let a stalled mirror consume
// the host's entire plugin deadline after a usable stream is available.
function collectStreams(requests,timeout) {
  if (!requests.length) return Promise.resolve([]);
  return new Promise(resolve => {
    const ready = [];
    let left = requests.length, timer, finished = false;
    // QuickJS fetch does not implement AbortSignal. Bound our wait for a
    // batch without scheduling extra attempts on a server that denied access.
    const deadline = typeof setTimeout === 'function' ? setTimeout(finish,timeout) : undefined;
    function finish() {
      if (finished) return;
      finished = true;
      if (timer !== undefined) clearTimeout(timer);
      if (deadline !== undefined) clearTimeout(deadline);
      resolve(ready.filter(Boolean));
    }
    requests.forEach((request,index) => request.then(stream => {
      if (finished) return;
      ready[index] = stream;
      if (!--left) finish();
      else if (stream && timer === undefined) {
        if (typeof setTimeout === 'function') timer = setTimeout(finish,120);
        else Promise.resolve().then(finish);
      }
    }));
  });
}

// Yggdrasil can retain the IMDb ID when TMDB mapping isn't configured.
// Require a positive match for both the ID and the requested content type.
async function catalogEntry(imdb,tv) {
  const type = tv ? 'series' : 'movie';
  const path = '/meta/' + type + '/' + imdb + '.json';
  const options = {redirect:'manual'};
  let response = await fetch('https://v3-cinemeta.strem.io' + path, options);
  if ([301,302,307,308].includes(response.status)) {
    const live = 'https://cinemeta-live.strem.io' + path;
    if (response.headers.get('location') !== live) return null;
    response = await fetch(live, options);
  }
  if (!response.ok) return null;
  const meta = (await response.json()).meta;
  if (!meta || meta.type !== type || (meta.imdb_id || meta.id) !== imdb || meta.adult || meta.isAdult) return null;
  const id = String(meta.moviedb_id || meta.tmdb_id || '');
  if (!/^[1-9]\d{0,9}$/.test(id)) return null;
  const date = /^(\d{4})\b/.exec(String(meta.year || meta.releaseInfo || meta.released || ''));
  return {id, title:typeof meta.name === 'string' ? meta.name.trim().slice(0,200) : '', year:date ? date[1] : ''};
}

async function getStreams(tmdbId, mediaType, season, episode, args) {
  try {
    const deadline = Date.now() + 18500;
    args = args || {};
    const tv = mediaType === 'tv' || mediaType === 'series';
    if ((!tv && mediaType !== 'movie') || (tv && !provider.tv) || args.adult || args.isAdult) return [];
    if (typeof loadFluxPage !== 'function' && (typeof Browser === 'undefined' || typeof Browser.resolve !== 'function')) return [];
    const s = String(season), e = String(episode);
    if (tv && (!/^[1-9]\d{0,3}$/.test(s) || !/^[1-9]\d{0,5}$/.test(e))) return [];
    let id = String(tmdbId || args.tmdbId || args.id || args.imdbId || '').trim().replace(/^(?:tmdb|imdb)[:\/]/i,'');
    const typed = /^(movie|tv|series)[:/](.+)$/i.exec(id);
    if (typed) {
      if ((typed[1].toLowerCase() === 'movie') === tv) return [];
      id = typed[2];
    }
    if (tv && id.endsWith(':' + s + ':' + e)) id = id.slice(0, -(s.length + e.length + 2));
    let title = String(args.title || args.originalTitle || '').trim().slice(0,200);
    let year = /^\d{4}$/.test(String(args.year)) ? String(args.year) : '';
    if (/^tt\d{7,10}$/.test(id)) {
      if (args.imdbId && args.imdbId !== id) return [];
      // Title-search providers can work directly, without a second metadata request.
      if (!provider.byTitle || !title || !year) {
        const mapped = await catalogEntry(id,tv);
        if (!mapped) return [];
        id = mapped.id;
        title = title || mapped.title;
        year = year || mapped.year;
      }
    } else if (!/^[1-9]\d{0,9}$/.test(id)) return [];
    const suffix = /^(.+?)\s+\((\d{4})\)$/.exec(title);
    if (suffix && (!year || suffix[2] === year)) {
      title = suffix[1];
      year = suffix[2];
    }
    if (!tv && typeof movieIdentity === 'function' && (!title || (!year && provider.byTitle))) {
      const info = await movieIdentity(id);
      if (!info || (year && year !== info.year)) return [];
      title = info.title;
      year = info.year;
    }
    const originalTitle = String(args.originalTitle || '').trim().slice(0,200);
    const path = await locate({id,tv,s,e,title,year,originalTitle});
    if (!path) return [];
    const direct = typeof fluxSources === 'function';
    // Reserve time for stream checks after the title lookup.
    const watchMs = Math.min(9800,deadline - Date.now() - 2500);
    if (watchMs < 500) return [];
    const alternate = typeof alternateFallback === 'function';
    const page = direct ? await loadFluxPage(path,deadline) : await render(path, alternate ? {
      timeoutMs:watchMs,stopOnFirstMediaMatch:true,urlSniffRegex:playerPattern(id,tv,s,e),
      evaluateJsAfterLoad:'(' + activePlayer.toString() + ')()'
    } : {
      timeoutMs:watchMs, extraDelayAfterLoadMs:Math.min(6000,watchMs), autoClickPlaySelectors:provider.click,
      evaluateJsAfterLoad:'(' + activePlayer.toString() + ')()',
      // 1Waves preloads a screen-sharing demo before its player has initialized.
      stopOnFirstMediaMatch:site !== 'https://www.1waves.gd',
      urlSniffRegex:site === 'https://www.1waves.gd'
        ? '^https://[^?#]+(?:\\.(?:m3u8|mpd|mp4|mkv)|/(?:master|playlist|index)\\.txt|/hls/(?:master|playlist|index))(?:[?#]|$)'
        : '\\.(?:m3u8|mpd|mp4|mkv|webm)(?:[?#]|$)'
    });
    if (!page) return [];
    const media = (page.sniffedMedia || []).concat((page.sniffedUrls || []).map(url => ({url})));
    const subtitles = captions(page,media), candidates = new Map();
    // A bad network candidate (for example, a dead preloaded playlist)
    // must not suppress the actual player. Retain its original headers when
    // Android also captured that same URL.
    if (direct && page.finalUrl !== site + path) return [];
    const extra = direct ? fluxSources(page) : [];
    const players = extra.concat(playerSources(page));
    const declared = direct && Array.isArray(page.fluxRows);
    for (const item of declared ? extra : players.concat(media)) {
      const url = item && playbackUrl(item.url);
      if (!url) continue;
      const normalized = url === item.url ? item : Object.assign({},item,{url});
      const ext = mediaFormat(normalized);
      if (!ext) continue;
      const prev = candidates.get(url);
      if (!prev || (item.headers && !prev.network)) {
        candidates.set(url,{item:normalized,ext,network:!players.includes(item)});
      }
    }
    const denied = new Set();
    const queue = Array.from(candidates.values()).slice(0,6);
    const labels = new Map(extra.map(row=>[playbackUrl(row.url),row]));
    const verified = [];
    let lookupEnd = deadline;
    // Ordinary discovery returns the first successful batch. LatestMovies
    // lists named choices on one host, so retain each result as checks finish.
    while (queue.length) {
      const budget = lookupEnd - Date.now();
      if (budget < 200) break;
      // Check listed mirrors in order and stop on an access error.
      if (declared && denied.size) break;
      const batch = queue.splice(0,declared ? 1 : 3);
      const timeout = queue.length ? Math.min(3200,Math.floor(budget/2)) : Math.min(5000,budget);
      const until = Date.now()+timeout;
      const streams = await collectStreams(batch.map(async ({item,ext}) => {
        const stream = await probe(item,ext,title,subtitles,denied,until);
        const label = labels.get(item.url);
        if (stream && label) {
          stream.subServer = label.subServer;
          if (stream.url === item.url && label.quality !== 'Auto') stream.quality = label.quality;
        }
        return stream;
      }),timeout);
      if (!streams.length) continue;
      if (!declared) return streamChoices(streams);
      if (!verified.length) lookupEnd = Math.min(lookupEnd,Date.now()+4000);
      verified.push(...streams);
    }
    if (verified.length) return streamChoices(verified);
    if (alternate && !denied.size && page.finalUrl === site+path) {
      return await alternateFallback(page,{id,tv,s,e,title,deadline});
    }
    if (!tv && typeof wavesDirect === 'function' && !denied.size &&
        page.finalUrl === site+path && (/<iframe\b/i.test(page.html || '') ||
        media.some(item=>item && /\/screenshare\.webm(?:[?#]|$)/i.test(item.url)))) {
      return await wavesDirect({id,path,title,year,deadline,denied,subtitles});
    }
    return [];
  } catch (_) {
    // A broken provider should not interrupt results from other providers.
    return [];
  }
}
module.exports = {getStreams};
