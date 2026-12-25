'use strict';
/* End-to-end checks for the AI task / idea backlog (v1.0.7):
 * - jot down ideas quickly, empty guard, newest first
 * - delete via ×, persistence across restart
 * - cloud sync add and delete between two Store instances */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');
const { Store } = require('../src/main/store');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e-ai');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

const env = Object.assign({}, process.env, {
  HIBI_USER_DATA: dataDir,
  HIBI_DISABLE_AUTOSTART: '1',
  HIBI_TTS_DRY: '1',
  HIBI_DISABLE_MORNING: '1',
  HIBI_DISABLE_WEATHER: '1',
  HIBI_TEST_NOW: '2026-12-23T10:00:00',
});
delete env.ELECTRON_RUN_AS_NODE;

const results = [];
function ok(name) {
  results.push(name);
  console.log('  ✓ ' + name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await electron.launch({ args: [root], cwd: root, env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('.note', { timeout: 15000 });
  await page.waitForTimeout(300);
  return { app, page, errors };
}
const texts = (page) => page.locator('.ai-item .ai-text').evaluateAll((els) => els.map((e) => e.textContent));

(async () => {
  console.log('▶ launch #1');
  let { app, page, errors } = await launch();
  await page.click('#tabAi');
  await page.waitForSelector('#aiEmpty:not([hidden])');
  assert.strictEqual(await page.locator('#aiCount').textContent(), '0 条');
  ok('AI 任务页初始为空，有引导文案');

  await page.click('#aiAddBtn');
  assert.strictEqual(await page.locator('.ai-item').count(), 0);
  ok('空白点子不会记下来');

  await page.fill('#aiInput', '帮我把冰箱食材按保质期排个表');
  await page.click('#aiAddBtn');
  await page.waitForSelector('.ai-item');
  assert.deepStrictEqual(await texts(page), ['帮我把冰箱食材按保质期排个表']);
  assert.strictEqual(await page.locator('#aiCount').textContent(), '1 条');
  ok('记下第一个 AI 点子');

  await page.fill('#aiInput', '写一段给妈妈的生日祝福');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.ai-item').length === 2);
  assert.deepStrictEqual(await texts(page), ['写一段给妈妈的生日祝福', '帮我把冰箱食材按保质期排个表']);
  ok('按 Enter 也能记下，新的排在最上面');

  await page.locator('.ai-item').first().locator('.shopping-remove').click();
  await page.waitForFunction(() => document.querySelectorAll('.ai-item').length === 1);
  assert.deepStrictEqual(await texts(page), ['帮我把冰箱食材按保质期排个表']);
  ok('点 × 删除指定的 AI 点子');

  await page.click('#tabNotes');
  assert.strictEqual(await page.locator('.notes-list').isVisible(), true);
  await page.click('#tabShopping');
  assert.strictEqual(await page.locator('#shoppingView').isVisible(), true);
  await page.click('#tabStock');
  assert.strictEqual(await page.locator('#stockView').isVisible(), true);
  await page.click('#tabAi');
  assert.strictEqual(await page.locator('#aiView').isVisible(), true);
  ok('四个页签（便签 / 存货 / 购物 / AI任务）切换正常');

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(250);

  console.log('▶ launch #2 (persistence)');
  ({ app, page, errors } = await launch());
  await page.click('#tabAi');
  await page.waitForSelector('.ai-item');
  assert.deepStrictEqual(await texts(page), ['帮我把冰箱食材按保质期排个表']);
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  ok('重启后 AI 点子仍在');
  await app.close();
  await sleep(250);

  console.log('▶ store-level cloud merge');
  const cloudDir = path.join(dataDir, 'cloud');
  fs.rmSync(cloudDir, { recursive: true, force: true });
  fs.mkdirSync(cloudDir, { recursive: true });
  const cloudFile = path.join(cloudDir, 'hibi-data.json');
  const s1 = new Store(path.join(dataDir, 'pc1'), cloudFile, cloudDir);
  const s2 = new Store(path.join(dataDir, 'pc2'), cloudFile, cloudDir);
  s2.addAiTask({ text: '帮我整理一份日本旅行清单' });
  s1.reloadFromDisk();
  const added = s1.data.aiTasks.find((x) => x.text === '帮我整理一份日本旅行清单');
  assert.ok(added, 'AI task must propagate to the other computer');
  s1.removeAiTask(added.id);
  s2.reloadFromDisk();
  assert.ok(!s2.data.aiTasks.some((x) => x.id === added.id), 'AI task delete must propagate via tombstone');
  ok('AI 点子的新增与删除都能跨电脑同步');

  console.log('\nALL ' + results.length + ' AI CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ AI E2E FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
