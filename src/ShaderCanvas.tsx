import { useEffect, useRef } from 'preact/hooks';

export interface ShaderParams {
  preset: 'kitty' | 'acid' | 'crt' | 'calm';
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

// Thin-film iridescent palette tuned to trans-flag pink/cyan/lavender chrome
vec3 irid(float x) {
  vec3 a = vec3(0.56, 0.50, 0.64);
  vec3 b = vec3(0.42, 0.34, 0.36);
  vec3 c = vec3(1.0, 1.0, 1.0);
  vec3 d = vec3(0.92, 0.18, 0.36);
  return clamp(a + b * cos(6.28318 * (c * x + d)), 0.0, 1.0);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 0.0001);
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

float sdEar(vec3 p) {
  // Tapered triangular cat ear pointing up along +Y
  float h = clamp((p.y + 0.22) / 0.50, 0.0, 1.0);
  vec3 q = p;
  q.x /= mix(1.0, 0.16, h);
  q.z /= mix(0.62, 0.18, h);
  return sdEllipsoid(q, vec3(0.24, 0.28, 0.22)) * 0.65;
}

vec2 opU(vec2 a, vec2 b) {
  return (a.x < b.x) ? a : b;
}

// 3D raymarched chrome kitty sculpture + halo ring (returns vec2(dist, matId))
// matId: 0 = chrome cat/ring, 1 = pink inner ear, 2 = glowing cyan eyes, 3 = pink nose/whiskers
vec2 mapScene(vec3 p, float t, vec2 m) {
  vec3 q = p - vec3(0.0, 0.14 + 0.07 * sin(t * 1.05), 0.0);

  // Subtle head turn following the mouse cursor + gentle idle bob
  vec3 c = q;
  c.xz *= rot(-m.x * 0.65 + sin(t * 0.55) * 0.24);
  c.yz *= rot(m.y * 0.35 + sin(t * 0.42) * 0.07);

  // Mirror across X for symmetric cat features
  vec3 cs = vec3(abs(c.x), c.y, c.z);

  // Cute wide cat head + plump cheeks
  float dHead = sdEllipsoid(c, vec3(0.56, 0.44, 0.45));
  float dCheek = length(cs - vec3(0.22, -0.10, 0.26)) - 0.22;
  dHead = smin(dHead, dCheek, 0.16);

  // Pointed cat ears blended smoothly into skull
  vec3 ep = cs - vec3(0.32, 0.36, 0.0);
  ep.xy *= rot(-0.30);
  float dEarOuter = sdEar(ep);
  dHead = smin(dHead, dEarOuter, 0.08);

  // Subtle inner-ear scoop on front of each ear
  vec3 iep = ep - vec3(0.0, -0.02, 0.09);
  float dInnerCut = sdEar(iep * 1.28) / 1.28;
  float dHeadCarved = smax(dHead, -dInnerCut, 0.025);

  vec2 res = vec2(dHeadCarved, 0.0);

  // Pink inner-ear inset surface
  float dInnerPad = max(dEarOuter + 0.012, dInnerCut + 0.015);
  res = opU(res, vec2(dInnerPad, 1.0));

  // Blinking glowing cyan cat eyes
  float blinkPhase = fract(t * 0.22);
  float blink = smoothstep(0.92, 0.96, blinkPhase) * (1.0 - smoothstep(0.96, 1.0, blinkPhase));
  float eyeScaleY = mix(0.115, 0.018, blink);
  vec3 eyeP = cs - vec3(0.20, 0.03, 0.38);
  eyeP.xy *= rot(0.12);
  float dEye = sdEllipsoid(eyeP, vec3(0.095, eyeScaleY, 0.065));
  res = opU(res, vec2(dEye, 2.0));

  // Cute little pink nose + subtle :3 muzzle curve
  float dNose = sdEllipsoid(c - vec3(0.0, -0.065, 0.455), vec3(0.055, 0.036, 0.045));
  float dMouth = sdCapsule(cs, vec3(0.0, -0.105, 0.44), vec3(0.075, -0.135, 0.42), 0.013);
  res = opU(res, vec2(min(dNose, dMouth), 3.0));

  // Sleek cyber-whiskers sweeping out from cheeks (3 per side)
  float w1 = sdCapsule(cs, vec3(0.36, -0.04, 0.28), vec3(0.76,  0.02, 0.20), 0.012);
  float w2 = sdCapsule(cs, vec3(0.37, -0.09, 0.27), vec3(0.79, -0.09, 0.18), 0.012);
  float w3 = sdCapsule(cs, vec3(0.35, -0.14, 0.26), vec3(0.73, -0.20, 0.18), 0.012);
  res = opU(res, vec2(min(w1, min(w2, w3)), 3.0));

  // Tilted thin chrome halo ring framing the kitty
  vec3 rp = q;
  rp.xy *= rot(0.35 + 0.15 * sin(t * 0.4));
  rp.yz *= rot(1.22 + 0.12 * cos(t * 0.35));
  float dRing = sdTorus(rp, vec2(1.06, 0.026));
  res = opU(res, vec2(dRing, 0.0));

  // 3 tiny orbiting chrome stars along the halo
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float ang = t * 0.8 + fi * 2.0944;
    vec3 sp = rp - vec3(cos(ang) * 1.06, 0.0, sin(ang) * 1.06);
    float dStar = length(sp) - 0.062;
    res = opU(res, vec2(dStar, 2.0));
  }

  return res;
}

vec3 calcNormal(vec3 p, float t, vec2 m) {
  vec2 e = vec2(0.0025, -0.0025);
  return normalize(
    e.xyy * mapScene(p + e.xyy, t, m).x +
    e.yyx * mapScene(p + e.yyx, t, m).x +
    e.yxy * mapScene(p + e.yxy, t, m).x +
    e.xxx * mapScene(p + e.xxx, t, m).x
  );
}

// 4x4 ordered Bayer threshold for crisp retro dithering
float bayer4(vec2 px) {
  vec2 p = mod(floor(px), 4.0);
  int x = int(p.x);
  int y = int(p.y);
  int idx = y * 4 + x;
  float m[16] = float[16](
    0.0,  8.0,  2.0, 10.0,
    12.0, 4.0, 14.0,  6.0,
    3.0, 11.0,  1.0,  9.0,
    15.0, 7.0, 13.0,  5.0
  );
  return (m[idx] / 16.0) - 0.5;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  float t = u_time * (0.4 + u_speed * 1.35);

  // Subtle horizontal glitch slice
  float gAmt = u_glitch + u_wannacry * 0.65;
  float band = floor(uv.y * 34.0 + floor(t * 8.0));
  float trig = step(1.0 - gAmt * 0.22, hash(vec2(band, floor(t * 13.0))));
  uv.x += trig * (hash(vec2(band, t)) - 0.5) * 0.065 * gAmt;

  vec2 p = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  vec2 m = (u_mouse - 0.5) * vec2(u_res.x / u_res.y, 1.0);

  // CRT barrel warp
  float r2 = dot(p, p);
  p *= 1.0 + r2 * (0.14 * u_warp);

  vec3 pink = vec3(0.961, 0.663, 0.722); // #F5A9B8
  vec3 cyan = vec3(0.357, 0.808, 0.980); // #5BCEFA
  vec3 lav  = vec3(0.740, 0.576, 0.976); // #BD93F9
  vec3 red  = vec3(0.96, 0.14, 0.26);

  // Camera orbits subtly and leans toward mouse cursor
  vec3 ro = vec3(m.x * 0.55, 0.36 + m.y * 0.35, 3.05);
  vec3 ta = vec3(0.0, 0.08, 0.0);
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  vec3 rd = normalize(p.x * uu + p.y * vv + 1.55 * ww);

  // Deep midnight sky + iridescent aurora ribbons + crisp starfield
  vec3 col = mix(vec3(0.032, 0.032, 0.048), vec3(0.065, 0.045, 0.085), smoothstep(-0.35, 0.65, rd.y));

  float aurora = sin(rd.x * 4.5 + t * 0.7 + sin(rd.y * 5.0 - t * 0.5)) *
                 cos(rd.y * 3.8 - t * 0.6 + sin(rd.x * 2.5 + t * 0.4));
  aurora = smoothstep(-0.15, 0.95, aurora * 0.5 + 0.5);
  vec3 skyAccent = mix(pink, cyan, 0.5 + 0.5 * sin(rd.x * 2.2 - t * 0.4));
  skyAccent = mix(skyAccent, lav, 0.3 * sin(t * 0.3 + rd.y * 3.0) + 0.3);
  col += skyAccent * aurora * smoothstep(-0.05, 0.55, rd.y) * 0.18;

  // Starfield sparkles above horizon
  if (rd.y > 0.0) {
    vec2 suv = rd.xz / (rd.y + 0.25) * 14.0;
    vec2 cell = floor(suv);
    vec2 f = fract(suv) - 0.5;
    float h = hash(cell);
    if (h > 0.945) {
      float tw = 0.55 + 0.45 * sin(t * (2.5 + h * 4.0) + h * 60.0);
      float star = exp(-dot(f, f) * 48.0) * tw * smoothstep(0.0, 0.22, rd.y);
      col += mix(cyan, pink, fract(h * 17.3)) * star * 0.75;
    }
  }

  // Reflective synthwave grid floor at y = -0.82
  float floorY = -0.82;
  float tFloor = (floorY - ro.y) / rd.y;
  if (tFloor > 0.0 && tFloor < 40.0) {
    vec3 fp = ro + rd * tFloor;
    vec2 gp = fp.xz * 0.85 + vec2(0.0, -t * 1.15);
    vec2 gv = abs(fract(gp - 0.5) - 0.5) / max(fwidth(gp), vec2(0.001));
    float majorLine = 1.0 - min(min(gv.x, gv.y), 1.0);
    vec2 sub = abs(fract(gp * 2.0 - 0.5) - 0.5) / max(fwidth(gp * 2.0), vec2(0.001));
    float minorLine = (1.0 - min(min(sub.x, sub.y), 1.0)) * 0.28;

    float fade = exp(-tFloor * 0.11);
    float distCenter = length(fp.xz);
    float floorPulse = exp(-distCenter * 0.55) * (0.45 + 0.25 * sin(distCenter * 4.5 - t * 2.8));

    vec3 gridCol = mix(cyan, pink, 0.5 + 0.5 * sin(fp.x * 0.55 - t * 0.5));
    col = mix(col, vec3(0.025, 0.025, 0.04), fade * 0.7);
    col += gridCol * (majorLine * 0.52 + minorLine * 0.35) * fade;
    col += mix(pink, lav, 0.5) * floorPulse * fade * 0.26;
  }

  // Raymarch the 3D floating chrome kitty sculpture + glow accumulator
  float dist = 0.0;
  float glow = 0.0;
  float matId = 0.0;
  bool hit = false;
  vec3 pos = ro;
  for (int i = 0; i < 52; i++) {
    pos = ro + rd * dist;
    vec2 h = mapScene(pos, t, m);
    glow += 0.012 / (0.05 + abs(h.x) * 2.8);
    if (h.x < 0.002) {
      hit = true;
      matId = h.y;
      break;
    }
    dist += h.x * 0.88;
    if (dist > 10.0) break;
  }

  if (hit) {
    vec3 n = calcNormal(pos, t, m);
    vec3 ref = reflect(rd, n);
    float fres = pow(1.0 - max(dot(-rd, n), 0.0), 2.6);

    vec3 l1 = normalize(vec3(1.5, 1.5, 2.0));
    vec3 l2 = normalize(vec3(-1.8, -0.4, 1.4));
    float diff1 = max(dot(n, l1), 0.0);
    float diff2 = max(dot(n, l2), 0.0);
    float spec1 = pow(max(dot(ref, l1), 0.0), 30.0);
    float spec2 = pow(max(dot(ref, l2), 0.0), 20.0);

    vec3 mat;
    if (matId > 2.5) {
      // Glowing pastel pink nose, :3 mouth & cyber-whiskers
      mat = pink * (0.72 + 0.45 * diff1) + vec3(1.0, 0.88, 0.94) * spec1 * 0.7;
    } else if (matId > 1.5) {
      // Emissive bright cyan kitty eyes + orbiting halo stars
      mat = mix(cyan, vec3(0.85, 0.98, 1.0), 0.35 + 0.45 * diff1) + vec3(1.0) * spec1 * 0.9;
    } else if (matId > 0.5) {
      // Soft iridescent pink inner ears
      mat = mix(vec3(0.22, 0.12, 0.18), pink, 0.55 + 0.35 * diff1) + pink * fres * 0.4;
    } else {
      // Liquid silver-grey tabby chrome head + halo ring (w subtle tabby forehead stripes!)
      float stripe = 0.86 + 0.14 * cos(pos.x * 26.0 + sin(pos.y * 10.0) * 1.4);
      vec3 env = irid(fres * 1.1 + dot(n, vec3(0.3, 0.7, 0.2)) * 0.45 + t * 0.12);
      mat = vec3(0.11, 0.115, 0.15) * stripe;
      mat += pink * diff1 * 0.36 + cyan * diff2 * 0.34;
      mat += env * (0.24 + 0.65 * fres) * stripe;
      mat += vec3(1.0, 0.94, 0.97) * spec1 * 0.85 + cyan * spec2 * 0.50;

      if (ref.y < -0.05) {
        vec2 rg = (pos.xz + ref.xz * ((-0.82 - pos.y) / ref.y)) * 0.85 + vec2(0.0, -t * 1.15);
        vec2 rline = abs(fract(rg - 0.5) - 0.5);
        float rgGrid = smoothstep(0.08, 0.0, min(rline.x, rline.y));
        mat += mix(cyan, pink, 0.5) * rgGrid * 0.32;
      }
    }

    col = mix(col, mat, 0.96);
  }

  // Volumetric aura halo around the sculpture
  col += mix(pink, cyan, 0.5 + 0.5 * sin(t * 0.6 + p.x * 2.0)) * min(glow, 2.2) * 0.065;

  // Horizon atmospheric glow band
  float horizonGlow = exp(-abs(rd.y + 0.02) * 26.0);
  col += mix(pink, cyan, 0.5 + 0.5 * sin(p.x * 2.0 - t * 0.4)) * horizonGlow * 0.26;

  // Cursor iridescent light bloom + ripple
  float md = length(p - m);
  float ripple = exp(-md * 4.5) * (0.38 + 0.22 * sin(md * 28.0 - t * 5.5));
  col += irid(md * 1.4 - t * 0.2) * ripple * 0.24;

  // Optional wannacry crimson override + hue shift
  if (u_wannacry > 0.01) {
    col = mix(col, col * vec3(1.6, 0.25, 0.35) + red * 0.16, u_wannacry);
  }
  col = hueShift(col, u_hue);

  // Subtle CRT scanlines + ordered Bayer dither + film grain
  float scan = sin(gl_FragCoord.y * 3.14159 * 0.85) * 0.5 + 0.5;
  col *= 1.0 - u_scanlines * 0.18 * scan;
  col += bayer4(gl_FragCoord.xy) * 0.018;
  col += (hash(gl_FragCoord.xy + fract(t) * 100.0) - 0.5) * (0.018 + gAmt * 0.055);

  // Soft vignette so desktop windows stay super legible
  col *= 1.0 - r2 * 0.34;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const SHADER_PRESETS: Record<'kitty' | 'acid' | 'crt' | 'calm', string> = {
  kitty: DEFAULT_FRAG,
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

export const WANNACRY_FRAG = `#version 300 es
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_glitch;
out vec4 fragColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float pattern(vec2 uv, float t) {
  vec2 p = uv - 0.5;
  p.x *= u_res.x / u_res.y;
  float r = length(p);
  float a = atan(p.y, p.x);
  float tunnel = sin(10.0 / (r + 0.08) - t * 6.5 + sin(a * 6.0 - t * 2.0) * 1.4);
  float gridX = smoothstep(0.92, 1.0, abs(sin(p.x * 26.0 + sin(p.y * 8.0 + t * 5.0))));
  float gridY = smoothstep(0.92, 1.0, abs(sin(p.y * 26.0 - t * 4.0)));
  return clamp(tunnel * 0.45 + 0.45 + (gridX + gridY) * 0.55, 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  float t = u_time;
  float row = floor(uv.y * 38.0 + floor(t * 11.0));
  float jitter = step(0.74, hash(vec2(row, floor(t * 16.0))));
  float shift = jitter * (hash(vec2(row, t)) - 0.5) * (0.14 + 0.12 * u_glitch);
  uv.x += shift;

  float ca = 0.012 + 0.014 * sin(t * 9.0) * sin(t * 3.7) + abs(shift) * 0.45;
  float rCh = pattern(uv + vec2(ca, 0.0), t);
  float gCh = pattern(uv, t);
  float bCh = pattern(uv - vec2(ca, 0.0), t);

  vec3 crimson = vec3(0.98, 0.08, 0.24);
  vec3 hotpink = vec3(1.00, 0.22, 0.62);
  vec3 cyber   = vec3(0.22, 0.92, 1.00);

  vec3 col = vec3(0.06, 0.01, 0.025);
  col += crimson * rCh * 0.58;
  col += hotpink * gCh * 0.22;
  col += cyber   * bCh * 0.24 * (0.4 + 0.6 * jitter);

  vec2 c = uv - 0.5;
  float edge = smoothstep(0.32, 0.72, length(c));
  float stripe = step(0.5, fract((uv.x + uv.y) * 14.0 - t * 1.8));
  col += crimson * edge * stripe * 0.22 * (0.5 + 0.5 * sin(t * 8.0));

  float scan = sin(gl_FragCoord.y * 3.14159) * 0.5 + 0.5;
  col *= 1.0 - 0.28 * scan;
  col += (hash(gl_FragCoord.xy + fract(t) * 97.0) - 0.5) * 0.09;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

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

    const onMove = (e: PointerEvent) => {
      mouseRef.current = [
        e.clientX / Math.max(1, window.innerWidth),
        1.0 - e.clientY / Math.max(1, window.innerHeight),
      ];
    };
    window.addEventListener('pointermove', onMove, { passive: true });

    let raf = 0;
    const t0 = performance.now();
    const render = () => {
      raf = requestAnimationFrame(render);
      const p = paramsRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.floor(window.innerWidth * dpr * 0.75);
      const h = Math.floor(window.innerHeight * dpr * 0.75);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const prog = progRef.current;
      if (!prog) return;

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
      set1f('u_wannacry', p.calm ? 0 : (p.wannacry ? 1.0 : 0.0));

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      if (progRef.current) gl.deleteProgram(progRef.current);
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
