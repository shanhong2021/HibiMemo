/* HibiMemo Chinese almanac helpers: lunar dates, festivals, 24 solar terms, 宜忌.
 * Powered by the vendored lunar-javascript library (window.Solar / window.Lunar).
 * Works in the browser and in Node (for unit checks) via the global root. */
(function (root) {
  'use strict';

  const Solar = root.Solar;
  const cache = new Map();

  const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

  // Lunar festivals returned by lunar.getFestivals(), with a short grid label.
  const LUNAR_MAIN = {
    '春节': '春节',
    '元宵节': '元宵',
    '龙头节': '龙抬头',
    '端午节': '端午',
    '七夕节': '七夕',
    '中秋节': '中秋',
    '重阳节': '重阳',
    '腊八节': '腊八',
    '除夕': '除夕',
  };

  // Traditional days from lunar.getOtherFestivals() worth showing in a small grid.
  const LUNAR_OTHER = {
    '祭灶日': ['小年', '小年'],
    '人日': ['人日', '人日'],
    '上巳节': ['上巳节', '上巳'],
    '寒食节': ['寒食节', '寒食'],
    '中元节': ['中元节', '中元'],
    '寒衣节': ['寒衣节', '寒衣'],
    '下元节': ['下元节', '下元'],
    '尾牙': ['尾牙', '尾牙'],
  };

  // Fixed Gregorian festivals: original name -> [display name, short grid label].
  const SOLAR_KEEP = {
    '元旦节': ['元旦', '元旦'],
    '情人节': ['情人节', '情人节'],
    '妇女节': ['妇女节', '妇女节'],
    '植树节': ['植树节', '植树节'],
    '消费者权益日': ['3·15', '3·15'],
    '愚人节': ['愚人节', '愚人节'],
    '劳动节': ['劳动节', '劳动节'],
    '青年节': ['青年节', '青年节'],
    '母亲节': ['母亲节', '母亲节'],
    '儿童节': ['儿童节', '儿童节'],
    '父亲节': ['父亲节', '父亲节'],
    '建党节': ['建党节', '建党节'],
    '建军节': ['建军节', '建军节'],
    '教师节': ['教师节', '教师节'],
    '国庆节': ['国庆节', '国庆'],
    '万圣节前夜': ['万圣夜', '万圣夜'],
    '万圣节': ['万圣节', '万圣节'],
    '感恩节': ['感恩节', '感恩节'],
    '平安夜': ['平安夜', '平安夜'],
    '圣诞节': ['圣诞节', '圣诞节'],
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toKey(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseKey(key) {
    const p = String(key).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function addDays(key, n) {
    const d = parseKey(key);
    d.setDate(d.getDate() + n);
    return toKey(d);
  }

  function collectEvents(solar, lunar) {
    const festivals = [];
    const seen = new Set();
    const push = function (name, short, type) {
      if (!name || seen.has(name)) return;
      seen.add(name);
      festivals.push({ name: name, short: short, type: type });
    };
    lunar.getFestivals().forEach(function (n) {
      push(n, LUNAR_MAIN[n] || n, 'lunar');
    });
    lunar.getOtherFestivals().forEach(function (n) {
      const m = LUNAR_OTHER[n];
      if (m) push(m[0], m[1], 'lunar');
    });
    solar.getFestivals().forEach(function (n) {
      const m = SOLAR_KEEP[n];
      if (m) push(m[0], m[1], 'solar');
    });
    return festivals;
  }

  function getDayInfo(key) {
    if (cache.has(key)) return cache.get(key);
    const p = key.split('-').map(Number);
    const solar = Solar.fromYmd(p[0], p[1], p[2]);
    const lunar = solar.getLunar();

    const festivals = collectEvents(solar, lunar);
    const jieQi = lunar.getJieQi() || '';
    const lunarMonth = lunar.getMonthInChinese();
    const lunarDay = lunar.getDayInChinese();
    const lunarFull = '农历' + lunarMonth + '月' + lunarDay;
    const monthFirstDay = lunarDay === '初一' ? lunarMonth + '月' : lunarDay;

    const primary = festivals.length ? festivals[0] : null;
    let sub = '';
    let subKind = '';
    if (primary) {
      sub = primary.short;
      subKind = 'festival';
    } else if (jieQi) {
      sub = jieQi;
      subKind = 'term';
    } else {
      sub = monthFirstDay;
      subKind = 'lunar';
    }

    const yearGZ = lunar.getYearInGanZhi();
    const monthGZ = lunar.getMonthInGanZhi();
    const dayGZ = lunar.getDayInGanZhi();
    const shengXiao = lunar.getYearShengXiao();
    const zhiXing = lunar.getZhiXing();
    const chong = lunar.getDayChongShengXiao ? lunar.getDayChongShengXiao() : '';
    const sha = lunar.getDaySha ? lunar.getDaySha() : '';
    const yi = lunar.getDayYi ? lunar.getDayYi() : [];
    const ji = lunar.getDayJi ? lunar.getDayJi() : [];

    const tip = [lunarFull];
    if (festivals.length) tip.push(festivals.map(function (f) { return f.name; }).join('、'));
    if (jieQi) tip.push('节气 ' + jieQi);
    if (zhiXing) tip.push(zhiXing + '日');
    if (chong) tip.push('冲' + chong + '煞' + sha);

    const info = {
      key: key,
      lunarMonth: lunarMonth,
      lunarDay: lunarDay,
      lunarFull: lunarFull,
      festivals: festivals,
      festival: primary ? primary.name : '',
      festivalShort: primary ? primary.short : '',
      festivalType: primary ? primary.type : '',
      jieQi: jieQi,
      sub: sub,
      subKind: subKind,
      yearGZ: yearGZ,
      monthGZ: monthGZ,
      dayGZ: dayGZ,
      shengXiao: shengXiao,
      gzLine: yearGZ + '年 ' + monthGZ + '月 ' + dayGZ + '日',
      zhiXing: zhiXing,
      chong: chong,
      sha: sha,
      yi: yi,
      ji: ji,
      tip: tip.join(' · '),
    };
    cache.set(key, info);
    return info;
  }

  // Pill next to "2026年 12月": lunar year reached at the end of the Gregorian month.
  function eraLabel(year, month0) {
    const last = new Date(year, month0 + 1, 0);
    const lunar = Solar.fromYmd(last.getFullYear(), last.getMonth() + 1, last.getDate()).getLunar();
    return lunar.getYearInGanZhi() + lunar.getYearShengXiao() + '年';
  }

  // Next festival or solar term strictly after fromKey (within span days).
  function nextEvent(fromKey, span) {
    const limit = span || 45;
    for (let i = 1; i <= limit; i++) {
      const k = addDays(fromKey, i);
      const info = getDayInfo(k);
      if (info.festivals.length) {
        return { key: k, name: info.festivals[0].name, kind: 'festival', days: i };
      }
      if (info.jieQi) return { key: k, name: info.jieQi, kind: 'term', days: i };
    }
    return null;
  }

  // Join the first few 宜/忌 items, keeping the whole run within maxChars characters.
  function trimList(list, maxItems, maxChars) {
    if (!Array.isArray(list) || !list.length) return '';
    const out = [];
    let used = 0;
    for (let i = 0; i < list.length && out.length < maxItems; i++) {
      const w = String(list[i]);
      if (!w) continue;
      const add = w.length + (out.length ? 1 : 0);
      if (out.length && used + add > maxChars) break;
      out.push(w);
      used += add;
    }
    return out.join(' ');
  }

  root.HibiChinese = {
    WEEK_CN: WEEK_CN,
    toKey: toKey,
    parseKey: parseKey,
    addDays: addDays,
    getDayInfo: getDayInfo,
    eraLabel: eraLabel,
    nextEvent: nextEvent,
    trimList: trimList,
  };
})(typeof window !== 'undefined' ? window : globalThis);
