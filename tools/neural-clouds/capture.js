#!/usr/bin/env node
/* Step 3. Render the same view with each kind of bounced light, measure the difference from the path-traced one,
   and save stills to out/img. The first run made the pictures in notes/neural-clouds. Usage: node capture.js  (needs CHROME, uses the GPU for a minute or two) */
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright'), polite = require('./polite');
const dir = path.join(__dirname, 'out/img'); fs.mkdirSync(dir, { recursive: true });
const VIEWS = {
  side: { form: 'cumulus', light: 'day', seed: 90018, bearing: 78, elev: 40 },
  back: { form: 'cumulus', light: 'gold', seed: 90018, bearing: 22, elev: 11 },
  tower: { form: 'tower', light: 'day', seed: 90041, bearing: -100, elev: 28 },
};
(async () => {
  const b = await chromium.launch({ headless: false, executablePath: process.env.CHROME || undefined });
  const p = await b.newPage(); p.on('console', m => m.type() === 'error' && console.log(m.text())); p.on('pageerror', e => console.log(e.message));
  await p.goto('file://' + path.join(__dirname, 'lab.html')); await p.addScriptTag({ path: path.join(__dirname, 'out/weights.js') });
  await p.evaluate(() => {
    window.C = NeuralClouds(document.getElementById('c'));
    window.dec = s => new Float32Array(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer);
    C.setWeights(dec(CLOUD_NET.snaps.at(-1).w)); C.state.wind = 0;
    // Pixels back to linear light through the film curve's inverse, so error is measured in light.
    window.grab = (n, w, h) => { C.shot(n, w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(document.getElementById('c'), 0, 0); window.last = c; const d = x.getImageData(0, 0, w, h).data, o = new Float32Array(w * h * 3); for (let i = 0, j = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) o[j++] = (d[i + k] / 255) ** 2.2; return o; };
    window.sync = () => { const x = new Uint8Array(4); C.gl.bindFramebuffer(C.gl.FRAMEBUFFER, null); C.gl.readPixels(0, 0, 1, 1, C.gl.RGBA, C.gl.UNSIGNED_BYTE, x); };
  });
  const save = async (name, q = 0.86) => fs.writeFileSync(path.join(dir, name + '.jpg'), Buffer.from((await p.evaluate(q => last.toDataURL('image/jpeg', q), q)).split(',')[1], 'base64'));
  const res = {};
  for (const [name, v] of Object.entries(VIEWS)) {
    await p.evaluate(v => { C.setForm(v.form); C.setLight(v.light); Object.assign(C.state, v); C.dirty('form'); C.rebake(); }, v);
    for (let k = 0; k < 64; k++) { await polite(); await p.evaluate(() => { C.trace(8, 999); sync(); }); }
    res[name] = await p.evaluate(() => {
      const W = 960, H = 600, fill = C.state.fill; C.state.fill = 0; /* sunlight only: sky fill is tuned separately in the hand version */ C.state.mode = 2; const t = grab(32, W, H);
      const cmp = m => { C.state.mode = m; const a = grab(32, W, H); let sa = 0, st = 0, n = 0, e = 0; const on = [];
        // Only pixels the cloud changes: compare with a frame that has direct light alone.
        for (let i = 0; i < a.length; i += 3) if (Math.abs(t[i] - bare[i]) > 0.01) on.push(i);
        for (const i of on) for (let k = 0; k < 3; k++) { sa += a[i + k]; st += t[i + k]; n++; }
        const g = st / sa; let e2 = 0; for (const i of on) for (let k = 0; k < 3; k++) { e += Math.abs(a[i + k] - t[i + k]); e2 += Math.abs(g * a[i + k] - t[i + k]); }
        return { err: +(e / st * 100).toFixed(1), errMatched: +(e2 / st * 100).toFixed(1), gain: +g.toFixed(3) }; };
      C.state.view = 1; const bare = grab(16, W, H); C.state.view = 0;
      const r = { hand: cmp(0), net: cmp(1) }; C.state.fill = fill; return r;
    });
    for (const [m, k] of [['hand', 0], ['net', 1], ['trace', 2]]) { await polite(); await p.evaluate(m => { C.state.mode = m; grab(48, 960, 600); }, k); await save(`${name}-${m}`); }
    console.log(name, JSON.stringify(res[name]));
  }
  await polite();
  // The learning strip: one view, each snapshot.
  const v = VIEWS.side; await p.evaluate(v => { C.setForm(v.form); C.setLight(v.light); Object.assign(C.state, v, { mode: 1 }); C.dirty('form'); C.rebake(); }, v);
  const n = await p.evaluate(() => CLOUD_NET.snaps.length);
  for (let i = 0; i < n; i++) { await polite(); await p.evaluate(i => { C.setWeights(dec(CLOUD_NET.snaps[i].w)); grab(32, 480, 300); }, i); await save(`step-${i}`, 0.82); }
  // Cost of each way of filling the light volume.
  res.ms = await p.evaluate(() => { const time = (f, n) => { f(); sync(); const t = performance.now(); for (let i = 0; i < n; i++) f(); sync(); return +((performance.now() - t) / n).toFixed(2); };
    return { net: time(() => { C.dirty('net'); C.rebake(); }, 20), trace8: time(() => C.trace(8, 999), 4) }; });
  console.log(JSON.stringify(res.ms)); fs.writeFileSync(path.join(dir, 'results.js'), '/* Written by lab/capture.js */\nwindow.RESULTS = ' + JSON.stringify(res) + ';\n'); await b.close();
})();
