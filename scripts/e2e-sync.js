'use strict';
/* End-to-end checks for cloud data directory sync (two Electron instances sharing
 * one cloud folder, simulating two computers on the same OneDrive account). */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');
const cloud = require('../src/main/cloud');
const { Store } = require('../src/main/store');

const root = path.resolve(__dirname, '..');
const base = path.join(root, '.test-data', 'e2e-sync');
const dirA = path.join(base, 'pcA');
const dirB = path.join(base, 'pcB');
const cloudDir = path.join(base, 'OneDrive', 'HibiMemo');
fs.rmSync(base, { recursive: true, force: true });
for (const d of [dirA, dirB, cloudDir]) fs.mkdirSync(d, { recursive: true });

const results = [];
function ok(name, extra) {
  results.push(name);
  console.log('  ✓ ' + name + (extra ? ' — ' + extra : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function launchEnv(dataDir) {
  const env = Object.assign({}, process.env, {
    HIBI_USER_DATA: dataDir,
    HIBI_DISABLE_AUTOSTART: '1',
    HIBI_TTS_DRY: '1',
    HIBI_TTS_LOG: path.join(dataDir, 'tts.log'),
    HIBI_DISABLE_MORNING: '1',
    HIBI_DISABLE_WEATHER: '1',
  });
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HIBI_TTS_LOG_DISABLED;
  return env;
}

async function launch(dataDir) {
  const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(dataDir), timeout: 45000 });
  const page = await app.firstWindow({ timeout: 25000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('#noteInput', { timeout: 15000 });
  await page.waitForTimeout(400);
  return { app, page, errors };
}

async function noteTexts(page) {
  return page.locator('.note-text').evaluateAll((els) => els.map((e) => e.textContent.trim()));
}
async function stockTexts(page) {
  return page.locator('.stock-item').evaluateAll((els) => els.map((e) => e.dataset.name + ':' + e.dataset.count));
}
async function waitFor(fn, label, timeout = 7000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return;
    await sleep(150);
  }
  throw new Error('TIMEOUT waiting for ' + label);
}

(async () => {
  console.log('▶ cloud merge unit checks');
  const t1 = '2026-12-23T10:00:00.000Z';
  const t2 = '2026-12-23T10:05:00.000Z';
  const left = {
    notes: [{ id: 'n1', text: 'old', date: '2026-12-23', updatedAt: t1, doneOn: ['2026-12-22'] },
            { id: 'n2', text: 'keep', date: '2026-12-23', updatedAt: t1, doneOn: [] }],
    inventory: [{ id: 's1', name: 'パン', count: 1, updatedAt: t1 }],
    settings: { skin: 'night', bounds: { x: 10 } },
    tombstones: [],
  };
  const right = {
    notes: [{ id: 'n1', text: 'new', date: '2026-12-23', updatedAt: t2, doneOn: ['2026-12-23'] }],
    inventory: [],
    settings: { skin: 'mint', bounds: { x: 999 } },
    tombstones: [{ id: 'n2', kind: 'note', deletedAt: t2 }],
  };
  const merged = cloud.mergeData(left, right);
  assert.strictEqual(merged.notes.find((n) => n.id === 'n1').text, 'new');
  assert.deepStrictEqual(merged.notes.find((n) => n.id === 'n1').doneOn, ['2026-12-22', '2026-12-23']);
  assert.strictEqual(merged.notes.some((n) => n.id === 'n2'), false, 'tombstone removes deleted note');
  assert.strictEqual(merged.settings.skin, 'mint');
  assert.strictEqual(merged.settings.bounds.x, 10, 'local bounds must win');
  ok('合并按 updatedAt 取新、Done 记录取并集、墓碑传播删除、窗口位置不跨设备');

  // Monotonic revision beats wall-clock, so a computer with a slightly slow clock
  // does not lose its edits on every merge.
  const revLeft = { notes: [{ id: 'x', text: 'rev-12', date: '2026-12-23', updatedAt: '2026-12-23T09:00:00.000Z', rev: 12, doneOn: [] }], settings: {}, tombstones: [] };
  const revRight = { notes: [{ id: 'x', text: 'rev-11', date: '2026-12-23', updatedAt: '2026-12-23T10:00:00.000Z', rev: 11, doneOn: [] }], settings: {}, tombstones: [] };
  assert.strictEqual(cloud.mergeData(revLeft, revRight).notes[0].text, 'rev-12');
  ok('单调递增修订号优先于系统时间，避免两台时钟偏差导致单向覆盖');

  // Reloading an external cloud update must not immediately rewrite the file
  // (that extra write is what makes OneDrive emit conflict copies), and folded
  // conflict copies must be cleaned up.
  const unitDir = path.join(base, 'unit-store');
  const unitCloud = path.join(unitDir, 'cloud');
  fs.mkdirSync(unitCloud, { recursive: true });
  const unitFile = path.join(unitCloud, 'hibi-data.json');
  const unitStore = new Store(unitDir, unitFile, unitCloud);
  const externalText = JSON.stringify({
    version: 1, seeded: true, lastBriefDate: '',
    notes: [{ id: 'ext-1', text: '另一台的新便签', date: '2026-12-23', createdAt: t1, updatedAt: t2, doneOn: [], rev: 50 }],
    inventory: [], settings: { skin: 'mint', bounds: null }, tombstones: [],
  }, null, 2);
  cloud.writeSyncedFile(unitFile, externalText);
  const extMtime = fs.statSync(unitFile).mtimeMs;
  const reload = unitStore.reloadFromDisk();
  assert.strictEqual(reload.changed, true);
  assert.strictEqual(fs.readFileSync(unitFile, 'utf8'), externalText, 'external update must not be rewritten back');
  assert.strictEqual(fs.statSync(unitFile).mtimeMs, extMtime, 'no redundant write-back');
  assert.strictEqual(fs.readdirSync(unitCloud).filter((n) => n.includes('.tmp-')).length, 0, 'in-place write leaves no tmp file');
  const conflictCopy = path.join(unitCloud, 'hibi-data-HONOR16.json');
  fs.writeFileSync(conflictCopy, JSON.stringify({
    version: 1, seeded: true, notes: [{ id: 'ext-2', text: '冲突副本便签', date: '2026-12-23', createdAt: t1, updatedAt: t2, doneOn: [], rev: 51 }],
    inventory: [], settings: {}, tombstones: [],
  }, null, 2));
  unitStore.reloadFromDisk();
  assert.strictEqual(fs.existsSync(conflictCopy), false, 'folded conflict copy is removed');
  assert.ok(unitStore.data.notes.some((n) => n.text === '冲突副本便签'));
  ok('外部更新不回写、冲突副本合并后自动清理（避免 OneDrive 反复冲突）');

  // Regression: deleting a note created by the other computer at a higher rev
  // must produce a yet-higher tombstone rev, so the other computer does NOT
  // treat the note as newer and resurrect it. Reproduces "删除同步不过去".
  const revDir = path.join(base, 'rev-store');
  const revCloud = path.join(revDir, 'cloud');
  fs.mkdirSync(revCloud, { recursive: true });
  const revFile = path.join(revCloud, 'hibi-data.json');
  const pcB = new Store(revDir, revFile, revCloud);
  const pcA = new Store(revDir, revFile, revCloud);
  for (let i = 0; i < 12; i++) {
    const tmp = pcB.addNote({ text: 'tmp' + i, date: '2026-12-23' });
    pcB.deleteNote(tmp.note.id);
  }
  const remoteNote = pcB.addNote({ text: '你好', date: '2026-12-23' });
  assert.ok(remoteNote.note.rev > 20);
  // A has reloaded the note but its in-memory global rev is stale relative to
  // remote edits; deleting must still outrank the note on both machines.
  pcA.reloadFromDisk();
  pcA.deleteNote(remoteNote.note.id);
  const delTombstone = pcA.data.tombstones.slice(-1)[0];
  assert.ok(delTombstone.rev > remoteNote.note.rev, 'delete tombstone rev must exceed the note rev');
  pcA.addNote({ text: 'abc', date: '2026-12-23' });
  pcB.reloadFromDisk();
  assert.strictEqual(pcB.data.notes.some((n) => n.text === '你好'), false, 'deleted note must not resurrect on the other machine');
  assert.ok(pcB.data.notes.some((n) => n.text === 'abc'), 'subsequent new note still syncs');
  assert.ok(cloud.mergeData(pcB.data, cloud.readJson(revFile)).rev >= delTombstone.rev, 'global rev propagates through merges');
  ok('高 rev 远端便签在本机删除后不再复活，且后续新增正常同步');

  // Pre-seed both machines with identical cloud config pointing to one shared folder.
  const cfg = { mode: 'cloud', provider: 'onedrive', cloudDir };
  cloud.writeCloudConfig(dirA, cfg);
  cloud.writeCloudConfig(dirB, cfg);
  fs.writeFileSync(path.join(cloudDir, 'hibi-data.json'), JSON.stringify({
    version: 1, seeded: true, lastBriefDate: '',
    notes: [{ id: 'seed-note', text: '云端初始便签', date: '2026-12-23', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneOn: [] }],
    inventory: [], settings: { skin: 'night', bounds: null }, tombstones: [],
  }, null, 2));

  console.log('▶ launch two instances sharing ' + cloudDir);
  let A = await launch(dirA);
  let B = await launch(dirB);
  assert.strictEqual(await A.page.evaluate(() => window.hibi.syncStatus().then((s) => s.enabled)), true);
  assert.strictEqual(await B.page.evaluate(() => window.hibi.syncStatus().then((s) => s.enabled)), true);
  ok('两台实例均识别到云数据目录');

  // A -> B
  const textA = 'A 电脑写的便签';
  await A.page.evaluate((t) => window.hibi.addNote({ text: t, date: '2026-12-23' }), textA);
  await waitFor(async () => (await noteTexts(B.page)).includes(textA), 'B sees note from A');
  ok('A 新增便签，B 自动刷新显示（无需重启）');

  // B -> A (note + stock)
  const textB = 'B 电脑写的便签';
  await B.page.evaluate((t) => window.hibi.addNote({ text: t, date: '2026-12-23' }), textB);
  await B.page.evaluate(() => window.hibi.addStock('パン', '2026-12-30'));
  await B.page.click('#tabStock');
  await waitFor(async () => (await noteTexts(A.page)).includes(textB), 'A sees note from B');
  await A.page.click('#tabStock');
  await waitFor(async () => (await stockTexts(A.page)).some((s) => s.startsWith('パン:')), 'A sees stock from B');
  ok('B 新增便签和存货，A 自动刷新显示');

  // Delete propagation A -> B
  const bNotes = await B.page.evaluate(() => window.hibi.getState().then((s) => s.notes));
  const noteFromB = bNotes.find((n) => n.text === textB);
  await A.page.evaluate((id) => window.hibi.deleteNote(id), noteFromB.id);
  await waitFor(async () => !(await noteTexts(B.page)).includes(textB), 'B removes note deleted on A');
  ok('A 删除便签，B 同步消失（不会复活）');

  // Delete propagation B -> A
  const aStock = await A.page.evaluate(() => window.hibi.getState().then((s) => s.inventory));
  const bread = aStock.find((s) => s.name === 'パン');
  await B.page.evaluate((id) => window.hibi.removeStock(id), bread.id);
  await waitFor(async () => !(await stockTexts(A.page)).some((s) => s.startsWith('パン:')), 'A removes stock deleted on B');
  ok('B 删除存货，A 同步消失');

  // Recurring Done / undo Done propagation across machines
  const rep = await A.page.evaluate(() => window.hibi.addNote({ text: '每天早上泡发黑木耳', date: '2026-12-23', repeat: 'daily' }));
  await waitFor(async () => (await noteTexts(B.page)).includes('每天早上泡发黑木耳'), 'B sees recurring note');
  await A.page.evaluate((id) => window.hibi.completeOccurrence(id, '2026-12-23'), rep.note.id);
  await waitFor(async () => (await B.page.evaluate((id) => window.hibi.getState().then((s) => {
    const n = s.notes.find((x) => x.id === id);
    return n && n.doneOn.includes('2026-12-23');
  }), rep.note.id)), 'B sees Done check-off');
  await B.page.evaluate((id) => window.hibi.uncompleteOccurrence(id, '2026-12-23'), rep.note.id);
  await waitFor(async () => (await A.page.evaluate((id) => window.hibi.getState().then((s) => {
    const n = s.notes.find((x) => x.id === id);
    return n && !n.doneOn.includes('2026-12-23');
  }), rep.note.id)), 'A sees undone check-off');
  ok('定期便签的 Done 与撤销 Done 都能双向同步');

  // Settings sync without moving the window
  await A.page.evaluate(() => window.hibi.updateSettings({ skin: 'mint' }));
  await waitFor(async () => (await B.page.evaluate(() => window.hibi.getState().then((s) => s.settings.skin))) === 'mint', 'B sees skin from A');
  ok('设置（皮肤）也能同步，且各自窗口位置不受影响');

  // Conflict copy from a cloud provider (e.g. "hibi-data (1).json")
  const copyData = {
    version: 1, seeded: true, lastBriefDate: '',
    notes: [{ id: 'copy-note', text: '冲突副本里救回的便签', date: '2026-12-23', updatedAt: new Date().toISOString(), doneOn: [] }],
    inventory: [], settings: {}, tombstones: [],
  };
  fs.writeFileSync(path.join(cloudDir, 'hibi-data (1).json'), JSON.stringify(copyData, null, 2));
  await A.page.click('#tabNotes');
  await B.page.click('#tabNotes');
  await waitFor(async () => (await noteTexts(A.page)).includes('冲突副本里救回的便签'), 'A folds conflict copy', 9000);
  await waitFor(async () => (await noteTexts(B.page)).includes('冲突副本里救回的便签'), 'B folds conflict copy', 9000);
  ok('云盘产生的冲突副本自动合并回两台，不丢内容');

  // Restart B and verify persistence
  await B.app.close();
  B = await launch(dirB);
  assert.ok((await noteTexts(B.page)).includes(textA));
  assert.ok((await noteTexts(B.page)).includes('冲突副本里救回的便签'));
  ok('重启后云数据完整保留');

  // Disable sync on B -> falls back to local data file
  const off = await B.page.evaluate(() => window.hibi.syncToggle(false));
  assert.strictEqual(off.ok, true);
  assert.strictEqual(off.enabled, false);
  assert.strictEqual(cloud.readCloudConfig(dirB), null);
  assert.ok(fs.existsSync(path.join(dirB, 'hibi-data.json')));
  ok('关闭同步后数据回落到本地文件');

  assert.deepStrictEqual(A.errors, [], 'A console errors');
  assert.deepStrictEqual(B.errors, [], 'B console errors');
  ok('无渲染层报错');

  await A.app.close();
  await B.app.close();
  console.log('\nALL ' + results.length + ' SYNC CHECKS PASSED');
})().catch((err) => {
  console.error('✗ ' + err.stack);
  process.exit(1);
});
