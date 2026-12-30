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
