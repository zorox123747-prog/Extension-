// Check alternative HLS qualities without sending requests or player headers
// to a different host. Relative child URLs use the master's own directory.
function childPlaylist(base, uri) {
  if (!uri || /[\\\s#]/.test(uri) || uri.startsWith('//')) return null;
  const origin = base.slice(0,base.indexOf('/',8));
  const clean = base.split(/[?#]/)[0];
  const url = uri.startsWith('/') ? origin + uri :
    /^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : clean.slice(0,clean.lastIndexOf('/')+1) + uri;
  if (!url.startsWith(origin + '/') || !isMediaLink(url) || url === base) return null;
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

async function checkHls(url,text,headers,denied) {
  if (!/^#EXT-X-STREAM-INF:/m.test(text)) return fullMediaPlaylist(text) ? {url} : null;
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
      variants.push({url:child,height:resolution ? Number(resolution[1]) : 0});
    }
  }
  if (!variants.length) return null;
  const origin = url.slice(0,url.indexOf('/',8));
  for (const [index,variant] of variants.slice(0,3).entries()) {
    if (denied.has(origin)) return null;
    let res;
    try { res = await fetch(variant.url,{method:'GET',redirect:'manual',headers}); }
    catch (_) { continue; }
    if ([401,403,429].includes(res.status)) {
      denied.add(origin);
      return null;
    }
    if (!res.ok || res.status !== 200 || (res.url && res.url !== variant.url)) continue;
    try { if (!fullMediaPlaylist((await res.text()).trim())) continue; }
    catch (_) { continue; }
    // An isolated video rendition would lose the separate audio or subtitles.
    if (!index || /^#EXT-X-MEDIA:|^#EXT-X-STREAM-INF:.*\b(?:AUDIO|SUBTITLES|VIDEO)=/mi.test(text)) return {url};
    return {url:variant.url,quality:variant.height ? variant.height+'p' : 'Auto'};
  }
  return null;
}
