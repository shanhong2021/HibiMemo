/* HibiMemo date helpers: local dates, Japanese holidays / observances, and natural date detection. */
(function (root) {
  'use strict';

  const WEEK_JP = ['日', '月', '火', '水', '木', '金', '土'];
  const WEEK_FULL_JP = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];
  const HOLIDAYS = root.JP_HOLIDAYS || {};

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toKey(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseKey(k) {
    const p = String(k).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function addDays(k, n) {
    const d = parseKey(k);
    d.setDate(d.getDate() + n);
    return toKey(d);
  }

  function todayKey(now) {
    return toKey(now || new Date());
  }

  function weekdayIndex(k) {
    return parseKey(k).getDay();
  }

  function isValidKey(k) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(k))) return false;
    const p = k.split('-').map(Number);
    if (p[1] < 1 || p[1] > 12 || p[2] < 1 || p[2] > 31) return false;
    const d = parseKey(k);
    return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2];
  }

  function diffDays(a, b) {
    return Math.round((parseKey(b).getTime() - parseKey(a).getTime()) / 86400000);
  }

  // ---------- Japanese holidays & seasonal observances ----------

  function getHoliday(k) {
    return HOLIDAYS[k] || null;
  }

  const FIXED_OBSERVANCES = {
    '01-07': '七草粥',
    '02-03': '節分',
    '02-14': 'バレンタインデー',
    '03-03': 'ひな祭り',
    '03-14': 'ホワイトデー',
    '04-01': 'エイプリルフール',
    '07-07': '七夕',
    '08-15': 'お盆',
    '10-31': 'ハロウィン',
    '11-15': '七五三',
    '12-24': 'クリスマスイブ',
    '12-25': 'クリスマス',
    '12-31': '大晦日',
  };

  const WINTER_SOLSTICE = {
    2024: '12-21', 2025: '12-22', 2026: '12-22', 2027: '12-22',
    2028: '12-21', 2029: '12-22', 2030: '12-22',
  };

  function getObservance(k, holiday) {
    if (holiday) return null;
    const d = parseKey(k);
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const wd = d.getDay();
    const md = pad2(m) + '-' + pad2(day);

    // 母の日: 5月の第2日曜日
    if (m === 5 && wd === 0 && day >= 8 && day <= 14) return '母の日';
    // 父の日: 6月の第3日曜日
    if (m === 6 && wd === 0 && day >= 15 && day <= 21) return '父の日';
    // 冬至
    if (m === 12) {
      const sol = WINTER_SOLSTICE[d.getFullYear()] || '12-22';
      if (md === sol) return '冬至';
    }
    return FIXED_OBSERVANCES[md] || null;
  }

  function getDateInfo(k) {
    const holiday = getHoliday(k);
    const observance = getObservance(k, holiday);
    return {
      holiday: holiday,
      observance: observance,
      label: holiday || observance || null,
      type: holiday ? 'holiday' : (observance ? 'observance' : null),
    };
  }

  function nextHoliday(fromKey, span) {
    const limit = span || 400;
    for (let i = 1; i <= limit; i++) {
      const k = addDays(fromKey, i);
      const name = getHoliday(k);
      if (name) return { key: k, name: name, days: i };
    }
    return null;
  }

  function eraLabel(year, month0) {
    // month0 is 0-based; era changes: 令和 2019-05-01, 平成 1989-01-08, 昭和 1926-12-25.
    const idx = year * 12 + month0;
    if (idx >= 2019 * 12 + 4) {
      const n = year - 2018;
      return '令和' + (n === 1 ? '元' : n) + '年';
    }
    if (idx >= 1989 * 12) {
      const n = year - 1988;
      return '平成' + (n === 1 ? '元' : n) + '年';
    }
    const n = year - 1925;
    return '昭和' + (n === 1 ? '元' : n) + '年';
  }

  // ---------- Natural date detection in note text ----------

  function normalizeText(text) {
    return String(text || '')
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/／/g, '/')
      .replace(/　/g, ' ')
      .replace(/[－ー—–]/g, function (c, i, s) { return c === 'ー' ? c : '-'; });
  }

  const RELATIVE_RULES = [
    { re: /大后天|大後日|大后天/g, offset: 3 },
    { re: /day\s+after\s+tomorrow/gi, offset: 2 },
    { re: /后天|後天|明後日|あさって/g, offset: 2 },
    { re: /明天|明日|明早|明天早上|あした|あす|tomorrow/gi, offset: 1 },
    { re: /day\s+before\s+yesterday/gi, offset: -2 },
    { re: /前天|一昨日|おととい/g, offset: -2 },
    { re: /昨天|昨日|昨晚|昨儿|きのう|yesterday/gi, offset: -1 },
    { re: /今天|今日|本日|今晚|今早|今儿|今天内|今日中|きょう|today|tonight/gi, offset: 0 },
    { re: /大前天/g, offset: -3 },
  ];

  // Fractions and measurements such as "1/2カップ" must not be read as January 2.
  const SLASH_UNIT = '(?:カップ|杯|個|本|枚|人|回|時間|分|秒|kg|mg|g|ml|mL|L|cm|mm|度|割|倍|合|升|勺|匙|斤|克|千克|公斤|毫升|升|大さじ|小さじ|h|min|s|x|×)';

  function resolveMonthDay(year, month, day, baseDate) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    let d = new Date(year, month - 1, day);
    if (d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    // A date without a year far in the past usually means next year's date.
    const pastLimit = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() - 30);
    if (d.getTime() < pastLimit.getTime()) {
      d = new Date(year + 1, month - 1, day);
    }
    return toKey(d);
  }

  /**
   * Detect a date mentioned in free text. Returns { key, matched } for the earliest date-like mention,
   * or null when the text has no date wording.
   */
  function detectDate(text, now) {
    if (!text) return null;
    const base = now || new Date();
    const baseKey = toKey(base);
    const baseYear = base.getFullYear();
    const s = normalizeText(text);
    const hits = [];

    // 1) relative words
    RELATIVE_RULES.forEach(function (rule) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(s)) !== null) {
        // Reject English words embedded in other words (regex /i without boundaries).
        if (/^[A-Za-z]/.test(m[0])) {
          const before = m.index > 0 ? s[m.index - 1] : '';
          const after = s[m.index + m[0].length] || '';
          if (/[A-Za-z]/.test(before) || /[A-Za-z]/.test(after)) {
            if (m[0].length === 0) rule.re.lastIndex++;
            continue;
          }
        }
        hits.push({ index: m.index, len: m[0].length, key: addDays(baseKey, rule.offset), matched: m[0] });
      }
    });

    // 2) N days later / earlier (3天后, 2日前)
    let m;
    const laterRe = /(\d{1,3})\s*(?:天|日)\s*(?:后|後|之后|之後|以后|以後|後に|後で)/g;
    while ((m = laterRe.exec(s)) !== null) {
      hits.push({ index: m.index, len: m[0].length, key: addDays(baseKey, Math.min(365, Number(m[1]))), matched: m[0] });
    }
    const earlierRe = /(\d{1,3})\s*(?:天|日)\s*(?:前|以前|之前)/g;
    while ((m = earlierRe.exec(s)) !== null) {
      hits.push({ index: m.index, len: m[0].length, key: addDays(baseKey, -Math.min(365, Number(m[1]))), matched: m[0] });
    }

    // 3) full dates with year: 2026-12-25 / 2026/12/25 / 2026年12月25日
    const fullRe = /(\d{4})\s*(?:年|[\/\-.])\s*(\d{1,2})\s*(?:月|[\/\-.])\s*(\d{1,2})(?:\s*日)?/g;
    while ((m = fullRe.exec(s)) !== null) {
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      const dt = new Date(y, mo - 1, d);
      if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) continue;
      hits.push({ index: m.index, len: m[0].length, key: toKey(dt), matched: m[0] });
    }

    // 4) month + day: 12月25日 / 12月25
    const mdRe = /(\d{1,2})\s*月\s*(\d{1,2})\s*日?/g;
    while ((m = mdRe.exec(s)) !== null) {
      const key = resolveMonthDay(baseYear, Number(m[1]), Number(m[2]), base);
      if (key) hits.push({ index: m.index, len: m[0].length, key: key, matched: m[0] });
    }

    // 5) slash dates without year: 12/25. Fractions and measurements (1/2カップ, 3/4杯) are ignored.
    const slashRe = new RegExp('(?<![\\d./])(\\d{1,2})\\/(\\d{1,2})(?!\\d|\\/|\\s*' + SLASH_UNIT + ')', 'g');
    while ((m = slashRe.exec(s)) !== null) {
      const mo = Number(m[1]);
      const d = Number(m[2]);
      const key = resolveMonthDay(baseYear, mo, d, base);
      if (key) hits.push({ index: m.index, len: m[0].length, key: key, matched: m[0] });
    }

    if (!hits.length) return null;
    hits.sort(function (a, b) { return a.index - b.index || b.len - a.len; });
    const best = hits[0];
    return { key: best.key, matched: best.matched };
  }

  // ---------- Recurring tasks (定期任务) ----------

  const REPEAT_RULES = ['daily', 'weekly', 'monthly', 'monthly-last', 'yearly'];
  const WEEKDAY_CN = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 0, '天': 0, '七': 0 };
  const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

  function daysInMonth(year, month0) {
    return new Date(year, month0 + 1, 0).getDate();
  }

  function repeatDayOf(anchorKey, opts) {
    if (opts && Number.isInteger(opts.day) && opts.day >= 1 && opts.day <= 31) return opts.day;
    return parseKey(anchorKey).getDate();
  }

  function repeatWeekdayOf(anchorKey, opts) {
    if (opts && Number.isInteger(opts.weekday) && opts.weekday >= 0 && opts.weekday <= 6) return opts.weekday;
    return parseKey(anchorKey).getDay();
  }

  // Does a recurring task anchored at anchorKey fall on `key`? Occurrences never precede the anchor.
  // opts: { day: 1..31 for monthly, weekday: 0..6 for weekly } — omitted = take it from the anchor date.
  function isOccurrence(anchorKey, rule, key, opts) {
    if (!isValidKey(anchorKey) || !isValidKey(key) || REPEAT_RULES.indexOf(rule) < 0) return false;
    if (key < anchorKey) return false;
    const d = parseKey(key);
    const a = parseKey(anchorKey);
    const dim = daysInMonth(d.getFullYear(), d.getMonth());
    if (rule === 'daily') return true;
    if (rule === 'weekly') return d.getDay() === repeatWeekdayOf(anchorKey, opts);
    if (rule === 'monthly') return d.getDate() === Math.min(repeatDayOf(anchorKey, opts), dim);
    if (rule === 'monthly-last') return d.getDate() === dim;
    if (rule === 'yearly') {
      if (d.getMonth() !== a.getMonth()) return false;
      return d.getDate() === Math.min(a.getDate(), dim);
    }
    return false;
  }

  // First occurrence on or after `fromKey` (never before the anchor date).
  function nextOccurrence(anchorKey, rule, fromKey, opts) {
    if (!isValidKey(anchorKey) || REPEAT_RULES.indexOf(rule) < 0) return null;
    let k = isValidKey(fromKey) && fromKey > anchorKey ? fromKey : anchorKey;
    for (let i = 0; i < 3700; i++) {
      if (isOccurrence(anchorKey, rule, k, opts)) return k;
      k = addDays(k, 1);
    }
    return null;
  }

  // Last occurrence strictly before `beforeKey` (null when there is none after the anchor).
  function prevOccurrence(anchorKey, rule, beforeKey, opts) {
    if (!isValidKey(anchorKey) || !isValidKey(beforeKey) || REPEAT_RULES.indexOf(rule) < 0) return null;
    if (beforeKey <= anchorKey) return null;
    let k = addDays(beforeKey, -1);
    for (let i = 0; i < 3700 && k >= anchorKey; i++) {
      if (isOccurrence(anchorKey, rule, k, opts)) return k;
      k = addDays(k, -1);
    }
    return null;
  }

  // Short human label, e.g. 每月最后一天 / 每月25日 / 每周三 / 每天 / 每年12月25日
  function describeRepeat(anchorKey, rule, opts) {
    if (REPEAT_RULES.indexOf(rule) < 0 || !isValidKey(anchorKey)) return '';
    if (rule === 'daily') return '每天';
    if (rule === 'weekly') return '每周' + WEEK_CN[repeatWeekdayOf(anchorKey, opts)];
    if (rule === 'monthly') return '每月' + repeatDayOf(anchorKey, opts) + '日';
    if (rule === 'monthly-last') return '每月最后一天';
    const a = parseKey(anchorKey);
    return '每年' + (a.getMonth() + 1) + '月' + a.getDate() + '日';
  }

  // Read a repeat rule out of free text: "每个月的最后一天交健康保险" → { rule: 'monthly-last' }.
  function detectRepeat(text) {
    if (!text) return null;
    const s = normalizeText(text);

    // 每个月的最后一天 / 每月底 / 毎月末 / last day of every month
    const monthLastRe = /每\s*(?:个|個)?\s*月\s*(?:的\s*)?(?:最\s*[后後]\s*(?:一|1)?\s*[天日]|末尾|末|底)|毎\s*月\s*(?:の\s*)?(?:最\s*後\s*の?\s*日|最終日|末日|末)|(?:every|each)\s+month[^\n。]{0,16}(?:last\s+day|end\s+of\b)|(?:last\s+day|end)\s+of\s+(?:every|each)\s+month/i;
    if (monthLastRe.test(s)) return { rule: 'monthly-last', day: null, weekday: null };

    // 每周 / 每星期 / 毎週 / every week (+ optional weekday)
    let m = /每\s*(?:个|個)?\s*(?:周|週|星期|礼拜|禮拜)\s*(?:(?:周|週|星期|礼拜|禮拜)\s*)?([一二三四五六日天七1-7])?/.exec(s);
    if (m) {
      let wd = null;
      if (m[1]) wd = /[1-7]/.test(m[1]) ? Number(m[1]) % 7 : WEEKDAY_CN[m[1]];
      return { rule: 'weekly', day: null, weekday: Number.isInteger(wd) ? wd : null };
    }
    m = /毎\s*週\s*(?:の\s*)?([月火水木金土日])?/.exec(s);
    if (m) {
      const map = { '月': 1, '火': 2, '水': 3, '木': 4, '金': 5, '土': 6, '日': 0 };
      return { rule: 'weekly', day: null, weekday: m[1] ? map[m[1]] : null };
    }
    m = /\b(?:every\s+week|weekly)(?:\s+on\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*)?/i.exec(s);
    if (m) {
      const map = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
      return { rule: 'weekly', day: null, weekday: m[1] ? map[m[1].toLowerCase()] : null };
    }

    // 每月25号 / 毎月25日 / every month on the 25th
    m = /每\s*(?:个|個)?\s*月\s*(?:的\s*)?(\d{1,2})\s*[号號日]/.exec(s);
    if (m) {
      const d = Number(m[1]);
      if (d >= 1 && d <= 31) return { rule: 'monthly', day: d, weekday: null };
    }
    m = /毎\s*月\s*(\d{1,2})\s*日/.exec(s);
    if (m) {
      const d = Number(m[1]);
      if (d >= 1 && d <= 31) return { rule: 'monthly', day: d, weekday: null };
    }
    m = /\b(?:every|each)\s+month\s+on\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(s);
    if (m) {
      const d = Number(m[1]);
      if (d >= 1 && d <= 31) return { rule: 'monthly', day: d, weekday: null };
    }

    // plain monthly: 每月 / 毎月 / every month / monthly
    if (/每\s*(?:个|個)?\s*月|毎\s*月|\b(?:every|each)\s+month\b|\bmonthly\b/i.test(s)) {
      return { rule: 'monthly', day: null, weekday: null };
    }

    // daily: 每天 / 每日 / 每一天 / 毎日 / every day / daily
    if (/每\s*(?:一\s*)?[天日]|毎\s*日|\b(?:every\s*day|daily)\b/i.test(s)) {
      return { rule: 'daily', day: null, weekday: null };
    }

    // yearly: 每年 / 毎年 / every year / yearly
    if (/每\s*(?:个|個)?\s*年|毎\s*年|\b(?:every|each)\s+year\b|\byearly\b/i.test(s)) {
      return { rule: 'yearly', day: null, weekday: null };
    }

    return null;
  }

  root.HibiDates = {
    WEEK_JP: WEEK_JP,
    WEEK_FULL_JP: WEEK_FULL_JP,
    REPEAT_RULES: REPEAT_RULES,
    pad2: pad2,
    toKey: toKey,
    parseKey: parseKey,
    addDays: addDays,
    todayKey: todayKey,
    weekdayIndex: weekdayIndex,
    isValidKey: isValidKey,
    diffDays: diffDays,
    getHoliday: getHoliday,
    getObservance: getObservance,
    getDateInfo: getDateInfo,
    nextHoliday: nextHoliday,
    eraLabel: eraLabel,
    detectDate: detectDate,
    daysInMonth: daysInMonth,
    isOccurrence: isOccurrence,
    nextOccurrence: nextOccurrence,
    prevOccurrence: prevOccurrence,
    describeRepeat: describeRepeat,
    detectRepeat: detectRepeat,
  };
})(typeof window !== 'undefined' ? window : globalThis);
