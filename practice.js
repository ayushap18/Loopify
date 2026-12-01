const byId = id => document.getElementById(id);
const canvas = byId('wave');
const ctx = canvas.getContext('2d');
const player = new Audio();
player.loop = true;
player.preservesPitch = true;
let buffer, peaks, objectUrl, dragStart, generation = 0;
let lastTime = 0;
function stop() {
  player.pause();
  player.removeAttribute('src');
  player.load();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  lastTime = 0;
}
byId('stop').onclick = stop;
function draw() {
  ctx.fillStyle = '#202622';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  if (!buffer) return;
  const scale = canvas.width / buffer.duration;
  ctx.fillStyle = '#774732';
  ctx.fillRect(+byId('start').value*scale,0,(+byId('end').value-byId('start').value)*scale,canvas.height);
  ctx.fillStyle = '#d9ead5';
  peaks.forEach(([low,high],i)=>ctx.fillRect(i,(1-high)*80,1,Math.max(1,(high-low)*80)));
}
byId('file').onchange = async event => {
  const generationId = ++generation;
  stop();
  dragStart = null;
  buffer = null;
  draw();
  byId('tools').disabled = true;
  const file = event.target.files[0];
  if (!file) { byId('status').textContent = 'Choose a file to draw its waveform.'; return; }
  let context;
  try {
    context = new AudioContext();
    byId('status').textContent = 'Reading audio…';
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    if (generationId !== generation) return;
    buffer = decoded;
    const samples = buffer.getChannelData(0);
    const stride = Math.ceil(samples.length/canvas.width);
    peaks = Array.from({length:canvas.width},(_,i)=>{
      let low=0, high=0;
      for(let j=i*stride;j<Math.min(samples.length,(i+1)*stride);j++){
        low=Math.min(low,samples[j]);high=Math.max(high,samples[j]);
      }
      return [low,high];
    });
    byId('start').value = 0;
    byId('end').value = buffer.duration;
    byId('tools').disabled = false;
    byId('status').textContent = file.name;
    draw();
  } catch { if (generationId === generation) byId('status').textContent = 'Unable to decode this audio file.'; }
  finally { await context?.close(); }
};
function point(event) {
  const bounds=canvas.getBoundingClientRect();
  let seconds=(event.clientX-bounds.left)*buffer.duration/bounds.width;
  const beat=60/byId('bpm').valueAsNumber, origin=Number(byId('origin').value);
  if(byId('snap').checked && Number.isFinite(beat) && beat>0) seconds=origin+Math.round((seconds-origin)/beat)*beat;
  return Math.max(0,Math.min(buffer.duration,seconds));
}
canvas.onpointerdown = e=>{
  if(!buffer)return;
  stop();
  dragStart=point(e);
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = e=>{
  if (!buffer || dragStart == null) return;
  const t=point(e);
  byId('start').value=Math.min(t,dragStart).toFixed(3);
  byId('end').value=Math.max(t,dragStart).toFixed(3);
  draw();
};
canvas.onlostpointercapture = ()=>{dragStart=null};
for(const id of ['start','end']) byId(id).oninput=()=>{stop();draw()};
function wavRegion(audio, first, last) {
  const channels=audio.numberOfChannels, frames=last-first, bytes=frames*channels*2;
  const out=new DataView(new ArrayBuffer(44+bytes));
  const tag=(offset,text)=>Array.from(text).forEach((char,i)=>out.setUint8(offset+i,char.charCodeAt(0)));
  tag(0,'RIFF');out.setUint32(4,36+bytes,true);tag(8,'WAVE');tag(12,'fmt ');
  out.setUint32(16,16,true);out.setUint16(20,1,true);out.setUint16(22,channels,true);
  out.setUint32(24,audio.sampleRate,true);out.setUint32(28,audio.sampleRate*channels*2,true);
  out.setUint16(32,channels*2,true);out.setUint16(34,16,true);tag(36,'data');out.setUint32(40,bytes,true);
  for(let channel=0;channel<channels;channel++){
    const data=audio.getChannelData(channel);
    for(let i=0;i<frames;i++){
      const sample=Math.max(-1,Math.min(1,data[first+i]));
      out.setInt16(44+(i*channels+channel)*2,sample*(sample<0?32768:32767),true);
    }
  }
  return new Blob([out.buffer],{type:'audio/wav'});
}
function applySpeed(){
  player.playbackRate=Number(byId('speed').value);
  byId('rate').textContent=player.playbackRate.toFixed(2)+'×';
}
byId('speed').oninput=applySpeed;
player.ontimeupdate=()=>{
  if (player.currentTime<lastTime && byId('ramp').checked && player.playbackRate<1){
    byId('speed').value=Math.min(1,player.playbackRate+.05);
    applySpeed();
  }
  lastTime=player.currentTime;
};
byId('repeat').onclick=async()=>{
  const first=Math.round(byId('start').valueAsNumber*buffer.sampleRate);
  const last=Math.round(byId('end').valueAsNumber*buffer.sampleRate);
  if(!(first>=0 && last<=buffer.length && last>first)){byId('status').textContent='Choose a valid start and end.';return}
  stop();
  try {
    objectUrl=URL.createObjectURL(wavRegion(buffer,first,last));
    player.src=objectUrl;
    applySpeed();
    await player.play();
  } catch {byId('status').textContent='Could not play this region.'}
};
