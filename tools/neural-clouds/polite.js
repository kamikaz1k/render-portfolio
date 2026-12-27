/* Share the GPU: with LAB_YIELD="pattern" set, wait while any process matching it is running.
   polite.idle() also waits until the GPU itself is quiet, whatever is using it (macOS only; call it while we draw nothing). */
const { spawnSync } = require('child_process');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async () => {
  if (!process.env.LAB_YIELD) return;
  let said = false;
  while (spawnSync('pgrep', ['-f', process.env.LAB_YIELD]).status === 0) { if (!said) { console.log('paused', new Date().toTimeString().slice(0, 8)); said = true; } await sleep(15000); }
  if (said) console.log('resumed', new Date().toTimeString().slice(0, 8));
};

const load = () => { const m = /"Device Utilization %"=(\d+)/.exec(spawnSync('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator']).stdout?.toString() || ''); return m ? +m[1] : 0; };
module.exports.idle = async () => {
  if (!process.env.LAB_YIELD) return;
  for (let quiet = 0, said = false; quiet < 2;) {
    await module.exports(); await sleep(1500);
    if (load() < 40) quiet++; else { quiet = 0; if (!said) { console.log('GPU busy, waiting', new Date().toTimeString().slice(0, 8)); said = true; } await sleep(20000); }
  }
};
