'use strict';
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'shot-stock');
const skin = process.argv[2] || 'cream';
const lang = process.argv[3] || '';
const out = process.argv[4] || path.join(root, 'screenshots', 'stock-' + skin + '.png');
const env = Object.assign({}, process.env, {
  HIBI_USER_DATA: dataDir, HIBI_DISABLE_AUTOSTART: '1', HIBI_TTS_DRY: '1', HIBI_DISABLE_MORNING: '1', HIBI_DISABLE_WEATHER: '1',
});
delete env.ELECTRON_RUN_AS_NODE;
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

(async () => {
  const app = await electron.launch({ args: [root], cwd: root, env });
  const page = await app.firstWindow();
  await page.waitForSelector('.note');
  if (skin !== 'cream' || lang) {
    await page.evaluate(([s, l]) => window.hibi.updateSettings(l ? { skin: s, stockVoiceLang: l } : { skin: s }), [skin, lang]);
    await page.waitForTimeout(250);
  }
  await page.click('#tabStock');
  await page.waitForTimeout(350);
  const shot = await app.evaluate(async ({ BrowserWindow }) => {
    const img = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
    return img.toPNG().toString('base64');
  });
  fs.writeFileSync(out, Buffer.from(shot, 'base64'));
  console.log('saved', out, await page.evaluate(() => JSON.stringify({ w: innerWidth, h: innerHeight })));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
