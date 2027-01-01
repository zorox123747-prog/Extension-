// LatestMovies Test · by 0kaarun. Standalone retry test based on v0.3.6.
'use strict';
const provider = {"name":"LatestMovies Test","tv":true,"byTitle":false,"click":false};
const site = 'https://latestmovies.net';


// Read only literal JSON from the movie/episode document. Never evaluate
// page scripts or send other player state, credentials or proof fields.
function readFluxDocument(page, url) {
  if (!page || page.finalUrl !== url) return null;
  const html = String(page.html || '');
  if (html.length > 1024000 ||
      /<title[^>]*>\s*(?:Just a moment|Access denied|Attention Required|Sign in|Not found|404\b|50[0234]\b)/i.test(html)) return null;
  const modern = /\bwindow\.__FLUX\s*=/g;
  const legacy = /\bconst\s+STREAMS\s*=/g;
  const hasConfig = modern.test(html);
  const hasList = legacy.test(html);
  if (!hasConfig && !hasList) return page;
  if ((hasConfig && hasList) || modern.test(html) || legacy.test(html)) return null;
  const tv = url.includes('&type=tv&');
  let entries, tracks = [];
  try {
    if (hasConfig) {
      const field = /<script\b[^>]*>\s*window\.__FLUX\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script\s*>/i.exec(html);
      if (!field) return null;
      const config = JSON.parse(field[1]);
      if (config.isTv !== tv || config.adult || config.isAdult) return null;
      entries = config.streams;
      if (Array.isArray(config.subs)) {
        tracks = config.subs.slice(0,60).filter(t => t && typeof t.url === 'string' &&
          /^https:\/\/cache\.vdrk\.site\/v3\/[^?#\s]+\.vtt(?:\?[^#\s]*)?$/i.test(t.url) &&
          typeof t.lang === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]+)?$/i.test(t.lang))
          .map(t => ({url:t.url,lang:t.lang}));
      }
    } else {
      const field = /(?:^|[;>\n])\s*const\s+STREAMS\s*=\s*(\[[\s\S]*?\])\s*;/.exec(html);
      if (!field) return null;
      entries = JSON.parse(field[1]);
    }
  } catch (_) { return null; }
  if (!Array.isArray(entries) || !entries.length) return null;
  return {finalUrl:url, userAgent:page.userAgent, fluxRows:entries,
    sniffedSubtitles:tracks.concat(page.sniffedSubtitles || [])};
}

async function loadFluxPage(path,deadline) {
  if (!/^\/embed\/flux\?id=\d+&type=(?:movie|tv&s=\d+&e=\d+)$/.test(path)) return null;
  const url = site + path;
  // FetchBridge and the native player use different defaults. Identify our
  // direct client consistently from the title request through playback.
  const userAgent = 'Yggdrasil (Android)';
  const response = await fetch(url,{method:'GET',redirect:'manual',headers:{'User-Agent':userAgent}});
  if (!response.ok || response.status !== 200 || response.url !== url) return null;
  const html = await response.text();
  if (typeof html !== 'string') return null;
  const doc = readFluxDocument({html,finalUrl:url,userAgent},url);
  if (!doc || doc.fluxRows) return doc;
  if (!/<(?:html|body)[\s>]/i.test(html) || typeof Browser === 'undefined') return null;
  const timeoutMs = Math.min(8500,deadline - Date.now() - 2500);
  if (timeoutMs < 500) return null;
  const page = await render(path,{timeoutMs,stopOnFirstMediaMatch:false,extraDelayAfterLoadMs:0});
  return readFluxDocument(page,url);
}

function fluxSources(page) {
  const rows = [];
  for (const row of page.fluxRows || []) {
    if (!row || row.type !== 'hls' || typeof row.url !== 'string') continue;
    const juniper = row.label==='Juniper' &&
      /^https:\/\/api\.latestmovies\.net\/stream\/[A-Za-z0-9_-]{16,}\.m3u8(?:\?[^#"'<>\s]*)?$/.test(row.url);
    // These player entries have no file extension. Keep the exact published
    // address and use the provider's format hint only to start validation.
    const play = ['Blend 1','Oregano','Mace','Fennel'].includes(row.label) &&
      /^https:\/\/api\.latestmovies\.net\/v1\/play\/[A-Za-z0-9_-]{32,2048}$/.test(row.url);
    if (!juniper && !play) continue;
    const q = /\b(240|360|480|540|720|1080|1440|2160)p\b/i.exec(String(row.quality || ''));
    const headers = {Referer:site+'/'};
    if (page.userAgent) headers['User-Agent'] = page.userAgent;
    rows.push({url:row.url,quality:q ? q[1]+'p' : 'Auto',headers,subServer:row.label,
      mimeType:'application/vnd.apple.mpegurl',checkStart:play ? checkedFluxStart : fluxStart});
    if (rows.length === 6) break;
  }
  return rows;
}

async function fluxStart(playlist,text,headers,denied,hasBackup) {
  if (!playlist.startsWith('https://api.latestmovies.net/')) return 'unknown';
  return checkStartupParts(playlist,text,headers,denied,hasBackup,false);
}

// Extensionless entries require verified startup media before listing.
async function checkedFluxStart(playlist,text,headers,denied,hasBackup) {
  return await fluxStart(playlist,text,headers,denied,hasBackup)==='ready' ? 'ready' : 'bad';
}

// Give a slow server the rest of the discovery window while checking the
// next one. A short per-server race used to discard late but playable links.
async function probeFlux(queue,title,subtitles,denied,deadline) {
  const ready = [], active = new Map();
  let next = 0, startAfter = 0, end = Math.min(deadline,Date.now()+9500);
  while (next<queue.length || active.size) {
    const now = Date.now();
    if (now>=end || denied.size) break;
    const canStart = next<queue.length && active.size<3 && end-now>=200;
    if (canStart && (!active.size || now>=startAfter)) {
      const index = next++;
      const {item,ext} = queue[index];
      const request = probe(item,ext,title,subtitles,denied,end);
      active.set(index,request.then(stream=>({index,stream})));
      startAfter = now+750;
    }
    if (!active.size) break;
    const pending = Array.from(active.values());
    const wake = next<queue.length && active.size<3 && end-now>=200 ? Math.min(startAfter,end) : end;
    let timer;
    if (typeof setTimeout==='function') {
      pending.push(new Promise(resolve=>{timer=setTimeout(()=>resolve(null),Math.max(0,wake-now));}));
    }
    const result = await Promise.race(pending);
    if (timer!==undefined) clearTimeout(timer);
    if (!result) {
      if (wake>=end) break;
      startAfter = 0;
      continue;
    }
    const {index,stream} = result;
    active.delete(index);
    if (!stream) continue;
    const {item} = queue[index];
    stream.subServer = item.subServer;
    if (stream.url===item.url && item.quality!=='Auto') stream.quality = item.quality;
    if (!ready.length) end = Math.min(end,Date.now()+4000);
    ready[index] = stream;
  }
  return streamChoices(ready.filter(Boolean));
}

function startupByteRange(value,defaultOffset) {
  if (value == null) return null;
  const match = /^(\d+)(?:@(\d+))?$/.exec(value.trim());
  if (!match) return null;
  const length = Number(match[1]), offset = match[2]==null ? defaultOffset : Number(match[2]);
  const end = offset+length-1;
  if (!Number.isSafeInteger(length) || length<1 || !Number.isSafeInteger(offset) || !Number.isSafeInteger(end)) return null;
  return {offset,end,probeEnd:Math.min(end,offset+1023)};
}

// Validate the initial media and initialization ranges at the same offsets
// the player will request. A single shared file may need both checks.
async function checkStartupParts(playlist,text,headers,denied,hasBackup,requireMp4) {
  const origin = playlist.slice(0,playlist.indexOf('/',8));
  const first = /^#EXTINF:[^\r\n]*[\r\n]+((?:#[^\r\n]*[\r\n]+)*)([^#\s][^\r\n]*)/m.exec(text);
  if (!first) return 'bad';
  const before = text.slice(0,first.index)+first[1];
  let map = null, mapCount = 0;
  for (const entry of before.matchAll(/^#EXT-X-MAP:([^\r\n]*)/gm)) {
    map = entry;
    mapCount++;
  }
  const mapUri = map && /(?:^|,)\s*URI="([^"]+)"/i.exec(map[1]);
  if ((map || requireMp4) && !mapUri) return 'bad';
  const mapRange = map && /(?:^|,)\s*BYTERANGE="([^"]*)"/i.exec(map[1]);
  if (map && /\bBYTERANGE\s*=/i.test(map[1]) && !mapRange) return 'bad';
  const mediaRange = /^#EXT-X-BYTERANGE:([^\r\n]*)/m.exec(before);
  const files = [[first[2].trim(),mediaRange?.[1]]];
  if (mapUri) files.unshift([mapUri[1],mapRange?.[1],mapCount===1 ? 0 : undefined,true]);

  const checked = new Set();
  let status = 'ready';
  for (const [uri,declaredRange,defaultOffset,init] of files) {
    if (denied.has(origin)) return 'bad';
    const url = resolveMediaReference(playlist,uri);
    if (!url) return 'bad';
    const range = startupByteRange(declaredRange,defaultOffset);
    if (declaredRange!=null && !range) return 'bad';
    if (!url.startsWith(origin+'/')) {
      if (requireMp4) return 'bad';
      status = 'unknown';
      continue;
    }
    const start = range?.offset ?? 0, end = range?.probeEnd ?? 1023;
    const rangeHeader = 'bytes='+start+'-'+end;
    const key = url+' '+rangeHeader+' '+(range?.end ?? '');
    if (checked.has(key)) {
      if (requireMp4) return 'bad';
      continue;
    }
    checked.add(key);
    const opts = {method:'GET',redirect:'manual',headers:Object.assign({},headers,{Range:rangeHeader})};
    const response = await fetchHlsPart(url,opts,denied,hasBackup);
    if (!response || denied.has(origin) || !response.ok || (response.url && response.url!==url)) return 'bad';
    if (![200,206].includes(response.status) || (range && response.status!==206)) return 'bad';
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const size = response.headers.get('content-length');
    if (size === '0' || /^(?:text\/|application\/(?:json|xml|xhtml\+xml))/.test(mime)) return 'bad';

    if (requireMp4 && mime && !['application/octet-stream','application/mp4','video/mp4'].includes(mime)) return 'bad';
    const isTs = mime === 'video/mp2t' || /\.ts(?:\?|$)/i.test(url);
    const partial = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(response.headers.get('content-range') || '');
    if (response.status===206) {
      if (!partial) return 'bad';
      const from = Number(partial[1]), to = Number(partial[2]);
      const total = partial[3]==='*' ? null : Number(partial[3]);
      if (from!==start || to<from || to>end || (total!=null && total<=to)) return 'bad';
      if (range && (to!==end || (total!=null && total<=range.end))) return 'bad';
      if (size!=null && Number(size)!==to-from+1) return 'bad';
    }
    const fullSize = response.status===206 ? partial[3] : size;
    const partSize = range ? range.end-start+1 : fullSize;
    if (partSize!=null && Number(partSize)<(isTs ? 188 : 8)) return 'bad';

    // The host exposes video/* headers only. For other binary responses,
    // use the available prefix to reject error pages and invalid TS data.
    if (/^video\//.test(mime)) continue;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length<8 || (isTs && bytes.length<188)) return 'bad';
    if (isTs && (bytes[0]!==0x47 || (bytes.length>188 && bytes[188]!==0x47))) return 'bad';
    if (requireMp4) {
      // A media fragment and its initialization file are not interchangeable.
      const box = String.fromCharCode.apply(null,bytes.subarray(4,8));
      if (!(init ? /^(?:ftyp|moov)$/ : /^(?:styp|moof|sidx|emsg|prft)$/).test(box)) return 'bad';
    }
    const prefix = String.fromCharCode.apply(null,bytes.subarray(0,128)).trim();
    if (/^(?:<|[\[{]|#EXTM3U|access denied|forbidden|not found)/i.test(prefix)) return 'bad';
  }
  return status;
}

// Pin the verified rendition when an alternative fails or time is short. Offer
// a lower data rate, preferably AVC at up to 720p, if the host provides it.
async function chooseFixed(variants,headers,denied,checkStart,until) {
  const first = variants[0];
  const choices = variants.slice(1).filter(v => {
    if (!v.height || v.height > first.height) return false;
    if (first.bitrate && v.bitrate) return v.bitrate < first.bitrate;
    return v.height < first.height;
  });
  const priority = v => (v.avc ? 2 : 0) + (v.height <= 720 ? 1 : 0);
  choices.sort((a,b)=> priority(b)-priority(a) ||
    (a.height<=720 ? b.height-a.height : a.height-b.height) || a.bitrate-b.bitrate);
  const alt = choices[0];
  if (!alt) return first;
  // Leave enough time to publish the already verified result. The outer
  // discovery timer includes the master, child playlist and segment probe.
  const timeout = Math.min(1100,until-Date.now()-180);
  if (timeout<250) return null;
  async function verify() {
    const res = await fetchHlsPart(alt.url,{method:'GET',redirect:'manual',headers},denied,true);
    if (expired) return null;
    if (!res || !res.ok || res.status !== 200 || (res.url && res.url !== alt.url)) return null;
    const body = (await res.text()).trim();
    if (expired) return null;
    if (!fullMediaPlaylist(body)) return null;
    const status = await checkStart(alt.url,body,headers,denied,true);
    if (status === 'bad') return null;
    return status === 'ready' ? alt : first;
  }
  // This lookup is optional. Do not let it consume the main discovery deadline.
  let timer, expired = false;
  try {
    const ready = verify();
    if (typeof setTimeout !== 'function') return await ready;
    return await Promise.race([ready,new Promise(resolve=>{
      timer = setTimeout(()=>{ expired=true; resolve(null); },timeout);
    })]);
  } catch (_) { return null; }
  finally { if (timer !== undefined) clearTimeout(timer); }
}

function locate({id,tv,s,e}) {
    return '/embed/flux?id=' + id + (tv ? '&type=tv&s=' + s + '&e=' + e : '&type=movie');
  }
function childPlaylist(base, uri) {
  const url = resolveMediaReference(base,uri);
  const origin = base.slice(0,base.indexOf('/',8));
  if (!url || !url.startsWith(origin+'/')) return null;
  // Never mistake a segment, binary file, or page for a child manifest.
  if (/\.(?:m4s|mp4|webm|mkv|ts|aac|mp3|html?|png|js|jpg)(?:\?|$)/i.test(url)) return null;
  return url;
}

function fullMediaPlaylist(text) {
  if (!/^#EXTM3U[\r\n]/.test(text) || /<(?:!doctype|html|body|script)\b/i.test(text) ||
      /^#EXT-X-(?:I-FRAMES-ONLY|STREAM-INF:|(?:SESSION-)?KEY:.*KEYFORMAT="(?!identity"))/mi.test(text)) return false;
  const part = /^#EXTINF:\s*\d+(?:\.\d+)?[^\r\n]*[\r\n]+(?:#[^\r\n]*[\r\n]+)*([^#\s][^\r\n]*)/m.exec(text);
  if (!part) return false;
  const segment = part[1].trim();
  if (segment.startsWith('//') || /[<>\s\\]/.test(segment)) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(segment) || isMediaLink(segment);
}

// The host limits how long discovery can run and has no AbortSignal.
// Leave time to check another quality if an individual request stalls.
async function fetchHlsPart(url,options,denied,hasBackup) {
  const origin = url.slice(0,url.indexOf('/',8));
  if (denied.has(origin)) return null;
  let timer;
  try {
    const request = fetch(url,options).then(response => {
      if ([401,403,429].includes(response.status) || response.headers?.get('cf-mitigated')==='challenge') denied.add(origin);
      return response;
    });
    if (!hasBackup || typeof setTimeout !== 'function') return await request;
    const stalled = new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1450);});
    return await Promise.race([request,stalled]);
  } catch (_) { return null; }
  finally { if (timer !== undefined) clearTimeout(timer); }
}

async function checkHls(url,text,headers,denied,checkStart,until) {
  if (!/^#EXT-X-STREAM-INF:/m.test(text)) {
    if (!fullMediaPlaylist(text)) return null;
    if (checkStart && await checkStart(url,text,headers,denied) === 'bad') return null;
    return {url};
  }
  if (/<(?:!doctype|html|body|script)\b/i.test(text)) return null;
  const variants = [];
  const records = /^#EXT-X-STREAM-INF:([^\r\n]+)[\r\n]+([^#\s][^\r\n]*)/gm;
  let record;
  while ((record=records.exec(text)) && variants.length < 12) {
    const attrs = record[1];
    const resolution = /\bRESOLUTION=\d+x(\d+)/i.exec(attrs);
    const codecs = /\bCODECS="([^"]+)"/i.exec(attrs);
    if (!resolution && codecs && codecs[1].split(',').every(c=>/^\s*(mp4a|opus|ac-3|ec-3)/i.test(c))) continue;
    const child = childPlaylist(url,record[2].trim());
    if (child && !variants.some(v=>v.url===child)) {
      const bandwidth = /(?:^|,)\s*BANDWIDTH=(\d+)/i.exec(attrs);
      variants.push({url:child,height:resolution ? Number(resolution[1]) : 0,
        bitrate:bandwidth ? Number(bandwidth[1]) : 0,
        avc:!!(codecs && /\bavc[13]\b/i.test(codecs[1]))});
    }
  }
  if (!variants.length) return null;
  const origin = url.slice(0,url.indexOf('/',8));
  for (const [index,variant] of variants.slice(0,3).entries()) {
    if (denied.has(origin)) return null;
    const hasBackup = index+1 < Math.min(3,variants.length);
    const res = await fetchHlsPart(variant.url,{method:'GET',redirect:'manual',headers},denied,hasBackup);
    if (denied.has(origin)) return null;
    if (!res) continue;
    if (!res.ok || res.status !== 200 || (res.url && res.url !== variant.url)) continue;
    let startup;
    try {
      const body = (await res.text()).trim();
      if (!fullMediaPlaylist(body)) continue;
      if (checkStart) {
        startup = await checkStart(variant.url,body,headers,denied,hasBackup);
        if (startup === 'bad') continue;
      }
    } catch (_) { continue; }
    // Keep separate audio/video and subtitle tracks on the master. In-band
    // captions travel with the video and don't need a broken master.
    const groups = text.match(/^#EXT-X-MEDIA:.*$/gmi) || [];
    if (groups.some(line=>!/(?:^#EXT-X-MEDIA:|,)\s*TYPE=CLOSED-CAPTIONS(?:,|$)/i.test(line)) ||
        /^#EXT-X-STREAM-INF:.*\b(?:AUDIO|SUBTITLES|VIDEO)=/mi.test(text)) return {url};
    if (!index) {
      // Offer a fixed rendition only after a successful segment request.
      // This lets the native player avoid a broken automatic quality switch.
      if (startup === 'ready' && typeof chooseFixed === 'function' && variant.height && variants.length > 1) {
        const fixed = await chooseFixed(variants,headers,denied,checkStart,until);
        // An adaptive player could start on the failed alternative. For a
        // muxed stream, pin the verified rendition instead of handing it the master.
        if (fixed === null) return {url:variant.url,quality:variant.height+'p'};
        return {url,fixed};
      }
      return {url};
    }
    return {url:variant.url,quality:variant.height ? variant.height+'p' : 'Auto'};
  }
  return null;
}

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
  // Android looks up the selected server by its full display name on
  // refresh. Include the final sub-server label, including any Fixed suffix.
  return Array.from(out.values(),stream=>{
    if (stream.subServer) stream.name = stream.server+' › '+stream.subServer;
    return stream;
  });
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
      // The server menu can mount after the page load event. Wake on the
      // matching iframe immediately, with time for a late menu on slower phones.
      timeoutMs:watchMs,extraDelayAfterLoadMs:Math.min(6000,watchMs),
      stopOnFirstMediaMatch:true,urlSniffRegex:playerPattern(id,tv,s,e),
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
    if (declared) return await probeFlux(queue,title,subtitles,denied,deadline);
    while (queue.length) {
      const budget = deadline - Date.now();
      if (budget < 200) break;
      const batch = queue.splice(0,3);
      const timeout = queue.length ? Math.min(3200,Math.floor(budget/2)) : Math.min(5000,budget);
      const until = Date.now()+timeout;
      const streams = await collectStreams(batch.map(({item,ext})=>
        probe(item,ext,title,subtitles,denied,until)),timeout);
      if (streams.length) return streamChoices(streams);
    }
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
