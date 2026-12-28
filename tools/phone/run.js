#!/usr/bin/env node
/* Time Cumulus in Safari on the real phone.  node tools/phone/run.js [--turn=mackerel,lens] [name=page.html ...]
   This Mac serves the page over Wi-Fi while the test lasts, opens it in the phone's Safari, and probe.js reports back.
   --turn is a short run that only turns those clouds. With no pages, tests renders/cumulus/index.html; a page given by
   path is tested in its place. The phone must be paired, on the same Wi-Fi, and unlocked with Safari left in front. */
const { spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.join(__dirname, '../..'), env = { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer' };
const args = process.argv.slice(2), only = args.find(a => a.startsWith('--turn='))?.slice(7).split(','), pages = args.filter(a => a.includes('=') && !a.startsWith('--')).map(a => a.split(/=(.*)/s).slice(0, 2));
if (!pages.length) pages.push(['now', path.join(root, 'renders/cumulus/index.html')]);
const ctl = (...a) => { const r = spawnSync('xcrun', ['devicectl', ...a], { env, encoding: 'utf8' }); if (r.status) throw Error((r.stderr || r.stdout).trim()); return r.stdout; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-'));
ctl('list', 'devices', '--json-output', tmp + '/d.json');
const phone = JSON.parse(fs.readFileSync(tmp + '/d.json')).result.devices.find(d => d.hardwareProperties?.platform === 'iOS' && d.hardwareProperties?.reality === 'physical' && d.connectionProperties?.pairingState === 'paired');
if (!phone) throw Error('No paired iPhone found.');
const dev = phone.identifier;

const site = tmp + '/site'; fs.mkdirSync(site);
for (const [name, file] of pages) {
  const d = `${site}/${name}/renders/cumulus`; fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(file, d + '/index.html'); fs.copyFileSync(path.join(root, 'renders/cumulus/net.js'), d + '/net.js');
  fs.cpSync(path.join(root, 'shared'), `${site}/${name}/shared`, { recursive: true });
}
fs.copyFileSync(path.join(__dirname, 'probe.js'), site + '/probe.js');
const safari = name => new Promise((ok, no) => {
  const key = require('crypto').randomBytes(9).toString('hex'), rows = [], notes = [], t0 = Date.now();
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
  const end = (f, v) => { clearTimeout(stuck); srv.close(); srv.closeAllConnections(); f(v); };
  const stuck = setTimeout(() => rows.length ? end(ok, { name, rows, notes, done: false }) : end(no, Error('Safari sent nothing in 2 minutes. ' + JSON.stringify(notes))), only ? 50e3 : 130e3);
  const srv = require('http').createServer((q, a) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    if (q.method === 'POST' && u === '/lab/' + key) { let b = ''; q.on('data', d => b += d).on('end', () => { a.end(); const m = JSON.parse(b); if (m.done) return end(ok, { name, rows, notes, done: true }); if (m.screen) m.openedAfter = ((Date.now() - t0) / 1000).toFixed(1) + ' s'; (m.name ? rows : notes).push(m); }); return; }
    // Only the copied test files, and only under this run's random address.
    const f = path.normalize(path.join(site, u.replace('/' + key, '')));
    if (!u.startsWith('/' + key + '/') || !f.startsWith(site + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { a.statusCode = 404; return a.end(); }
    let body = fs.readFileSync(f); if (f.endsWith('.html')) body = String(body).replace(/<head>/i, h => `${h}<script>window.__labKey='${key}';window.__labOnly=${JSON.stringify(only) || 'null'}</script><script src="/${key}/probe.js"></script>`);
    a.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream'); a.setHeader('cache-control', 'no-store'); a.end(body);
  }).listen(0, () => {
    const ip = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal && /^(192\.168|10|172)\./.test(i.address)).address;
    try { ctl('device', 'process', 'launch', '--device', dev, '--payload-url', `http://${ip}:${srv.address().port}/${key}/${name}/renders/cumulus/index.html`, 'com.apple.mobilesafari'); } catch (e) { end(no, e); }
  });
});
(async () => {
  let bad = 0;
  for (const [name] of pages) {
    const r = await safari(name);
    console.log(`\n${name}${r.done ? '' : '  (did not finish)'}`); for (const n of r.notes) console.log('  ' + JSON.stringify(n));
    console.table(Object.fromEntries(r.rows.map(x => [x.name, { fps: x.fps, 'slow frame ms': x.slow, 'worst ms': x.worst, 'late %': x.late, 'GPU ms': x.gpu ?? '', 'change ms': x.change ?? '', pixels: x.size }])));
    // Smooth means 57 frames a second or better, with under 3% of frames late. New clouds may hitch.
    const fail = r.rows.filter(x => !/New cloud/.test(x.name) && (x.fps < 57 || x.late > 3)); if (fail.length || !r.done) bad++;
    console.log(fail.length ? 'NOT SMOOTH: ' + fail.map(x => `${x.name} (${x.fps})`).join(', ') : r.done ? 'Smooth throughout.' : 'Unfinished: smooth as far as it got.');
  }
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(2); });
