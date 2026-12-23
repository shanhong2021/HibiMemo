// Generates src/renderer/holidays.js from @holiday-jp/holiday_jp (1970-2050).
const fs = require('fs');
const path = require('path');
const jp = require('@holiday-jp/holiday_jp');

const out = {};
for (const [date, item] of Object.entries(jp.holidays)) {
  let name = item.name || '';
  if (name.includes('振替休日')) name = '振替休日';
  else if (name === '休日') name = '国民の休日';
  out[date] = name;
}

const target = path.join(__dirname, '..', 'src', 'renderer', 'holidays.js');
const body = `// 日本の祝日データ（1970-2050）。出典: @holiday-jp/holiday_jp\n(typeof window !== 'undefined' ? window : globalThis).JP_HOLIDAYS = ${JSON.stringify(out)};\n`;
fs.writeFileSync(target, body, 'utf8');
console.log('wrote', target, Object.keys(out).length, 'holidays');
