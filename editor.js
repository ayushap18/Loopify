const undoButton = $('#undo');
let removedCuts = [];
function rememberDeleted(cuts) {
  removedCuts = [...cuts];
  undoButton.hidden = !cuts.length;
}
async function persistLibrary() {
  await chrome.storage.local.set({loopify_loops:savedLoops});
  renderLibrary();
}
undoButton.onclick = async () => {
  savedLoops.push(...removedCuts.filter(cut => !savedLoops.some(item => item.id === cut.id)));
  rememberDeleted([]);
  await persistLibrary();
};
$('#openDeck').onclick = async () => {
  if (!chrome.tabs.create) return window.open(location.href);
  const url = chrome.runtime.getURL('popup.html')+'?deck';
  const [existing] = await chrome.tabs.query({url});
  if (existing) {
    await chrome.tabs.update(existing.id,{active:true});
    await chrome.windows.update(existing.windowId,{focused:true});
  } else await chrome.tabs.create({url});
};
$('#openDeck').hidden = location.search === '?deck';
$('#searchCuts').oninput = renderLibrary;
$('#quick').onclick = event => {
  if (!currentTrack || isLooping || event.target.tagName !== 'BUTTON') return;
  const start = positionMs()/1000;
  setBoundary(true,start);
  setBoundary(false,start+parseInt(event.target.textContent,10));
};
for (const [id,start] of [['#inSec',true],['#outSec',false]]) {
  $(id).onchange = () => {
    const n = $(id).valueAsNumber;
    if (Number.isFinite(n)) setBoundary(start,n);
    $(id).blur();
    updateStartEndUI();
  };
}
$('#duplicate').onclick = () => {
  if (btnSaveLoop.disabled) return;
  editingCut = null;
  btnSaveLoop.click();
};
$('#audition').onclick = async () => {
  if (!currentTrack || suggestedStart == null || sequence || isLooping) return;
  const epoch = claimTransport();
  const access = await getToken();
  if (epoch !== transportEpoch || !access) return;
  const r = await spotifyFetch('https://api.spotify.com/v1/me/player/play',{method:'PUT',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({uris:[currentTrack.uri],position_ms:Math.round(suggestedStart*1000)})});
  if (r.ok) setClock(suggestedStart*1000,true);
};
$('#resetLevels').onclick = async () => {
  if (!mixerActive) return;
  await sendMixer('level',{side:'left',value:100});
  showMixer(await sendMixer('level',{side:'right',value:100}));
};
$('#backup').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({version:1,cuts:savedLoops},null,2)],{type:'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'loopify-cuts.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
$('#restore').onchange = async event => {
  try {
    const file = event.target.files[0];
    if (!file || file.size > 5000000) throw new Error('Choose a cut backup under 5 MB.');
    const {version,cuts} = JSON.parse(await file.text());
    if (version !== 1 || !Array.isArray(cuts) || !cuts.every(c => c && typeof c.id === 'string' && typeof c.trackId === 'string' && c.uri === 'spotify:track:'+c.trackId && typeof c.name === 'string' && Array.isArray(c.artists) && c.artists.every(a=>typeof a === 'string') && Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end > c.start && [c.note,c.label].every(v=>v == null || typeof v === 'string'))) throw new Error('Invalid cut backup.');
    const merged = new Map(savedLoops.map(c=>[c.id,c]));
    for (const cut of cuts) if (!merged.has(cut.id)) merged.set(cut.id,cut);
    savedLoops = [...merged.values()];
    await persistLibrary();
    log('Cut backup imported');
  } catch(error) { log(error.message); }
  finally { event.target.value = ''; }
};
document.addEventListener('keydown',event=>{
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.target.closest?.('input,textarea,select,[contenteditable],button,a,summary,[role="slider"]')) return;
  const key = event.key.toLowerCase();
  const target = {' ':'#playPause',i:'#btnSetStart',o:'#btnSetEnd',r:'#reloop'}[key];
  if (target) { event.preventDefault(); $(target).click(); }
  else if (/^[1-9]$/.test(key)) $('#cutList').children[Number(key)-1]?.click();
});
const storageEvents = chrome.storage.onChanged;
storageEvents?.addListener((changes,area)=>{
  if (area === 'local' && changes.loopify_loops) {
    savedLoops = changes.loopify_loops.newValue || [];
    renderLibrary();
  }
});
$('#zoom').onclick = () => {
  if (suggestedStart == null || suggestedEnd <= suggestedStart) return;
  zoomed = !zoomed;
  const margin = Math.max(1,(suggestedEnd-suggestedStart)/2);
  viewStart=Math.max(0,suggestedStart-margin);
  viewEnd=Math.min(currentTrack.duration_ms/1000,suggestedEnd+margin);
  updateStartEndUI();
  renderTrackCuts();
};
for(const [id,delta] of [['#earlier',-1],['#later',1]]) {
  $(id).onclick = async () => {
    const list=cutsForTrack(), at=list.findIndex(c=>c.id===editingCut);
    if(at<0 || !list[at+delta])return;
    const a=savedLoops.indexOf(list[at]), b=savedLoops.indexOf(list[at+delta]);
    [savedLoops[a],savedLoops[b]]=[savedLoops[b],savedLoops[a]];
    await persistLibrary();
  };
}

$('#reloop').onclick = () => {
  if (!currentTrack || lastLoop?.trackId !== currentTrack.id || isLooping || mashupPlaying) return;
  editingCut = null;
  zoomed = false;
  suggestedStart = lastLoop.start;
  suggestedEnd = lastLoop.end;
  $('#cutName').value = $('#cutNote').value = '';
  updateStartEndUI();
  renderTrackCuts();
  btnStartLoop.click();
};
