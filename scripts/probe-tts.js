'use strict';
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'probe-tts');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
const logPath = path.join(dataDir, 'tts.log');
const env = Object.assign({}, process.env, {
  HIBI_USER_DATA: dataDir, HIBI_DISABLE_AUTOSTART: '1', HIBI_TTS_LOG: logPath, HIBI_DISABLE_MORNING: '1',
});
delete env.ELECTRON_RUN_AS_NODE;
delete env.HIBI_TTS_DRY;

(async () => {
  const app = await electron.launch({ args: [root], cwd: root, env });
  app.process().stderr.on('data', (d) => process.stderr.write('[main-err] ' + d.toString()));
  const page = await app.firstWindow();
  await page.waitForSelector('.note');
  const status = await page.evaluate(() => window.hibi.ttsStatus());
  console.log('ttsStatus:', JSON.stringify(status));
  const t0 = Date.now();
  const r1 = await page.evaluate(() => window.hibi.speak('鸡蛋还剩1个了哦', 'zh'));
  console.log('zh speak:', JSON.stringify(r1), 'took', Date.now() - t0, 'ms');
  const t1 = Date.now();
  const r2 = await page.evaluate(() => window.hibi.speak('納豆、残り1個だよ', 'ja'));
  console.log('ja speak:', JSON.stringify(r2), 'took', Date.now() - t1, 'ms');
  await page.waitForTimeout(300);
  const engineText = await page.evaluate(() => { document.getElementById('btnSettings').click(); return document.getElementById('ttsEngine').textContent.trim(); });
  console.log('settings engine text:', engineText);
  console.log('log exists:', fs.existsSync(logPath));
  if (fs.existsSync(logPath)) console.log(fs.readFileSync(logPath, 'utf8').trim());
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
