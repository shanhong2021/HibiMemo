'use strict';
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require('playwright-core');
(async () => {
  const root = path.resolve(__dirname, '..');
  const dataDir = path.join(root, '.test-data', 'debug-voice');
  fs.mkdirSync(dataDir, { recursive: true });
  const env = Object.assign({}, process.env, { HIBI_USER_DATA: dataDir, HIBI_DISABLE_AUTOSTART: '1' });
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [root], cwd: root, env });
  app.process().stdout.on('data', (d) => console.log('[main-out]', d.toString().trim()));
  app.process().stderr.on('data', (d) => console.log('[main-err]', d.toString().trim()));
  const page = await app.firstWindow();
  page.on('console', (m) => console.log('[page]', m.type(), m.text()));
  await page.waitForSelector('.note');
  const base64 = fs.readFileSync(path.join(root, 'scripts', 'fixtures', 'jfk.wav')).toString('base64');
  const v = await page.evaluate(async (b64) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return await window.hibi.transcribe(u.buffer, 'en');
  }, base64);
  console.log('transcribe:', JSON.stringify(v));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
