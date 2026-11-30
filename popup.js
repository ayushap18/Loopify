/*
  popup.js
  - UI glue
  - Uses background message API to get valid token
  - Controls playback via Spotify Web API + the injected player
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
let currentTrack = null;
let suggestedStart = null, suggestedEnd = null;
let loopIntervalHandle = null;
let isLooping = false;
let savedLoops = [];

let mashupPlaying = false;
let sequence = null;
let editingCut = null;

function log(s){ logEl.textContent = `[${new Date().toLocaleTimeString()}] ${s}\n` + logEl.textContent; }

async function getToken() {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({type:'GET_TOKEN'}, (resp) => {
      if (!resp?.ok) { resolve(null); } else resolve(resp.tokens.access_token);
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
    injectPlayerScript(token);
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
    injectPlayerScript(token);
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
  const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers: { Authorization: 'Bearer '+token }});
  if (!r.ok) {
    retryAfter = Date.now() + (Number(r.headers.get('Retry-After')) || 5) * 1000;
    setClock(positionMs(), false);
    log('Playback sync unavailable (' + r.status + ')');
    return;
  }
  const data = r.ok && r.status !== 204 ? await r.json() : null;
  const track = data?.item;
  if (currentTrack?.id !== track?.id) {
    if (isLooping) btnStopLoop.click();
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
  token = await getToken();
  const r = await fetch(`https://api.spotify.com/v1/audio-analysis/${currentTrack.id}`, { headers: { Authorization: 'Bearer '+token }});
  if (!r.ok) return log('Failed to fetch audio analysis');
  const analysis = await r.json();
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

let transportBusy = false;
$('#playPause').addEventListener('click', async () => {
  const play = !advancing;
  transportBusy = true;
  $('#playPause').disabled = true;
  try {
    if (!play && isLooping) btnStopLoop.click();
    if (!play && sequence) { sequence.abort(); return; }
    const access = await getToken();
    const response = await fetch('https://api.spotify.com/v1/me/player/' + (play ? 'play' : 'pause'), {
      method:'PUT',headers:{Authorization:'Bearer '+access}
    });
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
  $('#elapsed').textContent = Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(1).padStart(4,'0');
  $('#playhead').hidden = !currentTrack;
  $('#playhead').style.left = (currentTrack?.duration_ms ? 100 * ms / currentTrack.duration_ms : 0) + '%';
}
setInterval(drawClock, 100);
setInterval(() => {
  if (!document.hidden && !$('#playerArea').disabled) refreshCurrentTrack();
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
  return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * currentTrack.duration_ms / 1000;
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
  const valid = suggestedStart != null && suggestedEnd != null && length > 0;
  btnSetStart.disabled = btnSetEnd.disabled = !duration || isLooping;
  const format = value => value == null ? '—' : value.toFixed(2) + 's';
  $('#startVal').textContent = format(suggestedStart);
  $('#endVal').textContent = format(suggestedEnd);
  $('#durVal').textContent = valid ? format(length) : '—';
  const percent = value => Math.min(100, Math.max(0, duration ? value / duration * 100 : 0));
  for (const [id, value] of [['#cueIn', suggestedStart], ['#cueOut', suggestedEnd]]) {
    $(id).setAttribute('aria-valuemax', duration);
    $(id).setAttribute('aria-valuenow', value ?? 0);
    $(id).hidden = !duration || value == null;
    $(id).style.left = percent(value) + '%';
  }
  $('#range').style.left = percent(suggestedStart) + '%';
  $('#range').style.width = valid ? percent(length) + '%' : '0';
  btnStartLoop.disabled = !valid || isLooping || mashupPlaying;
  btnSaveLoop.disabled = !valid;
}

btnStartLoop.addEventListener('click', async () => {
  if (!currentTrack || suggestedStart == null || suggestedEnd == null) return log('Missing data to start loop');
  if (isLooping) return log('Already looping');
  token = await getToken();
  const startMs = Math.floor(suggestedStart * 1000);
  // Play track at desired start
  const playback = await fetch('https://api.spotify.com/v1/me/player/play', { method: 'PUT', headers: { Authorization: 'Bearer '+token, 'Content-Type':'application/json' }, body: JSON.stringify({ uris: [currentTrack.uri], position_ms: startMs })});
  if (!playback.ok) return log('Playback could not start. Check your active Spotify device.');
  // Start scheduler using player_state_changed via injected player if available; fallback to polling seek
  const segMs = Math.max(100, Math.floor((suggestedEnd - suggestedStart) * 1000));
  setClock(startMs, true);
  isLooping = true;
  document.body.classList.add('loop-active');
  $('#transportStatus').textContent = 'Loop active';
  btnSetStart.disabled = btnSetEnd.disabled = btnSuggest.disabled = true;
  btnStopLoop.disabled = false;
  btnStartLoop.disabled = true;
  // schedule periodic seeks slightly before end
  loopIntervalHandle = setInterval(async () => {
    try {
      // seek back to start
      const response = await fetch(`https://api.spotify.com/v1/me/player/seek?position_ms=${startMs}`, { method: 'PUT', headers: { Authorization: 'Bearer '+token }});
      if (response.ok && isLooping) setClock(startMs,true);
    } catch (e) {
      console.error('seek error', e);
    }
  }, Math.max(200, segMs - 150));
  log('Loop started');
});

btnStopLoop.addEventListener('click', () => {
  if (loopIntervalHandle) clearInterval(loopIntervalHandle);
  loopIntervalHandle = null;
  isLooping = false;
  document.body.classList.remove('loop-active');
  $('#transportStatus').textContent = 'Deck idle';
  btnSetStart.disabled = btnSetEnd.disabled = btnSuggest.disabled = false;
  btnStopLoop.disabled = true;
  btnStartLoop.disabled = false;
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
    start: suggestedStart,
    end: suggestedEnd,
    createdAt: Date.now()
  };
  const previous = savedLoops.find(cut => cut.id === editingCut && cut.trackId === rec.trackId);
  if (previous) Object.assign(previous, {start:rec.start, end:rec.end});
  else savedLoops.push(rec);
  editingCut = null;
  await chrome.storage.local.set({loopify_loops: savedLoops});
  renderLibrary();
  if (!isLooping) {
    suggestedStart = suggestedEnd = null;
    updateStartEndUI();
  }
  log(previous ? 'Cut updated' : 'Cut saved');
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
  const me = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: 'Bearer '+token } }).then(r=>r.json());
  const pl = await fetch(`https://api.spotify.com/v1/users/${me.id}/playlists`, { method: 'POST', headers: { Authorization: 'Bearer '+token, 'Content-Type':'application/json' }, body: JSON.stringify({ name: 'Loopify Playlist', public: false, description: 'Created with Loopify — offsets stored locally.' }) }).then(r=>r.json());
  const uris = loops.map(l=>l.uri);
  // add in batches of 100
  for (let i=0;i<uris.length;i+=100) {
    const batch = uris.slice(i,i+100);
    await fetch(`https://api.spotify.com/v1/playlists/${pl.id}/tracks`, { method:'POST', headers:{ Authorization: 'Bearer '+token, 'Content-Type':'application/json' }, body: JSON.stringify({ uris: batch })});
  }
  log('Playlist created. Note: per-track offsets are stored locally in extension.');
});

btnClearLibrary.addEventListener('click', async () => {
  savedLoops = [];
  await chrome.storage.local.set({loopify_loops: savedLoops});
  renderLibrary();
  log('Cleared saved loops');
});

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
  $('#newCut').hidden = !editingCut;
  btnSaveLoop.textContent = editingCut ? 'Update cut' : 'Save cut';
  $('#cutList').replaceChildren();
  cuts.forEach((cut, index) => {
    const button = document.createElement('button');
    button.textContent = 'Cut ' + (index + 1) + ' · ' + cut.start.toFixed(2) + '–' + cut.end.toFixed(2) + 's';
    button.setAttribute('aria-pressed', String(cut.id === editingCut));
    button.addEventListener('click', () => {
      if (isLooping) btnStopLoop.click();
      editingCut = cut.id;
      suggestedStart = cut.start;
      suggestedEnd = cut.end;
      updateStartEndUI();
      renderTrackCuts();
    });
    $('#cutList').appendChild(button);
  });
}
$('#newCut').addEventListener('click', () => {
  if (isLooping) btnStopLoop.click();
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
  savedLoops.forEach(l => {
    const li = document.createElement('li');
    li.textContent = `${l.name} — ${l.artists.join(', ')} [${l.start.toFixed(2)}s -> ${l.end.toFixed(2)}s]`;
    const btnDel = document.createElement('button');
    btnDel.textContent = 'Delete';
    btnDel.addEventListener('click', async () => {
      savedLoops = savedLoops.filter(x => x.id !== l.id);
      await chrome.storage.local.set({loopify_loops: savedLoops});
      renderLibrary();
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
      if (controller.signal.aborted) break;
      const access = await getToken();
      if (!access) throw new Error('Connect Spotify to play cuts');
      if (controller.signal.aborted) break;
      const response = await fetch('https://api.spotify.com/v1/me/player/play', {
        method:'PUT', headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},
        body:JSON.stringify({uris:[cut.uri],position_ms:Math.round(cut.start*1000)})
      });
      if (!response.ok) throw new Error('Spotify could not play cut ' + (index + 1));
      started = true;
      log('Playing cut ' + (index + 1) + ' of ' + queue.length);
      await waitForCut((cut.end-cut.start)*1000, controller.signal);
    }
  } catch (error) {
    log(error.message);
  } finally {
    try {
      if (started) {
        const access = await getToken();
        const response = await fetch('https://api.spotify.com/v1/me/player/pause', {
          method:'PUT',headers:{Authorization:'Bearer '+access}
        });
        if (!response.ok) log('Spotify could not pause at the end of the cut');
      }
    } catch { log('Could not reach Spotify to pause'); }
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

// Inject player script into active tab to create a controllable device and listen for events
function injectPlayerScript(token) {
  chrome.tabs.query({active:true,currentWindow:true}, (tabs) => {
    if (!tabs[0]) return;
    chrome.scripting.executeScript({ target:{tabId: tabs[0].id}, files:['player_inject.js'] }, () => {
      // send token to content script so injected player can use it
      chrome.tabs.sendMessage(tabs[0].id, { type:'SET_TOKEN', token });
    });
  });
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
