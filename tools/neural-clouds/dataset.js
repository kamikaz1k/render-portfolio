#!/usr/bin/env node
/* Step 1. Path trace many clouds and write (60 readings -> 7 answers) pairs.
   Usage: node dataset.js out.bin [--n=36] [--passes=32] [--paths=8] [--cells=12000] [--test] */
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright'), polite = require('./polite');
const A = process.argv.slice(2), out = A[0], opt = (k, d) => +((A.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d);
const test = A.includes('--test'), N = opt('n', 36), passes = opt('passes', 32), paths = opt('paths', 8), cells = opt('cells', 12000);
const FORMS = ['cumulus', 'tower', 'anvil', 'thunder', 'lens', 'mackerel', 'field', 'streets'];
(async () => {
  await polite.idle();
  const b = await chromium.launch({ headless: false, executablePath: process.env.CHROME || undefined });
  const p = await b.newPage(); p.on('console', m => m.type() === 'error' && console.log(m.text())); p.on('pageerror', e => console.log(e.message));
  await p.goto('file://' + path.join(__dirname, 'lab.html'));
  await p.evaluate(() => { window.C = NeuralClouds(document.getElementById('c')); C.rebake(); C.feat = C.lab.program(C.lab.FS_FEAT, 'feat'); C.tF = C.lab.tex3(12, C.gl.RGBA16F, C.gl.RGBA, C.lab.DIM_LIGHT, false, false); });
  const fd = fs.openSync(out, 'w'); let rows = 0; const t0 = Date.now();
  // Quasi-random spread over shape, sun, thickness and roughness. Test clouds use seeds training never sees.
  const h = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  for (let i = 0; i < N; i++) {
    const j = i + (test ? 501 : 1);
    const cfg = { form: FORMS[i % FORMS.length], seed: test ? 90000 + i * 17 : 100 + i * 13,
      bearing: h(j, 2) * 360 - 180, elev: 1 + 84 * h(j, 3) ** 1.3, density: 0.3 + 1.7 * h(j, 5), erosion: 1.6 * h(j, 11) };
    await polite.idle();
    await p.evaluate(c => { C.setForm(c.form); Object.assign(C.state, c); C.dirty('form'); C.rebake(); }, cfg);
    for (let k = 0; k < passes; k++) { await polite(); await p.evaluate(n => { C.trace(n, C.lab.DIM_LIGHT[2]); const x = new Uint8Array(4); C.gl.readPixels(0, 0, 1, 1, C.gl.RGBA, C.gl.UNSIGNED_BYTE, x); C.gl.finish(); }, paths); }
    const s = await p.evaluate(cells => {
      const L = C.lab, [w, hh, d] = L.DIM_LIGHT, n = w * hh * d, A = new Float32Array(n * 4), B = new Float32Array(n * 4);
      L.readSlices(L.tTrace[0], (z, a) => A.set(a, z * w * hh * 4)); L.readSlices(L.tTrace[1], (z, a) => B.set(a, z * w * hh * 4));
      const on = []; for (let i = 0; i < n; i++) if (B[i * 4 + 1] + B[i * 4 + 2] > 0) on.push(i);
      const total = on.length;
      for (let i = on.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [on[i], on[j]] = [on[j], on[i]]; }
      const pick = on.slice(0, cells), R = 67, o = new Float32Array(pick.length * R);
      for (let q = 0; q < 15; q++) {
        L.bake(C.feat, C.tF, Object.assign(L.shared(), { uSunDir: L.sunDir(), uAux: 6, uPick: q }));
        const F = new Float32Array(n * 4); L.readSlices(C.tF, (z, a) => F.set(a, z * w * hh * 4));
        pick.forEach((c, r) => { for (let e = 0; e < 4; e++) o[r * R + q * 4 + e] = F[c * 4 + e]; });
      }
      pick.forEach((c, r) => { for (let e = 0; e < 4; e++) o[r * R + 60 + e] = A[c * 4 + e]; for (let e = 0; e < 3; e++) o[r * R + 64 + e] = B[c * 4 + e]; });
      const u = new Uint8Array(o.buffer); let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
      return { b: btoa(t), total, rows: pick.length };
    }, cells);
    fs.writeSync(fd, Buffer.from(s.b, 'base64')); rows += s.rows;
    console.log(i, cfg.form, `sun ${cfg.elev.toFixed(0)}° dens ${cfg.density.toFixed(2)}`, `${s.total} live cells`, `${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  fs.closeSync(fd); console.log(rows, 'rows,', passes * paths, 'paths per cell'); await b.close();
})();
