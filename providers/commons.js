// Wikimedia Commons · by 0kaarun. Standalone Yggdrasil QuickJS provider.
'use strict';
const name = 'Wikimedia Commons';
const agent = 'Yggdrasil-Open-Film/1.0 (https://github.com/zorox123747-prog/Extension-)';

async function jsonRequest(url) {
  const response = await fetch(url, {redirect:'manual', headers:{'User-Agent':agent}});
  if (!response.ok) throw new Error('Metadata unavailable');
  return response.json();
}

// P10 is a video depicting the subject. It may be a short extract or a trailer.
// Match the exact movie ID, then verify the file's duration against P2047.
async function filesFor(id, imdb) {
  const key = imdb ? 'P345' : 'P4947';
  const query = 'SELECT ?movie ?runtime WHERE { ?item wdt:' + key + ' "' + id +
    '" ; wdt:P10 ?movie ; wdt:P2047 ?runtime. } LIMIT 6';
  const data = await jsonRequest('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query));
  const files = new Map();
  for (const row of data.results.bindings) {
    const match = /^https?:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/([^?#]+)$/i.exec(row.movie.value);
    if (!match) continue;
    const file = decodeURIComponent(match[1]).replace(/_/g,' ');
    const seconds = Number(row.runtime.value) * 60;
    if (!(seconds >= 300 && seconds <= 21600) || !/\.(webm|mp4|ogv)$/i.test(file) ||
        /[|\x00-\x1f]|\b(trailer|teaser|excerpt|clip|preview|sample)\b/i.test(file)) continue;
    const title = 'File:' + file;
    if (!files.has(title)) files.set(title, []);
    files.get(title).push(seconds);
  }
  return files;
}

function variants(page, files) {
  const times = files.get(page.title);
  const video = page.videoinfo && page.videoinfo[0];
  if (!times || !video || !times.some(t => Math.abs(video.duration - t) <= t * 0.16)) return [];
  const meta = video.extmetadata || {};
  if (!meta.Copyrighted || String(meta.Copyrighted.value).toLowerCase() !== 'false' ||
      !meta.License || !/^(pd|cc-zero)$/i.test(meta.License.value)) return [];
  const byHeight = new Map();
  // Prefer the standardized VP9 encodes to originals of unknown codec.
  const sources = (video.derivatives || []).concat([{src:video.url, height:video.height}]);
  for (const item of sources) {
    const url = String(item.src || '').split('?')[0];
    const height = Number(item.height);
    if (!Number.isInteger(height) || height < 144 || byHeight.has(height)) continue;
    if (!/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(?:transcoded\/)?[a-f0-9]\/[a-f0-9]{2}\/[^?#\s\\]+\.(webm|mp4)$/i.test(url)) continue;
    byHeight.set(height, {url, height});
  }
  return Array.from(byHeight.values()).sort((a,b) => b.height - a.height);
}

async function probe(item, title) {
  try {
    const res = await fetch(item.url, {redirect:'manual', headers:{Range:'bytes=0-2047','User-Agent':agent}});
    if (res.status === 429) return {limited:true};
    const format = item.url.split('.').pop().toLowerCase();
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const range = /^bytes 0-2047\/(\d+)$/i.exec(res.headers.get('content-range') || '');
    if (res.status !== 206 || (res.url && res.url !== item.url) || mime !== 'video/' + format ||
        !range || Number(range[1]) < 1048576) return null;
    return {name, server:name, title, url:item.url, quality:item.height + 'p',
      format, size:range[1], headers:{'User-Agent':agent}};
  } catch (_) { return null; }
}

async function getStreams(tmdbId, mediaType, season, episode, args) {
  if (mediaType !== 'movie' || season > 0 || episode > 0) return [];
  args = args || {};
  const raw = String(tmdbId || args.tmdbId || args.id || '').trim()
    .replace(/^tmdb[:/](?:movie:)?(?=\d+$)|^imdb[:/](?=tt)/i,'');
  if (/^tt/.test(raw) && args.imdbId && args.imdbId !== raw) return [];
  const imdb = /^tt\d{7,10}$/.test(raw) ? raw : String(args.imdbId || '');
  const numeric = /^[1-9]\d{0,9}$/.test(raw);
  if (!numeric && !/^tt\d{7,10}$/.test(imdb)) return [];
  try {
    const files = await filesFor(numeric ? raw : imdb, !numeric);
    if (!files.size) return [];
    const data = await jsonRequest('https://commons.wikimedia.org/w/api.php?action=query&format=json' +
      '&prop=videoinfo&viprop=url%7Csize%7Cmime%7Cderivatives%7Cextmetadata&titles=' +
      encodeURIComponent(Array.from(files.keys()).join('|')));
    for (const page of Object.values(data.query.pages)) {
      const options = variants(page, files);
      if (!options.length) continue;
      const title = args.title || args.originalTitle || page.title.slice(5).replace(/\.[^.]+$/,'');
      const choices = [options[0], options.find(x => x.height <= 480 && x !== options[0])].filter(Boolean);
      const probes = await Promise.all(choices.map(x => probe(x, title)));
      const results = probes.filter(r => r && r.url);
      if (results.length || probes.some(r => r && r.limited)) return results;
    }
  } catch (_) { /* Let the other providers finish when the service is unavailable. */ }
  return [];
}
module.exports = {getStreams};
