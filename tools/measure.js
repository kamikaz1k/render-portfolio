#!/usr/bin/env node
/* Open a render in a real (headed) Chromium on this machine's GPU, step through
   presets, and report frame rate, particle count and console errors.
   Usage: node tools/measure.js renders/hanafubuki [keys=2,4,6] [--density=3] [--shots=dir]
   Needs Playwright (npm i) and a Chromium build: set CHROME=/path or let Playwright find its own. */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const target = args.find(a => !a.startsWith('--') && !/^[\d,]+$/.test(a)) || 'renders/hanafubuki';
const keys = (args.find(a => /^[\d,]+$/.test(a)) || '2,4,6').split(',');
const opt = k => (args.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1];
const density = opt('density');
const shots = opt('shots');
const file = path.resolve(target.endsWith('.html') ? target : path.join(target, 'index.html'));

(async () => {
  const browser = await chromium.launch({ headless: false, executablePath: process.env.CHROME || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('file://' + file);
  await page.waitForTimeout(1500);
  const gpu = await page.evaluate(() => {
    const g = document.createElement('canvas').getContext('webgl2');
    const e = g && g.getExtension('WEBGL_debug_renderer_info');
    return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
  console.log('GPU:', gpu, ' file:', path.relative(process.cwd(), file));
  if (density) await page.evaluate(v => window.__render.panel.setDensity(+v), density);
  if (shots) fs.mkdirSync(shots, { recursive: true });
  for (const k of keys) {
    await page.keyboard.press(k);
    await page.waitForTimeout(8000);
    const r = await page.evaluate(() => new Promise(res => {
      const ts = [];
      const f = t => { ts.push(t); if (ts.length < 240) requestAnimationFrame(f); else {
        const d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]);
        d.sort((a, b) => a - b);
        res({ fps: +(1000 / (d.reduce((a, b) => a + b) / d.length)).toFixed(1), p95: +d[Math.floor(d.length * 0.95)].toFixed(1),
              count: window.__render ? window.__render.count : null });
      } };
      requestAnimationFrame(f);
    }));
    console.log(`key ${k}: ${r.fps} fps, p95 ${r.p95} ms, ${r.count} particles`);
    if (shots) await page.screenshot({ path: path.join(shots, `key-${k}.png`) });
  }
  if (errors.length) console.log('errors:\n' + errors.slice(0, 10).join('\n'));
  await browser.close();
})();
