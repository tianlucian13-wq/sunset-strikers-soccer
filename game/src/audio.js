// Synthesised sound effects with the Web Audio API: no audio files, nothing
// loaded over the network. Everything is created on the first user gesture;
// muted state lives here and is toggled with M.

export function createAudio() {
  let context = null;
  let muted = false;
  let noiseBuffer = null;

  function ensure() {
    if (context) {
      if (context.state === 'suspended') context.resume().catch(() => {});
      return context;
    }
    try {
      const AC = window.AudioContext ?? window.webkitAudioContext;
      if (!AC) return null;
      context = new AC();
      const len = context.sampleRate * 1;
      noiseBuffer = context.createBuffer(1, len, context.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    } catch {
      context = null;
    }
    return context;
  }

  function tone(freq, dur, type, gain, when = 0, slideTo = null) {
    const ctx = ensure();
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(slideTo, 1), t0 + dur);
    amp.gain.setValueAtTime(gain, t0);
    amp.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(amp).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise(dur, gain, filterFreq, when = 0) {
    const ctx = ensure();
    if (!ctx || muted || !noiseBuffer) return;
    const t0 = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, t0);
    amp.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(filter).connect(amp).connect(ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  return {
    ensure,
    get muted() { return muted; },
    toggleMute() { muted = !muted; return muted; },
    click() { tone(660, 0.07, 'triangle', 0.12); },
    kick(power = 0.8) {
      noise(0.09, 0.25 * power + 0.08, 900);
      tone(150, 0.12, 'sine', 0.3 * power + 0.1, 0, 55);
    },
    pass() { tone(440, 0.06, 'triangle', 0.1, 0, 620); },
    steal() { noise(0.08, 0.18, 1600); },
    save() { tone(520, 0.1, 'square', 0.08, 0, 760); noise(0.12, 0.12, 1200); },
    goal() {
      // Crowd swell plus a little rising arpeggio.
      noise(1.4, 0.22, 2400);
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.16, i * 0.09));
    },
    whistle(blasts = 1) {
      for (let i = 0; i < blasts; i += 1) {
        tone(2350, 0.28, 'square', 0.07, i * 0.38);
        tone(2480, 0.28, 'square', 0.05, i * 0.38);
      }
    },
    fullTime() {
      [0, 0.35, 0.7].forEach((w) => tone(2350, 0.22, 'square', 0.07, w));
    },
  };
}
