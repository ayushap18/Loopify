const get = (id) => document.getElementById(id);
const repo = 'https://github.com/ayushap18/Loopify';
const canvas = get('wave');
const seek = get('seek');
const play = get('play');
const loop = get('loop');
const setIn = get('set-in');
const setOut = get('set-out');
const status = get('demo-status');
const cues = [...document.querySelectorAll('.cue')];
const ctx = canvas.getContext('2d');
const beats = { in: 2, out: 6 };
let audio;
let buffer;
let source;
let peaks = [];
let offset = 2;
let startedAt = 0;
let repeating = true;
let frame;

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

function draw(time) {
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
    const amplitude = Math.max(2, peaks[i] * height * .64);
    ctx.fillStyle = at >= beats.in && at <= beats.out ? '#ff764e' : '#a39b88';
    ctx.fillRect(x(at), (height - amplitude) / 2, Math.max(1, width / peaks.length * .68 * stride), amplitude);
  }
  ctx.fillStyle = '#ff764e';
  for (const marker of [beats.in, beats.out]) ctx.fillRect(x(marker), 0, 1, height);
  ctx.fillStyle = '#f4f3e9';
  ctx.fillRect(Math.min(width - 2, x(time)), 0, 2, height);
}

function render() {
  const time = position();
  seek.value = time;
  get('time').textContent = stamp(time);
  get('in-time').textContent = beats.in.toFixed(2).padStart(5, '0');
  get('out-time').textContent = beats.out.toFixed(2).padStart(5, '0');
  get('play-label').textContent = source ? 'Pause' : 'Play';
  play.dataset.playing = String(Boolean(source));
  loop.setAttribute('aria-pressed', String(repeating));
  for (const cue of cues) {
    cue.setAttribute('aria-pressed', String(+cue.dataset.in === beats.in && +cue.dataset.out === beats.out));
  }
  draw(time);
}

function tick() {
  render();
  if (source) frame = requestAnimationFrame(tick);
}

function stop() {
  cancelAnimationFrame(frame);
  if (!source) return;
  offset = position();
  source.onended = null;
  source.stop();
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
  node.connect(audio.destination);
  node.onended = () => {
    source = null;
    offset = buffer.duration;
    cancelAnimationFrame(frame);
    render();
  };
  startedAt = audio.currentTime;
  source = node;
  node.start(0, offset);
  tick();
}

function edit(change) {
  const wasPlaying = Boolean(source);
  stop();
  change();
  if (wasPlaying) start();
  else render();
}

play.addEventListener('click', async () => {
  if (source) {
    stop();
    render();
    return;
  }
  play.disabled = true;
  try {
    await audio.resume();
    start();
  } catch {
    status.textContent = 'Audio playback could not start. Press Play to try again.';
  } finally {
    play.disabled = false;
  }
});
seek.addEventListener('input', () => {
  const requested = Number(seek.value);
  edit(() => {
    offset = requested;
    if (offset < beats.in || offset >= beats.out) repeating = false;
  });
});
loop.addEventListener('click', () => edit(() => { repeating = !repeating; }));
for (const [key, button] of [['in', setIn], ['out', setOut]]) {
  button.addEventListener('click', () => {
    const time = Math.round(position() * 100) / 100;
    if (key === 'in' ? time > beats.out - .15 : time < beats.in + .15) {
      status.textContent = 'Leave at least 0.15 seconds between the in and out points.';
      return;
    }
    edit(() => { beats[key] = time; });
    status.textContent = (key === 'in' ? 'In' : 'Out') + ' point set at ' + stamp(time) + '.';
  });
}
for (const cue of cues) {
  cue.addEventListener('click', () => {
    edit(() => {
      offset = beats.in = Number(cue.dataset.in);
      beats.out = Number(cue.dataset.out);
      repeating = true;
    });
    status.textContent = 'Cue recalled. Loop range ' + stamp(beats.in) + ' to ' + stamp(beats.out) + '.';
  });
}
new ResizeObserver(render).observe(canvas);

async function loadDemo() {
  try {
    const response = await fetch(new URL('./room-tone.flac', import.meta.url));
    if (!response.ok) throw new Error('Audio unavailable');
    audio = new AudioContext();
    buffer = await audio.decodeAudioData(await response.arrayBuffer());
    const channel = buffer.getChannelData(0);
    peaks = Array.from({ length: 180 }, (_, index) => {
      let peak = 0;
      const limit = Math.floor((index + 1) * channel.length / 180);
      for (let i = Math.floor(index * channel.length / 180); i < limit; i++) {
        peak = Math.max(peak, Math.abs(channel[i]));
      }
      return peak;
    });
    seek.max = buffer.duration;
    get('duration').textContent = stamp(buffer.duration);
    for (const control of [play, loop, setIn, setOut, seek, ...cues]) control.disabled = false;
    status.textContent = 'Press Play to hear the loop. Scrub to set your own points.';
    render();
  } catch {
    status.textContent = 'The demo audio couldn’t load. Reload the page to try again.';
  }
}
seek.disabled = true;
loadDemo();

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
