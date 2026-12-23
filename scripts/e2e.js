'use strict';
/* End-to-end functional checks for HibiMemo (Playwright + Electron). */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

const env = Object.assign({}, process.env, { HIBI_USER_DATA: dataDir, HIBI_DISABLE_AUTOSTART: '1', HIBI_DISABLE_MORNING: '1', HIBI_DISABLE_WEATHER: '1', HIBI_TEST_NOW: '2026-12-23T10:00:00' });
delete env.ELECTRON_RUN_AS_NODE;

const results = [];
function ok(name, extra) {
  results.push({ name, extra });
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
async function launch() {
  const app = await electron.launch({ args: [root], cwd: root, env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('.note', { timeout: 15000 });
  await page.waitForTimeout(500);
  return { app, page, errors };
}
async function ensureCalendarOpen(page) {
  const open = await page.evaluate(() => document.getElementById('calToggle').getAttribute('aria-expanded') === 'true');
  if (!open) {
    await page.click('#calToggle');
    await page.waitForSelector('.cal-cell', { timeout: 5000 });
    await page.waitForTimeout(150);
  }
}
async function setTall(app, tall) {
  await app.evaluate(({ BrowserWindow }, isTall) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (isTall) w.setBounds({ x: 20, y: 8, width: 392, height: 822 });
    else w.setBounds({ x: 300, y: 8, width: 392, height: 700 });
  }, tall);
  await new Promise((r) => setTimeout(r, 350));
}
function colorOf(page, selector) {
  return page.locator(selector).first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, weight: cs.fontWeight };
  });
}
async function waitCount(page, n) {
  await page.waitForFunction((want) => document.querySelectorAll('.note').length === want, n, { timeout: 8000 });
}

(async () => {
  let { app, page, errors } = await launch();
  console.log('▶ first launch');

  // ---------- seeded state & colours ----------
  assert.strictEqual(await page.locator('.note').count(), 3);
  ok('首次启动生成 3 张示例便签');
  // ---------- default look: dark glass + more see-through ----------
  const look = await page.evaluate(() => ({
    skin: document.documentElement.dataset.skin,
    alpha: getComputedStyle(document.documentElement).getPropertyValue('--skin-a').trim(),
    vis: getComputedStyle(document.documentElement).getPropertyValue('--vis').trim(),
  }));
  assert.strictEqual(look.skin, 'night');
  assert.strictEqual(look.alpha, '0.580');
  assert.strictEqual(look.vis, '0.672');
  ok('默认外观：夜墨深色玻璃 + 更通透（透明度 42% → 底 alpha 0.580 / 整体可见度 0.672）');
  const todayNote = '.note.is-today';
  const yestNote = '.note.is-yesterday';
  const tomNote = '.note.is-tomorrow';
  assert.strictEqual(await page.locator(todayNote).count(), 1);
  assert.strictEqual(await page.locator(yestNote).count(), 1);
  assert.strictEqual(await page.locator(tomNote).count(), 1);
  let c = await colorOf(page, todayNote + ' .note-text');
  assert.strictEqual(c.color, 'rgb(255, 130, 121)');
  assert.strictEqual(c.weight, '700');
  ok('今日任务：红色粗体', JSON.stringify(c));
  c = await colorOf(page, yestNote + ' .note-text');
  assert.strictEqual(c.color, 'rgb(255, 178, 91)');
  assert.strictEqual(c.weight, '600');
  assert.strictEqual((await page.locator(yestNote + ' .remind-tag').textContent()).trim(), '别忘了');
  ok('前一天任务：橙色提醒 + 别忘了标签', JSON.stringify(c));
  c = await colorOf(page, tomNote + ' .note-text');
  assert.strictEqual(c.color, 'rgb(244, 238, 228)');
  assert.strictEqual(c.weight, '500');
  ok('其他日期任务：普通墨色');

  // ---------- bottom status dock: date · clock (big) · weather · humidity ----------
  const dock = await page.evaluate(() => {
    const q = (id) => document.getElementById(id);
    const fs = (id) => parseFloat(getComputedStyle(q(id)).fontSize);
    const r = q('statusDock').getBoundingClientRect();
    const notesBottom = q('notesList').getBoundingClientRect().bottom;
    return {
      rTop: r.top, rBottom: r.bottom, notesBottom, vh: innerHeight,
      date: q('dockDateText').textContent, clock: q('dockClock').textContent,
      weather: q('dockWeatherText').textContent, humidity: q('dockHumidityText').textContent,
      clockFs: fs('dockClock'), dateFs: fs('dockDateText'), weatherFs: fs('dockWeatherText'), humFs: fs('dockHumidityText'),
    };
  });
  const nowD = new Date(env.HIBI_TEST_NOW);
  const dockWeek = ['日', '一', '二', '三', '四', '五', '六'];
  assert.strictEqual(dock.date, (nowD.getMonth() + 1) + '月' + nowD.getDate() + '日 周' + dockWeek[nowD.getDay()]);
  assert.ok(/^\d{2}:\d{2}$/.test(dock.clock), 'clock HH:MM: ' + dock.clock);
  assert.strictEqual(dock.weather, '天气 --');
  assert.strictEqual(dock.humidity, '湿度 --%');
  assert.ok(dock.rBottom > dock.vh - 30, 'dock sits at the very bottom: ' + dock.rBottom + ' / ' + dock.vh);
  assert.ok(dock.rTop >= dock.notesBottom - 1, 'dock is below the notes list: ' + dock.rTop + ' vs ' + dock.notesBottom);
  assert.ok(dock.clockFs >= dock.dateFs * 1.8 && dock.clockFs >= dock.weatherFs * 1.8 && dock.clockFs >= dock.humFs * 1.8,
    'clock should be much bigger than the other dock items: ' + JSON.stringify(dock));
  ok('最下方信息栏：日历 + 大字时钟 + 天气 + 湿度，位于便签列表下方', dock.date + ' · ' + dock.clock + ' · ' + dock.weather + ' · ' + dock.humidity + ' · 时钟 ' + dock.clockFs + 'px / 其余 ' + dock.dateFs + 'px');

  // ---------- calendar: folded bar by default, click to open, then Japanese holidays ----------
  assert.strictEqual(await page.locator('#calBody').isHidden(), true, 'calendar starts folded');
  assert.strictEqual(await page.locator('#calToggle').getAttribute('aria-expanded'), 'false');
  const toggleMain = (await page.locator('#calToggleMain').textContent()).trim();
  const toggleSub = (await page.locator('#calToggleSub').textContent()).trim();
  assert.ok(/^12月23日 周/.test(toggleMain), 'folded bar shows today: ' + toggleMain);
  assert.ok(/^令和8年/.test(toggleSub), 'folded bar shows era / holiday: ' + toggleSub);
  ok('日历默认收起成一条小栏（显示今天日期 + 年号 / 节日），便签占主位', toggleMain + ' · ' + toggleSub);
  await page.click('#calToggle');
  await page.waitForSelector('.cal-cell', { timeout: 5000 });
  await page.waitForTimeout(200);
  assert.strictEqual(await page.locator('#calBody').isVisible(), true);
  assert.strictEqual(await page.locator('#calToggle').getAttribute('aria-expanded'), 'true');
  assert.strictEqual((await page.locator('#calToggleHint').textContent()).trim(), '收起日历');
  ok('点一下小栏：展开完整月历');
  assert.strictEqual((await page.locator('#calYM').textContent()).trim(), '2026年 12月');
  assert.strictEqual((await page.locator('#calEra').textContent()).trim(), '令和8年');
  ok('日本年号显示', '2026年 12月 / 令和8年');
  assert.strictEqual((await page.locator('.cal-cell[data-date="2026-12-22"] .day-sub').textContent()).trim(), '冬至');
  assert.strictEqual((await page.locator('.cal-cell[data-date="2026-12-24"] .day-sub').textContent()).trim(), 'クリスマスイブ');
  assert.strictEqual((await page.locator('.cal-cell[data-date="2026-12-25"] .day-sub').textContent()).trim(), 'クリスマス');
  assert.strictEqual((await page.locator('.cal-cell[data-date="2026-12-31"] .day-sub').textContent()).trim(), '大晦日');
  assert.ok((await page.locator('.cal-cell[data-date="2026-12-23"]').getAttribute('class')).includes('is-today'));
  ok('12 月行事与今日高亮', '冬至 / クリスマスイブ / クリスマス / 大晦日');
  assert.ok((await page.locator('#calFootDate').textContent()).includes('今日 12/23（水）'));
  assert.ok((await page.locator('#calFootEvent').textContent()).includes('次の祝日 1/1 元日'));
  ok('日历脚注显示下一个祝日', (await page.locator('#calFootEvent').textContent()).trim());

  // navigate back to February 2026
  for (let i = 0; i < 10; i++) await page.click('#calPrev');
  assert.strictEqual((await page.locator('#calYM').textContent()).trim(), '2026年 2月');
  assert.strictEqual((await page.locator('.cal-cell[data-date="2026-02-11"] .day-sub').textContent()).trim(), '建国記念の日');
  assert.strictEqual((await page.locator('.cal-cell[data-date="2026-02-23"] .day-sub').textContent()).trim(), '天皇誕生日');
  assert.ok((await page.locator('.cal-cell[data-date="2026-02-11"]').getAttribute('class')).includes('is-holiday'));
  assert.strictEqual((await page.locator('.cal-cell[data-date="2026-02-03"] .day-sub').textContent()).trim(), '節分');
  assert.ok((await page.locator('.cal-cell[data-date="2026-02-03"]').getAttribute('class')).includes('is-observance'));
  assert.ok((await page.locator('.cal-cell[data-date="2026-02-23"]').getAttribute('class')).includes('is-sunday') === false);
  ok('2 月祝日与节分', '建国記念の日 / 天皇誕生日 / 節分（行事）');

  // May 2026: Golden Week, substitute holiday, Mother's Day
  for (let i = 0; i < 3; i++) await page.click('#calNext');
  assert.strictEqual((await page.locator('#calYM').textContent()).trim(), '2026年 5月');
  for (const [d, name] of [['2026-05-03', '憲法記念日'], ['2026-05-04', 'みどりの日'], ['2026-05-05', 'こどもの日'], ['2026-05-06', '振替休日'], ['2026-05-10', '母の日']]) {
    assert.strictEqual((await page.locator('.cal-cell[data-date="' + d + '"] .day-sub').textContent()).trim(), name);
  }
  ok('5 月黄金周、振替休日与母亲节');
  await page.click('#calToday');
  assert.strictEqual((await page.locator('#calYM').textContent()).trim(), '2026年 12月');

  // ---------- composer date detection ----------
  await page.fill('#noteInput', '明天 上午十点 开会');
  assert.strictEqual((await page.locator('#detectText').textContent()).trim(), '识别 明天 · 12/24');
  assert.ok((await page.locator('#detectChip').getAttribute('class')).includes('is-tomorrow'));
  ok('输入文字自动识别「明天」', '识别 明天 · 12/24');
  await page.click('#btnAdd');
  await waitCount(page, 4);
  const tomorrowNote = page.locator('.note.is-tomorrow', { hasText: '明天 上午十点 开会' }).first();
  assert.strictEqual(await tomorrowNote.count(), 1);
  await page.locator('.note', { hasText: '明天 上午十点 开会' }).first().locator('.note-text').evaluate((el) => { el.dataset.e2eTomorrow = '1'; });
  c = await colorOf(page, '[data-e2e-tomorrow="1"]');
  assert.strictEqual(c.color, 'rgb(244, 238, 228)');
  ok('明日任务使用普通字色', '（文字识别日期生效）');
  assert.strictEqual(await page.locator('#noteInput').inputValue(), '');
  assert.strictEqual((await page.locator('#detectText').textContent()).trim(), '今天 · 12/23');
  ok('添加后输入框复位为自动 / 今日');

  // manual date pill: yesterday
  await page.click('.date-pill[data-date-offset="-1"]');
  await page.fill('#noteInput', '整理发票');
  assert.strictEqual((await page.locator('#detectText').textContent()).trim(), '记在 昨天 · 12/22');
  await page.click('#btnAdd');
  await waitCount(page, 5);
  const yesterdayNew = page.locator('.note.is-yesterday', { hasText: '整理发票' }).first();
  assert.strictEqual(await yesterdayNew.count(), 1);
  assert.ok((await yesterdayNew.locator('.date-badge').textContent()).includes('昨天 · 12/22'));
  ok('手动选择「昨日」添加 → 橙色提醒卡', (await page.locator('#detectText').textContent()).trim());
  assert.ok(await page.locator('#pillAuto').evaluate((el) => el.classList.contains('is-active')));

  // today detected from text
  await page.fill('#noteInput', '今天 17:00 交房租');
  assert.strictEqual((await page.locator('#detectText').textContent()).trim(), '识别 今天 · 12/23');
  await page.click('#btnAdd');
  await waitCount(page, 6);
  ok('输入文字自动识别「今天」并贴入');

  // date picker custom date
  await page.locator('#datePickInput').fill('2026-12-31');
  await page.locator('#datePickInput').dispatchEvent('change');
  assert.strictEqual((await page.locator('#detectText').textContent()).trim(), '记在 12/31 · 木');
  assert.ok(await page.locator('#datePickWrap').evaluate((el) => el.classList.contains('is-active')));
  ok('日期选择器可选任意日期');
  await page.click('#pillAuto');
  assert.strictEqual((await page.locator('#detectText').textContent()).trim(), '今天 · 12/23');

  // empty add
  await page.click('#btnAdd');
  await page.waitForTimeout(150);
  assert.ok((await page.locator('#toastMsg').textContent()).includes('先写点内容'));
  assert.strictEqual(await page.locator('.note').count(), 6);
  ok('空内容不会添加，并给出提示');

  // ---------- calendar filter ----------
  await page.click('.cal-cell[data-date="2026-12-10"]');
  assert.ok((await page.locator('#filterChip').textContent()).includes('12/10（木）的便签'));
  assert.ok(await page.locator('#emptyState').isVisible());
  assert.ok((await page.locator('#emptyTitle').textContent()).includes('这一天还没有便签'));
  ok('点击没有便签的日期显示空状态');
  await page.click('#filterChip');
  await waitCount(page, 6);
  await page.click('.cal-cell[data-date="2026-12-24"]');
  const badges = await page.locator('.note .date-badge').allTextContents();
  assert.ok(badges.length === 2 && badges.every((b) => b.includes('明天 · 12/24')));
  assert.ok((await page.locator('#notesCount').textContent()).includes('2 / 6'));
  ok('点击 12/24 筛选当天便签', badges.join(' | '));
  await page.click('#filterChip');
  await waitCount(page, 6);

  // ---------- inline edit ----------
  const invoiceNote = page.locator('.note', { hasText: '整理发票' }).first();
  await invoiceNote.locator('.note-text').dblclick();
  await page.waitForSelector('.note-edit');
  await page.fill('.note-edit', '整理发票并报销');
  await page.locator('.note-edit').press('Control+Enter');
  await page.waitForFunction(() => !document.querySelector('.note-edit'));
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.note-text')).some((el) => el.textContent === '整理发票并报销'));
  assert.ok((await page.locator('.note', { hasText: '整理发票并报销' }).first().getAttribute('class')).includes('is-yesterday'));
  ok('双击编辑便签并保存（保留昨日橙字）');

  // ---------- per-note font colour ----------
  const rentNote = page.locator('.note', { hasText: '今天 17:00 交房租' }).first();
  await rentNote.locator('.tool-color').click();
  assert.ok(await page.locator('#colorPopover').isVisible());
  await page.click('#noteColorRow [data-note-color="#3d6fb4"]');
  await page.waitForFunction(() => {
    const n = Array.from(document.querySelectorAll('.note')).find((x) => x.textContent.includes('交房租'));
    return n && getComputedStyle(n.querySelector('.note-text')).color === 'rgb(61, 111, 180)';
  });
  let rentColor = await colorOf(page, '.note:has-text("交房租") .note-text');
  assert.strictEqual(rentColor.weight, '700');
  ok('单条便签改字色（仍保持今日粗体）', JSON.stringify(rentColor));
  await page.click('#noteColorAuto');
  await page.waitForFunction(() => {
    const n = Array.from(document.querySelectorAll('.note')).find((x) => x.textContent.includes('交房租'));
    return n && getComputedStyle(n.querySelector('.note-text')).color === 'rgb(255, 130, 121)';
  });
  await page.click('#noteColorRow [data-note-color="#2f9a83"]');
  await page.waitForFunction(() => {
    const n = Array.from(document.querySelectorAll('.note')).find((x) => x.textContent.includes('交房租'));
    return n && getComputedStyle(n.querySelector('.note-text')).color === 'rgb(47, 154, 131)';
  });
  ok('恢复自动配色 / 再次自定义字色');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#colorPopover').isHidden());

  // ---------- settings ----------
  await page.click('#btnSettings');
  assert.ok(await page.locator('#settingsPanel').isVisible());
  await page.waitForFunction(() => document.querySelector('#voiceEngine span').textContent.includes('就绪'));
  ok('离线语音引擎状态就绪', (await page.locator('#voiceEngine span').textContent()).trim());

  // base text colour
  await page.click('#baseColorRow [data-base-color="#2f9a83"]');
  await page.waitForFunction(() => {
    const n = Array.from(document.querySelectorAll('.note')).find((x) => x.textContent.includes('明天 上午十点 开会'));
    return n && getComputedStyle(n.querySelector('.note-text')).color === 'rgb(47, 154, 131)';
  });
  const seededToday = page.locator('.note.is-today', { hasText: '布丁' }).first();
  const st = await seededToday.locator('.note-text').evaluate((el) => { el.dataset.e2e = 'seed'; return getComputedStyle(el).color; });
  assert.strictEqual(st, 'rgb(255, 130, 121)');
  ok('调整普通便签字色：普通便签变色，今日红字不受影响', st);

  // transparency slider
  await page.locator('#transparencyRange').evaluate((el) => {
    el.value = '65';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(300);
  assert.strictEqual(await page.locator('#transparencyValue').textContent(), '65%');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--skin-a').trim()), '0.350');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--vis').trim()), '0.493');
  ok('整体透明度滑杆实时生效并保存（文字和卡片一起变淡）', '65% → 底 alpha 0.350 / 整体可见度 0.493');

  // accent colour for the 自动 / 今日 / 昨日 / 贴上 buttons
  await page.click('#accentColorRow [data-accent-color="#7f9fbf"]');
  await page.waitForTimeout(250);
  const acc = await page.evaluate(() => ({
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    rgb: getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim(),
    pillBg: getComputedStyle(document.querySelector('.date-pill.is-active')).backgroundColor,
    btnBg: getComputedStyle(document.getElementById('btnAdd')).backgroundImage,
    active: document.querySelector('#accentColorRow [data-accent-color="#7f9fbf"]').classList.contains('is-active'),
  }));
  assert.strictEqual(acc.accent, '#7f9fbf');
  assert.strictEqual(acc.rgb, '127 159 191');
  assert.strictEqual(acc.pillBg, 'rgb(127, 159, 191)');
  assert.ok(acc.btnBg.includes('rgb(127, 159, 191)'), '贴上 button should follow the accent: ' + acc.btnBg);
  assert.strictEqual(acc.active, true);
  ok('按钮颜色可调：「自动 / 今日 / 昨日 / 贴上」的强调色可换成柔和色调（雾蓝）', acc.pillBg);
  await page.click('#accentColorRow [data-accent-color="auto"]');
  await page.waitForTimeout(200);
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()), '#ff8a7d');
  ok('按钮颜色选回「默认」：恢复跟随夜墨皮肤的强调色');

  // voice language
  await page.click('#voiceLangGroup [data-lang="zh"]');
  assert.ok(await page.locator('#voiceLangGroup [data-lang="zh"]').evaluate((el) => el.classList.contains('is-active')));
  ok('语音识别语言可切换（中文）');

  // front toggle — the app now starts as 总在最前 so it is visible right away
  let top = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
  assert.strictEqual(top, true);
  ok('默认「总在最前」：启动后便签浮在其他窗口上面，不会被盖住');
  await page.locator('label.switch-row', { has: page.locator('#toggleFront') }).click();
  await page.waitForTimeout(400);
  top = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
  assert.strictEqual(top, false);
  ok('关闭「总在最前」回到贴桌面模式');
  await page.locator('label.switch-row', { has: page.locator('#toggleFront') }).click();
  await page.waitForTimeout(400);
  top = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
  assert.strictEqual(top, true);
  ok('再次打开「总在最前」生效');

  // skin switch + screenshots
  await setTall(app, true);
  await page.screenshot({ path: path.join(shots, 'e2e-settings-cream.png'), omitBackground: true });
  await page.click('#skinGrid [data-skin="night"]');
  await page.waitForTimeout(350);
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.skin), 'night');
  const nightToday = await seededToday.locator('.note-text').evaluate((el) => ({ color: getComputedStyle(el).color, weight: getComputedStyle(el).fontWeight }));
  assert.strictEqual(nightToday.color, 'rgb(255, 130, 121)');
  assert.strictEqual(nightToday.weight, '700');
  ok('夜墨皮肤：今日红字自动适配夜色', JSON.stringify(nightToday));
  await page.click('#skinGrid [data-skin="sakura"]');
  await page.waitForTimeout(250);
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.skin), 'sakura');
  ok('樱花皮肤切换正常');
  await page.click('#skinGrid [data-skin="night"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, 'e2e-settings-night.png'), omitBackground: true });

  // close settings by Escape
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#settingsPanel').isHidden());
  ok('Esc 关闭设置面板');

  // ---------- Done + undo ----------
  const doneBtn = rentNote.locator('.done-btn');
  await doneBtn.click();
  await page.waitForTimeout(120);
  assert.ok(await rentNote.evaluate((el) => el.classList.contains('is-completing') || el.classList.contains('is-leaving') || !document.body.contains(el)));
  await waitCount(page, 5);
  await page.waitForSelector('#toastAction:not([hidden])');
  assert.strictEqual((await page.locator('#toastAction').textContent()).trim(), '撤销');
  assert.ok((await page.locator('#toastMsg').textContent()).includes('撕掉一张便签'));
  ok('点击可爱的 Done 键：撕掉便签并弹出撤销');
  await page.screenshot({ path: path.join(shots, 'e2e-after-done.png'), omitBackground: true });
  await page.click('#toastAction');
  await waitCount(page, 6);
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.note')).some((x) => x.textContent.includes('交房租')));
  const restoredStyle = await page.locator('.note', { hasText: '交房租' }).first().locator('.note-text').evaluate((el) => ({ color: getComputedStyle(el).color, weight: getComputedStyle(el).fontWeight }));
  assert.strictEqual(restoredStyle.color, 'rgb(47, 154, 131)');
  assert.strictEqual(restoredStyle.weight, '700');
  ok('撤销删除：便签原样回来（字色/粗体保留）', JSON.stringify(restoredStyle));

  // ---------- resize + reset ----------
  await setTall(app, false);
  const sizeBefore = await page.evaluate(() => [innerWidth, innerHeight]);
  await page.evaluate(() => window.hibi.resizeWindow(432, 640));
  await page.waitForTimeout(450);
  const sizeAfter = await page.evaluate(() => [innerWidth, innerHeight]);
  assert.deepStrictEqual(sizeAfter, [432, 640]);
  ok('自定义拖拽缩放 IPC 正常', sizeBefore.join('x') + ' → ' + sizeAfter.join('x'));
  await page.evaluate(() => window.hibi.resetWindowPosition());
  await page.waitForTimeout(500);
  const sizeReset = await page.evaluate(() => [innerWidth, innerHeight]);
  assert.ok(sizeReset[0] <= 400 && sizeReset[1] >= 690);
  ok('移回屏幕右侧', sizeReset.join('x'));

  // ---------- direct whisper transcription ----------
  const jfk = fs.readFileSync(path.join(root, 'scripts', 'fixtures', 'jfk.wav')).toString('base64');
  const voiceRes = await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return await window.hibi.transcribe(u.buffer, 'en');
  }, jfk);
  assert.ok(voiceRes && voiceRes.ok, JSON.stringify(voiceRes));
  assert.ok(/country|Americans/i.test(voiceRes.text), voiceRes.text);
  ok('Whisper 离线转写 IPC 正常（英文样例）', voiceRes.text.slice(0, 72) + '…');

  // ---------- persistence across restart ----------
  const beforeClose = await page.evaluate(async () => await window.hibi.getState());
  assert.strictEqual(beforeClose.notes.length, 6);
  assert.strictEqual(beforeClose.settings.skin, 'night');
  assert.strictEqual(beforeClose.settings.transparency, 65);
  assert.strictEqual(beforeClose.settings.baseTextColor, '#2f9a83');
  assert.strictEqual(beforeClose.settings.voiceLang, 'zh');
  assert.strictEqual(beforeClose.settings.pinMode, 'front');
  assert.ok(errors.length === 0, 'renderer errors: ' + errors.join(' || '));
  await app.close();
  ok('关闭应用前数据检查（6 张便签、夜墨、65%、#2f9a83、中文）');

  ({ app, page, errors } = await launch());
  console.log('▶ second launch (persistence)');
  await page.waitForFunction(() => document.querySelectorAll('.note').length === 6);
  await ensureCalendarOpen(page);
  assert.ok(await page.evaluate(() => document.querySelector('.cal-cell.is-today') !== null));
  assert.strictEqual(await page.evaluate(() => window.hibi.getState().then((s) => s.settings.calendarOpen)), true);
  ok('重启后日历保持展开（calendarOpen 已保存）');
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.skin), 'night');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--skin-a').trim()), '0.350');
  const persisted = await page.evaluate(async () => await window.hibi.getState());
  assert.strictEqual(persisted.settings.baseTextColor, '#2f9a83');
  assert.strictEqual(persisted.settings.voiceLang, 'zh');
  const restoredInvoice = persisted.notes.find((n) => n.text === '整理发票并报销');
  assert.ok(restoredInvoice && restoredInvoice.date === '2026-12-22');
  const restoredRent = persisted.notes.find((n) => n.text.includes('交房租'));
  assert.ok(restoredRent && restoredRent.color === '#2f9a83' && restoredRent.date === '2026-12-23');
  ok('重启后便签文字、编辑、颜色、皮肤、透明度、语言设置全部保留');
  await app.close();

  console.log('\nALL ' + results.length + ' CHECKS PASSED');
})().catch(async (err) => {
  console.error('\nE2E FAILED:', err && err.stack || err);
  process.exit(1);
});
