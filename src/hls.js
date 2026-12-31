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
