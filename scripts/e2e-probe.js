'use strict';
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require('playwright-core');

(async () => {
  const root = path.resolve(__dirname, '..');
  const dataDir = path.join(root, '.test-data', 'probe-' + Date.now());
  fs.mkdirSync(dataDir, { recursive: true });
  const env = Object.assign({}, process.env, {
    HIBI_USER_DATA: dataDir,
    HIBI_DISABLE_AUTOSTART: '1',
  });
  delete env.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({ args: [root], cwd: root, env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  page.on('console', (m) => console.log('[console]', m.type(), m.text()));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.waitForSelector('.note', { timeout: 15000 });
  await page.waitForTimeout(600);

  const info = await app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows()[0];
    return { bounds: w.getBounds(), content: w.getContentBounds(), workArea: screen.getPrimaryDisplay().workArea, scale: screen.getPrimaryDisplay().scaleFactor };
  });
  console.log('window info', JSON.stringify(info));
  console.log('page info', JSON.stringify(await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, scrollH: document.documentElement.scrollHeight }))));

  // Taller bounds for design review only.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setBounds({ x: 20, y: 10, width: 392, height: 822 });
    return w.getBounds();
  });
  await page.waitForTimeout(400);
  console.log('after bounds', JSON.stringify(await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))));
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  await page.screenshot({ path: path.join(root, 'screenshots', 'probe-tall.png'), omitBackground: true });
  await app.close();
})().catch((err) => { console.error('PROBE FAILED', err); process.exit(1); });
