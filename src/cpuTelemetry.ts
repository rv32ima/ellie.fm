// Zero-rerender live RV64GC hardware telemetry bus -> WebGL2 ShaderCanvas.
// Packed into a 32x2 RGBA8 data texture (u_cpu):
//   Row 0 (y=0.25): x0..x31 registers (R=low byte, G=entropy, B=popcount, A=smoothed bit-flip heat)
//   Row 1 (y=0.75): 32-step rolling history (R=mips, G=priv [0=U, 0.5=S, 1=M], B=busy, A=jit flash)

export interface RawCpuTelemetry {
  alive: boolean;
  regs?: Uint8Array;
  mips: number;
  priv: number; // 0=U, 1=S, 3=M
  wfi: boolean;
  pcLo: number;
  pcHi: number;
  jitDelta: number;
}

export interface SmoothedCpuState {
  tex: Uint8Array;
  on: number;
  mips: number;
  priv: number;
  busy: number;
  pc: number;
  jit: number;
}

const TEX_W = 32;
const TEX_H = 2;
const texData = new Uint8Array(TEX_W * TEX_H * 4);
const regHeat = new Float32Array(32);

let targetOn = 0;
let targetMips = 0;
let targetPriv = 0.5;
let targetBusy = 0;
let targetPc = 0;
let jitPeak = 0;
let lastPushMs = 0;

let smoothOn = 0;
let smoothMips = 0;
let smoothPriv = 0.5;
let smoothBusy = 0;
let smoothPc = 0;
let smoothJit = 0;
let histAccum = 0;

function privToNorm(priv: number): number {
  if (priv >= 3) return 1.0; // M-mode (OpenSBI)
  if (priv >= 1) return 0.5; // S-mode (Linux kernel)
  return 0.0; // U-mode (userspace)
}

export function resetCpuTelemetry() {
  targetOn = 0;
  targetMips = 0;
  targetPriv = 0.5;
  targetBusy = 0;
  targetPc = 0;
  jitPeak = 0;
  regHeat.fill(0);
  texData.fill(0);
}

export function pushCpuTelemetry(msg: RawCpuTelemetry) {
  lastPushMs = performance.now();
  if (!msg.alive) {
    targetOn = 0;
    targetMips = 0;
    targetBusy = 0;
    return;
  }
  targetOn = 1;
  // Normalize MIPS onto 0..1 with a gentle log-ish curve so both 2 MIPS typing and 50 MIPS DOOM read clearly
  const m = Math.max(0, msg.mips || 0);
  targetMips = Math.min(1, Math.log1p(m * 0.25) / Math.log1p(55 * 0.25));
  targetPriv = privToNorm(msg.priv | 0);
  targetBusy = msg.wfi ? 0.0 : 1.0;

  // Deterministic 0..1 hash of PC so the radar reflects real code-region jumps (OpenSBI / kernel / userspace)
  const h = (((msg.pcLo >>> 4) ^ (msg.pcHi * 2654435761)) >>> 0) % 65536;
  targetPc = h / 65535;

  if (msg.jitDelta > 0) {
    jitPeak = Math.min(1, jitPeak + Math.min(0.85, 0.22 + msg.jitDelta * 0.08));
  }

  if (msg.regs && msg.regs.length >= 128) {
    for (let i = 0; i < 32; i++) {
      const off = i * 4;
      texData[off + 0] = msg.regs[off + 0];
      texData[off + 1] = msg.regs[off + 1];
      texData[off + 2] = msg.regs[off + 2];
      const flip = msg.regs[off + 3] / 255;
      if (flip > regHeat[i]) regHeat[i] = flip;
    }
  }
}

export function sampleCpuTelemetry(dtSec: number): SmoothedCpuState {
  const dt = Math.max(0.001, Math.min(0.1, dtSec));

  // If the worker hasn't pushed in >350ms while alive, Linux is cleanly sleeping in WFI
  if (targetOn > 0.5 && performance.now() - lastPushMs > 350) {
    targetBusy = 0;
    targetMips = 0;
  }

  const fast = 1 - Math.exp(-dt * 14);
  const med = 1 - Math.exp(-dt * 6);
  const slow = 1 - Math.exp(-dt * 3.5);

  smoothOn += (targetOn - smoothOn) * slow;
  smoothMips += (targetMips - smoothMips) * (targetMips > smoothMips ? fast : med);
  smoothPriv += (targetPriv - smoothPriv) * med;
  smoothBusy += (targetBusy - smoothBusy) * (targetBusy > smoothBusy ? fast : med);
  smoothPc += (targetPc - smoothPc) * fast;

  jitPeak *= Math.exp(-dt * 5.2);
  smoothJit += (jitPeak - smoothJit) * fast;

  // Decay per-register bit-flip glow smoothly at 60fps
  const heatDecay = Math.exp(-dt * 4.5);
  for (let i = 0; i < 32; i++) {
    regHeat[i] *= heatDecay;
    texData[i * 4 + 3] = Math.min(255, Math.round(regHeat[i] * 255));
  }

  // Shift rolling 32-column oscilloscope history (Row 1) every ~45ms
  histAccum += dt;
  if (histAccum >= 0.045) {
    histAccum %= 0.045;
    const row1 = TEX_W * 4;
    texData.copyWithin(row1, row1 + 4, row1 + TEX_W * 4);
    const tail = row1 + (TEX_W - 1) * 4;
    texData[tail + 0] = Math.min(255, Math.round(smoothMips * 255));
    texData[tail + 1] = Math.min(255, Math.round(smoothPriv * 255));
    texData[tail + 2] = Math.min(255, Math.round(smoothBusy * 255));
    texData[tail + 3] = Math.min(255, Math.round(smoothJit * 255));
  }

  return {
    tex: texData,
    on: smoothOn,
    mips: smoothMips,
    priv: smoothPriv,
    busy: smoothBusy,
    pc: smoothPc,
    jit: smoothJit,
  };
}
