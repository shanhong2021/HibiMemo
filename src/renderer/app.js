/* HibiMemo renderer: fridge-note UI, date colouring, settings and voice input. */
(function () {
  'use strict';

  const D = window.HibiDates;
  const api = window.hibi;
  const $ = (id) => document.getElementById(id);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const els = {
    calendarCard: $('calendarCard'),
    calPrev: $('calPrev'), calNext: $('calNext'), calToday: $('calToday'),
    calModeJp: $('calModeJp'), calModeCn: $('calModeCn'),
    calToggle: $('calToggle'), calToggleMain: $('calToggleMain'), calToggleSub: $('calToggleSub'),
    calToggleHint: $('calToggleHint'), calBody: $('calBody'),
    calYM: $('calYM'), calEra: $('calEra'), calGrid: $('calGrid'), calWeekdays: $('calWeekdays'),
    calFootDate: $('calFootDate'), calFootEvent: $('calFootEvent'),
    calAlmanac: $('calAlmanac'), alLunar: $('alLunar'), alGz: $('alGz'), alYi: $('alYi'), alJi: $('alJi'),
    composerCard: $('composerCard'), detectChip: $('detectChip'), detectText: $('detectText'),
    noteInput: $('noteInput'), voicePanel: $('voicePanel'), voiceWave: $('voiceWave'),
    voiceStatus: $('voiceStatus'), voiceHint: $('voiceHint'), voiceCancel: $('voiceCancel'),
    pillAuto: $('pillAuto'), datePickWrap: $('datePickWrap'), datePickInput: $('datePickInput'),
    composerRepeat: $('composerRepeat'),
    btnVoice: $('btnVoice'), btnAdd: $('btnAdd'),
    tabNotes: $('tabNotes'), tabStock: $('tabStock'), tabShopping: $('tabShopping'), tabAi: $('tabAi'),
    notesLegend: $('notesLegend'), stockLegend: $('stockLegend'), shoppingLegend: $('shoppingLegend'), aiLegend: $('aiLegend'),
    notesCount: $('notesCount'), stockCount: $('stockCount'), shoppingCount: $('shoppingCount'), aiCount: $('aiCount'),
    filterChip: $('filterChip'), filterText: $('filterText'),
    notesList: $('notesList'), emptyState: $('emptyState'), emptyTitle: $('emptyTitle'), emptySub: $('emptySub'), emptyBtn: $('emptyBtn'),
    stockView: $('stockView'), stockAddRow: $('stockAddRow'), stockInput: $('stockInput'), stockAddBtn: $('stockAddBtn'),
    stockList: $('stockList'), stockEmpty: $('stockEmpty'),
    stockExpiry: $('stockExpiry'), stockExpiryClear: $('stockExpiryClear'), stockExpiryHint: $('stockExpiryHint'),
    shoppingView: $('shoppingView'), shoppingAddRow: $('shoppingAddRow'), shoppingInput: $('shoppingInput'),
    shoppingAddBtn: $('shoppingAddBtn'), shoppingList: $('shoppingList'), shoppingEmpty: $('shoppingEmpty'),
    btnSendShopping: $('btnSendShopping'), shoppingBarHint: $('shoppingBarHint'),
    aiView: $('aiView'), aiAddRow: $('aiAddRow'), aiInput: $('aiInput'), aiAddBtn: $('aiAddBtn'),
    aiList: $('aiList'), aiEmpty: $('aiEmpty'),
    mailSettingGroup: $('mailSettingGroup'), mailFrom: $('mailFrom'), mailPassword: $('mailPassword'),
    mailTo: $('mailTo'), mailHost: $('mailHost'), mailPort: $('mailPort'), mailStatus: $('mailStatus'),
    mailDetectedHint: $('mailDetectedHint'), btnMailSave: $('btnMailSave'), btnMailTest: $('btnMailTest'),
    btnMailClear: $('btnMailClear'),
    resizeGrip: $('resizeGrip'),
    btnBrief: $('btnBrief'), btnSettings: $('btnSettings'), btnHide: $('btnHide'),
    dockDate: $('dockDate'), dockDateText: $('dockDateText'), dockClock: $('dockClock'),
    dockWeather: $('dockWeather'), dockWeatherText: $('dockWeatherText'), dockHumidity: $('dockHumidity'), dockHumidityText: $('dockHumidityText'),
    settingsBackdrop: $('settingsBackdrop'), settingsPanel: $('settingsPanel'), btnSettingsClose: $('btnSettingsClose'),
    skinGrid: $('skinGrid'), transparencyRange: $('transparencyRange'), transparencyValue: $('transparencyValue'),
    baseColorRow: $('baseColorRow'), accentColorRow: $('accentColorRow'), voiceLangGroup: $('voiceLangGroup'), voiceEngine: $('voiceEngine'),
    toggleMorningBrief: $('toggleMorningBrief'), btnBriefNow: $('btnBriefNow'), toggleWeatherBrief: $('toggleWeatherBrief'),
    toggleStockVoice: $('toggleStockVoice'), stockVoiceLangGroup: $('stockVoiceLangGroup'), ttsEngine: $('ttsEngine'),
    ttsVoiceGroup: $('ttsVoiceGroup'), brandSub: $('brandSub'), brandSubInput: $('brandSubInput'), brandSubReset: $('brandSubReset'),
    toggleFront: $('toggleFront'), toggleAutostart: $('toggleAutostart'), btnResetPos: $('btnResetPos'), btnQuit: $('btnQuit'),
    syncStatus: $('syncStatus'), syncHint: $('syncHint'), btnSyncToggle: $('btnSyncToggle'), btnSyncNow: $('btnSyncNow'), storageFoot: $('storageFoot'),
    colorPopover: $('colorPopover'), noteColorRow: $('noteColorRow'), noteColorAuto: $('noteColorAuto'), noteColorValue: $('noteColorValue'),
    toast: $('toast'), toastIcon: $('toastIcon'), toastMsg: $('toastMsg'), toastAction: $('toastAction'),
  };

  // Softer choices for the accent buttons (自动 / 今日 / 昨日 / 贴上 …).
  const ACCENT_SWATCHES = [
    { color: '#d98d85', name: '柔珊瑚' },
    { color: '#7f9fbf', name: '雾蓝' },
    { color: '#8fb89a', name: '抹茶' },
    { color: '#b79ad1', name: '藤紫' },
    { color: '#d2a56b', name: '焦糖' },
    { color: '#c98fa3', name: '豆沙粉' },
    { color: '#7fb5b0', name: '青瓷' },
  ];
  const ACCENT_HEX = { cream: '#e25345', sakura: '#d65387', mint: '#2f9a83', night: '#ff8a7d' };

  function hexTriplet(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length !== 6) return '255 138 125';
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return r + ' ' + g + ' ' + b;
  }

  const SWATCHES = [
    { color: '#3f3a36', name: '墨黑' },
    { color: '#7a5c49', name: '咖啡' },
    { color: '#d9483f', name: '珊瑚红' },
    { color: '#e07a2c', name: '橘橙' },
    { color: '#2f9a83', name: '苔绿' },
    { color: '#3d6fb4', name: '靛蓝' },
    { color: '#8a5bb8', name: '紫藤' },
    { color: '#d65387', name: '莓红' },
  ];

  const INK_HEX = { cream: '#3f3a36', sakura: '#5b3a49', mint: '#294a42', night: '#f4eee4' };

  const THEME_RGB = {
    cream: { paper: [255, 247, 232], today: [255, 225, 217], yesterday: [255, 235, 211], panel: [255, 250, 242] },
    sakura: { paper: [255, 240, 244], today: [255, 218, 229], yesterday: [255, 231, 215], panel: [255, 247, 249] },
    mint: { paper: [238, 250, 243], today: [255, 226, 220], yesterday: [255, 236, 209], panel: [244, 252, 247] },
    night: { paper: [33, 37, 55], today: [67, 38, 48], yesterday: [66, 49, 35], panel: [24, 27, 42] },
  };

  const DEFAULT_SETTINGS = {
    skin: 'night', transparency: 42, baseTextColor: null, accentColor: null, voiceLang: 'auto',
    pinMode: 'front', openAtLogin: false, stockVoice: true, stockVoiceLang: 'ja',
    ttsVoice: 'cute', brandSub: '冰箱便签',
    morningBrief: true, weatherBrief: true, calendarOpen: false, calMode: 'jp', bounds: null,
  };
  const DEFAULT_BRAND_SUB = '冰箱便签';
  const BRAND_SUB_MAX = 10;
  const TTS_VOICE_NAMES = {
    cute: '软萌童声 · 日语可爱小孩音',
    shin: '顽皮小男孩 · 小新风（近似）',
    xiaoxiao: '晓晓 · 温柔女声',
    xiaoyi: '晓伊 · 清甜少女',
    nanami: '七海 · 日语温柔女声',
    system: '电脑自带语音（离线）',
  };

  const state = {
    notes: [],
    inventory: [],
    shoppingList: [],
    aiTasks: [],
    mailConfig: { configured: false, hasPassword: false },
    settings: Object.assign({}, DEFAULT_SETTINGS),
    today: D.todayKey(),
    viewYear: new Date().getFullYear(),
    viewMonth: new Date().getMonth(),
    filterDate: null,
    composerDate: null,
    composerRepeat: null,       // null = auto-detect from the text, 'none' | repeat rule = manual pick
    composerRepeatInfo: null,
    editingId: null,
    editingBrand: false,
    colorNoteId: null,
    settingsOpen: false,
    tab: 'notes',
    calMode: 'jp',
    newNoteId: null,
    stockFx: null,
    newStockId: null,
    adding: false,
    addingStock: false,
    toastTimer: null,
    toastUndo: null,
    voiceEngine: null,
    ttsInfo: null,
    clockPinned: false,
    clockBase: null,
    weather: null,
  };

  const ICON_PALETTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1.3a2.1 2.1 0 0 0 1.5-3.6 1.7 1.7 0 0 1 1.3-2.8H18a3 3 0 0 0 3-3.1A9 9 0 0 0 12 3z"/><circle cx="7.7" cy="11.3" r=".9"/><circle cx="10.2" cy="7.7" r=".9"/><circle cx="14.3" cy="7.4" r=".9"/><circle cx="17.2" cy="10.6" r=".9"/></svg>';
  const ICON_PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l.7-4.2L15.6 4.9a2.2 2.2 0 0 1 3.1 0l.4.4a2.2 2.2 0 0 1 0 3.1L8.2 19.3 4 20z"/><path d="M13.7 6.8l3.5 3.5"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.6h5V7M6.7 7l.8 12.1a1.7 1.7 0 0 0 1.7 1.6h5.6a1.7 1.7 0 0 0 1.7-1.6L17.3 7"/><path d="M10.2 10.8v6M13.8 10.8v6"/></svg>';
  const ICON_REPEAT_SMALL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2.5l3.5 3.5L17 9.5"/><path d="M3.5 11.5V10a4 4 0 0 1 4-4h13"/><path d="M7 21.5L3.5 18 7 14.5"/><path d="M20.5 12.5V14a4 4 0 0 1-4 4h-13"/></svg>';

  // ───────────────────────── appearance ─────────────────────────

  function applyAppearance() {
    const s = state.settings;
    const skin = THEME_RGB[s.skin] ? s.skin : 'cream';
    const t = THEME_RGB[skin];
    const transparency = clamp(Number(s.transparency) || 0, 0, 100);
    const a = 1 - transparency / 100;
    const root = document.documentElement;
    root.dataset.skin = skin;
    root.style.setProperty('--paper-rgb', t.paper.join(' '));
    root.style.setProperty('--today-rgb', t.today.join(' '));
    root.style.setProperty('--yesterday-rgb', t.yesterday.join(' '));
    root.style.setProperty('--panel-rgb', t.panel.join(' '));
    root.style.setProperty('--skin-a', a.toFixed(3));
    // Whole-widget fade: 0% crisp → 100% faint watermark embedded in the desktop.
    root.style.setProperty('--vis', (1 - transparency / 100 * 0.78).toFixed(3));
    root.style.setProperty('--panel-a', Math.max(a, 0.95).toFixed(3));
    root.style.setProperty('--soft-a', (a * 0.58).toFixed(3));
    root.style.setProperty('--line-a', (0.09 + 0.12 * a).toFixed(3));
    root.style.setProperty('--shadow-a', (0.04 + 0.14 * a).toFixed(3));
    if (s.baseTextColor) root.style.setProperty('--user-note-color', s.baseTextColor);
    else root.style.removeProperty('--user-note-color');
    // Optional softer accent for 自动 / 今日 / 昨日 / 贴上 … buttons (null = theme default).
    if (isHex(s.accentColor)) {
      root.style.setProperty('--accent', s.accentColor);
      root.style.setProperty('--accent-rgb', hexTriplet(s.accentColor));
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-rgb');
    }
    // Editable subtitle next to HibiMemo ("冰箱便签" by default).
    if (els.brandSub && !state.editingBrand) els.brandSub.textContent = brandSubText();
  }

  function brandSubText() {
    const raw = state.settings.brandSub;
    const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    return text ? Array.from(text).slice(0, BRAND_SUB_MAX).join('') : DEFAULT_BRAND_SUB;
  }

  function cleanBrandSub(raw) {
    const text = String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(text).slice(0, BRAND_SUB_MAX).join('') || DEFAULT_BRAND_SUB;
  }

  function isHex(v) {
    return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
  }

  function buildInkRow(container, kind) {
    container.textContent = '';
    if (kind === 'base') {
      const auto = document.createElement('button');
      auto.type = 'button';
      auto.className = 'swatch-btn auto-swatch';
      auto.dataset.baseColor = 'auto';
      auto.title = '跟随皮肤默认字色';
      auto.textContent = '自动';
      container.appendChild(auto);
    }
    SWATCHES.forEach((sw) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn';
      btn.dataset[kind === 'base' ? 'baseColor' : 'noteColor'] = sw.color;
      btn.title = sw.name + ' ' + sw.color;
      btn.setAttribute('aria-label', sw.name);
      const dot = document.createElement('span');
      dot.className = 'swatch-dot';
      dot.style.backgroundColor = sw.color;
      btn.appendChild(dot);
      container.appendChild(btn);
    });
    const label = document.createElement('label');
    label.className = 'swatch-btn custom-swatch';
    label.title = '自定义颜色（打开调色盘）';
    const input = document.createElement('input');
    input.type = 'color';
    input.className = 'color-input';
    input.dataset[kind === 'base' ? 'baseCustom' : 'noteCustom'] = '1';
    input.value = kind === 'base' ? (state.settings.baseTextColor || INK_HEX[state.settings.skin] || '#3f3a36') : '#d65387';
    input.setAttribute('aria-label', '自定义颜色');
    const dot = document.createElement('span');
    dot.className = 'swatch-dot custom-preview';
    dot.style.backgroundColor = input.value;
    label.append(input, dot);
    container.appendChild(label);
  }

  function buildAccentRow(container) {
    if (!container) return;
    container.textContent = '';
    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'swatch-btn auto-swatch';
    auto.dataset.accentColor = 'auto';
    auto.title = '跟随皮肤默认按钮颜色';
    auto.textContent = '默认';
    container.appendChild(auto);
    ACCENT_SWATCHES.forEach((sw) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn';
      btn.dataset.accentColor = sw.color;
      btn.title = sw.name + ' ' + sw.color;
      btn.setAttribute('aria-label', sw.name);
      const dot = document.createElement('span');
      dot.className = 'swatch-dot';
      dot.style.backgroundColor = sw.color;
      btn.appendChild(dot);
      container.appendChild(btn);
    });
    const label = document.createElement('label');
    label.className = 'swatch-btn custom-swatch';
    label.title = '自定义颜色（打开调色盘）';
    const input = document.createElement('input');
    input.type = 'color';
    input.className = 'color-input';
    input.dataset.accentCustom = '1';
    input.value = '#e58f86';
    input.setAttribute('aria-label', '自定义按钮颜色');
    const dot = document.createElement('span');
    dot.className = 'swatch-dot custom-preview';
    dot.style.backgroundColor = input.value;
    label.append(input, dot);
    container.appendChild(label);
  }

  function syncAccentColorUI() {
    if (!els.accentColorRow) return;
    const accent = state.settings.accentColor;
    const norm = accent ? accent.toLowerCase() : null;
    els.accentColorRow.querySelectorAll('[data-accent-color]').forEach((btn) => {
      const v = btn.dataset.accentColor;
      const on = v === 'auto' ? !norm : norm === v.toLowerCase();
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const custom = els.accentColorRow.querySelector('.custom-swatch');
    if (!custom) return;
    const input = custom.querySelector('input');
    const dot = custom.querySelector('.custom-preview');
    const fallback = ACCENT_HEX[state.settings.skin] || ACCENT_HEX.night;
    input.value = norm || fallback;
    dot.style.backgroundColor = input.value;
    const isCustom = Boolean(norm) && !ACCENT_SWATCHES.some((sw) => sw.color.toLowerCase() === norm);
    custom.classList.toggle('is-active', isCustom);
  }

  function setAccentColorLocal(value) {
    state.settings.accentColor = isHex(value) ? value.toLowerCase() : null;
    applyAppearance();
    syncSettingsUI();
  }

  function syncTransparencyUI() {
    const v = clamp(Number(state.settings.transparency) || 0, 0, 100);
    els.transparencyRange.value = String(v);
    els.transparencyRange.style.setProperty('--fill', v + '%');
    els.transparencyValue.textContent = v + '%';
  }

  function syncVoiceEngineUI() {
    const ok = Boolean(state.voiceEngine && state.voiceEngine.ok);
    els.voiceEngine.classList.toggle('is-error', !ok);
    const span = els.voiceEngine.querySelector('span');
    if (span) span.textContent = ok ? '离线语音引擎就绪 · Whisper Small（约 3–8 秒）' : '语音引擎文件缺失，请重新安装 HibiMemo';
  }

  function syncTtsEngineUI() {
    const info = state.ttsInfo;
    const el = els.ttsEngine;
    if (!el) return;
    const span = el.querySelector('span');
    const voice = state.settings.ttsVoice || 'cute';
    const online = voice !== 'system';
    if (!info) {
      el.classList.remove('is-error');
      if (span) span.textContent = '正在检查电脑语音…';
      return;
    }
    if (!info.ok) {
      el.classList.add('is-error');
      if (span) span.textContent = '电脑语音不可用，仅显示文字提醒';
      return;
    }
    const zh = Boolean(info.zh);
    const ja = Boolean(info.ja);
    const tail = online ? '（断网时自动切换）' : '';
    if (zh && ja) {
      el.classList.remove('is-error');
      if (span) span.textContent = '电脑语音就绪 · 中文 ✓ · 日本語 ✓' + tail;
    } else if (ja) {
      el.classList.remove('is-error');
      if (span) span.textContent = '电脑语音就绪 · 日本語 ✓（未找到中文语音）' + tail;
    } else if (zh) {
      el.classList.remove('is-error');
      if (span) span.textContent = '电脑语音就绪 · 中文 ✓（日本語语音未安装）' + tail;
    } else if (online) {
      // Online voices still work without any Windows speech pack installed.
      el.classList.remove('is-error');
      if (span) span.textContent = '在线女声已选 · 电脑语音未安装（断网时会没有声音）';
    } else {
      el.classList.add('is-error');
      if (span) span.textContent = '没有找到中文 / 日语语音包，请在 Windows 设置里添加';
    }
  }

  function syncBaseColorUI() {
    const base = state.settings.baseTextColor;
    const baseNorm = base ? base.toLowerCase() : null;
    els.baseColorRow.querySelectorAll('[data-base-color]').forEach((btn) => {
      const v = btn.dataset.baseColor;
      const on = v === 'auto' ? !baseNorm : baseNorm === v.toLowerCase();
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const custom = els.baseColorRow.querySelector('.custom-swatch');
    if (!custom) return;
    const input = custom.querySelector('input');
    const dot = custom.querySelector('.custom-preview');
    const fallback = INK_HEX[state.settings.skin] || INK_HEX.cream;
    input.value = baseNorm || fallback;
    dot.style.backgroundColor = input.value;
    const isCustom = Boolean(baseNorm) && !SWATCHES.some((sw) => sw.color.toLowerCase() === baseNorm);
    custom.classList.toggle('is-active', isCustom);
  }

  function syncSettingsUI() {
    const s = state.settings;
    syncTransparencyUI();
    els.skinGrid.querySelectorAll('[data-skin]').forEach((btn) => {
      const on = btn.dataset.skin === s.skin;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    syncBaseColorUI();
    syncAccentColorUI();
    els.voiceLangGroup.querySelectorAll('[data-lang]').forEach((btn) => {
      const on = btn.dataset.lang === s.voiceLang;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    els.toggleMorningBrief.checked = state.settings.morningBrief !== false;
    els.toggleWeatherBrief.checked = state.settings.weatherBrief !== false;
    els.toggleStockVoice.checked = state.settings.stockVoice !== false;
    els.stockVoiceLangGroup.querySelectorAll('[data-stock-lang]').forEach((btn) => {
      const on = btn.dataset.stockLang === (state.settings.stockVoiceLang || 'ja');
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (els.ttsVoiceGroup) {
      const cur = state.settings.ttsVoice || 'cute';
      els.ttsVoiceGroup.querySelectorAll('[data-voice]').forEach((btn) => {
        const on = btn.dataset.voice === cur;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    if (els.brandSubInput) els.brandSubInput.value = brandSubText();
    els.toggleFront.checked = s.pinMode === 'front';
    els.toggleAutostart.checked = Boolean(s.openAtLogin);
    syncVoiceEngineUI();
    syncTtsEngineUI();
  }

  // ───────────────────────── date helpers ─────────────────────────

  function dateRel(key, today) {
    const diff = D.diffDays(today || state.today, key);
    if (diff === 0) return 'today';
    if (diff === -1) return 'yesterday';
    if (diff === 1) return 'tomorrow';
    return diff > 1 ? 'future' : 'older';
  }

  function shortDate(key) {
    const d = D.parseKey(key);
    const rel = dateRel(key);
    const m = d.getMonth() + 1;
    const day = d.getDate();
    if (rel === 'today') return { rel, chip: '今天 · ' + m + '/' + day };
    if (rel === 'yesterday') return { rel, chip: '昨天 · ' + m + '/' + day };
    if (rel === 'tomorrow') return { rel, chip: '明天 · ' + m + '/' + day };
    const thisYear = D.parseKey(state.today).getFullYear();
    const prefix = d.getFullYear() !== thisYear ? d.getFullYear() + '/' : '';
    return { rel, chip: prefix + m + '/' + day + ' · ' + D.WEEK_JP[d.getDay()] };
  }

  function fullDate(key) {
    const d = D.parseKey(key);
    return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日（' + D.WEEK_JP[d.getDay()] + '）';
  }

  function computeTarget() {
    if (state.composerDate && D.isValidKey(state.composerDate)) {
      return { key: state.composerDate, source: 'manual', matched: '' };
    }
    const det = D.detectDate(els.noteInput.value, D.parseKey(state.today));
    if (det) return { key: det.key, source: 'text', matched: det.matched };
    return { key: state.today, source: 'auto', matched: '' };
  }

  // ───────────────────────── recurring tasks (定期任务) ─────────────────────────

  function repeatRuleOf(note) {
    return note && D.REPEAT_RULES.indexOf(note.repeat) >= 0 ? note.repeat : null;
  }

  // Where the pattern starts: a stored template keeps it in `date`, a displayed occurrence in `repeatAnchor`.
  function repeatAnchorOf(note) {
    return note && (note.repeatAnchor || note.date);
  }

  function repeatOptsOf(note) {
    return {
      day: note && Number.isInteger(note.repeatDay) ? note.repeatDay : null,
      weekday: note && Number.isInteger(note.repeatWeekday) ? note.repeatWeekday : null,
    };
  }

  function repeatLabelOf(note) {
    const rule = repeatRuleOf(note);
    return rule ? D.describeRepeat(repeatAnchorOf(note), rule, repeatOptsOf(note)) : '';
  }

  function isNoteDoneOn(note, key) {
    return Array.isArray(note && note.doneOn) && note.doneOn.indexOf(key) >= 0;
  }

  // Latest ticked-off occurrence; older missed occurrences are treated as settled once a later one is done.
  function lastDoneOn(note) {
    const list = Array.isArray(note && note.doneOn) ? note.doneOn.filter((k) => D.isValidKey(k)).sort() : [];
    return list.length ? list[list.length - 1] : null;
  }

  // Is this note (or recurring template) due, and still unticked, on that day?
  function noteAppliesOn(note, key) {
    const rule = repeatRuleOf(note);
    if (!rule) return note.date === key;
    return key >= note.date && D.isOccurrence(note.date, rule, key, repeatOptsOf(note)) && !isNoteDoneOn(note, key);
  }

  // One visible card per recurring template:
  // due today → today; else the latest missed occurrence (stays orange until Done); else the next date.
  function visibleOccurrenceDate(note, rule, today) {
    const opts = repeatOptsOf(note);
    const done = new Set(Array.isArray(note.doneOn) ? note.doneOn : []);
    if (today >= note.date && D.isOccurrence(note.date, rule, today, opts) && !done.has(today)) return today;
    let next = D.nextOccurrence(note.date, rule, today, opts);
    let guard = 0;
    while (next && done.has(next) && guard++ < 800) next = D.nextOccurrence(note.date, rule, D.addDays(next, 1), opts);
    const prev = D.prevOccurrence(note.date, rule, today, opts);
    if (prev && !done.has(prev)) {
      const last = lastDoneOn(note);
      if (!(last && prev < last)) return prev;
    }
    return next;
  }

  // A display-only occurrence: `date` is the day it shows on, `repeatAnchor` is where the pattern starts.
  function makeOccurrence(note, occDate) {
    const rule = repeatRuleOf(note);
    const opts = repeatOptsOf(note);
    return {
      id: note.id,
      text: note.text,
      date: occDate,
      color: note.color || null,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      repeat: rule,
      repeatDay: rule === 'monthly' ? opts.day : null,
      repeatWeekday: rule === 'weekly' ? opts.weekday : null,
      doneOn: rule ? (Array.isArray(note.doneOn) ? note.doneOn.slice() : []) : [],
      repeatAnchor: rule ? note.date : null,
      isRecurring: Boolean(rule),
      isOverdue: Boolean(rule) && occDate < state.today,
    };
  }

  // All cards shown in the normal list (one per note / recurring template).
  function collectOccurrences(today) {
    const out = [];
    state.notes.forEach((note) => {
      const rule = repeatRuleOf(note);
      if (!rule) { out.push(makeOccurrence(note, note.date)); return; }
      const occ = visibleOccurrenceDate(note, rule, today);
      if (occ) out.push(makeOccurrence(note, occ));
    });
    return out;
  }

  // Notes / recurring occurrences that fall (and are still unticked) on a specific calendar day.
  function occurrencesOnDate(key) {
    const out = [];
    state.notes.forEach((note) => {
      if (noteAppliesOn(note, key)) out.push(makeOccurrence(note, key));
    });
    return out;
  }

  // Repeat choice in the composer: manual pill wins, otherwise read it from the text.
  function computeComposerRepeat() {
    const detected = D.detectRepeat(els.noteInput.value);
    const manual = state.composerRepeat;
    if (manual) {
      if (manual === 'none') return { rule: null, day: null, weekday: null, auto: false, detected: false };
      const day = manual === 'monthly' && detected && detected.rule === 'monthly' && detected.day ? detected.day : null;
      const weekday = manual === 'weekly' && detected && detected.rule === 'weekly' && Number.isInteger(detected.weekday) ? detected.weekday : null;
      return { rule: manual, day, weekday, auto: false, detected: false };
    }
    if (detected && detected.rule) {
      return {
        rule: detected.rule,
        day: detected.rule === 'monthly' && detected.day ? detected.day : null,
        weekday: detected.rule === 'weekly' && Number.isInteger(detected.weekday) ? detected.weekday : null,
        auto: true,
        detected: true,
      };
    }
    return { rule: null, day: null, weekday: null, auto: true, detected: false };
  }

  function updateComposerUI() {
    const target = computeTarget();
    const rep = computeComposerRepeat();
    state.composerRepeatInfo = rep;
    const sd = shortDate(target.key);
    const activeRepeat = rep.rule || 'none';
    if (els.composerRepeat) {
      els.composerRepeat.querySelectorAll('[data-repeat]').forEach((pill) => {
        const on = pill.dataset.repeat === activeRepeat;
        pill.classList.toggle('is-active', on);
        pill.classList.toggle('is-detected', on && rep.detected && Boolean(rep.rule));
        pill.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    if (rep.rule) {
      const ropts = { day: rep.day, weekday: rep.weekday };
      const label = D.describeRepeat(target.key, rep.rule, ropts);
      const first = D.nextOccurrence(target.key, rep.rule, target.key, ropts) || target.key;
      const fs = shortDate(first);
      els.detectChip.className = 'detect-chip is-' + fs.rel + ' is-recurring' + (rep.detected ? ' is-detected' : '');
      els.detectText.textContent = (rep.detected ? '识别 ' : '') + label + ' · ' + fs.chip;
      els.detectChip.title = (rep.detected ? '从文字里识别出定期任务：' : '定期任务：') + label
        + '，第一次在 ' + fullDate(first) + '；之后到日子会自动出现在今日待办，点 Done 只划掉这一次，下次还会提醒';
    } else {
      els.detectChip.className = 'detect-chip is-' + sd.rel + (target.source === 'text' ? ' is-detected' : '');
      const prefix = target.source === 'text' ? '识别 ' : target.source === 'manual' ? '记在 ' : '';
      els.detectText.textContent = prefix + sd.chip;
      if (target.source === 'text') {
        els.detectChip.title = '从文字「' + target.matched + '」识别为 ' + fullDate(target.key);
      } else if (target.source === 'manual') {
        els.detectChip.title = '已手动选择日期：' + fullDate(target.key);
      } else {
        els.detectChip.title = '自动记在今天：' + fullDate(target.key);
      }
    }

    const autoOn = state.composerDate === null;
    els.pillAuto.classList.toggle('is-active', autoOn);
    els.pillAuto.setAttribute('aria-pressed', autoOn ? 'true' : 'false');

    let matchedOffset = false;
    document.querySelectorAll('.date-pill[data-date-offset]').forEach((pill) => {
      const key = D.addDays(state.today, Number(pill.dataset.dateOffset));
      const on = state.composerDate !== null && state.composerDate === key;
      if (on) matchedOffset = true;
      pill.classList.toggle('is-active', on);
      pill.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const isCustom = state.composerDate !== null && !matchedOffset;
    els.datePickWrap.classList.toggle('is-active', isCustom);
    els.datePickWrap.classList.toggle('has-custom', isCustom);
    els.datePickInput.value = state.composerDate || '';
  }

  // ───────────────────────── calendar ─────────────────────────

  function syncCalendarModeUI() {
    const cn = state.calMode === 'cn';
    els.calendarCard.dataset.calMode = state.calMode;
    els.calModeJp.classList.toggle('is-active', !cn);
    els.calModeJp.setAttribute('aria-selected', cn ? 'false' : 'true');
    els.calModeCn.classList.toggle('is-active', cn);
    els.calModeCn.setAttribute('aria-selected', cn ? 'true' : 'false');
    els.calAlmanac.hidden = !cn;
    // Weekday header: 日一二三四五六 in Chinese mode, 日月火水木金土 in Japanese mode.
    if (els.calWeekdays) {
      const labels = cn ? ['日', '一', '二', '三', '四', '五', '六'] : ['日', '月', '火', '水', '木', '金', '土'];
      const spans = els.calWeekdays.children;
      for (let i = 0; i < spans.length && i < labels.length; i++) spans[i].textContent = labels[i];
    }
  }

  // Folded (default) → only the slim summary bar is shown, so the to-dos stay in front.
  function syncCalendarOpenUI() {
    const open = state.settings.calendarOpen === true;
    els.calendarCard.classList.toggle('is-collapsed', !open);
    els.calBody.hidden = !open;
    els.calToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    els.calToggleHint.textContent = open ? '收起日历' : '展开日历';
    els.calToggle.title = '点一下' + (open ? '收起' : '展开') + '日历（日本日历 / 中国老黄历）；按住日历任意位置拖动可移动便签';
  }

  function toggleCalendar() {
    const open = state.settings.calendarOpen !== true;
    state.settings.calendarOpen = open;
    syncCalendarOpenUI();
    closeColorPopover();
    commitSettings({ calendarOpen: open });
    if (open) renderCalendar();
  }

  // Slim bar text: the focused date (picked day or today) plus lunar / holiday info.
  function updateCalendarToggleUI() {
    const focusKey = state.filterDate || state.today;
    const fd = D.parseKey(focusKey);
    const cn = state.calMode === 'cn';
    els.calToggleMain.textContent = (state.filterDate ? '已选 ' : '')
      + (fd.getMonth() + 1) + '月' + fd.getDate() + '日 周' + C.WEEK_CN[fd.getDay()];
    let sub = '';
    if (cn) {
      const fi = C.getDayInfo(focusKey);
      sub = fi.lunarFull;
      if (fi.festivals.length) sub += ' · ' + fi.festivals[0].name;
      else if (fi.jieQi) sub += ' · ' + fi.jieQi;
    } else {
      const ji = D.getDateInfo(focusKey);
      sub = D.eraLabel(fd.getFullYear(), fd.getMonth());
      if (ji.holiday) sub += ' · ' + ji.holiday;
      else if (ji.observance) sub += ' · ' + ji.observance;
    }
    els.calToggleSub.textContent = sub;
  }

  const C = window.HibiChinese;

  function setCalendarMode(mode) {
    const next = mode === 'cn' ? 'cn' : 'jp';
    if (state.calMode === next) return;
    state.calMode = next;
    state.settings.calMode = next;
    closeColorPopover();
    syncCalendarModeUI();
    renderCalendar();
    commitSettings({ calMode: next });
  }

  function renderCalendar() {
    window.HibiCalendar.render({
      gridEl: els.calGrid,
      ymEl: els.calYM,
      eraEl: els.calEra,
      footDateEl: els.calFootDate,
      footEventEl: els.calFootEvent,
      almanacEl: els.calAlmanac,
      alLunarEl: els.alLunar,
      alGzEl: els.alGz,
      alYiEl: els.alYi,
      alJiEl: els.alJi,
      mode: state.calMode,
      year: state.viewYear,
      month0: state.viewMonth,
      todayKey: state.today,
      filterDate: state.filterDate,
      onDayClick: handleDayClick,
    });
    els.calPrev.disabled = state.viewYear <= 1970 && state.viewMonth <= 0;
    els.calNext.disabled = state.viewYear >= 2050 && state.viewMonth >= 11;
    els.calToday.classList.toggle('is-soft-active', Boolean(state.filterDate) || state.viewYear !== D.parseKey(state.today).getFullYear() || state.viewMonth !== D.parseKey(state.today).getMonth());
    updateCalendarToggleUI();
  }

  function handleDayClick(key) {
    if (state.filterDate === key) {
      state.filterDate = null;
    } else {
      state.filterDate = key;
      const d = D.parseKey(key);
      state.viewYear = d.getFullYear();
      state.viewMonth = d.getMonth();
      if (state.tab !== 'notes') {
        state.tab = 'notes';
        syncTabUI();
      }
    }
    closeColorPopover();
    renderCalendar();
    renderNotes(true);
  }

  function handleCalNav(delta) {
    let y = state.viewYear;
    let m = state.viewMonth + delta;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    if (y < 1970 || y > 2050) return;
    state.viewYear = y;
    state.viewMonth = m;
    state.filterDate = null;
    closeColorPopover();
    renderCalendar();
    renderNotes(true);
  }

  function goToday() {
    const d = D.parseKey(state.today);
    state.viewYear = d.getFullYear();
    state.viewMonth = d.getMonth();
    state.filterDate = null;
    closeColorPopover();
    renderCalendar();
    renderNotes(true);
  }

  // ───────────────────────── notes list ─────────────────────────

  function sortNotes(list) {
    const today = state.today;
    const yesterday = D.addDays(today, -1);
    const priority = (n) => (n.date === today ? 0 : n.date === yesterday ? 1 : n.date > today ? 2 : 3);
    return list.slice().sort((a, b) => {
      const pa = priority(a);
      const pb = priority(b);
      if (pa !== pb) return pa - pb;
      if (pa === 2) return a.date.localeCompare(b.date) || b.createdAt.localeCompare(a.createdAt);
      if (pa === 3) return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  function renderNotes(options) {
    const opts = options || {};
    const keepScroll = Boolean(opts.keepScroll);
    const prevScroll = els.notesList.scrollTop;
    const total = state.notes.length;
    const all = collectOccurrences(state.today);
    let visible = state.filterDate
      ? occurrencesOnDate(state.filterDate).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : sortNotes(all);

    els.notesCount.textContent = state.filterDate ? visible.length + ' / ' + total + ' 张' : all.length + ' 张';

    const stockTab = state.tab !== 'notes';
    if (state.filterDate) {
      const d = D.parseKey(state.filterDate);
      els.filterText.textContent = (d.getMonth() + 1) + '/' + d.getDate() + '（' + D.WEEK_JP[d.getDay()] + '）的便签';
      els.filterChip.hidden = stockTab;
      els.filterChip.title = '只看 ' + fullDate(state.filterDate) + ' 的便签 · 点击显示全部';
      els.notesLegend.hidden = true;
    } else {
      els.filterChip.hidden = true;
      els.notesLegend.hidden = stockTab;
    }

    els.notesList.textContent = '';
    if (!visible.length) {
      els.emptyState.hidden = stockTab;
      if (state.filterDate) {
        els.emptyTitle.textContent = '这一天还没有便签';
        els.emptySub.textContent = '点上面的日期标签显示全部，或者现在写一张贴在这天。';
        els.emptyBtn.hidden = false;
      } else {
        els.emptyTitle.textContent = '便签墙空空的';
        els.emptySub.textContent = '在上面写一张贴上去吧，完成后点 Done 就能撕掉。';
        els.emptyBtn.hidden = true;
      }
    } else {
      els.emptyState.hidden = true;
      const frag = document.createDocumentFragment();
      visible.forEach((note, idx) => frag.appendChild(buildNoteEl(note, idx)));
      els.notesList.appendChild(frag);
    }

    const newId = state.newNoteId;
    if (newId) state.newNoteId = null;
    if (keepScroll) els.notesList.scrollTop = prevScroll;
    else els.notesList.scrollTop = 0;
  }

  function makeButton(className, title, label, iconHtml, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    if (title) btn.title = title;
    if (label) btn.setAttribute('aria-label', label);
    if (iconHtml) btn.innerHTML = iconHtml;
    if (onClick) btn.addEventListener('click', onClick);
    return btn;
  }

  function buildNoteEl(note, idx) {
    const sd = shortDate(note.date);
    const card = document.createElement('article');
    card.className = 'note is-' + sd.rel + (note.isRecurring ? ' is-recurring' : '') + (note.isOverdue ? ' is-overdue' : '');
    card.dataset.id = note.id;
    card.dataset.date = note.date;
    if (note.isRecurring) card.dataset.repeat = note.repeat;
    card.style.setProperty('--tilt', idx % 3 === 0 ? '-0.32deg' : idx % 3 === 1 ? '0.26deg' : '-0.1deg');
    if (state.newNoteId === note.id) card.classList.add('is-new');

    const main = document.createElement('div');
    main.className = 'note-main';

    const meta = document.createElement('div');
    meta.className = 'note-meta';
    const badge = document.createElement('span');
    badge.className = 'date-badge';
    badge.textContent = sd.chip;
    meta.appendChild(badge);
    if (note.isRecurring) {
      const ruleLabel = repeatLabelOf(note);
      const rep = document.createElement('span');
      rep.className = 'repeat-tag';
      rep.title = '定期任务「' + ruleLabel + '」：点 Done 只划掉今天这一次，明天 / 下次还会自动提醒；不想再提醒请点旁边的「不再提醒」';
      rep.innerHTML = ICON_REPEAT_SMALL;
      const txt = document.createElement('span');
      txt.textContent = ruleLabel;
      rep.appendChild(txt);
      meta.appendChild(rep);
      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'repeat-delete-btn';
      stopBtn.textContent = '不再提醒';
      stopBtn.title = '彻底删除这个定期任务，以后不再提醒（点 Done 只划掉今天，明天 / 下次还会自动提醒）';
      stopBtn.setAttribute('aria-label', '删除定期任务，以后不再提醒');
      stopBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleDeleteSeries(note.id, card);
      });
      meta.appendChild(stopBtn);
    }
    if (sd.rel === 'yesterday') {
      const tag = document.createElement('span');
      tag.className = 'remind-tag';
      tag.textContent = '别忘了';
      tag.title = '这是昨天记下的便签，完成后记得点 Done 撕掉';
      meta.appendChild(tag);
    } else if (note.isOverdue) {
      const tag = document.createElement('span');
      tag.className = 'remind-tag';
      tag.textContent = '还没划掉';
      tag.title = '这一天的定期任务还没点 Done，完成后点 Done 划掉它';
      meta.appendChild(tag);
    }
    if (note.color) {
      const dot = document.createElement('span');
      dot.className = 'custom-dot';
      dot.style.backgroundColor = note.color;
      dot.title = '自定义字色 ' + note.color;
      meta.appendChild(dot);
    }
    main.appendChild(meta);

    if (state.editingId === note.id) {
      main.appendChild(buildEditArea(note));
    } else {
      const text = document.createElement('div');
      text.className = 'note-text';
      text.textContent = note.text;
      if (note.color) text.style.color = note.color;
      text.title = '双击可以改字';
      text.addEventListener('dblclick', () => startEdit(note.id));
      main.appendChild(text);
    }

    const side = document.createElement('div');
    side.className = 'note-side';

    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'done-btn';
    done.title = note.isRecurring
      ? '今天做完了就点它：只划掉今天这一次，明天 / 下次还会自动提醒，不用重新输入'
      : '完成了，撕掉这张便签';
    done.setAttribute('aria-label', note.isRecurring ? '完成这一次定期任务' : '完成并删除这张便签');
    const check = document.createElement('span');
    check.className = 'done-check';
    check.textContent = '✓';
    const label = document.createElement('span');
    label.className = 'done-txt';
    label.textContent = 'Done';
    done.append(check, label);
    done.addEventListener('click', () => handleDone(note.id, card, done, note.date));
    side.appendChild(done);

    const tools = document.createElement('div');
    tools.className = 'note-tools';
    tools.appendChild(makeButton('tool-btn tool-color', '调整这张便签的字色', '调整字色', ICON_PALETTE, (e) => {
      e.stopPropagation();
      toggleColorPopover(note.id, e.currentTarget);
    }));
    tools.appendChild(makeButton('tool-btn tool-edit', '编辑文字（也可以双击便签）', '编辑文字', ICON_PENCIL, () => startEdit(note.id)));
    if (note.isRecurring) {
      tools.appendChild(makeButton('tool-btn tool-trash', '删除整个定期（以后不再提醒）；只是今天做完了请点 Done，明天 / 下次会自动接着提醒', '删除定期便签', ICON_TRASH, (e) => {
        e.stopPropagation();
        handleDeleteSeries(note.id, card);
      }));
    }
    side.appendChild(tools);

    card.append(main, side);
    return card;
  }

  function autoGrowComposer() {
    const el = els.noteInput;
    el.style.height = 'auto';
    const next = Math.min(96, Math.max(46, el.scrollHeight));
    el.style.height = next + 'px';
    el.style.overflowY = el.scrollHeight > 96 ? 'auto' : 'hidden';
  }

  function autoGrowEdit(el) {
    el.style.height = 'auto';
    const next = Math.min(160, Math.max(30, el.scrollHeight));
    el.style.height = next + 'px';
    el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden';
  }

  function buildEditArea(note) {
    const ta = document.createElement('textarea');
    ta.className = 'note-edit';
    ta.value = note.text;
    ta.maxLength = 600;
    ta.rows = 2;
    ta.setAttribute('aria-label', '编辑便签文字');
    let finished = false;

    const finish = async (save) => {
      if (finished) return;
      finished = true;
      if (!save) {
        state.editingId = null;
        renderNotes({ keepScroll: true });
        return;
      }
      const val = ta.value.trim();
      if (!val) {
        state.editingId = null;
        renderNotes({ keepScroll: true });
        showToast('内容不能是空的，原文保留着', 'info');
        return;
      }
      if (val === note.text) {
        state.editingId = null;
        renderNotes({ keepScroll: true });
        return;
      }
      let res = null;
      try { res = await api.updateNote(note.id, { text: val }); } catch (_) { /* ignore */ }
      if (res && res.id) {
        const local = state.notes.find((n) => n.id === note.id);
        if (local) Object.assign(local, res);
        showToast('改好了', 'ok', { duration: 2400 });
      } else {
        showToast('没能保存修改，请再试一次', 'error');
      }
      state.editingId = null;
      renderNotes({ keepScroll: true });
    };

    ta.addEventListener('input', () => autoGrowEdit(ta));
    ta.addEventListener('blur', () => { finish(true); });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        finish(true);
      }
    });
    setTimeout(() => {
      if (document.body.contains(ta)) {
        autoGrowEdit(ta);
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    }, 0);
    return ta;
  }

  function startEdit(id) {
    if (state.editingId) return;
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    closeColorPopover();
    state.editingId = id;
    renderNotes({ keepScroll: true });
  }

  async function handleAdd() {
    if (state.adding || voice.isActive()) return;
    const raw = els.noteInput.value;
    if (!raw.trim()) {
      nudgeComposer();
      showToast('先写点内容，再贴上去吧', 'info', { duration: 2600 });
      return;
    }
    const target = computeTarget();
    const rep = computeComposerRepeat();
    state.adding = true;
    els.btnAdd.classList.add('is-busy');
    let res = null;
    const payload = { text: raw, date: target.key, color: null };
    if (rep.rule) {
      payload.repeat = rep.rule;
      if (rep.rule === 'monthly' && rep.day) payload.repeatDay = rep.day;
      if (rep.rule === 'weekly' && Number.isInteger(rep.weekday)) payload.repeatWeekday = rep.weekday;
    }
    try { res = await api.addNote(payload); } catch (_) { /* ignore */ }
    state.adding = false;
    els.btnAdd.classList.remove('is-busy');
    if (!res || !res.ok) {
      showToast((res && res.error) || '没能保存便签，请再试一次', 'error');
      return;
    }

    const storedRule = repeatRuleOf(res.note);
    const rel = dateRel(res.note.date);
    let shownDate = res.note.date;
    let repLabel = '';
    if (storedRule) {
      shownDate = visibleOccurrenceDate(res.note, storedRule, state.today) || res.note.date;
      repLabel = D.describeRepeat(res.note.date, storedRule, repeatOptsOf(res.note));
    }
    if (state.filterDate && state.filterDate !== shownDate) state.filterDate = null;
    state.notes.push(res.note);
    state.newNoteId = res.note.id;
    els.noteInput.value = '';
    state.composerDate = null;
    state.composerRepeat = null;
    els.datePickInput.value = '';
    autoGrowComposer();
    updateComposerUI();

    if (storedRule) {
      if (shownDate === state.today) {
        showToast('已贴在今天 · ' + repLabel + (rep.detected ? '（从文字识别）' : '') + '，到日子会自动提醒', 'ok', { duration: 3600 });
      } else {
        showToast('已设定定期：' + repLabel + ' · 下次 ' + shortDate(shownDate).chip, 'ok', { duration: 3600 });
      }
    } else if (rel === 'yesterday') {
      showToast('已贴到昨天，会用橙字提醒你', 'ok', { duration: 3400 });
    } else if (target.source === 'text') {
      showToast('已识别日期，贴到 ' + shortDate(res.note.date).chip, 'ok', { duration: 3400 });
    } else {
      showToast('已贴在 ' + shortDate(res.note.date).chip, 'ok', { duration: 2400 });
    }
    renderCalendar();
    renderNotes();
    els.noteInput.focus();
  }

  function nudgeComposer() {
    els.composerCard.classList.remove('is-shaking');
    void els.composerCard.offsetWidth;
    els.composerCard.classList.add('is-shaking');
    setTimeout(() => els.composerCard.classList.remove('is-shaking'), 480);
    els.noteInput.focus();
  }

  function burstConfetti(card, btn) {
    const cr = card.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const cx = br.left - cr.left + br.width / 2;
    const cy = br.top - cr.top + br.height / 2;
    const colors = ['#E24F41', '#F2A65A', '#6FC7B8', '#F4C95D', '#D98BB5', '#7DA7E0'];
    const what = ['dot', 'dot', 'dot', 'dot', 'dot', 'dot', 'heart', 'star', 'dot'];
    for (let i = 0; i < what.length; i++) {
      const p = document.createElement('i');
      const kind = what[i];
      p.className = 'crumb crumb-' + kind;
      const ang = (-160 + i * 17 + (Math.random() * 16 - 8)) * Math.PI / 180;
      const dist = 26 + Math.random() * 24;
      p.style.setProperty('--cx', cx + 'px');
      p.style.setProperty('--cy', cy + 'px');
      p.style.setProperty('--dx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      p.style.setProperty('--dy', (Math.sin(ang) * dist - 8).toFixed(1) + 'px');
      p.style.setProperty('--rot', Math.round(Math.random() * 160 - 80) + 'deg');
      p.style.setProperty('--clr', colors[i % colors.length]);
      p.style.animationDelay = (Math.random() * 40).toFixed(0) + 'ms';
      if (kind === 'heart') p.textContent = '♥';
      if (kind === 'star') p.textContent = '✦';
      card.appendChild(p);
      setTimeout(() => { if (p.parentNode) p.parentNode.removeChild(p); }, 900);
    }
  }

  // Friendly phrase for where a recurring task goes after ticking off one occurrence.
  function recurringNextPhrase(nextOcc) {
    if (!nextOcc) return '';
    if (nextOcc === state.today) return '今天 ' + mdOf(nextOcc) + ' 还会自动提醒';
    if (nextOcc === D.addDays(state.today, 1)) return '明天 ' + mdOf(nextOcc) + ' 还会自动提醒';
    const sd = shortDate(nextOcc);
    return '下次 ' + sd.chip.replace(' · ', '（') + '）还会自动提醒';
  }

  async function handleDone(id, card, btn, occDate) {
    if (card.classList.contains('is-completing') || card.classList.contains('is-leaving')) return;
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const recurring = Boolean(repeatRuleOf(note));
    const when = occDate || note.date;
    // Repeatedly clicking Done must not tick off future days/months and push the
    // card further into the future; tell the user how to stop the series instead.
    if (recurring && when > state.today) {
      showToast('这是未来的定期任务，还不能提前划掉；不想再提醒请点「不再提醒」', 'error', { duration: 4500 });
      return;
    }
    const start = performance.now();
    card.classList.add('is-completing');
    btn.disabled = true;
    const label = btn.querySelector('.done-txt');
    if (label) label.textContent = 'Done!';
    burstConfetti(card, btn);

    let res = null;
    if (recurring) {
      try { res = await api.completeOccurrence(id, when); } catch (_) { res = null; }
    } else {
      try { res = await api.deleteNote(id); } catch (_) { res = null; }
    }
    if (!res || (recurring && res.ok === false)) {
      card.classList.remove('is-completing');
      btn.disabled = false;
      if (label) label.textContent = 'Done';
      showToast((recurring && res && res.error) || (recurring ? '没能记下这一次，请再试一次' : '没能删掉这张便签，请再试一次'), 'error', { duration: 4500 });
      return;
    }
    const wait = Math.max(0, 270 - (performance.now() - start));
    if (wait) await delay(wait);
    card.classList.add('is-leaving');
    await delay(340);

    if (recurring) {
      // Tick off only this occurrence; the template stays and moves on to the next date.
      if (res.note) Object.assign(note, res.note);
      else if (!Array.isArray(note.doneOn)) note.doneOn = [when];
      else if (!note.doneOn.includes(when)) note.doneOn.push(when);
      renderNotes({ keepScroll: true });
      const rule = repeatRuleOf(note);
      const nextOcc = rule ? visibleOccurrenceDate(note, rule, state.today) : null;
      const head = when === state.today ? '今天这一次记下啦' : '记下了 ' + shortDate(when).chip + ' 这一次';
      showToast('Done！' + head + (nextOcc && nextOcc !== when ? ' · ' + recurringNextPhrase(nextOcc) : '') + ' · 不想再提醒请点「不再提醒」', 'ok', {
        actionLabel: '撤销',
        duration: 6500,
        undo: { id, date: when },
        onAction: undoComplete,
      });
      return;
    }

    state.notes = state.notes.filter((n) => n.id !== id);
    if (state.editingId === id) state.editingId = null;
    if (state.colorNoteId === id) closeColorPopover();
    renderNotes({ keepScroll: true });
    showToast('撕掉一张便签', 'ok', {
      actionLabel: '撤销',
      duration: 6500,
      undo: { note: res.note, index: res.index },
      onAction: undoDelete,
    });
  }

  async function undoComplete(undo) {
    if (!undo) return;
    let res = null;
    try { res = await api.uncompleteOccurrence(undo.id, undo.date); } catch (_) { res = null; }
    if (!res || res.ok === false) {
      showToast('没能恢复这一次，再试一次吧', 'error');
      return;
    }
    const local = state.notes.find((n) => n.id === undo.id);
    if (local && res.note) Object.assign(local, res.note);
    state.newNoteId = undo.id;
    renderCalendar();
    renderNotes({ keepScroll: true });
    showToast('这一次又变回没做了', 'info', { duration: 2600 });
  }

  async function handleDeleteSeries(id, card) {
    if (card.classList.contains('is-leaving')) return;
    let res = null;
    try { res = await api.deleteNote(id); } catch (_) { res = null; }
    if (!res) {
      showToast('没能删掉这个定期便签，请再试一次', 'error');
      return;
    }
    card.classList.add('is-leaving');
    await delay(340);
    state.notes = state.notes.filter((n) => n.id !== id);
    if (state.editingId === id) state.editingId = null;
    if (state.colorNoteId === id) closeColorPopover();
    renderNotes({ keepScroll: true });
    showToast('已删除这个定期便签，以后不再提醒', 'ok', {
      actionLabel: '撤销',
      duration: 6500,
      undo: { note: res.note, index: res.index },
      onAction: undoDelete,
    });
  }

  async function undoDelete(undo) {
    if (!undo) return;
    let restored = null;
    try { restored = await api.restoreNote(undo.note, undo.index); } catch (_) { /* ignore */ }
    if (!restored) {
      showToast('没能恢复便签，再试一次吧', 'error');
      return;
    }
    if (!state.notes.some((n) => n.id === restored.id)) state.notes.push(restored);
    state.newNoteId = restored.id;
    if (state.filterDate) {
      const rule = repeatRuleOf(restored);
      const okOnFilter = rule ? noteAppliesOn(restored, state.filterDate) : restored.date === state.filterDate;
      if (!okOnFilter) state.filterDate = null;
    }
    renderCalendar();
    renderNotes();
    showToast(repeatRuleOf(restored) ? '定期便签又贴回来啦' : '便签又贴回来啦', 'ok', { duration: 2600 });
  }

  // ───────────────────────── fridge stock list ─────────────────────────

  const ICON_MINUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>';
  const ICON_PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  const ICON_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff\u31f0-\u31ff\uff66-\uff9d]/;

  function isKanaName(name) {
    return KANA_RE.test(String(name || ''));
  }

  // Decide which language the reminder should speak in.
  function resolveStockLang(name) {
    const mode = state.settings.stockVoiceLang || 'ja';
    if (mode === 'ja') return 'ja';
    if (mode === 'zh') return 'zh';
    return isKanaName(name) ? 'ja' : 'zh';
  }

  // Spoken (and shown) line for an item, e.g. 「鸡蛋还剩1个了哦」「納豆、残り1個だよ」.
  function stockLine(item, lang) {
    const name = item.name;
    if (lang === 'ja') {
      if (item.count <= 0) return name + '、なくなりました。買ってきてね';
      if (item.count === 1) return name + '、残り1個だよ';
      return name + '、あと' + item.count + '個あるよ';
    }
    if (item.count <= 0) return name + '没有了，记得买哦';
    if (item.count === 1) return name + '还剩1个了哦';
    return name + '还有' + item.count + '个';
  }

  // Short sub-label under the item name; empty when there is plenty left.
  function stockNote(item) {
    const lang = resolveStockLang(item.name);
    if (item.count <= 0) return lang === 'ja' ? 'なくなったよ・買ってきてね' : '没了，记得买哦';
    if (item.count === 1) return lang === 'ja' ? '残り1個だよ' : '只剩 1 个了，快没了';
    return '';
  }

  // ── 賞味期限 (best-before date) ──
  const EXPIRY_SOON_DAYS = 3;

  function expiryDays(item) {
    if (!item || !item.expiry) return null;
    const today = state.today || D.todayKey();
    return D.diffDays(today, item.expiry);
  }

  function expiryState(item) {
    const d = expiryDays(item);
    if (d === null) return null;
    if (d < 0) return 'overdue';
    if (d === 0) return 'today';
    if (d <= EXPIRY_SOON_DAYS) return 'soon';
    return 'ok';
  }

  // In stock and about to expire (or already expired).
  function expiringSoon(item) {
    if (!item || item.count <= 0) return false;
    const st = expiryState(item);
    return st === 'overdue' || st === 'today' || st === 'soon';
  }

  function mdOf(key) {
    const d = D.parseKey(key);
    return (d.getMonth() + 1) + '/' + d.getDate();
  }

  function cnDateOf(key) {
    const d = D.parseKey(key);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function expiryRemainText(item, short) {
    const d = expiryDays(item);
    if (d === null) return '';
    if (d < 0) return short ? '已过期 ' + (-d) + ' 天' : '已过期 ' + (-d) + ' 天';
    if (d === 0) return '今天到期';
    return short ? d + ' 天后到期' : '还剩 ' + d + ' 天';
  }

  // Spoken reminder phrase for the expiry date.
  function expirySpeech(item, lang) {
    const d = expiryDays(item);
    if (d === null) return '';
    const dt = cnDateOf(item.expiry);
    if (lang === 'ja') {
      if (d < 0) return '賞味期限を' + (-d) + '日過ぎてるよ。確認してね';
      if (d === 0) return '賞味期限は今日まで。早めに食べてね';
      return '賞味期限は' + dt + '、あと' + d + '日。早めに食べてね';
    }
    if (d < 0) return '已经过期' + (-d) + '天了，别吃了哦';
    if (d === 0) return '今天到期，赶快吃掉哦';
    return dt + '到期，还有' + d + '天，赶快吃掉哦';
  }

  // Full spoken line: stock level (out / last one) + expiry warning when due.
  function stockAlertLine(item, lang) {
    const base = item.count <= 1 ? stockLine(item, lang) : '';
    const exp = expiringSoon(item) ? expirySpeech(item, lang) : '';
    const sep = lang === 'ja' ? '、' : '，';
    if (base && exp) return base + sep + exp;
    if (exp) return item.name + sep + exp;
    return base || stockLine(item, lang);
  }

  function fallbackSpeak(text, lang) {
    try {
      if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') return false;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang === 'ja' ? 'ja-JP' : 'zh-CN';
      u.rate = 1;
      u.volume = 1;
      window.speechSynthesis.speak(u);
      return true;
    } catch (_) {
      return false;
    }
  }

  // ── voices: play the gentle neural clips synthesised by the main process ──
  let audioStop = null; // stops the clip that is currently playing (if any)

  function base64ToBlob(b64, mime) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || 'audio/mpeg' });
  }

  // Play a base64 MP3 returned by tts:speak. Resolves when the line finishes (or fails).
  function playVoiceClip(res) {
    if (!res || !res.audio) return Promise.resolve(false);
    if (audioStop) { try { audioStop(); } catch (_) { /* ignore */ } }
    return new Promise((resolve) => {
      let url = '';
      let timer = null;
      let done = false;
      const audio = new Audio();
      const finish = (ok) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        try { audio.onended = null; audio.onerror = null; audio.pause(); } catch (_) { /* ignore */ }
        try { if (url) URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
        if (audioStop === stop) audioStop = null;
        resolve(ok);
      };
      const stop = () => finish(true);
      audioStop = stop;
      try {
        url = URL.createObjectURL(base64ToBlob(res.audio, res.mime));
        audio.src = url;
        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        // Safety net: never let a stuck clip block the next briefing part.
        timer = setTimeout(() => finish(true), 5000 + String(res.text || '').length * 500);
        const p = audio.play();
        if (p && typeof p.then === 'function') p.catch(() => finish(false));
      } catch (_) {
        finish(false);
      }
    });
  }

  // Ask the main process to say a line. Online voices come back as an MP3 clip to play here;
  // the offline Windows voice speaks directly in the main process.
  async function speakViaMain(text, lang, voice) {
    let res = null;
    try { res = await api.speak(text, lang, voice || null); } catch (_) { res = null; }
    if (res && res.ok) {
      if (res.audio) await playVoiceClip(res);
      return res;
    }
    fallbackSpeak(text, lang);
    return res;
  }

  async function previewSpeak(text, lang, voice) {
    return speakViaMain(text, lang, voice);
  }

  function previewVoiceSample(voice) {
    const samples = {
      cute: ['プリン、残り1個だよ、賞味期限は今日まで。早めに食べてね', 'ja'],
      shin: ['プリン、残り1個だよ〜。早めに食べてね！', 'ja'],
      xiaoxiao: ['鸡蛋还剩1个了哦', 'zh'],
      xiaoyi: ['鸡蛋还剩1个了哦', 'zh'],
      nanami: ['納豆、残り1個だよ', 'ja'],
      system: ['鸡蛋还剩1个了哦', 'zh'],
    };
    const sp = samples[voice] || samples.cute;
    previewSpeak(sp[0], sp[1], voice);
  }

  async function speakStockLine(item, explicit) {
    const lang = resolveStockLang(item.name);
    const text = stockAlertLine(item, lang);
    showToast(text, 'voice', { duration: 3800 });
    if (!explicit && state.settings.stockVoice === false) return { text, lang, skipped: true };
    const res = await speakViaMain(text, lang, state.settings.ttsVoice || 'cute');
    if (!res || !res.ok) console.warn('[stock] speech unavailable:', (res && res.error) || 'no voice');
    return { text, lang, res };
  }

  function buildStockEl(item, addedId, fx) {
    const status = item.count <= 0 ? 'out' : item.count === 1 ? 'low' : 'ok';
    // Once the food is used up, stop all expiry colouring and flashing until it is restocked.
    const expState = item.count > 0 ? expiryState(item) : null;
    // On the best-before day itself the whole row turns red and pulses softly.
    const dueToday = expState === 'today' && item.count > 0;
    const row = document.createElement('div');
    row.className = 'stock-item is-' + status + (dueToday ? ' is-expiring-today' : '') + (item.id === addedId ? ' is-new' : '');
    row.dataset.stockId = item.id;
    row.dataset.name = item.name;
    row.dataset.count = String(item.count);
    row.dataset.expiry = item.expiry || '';

    const info = document.createElement('div');
    info.className = 'stock-info';
    const nameEl = document.createElement('span');
    nameEl.className = 'stock-name';
    nameEl.textContent = item.name;
    nameEl.title = '「' + item.name + '」— 双击就能改名字（比如改成日语「パン」）';
    info.appendChild(nameEl);
    const noteText = stockNote(item);
    if (noteText) {
      const noteEl = document.createElement('span');
      noteEl.className = 'stock-note';
      noteEl.textContent = noteText;
      info.appendChild(noteEl);
    }
    const expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'stock-expiry' + (expState ? ' is-' + expState : ' is-none');
    expBtn.dataset.stockAction = 'expiry';
    if (item.expiry) {
      const datePart = document.createElement('span');
      datePart.className = 'stock-expiry-when';
      datePart.textContent = '賞味期限 ' + mdOf(item.expiry);
      const remainPart = document.createElement('span');
      remainPart.className = 'stock-expiry-remain';
      remainPart.textContent = expiryRemainText(item);
      expBtn.append(datePart, remainPart);
      expBtn.title = item.count <= 0
        ? '已经吃光啦，赏味期限暂停提醒；补货后会重新提醒（' + cnDateOf(item.expiry) + '）— 点一下改日期，清空则去掉'
        : '賞味期限 ' + cnDateOf(item.expiry) + '（' + expiryRemainText(item) + '）— 点一下改日期，清空则去掉';
    } else {
      expBtn.textContent = '＋ 賞味期限';
      expBtn.title = '给「' + item.name + '」加上賞味期限，快到期会提醒你赶快吃掉';
    }
    info.appendChild(expBtn);

    const stepper = document.createElement('div');
    stepper.className = 'stock-stepper';

    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'stock-step stock-minus';
    minus.dataset.stockAction = 'minus';
    minus.innerHTML = ICON_MINUS;
    minus.disabled = item.count <= 0;
    minus.title = item.count <= 0 ? '已经吃光啦，买回来再点 + 吧' : '吃掉一个「' + item.name + '」';
    minus.setAttribute('aria-label', '吃掉一个' + item.name);

    const qty = document.createElement('button');
    qty.type = 'button';
    qty.className = 'stock-qty' + (fx && fx.id === item.id ? ' is-pop' : '');
    qty.dataset.stockAction = 'speak';
    qty.title = '点一下，听一听还剩多少';
    qty.setAttribute('aria-label', item.name + ' 还剩 ' + item.count + ' 个，点一下听语音');
    const num = document.createElement('b');
    num.textContent = String(item.count);
    const unit = document.createElement('small');
    unit.textContent = '个';
    qty.append(num, unit);

    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'stock-step stock-plus';
    plus.dataset.stockAction = 'plus';
    plus.innerHTML = ICON_PLUS;
    plus.title = '买回一个「' + item.name + '」';
    plus.setAttribute('aria-label', '买回一个' + item.name);

    stepper.append(minus, qty, plus);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'stock-remove';
    remove.dataset.stockAction = 'remove';
    remove.innerHTML = ICON_X;
    remove.title = '从存货单移除「' + item.name + '」';
    remove.setAttribute('aria-label', '从存货单移除' + item.name);

    row.append(info, stepper, remove);
    return row;
  }

  function renderStock(options) {
    const opts = options || {};
    const prevScroll = els.stockList.scrollTop;
    const total = state.inventory.length;
    els.stockCount.textContent = total + ' 件';

    const lowItems = state.inventory.filter((it) => it.count === 1);
    const outItems = state.inventory.filter((it) => it.count <= 0);
    const soonItems = state.inventory.filter((it) => expiringSoon(it));
    const alertIds = new Set();
    outItems.concat(lowItems, soonItems).forEach((it) => alertIds.add(it.id));
    const alerts = alertIds.size;
    const outNow = outItems.length > 0;
    els.tabStock.classList.toggle('has-alert', alerts > 0 && !outNow);
    els.tabStock.classList.toggle('has-out', outNow);
    if (alerts > 0) {
      const parts = outItems.map((it) => it.name + '没了')
        .concat(lowItems.map((it) => it.name + '只剩1个'))
        .concat(soonItems.map((it) => it.name + ' ' + mdOf(it.expiry) + '到期'));
      els.tabStock.title = '冰箱存货单：' + parts.join('、');
    } else {
      els.tabStock.title = '冰箱存货单：吃掉一个点 −，买回一个点 +，快没了或快到期了会语音提醒';
    }

    const addedId = state.newStockId || null;
    state.newStockId = null;
    const fx = state.stockFx;
    state.stockFx = null;

    els.stockList.textContent = '';
    if (!total) {
      els.stockList.hidden = true;
      els.stockEmpty.hidden = false;
      return;
    }
    els.stockList.hidden = false;
    els.stockEmpty.hidden = true;
    // Out → last one → about to expire → the rest; inside a group the soonest
    // expiry comes first, then the order they were added in.
    const rank = (it) => {
      if (it.count <= 0) return 0;
      if (it.count === 1) return 1;
      if (expiringSoon(it)) return 2;
      return 3;
    };
    const expKey = (it) => it.expiry || '9999-12-31';
    const ordered = state.inventory
      .map((it, i) => ({ it, i }))
      .sort((a, b) => {
        const r = rank(a.it) - rank(b.it);
        if (r) return r;
        const ea = expKey(a.it);
        const eb = expKey(b.it);
        if (ea !== eb) return ea < eb ? -1 : 1;
        return a.i - b.i;
      })
      .map((x) => x.it);
    const frag = document.createDocumentFragment();
    ordered.forEach((item) => frag.appendChild(buildStockEl(item, addedId, fx)));
    els.stockList.appendChild(frag);

    if (opts.keepScroll) {
      els.stockList.scrollTop = prevScroll;
    } else if (addedId) {
      const fresh = els.stockList.querySelector('.stock-item.is-new');
      if (fresh && fresh.scrollIntoView) fresh.scrollIntoView({ block: 'nearest' });
    } else {
      els.stockList.scrollTop = 0;
    }
  }

  // ───────────────────────── shopping list ─────────────────────────
  function activeShopping() {
    return (state.shoppingList || []).filter((it) => it && !it.hidden);
  }

  function buildShoppingEl(item) {
    const row = document.createElement('div');
    row.className = 'shopping-item ' + (item.source === 'auto' ? 'is-auto' : 'is-manual');
    row.dataset.shoppingId = item.id;
    row.dataset.name = item.name;

    const info = document.createElement('div');
    info.className = 'shopping-info';
    const nameEl = document.createElement('span');
    nameEl.className = 'shopping-name';
    nameEl.textContent = item.name;
    const tag = document.createElement('span');
    tag.className = 'shopping-tag';
    tag.textContent = item.source === 'auto' ? '存货≤3 自动' : '手动';
    info.append(nameEl, tag);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'shopping-remove';
    remove.dataset.shoppingAction = 'remove';
    remove.innerHTML = ICON_X;
    remove.title = '从购物清单删除「' + item.name + '」';
    remove.setAttribute('aria-label', '从购物清单删除' + item.name);
    row.append(info, remove);
    return row;
  }

  function renderShopping() {
    const items = activeShopping();
    els.shoppingCount.textContent = items.length + ' 项';
    els.tabShopping.classList.toggle('has-alert', items.length > 0);
    els.tabShopping.title = items.length
      ? '购物清单：' + items.map((it) => it.name).join('、')
      : '购物清单：存货剩 3 个及以下自动加入，也可以手动添加和删除，一键发到手机';
    els.shoppingList.textContent = '';
    if (!items.length) {
      els.shoppingList.hidden = true;
      els.shoppingEmpty.hidden = false;
    } else {
      els.shoppingList.hidden = false;
      els.shoppingEmpty.hidden = true;
      const frag = document.createDocumentFragment();
      items.forEach((it) => frag.appendChild(buildShoppingEl(it)));
      els.shoppingList.appendChild(frag);
    }
    if (els.btnSendShopping) {
      els.btnSendShopping.disabled = !items.length;
      els.btnSendShopping.title = state.mailConfig && state.mailConfig.configured
        ? '把这 ' + items.length + ' 项清单发到手机邮箱'
        : '先在设置里配置一次邮箱和授权码，就能一键发到手机';
    }
  }

  async function handleShoppingAdd() {
    const name = els.shoppingInput.value.trim();
    if (!name) { nudgeShoppingAdd(); return; }
    els.shoppingAddBtn.classList.add('is-busy');
    let res = null;
    try { res = await api.addShopping(name); } catch (_) { /* ignore */ }
    els.shoppingAddBtn.classList.remove('is-busy');
    if (!res || !res.ok) {
      showToast((res && res.error) || '没能加进购物清单', 'error');
      return;
    }
    if (res.existed) {
      showToast('「' + res.item.name + '」已经在购物清单里啦', 'info', { duration: 2200 });
    } else {
      showToast('「' + res.item.name + '」加进购物清单啦', 'ok', { duration: 2200 });
    }
    els.shoppingInput.value = '';
    await refreshShoppingFromStore();
    els.shoppingInput.focus();
  }

  async function handleShoppingRemove(id) {
    const item = activeShopping().find((it) => it.id === id);
    let res = null;
    try { res = await api.removeShopping(id); } catch (_) { /* ignore */ }
    if (res) {
      await refreshShoppingFromStore();
      showToast('「' + (item ? item.name : '这项') + '」已从购物清单删除', 'info', { duration: 2000 });
    } else {
      showToast('删除失败，再试一下', 'error');
    }
  }

  async function refreshShoppingFromStore() {
    try {
      const st = await api.getState();
      state.shoppingList = Array.isArray(st && st.shoppingList) ? st.shoppingList : [];
      renderShopping();
    } catch (_) { /* ignore */ }
  }

  function nudgeShoppingAdd() {
    els.shoppingAddRow.classList.remove('is-shaking');
    void els.shoppingAddRow.offsetWidth;
    els.shoppingAddRow.classList.add('is-shaking');
    setTimeout(() => els.shoppingAddRow.classList.remove('is-shaking'), 460);
    els.shoppingInput.focus();
  }

  function syncMailConfigUI() {
    const cfg = state.mailConfig || { configured: false };
    if (cfg.configured) {
      els.mailFrom.value = cfg.from || '';
      els.mailTo.value = cfg.to || '';
      els.mailHost.value = cfg.host || '';
      els.mailPort.value = String(cfg.port || 465);
      els.mailStatus.textContent = '已配置：' + cfg.from + ' → ' + cfg.to + '（' + cfg.host + ':' + cfg.port + '）。授权码只存在这台电脑，不会同步到另一台。';
    }
    if (els.btnSendShopping) {
      els.btnSendShopping.classList.toggle('is-ready', Boolean(cfg.configured));
    }
  }

  async function refreshMailConfig() {
    try {
      state.mailConfig = await api.mailConfigGet() || { configured: false };
    } catch (_) {
      state.mailConfig = { configured: false };
    }
    syncMailConfigUI();
    renderShopping();
    return state.mailConfig;
  }

  function openSettingsAtMail() {
    openSettings();
    if (els.mailSettingGroup && els.mailSettingGroup.scrollIntoView) {
      els.mailSettingGroup.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    setTimeout(() => els.mailFrom.focus(), 350);
  }

  async function handleMailSave() {
    const cfg = {
      from: els.mailFrom.value.trim(),
      password: els.mailPassword.value,
      to: els.mailTo.value.trim(),
      host: els.mailHost.value.trim(),
      port: els.mailPort.value.trim(),
    };
    let res = null;
    try { res = await api.mailConfigSet(cfg); } catch (_) { /* ignore */ }
    if (!res || !res.ok) {
      showToast((res && res.error) || '邮箱配置没保存成功', 'error');
      return;
    }
    els.mailPassword.value = '';
    state.mailConfig = res.config;
    syncMailConfigUI();
    renderShopping();
    showToast('邮箱已保存，点购物清单的「发到手机」试试吧', 'ok', { duration: 3000 });
  }

  async function handleMailTest() {
    if (!state.mailConfig || !state.mailConfig.configured) {
      showToast('先保存邮箱和授权码', 'error');
      return;
    }
    showToast('正在发测试邮件…', 'info', { duration: 2000 });
    let res = null;
    try { res = await api.sendTestMail(); } catch (_) { /* ignore */ }
    if (res && res.ok) showToast('测试邮件已发出，看看手机邮箱收到没', 'ok', { duration: 3600 });
    else showToast('发送失败：' + ((res && res.error) || '请检查邮箱和授权码'), 'error', { duration: 5000 });
  }

  async function handleSendShopping() {
    const cfg = await refreshMailConfig();
    if (!cfg || !cfg.configured) {
      showToast('先在设置里填一次邮箱和授权码，就能一键发到手机', 'info', { duration: 3600 });
      openSettingsAtMail();
      return;
    }
    if (!activeShopping().length) {
      showToast('购物清单是空的', 'info');
      return;
    }
    showToast('正在把购物清单发到手机…', 'info', { duration: 2200 });
    let res = null;
    try { res = await api.sendShoppingMail(); } catch (_) { /* ignore */ }
    if (res && res.ok) showToast('购物清单已发到 ' + cfg.to + ' 📱', 'ok', { duration: 3600 });
    else showToast('发送失败：' + ((res && res.error) || '请检查邮箱配置'), 'error', { duration: 5000 });
  }

  // ───────────────────────── AI task backlog ─────────────────────────
  function buildAiEl(item) {
    const row = document.createElement('div');
    row.className = 'ai-item';
    row.dataset.aiId = item.id;
    const info = document.createElement('div');
    info.className = 'ai-info';
    const text = document.createElement('span');
    text.className = 'ai-text';
    text.textContent = item.text;
    const when = document.createElement('span');
    when.className = 'ai-when';
    const created = Date.parse(item.createdAt);
    when.textContent = Number.isFinite(created)
      ? new Date(created).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) + ' 记下'
      : '';
    info.append(text, when);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'shopping-remove';
    remove.dataset.aiAction = 'remove';
    remove.innerHTML = ICON_X;
    remove.title = '这条点子已经交给 AI 或不需要了，点 × 删掉';
    remove.setAttribute('aria-label', '删除这条 AI 任务');
    row.append(info, remove);
    return row;
  }

  function renderAi() {
    const items = Array.isArray(state.aiTasks) ? state.aiTasks : [];
    els.aiCount.textContent = items.length + ' 条';
    els.aiList.textContent = '';
    if (!items.length) {
      els.aiList.hidden = true;
      els.aiEmpty.hidden = false;
    } else {
      els.aiList.hidden = false;
      els.aiEmpty.hidden = true;
      const frag = document.createDocumentFragment();
      items.forEach((it) => frag.appendChild(buildAiEl(it)));
      els.aiList.appendChild(frag);
    }
  }

  async function handleAiAdd() {
    const text = els.aiInput.value.trim();
    if (!text) {
      els.aiAddRow.classList.remove('is-shaking');
      void els.aiAddRow.offsetWidth;
      els.aiAddRow.classList.add('is-shaking');
      setTimeout(() => els.aiAddRow.classList.remove('is-shaking'), 460);
      els.aiInput.focus();
      return;
    }
    els.aiAddBtn.classList.add('is-busy');
    let res = null;
    try { res = await api.addAiTask(text); } catch (_) { /* ignore */ }
    els.aiAddBtn.classList.remove('is-busy');
    if (!res || !res.ok) {
      showToast((res && res.error) || '没能记下这个点子', 'error');
      return;
    }
    state.aiTasks.unshift(res.item);
    renderAi();
    els.aiInput.value = '';
    showToast('记下啦：「' + res.item.text.slice(0, 18) + (res.item.text.length > 18 ? '…' : '') + '」', 'ok', { duration: 2200 });
    els.aiInput.focus();
  }

  async function handleAiRemove(id) {
    const item = (state.aiTasks || []).find((it) => it.id === id);
    let res = null;
    try { res = await api.removeAiTask(id); } catch (_) { /* ignore */ }
    if (res) {
      state.aiTasks = state.aiTasks.filter((it) => it.id !== id);
      renderAi();
      showToast('已删掉「' + (item ? item.text.slice(0, 16) : '这条') + '」', 'info', { duration: 2000 });
    } else {
      showToast('删除失败，再试一下', 'error');
    }
  }

  function syncTabUI() {
    const notes = state.tab === 'notes';
    const stock = state.tab === 'stock';
    const shopping = state.tab === 'shopping';
    const ai = state.tab === 'ai';
    els.tabNotes.classList.toggle('is-active', notes);
    els.tabStock.classList.toggle('is-active', stock);
    els.tabShopping.classList.toggle('is-active', shopping);
    els.tabAi.classList.toggle('is-active', ai);
    els.tabNotes.setAttribute('aria-selected', notes ? 'true' : 'false');
    els.tabStock.setAttribute('aria-selected', stock ? 'true' : 'false');
    els.tabShopping.setAttribute('aria-selected', shopping ? 'true' : 'false');
    els.tabAi.setAttribute('aria-selected', ai ? 'true' : 'false');
    els.notesList.hidden = !notes;
    els.stockView.hidden = !stock;
    els.shoppingView.hidden = !shopping;
    els.aiView.hidden = !ai;
    els.notesLegend.hidden = !notes || Boolean(state.filterDate);
    els.stockLegend.hidden = !stock;
    els.shoppingLegend.hidden = !shopping;
    els.aiLegend.hidden = !ai;
    if (!notes) {
      els.emptyState.hidden = true;
      els.filterChip.hidden = true;
    }
  }

  function setTab(tab) {
    const next = ['stock', 'shopping', 'ai'].includes(tab) ? tab : 'notes';
    if (state.tab === next) return;
    state.tab = next;
    closeColorPopover();
    syncTabUI();
    if (next === 'stock') renderStock();
    else if (next === 'shopping') {
      renderShopping();
      refreshShoppingFromStore();
    } else if (next === 'ai') {
      renderAi();
      refreshAiFromStore();
    } else renderNotes({ keepScroll: true });
  }

  async function refreshAiFromStore() {
    try {
      const st = await api.getState();
      state.aiTasks = Array.isArray(st && st.aiTasks) ? st.aiTasks : [];
      renderAi();
    } catch (_) { /* ignore */ }
  }

  function nudgeStockAdd() {
    els.stockAddRow.classList.remove('is-shaking');
    void els.stockAddRow.offsetWidth;
    els.stockAddRow.classList.add('is-shaking');
    setTimeout(() => els.stockAddRow.classList.remove('is-shaking'), 460);
    els.stockInput.focus();
  }

  function syncStockExpiryHint() {
    if (!els.stockExpiryHint || !els.stockExpiry) return;
    const v = els.stockExpiry.value;
    const has = Boolean(v && D.isValidKey(v));
    if (els.stockExpiryClear) els.stockExpiryClear.hidden = !has;
    els.stockExpiryHint.classList.remove('is-set', 'is-soon', 'is-overdue');
    if (!has) {
      els.stockExpiryHint.textContent = '可选，快到期会提醒';
      return;
    }
    const days = D.diffDays(state.today || D.todayKey(), v);
    els.stockExpiryHint.textContent = days < 0 ? '已过期 ' + (-days) + ' 天' : days === 0 ? '今天到期' : '还有 ' + days + ' 天';
    els.stockExpiryHint.classList.add('is-set');
    els.stockExpiryHint.classList.toggle('is-soon', days >= 0 && days <= EXPIRY_SOON_DAYS);
    els.stockExpiryHint.classList.toggle('is-overdue', days < 0);
  }

  async function handleStockAdd() {
    if (state.addingStock) return;
    const name = els.stockInput.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      nudgeStockAdd();
      showToast('先写存货名称，比如「纳豆」「鸡蛋」', 'info', { duration: 2600 });
      return;
    }
    const expiryRaw = els.stockExpiry ? els.stockExpiry.value : '';
    const expiry = expiryRaw && D.isValidKey(expiryRaw) ? expiryRaw : null;
    state.addingStock = true;
    els.stockAddBtn.classList.add('is-busy');
    let res = null;
    try { res = await api.addStock(name, expiry); } catch (_) { /* ignore */ }
    state.addingStock = false;
    els.stockAddBtn.classList.remove('is-busy');
    if (!res || !res.ok || !res.item) {
      showToast((res && res.error) || '存货没能保存，请再试一次', 'error');
      return;
    }
    const item = res.item;
    const local = state.inventory.find((it) => it.id === item.id);
    if (local) {
      Object.assign(local, item);
    } else {
      state.inventory.push(item);
      state.newStockId = item.id;
    }
    els.stockInput.value = '';
    if (els.stockExpiry) els.stockExpiry.value = '';
    syncStockExpiryHint();
    state.stockFx = { id: item.id };
    renderStock();
    if (res.existed) {
      showToast('「' + item.name + '」+1，现在有 ' + item.count + ' 个' + (item.expiry ? '（' + cnDateOf(item.expiry) + ' 到期）' : ''), 'ok', { duration: 2600 });
    } else if (expiringSoon(item)) {
      // Already due or due within a few days: announce it right away.
      await speakStockLine(item, false);
    } else {
      showToast('「' + item.name + '」放进冰箱啦' + (item.expiry ? ' · ' + cnDateOf(item.expiry) + ' 到期（' + expiryRemainText(item, true) + '）' : ''), 'ok', { duration: 2800 });
    }
    els.stockInput.focus();
  }

  async function handleStockAdjust(id, delta) {
    const local = state.inventory.find((it) => it.id === id);
    if (!local) return;
    if (delta < 0 && local.count <= 0) return;
    if (delta > 0 && local.count >= 999) return;
    let res = null;
    try { res = await api.adjustStock(id, delta); } catch (_) { /* ignore */ }
    if (!res || !res.item) {
      showToast('存货没能保存，请再试一次', 'error');
      return;
    }
    Object.assign(local, res.item);
    state.stockFx = { id };
    renderStock({ keepScroll: true });
    if (delta < 0 && res.changed && (res.item.count === 1 || res.item.count === 0)) {
      speakStockLine(res.item, false);
    }
  }

  async function handleStockSpeak(id) {
    const item = state.inventory.find((it) => it.id === id);
    if (!item) return;
    await speakStockLine(item, true);
  }

  async function commitStockExpiry(id, value) {
    const local = state.inventory.find((it) => it.id === id);
    if (!local) return;
    const next = value && D.isValidKey(value) ? value : null;
    let res = null;
    try { res = await api.setStockExpiry(id, next); } catch (_) { /* ignore */ }
    if (!res || !res.item) {
      showToast('期限没能保存，请再试一次', 'error');
      renderStock({ keepScroll: true });
      return;
    }
    Object.assign(local, res.item);
    state.stockFx = { id };
    renderStock({ keepScroll: true });
    if (!res.item.expiry) {
      showToast('已去掉「' + res.item.name + '」的賞味期限', 'info', { duration: 2200 });
    } else if (expiringSoon(res.item)) {
      await speakStockLine(res.item, false);
    } else {
      showToast('「' + res.item.name + '」賞味期限：' + cnDateOf(res.item.expiry) + '（' + expiryRemainText(res.item, true) + '）', 'ok', { duration: 2600 });
    }
  }

  async function commitStockRename(id, raw) {
    const local = state.inventory.find((it) => it.id === id);
    if (!local) return;
    const before = local.name;
    let res = null;
    try { res = await api.renameStock(id, raw); } catch (_) { /* ignore */ }
    if (!res || !res.item) {
      showToast((res && res.error) || '名字没能保存，请再试一次', 'error');
      renderStock({ keepScroll: true });
      return;
    }
    if (res.merged) {
      state.inventory = state.inventory.filter((it) => it.id !== res.removedId);
      const twin = state.inventory.find((it) => it.id === res.item.id);
      if (twin) Object.assign(twin, res.item);
      else state.inventory.push(res.item);
      renderStock({ keepScroll: true });
      showToast('已经有「' + res.item.name + '」了，两行合并成 ' + res.item.count + ' 个', 'ok', { duration: 3000 });
    } else {
      Object.assign(local, res.item);
      renderStock({ keepScroll: true });
      showToast('「' + before + '」改成了「' + res.item.name + '」', 'ok', { duration: 2600 });
    }
  }

  function startStockRename(id) {
    const row = els.stockList.querySelector('.stock-item[data-stock-id="' + id + '"]');
    const item = state.inventory.find((it) => it.id === id);
    const anchor = row && row.querySelector('.stock-name');
    if (!anchor || !item) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'stock-name-input';
    input.maxLength = 20;
    input.value = item.name;
    input.setAttribute('aria-label', '改存货名字');
    input.title = 'Enter 保存 · Esc 取消；可以改成日语，比如 パン';
    input.autocomplete = 'off';
    input.spellcheck = false;
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const val = input.value.trim();
      if (save && val && val !== item.name) commitStockRename(id, val);
      else renderStock({ keepScroll: true });
    };
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    anchor.replaceWith(input);
    input.focus();
    input.select();
  }

  function startExpiryEdit(id) {
    const row = els.stockList.querySelector('.stock-item[data-stock-id="' + id + '"]');
    const item = state.inventory.find((it) => it.id === id);
    if (!row || !item) return;
    const anchor = row.querySelector('.stock-expiry');
    if (!anchor) return;
    const input = document.createElement('input');
    input.type = 'date';
    input.className = 'stock-expiry-input';
    input.min = '2000-01-01';
    input.max = '2099-12-31';
    input.value = item.expiry || '';
    input.setAttribute('aria-label', '「' + item.name + '」的賞味期限');
    input.title = '选好日期就保存；清空日期可去掉期限；Esc 取消';
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const nextVal = input.value || null;
      if (commit && nextVal !== (item.expiry || null)) commitStockExpiry(id, nextVal);
      else renderStock({ keepScroll: true });
    };
    input.addEventListener('change', () => finish(true));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    anchor.replaceWith(input);
    input.focus();
  }

  async function undoStockRemove(undo) {
    if (!undo) return;
    let restored = null;
    try { restored = await api.restoreStock(undo.item, undo.index); } catch (_) { /* ignore */ }
    if (!restored) {
      showToast('没能恢复存货，再试一次吧', 'error');
      return;
    }
    const list = state.inventory.filter((it) => it.id !== restored.id);
    const at = Math.max(0, Math.min(list.length, Number.isFinite(Number(undo.index)) ? Number(undo.index) : list.length));
    list.splice(at, 0, restored);
    state.inventory = list;
    renderStock({ keepScroll: true });
    showToast('「' + restored.name + '」放回存货单啦', 'ok', { duration: 2400 });
  }

  async function handleStockRemove(id) {
    const item = state.inventory.find((it) => it.id === id);
    if (!item) return;
    let res = null;
    try { res = await api.removeStock(id); } catch (_) { /* ignore */ }
    if (!res || !res.item) {
      showToast('没能移除存货，请再试一次', 'error');
      return;
    }
    state.inventory = state.inventory.filter((it) => it.id !== id);
    renderStock({ keepScroll: true });
    showToast('已从存货单移除「' + res.item.name + '」', 'ok', {
      actionLabel: '撤销',
      duration: 6000,
      undo: { item: res.item, index: res.index },
      onAction: undoStockRemove,
    });
  }

  // ───────────────────────── bottom status dock ─────────────────────────

  // Bottom bar: date · clock (big) · weather · humidity. Weather is fetched on start
  // and refreshed every 10 minutes; when offline it simply shows placeholders.
  const DOCK_WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  const DOCK_WEATHER_MS = 10 * 60 * 1000;
  let dockClockTimer = null;
  let dockWeatherTimer = null;

  function dockNow() {
    if (state.clockPinned && state.clockBase) {
      return state.clockBase.now + (performance.now() - state.clockBase.at);
    }
    return Date.now();
  }

  function two(n) {
    return String(n).padStart(2, '0');
  }

  function updateDockClock() {
    const d = new Date(dockNow());
    const text = two(d.getHours()) + ':' + two(d.getMinutes());
    if (els.dockClock.textContent !== text) els.dockClock.textContent = text;
    els.dockClock.title = '现在时间 ' + text;
  }

  function updateDockDate() {
    const key = state.today;
    const d = D.parseKey(key);
    const main = (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + DOCK_WEEK[d.getDay()];
    els.dockDateText.textContent = main;
    // Tooltip carries today's lunar date / festival / holiday details.
    const cn = window.HibiChinese.getDayInfo(key);
    const jp = D.getDateInfo(key);
    const bits = [main, cn.lunarFull];
    if (jp.holiday) bits.push('祝日：' + jp.holiday);
    else if (jp.observance) bits.push(jp.observance);
    if (cn.festivals.length) bits.push(cn.festivals.map((f) => f.name).join(' / '));
    else if (cn.jieQi) bits.push(cn.jieQi);
    els.dockDate.title = bits.join(' · ');
  }

  function shortPlace(w) {
    // "大阪市" -> "大阪" for the compact dock; keep 京都 / 成都 intact (no 都 stripping).
    let p = speechSafe((w && (w.place || w.region)) || '');
    if (p.length >= 3) p = p.replace(/(市|府|県|县)$/, '');
    return p;
  }

  function renderDockWeather(w) {
    if (w && w.ok) {
      const place = shortPlace(w);
      const desc = speechSafe(w.desc || '');
      const temp = Number(w.temp);
      const hum = Number(w.humidity);
      let text = '';
      if (place) text += place + ' ';
      if (desc) text += desc;
      if (Number.isFinite(temp)) text += ' ' + Math.round(temp) + '°';
      els.dockWeatherText.textContent = text.trim() || '天气 --';
      els.dockHumidityText.textContent = '湿度 ' + (Number.isFinite(hum) && w.humidity !== null ? Math.round(hum) + '%' : '--%');
      const tip = [];
      if (w.place) tip.push(w.place);
      if (desc) tip.push(desc);
      if (Number.isFinite(temp)) tip.push('现在 ' + Math.round(temp) + '°');
      const low = Number(w.low);
      const high = Number(w.high);
      if (Number.isFinite(low) && Number.isFinite(high)) tip.push(Math.round(low) + '~' + Math.round(high) + '°');
      if (Number.isFinite(Number(w.rainProb)) && w.rainProb !== null) tip.push('降水概率 ' + Math.round(Number(w.rainProb)) + '%');
      if (Number.isFinite(hum) && w.humidity !== null) tip.push('相对湿度 ' + Math.round(hum) + '%');
      if (Number.isFinite(Number(w.feelsLike))) tip.push('体感 ' + Math.round(Number(w.feelsLike)) + '°');
      els.dockWeather.title = tip.join(' · ');
      els.dockHumidity.title = '相对湿度 ' + (Number.isFinite(hum) && w.humidity !== null ? Math.round(hum) + '%' : '未知');
    } else {
      els.dockWeatherText.textContent = '天气 --';
      els.dockHumidityText.textContent = '湿度 --%';
      els.dockWeather.title = '暂时拿不到当地天气（离线或获取失败时，过一会儿会自动再试）';
      els.dockHumidity.title = '相对湿度（随天气一起获取）';
    }
  }

  async function refreshDockWeather() {
    if (typeof api.getWeather !== 'function') {
      renderDockWeather(null);
      return;
    }
    let w = null;
    try { w = await api.getWeather(); } catch (_) { w = null; }
    state.weather = w && w.ok ? w : null;
    renderDockWeather(state.weather);
  }

  function startDockTimers() {
    updateDockClock();
    updateDockDate();
    if (dockClockTimer) clearInterval(dockClockTimer);
    dockClockTimer = setInterval(updateDockClock, 1000);
    if (dockWeatherTimer) clearInterval(dockWeatherTimer);
    dockWeatherTimer = setInterval(refreshDockWeather, DOCK_WEATHER_MS);
    refreshDockWeather();
  }

  // ───────────────────────── morning briefing ─────────────────────────

  const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
  let briefingRunning = false;
  let weatherPromise = null;

  // Strip emoji / pictographs that the speech engine would stumble over.
  function speechSafe(text) {
    return String(text || '')
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function briefSnippet(note, max) {
    let t = speechSafe(note.text);
    if (!t) return '';
    const limit = max || 42;
    if (t.length > limit) t = t.slice(0, limit - 1) + '…';
    return t;
  }

  // "今天是12月23日，星期三。早上好！" — the date and weekday are announced first.
  function briefingGreeting(todayKey) {
    const td = D.parseKey(todayKey);
    return '今天是' + (td.getMonth() + 1) + '月' + td.getDate() + '日，星期' + WEEK_CN[td.getDay()] + '。早上好！';
  }

  // One speakable weather sentence for the end of the briefing ('' when unavailable).
  function weatherBriefLine(w) {
    if (!w || !w.ok) return '';
    const place = speechSafe(w.place || w.region || '') || '当地';
    const desc = speechSafe(w.desc || '');
    let line = place + '今天' + (desc || '天气');
    const low = Math.round(Number(w.low));
    const high = Math.round(Number(w.high));
    const temp = Math.round(Number(w.temp));
    if (Number.isFinite(low) && Number.isFinite(high) && Number.isFinite(temp)) {
      line += low === high ? '，气温 ' + low + ' 度左右' : '，气温 ' + low + ' 到 ' + high + ' 度';
      line += '，现在 ' + temp + ' 度';
    } else if (Number.isFinite(temp)) {
      line += '，现在 ' + temp + ' 度';
    }
    const rainKnown = w.rainProb !== null && w.rainProb !== undefined && w.rainProb !== '' && Number.isFinite(Number(w.rainProb));
    if (rainKnown) line += '，降水概率 ' + Math.round(Number(w.rainProb)) + '%';
    line += '。';
    const rainy = /雨/.test(desc) || (rainKnown && Number(w.rainProb) >= 50);
    const snowy = /雪/.test(desc);
    if (snowy) line += '有雪，出门注意路滑，记得保暖。';
    else if (rainy) line += '出门记得带伞。';
    return line;
  }

  // Start fetching local weather in the background while the to-dos are being spoken.
  // Resolves to null when switched off, offline or timed out, so the briefing never blocks on it.
  function prefetchWeather() {
    if (state.settings.weatherBrief === false || typeof api.getWeather !== 'function') return Promise.resolve(null);
    if (!weatherPromise) {
      weatherPromise = Promise.resolve()
        .then(() => api.getWeather())
        .then((w) => (w && w.ok ? w : null))
        .catch(() => null)
        .then((w) => { weatherPromise = null; return w; });
    }
    let timer = null;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), 9000); });
    return Promise.race([weatherPromise, timeout]).then((w) => {
      clearTimeout(timer);
      return w || null;
    });
  }

  // Builds the morning briefing as separate utterances so each fridge item can be
  // read in its own language (Chinese / Japanese) while the rest stays Chinese.
  // Order: today's date + weekday → today's to-dos (and yesterday's leftovers) → fridge
  // stock running low → weather (appended by runBriefing once the fetch has resolved).
  function buildBriefingParts() {
    const today = state.today || D.todayKey();
    const parts = [];
    // A recurring task due today is just another "today" to-do; yesterday's unticked occurrence is a leftover.
    const todays = sortNotes(occurrencesOnDate(today));
    const yesterdays = sortNotes(occurrencesOnDate(D.addDays(today, -1)));

    let first = briefingGreeting(today);
    if (todays.length) {
      const shown = todays.slice(0, 4).map((n) => briefSnippet(n)).filter(Boolean);
      if (shown.length) {
        first += '今天要办 ' + todays.length + ' 件事：' + shown.join('；') + (todays.length > shown.length ? ' 等' : '') + '。';
      } else {
        first += '今天要办 ' + todays.length + ' 件事。';
      }
    } else {
      first += '今天还没有记下要办的事。';
    }
    if (yesterdays.length) {
      const shownY = yesterdays.slice(0, 2).map((n) => briefSnippet(n, 28)).filter(Boolean);
      if (shownY.length) {
        first += '昨天还有 ' + yesterdays.length + ' 件没做完：' + shownY.join('；') + (yesterdays.length > shownY.length ? ' 等' : '') + '。';
      }
    }
    parts.push({ text: first, lang: 'zh' });

    const outItems = state.inventory.filter((it) => it.count <= 0);
    const lowItems = state.inventory.filter((it) => it.count === 1);
    const soonItems = state.inventory.filter((it) => expiringSoon(it));
    const alerts = [];
    const seenAlerts = new Set();
    outItems.concat(lowItems, soonItems).forEach((it) => {
      if (seenAlerts.has(it.id)) return;
      seenAlerts.add(it.id);
      alerts.push(it);
    });
    if (!alerts.length) {
      parts.push({ text: '冰箱里的存货都还够，不用补货。', lang: 'zh' });
    } else {
      const head = soonItems.length
        ? '冰箱里有 ' + alerts.length + ' 样东西快没了、已经没了或者快到期了。'
        : '冰箱里有 ' + alerts.length + ' 样东西快没了或者已经没了。';
      parts.push({ text: head, lang: 'zh' });
      alerts.forEach((item) => {
        const lang = resolveStockLang(item.name);
        parts.push({ text: stockAlertLine(item, lang), lang });
      });
    }
    return parts;
  }

  async function runBriefing(reason) {
    if (briefingRunning) return;
    briefingRunning = true;
    els.btnBrief.classList.add('is-speaking');
    const weatherTask = prefetchWeather();
    try {
      const parts = buildBriefingParts();
      const speakPart = async (part) => {
        const ms = Math.max(3200, Math.min(32000, Math.round(part.text.length * 300)));
        showToast(part.text, 'voice', { duration: ms + 700 });
        await speakViaMain(part.text, part.lang, state.settings.ttsVoice || 'cute');
      };
      for (const part of parts) await speakPart(part);
      const weatherLine = weatherBriefLine(await weatherTask);
      if (weatherLine) await speakPart({ text: weatherLine, lang: 'zh' });
      console.log('[brief] finished (' + (reason || 'manual') + ') with ' + (parts.length + (weatherLine ? 1 : 0)) + ' parts');
    } finally {
      briefingRunning = false;
      els.btnBrief.classList.remove('is-speaking');
    }
  }

  // ───────────────────────── colour popover ─────────────────────────

  function toggleColorPopover(id, anchor) {
    if (state.colorNoteId === id && !els.colorPopover.hidden) {
      closeColorPopover();
      return;
    }
    openColorPopover(id, anchor);
  }

  function openColorPopover(id, anchor) {
    if (state.editingId) return;
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    state.colorNoteId = id;
    els.colorPopover.hidden = false;
    updateColorPopoverUI();
    positionColorPopover(anchor);
  }

  function closeColorPopover() {
    state.colorNoteId = null;
    els.colorPopover.hidden = true;
  }

  function positionColorPopover(anchor) {
    const pop = els.colorPopover;
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const left = clamp(r.right - pw, 10, Math.max(10, window.innerWidth - pw - 10));
    let top = r.top - ph - 8;
    if (top < 42) top = r.bottom + 8;
    top = clamp(top, 40, Math.max(40, window.innerHeight - ph - 10));
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  function updateColorPopoverUI() {
    const note = state.notes.find((n) => n.id === state.colorNoteId);
    if (!note) {
      closeColorPopover();
      return;
    }
    const col = note.color || null;
    els.noteColorValue.textContent = col ? col.toUpperCase() : '自动';
    els.noteColorValue.style.color = col || '';
    const autoOn = !col;
    els.noteColorAuto.classList.toggle('is-active', autoOn);
    els.noteColorAuto.setAttribute('aria-pressed', autoOn ? 'true' : 'false');

    let matched = false;
    els.noteColorRow.querySelectorAll('[data-note-color]').forEach((btn) => {
      const on = Boolean(col) && btn.dataset.noteColor.toLowerCase() === col.toLowerCase();
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) matched = true;
    });
    const custom = els.noteColorRow.querySelector('.custom-swatch');
    if (custom) {
      const input = custom.querySelector('input');
      const dot = custom.querySelector('.custom-preview');
      if (col && !matched) input.value = col;
      else if (!col) input.value = '#d65387';
      dot.style.backgroundColor = input.value;
      custom.classList.toggle('is-active', Boolean(col) && !matched);
    }
  }

  async function updateNoteColor(id, color) {
    const nextColor = color ? String(color).toLowerCase() : null;
    let res = null;
    try { res = await api.updateNote(id, { color: nextColor }); } catch (_) { /* ignore */ }
    if (!res) {
      showToast('没能改颜色，请再试一次', 'error');
      return;
    }
    const local = state.notes.find((n) => n.id === id);
    if (local) Object.assign(local, res);
    renderNotes({ keepScroll: true });
    if (state.colorNoteId === id) updateColorPopoverUI();
  }

  // ───────────────────────── settings ─────────────────────────

  // ── editable top-left subtitle (「冰箱便签」→ whatever the user likes) ──
  function startBrandEdit() {
    if (state.editingBrand || !els.brandSub || els.brandSub.hidden) return;
    state.editingBrand = true;
    closeColorPopover();
    hideToast();
    const btn = els.brandSub;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'brand-sub-input';
    input.maxLength = BRAND_SUB_MAX;
    input.value = brandSubText();
    input.placeholder = DEFAULT_BRAND_SUB;
    input.setAttribute('aria-label', '左上角副标题');
    input.autocomplete = 'off';
    input.spellcheck = false;
    const fit = () => {
      const len = Array.from(input.value || '').length || 4;
      input.style.width = Math.round(Math.max(44, Math.min(124, 14 + len * 10.5))) + 'px';
    };
    fit();
    btn.hidden = true;
    btn.parentNode.insertBefore(input, btn.nextSibling);
    let finished = false;
    const finish = (save) => {
      if (finished) return;
      finished = true;
      state.editingBrand = false;
      const val = input.value;
      input.remove();
      btn.hidden = false;
      if (save) commitBrandSub(val);
      else btn.textContent = brandSubText();
    };
    input.addEventListener('input', fit);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.focus();
    input.select();
  }

  async function commitBrandSub(raw) {
    const prev = brandSubText();
    const next = cleanBrandSub(raw);
    if (next === prev && state.settings.brandSub === next) {
      applyAppearance();
      syncSettingsUI();
      return;
    }
    state.settings.brandSub = next;
    applyAppearance();
    syncSettingsUI();
    await commitSettings({ brandSub: next });
    showToast(next === DEFAULT_BRAND_SUB ? '副标题已恢复成「' + DEFAULT_BRAND_SUB + '」' : '左上角改成了「' + next + '」', 'ok', { duration: 2300 });
  }

  function openSettings() {
    closeColorPopover();
    state.settingsOpen = true;
    syncSettingsUI();
    els.settingsBackdrop.hidden = false;
    els.settingsPanel.hidden = false;
    els.btnSettings.classList.add('is-active');
    els.btnSettings.setAttribute('aria-expanded', 'true');
    els.settingsPanel.scrollTop = 0;
    els.settingsPanel.classList.remove('is-open');
    void els.settingsPanel.offsetWidth;
    els.settingsPanel.classList.add('is-open');
  }

  function closeSettings() {
    state.settingsOpen = false;
    els.settingsBackdrop.hidden = true;
    els.settingsPanel.hidden = true;
    els.settingsPanel.classList.remove('is-open');
    els.btnSettings.classList.remove('is-active');
    els.btnSettings.setAttribute('aria-expanded', 'false');
  }

  async function commitSettings(patch) {
    let next = null;
    try { next = await api.updateSettings(patch); } catch (_) { /* ignore */ }
    if (next && next.skin) {
      state.settings = Object.assign({}, state.settings, next);
      applyAppearance();
      syncSettingsUI();
    } else if (!next) {
      showToast('设置没能保存，请再试一次', 'error');
    }
  }

  function setBaseColorLocal(value) {
    state.settings.baseTextColor = isHex(value) ? value.toLowerCase() : null;
    applyAppearance();
    syncSettingsUI();
  }

  // ───────────────────────── toast ─────────────────────────

  function showToast(message, kind, opts) {
    const o = opts || {};
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    state.toastUndo = o.undo || null;
    els.toast.hidden = false;
    els.toast.className = 'toast is-' + (kind || 'info');
    els.toastMsg.textContent = message;
    els.toastIcon.textContent = kind === 'ok' ? '✓' : kind === 'error' ? '!' : kind === 'voice' ? '♪' : '♡';
    if (o.actionLabel && typeof o.onAction === 'function') {
      els.toastAction.hidden = false;
      els.toastAction.textContent = o.actionLabel;
      els.toastAction.onclick = () => {
        const undo = state.toastUndo;
        const fn = o.onAction;
        hideToast();
        fn(undo);
      };
    } else {
      els.toastAction.hidden = true;
      els.toastAction.onclick = null;
    }
    void els.toast.offsetWidth;
    els.toast.classList.add('is-pop');
    state.toastTimer = setTimeout(hideToast, o.duration || 3600);
  }

  function hideToast() {
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    els.toast.hidden = true;
    state.toastUndo = null;
    els.toastAction.onclick = null;
  }

  // ───────────────────────── voice input ─────────────────────────

  const voice = (function () {
    let starting = false;
    let capturing = false;
    let processing = false;
    let ctx = null;
    let stream = null;
    let source = null;
    let node = null;
    let sink = null;
    let chunks = [];
    let total = 0;
    let sampleRate = 48000;
    let startedAt = 0;
    let speechMs = 0;
    let silenceMs = 0;
    let hadSpeech = false;
    let tickTimer = null;

    const MAX_SECONDS = 45;
    const MAX_NO_SPEECH_SECONDS = 10;
    const SILENCE_STOP_MS = 2300;
    const SPEECH_RMS = 0.014;

    function ensureWave() {
      if (els.voiceWave.childElementCount) return;
      for (let i = 0; i < 18; i++) {
        const bar = document.createElement('i');
        bar.style.setProperty('--i', String(i));
        els.voiceWave.appendChild(bar);
      }
    }

    function fmtTime(sec) {
      const s = Math.max(0, Math.floor(sec));
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }

    function setPanel(mode) {
      ensureWave();
      els.voicePanel.hidden = !mode;
      els.voicePanel.classList.toggle('is-processing', mode === 'processing');
      els.composerCard.classList.toggle('is-listening', mode === 'recording');
      els.btnVoice.classList.toggle('is-recording', mode === 'recording');
      els.btnVoice.classList.toggle('is-busy', mode === 'processing');
      els.btnVoice.disabled = mode === 'processing';
      els.voiceCancel.hidden = mode === 'processing';
      els.voiceWave.classList.toggle('is-processing', mode === 'processing');
      if (mode === 'recording') {
        els.voiceStatus.textContent = '正在听… 0:00';
        els.voiceHint.textContent = '说完停一下，或再点一次麦克风';
      } else if (mode === 'processing') {
        els.voiceStatus.textContent = '正在转写…';
        els.voiceHint.textContent = '离线识别中，请稍等几秒';
      }
    }

    function releaseAudio() {
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      try { if (node) { if (node.port) node.port.onmessage = null; node.onaudioprocess = null; node.disconnect(); } } catch (_) { /* ignore */ }
      try { if (source) source.disconnect(); } catch (_) { /* ignore */ }
      try { if (sink) sink.disconnect(); } catch (_) { /* ignore */ }
      try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
      try { if (ctx && ctx.state !== 'closed') ctx.close(); } catch (_) { /* ignore */ }
      node = null; source = null; sink = null; stream = null; ctx = null;
    }

    function micErrorMessage(err) {
      const name = (err && err.name) || '';
      const msg = (err && err.message) || '';
      if (/NotAllowed|Permission|Security/i.test(name) || /denied|permission/i.test(msg)) {
        return '没有麦克风权限，请在 Windows 隐私设置里允许 HibiMemo 使用麦克风';
      }
      if (/NotFound|DevicesNotFound/i.test(name)) return '没有找到麦克风，请检查麦克风有没有接好';
      if (/NotReadable|TrackStart/i.test(name)) return '麦克风被其他程序占用啦，关掉后再试';
      return '打不开麦克风，请检查系统录音设备';
    }

    function onSamples(samples) {
      if (!capturing) return;
      const chunk = samples instanceof Float32Array ? samples : new Float32Array(samples);
      if (!chunk.length) return;
      chunks.push(chunk);
      total += chunk.length;

      let sum = 0;
      for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
      const rms = Math.sqrt(sum / chunk.length);
      const ms = (chunk.length / sampleRate) * 1000;
      if (rms > SPEECH_RMS) {
        speechMs += ms;
        if (speechMs >= 110) {
          hadSpeech = true;
          silenceMs = 0;
        }
      } else if (hadSpeech) {
        silenceMs += ms;
      }
    }

    function tick() {
      if (!capturing) return;
      const elapsed = total / sampleRate;
      els.voiceStatus.textContent = '正在听… ' + fmtTime(elapsed);
      if (elapsed >= MAX_SECONDS) { stop(false); return; }
      if (hadSpeech && silenceMs >= SILENCE_STOP_MS) { stop(false); return; }
      if (!hadSpeech && elapsed >= MAX_NO_SPEECH_SECONDS) { stop(false); return; }
    }

    async function start() {
      if (starting || capturing || processing) return;
      starting = true;
      let media = null;
      try {
        media = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
      } catch (err) {
        starting = false;
        showToast(micErrorMessage(err), 'error', { duration: 4800 });
        return;
      }
      stream = media;

      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        sampleRate = ctx.sampleRate;
        await ctx.resume();
        source = ctx.createMediaStreamSource(stream);
        sink = ctx.createGain();
        sink.gain.value = 0;
        sink.connect(ctx.destination);

        let workletReady = false;
        if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
          try {
            const workletUrl = new URL('voice-worklet.js', window.location.href).href;
            await ctx.audioWorklet.addModule(workletUrl);
            node = new AudioWorkletNode(ctx, 'hibi-capture', {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [1],
              channelCount: 1,
              channelCountMode: 'explicit',
            });
            node.port.onmessage = (e) => onSamples(e.data);
            workletReady = true;
          } catch (err) {
            console.warn('[voice] AudioWorklet unavailable, falling back:', err && err.message);
            node = null;
          }
        }
        if (!workletReady) {
          node = ctx.createScriptProcessor(4096, 1, 1);
          node.onaudioprocess = (e) => {
            if (!capturing) return;
            onSamples(new Float32Array(e.inputBuffer.getChannelData(0)));
          };
        }
        source.connect(node);
        node.connect(sink);
      } catch (err) {
        releaseAudio();
        starting = false;
        showToast('无法打开麦克风，请检查系统录音设备', 'error');
        return;
      }

      chunks = [];
      total = 0;
      speechMs = 0;
      silenceMs = 0;
      hadSpeech = false;
      startedAt = performance.now();
      capturing = true;
      starting = false;
      setPanel('recording');
      tickTimer = setInterval(tick, 100);
    }

    function mergeChunks() {
      const merged = new Float32Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.length;
      }
      return merged;
    }

    function encodeWav16k(samples, srcRate) {
      const ratio = srcRate / 16000;
      const outLen = Math.max(1, Math.floor(samples.length / ratio));
      const buffer = new ArrayBuffer(44 + outLen * 2);
      const view = new DataView(buffer);
      const writeStr = (off, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + outLen * 2, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, 16000, true);
      view.setUint32(28, 32000, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, outLen * 2, true);
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = samples[idx] || 0;
        const b = idx + 1 < samples.length ? samples[idx + 1] : a;
        const s = clamp(a + (b - a) * frac, -1, 1);
        view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      }
      return buffer;
    }

    function insertTranscription(text) {
      const input = els.noteInput;
      const cur = input.value;
      let sep = '';
      if (cur && !/\s$/.test(cur)) {
        const last = cur.slice(-1);
        const first = text.charAt(0);
        if (/[A-Za-z0-9]/.test(last) && /[A-Za-z0-9]/.test(first)) sep = ' ';
      }
      input.value = cur + sep + text;
      autoGrowComposer();
      updateComposerUI();
      input.focus();
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) { /* ignore */ }
    }

    function stop(discard) {
      if (!capturing) return;
      capturing = false;
      const elapsed = total / sampleRate;
      const had = hadSpeech;
      const rate = sampleRate;
      const samples = mergeChunks();
      releaseAudio();
      chunks = [];
      total = 0;

      if (discard) {
        setPanel(null);
        return;
      }
      if (elapsed < 0.28 || samples.length < rate * 0.28) {
        setPanel(null);
        showToast('说话时间太短啦，再试一次吧', 'info', { duration: 3000 });
        return;
      }
      if (!had && elapsed >= MAX_NO_SPEECH_SECONDS - 0.4) {
        setPanel(null);
        showToast('没有听到说话声，再试一次吧', 'info', { duration: 3000 });
        return;
      }

      processing = true;
      setPanel('processing');
      const wav = encodeWav16k(samples, rate);
      const lang = state.settings.voiceLang || 'auto';
      api.transcribe(wav, lang).then((res) => {
        processing = false;
        setPanel(null);
        if (res && res.ok && res.text) {
          insertTranscription(res.text);
          showToast('听写好啦，已经放进便签里', 'ok', { duration: 2800 });
        } else {
          showToast((res && res.message) || '没有听清，再试一次吧', 'error', { duration: 3800 });
          els.noteInput.focus();
        }
      }).catch(() => {
        processing = false;
        setPanel(null);
        showToast('语音识别出错了，请再试一次', 'error', { duration: 3800 });
      });
    }

    function toggle() {
      if (starting || processing) return;
      if (capturing) stop(false);
      else start();
    }

    function cancel() {
      if (capturing) stop(true);
    }

    return {
      toggle: toggle,
      cancel: cancel,
      isActive: () => starting || capturing || processing,
      ensureWave: ensureWave,
    };
  })();

  // ───────────────────────── events ─────────────────────────

  function bindEvents() {
    // top bar
    els.btnHide.addEventListener('click', () => {
      hideToast();
      api.hideWindow();
    });
    els.btnSettings.addEventListener('click', () => {
      if (state.settingsOpen) closeSettings();
      else openSettings();
    });
    els.btnBrief.addEventListener('click', () => {
      if (briefingRunning) return;
      hideToast();
      runBriefing('manual');
    });
    els.btnSettingsClose.addEventListener('click', closeSettings);
    els.settingsBackdrop.addEventListener('click', closeSettings);

    // calendar
    els.calPrev.addEventListener('click', () => handleCalNav(-1));
    els.calNext.addEventListener('click', () => handleCalNav(1));
    els.calToday.addEventListener('click', goToday);
    els.calModeJp.addEventListener('click', () => setCalendarMode('jp'));
    els.calModeCn.addEventListener('click', () => setCalendarMode('cn'));
    els.calToggle.addEventListener('click', toggleCalendar);

    // composer
    els.noteInput.addEventListener('input', () => {
      autoGrowComposer();
      updateComposerUI();
    });
    els.noteInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        handleAdd();
      }
    });
    els.btnAdd.addEventListener('click', handleAdd);

    els.pillAuto.addEventListener('click', () => {
      state.composerDate = null;
      updateComposerUI();
      els.noteInput.focus();
    });
    document.querySelectorAll('.date-pill[data-date-offset]').forEach((pill) => {
      pill.addEventListener('click', () => {
        state.composerDate = D.addDays(state.today, Number(pill.dataset.dateOffset));
        updateComposerUI();
        els.noteInput.focus();
      });
    });
    els.datePickInput.min = '1970-01-01';
    els.datePickInput.max = '2050-12-31';
    els.datePickInput.addEventListener('change', () => {
      const v = els.datePickInput.value;
      state.composerDate = v && D.isValidKey(v) ? v : null;
      updateComposerUI();
      els.noteInput.focus();
    });
    if (els.composerRepeat) {
      els.composerRepeat.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-repeat]');
        if (!pill) return;
        // Tapping the active pill again goes back to automatic detection from the text.
        state.composerRepeat = pill.classList.contains('is-active') ? null : pill.dataset.repeat;
        updateComposerUI();
        els.noteInput.focus();
      });
    }

    // notes header
    els.filterChip.addEventListener('click', () => {
      state.filterDate = null;
      renderCalendar();
      renderNotes(true);
    });
    els.emptyBtn.addEventListener('click', () => {
      state.filterDate = null;
      renderCalendar();
      renderNotes(true);
    });

    // tabs: notes / fridge stock
    els.tabNotes.addEventListener('click', () => setTab('notes'));
    els.tabStock.addEventListener('click', () => setTab('stock'));
    els.stockAddBtn.addEventListener('click', handleStockAdd);
    els.stockInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        handleStockAdd();
      }
    });
    if (els.stockExpiry) {
      els.stockExpiry.addEventListener('input', syncStockExpiryHint);
      els.stockExpiry.addEventListener('change', syncStockExpiryHint);
      els.stockExpiry.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleStockAdd();
        }
      });
    }
    if (els.stockExpiryClear) {
      els.stockExpiryClear.addEventListener('click', () => {
        if (els.stockExpiry) els.stockExpiry.value = '';
        syncStockExpiryHint();
        els.stockInput.focus();
      });
    }
    els.stockList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-stock-action]');
      if (!btn || btn.disabled) return;
      const row = btn.closest('[data-stock-id]');
      if (!row) return;
      const id = row.dataset.stockId;
      const action = btn.dataset.stockAction;
      if (action === 'minus') handleStockAdjust(id, -1);
      else if (action === 'plus') handleStockAdjust(id, 1);
      else if (action === 'speak') handleStockSpeak(id);
      else if (action === 'remove') handleStockRemove(id);
      else if (action === 'expiry') startExpiryEdit(id);
    });
    els.stockList.addEventListener('dblclick', (e) => {
      const name = e.target.closest('.stock-name');
      if (!name) return;
      const row = name.closest('[data-stock-id]');
      if (row) startStockRename(row.dataset.stockId);
    });

    // AI task backlog
    els.tabAi.addEventListener('click', () => setTab('ai'));
    els.aiAddBtn.addEventListener('click', handleAiAdd);
    els.aiInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        handleAiAdd();
      }
    });
    els.aiList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ai-action]');
      if (!btn) return;
      const row = btn.closest('[data-ai-id]');
      if (row && btn.dataset.aiAction === 'remove') handleAiRemove(row.dataset.aiId);
    });

    // shopping list
    els.tabShopping.addEventListener('click', () => setTab('shopping'));
    els.shoppingAddBtn.addEventListener('click', handleShoppingAdd);
    els.shoppingInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        handleShoppingAdd();
      }
    });
    els.shoppingList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-shopping-action]');
      if (!btn) return;
      const row = btn.closest('[data-shopping-id]');
      if (!row) return;
      if (btn.dataset.shoppingAction === 'remove') handleShoppingRemove(row.dataset.shoppingId);
    });
    els.btnSendShopping.addEventListener('click', handleSendShopping);
    els.btnMailSave.addEventListener('click', handleMailSave);
    els.btnMailTest.addEventListener('click', handleMailTest);
    els.btnMailClear.addEventListener('click', async () => {
      try { await api.mailConfigClear(); } catch (_) { /* ignore */ }
      state.mailConfig = { configured: false };
      els.mailFrom.value = '';
      els.mailTo.value = '';
      els.mailHost.value = '';
      els.mailPort.value = '';
      els.mailPassword.value = '';
      els.mailStatus.textContent = '邮箱配置已清除。';
      renderShopping();
      showToast('邮箱配置已清除', 'info');
    });
    els.mailFrom.addEventListener('input', () => {
      if (els.mailDetectedHint) {
        const at = els.mailFrom.value.trim().toLowerCase().split('@')[1];
        els.mailDetectedHint.textContent = at ? '按 ' + at + ' 自动识别' : '按邮箱自动识别';
      }
    });

    // settings
    els.skinGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-skin]');
      if (!btn || btn.dataset.skin === state.settings.skin) return;
      state.settings.skin = btn.dataset.skin;
      applyAppearance();
      syncSettingsUI();
      commitSettings({ skin: btn.dataset.skin });
    });
    els.transparencyRange.addEventListener('input', () => {
      const v = clamp(Number(els.transparencyRange.value) || 0, 0, 100);
      state.settings.transparency = v;
      applyAppearance();
      syncTransparencyUI();
    });
    els.transparencyRange.addEventListener('change', () => {
      commitSettings({ transparency: clamp(Number(els.transparencyRange.value) || 0, 0, 100) });
    });
    if (els.accentColorRow) {
      els.accentColorRow.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-accent-color]');
        if (!btn) return;
        const val = btn.dataset.accentColor === 'auto' ? null : btn.dataset.accentColor;
        setAccentColorLocal(val);
        commitSettings({ accentColor: val });
      });
      els.accentColorRow.addEventListener('input', (e) => {
        if (e.target.matches('[data-accent-custom]')) setAccentColorLocal(e.target.value);
      });
      els.accentColorRow.addEventListener('change', (e) => {
        if (e.target.matches('[data-accent-custom]')) {
          const v = e.target.value;
          setAccentColorLocal(v);
          commitSettings({ accentColor: v });
        }
      });
    }
    els.baseColorRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-base-color]');
      if (!btn) return;
      const val = btn.dataset.baseColor === 'auto' ? null : btn.dataset.baseColor;
      setBaseColorLocal(val);
      commitSettings({ baseTextColor: val });
    });
    els.baseColorRow.addEventListener('input', (e) => {
      if (e.target.matches('[data-base-custom]')) setBaseColorLocal(e.target.value);
    });
    els.baseColorRow.addEventListener('change', (e) => {
      if (e.target.matches('[data-base-custom]')) {
        const v = e.target.value;
        setBaseColorLocal(v);
        commitSettings({ baseTextColor: v });
      }
    });
    els.voiceLangGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-lang]');
      if (!btn || btn.dataset.lang === state.settings.voiceLang) return;
      const lang = btn.dataset.lang;
      state.settings.voiceLang = lang;
      syncSettingsUI();
      commitSettings({ voiceLang: lang });
      const names = { auto: '自动检测', zh: '中文', ja: '日本語', en: 'English' };
      showToast('语音输入语言：' + (names[lang] || lang), 'info', { duration: 2200 });
    });
    els.toggleMorningBrief.addEventListener('change', () => {
      const on = els.toggleMorningBrief.checked;
      state.settings.morningBrief = on;
      syncSettingsUI();
      commitSettings({ morningBrief: on });
      showToast(on ? '已开启早安播报：每天早上第一次打开时念一遍' : '已关闭早安播报', 'info', { duration: 2600 });
    });
    els.toggleWeatherBrief.addEventListener('change', () => {
      const on = els.toggleWeatherBrief.checked;
      state.settings.weatherBrief = on;
      syncSettingsUI();
      commitSettings({ weatherBrief: on });
      showToast(on ? '已开启天气播报：播报最后加一句当地天气' : '已关闭天气播报', 'info', { duration: 2600 });
    });
    els.btnBriefNow.addEventListener('click', () => {
      closeSettings();
      runBriefing('manual');
    });
    els.toggleStockVoice.addEventListener('change', () => {
      const on = els.toggleStockVoice.checked;
      state.settings.stockVoice = on;
      syncSettingsUI();
      commitSettings({ stockVoice: on });
      showToast(on ? '已开启存货语音提醒' : '已关闭存货语音提醒（只显示文字）', 'info', { duration: 2500 });
    });
    els.stockVoiceLangGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-stock-lang]');
      if (!btn || btn.dataset.stockLang === (state.settings.stockVoiceLang || 'ja')) return;
      const lang = btn.dataset.stockLang;
      state.settings.stockVoiceLang = lang;
      syncSettingsUI();
      commitSettings({ stockVoiceLang: lang });
      const names = { auto: '自动（假名用日语，其余中文）', zh: '中文', ja: '日本語' };
      showToast('存货提醒语言：' + (names[lang] || lang), 'info', { duration: 2700 });
      // Play a short sample so the user knows right away what the reminder sounds like.
      const samples = {
        auto: ['鸡蛋还剩1个了哦', 'zh'],
        zh: ['鸡蛋还剩1个了哦', 'zh'],
        ja: ['納豆、残り1個だよ', 'ja'],
      };
      const sp = samples[lang];
      if (sp) previewSpeak(sp[0], sp[1], state.settings.ttsVoice || 'cute');
    });
    if (els.ttsVoiceGroup) {
      els.ttsVoiceGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-voice]');
        if (!btn) return;
        const voice = btn.dataset.voice;
        const current = state.settings.ttsVoice || 'cute';
        if (voice === current) {
          // Tapping the active voice plays its sample again.
          previewVoiceSample(voice);
          return;
        }
        state.settings.ttsVoice = voice;
        syncSettingsUI();
        commitSettings({ ttsVoice: voice });
        showToast('提醒声音：' + (TTS_VOICE_NAMES[voice] || voice), 'info', { duration: 2600 });
        previewVoiceSample(voice);
      });
    }
    els.toggleFront.addEventListener('change', () => {
      const front = els.toggleFront.checked;
      state.settings.pinMode = front ? 'front' : 'desktop';
      syncSettingsUI();
      commitSettings({ pinMode: state.settings.pinMode });
      showToast(front ? '已开启总在最前' : '已贴回桌面：其他窗口会盖住它', 'info', { duration: 2600 });
    });
    els.toggleAutostart.addEventListener('change', () => {
      const on = els.toggleAutostart.checked;
      state.settings.openAtLogin = on;
      syncSettingsUI();
      commitSettings({ openAtLogin: on });
      showToast(on ? '已开启开机自动启动' : '已关闭开机自动启动', 'info', { duration: 2400 });
    });
    els.btnResetPos.addEventListener('click', () => {
      api.resetWindowPosition();
      showToast('已把便签移回屏幕右侧', 'ok', { duration: 2600 });
    });
    els.btnQuit.addEventListener('click', () => api.quitApp());
    if (els.btnSyncToggle) {
      els.btnSyncToggle.addEventListener('click', async () => {
        const st = await api.syncStatus().catch(() => null);
        const enable = !(st && st.enabled);
        els.btnSyncToggle.disabled = true;
        try {
          const res = await api.syncToggle(enable);
          if (!res || !res.ok) {
            showToast((res && res.error) || '切换同步失败，请再试一次', 'error', { duration: 3200 });
          } else {
            syncCloudUI(res);
            showToast(res.enabled ? '已开启两台电脑自动同步' : '已关闭云同步，数据留在本地', 'ok', { duration: 3000 });
          }
        } catch (_) {
          showToast('切换同步失败，请再试一次', 'error', { duration: 3200 });
        } finally {
          els.btnSyncToggle.disabled = false;
        }
      });
    }
    if (els.btnSyncNow) {
      els.btnSyncNow.addEventListener('click', async () => {
        els.btnSyncNow.disabled = true;
        try {
          const res = await api.syncNow();
          if (!res || !res.ok) {
            showToast((res && res.error) || '同步失败，请再试一次', 'error', { duration: 3000 });
          } else {
            syncCloudUI(res);
            showToast(res.changed ? '已从云端取回最新内容' : '已是最新内容', 'ok', { duration: 2200 });
          }
        } catch (_) {
          showToast('同步失败，请再试一次', 'error', { duration: 3000 });
        } finally {
          els.btnSyncNow.disabled = false;
        }
      });
    }

    // top-left subtitle: click the words to edit them in place
    if (els.brandSub) els.brandSub.addEventListener('click', startBrandEdit);
    if (els.brandSubInput) {
      els.brandSubInput.addEventListener('change', () => commitBrandSub(els.brandSubInput.value));
      els.brandSubInput.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commitBrandSub(els.brandSubInput.value);
          els.brandSubInput.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          els.brandSubInput.value = brandSubText();
          els.brandSubInput.blur();
        }
      });
    }
    if (els.brandSubReset) {
      els.brandSubReset.addEventListener('click', () => {
        if (els.brandSubInput) els.brandSubInput.value = DEFAULT_BRAND_SUB;
        commitBrandSub(DEFAULT_BRAND_SUB);
      });
    }

    // note colour popover
    els.noteColorRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-note-color]');
      if (!btn || !state.colorNoteId) return;
      updateNoteColor(state.colorNoteId, btn.dataset.noteColor);
    });
    els.noteColorRow.addEventListener('change', (e) => {
      if (e.target.matches('[data-note-custom]') && state.colorNoteId) {
        updateNoteColor(state.colorNoteId, e.target.value);
      }
    });
    els.noteColorAuto.addEventListener('click', () => {
      if (state.colorNoteId) updateNoteColor(state.colorNoteId, null);
    });

    // dismiss popover on outside pointer / wheel scroll
    document.addEventListener('pointerdown', (e) => {
      if (els.colorPopover.hidden) return;
      const t = e.target;
      if (!els.colorPopover.contains(t) && !(t.closest && t.closest('.tool-color'))) closeColorPopover();
    }, true);
    els.notesList.addEventListener('wheel', closeColorPopover, { passive: true });
    els.notesList.addEventListener('touchmove', closeColorPopover, { passive: true });

    // voice
    voice.ensureWave();
    els.btnVoice.addEventListener('click', () => voice.toggle());
    els.voiceCancel.addEventListener('click', () => voice.cancel());

    // keyboard
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!els.colorPopover.hidden) {
        e.preventDefault();
        closeColorPopover();
        return;
      }
      if (state.settingsOpen) {
        e.preventDefault();
        closeSettings();
        return;
      }
      if (state.editingId) return;
      if (voice.isActive()) {
        e.preventDefault();
        voice.cancel();
      }
    }, true);

    // grab-anywhere window dragging: hold the left button on any non-interactive spot
    // (cards, note text, dock, gaps …) and move. Buttons, inputs, popovers and the resize
    // grip keep their own behaviour; a plain click without movement never moves the window.
    const DRAG_EXEMPT = 'button, a, input, textarea, select, option, label, [contenteditable="true"], [contenteditable=""], [data-no-drag], .settings-panel, .sheet-backdrop, .color-popover, .toast, .resize-grip, .note-edit, .brand-sub';
    // The calendar is almost entirely made of buttons (the slim toggle bar, mode tabs, month
    // arrows, day cells). A plain click must still reach them, but holding anywhere in the
    // calendar has to move the window — only real text inputs / popovers stay exempt there.
    const DRAG_EXEMPT_IN_CALENDAR = 'input, textarea, select, option, [contenteditable="true"], [contenteditable=""], [data-no-drag], .settings-panel, .sheet-backdrop, .color-popover, .toast, .resize-grip, .note-edit';
    let dragState = null;
    let suppressClickUntil = 0;
    const dragExempt = (target, e) => {
      if (!target || typeof target.closest !== 'function') return true;
      const inCalendar = !!target.closest('.calendar-card');
      if (target.closest(inCalendar ? DRAG_EXEMPT_IN_CALENDAR : DRAG_EXEMPT)) return true;
      // don't steal the vertical scrollbar of the scrolling stack
      if (target.classList && target.classList.contains('stack') && e.offsetX > target.clientWidth) return true;
      if (state.editingBrand || state.editingId) return true;
      return false;
    };
    const endWindowDrag = (e) => {
      if (!dragState) return;
      if (e && e.pointerId !== undefined && e.pointerId !== dragState.id) return;
      const wasMoved = dragState.moved;
      const target = dragState.target;
      const id = dragState.id;
      dragState = null;
      try { if (target && target.releasePointerCapture) target.releasePointerCapture(id); } catch (_) { /* ignore */ }
      if (!wasMoved) return;
      document.body.classList.remove('is-dragging');
      try { api.endWindowDrag(); } catch (_) { /* ignore */ }
      // the click that follows a drag must not tick Done / open a note by accident
      suppressClickUntil = Date.now() + 320;
    };
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || dragState) return;
      if (dragExempt(e.target, e)) return;
      dragState = {
        id: e.pointerId,
        target: e.target,
        startX: e.screenX, startY: e.screenY,
        moved: false,
      };
      try { if (e.target.setPointerCapture) e.target.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    }, true);
    document.addEventListener('pointermove', (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        endWindowDrag(e);
        return;
      }
      const dx = e.screenX - dragState.startX;
      const dy = e.screenY - dragState.startY;
      if (!dragState.moved) {
        if (Math.hypot(dx, dy) < 4) return;
        dragState.moved = true;
        closeColorPopover();
        hideToast();
        document.body.classList.add('is-dragging');
        try {
          const sel = window.getSelection && window.getSelection();
          if (sel && sel.removeAllRanges) sel.removeAllRanges();
        } catch (_) { /* ignore */ }
        try { api.startWindowDrag(); } catch (_) { /* ignore */ }
      }
      try { api.dragWindow(dx, dy); } catch (_) { /* ignore */ }
    }, true);
    document.addEventListener('pointerup', endWindowDrag, true);
    document.addEventListener('pointercancel', endWindowDrag, true);
    window.addEventListener('blur', () => endWindowDrag(), true);
    document.addEventListener('click', (e) => {
      if (Date.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);

    // resize grip
    let resizeSession = null;
    els.resizeGrip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { els.resizeGrip.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      resizeSession = { x: e.screenX, y: e.screenY, w: window.innerWidth, h: window.innerHeight };
      document.body.classList.add('is-resizing');
      closeColorPopover();
    });
    els.resizeGrip.addEventListener('pointermove', (e) => {
      if (!resizeSession) return;
      const w = Math.round(resizeSession.w + (e.screenX - resizeSession.x));
      const h = Math.round(resizeSession.h + (e.screenY - resizeSession.y));
      api.resizeWindow(w, h);
    });
    const endResize = (e) => {
      if (!resizeSession) return;
      resizeSession = null;
      document.body.classList.remove('is-resizing');
      try { els.resizeGrip.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    };
    els.resizeGrip.addEventListener('pointerup', endResize);
    els.resizeGrip.addEventListener('pointercancel', endResize);

    window.addEventListener('resize', () => {
      autoGrowComposer();
      closeColorPopover();
    });
    window.addEventListener('blur', () => hideToast());
    window.addEventListener('beforeunload', () => voice.cancel());
  }

  // ───────────────────────── boot ─────────────────────────

  function checkDayRollover() {
    if (state.clockPinned) return;
    const t = D.todayKey();
    if (t === state.today) return;
    const old = D.parseKey(state.today);
    const wasViewingToday = state.viewYear === old.getFullYear() && state.viewMonth === old.getMonth();
    state.today = t;
    if (wasViewingToday && !state.filterDate) {
      const nd = D.parseKey(t);
      state.viewYear = nd.getFullYear();
      state.viewMonth = nd.getMonth();
    }
    autoGrowComposer();
    updateComposerUI();
    updateDockDate();
    refreshDockWeather();
    renderCalendar();
    renderNotes({ keepScroll: true });
    syncStockExpiryHint();
    if (state.inventory.length) renderStock({ keepScroll: true });
  }

  function syncCloudUI(st) {
    if (!els.syncStatus) return;
    const on = Boolean(st && st.enabled);
    els.syncStatus.classList.toggle('is-on', on);
    const dot = els.syncStatus.querySelector('i');
    const label = els.syncStatus.querySelector('span');
    if (on) {
      label.textContent = '已开启 · ' + (st.cloudDir || 'OneDrive');
      if (dot) dot.title = st.cloudDir || '';
      els.btnSyncToggle.textContent = '关闭同步';
      if (els.btnSyncNow) els.btnSyncNow.hidden = false;
      if (els.storageFoot) els.storageFoot.textContent = st.conflicts ? ('已同步 · 正在合并 ' + st.conflicts + ' 个冲突副本') : '已与 OneDrive 自动同步';
      if (els.syncHint) {
        els.syncHint.textContent = '数据文件：' + (st.cloudDir || '') + '\\hibi-data.json。两台电脑登录同一个微软账号即可自动同步；便签、存货和删除记录都会同步，窗口位置留在各自电脑。若另一台刚改动还没出现，点「立即同步」。';
      }
    } else {
      label.textContent = st && st.oneDriveReady ? '未开启 · OneDrive 可用' : '未开启 · 需先登录 OneDrive';
      els.btnSyncToggle.textContent = '开启同步';
      if (els.btnSyncNow) els.btnSyncNow.hidden = true;
      if (els.storageFoot) els.storageFoot.textContent = '便签只保存在这台电脑';
    }
  }

  async function refreshSyncStatus() {
    try { syncCloudUI(await api.syncStatus()); } catch (_) { /* ignore */ }
  }

  function applyRemoteData(next) {
    if (!next) return;
    state.notes = Array.isArray(next.notes) ? next.notes : [];
    state.inventory = Array.isArray(next.inventory) ? next.inventory : [];
    state.shoppingList = Array.isArray(next.shoppingList) ? next.shoppingList : [];
    state.aiTasks = Array.isArray(next.aiTasks) ? next.aiTasks : [];
    state.settings = Object.assign({}, state.settings, next.settings || {});
    state.lastBriefDate = next.lastBriefDate || '';
    applyAppearance();
    syncSettingsUI();
    syncCalendarModeUI();
    syncCalendarOpenUI();
    renderCalendar();
    renderNotes({ keepScroll: true });
    renderStock({ keepScroll: true });
    renderShopping();
    renderAi();
    showToast('另一台电脑更新了内容，已自动同步', 'info', { duration: 2200 });
  }

  async function init() {
    let data = null;
    try { data = await api.getState(); } catch (err) { console.error('[init] state failed', err); }
    state.settings = Object.assign({}, DEFAULT_SETTINGS, data && data.settings ? data.settings : {});
    state.notes = data && Array.isArray(data.notes) ? data.notes : [];
    state.inventory = data && Array.isArray(data.inventory) ? data.inventory : [];
    state.shoppingList = data && Array.isArray(data.shoppingList) ? data.shoppingList : [];
    state.aiTasks = data && Array.isArray(data.aiTasks) ? data.aiTasks : [];
    state.tab = 'notes';
    state.calMode = state.settings.calMode === 'cn' ? 'cn' : 'jp';
    // Use the main process clock (tests may pin it with HIBI_TEST_NOW).
    let appInfo = null;
    try { appInfo = await api.appInfo(); } catch (_) { appInfo = null; }
    const clock = appInfo && appInfo.testNow && Number.isFinite(appInfo.now) ? new Date(appInfo.now) : new Date();
    state.clockPinned = Boolean(appInfo && appInfo.testNow);
    state.clockBase = {
      now: appInfo && Number.isFinite(appInfo.now) ? appInfo.now : Date.now(),
      at: performance.now(),
    };
    state.today = D.todayKey(clock);
    const td = D.parseKey(state.today);
    state.viewYear = td.getFullYear();
    state.viewMonth = td.getMonth();

    buildInkRow(els.baseColorRow, 'base');
    buildInkRow(els.noteColorRow, 'note');
    buildAccentRow(els.accentColorRow);
    bindEvents();
    applyAppearance();
    syncSettingsUI();
    syncTabUI();
    autoGrowComposer();
    updateComposerUI();
    syncCalendarModeUI();
    syncCalendarOpenUI();
    renderCalendar();
    renderNotes();
    renderStock();
    renderShopping();
    renderAi();
    refreshMailConfig();
    startDockTimers();

    api.voiceStatus().then((st) => {
      state.voiceEngine = st || { ok: false };
      syncVoiceEngineUI();
    }).catch(() => {
      state.voiceEngine = { ok: false };
      syncVoiceEngineUI();
    });

    api.ttsStatus().then((st) => {
      state.ttsInfo = st || { ok: false };
      syncTtsEngineUI();
    }).catch(() => {
      state.ttsInfo = { ok: false };
      syncTtsEngineUI();
    });

    refreshSyncStatus();
    api.onDataChanged((next) => applyRemoteData(next));
    api.onSettingsChanged((next) => {
      if (!next) return;
      const prevCalOpen = state.settings.calendarOpen === true;
      state.settings = Object.assign({}, state.settings, next);
      const nextCalMode = state.settings.calMode === 'cn' ? 'cn' : 'jp';
      const calChanged = nextCalMode !== state.calMode;
      const openChanged = (state.settings.calendarOpen === true) !== prevCalOpen;
      if (calChanged) state.calMode = nextCalMode;
      applyAppearance();
      syncSettingsUI();
      if (openChanged) syncCalendarOpenUI();
      if (calChanged || openChanged) {
        syncCalendarModeUI();
        renderCalendar();
      }
      if (state.tab === 'stock') renderStock({ keepScroll: true });
    });
    api.onOpenSettings(() => openSettings());
    api.onMorningBrief((payload) => {
      runBriefing('morning' + (payload && payload.date ? ' ' + payload.date : ''));
    });

    setInterval(checkDayRollover, 15000);
    window.addEventListener('focus', checkDayRollover);
  }

  init();
})();
