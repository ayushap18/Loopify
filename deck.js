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

function playPad(button, pressed = false) {
  if (!padSound || !button.matches('button:enabled') || audioContext?.state !== 'running') return;
  const now = audioContext.currentTime;
  if (!pressed && now - lastTone < 0.14) return;
  lastTone = now;
  const notes = [293.66, 392, 440, 220, 523.25];
  const pad = Array.from(document.querySelectorAll('.pads button')).indexOf(button);
  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  osc.type = pressed ? 'triangle' : 'sine';
  const end = now + (pressed ? 0.085 : 0.045);
  osc.frequency.value = notes[Math.max(0, pad)];
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(pressed ? 0.034 : 0.015, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(gain).connect(audioContext.destination);
  osc.start(now);
  osc.stop(end + 0.005);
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
  pad.addEventListener('pointerenter', () => playPad(pad));
  pad.addEventListener('focus', () => playPad(pad));
  pad.addEventListener('click', () => playPad(pad, true));
}
