/* GLSL chunks shared by renders. Concatenate into shader sources. */
(function () {
  'use strict';
  const RP = (window.RP = window.RP || {});
  RP.glsl = RP.glsl || {};

  // Ashima Arts / Stefan Gustavson simplex noise, MIT. Period 289 on every axis.
  RP.glsl.noise = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

  // Wind field. Mirrors RP.Wind.windAt (wind.js); keep the two in step.
  RP.glsl.wind = /* glsl */ `
#define MAX_GUSTS 8
#define MAX_VORT 16
#define MAX_BLOBS 32
uniform float uBase, uTurb, uFreq, uH;
uniform vec2 uDir;
uniform vec3 uAdv;
uniform int uGustN; uniform vec4 uGust[MAX_GUSTS];
uniform int uVortN; uniform vec4 uVortA[MAX_VORT]; uniform vec4 uVortB[MAX_VORT]; uniform float uVortL[MAX_VORT];
uniform int uBlobN; uniform vec4 uBlobA[MAX_BLOBS]; uniform vec4 uBlobB[MAX_BLOBS];

vec3 windPsi(vec3 q) {
  return vec3(snoise(q + vec3(uAdv.z, 0.0, 31.4)),
              snoise(q + vec3(-17.1, uAdv.z, 0.0)),
              snoise(q + vec3(0.0, -41.7, -uAdv.z)));
}

vec3 windAt(vec3 p) {
  float yy = max(p.y, 0.0);
  float prof = 0.5 + 0.5 * min(1.0, yy / uH);
  vec3 w = vec3(uDir.x, 0.0, uDir.y) * uBase * prof;

  // curl of a noise vector potential: divergence-free swirls, carried downwind
  vec3 q = vec3(p.x * uFreq - uAdv.x, p.y * uFreq, p.z * uFreq - uAdv.y);
  const float e = 0.35;
  vec3 p0 = windPsi(q);
  vec3 px = windPsi(q + vec3(e, 0.0, 0.0));
  vec3 py = windPsi(q + vec3(0.0, e, 0.0));
  vec3 pz = windPsi(q + vec3(0.0, 0.0, e));
  vec3 c = vec3((py.z - p0.z) - (pz.y - p0.y),
                (pz.x - p0.x) - (px.z - p0.z),
                (px.y - p0.y) - (py.x - p0.x));
  float amp = uTurb * 0.42 / e;
  float near = smoothstep(0.0, 1.6, yy);
  w.x += c.x * amp;
  w.y += c.y * amp * (0.35 + 0.65 * near);
  w.z += c.z * amp * 0.8;

  // gust fronts: sharp leading edge, long tail, uplift at the front
  float s = p.x * uDir.x + p.z * uDir.y;
  float perp = -p.x * uDir.y + p.z * uDir.x;
  for (int k = 0; k < MAX_GUSTS; k++) {
    if (k >= uGustN) break;
    vec4 g = uGust[k]; // front, width, amp*env, phase
    float d = s - g.x;
    float en = d > 0.0 ? exp(-d * d * 0.5) : exp(d / g.y);
    if (en < 0.004) continue;
    float m = (0.6 + 0.4 * sin(perp * 0.21 + g.w)) * (0.55 + 0.45 * prof);
    float a = g.z * en * m;
    float veer = a * 0.28 * sin(g.w * 1.7 + s * 0.13 + perp * 0.05);
    w.x += uDir.x * a - uDir.y * veer;
    w.z += uDir.y * a + uDir.x * veer;
    w.y += a * (d > 0.0 ? 0.22 : 0.06) * (0.4 + near);
  }

  // vortices: Lamb-Oseen core, localised along and around the axis
  for (int k = 0; k < MAX_VORT; k++) {
    if (k >= uVortN) break;
    vec4 A = uVortA[k]; // centre, radius
    vec4 B = uVortB[k]; // axis, strength*env
    vec3 d = p - A.xyz;
    float axial = dot(d, B.xyz);
    vec3 r = d - B.xyz * axial;
    float r2 = dot(r, r);
    float R2 = A.w * A.w;
    float loc = exp(-r2 / (9.0 * R2) - axial * axial / (16.0 * R2));
    if (loc < 0.003) continue;
    float kk = B.w * (1.0 - exp(-r2 / R2)) / (r2 + 1e-3) * loc;
    w += kk * cross(B.xyz, r);
    w += B.xyz * uVortL[k] * exp(-r2 / R2) * loc;
  }

  // pointer strokes
  for (int k = 0; k < MAX_BLOBS; k++) {
    if (k >= uBlobN) break;
    vec4 A = uBlobA[k]; // centre, radius
    vec4 B = uBlobB[k]; // velocity, strength
    vec3 d = p - A.xyz; d.z *= 0.3;
    float q2 = dot(d, d) / (A.w * A.w);
    if (q2 > 6.0) continue;
    w += B.xyz * exp(-q2) * B.w;
  }
  return w;
}
`;

  RP.glsl.quat = /* glsl */ `
vec4 qmul(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
vec4 qaxis(vec3 ax, float an) { return vec4(ax * sin(an * 0.5), cos(an * 0.5)); }
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
`;

  // PCG-style hash RNG (GLSL ES 3.0). Seed rs, then call rnd().
  RP.glsl.rng = /* glsl */ `
uint rs;
float rnd() {
  rs = rs * 747796405u + 2891336453u;
  uint w = ((rs >> ((rs >> 28u) + 4u)) ^ rs) * 277803737u;
  w = (w >> 22u) ^ w;
  return float(w) * (1.0 / 4294967296.0);
}
float rr(float a, float b) { return a + rnd() * (b - a); }
`;
})();
