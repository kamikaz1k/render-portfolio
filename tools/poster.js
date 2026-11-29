#!/usr/bin/env node
/* Capture renders/<name>/poster.jpg for the showcase, with the controls hidden.
   Usage: node tools/poster.js renders/hanafubuki [--key=5] [--scene=dusk] [--density=2] [--wait=9000] */
const path = require('path');
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const dir = path.resolve(args.find(a => !a.startsWith('--')) || 'renders/hanafubuki');
const opt = (k, d) => ((args.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d);
(async () => {
  const browser = await chromium.launch({ headless: false, executablePath: process.env.CHROME || undefined });
  const page = await browser.newPage({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 2 });
  await page.goto('file://' + path.join(dir, 'index.html'));
  await page.waitForTimeout(800);
  await page.evaluate(o => {
    const r = window.__render;
    if (o.scene) r.stage.applyScene(o.scene, true);
    if (o.density) r.panel.setDensity(+o.density);
    document.querySelectorAll('.rp-panel').forEach(p => (p.style.visibility = 'hidden'));
  }, { scene: opt('scene'), density: opt('density') });
  await page.keyboard.press(opt('key', '5'));
  await page.waitForTimeout(+opt('wait', 9000));
  await page.screenshot({ path: path.join(dir, 'poster.jpg'), type: 'jpeg', quality: 82 });
  await browser.close();
  console.log('wrote', path.relative(process.cwd(), path.join(dir, 'poster.jpg')));
})();
