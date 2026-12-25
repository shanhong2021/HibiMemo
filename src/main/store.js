'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cloud = require('./cloud');

const SKINS = ['cream', 'sakura', 'mint', 'night'];
const VOICE_LANGS = ['auto', 'zh', 'ja', 'en'];
const PIN_MODES = ['desktop', 'front'];
const STOCK_VOICE_LANGS = ['auto', 'zh', 'ja'];
const TTS_VOICES = ['cute', 'shin', 'xiaoxiao', 'xiaoyi', 'nanami', 'system'];
const REMINDER_LANG_VERSION = 2;
const DEFAULT_BRAND_SUB = '冰箱便签';
const BRAND_SUB_MAX = 10;
const REPEAT_RULES = ['daily', 'weekly', 'monthly', 'monthly-last', 'yearly'];
const DONE_ON_LIMIT = 80;
const SHOPPING_AUTO_MAX = 3; // stock count <= 3 is automatically added to the shopping list
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_SETTINGS = Object.freeze({
  skin: 'night',          // night = dark glass, fits dark wallpapers best
  transparency: 42,       // 0 = solid paper, 100 = fully transparent skin (text stays)
  baseTextColor: null,    // null = follow skin ink
  accentColor: null,      // null = follow skin accent (buttons: 自动 / 今日 / 昨日 / 贴上 …)
  voiceLang: 'auto',
  pinMode: 'front',       // front = always on top (visible right away), desktop = pinned under normal windows
  openAtLogin: false,
  stockVoice: true,       // speak a reminder when a stock item drops to 1 or 0
  stockVoiceLang: 'ja',   // food reminders default to Japanese (names are usually Japanese); zh / auto also available
  reminderLangVersion: REMINDER_LANG_VERSION, // v2: legacy 'auto' is migrated to the Japanese default once
  ttsVoice: 'cute',       // reminder voice: cute (ja childlike) / xiaoxiao / xiaoyi / nanami (neural) or system (SAPI)
  brandSub: DEFAULT_BRAND_SUB, // editable subtitle next to HibiMemo in the top-left pill
  morningBrief: true,     // read today's to-dos and low stock aloud on the first morning launch
  weatherBrief: true,     // also read local weather at the end of the morning briefing (needs network)
  calendarOpen: false,    // calendar starts folded to a slim bar so the to-dos stay in front
  calMode: 'jp',          // 'jp' = Japanese calendar, 'cn' = Chinese almanac
  bounds: null,
});

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dateKey(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function isValidDateKey(key) {
  if (typeof key !== 'string' || !DATE_RE.test(key)) return false;
  const p = key.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2]);
  return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2];
}

function cleanColor(value) {
  if (value === null || value === undefined || value === '' || value === 'auto') return null;
  if (typeof value !== 'string' || !HEX_RE.test(value.trim())) return undefined;
  return value.trim().toLowerCase();
}

// Top-left subtitle ("冰箱便签" by default). Anything unusable or empty falls back to the default.
function cleanBrandSub(value) {
  if (typeof value !== 'string') return DEFAULT_BRAND_SUB;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return DEFAULT_BRAND_SUB;
  return Array.from(text).slice(0, BRAND_SUB_MAX).join('');
}

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, 600);
}

function cleanStockName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 20);
}

function cleanExpiry(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return isValidDateKey(v) ? v : null;
}

function cleanRepeat(value) {
  if (value === null || value === undefined || value === '' || value === 'none') return null;
  return typeof value === 'string' && REPEAT_RULES.includes(value) ? value : null;
}

function cleanRepeatDay(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
}

function cleanRepeatWeekday(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
}

// Dates on which a recurring task was ticked off (kept sorted, de-duplicated, recent only).
function cleanDoneOn(value) {
  if (!Array.isArray(value)) return [];
  const uniq = Array.from(new Set(value.filter((k) => isValidDateKey(k)))).sort();
  return uniq.slice(-DONE_ON_LIMIT);
}

function clampStockCount(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(999, n));
}

class Store {
  constructor(dataDir, filePath, cloudDir) {
    this.dataDir = dataDir;
    this.cloudDir = cloudDir || null;
    this.file = filePath || path.join(dataDir, 'hibi-data.json');
    this._lastWrittenHash = '';
    this.data = this._load();
    if (!this.data.seeded) {
      this._seed();
    }
    // Upgrade older data files (and freshly seeded ones) so stock <= 3 is listed.
    // Idempotent: hidden auto entries stay hidden on restart.
    if (this._syncAutoShopping()) this._save();
    this._lastWrittenHash = this.getDiskHash();
  }

  _defaults() {
    return {
      version: 1,
      seeded: false,
      lastBriefDate: '',
      notes: [],
      inventory: [],
      shoppingList: [],
      aiTasks: [],
      settings: Object.assign({}, DEFAULT_SETTINGS),
      tombstones: [],
    };
  }

  _load() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
    } catch (_) { /* ignore */ }

    if (!fs.existsSync(this.file)) {
      return this._defaults();
    }

    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') throw new Error('bad data');
      return this._sanitizeData(parsed);
    } catch (err) {
      // Keep the broken file aside, then start fresh.
      try {
        const backup = this.file + '.corrupt-' + Date.now();
        fs.copyFileSync(this.file, backup);
      } catch (_) { /* ignore */ }
      return this._defaults();
    }
  }

  _sanitizeData(parsed) {
    const base = this._defaults();
    if (!parsed || typeof parsed !== 'object') return base;
    Object.assign(base, parsed);
    base.settings = this._sanitizeSettings(Object.assign({}, base.settings || {}), parsed.settings || {});
    if (!Array.isArray(base.notes)) base.notes = [];
    const seen = new Set();
    base.notes = base.notes
      .map((n) => this._sanitizeLoadedNote(n))
      .filter((n) => {
        if (!n || seen.has(n.id)) return false;
        seen.add(n.id);
        return true;
      });
    base.seeded = Boolean(parsed.seeded) || base.notes.length > 0;
    base.version = 1;
    base.lastBriefDate = typeof parsed.lastBriefDate === 'string' && isValidDateKey(parsed.lastBriefDate) ? parsed.lastBriefDate : '';
    base.settingsUpdatedAt = typeof parsed.settingsUpdatedAt === 'string' && Number.isFinite(Date.parse(parsed.settingsUpdatedAt))
      ? parsed.settingsUpdatedAt : '';
    if (Array.isArray(parsed.inventory)) {
      const seenStock = new Set();
      base.inventory = parsed.inventory
        .map((it) => this._sanitizeLoadedStock(it))
        .filter((it) => {
          if (!it || seenStock.has(it.id)) return false;
          seenStock.add(it.id);
          return true;
        });
    } else {
      base.inventory = [];
    }
    if (Array.isArray(parsed.shoppingList)) {
      const seenShop = new Set();
      base.shoppingList = parsed.shoppingList
        .map((it) => this._sanitizeLoadedShopping(it))
        .filter((it) => {
          if (!it || seenShop.has(it.id)) return false;
          seenShop.add(it.id);
          return true;
        });
    } else {
      base.shoppingList = [];
    }
    if (Array.isArray(parsed.aiTasks)) {
      const seenAi = new Set();
      base.aiTasks = parsed.aiTasks
        .map((it) => this._sanitizeLoadedAiTask(it))
        .filter((it) => {
          if (!it || seenAi.has(it.id)) return false;
          seenAi.add(it.id);
          return true;
        });
    } else {
      base.aiTasks = [];
    }
    base.tombstones = cloud.cleanTombstones(parsed.tombstones);
    return base;
  }

  _sanitizeLoadedNote(n) {
    if (!n || typeof n !== 'object') return null;
    const text = cleanText(n.text);
    if (!text) return null;
    if (!isValidDateKey(n.date)) return null;
    const color = cleanColor(n.color);
    const created = Date.parse(n.createdAt);
    const updated = Date.parse(n.updatedAt);
    const repeat = cleanRepeat(n.repeat);
    return {
      id: typeof n.id === 'string' && n.id ? n.id : crypto.randomUUID(),
      text,
      date: n.date,
      color: color === undefined ? null : color,
      repeat,
      repeatDay: repeat === 'monthly' ? cleanRepeatDay(n.repeatDay) : null,
      repeatWeekday: repeat === 'weekly' ? cleanRepeatWeekday(n.repeatWeekday) : null,
      doneOn: repeat ? cleanDoneOn(n.doneOn) : [],
      createdAt: new Date(Number.isFinite(created) ? created : Date.now()).toISOString(),
      updatedAt: new Date(Number.isFinite(updated) ? updated : Date.now()).toISOString(),
      rev: Number.isFinite(Number(n.rev)) ? Math.max(0, Math.round(Number(n.rev))) : 0,
    };
  }

  _sanitizeLoadedStock(it) {
    if (!it || typeof it !== 'object') return null;
    const name = cleanStockName(it.name);
    if (!name) return null;
    const created = Date.parse(it.createdAt);
    const updated = Date.parse(it.updatedAt);
    return {
      id: typeof it.id === 'string' && it.id ? it.id : crypto.randomUUID(),
      name,
      count: clampStockCount(it.count),
      expiry: cleanExpiry(it.expiry),
      createdAt: new Date(Number.isFinite(created) ? created : Date.now()).toISOString(),
      updatedAt: new Date(Number.isFinite(updated) ? updated : Date.now()).toISOString(),
      rev: Number.isFinite(Number(it.rev)) ? Math.max(0, Math.round(Number(it.rev))) : 0,
    };
  }

  _sanitizeLoadedShopping(it) {
    if (!it || typeof it !== 'object') return null;
    const name = cleanStockName(it.name);
    if (!name) return null;
    const created = Date.parse(it.createdAt);
    const updated = Date.parse(it.updatedAt);
    return {
      id: typeof it.id === 'string' && it.id ? it.id : crypto.randomUUID(),
      name,
      source: it.source === 'auto' ? 'auto' : 'manual',
      stockId: typeof it.stockId === 'string' && it.stockId ? it.stockId : null,
      hidden: Boolean(it.hidden),
      createdAt: new Date(Number.isFinite(created) ? created : Date.now()).toISOString(),
      updatedAt: new Date(Number.isFinite(updated) ? updated : Date.now()).toISOString(),
      rev: Number.isFinite(Number(it.rev)) ? Math.max(0, Math.round(Number(it.rev))) : 0,
    };
  }

  _sanitizeLoadedAiTask(it) {
    if (!it || typeof it !== 'object') return null;
    const text = cleanText(it.text);
    if (!text) return null;
    const created = Date.parse(it.createdAt);
    const updated = Date.parse(it.updatedAt);
    return {
      id: typeof it.id === 'string' && it.id ? it.id : crypto.randomUUID(),
      text: text.slice(0, 200),
      createdAt: new Date(Number.isFinite(created) ? created : Date.now()).toISOString(),
      updatedAt: new Date(Number.isFinite(updated) ? updated : Date.now()).toISOString(),
      rev: Number.isFinite(Number(it.rev)) ? Math.max(0, Math.round(Number(it.rev))) : 0,
    };
  }

  _sanitizeSettings(incoming, original) {
    const out = Object.assign({}, DEFAULT_SETTINGS);
    const src = incoming || {};
    if (SKINS.includes(src.skin)) out.skin = src.skin;
    if (Number.isFinite(Number(src.transparency))) {
      out.transparency = Math.max(0, Math.min(100, Math.round(Number(src.transparency))));
    }
    const color = cleanColor(src.baseTextColor);
    out.baseTextColor = color === undefined ? null : color;
    const accent = cleanColor(src.accentColor);
    out.accentColor = accent === undefined ? null : accent;
    if (VOICE_LANGS.includes(src.voiceLang)) out.voiceLang = src.voiceLang;
    if (PIN_MODES.includes(src.pinMode)) out.pinMode = src.pinMode;
    out.openAtLogin = Boolean(src.openAtLogin);
    out.stockVoice = src.stockVoice === undefined ? true : Boolean(src.stockVoice);
    // Food reminders now default to Japanese. Old data saved before v2 still says 'auto' (the old
    // default) — move it to 'ja' once; a later explicit choice of 自动 / 中文 is kept as is.
    const legacyAuto = src.stockVoiceLang === 'auto' && Number(src.reminderLangVersion) !== REMINDER_LANG_VERSION;
    if (legacyAuto) out.stockVoiceLang = 'ja';
    else out.stockVoiceLang = STOCK_VOICE_LANGS.includes(src.stockVoiceLang) ? src.stockVoiceLang : 'ja';
    out.reminderLangVersion = REMINDER_LANG_VERSION;
    out.ttsVoice = TTS_VOICES.includes(src.ttsVoice) ? src.ttsVoice : 'cute';
    out.brandSub = cleanBrandSub(src.brandSub);
    out.morningBrief = src.morningBrief === undefined ? true : Boolean(src.morningBrief);
    out.weatherBrief = src.weatherBrief === undefined ? true : Boolean(src.weatherBrief);
    out.calendarOpen = Boolean(src.calendarOpen);
    out.calMode = src.calMode === 'cn' ? 'cn' : 'jp';

    const b = original && original.bounds ? original.bounds : src.bounds;
    if (b && typeof b === 'object') {
      const nums = ['x', 'y', 'width', 'height'].map((k) => Number(b[k]));
      if (nums.every((n) => Number.isFinite(n))) {
        out.bounds = {
          x: Math.round(nums[0]),
          y: Math.round(nums[1]),
          width: Math.max(360, Math.min(680, Math.round(nums[2]))),
          height: Math.max(560, Math.min(1300, Math.round(nums[3]))),
        };
      }
    }
    return out;
  }

  _seed() {
    const forced = process.env.HIBI_TEST_NOW;
    const now = forced && Number.isFinite(Date.parse(forced)) ? new Date(Date.parse(forced)) : new Date();
    const realNow = Date.now();
    const today = dateKey(now);
    const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 18, 30, 0, 0);
    const tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
    const iso = (t) => new Date(t).toISOString();
    // Creation timestamps follow the real clock so seeded notes always predate
    // anything the user adds during a test with a pinned HIBI_TEST_NOW clock.
    const minutesAgo = (m) => iso(realNow - m * 60000);

    this.data.notes = [
      {
        id: crypto.randomUUID(),
        text: '今天 18:00 前，把冰箱里的布丁吃掉 🍮',
        date: today,
        color: null,
        repeat: null,
        repeatDay: null,
        repeatWeekday: null,
        doneOn: [],
        createdAt: minutesAgo(5),
        updatedAt: minutesAgo(5),
      },
      {
        id: crypto.randomUUID(),
        text: '给窗台的小薄荷浇水 🌿',
        date: dateKey(yesterdayDate),
        color: null,
        repeat: null,
        repeatDay: null,
        repeatWeekday: null,
        doneOn: [],
        createdAt: iso(yesterdayDate.getTime()),
        updatedAt: iso(yesterdayDate.getTime()),
      },
      {
        id: crypto.randomUUID(),
        text: '明天出门前，把明信片寄掉 ✉️',
        date: dateKey(tomorrowDate),
        color: null,
        repeat: null,
        repeatDay: null,
        repeatWeekday: null,
        doneOn: [],
        createdAt: minutesAgo(1),
        updatedAt: minutesAgo(1),
      },
    ];
    this.data.inventory = [
      { id: crypto.randomUUID(), name: '纳豆', count: 1, expiry: null, createdAt: minutesAgo(30), updatedAt: minutesAgo(30) },
      { id: crypto.randomUUID(), name: '鸡蛋', count: 3, expiry: null, createdAt: minutesAgo(31), updatedAt: minutesAgo(31) },
      { id: crypto.randomUUID(), name: '牛奶', count: 2, expiry: null, createdAt: minutesAgo(32), updatedAt: minutesAgo(32) },
    ];
    this.data.seeded = true;
    this._save();
  }

  // Monotonic per-item revision. Each mutation bumps the global counter so merge
  // order does not depend on the two computers having perfectly synced clocks.
  _bump() {
    this.data.rev = this._globalRev() + 1;
    return this.data.rev;
  }

  _maxRev() {
    return cloud.maxRev(this.data);
  }

  // Include the cloud file and any conflict copies so a local edit (especially a
  // delete tombstone) always gets a revision higher than everything on the other
  // computer, even if this machine has not reloaded the latest remote change yet.
  _globalRev() {
    let max = Math.max(Number(this.data.rev) || 0, this._maxRev());
    const sources = [cloud.readJson(this.file)];
    if (this.cloudDir) {
      for (const copy of cloud.findConflictCopies(this.cloudDir)) sources.push(cloud.readJson(copy));
    }
    for (const src of sources) {
      if (src) max = Math.max(max, cloud.maxRev(src));
    }
    return max;
  }

  _touch(item, revOverride) {
    const rev = Number.isFinite(revOverride) ? revOverride : this._bump();
    this.data.rev = Math.max(Number(this.data.rev) || 0, rev);
    item.updatedAt = new Date().toISOString();
    item.rev = rev;
    return rev;
  }

  _removeFoldedConflictCopies() {
    if (!this.cloudDir) return;
    for (const copy of cloud.findConflictCopies(this.cloudDir)) {
      try { fs.unlinkSync(copy); } catch (_) { /* ignore transient cloud locks */ }
    }
  }

  // Before writing, fold in anything the other computer (or a cloud conflict copy)
  // has saved since our last read. Deletes travel via tombstones so removing a note
  // on one machine doesn't resurrect it on the other.
  _mergeDiskBeforeSave() {
    const sources = [cloud.readJson(this.file)];
    if (this.cloudDir) {
      for (const copy of cloud.findConflictCopies(this.cloudDir)) sources.push(cloud.readJson(copy));
    }
    let merged = this.data;
    for (const src of sources) {
      if (src) merged = cloud.mergeData(merged, src);
    }
    // Local settings (and this machine's window bounds) win on a local write.
    merged.settings = Object.assign({}, this.data.settings, {
      bounds: this.data.settings.bounds || null,
    });
    merged.settingsUpdatedAt = this.data.settingsUpdatedAt || new Date().toISOString();
    merged.rev = Math.max(Number(this.data.rev) || 0, cloud.maxRev(merged));
    this.data = this._sanitizeData(merged);
  }

  _save() {
    try {
      this._mergeDiskBeforeSave();
      const text = JSON.stringify(this.data, null, 2);
      if (this.cloudDir) cloud.writeSyncedFile(this.file, text);
      else cloud.atomicWrite(this.file, text);
      this._lastWrittenHash = cloud.sha1(text);
      this._removeFoldedConflictCopies();
    } catch (err) {
      // Last resort: try a direct write so a rename lock does not lose data.
      try {
        const text = JSON.stringify(this.data, null, 2);
        fs.writeFileSync(this.file, text, 'utf8');
        this._lastWrittenHash = cloud.sha1(text);
      } catch (err2) {
        console.error('[store] save failed:', err2.message);
      }
    }
  }

  getFilePath() {
    return this.file;
  }

  getDiskHash() {
    try {
      return cloud.sha1(fs.readFileSync(this.file, 'utf8'));
    } catch (_) {
      return '';
    }
  }

  wasOwnWrite(hash) {
    return Boolean(hash) && hash === this._lastWrittenHash;
  }

  // Called by the main-process watcher when the cloud-synced file changes externally.
  reloadFromDisk() {
    const copies = this.cloudDir ? cloud.findConflictCopies(this.cloudDir) : [];
    const sources = [cloud.readJson(this.file)];
    for (const copy of copies) sources.push(cloud.readJson(copy));
    let merged = this.data;
    for (const src of sources) {
      if (src) merged = cloud.mergeData(merged, src);
    }
    merged.settings = Object.assign({}, merged.settings, {
      bounds: this.data.settings.bounds || null,
    });
    merged.rev = Math.max(Number(this.data.rev) || 0, cloud.maxRev(merged));
    merged = this._sanitizeData(merged);
    const before = JSON.stringify(this.data);
    const after = JSON.stringify(merged);
    const changed = before !== after;
    if (changed) this.data = merged;
    // Treat whatever is currently on disk as observed so the watcher does not
    // re-enter on its own read. Do NOT write back just because canonical JSON
    // formatting differs: that extra write is what makes OneDrive emit conflict
    // copies and repeatedly clobber the other computer's updates.
    this._lastWrittenHash = this.getDiskHash();
    // Only persist when we actually folded conflict copies into the main file.
    if (copies.length) {
      try {
        const text = JSON.stringify(this.data, null, 2);
        const want = cloud.sha1(text);
        if (this.getDiskHash() !== want) {
          if (this.cloudDir) cloud.writeSyncedFile(this.file, text);
          else cloud.atomicWrite(this.file, text);
          this._lastWrittenHash = want;
        }
        this._removeFoldedConflictCopies();
      } catch (_) { /* ignore transient cloud locks */ }
    }
    return { changed, state: this.getState() };
  }

  switchFile(filePath, cloudDir) {
    this.file = filePath;
    this.dataDir = path.dirname(filePath);
    this.cloudDir = cloudDir || null;
    this._lastWrittenHash = '';
    const disk = cloud.readJson(this.file);
    if (disk) this.data = this._sanitizeData(cloud.mergeData(disk, this.data));
    const text = JSON.stringify(this.data, null, 2);
    if (this.cloudDir) cloud.writeSyncedFile(this.file, text);
    else cloud.atomicWrite(this.file, text);
    this._lastWrittenHash = cloud.sha1(text);
    this._removeFoldedConflictCopies();
    return this.getState();
  }

  getState() {
    return JSON.parse(JSON.stringify({
      notes: this.data.notes,
      inventory: this.data.inventory,
      shoppingList: this.data.shoppingList || [],
      aiTasks: this.data.aiTasks || [],
      settings: this.data.settings,
      lastBriefDate: this.data.lastBriefDate || '',
    }));
  }

  setLastBriefDate(key) {
    if (!isValidDateKey(key)) return;
    this.data.lastBriefDate = key;
    this._save();
  }

  addNote(input) {
    const text = cleanText(input && input.text);
    if (!text) return { ok: false, error: '便签内容是空的' };
    const date = input && isValidDateKey(input.date) ? input.date : dateKey(new Date());
    const color = cleanColor(input && input.color);
    const repeat = cleanRepeat(input && input.repeat);
    const repeatDay = repeat === 'monthly' ? cleanRepeatDay(input && input.repeatDay) : null;
    const repeatWeekday = repeat === 'weekly' ? cleanRepeatWeekday(input && input.repeatWeekday) : null;
    const now = new Date().toISOString();
    const note = {
      id: crypto.randomUUID(),
      text,
      date,
      color: color === undefined ? null : color,
      repeat,
      repeatDay,
      repeatWeekday,
      doneOn: [],
      createdAt: now,
      updatedAt: now,
      rev: this._bump(),
    };
    this.data.notes.push(note);
    this._save();
    return { ok: true, note: JSON.parse(JSON.stringify(note)) };
  }

  updateNote(id, patch) {
    const note = this.data.notes.find((n) => n.id === id);
    if (!note || !patch || typeof patch !== 'object') return null;
    let changed = false;

    if (Object.prototype.hasOwnProperty.call(patch, 'text')) {
      const text = cleanText(patch.text);
      if (text && text !== note.text) {
        note.text = text;
        changed = true;
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'date') && isValidDateKey(patch.date)) {
      if (note.date !== patch.date) {
        note.date = patch.date;
        changed = true;
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'color')) {
      const color = cleanColor(patch.color);
      if (color !== undefined) {
        const next = color;
        if (note.color !== next) {
          note.color = next;
          changed = true;
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'repeat')) {
      const nextRepeat = cleanRepeat(patch.repeat);
      const nextDay = nextRepeat === 'monthly' ? cleanRepeatDay(patch.repeatDay) : null;
      const nextWeekday = nextRepeat === 'weekly' ? cleanRepeatWeekday(patch.repeatWeekday) : null;
      if ((note.repeat || null) !== nextRepeat || (note.repeatDay || null) !== nextDay || (note.repeatWeekday === undefined ? null : note.repeatWeekday) !== nextWeekday) {
        if ((note.repeat || null) !== nextRepeat) note.doneOn = [];
        note.repeat = nextRepeat;
        note.repeatDay = nextDay;
        note.repeatWeekday = nextWeekday;
        changed = true;
      }
    }
    if (changed) {
      this._touch(note);
      this._save();
    }
    return JSON.parse(JSON.stringify(note));
  }

  // Tick off one occurrence of a recurring task. The template stays so it reminds again next time.
  completeNoteOccurrence(id, occDate) {
    if (!isValidDateKey(occDate)) return null;
    const note = this.data.notes.find((n) => n.id === id);
    if (!note || !cleanRepeat(note.repeat)) return null;
    if (occDate < note.date) return { ok: false, error: '早于定期开始日期' };
    if (!Array.isArray(note.doneOn)) note.doneOn = [];
    const doneKey = id + ':' + occDate;
    const hadTomb = Array.isArray(this.data.tombstones) &&
      this.data.tombstones.some((t) => t.kind === 'done' && t.id === doneKey);
    if (!note.doneOn.includes(occDate) || hadTomb) {
      if (!note.doneOn.includes(occDate)) {
        note.doneOn.push(occDate);
        note.doneOn = cleanDoneOn(note.doneOn);
      }
      this._touch(note);
      if (hadTomb) {
        this.data.tombstones = this.data.tombstones.filter((t) => !(t.kind === 'done' && t.id === doneKey));
      }
      this._save();
    }
    return { ok: true, note: JSON.parse(JSON.stringify(note)) };
  }

  uncompleteNoteOccurrence(id, occDate) {
    if (!isValidDateKey(occDate)) return null;
    const note = this.data.notes.find((n) => n.id === id);
    if (!note) return null;
    if (!Array.isArray(note.doneOn)) note.doneOn = [];
    const idx = note.doneOn.indexOf(occDate);
    if (idx >= 0) {
      note.doneOn.splice(idx, 1);
      const rev = this._touch(note);
      cloud.addTombstone(this.data, 'done', id + ':' + occDate, rev);
      this._save();
    }
    return { ok: true, note: JSON.parse(JSON.stringify(note)) };
  }

  deleteNote(id) {
    const idx = this.data.notes.findIndex((n) => n.id === id);
    if (idx < 0) return null;
    const [note] = this.data.notes.splice(idx, 1);
    cloud.addTombstone(this.data, 'note', id, this._bump());
    this._save();
    return { note: JSON.parse(JSON.stringify(note)), index: idx };
  }

  restoreNote(note, index) {
    const clean = this._sanitizeLoadedNote(note);
    if (!clean) return null;
    const existing = this.data.notes.find((n) => n.id === clean.id);
    if (existing) return JSON.parse(JSON.stringify(existing));
    const at = Math.max(0, Math.min(this.data.notes.length, Number.isFinite(Number(index)) ? Math.round(Number(index)) : this.data.notes.length));
    // Restoring is a newer edit than the delete tombstone, so it wins on merge.
    this._touch(clean);
    this.data.notes.splice(at, 0, clean);
    if (Array.isArray(this.data.tombstones)) {
      this.data.tombstones = this.data.tombstones.filter((t) => !(t.kind === 'note' && t.id === clean.id));
    }
    this._save();
    return JSON.parse(JSON.stringify(clean));
  }

  updateSettings(patch) {
    if (!patch || typeof patch !== 'object') return JSON.parse(JSON.stringify(this.data.settings));
    const candidate = Object.assign({}, this.data.settings);
    const allowed = ['skin', 'transparency', 'baseTextColor', 'accentColor', 'voiceLang', 'pinMode', 'openAtLogin', 'stockVoice', 'stockVoiceLang', 'ttsVoice', 'brandSub', 'morningBrief', 'weatherBrief', 'calendarOpen', 'calMode'];
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) candidate[key] = patch[key];
    }
    candidate.bounds = this.data.settings.bounds;
    this.data.settings = this._sanitizeSettings(candidate, this.data.settings);
    this.data.settingsUpdatedAt = new Date().toISOString();
    this._save();
    return JSON.parse(JSON.stringify(this.data.settings));
  }

  // ── fridge stock list ──────────────────────────────────────────

  addStock(input) {
    const name = cleanStockName(input && input.name);
    if (!name) return { ok: false, error: '先写存货名称，比如「纳豆」' };
    const expiry = cleanExpiry(input && input.expiry);
    if (!Array.isArray(this.data.inventory)) this.data.inventory = [];
    const now = new Date().toISOString();
    // Only merge when the name AND the best-before date match. Two packs of 纳豆
    // with different 賞味期限 (e.g. 25日 and 29日) stay as two separate entries.
    const existing = this.data.inventory.find((it) =>
      it.name.toLowerCase() === name.toLowerCase() && (it.expiry || null) === expiry);
    if (existing) {
      if (existing.count < 999) existing.count += 1;
      this._touch(existing);
      this._syncAutoShopping();
      this._save();
      return { ok: true, item: JSON.parse(JSON.stringify(existing)), existed: true };
    }
    const item = { id: crypto.randomUUID(), name, count: 1, expiry, createdAt: now, updatedAt: now, rev: this._bump() };
    this.data.inventory.push(item);
    this._syncAutoShopping();
    this._save();
    return { ok: true, item: JSON.parse(JSON.stringify(item)), existed: false };
  }

  // Rename a stock item in place (e.g. 面包 → パン). If another row already has the
  // same name AND the same best-before date, merge the counts into it instead of
  // leaving two identical rows behind.
  renameStock(id, raw) {
    const name = cleanStockName(raw);
    if (!name) return { ok: false, error: '名字不能空着' };
    const item = this.data.inventory.find((it) => it.id === id);
    if (!item) return null;
    if (item.name === name) return { item: JSON.parse(JSON.stringify(item)), changed: false };
    const now = new Date().toISOString();
    const twin = this.data.inventory.find((it) =>
      it.id !== id && it.name.toLowerCase() === name.toLowerCase() && (it.expiry || null) === (item.expiry || null));
    if (twin) {
      twin.count = clampStockCount(twin.count + item.count);
      this._touch(twin);
      const index = this.data.inventory.indexOf(item);
      this.data.inventory.splice(index, 1);
      cloud.addTombstone(this.data, 'stock', id, this._bump());
      this._syncAutoShopping();
      this._save();
      return { item: JSON.parse(JSON.stringify(twin)), changed: true, merged: true, removedId: id, index };
    }
    item.name = name;
    this._touch(item);
    this._syncAutoShopping();
    this._save();
    return { item: JSON.parse(JSON.stringify(item)), changed: true };
  }

  setStockExpiry(id, expiry) {
    const item = this.data.inventory.find((it) => it.id === id);
    if (!item) return null;
    const next = cleanExpiry(expiry);
    if ((item.expiry || null) === next) {
      return { item: JSON.parse(JSON.stringify(item)), changed: false };
    }
    item.expiry = next;
    this._touch(item);
    this._syncAutoShopping();
    this._save();
    return { item: JSON.parse(JSON.stringify(item)), changed: true };
  }

  adjustStock(id, delta) {
    const item = this.data.inventory.find((it) => it.id === id);
    const d = Number(delta);
    if (!item || !Number.isFinite(d) || d === 0) return null;
    const step = d > 0 ? 1 : -1;
    const next = clampStockCount(item.count + step);
    const changed = next !== item.count;
    if (changed) {
      item.count = next;
      this._touch(item);
      this._syncAutoShopping();
      this._save();
    }
    return { item: JSON.parse(JSON.stringify(item)), changed, delta: step };
  }

  removeStock(id) {
    const idx = this.data.inventory.findIndex((it) => it.id === id);
    if (idx < 0) return null;
    const [item] = this.data.inventory.splice(idx, 1);
    cloud.addTombstone(this.data, 'stock', id, this._bump());
    this._syncAutoShopping();
    this._save();
    return { item: JSON.parse(JSON.stringify(item)), index: idx };
  }

  restoreStock(raw, index) {
    const clean = this._sanitizeLoadedStock(raw);
    if (!clean) return null;
    const existing = this.data.inventory.find((it) => it.id === clean.id);
    if (existing) return JSON.parse(JSON.stringify(existing));
    const at = Math.max(0, Math.min(this.data.inventory.length, Number.isFinite(Number(index)) ? Math.round(Number(index)) : this.data.inventory.length));
    this._touch(clean);
    this.data.inventory.splice(at, 0, clean);
    if (Array.isArray(this.data.tombstones)) {
      this.data.tombstones = this.data.tombstones.filter((t) => !(t.kind === 'stock' && t.id === clean.id));
    }
    this._syncAutoShopping();
    this._save();
    return JSON.parse(JSON.stringify(clean));
  }

  // ── shopping list ─────────────────────────────────────────────
  // Stock items at SHOPPING_AUTO_MAX or below appear here automatically.
  // Removing an auto entry hides it (with a newer rev so both computers agree)
  // until that stock item is restocked above the threshold and later drops again.
  _syncAutoShopping() {
    const list = Array.isArray(this.data.shoppingList) ? this.data.shoppingList : [];
    const inv = Array.isArray(this.data.inventory) ? this.data.inventory : [];
    const byId = new Map(inv.map((it) => [it.id, it]));
    let rev = null;
    let changed = false;
    const stamp = () => {
      if (rev === null) rev = this._bump();
      this.data.rev = rev;
      changed = true;
      return rev++;
    };
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (!e || e.source !== 'auto') continue;
      const it = e.stockId ? byId.get(e.stockId) : inv.find((x) => x.name === e.name);
      if (!it || it.count > SHOPPING_AUTO_MAX) {
        list.splice(i, 1);
        cloud.addTombstone(this.data, 'shopping', e.id, stamp());
      } else if (e.name !== it.name) {
        e.name = it.name;
        e.updatedAt = new Date().toISOString();
        e.rev = stamp();
      }
    }
    for (const it of inv) {
      if (it.count > SHOPPING_AUTO_MAX) continue;
      const existing = list.find((e) => e && e.source === 'auto' &&
        (e.stockId ? e.stockId === it.id : e.name === it.name));
      if (!existing) {
        const now = new Date().toISOString();
        list.push({
          id: crypto.randomUUID(),
          name: it.name,
          source: 'auto',
          stockId: it.id,
          hidden: false,
          createdAt: now,
          updatedAt: now,
          rev: stamp(),
        });
      }
    }
    if (changed) this.data.shoppingList = list;
    return changed;
  }

  addShopping(input) {
    const name = cleanStockName(input && input.name);
    if (!name) return { ok: false, error: '先写要买的东西，比如「豆腐」' };
    const list = Array.isArray(this.data.shoppingList) ? this.data.shoppingList : [];
    const dup = list.find((e) => e && !e.hidden && e.name.toLowerCase() === name.toLowerCase());
    if (dup) return { ok: true, item: JSON.parse(JSON.stringify(dup)), existed: true };
    const now = new Date().toISOString();
    const item = {
      id: crypto.randomUUID(),
      name,
      source: 'manual',
      stockId: null,
      hidden: false,
      createdAt: now,
      updatedAt: now,
      rev: this._bump(),
    };
    list.push(item);
    this.data.shoppingList = list;
    this._save();
    return { ok: true, item: JSON.parse(JSON.stringify(item)), existed: false };
  }

  removeShopping(id) {
    const list = Array.isArray(this.data.shoppingList) ? this.data.shoppingList : [];
    const idx = list.findIndex((e) => e && e.id === id);
    if (idx < 0) return null;
    const entry = list[idx];
    const rev = this._bump();
    if (entry.source === 'auto') {
      entry.hidden = true;
      this._touch(entry, rev);
      this._save();
      return { item: JSON.parse(JSON.stringify(entry)), hidden: true };
    }
    list.splice(idx, 1);
    cloud.addTombstone(this.data, 'shopping', id, rev);
    this._save();
    return { item: JSON.parse(JSON.stringify(entry)), hidden: false, index: idx };
  }

  getShoppingText() {
    const items = (this.data.shoppingList || []).filter((e) => e && !e.hidden);
    if (!items.length) return '';
    const lines = items.map((e, i) => (i + 1) + '. ' + e.name + (e.source === 'auto' ? '（存货≤3）' : ''));
    return 'HibiMemo 购物清单（' + dateKey(new Date()) + '）\n' + lines.join('\n');
  }

  // ── AI idea / task backlog ────────────────────────────────────
  addAiTask(input) {
    const text = cleanText(input && input.text).slice(0, 200);
    if (!text) return { ok: false, error: '先写下想让 AI 做的事吧' };
    const now = new Date().toISOString();
    const item = {
      id: crypto.randomUUID(),
      text,
      createdAt: now,
      updatedAt: now,
      rev: this._bump(),
    };
    if (!Array.isArray(this.data.aiTasks)) this.data.aiTasks = [];
    this.data.aiTasks.unshift(item); // newest idea first
    this._save();
    return { ok: true, item: JSON.parse(JSON.stringify(item)) };
  }

  removeAiTask(id) {
    const list = Array.isArray(this.data.aiTasks) ? this.data.aiTasks : [];
    const idx = list.findIndex((it) => it && it.id === id);
    if (idx < 0) return null;
    const [item] = list.splice(idx, 1);
    cloud.addTombstone(this.data, 'aiTask', id, this._bump());
    this._save();
    return { item: JSON.parse(JSON.stringify(item)), index: idx };
  }

  setBounds(bounds) {
    if (!bounds || typeof bounds !== 'object') return;
    const nums = ['x', 'y', 'width', 'height'].map((k) => Number(bounds[k]));
    if (!nums.every((n) => Number.isFinite(n))) return;
    this.data.settings.bounds = {
      x: Math.round(nums[0]),
      y: Math.round(nums[1]),
      width: Math.max(360, Math.min(680, Math.round(nums[2]))),
      height: Math.max(560, Math.min(1300, Math.round(nums[3]))),
    };
    this._save();
  }
}

module.exports = {
  Store,
  SKINS,
  VOICE_LANGS,
  PIN_MODES,
  STOCK_VOICE_LANGS,
  TTS_VOICES,
  REPEAT_RULES,
  SHOPPING_AUTO_MAX,
  DEFAULT_SETTINGS,
};
