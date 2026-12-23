'use strict';
/* End-to-end checks for window feel:
 * - grab the sticky anywhere (note text, dock, gaps …) to move the window; buttons / inputs /
 *   settings / scrollbar keep their normal behaviour, plain clicks never move the window
 * - the top-left subtitle 「冰箱便签」 can be edited in place (Enter saves, Esc cancels) or from settings
 * - both the subtitle and the moved position survive a restart */
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

const { Store } = require('../src/main/store.js');

const results = [];
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeEnv(dataDir, nowIso) {
  const e = Object.assign({}, process.env, {
    HIBI_USER_DATA: dataDir,
    HIBI_DISABLE_AUTOSTART: '1',
    HIBI_TTS_DRY: '1',
    HIBI_DISABLE_MORNING: '1',
    HIBI_DISABLE_WEATHER: '1',
    HIBI_TEST_NOW: nowIso,
  });
  delete e.ELECTRON_RUN_AS_NODE;
  return e;
}
async function launch(dataDir, nowIso) {
  const app = await electron.launch({ args: [root], cwd: root, env: makeEnv(dataDir, nowIso), timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('.note', { timeout: 15000 });
  await page.waitForTimeout(500);
  return { app, page, errors };
}
async function toastText(page) {
  return page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toastMsg').textContent));
}
async function waitToast(page, re, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const t = await toastText(page);
    if (re.test(t)) return t;
    await sleep(40);
  }
  throw new Error('TIMEOUT waiting toast ' + re + ' (have "' + (await toastText(page)) + '")');
}
function readData(dataDir) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'hibi-data.json'), 'utf8'));
}
async function winPos(page) {
  return page.evaluate(() => ({ x: Math.round(window.screenX), y: Math.round(window.screenY) }));
}
async function centerOf(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'no box for ' + selector);
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}
// A real OS drag keeps the pointer at the same spot inside the sticky (the window follows it),
// so clientX/clientY stay put while screenX/screenY move by the cursor delta. Playwright's
// CDP mouse does not move the OS cursor, so we replay exactly those trusted-looking pointer
// events on the element under the start point to exercise the same drag pipeline.
async function dragFrom(page, start, dx, dy, opt) {
  const targetSel = (opt && opt.selector) || '';
  const steps = 8;
  await page.evaluate(async ({ start, dx, dy, steps, targetSel }) => {
    const pick = () => (targetSel && document.querySelector(targetSel)) || document.elementFromPoint(start.x, start.y) || document.body;
    const target = pick();
    if (!target) return;
    const baseX = Math.round(window.screenX + start.x);
    const baseY = Math.round(window.screenY + start.y);
    const fire = (type, moved) => {
      const touches = type !== 'pointerup';
      const ev = new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: 7,
        pointerType: 'mouse',
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        buttons: touches ? 1 : 0,
        // the window follows the cursor, so the pointer stays over the same client spot
        clientX: start.x,
        clientY: start.y,
        screenX: baseX + (moved ? dx : 0),
        screenY: baseY + (moved ? dy : 0),
      });
      target.dispatchEvent(ev);
    };
    fire('pointerdown', false);
    await new Promise((r) => setTimeout(r, 20));
    for (let i = 1; i <= steps; i++) {
      const ev = new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'mouse', isPrimary: true,
        button: -1, buttons: 1,
        clientX: start.x,
        clientY: start.y,
        screenX: baseX + (dx * i) / steps,
        screenY: baseY + (dy * i) / steps,
      });
      target.dispatchEvent(ev);
      await new Promise((r) => setTimeout(r, 16));
    }
    fire('pointerup', true);
    await new Promise((r) => setTimeout(r, 120));
  }, { start, dx, dy, steps, targetSel });
  await sleep(320);
}

// ───────────────────────── unit checks ─────────────────────────

function unitChecks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hibi-store-'));
  const s = new Store(dir);
  assert.strictEqual(s.data.settings.brandSub, '冰箱便签');
  assert.strictEqual(s.data.settings.ttsVoice, 'cute');
  assert.strictEqual(s.data.settings.stockVoiceLang, 'ja');
  assert.strictEqual(s.data.settings.reminderLangVersion, 2);

  let next = s.updateSettings({ brandSub: '  小美的冰箱  ' });
  assert.strictEqual(next.brandSub, '小美的冰箱');
  next = s.updateSettings({ brandSub: '一二三四五六七八九十十一' });
  assert.strictEqual(next.brandSub, '一二三四五六七八九十');
  next = s.updateSettings({ brandSub: '   ' });
  assert.strictEqual(next.brandSub, '冰箱便签');
  next = s.updateSettings({ brandSub: 'a\nb\tc' });
  assert.strictEqual(next.brandSub, 'a b c');
  next = s.updateSettings({ brandSub: 12345 });
  assert.strictEqual(next.brandSub, '冰箱便签');
  next = s.updateSettings({ ttsVoice: 'xiaoyi' });
  assert.strictEqual(next.ttsVoice, 'xiaoyi');
  next = s.updateSettings({ ttsVoice: 'not-a-voice' });
  assert.strictEqual(next.ttsVoice, 'cute');
  next = s.updateSettings({ stockVoiceLang: 'zh' });
  assert.strictEqual(next.stockVoiceLang, 'zh');
  next = s.updateSettings({ stockVoiceLang: 'auto' });
  assert.strictEqual(next.stockVoiceLang, 'auto');
  next = s.updateSettings({ stockVoiceLang: 'klingon' });
  assert.strictEqual(next.stockVoiceLang, 'ja');
  s.updateSettings({ stockVoiceLang: 'ja' });
  next = s.updateSettings({ ttsVoice: 'system' });
  assert.strictEqual(next.ttsVoice, 'system');

  // reload keeps the stored values; missing fields from old data fall back to defaults
  s.updateSettings({ brandSub: '夜里的冰箱' });
  const again = new Store(dir);
  assert.strictEqual(again.data.settings.brandSub, '夜里的冰箱');
  assert.strictEqual(again.data.settings.ttsVoice, 'system');
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'hibi-data.json'), 'utf8'));
  delete raw.settings.brandSub;
  delete raw.settings.ttsVoice;
  raw.settings.skin = 'night';
  fs.writeFileSync(path.join(dir, 'hibi-data.json'), JSON.stringify(raw), 'utf8');
  const migrated = new Store(dir);
  assert.strictEqual(migrated.data.settings.brandSub, '冰箱便签');
  assert.strictEqual(migrated.data.settings.ttsVoice, 'cute');
  assert.strictEqual(migrated.data.settings.stockVoiceLang, 'ja');
  fs.rmSync(dir, { recursive: true, force: true });

  // legacy data: old default 'auto' without reminderLangVersion migrates to 'ja' once; explicit 'auto' after v2 stays
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hibi-store-legacy-'));
  fs.writeFileSync(path.join(legacyDir, 'hibi-data.json'), JSON.stringify({
    seeded: true, notes: [], inventory: [], settings: { stockVoiceLang: 'auto' },
  }), 'utf8');
  const legacy = new Store(legacyDir);
  assert.strictEqual(legacy.data.settings.stockVoiceLang, 'ja');
  assert.strictEqual(legacy.updateSettings({ stockVoiceLang: 'auto' }).stockVoiceLang, 'auto');
  assert.strictEqual(new Store(legacyDir).data.settings.stockVoiceLang, 'auto');
  fs.rmSync(legacyDir, { recursive: true, force: true });

  // renameStock: rename in place, trim, reject empty names, and merge identical name+expiry rows
  const renameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hibi-store-rename-'));
  const mk = (id, name, count, expiry) => ({ id, name, count, expiry, createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z' });
  fs.writeFileSync(path.join(renameDir, 'hibi-data.json'), JSON.stringify({
    seeded: true, notes: [], settings: {}, inventory: [
      mk('a', '面包', 2, null), mk('b', 'パン', 3, '2026-12-25'), mk('c', 'パン', 1, null),
    ],
  }), 'utf8');
  const r = new Store(renameDir);
  let rr = r.renameStock('a', '  食パン  ');
  assert.strictEqual(rr.changed, true);
  assert.strictEqual(rr.item.name, '食パン');
  assert.strictEqual(rr.item.count, 2);
  assert.strictEqual(r.renameStock('c', 'パン').changed, false);
  assert.strictEqual(r.renameStock('a', '  ').ok, false);
  rr = r.renameStock('a', 'パン');
  assert.strictEqual(rr.merged, true);
  assert.strictEqual(rr.removedId, 'a');
  assert.strictEqual(rr.item.id, 'c');
  assert.strictEqual(rr.item.count, 3);
  assert.strictEqual(r.data.inventory.length, 2);
  assert.strictEqual(new Store(renameDir).data.inventory.length, 2);
  fs.rmSync(renameDir, { recursive: true, force: true });
  console.log('  ✓ unit: store brandSub / ttsVoice (cute) / stockVoiceLang (ja) defaults, sanitising, persistence, migration, renameStock merge');
}

// ───────────────────────── e2e ─────────────────────────

(async () => {
  unitChecks();
  const dataDir = path.join(root, '.test-data', 'e2e-window');
  fs.rmSync(dataDir, { recursive: true, force: true });
  const nowIso = '2026-12-23T10:30:00';
  let { app, page, errors } = await launch(dataDir, nowIso);
  console.log('▶ launch #1 (fresh data)');

  // ---------- default subtitle ----------
  assert.strictEqual((await page.locator('#brandSub').textContent()).trim(), '冰箱便签');
  ok('默认副标题是「冰箱便签」');

  // ---------- edit in place: click → input replaces the words ----------
  await page.click('#brandSub');
  await page.waitForSelector('.brand-sub-input');
  assert.strictEqual(await page.locator('#brandSub').isVisible(), false);
  assert.strictEqual(await page.locator('.brand-sub-input').inputValue(), '冰箱便签');
  assert.ok(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('brand-sub-input')));
  ok('点左上角「冰箱便签」出现就地编辑框，文字已全选');

  await page.keyboard.type('小美的冰箱');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.brand-sub-input', { state: 'detached' });
  await waitToast(page, /左上角改成了「小美的冰箱」/);
  assert.strictEqual((await page.locator('#brandSub').textContent()).trim(), '小美的冰箱');
  assert.strictEqual(await page.locator('#brandSub').isVisible(), true);
  await page.waitForFunction(() => window.hibi.getState().then((s) => s.settings.brandSub === '小美的冰箱'));
  assert.strictEqual(readData(dataDir).settings.brandSub, '小美的冰箱');
  await page.screenshot({ path: path.join(shots, 'e2e-window-brand.png'), omitBackground: true });
  ok('就地改成「小美的冰箱」，Enter 保存并写入数据文件');

  // ---------- Esc cancels ----------
  await page.click('#brandSub');
  await page.waitForSelector('.brand-sub-input');
  await page.keyboard.type('不要保存');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.brand-sub-input', { state: 'detached' });
  assert.strictEqual((await page.locator('#brandSub').textContent()).trim(), '小美的冰箱');
  assert.strictEqual(readData(dataDir).settings.brandSub, '小美的冰箱');
  ok('编辑时按 Esc 取消，文字保持「小美的冰箱」');

  // ---------- maxlength 10 ----------
  await page.click('#brandSub');
  await page.waitForSelector('.brand-sub-input');
  await page.keyboard.type('一二三四五六七八九十十一');
  const typed = await page.locator('.brand-sub-input').inputValue();
  assert.strictEqual(typed, '一二三四五六七八九十', 'input should cap at 10 characters');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.brand-sub-input', { state: 'detached' });
  assert.strictEqual((await page.locator('#brandSub').textContent()).trim(), '一二三四五六七八九十');
  ok('最多 10 个字，超出自动截断');

  // ---------- settings panel field ----------
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  assert.strictEqual(await page.locator('#brandSubInput').inputValue(), '一二三四五六七八九十');
  await page.fill('#brandSubInput', '我的冰箱便签');
  await page.press('#brandSubInput', 'Enter');
  await page.waitForFunction(() => document.getElementById('brandSub').textContent.trim() === '我的冰箱便签');
  await waitToast(page, /左上角改成了「我的冰箱便签」/);
  await page.waitForFunction(() => window.hibi.getState().then((s) => s.settings.brandSub === '我的冰箱便签'));
  assert.strictEqual(await page.locator('#brandSubInput').inputValue(), '我的冰箱便签');
  ok('设置面板里也能改：「我的冰箱便签」立即生效并保存');

  // empty in settings → falls back to the default
  await page.fill('#brandSubInput', '   ');
  await page.press('#brandSubInput', 'Enter');
  await page.waitForFunction(() => document.getElementById('brandSub').textContent.trim() === '冰箱便签');
  await waitToast(page, /恢复成「冰箱便签」/);
  assert.strictEqual(await page.locator('#brandSubInput').inputValue(), '冰箱便签');
  await page.waitForFunction(() => window.hibi.getState().then((s) => s.settings.brandSub === '冰箱便签'));
  ok('留空保存自动恢复默认「冰箱便签」');

  // reset button
  await page.fill('#brandSubInput', '小冰箱');
  await page.press('#brandSubInput', 'Enter');
  await page.waitForFunction(() => document.getElementById('brandSub').textContent.trim() === '小冰箱');
  await page.click('#brandSubReset');
  await page.waitForFunction(() => document.getElementById('brandSub').textContent.trim() === '冰箱便签');
  assert.strictEqual(await page.locator('#brandSubInput').inputValue(), '冰箱便签');
  ok('「恢复默认」按钮把副标题改回「冰箱便签」');

  // set a custom subtitle again for persistence check
  await page.fill('#brandSubInput', '小美的冰箱');
  await page.press('#brandSubInput', 'Enter');
  await page.waitForFunction(() => document.getElementById('brandSub').textContent.trim() === '小美的冰箱');
  await page.screenshot({ path: path.join(shots, 'e2e-window-settings.png') });

  // ---------- drag: panel itself must not move the window ----------
  let pos = await winPos(page);
  let start = await centerOf(page, '.settings-heading h2');
  await dragFrom(page, start, -70, 40);
  let after = await winPos(page);
  assert.deepStrictEqual(after, pos, 'dragging inside the settings panel must not move the window');
  await page.click('#btnSettingsClose');
  await page.waitForSelector('#settingsPanel', { state: 'hidden' });
  ok('在设置面板里按住拖动不会移动窗口（面板内点选照常）');

  // ---------- drag anywhere: status dock ----------
  pos = await winPos(page);
  start = await centerOf(page, '#dockClock');
  await dragFrom(page, start, 64, 42);
  after = await winPos(page);
  console.log('    dock drag:', JSON.stringify(pos), '→', JSON.stringify(after));
  assert.ok(Math.abs(after.x - pos.x - 64) <= 2 && Math.abs(after.y - pos.y - 42) <= 2, 'dock drag delta expected ~(64,42), got ' + (after.x - pos.x) + ',' + (after.y - pos.y));
  assert.ok(await page.evaluate(() => !document.body.classList.contains('is-dragging')));
  await sleep(450);
  const savedAfterDock = readData(dataDir).settings.bounds;
  assert.strictEqual(savedAfterDock.x, after.x);
  assert.strictEqual(savedAfterDock.y, after.y);
  ok('按住底部时钟拖动：窗口跟着指针移动 (' + (after.x - pos.x) + ',' + (after.y - pos.y) + ')，位置马上记下');

  // ---------- drag starting on a note text: moves the window and does NOT tick Done ----------
  const doneBefore = await page.locator('.note .done-btn.is-done').count();
  const notesBefore = await page.locator('.note').count();
  pos = await winPos(page);
  start = await centerOf(page, '.note .note-text');
  await dragFrom(page, start, -48, 30);
  after = await winPos(page);
  console.log('    note drag:', JSON.stringify(pos), '→', JSON.stringify(after));
  assert.ok(Math.abs(after.x - pos.x + 48) <= 2 && Math.abs(after.y - pos.y - 30) <= 2, 'note drag delta expected ~(-48,30), got ' + (after.x - pos.x) + ',' + (after.y - pos.y));
  assert.strictEqual(await page.locator('.note').count(), notesBefore);
  assert.strictEqual(await page.locator('.note .done-btn.is-done').count(), doneBefore);
  assert.strictEqual(await page.locator('.note-edit').count(), 0);
  ok('按住便签文字拖动也能移动窗口，不会误触 Done 或编辑');

  // ---------- plain click on the card never moves the window ----------
  await sleep(400);
  pos = await winPos(page);
  start = await centerOf(page, '.note .note-text');
  await page.mouse.click(start.x, start.y);
  await sleep(260);
  after = await winPos(page);
  assert.deepStrictEqual(after, pos, 'a plain click on a note must not move the window');
  ok('只点一下不拖动：窗口纹丝不动');

  // ---------- a drag that starts on a button never moves the window ----------
  const doneSel = '.note .done-btn';
  start = await centerOf(page, doneSel);
  await dragFrom(page, start, 40, 20, { selector: doneSel });
  after = await winPos(page);
  assert.deepStrictEqual(after, pos, 'drag from a button must not move the window');
  assert.strictEqual(await page.locator('.note .done-btn.is-done').count(), doneBefore);
  ok('从 Done 按钮上按住拖动：窗口不动，也不会误按按钮');

  // ---------- drag starting on a stock item name ----------
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  pos = await winPos(page);
  start = await centerOf(page, '.stock-item .stock-name');
  await dragFrom(page, start, 36, -24);
  after = await winPos(page);
  console.log('    stock drag:', JSON.stringify(pos), '→', JSON.stringify(after));
  assert.ok(Math.abs(after.x - pos.x - 36) <= 2 && Math.abs(after.y - pos.y + 24) <= 2, 'stock drag delta expected ~(36,-24), got ' + (after.x - pos.x) + ',' + (after.y - pos.y));
  assert.ok(await page.locator('#stockView').isVisible(), 'tab still on stock after drag');
  ok('按住存货名称的文字拖动也能移动窗口');

  // ---------- buttons still work right after a drag ----------
  await sleep(420); // suppression window passes
  const countBefore = await page.locator('.stock-item').first().getAttribute('data-count');
  await page.locator('.stock-item .stock-plus').first().click();
  await page.waitForFunction((v) => document.querySelector('.stock-item').dataset.count !== v, countBefore, { timeout: 4000 });
  ok('拖动后按钮照常可点（+ 补货生效）');

  // ---------- calendar block: holding ANYWHERE in it (all those buttons too) moves the window ----------
  await page.click('#tabNotes');
  await page.evaluate(() => window.hibi.resetWindowPosition());
  await sleep(420);
  assert.strictEqual(await page.locator('#calBody').isVisible(), false);
  pos = await winPos(page);
  start = await centerOf(page, '#calToggle');
  await dragFrom(page, start, -36, 0, { selector: '#calToggle' });
  after = await winPos(page);
  console.log('    folded calendar bar drag:', JSON.stringify(pos), '→', JSON.stringify(after));
  assert.ok(Math.abs(after.x - pos.x + 36) <= 2 && after.y === pos.y, 'folded calendar bar drag delta expected ~(-36,0), got ' + (after.x - pos.x) + ',' + (after.y - pos.y));
  assert.strictEqual(await page.locator('#calBody').isVisible(), false);
  ok('收起时按住日历那一栏也能移动便签，且不会误展开');

  await page.click('#calToggle');
  await page.waitForSelector('#calBody:not([hidden])');
  const footBefore = await page.locator('#calFootDate').textContent();
  const ymBefore = await page.locator('#calYM').textContent();
  ok('点一下日历栏照常展开月历');

  pos = await winPos(page);
  start = await centerOf(page, '#calToggle');
  await dragFrom(page, start, 36, 0, { selector: '#calToggle' });
  after = await winPos(page);
  console.log('    open calendar bar drag:', JSON.stringify(pos), '→', JSON.stringify(after));
  assert.ok(Math.abs(after.x - pos.x - 36) <= 2 && after.y === pos.y, 'open calendar bar drag delta expected ~(+36,0), got ' + (after.x - pos.x) + ',' + (after.y - pos.y));
  assert.strictEqual(await page.locator('#calBody').isVisible(), true);
  ok('展开后按住日历栏也能移动便签，且不会误收起');

  pos = await winPos(page);
  const cellSel = '#calGrid .cal-cell:nth-child(10)';
  start = await centerOf(page, '#calModeCn');
  await dragFrom(page, start, -34, 0, { selector: '#calModeCn' });
  after = await winPos(page);
  assert.ok(Math.abs(after.x - pos.x + 34) <= 2, 'mode tab drag delta expected ~(-34,0), got ' + (after.x - pos.x) + ',' + (after.y - pos.y));
  assert.strictEqual(await page.locator('#calendarCard').getAttribute('data-cal-mode'), 'jp');
  ok('按住「中国老黄历」标签拖动：窗口移动，但不会误切日历模式');

  pos = await winPos(page);
  const cell = page.locator(cellSel);
  await cell.scrollIntoViewIfNeeded();
  const cellBox = await cell.boundingBox();
  assert.ok(cellBox && cellBox.width > 0 && cellBox.height > 0, 'calendar day cell should be visible');
  const cellStart = { x: Math.round(cellBox.x + cellBox.width / 2), y: Math.round(cellBox.y + cellBox.height / 2) };
  await dragFrom(page, cellStart, 34, 0, { selector: cellSel });
  after = await winPos(page);
  console.log('    day cell drag:', JSON.stringify(pos), '→', JSON.stringify(after));
  assert.ok(Math.abs(after.x - pos.x - 34) <= 2, 'day cell drag delta expected ~(+34,0), got ' + (after.x - pos.x) + ',' + (after.y - pos.y));
  assert.strictEqual(await page.locator('#calFootDate').textContent(), footBefore);
  ok('按住日期格拖动：窗口移动，不会误选日期 / 筛选便签');

  // plain clicks inside the calendar still behave normally
  await sleep(420);
  pos = await winPos(page);
  await page.click('#calNext');
  await page.waitForFunction((prev) => document.getElementById('calYM').textContent !== prev, ymBefore);
  after = await winPos(page);
  assert.deepStrictEqual(after, pos, 'plain click on 下个月 must not move the window');
  const ymNext = await page.locator('#calYM').textContent();
  ok('日历里点一下「下个月」照常翻月 ' + ymBefore.trim() + ' → ' + ymNext.trim() + '，窗口不动');
  await page.click('#calToggle');
  await page.waitForSelector('#calBody', { state: 'hidden' });
  ok('再点一下日历栏照常收起');

  // ---------- resize grip still resizes instead of moving ----------
  await page.click('#tabNotes');
  await page.evaluate(() => window.hibi.resetWindowPosition());
  await sleep(420);
  const sizeBefore = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  pos = await winPos(page);
  let grip = await centerOf(page, '#resizeGrip');
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 28, grip.y + 8, { steps: 8 });
  await page.mouse.up();
  await sleep(350);
  const sizeAfter = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const posAfterGrip = await winPos(page);
  assert.ok(sizeAfter.w >= sizeBefore.w + 20, 'grip should widen the window: ' + JSON.stringify(sizeBefore) + ' → ' + JSON.stringify(sizeAfter));
  assert.ok(sizeAfter.h >= sizeBefore.h + 4, 'grip should grow the window taller: ' + JSON.stringify(sizeBefore) + ' → ' + JSON.stringify(sizeAfter));
  assert.deepStrictEqual(posAfterGrip, pos, 'resizing must not move the window');
  ok('右下角拖拽柄仍然只调整大小，不移动窗口 (' + sizeBefore.w + '×' + sizeBefore.h + ' → ' + sizeAfter.w + '×' + sizeAfter.h + ')');

  // shrink back so the next launch is tidy
  grip = await centerOf(page, '#resizeGrip');
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x - 28, grip.y - 8, { steps: 8 });
  await page.mouse.up();
  await sleep(300);

  // ---------- drag to a known position, then restart ----------
  pos = await winPos(page);
  const targetX = Math.max(40, pos.x - 24);
  const targetY = pos.y; // keep the whole sticky inside the work area, like a user would
  start = await centerOf(page, '#dockDate');
  await dragFrom(page, start, targetX - pos.x, targetY - pos.y);
  const finalPos = await winPos(page);
  await sleep(500);
  const savedFinal = readData(dataDir).settings.bounds;
  assert.strictEqual(savedFinal.x, finalPos.x);
  assert.strictEqual(savedFinal.y, finalPos.y);

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  console.log('▶ launch #2 (restart to verify persistence)');

  ({ app, page, errors } = await launch(dataDir, nowIso));
  assert.strictEqual((await page.locator('#brandSub').textContent()).trim(), '小美的冰箱');
  ok('重启后副标题仍是「小美的冰箱」');
  const restored = await winPos(page);
  assert.ok(Math.abs(restored.x - finalPos.x) <= 2 && Math.abs(restored.y - finalPos.y) <= 2, 'window position should be restored: ' + JSON.stringify(restored) + ' vs ' + JSON.stringify(finalPos));
  ok('重启后窗口回到拖动后的位置 (' + restored.x + ',' + restored.y + ')');

  // edit box opens on top of a custom subtitle too and can be cancelled
  await page.click('#brandSub');
  await page.waitForSelector('.brand-sub-input');
  assert.strictEqual(await page.locator('.brand-sub-input').inputValue(), '小美的冰箱');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.brand-sub-input', { state: 'detached' });

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  console.log('\nALL ' + results.length + ' WINDOW CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ WINDOW CHECK FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
