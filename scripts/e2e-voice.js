'use strict';
/* Voice-input end-to-end test: fake microphone fed by a Chinese TTS clip -> real capture -> Whisper -> composer. */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, '.test-data', 'e2e-voice');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
const audioPath = path.join(root, '.test-data', 'voice-zh.mp3');
const env = Object.assign({}, process.env, { HIBI_USER_DATA: dataDir, HIBI_DISABLE_AUTOSTART: '1', HIBI_DISABLE_MORNING: '1', HIBI_DISABLE_WEATHER: '1' });
delete env.ELECTRON_RUN_AS_NODE;

(async () => {
  const app = await electron.launch({ args: [root], cwd: root, env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 20000 });
  const consoleLog = [];
  page.on('console', (m) => consoleLog.push(m.type() + ': ' + m.text()));
  page.on('pageerror', (e) => consoleLog.push('pageerror: ' + e.message));
  await page.waitForSelector('.note');
  await page.waitForTimeout(400);

  // 1) Real getUserMedia (no override): just report what this machine allows.
  const real = await page.evaluate(async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      return { ok: true };
    } catch (e) {
      return { ok: false, name: e.name, message: e.message };
    }
  });
  console.log('real getUserMedia on this test machine:', JSON.stringify(real));

  // 2) AudioWorklet module availability under CSP.
  const worklet = await page.evaluate(async () => {
    try {
      const ctx = new AudioContext();
      await ctx.audioWorklet.addModule(new URL('voice-worklet.js', location.href).href);
      await ctx.close();
      return { ok: true };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  });
  console.log('AudioWorklet module load:', JSON.stringify(worklet));

  // 3) Switch recognition language to Chinese through the settings UI.
  await page.click('#btnSettings');
  await page.click('#voiceLangGroup [data-lang="zh"]');
  await page.keyboard.press('Escape');

  // 4) Install a fake microphone: an <audio> element playing the TTS clip, captured to a MediaStream.
  const b64 = fs.readFileSync(audioPath).toString('base64');
  const setup = await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'audio/mpeg' });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.preload = 'auto';
    await new Promise((resolve, reject) => {
      audio.oncanplaythrough = resolve;
      audio.onerror = () => reject(new Error('audio load failed'));
      audio.load();
    });
    window.__fakeAudio = audio;
    navigator.mediaDevices.getUserMedia = async () => {
      audio.currentTime = 0;
      const stream = audio.captureStream();
      window.__fakeStream = stream;
      await audio.play();
      return stream;
    };
    return { duration: audio.duration };
  }, b64);
  console.log('fake mic clip duration:', setup.duration);

  // 5) Click mic, let the clip play, then click again to stop (real mic auto-stops on 2.3 s silence).
  await page.click('#btnVoice');
  await page.waitForSelector('#voicePanel:not([hidden])', { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('#btnVoice').classList.contains('is-recording'), null, { timeout: 5000 });
  console.log('recording UI:', (await page.locator('#voiceStatus').textContent()).trim(), '|', (await page.locator('#voiceHint').textContent()).trim());
  await page.screenshot({ path: path.join(root, 'screenshots', 'e2e-voice-recording.png'), omitBackground: true });

  await page.waitForTimeout(Math.round(setup.duration * 1000) + 350);
  await page.click('#btnVoice');
  await page.waitForFunction(() => document.querySelector('#voicePanel').classList.contains('is-processing') || document.querySelector('#voicePanel').hidden, null, { timeout: 6000 });
  const panelDuring = await page.locator('#voicePanel').isVisible();
  if (panelDuring) {
    console.log('processing UI:', (await page.locator('#voiceStatus').textContent()).trim(), '|', (await page.locator('#voiceHint').textContent()).trim());
  }
  await page.waitForFunction(() => document.querySelector('#voicePanel').hidden && !document.querySelector('#btnVoice').classList.contains('is-busy'), null, { timeout: 45000 });
  const value = await page.locator('#noteInput').inputValue();
  console.log('transcribed textarea value:', JSON.stringify(value));
  console.log('detect chip:', (await page.locator('#detectText').textContent()).trim());
  console.log('toast:', (await page.locator('#toastMsg').textContent()).trim());
  assert.ok(/交房租/.test(value) && /牛奶/.test(value), 'expected Chinese sentence, got: ' + value);
  assert.ok((await page.locator('#detectText').textContent()).includes('今天'), 'date should be detected as today');
  assert.ok((await page.locator('#toastMsg').textContent()).includes('听写'));

  // 6) Submit and confirm it becomes a red bold today note.
  await page.click('#btnAdd');
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.note.is-today .note-text')).some((el) => el.textContent.includes('交房租') && el.textContent.includes('牛奶')));
  const style = await page.locator('.note.is-today', { hasText: '牛奶' }).first().locator('.note-text').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.color, weight: cs.fontWeight };
  });
  assert.strictEqual(style.color, 'rgb(255, 130, 121)');
  assert.strictEqual(style.weight, '700');
  console.log('submitted note style:', JSON.stringify(style));
  await page.screenshot({ path: path.join(root, 'screenshots', 'e2e-voice-done.png'), omitBackground: true });

  const bad = consoleLog.filter((l) => /^error:|^pageerror:/.test(l));
  if (bad.length) console.log('console errors during voice test:', bad);
  console.log('VOICE E2E PASSED');
  await app.close();
})().catch((err) => { console.error('VOICE E2E FAILED:', err && err.stack || err); process.exit(1); });
