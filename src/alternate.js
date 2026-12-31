// Wake the host when the selected title's iframe is inserted. Waiting for
// all of its child resources can exhaust the Android plugin deadline.
function playerPattern(id,tv,s,e) {
  const part = tv ? '/tv/'+id+'/'+s+'/'+e : '/movie/'+id;
  const host = site==='https://7reels.cc' ? 'vidy\\.st' : 'vidsrc\\.sh/embed';
  return '(?:^https://'+host+part+'|\\.(?:m3u8|mpd|mp4|mkv))(?:[?#]|$)';
}

// Both sites offer VidLink in their public player menu. Only select it
// after the requested movie or episode has rendered its matching player.
function alternatePlayer(page, id, tv, s, e) {
  if (!page.finalUrl || !page.html || page.html.length > 1500000) return null;
  const html = page.html.replace(/<!--[^]*?-->|<(script|style|template)\b[^>]*>[^]*?<\/\1>/gi,'');
  const reels = site==='https://7reels.cc';
  const part = tv ? '/tv/'+id+'/'+s+'/'+e : '/movie/'+id;
  const target = 'https://vidlink.pro'+part;
  const primary = (reels ? 'https://vidy.st' : 'https://vidsrc.sh/embed')+part;
  // Check attributes on the control itself. Its decorative SVG may be
  // aria-hidden, and "disabled:opacity-50" is a CSS rule on enabled buttons.
  function restricted(tag) {
    const opening = tag.slice(0,tag.indexOf('>'));
    const attributes = /\s([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let attr;
    while ((attr=attributes.exec(opening))) {
      const key = attr[1].toLowerCase(), value = attr[2] || attr[3] || attr[4] || '';
      if (/^(?:sandbox|hidden|srcdoc|disabled)$/.test(key)) return true;
      if (/^aria-(?:hidden|disabled)$/.test(key) && /^true$/i.test(value)) return true;
      if (key==='class' && /(?:^|\s)hidden(?:\s|$)/.test(value)) return true;
      if (key==='style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(value)) return true;
    }
    return false;
  }
  const buttons = (html.match(/<button\b[^>]*>[^]*?<\/button>/gi)||[]).filter(tag=>
    !restricted(tag) && (reels ?
      tag.replace(/<[^>]*>/g,'').trim()==='VidLink' && !/Server status:\s*Offline/i.test(tag) :
      /\saria-label=["']Player server["']/i.test(tag)));
  if (buttons.length!==1) return null;
  const frames = (html.match(/<iframe\b[^>]*>/gi)||[]).filter(tag => reels ?
    /\ssrc=["']https:\/\/(?:vidy\.st|vidlink\.pro)\//i.test(tag) :
    /\stitle=["']Video player["']/i.test(tag));
  if (frames.length!==1 || restricted(frames[0])) return null;
  const src = /\ssrc=["']([^"']+)["']/i.exec(frames[0]);
  if (!src) return null;
  const current = src[1].split('?')[0];
  if (current!==primary && current!==target) return null;
  return target+(reels ? '' : '?autoplay=false');
}

async function alternateFallback(page,{id,tv,s,e,title,deadline}) {
  const url = alternatePlayer(page,id,tv,s,e);
  // The second player can take longer to publish an episode manifest.
  // End the wait on the first match and leave time for the media probe.
  const timeoutMs = Math.min(13200,deadline-Date.now()-2300);
  if (!url || timeoutMs<1100) return [];
  const player = await Browser.resolve({
    url, timeoutMs, extraDelayAfterLoadMs:Math.min(timeoutMs,10500),
    autoClickPlaySelectors:false, autoClickServers:false, stopOnFirstMediaMatch:true,
    urlSniffRegex:'\\.(?:m3u8|mpd)(?:[?#]|$)'
  });
  if (!player || player.error || player.finalUrl!==url ||
      /<title[^>]*>\s*(?:Just a moment|Access denied|Sign in|Not found|404\b)/i.test(player.html||'')) return [];
  const media = (player.sniffedMedia||[]).concat((player.sniffedUrls||[]).map(url=>({url})));
  const subs = captions(player,media);
  const seen = new Set(), denied = new Set();
  for (const row of media) {
    const streamUrl = row && playbackUrl(row.url);
    if (!streamUrl || row.isSubtitles || seen.has(streamUrl)) continue;
    const ext = mediaFormat({url:streamUrl,mimeType:row.mimeType});
    if (ext!=='m3u8' && ext!=='mpd') continue;
    if (seen.size>=2 || deadline-Date.now()<350 || denied.size) break;
    seen.add(streamUrl);
    const item = {url:streamUrl,headers:row.headers,subServer:site==='https://7reels.cc' ? 'VidLink' : 'Server 7',checkStart:alternateStart};
    const timeout = Math.min(5000,deadline-Date.now());
    const [result] = await collectStreams([probe(item,ext,title,subs,denied,Date.now()+timeout)],timeout);
    if (result) {
      result.subServer = item.subServer;
      return streamChoices([result]);
    }
  }
  return [];
}

// VidLink serves TS packets as application/octet-stream. A successful HEAD
// alone can also describe an error page. Check the first three packet headers
// on the same origin, keeping the byte range out of the playback headers.
async function alternateStart(playlist,text,headers,denied,hasBackup) {
  if (/^#EXT-X-KEY:/m.test(text)) return 'bad';
  if (/^#EXT-X-MAP:/m.test(text)) {
    return checkStartupParts(playlist,text,headers,denied,hasBackup,true);
  }
  if (/^#EXT-X-BYTERANGE:/m.test(text)) return 'bad';
  const first = /^#EXTINF:[^\r\n]*[\r\n]+(?:#[^\r\n]*[\r\n]+)*([^#\s][^\r\n]*)/m.exec(text);
  if (!first) return 'bad';
  const url = resolveMediaReference(playlist,first[1].trim());
  const origin = playlist.slice(0,playlist.indexOf('/',8));
  if (!url || !url.startsWith(origin+'/') || !/\.ts(?:\?|$)/i.test(url)) return 'bad';
  const opts = {method:'GET',redirect:'manual',headers:Object.assign({},headers,{Range:'bytes=0-563'})};
  const res = await fetchHlsPart(url,opts,denied,hasBackup);
  if (!res || !res.ok || (res.url && res.url!==url)) return 'bad';
  if (res.headers.get('cf-mitigated')) {
    denied.add(origin);
    return 'bad';
  }
  const type = (res.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  if (res.status===206) {
    const range = /^bytes 0-563\/(\d+|\*)$/i.exec(res.headers.get('content-range')||'');
    if (!range || (range[1]!=='*' && Number(range[1])<564)) return 'bad';
  } else if (res.status!==200) return 'bad';
  const length = res.headers.get('content-length');
  if (length!=null && !(res.status===206 ? Number(length)===564 : Number(length)>=564)) return 'bad';
  // The Android host deliberately omits video/* bytes from the JS bridge.
  if (type==='video/mp2t') return 'available';
  if (type && type!=='application/octet-stream') return 'bad';
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length<564 || (res.status===206 && bytes.length!==564)) return 'bad';
  for (let i=0;i<564;i+=188) {
    if (bytes[i]!==0x47 || (bytes[i+1]&0x80) || !(bytes[i+3]&0x30)) return 'bad';
  }
  return 'ready';
}
