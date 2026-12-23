'use strict';
/* End-to-end checks for the morning briefing:
 * date + weekday → today's to-dos (+ yesterday's leftovers) → fridge stock running low → local weather.
 * TTS is in dry mode; HIBI_TEST_NOW pins the clock used for the 04:00–11:59 window;
 * HIBI_WEATHER_FIXTURE feeds deterministic weather so the test never touches the network. */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e-brief');
const logPath = path.join(dataDir, 'tts.log');
const fixturePath = path.join(dataDir, 'weather.json');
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

const CLOUDY = {
  place: '大阪市', region: '大阪府', country: '日本',
  temp: 9, feelsLike: 6, desc: '多云', code: 2, low: 5, high: 12, rainProb: 20, humidity: 63,
};
const RAINY = {
  place: '大阪市', region: '大阪府', country: '日本',
  temp: 8, feelsLike: 6, desc: '小雨', code: 61, low: 6, high: 11, rainProb: 80, humidity: 74,
};
const LINE_CLOUDY = '大阪市今天多云，气温 5 到 12 度，现在 9 度，降水概率 20%。';
const LINE_RAINY = '大阪市今天小雨，气温 6 到 11 度，现在 8 度，降水概率 80%。出门记得带伞。';
function writeFixture(obj) {
  fs.writeFileSync(fixturePath, JSON.stringify(obj));
}

const pad2 = (n) => String(n).padStart(2, '0');
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
function dateAt(offsetDays) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return d;
}
function keyAt(offsetDays) {
  const d = dateAt(offsetDays);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function isoAt(offsetDays, hh, mm) {
  return keyAt(offsetDays) + 'T' + pad2(hh) + ':' + pad2(mm) + ':00';
}
function greetingAt(offsetDays) {
  const d = dateAt(offsetDays);
  return '今天是' + (d.getMonth() + 1) + '月' + d.getDate() + '日，星期' + WEEK_CN[d.getDay()] + '。早上好！';
}
function baseEnv(nowIso, extra) {
  const e = Object.assign({}, process.env, {
    HIBI_USER_DATA: dataDir,
    HIBI_DISABLE_AUTOSTART: '1',
    HIBI_TTS_DRY: '1',
    HIBI_TTS_LOG: logPath,
    HIBI_TEST_NOW: nowIso,
    HIBI_WEATHER_FIXTURE: fixturePath,
  }, extra || {});
  delete e.ELECTRON_RUN_AS_NODE;
  delete e.HIBI_DISABLE_MORNING;
  delete e.HIBI_DISABLE_WEATHER;
  return e;
}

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
async function waitLogCount(n, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (readLog().length >= n) return readLog();
    await sleep(50);
  }
  throw new Error('TIMEOUT waiting for tts log count ' + n + ' (have ' + readLog().length + ')');
}
async function launch(nowIso, extraEnv) {
  const app = await electron.launch({ args: [root], cwd: root, env: baseEnv(nowIso, extraEnv), timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('.note', { timeout: 15000 });
  return { app, page, errors };
}
const state = (page) => page.evaluate(() => window.hibi.getState());

(async () => {
  // ═══ Day 0, 08:15 — first launch of the day => briefing ═══
  console.log('▶ day0 08:15 first launch (fresh data) — cloudy');
  writeFixture(CLOUDY);
  let { app, page, errors } = await launch(isoAt(0, 8, 15));
  let log = await waitLogCount(4, 8000);
  await sleep(250);
  log = readLog();
  assert.strictEqual(log.length, 4, 'expected exactly 4 briefing utterances, got ' + log.length);
  const first0 = greetingAt(0) + '今天要办 1 件事：今天 18:00 前，把冰箱里的布丁吃掉。昨天还有 1 件没做完：给窗台的小薄荷浇水。';
  assert.deepStrictEqual(log.map((l) => l.text), [
    first0,
    '冰箱里有 1 样东西快没了或者已经没了。',
    '纳豆还剩1个了哦',
    LINE_CLOUDY,
  ]);
  assert.deepStrictEqual(log.map((l) => l.lang), ['zh', 'zh', 'zh', 'zh']);
  ok('早上第一次打开自动播报：先报「今天是几月几日星期几」，再说今天要办的事、昨天没做完的、快没的存货，最后是当地天气', '4 段语音');
  assert.ok(log[0].text.startsWith('今天是' + (dateAt(0).getMonth() + 1) + '月' + dateAt(0).getDate() + '日，星期'), 'date must come first: ' + log[0].text);

  let st = await state(page);
  assert.strictEqual(st.lastBriefDate, keyAt(0));
  assert.strictEqual(st.settings.morningBrief, true);
  assert.strictEqual(st.settings.weatherBrief, true);
  ok('已记录今天已播报', 'lastBriefDate=' + keyAt(0));

  // After the briefing, the last toast should be showing the final weather line.
  await sleep(150);
  assert.strictEqual(await page.evaluate(() => document.getElementById('toastMsg').textContent), LINE_CLOUDY);
  await page.screenshot({ path: path.join(shots, 'e2e-brief-morning.png') });
  ok('播报时同步显示文字气泡（最后一条为天气）');

  // Bottom dock shows the same weather plus humidity
  await page.waitForFunction(() => /多云/.test(document.getElementById('dockWeatherText').textContent), null, { timeout: 5000 });
  assert.strictEqual((await page.locator('#dockWeatherText').textContent()).trim(), '大阪 多云 9°');
  assert.strictEqual((await page.locator('#dockHumidityText').textContent()).trim(), '湿度 63%');
  assert.strictEqual((await page.locator('#dockDateText').textContent()).trim(), '12月' + dateAt(0).getDate() + '日 周' + WEEK_CN[dateAt(0).getDay()]);
  const dockTip = await page.locator('#dockWeather').getAttribute('title');
  assert.ok(dockTip.includes('大阪市') && dockTip.includes('相对湿度 63%'), 'weather tooltip: ' + dockTip);
  ok('最下方信息栏同步显示当地天气与湿度', '大阪 多云 9° · 湿度 63%');

  // Prepare more data for the next day's briefing (no TTS should fire for these edits).
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  await page.fill('#stockInput', 'ヨーグルト');
  await page.click('#stockAddBtn');
  await page.waitForFunction(() => document.querySelectorAll('.stock-item').length === 4);
  await page.click('#tabNotes');
  await page.fill('#noteInput', '下午去邮局寄信');
  await page.click('#btnAdd');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 4);
  await sleep(200);
  assert.strictEqual(readLog().length, 4, 'adding stock / notes must not speak');
  ok('播报之后新增「ヨーグルト」和今天的待办「下午去邮局寄信」，不触发语音');

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ═══ Day 0, 08:45 — second launch same morning => no repeat ═══
  console.log('▶ day0 08:45 relaunch (already briefed)');
  ({ app, page, errors } = await launch(isoAt(0, 8, 45)));
  await sleep(2400);
  assert.strictEqual(readLog().length, 4, 'must not brief twice on the same day');
  assert.strictEqual(await page.locator('#toast').isVisible(), false);
  st = await state(page);
  assert.strictEqual(st.lastBriefDate, keyAt(0));
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  ok('同一天早上再次打开：不重复播报，只弹出提示');
  await app.close();
  await sleep(300);

  // ═══ Manual trigger via top-bar speaker button ═══
  console.log('▶ day0 08:50 manual briefing');
  ({ app, page, errors } = await launch(isoAt(0, 8, 50)));
  await sleep(600);
  await page.click('#btnBrief');
  log = await waitLogCount(4 + 5, 6000);
  await sleep(250);
  log = readLog();
  assert.strictEqual(log.length, 9);
  assert.deepStrictEqual(log.slice(4).map((l) => l.text), [
    greetingAt(0) + '今天要办 2 件事：下午去邮局寄信；今天 18:00 前，把冰箱里的布丁吃掉。昨天还有 1 件没做完：给窗台的小薄荷浇水。',
    '冰箱里有 2 样东西快没了或者已经没了。',
    '纳豆还剩1个了哦',
    'ヨーグルト、残り1個だよ',
    LINE_CLOUDY,
  ]);
  assert.deepStrictEqual(log.slice(4).map((l) => l.lang), ['zh', 'zh', 'zh', 'ja', 'zh']);
  await sleep(150);
  assert.strictEqual(await page.evaluate(() => document.getElementById('toastMsg').textContent), LINE_CLOUDY);
  ok('点右上角喇叭手动播报：今日 2 件事（新的在前），存货含日语假名项自动用日语读，天气收尾');

  // Settings: button "现在播报一遍" + closing the sheet
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('#btnBriefNow');
  log = await waitLogCount(9 + 5, 6000);
  assert.ok(await page.locator('#settingsPanel').isHidden());
  ok('设置里「现在播报一遍」：关闭设置面板并立即播报');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ═══ Day 1, 15:00 — first launch of the day but afternoon => no auto brief ═══
  console.log('▶ day1 15:00 launch (afternoon, no auto brief)');
  ({ app, page, errors } = await launch(isoAt(1, 15, 0)));
  await sleep(2600);
  assert.strictEqual(readLog().length, 14, 'afternoon launch must not auto-brief');
  st = await state(page);
  assert.strictEqual(st.lastBriefDate, keyAt(0), 'afternoon launch must not mark today as briefed');
  ok('下午第一次打开：不自动播报，也不会占掉今天的早安标记');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ═══ Day 1, 07:30 (next morning) => briefing again with day-1 data, rainy weather ═══
  console.log('▶ day1 07:30 next-morning launch — rainy');
  writeFixture(RAINY);
  ({ app, page, errors } = await launch(isoAt(1, 7, 30)));
  log = await waitLogCount(14 + 5, 8000);
  await sleep(250);
  log = readLog();
  assert.strictEqual(log.length, 19);
  // On day 1 the seeded "tomorrow" note has become today's only to-do, and both notes
  // written on day 0 are now yesterday's unfinished items.
  assert.deepStrictEqual(log.slice(14).map((l) => l.text), [
    greetingAt(1) + '今天要办 1 件事：明天出门前，把明信片寄掉。昨天还有 2 件没做完：下午去邮局寄信；今天 18:00 前，把冰箱里的布丁吃掉。',
    '冰箱里有 2 样东西快没了或者已经没了。',
    '纳豆还剩1个了哦',
    'ヨーグルト、残り1個だよ',
    LINE_RAINY,
  ]);
  assert.deepStrictEqual(log.slice(14).map((l) => l.lang), ['zh', 'zh', 'zh', 'ja', 'zh']);
  st = await state(page);
  assert.strictEqual(st.lastBriefDate, keyAt(1));
  ok('第二天早上第一次打开：自动播报新一天的待办与存货；下雨天天气句末提醒「出门记得带伞」');
  await page.waitForFunction(() => /小雨/.test(document.getElementById('dockWeatherText').textContent), null, { timeout: 5000 });
  assert.strictEqual((await page.locator('#dockWeatherText').textContent()).trim(), '大阪 小雨 8°');
  assert.strictEqual((await page.locator('#dockHumidityText').textContent()).trim(), '湿度 74%');
  ok('信息栏天气随当天数据刷新为雨天与对应湿度', '大阪 小雨 8° · 湿度 74%');
  await sleep(150);
  assert.strictEqual(await page.evaluate(() => document.getElementById('toastMsg').textContent), LINE_RAINY);
  await page.screenshot({ path: path.join(shots, 'e2e-brief-day1.png') });

  // Switch the morning briefing off in settings.
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.locator('label.switch-row', { has: page.locator('#toggleMorningBrief') }).click();
  await page.waitForFunction(() => {
    const t = document.getElementById('toast');
    return !t.hidden && /已关闭早安播报/.test(document.getElementById('toastMsg').textContent);
  });
  assert.strictEqual(await page.locator('#toggleMorningBrief').isChecked(), false);
  assert.strictEqual((await state(page)).settings.morningBrief, false);
  await page.screenshot({ path: path.join(shots, 'e2e-brief-settings.png') });
  ok('设置里关闭「早安播报」：开关取消并提示，设置写入存档');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ═══ Day 2, 08:00 with morningBrief switched off => silent ═══
  console.log('▶ day2 08:00 launch with morningBrief already off');
  ({ app, page, errors } = await launch(isoAt(2, 8, 0)));
  await sleep(2600);
  assert.strictEqual(readLog().length, 19, 'morning brief must stay silent when switched off');
  assert.strictEqual((await state(page)).lastBriefDate, keyAt(1));
  ok('关闭早安播报后：第二天早上打开保持安静，也不会误记播报日期');

  // Switch it back on.
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.locator('label.switch-row', { has: page.locator('#toggleMorningBrief') }).click();
  await page.waitForFunction(() => {
    const t = document.getElementById('toast');
    return !t.hidden && /已开启早安播报/.test(document.getElementById('toastMsg').textContent);
  });
  assert.strictEqual(await page.locator('#toggleMorningBrief').isChecked(), true);
  assert.strictEqual((await state(page)).settings.morningBrief, true);
  await page.click('#btnSettingsClose');
  ok('重新打开「早安播报」开关：保存成功');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ═══ Day 3, 08:00 — re-enabled, no to-dos left => says so, lists stock, then weather ═══
  console.log('▶ day3 08:00 launch after re-enabling — cloudy');
  writeFixture(CLOUDY);
  ({ app, page, errors } = await launch(isoAt(3, 8, 0)));
  log = await waitLogCount(19 + 5, 8000);
  await sleep(250);
  log = readLog();
  assert.strictEqual(log.length, 24);
  assert.deepStrictEqual(log.slice(19).map((l) => l.text), [
    greetingAt(3) + '今天还没有记下要办的事。',
    '冰箱里有 2 样东西快没了或者已经没了。',
    '纳豆还剩1个了哦',
    'ヨーグルト、残り1個だよ',
    LINE_CLOUDY,
  ]);
  assert.strictEqual((await state(page)).lastBriefDate, keyAt(3));
  ok('重新开启后：第三天早上自动播报「今天还没有记下要办的事」+ 快没的存货 + 天气');

  // Turn weather off in settings.
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.locator('label.switch-row', { has: page.locator('#toggleWeatherBrief') }).click();
  await page.waitForFunction(() => {
    const t = document.getElementById('toast');
    return !t.hidden && /已关闭天气播报/.test(document.getElementById('toastMsg').textContent);
  });
  assert.strictEqual(await page.locator('#toggleWeatherBrief').isChecked(), false);
  assert.strictEqual((await state(page)).settings.weatherBrief, false);
  await page.click('#btnSettingsClose');
  await sleep(150);
  ok('设置里关闭「播报当地天气」：开关取消并提示，设置写入存档');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ═══ Day 4, 07:00 — weather switched off => briefing ends after the stock lines ═══
  console.log('▶ day4 07:00 launch with weatherBrief off');
  ({ app, page, errors } = await launch(isoAt(4, 7, 0)));
  log = await waitLogCount(24 + 4, 8000);
  await sleep(250);
  log = readLog();
  assert.strictEqual(log.length, 28);
  assert.deepStrictEqual(log.slice(24).map((l) => l.text), [
    greetingAt(4) + '今天还没有记下要办的事。',
    '冰箱里有 2 样东西快没了或者已经没了。',
    '纳豆还剩1个了哦',
    'ヨーグルト、残り1個だよ',
  ]);
  assert.strictEqual((await state(page)).lastBriefDate, keyAt(4));
  await page.waitForFunction(() => /多云/.test(document.getElementById('dockWeatherText').textContent), null, { timeout: 5000 });
  assert.strictEqual((await page.locator('#dockWeatherText').textContent()).trim(), '大阪 多云 9°');
  assert.strictEqual((await page.locator('#dockHumidityText').textContent()).trim(), '湿度 63%');
  await page.screenshot({ path: path.join(shots, 'e2e-brief-no-weather.png') });
  ok('关闭天气播报后第四天早上：语音只播日期、待办、存货，但最下方信息栏仍显示天气与湿度');

  // Turn weather back on via settings.
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.locator('label.switch-row', { has: page.locator('#toggleWeatherBrief') }).click();
  await page.waitForFunction(() => {
    const t = document.getElementById('toast');
    return !t.hidden && /已开启天气播报/.test(document.getElementById('toastMsg').textContent);
  });
  assert.strictEqual(await page.locator('#toggleWeatherBrief').isChecked(), true);
  assert.strictEqual((await state(page)).settings.weatherBrief, true);
  await page.click('#btnSettingsClose');
  ok('重新打开「播报当地天气」开关：保存成功');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(300);

  // ═══ Day 5, 07:00 — weather fetch fails (missing fixture) => skipped gracefully ═══
  console.log('▶ day5 07:00 launch with weather fetch failing');
  ({ app, page, errors } = await launch(isoAt(5, 7, 0), { HIBI_WEATHER_FIXTURE: path.join(dataDir, 'missing-weather.json') }));
  log = await waitLogCount(28 + 4, 8000);
  await sleep(250);
  log = readLog();
  assert.strictEqual(log.length, 32, 'failed weather must not add or drop other utterances');
  assert.deepStrictEqual(log.slice(28).map((l) => l.text), [
    greetingAt(5) + '今天还没有记下要办的事。',
    '冰箱里有 2 样东西快没了或者已经没了。',
    '纳豆还剩1个了哦',
    'ヨーグルト、残り1個だよ',
  ]);
  assert.strictEqual((await state(page)).lastBriefDate, keyAt(5));
  await sleep(200);
  await page.screenshot({ path: path.join(shots, 'e2e-brief-weather-fail.png') });
  ok('天气获取失败（断网 / 接口异常）时：自动跳过天气，日期・待办・存货照常播报');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  console.log('\nALL ' + results.length + ' BRIEF CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ BRIEF E2E FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
