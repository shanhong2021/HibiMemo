'use strict';
/* End-to-end checks for reminder voices (软萌童声 + 可选 真人女声, 食物提醒默认日语可切回中文):
 * - unit: voice → Edge neural voice mapping + prosody (cute = Nanami pitched up), store defaults /
 *   sanitising / legacy 'auto' → 'ja' migration
 * - dry-run E2E: default is 软萌童声 + 日本語; settings voice picker (软萌童声 / 顽皮小男孩 /
 *   晓晓 / 晓伊 / 七海 / 电脑语音), tap to preview, the chosen voice + language reach the main process
 * - switching 食物提醒语言 to 中文 / 日本語 previews and changes the reminder language
 * - renderer can decode + play the synthesised MP3 clip (blob Audio, CSP allows it)
 * - real online synthesis through Electron IPC (optional: skipped when offline) + disk cache
 * - the chosen voice + language survive a restart */
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

const tts = require('../src/main/tts.js');
const { Store } = require('../src/main/store.js');

const results = [];
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeEnv(dataDir, nowIso, dry) {
  const e = Object.assign({}, process.env, {
    HIBI_USER_DATA: dataDir,
    HIBI_DISABLE_AUTOSTART: '1',
    HIBI_DISABLE_MORNING: '1',
    HIBI_DISABLE_WEATHER: '1',
    HIBI_TEST_NOW: nowIso,
  });
  delete e.ELECTRON_RUN_AS_NODE;
  delete e.HIBI_TTS_DRY;
  delete e.HIBI_TTS_LOG;
  if (dry) {
    e.HIBI_TTS_DRY = '1';
    e.HIBI_TTS_LOG = path.join(dataDir, 'tts.log');
  }
  return e;
}
function readLog(dataDir) {
  const p = path.join(dataDir, 'tts.log');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}
async function waitLogCount(dataDir, n, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const log = readLog(dataDir);
    if (log.length >= n) return log;
    await sleep(50);
  }
  throw new Error('TIMEOUT waiting for tts log count ' + n + ' (have ' + readLog(dataDir).length + ')');
}
async function launch(dataDir, nowIso, dry) {
  const app = await electron.launch({ args: [root], cwd: root, env: makeEnv(dataDir, nowIso, dry), timeout: 30000 });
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
async function waitToast(page, re, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const t = await toastText(page);
    if (re.test(t)) return t;
    await sleep(40);
  }
  throw new Error('TIMEOUT waiting toast ' + re + ' (have "' + (await toastText(page)) + '")');
}
async function voiceButtons(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#ttsVoiceGroup [data-voice]')).map((b) => ({
    voice: b.dataset.voice,
    active: b.classList.contains('is-active'),
    pressed: b.getAttribute('aria-pressed'),
    featured: b.classList.contains('is-featured'),
    title: b.querySelector('strong').textContent.trim(),
    sub: b.querySelector('small').textContent.trim(),
  })));
}
function activeVoice(btns) {
  return btns.filter((b) => b.active).map((b) => b.voice).join(',');
}
async function stockLangButtons(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#stockVoiceLangGroup [data-stock-lang]')).map((b) => ({
    lang: b.dataset.stockLang,
    active: b.classList.contains('is-active'),
    pressed: b.getAttribute('aria-pressed'),
  })));
}
function activeStockLang(btns) {
  return btns.filter((b) => b.active).map((b) => b.lang).join(',');
}
async function pickVoice(page, dataDir, voice, expectLog) {
  await page.click('#ttsVoiceGroup [data-voice="' + voice + '"]');
  await page.waitForFunction((v) => window.hibi.getState().then((s) => s.settings.ttsVoice === v), voice);
  const log = await waitLogCount(dataDir, expectLog);
  return log[expectLog - 1];
}
async function playBase64(page, b64, mime) {
  return page.evaluate(async ({ b64, mime }) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: mime || 'audio/mpeg' }));
    const a = new Audio(url);
    return await new Promise((resolve) => {
      let done = false;
      const fin = (v) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        try { a.pause(); } catch (_) { /* ignore */ }
        try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
        resolve(v);
      };
      const t = setTimeout(() => fin('timeout'), 9000);
      a.onended = () => fin('ended');
      a.onerror = () => fin('error');
      const p = a.play();
      if (p && typeof p.catch === 'function') p.catch((e) => fin('rejected:' + (e && e.name)));
    });
  }, { b64, mime });
}
const CUTE_SAMPLE = 'プリン、残り1個だよ、賞味期限は今日まで。早めに食べてね';
const SHIN_SAMPLE = 'プリン、残り1個だよ〜。早めに食べてね！';

// ───────────────────────── unit checks ─────────────────────────

function unitChecks() {
  assert.strictEqual(tts.normalizeVoice('cute'), 'cute');
  assert.strictEqual(tts.normalizeVoice('shin'), 'shin');
  assert.strictEqual(tts.normalizeVoice('xiaoxiao'), 'xiaoxiao');
  assert.strictEqual(tts.normalizeVoice('system'), 'system');
  assert.strictEqual(tts.normalizeVoice('whatever'), 'cute');
  assert.strictEqual(tts.edgeVoiceFor('cute', 'ja'), 'ja-JP-NanamiNeural');
  assert.strictEqual(tts.edgeVoiceFor('cute', 'zh'), 'zh-CN-XiaoyiNeural');
  assert.strictEqual(tts.edgeVoiceFor('xiaoxiao', 'zh'), 'zh-CN-XiaoxiaoNeural');
  assert.strictEqual(tts.edgeVoiceFor('xiaoxiao', 'ja'), 'ja-JP-NanamiNeural');
  assert.strictEqual(tts.edgeVoiceFor('xiaoyi', 'zh'), 'zh-CN-XiaoyiNeural');
  assert.strictEqual(tts.edgeVoiceFor('xiaoyi', 'ja'), 'ja-JP-NanamiNeural');
  assert.strictEqual(tts.edgeVoiceFor('nanami', 'zh'), 'zh-CN-XiaoxiaoNeural');
  assert.strictEqual(tts.edgeVoiceFor('nanami', 'ja'), 'ja-JP-NanamiNeural');
  assert.strictEqual(tts.edgeVoiceFor('system', 'zh'), '');
  assert.strictEqual(tts.edgeVoiceFor('xiaoxiao', 'en'), '');

  // 软萌童声 = 七海升调 +25% / 语速 +8%（日语），中文用晓伊 +12% / +5%
  const cuteJa = tts.edgeProfileFor('cute', 'ja');
  assert.strictEqual(cuteJa.voice, 'ja-JP-NanamiNeural');
  assert.deepStrictEqual(cuteJa.prosody, { pitch: '+25%', rate: '+8%' });
  assert.strictEqual(cuteJa.tag, 'ja-JP-NanamiNeural|p+25%|r+8%');
  const cuteZh = tts.edgeProfileFor('cute', 'zh');
  assert.strictEqual(cuteZh.voice, 'zh-CN-XiaoyiNeural');
  assert.deepStrictEqual(cuteZh.prosody, { pitch: '+12%', rate: '+5%' });
  assert.strictEqual(cuteZh.tag, 'zh-CN-XiaoyiNeural|p+12%|r+5%');
  // 顽皮小男孩 = 圭太 (Keita) 升调 +38% / 语速 -6%（近似蜡笔小新的顽皮小男孩感）
  const shinJa = tts.edgeProfileFor('shin', 'ja');
  assert.strictEqual(shinJa.voice, 'ja-JP-KeitaNeural');
  assert.deepStrictEqual(shinJa.prosody, { pitch: '+38%', rate: '-6%' });
  assert.strictEqual(shinJa.tag, 'ja-JP-KeitaNeural|p+38%|r-6%');
  assert.strictEqual(tts.edgeVoiceFor('shin', 'zh'), 'zh-CN-XiaoyiNeural');
  // 其他女声保持原声（不带 prosody），电脑语音走系统语音（null）
  assert.deepStrictEqual(tts.edgeProfileFor('xiaoxiao', 'ja').prosody, {});
  assert.strictEqual(tts.edgeProfileFor('xiaoxiao', 'ja').tag, 'ja-JP-NanamiNeural');
  assert.strictEqual(tts.edgeProfileFor('system', 'ja'), null);
  console.log('  ✓ unit: 提醒声音 → 神经语音映射（软萌童声=七海 +25%/+8%、顽皮小男孩=圭太 +38%/-6%；晓晓/晓伊/七海/电脑语音）');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hibi-voice-store-'));
  const s = new Store(dir);
  assert.strictEqual(s.data.settings.ttsVoice, 'cute');
  assert.strictEqual(s.data.settings.stockVoiceLang, 'ja');
  assert.strictEqual(s.data.settings.reminderLangVersion, 2);
  assert.strictEqual(s.updateSettings({ ttsVoice: 'xiaoyi' }).ttsVoice, 'xiaoyi');
  assert.strictEqual(s.updateSettings({ ttsVoice: 'system' }).ttsVoice, 'system');
  assert.strictEqual(s.updateSettings({ ttsVoice: 'evil' }).ttsVoice, 'cute');
  assert.strictEqual(s.updateSettings({ stockVoiceLang: 'zh' }).stockVoiceLang, 'zh');
  // 新版本里用户明确选「自动」会被保留，不合法值回到默认日语
  assert.strictEqual(s.updateSettings({ stockVoiceLang: 'auto' }).stockVoiceLang, 'auto');
  assert.strictEqual(s.updateSettings({ stockVoiceLang: 'xx' }).stockVoiceLang, 'ja');
  fs.rmSync(dir, { recursive: true, force: true });

  // 旧数据（老默认 auto、没有 reminderLangVersion）一次性迁移成日语；老数据里明确选过的声音保留
  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hibi-voice-legacy-'));
  fs.writeFileSync(path.join(oldDir, 'hibi-data.json'), JSON.stringify({
    seeded: true,
    notes: [],
    inventory: [],
    settings: { stockVoiceLang: 'auto', ttsVoice: 'xiaoxiao' },
  }), 'utf8');
  const old = new Store(oldDir);
  assert.strictEqual(old.data.settings.stockVoiceLang, 'ja');
  assert.strictEqual(old.data.settings.reminderLangVersion, 2);
  assert.strictEqual(old.data.settings.ttsVoice, 'xiaoxiao');
  // 迁移之后用户再主动切回「自动」会一直保留
  assert.strictEqual(old.updateSettings({ stockVoiceLang: 'auto' }).stockVoiceLang, 'auto');
  const reopened = new Store(oldDir);
  assert.strictEqual(reopened.data.settings.stockVoiceLang, 'auto');
  fs.rmSync(oldDir, { recursive: true, force: true });
  console.log('  ✓ unit: store 默认软萌童声 + 日语提醒；不合法值回默认；旧数据 auto 一次性迁到日语，之后可选回 auto');
}

// ───────────────────────── e2e ─────────────────────────

(async () => {
  unitChecks();
  const nowIso = '2026-12-23T10:30:00';
  const dataDir = path.join(root, '.test-data', 'e2e-tts');
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log('▶ launch #1 (fresh data, dry-run speech log)');
  let { app, page, errors } = await launch(dataDir, nowIso, true);

  // ---------- defaults: 软萌童声 + 日本語 ----------
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.locator('#ttsVoiceGroup').scrollIntoViewIfNeeded();
  let btns = await voiceButtons(page);
  assert.deepStrictEqual(btns.map((b) => b.title), ['软萌童声', '顽皮小男孩', '晓晓', '晓伊', '七海', '电脑语音']);
  assert.strictEqual(activeVoice(btns), 'cute');
  assert.strictEqual(btns[0].pressed, 'true');
  assert.strictEqual(btns[0].featured, true);
  assert.ok(/小孩可爱音/.test(btns[0].sub) && /推荐/.test(btns[0].sub));
  assert.strictEqual(btns[1].featured, true);
  assert.ok(/小新风/.test(btns[1].sub));
  assert.ok(/温柔女声/.test(btns[2].sub));
  assert.ok(/清甜少女/.test(btns[3].sub));
  assert.ok(/日语温柔女声/.test(btns[4].sub));
  assert.ok(/离线/.test(btns[5].sub));
  let langs = await stockLangButtons(page);
  assert.deepStrictEqual(langs.map((b) => b.lang), ['ja', 'zh', 'auto']);
  assert.strictEqual(activeStockLang(langs), 'ja');
  assert.strictEqual(langs[0].pressed, 'true');
  const ttsText = (await page.locator('#ttsEngine').textContent()).trim();
  assert.ok(/电脑语音就绪|没有找到|不可用/.test(ttsText), 'engine text: ' + ttsText);
  let n = readLog(dataDir).length; // fresh boot with the morning briefing disabled should be silent
  assert.strictEqual(n, 0, 'nothing should be spoken on boot, got ' + JSON.stringify(readLog(dataDir)));
  ok('默认设置：提醒声音「软萌童声」（推荐）、食物提醒语言「日本語」');

  // ---------- default stock reminder uses 软萌童声 + Japanese ----------
  await page.click('#btnSettingsClose');
  await page.waitForSelector('#settingsPanel', { state: 'hidden' });
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item');
  const egg = page.locator('.stock-item[data-name="鸡蛋"]');
  await egg.locator('.stock-minus').click(); // 3 → 2: no reminder
  await page.waitForFunction(() => document.querySelector('.stock-item[data-name="鸡蛋"]').dataset.count === '2');
  await sleep(250);
  assert.strictEqual(readLog(dataDir).length, n, '3 → 2 must not speak');
  await egg.locator('.stock-minus').click(); // 2 → 1: reminder
  await waitToast(page, /鸡蛋、残り1個だよ/);
  let log = await waitLogCount(dataDir, n + 1);
  let line = log[n];
  n += 1;
  assert.strictEqual(line.text, '鸡蛋、残り1個だよ');
  assert.strictEqual(line.lang, 'ja');
  assert.strictEqual(line.selected, 'cute');
  assert.strictEqual(line.edgeVoice, 'ja-JP-NanamiNeural');
  assert.strictEqual(line.edgeTag, 'ja-JP-NanamiNeural|p+25%|r+8%');
  assert.strictEqual(line.dry, true);
  assert.ok(await page.locator('#toast').evaluate((el) => el.classList.contains('is-voice')));
  ok('默认提醒：鸡蛋 2 → 1 直接用日语「鸡蛋、残り1個だよ」+ 软萌童声（七海升调 +25% / 语速 +8%）');

  // ---------- settings: tap the active 软萌童声 to preview the cute Japanese sample ----------
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.locator('#ttsVoiceGroup').scrollIntoViewIfNeeded();
  await page.click('#ttsVoiceGroup [data-voice="cute"]');
  log = await waitLogCount(dataDir, n + 1);
  line = log[n];
  n += 1;
  assert.strictEqual(line.text, CUTE_SAMPLE);
  assert.strictEqual(line.lang, 'ja');
  assert.strictEqual(line.selected, 'cute');
  assert.strictEqual(line.edgeVoice, 'ja-JP-NanamiNeural');
  assert.strictEqual(line.edgeTag, 'ja-JP-NanamiNeural|p+25%|r+8%');
  ok('点「软萌童声」试听日语可爱童声样句「プリン、残り1個だよ…」');
  await page.screenshot({ path: path.join(shots, 'e2e-tts-settings.png') });

  // ---------- 顽皮小男孩 · 小新风（近似，Keita 升调 +38% / 语速 -6%） ----------
  line = await pickVoice(page, dataDir, 'shin', n + 1);
  n += 1;
  assert.strictEqual(line.text, SHIN_SAMPLE);
  assert.strictEqual(line.lang, 'ja');
  assert.strictEqual(line.selected, 'shin');
  assert.strictEqual(line.edgeVoice, 'ja-JP-KeitaNeural');
  assert.strictEqual(line.edgeTag, 'ja-JP-KeitaNeural|p+38%|r-6%');
  await waitToast(page, /提醒声音：顽皮小男孩/);
  btns = await voiceButtons(page);
  assert.strictEqual(activeVoice(btns), 'shin');
  ok('选「顽皮小男孩 · 小新风」试听（圭太升调 +38% / 放慢 6%，不是官方角色音）');

  // ---------- 晓伊 · 清甜少女 ----------
  line = await pickVoice(page, dataDir, 'xiaoyi', n + 1);
  n += 1;
  assert.strictEqual(line.text, '鸡蛋还剩1个了哦');
  assert.strictEqual(line.lang, 'zh');
  assert.strictEqual(line.selected, 'xiaoyi');
  assert.strictEqual(line.edgeVoice, 'zh-CN-XiaoyiNeural');
  assert.strictEqual(line.dry, true);
  await waitToast(page, /提醒声音：晓伊 · 清甜少女/);
  btns = await voiceButtons(page);
  assert.strictEqual(activeVoice(btns), 'xiaoyi');
  ok('选「晓伊」立即试听（dry 日志：zh-CN-XiaoyiNeural）并保存');

  // ---------- 七海 · 日语温柔女声 ----------
  line = await pickVoice(page, dataDir, 'nanami', n + 1);
  n += 1;
  assert.strictEqual(line.text, '納豆、残り1個だよ');
  assert.strictEqual(line.lang, 'ja');
  assert.strictEqual(line.selected, 'nanami');
  assert.strictEqual(line.edgeVoice, 'ja-JP-NanamiNeural');
  assert.strictEqual(line.edgeTag, 'ja-JP-NanamiNeural');
  btns = await voiceButtons(page);
  assert.strictEqual(activeVoice(btns), 'nanami');
  ok('选「七海」试听日语原声（ja-JP-NanamiNeural，无升调）');

  // ---------- 电脑语音 (offline SAPI) ----------
  line = await pickVoice(page, dataDir, 'system', n + 1);
  n += 1;
  assert.strictEqual(line.selected, 'system');
  assert.strictEqual(line.edgeVoice, '');
  assert.strictEqual(line.lang, 'zh');
  btns = await voiceButtons(page);
  assert.strictEqual(activeVoice(btns), 'system');
  ok('选「电脑语音」时走离线系统语音（不指定在线声音）');

  // ---------- 晓晓 · 温柔女声 ----------
  line = await pickVoice(page, dataDir, 'xiaoxiao', n + 1);
  n += 1;
  assert.strictEqual(line.selected, 'xiaoxiao');
  assert.strictEqual(line.edgeVoice, 'zh-CN-XiaoxiaoNeural');
  assert.strictEqual(line.lang, 'zh');
  await waitToast(page, /提醒声音：晓晓 · 温柔女声/);
  btns = await voiceButtons(page);
  assert.strictEqual(activeVoice(btns), 'xiaoxiao');
  ok('选「晓晓 · 温柔女声」（zh-CN-XiaoxiaoNeural）');

  // tapping the active voice replays the sample
  await page.click('#ttsVoiceGroup [data-voice="xiaoxiao"]');
  line = (await waitLogCount(dataDir, n + 1))[n];
  n += 1;
  assert.strictEqual(line.selected, 'xiaoxiao');
  assert.strictEqual(line.edgeVoice, 'zh-CN-XiaoxiaoNeural');
  ok('再点一次当前选中的声音会重播试听');

  // ---------- choose 晓伊 then verify Japanese reminders still use it ----------
  await pickVoice(page, dataDir, 'xiaoyi', n + 1);
  n += 1;
  await page.click('#btnSettingsClose');
  await page.waitForSelector('#settingsPanel', { state: 'hidden' });

  await egg.locator('.stock-minus').click(); // 1 → 0: Japanese reminder in 晓伊's Japanese voice (Nanami)
  await waitToast(page, /鸡蛋、なくなりました。買ってきてね/);
  log = await waitLogCount(dataDir, n + 1);
  line = log[n];
  n += 1;
  assert.strictEqual(line.text, '鸡蛋、なくなりました。買ってきてね');
  assert.strictEqual(line.lang, 'ja');
  assert.strictEqual(line.selected, 'xiaoyi');
  assert.strictEqual(line.edgeVoice, 'ja-JP-NanamiNeural');
  ok('换成晓伊后：日语提醒「鸡蛋、なくなりました。買ってきてね」用晓伊对应的七海朗读');

  // ---------- switch 食物提醒语言 to 中文 ----------
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('#stockVoiceLangGroup [data-stock-lang="zh"]');
  log = await waitLogCount(dataDir, n + 1);
  line = log[n];
  n += 1;
  assert.strictEqual(line.text, '鸡蛋还剩1个了哦');
  assert.strictEqual(line.lang, 'zh');
  assert.strictEqual(line.selected, 'xiaoyi');
  assert.strictEqual(line.edgeVoice, 'zh-CN-XiaoyiNeural');
  await waitToast(page, /存货提醒语言：中文/);
  langs = await stockLangButtons(page);
  assert.strictEqual(activeStockLang(langs), 'zh');
  await page.click('#btnSettingsClose');
  await page.waitForSelector('#settingsPanel', { state: 'hidden' });
  ok('提醒语言切到「中文」：试听中文「鸡蛋还剩1个了哦」（晓伊）');

  const natto = page.locator('.stock-item[data-name="纳豆"]');
  await natto.locator('.stock-qty').click();
  await waitToast(page, /纳豆还剩1个了哦/);
  log = await waitLogCount(dataDir, n + 1);
  line = log[n];
  n += 1;
  assert.strictEqual(line.text, '纳豆还剩1个了哦');
  assert.strictEqual(line.lang, 'zh');
  assert.strictEqual(line.selected, 'xiaoyi');
  assert.strictEqual(line.edgeVoice, 'zh-CN-XiaoyiNeural');
  ok('中文模式：点数量朗读「纳豆还剩1个了哦」(zh，晓伊)');

  // ---------- switch back to 日本語 ----------
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.click('#stockVoiceLangGroup [data-stock-lang="ja"]');
  log = await waitLogCount(dataDir, n + 1);
  line = log[n];
  n += 1;
  assert.strictEqual(line.text, '納豆、残り1個だよ');
  assert.strictEqual(line.lang, 'ja');
  assert.strictEqual(line.selected, 'xiaoyi');
  assert.strictEqual(line.edgeVoice, 'ja-JP-NanamiNeural');
  await waitToast(page, /存货提醒语言：日本語/);
  langs = await stockLangButtons(page);
  assert.strictEqual(activeStockLang(langs), 'ja');
  await page.click('#btnSettingsClose');
  await page.waitForSelector('#settingsPanel', { state: 'hidden' });
  ok('切回「日本語」：试听「納豆、残り1個だよ」自动用七海（ja-JP-NanamiNeural）');

  await natto.locator('.stock-qty').click();
  await waitToast(page, /纳豆、残り1個だよ/);
  log = await waitLogCount(dataDir, n + 1);
  line = log[n];
  n += 1;
  assert.strictEqual(line.text, '纳豆、残り1個だよ');
  assert.strictEqual(line.lang, 'ja');
  assert.strictEqual(line.selected, 'xiaoyi');
  assert.strictEqual(line.edgeVoice, 'ja-JP-NanamiNeural');
  ok('日语模式：点数量朗读「纳豆、残り1個だよ」(ja，七海)');

  // no audio errors in dry mode (nothing actually played)
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));

  // ---------- the renderer can decode and play a real synthesised clip ----------
  const probeMp3 = path.join(root, '.test-data', 'tts-probe', 'zh-xiaoxiao.mp3');
  if (fs.existsSync(probeMp3)) {
    const playRes = await playBase64(page, fs.readFileSync(probeMp3).toString('base64'), 'audio/mpeg');
    console.log('    renderer Audio playback:', playRes);
    assert.ok(playRes === 'ended' || playRes === 'timeout', 'Audio playback in renderer failed: ' + playRes);
    ok('渲染层可以用 blob Audio 播放合成好的 MP3（CSP 允许，' + playRes + '）');
  } else {
    console.log('    (probe mp3 missing, skipped renderer playback check)');
  }

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  // ---------- restart: voice + language persist ----------
  console.log('▶ launch #2 (dry-run restart)');
  ({ app, page, errors } = await launch(dataDir, nowIso, true));
  const persisted = await page.evaluate(() => window.hibi.getState().then((s) => ({
    voice: s.settings.ttsVoice,
    lang: s.settings.stockVoiceLang,
    ver: s.settings.reminderLangVersion,
  })));
  assert.strictEqual(persisted.voice, 'xiaoyi');
  assert.strictEqual(persisted.lang, 'ja');
  assert.strictEqual(persisted.ver, 2);
  await page.click('#btnSettings');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  await page.locator('#ttsVoiceGroup').scrollIntoViewIfNeeded();
  btns = await voiceButtons(page);
  assert.strictEqual(activeVoice(btns), 'xiaoyi');
  langs = await stockLangButtons(page);
  assert.strictEqual(activeStockLang(langs), 'ja');
  await page.click('#btnSettingsClose');
  ok('重启后仍选中「晓伊」+ 食物提醒语言「日本語」');
  assert.strictEqual(readLog(dataDir).length, n, 'restart must not add speech entries');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  // ---------- real online synthesis through the Electron main process (optional) ----------
  const onlineDir = path.join(root, '.test-data', 'e2e-tts-online');
  fs.rmSync(onlineDir, { recursive: true, force: true });
  console.log('▶ launch #3 (real network synthesis, no sound played)');
  ({ app, page, errors } = await launch(onlineDir, nowIso, false));
  const res = await page.evaluate((text) => window.hibi.speak(text, 'ja', 'cute'), CUTE_SAMPLE);
  console.log('    real speak:', JSON.stringify({ ok: res.ok, engine: res.engine, voice: res.voice, voiceTag: res.voiceTag, bytes: res.audio ? Math.round(res.audio.length * 0.75) : 0, fallback: res.fallback || false, cached: res.cached || false }));
  if (res && res.ok && res.engine === 'online') {
    assert.strictEqual(res.voice, 'ja-JP-NanamiNeural');
    assert.strictEqual(res.voiceTag, 'ja-JP-NanamiNeural|p+25%|r+8%');
    assert.ok(res.audio && res.audio.length > 3000, 'expected an mp3 clip');
    assert.strictEqual(res.mime, 'audio/mpeg');
    const cacheFiles = fs.readdirSync(path.join(onlineDir, 'tts-cache')).filter((f) => f.endsWith('.mp3'));
    assert.strictEqual(cacheFiles.length, 1);
    const played = await playBase64(page, res.audio, res.mime);
    console.log('    online clip playback:', played);
    assert.ok(played === 'ended' || played === 'timeout', 'online clip failed to play: ' + played);
    const again = await page.evaluate((text) => window.hibi.speak(text, 'ja', 'cute'), CUTE_SAMPLE);
    assert.strictEqual(again.engine, 'online');
    assert.strictEqual(again.cached, true);
    assert.strictEqual(again.voiceTag, 'ja-JP-NanamiNeural|p+25%|r+8%');
    assert.ok(again.audio && again.audio.length > 3000);
    ok('真实在线合成：默认软萌童声（七海 +25% / +8%）返回 MP3，渲染层成功播放，并写入缓存（第二次直接命中缓存）');
    const shinRes = await page.evaluate((text) => window.hibi.speak(text, 'ja', 'shin'), SHIN_SAMPLE);
    console.log('    real shin speak:', JSON.stringify({ ok: shinRes.ok, engine: shinRes.engine, voice: shinRes.voice, voiceTag: shinRes.voiceTag }));
    if (shinRes && shinRes.ok && shinRes.engine === 'online') {
      assert.strictEqual(shinRes.voice, 'ja-JP-KeitaNeural');
      assert.strictEqual(shinRes.voiceTag, 'ja-JP-KeitaNeural|p+38%|r-6%');
      assert.ok(shinRes.audio && shinRes.audio.length > 3000, 'expected a shin mp3 clip');
      ok('真实在线合成：顽皮小男孩（圭太 +38% / -6%）也返回 MP3');
    }
  } else {
    // Offline right now: the main process must fall back to the Windows voice instead of failing.
    assert.ok(res && res.ok, 'expected fallback to succeed: ' + JSON.stringify(res));
    assert.strictEqual(res.engine, 'system');
    assert.strictEqual(res.fallback, true);
    ok('当前网络不可用：自动回退到电脑自带语音（' + (res.voice || 'system') + '），提醒不会漏掉');
  }
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();

  console.log('\nALL ' + results.length + ' VOICE CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ VOICE CHECK FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
