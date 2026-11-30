// A decorative waveform on the deck display.
const wave = document.getElementById('wave');
for (let index = 0; index < 72; index++) {
  const bar = document.createElement('span');
  const envelope = Math.abs(Math.sin(index * 0.16) * Math.cos(index * 0.41));
  bar.style.height = Math.round(3 + 24 * envelope) + 'px';
  wave.appendChild(bar);
}

const soundToggle = document.getElementById('soundToggle');
let padSound = false;
let audioContext;
let lastTone = -Infinity;

function showSoundPreference(enabled) {
  padSound = enabled;
  soundToggle.setAttribute('aria-pressed', String(enabled));
  soundToggle.textContent = enabled ? 'Pad sound · on' : 'Pad sound · off';
}

chrome.storage.local.get('loopify_pad_sound').then(data => {
  showSoundPreference(data.loopify_pad_sound === true);
});

function playPad(button) {
  if (!padSound || !button.matches('button:enabled') || audioContext?.state !== 'running') return;
  const now = audioContext.currentTime;
  if (now - lastTone < 0.1) return;
  lastTone = now;
  const notes = [261.63, 329.63, 392, 523.25, 493.88, 440];
  const pad = Array.from(document.querySelectorAll('.pads button')).indexOf(button);
  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  osc.frequency.value = notes[Math.max(0, pad)];
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.045, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
  osc.connect(gain).connect(audioContext.destination);
  osc.start(now);
  osc.stop(now + 0.14);
}

soundToggle.addEventListener('click', () => {
  showSoundPreference(!padSound);
  chrome.storage.local.set({loopify_pad_sound: padSound});
  if (padSound) unlockAudio().then(() => playPad(soundToggle));
});

async function unlockAudio() {
  if (!padSound) return;
  audioContext ??= new AudioContext();
  if (audioContext.state === 'suspended') await audioContext.resume();
}

document.addEventListener('pointerdown', unlockAudio);
document.addEventListener('keydown', unlockAudio);
for (const pad of document.querySelectorAll('.pads button')) {
  pad.querySelector('i').setAttribute('aria-hidden', 'true');
  pad.addEventListener('pointerenter', () => playPad(pad));
  pad.addEventListener('focus', () => playPad(pad));
  pad.addEventListener('click', () => playPad(pad));
}
