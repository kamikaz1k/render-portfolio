/* Runs inside the page on the phone, before the page's own scripts. Measures the gap between frames as shown,
   then the time one frame takes with the GPU made to finish. */
(() => {
// Results go back to the Mac that served the page.
let sent = Promise.resolve();
const post = m => (sent = sent.then(() => fetch('/lab/' + window.__labKey, { method: 'POST', body: JSON.stringify(m) })).catch(() => {})), wait = ms => new Promise(r => setTimeout(r, ms));
window.addEventListener('error', e => post({ error: String(e.message || 'a file did not load') }), true);
let gl, size = [0, 0], sync = false, work = [], gaps = [], last = 0;
const px = new Uint8Array(4), GL = WebGL2RenderingContext.prototype, view = GL.viewport, raf = window.requestAnimationFrame.bind(window);
GL.viewport = function (x, y, w, h) { gl = this; if (w > 200 && w !== this.canvas.width) size = [w, h]; return view.call(this, x, y, w, h); };
window.requestAnimationFrame = fn => raf(t => {
  if (last && t > last) gaps.push(t - last); last = t;
  const a = performance.now(); fn(t);
  if (sync && gl) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); work.push(performance.now() - a); }
});
const at = (l, q) => { const s = [...l].sort((a, b) => a - b); return +(s[Math.min(s.length - 1, Math.floor(q * s.length))] || 0).toFixed(1); };
async function watch(name, ms, during) {
  gaps = []; last = 0; const stop = during && setInterval(during, 16); await wait(ms); clearInterval(stop);
  const g = gaps, sum = g.reduce((a, b) => a + b, 0);
  return { name, fps: +(g.length * 1000 / sum).toFixed(1), typical: at(g, .5), slow: at(g, .95), worst: at(g, 1), late: +(g.filter(x => x > 25).length / g.length * 100).toFixed(1), size: size.join('×') };
}
async function gpu(ms = 900) { sync = true; work = []; await wait(ms); sync = false; return at(work.slice(5), .5); }

async function cumulus() {
  const only = window.__labOnly;   // a short run: just turning these clouds, at normal distance and close
  const $ = i => document.getElementById(i), stage = $('stage'); stage.setPointerCapture = () => {};
  post({ screen: `${innerWidth}×${innerHeight} @${devicePixelRatio}`, browser: navigator.userAgent.match(/Version\/\S+.*Safari/)?.[0], visible: document.visibilityState });
  document.addEventListener('visibilitychange', () => post({ interrupted: document.visibilityState }));
  await wait(1500);
  const turn = async label => { let n = 0; const ev = (t, x, y) => stage.dispatchEvent(new PointerEvent(t, { pointerId: 7, clientX: x, clientY: y, bubbles: true })); ev('pointerdown', 200, 250); post(await watch(label, 2500, () => ev('pointermove', 200 + 90 * Math.sin(++n / 25), 250 + 30 * Math.sin(n / 40)))); ev('pointerup', 200, 250); };
  if (only) { for (const k of only) { const b = $('forms').querySelector(`[data-k=${k}]`); b.click(); await wait(900); await turn('Turning ' + b.textContent.trim()); __render.state.dist *= .35; await wait(300); await turn('Turning ' + b.textContent.trim() + ', close'); } return; }
  for (const b of $('forms').querySelectorAll('[data-k]')) {
    const change = await watch('', 900, (n => () => { if (!n++) b.click(); })(0));
    const r = await watch(b.textContent.trim(), 2500); r.change = change.worst; r.gpu = await gpu(); post(r);
    // Pinched right in, so cloud fills the screen: the most work a page can be asked for.
    __render.state.dist *= .35; await wait(300); const c = await watch(b.textContent.trim() + ', close', 2200); c.gpu = await gpu(700); post(c);
  }
  $('forms').querySelector('[data-k=cumulus]').click(); await wait(800);
  await turn('Dragging round it'); let n = 0;
  if ($('advanced').hidden) $('more').click(); await wait(800); post(await watch('Controls open', 2500));
  const s = $('bearing'), from = +s.value; n = 0;
  post(await watch('Moving the sun', 2500, () => { s.value = from + 25 * Math.sin(++n / 30); s.dispatchEvent(new Event('input', { bubbles: true })); }));
  await wait(400); n = 0; post(await watch('New cloud, 4 taps', 2400, () => { if (n++ % 36 === 0) $('seed').click(); }));
}
window.addEventListener('load', () => cumulus().catch(e => post({ error: String(e) })).then(() => post({ done: true })));
})();
