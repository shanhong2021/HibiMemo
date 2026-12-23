'use strict';
/* Sanity checks against the packaged (win-unpacked) app:
 * vendor lunar library, calendar modes, fridge stock, offline whisper + TTS status. */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'dist', 'win-unpacked', 'HibiMemo.exe');
const dataDir = path.join(root, '.test-data', 'e2e-packaged');
const ttsLog = path.join(dataDir, 'tts.log');
const shots = path.join(root, 'screenshots');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(exe)) {
  console.error('packaged exe not found:', exe);
  process.exit(1);
}

const weatherFixture = path.join(dataDir, 'weather.json');
fs.writeFileSync(weatherFixture, JSON.stringify({
  place: '大阪市', region: '大阪府', country: '日本',
  temp: 9, feelsLike: 6, humidity: 63, desc: '多云', code: 2, low: 5, high: 12, rainProb: 20,
}));
const env = Object.assign({}, process.env, {
  HIBI_USER_DATA: dataDir,
  HIBI_DISABLE_AUTOSTART: '1',
  HIBI_DISABLE_MORNING: '1',
  HIBI_TTS_DRY: '1',
  HIBI_TTS_LOG: ttsLog,
  HIBI_TEST_NOW: '2026-12-23T10:00:00',
  HIBI_WEATHER_FIXTURE: weatherFixture,
});
delete env.ELECTRON_RUN_AS_NODE;

const results = [];
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const app = await electron.launch({ executablePath: exe, args: [], env, timeout: 40000 });
  const page = await app.firstWindow({ timeout: 25000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('#calToggle', { timeout: 20000 });
  await sleep(400);

  const info = await page.evaluate(() => window.hibi.appInfo());
  assert.ok(info.testNow, 'test clock should be pinned');
  assert.strictEqual(new Date(info.now).getHours(), 10);
  ok('打包版启动，测试时钟注入正常');

  // Bottom status dock: date · big clock · weather · humidity
  await page.waitForFunction(() => /多云/.test(document.getElementById('dockWeatherText').textContent), null, { timeout: 6000 });
  const dock = await page.evaluate(() => ({
    date: document.getElementById('dockDateText').textContent,
    clock: document.getElementById('dockClock').textContent,
    weather: document.getElementById('dockWeatherText').textContent,
    hum: document.getElementById('dockHumidityText').textContent,
    clockFs: parseFloat(getComputedStyle(document.getElementById('dockClock')).fontSize),
    otherFs: parseFloat(getComputedStyle(document.getElementById('dockDateText')).fontSize),
    skin: document.documentElement.dataset.skin,
    alpha: getComputedStyle(document.documentElement).getPropertyValue('--skin-a').trim(),
  }));
  assert.strictEqual(dock.date, '12月23日 周三');
  assert.ok(/^10:0\d$/.test(dock.clock), 'pinned-ish clock: ' + dock.clock);
  assert.strictEqual(dock.weather, '大阪 多云 9°');
  assert.strictEqual(dock.hum, '湿度 63%');
  assert.ok(dock.clockFs >= dock.otherFs * 1.8, 'clock bigger: ' + JSON.stringify(dock));
  assert.strictEqual(dock.skin, 'night', 'default skin should be the dark glass theme');
  assert.strictEqual(dock.alpha, '0.580', 'default transparency should be 42%');
  ok('打包版默认外观：夜墨深色玻璃 + 通透（透明 42% → alpha ' + dock.alpha + '）');
  ok('打包版底部信息栏：日历 / 大字时钟 / 天气 / 湿度', JSON.stringify(dock));

  // vendored lunar-javascript + chinese-calendar.js loaded from inside app.asar
  const cnInfo = await page.evaluate(() => {
    const fi = window.HibiChinese.getDayInfo('2026-09-25');
    return { lunar: fi.lunarFull, fest: fi.festivals.map((f) => f.name).join(','), solar: typeof window.Solar.fromYmd, era: window.HibiChinese.eraLabel(2026, 11) };
  });
  assert.strictEqual(cnInfo.lunar, '农历八月十五');
  assert.ok(cnInfo.fest.includes('中秋节'), cnInfo.fest);
  assert.strictEqual(cnInfo.solar, 'function');
  assert.strictEqual(cnInfo.era, '丙午马年');
  ok('打包版加载内置农历库：2026-09-25 农历八月十五・中秋节', JSON.stringify(cnInfo));

  // Calendar starts folded as a slim bar; open it, then check Japanese mode and switch to Chinese almanac
  assert.strictEqual(await page.locator('#calBody').isHidden(), true);
  assert.strictEqual(await page.locator('#calToggle').getAttribute('aria-expanded'), 'false');
  const foldedMain = (await page.locator('#calToggleMain').textContent()).trim();
  assert.strictEqual(foldedMain, '12月23日 周三');
  ok('打包版日历默认收起为小栏（' + foldedMain + ' · ' + (await page.locator('#calToggleSub').textContent()).trim() + '）');
  await page.screenshot({ path: path.join(shots, 'pack-folded.png') });
  await page.click('#calToggle');
  await page.waitForSelector('.cal-cell', { timeout: 8000 });
  await sleep(250);
  assert.strictEqual(await page.locator('#calBody').isVisible(), true);
  assert.strictEqual(await page.evaluate(() => document.getElementById('calendarCard').dataset.calMode), 'jp');
  await page.click('#calModeCn');
  await page.waitForSelector('#calendarCard[data-cal-mode="cn"]');
  await sleep(250);
  const cn = await page.evaluate(() => ({
    hidden: document.getElementById('calAlmanac').hidden,
    lunar: document.getElementById('alLunar').textContent,
    gz: document.getElementById('alGz').textContent,
    yi: document.getElementById('alYi').textContent,
    term: (document.querySelector('.cal-cell[data-date="2026-12-22"] .day-sub') || {}).textContent,
    week: document.getElementById('calWeekdays').textContent.replace(/\s+/g, ''),
    era: document.getElementById('calEra').textContent,
  }));
  assert.strictEqual(cn.hidden, false);
  assert.strictEqual(cn.lunar, '农历冬月十五');
  assert.ok(/^\S+年 \S+月 \S+日$/.test(cn.gz), cn.gz);
  assert.ok(cn.yi.length > 0);
  assert.strictEqual(cn.term, '冬至');
  assert.strictEqual(cn.week, '日一二三四五六');
  assert.strictEqual(cn.era, '丙午马年');
  await page.screenshot({ path: path.join(shots, 'pack-cn-calendar.png') });
  ok('打包版切换中国老黄历：宜忌 / 节气 / 农历 / 干支正常', JSON.stringify({ lunar: cn.lunar, gz: cn.gz, term: cn.term }));

  // Fridge stock is present and adjust works
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  const stockCount = await page.locator('.stock-item').count();
  assert.ok(stockCount >= 3, 'seeded stock expected, got ' + stockCount);
  const firstQty = await page.locator('.stock-item').first().locator('.stock-qty').innerText();
  ok('打包版冰箱存货单：已有 ' + stockCount + ' 样存货（第一样 ' + firstQty + ' 个）');

  // Offline whisper engine + TTS voices
  const voice = await page.evaluate(() => window.hibi.voiceStatus());
  assert.ok(voice && voice.ok, JSON.stringify(voice));
  ok('打包版离线语音引擎就绪', voice.model || voice.message || 'ok');

  const tts = await page.evaluate(() => window.hibi.ttsStatus());
  assert.ok(tts && tts.zh, 'zh voice should be available: ' + JSON.stringify(tts));
  ok('打包版电脑语音（TTS）就绪', 'zh=' + tts.zh + ' ja=' + tts.ja);

  // Speak one line in dry mode → verify main-process path works in packaged build
  const defaults = await page.evaluate(() => window.hibi.getState().then((s) => ({
    voice: s.settings.ttsVoice,
    lang: s.settings.stockVoiceLang,
    ver: s.settings.reminderLangVersion,
  })));
  assert.strictEqual(defaults.voice, 'cute');
  assert.strictEqual(defaults.lang, 'ja');
  assert.strictEqual(defaults.ver, 2);
  ok('打包版默认：提醒声音「软萌童声」+ 食物提醒语言「日本語」');
  const spoke = await page.evaluate(() => window.hibi.speak('鸡蛋还剩1个了哦', 'zh'));
  assert.ok(spoke && spoke.ok, JSON.stringify(spoke));
  const logLines = fs.existsSync(ttsLog) ? fs.readFileSync(ttsLog, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [];
  assert.ok(logLines.length >= 1, 'tts log should have an entry');
  const lastLog = JSON.parse(logLines[logLines.length - 1]);
  assert.strictEqual(lastLog.selected, 'cute');
  assert.strictEqual(lastLog.edgeTag, 'zh-CN-XiaoyiNeural|p+12%|r+5%');
  ok('打包版主进程播报 IPC 正常（干跑日志 ' + logLines.length + ' 条，默认软萌童声）');

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  console.log('\nALL ' + results.length + ' PACKAGED CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ PACKAGED CHECK FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
