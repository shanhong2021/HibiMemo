'use strict';
/* End-to-end checks for the calendar mode switch: 日本日历 (jp) <-> 中国老黄历 (cn).
 * Clock pinned to 2026-12-23 (Wed) so festival / solar-term positions are stable. */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e-calendar');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

const NOW = '2026-12-23T10:00:00';

function baseEnv() {
  const e = Object.assign({}, process.env, {
    HIBI_USER_DATA: dataDir,
    HIBI_DISABLE_AUTOSTART: '1',
    HIBI_DISABLE_MORNING: '1',
    HIBI_DISABLE_WEATHER: '1',
    HIBI_TEST_NOW: NOW,
  });
  delete e.ELECTRON_RUN_AS_NODE;
  return e;
}

const results = [];
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await electron.launch({ args: [root], cwd: root, env: baseEnv(), timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('#calToggle', { timeout: 15000 });
  await sleep(250);
  return { app, page, errors };
}
async function ensureCalendarOpen(page) {
  const open = await page.evaluate(() => document.getElementById('calToggle').getAttribute('aria-expanded') === 'true');
  if (!open) {
    await page.click('#calToggle');
    await page.waitForSelector('.cal-cell', { timeout: 5000 });
    await sleep(150);
  }
}
const bar = (page) => page.evaluate(() => ({
  main: document.getElementById('calToggleMain').textContent,
  sub: document.getElementById('calToggleSub').textContent,
  hint: document.getElementById('calToggleHint').textContent,
  expanded: document.getElementById('calToggle').getAttribute('aria-expanded'),
  folded: document.getElementById('calendarCard').classList.contains('is-collapsed'),
  bodyHidden: document.getElementById('calBody').hidden,
}));
const state = (page) => page.evaluate(() => window.hibi.getState());
const mode = (page) => page.evaluate(() => document.getElementById('calendarCard').dataset.calMode);
const ym = (page) => page.evaluate(() => document.getElementById('calYM').textContent);

async function cellInfo(page, key) {
  return page.evaluate((k) => {
    const el = document.querySelector('.cal-cell[data-date="' + k + '"]');
    if (!el) return null;
    const sub = el.querySelector('.day-sub');
    return {
      cls: el.className,
      sub: sub ? sub.textContent : '',
      title: el.title,
    };
  }, key);
}

async function gotoMonth(page, label, dir) {
  for (let i = 0; i < 16; i++) {
    if ((await ym(page)) === label) return;
    await page.click(dir === 'prev' ? '#calPrev' : '#calNext');
    await sleep(40);
  }
  throw new Error('could not reach month ' + label + ' (at ' + (await ym(page)) + ')');
}

async function almanac(page) {
  return page.evaluate(() => ({
    visible: !document.getElementById('calAlmanac').hidden,
    lunar: document.getElementById('alLunar').textContent,
    gz: document.getElementById('alGz').textContent,
    yi: document.getElementById('alYi').textContent,
    ji: document.getElementById('alJi').textContent,
    yiTitle: document.getElementById('alYi').title,
    jiTitle: document.getElementById('alJi').title,
    date: document.getElementById('calFootDate').textContent,
    event: document.getElementById('calFootEvent').textContent,
    eventCls: document.getElementById('calFootEvent').className,
    era: document.getElementById('calEra').textContent,
  }));
}

(async () => {
  // ═══ 1. Fresh launch: calendar folded to a slim bar; click to open; Japanese calendar default ═══
  console.log('▶ fresh launch — folded calendar bar, click to open (日本日历)');
  let { app, page, errors } = await launch();
  let b = await bar(page);
  assert.strictEqual(b.folded, true, 'calendar should start folded');
  assert.strictEqual(b.bodyHidden, true);
  assert.strictEqual(b.expanded, 'false');
  assert.strictEqual(b.hint, '展开日历');
  assert.strictEqual(b.main, '12月23日 周三');
  assert.strictEqual(b.sub, '令和8年');
  assert.strictEqual((await state(page)).settings.calendarOpen, false);
  assert.strictEqual(await page.locator('#calGrid').isHidden(), true);
  // collapsed leaves the whole month grid out of the way so the notes get the space
  const collapsedCalH = await page.locator('#calendarCard').evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(collapsedCalH < 80, 'folded calendar bar should be slim, got ' + collapsedCalH);
  assert.strictEqual((await page.locator('#dockWeatherText').textContent()).trim(), '天气 --');
  assert.strictEqual((await page.locator('#dockHumidityText').textContent()).trim(), '湿度 --%');
  ok('默认收起日历：只剩一条小栏「12月23日 周三 · 令和8年 · 展开日历」，高度 ' + Math.round(collapsedCalH) + 'px，便签占主位（离线时底部天气 / 湿度显示 --）');
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-folded.png') });

  await page.click('#calToggle');
  await page.waitForSelector('.cal-cell', { timeout: 5000 });
  await sleep(200);
  b = await bar(page);
  assert.strictEqual(b.folded, false);
  assert.strictEqual(b.bodyHidden, false);
  assert.strictEqual(b.expanded, 'true');
  assert.strictEqual(b.hint, '收起日历');
  assert.strictEqual((await state(page)).settings.calendarOpen, true);
  const openCalH = await page.locator('#calendarCard').evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(openCalH > collapsedCalH + 200, 'opening should reveal the month grid: ' + collapsedCalH + ' -> ' + openCalH);
  ok('点一下小栏：展开完整月历（高度 ' + Math.round(collapsedCalH) + 'px → ' + Math.round(openCalH) + 'px）');

  assert.strictEqual(await mode(page), 'jp');
  assert.strictEqual(await page.evaluate(() => document.getElementById('calModeJp').classList.contains('is-active')), true);
  assert.strictEqual(await page.locator('#calAlmanac').isHidden(), true);
  assert.strictEqual((await almanac(page)).era, '令和8年');
  let c = await cellInfo(page, '2026-12-25');
  assert.ok(c.cls.includes('is-observance'), '12/25 should stay a Japanese seasonal observance: ' + c.cls);
  assert.strictEqual(c.sub, 'クリスマス');
  assert.strictEqual(await page.locator('.cal-cell.is-festival, .cal-cell.is-term').count(), 0);
  assert.strictEqual(await page.evaluate(() => document.getElementById('calWeekdays').textContent.replace(/\s+/g, '')), '日月火水木金土');
  assert.strictEqual((await state(page)).settings.calMode, 'jp');
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-jp.png') });
  ok('展开后默认日本日历：令和纪年、クリスマス行事、不显示老黄历面板');

  // ═══ 2. Click 中国老黄历 ═══
  console.log('▶ click #calModeCn — 中国老黄历');
  await page.click('#calModeCn');
  await page.waitForSelector('#calendarCard[data-cal-mode="cn"]');
  await sleep(120);
  let a = await almanac(page);
  assert.strictEqual(await mode(page), 'cn');
  assert.strictEqual(await page.evaluate(() => document.getElementById('calModeCn').getAttribute('aria-selected')), 'true');
  assert.strictEqual(await page.evaluate(() => document.getElementById('calModeJp').getAttribute('aria-selected')), 'false');
  assert.strictEqual(a.visible, true);
  assert.strictEqual(a.era, '丙午马年');
  assert.strictEqual(await page.evaluate(() => document.getElementById('calWeekdays').textContent.replace(/\s+/g, '')), '日一二三四五六');
  assert.strictEqual((await state(page)).settings.calMode, 'cn');
  ok('点「中国老黄历」：切到中国日历，星期栏变为 日一二三四五六，纪年变为农历干支「丙午马年」，模式写入设置');

  // December 2026: 冬至 / 平安夜 / 圣诞节 / 今日农历十五
  c = await cellInfo(page, '2026-12-22');
  assert.ok(c.cls.includes('is-term'), '冬至 should be a solar term cell: ' + c.cls);
  assert.strictEqual(c.sub, '冬至');
  c = await cellInfo(page, '2026-12-24');
  assert.ok(c.cls.includes('is-festival') && c.sub === '平安夜', '12/24 平安夜: ' + c.cls + ' / ' + c.sub);
  c = await cellInfo(page, '2026-12-25');
  assert.ok(c.cls.includes('is-festival') && c.sub === '圣诞节', '12/25 圣诞节: ' + c.cls + ' / ' + c.sub);
  c = await cellInfo(page, '2026-12-23');
  assert.ok(c.cls.includes('is-today') && c.sub === '十五', 'today lunar: ' + c.cls + ' / ' + c.sub);
  assert.ok(c.title.includes('农历冬月十五'), 'cell tooltip carries lunar date: ' + c.title);
  ok('2026 年 12 月：22 日冬至（节气色）、24 日平安夜、25 日圣诞节、23 日今日农历十五');

  assert.strictEqual(a.lunar, '农历冬月十五');
  assert.strictEqual(a.gz, '丙午年 庚子月 辛未日');
  assert.ok(a.yi.length > 0 && a.ji.length > 0, '宜忌 must be filled');
  assert.ok(a.yiTitle.startsWith('宜：') && a.jiTitle.startsWith('忌：'), '宜忌 full list in title');
  assert.strictEqual(a.date, '今日 12/23（周三）');
  assert.ok(/^下一个 平安夜 12\/24$/.test(a.event), 'next-event hint: ' + a.event);
  assert.ok(a.eventCls.includes('is-next'));
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-cn-dec.png') });
  ok('老黄历面板：农历冬月十五 + 干支 丙午年 庚子月 辛未日 + 宜/忌，脚注提示「下一个 平安夜 12/24」');

  // ═══ 3. February 2026: 小年 / 情人节 / 除夕 / 春节 ═══
  console.log('▶ navigate to 2026-02 — 小年 / 除夕 / 春节');
  await gotoMonth(page, '2026年 2月', 'prev');
  c = await cellInfo(page, '2026-02-11');
  assert.ok(c.sub === '小年' && c.cls.includes('is-festival'), '2/11 小年: ' + c.sub + ' / ' + c.cls);
  c = await cellInfo(page, '2026-02-14');
  assert.ok(c.sub === '情人节' && c.cls.includes('is-festival'), '2/14 情人节: ' + c.sub + ' / ' + c.cls);
  c = await cellInfo(page, '2026-02-16');
  assert.ok(c.sub === '除夕' && c.cls.includes('is-festival'), '2/16 除夕: ' + c.sub + ' / ' + c.cls);
  c = await cellInfo(page, '2026-02-17');
  assert.ok(c.sub === '春节' && c.cls.includes('is-festival'), '2/17 春节: ' + c.sub + ' / ' + c.cls);
  ok('2026 年 2 月：11 日小年、14 日情人节、16 日除夕、17 日春节 全部标出');

  // Select 春节 → filter notes by that day, almanac follows the selected date
  const before = await almanac(page);
  await page.click('.cal-cell[data-date="2026-02-17"]');
  await sleep(120);
  c = await cellInfo(page, '2026-02-17');
  assert.ok(c.cls.includes('is-selected'), 'selected cell highlighted');
  a = await almanac(page);
  assert.strictEqual(a.date, '已选 2/17（周二）');
  assert.ok(a.event.includes('春节'), 'footer lists 春节: ' + a.event);
  assert.ok(a.eventCls.includes('is-festival'));
  assert.strictEqual(a.lunar, '农历正月初一');
  assert.notStrictEqual(a.gz, before.gz, 'almanac should follow the selected day');
  assert.strictEqual(await page.locator('#filterChip').isVisible(), true);
  b = await bar(page);
  assert.strictEqual(b.main, '已选 2月17日 周二');
  assert.strictEqual(b.sub, '农历正月初一 · 春节');
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-cn-feb.png') });
  ok('点 2/17 春节：便签按该日筛选，老黄历变为「农历正月初一」，小栏也同步显示「已选 2月17日 周二 · 农历正月初一 · 春节」');

  // Click again → clear the filter
  await page.click('.cal-cell[data-date="2026-02-17"]');
  await sleep(100);
  c = await cellInfo(page, '2026-02-17');
  assert.ok(!c.cls.includes('is-selected'));
  assert.strictEqual(await page.locator('#filterChip').isHidden(), true);
  a = await almanac(page);
  assert.ok(/^下一个 /.test(a.event), 'without filter, footer suggests the next festival from today: ' + a.event);
  b = await bar(page);
  assert.strictEqual(b.main, '12月23日 周三');
  assert.strictEqual(b.sub, '农历冬月十五');
  ok('再次点击取消筛选，脚注回到「下一个节日」提示，小栏回到今天');

  // ═══ 4. September 2026: 中秋 + 教师节 + 秋分 ═══
  console.log('▶ navigate to 2026-09 — 中秋节 / 教师节 / 秋分');
  await gotoMonth(page, '2026年 9月', 'next');
  c = await cellInfo(page, '2026-09-25');
  assert.ok(c.sub === '中秋' && c.cls.includes('is-festival'), '9/25 中秋: ' + c.sub + ' / ' + c.cls);
  c = await cellInfo(page, '2026-09-10');
  assert.ok(c.sub === '教师节' && c.cls.includes('is-festival'), '9/10 教师节: ' + c.sub + ' / ' + c.cls);
  c = await cellInfo(page, '2026-09-23');
  assert.ok(c.sub === '秋分' && c.cls.includes('is-term'), '9/23 秋分: ' + c.sub + ' / ' + c.cls);
  await page.click('.cal-cell[data-date="2026-09-25"]');
  await sleep(120);
  a = await almanac(page);
  assert.strictEqual(a.lunar, '农历八月十五');
  assert.ok(a.event.includes('中秋节'), 'footer shows 中秋节: ' + a.event);
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-cn-sep.png') });
  ok('2026 年 9 月：25 日中秋、10 日教师节、23 日秋分；选中 9/25 显示农历八月十五・中秋节');
  await page.click('#calToday');
  await sleep(100);
  assert.strictEqual(await ym(page), '2026年 12月');
  assert.strictEqual(await mode(page), 'cn');
  ok('点「今日」：回到 2026 年 12 月并清除筛选，仍保持中国老黄历模式');

  // ═══ 5. Invalid calMode is sanitised by the store ═══
  console.log('▶ updateSettings with bogus calMode → store falls back to jp');
  const bogus = await page.evaluate(() => window.hibi.updateSettings({ calMode: 'weird' }));
  assert.strictEqual(bogus.calMode, 'jp', 'store should sanitise invalid calMode to jp');
  assert.strictEqual((await state(page)).settings.calMode, 'jp');
  const restored = await page.evaluate(() => window.hibi.updateSettings({ calMode: 'cn' }));
  assert.strictEqual(restored.calMode, 'cn');
  assert.strictEqual(await mode(page), 'cn');
  ok('存档层拒绝非法 calMode（回退 jp），重新写入 cn 后界面仍为中国老黄历');

  // Visual: night skin on the Chinese almanac (switch through the settings sheet)
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('.skin-option[data-skin="night"]');
  await sleep(200);
  await page.click('#btnSettingsClose');
  await sleep(350);
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.skin), 'night');
  assert.strictEqual(await mode(page), 'cn');
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-cn-night.png') });
  ok('夜墨皮肤下的中国老黄历截图已保存（设置里切到夜墨再切回奶油）');

  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('.skin-option[data-skin="cream"]');
  await sleep(200);
  await page.click('#btnSettingsClose');
  await sleep(300);
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.skin), 'cream');
  assert.strictEqual(await mode(page), 'cn');
  ok('切回奶油皮肤后仍保持中国老黄历模式');

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(350);

  // ═══ 6. Relaunch: cn persisted ═══
  console.log('▶ relaunch — calMode=cn persisted');
  ({ app, page, errors } = await launch());
  await ensureCalendarOpen(page);
  assert.strictEqual(await mode(page), 'cn');
  assert.strictEqual(await page.evaluate(() => document.getElementById('calModeCn').classList.contains('is-active')), true);
  a = await almanac(page);
  assert.strictEqual(a.visible, true);
  assert.strictEqual(a.era, '丙午马年');
  assert.strictEqual(a.lunar, '农历冬月十五');
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-cn-relaunch.png') });
  ok('重启后仍是中国老黄历模式（calMode=cn 已保存）');

  // Clicking a day while the stock tab is open jumps back to notes
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  await page.click('.cal-cell[data-date="2026-12-25"]');
  await sleep(120);
  assert.strictEqual(await page.evaluate(() => document.getElementById('tabNotes').classList.contains('is-active')), true);
  assert.strictEqual(await page.locator('#filterChip').isVisible(), true);
  await page.click('#calToday');
  await sleep(100);
  ok('存货页签下点日历日期：自动切回便签并按该日筛选');

  // Fold the calendar in Chinese mode: the slim bar keeps lunar info, notes get the room back.
  const openH = await page.locator('#calendarCard').evaluate((el) => el.getBoundingClientRect().height);
  await page.click('#calToggle');
  await sleep(250);
  b = await bar(page);
  assert.strictEqual(b.folded, true);
  assert.strictEqual(b.bodyHidden, true);
  assert.strictEqual(b.expanded, 'false');
  assert.strictEqual(b.hint, '展开日历');
  assert.strictEqual(b.main, '12月23日 周三');
  assert.strictEqual(b.sub, '农历冬月十五');
  assert.strictEqual(await page.locator('#calGrid').isHidden(), true);
  assert.strictEqual((await state(page)).settings.calendarOpen, false);
  const foldH = await page.locator('#calendarCard').evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(foldH < 80 && openH > foldH + 200, 'fold shrinks the card: ' + openH + ' -> ' + foldH);
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-folded-cn.png') });
  ok('中国老黄历下收起日历：小栏显示「12月23日 周三 · 农历冬月十五」，高度 ' + Math.round(openH) + 'px → ' + Math.round(foldH) + 'px');
  await page.click('#calToggle');
  await page.waitForSelector('.cal-cell', { timeout: 5000 });
  await sleep(150);
  assert.strictEqual((await state(page)).settings.calendarOpen, true);

  // ═══ 7. Back to 日本日历 ═══
  console.log('▶ click #calModeJp — back to 日本日历');
  const cnSnapshot = await almanac(page);
  await page.click('#calModeJp');
  await page.waitForSelector('#calendarCard[data-cal-mode="jp"]');
  await sleep(120);
  assert.strictEqual(await mode(page), 'jp');
  assert.strictEqual(await page.locator('#calAlmanac').isHidden(), true);
  a = await almanac(page);
  assert.strictEqual(a.era, '令和8年');
  c = await cellInfo(page, '2026-12-25');
  assert.ok(c.cls.includes('is-observance') && c.sub === 'クリスマス', 'jp observance restored: ' + c.cls + ' / ' + c.sub);
  assert.strictEqual(await page.locator('.cal-cell.is-festival, .cal-cell.is-term').count(), 0);
  assert.ok(/^次の祝日 /.test(a.event), 'jp footer shows next holiday again: ' + a.event);
  assert.strictEqual(await page.evaluate(() => document.getElementById('calWeekdays').textContent.replace(/\s+/g, '')), '日月火水木金土');
  assert.strictEqual((await state(page)).settings.calMode, 'jp');
  assert.notStrictEqual(cnSnapshot.era, a.era);
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-jp-back.png') });
  ok('点「日本日历」：切回令和纪年与祝日显示，老黄历面板隐藏，脚注恢复「次の祝日」');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(350);

  // ═══ 8. Relaunch: jp persisted and the calendar is still open (calendarOpen=true) ═══
  console.log('▶ relaunch — calMode=jp persisted, calendar still open');
  ({ app, page, errors } = await launch());
  assert.strictEqual(await mode(page), 'jp');
  assert.strictEqual((await bar(page)).folded, false);
  assert.strictEqual((await state(page)).settings.calendarOpen, true);
  assert.strictEqual(await page.locator('#calAlmanac').isHidden(), true);
  assert.strictEqual((await almanac(page)).era, '令和8年');
  ok('重启后回到日本日历并保持展开（calMode=jp、calendarOpen=true 已保存）');

  // Fold it, check the Japanese bar, then relaunch to confirm the folded state persists.
  await page.click('#calToggle');
  await sleep(250);
  b = await bar(page);
  assert.strictEqual(b.folded, true);
  assert.strictEqual(b.main, '12月23日 周三');
  assert.strictEqual(b.sub, '令和8年');
  assert.strictEqual((await state(page)).settings.calendarOpen, false);
  await page.screenshot({ path: path.join(shots, 'e2e-calendar-folded-jp.png') });
  ok('日本日历下收起：小栏显示「12月23日 周三 · 令和8年」，便签重新占满下方空间');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(350);

  // ═══ 9. Relaunch: starts folded; one click opens the calendar again ═══
  console.log('▶ relaunch — folded bar by default after collapse');
  ({ app, page, errors } = await launch());
  b = await bar(page);
  assert.strictEqual(b.folded, true);
  assert.strictEqual(b.bodyHidden, true);
  assert.strictEqual(b.expanded, 'false');
  assert.strictEqual(b.hint, '展开日历');
  assert.strictEqual(b.main, '12月23日 周三');
  assert.strictEqual(b.sub, '令和8年');
  assert.strictEqual(await page.locator('#calGrid').isHidden(), true);
  assert.strictEqual((await state(page)).settings.calendarOpen, false);
  assert.strictEqual((await state(page)).settings.calMode, 'jp');
  ok('重启后保持收起状态：打开应用先看到便签，日历只是顶部一条「12月23日 周三 · 令和8年 · 展开日历」');
  await page.click('#calToggle');
  await page.waitForSelector('.cal-cell', { timeout: 5000 });
  await sleep(150);
  b = await bar(page);
  assert.strictEqual(b.folded, false);
  assert.strictEqual(b.hint, '收起日历');
  c = await cellInfo(page, '2026-12-25');
  assert.ok(c.cls.includes('is-observance') && c.sub === 'クリスマス');
  ok('点一下又展开日本日历月视图');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  console.log('\nALL ' + results.length + ' CALENDAR CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ CALENDAR E2E FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
