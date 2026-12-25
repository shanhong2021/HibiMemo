'use strict';

// Cloud data directory support.
// Only hibi-data.json lives in the cloud folder; Electron caches, TTS audio cache
// and Chromium state stay in the local userData folder so nothing bulky is synced.

const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_FILE = 'hibi-data.json';
const CONFIG_FILE = 'cloud-config.json';
const TOMBSTONE_LIMIT = 120;
const TOMBSTONE_DAYS = 90;

function sha1(text) {
  return require('crypto').createHash('sha1').update(text).digest('hex');
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

// OneDrive treats "create tmp + rename over existing" as a delete/create pair,
// which makes it emit conflict copies ("hibi-data-PCNAME.json") when the other
// computer edited the same file. For the cloud-synced payload, write in place
// instead so OneDrive sees a simple content update. Fall back to atomic rename
// only if the in-place write hits a lock.
function writeSyncedFile(file, text) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const fd = fs.openSync(file, 'r+');
    try {
      fs.ftruncateSync(fd, 0);
      fs.writeSync(fd, text, 0, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    return 'inplace';
  } catch (_) {
    atomicWrite(file, text);
    return 'atomic';
  }
}

function readJson(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

function findOneDriveDir() {
  const candidates = [
    process.env.ONEDRIVE,
    process.env.ONEDRIVE_CONSUMER,
    process.env.ONEDRIVECONSUMER,
    process.env.OneDriveCommercial,
    path.join(os.homedir(), 'OneDrive'),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isDirectory() && path.basename(c).toLowerCase() === 'onedrive') {
        return path.resolve(c);
      }
    } catch (_) { /* try next */ }
  }
  return null;
}

function readCloudConfig(localDataDir) {
  return readJson(path.join(localDataDir, CONFIG_FILE));
}

function writeCloudConfig(localDataDir, cfg) {
  if (cfg) atomicWrite(path.join(localDataDir, CONFIG_FILE), JSON.stringify(cfg, null, 2));
  else {
    try { fs.unlinkSync(path.join(localDataDir, CONFIG_FILE)); } catch (_) { /* ignore */ }
  }
}

function resolveDataFile(localDataDir, opts) {
  const options = opts || {};
  const localFile = path.join(localDataDir, DATA_FILE);
  if (options.disableCloud || process.env.HIBI_DISABLE_CLOUD === '1') {
    return { file: localFile, cloudDir: null, config: null };
  }
  const cfg = readCloudConfig(localDataDir);
  if (cfg && cfg.mode === 'cloud' && typeof cfg.cloudDir === 'string' && cfg.cloudDir) {
    const cloudDir = path.resolve(cfg.cloudDir);
    try {
      if (fs.statSync(cloudDir).isDirectory()) {
        return { file: path.join(cloudDir, DATA_FILE), cloudDir, config: cfg };
      }
    } catch (_) { /* fall back to local */ }
  }
  return { file: localFile, cloudDir: null, config: cfg };
}

function cleanTombstones(list) {
  if (!Array.isArray(list)) return [];
  const cutoff = Date.now() - TOMBSTONE_DAYS * 86400000;
  const byId = new Map();
  for (const t of list) {
    if (!t || typeof t.id !== 'string' || !t.id) continue;
    const kind = ['stock', 'done', 'shopping', 'aiTask'].includes(t.kind) ? t.kind : 'note';
    const deletedAt = Date.parse(t.deletedAt);
    if (!Number.isFinite(deletedAt) || deletedAt < cutoff) continue;
    const key = kind + ':' + t.id;
    const prev = byId.get(key);
    const rev = Number.isFinite(Number(t.rev)) ? Number(t.rev) : 0;
    const prevRev = prev && Number.isFinite(Number(prev.rev)) ? Number(prev.rev) : 0;
    const prevTime = prev ? (typeof prev.deletedAt === 'number' ? prev.deletedAt : Date.parse(prev.deletedAt) || 0) : 0;
    const newer = rev ? (rev > prevRev || (!prevRev && deletedAt > prevTime)) : deletedAt > prevTime;
    if (!prev || newer) {
      const out = { id: t.id, kind, deletedAt: new Date(deletedAt).toISOString() };
      if (rev) out.rev = rev;
      byId.set(key, out);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (Date.parse(a.deletedAt) || 0) - (Date.parse(b.deletedAt) || 0))
    .slice(-TOMBSTONE_LIMIT);
}

// True when an item was edited *after* a delete tombstone (i.e. a restore).
// Revisions take priority over wall-clock time; on equal revisions the delete
// wins, because a deletion and a same-revision edit can only come from two
// branches that diverged, and dropping the item is the safe direction.
function isNewerThanTombstone(item, ts, tRev) {
  if (!item) return false;
  const itemRev = Number(item.rev) || 0;
  if (itemRev || tRev) return itemRev > tRev;
  return (Date.parse(item.updatedAt) || 0) > ts;
}

function maxRev(data) {
  if (!data || typeof data !== 'object') return 0;
  let max = Number(data.rev) || 0;
  for (const list of [data.notes, data.inventory, data.shoppingList, data.aiTasks]) {
    for (const item of Array.isArray(list) ? list : []) {
      max = Math.max(max, Number(item && item.rev) || 0);
    }
  }
  for (const t of Array.isArray(data.tombstones) ? data.tombstones : []) {
    max = Math.max(max, Number(t && t.rev) || 0);
  }
  return max;
}

function newestTimestamp(list) {
  let max = 0;
  for (const item of Array.isArray(list) ? list : []) {
    const t = Date.parse(item && item.updatedAt);
    if (Number.isFinite(t) && t > max) max = t;
  }
  return max;
}

function mergeById(aList, bList, tombstones, kind) {
  const byId = new Map();
  const deleted = new Map();
  for (const t of tombstones) {
    if (t.kind !== kind) continue;
    const ts = typeof t.deletedAt === 'number' ? t.deletedAt : (Date.parse(t.deletedAt) || 0);
    const rev = Number(t.rev) || 0;
    const prev = deleted.get(t.id);
    if (!prev || rev > prev.rev || (rev === prev.rev && ts > prev.ts)) {
      deleted.set(t.id, { ts, rev });
    }
  }
  const put = (item) => {
    if (!item || typeof item.id !== 'string') return;
    const prev = byId.get(item.id);
    if (!prev) { byId.set(item.id, Object.assign({}, item)); return; }
    const tNew = Date.parse(item.updatedAt) || 0;
    const tOld = Date.parse(prev.updatedAt) || 0;
    const rNew = Number.isFinite(Number(item.rev)) ? Number(item.rev) : 0;
    const rOld = Number.isFinite(Number(prev.rev)) ? Number(prev.rev) : 0;
    // Monotonic revision wins over wall-clock time so two computers with slightly
    // different system clocks cannot make one side's edits always lose.
    const newer = (rNew || rOld) ? (rNew >= rOld && (rNew !== rOld || tNew >= tOld)) : tNew >= tOld;
    const winner = newer ? Object.assign({}, prev, item) : Object.assign({}, item, prev);
    // Occurrence check-offs are additive: two machines ticking off different days
    // must both survive a merge.
    if (kind === 'note') {
      const a = Array.isArray(prev.doneOn) ? prev.doneOn : [];
      const b = Array.isArray(item.doneOn) ? item.doneOn : [];
      winner.doneOn = Array.from(new Set(a.concat(b))).sort().slice(-80);
    }
    winner.updatedAt = new Date(Math.max(tNew, tOld)).toISOString();
    if (rNew || rOld) winner.rev = Math.max(rNew, rOld);
    byId.set(item.id, winner);
  };
  for (const it of Array.isArray(aList) ? aList : []) put(it);
  for (const it of Array.isArray(bList) ? bList : []) put(it);
  for (const [id, t] of deleted) {
    const cur = byId.get(id);
    if (cur && !isNewerThanTombstone(cur, t.ts, t.rev)) byId.delete(id);
  }
  return Array.from(byId.values());
}

function mergeSettings(a, b, aTime, bTime) {
  const newer = bTime > aTime ? b : a;
  const older = bTime > aTime ? a : b;
  const out = Object.assign({}, older || {}, newer || {});
  // Window position belongs to this machine, never to the other screen.
  out.bounds = a && a.bounds ? a.bounds : null;
  return out;
}

// Merge two store payloads. `local` is always the current machine's data,
// so local window bounds win and remote settings never move the window.
function mergeData(local, remote) {
  const a = local && typeof local === 'object' ? local : {};
  const b = remote && typeof remote === 'object' ? remote : {};
  const tombstones = cleanTombstones((a.tombstones || []).concat(b.tombstones || []));
  const notes = mergeById(a.notes, b.notes, tombstones, 'note');
  const inventory = mergeById(a.inventory, b.inventory, tombstones, 'stock');
  const shoppingList = mergeById(a.shoppingList, b.shoppingList, tombstones, 'shopping');
  const aiTasks = mergeById(a.aiTasks, b.aiTasks, tombstones, 'aiTask');
  // A restore (newer revision) supersedes an older delete tombstone; drop it so
  // it cannot reappear on a later merge.
  const effectiveTombstones = tombstones.filter((t) => {
    if (t.kind === 'done') return true;
    const list = t.kind === 'note' ? notes : t.kind === 'shopping' ? shoppingList : t.kind === 'aiTask' ? aiTasks : inventory;
    const item = list.find((x) => x.id === t.id);
    if (!item) return true;
    const ts = typeof t.deletedAt === 'number' ? t.deletedAt : (Date.parse(t.deletedAt) || 0);
    const tRev = Number.isFinite(Number(t.rev)) ? Number(t.rev) : 0;
    return !isNewerThanTombstone(item, ts, tRev);
  });
  // Un-ticking a recurring occurrence is a delete of a doneOn entry; propagate it
  // with a tombstone so the other machine doesn't merge the old check-off back.
  const doneDeleted = new Map();
  for (const t of effectiveTombstones) {
    if (t.kind !== 'done') continue;
    doneDeleted.set(t.id, {
      ts: typeof t.deletedAt === 'number' ? t.deletedAt : (Date.parse(t.deletedAt) || 0),
      rev: Number.isFinite(Number(t.rev)) ? Number(t.rev) : 0,
    });
  }
  for (const n of notes) {
    if (!Array.isArray(n.doneOn) || !doneDeleted.size) continue;
    n.doneOn = n.doneOn.filter((d) => {
      const t = doneDeleted.get(n.id + ':' + d);
      return !t || isNewerThanTombstone(n, t.ts, t.rev);
    });
  }
  const aTime = Math.max(newestTimestamp(a.notes), newestTimestamp(a.inventory), newestTimestamp(a.shoppingList), newestTimestamp(a.aiTasks));
  const bTime = Math.max(newestTimestamp(b.notes), newestTimestamp(b.inventory), newestTimestamp(b.shoppingList), newestTimestamp(b.aiTasks));
  // Settings have their own timestamp: changing the skin must not depend on
  // whether a note happened to be edited more recently on one machine.
  const sa = Date.parse(a.settingsUpdatedAt) || aTime;
  const sb = Date.parse(b.settingsUpdatedAt) || bTime;
  const settings = mergeSettings(a.settings, b.settings, sa, sb);
  const lastBriefDate = String(a.lastBriefDate || '') > String(b.lastBriefDate || '')
    ? String(a.lastBriefDate || '')
    : String(b.lastBriefDate || '');
  const merged = {
    version: 1,
    seeded: Boolean(a.seeded) || Boolean(b.seeded) || notes.length > 0 || inventory.length > 0 || shoppingList.length > 0 || aiTasks.length > 0,
    lastBriefDate,
    settingsUpdatedAt: new Date(Math.max(sa, sb) || Date.now()).toISOString(),
    notes,
    inventory,
    shoppingList,
    aiTasks,
    settings,
    tombstones: effectiveTombstones,
  };
  // Propagate the global revision so neither side ever bumps to a revision
  // smaller than an item or tombstone it just merged from the other machine.
  merged.rev = Math.max(maxRev(a), maxRev(b), maxRev(merged));
  return merged;
}

function addTombstone(data, kind, id, rev) {
  if (!data || typeof id !== 'string' || !id) return;
  if (!Array.isArray(data.tombstones)) data.tombstones = [];
  const t = { id, kind, deletedAt: new Date().toISOString() };
  if (Number.isFinite(Number(rev)) && Number(rev) > 0) t.rev = Number(rev);
  data.tombstones.push(t);
  data.tombstones = cleanTombstones(data.tombstones);
}

// OneDrive / other cloud clients create conflict copies with names like
// "hibi-data (1).json" or "hibi-data-PCNAME.json". Detect them so the caller
// can merge them back instead of silently ignoring newer notes.
function findConflictCopies(cloudDir) {
  if (!cloudDir) return [];
  try {
    return fs.readdirSync(cloudDir)
      .filter((n) => /^hibi-data.*\.json$/i.test(n) && n.toLowerCase() !== DATA_FILE && !n.includes('.tmp-'))
      .map((n) => path.join(cloudDir, n))
      .filter((p) => {
        try { return fs.statSync(p).isFile(); } catch (_) { return false; }
      });
  } catch (_) {
    return [];
  }
}

function enableCloudSync(localDataDir, cloudDir) {
  const dir = path.resolve(cloudDir);
  fs.mkdirSync(dir, { recursive: true });
  const localFile = path.join(localDataDir, DATA_FILE);
  const cloudFile = path.join(dir, DATA_FILE);
  const localData = readJson(localFile);
  const cloudData = readJson(cloudFile);
  let merged = null;
  if (localData && cloudData) merged = mergeData(localData, cloudData);
  else if (localData) merged = localData;
  else if (cloudData) merged = cloudData;
  if (merged) atomicWrite(cloudFile, JSON.stringify(merged, null, 2));
  const cfg = { mode: 'cloud', provider: 'onedrive', cloudDir: dir, enabledAt: new Date().toISOString() };
  writeCloudConfig(localDataDir, cfg);
  return { file: cloudFile, cloudDir: dir, config: cfg, mergedBoth: Boolean(localData && cloudData) };
}

function disableCloudSync(localDataDir) {
  const cfg = readCloudConfig(localDataDir);
  const cloudFile = cfg && cfg.cloudDir ? path.join(cfg.cloudDir, DATA_FILE) : null;
  const localFile = path.join(localDataDir, DATA_FILE);
  const localData = readJson(localFile);
  const cloudData = cloudFile ? readJson(cloudFile) : null;
  if (cloudData) {
    const merged = localData ? mergeData(localData, cloudData) : cloudData;
    atomicWrite(localFile, JSON.stringify(merged, null, 2));
  }
  writeCloudConfig(localDataDir, null);
  return { file: localFile, cloudDir: null, config: null };
}

module.exports = {
  DATA_FILE,
  CONFIG_FILE,
  sha1,
  atomicWrite,
  writeSyncedFile,
  readJson,
  findOneDriveDir,
  readCloudConfig,
  writeCloudConfig,
  resolveDataFile,
  cleanTombstones,
  isNewerThanTombstone,
  maxRev,
  mergeData,
  addTombstone,
  findConflictCopies,
  enableCloudSync,
  disableCloudSync,
};
