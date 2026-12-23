'use strict';
const path = require('path');
const fs = require('fs');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'probe-top');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
const env = Object.assign({}, process.env, { HIBI_USER_DATA: dataDir, HIBI_DISABLE_AUTOSTART: '1' });
delete env.ELECTRON_RUN_AS_NODE;

(async () => {
  const app = await electron.launch({ args: [root], cwd: root, env });
  app.process().stdout.on('data', (d) => process.stdout.write('[main] ' + d.toString()));
  const page = await app.firstWindow();
  await page.waitForSelector('.note');
  await page.waitForTimeout(600);
  const q = async (label) => {
    const r = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return { apiTop: w.isAlwaysOnTop(), focused: w.isFocused(), visible: w.isVisible() };
    });
    console.log(label, JSON.stringify(r));
  };
  await q('initial');
  for (let i = 1; i <= 3; i++) {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setAlwaysOnTop(true, 'floating'));
    await page.waitForTimeout(250);
    await q('setAlwaysOnTop(true) #' + i);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setAlwaysOnTop(false));
    await page.waitForTimeout(250);
    await q('setAlwaysOnTop(false) #' + i);
  }
  // via settings IPC only
  await page.evaluate(() => window.hibi.updateSettings({ pinMode: 'front' }));
  await page.waitForTimeout(300);
  await q('ipc front');
  await page.evaluate(() => window.hibi.updateSettings({ pinMode: 'desktop' }));
  await page.waitForTimeout(300);
  await q('ipc desktop');
  await page.evaluate(() => window.hibi.updateSettings({ pinMode: 'front' }));
  await page.waitForTimeout(300);
  await q('ipc front #2');
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
