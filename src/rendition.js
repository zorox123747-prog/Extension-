// Pin the verified rendition when an alternative fails or time is short. Offer
// a lower data rate, preferably AVC at up to 720p, if the host provides it.
async function chooseFixed(variants,headers,denied,checkStart,until) {
  const first = variants[0];
  const choices = variants.slice(1).filter(v => {
    if (!v.height || v.height > first.height) return false;
    if (first.bitrate && v.bitrate) return v.bitrate < first.bitrate;
    return v.height < first.height;
  });
  const priority = v => (v.avc ? 2 : 0) + (v.height <= 720 ? 1 : 0);
  choices.sort((a,b)=> priority(b)-priority(a) ||
    (a.height<=720 ? b.height-a.height : a.height-b.height) || a.bitrate-b.bitrate);
  const alt = choices[0];
  if (!alt) return first;
  // Leave enough time to publish the already verified result. The outer
  // discovery timer includes the master, child playlist and segment probe.
  const timeout = Math.min(1100,until-Date.now()-180);
  if (timeout<250) return null;
  async function verify() {
    const res = await fetchHlsPart(alt.url,{method:'GET',redirect:'manual',headers},denied,true);
    if (expired) return null;
    if (!res || !res.ok || res.status !== 200 || (res.url && res.url !== alt.url)) return null;
    const body = (await res.text()).trim();
    if (expired) return null;
    if (!fullMediaPlaylist(body)) return null;
    const status = await checkStart(alt.url,body,headers,denied,true);
    if (status === 'bad') return null;
    return status === 'ready' ? alt : first;
  }
  // This lookup is optional. Do not let it consume the main discovery deadline.
  let timer, expired = false;
  try {
    const ready = verify();
    if (typeof setTimeout !== 'function') return await ready;
    return await Promise.race([ready,new Promise(resolve=>{
      timer = setTimeout(()=>{ expired=true; resolve(null); },timeout);
    })]);
  } catch (_) { return null; }
  finally { if (timer !== undefined) clearTimeout(timer); }
}
