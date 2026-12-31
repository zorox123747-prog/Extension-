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
  const response = await fetch(url,{method:'GET',redirect:'manual'});
  if (!response.ok || response.status !== 200 || response.url !== url) return null;
  const html = await response.text();
  if (typeof html !== 'string') return null;
  const doc = readFluxDocument({html,finalUrl:url},url);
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
    const play = (row.label==='Blend 1' || row.label==='Oregano') &&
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

function fluxByteRange(value,defaultOffset) {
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
async function fluxStart(playlist, text, headers, denied, hasBackup) {
  const origin = 'https://api.latestmovies.net';
  if (!playlist.startsWith(origin+'/')) return 'unknown';
  const first = /^#EXTINF:[^\r\n]*[\r\n]+((?:#[^\r\n]*[\r\n]+)*)([^#\s][^\r\n]*)/m.exec(text);
  if (!first) return 'bad';
  const before = text.slice(0,first.index)+first[1];
  let map = null, mapCount = 0;
  for (const entry of before.matchAll(/^#EXT-X-MAP:([^\r\n]*)/gm)) {
    map = entry;
    mapCount++;
  }
  const mapUri = map && /(?:^|,)\s*URI="([^"]+)"/i.exec(map[1]);
  if (map && !mapUri) return 'bad';
  const mapRange = map && /(?:^|,)\s*BYTERANGE="([^"]*)"/i.exec(map[1]);
  if (map && /\bBYTERANGE\s*=/i.test(map[1]) && !mapRange) return 'bad';
  const mediaRange = /^#EXT-X-BYTERANGE:([^\r\n]*)/m.exec(before);
  const files = [[first[2].trim(),mediaRange?.[1]]];
  if (mapUri) files.unshift([mapUri[1],mapRange?.[1],mapCount===1 ? 0 : undefined]);

  const checked = new Set();
  let status = 'ready';
  for (const [uri,declaredRange,defaultOffset] of files) {
    if (denied.has(origin)) return 'bad';
    const url = resolveMediaReference(playlist,uri);
    if (!url) return 'bad';
    const range = fluxByteRange(declaredRange,defaultOffset);
    if (declaredRange!=null && !range) return 'bad';
    if (!url.startsWith(origin+'/')) {
      status = 'unknown';
      continue;
    }
    const start = range?.offset ?? 0, end = range?.probeEnd ?? 1023;
    const rangeHeader = 'bytes='+start+'-'+end;
    const key = url+' '+rangeHeader+' '+(range?.end ?? '');
    if (checked.has(key)) continue;
    checked.add(key);
    const opts = {method:'GET',redirect:'manual',headers:Object.assign({},headers,{Range:rangeHeader})};
    const response = await fetchHlsPart(url,opts,denied,hasBackup);
    if (!response || denied.has(origin) || !response.ok || (response.url && response.url!==url)) return 'bad';
    if (![200,206].includes(response.status) || (range && response.status!==206)) return 'bad';
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const size = response.headers.get('content-length');
    if (size === '0' || /^(?:text\/|application\/(?:json|xml|xhtml\+xml))/.test(mime)) return 'bad';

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
    if (isTs && fullSize!=null && Number(fullSize)<188) return 'bad';

    // The host exposes video/* headers only. For other binary responses,
    // use the available prefix to reject error pages and invalid TS data.
    if (/^video\//.test(mime)) continue;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length<8 || (isTs && bytes.length<188)) return 'bad';
    if (isTs && (bytes[0]!==0x47 || (bytes.length>188 && bytes[188]!==0x47))) return 'bad';
    const prefix = String.fromCharCode.apply(null,bytes.subarray(0,128)).trim();
    if (/^(?:<|[\[{]|#EXTM3U|access denied|forbidden|not found)/i.test(prefix)) return 'bad';
  }
  return status;
}

// Extensionless entries require verified startup media before listing.
async function checkedFluxStart(playlist,text,headers,denied,hasBackup) {
  return await fluxStart(playlist,text,headers,denied,hasBackup)==='ready' ? 'ready' : 'bad';
}
