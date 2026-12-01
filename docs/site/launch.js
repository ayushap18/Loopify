const get = (id) => document.getElementById(id);
const repo = 'https://github.com/ayushap18/Loopify';
const sessions = {
  room: { title: 'Room Tone', credit: 'Original Loopify beat', file: 'room-tone', cues: [['First phrase', 2, 6], ['Drum break', 8, 12]] },
  bass: { title: 'Low Current', credit: 'Original Loopify bass groove', file: 'bass-session', cues: [['Bass entry', 1, 5], ['Turnaround', 8, 12]] },
  vocal: { title: 'Late Signal', credit: 'Original Loopify synth vocal', file: 'vocal-session', cues: [['Opening motif', 1, 5], ['Response phrase', 8, 12]] },
};
const deck = get('demo');
const canvas = get('wave');
const ctx = canvas.getContext('2d');
const detailWave = get('detail-wave');
const detailContext = detailWave.getContext('2d');
const detailScope = get('detail-scope');
const seek = get('seek');
const play = get('play');
const loop = get('loop');
const setIn = get('set-in');
const setOut = get('set-out');
const status = get('demo-status');
const loopLength = get('loop-length');
const loopMode = get('loop-mode');
const audioState = get('audio-state');
const signalLevel = get('signal-level');
const signalDb = get('signal-db');
const lesson = get('demo-lesson');
const lessonSteps = [...lesson.querySelectorAll('li')];
const cues = [...document.querySelectorAll('.cue')];
const flags = [get('cue-flag-1'), get('cue-flag-2')];
const buttons = [...document.querySelectorAll('.session-button')];
const handles = { in: get('handle-in'), out: get('handle-out') };
const controls = [play, loop, setIn, setOut, seek, ...cues, ...Object.values(handles), get('save-demo'), get('reset-demo'), get('start-guide')];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const buffers = new Map();
const saved = new Map();
const boundaryGap = .15;
let sessionKey = 'room';
let session = sessions.room;
let beats = { in: 2, out: 6 };
let audio;
let analyser;
let samples;
let buffer;
let source;
let peaks = [];
let offset = 2;
let startedAt = 0;
let repeating = true;
let frame;
let transportVersion = 0;
let request;
let drag;
let guideStep = null;

function position() {
  if (!source) return offset;
  const elapsed = offset + audio.currentTime - startedAt;
  const length = beats.out - beats.in;
  return repeating && elapsed >= beats.out
    ? beats.in + (elapsed - beats.in) % length
    : Math.min(elapsed, buffer.duration);
}

function stamp(value) {
  const hundredths = Math.round(value * 100);
  return Math.floor(hundredths / 6000) + ':' + ((hundredths % 6000) / 100).toFixed(2).padStart(5, '0');
}

function draw(time, canvas, ctx) {
  if (!ctx) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const duration = buffer?.duration ?? 16;
  const x = (at) => width * at / duration;
  ctx.fillStyle = '#3b2419';
  ctx.fillRect(x(beats.in), 0, x(beats.out - beats.in), height);
  ctx.fillStyle = '#3c3128';
  ctx.fillRect(0, height / 2, width, 1);
  for (let i = 0; i <= 16; i++) ctx.fillRect(x(i * duration / 16), 0, 1, height);
  const stride = width < 500 ? 2 : 1;
  for (let i = 0; i < peaks.length; i += stride) {
    const at = i * duration / peaks.length;
    const amplitude = Math.max(2, peaks[i] * height * .72);
    ctx.fillStyle = at >= beats.in && at <= beats.out ? '#ff764e' : '#a39b88';
    ctx.fillRect(x(at), (height - amplitude) / 2, Math.max(1, width / peaks.length * .68 * stride), amplitude);
  }
  ctx.fillStyle = '#ff764e';
  for (const marker of [beats.in, beats.out]) ctx.fillRect(Math.min(width - 1, x(marker)), 0, 1, height);
  if (time !== null) {
    ctx.fillStyle = '#f4f3e9';
    ctx.fillRect(Math.min(width - 2, x(time)), 0, 2, height);
  }
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function renderTimeline() {
  const duration = buffer?.duration ?? 16;
  for (const [key, handle] of Object.entries(handles)) {
    const width = handle.offsetWidth / 2;
    handle.style.left = 'clamp(' + width + 'px, ' + (100 * beats[key] / duration) + '%, calc(100% - ' + width + 'px))';
    handle.setAttribute('aria-valuenow', beats[key].toFixed(2));
    handle.setAttribute('aria-valuetext', stamp(beats[key]));
    handle.setAttribute('aria-valuemin', key === 'in' ? '0' : (beats.in + boundaryGap).toFixed(2));
    handle.setAttribute('aria-valuemax', key === 'in' ? (beats.out - boundaryGap).toFixed(2) : duration.toFixed(2));
    setText(get(key + '-time'), beats[key].toFixed(2).padStart(5, '0'));
  }
  for (const [index, [label, from, to]] of session.cues.entries()) {
    const selected = from === beats.in && to === beats.out;
    setText(cues[index].querySelector('.cue-label'), label);
    cues[index].setAttribute('aria-pressed', String(selected));
    flags[index].style.left = Math.min(56, 100 * from / duration) + '%';
    flags[index].dataset.selected = String(selected);
    setText(flags[index], label);
  }
  loop.setAttribute('aria-pressed', String(repeating));
  setText(loopLength, (beats.out - beats.in).toFixed(2) + ' s');
  setText(loopMode, repeating ? 'Repeat on' : 'Repeat off');
  loopMode.dataset.repeat = String(repeating);
  const hasSaved = saved.has(sessionKey);
  get('recall-demo').hidden = !hasSaved;
  get('cue-saved').hidden = !hasSaved;
}

function renderFrame() {
  const time = position();
  seek.value = time;
  seek.setAttribute('aria-valuetext', stamp(time));
  setText(get('time'), stamp(time));
  renderSignal();
  draw(time, canvas, ctx);
}

function renderSignal() {
  let db = -Infinity;
  if (source && !reducedMotion.matches) {
    analyser.getFloatTimeDomainData(samples);
    const meanSquare = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
    db = 10 * Math.log10(meanSquare);
  }
  const level = Math.max(0, Math.min(100, (db + 60) / 60 * 100));
  signalLevel.style.setProperty('--level', Math.round(level) + '%');
  setText(signalDb, Number.isFinite(db) ? db.toFixed(1).replace('-', '−') : '—');
}

function renderCutDetail() {
  const duration = buffer?.duration ?? 16;
  setText(get('detail-track'), session.title);
  setText(get('detail-in'), stamp(beats.in));
  setText(get('detail-out'), stamp(beats.out));
  setText(get('detail-length'), (beats.out - beats.in).toFixed(2) + ' s');
  detailScope.style.setProperty('--cut-in', (100 * beats.in / duration) + '%');
  detailScope.style.setProperty('--cut-out', (100 * beats.out / duration) + '%');
  detailWave.hidden = !buffer || !detailContext;
  detailScope.classList.toggle('has-wave', !detailWave.hidden);
  if (!detailWave.hidden) draw(null, detailWave, detailContext);
}

function render() {
  renderTimeline();
  renderCutDetail();
  renderFrame();
  setText(get('play-label'), source ? 'Pause' : 'Play');
  setText(audioState, source ? 'Playing' : buffer ? 'Paused' : 'Standby');
  play.dataset.playing = String(Boolean(source));
  deck.dataset.playing = play.dataset.playing;
}

function tick() {
  renderFrame();
  if (source) frame = requestAnimationFrame(tick);
}

function stop() {
  transportVersion++;
  cancelAnimationFrame(frame);
  if (!source) return;
  offset = position();
  source.onended = null;
  source.stop();
  source.disconnect();
  source = null;
}

function start() {
  if (repeating && (offset < beats.in || offset >= beats.out)) offset = beats.in;
  if (offset >= buffer.duration) offset = 0;
  const node = audio.createBufferSource();
  node.buffer = buffer;
  node.loop = repeating;
  node.loopStart = beats.in;
  node.loopEnd = beats.out;
  node.connect(analyser);
  node.onended = () => {
    node.disconnect();
    source = null;
    offset = buffer.duration;
    cancelAnimationFrame(frame);
    render();
  };
  startedAt = audio.currentTime;
  source = node;
  node.start(0, offset);
  render();
  frame = requestAnimationFrame(tick);
}

function edit(change) {
  const wasPlaying = Boolean(source);
  stop();
  change();
  if (wasPlaying) start();
  else render();
}

function showGuide(step) {
  guideStep = step;
  const node = get('demo-guide');
  if (step === null) {
    lesson.hidden = true;
    return;
  }
  for (const [index, item] of lessonSteps.entries()) {
    if (index === step) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
    item.classList.toggle('is-complete', index < step);
  }
  lesson.hidden = false;
  const steps = [
    'Press Play and listen to the first phrase.',
    'Select ' + session.cues[1][0] + ' to hear the next phrase on repeat.',
    'Move an IN or OUT marker. You can also scrub, then press Set in or Set out.',
    'Loop adjusted. Save the demo cue to recall it in this visit, or reset the demo and try again.',
  ];
  setText(node, steps[step]);
}

function applyCue(from, to) {
  edit(() => {
    offset = beats.in = from;
    beats.out = to;
    repeating = true;
  });
  status.textContent = 'Cue recalled. Loop range ' + stamp(from) + ' to ' + stamp(to) + '.';
}

function bounds(key) {
  return key === 'in' ? [0, beats.out - boundaryGap] : [beats.in + boundaryGap, buffer.duration];
}

function setBoundary(key, raw) {
  const [min, max] = bounds(key);
  beats[key] = Math.round(Math.max(min, Math.min(max, raw)) * 100) / 100;
}

function finishBoundary(key, previous) {
  if (beats[key] === previous) return;
  status.textContent = (key === 'in' ? 'In' : 'Out') + ' point set at ' + stamp(beats[key]) + '.';
  if (guideStep === 2) showGuide(3);
}

play.addEventListener('click', async () => {
  if (source) {
    stop();
    render();
    return;
  }
  const version = transportVersion;
  play.disabled = true;
  try {
    await audio.resume();
    if (version !== transportVersion || !buffer) return;
    start();
    if (guideStep === 0) showGuide(1);
  } catch {
    if (version === transportVersion) status.textContent = 'Audio playback could not start. Press Play to try again.';
  } finally {
    play.disabled = !buffer;
  }
});

seek.addEventListener('input', () => {
  const requested = Number(seek.value);
  edit(() => {
    offset = requested;
    if (offset < beats.in || offset >= beats.out) repeating = false;
  });
});
seek.addEventListener('blur', renderFrame);
loop.addEventListener('click', () => edit(() => { repeating = !repeating; }));

for (const [key, button] of [['in', setIn], ['out', setOut]]) {
  button.addEventListener('click', () => {
    const time = Math.round(position() * 100) / 100;
    const [min, max] = bounds(key);
    if (time < min || time > max) {
      status.textContent = 'Leave at least 0.15 seconds between the in and out points.';
      return;
    }
    const previous = beats[key];
    edit(() => { setBoundary(key, time); });
    finishBoundary(key, previous);
  });

  const handle = handles[key];
  handle.addEventListener('pointerdown', (event) => {
    if (!buffer || !event.isPrimary || event.button !== 0 || drag) return;
    drag = { key, previous: beats[key], wasPlaying: Boolean(source), pointer: event.pointerId };
    stop();
    render();
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (drag?.key !== key || drag.pointer !== event.pointerId) return;
    const { left, width } = canvas.getBoundingClientRect();
    setBoundary(key, (event.clientX - left) * buffer.duration / width);
    render();
  });
  const finishDrag = (event) => {
    if (drag?.key !== key || drag.pointer !== event.pointerId) return;
    const { previous, wasPlaying } = drag;
    drag = undefined;
    if (wasPlaying) start();
    finishBoundary(key, previous);
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(event, finishDrag);
  handle.addEventListener('keydown', (event) => {
    const delta = event.shiftKey ? 1 : .1;
    const [min, max] = bounds(key);
    const values = { ArrowLeft: beats[key] - delta, ArrowDown: beats[key] - delta, ArrowRight: beats[key] + delta, ArrowUp: beats[key] + delta, Home: min, End: max };
    if (!Object.hasOwn(values, event.key)) return;
    event.preventDefault();
    const previous = beats[key];
    edit(() => { setBoundary(key, values[event.key]); });
    finishBoundary(key, previous);
  });
}

for (const [index, cue] of cues.entries()) {
  cue.addEventListener('click', () => {
    const [, from, to] = session.cues[index];
    applyCue(from, to);
    cue.getAnimations().forEach((animation) => animation.cancel());
    if (!reducedMotion.matches) {
      cue.animate(
        [{ outline: '2px solid #ff764e', outlineOffset: '1px' }, { outline: '2px solid transparent', outlineOffset: '4px' }],
        { duration: 350, easing: 'ease-out' }
      );
    }
    if (guideStep === 1 && index === 1) showGuide(2);
  });
}

get('save-demo').addEventListener('click', () => {
  saved.set(sessionKey, { ...beats });
  status.textContent = 'Demo cue saved for this visit.';
  render();
});
get('recall-demo').addEventListener('click', () => {
  const range = saved.get(sessionKey);
  if (range) applyCue(range.in, range.out);
});
get('start-guide').addEventListener('click', () => {
  const [, from, to] = session.cues[0];
  applyCue(from, to);
  showGuide(source ? 1 : 0);
});

function resetDemo() {
  drag = undefined;
  stop();
  const [, from, to] = session.cues[0];
  offset = beats.in = from;
  beats.out = to;
  repeating = true;
  showGuide(null);
  render();
}

get('reset-demo').addEventListener('click', () => {
  saved.delete(sessionKey);
  resetDemo();
  status.textContent = 'Demo reset. Press Play to hear the loop.';
});

const displayResize = new ResizeObserver(render);
displayResize.observe(canvas);
displayResize.observe(detailScope);

function computePeaks(input) {
  const channel = input.getChannelData(0);
  return Array.from({ length: 180 }, (_, index) => {
    let peak = 0;
    const limit = Math.floor((index + 1) * channel.length / 180);
    for (let i = Math.floor(index * channel.length / 180); i < limit; i++) peak = Math.max(peak, Math.abs(channel[i]));
    return peak;
  });
}

async function loadDemo(key) {
  if (key === sessionKey && buffer) return;
  request?.abort();
  const load = new AbortController();
  request = load;
  sessionKey = key;
  session = sessions[key];
  resetDemo();
  buffer = undefined;
  peaks = [];
  for (const control of controls) control.disabled = true;
  get('recall-demo').disabled = true;
  get('demo-title').textContent = session.title;
  get('demo-credit').textContent = session.credit;
  get('demo-cover').src = new URL('./' + session.file + '.webp', import.meta.url);
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.session === key));
  status.textContent = 'Loading ' + session.title + '…';
  render();

  try {
    if (!audio) {
      audio = new AudioContext();
      analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      samples = new Float32Array(analyser.fftSize);
      analyser.connect(audio.destination);
    }
    let decoded = buffers.get(key);
    if (!decoded) {
      const response = await fetch(new URL('./' + session.file + '.flac', import.meta.url), { signal: load.signal });
      if (!response.ok) throw new Error('Audio unavailable');
      decoded = await audio.decodeAudioData(await response.arrayBuffer());
      if (load.signal.aborted) return;
      buffers.set(key, decoded);
    }
    buffer = decoded;
    peaks = computePeaks(buffer);
    seek.max = buffer.duration;
    get('duration').textContent = stamp(buffer.duration);
    for (const control of controls) control.disabled = false;
    get('recall-demo').disabled = false;
    status.textContent = 'Press Play to hear the loop. Drag the IN and OUT markers to edit it.';
    render();
  } catch {
    if (!load.signal.aborted) status.textContent = 'This session couldn’t load. Select its sleeve to try again.';
  }
}

for (const button of buttons) button.addEventListener('click', () => loadDemo(button.dataset.session));
loadDemo('room');

async function loadCommits() {
  const message = get('update-status');
  try {
    const response = await fetch('https://api.github.com/repos/ayushap18/Loopify/commits?sha=main&per_page=3', {
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('GitHub unavailable');
    const commits = await response.json();
    if (!Array.isArray(commits) || commits.length === 0) throw new Error('No commits');
    const rows = commits.map(({ sha, commit }) => {
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid commit');
      const item = document.createElement('li');
      const link = document.createElement('a');
      const meta = document.createElement('span');
      link.href = repo + '/commit/' + sha;
      link.textContent = commit.message.split('\n')[0];
      meta.className = 'commit-meta';
      const date = new Date(commit.committer.date);
      meta.textContent = sha.slice(0, 7) + ' / ' + new Intl.DateTimeFormat('en', {
        dateStyle: 'medium', timeZone: 'UTC'
      }).format(date);
      item.append(link, meta);
      return item;
    });
    get('commit-list').replaceChildren(...rows);
    message.textContent = 'Latest commits on main';
  } catch {
    message.textContent = 'GitHub activity is unavailable here. The commit history is available on GitHub.';
  }
}

loadCommits();
