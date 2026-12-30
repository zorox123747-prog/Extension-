import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
const caption = {url:'https://cdn.example.org/en.vtt',lang:'en'};
const headers = {Cookie:'private', 'User-Agent':'test', Referer:'https://player.example.org/secret?id=4', Authorization:'private'};
const cards = '<div class="poster"><a href="https://apexmovies.net/red-kite/"><span class="poster-title">Red Kite</span><span class="poster-year">2024</span></a></div>';
const row = '<a href="/en/watch-movie/42abc"><span class="searchRowName">Red Kite</span><span class="searchRowYear">2024</span></a>';
const play = '<a href="/play/other">Trailer</a><a href="/play/example"><svg></svg> PLAY NOW </a>';

async function run(id,args=movie,options={}) {
  const requests=[], visits=[];
  const context = {
    setTimeout,clearTimeout,module:{exports:{}}, TMDB_API_KEY:options.cached ? "fixture" : "",
    Browser: {async resolve(params) {
      visits.push(params.url);
      if (options.onVisit) options.onVisit(params);
      if (params.urlSniffRegex) {
        const matcher=new RegExp(params.urlSniffRegex,'i');
        assert.ok(matcher.test(master));
        if (id==='waves') {
          assert.equal(params.stopOnFirstMediaMatch,false);
          assert.ok(!matcher.test('https://www.1waves.gd/assets/screenshare.webm'));
        }
      }
      if (params.url.includes('/details/')) return {html:options.play ?? play};
      if (params.url.includes('/en/search')) return {html:options.row ?? row};
      const jsResult = options.videos ? vm.runInNewContext(params.evaluateJsAfterLoad,{
        document:{querySelectorAll:()=>options.videos}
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
  vm.runInNewContext(readFileSync(file,'utf8'),context);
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
    assert.equal(requests.length,1);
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
    const reply={headers:{get:k=>k==='content-type'?'video/mp4':'35000000'},text:async()=>'<MPD><AdaptationSet/></MPD>'};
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
    const probe=async (init,url)=>url===master?{ok:true,status:200,text:async()=>stream}:{ok:false,status:404};
    const {result,requests}=await run(id,movie,{page,probe});
    assert.deepEqual(result.map(r=>r.url),[master],id);
    assert.equal(requests.length,3);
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
test('all providers can recover when the first three links are stale, at most six probes',async()=>{
  const urls=Array.from({length:8},(_,i)=>'https://cdn.example.org/stream'+i+'.m3u8');
  const page={sniffedMedia:[],sniffedUrls:urls};
  for (const {id} of scrapers) {
    const probe=(opts,url)=>url===urls[4]?{status:200,ok:true,text:async()=>stream}:{status:404,ok:false};
    const {result,requests}=await run(id,movie,{page,probe});
    assert.equal(requests.length,6,id);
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

test('Koddo waits for a result row instead of matching the search heading',async()=>{
  const observed=[];
  const {result}=await run('koddo',movie,{onVisit:p=>observed.push(p)});
  assert.equal(observed[0].waitForText,undefined);
  assert.equal(observed[0].waitForSelector,'a.searchRow[href^="/en/watch-movie/"][aria-label="Red Kite" i]');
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
    assert.deepEqual(requests.map(r=>r[0]),[master,'https://media.example.org/hls/index.m3u8']);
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
test('LatestMovies never probes a separate CDN, shared byte-range file, or playback keys',async()=>{
  for (const part of ['https://cdn.example.org/movie.ts','#EXT-X-BYTERANGE:888@1200\nmedia.mp4']) {
    const {result,requests}=await fluxPlayback((opts,url)=>hlsReply(mediaPlaylist.replace('chunk.ts',part)));
    assert.deepEqual(requests.map(r=>r[0]),[fluxUrl]);
    assert.deepEqual(result.map(r=>r.url),[fluxUrl]);
  }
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
    assert.deepEqual(result.map(r=>r.url),[fluxUrl,fluxUrl.replace('example_public_video','high')]);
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
