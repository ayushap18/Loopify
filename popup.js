/*
  popup.js
  - UI glue
  - Uses background message API to get valid token
  - Controls playback via the Spotify Web API
  - Stores saved loops in chrome.storage.local under 'loopify_loops'
*/

const $ = sel => document.querySelector(sel);
const logEl = $('#log');
const btnConnect = $('#btnConnect');
const btnSuggest = $('#btnSuggest');
const btnSetStart = $('#btnSetStart');
const btnSetEnd = $('#btnSetEnd');
const btnStartLoop = $('#btnStartLoop');
const btnStopLoop = $('#btnStopLoop');
const btnSaveLoop = $('#btnSaveLoop');
const btnCreatePlaylist = $('#btnCreatePlaylist');
const btnRefreshTrack = $('#btnRefreshTrack');
const btnOpenLibrary = $('#btnOpenLibrary');
const btnClearLibrary = $('#btnClearLibrary');
const btnPlayMashup = document.getElementById('btnPlayMashup');
const loopListEl = $('#loopList');

let token = null;
let zoomed = false;
let viewStart = 0, viewEnd = 0;
const palette = {sage:'#a4bfab',amber:'#e4a666',blue:'#8cb3da'};
let lastDevice;
let currentTrack = null;
let suggestedStart = null, suggestedEnd = null;
let loopIntervalHandle = null;
let isLooping = false;
let savedLoops = [];

let mashupPlaying = false;
let sequence = null;
let editingCut = null;

function log(s){ logEl.textContent = `[${new Date().toLocaleTimeString()}] ${s}\n` + logEl.textContent; }

const sharedTransport = location.protocol === 'chrome-extension:';
let ownership;
function sharedDeadline() {
  return sharedTransport ? Number(localStorage.getItem('spotifyRetryAfter')) || 0 : 0;
}
async function spotifyFetch(url, options, epoch = transportEpoch) {
  const put = options?.method === 'PUT' && url.startsWith('https://api.spotify.com/v1/me/player/');
  if (!put) return requestSpotify(url, options);
  if (epoch !== transportEpoch) throw new Error('Playback command was superseded.');
  if (!sharedTransport) return requestSpotify(url, options);
  const owner = ownership;
  return navigator.locks.request('loopify-player-command', async () => {
    if (epoch !== transportEpoch || !owner || owner !== localStorage.getItem('transportOwner')) throw new Error('Playback moved to another deck.');
    const requestUrl = new URL(url);
    if (lastDevice) requestUrl.searchParams.set('device_id', lastDevice);
    return requestSpotify(requestUrl.href, options);
  });
}
async function requestSpotify(url, options) {
  retryAfter = Math.max(retryAfter, sharedDeadline());
  if (Date.now() < retryAfter) throw new Error('Spotify is rate-limiting requests. Try again shortly.');
  const result = await fetch(url,options);
  if (result.status === 429) retryAfter = Date.now() + 1000*(Number(result.headers.get('Retry-After')) || 5);
  if (sharedTransport && result.status === 429) localStorage.setItem('spotifyRetryAfter', String(retryAfter));
  const advice = {401:'Reconnect Spotify to renew this session.',403:'This device or account restricts this action.',404:'Open Spotify and select an active playback device.',429:'Spotify is busy. Requests will resume after its retry interval.'};
  if (advice[result.status]) log(advice[result.status]);
  return result;
}
window.addEventListener('unhandledrejection',event => log(event.reason?.message || 'Request interrupted'));
async function getToken() {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({type:'GET_TOKEN'}, (resp) => {
      if (!resp?.ok) {
        if (resp?.error && resp.error !== 'No tokens') {
          $('#accountStatus').textContent = 'Reconnect Spotify';
          log('Spotify session unavailable. Select Reconnect to sign in again.');
        }
        resolve(null);
      } else resolve(resp.tokens.access_token);
    });
  });
}

async function startAuth() {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({type:'START_AUTH'}, (resp) => {
      resolve(resp);
    });
  });
}

async function init() {
  token = await getToken();
  if (token) {
    $('#accountStatus').textContent = 'Connected';
    $('#playerArea').disabled = false;
    btnRefreshTrack.disabled = false;
    btnConnect.textContent = 'Reconnect';
    await refreshCurrentTrack();
    loadLibrary();
  } else {
    $('#accountStatus').textContent = 'Not connected';
  }
}

btnConnect.addEventListener('click', async () => {
  btnConnect.disabled = true;
  const resp = await startAuth();
  btnConnect.disabled = false;
  if (resp?.ok) {
    token = resp.tokens.access_token;
    $('#accountStatus').textContent = 'Connected';
    $('#playerArea').disabled = false;
    btnRefreshTrack.disabled = false;
    btnConnect.textContent = 'Reconnect';
    await refreshCurrentTrack();
    loadLibrary();
  } else {
    log('Auth failed: ' + (resp?.error || 'Reload the extension and retry'));
    if (/authorization page could not be loaded/i.test(resp?.error || '')) {
      log('Check that Spotify Accounts opens in this Chrome profile and that the app has the correct redirect URI.');
    }
  }
});

btnRefreshTrack.addEventListener('click', refreshCurrentTrack);

async function refreshCurrentTrack() {
  if (syncing || Date.now() < retryAfter) return;
  syncing = true;
  try { await readCurrentTrack(); }
  catch { setClock(positionMs(), false); log('Playback sync interrupted'); }
  finally { syncing = false; }
}
async function readCurrentTrack() {
  token = await getToken();
  if (!token) return log('No token');
  const epoch = transportEpoch;
  const r = await spotifyFetch('https://api.spotify.com/v1/me/player', { headers: { Authorization: 'Bearer '+token }});
  if (epoch !== transportEpoch) return;
  if (!r.ok) {
    if (r.status === 429) retryAfter = Date.now() + (Number(r.headers.get('Retry-After')) || 5) * 1000;
    setClock(positionMs(), false);
    if (![401,403,404,429].includes(r.status)) log('Playback sync unavailable (' + r.status + ')');
    return;
  }
  const data = r.ok && r.status !== 204 ? await r.json() : null;
  if (epoch !== transportEpoch) return;
  const track = data?.item;
  if (sequence && sequenceTrackId && track?.id !== sequenceTrackId && currentTrack?.id !== track?.id) sequence.abort('device');
  if (loopStarting && currentTrack?.id !== track?.id) transportEpoch++;
  if (lastDevice && data?.device?.id !== lastDevice || isLooping && data?.is_playing === false) {
    if (isLooping) btnStopLoop.click();
    sequence?.abort('device');
  }
  if (data?.device?.is_restricted) $('#transportStatus').textContent = 'Restricted device · select another in Spotify';
  else if (!data?.device && !data?.item) $('#transportStatus').textContent = 'Select an active Spotify device';
  else if (!isLooping) $('#transportStatus').textContent = 'Deck idle';
  lastDevice = data?.device?.id;
  if (currentTrack?.id !== track?.id) {
    if (isLooping) btnStopLoop.click();
    $('#cutName').value = $('#cutNote').value = '';
    zoomed = false;
    editingCut = null;
    suggestedStart = suggestedEnd = null;
  }
  const trackChanged = currentTrack?.id !== track?.id;
  currentTrack = track;
  if (trackChanged) renderTrackCuts();
  setClock(data?.progress_ms || 0, !!data?.is_playing);
  $('#trackInfo').textContent = track?.name || (r.ok ? 'No track playing' : 'Track unavailable');
  $('#artist').textContent = track?.artists?.map(a => a.name).join(', ') || 'Play a track in Spotify';
  const cover = $('#cover');
  const art = track?.album?.images?.find(image => image.width >= 64)?.url;
  cover.hidden = !art;
  cover.onerror = () => { cover.hidden = true; };
  if (art) cover.src = art;
  else cover.removeAttribute('src');
  const seconds = Math.floor((track?.duration_ms || 0) / 1000);
  $('#trackLength').textContent = seconds ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : '–:––';
  updateStartEndUI();

}

btnSuggest.addEventListener('click', async () => {
  if (!currentTrack) await refreshCurrentTrack();
  if (!currentTrack) return log('No track to suggest for');
  const track = currentTrack;
  const access = await getToken();
  if (!access || currentTrack?.id !== track.id) return;
  const r = await spotifyFetch(`https://api.spotify.com/v1/audio-analysis/${track.id}`, { headers: { Authorization: 'Bearer '+access }});
  if (currentTrack?.id !== track.id) return;
  if (!r.ok) { $('#precision').open = true; return log('Analysis unavailable. Choose a quick cut from the playhead.'); }
  const analysis = await r.json();
  if (currentTrack?.id !== track.id) return;
  if (!analysis.sections || !analysis.sections.length) return log('No sections found in analysis');
  // pick the longest section and propose a 4-bar window or whole section if short
  const longest = analysis.sections.reduce((a,b)=> a.duration > b.duration ? a : b);
  let start = Math.max(0, longest.start);
  // if the section has bars info, align to bars for musicality
  if (analysis.bars && analysis.bars.length) {
    const bars = analysis.bars.filter(b => b.start >= longest.start && b.start < longest.start + longest.duration);
    if (bars.length >= 4) {
      start = bars[0].start;
      const end = bars[Math.min(3, bars.length-1)].start + bars[Math.min(3,bars.length-1)].duration;
      suggestedStart = start;
      suggestedEnd = end;
    } else {
      suggestedStart = start;
      suggestedEnd = Math.min(currentTrack.duration_ms/1000, longest.start + Math.min(8, Math.floor(longest.duration)));
    }
  } else {
    suggestedStart = start;
    suggestedEnd = Math.min(currentTrack.duration_ms/1000, longest.start + Math.min(8, Math.floor(longest.duration)));
  }
  updateStartEndUI();
  log(`Suggested loop ${suggestedStart.toFixed(2)}s -> ${suggestedEnd.toFixed(2)}s`);
});

let transportEpoch = 0;
let loopStarting = false;
let lastLoop = null;
let sequenceTrackId = null;
const transportBus = typeof BroadcastChannel === 'function' ? new BroadcastChannel('loopify-transport') : null;
function claimTransport() {
  ownership = cryptoRandomId();
  if (sharedTransport) localStorage.setItem('transportOwner',ownership);
  transportBus?.postMessage(ownership);
  return ++transportEpoch;
}
if (transportBus) transportBus.onmessage = () => {
  if (sharedTransport && localStorage.getItem('transportOwner') === ownership) return;
  transportEpoch++;
  if (isLooping) btnStopLoop.click();
  sequence?.abort('handoff');
};
let transportBusy = false;
$('#playPause').addEventListener('click', async () => {
  if (sequence) { sequence.abort(); return; }
  const play = !advancing && !isLooping;
  const epoch = claimTransport();
  transportBusy = true;
  $('#playPause').disabled = true;
  try {
    if (!play && isLooping) btnStopLoop.click();
    const access = await getToken();
    if (!access || epoch !== transportEpoch) return;
    const response = await spotifyFetch('https://api.spotify.com/v1/me/player/' + (play ? 'play' : 'pause'), {
      method:'PUT',headers:{Authorization:'Bearer '+access}
    }, epoch);
    if (epoch !== transportEpoch) return;
    if (!response.ok) throw new Error('Select an active Spotify device and retry (' + response.status + ').');
    setClock(positionMs(), play);
  } catch (error) { log(error.message); }
  finally { transportBusy = false; $('#playPause').disabled = !token; }
});

let anchorMs = 0;
let anchorTime = 0;
let advancing = false;
let syncing = false;
let retryAfter = 0;
function setClock(ms, playing) {
  anchorMs = ms;
  anchorTime = performance.now();
  advancing = playing;
  $('#playPause').textContent = playing ? 'Ⅱ  Pause' : '▶  Play';
  $('#playPause').disabled = !token || transportBusy;
  drawClock();
}
function positionMs() {
  return Math.min(currentTrack?.duration_ms || 0, anchorMs + (advancing ? performance.now() - anchorTime : 0));
}
function drawClock() {
  const ms = positionMs();
  const tenths = Math.round(ms / 100);
  $('#elapsed').textContent = Math.floor(tenths / 600) + ':' + ((tenths % 600) / 10).toFixed(1).padStart(4,'0');
  $('#playhead').hidden = !currentTrack || ms/1000 < viewStart || ms/1000 > viewEnd;
  $('#playhead').style.left = 100*(ms/1000-viewStart)/(viewEnd-viewStart || 1)+'%';
}
setInterval(drawClock, 100);
setInterval(() => {
  if ((!document.hidden || isLooping || sequence) && !$('#playerArea').disabled) refreshCurrentTrack();
}, 4000);

function setBoundary(start, seconds) {
  if (!currentTrack || isLooping) return;
  const end = currentTrack.duration_ms / 1000;
  const value = Math.max(0, Math.min(end, seconds));
  if (start) suggestedStart = value;
  else suggestedEnd = value;
  updateStartEndUI();
}
btnSetStart.addEventListener('click', () => setBoundary(true, positionMs() / 1000));
btnSetEnd.addEventListener('click', () => setBoundary(false, positionMs() / 1000));

const ruler = $('.ruler');
let drag = null;
function pointerPosition(event) {
  const rect = ruler.getBoundingClientRect();
  return viewStart + Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * (viewEnd-viewStart);
}
ruler.addEventListener('pointerdown', event => {
  if (!currentTrack || isLooping || event.button !== 0) return;
  const at = pointerPosition(event);
  const handle = event.target.closest('[role="slider"]');
  drag = {id:event.pointerId, track:currentTrack.id, at, handle:handle?.id};
  ruler.setPointerCapture(event.pointerId);
  if (handle) handle.focus();
  else {
    suggestedStart = at;
    suggestedEnd = null;
    updateStartEndUI();
  }
});
ruler.addEventListener('pointermove', event => {
  if (!drag || drag.id !== event.pointerId || !currentTrack || drag.track !== currentTrack.id || isLooping) return;
  const at = pointerPosition(event);
  if (drag.handle) setBoundary(drag.handle === 'cueIn', at);
  else {
    suggestedStart = Math.min(drag.at, at);
    suggestedEnd = Math.max(drag.at, at);
    updateStartEndUI();
  }
});
ruler.addEventListener('lostpointercapture', () => { drag = null; });
for (const marker of ruler.querySelectorAll('[role="slider"]')) {
  marker.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const start = marker.id === 'cueIn';
    const step = event.shiftKey ? 1 : 0.1;
    setBoundary(start,(start ? suggestedStart : suggestedEnd) + (event.key === 'ArrowLeft' ? -step : step));
  });
}

function updateStartEndUI() {
  const duration = (currentTrack?.duration_ms || 0) / 1000;
  const length = suggestedEnd - suggestedStart;
  $('#reloop').disabled = !currentTrack || currentTrack.id !== lastLoop?.trackId || isLooping || mashupPlaying;
  const valid = suggestedStart != null && suggestedEnd != null && length > 0;
  btnSetStart.disabled = btnSetEnd.disabled = !duration || isLooping;
  const format = value => value == null ? '—' : value.toFixed(2) + 's';
  $('#startVal').textContent = format(suggestedStart);
  $('#endVal').textContent = format(suggestedEnd);
  $('#durVal').textContent = valid ? format(length) : '—';
  if (!zoomed || !valid) { zoomed=false; viewStart=0; viewEnd=duration; }
  const span = viewEnd-viewStart || 1;
  $('#zoom').setAttribute('aria-pressed',String(zoomed));
  $('#zoom').textContent = zoomed ? 'Whole track' : 'Zoom to cut';
  const percent = value => Math.min(100,Math.max(0,(value-viewStart)*100/span));
  for (const [id, value] of [['#cueIn', suggestedStart], ['#cueOut', suggestedEnd]]) {
    $(id).setAttribute('aria-valuemax', duration);
    $(id).setAttribute('aria-valuenow', value ?? 0);
    $(id).hidden = !duration || value == null;
    $(id).style.left = percent(value) + '%';
  }
  $('#range').style.left = percent(suggestedStart) + '%';
  $('#range').style.width = valid ? (percent(suggestedEnd)-percent(suggestedStart)) + '%' : '0';
  btnStartLoop.disabled = !valid || isLooping || mashupPlaying;
  btnSaveLoop.disabled = !valid;
  for (const [id, value] of [['#inSec',suggestedStart],['#outSec',suggestedEnd]]) {
    if (document.activeElement !== $(id)) $(id).value = value == null ? '' : value.toFixed(2);
  }
}

btnStartLoop.addEventListener('click', async () => {
  if (!currentTrack || suggestedStart == null || suggestedEnd == null) return log('Missing data to start loop');
  if (isLooping || loopStarting || mashupPlaying) return;
  const track = currentTrack;
  const start = suggestedStart;
  const end = suggestedEnd;
  const startMs = Math.round(start * 1000);
  const segMs = Math.max(100, Math.round((end - start) * 1000));
  const epoch = claimTransport();
  loopStarting = true;
  try {
    const access = await getToken();
    if (!access || epoch !== transportEpoch || currentTrack?.id !== track.id) return;
    const playback = await spotifyFetch('https://api.spotify.com/v1/me/player/play', {
      method:'PUT', headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},
      body:JSON.stringify({uris:[track.uri], position_ms:startMs})
    }, epoch);
    if (epoch !== transportEpoch) return;
    if (!playback.ok) return log('Playback could not start. Check your active Spotify device.');

    suggestedStart = start;
    suggestedEnd = end;
    setClock(startMs, true);
    lastLoop = {trackId:track.id,start,end};
    isLooping = true;
    updateStartEndUI();
    document.body.classList.add('loop-active');
    $('#transportStatus').textContent = 'Loop active';
    btnSetStart.disabled = btnSetEnd.disabled = btnSuggest.disabled = true;
    btnStopLoop.disabled = false;
    btnStartLoop.disabled = true;

    const cycle = async () => {
      if (!isLooping || epoch !== transportEpoch) return;
      const run = loopIntervalHandle;
      try {
        const latestAccess = await getToken();
        if (run !== loopIntervalHandle || epoch !== transportEpoch) return;
        if (!latestAccess) throw new Error('Reconnect Spotify to continue.');
        const response = await spotifyFetch(`https://api.spotify.com/v1/me/player/seek?position_ms=${startMs}`, {
          method:'PUT', headers:{Authorization:'Bearer '+latestAccess}
        }, epoch);
        if (run !== loopIntervalHandle || epoch !== transportEpoch) return;
        if (!response.ok) { btnStopLoop.click(); return log('Loop interrupted by Spotify'); }
        setClock(startMs,true);
        await refreshCurrentTrack();
      } catch (error) {
        if (run === loopIntervalHandle) btnStopLoop.click();
        return log('Loop stopped: '+error.message);
      }
      if (run === loopIntervalHandle && isLooping && epoch === transportEpoch) {
        loopIntervalHandle = setTimeout(cycle,Math.max(200,startMs+segMs-positionMs()));
      }
    };
    loopIntervalHandle = setTimeout(cycle,segMs);
    log('Loop started');
  } catch (error) { log(error.message); }
  finally { loopStarting = false; }
});

btnStopLoop.addEventListener('click', () => {
  if (loopIntervalHandle) clearTimeout(loopIntervalHandle);
  loopIntervalHandle = null;
  isLooping = false;
  document.body.classList.remove('loop-active');
  $('#transportStatus').textContent = 'Deck idle';
  btnSetStart.disabled = btnSetEnd.disabled = btnSuggest.disabled = false;
  btnStopLoop.disabled = true;
  btnStartLoop.disabled = false;
  updateStartEndUI();
  log('Loop stopped');
});

btnSaveLoop.addEventListener('click', async () => {
  if (!currentTrack || suggestedStart == null || suggestedEnd == null) return log('Missing loop to save');
  const rec = {
    id: cryptoRandomId(),
    trackId: currentTrack.id,
    uri: currentTrack.uri,
    name: currentTrack.name,
    artists: currentTrack.artists.map(a=>a.name),
    color: $('#cutColor').value, label: $('#cutName').value.trim(), note: $('#cutNote').value.trim(),
    start: suggestedStart,
    end: suggestedEnd,
    createdAt: Date.now()
  };
  const selectedId = editingCut;
  const fields = {start:rec.start, end:rec.end,label:rec.label,note:rec.note,color:rec.color};
  let updated = false;
  await updateLibrary(cuts => {
    const matches = cut => cut.id === selectedId && cut.trackId === rec.trackId;
    updated = cuts.some(matches);
    return updated ? cuts.map(cut => matches(cut) ? {...cut,...fields} : cut) : [...cuts,rec];
  });
  editingCut = null;
  $('#cutName').value = $('#cutNote').value = '';
  renderTrackCuts();
  if (!isLooping) {
    suggestedStart = suggestedEnd = null;
    updateStartEndUI();
  }
  log(updated ? 'Cut updated' : 'Cut saved');
});

btnOpenLibrary.addEventListener('click', () => {
  const library = $('#libraryArea');
  library.hidden = !library.hidden;
  btnOpenLibrary.setAttribute('aria-expanded', String(!library.hidden));
  if (!library.hidden) renderLibrary();
});

btnCreatePlaylist.addEventListener('click', async () => {
  token = await getToken();
  if (!token) return log('No token');
  const data = await chrome.storage.local.get(['loopify_loops']);
  const loops = data.loopify_loops || [];
  if (!loops.length) return log('No saved loops');
  btnCreatePlaylist.disabled = true;
  let count = 0;
  let playlist;
  try {
    const headers = {Authorization:'Bearer '+token,'Content-Type':'application/json'};
    const response = await spotifyFetch('https://api.spotify.com/v1/me/playlists', {
      method:'POST',headers,body:JSON.stringify({name:'Loopify Playlist',public:false})
    });
    if (!response.ok) throw new Error('Playlist creation failed ('+response.status+')');
    playlist = (await response.json()).id;
    while (count < loops.length) {
      const batch = loops.slice(count,count+100).map(cut => cut.uri);
      const append = await spotifyFetch('https://api.spotify.com/v1/playlists/'+playlist+'/items', {
        method:'POST',headers,body:JSON.stringify({uris:batch})
      });
      if (!append.ok) throw new Error('Spotify returned '+append.status);
      count += batch.length;
    }
    log('Exported '+count+' track references. Cut timings are in Export cuts.');
  } catch (error) { log((playlist ? 'Playlist created, '+count+' tracks added. ' : '')+error.message); }
  finally { btnCreatePlaylist.disabled = false; }
});

btnClearLibrary.addEventListener('click', async () => {
  let removed;
  await updateLibrary(cuts => {
    removed = cuts;
    return [];
  });
  rememberDeleted(removed);
  log('Cleared saved loops');
});

let libraryQueue = Promise.resolve();
function updateLibrary(change) {
  const write = async () => {
    const data = await chrome.storage.local.get(['loopify_loops']);
    const next = change(data.loopify_loops || []);
    await chrome.storage.local.set({loopify_loops:next});
    savedLoops = next;
    renderLibrary();
  };
  if (sharedTransport) return navigator.locks.request('loopify-cut-library', write);
  const result = libraryQueue.then(write);
  libraryQueue = result.catch(() => {});
  return result;
}

async function loadLibrary() {
  const data = await chrome.storage.local.get(['loopify_loops']);
  savedLoops = data.loopify_loops || [];
  renderLibrary();
}

function cutsForTrack() {
  return currentTrack ? savedLoops.filter(cut => cut.trackId === currentTrack.id) : [];
}

function renderTrackCuts() {
  const cuts = cutsForTrack();
  if (!cuts.some(cut => cut.id === editingCut)) editingCut = null;
  $('#trackCuts').hidden = cuts.length === 0 && !sequence;
  $('#newCut').hidden = $('#earlier').hidden = $('#later').hidden = !editingCut;
  btnSaveLoop.textContent = editingCut ? 'Update cut' : 'Save cut';
  const focusedCut = document.activeElement?.dataset.cutId;
  const focusedList = document.activeElement?.parentElement?.id;
  $('#cutList').replaceChildren();
  $('#savedMarkers').replaceChildren();
  cuts.forEach((cut, index) => {
    const button = document.createElement('button');
    button.textContent = (cut.label || 'Cut ' + (index + 1)) + ' · ' + cut.start.toFixed(2) + '–' + cut.end.toFixed(2) + 's';
    button.dataset.cutId = cut.id;
    button.setAttribute('aria-pressed', String(cut.id === editingCut));
    button.addEventListener('click', () => {
      if (isLooping) btnStopLoop.click();
      editingCut = cut.id;
      $('#cutColor').value = Object.hasOwn(palette,cut.color) ? cut.color : 'sage';
      $('#cutName').value = cut.label || '';
      $('#cutNote').value = cut.note || '';
      suggestedStart = cut.start;
      suggestedEnd = cut.end;
      updateStartEndUI();
      renderTrackCuts();
    });
    button.style.borderLeft = '4px solid '+(palette[cut.color] || palette.sage);
    $('#cutList').appendChild(button);
    if (focusedList === 'cutList' && focusedCut === cut.id) button.focus({preventScroll:true});
    if (currentTrack?.duration_ms && !zoomed) {
      const marker = document.createElement('button');
      marker.style.background = palette[cut.color] || palette.sage;
      marker.title = button.textContent;
      marker.setAttribute('aria-label',button.textContent);
      marker.style.left = (cut.start*100000/currentTrack.duration_ms)+'%';
      marker.style.width = ((cut.end-cut.start)*100000/currentTrack.duration_ms)+'%';
      marker.onpointerdown = e => e.stopPropagation();
      marker.onclick = () => button.click();
      marker.dataset.cutId = cut.id;
      $('#savedMarkers').appendChild(marker);
      if (focusedList === 'savedMarkers' && focusedCut === cut.id) marker.focus({preventScroll:true});
    }
  });
}
$('#newCut').addEventListener('click', () => {
  if (isLooping) btnStopLoop.click();
  $('#cutName').value = $('#cutNote').value = '';
  editingCut = suggestedStart = suggestedEnd = null;
  updateStartEndUI();
  renderTrackCuts();
});

function renderLibrary() {
  renderTrackCuts();
  loopListEl.innerHTML = '';
  $('#emptyLibrary').hidden = savedLoops.length > 0;
  btnClearLibrary.disabled = savedLoops.length === 0;
  btnPlayMashup.disabled = savedLoops.length === 0 && !mashupPlaying;
  const query = $('#searchCuts').value.toLowerCase();
  savedLoops.filter(l => [l.name,...l.artists,l.label,l.note].join(' ').toLowerCase().includes(query)).forEach(l => {
    const li = document.createElement('li');
    li.textContent = `${l.label ? l.label + ' · ' : ''}${l.name} — ${l.artists.join(', ')} [${l.start.toFixed(2)}s -> ${l.end.toFixed(2)}s]`;
    const btnDel = document.createElement('button');
    btnDel.textContent = 'Delete';
    btnDel.addEventListener('click', async () => {
      let removed;
      await updateLibrary(cuts => {
        removed = cuts.filter(cut => cut.id === l.id);
        return cuts.filter(cut => cut.id !== l.id);
      });
      rememberDeleted(removed);
      log('Deleted loop');
    });
    li.appendChild(btnDel);
    loopListEl.appendChild(li);
  });
}

// --- Mashup Player ---
btnPlayMashup.addEventListener('click', () => runSequence(savedLoops, btnPlayMashup));
$('#playCuts').addEventListener('click', () => runSequence(cutsForTrack(), $('#playCuts')));

async function runSequence(cuts, button) {
  if (sequence) {
    sequence.abort();
    return;
  }
  if (!cuts.length) return;
  if (isLooping) btnStopLoop.click();
  const epoch = claimTransport();
  const controller = new AbortController();
  sequence = controller;
  mashupPlaying = true;
  const label = button.textContent;
  const queue = cuts.map(cut => ({...cut}));
  const other = button === btnPlayMashup ? $('#playCuts') : btnPlayMashup;
  button.textContent = 'Stop sequence';
  other.disabled = true;
  updateStartEndUI();
  let started = false;
  try {
    for (const [index, cut] of queue.entries()) {
      if (controller.signal.aborted || epoch !== transportEpoch) break;
      const access = await getToken();
      if (!access) throw new Error('Connect Spotify to play cuts');
      if (controller.signal.aborted || epoch !== transportEpoch) break;
      sequenceTrackId = cut.trackId;
      const response = await spotifyFetch('https://api.spotify.com/v1/me/player/play', {
        method:'PUT', headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},
        body:JSON.stringify({uris:[cut.uri],position_ms:Math.round(cut.start*1000)})
      }, epoch);
      if (!response.ok) throw new Error('Spotify could not play cut ' + (index + 1));
      started = true;
      log('Playing cut ' + (index + 1) + ' of ' + queue.length);
      await waitForCut((cut.end-cut.start)*1000, controller.signal);
    }
  } catch (error) {
    log(error.message);
  } finally {
    try {
      if (started && epoch === transportEpoch && !['device','handoff'].includes(controller.signal.reason)) {
        const access = await getToken();
        if (access && epoch === transportEpoch) {
          const response = await spotifyFetch('https://api.spotify.com/v1/me/player/pause', {
            method:'PUT',headers:{Authorization:'Bearer '+access}
          }, epoch);
          if (!response.ok) log('Spotify could not pause at the end of the cut');
          else setClock(positionMs(), false);
        }
      }
    } catch { log('Could not reach Spotify to pause'); }
    sequenceTrackId = null;
    sequence = null;
    mashupPlaying = false;
    button.textContent = label;
    other.disabled = false;
    updateStartEndUI();
    renderLibrary();
  }
}

function waitForCut(ms, signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, {once:true});
  });
}

function cryptoRandomId() {
  const arr = new Uint8Array(8);
  crypto.getRandomValues(arr);
  return Array.from(arr).map(b => b.toString(16).padStart(2,'0')).join('');
}

let mixerActive = false;
function sendMixer(action, extra = {}) {
  return new Promise(resolve => chrome.runtime.sendMessage({type:'MIXER', action, ...extra}, result => {
    resolve(result || {error:chrome.runtime.lastError?.message || 'Reload Loopify in Chrome to enable stereo output.'});
  }));
}
function showMixer(state) {
  if (state.error) {
    $('#mixStatus').textContent = state.error === 'unknown message'
      ? 'Reload Loopify in chrome://extensions to activate the mixer.'
      : state.error;
    return;
  }
  mixerActive = !!state.active;
  $('#mixToggle').setAttribute('aria-pressed', String(mixerActive));
  $('#mixToggle').textContent = mixerActive ? 'Bypass mixer' : 'Enable mixer';
  $('#mixStatus').textContent = mixerActive ? 'Routing Spotify tab audio' : '';
  for (const side of ['left','right']) {
    const input = $('#'+side);
    input.disabled = !mixerActive;
    input.value = state[side] ?? 100;
    $('#'+side+'Value').textContent = input.value + '%';
  }
}
$('#mixToggle').onclick = async () => {
  $('#mixToggle').disabled = true;
  showMixer(await sendMixer(mixerActive ? 'disable' : 'enable'));
  $('#mixToggle').disabled = false;
};
for (const side of ['left','right']) {
  $('#'+side).oninput = async event => {
    const value = Number(event.target.value);
    $('#'+side+'Value').textContent = value + '%';
    const result = await sendMixer('level',{side,value});
    if (result.error || !result.active) showMixer(result);
  };
}
sendMixer('status').then(showMixer);

// init on popup open
init();
