#!/usr/bin/env node
/* Step 2. Fit the network. Plain JavaScript, no libraries: 60 -> 32 -> 32 -> 7 (padded to 8), SiLU, Adam.
   Usage: node train.js train.bin test.bin [--epochs=60] [--out=file.js] [--final]
   Writes out/weights.js (or --out) with a few snapshots from along the way, so the page can replay the training. */
const fs = require('fs'), path = require('path');
const [trainF, testF] = process.argv.slice(2), opt = (k, d) => +((process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d);
const NI = 60, NH = 32, NO = 8, R = 67, EPOCHS = opt('epochs', 60), BATCH = 256;
const load = f => { const b = fs.readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const tr = load(trainF), te = load(testF), n = tr.length / R, m = te.length / R;
let s0 = 1; const rnd = () => { s0 = (s0 + 0x6D2B79F5) | 0; let v = Math.imul(s0 ^ (s0 >>> 15), 1 | s0); v ^= v + Math.imul(v ^ (v >>> 7), 61 | v); return ((v ^ (v >>> 14)) >>> 0) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.2831853 * rnd());

// Targets: brightness as a square root (so shadows count), direction as a share of brightness.
const enc = (d, r, o) => {
  const c = d[r + 60], a = c + 0.1;
  o[0] = Math.sqrt(c); o[1] = d[r + 61] / a; o[2] = d[r + 62] / a; o[3] = d[r + 63] / a; o[4] = d[r + 64] / a; o[5] = d[r + 65]; o[6] = d[r + 66]; o[7] = 0;
};
const stats = (get, k, N) => { const u = new Float64Array(k), v = new Float64Array(k), o = new Float64Array(k); for (let i = 0; i < N; i++) { get(i, o); for (let j = 0; j < k; j++) { u[j] += o[j]; v[j] += o[j] * o[j]; } } for (let j = 0; j < k; j++) { u[j] /= N; v[j] = Math.sqrt(Math.max(v[j] / N - u[j] * u[j], 1e-6)); } return [u, v]; };
const [mi, si] = stats((i, o) => { for (let j = 0; j < NI; j++) o[j] = tr[i * R + j]; }, NI, n);
const [mo, so] = stats((i, o) => enc(tr, i * R, o), NO, n); so[7] = 1;

// Parameters live in one array: per layer, biases then weights [out][in].
const L = [[NI, NH], [NH, NH], [NH, NO]]; let P = 0; const at = L.map(([a, b]) => { const o = P; P += b + a * b; return o; });
const w = new Float32Array(P), g = new Float32Array(P), m1 = new Float32Array(P), m2 = new Float32Array(P);
L.forEach(([a, b], l) => { for (let i = 0; i < a * b; i++) w[at[l] + b + i] = gauss() * Math.sqrt((l === 2 ? 0.3 : 1.7) / a); });
const X = [new Float32Array(NI), new Float32Array(NH), new Float32Array(NH), new Float32Array(NO)], D = L.map(([, b]) => new Float32Array(b)), S = L.map(([, b]) => new Float32Array(b));
function forward() {
  for (let l = 0; l < 3; l++) { const [a, b] = L[l], x = X[l], y = X[l + 1]; let k = at[l] + b;
    for (let j = 0; j < b; j++) { let v = w[at[l] + j]; for (let i = 0; i < a; i++) v += w[k++] * x[i]; if (l < 2) { const e = 1 / (1 + Math.exp(-v)); y[j] = v * e; S[l][j] = e * (1 + v * (1 - e)); } else y[j] = v; } }
}
function backward() {
  for (let l = 2; l >= 0; l--) { const [a, b] = L[l], x = X[l], d = D[l], p = l ? D[l - 1] : null; if (p) p.fill(0); let k = at[l] + b;
    for (let j = 0; j < b; j++) { const e = d[j]; g[at[l] + j] += e; for (let i = 0; i < a; i++, k++) { g[k] += e * x[i]; if (p) p[i] += e * w[k]; } }
    if (p) for (let i = 0; i < a; i++) p[i] *= S[l - 1][i]; }
}
const LW = [4, 1, 1, 1, 0.5, 1, 1, 0], y = new Float64Array(NO);
// Every cloud has a mirror twin across the plane of the sun, so half the time learn from that instead.
const swap = [[16, 17], [18, 19], [20, 21], [22, 23], [40, 41], [42, 43]];
const setX = (d, r, mir) => { const x = X[0]; for (let j = 0; j < NI; j++) x[j] = (d[r + j] - mi[j]) / si[j]; if (mir) for (const [a, b] of swap) { const t = x[a]; x[a] = (d[r + b] - mi[a]) / si[a]; x[b] = (d[r + a] - mi[b]) / si[b]; } };
function evaluate() { // R² of brightness on clouds the network has never seen, and relative error
  let e = 0, v = 0, u = 0, ab = 0; for (let i = 0; i < m; i++) u += te[i * R + 60]; u /= m;
  for (let i = 0; i < m; i++) { setX(te, i * R); forward(); const z = Math.max(0, X[3][0] * so[0] + mo[0]), c = te[i * R + 60]; e += (z * z - c) ** 2; v += (c - u) ** 2; ab += Math.abs(z * z - c); }
  return { r2: 1 - e / v, err: ab / m / u };
}
// Layout the shader reads: per group of four outputs, one bias texel then a column-major mat4 per four inputs.
function pack() {
  const o = new Float32Array(818 * 4); let k = 0;
  L.forEach(([a, b], l) => { const W = (j, i) => { let v = w[at[l] + b + j * a + i]; if (l === 0) v /= si[i]; if (l === 2) v *= so[j]; return v; };
    const B = j => { let v = w[at[l] + j]; if (l === 0) for (let i = 0; i < a; i++) v -= w[at[l] + b + j * a + i] * mi[i] / si[i]; if (l === 2) v = v * so[j] + mo[j]; return v; };
    for (let q = 0; q < b; q += 4) { for (let r = 0; r < 4; r++) o[k++] = B(q + r); for (let i = 0; i < a; i++) for (let r = 0; r < 4; r++) o[k++] = W(q + r, i); } });
  return o;
}
const order = Uint32Array.from({ length: n }, (_, i) => i), total = Math.floor(n / BATCH) * EPOCHS;
const marks = [0, 20, 60, 150, 400, 1200, 4000, 12000].filter(x => x < total * 0.8), snaps = []; let step = 0; const t0 = Date.now();
const snap = () => { const e = evaluate(); snaps.push({ step, ...e, w: Buffer.from(pack().buffer).toString('base64') }); console.log(`step ${step}  seen ${step * BATCH}  R² ${e.r2.toFixed(4)}  mean error ${(e.err * 100).toFixed(1)}%  ${((Date.now() - t0) / 1000).toFixed(0)}s`); };
console.log(`${n} training rows, ${m} test rows, ${P} parameters, ${total} steps`);
for (let ep = 0; ep < EPOCHS; ep++) {
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
  for (let b = 0; b + BATCH <= n; b += BATCH) {
    if (step === marks[snaps.length]) snap();
    g.fill(0);
    for (let q = 0; q < BATCH; q++) { const r = order[b + q] * R, mir = rnd() < 0.5; setX(tr, r, mir); enc(tr, r, y); if (mir) y[3] = -y[3]; forward();
      for (let j = 0; j < NO; j++) D[2][j] = LW[j] * (X[3][j] - (y[j] - mo[j]) / so[j]) / BATCH; backward(); }
    step++; const lr = 3e-3 * Math.min(1, step / 300) * (0.02 + 0.98 * 0.5 * (1 + Math.cos(Math.PI * step / total))), c1 = 1 - 0.9 ** step, c2 = 1 - 0.999 ** step;
    for (let i = 0; i < P; i++) { m1[i] += 0.1 * (g[i] - m1[i]); m2[i] += 0.001 * (g[i] * g[i] - m2[i]); w[i] -= lr * (m1[i] / c1) / (Math.sqrt(m2[i] / c2) + 1e-8); }
  }
  if (ep % 10 === 9) { const e = evaluate(); console.log(`  epoch ${ep + 1}  R² ${e.r2.toFixed(4)}  mean error ${(e.err * 100).toFixed(1)}%`); }
}
snap();
// Per-cell truth against prediction on unseen clouds, for the scatter plot.
const dots = []; for (let i = 0; i < 700; i++) { const r = Math.floor(rnd() * m) * R; setX(te, r); forward(); const z = Math.max(0, X[3][0] * so[0] + mo[0]); dots.push([+te[r + 60].toFixed(2), +(z * z).toFixed(2)]); }
const outF = (process.argv.find(a => a.startsWith('--out=')) || '').slice(6) || path.join(__dirname, 'out/weights.js');
fs.mkdirSync(path.dirname(outF), { recursive: true });
if (process.argv.includes('--final')) { snaps.splice(0, snaps.length - 1); dots.length = 0; } // a render only needs the finished network
fs.writeFileSync(outF, `/* Written by lab/train.js. Snapshots of one training run; each w is 818 RGBA32F texels, base64. */\nwindow.CLOUD_NET = ${JSON.stringify({ rows: n, test: m, params: P, batch: BATCH, seconds: Math.round((Date.now() - t0) / 1000), dots, snaps }, null, 0).replace(/\{"step"/g, '\n{"step"')};\n`);
