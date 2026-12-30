import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const {scrapers} = JSON.parse(readFileSync('manifest.json'));
const entry = scrapers.find(s => s.id === 'commons');
const code = readFileSync(entry.filename, 'utf8');
const base = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/';
const filename = 'Example film.webm';
const original = base + 'Example_film.webm';
const low = base + 'Example_film.480p.webm';
function setup({duration=3600,license='pd',file=filename,match=true,probe,missing=false}={}) {
  const requests = [];
  const context = {module:{exports:{}}, async fetch(url, init) {
    requests.push({url,init});
    const reply = data => ({ok:true,json:async()=>data});
    const host = new URL(url).hostname;
    if (host === 'query.wikidata.org') return reply({results:{bindings:missing ? [] : [{
      movie:{value:'http://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(file)},
      runtime:{value:'60'}
    }]}});
    if (host === 'commons.wikimedia.org') return reply({query:{pages:{1:{
      title:'File:'+(match ? file : 'Other.webm'),
      videoinfo:[{duration, url:original+'?utm_source=commons', height:720,
        extmetadata:{Copyrighted:{value:'False'},License:{value:license}},
        derivatives:[{src:low,height:480},{src:low,height:480},
          {src:'https://upload.wikimedia.org.example.org/file.webm',height:2160}]
      }]
    }}}});
    return {url,status:206,headers:{get:k=>({'content-range':'bytes 0-2047/99000000','content-type':'video/webm'})[k]},
      ...probe?.(url)};
  }};
  vm.runInNewContext(code,context);
  return {requests,run:context.module.exports.getStreams};
}

test('Commons is the single default, movie only',()=>{
  assert.deepEqual(scrapers.filter(s=>s.enabled),[entry]);
  assert.deepEqual(entry.supportedTypes,['movie']);
});
test('exact TMDB lookup, two seekable renditions, no range header on playback',async()=>{
  const {run,requests}=setup();
  const result = await run('tmdb:movie:961','movie',null,null,{title:'Example film'});
  assert.match(new URL(requests[0].url).searchParams.get('query'), /P4947 "961"/);
  assert.equal(new URL(requests[1].url).searchParams.get('titles'),'File:'+filename);
  assert.deepEqual(requests.slice(2).map(r=>r.url),[original,low]);
  assert.ok(requests.every(r=>r.init.redirect==='manual'));
  assert.ok(requests.slice(2).every(r=>r.init.headers.Range==='bytes=0-2047'));
  assert.deepEqual(Array.from(result,s=>s.quality),['720p','480p']);
  assert.ok(result.every(r=>r.server===entry.name && !r.headers.Range && r.size==='99000000'));
});
test('IMDb and failed HD leave the low-bandwidth source playable',async()=>{
  const {run,requests}=setup({probe:url=>url===original ? {status:503}:{}});
  const result = await run('imdb:tt0017925','movie');
  assert.match(new URL(requests[0].url).searchParams.get('query'), /P345 "tt0017925"/);
  assert.deepEqual(Array.from(result,s=>s.url),[low]);
});
test('no untrusted query, series lookup or fallback video',async()=>{
  const {run,requests}=setup();
  for (const args of [['1','tv',1,2],['961','movie',1,1],['1";','movie'],['tt1234','movie'],['tt0017925','movie',null,null,{imdbId:'tt0015324'}]]) {
    assert.equal((await run(...args)).length,0);
  }
  assert.equal(requests.length,0);
});
test('reject missing data, excerpts, ambiguous rights and mismatched metadata before probing',async()=>{
  for (const options of [{duration:145},{duration:5400},{license:'unknown'},{match:false},
    {file:'Example trailer.webm'},{missing:true}]) {
    const {run,requests}=setup(options);
    assert.equal((await run(961,'movie')).length,0);
    assert.ok(requests.length<=2);
  }
});
test('do not advertise a redirect, denial, HTML, missing byte ranges or network failure',async()=>{
  for (const probe of [()=>({status:200}),()=>({status:429}),()=>({url:'https://example.org/'}),
    ()=>({headers:{get:()=> 'text/html'}}),()=>{throw Error('offline')}]) {
    const {run,requests}=setup({probe});
    assert.equal((await run(961,'movie')).length,0);
    assert.equal(requests.length,4);
  }
});
