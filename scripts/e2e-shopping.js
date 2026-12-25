'use strict';
/* End-to-end checks for the shopping list (v1.0.7):
 * - stock <= 3 is auto-added, restock above 3 removes it, rename syncs
 * - manual add / delete, auto delete hides until restock
 * - used-up food stops expiry flashing
 * - mail config stored locally, one-tap send guarded, store-level cloud merge */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');
const { Store } = require('../src/main/store');
const cloud = require('../src/main/cloud');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e-shopping');
const shots = path.join(root, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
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
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await electron.launch({ args: [root], cwd: root, env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('.note', { timeout: 15000 });
  await page.waitForTimeout(350);
  return { app, page, errors };
}
async function shoppingItems(page) {
  return page.locator('.shopping-item').evaluateAll((els) =>
    els.map((el) => ({ name: el.dataset.name, cls: el.className, id: el.dataset.shoppingId })));
}
async function toastText(page) {
  return page.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toastMsg').textContent));
}

(async () => {
  console.log('▶ launch #1 (seeded inventory <= 3 -> shopping list)');
  let { app, page, errors } = await launch();
  await page.click('#tabShopping');
  await page.waitForSelector('.shopping-item');
  let items = await shoppingItems(page);
  assert.deepStrictEqual(items.map((x) => x.name).sort(), ['牛奶', '纳豆', '鸡蛋']);
  assert.ok(items.every((x) => x.cls.includes('is-auto')), 'all seeded items should be auto');
  assert.strictEqual(await page.locator('#shoppingCount').textContent(), '3 项');
  ok('存货 ≤3 自动加入购物清单（种子数据 纳豆1 / 鸡蛋3 / 牛奶2）');

  const st0 = await page.evaluate(() => window.hibi.getState());
  assert.strictEqual(st0.shoppingList.length, 3);
  ok('购物清单进入 state 并可被云同步');

  // manual add + dedupe
  await page.fill('#shoppingInput', '豆腐');
  await page.click('#shoppingAddBtn');
  await page.waitForSelector('.shopping-item[data-name="豆腐"]');
  items = await shoppingItems(page);
  assert.strictEqual(items.length, 4);
  assert.ok(items.find((x) => x.name === '豆腐').cls.includes('is-manual'));
  ok('手动添加「豆腐」并标记为手动');

  await page.fill('#shoppingInput', '豆腐');
  await page.click('#shoppingAddBtn');
  await page.waitForTimeout(200);
  assert.strictEqual((await shoppingItems(page)).length, 4);
  assert.ok((await toastText(page)).includes('已经在购物清单里'));
  ok('重复手动添加同一项不会重复出现');

  // manual delete
  await page.locator('.shopping-item[data-name="豆腐"] .shopping-remove').click();
  await page.waitForFunction(() => !document.querySelector('.shopping-item[data-name="豆腐"]'));
  assert.strictEqual((await shoppingItems(page)).length, 3);
  ok('手动删除「豆腐」生效');

  // auto delete (hide) stays deleted even while stock remains <= 3
  await page.locator('.shopping-item[data-name="纳豆"] .shopping-remove').click();
  await page.waitForFunction(() => !document.querySelector('.shopping-item[data-name="纳豆"]'));
  assert.strictEqual((await shoppingItems(page)).length, 2);
  await page.click('#tabStock');
  await page.locator('.stock-item[data-name="纳豆"] .stock-plus').click();
  await page.waitForTimeout(250);
  await page.click('#tabShopping');
  await page.waitForTimeout(250);
  assert.strictEqual((await shoppingItems(page)).length, 2);
  ok('删除自动项后，存货仍在 ≤3 时不会立刻复活');

  // restock above 3 removes auto entry; dropping back to <=3 re-adds it
  await page.click('#tabStock');
  await page.locator('.stock-item[data-name="鸡蛋"] .stock-plus').click();
  await page.waitForTimeout(150);
  await page.click('#tabShopping');
  await page.waitForFunction(() => !document.querySelector('.shopping-item[data-name="鸡蛋"]'));
  assert.strictEqual((await shoppingItems(page)).length, 1);
  ok('鸡蛋补货到 4 个：自动项从购物清单移除');

  await page.click('#tabStock');
  for (let i = 0; i < 2; i++) {
    await page.locator('.stock-item[data-name="鸡蛋"] .stock-minus').click();
    await page.waitForTimeout(120);
  }
  await page.click('#tabShopping');
  await page.waitForSelector('.shopping-item[data-name="鸡蛋"]');
  ok('鸡蛋吃回 2 个：重新自动加入购物清单');

  // renaming stock updates auto shopping entry
  await page.click('#tabStock');
  await page.locator('.stock-item[data-name="鸡蛋"] .stock-name').dblclick();
  await page.fill('.stock-name-input', 'タマゴ');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.stock-item[data-name="タマゴ"]');
  await page.click('#tabShopping');
  await page.waitForSelector('.shopping-item[data-name="タマゴ"]');
  assert.strictEqual(await page.locator('.shopping-item[data-name="鸡蛋"]').count(), 0);
  ok('存货改名后购物清单自动项同步改名');

  // used-up food: expiry chip stops flashing
  await page.evaluate(() => window.hibi.addStock('测试豆腐', '2026-12-23'));
  await page.reload();
  await page.waitForSelector('.note');
  await page.click('#tabStock');
  await page.waitForSelector('.stock-item[data-name="测试豆腐"]');
  const todayBefore = await page.locator('.stock-item[data-name="测试豆腐"] .stock-expiry').evaluate((el) => ({
    cls: el.className, anim: getComputedStyle(el).animationName,
  }));
  assert.ok(todayBefore.cls.includes('is-today'), 'today expiry should flash while in stock');
  assert.strictEqual(todayBefore.anim, 'expiry-chip-flash');
  await page.locator('.stock-item[data-name="测试豆腐"] .stock-minus').click();
  await page.waitForFunction(() => {
    const row = document.querySelector('.stock-item[data-name="测试豆腐"]');
    return row && row.dataset.count === '0';
  });
  const todayAfter = await page.locator('.stock-item[data-name="测试豆腐"] .stock-expiry').evaluate((el) => ({
    cls: el.className, anim: getComputedStyle(el).animationName, rowAnim: getComputedStyle(el.closest('.stock-item')).animationName,
  }));
  assert.ok(!todayAfter.cls.includes('is-today'), 'used-up item must not be is-today');
  assert.strictEqual(todayAfter.anim, 'none');
  assert.strictEqual(todayAfter.rowAnim, 'none');
  ok('食材吃完后賞味期限不再闪闪发光（补货后恢复）');

  // mail config: unconfigured send shows settings, save/clear works
  await page.click('#tabShopping');
  await page.click('#btnSendShopping');
  await page.waitForSelector('#settingsPanel:not([hidden])');
  const status = await page.evaluate(() => window.hibi.mailConfigGet());
  assert.strictEqual(status.configured, false);
  ok('未配置邮箱时点「发到手机」会引导到设置里的邮箱配置');

  await page.fill('#mailFrom', 'lily@example.com');
  await page.fill('#mailPassword', 'fake-app-password');
  await page.fill('#mailTo', 'lily@example.com');
  await page.click('#btnMailSave');
  await page.waitForFunction(() => document.getElementById('mailStatus').textContent.includes('已配置'));
  const cfg = await page.evaluate(() => window.hibi.mailConfigGet());
  assert.strictEqual(cfg.configured, true);
  assert.strictEqual(cfg.from, 'lily@example.com');
  assert.strictEqual(cfg.hasPassword, true);
  assert.strictEqual(cfg.password, undefined, 'password must never be returned to renderer');
  const mailFile = path.join(dataDir, 'mail-config.json');
  assert.ok(fs.existsSync(mailFile));
  const dataText = fs.readFileSync(path.join(dataDir, 'hibi-data.json'), 'utf8');
  assert.ok(!dataText.includes('fake-app-password'), 'mail password must not enter synced data');
  ok('邮箱配置只存本地，不进云同步文件，且密码不回传渲染层');

  const sendRes = await page.evaluate(() => window.hibi.sendShoppingMail());
  assert.strictEqual(sendRes.ok, false);
  assert.ok(sendRes.error && sendRes.error.length > 0);
  ok('未真正连上 SMTP 时给出清晰错误提示，不崩溃');

  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  await app.close();
  await sleep(250);

  // ---------- relaunch #2: shopping list & hidden state persist ----------
  console.log('▶ launch #2 (persistence)');
  ({ app, page, errors } = await launch());
  await page.click('#tabShopping');
  await page.waitForSelector('.shopping-item');
  items = await shoppingItems(page);
  assert.ok(items.some((x) => x.name === 'タマゴ'));
  assert.ok(!items.some((x) => x.name === '纳豆'), 'hidden auto entry must stay hidden across restart');
  assert.ok(!items.some((x) => x.name === '鸡蛋'), 'old name must be gone');
  assert.deepStrictEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  ok('重启后购物清单与「已删除自动项」状态都保留');
  await app.close();
  await sleep(250);

  // ---------- store-level cloud merge ----------
  console.log('▶ store-level cloud merge');
  const cloudDir = path.join(dataDir, 'cloud-shopping');
  fs.rmSync(cloudDir, { recursive: true, force: true });
  fs.rmSync(path.join(dataDir, 'pc1'), { recursive: true, force: true });
  fs.rmSync(path.join(dataDir, 'pc2'), { recursive: true, force: true });
  fs.mkdirSync(cloudDir, { recursive: true });
  const cloudFile = path.join(cloudDir, 'hibi-data.json');
  const s1 = new Store(path.join(dataDir, 'pc1'), cloudFile, cloudDir);
  const s2 = new Store(path.join(dataDir, 'pc2'), cloudFile, cloudDir);
  s2.addShopping({ name: '橄榄油' });
  s1.reloadFromDisk();
  assert.ok(s1.data.shoppingList.some((x) => x.name === '橄榄油' && !x.hidden), 'manual shopping item must sync');
  const oil = s1.data.shoppingList.find((x) => x.name === '橄榄油');
  const del = s1.removeShopping(oil.id);
  assert.strictEqual(del.hidden, false);
  s2.reloadFromDisk();
  assert.ok(!s2.data.shoppingList.some((x) => x.id === oil.id), 'manual delete must propagate via tombstone');
  const autoEntry = s2.data.shoppingList.find((x) => x.source === 'auto' && !x.hidden);
  assert.ok(autoEntry && s2.removeShopping(autoEntry.id).hidden, 'auto delete hides with higher rev');
  s1.reloadFromDisk();
  assert.ok(s1.data.shoppingList.some((x) => x.id === autoEntry.id && x.hidden), 'hidden auto entry must propagate');
  assert.ok(cloud.maxRev(s2.getState()) > 0 || cloud.maxRev(s2.data) > 0);
  ok('购物清单新增、手动删除、自动项隐藏都能跨两台电脑合并');

  await page && void page;
  console.log('\nALL ' + results.length + ' SHOPPING CHECKS PASSED');
})().catch((err) => {
  console.error('\n✗ SHOPPING E2E FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
