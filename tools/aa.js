#!/usr/bin/env node
/* Score 2D petal drawing methods for aliasing (tools/aa.html), lower is smoother.
   still: RMSE vs an 8x supersampled reference over random poses (jaggies).
   shimmer: RMSE of frame-to-frame change vs the reference's over a slow tumble (crawl).
   Usage: CHROME=... node tools/aa.js '{"half":14}' '{"half":14,"quality":"high"}' ... */
const path = require('path');
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ headless: false, executablePath: process.env.CHROME || undefined });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('pageerror', e.message));
  await p.goto('file://' + path.resolve(__dirname, 'aa.html'));
  for (const a of process.argv.slice(2)) {
    const o = JSON.parse(a), r = await p.evaluate(o => window.bench(o), o);
    console.log(`${r.still.toFixed(2).padStart(6)} ${r.shimmer.toFixed(2).padStart(6)}  ${a}`);
  }
  await b.close();
})();
