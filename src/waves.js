// Check startup resources without downloading a segment into QuickJS.
// A server that disables HEAD has not established that playback fails.
async function wavesStart(playlist,text,headers,denied) {
  const first = /^#EXTINF:[^\r\n]*[\r\n]+(?:#[^\r\n]*[\r\n]+)*([^#\s][^\r\n]*)/m.exec(text);
  if (!first) return 'bad';
  const map = /^#EXT-X-MAP:[^\r\n]*?\bURI="([^"]+)"/m.exec(text.slice(0,first.index));
  const origin = playlist.slice(0,playlist.indexOf('/',8));
  const files = new Set([first[1].trim()]);
  if (map) files.add(map[1]);
  const checks = await Promise.all([...files].map(async uri=>{
    const url = resolveMediaReference(playlist,uri);
    if (!url) return 'bad';
    if (!url.startsWith(origin+'/')) return 'unknown';
    const r = await fetchHlsPart(url,{method:'HEAD',redirect:'manual',headers},denied,true);
    if (!r || [405,501].includes(r.status)) return 'unknown';
    if (!r.ok || r.status!==200 || (r.url && r.url!==url)) return 'bad';
    const type = r.headers?.get('content-type') || '';
    if (r.headers?.get('content-length')==='0' || /^(text\/|application\/(json|xml|xhtml))/i.test(type)) return 'bad';
    return 'unknown'; // HEAD alone cannot establish that a file decodes.
  }));
  return checks.includes('bad') ? 'bad' : 'unknown';
}

// Run in the provider page. Native playback only accepts named video files
// from the visible Direct list, never a link shortener, magnet or player page.
function wavesVisibleFiles() {
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[aria-hidden="true"]');
  const heading = Array.from(document.querySelectorAll('h2')).find(el =>
    visible(el) && el.innerText.trim() === 'Download Links');
  if (!heading) return '';
  const links = [];
  for (const a of document.querySelectorAll('ul li a[href]')) {
    if (!visible(a) || !/\.(mkv|mp4)$/i.test(a.href) || a.href.length > 1500) continue;
    const label = a.innerText.trim().replace(/\s*\([\d.,]+\s*[MG]B\)$/i,'');
    if (label && label.length <= 300) links.push([a.href,label]);
    if (links.length === 8) break;
  }
  return encodeURIComponent(JSON.stringify(links));
}

function wavesFile(row,title,year) {
  if (!Array.isArray(row) || row.length !== 2) return null;
  const [url,label] = row;
  if (!isMediaLink(url) || typeof label !== 'string') return null;
  const path = /^https:\/\/a\.111477\.xyz\/movies\/([^/?#]+)\/([^/?#]+\.(mp4|mkv))$/i.exec(url);
  if (!path || /%(?:2f|5c|25|00|0a|0d)/i.test(url)) return null;
  const normalize = s => s.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'')
    .replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  const name = normalize(title);
  if (!name) return null;
  try {
    if (normalize(decodeURIComponent(path[1])) !== name+' '+year ||
        decodeURIComponent(path[2]) !== label || !normalize(label).startsWith(name+' '+year+' ')) return null;
  } catch (_) { return null; }
  const height = /\b(2160|1440|1080|720|540|480|360|240)p\b/i.exec(label);
  return {url,format:path[3].toLowerCase(),quality:height ? height[1]+'p' : 'Auto'};
}

async function wavesDirect({id,path,title,year,deadline,denied,subtitles}) {
  const budget = deadline - Date.now();
  if (!title || !year || budget < 2500 || denied.has('https://a.111477.xyz')) return [];
  const route = path.split('?')[0]+'?download=true&id='+id+'&type=movie';
  const page = await render(route,{
    ...dynamicPage(Math.min(7800,budget-1400)),
    evaluateJsAfterLoad:'('+wavesVisibleFiles.toString()+')()'
  });
  if (!page || page.finalUrl !== site+route || typeof page.jsResult !== 'string' ||
      !page.jsResult || page.jsResult.length > 32000) return [];
  const rows = JSON.parse(decodeURIComponent(page.jsResult));
  if (!Array.isArray(rows)) return [];
  const files = new Map();
  for (const row of rows.slice(0,8)) {
    const file = wavesFile(row,title,year);
    if (file) files.set(file.url,file);
  }
  // Check one at a time so a denial stops all further requests to this host.
  for (const file of [...files.values()].slice(0,2)) {
    const remaining = deadline - Date.now();
    if (remaining < 300) break;
    try {
      const r = await fetchHlsPart(file.url,{method:'HEAD',redirect:'manual',headers:{}},denied,true);
      if (denied.has('https://a.111477.xyz')) break;
      if (!r || !r.ok || r.status!==200 || (r.url && r.url!==file.url) || !validFile(r,false)) continue;
      if (!/^bytes$/i.test(r.headers.get('accept-ranges') || '') ||
          !(Number(r.headers.get('content-length')) >= 1048576)) continue;
      const mime = r.headers.get('content-type').split(';')[0].trim().toLowerCase();
      if (file.format==='mkv' ? mime!=='video/x-matroska' : !/^(video|application)\/mp4$/.test(mime)) continue;
      return [{...file,server:provider.name,name:provider.name,subServer:'Direct',title,headers:{},subtitles}];
    } catch (_) { /* An unavailable file must not hide another quality. */ }
  }
  return [];
}
