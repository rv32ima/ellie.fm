import { useEffect, useRef } from 'preact/hooks';
import { getActiveAudioLevel } from './sfx';
import { sampleCpuTelemetry } from './cpuTelemetry';

export interface ShaderParams {
  preset: 'kitty' | 'rv64' | 'acid' | 'crt' | 'calm';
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
uniform sampler2D u_cpu;
uniform float u_cpu_on;
uniform float u_cpu_mips;
uniform float u_cpu_priv;
uniform float u_cpu_busy;
uniform float u_cpu_pc;
uniform float u_cpu_jit;

out vec4 fragColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

vec3 hueShift(vec3 col, float shift) {
  const vec3 k = vec3(0.57735);
  float cosA = cos(shift * 6.28318);
  return col * cosA + cross(k, col) * sin(shift * 6.28318) + k * dot(k, col) * (1.0 - cosA);
}

// 4x4 ordered Bayer matrix for authentic PS1 RGB555 hardware dithering
float bayer4(vec2 px) {
  vec2 p = mod(floor(px), 4.0);
  int idx = int(p.y) * 4 + int(p.x);
  float m[16] = float[16](
    0.0,  8.0,  2.0, 10.0,
    12.0, 4.0, 14.0,  6.0,
    3.0, 11.0,  1.0,  9.0,
    15.0, 7.0, 13.0,  5.0
  );
  return (m[idx] / 16.0) - 0.5;
}

// Rotate + apply PS1 GTE fixed-point vertex quantization so shared vertices wobble cleanly
vec3 xform(vec3 v, float yaw, float pitch, float bob, float snap) {
  v.yz *= rot(pitch);
  v.xz *= rot(yaw);
  v.y += bob;
  return floor(v * snap + 0.5) / snap;
}

struct Hit {
  float t;
  vec3 n;
  float edge;
  int mat; // 0 = tabby slate, 1 = pink inner ear/nose, 2 = cyan eye
};

void testTri(vec3 ro, vec3 rd, vec3 a, vec3 b, vec3 c, int mat, inout Hit h) {
  vec3 e1 = b - a;
  vec3 e2 = c - a;
  vec3 pvec = cross(rd, e2);
  float det = dot(e1, pvec);
  if (abs(det) < 1e-5) return;
  float invDet = 1.0 / det;
  vec3 tvec = ro - a;
  float u = dot(tvec, pvec) * invDet;
  if (u < 0.0 || u > 1.0) return;
  vec3 qvec = cross(tvec, e1);
  float v = dot(rd, qvec) * invDet;
  if (v < 0.0 || u + v > 1.0) return;
  float t = dot(e2, qvec) * invDet;
  if (t > 0.05 && t < h.t) {
    h.t = t;
    vec3 n = normalize(cross(e1, e2));
    if (dot(n, rd) > 0.0) n = -n;
    h.n = n;
    h.edge = min(u, min(v, 1.0 - u - v));
    h.mat = mat;
  }
}

void testSym(vec3 ro, vec3 rd, vec3 a, vec3 b, vec3 c, float yaw, float pitch, float bob, float snap, int mat, inout Hit h) {
  vec3 ra = xform(a, yaw, pitch, bob, snap);
  vec3 rb = xform(b, yaw, pitch, bob, snap);
  vec3 rc = xform(c, yaw, pitch, bob, snap);
  testTri(ro, rd, ra, rb, rc, mat, h);

  vec3 la = xform(vec3(-a.x, a.y, a.z), yaw, pitch, bob, snap);
  vec3 lb = xform(vec3(-b.x, b.y, b.z), yaw, pitch, bob, snap);
  vec3 lc = xform(vec3(-c.x, c.y, c.z), yaw, pitch, bob, snap);
  testTri(ro, rd, la, lc, lb, mat, h);
}

// 2D distance to a line segment in virtual screen space (for wireframe cage)
float sdSeg2D(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

vec2 proj(vec3 v, vec3 ro, float fov) {
  vec3 q = v - ro;
  return q.xy * (fov / max(-q.z, 0.25));
}

void main() {
  // Quantize to a crisp PS1-era virtual pixel grid (~320px tall)
  float vScale = max(2.0, floor(u_res.y / 270.0));
  vec2 vPx = floor(gl_FragCoord.xy / vScale);
  vec2 vRes = floor(u_res / vScale);
  vec2 uv = (vPx + 0.5) / vRes;

  float t = u_time * (0.35 + u_speed * 1.15);

  // Subtle horizontal glitch slice when u_glitch is raised
  float gAmt = u_glitch + u_wannacry * 0.65;
  float band = floor(uv.y * 30.0 + floor(t * 7.0));
  float trig = step(1.0 - gAmt * 0.18, hash(vec2(band, floor(t * 11.0))));
  uv.x += trig * (hash(vec2(band, t)) - 0.5) * 0.05 * gAmt;

  float aspect = vRes.x / vRes.y;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 m = (u_mouse - 0.5) * vec2(aspect, 1.0);

  // Subtle CRT barrel warp
  float r2 = dot(p, p);
  p *= 1.0 + r2 * (0.10 * u_warp);

  // Curated SGI / PS1 hardware palette
  vec3 bgDark  = vec3(0.045, 0.048, 0.064);
  vec3 bgMid   = vec3(0.082, 0.084, 0.112);
  vec3 slate   = vec3(0.46,  0.48,  0.56);
  vec3 pink    = vec3(0.961, 0.663, 0.722); // #F5A9B8
  vec3 cyan    = vec3(0.357, 0.808, 0.980); // #5BCEFA
  vec3 gold    = vec3(1.000, 0.785, 0.360); // OpenSBI M-mode
  vec3 red     = vec3(0.96,  0.14,  0.26);

  // Live privilege palette when RV64GC core is running: U=pink, S=cyan, M=gold
  vec3 privCol = (u_cpu_priv < 0.5)
    ? mix(pink, cyan, u_cpu_priv * 2.0)
    : mix(cyan, gold, (u_cpu_priv - 0.5) * 2.0);
  float cpuLive = u_cpu_on;
  float cpuAct = cpuLive * (0.28 + 0.72 * u_cpu_busy);

  // Matte SGI workstation backdrop with quiet blueprint crosshairs
  vec3 col = mix(bgMid, bgDark, clamp(length(p) * 0.95 + uv.y * 0.25, 0.0, 1.0));

  vec2 gp = p * 4.5;
  vec2 gc = fract(gp) - 0.5;
  vec2 gIdx = floor(gp);
  float pxW = 1.0 / vRes.y * 4.5;
  float crossH = step(abs(gc.y), pxW * 0.6) * step(abs(gc.x), 0.09);
  float crossV = step(abs(gc.x), pxW * 0.6) * step(abs(gc.y), 0.09);
  float crossMark = max(crossH, crossV);
  float mDist = length((gIdx + 0.5) / 4.5 - m);
  float crossHi = exp(-mDist * 3.2);
  vec3 gridHiCol = mix(pink * 0.35, privCol * (0.45 + 0.45 * u_cpu_mips), cpuLive * 0.75);
  col += mix(vec3(0.11, 0.12, 0.17) + privCol * cpuAct * 0.05, gridHiCol, crossHi) * crossMark * 0.68;

  // Faint diagonal drafting hairline through center
  float diag = smoothstep(pxW * 0.45, 0.0, abs(p.x * 0.55 - p.y));
  col += (vec3(0.05, 0.055, 0.08) + privCol * cpuAct * 0.04) * diag * 0.35;

  // Live 32-register radial halo (x0..x31) + JIT compile ring when RV64GC Linux is running!
  if (cpuLive > 0.01) {
    float rad = length(p - vec2(0.0, 0.02));
    float ang = atan(p.y - 0.02, p.x);
    float normAng = fract((ang + 3.14159265) / 6.2831853 + u_cpu_pc * 0.04);
    float regIdx = floor(normAng * 32.0);
    float regFrac = fract(normAng * 32.0);
    vec4 reg = texture(u_cpu, vec2((regIdx + 0.5) / 32.0, 0.25));
    float tickGap = step(0.16, regFrac) * step(regFrac, 0.84);
    float rIn = 0.415;
    float rOut = rIn + 0.016 + reg.b * 0.042 + reg.a * 0.075;
    float tick = step(rIn, rad) * step(rad, rOut) * tickGap;
    float baseRing = exp(-abs(rad - rIn) * 170.0) * (0.28 + 0.42 * u_cpu_busy);
    vec3 tickCol = mix(privCol * 0.55, mix(privCol, vec3(1.0), 0.55), reg.a);
    col += tickCol * tick * (0.30 + 0.62 * reg.a) * cpuLive;
    col += privCol * baseRing * 0.45 * cpuLive;

    // Subtle expanding ring on WASM2WASM JIT block compilation bursts
    if (u_cpu_jit > 0.02) {
      float jitR = 0.42 + (1.0 - u_cpu_jit) * 0.38;
      float jitRing = exp(-abs(rad - jitR) * 85.0) * u_cpu_jit;
      col += mix(privCol, vec3(1.0), 0.35) * jitRing * 0.55 * cpuLive;
    }
  }

  // Slow-tumbling SGI wireframe octahedron framing the origami cat
  vec3 ro = vec3(0.0, 0.06, 2.75);
  float fov = 1.48;
  float cageY = t * 0.26 - m.x * 0.4;
  float cageP = 0.28 + sin(t * 0.21) * 0.14 + m.y * 0.25;
  float cr = 1.18;
  vec3 ov[6];
  ov[0] = vec3( cr, 0.0, 0.0);
  ov[1] = vec3(-cr, 0.0, 0.0);
  ov[2] = vec3(0.0,  cr, 0.0);
  ov[3] = vec3(0.0, -cr, 0.0);
  ov[4] = vec3(0.0, 0.0,  cr);
  ov[5] = vec3(0.0, 0.0, -cr);
  vec2 op[6];
  for (int i = 0; i < 6; i++) {
    vec3 v = ov[i];
    v.yz *= rot(cageP);
    v.xz *= rot(cageY);
    v.y += 0.06;
    v = floor(v * 26.0 + 0.5) / 26.0;
    op[i] = proj(v, ro, fov);
  }
  float wireD = 1e5;
  int ea[12] = int[12](0,0,0,0, 1,1,1,1, 2,2,3,3);
  int eb[12] = int[12](2,3,4,5, 2,3,4,5, 4,5,4,5);
  for (int i = 0; i < 12; i++) {
    wireD = min(wireD, sdSeg2D(p, op[ea[i]], op[eb[i]]));
  }
  float wirePx = 1.0 / vRes.y;
  float wire = 1.0 - smoothstep(wirePx * 0.4, wirePx * 1.35, wireD);
  vec3 cageCol = mix(mix(cyan, pink, 0.45) * 0.52, privCol * (0.58 + 0.38 * u_cpu_mips), cpuLive * 0.72);
  col = mix(col, cageCol, wire * (0.72 + 0.18 * cpuAct));

  // Camera ray for the faceted low-poly origami tabby cat
  vec3 rd = normalize(vec3(p, -fov));
  float bob = 0.06 + 0.04 * sin(t * 1.1);
  float yaw = -m.x * 0.85 + sin(t * 0.52) * 0.34;
  float pitch = m.y * 0.42 + sin(t * 0.37) * 0.09;
  float snap = 34.0; // PS1 GTE vertex grid quantization

  // Fast bounding-sphere reject so outer pixels skip all triangles
  vec3 oc = ro - vec3(0.0, bob + 0.14, 0.0);
  float bSphere = dot(oc, rd);
  float cSphere = dot(oc, oc) - 1.12 * 1.12;
  if (bSphere * bSphere - cSphere > 0.0) {
    Hit h;
    h.t = 1e5;
    h.n = vec3(0.0, 0.0, 1.0);
    h.edge = 1.0;
    h.mat = 0;

    // Origami tabby cat head vertices (right half, mirrored automatically via testSym)
    vec3 vTop   = vec3(0.00,  0.42,  0.08);
    vec3 vFore  = vec3(0.00,  0.22,  0.46);
    vec3 vNose  = vec3(0.00, -0.05,  0.58);
    vec3 vChin  = vec3(0.00, -0.34,  0.34);
    vec3 vBTop  = vec3(0.00,  0.34, -0.26);
    vec3 vBack  = vec3(0.00,  0.05, -0.44);
    vec3 vBBot  = vec3(0.00, -0.28, -0.24);

    vec3 rBrow  = vec3(0.36,  0.28,  0.26);
    vec3 rChek  = vec3(0.58, -0.04,  0.18);
    vec3 rJaw   = vec3(0.32, -0.28,  0.24);
    vec3 rSide  = vec3(0.44,  0.08, -0.18);

    vec3 rEarTip  = vec3(0.50, 0.82,  0.06);
    vec3 rEarIn   = vec3(0.16, 0.40,  0.16);
    vec3 rEarOut  = vec3(0.48, 0.22,  0.14);
    vec3 rEarBack = vec3(0.36, 0.34, -0.10);

    // Front face planes
    testSym(ro, rd, vTop,  vFore, rBrow, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, vFore, vNose, rBrow, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rBrow, vNose, rChek, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, vNose, vChin, rJaw,  yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, vNose, rJaw,  rChek, yaw, pitch, bob, snap, 0, h);

    // Back skull closure
    testSym(ro, rd, vTop,  rBrow, rSide, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, vTop,  rSide, vBTop, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rBrow, rChek, rSide, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rChek, rJaw,  rSide, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rJaw,  vChin, vBBot, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rJaw,  vBBot, rSide, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rSide, vBBot, vBack, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rSide, vBack, vBTop, yaw, pitch, bob, snap, 0, h);

    // Sharp origami ears (pink inner facet + grey back facets)
    testSym(ro, rd, rEarIn,   rEarOut,  rEarTip, yaw, pitch, bob, snap, 1, h);
    testSym(ro, rd, rEarOut,  rEarBack, rEarTip, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rEarBack, rEarIn,   rEarTip, yaw, pitch, bob, snap, 0, h);
    testSym(ro, rd, rEarIn,   rBrow,    rEarOut, yaw, pitch, bob, snap, 0, h);

    // Tiny pink triangular nose facet + blinking low-poly cyan eyes
    testSym(ro, rd, vec3(0.0, -0.01, 0.605), vec3(0.068, -0.005, 0.562), vec3(0.0, -0.092, 0.562), yaw, pitch, bob, snap, 1, h);

    float blinkPhase = fract(t * 0.21);
    float blink = step(0.94, blinkPhase);
    float eyeTopY = mix(0.145, 0.065, blink);
    testSym(ro, rd, vec3(0.14, 0.075, 0.445), vec3(0.34, eyeTopY, 0.345), vec3(0.24, 0.015, 0.425), yaw, pitch, bob, snap, 2, h);

    if (h.t < 1e4) {
      vec3 hitPos = ro + rd * h.t;
      vec3 l1 = normalize(vec3(0.9, 1.1, 1.3));
      vec3 l2 = normalize(vec3(-1.2, -0.3, 0.7));
      float d1 = max(dot(h.n, l1), 0.0);
      float d2 = max(dot(h.n, l2), 0.0);
      float rim = pow(1.0 - max(dot(-rd, h.n), 0.0), 2.0);

      // Subtle tabby forehead stripes quantized onto the flat polygons
      float tabby = 0.88 + 0.12 * step(0.15, cos((hitPos.x * 18.0) + abs(hitPos.y) * 4.0));

      vec3 faceCol;
      if (h.mat == 1) {
        faceCol = pink * (0.42 + 0.62 * d1) + vec3(0.14, 0.07, 0.10) * d2;
      } else if (h.mat == 2) {
        faceCol = mix(cyan, vec3(0.88, 0.98, 1.0), 0.35 + 0.45 * d1);
      } else {
        faceCol = slate * tabby * (0.28 + 0.72 * d1) + pink * d2 * 0.18 + cyan * rim * 0.22;
      }

      // Crisp 1-pixel SGI wireframe facet edges
      float edgeLine = 1.0 - smoothstep(0.015, 0.042, h.edge);
      vec3 edgeCol = (h.mat == 1) ? vec3(1.0, 0.82, 0.88) : mix(cyan, pink, 0.55);
      faceCol = mix(faceCol, edgeCol, edgeLine * 0.42);

      col = faceCol;
    }
  }

  // Optional wannacry crimson override + hue shift
  if (u_wannacry > 0.01) {
    col = mix(col, col * vec3(1.6, 0.25, 0.35) + red * 0.16, u_wannacry);
  }
  col = hueShift(col, u_hue);

  // Authentic PS1 5-bit (RGB555) ordered Bayer dithering!
  float dither = bayer4(vPx);
  col = floor(clamp(col, 0.0, 1.0) * 31.0 + dither + 0.5) / 31.0;

  // Subtle CRT Trinitron scanline + aperture grille at native pixel resolution
  float scan = sin(gl_FragCoord.y * 3.14159) * 0.5 + 0.5;
  float grille = 0.96 + 0.04 * sin(gl_FragCoord.x * 2.0944);
  col *= (1.0 - u_scanlines * 0.16 * scan) * grille;

  // Gentle edge vignette so windows stay legible
  col *= 1.0 - r2 * 0.28;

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

export const SHADER_PRESETS: Record<'kitty' | 'rv64' | 'acid' | 'crt' | 'calm', string> = {
  kitty: DEFAULT_FRAG,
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
