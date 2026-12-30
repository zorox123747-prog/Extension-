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

async function loadFluxPage(path) {
  if (!/^\/embed\/flux\?id=\d+&type=(?:movie|tv&s=\d+&e=\d+)$/.test(path)) return null;
  const url = site + path;
  const response = await fetch(url,{method:'GET',redirect:'manual'});
  if (!response.ok || response.status !== 200 || response.url !== url) return null;
  const html = await response.text();
  if (typeof html !== 'string') return null;
  const doc = readFluxDocument({html,finalUrl:url},url);
  if (!doc || doc.fluxRows) return doc;
  if (!/<(?:html|body)[\s>]/i.test(html) || typeof Browser === 'undefined') return null;
  const page = await render(path,{timeoutMs:8500,stopOnFirstMediaMatch:false,extraDelayAfterLoadMs:0});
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
