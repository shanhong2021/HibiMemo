'use strict';
/* Local weather for the morning briefing.
 * 1) locate by IP (ip-api.com -> ipwho.is), 2) forecast from Open-Meteo (no API key).
 * Results are cached briefly in memory; every failure resolves to { ok: false } so the
 * briefing can simply skip weather and still read the to-dos and fridge stock.
 * Test hooks: HIBI_DISABLE_WEATHER=1 disables it; HIBI_WEATHER_FIXTURE=<json file>
 * returns canned data instead of touching the network. */
const fs = require('fs');
const http = require('http');
const https = require('https');

const CACHE_OK_MS = 10 * 60 * 1000;
const CACHE_FAIL_MS = 3 * 60 * 1000;
const REQ_TIMEOUT_MS = 5000;

// WMO weather interpretation codes (as used by Open-Meteo) -> short Chinese labels.
const WMO_ZH = {
  0: '晴',
  1: '晴间多云',
  2: '多云',
  3: '阴',
  45: '有雾',
  48: '有雾凇',
  51: '小毛毛雨',
  53: '毛毛雨',
  55: '密毛毛雨',
  56: '冻毛毛雨',
  57: '冻毛毛雨',
  61: '小雨',
  63: '中雨',
  65: '大雨',
  66: '冻雨',
  67: '冻雨',
  71: '小雪',
  73: '中雪',
  75: '大雪',
  77: '米雪',
  80: '阵雨',
  81: '阵雨',
  82: '强阵雨',
  85: '阵雪',
  86: '强阵雪',
  95: '雷阵雨',
  96: '雷阵雨夹冰雹',
  99: '强雷阵雨夹冰雹',
};

function wmoLabel(code) {
  const n = Number(code);
  if (Number.isFinite(n) && Object.prototype.hasOwnProperty.call(WMO_ZH, n)) return WMO_ZH[n];
  return '多云';
}

function getJson(url, timeoutMs, redirects) {
  const hops = redirects || 0;
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); } catch (e) { reject(e); return; }
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.get(parsed, {
      headers: {
        'User-Agent': 'HibiMemo/1.0 (desktop fridge notes)',
        'Accept': 'application/json',
        'Accept-Language': 'zh-CN,zh;q=0.9,ja;q=0.8',
      },
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location && hops < 3) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, parsed).toString(); } catch (e) { reject(new Error('bad redirect')); return; }
        getJson(next, timeoutMs, hops + 1).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error('HTTP ' + status));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 512 * 1024) req.destroy(new Error('response too large'));
      });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('invalid JSON')); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function locate() {
  // 1) ip-api.com — plain HTTP, free, Chinese city names.
  try {
    const j = await getJson('http://ip-api.com/json/?fields=status,city,regionName,country,lat,lon&lang=zh-CN', 4000);
    if (j && j.status === 'success' && Number.isFinite(Number(j.lat)) && Number.isFinite(Number(j.lon))) {
      return {
        place: String(j.city || j.regionName || j.country || '').trim(),
        region: String(j.regionName || '').trim(),
        country: String(j.country || '').trim(),
        lat: Number(j.lat),
        lon: Number(j.lon),
        source: 'ip-api',
      };
    }
  } catch (_) { /* try the next provider */ }

  // 2) ipwho.is — HTTPS fallback with Chinese names.
  try {
    const j = await getJson('https://ipwho.is/?lang=zh-CN', 4000);
    if (j && j.success !== false && Number.isFinite(Number(j.latitude)) && Number.isFinite(Number(j.longitude))) {
      return {
        place: String(j.city || j.region || j.country || '').trim(),
        region: String(j.region || '').trim(),
        country: String(j.country || '').trim(),
        lat: Number(j.latitude),
        lon: Number(j.longitude),
        source: 'ipwho.is',
      };
    }
  } catch (_) { /* give up */ }
  return null;
}

async function forecast(loc) {
  const url = 'https://api.open-meteo.com/v1/forecast'
    + '?latitude=' + loc.lat.toFixed(4)
    + '&longitude=' + loc.lon.toFixed(4)
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
    + '&timezone=auto&forecast_days=1';
  const j = await getJson(url, 6500);
  const cur = j && j.current;
  const day = j && j.daily;
  if (!cur || !day || !Array.isArray(day.temperature_2m_max) || !Array.isArray(day.temperature_2m_min)) {
    throw new Error('bad forecast');
  }
  const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
  const dailyCode = Array.isArray(day.weather_code) ? day.weather_code[0] : cur.weather_code;
  const code = Number.isFinite(Number(dailyCode)) ? Number(dailyCode) : Number(cur.weather_code);
  const rain = Array.isArray(day.precipitation_probability_max) ? num(day.precipitation_probability_max[0]) : null;
  const out = {
    ok: true,
    place: loc.place,
    region: loc.region,
    country: loc.country,
    lat: Number(loc.lat.toFixed(3)),
    lon: Number(loc.lon.toFixed(3)),
    temp: num(cur.temperature_2m),
    feelsLike: num(cur.apparent_temperature),
    humidity: num(cur.relative_humidity_2m),
    code: Number.isFinite(code) ? code : 0,
    desc: wmoLabel(code),
    nowDesc: wmoLabel(cur.weather_code),
    low: num(day.temperature_2m_min[0]),
    high: num(day.temperature_2m_max[0]),
    rainProb: rain,
    source: 'open-meteo',
    fetchedAt: new Date().toISOString(),
  };
  if (out.place && out.low !== null && out.high !== null && out.temp !== null) return out;
  throw new Error('incomplete forecast');
}

async function load() {
  if (process.env.HIBI_DISABLE_WEATHER === '1') return { ok: false, error: 'disabled' };
  const fixture = process.env.HIBI_WEATHER_FIXTURE;
  if (fixture) {
    try {
      const j = JSON.parse(fs.readFileSync(fixture, 'utf8'));
      return Object.assign({ ok: true, fixture: true }, j);
    } catch (_) {
      return { ok: false, error: 'fixture unreadable' };
    }
  }
  const loc = await locate();
  if (!loc) throw new Error('locate failed');
  return await forecast(loc);
}

let memo = { at: 0, data: null };
let pending = null;

async function getWeather(opts) {
  const force = Boolean(opts && opts.force);
  const now = Date.now();
  if (!force && memo.data) {
    const ttl = memo.data.ok ? CACHE_OK_MS : CACHE_FAIL_MS;
    if (now - memo.at < ttl) return memo.data;
  }
  if (!force && pending) return pending;
  pending = (async () => {
    try {
      const data = await load();
      memo = { at: Date.now(), data };
      return data;
    } catch (e) {
      const data = { ok: false, error: String((e && e.message) || e) };
      memo = { at: Date.now(), data };
      return data;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

function _resetCache() {
  memo = { at: 0, data: null };
}

module.exports = { getWeather, _resetCache, wmoLabel, WMO_ZH };
