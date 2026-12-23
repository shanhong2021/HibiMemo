/* HibiMemo month calendar view: Japanese calendar or Chinese almanac. */
(function () {
  'use strict';

  const D = window.HibiDates;
  const C = window.HibiChinese;

  function render(opts) {
    const cn = opts.mode === 'cn';
    const grid = opts.gridEl;
    const year = opts.year;
    const month0 = opts.month0;
    const today = opts.todayKey;
    const filterDate = opts.filterDate || null;

    opts.ymEl.textContent = year + '年 ' + (month0 + 1) + '月';
    opts.eraEl.textContent = cn ? C.eraLabel(year, month0) : D.eraLabel(year, month0);
    opts.eraEl.title = cn ? '农历年份（干支 + 生肖）' : '日本年号';

    const frag = document.createDocumentFragment();
    const first = new Date(year, month0, 1);
    const startOffset = first.getDay();
    const cells = [];

    for (let i = 0; i < 42; i++) {
      const d = new Date(year, month0, 1 - startOffset + i);
      cells.push({
        d: d,
        key: D.toKey(d),
        inMonth: d.getMonth() === month0,
        wd: d.getDay(),
        day: d.getDate(),
        isToday: D.toKey(d) === today,
        isSelected: filterDate === D.toKey(d),
      });
    }

    // Keep the grid stable at six rows: borrow a trailing week when a month fits in five.
    const lastRow = cells.slice(35);
    if (!lastRow.some(function (c) { return c.inMonth; })) {
      cells.length = 35;
    }

    cells.forEach(function (c) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-cell';
      btn.dataset.date = c.key;
      if (!c.inMonth) btn.classList.add('is-outside');
      if (c.wd === 0) btn.classList.add('is-sunday');
      if (c.wd === 6) btn.classList.add('is-saturday');
      if (c.isToday) btn.classList.add('is-today');
      if (c.isSelected) btn.classList.add('is-selected');

      const num = document.createElement('span');
      num.className = 'day-num';
      num.textContent = String(c.day);
      btn.appendChild(num);

      let tip = '';
      if (cn) {
        const ci = C.getDayInfo(c.key);
        if (c.inMonth) {
          if (ci.subKind === 'festival') btn.classList.add('is-festival');
          else if (ci.subKind === 'term') btn.classList.add('is-term');
          const sub = document.createElement('span');
          sub.className = 'day-sub';
          sub.textContent = ci.sub;
          btn.appendChild(sub);
        }
        tip = (c.d.getMonth() + 1) + '月' + c.day + '日（周' + C.WEEK_CN[c.wd] + '）· ' + ci.tip;
        if (c.isToday) tip += ' · 今天';
      } else {
        const info = D.getDateInfo(c.key);
        if (info.holiday) btn.classList.add('is-holiday');
        else if (info.observance) btn.classList.add('is-observance');
        if (c.inMonth) {
          const label = info.holiday || info.observance;
          if (label) {
            const sub = document.createElement('span');
            sub.className = 'day-sub';
            sub.textContent = label;
            btn.appendChild(sub);
          }
        }
        const parts = [(c.d.getMonth() + 1) + '月' + c.day + '日（' + D.WEEK_JP[c.wd] + '）'];
        if (info.holiday) parts.push('祝日：' + info.holiday);
        else if (info.observance) parts.push(info.observance);
        if (c.isToday) parts.push('今天');
        tip = parts.join(' · ');
      }
      btn.title = tip + '　点击查看当天便签';
      btn.setAttribute('aria-label', tip);
      btn.setAttribute('aria-pressed', c.isSelected ? 'true' : 'false');
      btn.addEventListener('click', function () {
        opts.onDayClick(c.key);
      });
      frag.appendChild(btn);
    });

    grid.textContent = '';
    grid.appendChild(frag);

    // Footer: info for the selected date (or today), plus a holiday / next-event hint.
    const focusKey = filterDate || today;
    const fd = D.parseKey(focusKey);
    const isFocusToday = focusKey === today;
    const weekLabel = cn ? '周' + C.WEEK_CN[fd.getDay()] : D.WEEK_JP[fd.getDay()];
    opts.footDateEl.textContent = (isFocusToday ? '今日' : '已选') + ' ' + (fd.getMonth() + 1) + '/' + fd.getDate() + '（' + weekLabel + '）';

    const ev = opts.footEventEl;
    ev.textContent = '';
    ev.className = 'cal-foot-event';
    ev.removeAttribute('title');

    if (cn) {
      const fi = C.getDayInfo(focusKey);
      if (opts.almanacEl) {
        opts.almanacEl.hidden = false;
        opts.alLunarEl.textContent = fi.lunarFull;
        opts.alLunarEl.title = fi.tip;
        opts.alGzEl.textContent = fi.gzLine;
        opts.alGzEl.title = '干支 ' + fi.gzLine + ' · ' + fi.zhiXing + '日 · 冲' + fi.chong + '煞' + fi.sha + ' · ' + fi.shengXiao + '年';
        opts.alYiEl.textContent = C.trimList(fi.yi, 4, 12) || '诸事不宜';
        opts.alYiEl.title = '宜：' + (fi.yi.length ? fi.yi.join(' ') : '无');
        opts.alJiEl.textContent = C.trimList(fi.ji, 4, 12) || '诸事不宜';
        opts.alJiEl.title = '忌：' + (fi.ji.length ? fi.ji.join(' ') : '无');
      }
      if (fi.festivals.length || fi.jieQi) {
        const bits = fi.festivals.map(function (f) { return f.name; });
        if (fi.jieQi) bits.push('节气 · ' + fi.jieQi);
        ev.textContent = bits.join(' · ');
        ev.classList.add(fi.festivals.length ? 'is-festival' : 'is-term');
        ev.title = fi.lunarFull + ' · ' + bits.join(' · ');
      } else if (isFocusToday) {
        const next = C.nextEvent(today, 45);
        ev.classList.add('is-next');
        if (next) {
          const nd = C.parseKey(next.key);
          ev.textContent = '下一个 ' + next.name + ' ' + (nd.getMonth() + 1) + '/' + nd.getDate();
          ev.title = '下一个' + (next.kind === 'term' ? '节气' : '节日') + '：' + (nd.getMonth() + 1) + '月' + nd.getDate() + '日 ' + next.name;
        } else {
          ev.textContent = '平常日';
        }
      } else {
        ev.classList.add('is-next');
        ev.textContent = '平常日';
      }
      return;
    }

    if (opts.almanacEl) opts.almanacEl.hidden = true;
    const fInfo = D.getDateInfo(focusKey);
    if (fInfo.holiday) {
      ev.classList.add('is-holiday');
      ev.textContent = '祝 ' + fInfo.holiday;
      ev.title = '日本的法定祝日：' + fInfo.holiday;
    } else if (fInfo.observance) {
      ev.classList.add('is-observance');
      ev.textContent = fInfo.observance;
      ev.title = '日本的季节行事：' + fInfo.observance;
    } else if (isFocusToday) {
      const next = D.nextHoliday(today, 400);
      ev.classList.add('is-next');
      if (next) {
        const nd = D.parseKey(next.key);
        ev.textContent = '次の祝日 ' + (nd.getMonth() + 1) + '/' + nd.getDate() + ' ' + next.name;
        ev.title = '下一个日本法定祝日：' + (nd.getMonth() + 1) + '月' + nd.getDate() + '日 ' + next.name;
      } else {
        ev.textContent = '平日';
      }
    } else {
      ev.classList.add('is-next');
      ev.textContent = '平日';
    }
  }

  window.HibiCalendar = { render: render };
})();
