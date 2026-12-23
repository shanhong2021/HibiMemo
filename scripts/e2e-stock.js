'use strict';
/* End-to-end checks for the fridge stock list (Playwright + Electron).
 * TTS runs in dry mode: every utterance is recorded into a log file instead of
 * being played, so we can assert exactly what would have been spoken. */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e-stock');
const logPath = path.join(dataDir, 'tts.log');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

const env = Object.assign({}, process.env, {
  HIBI_USER_DATA: dataDir,
  HIBI_DISABLE_AUTOSTART: '1',
  HIBI_TTS_DRY: '1',
  HIBI_TTS_LOG: logPath,
  HIBI_DISABLE_MORNING: '1',
  HIBI_DISABLE_WEATHER: '1',
});
delete env.ELECTRON_RUN_AS_NODE;
delete env.HIBI_TTS_LOG_DISABLED;

const results = [];
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readLog() {
  if (!fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}
async function waitLogCount(n, timeout = 2500) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (readLog().length >= n) return readLog();
    await sleep(40);
  }
  throw new Error('TIMEOUT waiting for tts log count ' + n + ' (have ' + readLog().length + ')');
}
async function launch() {
  const app = await electron.launch({ args: [root], cwd: root, env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('.note', { timeout: 15000 });
  await page.waitForTimeout(450);
  return { app, page, errors };
}
const row = (page, name) => page.locator('.stock-item[data-name="' + name + '"]');
async function rowInfo(page, name) {
  return row(page, name).evaluate((el) => ({
    count: Number(el.dataset.count),
    cls: el.className,
    note: (el.querySelector('.stock-note') || {}).textContent || '',
    minusDisabled: el.querySelector('.stock-minus').disabled,
    qtyText: el.querySelector('.stock-qty').textContent,
  }));
}
async function names(page) {
  return page.locator('.stock-item').evaluateAll((els) => els.map((e) => e.dataset.name + ':' + e.dataset.count));
}
async function toastText(page) {
  return page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toastMsg').textContent));
}
async function waitToast(page, text, timeout = 3000) {
  await page.waitForFunction((want) => {
    const t = document.getElementById('toast');
    return t && !t.hidden && document.getElementById('toastMsg').textContent === want;
  }, text, { timeout });
}

(async () => {
  let { app, page, errors } = await launch();
  console.log('▶ launch #1 (fresh data, dry TTS)');

  // Food reminders default to 日本語 now (covered by e2e-tts / e2e-window). This suite covers the
  // explicit 「自动」 mode: kana names speak Japanese, everything else Chinese.
  assert.strictEqual(await page.evaluate(() => window.hibi.getState().then((s) => s.settings.stockVoiceLang)), 'ja');
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('#stockVoiceLangGroup [data-stock-lang="auto"]');
  await page.waitForFunction(() => window.hibi.getState().then((s) => s.settings.stockVoiceLang === 'auto'));
  await page.waitForFunction(() => {
    const b = document.querySelector('#stockVoiceLangGroup [data-stock-lang].is-active');
    return b && b.dataset.stockLang === 'auto';
  });
  await waitLogCount(1); // switching language plays a short preview; drop it so the log starts empty
  fs.writeFileSync(logPath, '');
  await page.click('#btnSettingsClose');
  await page.waitForSelector('#settingsPanel', { state: 'hidden' });
  await sleep(200);

  // ---------- defaults ----------
  assert.strictEqual(await page.locator('.note').count(), 3);
  assert.strictEqual(await page.locator('#stockCount').textContent(), '3 件');
  assert.ok(await page.locator('#tabNotes').evaluate((el) => el.classList.contains('is-active')));
  assert.ok(!(await page.locator('#stockView').isVisible()));
  assert.ok(await page.locator('#tabStock').evaluate((el) => el.classList.contains('has-alert')));
  ok('默认停在便签页；存货页签显示 3 件并带橙色提醒点');

  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  assert.ok(await page.locator('#stockView').isVisible());
  assert.ok(!(await page.locator('#notesList').isVisible()));
  assert.ok(!(await page.locator('#notesLegend').isVisible()));
  assert.ok(await page.locator('#stockLegend').isVisible());
  assert.ok(await page.locator('#tabStock').evaluate((el) => el.classList.contains('is-active')));
  assert.deepStrictEqual(await names(page), ['纳豆:1', '鸡蛋:3', '牛奶:2']);
  let info = await rowInfo(page, '纳豆');
  assert.ok(/is-low/.test(info.cls));
  assert.strictEqual(info.note, '只剩 1 个了，快没了');
  assert.strictEqual(info.qtyText, '1个');
  info = await rowInfo(page, '鸡蛋');
  assert.ok(/\bis-ok\b/.test(info.cls));
  assert.strictEqual(info.note, '');
  assert.strictEqual(info.qtyText, '3个');
  ok('存货页：纳豆(1)橙色「快没了」置顶，鸡蛋 3、牛奶 2 正常显示');

  assert.strictEqual(readLog().length, 0);

  // ---------- minus 3 -> 2 (no reminder) ----------
  await row(page, '鸡蛋').locator('.stock-minus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="鸡蛋"]').dataset.count === '2');
  await sleep(180);
  info = await rowInfo(page, '鸡蛋');
  assert.ok(/\bis-ok\b/.test(info.cls));
  assert.strictEqual(readLog().length, 0);
  ok('鸡蛋 3 → 2：只减数字，不打扰');

  // ---------- minus 2 -> 1 (low reminder) ----------
  await row(page, '鸡蛋').locator('.stock-minus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="鸡蛋"]').dataset.count === '1');
  await waitToast(page, '鸡蛋还剩1个了哦');
  info = await rowInfo(page, '鸡蛋');
  assert.ok(/is-low/.test(info.cls));
  assert.strictEqual(info.note, '只剩 1 个了，快没了');
  let log = await waitLogCount(1);
  assert.strictEqual(log[0].text, '鸡蛋还剩1个了哦');
  assert.strictEqual(log[0].lang, 'zh');
  assert.ok(await page.locator('#toast').evaluate((el) => el.classList.contains('is-voice')));
  assert.deepStrictEqual(await names(page), ['纳豆:1', '鸡蛋:1', '牛奶:2']);
  await page.screenshot({ path: path.join(shots, 'e2e-stock-low.png') });
  ok('鸡蛋 2 → 1：橙色「只剩 1 个了」，语音/提示「鸡蛋还剩1个了哦」(zh)');

  // ---------- minus 1 -> 0 (out reminder) ----------
  await row(page, '鸡蛋').locator('.stock-minus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="鸡蛋"]').dataset.count === '0');
  await waitToast(page, '鸡蛋没有了，记得买哦');
  info = await rowInfo(page, '鸡蛋');
  assert.ok(/is-out/.test(info.cls));
  assert.strictEqual(info.note, '没了，记得买哦');
  assert.strictEqual(info.minusDisabled, true);
  assert.strictEqual(info.qtyText, '0个');
  log = await waitLogCount(2);
  assert.strictEqual(log[1].text, '鸡蛋没有了，记得买哦');
  assert.strictEqual(log[1].lang, 'zh');
  assert.deepStrictEqual(await names(page), ['鸡蛋:0', '纳豆:1', '牛奶:2']);
  assert.ok(await page.locator('#tabStock').evaluate((el) => el.classList.contains('has-out')));
  await page.screenshot({ path: path.join(shots, 'e2e-stock-out.png') });
  ok('鸡蛋 1 → 0：红色「没了」，− 禁用，语音/提示「鸡蛋没有了，记得买哦」(zh)，0 项排最前');

  // ---------- minus at 0 does nothing ----------
  await row(page, '鸡蛋').locator('.stock-minus').evaluate((el) => el.click());
  await sleep(220);
  assert.strictEqual((await rowInfo(page, '鸡蛋')).count, 0);
  assert.strictEqual(readLog().length, 2);
  ok('已经为 0 时再点 − 不会变成负数，也不再重复播报');

  // ---------- plus 0 -> 1 -> 2 (no spoken reminder) ----------
  await row(page, '鸡蛋').locator('.stock-plus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="鸡蛋"]').dataset.count === '1');
  info = await rowInfo(page, '鸡蛋');
  assert.ok(/is-low/.test(info.cls));
  await sleep(150);
  assert.strictEqual(readLog().length, 2);
  await row(page, '鸡蛋').locator('.stock-plus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="鸡蛋"]').dataset.count === '2');
  info = await rowInfo(page, '鸡蛋');
  assert.ok(/\bis-ok\b/.test(info.cls));
  assert.strictEqual(info.minusDisabled, false);
  await sleep(150);
  assert.strictEqual(readLog().length, 2);
  assert.deepStrictEqual(await names(page), ['纳豆:1', '鸡蛋:2', '牛奶:2']);
  ok('鸡蛋 + 两次：0 → 1 → 2，恢复普通样式，补货不播报');

  // ---------- tapping the count speaks current stock ----------
  await row(page, '牛奶').locator('.stock-qty').click();
  await waitToast(page, '牛奶还有2个');
  log = await waitLogCount(3);
  assert.strictEqual(log[2].text, '牛奶还有2个');
  assert.strictEqual(log[2].lang, 'zh');
  ok('点数量「牛奶 2 个」：提示并朗读「牛奶还有2个」');

  // ---------- adding stock ----------
  await page.fill('#stockInput', '納豆');
  await page.click('#stockAddBtn');
  await page.waitForFunction(() => document.querySelectorAll('.stock-item').length === 4);
  await waitToast(page, '「納豆」放进冰箱啦');
  assert.strictEqual(await page.locator('#stockCount').textContent(), '4 件');
  info = await rowInfo(page, '納豆');
  assert.strictEqual(info.count, 1);
  assert.ok(/is-low/.test(info.cls));
  assert.ok(await page.locator('.stock-item.is-new').count() <= 1);
  ok('新增「納豆」：放进存货单，默认 1 个并标为「只剩 1 个」');

  // same name again -> +1 on the existing row
  await page.fill('#stockInput', '納豆');
  await page.press('#stockInput', 'Enter');
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="納豆"]').dataset.count === '2');
  await waitToast(page, '「納豆」+1，现在有 2 个');
  assert.strictEqual(await page.locator('.stock-item').count(), 4);
  assert.strictEqual(await page.locator('#stockCount').textContent(), '4 件');
  assert.strictEqual(await page.inputValue('#stockInput'), '');
  ok('再次添加同名「納豆」：不新增行，直接在原来那行 +1 并提示现有数量');

  // empty input
  await page.fill('#stockInput', '   ');
  await page.click('#stockAddBtn');
  await waitToast(page, '先写存货名称，比如「纳豆」「鸡蛋」');
  assert.strictEqual(await page.locator('.stock-item').count(), 4);
  await sleep(150);
  assert.strictEqual(readLog().length, 3);
  ok('空白名称：抖动提示，不会建空条目');

  // ---------- kana item => Japanese reminder in auto mode ----------
  await page.fill('#stockInput', 'ヨーグルト');
  await page.click('#stockAddBtn');
  await page.waitForFunction(() => document.querySelectorAll('.stock-item').length === 5);
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="ヨーグルト"]').dataset.count === '1');
  info = await rowInfo(page, 'ヨーグルト');
  assert.ok(/is-low/.test(info.cls));
  assert.strictEqual(info.note, '残り1個だよ');
  assert.strictEqual(readLog().length, 3, 'adding a new item must not speak');
  await row(page, 'ヨーグルト').locator('.stock-minus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="ヨーグルト"]').dataset.count === '0');
  await waitToast(page, 'ヨーグルト、なくなりました。買ってきてね');
  log = await waitLogCount(4);
  assert.strictEqual(log[3].text, 'ヨーグルト、なくなりました。買ってきてね');
  assert.strictEqual(log[3].lang, 'ja');
  assert.strictEqual((await rowInfo(page, 'ヨーグルト')).note, 'なくなったよ・買ってきてね');
  ok('（自动模式）假名存货「ヨーグルト」吃到 0：自动用日语播报「ヨーグルト、なくなりました。買ってきてね」');

  // ---------- remove + undo ----------
  const beforeRemove = await names(page);
  await row(page, '牛奶').locator('.stock-remove').click();
  await page.waitForFunction(() => !document.querySelector('.stock-item[data-name="牛奶"]'));
  await waitToast(page, '已从存货单移除「牛奶」');
  assert.strictEqual(await page.locator('#stockCount').textContent(), '4 件');
  assert.ok(await page.locator('#toastAction').isVisible());
  assert.strictEqual(await page.locator('#toastAction').textContent(), '撤销');
  await sleep(150);
  assert.strictEqual(readLog().length, 4);
  ok('移除「牛奶」：行消失、计数变 4 件，出现「撤销」');

  await page.click('#toastAction');
  await page.waitForFunction(() => !!document.querySelector('.stock-item[data-name="牛奶"]'));
  assert.strictEqual(await page.locator('#stockCount').textContent(), '5 件');
  assert.strictEqual((await rowInfo(page, '牛奶')).count, 2);
  const afterUndo = await names(page);
  assert.deepStrictEqual(afterUndo, beforeRemove);
  ok('点「撤销」：牛奶回到原来的位置和数量');

  // ---------- settings: stock voice toggle ----------
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.waitForFunction(() => {
    const t = document.querySelector('#ttsEngine span');
    return t && !/正在检查/.test(t.textContent);
  }, null, { timeout: 15000 });
  const ttsText = (await page.locator('#ttsEngine').textContent()).trim();
  assert.ok(/电脑语音就绪|没有找到|不可用/.test(ttsText), 'engine text: ' + ttsText);
  ok('设置里显示电脑语音状态', ttsText);
  await page.screenshot({ path: path.join(shots, 'e2e-stock-settings.png') });

  await page.locator('label.switch-row', { has: page.locator('#toggleStockVoice') }).click();
  await waitToast(page, '已关闭存货语音提醒（只显示文字）');
  assert.strictEqual(await page.evaluate(() => window.hibi.getState().then((s) => s.settings.stockVoice)), false);
  await page.click('#btnSettingsClose');
  await sleep(200);

  // with voice off: 牛奶 2 -> 1 -> 0 shows text toasts but must not speak
  await row(page, '牛奶').locator('.stock-minus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="牛奶"]').dataset.count === '1');
  await waitToast(page, '牛奶还剩1个了哦');
  await sleep(220);
  assert.strictEqual(readLog().length, 4, 'voice off must not speak (2->1)');
  await row(page, '牛奶').locator('.stock-minus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="牛奶"]').dataset.count === '0');
  await waitToast(page, '牛奶没有了，记得买哦');
  await sleep(220);
  assert.strictEqual(readLog().length, 4, 'voice off must not speak (1->0)');
  ok('关闭语音提醒后：2 → 1 → 0 仍然显示文字提示，但不再播报');

  // ---------- settings: Japanese stock voice ----------
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('#stockVoiceLangGroup [data-stock-lang="ja"]');
  log = await waitLogCount(5);
  assert.strictEqual(log[4].text, '納豆、残り1個だよ');
  assert.strictEqual(log[4].lang, 'ja');
  await waitToast(page, '存货提醒语言：日本語');
  assert.strictEqual(await page.evaluate(() => window.hibi.getState().then((s) => s.settings.stockVoiceLang)), 'ja');
  assert.ok(await page.locator('#stockVoiceLangGroup [data-stock-lang="ja"]').evaluate((el) => el.classList.contains('is-active')));
  ok('切成「日本語」：立刻试听「納豆、残り1個だよ」(ja)');

  // turn voice back on, close settings
  await page.locator('label.switch-row', { has: page.locator('#toggleStockVoice') }).click();
  await waitToast(page, '已开启存货语音提醒');
  assert.strictEqual(await page.evaluate(() => window.hibi.getState().then((s) => s.settings.stockVoice)), true);
  await page.click('#btnSettingsClose');
  await sleep(200);

  // with ja selected, a kanji (non-kana) name also speaks Japanese
  await row(page, '纳豆').locator('.stock-minus').click();
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="纳豆"]').dataset.count === '0');
  await waitToast(page, '纳豆、なくなりました。買ってきてね');
  log = await waitLogCount(6);
  assert.strictEqual(log[5].text, '纳豆、なくなりました。買ってきてね');
  assert.strictEqual(log[5].lang, 'ja');
  assert.strictEqual((await rowInfo(page, '纳豆')).note, 'なくなったよ・買ってきてね');
  ok('语言设为日本語后：汉字名「纳豆」吃到 0 也用日语说「纳豆、なくなりました。買ってきてね」');

  // back to auto -> preview in Chinese, then a kana item uses Japanese again
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('#stockVoiceLangGroup [data-stock-lang="auto"]');
  log = await waitLogCount(7);
  assert.strictEqual(log[6].text, '鸡蛋还剩1个了哦');
  assert.strictEqual(log[6].lang, 'zh');
  assert.ok(await page.locator('#stockVoiceLangGroup [data-stock-lang="auto"]').evaluate((el) => el.classList.contains('is-active')));
  await page.click('#btnSettingsClose');
  ok('切回「自动」：试听中文「鸡蛋还剩1个了哦」(zh)');

  // ---------- back to notes tab ----------
  const invBefore = await page.evaluate(() => window.hibi.getState().then((s) => s.inventory));
  const settingsBefore = await page.evaluate(() => window.hibi.getState().then((s) => s.settings));
  await page.click('#tabNotes');
  await page.waitForTimeout(250);
  assert.ok(await page.locator('#notesList').isVisible());
  assert.ok(!(await page.locator('#stockView').isVisible()));
  assert.ok(await page.locator('#notesLegend').isVisible());
  assert.strictEqual(await page.locator('.note').count(), 3);
  ok('切回「便签」页签：便签列表、图例和筛选都恢复正常');

  // new note still works after all the stock activity
  await page.fill('#noteInput', '买纳豆和鸡蛋');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 4);
  ok('存货操作之后，普通便签照常添加');

  await page.screenshot({ path: path.join(shots, 'e2e-stock-notes.png') });
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(250);

  // ---------- relaunch: persistence ----------
  console.log('▶ launch #2 (persistence)');
  ({ app, page, errors } = await launch());
  assert.strictEqual(await page.locator('.note').count(), 4);
  assert.ok(await page.locator('#tabNotes').evaluate((el) => el.classList.contains('is-active')));
  assert.ok(!(await page.locator('#stockView').isVisible()));
  assert.strictEqual(await page.locator('#stockCount').textContent(), invBefore.length + ' 件');
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  const invAfter = await page.evaluate(() => window.hibi.getState().then((s) => s.inventory));
  assert.deepStrictEqual(invAfter, invBefore);
  const settingsAfter = await page.evaluate(() => window.hibi.getState().then((s) => s.settings));
  assert.deepStrictEqual(settingsAfter, settingsBefore);
  assert.strictEqual(settingsAfter.stockVoice, true);
  assert.strictEqual(settingsAfter.stockVoiceLang, 'auto');
  // out items first, then low items, then normal ones
  const order = await names(page);
  assert.deepStrictEqual(order, ['纳豆:0', '牛奶:0', 'ヨーグルト:0', '鸡蛋:2', '納豆:2']);
  assert.ok(await page.locator('#tabStock').evaluate((el) => el.classList.contains('has-out')));
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await page.screenshot({ path: path.join(shots, 'e2e-stock-relaunch.png') });

  // ---------- rename a stock item in place: 中文 → 日本語 (no delete & retype) ----------
  const eggRow = page.locator('.stock-item[data-name="鸡蛋"]');
  assert.ok(/双击就能改名字/.test(await eggRow.locator('.stock-name').getAttribute('title')));
  const eggBefore = await eggRow.evaluate((el) => ({ count: el.dataset.count, expiry: el.dataset.expiry }));
  await eggRow.locator('.stock-name').dblclick();
  await page.waitForSelector('.stock-name-input');
  assert.strictEqual(await page.locator('.stock-name-input').inputValue(), '鸡蛋');
  await page.fill('.stock-name-input', 'タマゴ');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.stock-item[data-name="タマゴ"]');
  await waitToast(page, '「鸡蛋」改成了「タマゴ」');
  const eggAfter = await page.locator('.stock-item[data-name="タマゴ"]').evaluate((el) => ({ count: el.dataset.count, expiry: el.dataset.expiry }));
  assert.deepStrictEqual(eggAfter, eggBefore);
  const invRenamed = await page.evaluate(() => window.hibi.getState().then((s) => s.inventory));
  assert.ok(invRenamed.some((it) => it.name === 'タマゴ'), 'store should hold the renamed item');
  assert.ok(!invRenamed.some((it) => it.name === '鸡蛋'), 'old name must be gone from store');
  ok('双击存货名字就能改成日语「タマゴ」（数量与賞味期限都不变）');

  // Esc cancels the rename
  await page.locator('.stock-item[data-name="纳豆"] .stock-name').dblclick();
  await page.fill('.stock-name-input', 'ナットウ');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.stock-item[data-name="纳豆"]');
  assert.strictEqual(await page.locator('.stock-name-input').count(), 0);
  ok('改名时按 Esc 取消，原名保留');

  // empty name keeps the original
  await page.locator('.stock-item[data-name="纳豆"] .stock-name').dblclick();
  await page.fill('.stock-name-input', '   ');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.stock-item[data-name="纳豆"]');
  assert.strictEqual(await page.locator('.stock-name-input').count(), 0);
  ok('名字留空不会把存货改坏');

  await page.screenshot({ path: path.join(shots, 'e2e-stock-rename.png') });
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(250);

  // ---------- relaunch #3: the new name survives a restart ----------
  console.log('▶ launch #3 (renamed item persists)');
  ({ app, page, errors } = await launch());
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item[data-name="タマゴ"]');
  assert.strictEqual(await page.locator('.stock-item[data-name="鸡蛋"]').count(), 0);
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  ok('重启后「タマゴ」仍在存货单里');
  await app.close();

  console.log('\nALL ' + results.length + ' STOCK CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ STOCK E2E FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
