import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {execFileSync,spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';

const {scrapers} = JSON.parse(readFileSync('manifest.json'));
const paths = {
  waves:['www.1waves.gd/movies/42-red-kite?streaming=true','/tv/42-red-kite?streaming=true&season=2&episode=9'],
  aether:['aether.st/media/tmdb-movie-42'],
  sweetfox:['sweetfox.st/#watch/movie/42?s=1&e=1','/#watch/tv/42?s=2&e=9'],
  reels:['7reels.cc/movie/42/watch','/tv/42/watch?s=2&e=9'],
  apexmovies:['apexmovies.net/red-kite/'],
  bingeflix:['bingeflix.tv/movie/42','/tv/42?season=2&episode=9'],
  cinejoy:['cinejoy.pk/watch/movie/42','/watch/tv/42/2/9'],
  cinewave:['watch.cinewave.qzz.io/play/example'],
  koddo:['koddo.to/en/watch-movie/42abc'],
  latestmovies:['latestmovies.net/embed/flux?id=42&type=movie','/embed/flux?id=42&type=tv&s=2&e=9']
};
const movie = [42,'movie',null,null,{title:'Red Kite',year:2024}];
const show = [42,'tv',2,9,movie[4]];
const master = 'https://media.example.org/hls/master.m3u8?exp=123';
const stream = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nclip.ts\n#EXT-X-ENDLIST';
const dashMovie = '<MPD><Period><AdaptationSet contentType="video">'+
  '<Representation id="hd" height="720"><BaseURL>film.mp4</BaseURL></Representation>'+
  '</AdaptationSet></Period></MPD>';
const caption = {url:'https://cdn.example.org/en.vtt',lang:'en'};
const headers = {Cookie:'private', 'User-Agent':'test', Referer:'https://player.example.org/secret?id=4', Authorization:'private'};
const cards = '<div class="poster"><a href="https://apexmovies.net/red-kite/"><span class="poster-title">Red Kite</span><span class="poster-year">2024</span></a></div>';
const row = '<a href="/en/watch-movie/42abc"><span class="searchRowName">Red Kite</span><span class="searchRowYear">2024</span></a>';
const play = '<a href="/play/other">Trailer</a><a href="/play/example"><svg></svg> PLAY NOW </a>';

async function run(id,args=movie,options={}) {
  const requests=[], visits=[];
  const context = {
    setTimeout,clearTimeout,Date:options.clock||Date,module:{exports:{}}, TMDB_API_KEY:options.cached ? "fixture" : "",
    Browser: {async resolve(params) {
      visits.push(params.url);
      if (options.onVisit) options.onVisit(params);
      if (params.url.startsWith('https://vidlink.pro/')) return {finalUrl:params.url,...options.secondary};
      if (params.urlSniffRegex) {
        const matcher=new RegExp(params.urlSniffRegex,'i');
        assert.ok(matcher.test(master));
        if (id==='waves') {
          assert.equal(params.stopOnFirstMediaMatch,false);
          assert.ok(!matcher.test('https://www.1waves.gd/assets/screenshare.webm'));
        }
      }
      if (id==='waves' && params.url.includes('?download=')) {
        const visible={getClientRects:()=>[{}],closest:()=>null};
        const document={querySelectorAll:sel=>sel==='h2'?[{...visible,innerText:'Download Links'}]:
          (options.files||[]).map(link=>({...visible,...link}))};
        const jsResult=vm.runInNewContext(params.evaluateJsAfterLoad,{document});
        return {finalUrl:params.url,jsResult,...options.directPage};
      }
      if (params.url.includes('/details/')) return {html:options.play ?? play};
      if (params.url.includes('/en/search')) return {html:options.row ?? row};
      const jsResult = options.videos ? vm.runInNewContext(params.evaluateJsAfterLoad,{
        location:{hostname:new URL(params.url).hostname},
        document:{body:{innerText:options.body||''},querySelectorAll:sel=>sel==='video'?options.videos:[]}
      }) : undefined;
      return {finalUrl:params.url, jsResult, sniffedMedia:[{url:master,headers}],
        sniffedUrls:[master,caption.url],sniffedSubtitles:[caption], ...options.page};
    }},
    fetch:async (url,init) => {
      if (url.startsWith('https://v3-cinemeta.strem.io/') || url.startsWith('https://cinemeta-live.strem.io/')) {
        if (options.catalog) return options.catalog(url,init);
        return {ok:false};
      }
      if (url.startsWith('https://api.themoviedb.org/')) return {ok:true,json:async()=>options.cached};
      if (url.startsWith('https://www.themoviedb.org/')) return {
        ok:true,url:options.redirect || url.split('?')[0]+'-red-kite',
        text:async()=>'<title>Red Kite (2024) — The Movie Database (TMDB)</title>'
      };
      if (url.startsWith('https://apexmovies.net/?s=')) return {ok:true,text:async()=>options.cards ?? cards};
      if (url.startsWith('https://latestmovies.net/embed/flux?')) {
        if (options.document) return options.document(url,init);
        // Exercise the dynamic page fallback for the common browser fixtures.
        return {ok:true,status:200,url,text:async()=>'<html><body></body></html>'};
      }
      requests.push([url,init]);
      if (url===chunkUrl && !options.rawSegments) return segmentReply();
      if (options.probe) return options.probe(init,url);
      if (options.fail) throw Error('offline');
      return {ok:true,status:200,headers:{get:()=>null},text:async()=>stream,...options.reply};
    }
  };
  if (options.noBrowser) delete context.Browser;
  const file = scrapers.find(s=>s.id===id).filename;
  // The Android plugin runtime does not provide Array.prototype.at.
  vm.runInNewContext('delete Array.prototype.at;\n'+readFileSync(file,'utf8'),context);
  const result=await context.module.exports.getStreams(...args);
  return {result:JSON.parse(JSON.stringify(result)),requests,visits};
}

test('one importable module per selected site, all opt-in',()=>{
  assert.deepEqual(scrapers.map(s=>s.id).sort(),Object.keys(paths).sort());
  assert.ok(scrapers.every(s=>s.enabled===false && s.filename === 'providers/'+s.id+'.js'));
});
for (const {id,name,supportedTypes} of scrapers) {
  test(name+' routes the chosen movie and returns a checked playlist once',async()=>{
    const {result,visits,requests}=await run(id);
    assert.equal(visits.at(-1),'https://'+paths[id][0]);
    assert.equal(requests.length,id==='waves'?2:1);
    assert.equal(requests[0][1].redirect,'manual');
    assert.equal(result.length,1);
    assert.equal(result[0].url,master);
    assert.equal(result[0].server,name);
    assert.deepEqual(result[0].headers,{'User-Agent':'test',Referer:'https://player.example.org/'});
    assert.equal(result[0].subtitles.length,1);
    assert.equal(result[0].subtitles[0].language,'en');
  });
  test(name+' handles supported types and rejects missing episode numbers',async()=>{
    const {result,visits}=await run(id,show);
    assert.equal(supportedTypes.includes('tv'),!!paths[id][1]);
    if (paths[id][1]) {
      assert.equal(visits.at(-1),'https://'+paths[id][0].split('/')[0]+paths[id][1]);
      assert.equal(result.length,1);
    } else assert.equal(visits.length,0);
    for (const args of [[42,'tv',1],['tt42','movie'],[42,'movie',null,null,{adult:true}]]) {
      assert.equal((await run(id,args)).visits.length,0);
    }
  });
  test(name+' rejects empty results, challenge pages and HTML',async()=>{
    for (const options of [
      {page:{sniffedMedia:[],sniffedUrls:[]}}, {page:{html:'<title>Just a moment...</title>'}},
      {reply:{text:async()=>'<html>player</html>'}}, {page:{finalUrl:'https://ads.example.org/'}},
      {reply:{ok:false,status:403}}, {fail:true}
    ]) assert.equal((await run(id,movie,options)).result.length,0);
  });
}
test('strict title and year matching and same site links',async()=>{
  for (const [id,key,html] of [['koddo','row',row],['apexmovies','cards',cards]]) {
    for (const value of [html.replace('2024','2012'),html.replace('Red Kite','Other'),
      html.replace('href="','href="https://elsewhere.example/'),html+html.replace('kite/','other/').replace('42abc','42xyz')]) {
      assert.equal((await run(id,movie,{[key]:value})).result.length,0);
    }
  }
  assert.equal((await run('cinewave',movie,{play:'<a href="/play/other">Trailer</a>'})).result.length,0);
});
test('reject episode redirects, private hosts, unrelated traffic and protection screens',async()=>{
  assert.equal((await run('reels',show,{page:{finalUrl:'https://7reels.cc/tv/42/watch?s=1&e=1'}})).result.length,0);
  const urls=['http://media.example.org/a.mp4','https://localhost/a.mp4','https://127.0.0.1/a.mp4',
    'https://a.example.org@bad.example/a.mp4','https://bad.example/trailer.mp4','https://cdn.example/preview/index.m3u8',
    'https://cdn.example/ads/movie.mp4','https://cdn.example/player','https://cdn.example/file.mp4\n'];
  const {requests}=await run('waves',movie,{page:{sniffedMedia:[],sniffedUrls:urls}});
  assert.equal(requests.length,0);
  for (const body of ['#EXTM3U\n#EXTINF:3', '#EXTM3U\n#EXT-X-KEY:KEYFORMAT="drm"\n#EXTINF:3\nx.ts']) {
    assert.equal((await run('waves',movie,{reply:{text:async()=>body}})).result.length,0);
  }
});
test('direct files use HEAD and playlists use GET',async()=>{
  for (const ext of ['mkv','webm','mp4','mpd']) {
    const page={sniffedMedia:[],sniffedUrls:['https://cdn.example.org/video-1080p.'+ext]};
    const reply={headers:{get:k=>k==='content-type'?'video/mp4':'35000000'},text:async()=>dashMovie};
    const {requests,result}=await run('waves',movie,{page,reply});
    assert.equal(requests[0][1].method,ext==='mpd'?'GET':'HEAD');
    assert.equal(result[0].quality,'1080p');
    assert.equal((await run('waves',movie,{page})).result.length,0);
  }
});
test('typed extensionless links are checked and labelled for native playback',async()=>{
  const url='https://cdn.example.org/hls/playlist?id=123';
  const page={sniffedMedia:[{url,mimeType:'application/vnd.apple.mpegurl; charset=utf-8'}],sniffedUrls:[url]};
  const {result,requests}=await run('aether',movie,{page});
  assert.equal(result[0].format,'m3u8');
  assert.equal(requests.length,1);
  const bad={sniffedMedia:[{url,mimeType:'text/html'},{url:url.replace('playlist','chunk.ts'),mimeType:'video/mp4'}],sniffedUrls:[]};
  assert.equal((await run('aether',movie,{page:bad})).requests.length,0);
});

test('only method rejections retry with a bounded byte range and it never enters the player headers',async()=>{
  const page={sniffedMedia:[],sniffedUrls:['https://cdn.example.org/video.mp4']};
  const probe=init=>init.method==='HEAD'?{ok:false,status:405}:{
    ok:true,status:206,headers:{get:k=>k==='content-type'?'video/mp4':'bytes 0-2047/2032560'}
  };
  const {requests,result}=await run('reels',movie,{page,probe});
  assert.equal(requests.length,2);
  assert.equal(requests[1][1].headers.Range,'bytes=0-2047');
  assert.equal(result[0].headers.Range,undefined);
  for (const status of [401,403,429,503]) {
    const failed=await run('reels',movie,{page,probe:()=>({ok:false,status})});
    assert.equal(failed.requests.length,1);
    assert.equal(failed.result.length,0);
  }
  const ignored=await run('reels',movie,{page,probe:init=>({...probe(init),status:init.method==='GET'?200:405})});
  assert.equal(ignored.result.length,0);
});

test('SweetFox rejects the home feed or another title after a redirect',async()=>{
  for(const finalUrl of ['https://sweetfox.st/','https://sweetfox.st/#watch/movie/87?s=1&e=1']) {
    assert.equal((await run('sweetfox',movie,{page:{finalUrl}})).result.length,0);
  }
});
test('ID-only requests get the correct routes even without a title and year',async()=>{
  for (const {id} of scrapers) {
    for (const options of [{},{cached:{id:42,title:'Red Kite',release_date:'2024-02-02'}}]) {
      const {result,visits}=await run(id,['tmdb:42','movie'],options);
      assert.equal(result.length,1,id);
      assert.equal(visits.at(-1),'https://'+paths[id][0],id);
    }
  }
});
test('conflicting movie metadata is rejected',async()=>{
  for (const options of [{cached:{id:43,title:'Red Kite',release_date:'2024-02-02'}},
    {cached:{id:42,adult:true,title:'Red Kite',release_date:'2024-02-02'}},
    {redirect:'https://www.themoviedb.org/movie/420-red-kite'}]) {
    assert.equal((await run('koddo',[42,'movie'],options)).result.length,0);
  }
  assert.equal((await run('waves',[42,'movie',null,null,{year:2020}])).result.length,0);
});
test('a year suffix on a title works without mixing remakes',async()=>{
  const args=[42,'movie',null,null,{title:'Red Kite (2024)'}];
  assert.equal((await run('koddo',args)).result.length,1);
  assert.equal((await run('apexmovies',args)).result.length,1);
});
test('one HTML video source can be checked when Android reports no media requests',async()=>{
  const tag='<video controls><source src="/movie.m3u8?a=1&amp;b=2"></video>';
  const page={sniffedMedia:[],sniffedUrls:[],html:tag};
  const {result}=await run('waves',movie,{page});
  assert.equal(result[0].url,'https://www.1waves.gd/movie.m3u8?a=1&b=2');
  for (const html of [tag+tag,tag.replace('controls','loop'),tag.replace('movie','trailer'),
    '<script>'+tag+'</script>','<iframe src="https://example.org/item.mp4"></iframe>']) {
    assert.equal((await run('waves',movie,{page:{...page,html}})).result.length,0);
  }
});
test('1Waves captures named HLS requests and checks their content before playback',async()=>{
  let matcher;
  const onVisit=params=>{matcher=new RegExp(params.urlSniffRegex,'i')};
  for (const path of ['master.txt?x=1','hls/playlist?x=2','hls/index']) {
    const url='https://cdn.example.org/'+path;
    const page={sniffedMedia:[],sniffedUrls:[url]};
    const {result}=await run('waves',movie,{page,onVisit});
    assert.ok(matcher.test(url));
    assert.equal(result[0].url,url);
    assert.equal((await run('waves',movie,{page,reply:{text:async()=>'<html>Unavailable</html>'}})).result.length,0);
  }
  for (const path of ['readme.txt','hls/segment.ts','watch?file=video.mp4','watch_party/media/screenshare.webm']) {
    assert.ok(!matcher.test('https://www.1waves.gd/'+path));
  }
});

test('the 1Waves screenshare demo never becomes a playable source',async()=>{
  const page={sniffedMedia:[{url:'https://www.1waves.gd/assets/screenshare.webm'}],sniffedUrls:[]};
  const {requests,result}=await run('waves',movie,{page});
  assert.equal(requests.length,0);
  assert.equal(result.length,0);
});
test('IMDb-only movies reach the same player pages as numeric TMDB IDs', async()=>{
  for (const {id} of scrapers) {
    const lookup=[];
    const catalog=async (url,init)=>{
      lookup.push([url,init.redirect]);
      return {ok:true,json:async()=>({meta:{id:'tt1234567',type:'movie',moviedb_id:'42',name:'Red Kite',year:2024}})};
    };
    const {result,visits}=await run(id,['tt1234567','movie'],{catalog});
    assert.equal(result.length,1,id);
    assert.equal(visits.at(-1),'https://'+paths[id][0]);
    assert.deepEqual(lookup,[['https://v3-cinemeta.strem.io/meta/movie/tt1234567.json','manual']]);
  }
});
test('TV IMDb IDs keep season and episode, with or without an episode suffix', async()=>{
  for (const {id,supportedTypes} of scrapers.filter(s=>s.supportedTypes.includes('tv'))) {
    for (const key of ['tt1234567','tt1234567:2:9']) {
      const catalog=async url=>({ok:url.endsWith('/series/tt1234567.json'),
        json:async()=>({meta:{id:'tt1234567',type:'series',moviedb_id:42,name:'Red Kite',year:'2024–'}})});
      const {result,visits}=await run(id,[key,'tv',2,9],{catalog});
      assert.equal(result.length,1,id);
      assert.equal(visits.at(-1),'https://'+paths[id][0].split('/')[0]+paths[id][1]);
    }
  }
});
test('missing, mismatched or mature ID mappings do not open a player',async()=>{
  const meta={id:'tt1234567',type:'movie',moviedb_id:42};
  for(const change of [{id:'tt1234568'},{moviedb_id:null},{type:'series'},{adult:true},{moviedb_id:'42/path'}]){
    const catalog=async()=>({ok:true,json:async()=>({meta:{...meta,...change}})});
    const {result,visits}=await run('waves',['tt1234567','movie'],{catalog});
    assert.deepEqual(result,[]);
    assert.deepEqual(visits,[]);
  }
});
test('title providers do not require an IMDb conversion for a complete title and year',async()=>{
  for(const id of ['apexmovies','koddo']) {
    const {result}=await run(id,['tt1234567','movie',null,null,movie[4]]);
    assert.equal(result.length,1);
  }
});
test('follow just the matching Cinemeta live redirect once',async()=>{
  for (const valid of [true,false]) {
    let count=0;
    const catalog=async url=>{
      ++count;
      if(url.startsWith('https://cinemeta-live.strem.io/'))return {ok:true,json:async()=>({meta:{id:'tt1234567',type:'movie',moviedb_id:42}})};
      return {status:307,ok:false,headers:{get:()=>valid ? 'https://cinemeta-live.strem.io/meta/movie/tt1234567.json' : 'https://other.example/meta/movie/tt1234567.json'}};
    };
    const {result}=await run('reels',['tt1234567','movie'],{catalog});
    assert.equal(count,valid?2:1);
    assert.equal(result.length,valid?1:0);
  }
});

test('a timed-out mirror and initialization segments cannot hide the active movie', {timeout:1500},async()=>{
  const stalled = 'https://cdn.example.org/old.m3u8';
  const page = {html:'<video controls></video>',sniffedMedia:[],
    sniffedUrls:[stalled,'https://cdn.example.org/init.mp4','https://cdn.example.org/init-480p.mp4']};
  const videos = [{currentSrc:master,closest:()=>null,getAttribute:()=>null}];
  const probe = (init,url) => url===stalled ? new Promise(()=>{}) : {ok:true,status:200,text:async()=>stream};
  const {requests,result} = await run('aether',movie,{page,videos,probe});
  assert.deepEqual(requests.map(r=>r[0]),[master,stalled]);
  assert.deepEqual(result.map(r=>r.url),[master]);
});

test('currentSrc ignores previews, multiple players, hidden video, object URLs and errors',async()=>{
  const page = {html:'<video controls></video>',sniffedUrls:[],sniffedMedia:[]};
  const video = {currentSrc:master,closest:()=>null,getAttribute:()=>null};
  for(const change of [{loop:true},{hidden:true},{className:'trailer'},{currentSrc:'blob:local'},{error:{}},{closest:()=>true}]) {
    assert.equal((await run('waves',movie,{page,videos:[{...video,...change}]})).requests.length,0);
  }
  assert.equal((await run('waves',movie,{page,videos:[video,video]})).requests.length,0);
});
test('all ten providers keep the real player URL when stale requests fail',async()=>{
  for(const {id} of scrapers) {
    const page={html:'<video src="'+master+'"></video>',sniffedMedia:[],sniffedUrls:[
      'https://cdn.example.org/dead1.m3u8','https://cdn.example.org/dead2.m3u8','https://cdn.example.org/dead3.m3u8']};
    const probe=async (init,url)=>url===master||init.method==='HEAD'?{ok:true,status:200,text:async()=>stream}:{ok:false,status:404};
    const {result,requests}=await run(id,movie,{page,probe});
    assert.deepEqual(result.map(r=>r.url),[master],id);
    assert.equal(requests.length,id==='waves'?4:3);
  }
});
test('checked HLS text playlists work without treating HTML as video',async()=>{
  const page={sniffedMedia:[],sniffedUrls:['https://cdn.example.org/master.txt','https://cdn.example.org/readme.txt']};
  const {requests,result}=await run('reels',movie,{page});
  assert.equal(requests.length,1);
  assert.equal(result[0].format,'m3u8');
  assert.equal((await run('reels',movie,{page,reply:{text:async()=>'<html>blocked</html>'}})).result.length,0);
});
test('follow at most one same-origin media redirect, never an untrusted host',async()=>{
  const target='https://media.example.org/canonical/movie.m3u8';
  for (const location of ['/canonical/movie.m3u8',target,'//other.example.org/v.mp4','https://media.example.org.attacker.org/video.mp4','/ads/test.m3u8','/loop.m3u8']) {
    const probe=(init,url)=>url===target?{url,status:200,ok:true,text:async()=>stream}:
      {url,status:302,ok:false,headers:{get:()=>location}};
    const {requests,result}=await run('koddo',movie,{probe});
    const good=location===target||location.startsWith('/canonical/');
    assert.deepEqual(result.map(r=>r.url),good?[target]:[]);
    assert.equal(requests.length,good||location==='/loop.m3u8'?2:1);
  }
});
test('typed movie and episode IDs cannot be mixed',async()=>{
  for (const {id} of scrapers) {
    assert.equal((await run(id,['tmdb:movie:42',...movie.slice(1)])).result.length,1,id);
    assert.equal((await run(id,['tmdb:tv:42',...movie.slice(1)])).visits.length,0,id);
    if(paths[id][1]) {
      assert.equal((await run(id,['tmdb:tv:42:2:9',...show.slice(1)])).result.length,1,id);
      assert.equal((await run(id,['tmdb:movie:42',...show.slice(1)])).visits.length,0,id);
    }
  }
});

const mediaPlaylist = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:5.0,\nchunk.ts\n#EXT-X-ENDLIST';
const fluxUrl = 'https://api.latestmovies.net/stream/example_public_video.m3u8';
const chunkUrl = 'https://api.latestmovies.net/stream/chunk.ts';
function segmentReply(status=206, mime='video/mp2t', content='') {
  const headers = {'content-type':mime,'content-range':'bytes 0-1023/200000','content-length':'1024'};
  return {ok:status===200 || status===206,status,headers:{get:key=>headers[key]||null},
    arrayBuffer:async()=>new TextEncoder().encode(content).buffer};
}
const juniper = {label:'Juniper',type:'hls',quality:'720p',url:fluxUrl};
function fluxPage(rows=[juniper]) {
  return {sniffedMedia:[],sniffedUrls:[],userAgent:'Yggdrasil test',
    html:'<script>const STREAMS = '+JSON.stringify(rows)+';</script>'};
}
test('LatestMovies reads public HLS at load and checks the playlist',async()=>{
  for (const args of [movie,show]) {
    const options = {page:fluxPage(),reply:{text:async()=>mediaPlaylist}};
    const {result,requests}=await run('latestmovies',args,options);
    assert.deepEqual(requests.map(r=>r[0]),[fluxUrl,chunkUrl]);
    assert.equal(result[0].quality,'720p');
    assert.equal(result[0].subServer,'Juniper');
    assert.equal(result[0].url,fluxUrl);
    assert.equal(result[0].headers['User-Agent'],'Yggdrasil test');
    const blocked=await run('latestmovies',args,{...options,reply:{text:async()=>'<html>Not a playlist</html>'}});
    assert.deepEqual(blocked.result,[]);
  }
});
test('LatestMovies rejects a different episode, ID, host or server',async()=>{
  for (const query of ['id=42&type=tv&s=2&e=1','id=42&type=tv&s=2&e=9&e=2','id=41&type=tv&s=2&e=9','id=42&type=movie']) {
    const page={...fluxPage(),finalUrl:'https://latestmovies.net/embed/flux?'+query};
    assert.equal((await run('latestmovies',show,{page})).requests.length,0);
  }
  const page=fluxPage([{...juniper,label:'Other'},{...juniper,type:'embed'},{...juniper,url:master}]);
  page.sniffedUrls=[master];
  assert.equal((await run('latestmovies',show,{page})).requests.length,0);
});
test('all providers can recover when the first three links are stale, at most six playlist probes',async()=>{
  const urls=Array.from({length:8},(_,i)=>'https://cdn.example.org/stream'+i+'.m3u8');
  const page={sniffedMedia:[],sniffedUrls:urls};
  for (const {id} of scrapers) {
    const probe=(opts,url)=>opts.method==='HEAD'||url===urls[4]?{status:200,ok:true,text:async()=>stream}:{status:404,ok:false};
    const {result,requests}=await run(id,movie,{page,probe});
    assert.equal(requests.filter(([,opts])=>opts.method!=='HEAD').length,6,id);
    assert.deepEqual(result.map(r=>r.url),[urls[4]],id);
  }
  for (const status of [401,403,429]) {
    const {requests}=await run('reels',movie,{page,probe:()=>({status,ok:false})});
    assert.equal(requests.length,3);
  }
});
test('a stalled batch cannot block a healthy fourth link', {timeout:6000},async()=>{
  const page={sniffedMedia:[],sniffedUrls:['a','b','c'].map(x=>'https://x.example.org/'+x+'.m3u8').concat(master)};
  const probe=(opts,url)=>url===master?{status:200,ok:true,text:async()=>stream}:new Promise(()=>{});
  const {result}=await run('aether',movie,{page,probe});
  assert.deepEqual(result.map(r=>r.url),[master]);
});
test('LatestMovies never promotes a listing to a stream when access is denied',async()=>{
  const page=fluxPage();
  const {requests,result}=await run('latestmovies',movie,{page,probe:async()=>({ok:false,status:403})});
  assert.equal(requests.length,1);
  assert.deepEqual(result,[]);
});

const hlsMaster = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480\nlow.m3u8';
const hlsReply = text => ({status:200,ok:true,text:async()=>text});
test('LatestMovies drops a dead muxed quality and keeps the resolution that responded',async()=>{
  const probe = (opts,url)=>url===fluxUrl ? hlsReply(hlsMaster) :
    url.endsWith('/high.m3u8') ? {status:404,ok:false} : hlsReply(mediaPlaylist);
  const {result,requests}=await run('latestmovies',movie,{page:fluxPage(),probe});
  assert.equal(requests.length,4);
  assert.equal(result[0].url,'https://api.latestmovies.net/stream/low.m3u8');
  assert.equal(result[0].quality,'480p');
  assert.equal(result[0].subServer,'Juniper');
});
test('LatestMovies retains adaptive audio groups and stops on a denied media playlist',async()=>{
  const grouped = hlsMaster.replaceAll('BANDWIDTH=', 'AUDIO="multilingual",BANDWIDTH=');
  for (const status of [200,401,403,429,410]) {
    const probe=(opts,url)=>url===fluxUrl ? hlsReply(grouped) :
      status===200 || url.endsWith('low.m3u8') ? hlsReply(mediaPlaylist) : {status,ok:false};
    const {result,requests}=await run('latestmovies',movie,{page:fluxPage(),probe});
    assert.equal(requests.length,status===410?4:status===200?3:2);
    if(status===200 || status===410) assert.equal(result[0].url,fluxUrl);
    else assert.deepEqual(result,[]);
  }
});
test('LatestMovies rejects audio-only, untrusted child URLs and HTML in place of video',async()=>{
  for (const line of ['CODECS="mp4a.40.2"\naudio.m3u8','BANDWIDTH=4\nhttps://other.example.org/movie.m3u8',
    'BANDWIDTH=4\n//other.example.org/movie.m3u8','BANDWIDTH=4\nchild.m3u8']) {
    const probe=(opts,url)=>hlsReply(url===fluxUrl ? '#EXTM3U\n#EXT-X-STREAM-INF:'+line : '<html>Unavailable</html>');
    const {requests,result}=await run('latestmovies',movie,{page:fluxPage(),probe});
    assert.deepEqual(result,[]);
    assert.ok(requests.every(([url])=>url.startsWith('https://api.latestmovies.net/')));
  }
});

test('Koddo lets search results render without using native selector polling',async()=>{
  const observed=[];
  const {result}=await run('koddo',movie,{onVisit:p=>observed.push(p)});
  assert.equal(observed[0].waitForText,undefined);
  assert.equal(observed[0].waitForSelector,undefined);
  assert.equal(observed[0].extraDelayAfterLoadMs,3500);
  assert.ok(observed[0].urlSniffRegex);
  assert.equal(result.length,1);
});
test('ApexMovies accepts relative movie cards with extra attributes, never an external card',async()=>{
  const html = cards.replace('https://apexmovies.net','').replace('<a href','<a tabindex="0" href')
    .replace('<span class','<span title="title" class');
  assert.equal((await run('apexmovies',movie,{cards:html})).result.length,1);
  assert.equal((await run('apexmovies',movie,{cards:html.replace('/red-kite/','//other.example.org/')})).result.length,0);
});
test('CineWave only follows an unambiguous movie action',async()=>{
  const link = "<a href='/play/example'><span>Play</span>&nbsp;Now</a>";
  assert.equal((await run('cinewave',movie,{play:link})).result.length,1);
  assert.equal((await run('cinewave',movie,{play:link+link.replace('example','wrong')})).result.length,0);
});
test('1Waves uses the canonical apostrophe spelling for movies and episodes',async()=>{
  for (const title of ["Harry Potter and the Philosopher's Stone", "Harry Potter and the Philosopher’s Stone"]) {
    const {visits}=await run('waves',[671,'movie',null,null,{title,year:2001}]);
    assert.equal(visits[0],'https://www.1waves.gd/movies/671-harry-potter-and-the-philosophers-stone?streaming=true');
  }
  const {visits}=await run('waves',[42,'tv',2,9,{title:"It's a Show",year:2024}]);
  assert.equal(visits[0],'https://www.1waves.gd/tv/42-its-a-show?streaming=true&season=2&episode=9');
});

test('1Waves accepts canonical slugs only for the same ID in watch mode',async()=>{
  const args = [42,'movie',null,null,{title:'കഥ',originalTitle:'Red Kite',year:2024}];
  const canonical='https://www.1waves.gd/movies/42-original?streaming=true';
  const {visits,result}=await run('waves',args,{page:{finalUrl:canonical}});
  assert.equal(visits[0],'https://'+paths.waves[0]);
  assert.equal(result.length,1);
  for(const url of [canonical.replace('42','43'),canonical.replace('movies','tv'),canonical.split('?')[0]]) {
    assert.deepEqual((await run('waves',args,{page:{finalUrl:url}})).result,[]);
  }
});
test('SweetFox, 7Reels and BingeFlix preserve episode identity when query names change',async()=>{
  for (const id of ['sweetfox','reels','bingeflix']) {
    const {visits}=await run(id,show);
    const normalized=visits[0].replace(/\?.*$/,'?episode=9&season=2');
    assert.equal((await run(id,show,{page:{finalUrl:normalized}})).result.length,1,id);
    assert.deepEqual((await run(id,show,{page:{finalUrl:normalized+'&s=3'}})).requests,[],id);
    assert.deepEqual((await run(id,show,{page:{finalUrl:normalized+'&e=4'}})).requests,[],id);
  }
});
test('Aether verification and CineJoy service failures never yield stray media',async()=>{
  assert.deepEqual((await run('aether',movie,{page:{jsResult:'verification-required'}})).requests,[]);
  assert.deepEqual((await run('cinejoy',movie,{page:{html:'<title>503 Service Unavailable</title>'}})).requests,[]);
});

test('LatestMovies gets a static listing and verifies media without a WebView', async()=>{
  for (const args of [movie,show]) {
    const docs=[];
    const document=async(url,init)=>{
      docs.push([url,init.method,init.redirect]);
      return {ok:true,status:200,url,text:async()=>fluxPage().html};
    };
    const {result,requests,visits}=await run('latestmovies',args,{
      document,noBrowser:true,reply:{text:async()=>mediaPlaylist}
    });
    assert.deepEqual(docs,[['https://latestmovies.net/embed/flux?id=42&type='+(args===movie?'movie':'tv&s=2&e=9'),'GET','manual']]);
    assert.deepEqual(visits,[]);
    assert.deepEqual(requests.map(r=>r[0]),[fluxUrl,chunkUrl]);
    assert.deepEqual(result.map(row=>[row.url,row.quality]),[[fluxUrl,'720p']]);
  }
});
test('LatestMovies does not fall back after denial, changed identities or an empty declaration',async()=>{
  for (const override of [
    ...[301,401,403,429,503].map(status=>({status,ok:false})),
    {url:'https://latestmovies.net/embed/flux?id=43&type=movie'},
    {text:async()=>'<html><title>Just a moment...</title></html>'},
    {text:async()=>'<html>'+fluxPage([]).html+'</html>'}
  ]) {
    const document=async url=>({ok:true,status:200,url,text:async()=>fluxPage().html,...override});
    const {requests,visits,result}=await run('latestmovies',movie,{document});
    assert.deepEqual([requests,visits,result],[[],[],[]]);
  }
});
test('LatestMovies stops if a declared video is blocked',async()=>{
  const document=async url=>({ok:true,status:200,url,text:async()=>fluxPage().html});
  const {requests,visits,result}=await run('latestmovies',movie,{document,reply:{ok:false,status:403}});
  assert.deepEqual(requests.map(r=>r[0]),[fluxUrl]);
  assert.deepEqual([visits,result],[[],[]]);
});

const engTrack = {url:'https://cache.vdrk.site/v3/example/en-1.vtt',lang:'en'};
function currentFlux(input) {
  return async url=>({url,ok:true,status:200,
    text:async()=>'<script>window.__FLUX='+JSON.stringify(input)+';</script>'});
}
test('LatestMovies reads current movie and TV lists without evaluating the page or forwarding private state',async()=>{
  for (const args of [movie,show]) {
    const document=currentFlux({streams:[juniper],isTv:args===show,proof:'private-test',subs:[
      {...engTrack,headers:{Cookie:'private-test'}},engTrack,{url:'https://other.example.org/en.vtt',lang:'en'}
    ]});
    const {requests,visits,result}=await run('latestmovies',args,{document,noBrowser:true,reply:{text:async()=>mediaPlaylist}});
    assert.equal(visits.length,0);
    assert.deepEqual(requests.map(r=>r[0]),[fluxUrl,chunkUrl]);
    assert.equal(result[0].url,fluxUrl);
    assert.deepEqual(result[0].subtitles,[{url:engTrack.url,language:'en',headers:{}}]);
    assert.ok(!JSON.stringify([result,requests]).includes('private-test'));
  }
});
test('LatestMovies fails closed on ambiguous, malformed and mismatched current player lists', async()=>{
  for (const document of [
    currentFlux({isTv:true,streams:[juniper]}),
    currentFlux({isTv:false,streams:[juniper],adult:true}),
    currentFlux({isTv:false,streams:[{...juniper,url:master}]}),
    currentFlux({isTv:false,streams:[]}),
    ...['<script>window.__FLUX=run();</script>','<script>window.__FLUX={};</script>'+fluxPage().html]
      .map(html=>async url=>({ok:true,url,status:200,text:async()=>html}))
  ]) {
    const {requests,result,visits}=await run('latestmovies',movie,{document});
    assert.deepEqual([requests,result,visits],[[],[],[]]);
  }
});
for (const {id,name} of scrapers) {
  test(name+' switches to a valid muxed playlist after a network failure and rejects dead hosts',async()=>{
    for (const failure of ['disconnect',404,403,429,'html','bad']) {
      const probe=async (opts,url)=>{
        if (opts.method==='HEAD') return {ok:true,status:200};
        if (url===master) return hlsReply(hlsMaster);
        if (url.endsWith('low.m3u8')) return hlsReply(mediaPlaylist);
        if (failure==='disconnect') throw new Error('Network closed');
        if (failure==='html') return hlsReply('<html>Unavailable</html>');
        if (failure==='bad') return hlsReply('#EXTM3U\n#EXTINF:2.0,\n<html>Login</html>');
        return {status:failure,ok:false};
      };
      const {requests,result}=await run(id,movie,{probe});
      if (failure===403 || failure===429) {
        assert.equal(requests.length,2);
        assert.deepEqual(result,[]);
      } else {
        assert.deepEqual(result.map(x=>[x.url,x.quality]),[['https://media.example.org/hls/low.m3u8','480p']]);
      }
    }
  });
}
test('Video quality checks do not send headers to other hosts or accept malformed audio playlists',async()=>{
  for (const line of [
    'BANDWIDTH=2,RESOLUTION=800x400\nhttps://other.example.org/foreign.m3u8',
    'BANDWIDTH=2,RESOLUTION=800x400\n//other.example.org/foreign.m3u8',
    'CODECS="mp4a.40.2"\naudio.m3u8',
    'BANDWIDTH=2,RESOLUTION=800x400\ninit.mp4'
  ]) {
    const {requests,result}=await run('bingeflix',movie,{reply:hlsReply('#EXTM3U\n#EXT-X-STREAM-INF:'+line)});
    assert.deepEqual(requests.map(r=>r[0]),[master]);
    assert.deepEqual(result,[]);
  }
});
test('A single rendition without a resolution must also have a readable video playlist',async()=>{
  for (const status of [200,404,503]) {
    const probe=(opts,url)=>url===master
      ? hlsReply('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nindex.m3u8')
      : status===200 ? hlsReply(mediaPlaylist) : {status,ok:false};
    const {requests,result}=await run('waves',movie,{probe});
    assert.deepEqual(requests.filter(([,opts])=>opts.method!=='HEAD').map(r=>r[0]),[master,'https://media.example.org/hls/index.m3u8']);
    assert.equal(result.length,status===200 ? 1 : 0);
  }
});
test('An HLS response with no media segment cannot start the player',async()=>{
  for (const segment of ['javascript:alert(1)','file:///bad.ts','<html>Failed</html>','https://localhost/bad.ts']) {
    const reply=hlsReply('#EXTM3U\n#EXTINF:1,\n'+segment);
    const {result}=await run('reels',movie,{reply});
    assert.deepEqual(result,[]);
  }
});

function fluxPlayback(probe) {
  return run('latestmovies',movie,{document:currentFlux({streams:[juniper],isTv:false}),
    rawSegments:true,noBrowser:true,probe});
}
test('LatestMovies tries another rendition when a 200 playlist leads to an unavailable first segment',async()=>{
  for (const failed of [segmentReply(404),segmentReply(503),segmentReply(200,'text/html'),
    segmentReply(200,'application/octet-stream','<html>Failure</html>')]) {
    const {result,requests}=await fluxPlayback((opts,url)=>{
      if (url===fluxUrl) return hlsReply(hlsMaster);
      if (url.endsWith('high.m3u8')) return hlsReply(mediaPlaylist.replace('chunk.ts','bad.ts'));
      if (url.endsWith('low.m3u8')) return hlsReply(mediaPlaylist);
      return url===chunkUrl ? segmentReply() : failed;
    });
    assert.deepEqual(result.map(r=>[r.quality,r.url]),[['480p',fluxUrl.replace('example_public_video','low')]]);
    assert.equal(result[0].headers.Range,undefined);
    assert.equal(requests.length,5);
    for (const [url,opts] of requests) {
      assert.equal(opts.redirect,'manual');
      assert.equal(opts.headers.Range,url.endsWith('.ts')?'bytes=0-1023':undefined);
    }
  }
});
test('LatestMovies stops on denied or rate limited segments',async()=>{
  for (const status of [401,403,429]) {
    const {result,requests}=await fluxPlayback((opts,url)=>url===fluxUrl ? hlsReply(hlsMaster) :
      url===chunkUrl ? segmentReply(status) : hlsReply(mediaPlaylist));
    assert.deepEqual(result,[]);
    assert.equal(requests.length,3);
  }
});
test('LatestMovies offers a checked fixed quality alongside adaptive playback for muxed video',async()=>{
  const {result}=await fluxPlayback((opts,url)=>url===fluxUrl ? hlsReply(hlsMaster) :
    url===chunkUrl ? segmentReply() : hlsReply(mediaPlaylist));
  assert.deepEqual(result.map(r=>[r.url,r.subServer]),[
    [fluxUrl,'Juniper'],[fluxUrl.replace('example_public_video','low'),'Juniper Fixed']]);
  assert.equal(result[1].quality,'480p');
  assert.equal(result[1].isAdaptive,false);
  assert.ok(result.every(r=>!r.fixed && !r.headers.Range));
});
test('LatestMovies checks fMP4 initialization before requesting any media',async()=>{
  const playlist=mediaPlaylist.replace('#EXTINF:', '#EXT-X-MAP:URI="init.mp4"\n#EXTINF:');
  const {result,requests}=await fluxPlayback((opts,url)=>url===fluxUrl ? hlsReply(playlist) : segmentReply(410));
  assert.deepEqual(result,[]);
  assert.deepEqual(requests.map(r=>r[0]),[fluxUrl,'https://api.latestmovies.net/stream/init.mp4']);
});
test('LatestMovies startup validation makes no requests for external chunks or playback keys',async()=>{
  const playlist=mediaPlaylist.replace('#EXTINF:',
    '#EXT-X-KEY:METHOD=AES-128,URI="https://api.latestmovies.net/unrequested.key"\n#EXTINF:')
    .replace('chunk.ts','https://cdn.example.org/movie.ts');
  const {result,requests}=await fluxPlayback(()=>hlsReply(playlist));
  assert.deepEqual(requests.map(r=>r[0]),[fluxUrl]);
  assert.deepEqual(result.map(r=>r.url),[fluxUrl]);
});
test('LatestMovies reserves time for a backup if the first segment stalls',async()=>{
  const {result,requests}=await fluxPlayback((opts,url)=>{
    if (url===fluxUrl) return hlsReply(hlsMaster);
    if (url.endsWith('high.m3u8')) return hlsReply(mediaPlaylist.replace('chunk.ts','slow.ts'));
    if (url.endsWith('slow.ts')) return new Promise(()=>{});
    return url===chunkUrl ? segmentReply() : hlsReply(mediaPlaylist);
  });
  assert.equal(requests.length,5);
  assert.deepEqual(result.map(r=>r.quality),['480p']);
});

test('LatestMovies does not replace a checked rendition with a broken lower quality',async()=>{
  for (const status of [403,404,410,503]) {
    const {result,requests}=await fluxPlayback((opts,url)=>{
      if (url===fluxUrl) return hlsReply(hlsMaster);
      if (url.endsWith('low.m3u8')) return hlsReply(mediaPlaylist.replace('chunk.ts','bad.ts'));
      if (url.endsWith('bad.ts')) return segmentReply(status);
      return url===chunkUrl ? segmentReply() : hlsReply(mediaPlaylist);
    });
    assert.ok(requests.at(-1)[0].endsWith('bad.ts'));
    assert.deepEqual(result.map(r=>[r.url,r.quality,r.isAdaptive]),[
      [fluxUrl.replace('example_public_video','high'),'1080p',false]]);
    assert.equal(result[0].headers.Range,undefined);
  }
});
test('LatestMovies prefers a checked AVC fallback over HEVC on a high-bitrate master',async()=>{
  const masterText=hlsMaster.replace('RESOLUTION=854x480','RESOLUTION=854x480,CODECS="hvc1.1"')+
    '\n#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"\nmid.m3u8';
  const {result}=await fluxPlayback((opts,url)=>url===fluxUrl ? hlsReply(masterText) :
    url===chunkUrl ? segmentReply() : hlsReply(mediaPlaylist));
  assert.equal(result[0].url,fluxUrl);
  assert.equal(result[1].quality,'720p');
  assert.ok(result[1].url.endsWith('mid.m3u8'));
});
test('Every provider identifies adaptive and fixed HLS sources for the native player',async()=>{
  for (const {id} of scrapers) {
    const {result}=await run(id,movie,{probe:(opts,url)=>hlsReply(url===master?hlsMaster:mediaPlaylist)});
    assert.deepEqual(result.map(r=>[r.type,r.streamType,r.format,r.isAdaptive]),[['hls','hls','m3u8',true]],id);
    const media=await run(id,movie,{reply:hlsReply(mediaPlaylist)});
    assert.equal(media.result[0].isAdaptive,false,id);
  }
});
test('LatestMovies identifies the adaptive master and independent lower rendition separately',async()=>{
  const {result}=await fluxPlayback((opts,url)=>url===fluxUrl ? hlsReply(hlsMaster) :
    url===chunkUrl ? segmentReply() : hlsReply(mediaPlaylist));
  assert.deepEqual(result.map(r=>[r.streamType,r.isAdaptive]),[['hls',true],['hls',false]]);
});

test('LatestMovies rejects verification challenges and impossible transport stream lengths even with video MIME',async()=>{
  for (const [challenge,range,expected] of [
    ['challenge','bytes 0-1023/5000',0],
    [null,'bytes 0-23/24',0],
    [null,'bytes 0-1023/500',0],
    [null,'bytes 0-187/188',1],
    [null,'bytes 0-1023/5000',1]
  ]) {
    const reply=segmentReply();
    const get=reply.headers.get;
    reply.headers.get=k=>k==='cf-mitigated' ? challenge : k==='content-range' ? range :
      k==='content-length' && range==='bytes 0-187/188' ? '188' : get(k);
    const {result}=await fluxPlayback((opts,url)=>url===chunkUrl ? reply : hlsReply(mediaPlaylist));
    assert.equal(result.length,expected);
  }
});

test('LatestMovies pins checked video when the alternative playlist is broken',async()=>{
  for(const response of [{ok:false,status:410}, hlsReply('<html>unavailable</html>'),
    hlsReply('#EXTM3U\n#EXT-X-ENDLIST'),{ok:false,status:429}]) {
    const {result,requests}=await fluxPlayback((opts,url)=>{
      if(url===fluxUrl) return hlsReply(hlsMaster);
      if(url===chunkUrl) return segmentReply();
      if(url.endsWith('low.m3u8')) return response;
      return hlsReply(mediaPlaylist);
    });
    assert.equal(requests.length,4);
    assert.deepEqual(result.map(x=>[x.url,x.isAdaptive,x.streamType,x.quality]),[
      [fluxUrl.replace('example_public_video','high'),false,'hls','1080p']]);
  }
});

test('1Waves falls back if the first rendition has a missing initialization file',async()=>{
  const body='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhigh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=854x480\nlow.m3u8';
  const probe=async(init,url)=>{
    if (init.method==='HEAD') return url.endsWith('/init.mp4')?{ok:false,status:404}:{ok:true,status:200};
    return {ok:true,status:200,text:async()=>url===master?body:url.endsWith('/high.m3u8')?
      stream.replace('#EXTINF','#EXT-X-MAP:URI="init.mp4"\n#EXTINF'):stream};
  };
  const {result,requests}=await run('waves',movie,{probe});
  assert.ok(requests.some(([url])=>url.endsWith('/init.mp4')));
  assert.equal(result[0].url,'https://media.example.org/hls/low.m3u8');
});

const wavesEmpty={html:'<iframe></iframe>',sniffedMedia:[],sniffedUrls:[]};
function listedFile(height) {
  const name='Red.Kite.2024.'+height+'p.BluRay.mkv';
  return {href:'https://a.111477.xyz/movies/Red%20Kite%20(2024)/'+name,innerText:name+' (1.20 GB)'};
}
const wavesFiles=[listedFile(1080),listedFile(720)];
function seekable(overrides={}) {
  const meta={'content-type':'video/x-matroska','content-length':'123456789','accept-ranges':'bytes',...overrides};
  return {ok:true,status:200,headers:{get:k=>meta[k]}};
}
test('1Waves checks a visible Direct movie file only after playback lookup fails',async()=>{
  const {visits,requests,result}=await run('waves',movie,{page:wavesEmpty,files:wavesFiles,
    probe:(opts,url)=>url===wavesFiles[0].href?{ok:false,status:404}:seekable()});
  assert.deepEqual(visits,['https://'+paths.waves[0],'https://www.1waves.gd/movies/42-red-kite?download=true&id=42&type=movie']);
  assert.equal(requests.length,2);
  for(const [,opts] of requests) {
    assert.equal(opts.method,'HEAD');
    assert.equal(opts.redirect,'manual');
    assert.deepEqual(Object.keys(opts.headers),[]);
  }
  assert.deepEqual(result.map(r=>[r.url,r.quality,r.format]),[[wavesFiles[1].href,'720p','mkv']]);
  assert.equal((await run('waves',movie,{files:wavesFiles})).visits.length,1);
  assert.equal((await run('waves',show,{page:wavesEmpty,files:wavesFiles})).visits.length,1);
});
test('1Waves Direct rejects a mismatched page, hidden or unrelated files and unknown hosts',async()=>{
  const file=wavesFiles[0];
  const files=[{...file,closest:()=>true},{...file,getClientRects:()=>[]},{...file,innerText:'Something else'},
    ...['2023','2022'].map(y=>({...file,href:file.href.replaceAll('2024',y),innerText:file.innerText.replace('2024',y)})),
    {...file,href:file.href.replace('111477.xyz','111477.xyz.example.org')},
    {...file,href:file.href+'.html'},{...file,href:file.href.replace('Red%20Kite','Other')}];
  for (const opts of [{files},{files:wavesFiles,directPage:{finalUrl:'https://www.1waves.gd/movies/43-red-kite?download=true&id=43&type=movie'}},
    {files:wavesFiles,directPage:{html:'<title>Access denied</title>'}}]) {
    const {requests,result}=await run('waves',movie,{page:wavesEmpty,...opts});
    assert.deepEqual(requests,[]);
    assert.deepEqual(result,[]);
  }
});
test('1Waves Direct stops on denial and never offers error pages or nonseekable downloads',async()=>{
  for(const status of [401,403,429]){
    const {requests,result}=await run('waves',movie,{page:wavesEmpty,files:wavesFiles,probe:()=>({status,ok:false})});
    assert.equal(requests.length,1);
    assert.deepEqual(result,[]);
  }
  for(const reply of [seekable({'content-type':'text/html'}),seekable({'accept-ranges':'none'}),
    seekable({'content-length':'1024'}),{status:302,ok:false},{status:405,ok:false}]){
    const {result}=await run('waves',movie,{page:wavesEmpty,files:wavesFiles,probe:()=>reply});
    assert.deepEqual(result,[]);
  }
});

test('CineJoy ignores stale media on the rendered 500 screen',async()=>{
  const options={videos:[],body:'500\nSomething went wrong\nThis page failed to load.'};
  assert.equal((await run('cinejoy',movie,options)).requests.length,0);
  assert.equal((await run('cinejoy',movie,{...options,body:'500 Days of Summer'})).result.length,1);
});
test('Slow search leaves a validation window and skips an expired browser visit',async()=>{
  for(const elapsed of [7800,15900]){
    let now=0;
    const calls=[];
    const {visits}=await run('koddo',movie,{clock:{now:()=>now},onVisit:opts=>{
      calls.push(opts);now=elapsed;
    }});
    if(elapsed===7800) assert.equal(calls[1].timeoutMs,8200);
    else assert.equal(visits.length,1);
  }
});
test('LatestMovies skips an expensive browser fallback after a slow document',async()=>{
  let now=0;
  const {visits,result}=await run('latestmovies',movie,{clock:{now:()=>now},document:async url=>{
    now=15900;return {url,status:200,ok:true,text:async()=>'<html></html>'};
  }});
  assert.deepEqual(visits,[]);
  assert.deepEqual(result,[]);
});

test('native player and probe use the same URL without splitting query data into headers',async()=>{
  const raw='https://media.example.org/hls/./sub/../main.m3u8?list[0]=a|b&lang=en&lang=hi&v=%2F#start';
  const normalized='https://media.example.org/hls/main.m3u8?list%5B0%5D=a%7Cb&lang=en&lang=hi&v=%2F';
  const page={sniffedMedia:[{url:raw,headers}],sniffedUrls:[normalized],
    sniffedSubtitles:[{url:'https://cdn.example.org/sub/../en.vtt?label=a|b'}]};
  const {result,requests}=await run('reels',movie,{page});
  assert.deepEqual(requests.map(([url])=>url),[normalized]);
  assert.deepEqual(result.map(s=>s.url),[normalized]);
  assert.deepEqual(result[0].headers,{'User-Agent':'test',Referer:'https://player.example.org/'});
  assert.equal(result[0].subtitles[0].url,'https://cdn.example.org/en.vtt?label=a%7Cb');
});
test('an inline header suffix and out-of-root paths never reach the player',async()=>{
  const page={sniffedMedia:[],sniffedUrls:[master+'|Range=bytes=1-',
    'https://media.example.org/../../film.mp4','https://media.example.org/movie.m3u8?a=1|X-Test=1']};
  const {result,requests}=await run('reels',movie,{page});
  assert.deepEqual(result,[]);
  assert.deepEqual(requests,[]);
});
test('LatestMovies resolves relative playlists, initialization files and segments before checking response identity',async()=>{
  const manifest='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720\n../vod/./720/video.m3u8?audio[0]=en';
  const child='https://api.latestmovies.net/vod/720/video.m3u8?audio%5B0%5D=en';
  const body=mediaPlaylist.replace('#EXTINF','#EXT-X-MAP:URI="../init.mp4"\n#EXTINF').replace('chunk.ts','./parts/../chunk.m4s');
  const {result,requests}=await fluxPlayback((opts,url)=>{
    const res=url===fluxUrl?hlsReply(manifest):url===child?hlsReply(body):segmentReply(206,'video/mp4');
    return {...res,url:new URL(url).href};
  });
  assert.deepEqual(requests.map(r=>r[0]),[fluxUrl,child,'https://api.latestmovies.net/vod/init.mp4','https://api.latestmovies.net/vod/720/chunk.m4s']);
  assert.equal(result[0].url,fluxUrl);
});
test('a query-only variant retains the path and does not inherit the master query',async()=>{
  const {result,requests}=await fluxPlayback((opts,url)=>url===fluxUrl?
    hlsReply('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\n?quality=720'):
    url===chunkUrl?segmentReply():hlsReply(mediaPlaylist));
  assert.equal(requests[1][0],fluxUrl+'?quality=720');
  assert.equal(result.length,1);
});
test('1Waves HEAD checks use the resolved media path',async()=>{
  const {requests,result}=await run('waves',movie,{probe:(opts,url)=>opts.method==='HEAD'?
    {ok:true,status:200,url:new URL(url).href}:hlsReply(mediaPlaylist.replace('chunk.ts','../video/./file.ts'))});
  assert.equal(requests[1][0],'https://media.example.org/video/file.ts');
  assert.equal(result.length,1);
});

test('relative HTML video links use the final page or its same-site base',async()=>{
  const html='<video controls><source src="./files/main.m3u8?x=a&amp;y=b"></video>';
  const resolve=prefix=>run('reels',movie,{page:{sniffedMedia:[],sniffedUrls:[],html:prefix+html}});
  const normal=await resolve('');
  assert.equal(normal.result[0].url,'https://7reels.cc/movie/42/files/main.m3u8?x=a&y=b');
  const based=await resolve('<base href="/library/">');
  assert.equal(based.result[0].url,'https://7reels.cc/library/files/main.m3u8?x=a&y=b');
  assert.deepEqual((await resolve('<base href="https://other.example.org/">')).requests,[]);
});
test('1Waves accepts named extensionless playlist URLs from the visible player',async()=>{
  const src='https://media.example.org/hls/master?list=1';
  const page={html:'<video controls></video>',sniffedMedia:[],sniffedUrls:[]};
  const videos=[{currentSrc:src,closest:()=>null,getAttribute:()=>null}];
  const {result}=await run('waves',movie,{page,videos});
  assert.equal(result[0].url,src);
  assert.equal(result[0].streamType,'hls');
});

function bingePage(path='movie/42') {
  return {sniffedMedia:[],sniffedUrls:[],html:'<button aria-label="Player server"></button>'+
    '<iframe title="Video player" src="https://vidsrc.sh/embed/'+path+'?autoplay=0"></iframe>'};
}
const secondary = {sniffedMedia:[{url:master,headers:{...headers,Range:'bytes=0-'}}],sniffedUrls:[master]};
function bingeSegment() {
  const bytes = new Uint8Array(564);
  for (const i of [0,188,376]) bytes.set([0x47,0x40,0x00,0x10],i);
  const values = {'content-type':'application/octet-stream','content-length':'564','content-range':'bytes 0-563/869124'};
  return {status:206,ok:true,headers:{get:k=>values[k]||null},arrayBuffer:async()=>bytes.buffer};
}
const bingeProbe = (init,url)=> url===master ? hlsReply(stream) : bingeSegment();

for (const [args,path] of [[movie,'movie/42'],[show,'tv/42/2/9']]) {
  test('BingeFlix checks the matching Server 7 playlist and segment for '+path,async()=>{
    const {visits,result,requests} = await run('bingeflix',args,{page:bingePage(path),secondary,probe:bingeProbe});
    assert.equal(visits.length,2);
    assert.equal(visits[1],'https://vidlink.pro/'+path+'?autoplay=false');
    assert.deepEqual(requests.map(([url,init])=>[url,init.method,init.redirect]),[
      [master,'GET','manual'],['https://media.example.org/hls/clip.ts','GET','manual']]);
    assert.equal(result.length,1);
    assert.equal(result[0].subServer,'Server 7');
    assert.equal(result[0].url,master);
    assert.equal(result[0].streamType,'hls');
    assert.deepEqual(result[0].headers,{'User-Agent':'test',Referer:'https://player.example.org/'});
    assert.deepEqual({...requests[0][1].headers},result[0].headers);
    assert.deepEqual({...requests[1][1].headers},{...result[0].headers,Range:'bytes=0-563'});
  });
}
test('BingeFlix skips fallback when the first player already works',async()=>{
  const page={...bingePage(),sniffedMedia:secondary.sniffedMedia};
  const {result,visits}=await run('bingeflix',movie,{page,secondary,probe:bingeProbe});
  assert.equal(visits.length,1);
  assert.equal(result[0].url,master);
});
test('BingeFlix requires a matching, unrestricted player and server menu',async()=>{
  const {html}=bingePage();
  for (const markup of [html.replace('42','41'),html.replace('Player server','Info'),html+html,
    html.replace('vidsrc.sh','unknown.example.org'),html.replace('<iframe','<iframe sandbox=""'),
    html.replace('<iframe','<iframe hidden'),'<template>'+html+'</template>','<script>'+html+'</script>']) {
    const {result,visits}=await run('bingeflix',movie,{page:{...bingePage(),html:markup},secondary,probe:bingeProbe});
    assert.deepEqual(result,[]);
    assert.equal(visits.length,1);
  }
});
test('BingeFlix stops on player errors, redirects, ads and unavailable segments',async()=>{
  for (const override of [{error:'timeout'},{finalUrl:'https://vidlink.pro/movie/43?autoplay=false'},
    {html:'<title>Access denied</title>'},{sniffedMedia:[],sniffedUrls:['https://media.example.org/ads/s.m3u8']}]) {
    const {result,requests}=await run('bingeflix',movie,{page:bingePage(),secondary:{...secondary,...override},probe:bingeProbe});
    assert.deepEqual(result,[]);
    assert.equal(requests.length,0);
  }
  for (const failure of [segmentReply(403),segmentReply(429),segmentReply(200,'text/html'),
    {...bingeSegment(),arrayBuffer:async()=>new Uint8Array(564).buffer},segmentReply(206),
    {...bingeSegment(),url:'https://media.example.org/login'}]) {
    const probe=(_,url)=>url===master ? hlsReply(stream) : failure;
    const {result,requests}=await run('bingeflix',movie,{page:bingePage(),secondary,probe});
    assert.deepEqual(result,[]);
    assert.equal(requests.length,2);
  }
});

function reelsPage(path='movie/42') {
  const html='<button><span aria-label="Server status: Online"></span><span>VidLink</span></button>'+
    '<iframe src="https://vidy.st/'+path+'?autoplay=true" title="Red Kite"></iframe>';
  return {html,sniffedMedia:[],sniffedUrls:[]};
}
for (const [args,path] of [[movie,'movie/42'],[show,'tv/42/2/9']]) {
  test('7Reels follows the selected title to the listed VidLink server for '+path,async()=>{
    const {visits,result}=await run('reels',args,{page:reelsPage(path),secondary,probe:bingeProbe});
    assert.deepEqual(visits.slice(1),['https://vidlink.pro/'+path]);
    assert.equal(result.length,1);
    assert.equal(result[0].url,master);
    assert.equal(result[0].server,'7Reels');
    assert.equal(result[0].subServer,'VidLink');
  });
}
test('7Reels does not offer an offline, sandboxed or unrelated player',async()=>{
  const {html}=reelsPage();
  for (const markup of [html.replace('Online','Offline'),html.replace('VidLink','Other'),
    html.replace('42','43'),html.replace('<iframe','<iframe sandbox'),html.replace('<button','<button disabled')]) {
    const {result,visits}=await run('reels',movie,{page:{...reelsPage(),html:markup},secondary,probe:bingeProbe});
    assert.deepEqual(result,[]);
    assert.equal(visits.length,1);
  }
});

test('fallback accepts decodable HLS and keeps the segment range out of playback',async t=>{
  if (spawnSync('ffmpeg',['-version']).error?.code==='ENOENT') return t.skip('ffmpeg unavailable');
  const cwd=mkdtempSync(join(tmpdir(),'provider-hls-'));
  t.after(()=>rmSync(cwd,{force:true,recursive:true}));
  const ffmpeg=(...args)=>execFileSync('ffmpeg',['-v','error','-xerror',...args],{cwd,timeout:15000});
  ffmpeg('-f','lavfi','-i','testsrc2=size=160x90:rate=12','-frames:v','24','-an',
    '-c:v','mpeg2video','-g','12','-f','hls','-hls_time','1','-hls_list_size','0','movie.m3u8');
  const url='https://media.example.org/fixture/movie.m3u8';
  const playlist=readFileSync(join(cwd,'movie.m3u8'),'utf8');
  const first=readFileSync(join(cwd,'movie0.ts'));
  const probe=(_,request)=>{
    if (request===url) return hlsReply(playlist);
    if (request!==new URL('movie0.ts',url).href) throw Error('unexpected segment');
    const values={'content-type':'application/octet-stream','content-range':'bytes 0-563/'+first.length};
    return {ok:true,status:206,headers:{get:key=>values[key]||null},
      arrayBuffer:async()=>Uint8Array.from(first.subarray(0,564)).buffer};
  };
  for (const [id,args,page] of [['reels',movie,reelsPage()],['bingeflix',show,bingePage('tv/42/2/9')]]) {
    const {result,requests}=await run(id,args,{page,secondary:{sniffedUrls:[url]},probe});
    assert.equal(result.length,1);
    assert.equal(result[0].url,url);
    assert.equal(requests[1][1].headers.Range,'bytes=0-563');
    assert.equal(result[0].headers.Range,undefined);
    const file=new URL(result[0].url).pathname.split('/').pop();
    const frames=ffmpeg('-i',file,'-map','0:v:0','-an','-f','framemd5','-').toString().split('\n');
    assert.equal(frames.filter(x=>x.startsWith('0,')).length,24);
  }
});

test('dynamic pages avoid the installed Android resolver’s broken selector and text waits',()=>{
  for (const {filename} of scrapers) {
    const script=readFileSync(filename,'utf8');
    assert.doesNotMatch(script,/\b(?:waitForSelector|waitSelector|waitForText|waitText)\s*:/);
  }
});

test('a matching player request wakes the resolver without turning an iframe into a stream',async()=>{
  const frame='https://vidy.st/tv/42/2/9?autoplay=true';
  const page=reelsPage('tv/42/2/9');
  page.html=page.html.replace(/</g,'\\u003C').replace(/>/g,'\\u003E');
  page.sniffedMedia=[{url:frame}];
  const options=[];
  const {result,requests}=await run('reels',show,{page,secondary,probe:bingeProbe,onVisit:v=>options.push(v)});
  assert.equal(options[0].stopOnFirstMediaMatch,true);
  const matcher=new RegExp(options[0].urlSniffRegex);
  assert.ok(matcher.test(frame));
  assert.ok(!matcher.test(frame.replace('/9?', '/90?')));
  assert.ok(!matcher.test(frame.replace('vidy.st','vidy-st')));
  assert.equal(result[0].url,master);
  assert.equal(requests[0][0],master);
  assert.equal(requests.length,2);
});

const episodeMpd='https://media.example.org/episodes/manifest.mpd?episode=9';
const dashServer={sniffedMedia:[{url:episodeMpd,headers}],sniffedUrls:[episodeMpd]};
for (const [id,page] of [['reels',reelsPage('tv/42/2/9')],['bingeflix',bingePage('tv/42/2/9')]]) {
  test(id+' detects DASH episode playlists and preserves their quality choices',async()=>{
    const calls=[];
    const hd=dashMovie.replace('</AdaptationSet>','<Representation id="sd" height="480">'+
      '<BaseURL>low.mp4</BaseURL></Representation></AdaptationSet>');
    const {requests,result}=await run(id,show,{page,secondary:dashServer,
      onVisit:opts=>calls.push(opts),probe:()=>hlsReply(hd)});
    assert.ok(new RegExp(calls.at(-1).urlSniffRegex).test(episodeMpd));
    assert.deepEqual(requests.map(([url,o])=>[url,o.method]),[[episodeMpd,'GET']]);
    assert.equal(result.length,1);
    assert.equal(result[0].url,episodeMpd);
    assert.equal(result[0].streamType,'dash');
    assert.equal(result[0].format,'mpd');
    assert.equal(result[0].isAdaptive,true);
    assert.deepEqual(result[0].headers,{'User-Agent':'test',Referer:'https://player.example.org/'});
  });
}
test('DASH validation rejects error pages, empty, protected and audio-only manifests',async()=>{
  for (const xml of ['<html>'+dashMovie+'</html>','<MPD><Period><AdaptationSet/></Period></MPD>',
    dashMovie.replace('video','audio'),dashMovie.replace('<Period>','<Period><dash:ContentProtection/>'),
    dashMovie.replace('<Period>','<Period><ContentProtection/>'),dashMovie.replace('</MPD>',''),
    dashMovie.replace('<BaseURL>film.mp4</BaseURL>','')]) {
    const {result}=await run('reels',show,{page:reelsPage('tv/42/2/9'),secondary:dashServer,probe:()=>hlsReply(xml)});
    assert.deepEqual(result,[]);
  }
});
test('denied DASH manifests do not start extra requests to the same media host',async()=>{
  const {requests,result}=await run('reels',show,{page:reelsPage('tv/42/2/9'),
    secondary:{sniffedUrls:[episodeMpd,master]},probe:()=>({ok:false,status:403})});
  assert.equal(requests.length,1);
  assert.deepEqual(result,[]);
});
test('DASH fallback returns a decodable episode with separate video fragments',async t=>{
  if (spawnSync('ffmpeg',['-version']).error?.code==='ENOENT') return t.skip('ffmpeg unavailable');
  const cwd=mkdtempSync(join(tmpdir(),'provider-dash-'));
  t.after(()=>rmSync(cwd,{force:true,recursive:true}));
  const ffmpeg=(...args)=>execFileSync('ffmpeg',['-v','error','-xerror',...args],{cwd,timeout:15000});
  if (!ffmpeg('-encoders').toString().includes('libx264 ')) return t.skip('libx264 unavailable');
  ffmpeg('-f','lavfi','-i','testsrc2=size=160x90:rate=12','-frames:v','24','-an',
    '-c:v','libx264','-threads','1','-g','12','-f','dash','-seg_duration','1','manifest.mpd');
  const xml=readFileSync(join(cwd,'manifest.mpd'),'utf8');
  const {result}=await run('reels',show,{page:reelsPage('tv/42/2/9'),secondary:dashServer,
    probe:()=>hlsReply(xml)});
  assert.equal(result[0].url,episodeMpd);
  assert.equal(result[0].isAdaptive,false);
  const file=new URL(result[0].url).pathname.split('/').pop();
  const frames=ffmpeg('-i',file,'-map','0:v:0','-an','-f','framemd5','-').toString().split('\n');
  assert.equal(frames.filter(x=>x.startsWith('0,')).length,24);
});

test('BingeFlix checks the control, ignoring disabled-state CSS and decorative icons',async()=>{
  const page=bingePage();
  page.html=page.html.replace('<button','<button class="flex disabled:cursor-not-allowed disabled:opacity-50"')
    .replace('</button>','<span>Server 3</span><svg aria-hidden="true"></svg></button>');
  const {result}=await run('bingeflix',movie,{page,secondary,probe:bingeProbe});
  assert.equal(result[0].subServer,'Server 7');
  for (const attr of ['disabled','aria-disabled="true"','aria-hidden="true"','style="display: none"']) {
    const html=page.html.replace('<button','<button '+attr);
    const blocked=await run('bingeflix',movie,{page:{...page,html},secondary,probe:bingeProbe});
    assert.equal(blocked.visits.length,1);
    assert.deepEqual(blocked.result,[]);
  }
});

const blend={label:'Blend 1',type:'hls',quality:'Auto',url:'https://api.latestmovies.net/v1/play/'+'B'.repeat(314)};
const oregano={...blend,label:'Oregano',url:blend.url.replace(/B+$/,'C'.repeat(374)),quality:'1080p'};
test('LatestMovies checks extensionless HLS entries in order for films and episodes',async()=>{
  for (const args of [movie,show]) {
    const selected=args===movie ? oregano : blend;
    const document=currentFlux({streams:[juniper,blend,...(args===movie?[oregano]:[])],isTv:args===show});
    const probe=(_,url)=>url===selected.url ? hlsReply(mediaPlaylist) :
      url.endsWith('/chunk.ts') ? segmentReply() : {ok:false,status:410};
    const {requests,result}=await run('latestmovies',args,{document,probe,noBrowser:true});
    assert.equal(result.length,1);
    assert.equal(result[0].url,selected.url);
    assert.equal(result[0].subServer,selected.label);
    assert.equal(result[0].quality,selected.quality);
    assert.equal(result[0].streamType,'hls');
    assert.equal(result[0].headers.Range,undefined);
    assert.equal(requests.at(-1)[1].headers.Range,'bytes=0-1023');
    assert.deepEqual(requests.map(([url])=>url),[fluxUrl,blend.url,...(args===movie?[oregano.url]:[]),
      'https://api.latestmovies.net/v1/play/chunk.ts']);
  }
});
test('LatestMovies keeps all verified options and stops on access restrictions',async()=>{
  const document=currentFlux({streams:[juniper,blend,oregano],isTv:false});
  for (const status of [401,403,429,200]) {
    const probe=()=>({status,ok:status===200,headers:{get:k=>k==='cf-mitigated'?'challenge':null},text:async()=>mediaPlaylist});
    const {requests,result}=await run('latestmovies',movie,{document,probe});
    assert.deepEqual(requests.map(([url])=>url),[fluxUrl]);
    assert.deepEqual(result,[]);
  }
  const probe = (_,url)=>url.endsWith('/chunk.ts') ? segmentReply() : hlsReply(mediaPlaylist);
  const good=await run('latestmovies',movie,{document,probe});
  const segment='https://api.latestmovies.net/v1/play/chunk.ts';
  assert.deepEqual(good.requests.map(([url])=>url),[fluxUrl,chunkUrl,blend.url,segment,oregano.url,segment]);
  assert.deepEqual(good.result.map(s=>[s.subServer,s.url]),[
    ['Juniper',fluxUrl],['Blend 1',blend.url],['Oregano',oregano.url]]);
  const restricted=await run('latestmovies',movie,{document,
    probe:(opts,url)=>url===blend.url ? {status:403,ok:false} : probe(opts,url)});
  assert.deepEqual(restricted.requests.map(([url])=>url),[fluxUrl,chunkUrl,blend.url]);
  assert.deepEqual(restricted.result.map(s=>s.subServer),['Juniper']);
});
test('LatestMovies rejects unexpected hosts, arbitrary players and unverified startup files',async()=>{
  const untrusted=[{...blend,label:'Other'},{...blend,type:'embed'},
    {...blend,url:blend.url+'?tracking=extra'},{...blend,url:blend.url.replace('api.','other.')},
    {...oregano,url:oregano.url.replace('/play/','/login/')}];
  const invalid=await run('latestmovies',movie,{document:currentFlux({streams:untrusted,isTv:false})});
  assert.deepEqual(invalid.requests,[]);
  const document=currentFlux({streams:[blend],isTv:false});
  for (const part of ['https://media.example.org/chunk.ts','chunk.ts']) {
    const probe=(_,url)=>url===blend.url ? hlsReply(mediaPlaylist.replace('chunk.ts',part)) : segmentReply(416);
    const {result}=await run('latestmovies',movie,{document,probe});
    assert.deepEqual(result,[]);
  }
});
for (const [id,page] of [['reels',reelsPage()],['bingeflix',bingePage()]]) {
  test(id+' checks the lower HLS stream before switching qualities',async()=>{
    for (const broken of [false,true]) {
      const probe=(_,url)=>url===master ? hlsReply(hlsMaster) : url.endsWith('.m3u8') ?
        hlsReply(stream.replace('clip.ts',url.endsWith('low.m3u8')?'low.ts':'high.ts')) :
        broken && url.endsWith('/low.ts') ? segmentReply(410) : bingeSegment();
      const {result}=await run(id,movie,{page,secondary,probe});
      if (broken) {
        assert.equal(result.length,1);
        assert.ok(result[0].url.endsWith('high.m3u8'));
        assert.equal(result[0].quality,'1080p');
      } else {
        assert.equal(result.length,2);
        assert.equal(result[0].url,master);
        assert.ok(result[1].url.endsWith('low.m3u8'));
        assert.equal(result[1].quality,'480p');
        assert.ok(result[1].subServer.endsWith(' Fixed'));
      }
      assert.equal(result.at(-1).isAdaptive,false);
      assert.ok(result.every(x=>!x.headers.Range && !x.fixed));
    }
  });
}
test('a slow successful startup keeps the stream instead of spending the last milliseconds on a second quality',async()=>{
  let now=0;
  const probe=(_,url)=>{
    if (url===master) return hlsReply(hlsMaster);
    if (url.endsWith('high.m3u8')) return hlsReply(stream);
    now=4920;
    return bingeSegment();
  };
  const {result,requests}=await run('reels',movie,{page:reelsPage(),secondary,clock:{now:()=>now},probe});
  assert.equal(result[0].url,'https://media.example.org/hls/high.m3u8');
  assert.equal(result[0].isAdaptive,false);
  assert.equal(requests.length,3);
  assert.equal(result.length,1);
});
test('a stalled second quality keeps the verified first playlist playable', {timeout:3500},async()=>{
  const probe=(_,url)=> url===master ? hlsReply(hlsMaster) :
    url.endsWith('low.m3u8') ? new Promise(()=>{}) :
    url.endsWith('high.m3u8') ? hlsReply(stream) : bingeSegment();
  const {result}=await run('reels',movie,{page:reelsPage(),secondary,probe});
  assert.deepEqual(result.map(s=>[s.url,s.isAdaptive]),[['https://media.example.org/hls/high.m3u8',false]]);
});
test('a late episode menu still has time to resolve and check its playlist',async()=>{
  let now=0;
  const calls=[];
  const {result}=await run('reels',show,{clock:{now:()=>now},page:reelsPage('tv/42/2/9'),
    onVisit:opts=>{calls.push(opts);now+=calls.length===1 ? 8000 : 7600;},
    secondary:dashServer,probe:()=>hlsReply(dashMovie)});
  assert.equal(calls.length,2);
  assert.ok(calls[1].timeoutMs>=7600 && calls[1].timeoutMs<=8200);
  assert.ok(calls[1].extraDelayAfterLoadMs<=calls[1].timeoutMs);
  assert.equal(result[0].url,episodeMpd);
});

test('LatestMovies keeps working movie and episode choices when a later mirror stalls', {timeout:5000},async()=>{
  const document = currentFlux({streams:[juniper,blend,oregano],isTv:true});
  const probe = (_,url)=>{
    if (url===blend.url) return new Promise(()=>{});
    if (url.endsWith('/chunk.ts')) return segmentReply();
    return hlsReply(mediaPlaylist);
  };
  const {result}=await run('latestmovies',show,{document,probe});
  assert.deepEqual(result.map(s=>s.subServer),['Juniper','Oregano']);
});

test('LatestMovies seeks to the declared byte range and rejects the wrong response',async()=>{
  const file='https://api.latestmovies.net/stream/shared.mp4';
  const manifest=mediaPlaylist.replace('#EXTINF:5.0,\nchunk.ts',
    '#EXT-X-MAP:URI="shared.mp4",BYTERANGE="800"\n#EXTINF:5.0,\n#EXT-X-BYTERANGE:2500@800\nshared.mp4');
  const ranges=[];
  for (const failure of [null,'wrong-offset','truncated-file','ignores-range','status-416']) {
    ranges.length=0;
    const {result}=await fluxPlayback((opts,url)=>{
      if (url===fluxUrl) return hlsReply(manifest);
      assert.equal(url,file);
      const range=opts.headers.Range;
      ranges.push(range);
      if (range==='bytes=0-799') {
        const fields={'content-type':'video/mp4','content-range':'bytes 0-799/9000','content-length':'800'};
        return {status:206,ok:true,headers:{get:k=>fields[k]||null}};
      }
      let status=206, responseRange='bytes 800-1823/9000';
      if (failure==='wrong-offset') responseRange='bytes 0-1023/9000';
      if (failure==='truncated-file') responseRange='bytes 800-1823/2000';
      if (failure==='ignores-range') status=200;
      if (failure==='status-416') status=416;
      const fields={'content-type':'video/mp4','content-range':responseRange,'content-length':'1024'};
      return {status,ok:status!==416,headers:{get:k=>fields[k]||null}};
    });
    assert.deepEqual(ranges,['bytes=0-799','bytes=800-1823']);
    assert.equal(result.length,failure ? 0 : 1);
    if (!failure) assert.equal(result[0].headers.Range,undefined);
  }
});

test('LatestMovies, 7Reels and BingeFlix return a playable single-file fragmented MP4 playlist',async t=>{
  if (spawnSync('ffmpeg',['-version']).error?.code==='ENOENT') return t.skip('ffmpeg unavailable');
  const cwd=mkdtempSync(join(tmpdir(),'latestmovies-hls-'));
  t.after(()=>rmSync(cwd,{force:true,recursive:true}));
  const ffmpeg=(...args)=>execFileSync('ffmpeg',['-v','error','-xerror',...args],{cwd,timeout:15000});
  if (!ffmpeg('-encoders').toString().includes('libx264 ')) return t.skip('libx264 unavailable');
  ffmpeg('-f','lavfi','-i','testsrc2=size=160x90:rate=12','-frames:v','24','-an',
    '-c:v','libx264','-threads','1','-g','12','-f','hls','-hls_time','1','-hls_list_size','0',
    '-hls_flags','single_file','-hls_segment_type','fmp4','movie.m3u8');
  const manifest=readFileSync(join(cwd,'movie.m3u8'),'utf8');
  const media=readFileSync(join(cwd,'movie.m4s'));
  const offset=Number(/#EXT-X-BYTERANGE:\d+@(\d+)/.exec(manifest)[1]);
  const response=(opts,url)=>{
    if (url===blend.url || url===master) return hlsReply(manifest);
    const [,from,to]=/^bytes=(\d+)-(\d+)$/.exec(opts.headers.Range).map(Number);
    const bytes=media.subarray(from,to+1);
    const values={'content-type':'application/octet-stream',
      'content-range':'bytes '+from+'-'+to+'/'+media.length,'content-length':String(bytes.length)};
    return {ok:true,status:206,headers:{get:k=>values[k]||null},
      arrayBuffer:async()=>Uint8Array.from(bytes).buffer};
  };
  for (const args of [movie,show]) {
    const part=args===movie ? 'movie/42' : 'tv/42/2/9';
    for (const [id,url,options] of [
      ['latestmovies',blend.url,{document:currentFlux({streams:[blend],isTv:args===show})}],
      ['reels',master,{page:reelsPage(part),secondary}],
      ['bingeflix',master,{page:bingePage(part),secondary}]
    ]) {
      const {requests,result}=await run(id,args,{...options,probe:response});
      assert.equal(result.length,1,id);
      assert.equal(result[0].url,url);
      assert.equal(result[0].format,'m3u8');
      assert.equal(result[0].headers.Range,undefined);
      const file=new URL('movie.m4s',url).href;
      assert.deepEqual(requests.slice(1).map(([u,o])=>[u,o.headers.Range]),
        [[file,'bytes=0-'+(offset-1)],[file,'bytes='+offset+'-'+(offset+1023)]]);
    }
  }
  const decoded=ffmpeg('-i','movie.m3u8','-map','0:v:0','-an','-f','framemd5','-').toString().split('\n');
  assert.equal(decoded.filter(x=>x.startsWith('0,')).length,24);
});

test('LatestMovies uses the same client for direct discovery, variant checks and playback',async()=>{
  for (const args of [movie,show]) {
    let client;
    const document=(url,options)=>{
      client=options.headers?.['User-Agent'];
      return currentFlux({streams:[juniper],isTv:args===show})(url);
    };
    const {requests,result}=await run('latestmovies',args,{document,rawSegments:true,
      probe:(_,url)=>url===fluxUrl ? hlsReply(hlsMaster) : url===chunkUrl ? segmentReply() : hlsReply(mediaPlaylist)});
    assert.match(client,/^Yggdrasil\b/);
    assert.equal(requests.length,5);
    assert.equal(result.length,2);
    for (const [,opts] of requests) assert.equal(opts.headers['User-Agent'],client);
    for (const stream of result) assert.deepEqual(stream.headers,{'User-Agent':client,Referer:'https://latestmovies.net/'});
  }
});

test('Juniper stays on the working quality with in-band captions but keeps external tracks',async()=>{
  for (const [tag,pinned] of [
    ['TYPE=CLOSED-CAPTIONS,GROUP-ID="cc",NAME="English",INSTREAM-ID="CC1"',true],
    ['TYPE=SUBTITLES,GROUP-ID="sub",NAME="English",URI="subs.m3u8"',false],
    ['TYPE=AUDIO,GROUP-ID="audio",NAME="English",URI="sound.m3u8"',false]
  ]) {
    const manifest=hlsMaster.replace('#EXTM3U','#EXTM3U\n#EXT-X-MEDIA:'+tag)
      .replaceAll('BANDWIDTH=',(pinned?'CLOSED-CAPTIONS="cc",':'')+'BANDWIDTH=');
    const {result}=await fluxPlayback((_,url)=>url===fluxUrl ? hlsReply(manifest) :
      url.endsWith('high.m3u8') ? {status:410,ok:false} : url===chunkUrl ? segmentReply() : hlsReply(mediaPlaylist));
    assert.equal(result[0].url,pinned ? new URL('low.m3u8',fluxUrl).href : fluxUrl);
    assert.equal(result[0].isAdaptive,!pinned);
  }
});

test('Alternate fMP4 requires same-origin, unencrypted initialization and media fragments',async()=>{
  const manifest=stream.replace('#EXTINF','#EXT-X-MAP:URI="init.mp4"\n#EXTINF').replace('clip.ts','clip.m4s');
  for (const failure of [null,'key','external','wrong init','wrong media','denied','missing','shared']) {
    let text=manifest;
    if (failure==='key') text=text.replace('#EXTINF','#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF');
    if (failure==='external') text=text.replace('init.mp4','https://cdn.example.org/init.mp4');
    if (failure==='shared') text=text.replace('clip.m4s','init.mp4');
    const probe=(_,url)=>{
      if (url===master) return hlsReply(text);
      const init=url.endsWith('init.mp4');
      if (failure==='denied') return {status:403,ok:false};
      if (failure==='missing' && !init) return {status:404,ok:false};
      const box=init ? (failure==='wrong init' ? 'moof':'ftyp') : (failure==='wrong media' ? 'ftyp':'moof');
      const bytes=Buffer.from('\0\0\0\x10'+box+'12345678','binary');
      return {status:200,ok:true,headers:{get:k=>k==='content-type'?'application/octet-stream':null},
        arrayBuffer:async()=>Uint8Array.from(bytes).buffer};
    };
    const {result,requests}=await run('reels',movie,{page:reelsPage(),secondary,probe});
    assert.equal(result.length,failure ? 0 : 1,failure);
    if (failure==='external' || failure==='key') assert.equal(requests.length,1);
    if (failure==='denied') assert.equal(requests.length,2);
  }
});

const mace={...blend,label:'Mace',quality:'1080p',url:blend.url.replace(/B+$/,'M'.repeat(282))};
const fennel={...blend,label:'Fennel',quality:'FHD',url:blend.url.replace(/B+$/,'F'.repeat(266))};
const fluxMenu=[juniper,mace,blend,fennel,oregano];

test('LatestMovies validates all five named choices, preserving the provider order and distinct URLs',async()=>{
  for (const args of [movie,show]) {
    const document=currentFlux({streams:fluxMenu,isTv:args===show});
    const probe=(_,url)=>url.endsWith('/chunk.ts') ? segmentReply() : hlsReply(mediaPlaylist);
    const {result,requests}=await run('latestmovies',args,{document,probe,noBrowser:true});
    assert.deepEqual(result.map(x=>[x.subServer,x.url]),fluxMenu.map(x=>[x.label,x.url]));
    assert.ok(result.every(x=>x.streamType==='hls' && !x.headers.Range));
    assert.equal(requests.length,10);
  }
});

test('LatestMovies keeps late results instead of dropping a slow working mirror', {timeout:5500},async()=>{
  const document=currentFlux({streams:fluxMenu,isTv:false});
  let release;
  const slow=new Promise(resolve=>{release=resolve;});
  const probe=(_,url)=>{
    if (url===mace.url) return slow;
    if (url===blend.url) release(hlsReply(mediaPlaylist));
    if (url===fennel.url) return hlsReply('<html>server unavailable</html>');
    return url.endsWith('/chunk.ts') ? segmentReply() : hlsReply(mediaPlaylist);
  };
  const {result}=await run('latestmovies',movie,{document,probe});
  assert.deepEqual(result.map(x=>x.subServer),['Juniper','Mace','Blend 1','Oregano']);
});

test('Mace and Fennel must return verified media and may not change host',async()=>{
  for (const entry of [mace,fennel]) {
    const document=currentFlux({streams:[entry],isTv:false});
    for (const failure of ['empty','external','wrong-file','denied']) {
      const probe=(_,url)=>{
        if (url!==entry.url) return segmentReply(404);
        if (failure==='denied') return {ok:false,status:403};
        if (failure==='empty') return hlsReply('#EXTM3U');
        return hlsReply(failure==='external' ? mediaPlaylist.replace('chunk.ts','https://media.example.org/clip.ts') : mediaPlaylist);
      };
      const {requests,result}=await run('latestmovies',movie,{document,probe});
      assert.deepEqual(result,[]);
      assert.ok(requests.every(([url])=>url.startsWith('https://api.latestmovies.net/')));
    }
  }
});

test('7Reels and BingeFlix wait for a delayed movie menu and still exit on the matching player',async()=>{
  for (const [id,page,frame] of [['reels',reelsPage(),'https://vidy.st/movie/42'],
    ['bingeflix',bingePage(),'https://vidsrc.sh/embed/movie/42']]) {
    const calls=[];
    const {result}=await run(id,movie,{page,secondary,probe:bingeProbe,onVisit:opts=>calls.push(opts)});
    assert.equal(calls.length,2);
    assert.equal(calls[0].stopOnFirstMediaMatch,true);
    assert.ok(new RegExp(calls[0].urlSniffRegex).test(frame));
    assert.ok(calls[0].extraDelayAfterLoadMs>=5000 && calls[0].extraDelayAfterLoadMs<=calls[0].timeoutMs);
    assert.equal(result[0].url,master);
  }
});
