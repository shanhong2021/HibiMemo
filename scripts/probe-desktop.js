'use strict';
const path = require('path');
const fs = require('fs');
const koffi = require('koffi');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'probe-desktop');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
const env = Object.assign({}, process.env, { HIBI_USER_DATA: dataDir, HIBI_DISABLE_AUTOSTART: '1' });
delete env.ELECTRON_RUN_AS_NODE;

(async () => {
  const u = koffi.load('user32.dll');
  const GetWindowLongPtrW = u.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)');
  const GetWindow = u.func('void * __stdcall GetWindow(void *hWnd, uint32_t uCmd)');
  const IsWindowVisible = u.func('bool __stdcall IsWindowVisible(void *hWnd)');
  const GetClassNameW = u.func('int __stdcall GetClassNameW(void *hWnd, _Out_ uint16_t *buf, int nMax)');
  const classOf = (h) => { const buf = new Uint16Array(128); GetClassNameW(h, buf, 128); return Buffer.from(buf.buffer).toString('utf16le').replace(/\0.*$/, ''); };

  const app = await electron.launch({ args: [root], cwd: root, env });
  app.process().stdout.on('data', (d) => process.stdout.write('[main] ' + d.toString()));
  app.process().stderr.on('data', (d) => process.stderr.write('[main-err] ' + d.toString()));
  const page = await app.firstWindow();
  await page.waitForSelector('.note');
  const hex = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getNativeWindowHandle().toString('hex'));
  const hwnd = BigInt('0x' + Buffer.from(hex, 'hex').reverse().toString('hex'));
  console.log('hwnd', hwnd.toString());
  const state = (label) => {
    const ex = Number(GetWindowLongPtrW(hwnd, -20)) >>> 0;
    // Walk the whole z-order chain above our window and collect every *visible* window.
    const above = [];
    let cur = GetWindow(hwnd, 3);
    for (let i = 0; i < 400 && cur; i++) {
      if (IsWindowVisible(cur)) above.push(classOf(cur));
      cur = GetWindow(cur, 3);
    }
    const below = [];
    cur = GetWindow(hwnd, 2);
    for (let i = 0; i < 400 && cur; i++) {
      if (IsWindowVisible(cur)) below.push(classOf(cur));
      cur = GetWindow(cur, 2);
    }
    console.log(label, JSON.stringify({
      visible: IsWindowVisible(hwnd), toolWindow: !!(ex & 0x80), appWindow: !!(ex & 0x40000), topmost: !!(ex & 0x8),
      visibleAboveCount: above.length, visibleAbove: above.slice(0, 8), visibleBelowCount: below.length, visibleBelow: below.slice(0, 8),
    }));
  };
  await page.waitForTimeout(500);
  state('startup (desktop mode)');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
  await page.waitForTimeout(300);
  state('after focus()');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].blur());
  await page.waitForTimeout(600);
  state('after blur() -> should be pinned bottom');
  // switch to front mode
  await page.evaluate(() => window.hibi.updateSettings({ pinMode: 'front' }));
  await page.waitForTimeout(400);
  state('front mode');
  await page.evaluate(() => window.hibi.updateSettings({ pinMode: 'desktop' }));
  await page.waitForTimeout(300);
  state('back to desktop mode (still focused is ok)');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].blur());
  await page.waitForTimeout(500);
  state('back to desktop mode after blur -> pinned bottom');
  const SetWindowPos = u.func('bool __stdcall SetWindowPos(void *hWnd, void *hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)');
  const SWP = 0x0001 | 0x0002 | 0x0010 | 0x0200;
  const ok = SetWindowPos(hwnd, 1n, 0, 0, 0, 0, SWP);
  console.log('manual SetWindowPos(HWND_BOTTOM) from probe:', ok);
  await page.waitForTimeout(300);
  state('after manual pinBottom');
  await page.evaluate(() => window.hibi.updateSettings({ pinMode: 'front' }).then((s) => console.log('front again settings', s.pinMode)));
  await page.waitForTimeout(300);
  state('front again');
  console.log('main says alwaysOnTop:', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()),
    'pinMode:', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused()));
  await page.evaluate(() => window.hibi.updateSettings({ pinMode: 'desktop' }));
  await page.waitForTimeout(500);
  state('desktop again (no probe pin)');
  // Now try toggling through Electron directly.
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setAlwaysOnTop(true, 'floating'); w.moveTop(); });
  await page.waitForTimeout(400);
  console.log('after direct win.setAlwaysOnTop(true):', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()));
  state('direct front');
  // desktop -> front cycle without touching SetWindowPos from probe
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setAlwaysOnTop(false));
  await page.waitForTimeout(300);
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setAlwaysOnTop(true, 'floating'); w.moveTop(); });
  await page.waitForTimeout(400);
  state('direct front #2');
  const trayCheck = await app.evaluate(({ app: a }) => ({ login: a.getLoginItemSettings().openAtLogin }));
  console.log('login item:', JSON.stringify(trayCheck));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
