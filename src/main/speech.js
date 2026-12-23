'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app } = require('electron');

const LANGS = {
  auto: { arg: 'auto', prompt: '' },
  zh: { arg: 'zh', prompt: '以下是简体中文的日常便签内容，请用简体中文转写。' },
  ja: { arg: 'ja', prompt: 'これは日本語の日常メモです。' },
  en: { arg: 'en', prompt: 'A short everyday memo.' },
};

const MAX_WAV_BYTES = 60 * 16000 * 2 + 4096;

function resolveEngine() {
  const base = app.isPackaged
    ? path.join(process.resourcesPath, 'whisper')
    : path.join(app.getAppPath(), 'resources', 'whisper');
  return {
    base,
    cli: path.join(base, 'app', 'whisper-cli.exe'),
    model: path.join(base, 'model', 'ggml-small-q5_1.bin'),
  };
}

function getEngineStatus() {
  const engine = resolveEngine();
  const cli = fs.existsSync(engine.cli);
  const model = fs.existsSync(engine.model);
  return { ok: cli && model, cli, model, hasCli: cli, hasModel: model };
}

function cleanTranscript(raw) {
  let text = String(raw || '');
  // Remove whisper non-speech annotations and leftover timestamps.
  text = text.replace(/\[[^\]]{1,40}\]/g, ' ');
  text = text.replace(/\((?:music|applause|laughter|silence|blank audio|音楽|拍手|笑い|無音)\)/gi, ' ');
  text = text.replace(/♪+/g, ' ');
  text = text.replace(/\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[.,]\d{3}/g, ' ');
  text = text.replace(/[ \t]+/g, ' ');
  text = text.replace(/ *\n */g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function transcribeWav(wavBuffer, langKey) {
  return new Promise((resolve) => {
    const engine = resolveEngine();
    if (!fs.existsSync(engine.cli) || !fs.existsSync(engine.model)) {
      resolve({
        ok: false,
        code: 'ENGINE_MISSING',
        message: '语音识别组件缺失，请重新安装 HibiMemo',
      });
      return;
    }
    if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 44 || wavBuffer.length > MAX_WAV_BYTES) {
      resolve({
        ok: false,
        code: 'BAD_AUDIO',
        message: wavBuffer && wavBuffer.length > MAX_WAV_BYTES
          ? '这段话太长了，分成几次说吧'
          : '没有录到声音，再试一次吧',
      });
      return;
    }
    if (wavBuffer.toString('ascii', 0, 4) !== 'RIFF' || wavBuffer.toString('ascii', 8, 12) !== 'WAVE') {
      resolve({ ok: false, code: 'BAD_AUDIO', message: '录音格式出了点问题，再试一次吧' });
      return;
    }

    const lang = LANGS[langKey] ? langKey : 'auto';
    const langCfg = LANGS[lang];
    const id = crypto.randomUUID();
    const tmpDir = path.join(os.tmpdir(), 'hibi-voice');
    const wavPath = path.join(tmpDir, 'rec-' + id + '.wav');
    const outBase = path.join(tmpDir, 'out-' + id);
    const txtPath = outBase + '.txt';

    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      fs.writeFileSync(wavPath, wavBuffer);
    } catch (err) {
      resolve({ ok: false, code: 'TEMP_FAIL', message: '无法保存录音，请检查磁盘空间' });
      return;
    }

    const threads = Math.max(2, Math.min(8, (os.cpus() || []).length || 4));
    const args = [
      '-m', engine.model,
      '-f', wavPath,
      '-l', langCfg.arg,
      '-t', String(threads),
      '-bs', '3',
      '-bo', '3',
      '-nt',
      '-np',
      '-sns',
      '-otxt',
      '-of', outBase,
    ];
    if (langCfg.prompt) args.push('--prompt', langCfg.prompt);

    let child;
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const cleanup = () => {
      for (const f of [wavPath, txtPath]) {
        try { fs.unlinkSync(f); } catch (_) { /* ignore */ }
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(result);
    };

    try {
      child = spawn(engine.cli, args, {
        cwd: path.dirname(engine.cli),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      console.error('[speech] spawn threw:', err.code, err.message);
      cleanup();
      resolve({ ok: false, code: 'SPAWN_FAIL', message: '语音识别启动失败，请再试一次' });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch (_) { /* ignore */ }
    }, 90000);

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
      if (stdout.length > 20000) stdout = stdout.slice(-10000);
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
      if (stderr.length > 20000) stderr = stderr.slice(-10000);
    });
    child.on('error', (err) => {
      console.error('[speech] spawn error:', err.code, err.errno, err.syscall, err.message);
      finish({ ok: false, code: 'SPAWN_FAIL', message: '语音识别启动失败，请再试一次' });
    });
    child.on('close', (code) => {
      if (timedOut) {
        finish({ ok: false, code: 'TIMEOUT', message: '这句话有点长，识别超时了，再试一次吧' });
        return;
      }
      let raw = '';
      try {
        if (fs.existsSync(txtPath)) raw = fs.readFileSync(txtPath, 'utf8');
      } catch (_) { /* ignore */ }
      if (!raw && code === 0) {
        // Fall back to stdout only if it does not look like a log line.
        const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        raw = lines.filter((l) => !/^(read_audio|whisper_|ggml_|system_info|main:|output_txt)/i.test(l)).pop() || '';
      }
      const text = cleanTranscript(raw);
      if (!text) {
        if (code !== 0) console.error('[speech] exit', code, stderr.slice(-400));
        finish({ ok: false, code: 'EMPTY', message: '没有听清，再靠近麦克风说一次吧' });
        return;
      }
      finish({ ok: true, text });
    });
  });
}

module.exports = { transcribeWav, getEngineStatus, cleanTranscript };
