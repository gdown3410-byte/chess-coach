// Tiny synthesized sound effects (no audio files needed).
let ctx;
let enabled = true;
export const setSound = (on) => { enabled = on; };

function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function knock(t, freq, gain, dur = 0.07) {
  const c = ac();
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = 1.4;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(c.destination);
  src.start(c.currentTime + t);
}

function tone(t, freq, dur, gain = 0.08, type = 'sine') {
  const c = ac();
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, c.currentTime + t);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + t + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + t);
  o.stop(c.currentTime + t + dur + 0.02);
}

export function playSound(kind) {
  if (!enabled) return;
  try {
    switch (kind) {
      case 'move': knock(0, 900, 1.6); break;
      case 'capture': knock(0, 700, 2.2, 0.09); knock(0.045, 1300, 1.2); break;
      case 'castle': knock(0, 900, 1.5); knock(0.09, 900, 1.5); break;
      case 'check': knock(0, 900, 1.4); tone(0.02, 880, 0.18, 0.05, 'triangle'); break;
      case 'promote': knock(0, 900, 1.5); tone(0.03, 660, 0.12, 0.05); tone(0.1, 990, 0.18, 0.05); break;
      case 'illegal': tone(0, 160, 0.15, 0.06, 'square'); break;
      case 'end': [523, 659, 784].forEach((f, i) => tone(i * 0.09, f, 0.5, 0.06)); break;
      case 'good': tone(0, 784, 0.12, 0.04); tone(0.08, 1046, 0.2, 0.04); break;
      case 'bad': tone(0, 330, 0.18, 0.05, 'triangle'); tone(0.1, 262, 0.25, 0.05, 'triangle'); break;
      default: break;
    }
  } catch { /* audio not available */ }
}
