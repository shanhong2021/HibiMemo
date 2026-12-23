'use strict';

/**
 * Text-to-speech for fridge-stock reminders, expiry alerts and the morning briefing.
 *
 * Primary voices: Microsoft Edge neural voices (the same gentle, human-like voices Edge's
 * "Read aloud" uses). They need a network connection the first time a line is spoken; the
 * synthesised MP3 is cached on disk so the same line plays instantly (even offline) later.
 *   软萌童声: ja-JP-NanamiNeural pitched up + a touch faster (childlike, cute; default for food)
 *   顽皮小男孩: ja-JP-KeitaNeural pitched up +38% and slowed a little (anime-kid-ish impression)
 *   晓晓 zh-CN-XiaoxiaoNeural · 晓伊 zh-CN-XiaoyiNeural · 七海 ja-JP-NanamiNeural
 *
 * Fallback: the built-in Windows speech engine (System.Speech / SAPI) through PowerShell,
 * fully offline (Microsoft Huihui / Haruka …). Used when the user picks 「电脑语音」 or when
 * the online voice cannot be reached.
 *
 * HIBI_TTS_DRY=1 records every utterance into HIBI_TTS_LOG instead of synthesising / speaking.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_LEN = 140;
const SPEAK_TIMEOUT_MS = 30000;
const ONLINE_TIMEOUT_MS = 18000;
const CACHE_MAX_FILES = 160;
const CACHE_MIN_BYTES = 400;

const TTS_VOICES = ['cute', 'shin', 'xiaoxiao', 'xiaoyi', 'nanami', 'system'];

// The Edge Read Aloud endpoint only serves a subset of neural voices; these ones are verified
// to work. 七海 (Nanami) is the gentle female Japanese voice, 晓晓 / 晓伊 are Chinese.
// 「软萌童声」 (cute) keeps Nanami's clear pronunciation but lifts the pitch and quickens the
// pace a little so it sounds like a cute child — the default for Japanese food reminders.
const EDGE_VOICES = {
  cute: {
    zh: { voice: 'zh-CN-XiaoyiNeural', pitch: '+12%', rate: '+5%' },
    ja: { voice: 'ja-JP-NanamiNeural', pitch: '+25%', rate: '+8%' },
  },
  // 「顽皮小男孩」: Keita (the only usable Japanese male neural voice) pitched way up
  // and slowed down a touch → a cheeky little-boy tone in the spirit of an anime kid.
  // Not an official character voice (those are copyrighted); just a close impression.
  shin: {
    zh: { voice: 'zh-CN-XiaoyiNeural', pitch: '+8%', rate: '-6%' },
    ja: { voice: 'ja-JP-KeitaNeural', pitch: '+38%', rate: '-6%' },
  },
  xiaoxiao: { zh: { voice: 'zh-CN-XiaoxiaoNeural' }, ja: { voice: 'ja-JP-NanamiNeural' } },
  xiaoyi: { zh: { voice: 'zh-CN-XiaoyiNeural' }, ja: { voice: 'ja-JP-NanamiNeural' } },
  nanami: { zh: { voice: 'zh-CN-XiaoxiaoNeural' }, ja: { voice: 'ja-JP-NanamiNeural' } },
};

let current = null;      // active PowerShell child process
let currentEdge = null;  // active msedge-tts client (closed on dispose)
let chain = Promise.resolve();
let lastResult = { ok: null, text: '', voice: '', error: '' };
let voicesCache = null;  // { at, list }
let cacheDir = '';       // userData/tts-cache, set by the main process
let onlineSynth = defaultOnlineSynth;
let edgeModule = null;
let onlineFailStreak = 0;
let onlineCooldownUntil = 0;

function cleanLine(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
}

function normalizeLang(lang) {
  const l = String(lang || '').toLowerCase();
  if (l.startsWith('ja')) return 'ja';
  if (l.startsWith('zh')) return 'zh';
  return 'auto';
}

function normalizeVoice(voice) {
  return TTS_VOICES.includes(voice) ? voice : 'cute';
}

// Which Edge neural voice (and prosody tweak) should read `lang` when the user chose `voice`?
// Returns null when the Windows system voice should be used instead (system pick, English …).
function edgeProfileFor(voice, lang) {
  const map = EDGE_VOICES[normalizeVoice(voice)];
  if (!map) return null;
  const l = lang === 'ja' ? 'ja' : lang === 'zh' ? 'zh' : '';
  if (!l) return null;
  const p = map[l];
  if (!p || !p.voice) return null;
  const prosody = {};
  if (p.pitch) prosody.pitch = p.pitch;
  if (p.rate) prosody.rate = p.rate;
  const tag = p.voice + (p.pitch ? '|p' + p.pitch : '') + (p.rate ? '|r' + p.rate : '');
  return { voice: p.voice, prosody, tag };
}

// Voice name only (kept for callers that just want to display / log it).
function edgeVoiceFor(voice, lang) {
  const profile = edgeProfileFor(voice, lang);
  return profile ? profile.voice : '';
}

function configure(opts) {
  if (opts && typeof opts === 'object' && typeof opts.cacheDir === 'string') {
    cacheDir = opts.cacheDir;
  }
}

// ── Edge neural voices (online) ─────────────────────────────────────────────

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function loadEdge() {
  if (!edgeModule) edgeModule = require('msedge-tts');
  return edgeModule;
}

async function defaultOnlineSynth(voiceName, text, prosody) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = loadEdge();
  const client = new MsEdgeTTS({ connectionTimeoutMs: 8000, synthesisTimeoutMs: 15000 });
  currentEdge = client;
  try {
    await client.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = client.toStream(escapeXml(text), prosody && Object.keys(prosody).length ? prosody : undefined);
    return await new Promise((resolve, reject) => {
      const chunks = [];
      let settled = false;
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(arg);
      };
      const timer = setTimeout(() => {
        try { audioStream.destroy(); } catch (_) { /* ignore */ }
        finish(reject, new Error('在线语音合成超时'));
      }, ONLINE_TIMEOUT_MS);
      audioStream.on('data', (d) => chunks.push(d));
      audioStream.on('error', (e) => finish(reject, e));
      audioStream.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (buf.length < CACHE_MIN_BYTES) finish(reject, new Error('在线语音没有返回声音'));
        else finish(resolve, buf);
      });
    });
  } finally {
    if (currentEdge === client) currentEdge = null;
    try { client.close(); } catch (_) { /* ignore */ }
  }
}

function cacheFileFor(voiceTag, text, dir) {
  if (!dir) return '';
  const key = crypto.createHash('sha1').update(voiceTag + '\n' + text).digest('hex');
  return path.join(dir, key + '.mp3');
}

function readCache(file) {
  if (!file) return null;
  try {
    const buf = fs.readFileSync(file);
    if (buf.length >= CACHE_MIN_BYTES) return buf;
  } catch (_) { /* miss */ }
  return null;
}

function trimCache(dir) {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mp3'));
    if (files.length <= CACHE_MAX_FILES) return;
    const stats = files.map((f) => {
      const full = path.join(dir, f);
      let t = 0;
      try { t = fs.statSync(full).mtimeMs; } catch (_) { /* ignore */ }
      return { full, t };
    }).sort((a, b) => a.t - b.t);
    stats.slice(0, stats.length - CACHE_MAX_FILES).forEach((s) => {
      try { fs.unlinkSync(s.full); } catch (_) { /* ignore */ }
    });
  } catch (_) { /* cache trimming must never break speech */ }
}

function writeCache(file, buf) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
    trimCache(path.dirname(file));
  } catch (_) { /* ignore */ }
}

// ── Windows system voices (offline fallback) ────────────────────────────────

// Loaded on demand so the module stays importable in unit tests on any OS.
function listVoices() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const now = Date.now();
  if (voicesCache && now - voicesCache.at < 60000) return Promise.resolve(voicesCache.list);

  const ps = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'foreach ($v in $s.GetInstalledVoices()) {',
    '  if ($v.Enabled) { Write-Output ($v.VoiceInfo.Name + "|" + $v.VoiceInfo.Culture.Name + "|" + $v.VoiceInfo.Gender) }',
    '}',
    '$s.Dispose()',
  ].join('\n');

  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (list) => {
      if (done) return;
      done = true;
      voicesCache = { at: Date.now(), list };
      resolve(list);
    };
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch (_) {
      finish([]);
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* ignore */ }
      finish([]);
    }, 15000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); finish([]); });
    child.on('close', () => {
      clearTimeout(timer);
      const list = out.split(/\r?\n/).map((line) => {
        const [name, culture, gender] = line.trim().split('|');
        return name && culture ? { name, culture, gender: gender || '' } : null;
      }).filter(Boolean);
      finish(list);
    });
  });
}

function pickVoice(voices, lang) {
  const want = lang === 'ja' ? 'ja' : lang === 'zh' ? 'zh' : '';
  if (!want) return '';
  const hit = voices.find((v) => v.culture.toLowerCase().startsWith(want)) ||
    voices.find((v) => /japanese|ja-jp/i.test(v.name) && want === 'ja');
  return hit ? hit.name : '';
}

function buildScript(text, lang, silent) {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  // lang is restricted to an allow-list before it reaches the script.
  const safeLang = lang === 'ja' ? 'ja' : lang === 'zh' ? 'zh' : '';
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$txt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(\'' + b64 + '\'))',
    'try {',
    "  $want = '" + safeLang + "'",
    '  if ($want) {',
    "    $hit = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name.ToLower().StartsWith($want) } | Select-Object -First 1",
    '    if ($hit) { $s.SelectVoice($hit.VoiceInfo.Name) }',
    '  }',
    '} catch { }',
    'Write-Output ("VOICE|" + $s.Voice.Name + "|" + $s.Voice.Culture.Name)',
    '$s.Rate = 0',
    '$s.Volume = 100',
  ];
  if (silent) lines.push('$s.SetOutputToNull()');
  lines.push('$s.Speak($txt)');
  lines.push('$s.Dispose()');
  return lines.join('\n');
}

function appendLog(entry) {
  const logPath = process.env.HIBI_TTS_LOG;
  if (!logPath) return;
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, JSON.stringify(entry) + '\n', 'utf8');
  } catch (_) { /* logging must never break speech */ }
}

function runPowerShell(script) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({ ok: false, code: 'SPAWN_FAILED', error: err.message });
      return;
    }
    current = child;
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* ignore */ }
      finish({ ok: false, code: 'TIMEOUT', error: '语音引擎超过 30 秒没有回应' });
    }, SPEAK_TIMEOUT_MS);
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      finish({ ok: false, code: 'SPAWN_FAILED', error: err.message });
    });
    child.on('close', (code) => {
      if (current === child) current = null;
      if (code === 0) {
        const m = stdout.match(/VOICE\|([^|\r\n]*)\|([^|\r\n]*)/);
        finish({ ok: true, code: 'OK', voice: m ? m[1].trim() : '', culture: m ? m[2].trim() : '' });
      } else {
        const msg = stderr.replace(/\s+/g, ' ').trim().slice(0, 240);
        finish({ ok: false, code: 'ENGINE_ERROR', error: msg || ('PowerShell 退出码 ' + code) });
      }
    });
  });
}

/**
 * Speak a single line. Calls are queued so rapid taps never talk over each other.
 * With an online neural voice the synthesised clip is returned as base64 MP3 (`audio`)
 * for the renderer to play; with the Windows system voice main speaks directly.
 * @param {string} text
 * @param {'auto'|'zh'|'ja'} lang
 * @param {{voice?: string, silent?: boolean, cacheDir?: string}} [opts]
 */
function speak(text, lang, opts) {
  const line = cleanLine(text);
  const l = normalizeLang(lang);
  const options = opts && typeof opts === 'object' ? opts : {};
  const pref = normalizeVoice(options.voice);
  if (!line) return Promise.resolve({ ok: false, code: 'EMPTY', error: '没有可朗读的内容' });

  const job = chain.then(async () => {
    const picked = l === 'auto' ? 'zh' : l;
    const profile = edgeProfileFor(pref, picked);
    const edgeVoice = profile ? profile.voice : '';
    const edgeTag = profile ? profile.tag : '';

    if (process.env.HIBI_TTS_DRY === '1') {
      appendLog({
        text: line, lang: l, at: Date.now(), dry: true,
        voice: 'dry-run', engine: 'dry', selected: pref, edgeVoice, edgeTag,
      });
      lastResult = { ok: true, code: 'DRY', text: line, lang: l, voice: 'dry-run', engine: 'dry', selected: pref, edgeVoice, edgeTag };
      return lastResult;
    }

    let onlineError = '';
    if (profile) {
      const dir = options.cacheDir || cacheDir;
      const file = cacheFileFor(profile.tag, line, dir);
      const cached = readCache(file);
      if (cached) {
        const result = {
          ok: true, code: 'OK', text: line, lang: picked, engine: 'online', voice: edgeVoice,
          voiceTag: edgeTag, selected: pref, cached: true, mime: 'audio/mpeg', audio: cached.toString('base64'),
        };
        appendLog({ text: line, lang: picked, at: Date.now(), ok: true, voice: edgeVoice, voiceTag: edgeTag, engine: 'online', cached: true });
        lastResult = result;
        return result;
      }
      // After several failures in a row skip the network for a couple of minutes so reminders
      // still come out instantly through the offline Windows voice.
      const inCooldown = onlineFailStreak >= 2 && Date.now() < onlineCooldownUntil;
      if (!inCooldown) {
        try {
          const buf = await onlineSynth(edgeVoice, line, profile.prosody);
          if (!Buffer.isBuffer(buf) || buf.length < CACHE_MIN_BYTES) throw new Error('在线语音返回了空声音');
          onlineFailStreak = 0;
          writeCache(file, buf);
          const result = {
            ok: true, code: 'OK', text: line, lang: picked, engine: 'online', voice: edgeVoice,
            voiceTag: edgeTag, selected: pref, mime: 'audio/mpeg', audio: buf.toString('base64'),
          };
          appendLog({ text: line, lang: picked, at: Date.now(), ok: true, voice: edgeVoice, voiceTag: edgeTag, engine: 'online' });
          lastResult = result;
          return result;
        } catch (err) {
          onlineError = (err && err.message) || '在线语音合成失败';
          onlineFailStreak += 1;
          onlineCooldownUntil = Date.now() + 120000;
          appendLog({ text: line, lang: picked, at: Date.now(), ok: false, voice: edgeVoice, voiceTag: edgeTag, engine: 'online', error: onlineError });
        }
      } else {
        onlineError = '在线语音暂时不可用';
      }
    }

    if (process.platform !== 'win32') {
      const failed = { ok: false, code: 'UNSUPPORTED', error: '只有 Windows 支持电脑语音提醒', text: line, lang: picked, engine: 'system' };
      lastResult = failed;
      return failed;
    }
    const result = await runPowerShell(buildScript(line, picked, Boolean(options.silent)));
    const out = Object.assign({
      text: line,
      lang: picked,
      engine: 'system',
      fallback: Boolean(edgeVoice),
      fallbackReason: onlineError,
      fallbackVoice: pref,
    }, result);
    appendLog({
      text: line, lang: picked, at: Date.now(), ok: Boolean(result.ok), voice: result.voice || '',
      engine: 'system', fallback: Boolean(edgeVoice), error: result.error || onlineError || '',
    });
    lastResult = out;
    return out;
  }).catch((err) => ({ ok: false, code: 'INTERNAL', error: err.message }));

  chain = job.then(() => undefined, () => undefined);
  return job;
}

function getLast() {
  return lastResult;
}

function dispose() {
  if (currentEdge) {
    try { currentEdge.close(); } catch (_) { /* ignore */ }
    currentEdge = null;
  }
  if (current) {
    try { current.kill(); } catch (_) { /* ignore */ }
    current = null;
  }
}

module.exports = {
  speak,
  configure,
  listVoices,
  pickVoice,
  normalizeLang,
  normalizeVoice,
  edgeProfileFor,
  edgeVoiceFor,
  cleanLine,
  getLast,
  dispose,
  TTS_VOICES,
  EDGE_VOICES,
  _buildScript: buildScript,
  _setOnlineSynth: (fn) => { onlineSynth = typeof fn === 'function' ? fn : defaultOnlineSynth; },
  _resetOnlineState: () => { onlineFailStreak = 0; onlineCooldownUntil = 0; },
};
