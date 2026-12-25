import { useEffect, useRef } from 'preact/hooks';
import { getActiveAudioLevel } from './sfx';
import { sampleCpuTelemetry } from './cpuTelemetry';

export interface ShaderParams {
  preset: 'bios' | 'seattle' | 'rv64' | 'acid' | 'crt' | 'calm';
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

export const SEATTLE_FRAG = `#version 300 es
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

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = m * p * 2.02 + vec2(13.7, 29.3);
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

float bayer4x4(ivec2 p) {
  int x = p.x & 3;
  int y = p.y & 3;
  const float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[y * 4 + x] + 0.5) / 16.0;
}

// Evaluate lit office windows inside a building facade
vec3 evalWindows(vec2 p, float bId, float hNorm, float t, vec3 privCol, float density) {
  vec2 cell = floor(p * vec2(140.0, 115.0));
  vec2 f = fract(p * vec2(140.0, 115.0));
  if (f.x < 0.24 || f.x > 0.78 || f.y < 0.28 || f.y > 0.76) return vec3(0.0);

  float r = hash21(cell + vec2(bId * 17.3, 4.1));
  float floorLit = hash11(cell.y * 0.73 + bId * 11.1);
  // Occasional late-night lit floor band + scattered 2am offices
  float thresh = (floorLit > 0.84) ? (1.0 - density * 2.4) : (1.0 - density);
  if (r < thresh) return vec3(0.0);

  float kind = hash21(cell + vec2(31.7, bId * 5.9));
  vec3 warmAmber = vec3(0.96, 0.76, 0.48);
  vec3 coolCyan  = vec3(0.42, 0.84, 0.99);
  vec3 softRose  = vec3(0.96, 0.65, 0.73);
  vec3 wCol = (kind < 0.62) ? warmAmber : ((kind < 0.86) ? coolCyan : softRose);

  // Very gentle, cozy live RV64GC activity shimmer on a handful of 2am hacker lofts
  float regSlot = hash21(cell + 9.2);
  float regGlow = texture(u_cpu, vec2(regSlot, 0.25)).a;
  if (u_cpu_on > 0.5 && kind > 0.80) {
    wCol = mix(wCol, privCol, 0.45);
  }
  float dim = 0.65 + 0.35 * hash21(cell + 2.7);
  dim *= 0.88 + 0.24 * regGlow * u_cpu_on;
  // Slightly dimmer near street haze
  dim *= mix(0.75, 1.05, clamp(hNorm, 0.0, 1.0));
  return wCol * dim;
}

// Helper for drawing a downtown skyscraper with facade shading + crisp 2am window grid
void drawTower(
  inout vec3 col, float x, float y, float cx, float hw, float topY,
  float bId, vec3 baseCol, vec3 topCol, vec3 rimL, vec3 rimR,
  float winDens, float t, vec3 privCol
) {
  float dx = x - cx;
  if (abs(dx) < hw && y < topY) {
    float hn = clamp(y / max(topY, 0.01), 0.0, 1.0);
    vec3 body = mix(baseCol, topCol, hn);
    if (dx < -hw + 0.003) body += rimL;
    if (dx >  hw - 0.003) body += rimR;
    if (topY - y < 0.004) body += (rimL + rimR) * 0.6;
    col = body + evalWindows(vec2(dx * 0.85, y * 0.92), bId, hn, t, privCol, winDens);
  }
}

void main() {
  // Crisp virtual pixel grid (~260-270p on desktop; 1px on already-half-scale mobile canvas)
  float pxSize = max(1.0, floor(min(u_res.x, u_res.y) / 260.0));
  vec2 vres = max(floor(u_res / pxSize), vec2(1.0));
  vec2 pix = floor(gl_FragCoord.xy / pxSize);
  vec2 uv = (pix + 0.5) / vres;
  float aspect = vres.x / vres.y;
  float t = u_time * (0.35 + u_speed * 0.90);

  // Subtle CRT barrel warp if user dials u_warp up
  vec2 centered = uv - 0.5;
  uv = 0.5 + centered * (1.0 + dot(centered, centered) * (0.05 * u_warp));

  // Optional glitch scan slice
  float gAmt = u_glitch * 0.35 + u_wannacry * 0.7;
  if (gAmt > 0.06) {
    float band = floor(uv.y * 32.0 + floor(t * 9.0));
    float trig = step(1.0 - gAmt * 0.14, hash21(vec2(band, floor(t * 13.0))));
    uv.x += trig * (hash21(vec2(band, floor(t * 23.0))) - 0.5) * 0.04 * gAmt;
  }

  // Responsive framing: identical on desktop (aspect >= 1.30); on narrow/portrait phones,
  // uniformly zoom out (preserving true 1:1 proportions!) & pan toward Space Needle + Downtown
  float narrow = smoothstep(1.30, 0.50, aspect);
  float zoom   = mix(1.0, 1.50, narrow);
  float panX   = mix(0.0, -0.34, narrow);
  float sx = (uv.x - 0.5) * aspect * zoom + panX;
  float sy = uv.y * zoom;
  vec2 m = (u_mouse - 0.5) * 2.0;

  // Unified gentle camera pan (all same sign; smooth true-distance depth parallax)
  float skyX  = sx - m.x * 0.005; // Sky, clouds, Mount Rainier (95 km away)
  float dtX   = sx - m.x * 0.011; // Downtown Seattle skyscrapers (3-4 km away)
  float snX   = sx - m.x * 0.016; // Space Needle & Seattle Center (1.3 km away)
  float fgX   = sx - m.x * 0.022; // Kerry Park foreground trees & Climate Pledge roof

  vec3 iceCyan  = vec3(0.357, 0.808, 0.980);
  vec3 softPink = vec3(0.961, 0.663, 0.722);
  vec3 warmGold = vec3(0.99,  0.76,  0.34);
  vec3 warmGlow = vec3(0.96,  0.74,  0.46);
  vec3 ivory    = vec3(0.86,  0.88,  0.90);
  vec3 faaRed   = vec3(1.00,  0.24,  0.38);
  vec3 privCol  = (u_cpu_priv < 0.5)
    ? mix(softPink, iceCyan, u_cpu_priv * 2.0)
    : mix(iceCyan, warmGold, (u_cpu_priv - 0.5) * 2.0);

  // =========================================================================
  // 1. 2AM PUGET SOUND SKY & DRIFTING MARINE LAYER (Kerry Park vista looking SSE)
  // =========================================================================
  vec3 skyTop = vec3(0.022, 0.036, 0.076);
  vec3 skyMid = vec3(0.056, 0.092, 0.168);
  vec3 skyHor = vec3(0.108, 0.162, 0.252);
  vec3 col = mix(skyHor, skyMid, smoothstep(0.28, 0.62, sy));
  col = mix(col, skyTop, smoothstep(0.56, 0.98, sy));

  // City light-pollution haze over Downtown (left-center)
  float cb = (dtX + 0.34) * 1.35;
  float cityBloom = exp(-(cb * cb)) * exp(-max(sy - 0.25, 0.0) * 3.2);
  col += mix(iceCyan, softPink, 0.34) * cityBloom * (0.16 + u_cpu_busy * 0.05);
  col += warmGlow * exp(-(cb * cb) * 1.4) * exp(-max(sy - 0.22, 0.0) * 5.0) * 0.09;

  // Soft 2am low-ceiling PNW cloud deck
  vec2 cUv1 = vec2(skyX * 1.55 + t * 0.014, sy * 4.4 - t * 0.003);
  vec2 cUv2 = vec2(skyX * 2.9  - t * 0.009, sy * 7.8 + 3.7);
  float cloud = fbm(cUv1) * 0.66 + fbm(cUv2) * 0.34;
  float cloudMask = smoothstep(0.38, 0.78, cloud) * smoothstep(0.28, 0.52, sy);
  vec3 cloudDark  = vec3(0.030, 0.050, 0.098);
  vec3 cloudLight = mix(vec3(0.11, 0.165, 0.265), mix(iceCyan, softPink, 0.35) * 0.42, cityBloom);
  col = mix(col, mix(cloudDark, cloudLight, smoothstep(0.82, 0.34, sy) * (0.5 + 0.5 * cloud)), cloudMask * 0.52);

  // =========================================================================
  // 2. MOUNT RAINIER (right horizon, exact Kerry Park silhouette!)
  // =========================================================================
  {
    float rx = skyX - 0.66;
    // Broad glaciated stratovolcano with long left shoulder + 3-summit cap (Liberty Cap, Columbia Crest, Pt Success)
    float rMain = 0.245 * exp(-pow(abs(rx) * 2.45, 1.85));
    float rShoulderL = 0.068 * exp(-pow(abs(rx + 0.24) * 4.8, 2.0));
    float rShoulderR = 0.055 * exp(-pow(abs(rx - 0.20) * 4.6, 2.0));
    // Subtle saddle dip on the broad summit plateau
    float summitFlat = -0.016 * exp(-pow(abs(rx) * 14.0, 2.0));
    float ridgeline = 0.315 + rMain + rShoulderL + rShoulderR + summitFlat;
    ridgeline += (vnoise(vec2(rx * 18.0, 1.5)) - 0.5) * 0.011;

    // Distant Cascade foothills extending left from Rainier
    float foothill = 0.335 + 0.038 * vnoise(vec2(skyX * 4.2 + 2.0, 0.7)) + 0.025 * smoothstep(0.10, 0.55, skyX);

    if (sy < foothill) {
      col = mix(col, vec3(0.052, 0.082, 0.138), 0.72);
    }
    if (sy < ridgeline && skyX > 0.15) {
      float snowH = smoothstep(0.35, 0.53, sy);
      // Glaciated snow ridges catching 2am cool moonlight vs dark basalt rock bands
      float ridgeTex = fbm(vec2(rx * 14.0, sy * 18.0));
      float snow = smoothstep(0.34, 0.62, ridgeTex + snowH * 0.45);
      vec3 rockCol = vec3(0.068, 0.102, 0.165);
      vec3 snowCol = vec3(0.24,  0.34,  0.46);
      // Left (west/city-facing) glacier flank catches slightly brighter pale-cyan moonlight
      float litSide = smoothstep(0.12, -0.14, rx) * 0.18;
      vec3 mCol = mix(rockCol, snowCol + vec3(0.04, 0.07, 0.10) * litSide, snow);
      // Atmospheric mist fade toward base of mountain
      float baseMist = smoothstep(0.32, 0.46, sy);
      col = mix(col, mix(vec3(0.095, 0.145, 0.228), mCol, baseMist), 0.86);
    }
  }

  // Distant Queen Anne / Capitol Hill / Beacon Hill tree ridge behind lower skyline
  {
    float hillY = 0.345 + 0.018 * vnoise(vec2(dtX * 7.0, 3.1));
    if (sy < hillY) {
      col = mix(vec3(0.022, 0.034, 0.062), vec3(0.040, 0.062, 0.104), clamp(sy / hillY, 0.0, 1.0));
    }
  }

  // =========================================================================
  // 3. DOWNTOWN SEATTLE SKYLINE (exact Kerry Park layout from uploaded reference!)
  // =========================================================================
  vec3 darkObs  = vec3(0.018, 0.026, 0.052);
  vec3 darkBlue = vec3(0.026, 0.040, 0.076);
  vec3 midBlue  = vec3(0.048, 0.072, 0.122);
  vec3 warmStone = vec3(0.085, 0.095, 0.128);
  vec3 paleStone = vec3(0.115, 0.130, 0.162);
  vec3 rCyan = iceCyan * 0.075;
  vec3 rPink = softPink * 0.055;

  // --- Back skyline tier ---
  // Far-left Belltown / Two Union background cluster
  drawTower(col, dtX, sy, -0.86, 0.052, 0.49, 10.0, darkBlue, midBlue, rCyan, rPink, 0.14, t, privCol);
  // Iconic stepped art-deco building on far-left (-0.75, top 0.55)
  {
    float dx = dtX - (-0.75);
    float w = (sy < 0.51) ? 0.044 : ((sy < 0.55) ? 0.028 : 0.0);
    if (abs(dx) < w && sy < 0.55) {
      col = mix(darkBlue, paleStone * 0.85, clamp(sy / 0.55, 0.0, 1.0)) + evalWindows(vec2(dx, sy), 11.0, sy / 0.55, t, privCol, 0.14);
    }
  }
  drawTower(col, dtX, sy, -0.66, 0.036, 0.47, 12.0, darkBlue, midBlue, rCyan, rPink, 0.15, t, privCol);

  // Two Union / Rainier Square tall blue-glass tower right behind Space Needle's left shoulder (-0.565, top 0.58)
  drawTower(col, dtX, sy, -0.565, 0.042, 0.58, 13.0, darkBlue, vec3(0.068, 0.105, 0.168), iceCyan * 0.12, rPink, 0.15, t, privCol);
  drawTower(col, dtX, sy, -0.59, 0.032, 0.52, 14.0, darkBlue, paleStone * 0.78, rCyan, rPink, 0.16, t, privCol);

  // COLUMBIA CENTER (sx = -0.39, top = 0.675) — tallest dark-obsidian 3-stepped skyscraper right beside Space Needle!
  {
    float dx = dtX - (-0.39);
    bool hit = false;
    float edgeDist = 1.0;
    if (sy < 0.50 && dx > -0.052 && dx < 0.048) {
      hit = true;
      edgeDist = min(dx + 0.052, 0.048 - dx);
    } else if (sy >= 0.50 && sy < 0.59 && dx > -0.044 && dx < 0.044) {
      hit = true;
      edgeDist = min(dx + 0.044, 0.044 - dx);
    } else if (sy >= 0.59 && sy < 0.675 && dx > -0.026 && dx < 0.040) {
      hit = true;
      edgeDist = min(dx + 0.026, 0.040 - dx);
    }
    if (hit) {
      float hn = clamp(sy / 0.675, 0.0, 1.0);
      vec3 cBody = mix(darkObs, vec3(0.032, 0.046, 0.078), hn);
      if (edgeDist < 0.0035) cBody += iceCyan * 0.11;
      col = cBody + evalWindows(vec2(dx * 0.9, sy), 20.0, hn, t, privCol, 0.13);
      // Warm 73rd-floor Sky View Observatory glowing strip near top
      if (sy > 0.642 && sy < 0.652 && dx > -0.022 && dx < 0.036) {
        col += mix(warmGlow, iceCyan, 0.35) * 0.52;
      }
    }
    float b = 0.3 + 0.7 * smoothstep(0.15, 0.9, sin(t * 1.9));
    float dB = length(vec2(dx - 0.010, sy - 0.680));
    col += faaRed * (exp(-dB * 190.0) + exp(-dB * 50.0) * 0.24) * b;
  }

  // Dark boxy Wells Fargo / 1001 4th Ave slab right next to Columbia Center (sx = -0.268, top = 0.535)
  drawTower(col, dtX, sy, -0.268, 0.042, 0.535, 22.0, darkObs, vec3(0.036, 0.050, 0.082), rCyan, rPink, 0.14, t, privCol);

  // 1201 THIRD AVENUE (sx = -0.162, top = 0.618) — iconic pale tower w glowing mint-cyan pyramid crown & bright spire!
  {
    float dx = dtX - (-0.162);
    float w = 0.0;
    if (sy < 0.562) w = 0.044;
    else if (sy < 0.585) w = 0.036;
    else if (sy < 0.614) w = 0.032 * (1.0 - (sy - 0.585) / 0.029);
    bool mast = (abs(dx) < 0.0022 && sy >= 0.610 && sy < 0.630);
    if ((abs(dx) < w && sy < 0.614) || mast) {
      float hn = clamp(sy / 0.614, 0.0, 1.0);
      vec3 body = mix(vec3(0.052, 0.068, 0.105), vec3(0.115, 0.145, 0.195), hn);
      // Iconic lit vertical center ribs & bright mint-cyan illuminated stepped pyramid crown
      if (sy > 0.555 && sy < 0.614) {
        body = mix(body, vec3(0.28, 0.58, 0.64), 0.55);
        if (abs(sy - 0.562) < 0.004 || abs(sy - 0.585) < 0.004 || abs(dx) > w - 0.0035) {
          body += mix(iceCyan, vec3(0.85, 1.0, 0.96), 0.5) * 0.45;
        }
      }
      if (mast) body = vec3(0.82, 0.96, 1.0);
      col = body;
      if (sy < 0.560) col += evalWindows(vec2(dx * 0.9, sy), 24.0, hn, t, privCol, 0.17);
    }
    // Signature bright lantern glow at the 1201 3rd spire tip
    float dSp = length(vec2(dx, sy - 0.622));
    col += vec3(0.75, 0.95, 1.0) * (exp(-dSp * 130.0) * 0.85 + exp(-dSp * 36.0) * 0.22);
  }

  // Right-of-1201 downtown towers tapering toward the center (F5 / Russell / Waterfront high-rises)
  drawTower(col, dtX, sy, -0.055, 0.030, 0.47, 26.0, darkBlue, midBlue, rCyan, rPink, 0.14, t, privCol);
  drawTower(col, dtX, sy, -0.015, 0.032, 0.525, 27.0, darkBlue, paleStone * 0.82, rCyan, rPink, 0.15, t, privCol);
  drawTower(col, dtX, sy,  0.048, 0.038, 0.435, 28.0, darkBlue, warmStone * 0.80, rCyan, rPink, 0.13, t, privCol);
  drawTower(col, dtX, sy,  0.355, 0.042, 0.425, 29.0, darkBlue, midBlue, rCyan, rPink, 0.13, t, privCol);

  // --- Distant SoDo valley: Lumen Field + T-Mobile Park + Great Wheel (BEHIND foreground Queen Anne apartments!) ---
  {
    // Secondary green-lit T-Mobile Park / Lumen north arch peeking in valley behind midground blocks
    float dx2 = dtX - 0.58;
    if (abs(dx2) < 0.068 && sy > 0.16 && sy < 0.325) {
      float u2 = dx2 / 0.068;
      float a2 = 0.310 - 0.052 * u2 * u2;
      if (sy < a2 && sy > 0.21) {
        col = mix(col, vec3(0.032, 0.048, 0.082), 0.72);
      }
      if (abs(sy - a2) < 0.0042) {
        col = mix(iceCyan, vec3(0.55, 0.95, 0.78), 0.50) * 0.78;
      }
    }

    // Lumen Field white parabolic stadium arch + grounded bowl (no hard box cutoff on glow!)
    float dx = dtX - 0.72;
    float dBowl = length(vec2(dx * 0.85, (sy - 0.255) * 2.2));
    col += warmGlow * exp(-dBowl * 14.0) * smoothstep(0.14, 0.23, sy) * 0.42;

    if (abs(dx) < 0.095 && sy > 0.16 && sy < 0.325) {
      float u = dx / 0.095;
      float archY  = 0.302 - 0.064 * u * u;
      float archY2 = 0.290 - 0.058 * u * u;
      // Grounded dark stadium bowl beneath the sweeping white roof arch
      if (sy < archY2 && sy > 0.19) {
        col = mix(vec3(0.045, 0.055, 0.085), warmGlow * 0.55, exp(-dBowl * 12.0));
      }
      if (abs(sy - archY) < 0.0042 || abs(sy - archY2) < 0.0034) {
        col = mix(ivory, warmGlow, 0.22);
      }
    }

    // Seattle Great Wheel tucked low on the distant waterfront right below Lumen Field
    float wx = dtX - 0.695;
    float wy = sy - 0.222;
    float wr = length(vec2(wx, wy));
    if (wr < 0.035 && sy > 0.17) {
      float ang = atan(wy, wx) + t * 0.18;
      float spoke = smoothstep(0.10, 0.0, abs(fract(ang / 0.5236) - 0.5) * 0.5236);
      if (wr < 0.032 && spoke > 0.4) {
        col = mix(col, warmGlow * 0.55, 0.45);
      }
      if (abs(wr - 0.032) < 0.0030) {
        col = mix(col, mix(warmGlow, softPink, 0.30 + 0.30 * sin(ang * 4.0)), 0.78);
      }
    }
  }

  // --- Mid-foreground Belltown / Lower Queen Anne apartment & hotel blocks (occlude distant SoDo valley!) ---
  drawTower(col, dtX, sy, -0.82, 0.055, 0.30, 31.0, warmStone * 0.65, paleStone * 0.85, rCyan, rPink, 0.22, t, privCol);
  drawTower(col, dtX, sy, -0.68, 0.048, 0.39, 32.0, darkBlue, midBlue, rCyan, rPink, 0.20, t, privCol);
  drawTower(col, dtX, sy, -0.61, 0.050, 0.28, 33.0, warmStone * 0.6, paleStone * 0.82, rCyan, rPink, 0.24, t, privCol);
  // Dark angular wedge building tucked right behind/right of Space Needle lower legs
  {
    float dx = dtX - (-0.35);
    float topW = 0.44 - (dx + 0.048) * 0.85;
    if (abs(dx) < 0.048 && sy < topW) {
      col = mix(darkObs, darkBlue, clamp(sy / 0.44, 0.0, 1.0)) + evalWindows(vec2(dx, sy), 34.0, sy / 0.44, t, privCol, 0.14);
    }
  }
  drawTower(col, dtX, sy, -0.43, 0.038, 0.38, 35.0, darkBlue, warmStone * 0.75, rCyan, rPink, 0.20, t, privCol);
  drawTower(col, dtX, sy, -0.09, 0.046, 0.37, 36.0, warmStone * 0.62, paleStone * 0.85, rCyan, rPink, 0.23, t, privCol);
  drawTower(col, dtX, sy,  0.14, 0.042, 0.32, 37.0, darkBlue, midBlue, rCyan, rPink, 0.18, t, privCol);
  drawTower(col, dtX, sy,  0.39, 0.046, 0.35, 38.0, warmStone * 0.60, paleStone * 0.80, rCyan, rPink, 0.22, t, privCol);
  drawTower(col, dtX, sy,  0.49, 0.044, 0.34, 39.0, warmStone * 0.62, paleStone * 0.85, rCyan, rPink, 0.20, t, privCol);
  drawTower(col, dtX, sy,  0.60, 0.040, 0.28, 40.0, darkBlue, paleStone * 0.72, rCyan, rPink, 0.18, t, privCol);
  drawTower(col, dtX, sy,  0.84, 0.055, 0.36, 41.0, warmStone * 0.65, paleStone * 0.88, rCyan, rPink, 0.20, t, privCol);

  // =========================================================================
  // 4. SEATTLE CENTER FOREGROUND (Pacific Science Center arches & Climate Pledge roof)
  // =========================================================================
  // Pacific Science Center: iconic bright-white illuminated Gothic arches (behind Climate Pledge roof!)
  for (int a = 0; a < 3; a++) {
    float ax = 0.25 + float(a) * 0.062;
    float dx = snX - ax;
    if (abs(dx) < 0.028 && sy > 0.12 && sy < 0.235) {
      float u = clamp(abs(dx) / 0.023, 0.0, 1.0);
      float topArch = 0.220 - 0.055 * u * u;
      bool onSide = (abs(abs(dx) - 0.022) < 0.004 && sy < 0.175);
      bool onCurve = (abs(sy - topArch) < 0.0055 && sy >= 0.160);
      bool onInner = (abs(abs(dx) - 0.011) < 0.0022 && sy < topArch - 0.006);
      if (onSide || onCurve || onInner) {
        col = vec3(0.88, 0.92, 0.98);
      }
      float dArch = length(vec2(dx, sy - 0.19));
      col += vec3(0.55, 0.68, 0.88) * exp(-dArch * 26.0) * 0.10;
    }
  }

  // Climate Pledge Arena sloped white pyramid roof at bottom-right foreground!
  {
    float rx = fgX - 0.41;
    float roofTop = 0.155 - abs(rx) * 0.42;
    if (sy < roofTop && abs(rx) < 0.34) {
      float shade = mix(0.24, 0.44, clamp(sy / 0.155, 0.0, 1.0));
      // Subtle radial roof ribs
      float ribs = 0.92 + 0.08 * sin((rx / max(0.17 - sy, 0.02)) * 28.0);
      col = vec3(0.45, 0.56, 0.66) * shade * ribs;
      // Iconic glowing red-gold arena peak sign
      float dSign = length(vec2(rx, sy - 0.158));
      col += vec3(1.0, 0.25, 0.30) * exp(-dSign * 22.0) * 0.55;
      col += warmGold * exp(-dSign * 55.0) * 0.65;
    }
  }

  // =========================================================================
  // 5. HERO SPACE NEEDLE (exact Kerry Park silhouette & floodlit ivory/gold palette!)
  // =========================================================================
  {
    float dx = snX - (-0.505);
    float baseY = 0.105;
    float snH   = 0.735;
    float h     = (sy - baseY) / snH;

    if (h >= 0.0 && h <= 1.01 && abs(dx) < 0.095) {
      // 5a. Floodlit bright ivory-white hourglass tripod legs (h = 0.00 .. 0.802)
      if (h < 0.804) {
        // Real Steinbrueck hourglass curve: slender long taper up to waist at h=0.65,
        // then crisp graceful trumpet flare into the underside of the saucer (h=0.65..0.804)
        float legOuter = (h < 0.65)
          ? (0.0145 + 0.032 * pow(max((0.65 - h) / 0.65, 0.0), 1.48))
          : (0.0145 + 0.029 * pow(max((h - 0.65) / 0.154, 0.0), 1.75));
        float legThickness = mix(0.0075, 0.0052, smoothstep(0.0, 0.65, h));
        float legInner = max(legOuter - legThickness, 0.0050);

        bool onLeg  = (abs(dx) <= legOuter && abs(dx) >= legInner);
        // Dark central elevator shaft + subtle inner steel spine
        bool onCore = (abs(dx) < 0.0050);
        // 3 distinct horizontal white structural tie-rings across the lower legs (exact photo!)
        bool onTie = (abs(dx) < legOuter) && (
          abs(h - 0.25) < 0.007 ||
          abs(h - 0.37) < 0.006 ||
          abs(h - 0.49) < 0.005
        );
        // Tight waist collar where the paired legs converge around h=0.58..0.67
        bool onWaistJoin = (h > 0.56 && h < 0.67 && abs(dx) < legOuter);

        if (onCore) {
          // Dark glassy central shaft + warm glowing elevator gliding smoothly up and down
          col = vec3(0.06, 0.08, 0.12);
          float elevH = 0.14 + 0.62 * (0.5 + 0.5 * sin(t * 0.20));
          if (abs(dx) < 0.0038 && abs(h - elevH) < 0.014) {
            col = mix(warmGold, vec3(1.0, 0.95, 0.82), 0.55);
          }
        }
        if (onLeg || onTie || onWaistJoin) {
          // Floodlit warm cream-white steel legs (brightest on the outer sun/floodlit edges!)
          float edgeLit = smoothstep(legInner, legOuter, abs(dx));
          vec3 legCol = mix(vec3(0.56, 0.60, 0.64), vec3(0.92, 0.90, 0.85), 0.45 + 0.55 * edgeLit);
          if (onWaistJoin && abs(dx) < legInner) {
            // Central shadowed recess at the narrow waist
            legCol = mix(vec3(0.32, 0.36, 0.42), legCol, 0.35);
          }
          // Subtle warm up-lighting glow near the bottom & under-saucer
          legCol += warmGlow * (smoothstep(0.65, 0.80, h) * 0.18 + smoothstep(0.25, 0.08, h) * 0.10);
          col = legCol;
        }

        // 100ft Skyline Level banquet disc tucked cleanly across the lower legs (h=0.115..0.142)
        if (h > 0.115 && h < 0.145 && abs(dx) < legOuter * 1.18) {
          col = vec3(0.76, 0.80, 0.84);
          if (h > 0.123 && h < 0.134 && abs(dx) < legOuter * 1.05) {
            col = mix(vec3(0.14, 0.18, 0.24), warmGold, 0.55 * step(0.25, fract((dx + 0.08) * 120.0)));
          }
        }
      }

      // 5b. Lower Loupe ribbed underside bowl (h = 0.796 .. 0.824)
      if (h >= 0.796 && h < 0.824) {
        float u = (h - 0.796) / 0.028;
        float lw = mix(0.056, 0.072, u);
        if (abs(dx) < lw) {
          // Warm cream ribbed soffit underside + recessed restaurant glass slits
          float rib = 0.72 + 0.28 * step(0.35, fract((dx + 0.10) * 185.0));
          col = vec3(0.86, 0.82, 0.74) * rib;
          if (h > 0.805 && h < 0.818 && abs(dx) < lw - 0.004) {
            col = mix(vec3(0.12, 0.14, 0.18), warmGold * 0.92, step(0.35, fract((dx + 0.10) * 155.0)) * 0.65);
          }
        }
      }

      // 5c. ICONIC WIDE FLAT FLYING-SAUCER BRIM (h = 0.824 .. 0.838) — widest sharp overhang!
      if (h >= 0.824 && h < 0.838) {
        float u = abs(h - 0.831) / 0.007;
        float bw = mix(0.087, 0.076, u);
        if (abs(dx) < bw) {
          col = mix(vec3(0.95, 0.94, 0.90), warmGold, 0.18);
        }
      }

      // 5d. Observation Deck recessed panoramic glass + warm interior lights (h = 0.838 .. 0.854)
      if (h >= 0.838 && h < 0.854) {
        float ow = mix(0.078, 0.070, (h - 0.838) / 0.016);
        if (abs(dx) < ow) {
          float mull = step(0.22, fract((dx + 0.10) * 145.0));
          vec3 deckGlow = mix(warmGold, mix(iceCyan, softPink, 0.35), u_cpu_on * 0.22);
          col = mix(vec3(0.10, 0.12, 0.16), deckGlow * (0.95 + u_bass * 0.12 + u_cpu_busy * 0.08), mull * 0.82);
        }
      }

      // 5e. Sloped Galaxy-Gold illuminated saucer roof (h = 0.854 .. 0.876)
      if (h >= 0.854 && h < 0.876) {
        float u = (h - 0.854) / 0.022;
        float rw = mix(0.070, 0.029, u);
        if (abs(dx) < rw) {
          // Signature glowing warm golden-amber roof from Kerry Park night photo!
          col = mix(vec3(0.88, 0.62, 0.22), vec3(1.00, 0.84, 0.36), 0.35 + 0.65 * u);
        }
      }

      // 5f. Upper glowing golden circular turret + dark flat cap (h = 0.876 .. 0.902)
      if (h >= 0.876 && h < 0.902) {
        float tw = (h < 0.892) ? 0.028 : mix(0.028, 0.012, (h - 0.892) / 0.010);
        if (abs(dx) < tw) {
          col = (h < 0.892) ? vec3(0.98, 0.78, 0.26) : vec3(0.14, 0.18, 0.24);
        }
      }

      // 5g. Razor-thin 60ft needle spire (h = 0.902 .. 1.000)
      if (h >= 0.902 && h <= 1.000) {
        float spW = mix(0.0032, 0.0014, (h - 0.902) / 0.098);
        if (abs(dx) < spW) col = vec3(0.68, 0.76, 0.84);
      }
    }

    // Warm golden ambient halo around the illuminated Space Needle saucer + blinking FAA red tip beacon
    float dSaucer = length(vec2(dx * 0.85, (sy - (baseY + snH * 0.855)) * 1.8));
    col += warmGold * exp(-dSaucer * 14.0) * 0.16;
    float dTip = length(vec2(dx, sy - (baseY + snH * 1.004)));
    float snBlink = 0.30 + 0.70 * smoothstep(0.15, 0.90, sin(t * 2.4));
    col += faaRed * (exp(-dTip * 200.0) * 1.35 + exp(-dTip * 48.0) * 0.34) * snBlink;
  }

  // =========================================================================
  // 6. KERRY PARK FOREGROUND PNW EVERGREEN TREETOPS (bottom-left silhouette)
  // =========================================================================
  {
    // Organic jagged Douglas-fir canopy silhouette rising along bottom-left & tapering down right
    float treeEnv = smoothstep(0.28, -0.35, fgX) * 0.155 + 0.025;
    float jag = 0.032 * vnoise(vec2(fgX * 26.0, 2.0))
              + 0.018 * vnoise(vec2(fgX * 58.0, 7.0))
              + 0.008 * vnoise(vec2(fgX * 120.0, 13.0));
    float treeH = treeEnv + jag * smoothstep(0.32, -0.10, fgX);
    if (sy < treeH) {
      float foliage = vnoise(vec2(fgX * 65.0, sy * 85.0));
      vec3 pineDark = vec3(0.012, 0.024, 0.022);
      vec3 pineRim  = vec3(0.032, 0.062, 0.055);
      col = mix(pineDark, pineRim, foliage * smoothstep(0.0, treeH, sy) * 0.75);
    }
  }

  // =========================================================================
  // 7. 2AM SEATTLE DIAGONAL DRIZZLE + 4x4 BAYER DITHERING
  // =========================================================================
  float rainGlow = 0.0;
  for (int r = 0; r < 2; r++) {
    float fr = float(r);
    float scaleX = mix(115.0, 68.0, fr);
    float scaleY = mix(22.0, 14.0, fr);
    float speedY = mix(1.85, 2.75, fr);
    vec2 rp = vec2(sx - m.x * (0.024 + fr * 0.014) + sy * 0.15, sy);
    float colId = floor(rp.x * scaleX);
    float colF  = fract(rp.x * scaleX);
    float colRnd = hash11(colId * (17.3 + fr * 11.1));
    float dropY = fract(rp.y * scaleY + t * speedY * (0.75 + 0.5 * colRnd) + colRnd * 9.0);
    float streak = smoothstep(0.18, 0.0, abs(colF - 0.5)) * smoothstep(0.0, 0.14, dropY) * smoothstep(0.52, 0.12, dropY);
    float sparse = step(0.70, hash21(vec2(colId, floor(rp.y * scaleY + t * speedY * (0.75 + 0.5 * colRnd) + colRnd * 9.0))));
    rainGlow += streak * sparse * mix(0.08, 0.12, fr);
  }
  col += mix(vec3(0.45, 0.68, 0.90), mix(iceCyan, softPink, 0.35), 0.35) * rainGlow;

  // Optional hue shift & panic crimson tint
  if (abs(u_hue) > 0.001) {
    col = hueShift(col, u_hue);
  }
  if (u_wannacry > 0.01) {
    col = mix(col, col * vec3(1.6, 0.20, 0.32) + vec3(0.16, 0.02, 0.04), u_wannacry);
  }

  // Soft vignette before Bayer quantization so the edges dither out cleanly
  col *= 1.0 - 0.26 * dot(uv - 0.5, uv - 0.5);

  // Ordered 4x4 Bayer dithering + crisp retro palette quantization
  float bayer = bayer4x4(ivec2(pix));
  float levels = 11.0;
  col = floor(clamp(col, 0.0, 1.0) * levels + bayer) / levels;

  // Subtle CRT scanlines
  float scan = sin(gl_FragCoord.y * 3.14159) * 0.5 + 0.5;
  col *= 1.0 - u_scanlines * 0.12 * scan;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const SHADER_PRESETS: Record<'seattle' | 'bios' | 'rv64' | 'acid' | 'crt' | 'calm', string> = {
  seattle: SEATTLE_FRAG,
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
      : (params.customFrag ?? SHADER_PRESETS[params.preset] ?? SEATTLE_FRAG);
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
