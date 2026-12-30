// Older app builds send only a TMDB number when the user taps Test.
async function movieIdentity(id) {
  // The Android bridge can answer this request from the app's details cache.
  if (typeof TMDB_API_KEY === 'string' && TMDB_API_KEY) {
    try {
      const result = await fetch('https://api.themoviedb.org/3/movie/' + id + '?language=en-US');
      if (result.ok) {
        const movie = await result.json();
        if (!movie || movie.adult === true || String(movie.id) !== id) return null;
        const year = String(movie.release_date || '').slice(0,4);
        if (typeof movie.title === 'string' && movie.title.trim() && /^\d{4}$/.test(year)) {
          return {title:movie.title.trim(),year};
        }
      }
    } catch (_) {
      // Continue with the public title page when the metadata service is offline.
    }
  }
  const base = 'https://www.themoviedb.org/movie/' + id;
  const response = await fetch(base + '?language=en-US');
  if (!response.ok || !response.url || !response.url.startsWith(base + '-')) return null;
  const html = await response.text();
  const tag = /<title>\s*([^<]+?)\s+\((\d{4})\)\s+[^<]*The Movie Database/i.exec(html);
  if (!tag) return null;
  const title = tag[1].replace(/&amp;/gi,'&').replace(/&quot;/gi,'"')
    .replace(/&#(?:39|039|8217);/g,"'").replace(/&nbsp;/g,' ').trim();
  if (!title || title.length > 200) return null;
  return {title, year:tag[2]};
}
