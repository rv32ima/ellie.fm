// Tiny zero-dependency Web Audio synth for retro OS error chords, glitch bursts & killswitch chime.

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

// Soft, subtle tactile UI click (gentle filtered sine pop — zero harsh clang).
export function playSoftClick() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(680, now);
  o.frequency.exponentialRampToValueAtTime(320, now + 0.024);
  g.gain.setValueAtTime(0.045, now);
  g.gain.exponentialRampToValueAtTime(0.0008, now + 0.028);
  o.connect(g);
  g.connect(ctx.destination);
  o.start(now);
  o.stop(now + 0.032);
}

// Classic retro OS critical-stop chord (warm slightly detuned saw+tri triad).
export function playErrorChord() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const freqs = [220, 277.18, 329.63, 440];
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.08, now);
  master.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
  master.connect(ctx.destination);

  for (const f of freqs) {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(f, now);
    osc.frequency.exponentialRampToValueAtTime(f * 0.96, now + 0.4);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 0.44);
  }
}

// Sharp digital glitch / encryption burst (wannacry drop!).
export function playGlitchDrop() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Sub-bass downward sweep
  const sub = ctx.createOscillator();
  const subGain = ctx.createGain();
  sub.type = 'sawtooth';
  sub.frequency.setValueAtTime(160, now);
  sub.frequency.exponentialRampToValueAtTime(38, now + 0.55);
  subGain.gain.setValueAtTime(0.11, now);
  subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
  sub.connect(subGain);
  subGain.connect(ctx.destination);
  sub.start(now);
  sub.stop(now + 0.62);

  // Bit-crushed arpeggio static ticks
  const notes = [880, 1244, 622, 1568, 440, 1760];
  notes.forEach((f, idx) => {
    const t = now + idx * 0.045;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.045, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.045);
  });
}

// Quick Geiger-style file-encryption tick.
export function playEncryptTick() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'square';
  o.frequency.setValueAtTime(600 + Math.random() * 1400, now);
  g.gain.setValueAtTime(0.025, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
  o.connect(g);
  g.connect(ctx.destination);
  o.start(now);
  o.stop(now + 0.03);
}

// Triumphant major-9th killswitch chime!
export function playKillswitchChime() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const chord = [523.25, 659.25, 783.99, 987.77, 1174.66];
  chord.forEach((f, i) => {
    const t = now + i * 0.055;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.07, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.68);
  });
}

// Generic WebAudio synth note triggered from Linux /dev/dom0 (virtio-dom).
export function playSynthNote(
  freq = 440,
  duration = 0.14,
  wave: OscillatorType = 'sawtooth',
  gain = 0.065
) {
  const ctx = getCtx();
  if (!ctx) return;
  const safeFreq = Math.max(30, Math.min(8000, Number(freq) || 440));
  const safeDur = Math.max(0.02, Math.min(2.5, Number(duration) || 0.14));
  const safeGain = Math.max(0.005, Math.min(0.22, Number(gain) || 0.065));
  const validWaves: OscillatorType[] = ['sine', 'square', 'sawtooth', 'triangle'];
  const oscType: OscillatorType = validWaves.includes(wave) ? wave : 'sawtooth';

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const filt = ctx.createBiquadFilter();
  const g = ctx.createGain();

  osc.type = oscType;
  osc.frequency.setValueAtTime(safeFreq, now);
  filt.type = 'lowpass';
  filt.frequency.setValueAtTime(Math.min(12000, safeFreq * 6), now);
  filt.frequency.exponentialRampToValueAtTime(Math.max(180, safeFreq * 1.8), now + safeDur);

  g.gain.setValueAtTime(0.0005, now);
  g.gain.linearRampToValueAtTime(safeGain, now + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0008, now + safeDur);

  osc.connect(filt);
  filt.connect(g);
  g.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + safeDur + 0.015);
}
