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
