'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./store');
const cloud = require('./cloud');
const { transcribeWav, getEngineStatus } = require('./speech');
const { createDesktopLayer } = require('./desktop-layer');
const tts = require('./tts');
const weather = require('./weather');
const mail = require('./mail');

const DEFAULT_WIDTH = 392;
const DEFAULT_HEIGHT = 822;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 570;
const MAX_WIDTH = 680;
const MAX_HEIGHT = 1300;
const EDGE_MARGIN = 96;

// Keep all app data in a dedicated folder. Tests can point HIBI_USER_DATA elsewhere.
if (process.env.HIBI_USER_DATA) {
  const dir = path.resolve(process.env.HIBI_USER_DATA);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  app.setPath('userData', dir);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let store = null;
let win = null;
let tray = null;
let desktop = null;
let isQuitting = false;
let boundsTimer = null;
let syncTimer = null;
let lastObservedHash = '';
let lastConflictSig = '';
let dragOrigin = null; // window bounds when a custom drag (grab anywhere) started

const wantsSmoke = process.argv.includes('--smoke-test');

function log() {
  if (!app.isPackaged) console.log.apply(console, arguments);
}

function clampNumber(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getWorkAreaFor(bounds) {
  const displays = screen.getAllDisplays();
  let best = null;
  let bestArea = -1;
  for (const d of displays) {
    const wa = d.workArea;
    const ix = Math.max(0, Math.min(bounds.x + bounds.width, wa.x + wa.width) - Math.max(bounds.x, wa.x));
    const iy = Math.max(0, Math.min(bounds.y + bounds.height, wa.y + wa.height) - Math.max(bounds.y, wa.y));
    const area = ix * iy;
    if (area > bestArea) {
      bestArea = area;
      best = d;
    }
  }
  return (best || screen.getPrimaryDisplay()).workArea;
}

function localDateKey(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// "Now" for the morning briefing. Tests may pin it with HIBI_TEST_NOW (ISO local time).
function briefNow() {
  const forced = process.env.HIBI_TEST_NOW;
  if (forced) {
    const d = new Date(forced);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function shouldMorningBrief(now) {
  if (process.env.HIBI_DISABLE_MORNING === '1') return false;
  if (!store || !store.data.settings.morningBrief) return false;
  const h = now.getHours();
  // First launch of the day between 04:00 and 11:59 counts as "morning".
  if (h < 4 || h >= 12) return false;
  return store.data.lastBriefDate !== localDateKey(now);
}

function scheduleMorningBrief() {
  if (wantsSmoke || !win || win.isDestroyed()) return;
  const now = briefNow();
  if (!shouldMorningBrief(now)) return;
  store.setLastBriefDate(localDateKey(now));
  const target = win;
  setTimeout(() => {
    if (!target.isDestroyed()) target.webContents.send('ui:morning-brief', { date: localDateKey(now) });
  }, 1300);
  log('[brief] morning briefing scheduled for', localDateKey(now));
}

// Fractional display scaling can round a frameless window a few DIPs wider when its
// position falls between physical pixels. Nudge the position until the requested size
// sticks, so the window never creeps larger on every relaunch.
function snapWindowToSize(w, wantW, wantH) {
  if (!w || w.isDestroyed()) return;
  const width = Math.round(wantW);
  const height = Math.round(wantH);
  const cur = w.getBounds();
  if (cur.width === width && cur.height === height) return;
  for (let d = 0; d <= 5; d++) {
    const offsets = d === 0 ? [0] : [-d, d];
    for (const dx of offsets) {
      w.setBounds({ x: cur.x + dx, y: cur.y, width, height }, false);
      const got = w.getBounds();
      if (got.width === width && got.height === height) return;
    }
  }
  w.setBounds({ x: cur.x, y: cur.y, width, height }, false);
}

function clampBoundsToArea(b, area) {
  const maxW = Math.min(MAX_WIDTH, area.width);
  const maxH = Math.min(MAX_HEIGHT, area.height);
  const minW = Math.min(MIN_WIDTH, maxW);
  const minH = Math.min(MIN_HEIGHT, maxH);
  const width = clampNumber(Math.round(b.width), minW, maxW);
  const height = clampNumber(Math.round(b.height), minH, maxH);
  const x = clampNumber(Math.round(b.x), area.x, area.x + area.width - width);
  const y = clampNumber(Math.round(b.y), area.y, area.y + area.height - height);
  return { x, y, width, height };
}

function computeInitialBounds(saved) {
  const primary = screen.getPrimaryDisplay().workArea;
  if (saved && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(saved[k]))) {
    const display = screen.getDisplayMatching({
      x: Math.round(saved.x),
      y: Math.round(saved.y),
      width: Math.max(1, Math.round(saved.width)),
      height: Math.max(1, Math.round(saved.height)),
    });
    const clamped = clampBoundsToArea(saved, display.workArea);
    // Only reuse a saved position if a meaningful part of it is on that display.
    const overlapX = Math.min(clamped.x + clamped.width, display.workArea.x + display.workArea.width) - Math.max(clamped.x, display.workArea.x);
    const overlapY = Math.min(clamped.y + clamped.height, display.workArea.y + display.workArea.height) - Math.max(clamped.y, display.workArea.y);
    if (overlapX >= 140 && overlapY >= 120) return clamped;
  }
  const width = Math.min(DEFAULT_WIDTH, primary.width - 24);
  const height = Math.min(DEFAULT_HEIGHT, primary.height - 20);
  return clampBoundsToArea({
    width,
    height,
    x: primary.x + primary.width - width - EDGE_MARGIN,
    y: primary.y + Math.max(10, Math.round((primary.height - height) / 2) - 12),
  }, primary);
}

function persistBoundsNow() {
  if (!win || win.isDestroyed() || !store) return;
  store.setBounds(win.getBounds());
}

function queueBoundsSave() {
  if (boundsTimer) clearTimeout(boundsTimer);
  boundsTimer = setTimeout(() => {
    boundsTimer = null;
    persistBoundsNow();
  }, 350);
}

function applyPinMode() {
  if (!win || win.isDestroyed() || !store) return;
  const mode = store.data.settings.pinMode;
  if (mode === 'front') {
    win.setAlwaysOnTop(true, 'floating');
    if (win.isVisible()) win.moveTop();
  } else {
    win.setAlwaysOnTop(false);
    // If the user just switched modes from the settings sheet, let the window stay
    // in front until they click elsewhere; the blur handler drops it to the desktop.
    if (win.isVisible() && !win.isFocused()) desktop.pinBottom(win);
  }
}

function launchConfig() {
  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
  if (app.isPackaged) {
    return { path: portableExe || process.execPath, args: [] };
  }
  return { path: process.execPath, args: [path.resolve(app.getAppPath())] };
}

function applyOpenAtLogin(enabled) {
  if (process.env.HIBI_DISABLE_AUTOSTART === '1') return;
  try {
    const cfg = launchConfig();
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: cfg.path, args: cfg.args });
  } catch (err) {
    log('[main] setLoginItemSettings failed:', err.message);
  }
}

function rebuildTrayMenu() {
  if (!tray || !store) return;
  const s = store.data.settings;
  const visible = Boolean(win && !win.isDestroyed() && win.isVisible());
  const menu = Menu.buildFromTemplate([
    { label: '显示便签', click: () => showWindow(true) },
    { label: '隐藏便签', enabled: visible, click: () => hideWindow() },
    { type: 'separator' },
    {
      label: '贴在桌面（其他窗口会盖住它）',
      type: 'radio',
      checked: s.pinMode === 'desktop',
      click: () => setSettingsFromMain({ pinMode: 'desktop' }),
    },
    {
      label: '总在最前',
      type: 'radio',
      checked: s.pinMode === 'front',
      click: () => setSettingsFromMain({ pinMode: 'front' }),
    },
    { type: 'separator' },
    {
      label: '设置…',
      click: () => {
        showWindow(true);
        if (win && !win.isDestroyed()) win.webContents.send('ui:open-settings');
      },
    },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: Boolean(s.openAtLogin),
      click: (item) => setSettingsFromMain({ openAtLogin: Boolean(item.checked) }),
    },
    { type: 'separator' },
    { label: '退出 HibiMemo', click: () => quitApp() },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  try {
    let image = nativeImage.createFromPath(path.join(app.getAppPath(), 'assets', 'icon.ico'));
    if (image.isEmpty()) {
      image = nativeImage.createFromPath(path.join(app.getAppPath(), 'assets', 'icon.png'));
      image = image.resize({ width: 32, height: 32 });
    }
    tray = new Tray(image);
    tray.setToolTip('HibiMemo 冰箱便签');
    tray.on('click', () => {
      if (!win || win.isDestroyed()) return;
      if (win.isVisible() && win.isFocused()) hideWindow();
      else showWindow(true);
    });
    tray.on('double-click', () => showWindow(true));
    rebuildTrayMenu();
  } catch (err) {
    console.error('[main] tray failed:', err.message);
  }
}

function showWindow(focus) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  const mode = store.data.settings.pinMode;
  if (focus) {
    win.moveTop();
    win.focus();
    if (mode === 'front') win.setAlwaysOnTop(true, 'floating');
  } else {
    if (mode === 'desktop') desktop.pinBottom(win);
    else win.setAlwaysOnTop(true, 'floating');
  }
  rebuildTrayMenu();
}

function hideWindow() {
  if (!win || win.isDestroyed()) return;
  persistBoundsNow();
  win.hide();
  rebuildTrayMenu();
}

function quitApp() {
  isQuitting = true;
  persistBoundsNow();
  app.quit();
}

function setSettingsFromMain(patch) {
  if (!store) return null;
  const before = store.data.settings;
  const next = store.updateSettings(patch);
  if (next.pinMode !== before.pinMode) applyPinMode();
  if (next.openAtLogin !== before.openAtLogin) applyOpenAtLogin(next.openAtLogin);
  rebuildTrayMenu();
  if (win && !win.isDestroyed()) win.webContents.send('settings:changed', next);
  return next;
}

function broadcastData(state) {
  if (win && !win.isDestroyed()) win.webContents.send('data:changed', state);
}

function syncStatus() {
  const localDir = app.getPath('userData');
  const cfg = cloud.readCloudConfig(localDir);
  const oneDriveDir = cloud.findOneDriveDir();
  const resolved = cloud.resolveDataFile(localDir);
  return {
    enabled: Boolean(resolved.cloudDir),
    provider: resolved.cloudDir ? ((cfg && cfg.provider) || 'onedrive') : null,
    cloudDir: resolved.cloudDir,
    oneDriveDir,
    oneDriveReady: Boolean(oneDriveDir),
    file: store ? store.getFilePath() : resolved.file,
    conflicts: store && store.cloudDir ? cloud.findConflictCopies(store.cloudDir).length : 0,
  };
}

function conflictSignature() {
  if (!store || !store.cloudDir) return '';
  return cloud.findConflictCopies(store.cloudDir).map((p) => {
    try {
      const st = fs.statSync(p);
      return path.basename(p) + ':' + st.size + ':' + Math.round(st.mtimeMs);
    } catch (_) { return ''; }
  }).join('|');
}

function startCloudWatcher() {
  if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  if (!store) return;
  lastObservedHash = store.getDiskHash();
  lastConflictSig = conflictSignature();
  syncTimer = setInterval(() => {
    if (!store || isQuitting) return;
    let hash = '';
    try { hash = store.getDiskHash(); } catch (_) { return; }
    const sig = conflictSignature();
    const hashChanged = Boolean(hash) && hash !== lastObservedHash && !store.wasOwnWrite(hash);
    const conflictChanged = sig !== lastConflictSig;
    if (!hashChanged && !conflictChanged) return;
    lastObservedHash = hash || lastObservedHash;
    lastConflictSig = sig;
    try {
      const res = store.reloadFromDisk();
      if (res.changed) broadcastData(res.state);
    } catch (err) {
      log('[sync] reload failed:', err.message);
    }
  }, 1200);
}

function toggleCloudSync(enable, customDir) {
  const localDir = app.getPath('userData');
  let res;
  if (enable) {
    const base = customDir || cloud.findOneDriveDir();
    if (!base) return { ok: false, error: '没找到 OneDrive 同步文件夹，请先登录 OneDrive' };
    const target = customDir ? path.resolve(customDir) : path.join(base, 'HibiMemo');
    res = cloud.enableCloudSync(localDir, target);
  } else {
    res = cloud.disableCloudSync(localDir);
  }
  store.switchFile(res.file, res.cloudDir);
  startCloudWatcher();
  broadcastData(store.getState());
  return Object.assign({ ok: true }, syncStatus());
}

function syncNow() {
  if (!store || !store.cloudDir) return { ok: false, error: '云同步未开启' };
  const res = store.reloadFromDisk();
  lastObservedHash = store.getDiskHash();
  lastConflictSig = conflictSignature();
  if (res.changed) broadcastData(res.state);
  return Object.assign({ ok: true, changed: res.changed }, syncStatus());
}

function resizeWindowFromRenderer(sender, size) {
  if (!win || win.isDestroyed() || sender !== win.webContents) return;
  if (!size || !Number.isFinite(Number(size.width)) || !Number.isFinite(Number(size.height))) return;
  const b = win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const maxW = Math.min(MAX_WIDTH, area.x + area.width - b.x);
  const maxH = Math.min(MAX_HEIGHT, area.y + area.height - b.y);
  const minW = Math.min(MIN_WIDTH, maxW);
  const minH = Math.min(MIN_HEIGHT, maxH);
  const width = clampNumber(Math.round(Number(size.width)), minW, maxW);
  const height = clampNumber(Math.round(Number(size.height)), minH, maxH);
  if (width !== b.width || height !== b.height) {
    win.setBounds({ x: b.x, y: b.y, width, height }, false);
  }
}

// Grab-anywhere dragging: the renderer reports how far the pointer moved since pointerdown,
// and the window follows relative to the position it had when the drag began.
function dragWindowTo(sender, dx, dy) {
  if (!win || win.isDestroyed() || sender !== win.webContents || !dragOrigin) return;
  const ox = Number(dx);
  const oy = Number(dy);
  if (!Number.isFinite(ox) || !Number.isFinite(oy)) return;
  const area = screen.getDisplayMatching(dragOrigin).workArea;
  const w = dragOrigin.width;
  const h = dragOrigin.height;
  // Keep a slice of the sticky inside its display so it can always be grabbed again.
  const minX = Math.min(area.x, area.x + area.width - w) - w + 120;
  const maxX = Math.max(area.x, area.x + area.width - w) + w - 120;
  const minY = area.y;
  const maxY = Math.max(area.y, area.y + area.height - h) + h - 56;
  const x = clampNumber(Math.round(dragOrigin.x + ox), minX, maxX);
  const y = clampNumber(Math.round(dragOrigin.y + oy), minY, maxY);
  if (x === dragOrigin.lastX && y === dragOrigin.lastY) return;
  dragOrigin.lastX = x;
  dragOrigin.lastY = y;
  win.setBounds({ x, y, width: w, height: h }, false);
}

function createWindow() {
  const start = computeInitialBounds(store.data.settings.bounds);
  win = new BrowserWindow({
    x: start.x,
    y: start.y,
    width: start.width,
    height: start.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    title: 'HibiMemo 冰箱便签',
    icon: path.join(app.getAppPath(), 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
      webSecurity: true,
    },
  });

  win.setMenuBarVisibility(false);
  win.setMenu(null);

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    desktop.markToolWindow(win);
    win.showInactive();
    snapWindowToSize(win, start.width, start.height);
    applyPinMode();
    rebuildTrayMenu();
    if (wantsSmoke) runSmokeTest();
    else scheduleMorningBrief();
  });

  win.on('blur', () => {
    if (!win || win.isDestroyed() || !store) return;
    if (store.data.settings.pinMode === 'desktop') {
      // Drop behind normal windows as soon as the user clicks elsewhere.
      setImmediate(() => {
        if (win && !win.isDestroyed() && store.data.settings.pinMode === 'desktop' && !win.isFocused()) {
          desktop.pinBottom(win);
        }
      });
    }
  });

  win.on('move', queueBoundsSave);
  win.on('resize', queueBoundsSave);
  win.on('show', rebuildTrayMenu);
  win.on('hide', rebuildTrayMenu);

  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      hideWindow();
    }
  });

  win.on('closed', () => {
    win = null;
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    const current = win && !win.isDestroyed() ? win.webContents.getURL() : '';
    if (url !== current) e.preventDefault();
  });
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => {
    if (app.isPackaged) {
      const key = String(input.key || '').toLowerCase();
      const block = input.key === 'F5' || input.key === 'F12' ||
        ((input.control || input.meta) && ['r', 'shift+i', 'shift+j', 'u'].includes(key)) ||
        ((input.control || input.meta) && input.shift && key === 'i');
      if (block) e.preventDefault();
    }
  });
}

function runSmokeTest() {
  const outPath = process.env.HIBI_SCREENSHOT || path.join(process.cwd(), 'screenshots', 'smoke.png');
  setTimeout(async () => {
    try {
      if (!win || win.isDestroyed()) return;
      const img = await win.webContents.capturePage();
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, img.toPNG());
      const info = await win.webContents.executeJavaScript(
        'JSON.stringify({title: document.title, notes: document.querySelectorAll(".note").length, calendarDays: document.querySelectorAll(".cal-cell").length, size: [innerWidth, innerHeight]})'
      );
      log('[smoke]', info, 'screenshot:', outPath);
    } catch (err) {
      console.error('[smoke] failed:', err.message);
    } finally {
      isQuitting = true;
      app.quit();
    }
  }, 1500);
}

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    now: briefNow().getTime(),
    testNow: process.env.HIBI_TEST_NOW || '',
  }));
  ipcMain.handle('state:get', () => store.getState());
  ipcMain.handle('sync:status', () => syncStatus());
  ipcMain.handle('sync:toggle', (_e, enable, customDir) => toggleCloudSync(Boolean(enable), customDir));
  ipcMain.handle('sync:now', () => syncNow());

  ipcMain.handle('notes:add', (_e, payload) => store.addNote(payload));
  ipcMain.handle('notes:update', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return null;
    return store.updateNote(payload.id, payload.patch);
  });
  ipcMain.handle('notes:delete', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return null;
    return store.deleteNote(payload.id);
  });
  ipcMain.handle('notes:restore', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return null;
    return store.restoreNote(payload.note, payload.index);
  });
  ipcMain.handle('notes:complete', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return null;
    return store.completeNoteOccurrence(payload.id, payload.date);
  });
  ipcMain.handle('notes:uncomplete', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return null;
    return store.uncompleteNoteOccurrence(payload.id, payload.date);
  });

  ipcMain.handle('settings:update', (_e, patch) => {
    if (!patch || typeof patch !== 'object') return store.data.settings;
    const before = store.data.settings;
    const next = store.updateSettings(patch);
    if (next.pinMode !== before.pinMode) applyPinMode();
    if (next.openAtLogin !== before.openAtLogin) applyOpenAtLogin(next.openAtLogin);
    rebuildTrayMenu();
    return next;
  });

  ipcMain.handle('voice:transcribe', async (_e, payload) => {
    if (!payload) return { ok: false, code: 'BAD_AUDIO', message: '没有录到声音，再试一次吧' };
    let buf = null;
    if (Buffer.isBuffer(payload.wav)) buf = payload.wav;
    else if (payload.wav instanceof ArrayBuffer) buf = Buffer.from(payload.wav);
    else if (ArrayBuffer.isView(payload.wav)) buf = Buffer.from(payload.wav.buffer, payload.wav.byteOffset, payload.wav.byteLength);
    if (!buf) return { ok: false, code: 'BAD_AUDIO', message: '没有录到声音，再试一次吧' };
    return transcribeWav(buf, payload.lang);
  });
  ipcMain.handle('voice:status', () => getEngineStatus());

  // fridge stock list
  ipcMain.handle('stock:add', (_e, payload) => store.addStock(payload));
  ipcMain.handle('stock:adjust', (_e, payload) => {
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') return null;
    return store.adjustStock(payload.id, payload.delta);
  });
  ipcMain.handle('stock:expiry', (_e, payload) => {
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') return null;
    return store.setStockExpiry(payload.id, payload.expiry);
  });
  ipcMain.handle('stock:rename', (_e, payload) => {
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') return null;
    return store.renameStock(payload.id, payload.name);
  });
  ipcMain.handle('stock:remove', (_e, payload) => {
    if (!payload || typeof payload.id !== 'string') return null;
    return store.removeStock(payload.id);
  });
  ipcMain.handle('stock:restore', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return null;
    return store.restoreStock(payload.item, payload.index);
  });

  // shopping list & one-tap send to phone
  ipcMain.handle('shopping:add', (_e, payload) => store.addShopping(payload));
  ipcMain.handle('shopping:remove', (_e, payload) => {
    if (!payload || typeof payload.id !== 'string') return null;
    return store.removeShopping(payload.id);
  });
  ipcMain.handle('ai:add', (_e, payload) => store.addAiTask(payload));
  ipcMain.handle('ai:remove', (_e, payload) => {
    if (!payload || typeof payload.id !== 'string') return null;
    return store.removeAiTask(payload.id);
  });
  ipcMain.handle('mail:config:get', () => mail.publicConfig(mail.readConfig(app.getPath('userData'))));
  ipcMain.handle('mail:config:set', (_e, cfg) => mail.writeConfig(app.getPath('userData'), cfg));
  ipcMain.handle('mail:config:clear', () => mail.clearConfig(app.getPath('userData')));
  ipcMain.handle('mail:send-shopping', async () => {
    const cfg = mail.readConfig(app.getPath('userData'));
    if (!cfg) return { ok: false, error: '还没有配置邮箱，先在设置里填一次发件邮箱和授权码吧' };
    const body = store.getShoppingText();
    if (!body) return { ok: false, error: '购物清单是空的，先加几样要买的东西吧' };
    try {
      return await mail.sendMail(cfg, 'HibiMemo 购物清单', body);
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  });
  ipcMain.handle('mail:test', async () => {
    const cfg = mail.readConfig(app.getPath('userData'));
    if (!cfg) return { ok: false, error: '请先保存邮箱和授权码' };
    try {
      return await mail.sendMail(cfg, 'HibiMemo 测试邮件', 'HibiMemo 邮件推送已配置成功！\n以后在购物清单点「发到手机」就会收到清单。');
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  });

  // spoken reminders: gentle online neural voices, offline Windows voice as fallback
  ipcMain.handle('tts:speak', async (_e, payload) => {
    const text = payload && typeof payload.text === 'string' ? payload.text : '';
    if (!text.trim()) return { ok: false, code: 'EMPTY', error: '没有可朗读的内容' };
    const voice = payload && typeof payload.voice === 'string' && payload.voice
      ? payload.voice
      : (store && store.data.settings.ttsVoice) || 'cute';
    return tts.speak(text, payload && payload.lang, { voice });
  });
  ipcMain.handle('tts:status', async () => {
    const list = await tts.listVoices();
    const langs = list.map((v) => String(v.culture || '').toLowerCase());
    return {
      ok: process.platform === 'win32',
      voices: list,
      zh: langs.some((c) => c.startsWith('zh')),
      ja: langs.some((c) => c.startsWith('ja')),
    };
  });

  // local weather for the morning briefing (cached; never throws)
  ipcMain.handle('weather:get', async (_e, opts) => weather.getWeather(opts || {}));

  ipcMain.on('window:hide', () => hideWindow());
  ipcMain.on('window:show', () => showWindow(true));
  ipcMain.on('window:resize', (e, size) => resizeWindowFromRenderer(e.sender, size));
  ipcMain.on('window:drag-start', (e) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
    const b = win.getBounds();
    dragOrigin = { x: b.x, y: b.y, width: b.width, height: b.height, lastX: b.x, lastY: b.y };
  });
  ipcMain.on('window:drag-move', (e, payload) => {
    if (!payload || typeof payload !== 'object') return;
    dragWindowTo(e.sender, payload.dx, payload.dy);
  });
  ipcMain.on('window:drag-end', (e) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
    dragOrigin = null;
    persistBoundsNow();
  });
  ipcMain.on('window:reset-position', () => {
    if (!win || win.isDestroyed()) return;
    dragOrigin = null;
    const next = computeInitialBounds(null);
    win.setBounds(next, false);
    persistBoundsNow();
    applyPinMode();
  });
  ipcMain.on('app:quit', () => quitApp());
}

function setupPermissions() {
  const ses = session.defaultSession;
  const allowed = (wc) => Boolean(wc && win && !win.isDestroyed() && wc.id === win.webContents.id);
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'media' && allowed(wc));
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    if (permission !== 'media') return false;
    if (allowed(wc)) return true;
    return String(requestingOrigin || '').startsWith('file://');
  });
}

if (gotLock) {
  app.on('second-instance', () => {
    showWindow(true);
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.hibimemo.desktop');
    desktop = createDesktopLayer(console);
    const localDir = app.getPath('userData');
    const resolved = cloud.resolveDataFile(localDir);
    store = new Store(localDir, resolved.file, resolved.cloudDir);
    tts.configure({ cacheDir: path.join(localDir, 'tts-cache') });
    setupPermissions();
    registerIpc();
    startCloudWatcher();
    createWindow();
    createTray();
    if (store.data.settings.openAtLogin) applyOpenAtLogin(true);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    try { tts.dispose(); } catch (_) { /* ignore */ }
    if (boundsTimer) {
      clearTimeout(boundsTimer);
      boundsTimer = null;
    }
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
    try { persistBoundsNow(); } catch (_) { /* ignore */ }
  });

  app.on('window-all-closed', () => {
    if (isQuitting) app.quit();
  });
}
