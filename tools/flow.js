#!/usr/bin/env node
/* Flow quality for renders that expose window.__clump and window.__div (Hanafubuki Layers).
   Per preset: clumping (petals per screen cell, variance / mean; 1 is an even scatter),
   how alike neighbouring layers' winds are on the same screen points (correlation),
   and divergence / vorticity of each layer's wind (0 means nothing bunches or thins).
   Usage: CHROME=/path node tools/flow.js renders/hanafubuki-layers [keys=3,4,5] */
const path = require('path');
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const target = args.find(a => !/^[\d,]+$/.test(a)) || 'renders/hanafubuki-layers';
const keys = (args.find(a => /^[\d,]+$/.test(a)) || '3,4,5').split(',');
(async () => {
  const b = await chromium.launch({ headless: false, executablePath: process.env.CHROME || undefined });
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('file://' + path.resolve(target, 'index.html')); await p.waitForTimeout(800);
  for (const k of keys) {
    await p.keyboard.press(k); await p.waitForTimeout(6000);
    const r = await p.evaluate(() => new Promise(res => {
      const o = [];
      const t = () => { o.push(window.__clump()); if (o.length < 24) setTimeout(t, 250); else {
        const avg = f => (o.reduce((a, x) => a + x[f], 0) / o.length).toFixed(2);
        res({ vmr: avg('vmr'), c01: avg('c01'), c12: avg('c12'), div: window.__div().replace(/\n/g, '; ') });
      } };
      t();
    }));
    console.log(`key ${k}: clumping ${r.vmr}, layers alike far-mid ${r.c01} mid-near ${r.c12}\n  ${r.div}`);
  }
  await b.close();
})();
