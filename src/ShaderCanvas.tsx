import { useEffect, useRef } from 'preact/hooks';
import { getActiveAudioLevel } from './sfx';
import { sampleCpuTelemetry } from './cpuTelemetry';

export interface ShaderParams {
  preset: 'bios' | 'rv64' | 'acid' | 'crt' | 'calm';
  glitch: number;
  warp: number;
  scanlines: number;
  speed: number;
  hue: number;
  wannacry: boolean;
  calm: boolean;
  customFrag: string | null;
}

export const DEFAULT_FRAG = `#version 300 es
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_glitch;
uniform float u_warp;
uniform float u_scanlines;
uniform float u_speed;
uniform float u_hue;
uniform float u_wannacry;
uniform float u_bass;
uniform float u_energy;
uniform sampler2D u_cpu;
uniform float u_cpu_on;
uniform float u_cpu_mips;
uniform float u_cpu_priv;
uniform float u_cpu_busy;
uniform float u_cpu_pc;
uniform float u_cpu_jit;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = m * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

vec3 hueShift(vec3 col, float shift) {
  const vec3 k = vec3(0.57735);
  float a = shift * 6.28318;
  float c = cos(a);
  return col * c + cross(k, col) * sin(a) + k * dot(k, col) * (1.0 - c);
}

// Exact ray vs AABB slab intersection returning entry/exit distances and hit normal
bool hitBox(vec3 ro, vec3 invRd, vec3 bMin, vec3 bMax, out float tN, out float tF, out vec3 n) {
  vec3 t0 = (bMin - ro) * invRd;
  vec3 t1 = (bMax - ro) * invRd;
  vec3 tsmall = min(t0, t1);
  vec3 tbig   = max(t0, t1);
  tN = max(max(tsmall.x, tsmall.y), tsmall.z);
  tF = min(min(tbig.x, tbig.y), tbig.z);
  if (tF < max(tN, 0.0)) return false;
  vec3 sgn = -sign(invRd);
  n = vec3(0.0);
  if (tN == tsmall.x)      n.x = sgn.x;
  else if (tN == tsmall.y) n.y = sgn.y;
  else                     n.z = sgn.z;
  return true;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  float aspect = u_res.x / u_res.y;
  float t = u_time * (0.28 + u_speed * 0.85);

  // Optional subtle glitch slice
  float gAmt = u_glitch * 0.35 + u_wannacry * 0.7;
  if (gAmt > 0.06) {
    float band = floor(uv.y * 28.0 + floor(t * 9.0));
    float trig = step(1.0 - gAmt * 0.14, hash21(vec2(band, floor(t * 13.0))));
    uv.x += trig * (hash21(vec2(band, floor(t * 23.0))) - 0.5) * 0.035 * gAmt;
  }

  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 m = (u_mouse - 0.5) * 2.0;

  // Subtle CRT barrel warp
  p *= 1.0 + dot(p, p) * (0.06 * u_warp);

  // Signature palette: deep PS2 abyssal cobalt + catmod ice cyan & soft rose
  vec3 iceCyan    = vec3(0.357, 0.808, 0.980); // #5BCEFA
  vec3 softPink   = vec3(0.961, 0.663, 0.722); // #F5A9B8
  vec3 deepIndigo = vec3(0.09,  0.16,  0.36);
  vec3 gold       = vec3(1.000, 0.785, 0.360);

  vec3 privCol = (u_cpu_priv < 0.5)
    ? mix(softPink, iceCyan, u_cpu_priv * 2.0)
    : mix(iceCyan, gold, (u_cpu_priv - 0.5) * 2.0);
  vec3 accentCol = mix(mix(iceCyan, softPink, 0.34), privCol, u_cpu_on * 0.75);

  // Camera drifting smoothly above the crystal monolith field
  vec3 ro = vec3(t * 0.38 + m.x * 1.1, 4.95 + sin(t * 0.27) * 0.25 + m.y * 0.35, -t * 0.92);
  vec3 fwd = normalize(vec3(0.18 + m.x * 0.14, -0.60 + m.y * 0.10, -0.82));
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, fwd);
  vec3 rd = normalize(fwd * 1.48 + right * p.x + up * p.y);

  // Safe inverse ray direction for analytical slab tests + 2D DDA
  vec3 safeRd = vec3(
    abs(rd.x) < 1e-4 ? (rd.x >= 0.0 ? 1e-4 : -1e-4) : rd.x,
    abs(rd.y) < 1e-4 ? (rd.y >= 0.0 ? 1e-4 : -1e-4) : rd.y,
    abs(rd.z) < 1e-4 ? (rd.z >= 0.0 ? 1e-4 : -1e-4) : rd.z
  );
  vec3 invRd = 1.0 / safeRd;

  // Deep abyssal background + rising mist glow
  float horizonGrad = smoothstep(-0.65, 0.35, rd.y);
  vec3 bg = mix(vec3(0.024, 0.036, 0.082), vec3(0.012, 0.015, 0.030), horizonGrad);
  float mist = fbm(p * 2.6 + vec2(t * 0.08, -t * 0.06));
  float lowerMist = smoothstep(0.32, -0.45, p.y);
  bg += deepIndigo * mist * lowerMist * 0.55;
  bg += accentCol * pow(max(mist, 0.0), 2.4) * lowerMist * (0.16 + u_bass * 0.10 + u_cpu_busy * 0.08);

  // 2D DDA traversal over infinite grid of translucent crystal monolith towers
  const float CELL = 1.75;
  vec2 posXZ = ro.xz / CELL;
  vec2 cell = floor(posXZ);
  vec2 stepXZ = sign(safeRd.xz);
  vec2 tDelta = abs(CELL / safeRd.xz);
  vec2 tMax = ((cell + max(stepXZ, 0.0)) * CELL - ro.xz) / safeRd.xz;

  vec3 accum = vec3(0.0);
  float trans = 1.0;

  // Key lights: overhead cool-blue BIOS zenith + soft rose-tinted rim
  vec3 lightDir1 = normalize(vec3(-0.35, 0.85, 0.40));
  vec3 lightDir2 = normalize(vec3(0.65, 0.25, -0.70));

  for (int i = 0; i < 24; i++) {
    vec2 rnd = hash22(cell);
    // Leave open abyssal channels between monolith clusters (~30% empty)
    if (rnd.x > 0.30) {
      float regIdx = fract(rnd.x * 13.7 + rnd.y * 7.3);
      vec4 cpuReg = texture(u_cpu, vec2(regIdx, 0.25));

      float halfW = mix(0.24, 0.50, rnd.y) * CELL * 0.5;
      vec2 jitter = (hash22(cell + 19.3) - 0.5) * (CELL - halfW * 2.0) * 0.55;
      vec2 center = (cell + 0.5) * CELL + jitter;

      // Keep monolith geometry serene and monumental (no sudden height popping)
      float breath = sin(t * (0.28 + rnd.y * 0.32) + rnd.x * 6.28318) * 0.16;
      float topY = mix(0.45, 3.25, pow(max(rnd.x, 0.0), 1.35)) + breath;

      vec3 bMin = vec3(center.x - halfW, -8.0, center.y - halfW);
      vec3 bMax = vec3(center.x + halfW, topY, center.y + halfW);

      float tN, tF;
      vec3 n;
      if (hitBox(ro, invRd, bMin, bMax, tN, tF, n) && tN > 0.0) {
        vec3 hp = ro + rd * tN;
        float thick = clamp(tF - tN, 0.02, 4.0);
        float distFade = exp(-tN * 0.068);

        // Fresnel glass edge reflection + bevel hairline highlight
        float ndv = abs(dot(rd, n));
        float fres = pow(max(1.0 - ndv, 0.0), 3.0);

        vec3 rel = (hp - 0.5 * (bMin + bMax)) / max(0.5 * (bMax - bMin), vec3(1e-4));
        float edgeDist = 1.0;
        if (abs(n.y) > 0.5) {
          edgeDist = 1.0 - max(abs(rel.x), abs(rel.z));
        } else if (abs(n.x) > 0.5) {
          edgeDist = min(1.0 - abs(rel.z), (topY - hp.y) / max(halfW * 2.0, 0.1));
        } else {
          edgeDist = min(1.0 - abs(rel.x), (topY - hp.y) / max(halfW * 2.0, 0.1));
        }
        float bevel = smoothstep(0.085, 0.0, max(edgeDist, 0.0));

        // Vertical depth fade inside each monolith (bright icy cap fading into cobalt abyss)
        float heightFade = smoothstep(-2.4, topY, hp.y);
        float capGlow = smoothstep(topY - 0.95, topY, hp.y);

        // Specular reflection on crystal faces
        vec3 refl = reflect(rd, n);
        float spec1 = pow(max(dot(refl, lightDir1), 0.0), 22.0);
        float spec2 = pow(max(dot(refl, lightDir2), 0.0), 14.0);

        // Subtle refractive caustic shimmer on top caps
        float caust = 0.0;
        if (n.y > 0.5) {
          caust = pow(max(vnoise(hp.xz * 2.8 + vec2(t * 0.4, -t * 0.3)), 0.0), 2.2);
        }

        // Per-monolith tint: deep sapphire glass + gentle internal luminescence from CPU regs
        float tintSel = hash21(cell + 7.1);
        vec3 towerTint = mix(iceCyan, softPink, smoothstep(0.62, 0.95, tintSel));
        towerTint = mix(towerTint, privCol, u_cpu_on * (0.18 + 0.35 * cpuReg.a));

        vec3 glassCol = mix(vec3(0.035, 0.068, 0.16), deepIndigo * 1.45, heightFade);
        glassCol += towerTint * (0.22 * fres + 0.18 * capGlow + 0.24 * caust);
        glassCol += mix(iceCyan, vec3(1.0), 0.55) * (bevel * 0.55 + spec1 * 0.65);
        glassCol += softPink * spec2 * 0.34;
        glassCol += towerTint * cpuReg.a * u_cpu_on * 0.24 * capGlow;

        // Beer-Lambert glass opacity: translucent center, luminous reflective rims
        float alpha = clamp(0.18 + 0.48 * fres + 0.24 * (1.0 - exp(-thick * 0.75)) + 0.22 * bevel, 0.0, 0.86);
        alpha *= distFade;

        accum += trans * glassCol * alpha;
        trans *= (1.0 - alpha * 0.78);
        if (trans < 0.04) break;
      }
    }

    // Advance 2D DDA to next cell
    if (tMax.x < tMax.y) {
      tMax.x += tDelta.x;
      cell.x += stepXZ.x;
    } else {
      tMax.y += tDelta.y;
      cell.y += stepXZ.y;
    }
  }

  vec3 col = accum + trans * bg;

  // Iconic PS2 BIOS orbiting luminous wisps / crystal orbs (subtle & hypnotic in center sky)
  vec3 orbGlow = vec3(0.0);
  for (int j = 0; j < 6; j++) {
    float fj = float(j);
    float ang = t * (0.48 + fj * 0.07) + fj * 1.0472;
    float rad = 0.26 + 0.07 * sin(t * 0.55 + fj * 1.9);
    vec2 op = vec2(cos(ang) * rad * 1.35, sin(ang * 1.25 + fj) * rad * 0.55 + 0.08);
    op += m * 0.06;
    float d = length(p - op);
    float core = exp(-d * 34.0) * 0.55;
    float halo = exp(-d * 9.5) * 0.16;
    vec3 oCol = mix(iceCyan, softPink, 0.5 + 0.5 * sin(fj * 1.7 + t * 0.4));
    oCol = mix(oCol, privCol, u_cpu_on * 0.45);
    orbGlow += (mix(oCol, vec3(1.0), 0.55) * core + oCol * halo) * (0.85 + u_bass * 0.35 + u_cpu_jit * 0.35);
  }
  col += orbGlow;

  // Subtle horizontal abyss light veil
  float veil = exp(-abs(p.y + 0.10) * 4.5) * (0.10 + 0.06 * mist);
  col += mix(deepIndigo, accentCol, 0.45) * veil;

  // Optional hue rotation & crimson panic tint
  if (abs(u_hue) > 0.001) {
    col = hueShift(col, u_hue);
  }
  if (u_wannacry > 0.01) {
    col = mix(col, col * vec3(1.6, 0.22, 0.35) + vec3(0.18, 0.02, 0.05), u_wannacry);
  }

  // Subtle CRT scanlines + soft vignette + anti-banding dither
  float scan = sin(gl_FragCoord.y * 3.14159) * 0.5 + 0.5;
  col *= 1.0 - u_scanlines * 0.11 * scan;
  col *= 1.0 - 0.26 * dot(uv - 0.5, uv - 0.5);

  // Smooth filmic rolloff so speculars glow cleanly without harsh clipping
  col = col / (col + vec3(0.85)) * 1.28;
  col += (hash21(gl_FragCoord.xy + fract(u_time)) - 0.5) / 255.0;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const RV64_FRAG = `#version 300 es
precision highp float;

uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_glitch;
uniform float u_scanlines;
uniform float u_hue;
uniform float u_wannacry;
uniform sampler2D u_cpu;
uniform float u_cpu_on;
uniform float u_cpu_mips;
uniform float u_cpu_priv;
uniform float u_cpu_busy;
uniform float u_cpu_pc;
uniform float u_cpu_jit;

out vec4 fragColor;

vec3 privColor(float pr) {
  vec3 pink = vec3(0.961, 0.663, 0.722); // U-mode userspace
  vec3 cyan = vec3(0.357, 0.808, 0.980); // S-mode Linux kernel
  vec3 gold = vec3(1.000, 0.785, 0.360); // M-mode OpenSBI
  return (pr < 0.5) ? mix(pink, cyan, pr * 2.0) : mix(cyan, gold, (pr - 0.5) * 2.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec3 pCol = privColor(u_cpu_priv);

  // Dark logic-analyzer obsidian grid
  vec3 col = vec3(0.030, 0.032, 0.044);
  float gx = smoothstep(0.985, 1.0, fract(uv.x * 32.0));
  float gy = smoothstep(0.982, 1.0, fract(uv.y * 16.0));
  col += vec3(0.045, 0.050, 0.072) * (gx + gy);

  // 1. UPPER BAND (y 0.64..0.90): Live 32-sample scrolling MIPS + Privilege oscilloscope
  if (uv.y >= 0.64 && uv.y <= 0.90) {
    float ly = (uv.y - 0.64) / 0.26;
    float hx = floor(uv.x * 32.0);
    vec4 hs = texture(u_cpu, vec2((hx + 0.5) / 32.0, 0.75));
    vec3 hc = privColor(hs.g);
    float sig = mix(0.12 + 0.05 * sin(uv.x * 16.0 - u_time * 1.4), 0.08 + hs.r * 0.84, u_cpu_on);
    float fill = step(ly, sig) * (0.14 + 0.22 * (ly / max(sig, 0.01)));
    float trace = exp(-abs(ly - sig) * 42.0);
    float jitSpike = hs.a * step(0.15, fract(uv.x * 32.0)) * step(fract(uv.x * 32.0), 0.85);
    col += hc * fill;
    col += mix(hc, vec3(1.0), 0.35) * trace * (0.55 + 0.45 * u_cpu_on);
    col += vec3(1.0, 0.92, 0.96) * jitSpike * 0.28 * u_cpu_on;
  }

  // 2. MIDDLE BAND (y 0.24..0.58): Live 32x8 RV64GC Register Die Matrix (x0..x31)
  if (uv.y >= 0.24 && uv.y <= 0.58) {
    float ly = (uv.y - 0.24) / 0.34;
    float colIdx = floor(uv.x * 32.0);
    float cellX = fract(uv.x * 32.0);
    float rowIdx = floor(ly * 8.0);
    float cellY = fract(ly * 8.0);
    float pad = step(0.14, cellX) * step(cellX, 0.86) * step(0.16, cellY) * step(cellY, 0.84);

    vec4 reg = texture(u_cpu, vec2((colIdx + 0.5) / 32.0, 0.25));
    // Extract individual bits from R (low byte) & G (high entropy)
    float byteVal = (rowIdx < 4.0) ? floor(reg.r * 255.0 + 0.5) : floor(reg.g * 255.0 + 0.5);
    float bitShift = mod(rowIdx, 4.0) * 2.0;
    float bitOn = mod(floor(byteVal / pow(2.0, bitShift)), 2.0);

    float standby = 0.08 + 0.05 * sin(colIdx * 0.45 + rowIdx * 0.7 - u_time * 1.2);
    float liveBit = bitOn * (0.28 + 0.45 * reg.b) + reg.a * 0.78;
    float lum = mix(standby, liveBit, u_cpu_on);
    vec3 cellCol = mix(pCol * 0.65, mix(pCol, vec3(1.0), 0.55), reg.a);
    col += cellCol * lum * pad;
    col += vec3(0.06, 0.07, 0.10) * pad * (1.0 - lum * 0.5);
  }

  // 3. LOWER BAND (y 0.08..0.19): Live PC Address Bus Radar + JIT Compile Shockwave
  if (uv.y >= 0.08 && uv.y <= 0.19) {
    float ly = (uv.y - 0.08) / 0.11;
    float pcPos = mix(0.5 + 0.35 * sin(u_time * 0.5), u_cpu_pc, u_cpu_on);
    float head = exp(-abs(uv.x - pcPos) * 26.0);
    float rail = exp(-abs(ly - 0.5) * 22.0);
    col += pCol * rail * (0.16 + 0.65 * head * (0.35 + 0.65 * u_cpu_busy));
    col += vec3(1.0) * exp(-abs(uv.x - pcPos) * 140.0) * rail * u_cpu_on;
    col += mix(pCol, vec3(1.0), 0.5) * u_cpu_jit * 0.32 * rail;
  }

  // Band divider hairlines
  float div = exp(-abs(uv.y - 0.64) * 260.0) + exp(-abs(uv.y - 0.58) * 260.0) + exp(-abs(uv.y - 0.24) * 260.0);
  col += (vec3(0.18, 0.20, 0.28) + pCol * 0.22 * u_cpu_on) * div * 0.7;

  if (u_wannacry > 0.01) {
    col = mix(col, col * vec3(1.6, 0.22, 0.35) + vec3(0.20, 0.02, 0.05), u_wannacry);
  }

  float scan = sin(gl_FragCoord.y * 3.14159) * 0.5 + 0.5;
  col *= (1.0 - u_scanlines * 0.16 * scan);
  col *= 1.0 - 0.30 * dot(uv - 0.5, uv - 0.5);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const SHADER_PRESETS: Record<'bios' | 'rv64' | 'acid' | 'crt' | 'calm', string> = {
  bios: DEFAULT_FRAG,
  rv64: RV64_FRAG,
  acid: `#version 300 es
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_glitch;
uniform float u_speed;
uniform float u_hue;
uniform float u_wannacry;
out vec4 fragColor;
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
  float t = u_time * (0.5 + u_speed * 1.6);
  vec2 m = (u_mouse - 0.5) * 0.6;
  uv -= m * 0.35;
  float r = length(uv);
  float a = atan(uv.y, uv.x);
  float spiral = sin(12.0 / (r + 0.12) - t * 4.0 + a * 4.0);
  float rings = cos(r * 22.0 - t * 3.0 + sin(a * 6.0));
  float v = smoothstep(-0.4, 0.9, (spiral + rings) * 0.5);
  vec3 c1 = vec3(0.96, 0.66, 0.72);
  vec3 c2 = vec3(0.36, 0.81, 0.98);
  vec3 c3 = vec3(0.74, 0.58, 0.98);
  vec3 col = mix(vec3(0.04, 0.04, 0.06), mix(mix(c1, c2, v), c3, sin(t + r * 5.0) * 0.5 + 0.5), v * 0.42);
  col = mix(col, vec3(0.7, 0.08, 0.18), u_wannacry * 0.45);
  col += sin(gl_FragCoord.y * 2.0 + t * 12.0) * 0.06 * u_glitch;
  fragColor = vec4(col, 1.0);
}
`,
  crt: `#version 300 es
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_scanlines;
uniform float u_wannacry;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec2 p = uv - 0.5;
  float v = 1.0 - dot(p, p) * 0.8;
  float scan = sin(gl_FragCoord.y * 2.4) * 0.5 + 0.5;
  float roll = exp(-abs(fract(uv.y - u_time * 0.07) - 0.5) * 18.0);
  vec3 base = vec3(0.05, 0.055, 0.07) + vec3(0.08, 0.05, 0.07) * roll;
  base = mix(base, vec3(0.22, 0.03, 0.05), u_wannacry * 0.6);
  base *= (1.0 - 0.25 * u_scanlines * scan) * v;
  fragColor = vec4(base, 1.0);
}
`,
  calm: `#version 300 es
precision highp float;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.051, 0.051, 0.059, 1.0);
}
`,
};

const VERT_SRC = `#version 300 es
in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

interface Props {
  params: ShaderParams;
  onCompileStatus?: (err: string | null) => void;
}

export function ShaderCanvas({ params, onCompileStatus }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const progRef = useRef<WebGLProgram | null>(null);
  const glRef = useRef<WebGL2RenderingContext | null>(null);
  const mouseRef = useRef<[number, number]>([0.5, 0.5]);
  const calmRenderedRef = useRef(false);

  const compileShader = (gl: WebGL2RenderingContext, fragSrc: string) => {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s) || 'shader compile error';
        gl.deleteShader(s);
        throw new Error(log);
      }
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'link error';
      gl.deleteProgram(prog);
      throw new Error(log);
    }
    return prog;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl) return;
    glRef.current = gl;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    // 32x2 RGBA8 data texture carrying live RV64GC register + history telemetry (u_cpu)
    const cpuTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cpuTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 32, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(32 * 2 * 4));

    const onMove = (e: PointerEvent) => {
      mouseRef.current = [
        e.clientX / Math.max(1, window.innerWidth),
        1.0 - e.clientY / Math.max(1, window.innerHeight),
      ];
    };
    window.addEventListener('pointermove', onMove, { passive: true });

    let raf = 0;
    let frameParity = 0;
    const t0 = performance.now();
    let lastTs = t0;
    const render = () => {
      raf = requestAnimationFrame(render);
      const now = performance.now();
      const dtSec = (now - lastTs) / 1000;
      lastTs = now;
      const p = paramsRef.current;
      const isMobile = window.innerWidth < 768;
      // On mobile, run background WebGL2 shader at 30fps and half scale so the phone SoC
      // doesn't burn thermal budget competing with the RV64GC WASM VM worker.
      if (isMobile && !p.calm && (frameParity++ & 1) === 1) return;
      const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      const scale = isMobile ? 0.5 : 0.75;
      const w = Math.max(1, Math.floor(window.innerWidth * dpr * scale));
      const h = Math.max(1, Math.floor(window.innerHeight * dpr * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        calmRenderedRef.current = false;
      }
      if (p.calm && calmRenderedRef.current) return;
      const prog = progRef.current;
      if (!prog) return;
      calmRenderedRef.current = p.calm;

      gl.viewport(0, 0, w, h);
      gl.useProgram(prog);

      const posLoc = gl.getAttribLocation(prog, 'a_pos');
      gl.enableVertexAttribArray(posLoc);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      const t = p.calm ? 0 : (performance.now() - t0) / 1000;
      const set1f = (n: string, v: number) => {
        const l = gl.getUniformLocation(prog, n);
        if (l) gl.uniform1f(l, v);
      };
      const set2f = (n: string, a: number, b: number) => {
        const l = gl.getUniformLocation(prog, n);
        if (l) gl.uniform2f(l, a, b);
      };

      set2f('u_res', w, h);
      set1f('u_time', t);
      set2f('u_mouse', mouseRef.current[0], mouseRef.current[1]);
      set1f('u_glitch', p.calm ? 0 : p.glitch);
      set1f('u_warp', p.calm ? 0 : p.warp);
      set1f('u_scanlines', p.calm ? 0 : p.scanlines);
      set1f('u_speed', p.calm ? 0 : p.speed);
      set1f('u_hue', p.hue);
      const aud = p.calm ? { bass: 0, energy: 0 } : getActiveAudioLevel();
      set1f('u_wannacry', p.calm ? 0 : (p.wannacry ? 1.0 : 0.0));
      set1f('u_bass', aud.bass);
      set1f('u_energy', aud.energy);

      const cpu = sampleCpuTelemetry(dtSec);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cpuTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 32, 2, gl.RGBA, gl.UNSIGNED_BYTE, cpu.tex);
      const cpuTexLoc = gl.getUniformLocation(prog, 'u_cpu');
      if (cpuTexLoc) gl.uniform1i(cpuTexLoc, 0);
      set1f('u_cpu_on', cpu.on);
      set1f('u_cpu_mips', cpu.mips);
      set1f('u_cpu_priv', cpu.priv);
      set1f('u_cpu_busy', cpu.busy);
      set1f('u_cpu_pc', cpu.pc);
      set1f('u_cpu_jit', cpu.jit);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      if (progRef.current) gl.deleteProgram(progRef.current);
      if (cpuTex) gl.deleteTexture(cpuTex);
      gl.deleteBuffer(buf);
    };
  }, []);

  // Recompile whenever preset, calm, or customFrag changes
  useEffect(() => {
    const gl = glRef.current;
    if (!gl) return;
    const src = params.calm
      ? SHADER_PRESETS.calm
      : (params.customFrag ?? SHADER_PRESETS[params.preset] ?? DEFAULT_FRAG);
    try {
      const next = compileShader(gl, src);
      if (progRef.current) gl.deleteProgram(progRef.current);
      progRef.current = next;
      calmRenderedRef.current = false;
      onCompileStatus?.(null);
    } catch (e) {
      onCompileStatus?.(String(e));
    }
  }, [params.preset, params.calm, params.customFrag]);

  return (
    <canvas
      ref={canvasRef}
      className="shader-bg"
      aria-hidden="true"
    />
  );
}
