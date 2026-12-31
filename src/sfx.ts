// Tiny zero-dependency Web Audio synth for retro OS error chords, glitch bursts & killswitch chime.
import { isSafeVdomMediaUrl } from './netSafety';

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

// Streaming guest-decoded s16le PCM playback over /dev/dom0 ("VDB\x01" kind=2/3).
interface PCMStreamState {
  nextTime: number;
  nodes: Set<AudioBufferSourceNode>;
  gain: GainNode;
}

const vdomStreams = new Map<number, PCMStreamState>();

function getOrCreateStream(ctx: AudioContext, clientId: number): PCMStreamState {
  let st = vdomStreams.get(clientId);
  if (!st) {
    const gain = ctx.createGain();
    gain.gain.value = 0.72;
    gain.connect(ctx.destination);
    st = { nextTime: 0, nodes: new Set(), gain };
    vdomStreams.set(clientId, st);
  }
  return st;
}

export function pushVDOMAudioPCM(
  clientId: number,
  sampleRate: number,
  channels: number,
  pcmBytes: Uint8Array
) {
  const ctx = getCtx();
  if (!ctx) return;
  const ch = channels === 2 ? 2 : 1;
  const sr = Math.max(8000, Math.min(48000, sampleRate || 22050));
  const totalSamples = Math.floor(pcmBytes.byteLength / 2);
  const frameCount = Math.floor(totalSamples / ch);
  if (frameCount <= 0) return;

  const st = getOrCreateStream(ctx, clientId);
  const now = ctx.currentTime;
  if (st.nextTime < now + 0.01) {
    st.nextTime = now + 0.09;
  } else if (st.nextTime > now + 0.45) {
    return;
  }

  const audioBuf = ctx.createBuffer(ch, frameCount, sr);
  const dv = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  if (ch === 1) {
    const dst = audioBuf.getChannelData(0);
    for (let i = 0; i < frameCount; i++) {
      dst[i] = dv.getInt16(i * 2, true) / 32768;
    }
  } else {
    const l = audioBuf.getChannelData(0);
    const r = audioBuf.getChannelData(1);
    for (let i = 0; i < frameCount; i++) {
      l[i] = dv.getInt16(i * 4, true) / 32768;
      r[i] = dv.getInt16(i * 4 + 2, true) / 32768;
    }
  }

  const src = ctx.createBufferSource();
  src.buffer = audioBuf;
  src.connect(st.gain);
  st.nodes.add(src);
  src.onended = () => {
    st.nodes.delete(src);
  };
  src.start(st.nextTime);
  st.nextTime += frameCount / sr;
}

export function ctrlVDOMAudio(clientId: number, cmd: number) {
  const st = vdomStreams.get(clientId);
  if (!st) return;
  if (cmd === 0 || cmd === 1) {
    for (const node of st.nodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {}
    }
    st.nodes.clear();
    st.nextTime = 0;
  }
}

export function stopAllVDOMAudio() {
  for (const cid of Array.from(vdomStreams.keys())) {
    ctrlVDOMAudio(cid, 0);
  }
  for (const cid of Array.from(vdomMediaPlayers.keys())) {
    stopVDOMMedia(cid);
  }
}

// Generic WebAudio MediaElement + AnalyserNode player driven by /dev/dom0.
// Emits 30Hz { ms, bass, mid, high, peak, paused, ended } telemetry back to Linux
// and exposes 60fps audio reactivity (u_bass, u_energy) to ShaderCanvas!
export interface VDOMMediaTelemetry {
  ms: number;
  durationMs: number;
  bass: number;
  mid: number;
  high: number;
  peak: number;
  paused: boolean;
  ended: boolean;
}

interface MediaPlayerState {
  el: HTMLAudioElement;
  src: MediaElementAudioSourceNode | null;
  analyser: AnalyserNode | null;
  bins: Uint8Array<ArrayBuffer>;
  timer: number;
  stopRaf: () => void;
  onTelemetry: (t: VDOMMediaTelemetry) => void;
}

const vdomMediaPlayers = new Map<number, MediaPlayerState>();
let activeAnalyser: { analyser: AnalyserNode; bins: Uint8Array<ArrayBuffer>; el: HTMLAudioElement } | null = null;

function sampleBands(analyser: AnalyserNode, bins: Uint8Array<ArrayBuffer>) {
  analyser.getByteFrequencyData(bins);
  // fftSize=128 => 64 bins (~0..22kHz, ~344Hz/bin)
  let bass = 0;
  for (let i = 0; i < 4; i++) bass += bins[i];
  bass = Math.round(bass / 4);

  let mid = 0;
  for (let i = 4; i < 18; i++) mid += bins[i];
  mid = Math.round(mid / 14);

  let high = 0;
  for (let i = 18; i < 48; i++) high += bins[i];
  high = Math.round(high / 30);

  let peak = 0;
  for (let i = 0; i < 48; i++) {
    if (bins[i] > peak) peak = bins[i];
  }
  return { bass, mid, high, peak };
}

export function getActiveAudioLevel(): { bass: number; energy: number } {
  if (!activeAnalyser || activeAnalyser.el.paused || activeAnalyser.el.ended) {
    return { bass: 0, energy: 0 };
  }
  const { bass, mid, high } = sampleBands(activeAnalyser.analyser, activeAnalyser.bins);
  return {
    bass: bass / 255,
    energy: (bass * 0.5 + mid * 0.32 + high * 0.18) / 255,
  };
}

export function playVDOMMedia(
  clientId: number,
  url: string,
  onTelemetry: (t: VDOMMediaTelemetry) => void
) {
  stopVDOMMedia(clientId);
  if (!isSafeVdomMediaUrl(url)) return;

  const el = new Audio(url);
  el.preload = 'auto';
  el.crossOrigin = 'anonymous';

  const ctx = getCtx();
  let src: MediaElementAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  const bins = new Uint8Array(new ArrayBuffer(64));

  if (ctx) {
    try {
      src = ctx.createMediaElementSource(el);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      activeAnalyser = { analyser, bins, el };
    } catch {
      // Fallback to plain HTMLAudioElement playback if MediaElementSource fails
    }
  }

  const emit = (ended = false) => {
    const b = analyser && !el.paused && !ended ? sampleBands(analyser, bins) : { bass: 0, mid: 0, high: 0, peak: 0 };
    onTelemetry({
      ms: Math.round((el.currentTime || 0) * 1000),
      durationMs: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : 0,
      bass: b.bass,
      mid: b.mid,
      high: b.high,
      peak: b.peak,
      paused: el.paused,
      ended,
    });
  };

  let rafId = 0;
  let stopped = false;
  let lastEmit = 0;
  const tick = (now: number) => {
    if (stopped) return;
    rafId = requestAnimationFrame(tick);
    const minInterval = window.innerWidth < 768 ? 30 : 15;
    if (!el.paused && !el.ended && now - lastEmit >= minInterval) {
      lastEmit = now;
      emit(false);
    }
  };
  rafId = requestAnimationFrame(tick);

  // Backup low-rate timer so backgrounded tabs still advance audio telemetry
  const timer = window.setInterval(() => {
    if (!stopped && document.hidden && !el.paused && !el.ended) emit(false);
  }, 120);

  el.addEventListener('ended', () => {
    emit(true);
  });

  vdomMediaPlayers.set(clientId, {
    el,
    src,
    analyser,
    bins,
    timer,
    stopRaf: () => {
      stopped = true;
      cancelAnimationFrame(rafId);
    },
    onTelemetry,
  });
  el.play().catch(() => {
    emit(false);
  });
}

export function ctrlVDOMMedia(clientId: number, action: string, ms?: number) {
  const st = vdomMediaPlayers.get(clientId);
  if (!st) return;
  if (action === 'mediaPause') {
    st.el.pause();
  } else if (action === 'mediaResume') {
    getCtx();
    st.el.play().catch(() => {});
  } else if (action === 'mediaSeek' && typeof ms === 'number' && Number.isFinite(ms)) {
    st.el.currentTime = Math.max(0, ms / 1000);
  } else if (action === 'mediaStop') {
    stopVDOMMedia(clientId);
  }
}

export function stopVDOMMedia(clientId: number) {
  const st = vdomMediaPlayers.get(clientId);
  if (!st) return;
  vdomMediaPlayers.delete(clientId);
  st.stopRaf();
  window.clearInterval(st.timer);
  try {
    st.el.pause();
    st.el.src = '';
    st.el.load();
  } catch {}
  try {
    st.src?.disconnect();
    st.analyser?.disconnect();
  } catch {}
  if (activeAnalyser && activeAnalyser.el === st.el) {
    activeAnalyser = null;
  }
}
