// This endpoint normally supplies the complete player document. Reading the
// public list directly keeps it out of Android's single WebView queue.
async function loadFluxPage(path) {
  if (!/^\/embed\/flux\?id=\d+&type=(?:movie|tv&s=\d+&e=\d+)$/.test(path)) return null;
  const url = site + path;
  const response = await fetch(url,{method:'GET',redirect:'manual'});
  if (!response.ok || response.status !== 200 || response.url !== url) return null;
  const html = await response.text();
  if (typeof html !== 'string' || !html || html.length > 1024000 ||
      /<title[^>]*>\s*(?:Just a moment|Access denied|Attention Required|Sign in|Not found|404\b|50[0234]\b)/i.test(html)) return null;
  if (/\bconst\s+STREAMS\s*=/.test(html)) return {html,finalUrl:url};
  // A normal app shell may render its player later. Do not re-request
  // rejected documents, redirects, empty lists, or failed playlists.
  if (!/<(?:html|body)[\s>]/i.test(html) || typeof Browser === 'undefined') return null;
  return render(path,{timeoutMs:8500,stopOnFirstMediaMatch:false,extraDelayAfterLoadMs:0});
}

// Only parse the public Juniper rows in LatestMovies' own movie/episode
// document. Never evaluate the scripts or request another provider's server.
function fluxSources(page) {
  const rows = [];
  const declarations = /(?:^|[;>\n])\s*const\s+STREAMS\s*=\s*(\[[\s\S]*?\])\s*;/g;
  const markup = String(page.html || '').slice(0,1024000);
  let match;
  while ((match = declarations.exec(markup)) && rows.length < 6) {
    let entries;
    try { entries = JSON.parse(match[1]); } catch (_) { continue; }
    if (!Array.isArray(entries)) continue;
    for (const row of entries) {
      if (!row || row.type !== 'hls' || row.label !== 'Juniper' || typeof row.url !== 'string') continue;
      if (!/^https:\/\/api\.latestmovies\.net\/stream\/[A-Za-z0-9_-]{16,}\.m3u8(?:\?[^#"'<>\s]*)?$/.test(row.url)) continue;
      const q = /\b(240|360|480|540|720|1080|1440|2160)p\b/i.exec(String(row.quality || ''));
      const headers = {Referer:site+'/'};
      if (page.userAgent) headers['User-Agent'] = page.userAgent;
      rows.push({url:row.url,quality:q ? q[1]+'p' : 'Auto',headers,subServer:'Juniper'});
      if (rows.length === 6) break;
    }
  }
  return rows;
}

// A master playlist can return 200 while its video playlists have expired.
// Only check child playlists served by the same HTTPS origin. Do not forward
// player headers to unrelated hosts or detach audio from a video-only stream.
function childPlaylist(base, uri) {
  if (!uri || /[\\\s#]/.test(uri) || uri.startsWith('//')) return null;
  const origin = 'https://api.latestmovies.net';
  const clean = base.split(/[?#]/)[0];
  if (!clean.startsWith(origin + '/')) return null;
  const url = uri.startsWith('/') ? origin + uri :
    /^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : clean.slice(0,clean.lastIndexOf('/')+1) + uri;
  return url.startsWith(origin+'/') && isMediaLink(url) && url !== base ? url : null;
}

function fullMediaPlaylist(text) {
  return /^#EXTM3U[\r\n]/.test(text) && /^#EXTINF:\s*[\d.]+[^\r\n]*[\r\n]+(?:#[^\r\n]*[\r\n]+)*[^#\s]/m.test(text) &&
    !/^#EXT-X-(?:I-FRAMES-ONLY|STREAM-INF:|(?:SESSION-)?KEY:.*KEYFORMAT="(?!identity"))/mi.test(text);
}

async function checkFluxMaster(url,text,headers,denied) {
  if (!/^#EXT-X-STREAM-INF:/m.test(text)) return fullMediaPlaylist(text) ? {url} : null;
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
      variants.push({url:child,height:resolution ? Number(resolution[1]) : 0});
    }
  }
  const origin = 'https://api.latestmovies.net';
  for (const [index,variant] of variants.slice(0,3).entries()) {
    if (denied.has(origin)) return null;
    const res = await fetch(variant.url,{method:'GET',redirect:'manual',headers});
    if ([401,403,429].includes(res.status)) {
      denied.add(origin);
      return null;
    }
    if (!res.ok || res.status !== 200 || (res.url && res.url !== variant.url)) continue;
    if (!fullMediaPlaylist((await res.text()).trim())) continue;
    // Keep adaptive playback and alternate audio/subtitles when the first
    // rendition is healthy or separate tracks depend on the master.
    if (!index || /^#EXT-X-MEDIA:|^#EXT-X-STREAM-INF:.*\b(?:AUDIO|SUBTITLES|VIDEO)=/mi.test(text)) return {url};
    return {url:variant.url,quality:variant.height ? variant.height+'p' : 'Auto'};
  }
  return null;
}
