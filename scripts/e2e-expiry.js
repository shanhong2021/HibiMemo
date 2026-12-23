'use strict';
/* End-to-end checks for 賞味期限 (best-before dates) on fridge stock items:
 * - same name with different expiry dates is stored as separate rows
 * - expiring soon items show a badge, float up and trigger voice reminders
 * - morning briefing reads the expiry reminder (Chinese / Japanese items)
 * - editing / clearing an expiry date works and persists across restarts */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e-expiry');
const logPath = path.join(dataDir, 'tts.log');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
// Food reminders now default to 日本語 (covered by e2e-tts / e2e-window). This suite pins the
// explicit 「自动」 mode from the start so it can check kana → Japanese, everything else → Chinese.
fs.writeFileSync(path.join(dataDir, 'hibi-data.json'), JSON.stringify({
  seeded: false, lastBriefDate: '', notes: [], inventory: [],
  settings: { stockVoiceLang: 'auto', reminderLangVersion: 2 },
}), 'utf8');

const env = Object.assign({}, process.env, {
  HIBI_USER_DATA: dataDir,
  HIBI_DISABLE_AUTOSTART: '1',
  HIBI_TTS_DRY: '1',
  HIBI_TTS_LOG: logPath,
  HIBI_DISABLE_MORNING: '1',
  HIBI_DISABLE_WEATHER: '1',
  HIBI_TEST_NOW: '2026-12-23T10:00:00',
});
delete env.ELECTRON_RUN_AS_NODE;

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
async function waitLogCount(n, timeout = 4000) {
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
const rowSel = (name, expiry) => '.stock-item[data-name="' + name + '"]' + (expiry === undefined ? '' : '[data-expiry="' + expiry + '"]');
async function toastText(page) {
  return page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toastMsg').textContent));
}
async function rows(page) {
  return page.locator('.stock-item').evaluateAll((els) => els.map((e) => ({
    name: e.dataset.name,
    expiry: e.dataset.expiry,
    count: Number(e.dataset.count),
    cls: e.className,
    chip: e.querySelector('.stock-expiry').textContent.replace(/\s+/g, ' ').trim(),
    chipCls: e.querySelector('.stock-expiry').className,
  })));
}
async function addStock(page, name, expiry) {
  if (expiry) await page.fill('#stockExpiry', expiry);
  await page.fill('#stockInput', name);
  await page.click('#stockAddBtn');
  await page.waitForTimeout(350);
}
async function inventory(page) {
  return page.evaluate(() => window.hibi.getState().then((s) => s.inventory));
}

(async () => {
  let { app, page, errors } = await launch();
  console.log('▶ launch #1 (fresh data, test clock 2026-12-23, dry TTS)');

  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  let list = await rows(page);
  assert.strictEqual(list.length, 3);
  assert.ok(list.every((r) => r.chip === '＋ 賞味期限' && /is-none/.test(r.chipCls)), 'seeded items show the add-expiry chip: ' + JSON.stringify(list));
  assert.strictEqual(await page.locator('#stockExpiry').isVisible(), true);
  assert.strictEqual((await page.locator('#stockExpiryHint').textContent()).trim(), '可选，快到期会提醒');
  ok('存货页新增「賞味期限」日期输入；每样存货下有「＋ 賞味期限」按钮');

  // ---------- the user's example: 纳豆 expiring on 25th vs 29th are separate rows ----------
  await addStock(page, '纳豆', '2026-12-25');
  assert.strictEqual((await page.locator('#stockExpiryHint').textContent()).trim(), '可选，快到期会提醒', 'hint resets after adding');
  assert.strictEqual(await page.inputValue('#stockExpiry'), '', 'date input clears after adding');
  let logs = await waitLogCount(1);
  assert.strictEqual(logs[0].text, '纳豆还剩1个了哦，12月25日到期，还有2天，赶快吃掉哦');
  assert.strictEqual(logs[0].lang, 'zh');
  assert.strictEqual(await toastText(page), '纳豆还剩1个了哦，12月25日到期，还有2天，赶快吃掉哦');
  let r25 = await page.locator(rowSel('纳豆', '2026-12-25')).evaluate((el) => ({
    chip: el.querySelector('.stock-expiry').textContent.replace(/\s+/g, ' ').trim(),
    chipCls: el.querySelector('.stock-expiry').className,
  }));
  assert.strictEqual(r25.chip, '賞味期限 12/25还剩 2 天');
  assert.ok(/is-soon/.test(r25.chipCls), '12/25 is within 3 days: ' + r25.chipCls);
  ok('录入「纳豆」12/25 到期：徽章「賞味期限 12/25 还剩 2 天」，并立刻语音提醒「纳豆还剩1个了哦，12月25日到期，还有2天，赶快吃掉哦」');

  await addStock(page, '纳豆', '2026-12-29');
  assert.strictEqual(readLog().length, 1, 'a far-off expiry should not speak on add');
  assert.strictEqual((await toastText(page)).startsWith('「纳豆」放进冰箱啦 · 12月29日 到期（6 天后到期）'), true, await toastText(page));
  r25 = await page.locator(rowSel('纳豆', '2026-12-25')).count();
  const r29 = await page.locator(rowSel('纳豆', '2026-12-29')).evaluate((el) => ({
    chip: el.querySelector('.stock-expiry').textContent.replace(/\s+/g, ' ').trim(),
    chipCls: el.querySelector('.stock-expiry').className,
  }));
  assert.strictEqual(r25, 1);
  assert.strictEqual(r29.chip, '賞味期限 12/29还剩 6 天');
  assert.ok(/is-ok/.test(r29.chipCls), '12/29 is not urgent yet: ' + r29.chipCls);
  assert.strictEqual(await page.locator('.stock-item[data-name="纳豆"]').count(), 3, 'seeded 纳豆 + 12/25 + 12/29 = 3 separate rows');
  ok('再录入「纳豆」12/29 到期：同名不同期限分成两行（加上原本无期限的纳豆共 3 行），徽章「还剩 6 天」');

  // same name without expiry merges with the existing no-expiry row
  await addStock(page, '纳豆', null);
  let seedNatto = await page.locator(rowSel('纳豆', '')).evaluate((el) => ({ count: Number(el.dataset.count) }));
  assert.strictEqual(seedNatto.count, 2);
  assert.strictEqual((await toastText(page)), '「纳豆」+1，现在有 2 个');
  assert.strictEqual(await page.locator('.stock-item[data-name="纳豆"]').count(), 3);
  // same name + same expiry merges into that dated row
  await addStock(page, '纳豆', '2026-12-29');
  const merged29 = await page.locator(rowSel('纳豆', '2026-12-29')).evaluate((el) => Number(el.dataset.count));
  assert.strictEqual(merged29, 2);
  assert.strictEqual((await toastText(page)), '「纳豆」+1，现在有 2 个（12月29日 到期）');
  assert.strictEqual(await page.locator('.stock-item[data-name="纳豆"]').count(), 3);
  ok('同名同期限继续 +1 合并；没填期限的纳豆与原本的无期限纳豆合并为 2 个');

  // ordering: low (1) → expiring soon → others (by expiry, then insertion)
  list = await rows(page);
  assert.deepStrictEqual(list.map((r) => r.name + '@' + r.expiry), [
    '纳豆@2026-12-25', '纳豆@2026-12-29', '纳豆@', '鸡蛋@', '牛奶@',
  ]);
  assert.ok(await page.locator('#tabStock').evaluate((el) => el.classList.contains('has-alert')));
  assert.ok((await page.locator('#tabStock').getAttribute('title')).includes('纳豆 12/25到期'));
  ok('排序：只剩 1 个的 → 快到期 → 其他（同组按到期日从近到远）；页签标题提示「纳豆 12/25到期」', list.map((r) => r.name + ' ' + (r.expiry || '-')).join(' / '));

  // ---------- Japanese kana item gets a Japanese expiry reminder ----------
  await addStock(page, 'ヨーグルト', '2026-12-24');
  logs = await waitLogCount(2);
  assert.strictEqual(logs[1].text, 'ヨーグルト、残り1個だよ、賞味期限は12月24日、あと1日。早めに食べてね');
  assert.strictEqual(logs[1].lang, 'ja');
  ok('日语存货「ヨーグルト」12/24 到期：用日语提醒「ヨーグルト、残り1個だよ、賞味期限は12月24日、あと1日。早めに食べてね」');

  // ---------- edit expiry by clicking the badge ----------
  await page.locator(rowSel('纳豆', '2026-12-29')).locator('.stock-expiry').click();
  const editInput = page.locator('.stock-expiry-input');
  await editInput.waitFor({ timeout: 3000 });
  assert.strictEqual(await editInput.inputValue(), '2026-12-29');
  await editInput.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, '2026-12-24');
  await editInput.press('Enter');
  logs = await waitLogCount(3);
  const edited = await page.locator(rowSel('纳豆', '2026-12-24')).evaluate((el) => ({
    chip: el.querySelector('.stock-expiry').textContent.replace(/\s+/g, ' ').trim(),
    chipCls: el.querySelector('.stock-expiry').className,
    count: Number(el.dataset.count),
  }));
  assert.strictEqual(edited.chip, '賞味期限 12/24还剩 1 天');
  assert.ok(/is-soon/.test(edited.chipCls));
  assert.strictEqual(edited.count, 2);
  assert.strictEqual(logs[2].text, '纳豆，12月24日到期，还有1天，赶快吃掉哦');
  assert.strictEqual(logs[2].lang, 'zh');
  ok('点徽章改期限：纳豆 12/29 → 12/24，立刻提醒「纳豆，12月24日到期，还有1天，赶快吃掉哦」');

  // ---------- clear expiry ----------
  await page.locator(rowSel('ヨーグルト', '2026-12-24')).locator('.stock-expiry').click();
  await editInput.waitFor({ timeout: 3000 });
  await editInput.evaluate((el) => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await editInput.press('Enter');
  await page.waitForTimeout(300);
  const cleared = await page.locator(rowSel('ヨーグルト', '')).evaluate((el) => ({
    chip: el.querySelector('.stock-expiry').textContent.replace(/\s+/g, ' ').trim(),
    chipCls: el.querySelector('.stock-expiry').className,
  }));
  assert.strictEqual(cleared.chip, '＋ 賞味期限');
  assert.ok(/is-none/.test(cleared.chipCls));
  assert.strictEqual(await toastText(page), '已去掉「ヨーグルト」的賞味期限');
  const invNow = await inventory(page);
  assert.strictEqual(invNow.find((it) => it.name === 'ヨーグルト').expiry, null);
  ok('清空日期即去掉期限：ヨーグルト 回到「＋ 賞味期限」');

  await page.screenshot({ path: path.join(shots, 'e2e-expiry.png') });

  // ---------- morning briefing includes expiry reminders ----------
  const before = readLog().length;
  // low: 纳豆(12/25, 1), ヨーグルト(1); expiring soon: 纳豆(12/24, 2) + the low one already listed
  await page.click('#btnBrief');
  logs = await waitLogCount(before + 5, 6000);
  const briefLines = logs.slice(before);
  assert.deepStrictEqual(briefLines.map((l) => l.text), [
    '今天是12月23日，星期三。早上好！今天要办 1 件事：今天 18:00 前，把冰箱里的布丁吃掉。昨天还有 1 件没做完：给窗台的小薄荷浇水。',
    '冰箱里有 3 样东西快没了、已经没了或者快到期了。',
    '纳豆还剩1个了哦，12月25日到期，还有2天，赶快吃掉哦',
    'ヨーグルト、残り1個だよ',
    '纳豆，12月24日到期，还有1天，赶快吃掉哦',
  ]);
  assert.deepStrictEqual(briefLines.map((l) => l.lang), ['zh', 'zh', 'zh', 'ja', 'zh']);
  ok('早安播报：把快没的、快到期的逐条念出来（中日混合），如「纳豆，12月24日到期，还有1天，赶快吃掉哦」');

  // ---------- the expiry day itself: red row + gentle flash ----------
  const logBeforeDue = readLog().length;
  await addStock(page, 'プリン', '2026-12-23');
  logs = await waitLogCount(logBeforeDue + 1);
  assert.strictEqual(logs[logBeforeDue].text, 'プリン、残り1個だよ、賞味期限は今日まで。早めに食べてね');
  assert.strictEqual(logs[logBeforeDue].lang, 'ja');
  const due = await page.locator(rowSel('プリン', '2026-12-23')).evaluate((el) => {
    const chip = el.querySelector('.stock-expiry');
    const cs = getComputedStyle(el);
    const nameCs = getComputedStyle(el.querySelector('.stock-name'));
    return {
      rowCls: el.className,
      nameColor: nameCs.color,
      rowAnim: cs.animationName,
      rowBg: cs.backgroundColor,
      chipCls: chip.className,
      chipAnim: getComputedStyle(chip).animationName,
      chipText: chip.textContent.replace(/\s+/g, ' ').trim(),
    };
  });
  assert.ok(/\bis-expiring-today\b/.test(due.rowCls), 'row should be marked as expiring today: ' + due.rowCls);
  assert.strictEqual(due.nameColor, 'rgb(255, 130, 121)', 'name turns red on the expiry day');
  assert.ok(/expiry-day-flash/.test(due.rowAnim), 'row should pulse on the expiry day: ' + due.rowAnim);
  assert.ok(/expiry-chip-flash/.test(due.chipAnim), 'chip should pulse too: ' + due.chipAnim);
  assert.ok(/\bis-today\b/.test(due.chipCls), 'chip class: ' + due.chipCls);
  assert.strictEqual(due.chipText, '賞味期限 12/23今天到期');
  await page.screenshot({ path: path.join(shots, 'e2e-expiry-today.png') });
  ok('到期当天：整行自动变红并轻轻闪一下（プリン 12/23 今天到期），徽章也闪；同时念「プリン、残り1個だよ、賞味期限は今日まで。早めに食べてね」');

  // ---------- persistence across restart ----------
  const invBefore = await inventory(page);
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);
  ({ app, page, errors } = await launch());
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  const invAfter = await inventory(page);
  assert.deepStrictEqual(invAfter, invBefore);
  const natto = await page.locator('.stock-item[data-name="纳豆"]').evaluateAll((els) => els.map((e) => e.dataset.expiry + ':' + e.dataset.count).sort());
  assert.deepStrictEqual(natto, ['2026-12-24:2', '2026-12-25:1', ':2']);
  assert.strictEqual(await page.locator(rowSel('纳豆', '2026-12-24')).locator('.stock-expiry').evaluate((el) => el.textContent.replace(/\s+/g, ' ').trim()), '賞味期限 12/24还剩 1 天');
  ok('重启后：纳豆 12/24(2)、12/25(1)、无期限(2) 三行与期限都还在');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  console.log('\nALL ' + results.length + ' EXPIRY CHECKS PASSED');
})().catch((err) => {
  console.error('\nFAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
