'use strict';
/* End-to-end checks for recurring tasks (定期任务):
 * - typing 「每个月的最后一天交健康保险」 auto-picks 每月最后一天 and schedules the next month end
 * - Done only ticks off this occurrence; the template rolls on to the next date and survives restarts
 * - month-end logic: 12/31 → 1/31 → 2/28 (2027), Feb 29 in leap years (unit checks)
 * - missed occurrences stay orange (yesterday leftover / 还没划掉) until ticked off
 * - 每周三 / 每月25号 / 每天 / 每年 detection, manual pills, edit, delete-series + undo, persistence */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

require('../src/renderer/dates.js');
const D = globalThis.HibiDates;
const { Store } = require('../src/main/store.js');

const results = [];
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = async (page, sel) => (await page.locator(sel).textContent()).replace(/\s+/g, ' ').trim();

function makeEnv(dataDir, nowIso, logPath) {
  const e = Object.assign({}, process.env, {
    HIBI_USER_DATA: dataDir,
    HIBI_DISABLE_AUTOSTART: '1',
    HIBI_TTS_DRY: '1',
    HIBI_TTS_LOG: logPath,
    HIBI_DISABLE_MORNING: '1',
    HIBI_DISABLE_WEATHER: '1',
    HIBI_TEST_NOW: nowIso,
  });
  delete e.ELECTRON_RUN_AS_NODE;
  return e;
}
function readLog(logPath) {
  if (!fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}
async function waitLogCount(logPath, n, timeout = 9000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const log = readLog(logPath);
    if (log.length >= n) return log;
    await sleep(50);
  }
  throw new Error('TIMEOUT waiting for tts log count ' + n + ' (have ' + readLog(logPath).length + ')');
}
async function launch(dataDir, nowIso, logPath) {
  const app = await electron.launch({ args: [root], cwd: root, env: makeEnv(dataDir, nowIso, logPath), timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('.note', { timeout: 15000 });
  await page.waitForTimeout(450);
  return { app, page, errors };
}
async function toastText(page) {
  return page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toastMsg').textContent));
}
async function waitToast(page, re, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const t = await toastText(page);
    if (re.test(t)) return t;
    await sleep(40);
  }
  throw new Error('TIMEOUT waiting toast ' + re + ' (have "' + (await toastText(page)) + '")');
}
async function notesState(page) {
  return page.evaluate(async () => (await window.hibi.getState()).notes);
}
async function pillState(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#composerRepeat [data-repeat]')).map((b) => ({
    v: b.dataset.repeat,
    active: b.classList.contains('is-active'),
    detected: b.classList.contains('is-detected'),
    pressed: b.getAttribute('aria-pressed'),
  })));
}
function activePill(pills) {
  return pills.filter((p) => p.active).map((p) => p.v + (p.detected ? ':detected' : '')).join(',');
}
async function cardInfo(page, selector) {
  return page.locator(selector).first().evaluate((el) => {
    const cs = getComputedStyle(el.querySelector('.note-text'));
    const badge = el.querySelector('.date-badge');
    const rep = el.querySelector('.repeat-tag');
    const remind = el.querySelector('.remind-tag');
    return {
      cls: el.className,
      date: el.dataset.date,
      badge: badge ? badge.textContent.trim() : '',
      repeat: rep ? rep.textContent.trim() : '',
      remind: remind ? remind.textContent.trim() : '',
      color: cs.color,
      weight: cs.fontWeight,
      hasTrash: Boolean(el.querySelector('.tool-trash')),
      hasDone: Boolean(el.querySelector('.done-btn')),
    };
  });
}
// Same formatting as shortDate() in app.js, for building expected badges.
function chipOf(key, todayKey) {
  const diff = D.diffDays(todayKey, key);
  const d = D.parseKey(key);
  const md = (d.getMonth() + 1) + '/' + d.getDate();
  if (diff === 0) return { rel: 'today', chip: '今天 · ' + md };
  if (diff === -1) return { rel: 'yesterday', chip: '昨天 · ' + md };
  if (diff === 1) return { rel: 'tomorrow', chip: '明天 · ' + md };
  const ty = D.parseKey(todayKey).getFullYear();
  return { rel: diff > 1 ? 'future' : 'older', chip: (d.getFullYear() !== ty ? d.getFullYear() + '/' : '') + md + ' · ' + D.WEEK_JP[d.getDay()] };
}

const REP_SEL = '.note[data-repeat="monthly-last"]';

// Same wording as recurringNextPhrase() in app.js.
function nextPhrase(key, todayKey) {
  if (key === todayKey) {
    const d = D.parseKey(key);
    return '今天 ' + (d.getMonth() + 1) + '/' + d.getDate() + ' 还会自动提醒';
  }
  if (key === D.addDays(todayKey, 1)) {
    const d = D.parseKey(key);
    return '明天 ' + (d.getMonth() + 1) + '/' + d.getDate() + ' 还会自动提醒';
  }
  return '下次 ' + chipOf(key, todayKey).chip.replace(' · ', '（') + '）还会自动提醒';
}

// ───────────────────────── unit checks ─────────────────────────

function unitChecks() {
  // month end: Dec 31, Jan 31, Feb 28 (2027), Feb 29 (2028 leap)
  assert.strictEqual(D.isOccurrence('2026-12-23', 'monthly-last', '2026-12-31'), true);
  assert.strictEqual(D.isOccurrence('2026-12-23', 'monthly-last', '2026-12-30'), false);
  assert.strictEqual(D.isOccurrence('2026-12-23', 'monthly-last', '2027-02-28'), true);
  assert.strictEqual(D.isOccurrence('2026-12-23', 'monthly-last', '2028-02-29'), true);
  assert.strictEqual(D.isOccurrence('2026-12-23', 'monthly-last', '2028-02-28'), false);
  assert.strictEqual(D.isOccurrence('2026-12-23', 'monthly-last', '2027-01-31'), true);
  assert.strictEqual(D.isOccurrence('2026-12-23', 'monthly-last', '2026-12-01'), false, 'no occurrences before the anchor');
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'monthly-last', '2026-12-23'), '2026-12-31');
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'monthly-last', '2027-01-01'), '2027-01-31');
  assert.strictEqual(D.nextOccurrence('2027-02-28', 'monthly-last', '2027-02-28'), '2027-02-28', 'anchor on month end starts today');
  assert.strictEqual(D.prevOccurrence('2026-12-23', 'monthly-last', '2027-01-01'), '2026-12-31');
  assert.strictEqual(D.prevOccurrence('2026-12-23', 'monthly-last', '2026-12-31'), null);
  // monthly on the 31st clamps to short months (Feb 28 / Apr 30)
  assert.strictEqual(D.isOccurrence('2027-01-31', 'monthly', '2027-02-28'), true);
  assert.strictEqual(D.isOccurrence('2027-01-31', 'monthly', '2027-03-31'), true);
  assert.strictEqual(D.isOccurrence('2027-01-31', 'monthly', '2027-04-30'), true);
  assert.strictEqual(D.isOccurrence('2027-01-31', 'monthly', '2027-04-29'), false);
  // explicit day / weekday / daily / yearly
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'monthly', '2026-12-23', { day: 25 }), '2026-12-25');
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'monthly', '2026-12-26', { day: 25 }), '2027-01-25');
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'weekly', '2026-12-24'), '2026-12-30');
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'weekly', '2026-12-23', { weekday: 1 }), '2026-12-28');
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'daily', '2026-12-26'), '2026-12-26');
  assert.strictEqual(D.nextOccurrence('2026-12-23', 'yearly', '2026-12-24'), '2027-12-23');
  assert.strictEqual(D.isOccurrence('2028-02-29', 'yearly', '2029-02-28'), true, 'Feb 29 yearly clamps to Feb 28');
  assert.strictEqual(D.isOccurrence('2027-01-31', 'monthly-last', '2026-12-31'), false, 'never before the anchor');
  assert.strictEqual(D.describeRepeat('2026-12-23', 'monthly-last'), '每月最后一天');
  assert.strictEqual(D.describeRepeat('2026-12-23', 'monthly', { day: 25 }), '每月25日');
  assert.strictEqual(D.describeRepeat('2026-12-23', 'weekly', { weekday: 3 }), '每周三');
  assert.strictEqual(D.describeRepeat('2026-12-23', 'daily'), '每天');
  assert.strictEqual(D.describeRepeat('2026-12-25', 'yearly'), '每年12月25日');
  ok('日期规则单测：月末（12/31、1/31、2/28、闰年 2/29）、每月31日遇短月取月末、每周/每天/每年');

  const detectCases = [
    ['每个月的最后一天交健康保险', { rule: 'monthly-last' }],
    ['每月底交房租', { rule: 'monthly-last' }],
    ['每个月最后1天交健康保险', { rule: 'monthly-last' }],
    ['毎月末に保険料を払う', { rule: 'monthly-last' }],
    ['12月底交材料', null],
    ['每周三去健身房', { rule: 'weekly', weekday: 3 }],
    ['每星期天休息', { rule: 'weekly', weekday: 0 }],
    ['毎週火曜日ジム', { rule: 'weekly', weekday: 2 }],
    ['every week on monday', { rule: 'weekly', weekday: 1 }],
    ['每月25号交房租', { rule: 'monthly', day: 25 }],
    ['每个月5日交水电', { rule: 'monthly', day: 5 }],
    ['毎月25日払う', { rule: 'monthly', day: 25 }],
    ['每天喝八杯水', { rule: 'daily' }],
    ['每日晨跑', { rule: 'daily' }],
    ['毎日走る', { rule: 'daily' }],
    ['每年12月25日体检', { rule: 'yearly' }],
    ['交健康保险', null],
  ];
  detectCases.forEach(([t, exp]) => {
    const r = D.detectRepeat(t);
    if (exp === null) assert.strictEqual(r, null, 'should not detect a repeat in 「' + t + '」: ' + JSON.stringify(r));
    else {
      assert.ok(r, 'should detect a repeat in 「' + t + '」');
      assert.strictEqual(r.rule, exp.rule, t);
      if (exp.day !== undefined) assert.strictEqual(r.day, exp.day, t);
      if (exp.weekday !== undefined) assert.strictEqual(r.weekday, exp.weekday, t);
    }
  });
  ok('文字识别单测：每个月的最后一天 / 每月底 / 每周三 / 每月25号 / 每天 / 每年都能识别；「12月底」不会误判成定期');

  // store layer: repeat fields, doneOn, migration, reload
  const dir = path.join(root, '.test-data', 'e2e-repeat', 'unit');
  fs.rmSync(dir, { recursive: true, force: true });
  let s = new Store(dir);
  const added = s.addNote({ text: '每个月的最后一天交健康保险', date: '2026-12-23', repeat: 'monthly-last' });
  assert.strictEqual(added.note.repeat, 'monthly-last');
  assert.deepStrictEqual(added.note.doneOn, []);
  const bad = s.addNote({ text: '乱填规则', date: '2026-12-23', repeat: 'hourly', repeatDay: 99 });
  assert.strictEqual(bad.note.repeat, null);
  assert.strictEqual(bad.note.repeatDay, null);
  const monthly = s.addNote({ text: '每月25号交房租', date: '2026-12-23', repeat: 'monthly', repeatDay: '25', repeatWeekday: 3 });
  assert.strictEqual(monthly.note.repeatDay, 25);
  assert.strictEqual(monthly.note.repeatWeekday, null);
  const weekly = s.addNote({ text: '每周三去健身房', date: '2026-12-23', repeat: 'weekly', repeatWeekday: 0, repeatDay: 9 });
  assert.strictEqual(weekly.note.repeatWeekday, 0, 'weekday 0 (Sunday) survives');
  assert.strictEqual(weekly.note.repeatDay, null);
  assert.strictEqual(s.completeNoteOccurrence(bad.note.id, '2026-12-23'), null, 'single notes are deleted, not ticked');
  let done = s.completeNoteOccurrence(added.note.id, '2026-12-31');
  assert.strictEqual(done.ok, true);
  assert.deepStrictEqual(done.note.doneOn, ['2026-12-31']);
  done = s.completeNoteOccurrence(added.note.id, '2026-12-31');
  assert.deepStrictEqual(done.note.doneOn, ['2026-12-31'], 'no duplicate done dates');
  assert.strictEqual(s.completeNoteOccurrence(added.note.id, '2026-12-01').ok, false, 'reject before anchor');
  assert.deepStrictEqual(s.uncompleteNoteOccurrence(added.note.id, '2026-12-31').note.doneOn, []);
  s.completeNoteOccurrence(added.note.id, '2026-12-31');
  s.completeNoteOccurrence(added.note.id, '2027-01-31');
  s.completeNoteOccurrence(added.note.id, '2027-01-31');
  assert.deepStrictEqual(s.data.notes.find((n) => n.id === added.note.id).doneOn, ['2026-12-31', '2027-01-31']);
  s = new Store(dir);
  const reloaded = s.data.notes.find((n) => n.id === added.note.id);
  assert.strictEqual(reloaded.repeat, 'monthly-last');
  assert.deepStrictEqual(reloaded.doneOn, ['2026-12-31', '2027-01-31']);
  assert.strictEqual(s.data.notes.find((n) => n.id === monthly.note.id).repeatDay, 25);
  assert.strictEqual(s.data.notes.find((n) => n.id === weekly.note.id).repeatWeekday, 0);
  // old notes without the new fields migrate with defaults
  const raw = JSON.parse(fs.readFileSync(s.file, 'utf8'));
  raw.notes = raw.notes.filter((n) => n.id === monthly.note.id).map((n) => ({ id: n.id, text: n.text, date: n.date, color: null, createdAt: n.createdAt, updatedAt: n.updatedAt }));
  fs.writeFileSync(s.file, JSON.stringify(raw));
  s = new Store(dir);
  assert.strictEqual(s.data.notes[0].repeat, null);
  assert.strictEqual(s.data.notes[0].repeatDay, null);
  assert.strictEqual(s.data.notes[0].repeatWeekday, null);
  assert.deepStrictEqual(s.data.notes[0].doneOn, []);
  ok('数据层单测：repeat 字段清洗、Done 只记 doneOn 不删模板、重启后保留、旧数据自动迁移');
}

// ───────────────────────── UI journey across month ends ─────────────────────────

async function testMonthEndJourney() {
  const dataDir = path.join(root, '.test-data', 'e2e-repeat', 'a');
  const logPath = path.join(dataDir, 'tts.log');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const launchAt = (nowIso) => launch(dataDir, nowIso, logPath);

  // ---- launch #1: 2026-12-23, create the recurring task by typing ----
  let { app, page, errors } = await launchAt('2026-12-23T10:00:00');
  console.log('▶ launch #1 @ 2026-12-23 (fresh data)');
  assert.strictEqual(activePill(await pillState(page)), 'none', 'default repeat is 不重复');

  await page.fill('#noteInput', '每个月的最后一天交健康保险');
  assert.strictEqual(await text(page, '#detectText'), '识别 每月最后一天 · ' + chipOf('2026-12-31', '2026-12-23').chip);
  assert.strictEqual(activePill(await pillState(page)), 'monthly-last:detected', JSON.stringify(await pillState(page)));
  assert.ok(/\bis-recurring\b/.test(await page.locator('#detectChip').getAttribute('class')), 'detect chip marked as recurring');
  await page.screenshot({ path: path.join(shots, 'e2e-repeat-compose.png') });
  ok('输入「每个月的最后一天交健康保险」→ 自动识别并选中「每月最后一天」，提示「识别 每月最后一天 · 12/31 · 木」');

  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 4, null, { timeout: 6000 });
  let toast = await waitToast(page, /已设定定期/);
  assert.strictEqual(toast, '已设定定期：每月最后一天 · 下次 12/31 · 木');
  let notes = await notesState(page);
  let templ = notes.find((n) => n.text === '每个月的最后一天交健康保险');
  assert.ok(templ, 'template stored');
  assert.strictEqual(templ.repeat, 'monthly-last');
  assert.strictEqual(templ.date, '2026-12-23');
  assert.strictEqual(templ.repeatDay, null);
  assert.strictEqual(templ.repeatWeekday, null);
  assert.deepStrictEqual(templ.doneOn, []);
  assert.strictEqual(await page.inputValue('#noteInput'), '', 'composer clears');
  assert.strictEqual(activePill(await pillState(page)), 'none', 'repeat choice resets to auto after adding');
  assert.strictEqual(await text(page, '#detectText'), '今天 · 12/23');
  let c = await cardInfo(page, REP_SEL);
  assert.strictEqual(c.badge, '12/31 · 木');
  assert.ok(/\bis-future\b/.test(c.cls) && /\bis-recurring\b/.test(c.cls), 'future recurring card: ' + c.cls);
  assert.strictEqual(c.repeat, '每月最后一天');
  assert.strictEqual(c.date, '2026-12-31');
  assert.strictEqual(c.hasTrash, true, 'recurring cards carry a delete-series button');
  assert.strictEqual(c.hasDone, true);
  // the future occurrence is not in today's morning briefing
  await page.click('#btnBrief');
  let log = await waitLogCount(logPath, 3);
  assert.strictEqual(log[0].text, '今天是12月23日，星期三。早上好！今天要办 1 件事：今天 18:00 前，把冰箱里的布丁吃掉。昨天还有 1 件没做完：给窗台的小薄荷浇水。');
  assert.ok(!log.slice(0, 3).some((l) => l.text.includes('健康保险')), 'future occurrence must not be read today');
  ok('贴上后生成「每月最后一天」定期：卡片显示下一次 12/31（徽章 + 定期标签），今天的播报不会提前念它');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ---- launch #2: 2026-12-31, month end: red today card, briefing, Done only ticks this time ----
  ({ app, page, errors } = await launchAt('2026-12-31T09:00:00'));
  console.log('▶ launch #2 @ 2026-12-31 (month end)');
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="monthly-last"]').length === 1, null, { timeout: 6000 });
  c = await cardInfo(page, REP_SEL);
  assert.ok(/\bis-today\b/.test(c.cls) && /\bis-recurring\b/.test(c.cls), 'month end is today: ' + c.cls);
  assert.strictEqual(c.badge, '今天 · 12/31');
  assert.strictEqual(c.repeat, '每月最后一天');
  assert.strictEqual(c.color, 'rgb(255, 130, 121)', 'today recurring task is red');
  assert.strictEqual(c.weight, '700', 'today recurring task is bold');
  await page.screenshot({ path: path.join(shots, 'e2e-repeat-today.png') });
  ok('到了 12/31 当天：卡片自动变成今日待办（红字粗体、「今天 · 12/31」+「每月最后一天」），不用重新录入');

  const beforeLog = readLog(logPath).length;
  await page.click('#btnBrief');
  log = await waitLogCount(logPath, beforeLog + 3);
  assert.strictEqual(log[beforeLog].text, '今天是12月31日，星期四。早上好！今天要办 1 件事：每个月的最后一天交健康保险。');
  ok('12/31 早安播报自动念出定期任务：「今天是12月31日，星期四。早上好！今天要办 1 件事：每个月的最后一天交健康保险。」');

  await page.locator(REP_SEL + ' .done-btn').click();
  toast = await waitToast(page, /下次/);
  assert.ok(toast.startsWith('Done！今天这一次记下啦 · ' + nextPhrase('2027-01-31', '2026-12-31')), toast);
  await page.waitForFunction(() => {
    const el = document.querySelector('.note[data-repeat="monthly-last"]');
    return el && el.classList.contains('is-future') && el.querySelector('.date-badge').textContent.trim() === '2027/1/31 · 日';
  }, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.strictEqual(notes.length, 4, 'template is kept after Done');
  templ = notes.find((n) => n.text === '每个月的最后一天交健康保险');
  assert.deepStrictEqual(templ.doneOn, ['2026-12-31']);
  assert.strictEqual(templ.repeat, 'monthly-last');
  ok('点 Done：只划掉这一次（doneOn 记下 12/31，模板保留），卡片顺延到下一次 2027/1/31 · 日');

  await page.click('#toastAction');
  await page.waitForFunction(() => {
    const el = document.querySelector('.note[data-repeat="monthly-last"]');
    return el && el.classList.contains('is-today') && el.querySelector('.date-badge').textContent.trim() === '今天 · 12/31';
  }, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.deepStrictEqual(notes.find((n) => n.text === '每个月的最后一天交健康保险').doneOn, []);
  ok('点「撤销」：这一次恢复成没做，卡片回到今天');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ---- launch #3: 2027-01-01, unticked month end shows as yesterday leftover (orange) ----
  ({ app, page, errors } = await launchAt('2027-01-01T10:00:00'));
  console.log('▶ launch #3 @ 2027-01-01 (overdue occurrence)');
  assert.strictEqual(await page.locator(REP_SEL).count(), 1, 'only one card per recurring series');
  c = await cardInfo(page, REP_SEL);
  assert.ok(/\bis-yesterday\b/.test(c.cls) && /\bis-overdue\b/.test(c.cls) && /\bis-recurring\b/.test(c.cls), 'overdue class: ' + c.cls);
  assert.strictEqual(c.badge, '昨天 · 12/31');
  assert.strictEqual(c.remind, '别忘了');
  assert.strictEqual(c.repeat, '每月最后一天');
  assert.strictEqual(c.color, 'rgb(255, 178, 91)', 'overdue recurring task is orange');
  assert.strictEqual(c.weight, '600');
  const beforeLog3 = readLog(logPath).length;
  await page.click('#btnBrief');
  log = await waitLogCount(logPath, beforeLog3 + 3);
  assert.strictEqual(log[beforeLog3].text, '今天是1月1日，星期五。早上好！今天还没有记下要办的事。昨天还有 1 件没做完：每个月的最后一天交健康保险。');
  ok('12/31 没点 Done，1/1 会变成橙色「昨天 · 12/31 · 别忘了」，早安播报也会提醒「昨天还有 1 件没做完：每个月的最后一天交健康保险」');

  await page.locator(REP_SEL + ' .done-btn').click();
  toast = await waitToast(page, /记下了/);
  assert.ok(toast.startsWith('Done！记下了 昨天 · 12/31 这一次 · ' + nextPhrase('2027-01-31', '2027-01-01')), toast);
  await page.waitForFunction(() => {
    const el = document.querySelector('.note[data-repeat="monthly-last"]');
    return el && el.classList.contains('is-future') && el.querySelector('.date-badge').textContent.trim() === '1/31 · 日';
  }, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.deepStrictEqual(notes.find((n) => n.text === '每个月的最后一天交健康保险').doneOn, ['2026-12-31']);
  ok('补点 Done 也算划掉 12/31 那一次，卡片顺延到 1/31 · 日');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ---- launch #4: 2027-01-30 the day before → orange-free "tomorrow" reminder ----
  ({ app, page, errors } = await launchAt('2027-01-30T10:00:00'));
  console.log('▶ launch #4 @ 2027-01-30 (day before)');
  c = await cardInfo(page, REP_SEL);
  assert.ok(/\bis-tomorrow\b/.test(c.cls) && /\bis-recurring\b/.test(c.cls), 'day before: ' + c.cls);
  assert.strictEqual(c.badge, '明天 · 1/31');
  assert.strictEqual(c.color, 'rgb(244, 238, 228)', 'upcoming is normal ink');
  assert.strictEqual(c.weight, '500');
  ok('前一天（1/30）：卡片显示「明天 · 1/31」，提前一天提醒');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ---- launch #5: 2027-01-31 month end again ----
  ({ app, page, errors } = await launchAt('2027-01-31T10:00:00'));
  console.log('▶ launch #5 @ 2027-01-31 (second month end)');
  c = await cardInfo(page, REP_SEL);
  assert.ok(/\bis-today\b/.test(c.cls), 'second month end is today: ' + c.cls);
  assert.strictEqual(c.badge, '今天 · 1/31');
  assert.strictEqual(c.color, 'rgb(255, 130, 121)');
  await page.locator(REP_SEL + ' .done-btn').click();
  toast = await waitToast(page, /下次/);
  assert.ok(toast.startsWith('Done！今天这一次记下啦 · ' + nextPhrase('2027-02-28', '2027-01-31')), toast);
  await page.waitForFunction(() => {
    const el = document.querySelector('.note[data-repeat="monthly-last"]');
    return el && el.classList.contains('is-future') && el.querySelector('.date-badge').textContent.trim() === '2/28 · 日';
  }, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.deepStrictEqual(notes.find((n) => n.text === '每个月的最后一天交健康保险').doneOn, ['2026-12-31', '2027-01-31']);
  ok('1/31 再次自动成为今日待办；Done 后顺延到 2/28 · 日（2 月只有 28 天）');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ---- launch #6: 2027-02-27 day before Feb month end ----
  ({ app, page, errors } = await launchAt('2027-02-27T10:00:00'));
  console.log('▶ launch #6 @ 2027-02-27 (day before Feb month end)');
  c = await cardInfo(page, REP_SEL);
  assert.ok(/\bis-tomorrow\b/.test(c.cls), 'Feb 27 sees Feb 28 as tomorrow: ' + c.cls);
  assert.strictEqual(c.badge, '明天 · 2/28');
  ok('2/27：显示「明天 · 2/28」，2 月月末自动落在 28 日');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ---- launch #7: 2027-02-28 Feb month end + delete series + undo ----
  ({ app, page, errors } = await launchAt('2027-02-28T10:00:00'));
  console.log('▶ launch #7 @ 2027-02-28 (Feb month end, delete series)');
  c = await cardInfo(page, REP_SEL);
  assert.ok(/\bis-today\b/.test(c.cls), 'Feb 28 is the month end: ' + c.cls);
  assert.strictEqual(c.badge, '今天 · 2/28');
  await page.locator(REP_SEL + ' .done-btn').click();
  toast = await waitToast(page, /下次/);
  assert.ok(toast.startsWith('Done！今天这一次记下啦 · ' + nextPhrase('2027-03-31', '2027-02-28')), toast);
  await page.waitForFunction(() => {
    const el = document.querySelector('.note[data-repeat="monthly-last"]');
    return el && el.classList.contains('is-future') && el.querySelector('.date-badge').textContent.trim() === '3/31 · 水';
  }, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.deepStrictEqual(notes.find((n) => n.text === '每个月的最后一天交健康保险').doneOn, ['2026-12-31', '2027-01-31', '2027-02-28']);

  await page.locator(REP_SEL + ' .tool-trash').click();
  toast = await waitToast(page, /已删除这个定期便签/);
  assert.ok(toast.includes('以后不再提醒'), toast);
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="monthly-last"]').length === 0, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.ok(!notes.some((n) => n.text === '每个月的最后一天交健康保险'), 'template removed from store');
  ok('点卡片上的垃圾桶 → 删除整个定期（以后不再提醒），不是只划掉一次');

  await page.click('#toastAction');
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="monthly-last"]').length === 1, null, { timeout: 6000 });
  toast = await waitToast(page, /贴回来/);
  assert.strictEqual(toast, '定期便签又贴回来啦');
  notes = await notesState(page);
  templ = notes.find((n) => n.text === '每个月的最后一天交健康保险');
  assert.ok(templ && templ.repeat === 'monthly-last', 'restored with its repeat rule');
  assert.deepStrictEqual(templ.doneOn, ['2026-12-31', '2027-01-31', '2027-02-28'], 'done history kept');
  c = await cardInfo(page, REP_SEL);
  assert.strictEqual(c.badge, '3/31 · 水');
  ok('删除后点「撤销」：定期便签连同已完成记录一起恢复');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ---- launch #8: persistence ----
  ({ app, page, errors } = await launchAt('2027-02-28T12:00:00'));
  console.log('▶ launch #8 @ 2027-02-28 (persistence)');
  c = await cardInfo(page, REP_SEL);
  assert.strictEqual(c.badge, '3/31 · 水');
  assert.ok(/\bis-future\b/.test(c.cls) && /\bis-recurring\b/.test(c.cls), c.cls);
  notes = await notesState(page);
  templ = notes.find((n) => n.text === '每个月的最后一天交健康保险');
  assert.strictEqual(templ.repeat, 'monthly-last');
  assert.deepStrictEqual(templ.doneOn, ['2026-12-31', '2027-01-31', '2027-02-28']);
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  ok('重启后定期规则、已完成日期、下一次 3/31 都保留');
}

// ───────────────────────── composer variants: manual pills + auto detection ─────────────────────────

async function testComposerVariants() {
  const dataDir = path.join(root, '.test-data', 'e2e-repeat', 'b');
  const logPath = path.join(dataDir, 'tts.log');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  let { app, page, errors } = await launch(dataDir, '2026-12-23T10:00:00', logPath);
  console.log('▶ composer variants @ 2026-12-23 (fresh data)');
  const today = '2026-12-23';

  // 1) manual pill: pick 每月最后一天, tap again → back to auto
  await page.fill('#noteInput', '给爸妈打电话');
  await page.click('#composerRepeat [data-repeat="monthly-last"]');
  assert.strictEqual(await text(page, '#detectText'), '每月最后一天 · ' + chipOf('2026-12-31', today).chip);
  assert.strictEqual(activePill(await pillState(page)), 'monthly-last', 'manual pick is not marked as detected');
  await page.click('#composerRepeat [data-repeat="monthly-last"]');
  assert.strictEqual(await text(page, '#detectText'), '今天 · 12/23', 'tapping the active pill returns to auto');
  assert.strictEqual(activePill(await pillState(page)), 'none');
  await page.click('#composerRepeat [data-repeat="monthly-last"]');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 4, null, { timeout: 6000 });
  let toast = await waitToast(page, /已设定定期/);
  assert.strictEqual(toast, '已设定定期：每月最后一天 · 下次 12/31 · 木');
  let notes = await notesState(page);
  let manual = notes.find((n) => n.text === '给爸妈打电话');
  assert.strictEqual(manual.repeat, 'monthly-last');
  assert.strictEqual(manual.date, today);
  ok('手动点「每月最后一天」（文字里没写）：同样生成定期；再点一次已选中的胶囊会回到自动识别');

  // 2) editing the text of a recurring card keeps its repeat rule
  await page.locator('.note').filter({ hasText: '给爸妈打电话' }).locator('.note-text').dblclick();
  await page.waitForSelector('.note-edit', { timeout: 4000 });
  await page.fill('.note-edit', '每个月给爸妈打电话');
  await page.locator('.note-edit').press('Control+Enter');
  await page.waitForFunction(async () => {
    const s = await window.hibi.getState();
    return s.notes.some((n) => n.text === '每个月给爸妈打电话');
  }, null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const tag = document.querySelector('.note[data-repeat="monthly-last"] .repeat-tag');
    return tag && tag.textContent.trim() === '每月最后一天' && !document.querySelector('.note-edit');
  }, null, { timeout: 5000 });
  notes = await notesState(page);
  let edited = notes.find((n) => n.text === '每个月给爸妈打电话');
  assert.ok(edited && edited.repeat === 'monthly-last' && edited.date === today, 'repeat rule kept after editing text');
  ok('双击改定期便签的文字：只改文字，定期规则保持不变（仍是 每月最后一天）');

  // 3) auto: 每月25号 → monthly on the 25th even though it was typed on the 23rd
  await page.fill('#noteInput', '每月25号交房租');
  assert.strictEqual(await text(page, '#detectText'), '识别 每月25日 · ' + chipOf('2026-12-25', today).chip);
  assert.strictEqual(activePill(await pillState(page)), 'monthly:detected');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 5, null, { timeout: 6000 });
  toast = await waitToast(page, /已设定定期/);
  assert.strictEqual(toast, '已设定定期：每月25日 · 下次 ' + chipOf('2026-12-25', today).chip);
  notes = await notesState(page);
  let rent = notes.find((n) => n.text === '每月25号交房租');
  assert.strictEqual(rent.repeat, 'monthly');
  assert.strictEqual(rent.repeatDay, 25);
  assert.strictEqual(rent.repeatWeekday, null);
  let c = await cardInfo(page, '.note[data-repeat="monthly"]');
  assert.strictEqual(c.badge, chipOf('2026-12-25', today).chip);
  assert.strictEqual(c.repeat, '每月25日');
  assert.strictEqual(await text(page, '#detectText'), '今天 · 12/23', 'composer resets to auto after adding');
  ok('「每月25号交房租」→ 识别为 每月25日：今天 23 号也自动排到 12/25 · 金，下次 1/25');

  // 4) auto: 每周三 → today is Wednesday, so it lands today right away
  await page.fill('#noteInput', '每周三去健身房');
  assert.strictEqual(await text(page, '#detectText'), '识别 每周三 · 今天 · 12/23');
  assert.strictEqual(activePill(await pillState(page)), 'weekly:detected');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 6, null, { timeout: 6000 });
  toast = await waitToast(page, /已贴在今天/);
  assert.strictEqual(toast, '已贴在今天 · 每周三（从文字识别），到日子会自动提醒');
  notes = await notesState(page);
  c = await cardInfo(page, '.note[data-repeat="weekly"]');
  assert.ok(/\bis-today\b/.test(c.cls), 'weekly on today is a today card: ' + c.cls);
  assert.strictEqual(c.badge, '今天 · 12/23');
  assert.strictEqual(c.repeat, '每周三');
  assert.strictEqual(c.color, 'rgb(255, 130, 121)');
  const ws = notes.find((n) => n.text === '每周三去健身房');
  assert.strictEqual(ws.repeat, 'weekly');
  assert.strictEqual(ws.repeatWeekday, 3);
  ok('「每周三去健身房」→ 识别为 每周三；今天正是周三，直接成为今日红字待办');

  // 5) auto: 每天
  await page.fill('#noteInput', '每天喝八杯水');
  assert.strictEqual(await text(page, '#detectText'), '识别 每天 · 今天 · 12/23');
  assert.strictEqual(activePill(await pillState(page)), 'daily:detected');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 7, null, { timeout: 6000 });
  toast = await waitToast(page, /已贴在今天/);
  assert.strictEqual(toast, '已贴在今天 · 每天（从文字识别），到日子会自动提醒');
  c = await cardInfo(page, '.note[data-repeat="daily"]');
  assert.ok(/\bis-today\b/.test(c.cls) && c.repeat === '每天', c.cls + ' / ' + c.repeat);
  assert.strictEqual((await notesState(page)).find((n) => n.text === '每天喝八杯水').repeat, 'daily');
  ok('「每天喝八杯水」→ 识别为 每天，直接成为今日待办');

  // 6) no false positive: "12月底" is a one-off, not a monthly-last rule
  await page.fill('#noteInput', '12月底交材料');
  assert.strictEqual(activePill(await pillState(page)), 'none');
  assert.strictEqual(await text(page, '#detectText'), '今天 · 12/23');
  assert.ok(!/\bis-recurring\b/.test(await page.locator('#detectChip').getAttribute('class')), 'one-off text is not recurring');
  ok('「12月底交材料」不会被误判成每月最后一天（仍是一次性便签）');
  await page.fill('#noteInput', '');

  // 7) delete series + undo
  await page.locator('.note[data-repeat="weekly"] .tool-trash').click();
  toast = await waitToast(page, /已删除这个定期便签/);
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="weekly"]').length === 0, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.ok(!notes.some((n) => n.text === '每周三去健身房'), 'weekly template removed');
  await page.click('#toastAction');
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="weekly"]').length === 1, null, { timeout: 6000 });
  toast = await waitToast(page, /贴回来/);
  c = await cardInfo(page, '.note[data-repeat="weekly"]');
  assert.ok(/\bis-today\b/.test(c.cls) && c.repeat === '每周三', 'restored weekly card: ' + c.cls + ' / ' + c.repeat);
  ok('删除定期 + 撤销：卡片连同「每周三」定期和今天的状态一起恢复');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
}


// ───────────────────────── daily task: Done rolls to tomorrow, never re-enter ─────────────────────────

async function testDailyDoneRollsOver() {
  const dataDir = path.join(root, '.test-data', 'e2e-repeat', 'daily');
  const logPath = path.join(dataDir, 'tts.log');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  let { app, page, errors } = await launch(dataDir, '2026-12-23T10:00:00', logPath);
  console.log('▶ daily task: 今天做完了点 Done，明天不用重新输入');

  await page.fill('#noteInput', '每天早上9点泡发黑木耳');
  assert.strictEqual(await text(page, '#detectText'), '识别 每天 · 今天 · 12/23');
  assert.strictEqual(activePill(await pillState(page)), 'daily:detected');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="daily"]').length === 1, null, { timeout: 6000 });
  await waitToast(page, /已贴在今天/);
  let c = await cardInfo(page, '.note[data-repeat="daily"]');
  assert.ok(/\bis-today\b/.test(c.cls) && c.repeat === '每天', c.cls + ' / ' + c.repeat);
  ok('输入「每天早上9点泡发黑木耳」→ 自动识别为 每天，今天就是红字待办');

  // Tick Done today -> series stays, card rolls to tomorrow, toast says so clearly
  await page.locator('.note[data-repeat="daily"] .done-btn').click();
  let toast = await waitToast(page, /明天/);
  assert.ok(toast.startsWith('Done！今天这一次记下啦 · 明天 12/24 还会自动提醒'), toast);
  assert.ok(toast.includes('不再提醒'), toast);
  await page.waitForFunction(() => {
    const el = document.querySelector('.note[data-repeat="daily"]');
    return el && el.classList.contains('is-tomorrow') && el.querySelector('.date-badge').textContent.trim() === '明天 · 12/24';
  }, null, { timeout: 6000 });
  let notes = await notesState(page);
  let daily = notes.find((n) => n.text === '每天早上9点泡发黑木耳');
  assert.ok(daily && daily.repeat === 'daily', 'daily template kept');
  assert.deepStrictEqual(daily.doneOn, ['2026-12-23']);
  assert.ok(await page.locator('.note[data-repeat="daily"] .done-btn').count() === 1);
  ok('点 Done：卡片没有消失，只划掉今天（doneOn=12-23），提示「明天 12/24 还会自动提醒」，卡片排到「明天 · 12/24」');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // Next morning: it is today's red bold task again, no input needed
  ({ app, page, errors } = await launch(dataDir, '2026-12-24T10:00:00', logPath));
  console.log('▶ next morning 2026-12-24: 不用重新输入，自动变成今日待办');
  c = await cardInfo(page, '.note[data-repeat="daily"]');
  assert.ok(/\bis-today\b/.test(c.cls) && /\bis-recurring\b/.test(c.cls), 'next day card is today: ' + c.cls);
  assert.strictEqual(c.badge, '今天 · 12/24');
  assert.strictEqual(c.repeat, '每天');
  assert.strictEqual(c.color, 'rgb(255, 130, 121)');
  assert.strictEqual(c.weight, '700');
  ok('第二天打开：同一张「每天早上9点泡发黑木耳」自动变成今日红字粗体（今天 · 12/24），完全不用重新输入');

  // Done again -> rolls to 12/25
  await page.locator('.note[data-repeat="daily"] .done-btn').click();
  toast = await waitToast(page, /明天/);
  assert.ok(toast.startsWith('Done！今天这一次记下啦 · 明天 12/25 还会自动提醒'), toast);
  await page.waitForFunction(() => {
    const el = document.querySelector('.note[data-repeat="daily"]');
    return el && el.classList.contains('is-tomorrow') && el.querySelector('.date-badge').textContent.trim() === '明天 · 12/25';
  }, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.deepStrictEqual(notes.find((n) => n.text === '每天早上9点泡发黑木耳').doneOn, ['2026-12-23', '2026-12-24']);
  ok('第二天再点 Done：只划掉 12/24，卡片继续顺延到「明天 · 12/25」');

  // Clicking Done again on tomorrow's card must NOT tick off future days.
  await page.locator('.note[data-repeat="daily"] .done-btn').click();
  toast = await waitToast(page, /未来的定期任务/);
  assert.ok(toast.includes('不再提醒'), toast);
  notes = await notesState(page);
  assert.deepStrictEqual(notes.find((n) => n.text === '每天早上9点泡发黑木耳').doneOn, ['2026-12-23', '2026-12-24']);
  assert.ok(await page.locator('.note[data-repeat="daily"]').count() === 1, 'card still exists');
  ok('连点 Done 不会再往后划掉未来日期，并提示点「不再提醒」彻底删除');

  // Prominent labelled button deletes the whole series.
  const stopBtn = page.locator('.note[data-repeat="daily"] .repeat-delete-btn');
  assert.strictEqual(await stopBtn.textContent(), '不再提醒');
  await stopBtn.click();
  toast = await waitToast(page, /已删除这个定期便签/);
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="daily"]').length === 0, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.strictEqual(notes.some((n) => n.text === '每天早上9点泡发黑木耳'), false, 'template removed from store');
  ok('点「不再提醒」彻底删除整个每日定期，以后不再弹出');

  // Monthly recurring series can be deleted the same way (and never comes back).
  await page.fill('#noteInput', '每个月的最后一天交健康保险');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="monthly-last"]').length === 1, null, { timeout: 6000 });
  await page.locator('.note[data-repeat="monthly-last"] .repeat-delete-btn').click();
  await page.waitForFunction(() => document.querySelectorAll('.note[data-repeat="monthly-last"]').length === 0, null, { timeout: 6000 });
  notes = await notesState(page);
  assert.strictEqual(notes.some((n) => n.repeat === 'monthly-last'), false, 'monthly template removed');
  ok('每月最后一天等定期任务同样可以通过「不再提醒」彻底删除');

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
}

(async () => {
  console.log('▶ unit checks (dates + store)');
  unitChecks();
  await testMonthEndJourney();
  await testComposerVariants();
  await testDailyDoneRollsOver();
  console.log('\nALL ' + results.length + ' RECURRING CHECKS PASSED');
})().catch((err) => {
  console.error('\nFAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
