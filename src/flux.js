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
    if (!row || row.type !== 'hls' || row.label !== 'Juniper' || typeof row.url !== 'string') continue;
    if (!/^https:\/\/api\.latestmovies\.net\/stream\/[A-Za-z0-9_-]{16,}\.m3u8(?:\?[^#"'<>\s]*)?$/.test(row.url)) continue;
    const q = /\b(240|360|480|540|720|1080|1440|2160)p\b/i.exec(String(row.quality || ''));
    const headers = {Referer:site+'/'};
    if (page.userAgent) headers['User-Agent'] = page.userAgent;
    rows.push({url:row.url,quality:q ? q[1]+'p' : 'Auto',headers,subServer:'Juniper'});
    if (rows.length === 6) break;
  }
  return rows;
}

// A working manifest alone doesn't mean a player can open its first chunk.
// Only check files on the media host itself. Never send request headers,
// cookies or a range to another domain, or follow redirects from a probe.
async function fluxStart(playlist, text, headers, denied, hasBackup) {
  const origin = 'https://api.latestmovies.net';
  if (!playlist.startsWith(origin+'/')) return 'unknown';
  const first = /^#EXTINF:[^\r\n]*[\r\n]+(?:#[^\r\n]*[\r\n]+)*([^#\s][^\r\n]*)/m.exec(text);
  if (!first) return 'bad';
  const map = /^#EXT-X-MAP:[^\r\n]*?\bURI="([^"]+)"/m.exec(text.slice(0,first.index));
  const files = map ? [map[1],first[1].trim()] : [first[1].trim()];
  let status = 'ready';
  for (const uri of new Set(files)) {
    if (denied.has(origin)) return 'bad';
    const url = resolveMediaReference(playlist,uri);
    if (!url) return 'bad';
    if (!url.startsWith(origin+'/')) { status = 'unknown'; continue; }
    // BYTERANGE may start partway through a shared media file. Do not
    // request unrelated bytes or download the whole file in the JS engine.
    if (/^#EXT-X-BYTERANGE:|^#EXT-X-MAP:.*BYTERANGE=/m.test(text)) return 'unknown';
    const opts = {method:'GET',redirect:'manual',headers:Object.assign({},headers,{Range:'bytes=0-1023'})};
    const response = await fetchHlsPart(url,opts,denied,hasBackup);
    if (!response || denied.has(origin)) return 'bad';
    if (response.headers.get('cf-mitigated')) {
      denied.add(origin);
      return 'bad';
    }
    if (response.status === 416) { status = 'unknown'; continue; }
    if (!response.ok || ![200,206].includes(response.status) || (response.url && response.url !== url)) return 'bad';
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const size = response.headers.get('content-length');
    if (size === '0' || /^(?:text\/(?:html|xml)|application\/(?:json|xml|xhtml\+xml))/.test(mime)) return 'bad';
    const isTs = mime === 'video/mp2t' || /\.ts(?:\?|$)/i.test(url);
    const range = /^bytes 0-(\d+)\/(\d+|\*)$/i.exec(response.headers.get('content-range') || '');
    if (response.status === 206 && (!range || (range[2] !== '*' && Number(range[1]) >= Number(range[2])))) return 'bad';
    // A transport stream has to contain at least one 188-byte packet.
    // The reported total and the length of a partial response are different.
    const total = response.status === 206 ? range[2] : size;
    if (isTs && total != null && Number(total) < 188) return 'bad';
    // Yggdrasil keeps binary video bodies out of QuickJS. Other responses
    // are available as bytes, including error pages with an incorrect MIME.
    if (/^video\//.test(mime)) continue;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || (isTs && bytes.length < 188)) return 'bad';
    const prefix = String.fromCharCode.apply(null,bytes.subarray(0,128)).trim();
    if (/^(?:<|[\[{]|#EXTM3U|access denied|forbidden|not found)/i.test(prefix)) return 'bad';
    if (bytes.length < 8) return 'bad';
  }
  return status;
}

// Return null if the master points to an unusable alternative. Otherwise offer
// a lower data rate, preferably AVC at up to 720p, if the host provides it.
fluxStart.chooseFixed = async function(variants,headers,denied) {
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
  async function verify() {
    const res = await fetchHlsPart(alt.url,{method:'GET',redirect:'manual',headers},denied,true);
    if (expired) return first;
    if (!res || !res.ok || res.status !== 200 || (res.url && res.url !== alt.url)) return null;
    const body = (await res.text()).trim();
    if (expired) return first;
    if (!fullMediaPlaylist(body)) return null;
    const status = await fluxStart(alt.url,body,headers,denied,true);
    if (status === 'bad') return null;
    return status === 'ready' ? alt : first;
  }
  // This lookup is optional. Do not let it consume the main discovery deadline.
  let timer, expired = false;
  try {
    const ready = verify();
    if (typeof setTimeout !== 'function') return await ready;
    return await Promise.race([ready,new Promise(resolve=>{
      timer = setTimeout(()=>{ expired=true; resolve(first); },1100);
    })]);
  } catch (_) { return first; }
  finally { if (timer !== undefined) clearTimeout(timer); }
};
