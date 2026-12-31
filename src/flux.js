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
