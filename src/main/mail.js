'use strict';

/* Minimal SMTP sender for the shopping-list "send to phone" button.
 * Credentials stay in %APPDATA%\HibiMemo\mail-config.json on this computer
 * only — they are never written to the OneDrive-synced data file. */

const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');

const CONFIG_FILE = 'mail-config.json';

const PROVIDERS = [
  { host: 'smtp.qq.com', port: 465, secure: true, domains: ['qq.com', 'foxmail.com'] },
  { host: 'smtp.163.com', port: 465, secure: true, domains: ['163.com', '126.com', 'yeah.net'] },
  { host: 'smtp.gmail.com', port: 465, secure: true, domains: ['gmail.com', 'googlemail.com'] },
  { host: 'smtp.office365.com', port: 587, secure: false, domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'] },
  { host: 'smtp.sina.com', port: 465, secure: true, domains: ['sina.com', 'sina.cn'] },
  { host: 'smtp.mail.yahoo.co.jp', port: 465, secure: true, domains: ['yahoo.co.jp'] },
  { host: 'smtp.sohu.com', port: 465, secure: true, domains: ['sohu.com'] },
  { host: 'smtp.icloud.com', port: 465, secure: true, domains: ['icloud.com', 'me.com'] },
];

function detectSmtp(email) {
  const domain = String(email || '').trim().toLowerCase().split('@')[1] || '';
  for (const p of PROVIDERS) {
    if (p.domains.includes(domain)) return { host: p.host, port: p.port, secure: p.secure };
  }
  return { host: domain ? 'smtp.' + domain : '', port: 465, secure: true };
}

function configPath(userDataDir) {
  return path.join(userDataDir, CONFIG_FILE);
}

function readConfig(userDataDir) {
  try {
    const raw = fs.readFileSync(configPath(userDataDir), 'utf8');
    const cfg = JSON.parse(raw);
    if (!cfg || !cfg.from || !cfg.password) return null;
    return {
      from: String(cfg.from).trim(),
      password: String(cfg.password),
      to: String(cfg.to || cfg.from).trim(),
      host: String(cfg.host || detectSmtp(cfg.from).host).trim(),
      port: Number(cfg.port) || 465,
      secure: cfg.secure === undefined ? Number(cfg.port) === 465 : Boolean(cfg.secure),
    };
  } catch (_) {
    return null;
  }
}

function writeConfig(userDataDir, cfg) {
  const from = String(cfg && cfg.from || '').trim();
  const password = String(cfg && cfg.password || '');
  if (!from || !from.includes('@')) return { ok: false, error: '请填写有效的发件邮箱' };
  if (!password) return { ok: false, error: '请填写邮箱授权码（不是登录密码）' };
  const detected = detectSmtp(from);
  const to = String(cfg.to || from).trim();
  if (!to || !to.includes('@')) return { ok: false, error: '请填写有效的收件邮箱' };
  const port = Number(cfg.port) || detected.port;
  const saved = {
    from,
    password,
    to,
    host: String(cfg.host || detected.host).trim() || detected.host,
    port,
    secure: cfg.secure === undefined ? detected.secure : Boolean(cfg.secure),
  };
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(configPath(userDataDir), JSON.stringify(saved, null, 2), { mode: 0o600 });
  return { ok: true, config: publicConfig(saved), detected };
}

function clearConfig(userDataDir) {
  try { fs.unlinkSync(configPath(userDataDir)); } catch (_) { /* ignore */ }
  return { ok: true };
}

function publicConfig(cfg) {
  if (!cfg) return { configured: false, hasPassword: false };
  return {
    configured: true,
    from: cfg.from,
    to: cfg.to,
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    hasPassword: Boolean(cfg.password),
  };
}

function b64(str) {
  return Buffer.from(String(str), 'utf8').toString('base64');
}

function wrapBase64(str) {
  const raw = b64(str);
  return raw.match(/.{1,76}/g).join('\r\n');
}

function rfcDate() {
  return new Date().toUTCString();
}

class SmtpClient {
  constructor(host, port, secure, timeoutMs, allowInsecure) {
    this.host = host;
    this.port = Number(port) || 465;
    this.secure = Boolean(secure);
    this.allowInsecure = Boolean(allowInsecure);
    this.timeoutMs = timeoutMs || 15000;
    this.socket = null;
    this.buf = '';
    this.lines = [];
    this.pending = null;
    this.fatal = null;
    this.timer = null;
  }

  _attach(sock) {
    this.socket = sock;
    sock.setEncoding('utf8');
    sock.on('data', (chunk) => this._onData(chunk));
    sock.on('error', (err) => this._fail(err));
    sock.on('close', () => this._fail(new Error('SMTP 连接被关闭')));
  }

  _onData(chunk) {
    this.buf += String(chunk);
    let idx;
    while ((idx = this.buf.indexOf('\r\n')) >= 0) {
      const line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 2);
      this.lines.push(line);
      const m = /^(\d{3})(?: (.*))?$/.exec(line);
      if (m && this.lines.every((l, i) => i === this.lines.length - 1 || l.startsWith(m[1] + '-'))) {
        const lines = this.lines;
        this.lines = [];
        const p = this.pending;
        this.pending = null;
        if (p) {
          clearTimeout(p.timer);
          p.resolve({ code: Number(m[1]), lines, text: lines.join('\n') });
        }
        return;
      }
    }
  }

  _fail(err) {
    if (this.fatal) return;
    this.fatal = err;
    const p = this.pending;
    this.pending = null;
    if (p) {
      clearTimeout(p.timer);
      p.reject(err);
    }
  }

  _recv() {
    if (this.fatal) return Promise.reject(this.fatal);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._fail(new Error('连接邮箱服务器超时，请检查 SMTP 地址、端口和授权码'));
      }, this.timeoutMs);
      this.pending = { resolve, reject, timer };
      // In case the greeting arrived before _recv was installed.
      if (this.lines.length) this._onData('');
    });
  }

  _send(cmd) {
    if (this.fatal) return Promise.reject(this.fatal);
    return new Promise((resolve, reject) => {
      try {
        this.socket.write(cmd + '\r\n', 'utf8', (err) => err ? reject(err) : resolve());
      } catch (err) { reject(err); }
    });
  }

  async _command(cmd, expected) {
    await this._send(cmd);
    const res = await this._recv();
    if (!expected.includes(res.code)) {
      throw new Error('SMTP ' + cmd.split(' ')[0] + ' 失败：' + res.text.slice(0, 160));
    }
    return res;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const sock = this.secure
        ? tls.connect({ host: this.host, port: this.port, servername: this.host })
        : net.connect({ host: this.host, port: this.port });
      sock.setTimeout(this.timeoutMs, () => {
        sock.destroy();
        reject(new Error('连接邮箱服务器超时'));
      });
      sock.once(this.secure ? 'secureConnect' : 'connect', () => {
        sock.setTimeout(0);
        this._attach(sock);
        resolve();
      });
      sock.once('error', (err) => reject(err));
    });
    const greeting = await this._recv();
    if (greeting.code !== 220) throw new Error('SMTP 服务不可用：' + greeting.text.slice(0, 160));
    let ehlo = await this._command('EHLO HibiMemo', [250]);
    if (!this.secure && ehlo.text.toUpperCase().includes('STARTTLS')) {
      await this._command('STARTTLS', [220]);
      const plain = this.socket;
      plain.removeAllListeners('data');
      plain.removeAllListeners('error');
      plain.removeAllListeners('close');
      const secureSock = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: plain, servername: this.host });
        s.once('secureConnect', () => resolve(s));
        s.once('error', (err) => reject(err));
      });
      this.buf = '';
      this.lines = [];
      this._attach(secureSock);
      ehlo = await this._command('EHLO HibiMemo', [250]);
    }
    return ehlo.text;
  }

  async auth(user, password, ehloText) {
    if (!this.secure && !this.socket.encrypted && !this.allowInsecure) {
      throw new Error('邮箱服务器要求加密连接，请改用 465 端口或支持 STARTTLS 的服务器');
    }
    const caps = String(ehloText || '').toUpperCase();
    if (!caps.includes('AUTH')) return; // some servers allow unauthenticated relay
    if (caps.includes('LOGIN')) {
      await this._command('AUTH LOGIN', [334]);
      await this._command(b64(user), [334]);
      await this._command(b64(password), [235]);
      return;
    }
    await this._command('AUTH PLAIN ' + b64('\0' + user + '\0' + password), [235]);
  }

  async sendMail(from, to, subject, body) {
    await this._command('MAIL FROM:<' + from + '>', [250, 251]);
    await this._command('RCPT TO:<' + to + '>', [250, 251]);
    await this._command('DATA', [354]);
    const msg = [
      'From: <' + from + '>',
      'To: <' + to + '>',
      'Subject: =?UTF-8?B?' + b64(subject) + '?=',
      'Date: ' + rfcDate(),
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(body),
    ].join('\r\n');
    await this._send(msg + '\r\n.');
    const res = await this._recv();
    if (![250, 251, 252].includes(res.code)) throw new Error('发送失败：' + res.text.slice(0, 160));
    try { await this._command('QUIT', [221]); } catch (_) { /* ignore */ }
    return { ok: true };
  }

  close() {
    try { if (this.socket) this.socket.destroy(); } catch (_) { /* ignore */ }
  }
}

async function sendMail(cfg, subject, body) {
  if (!cfg || !cfg.from || !cfg.password || !cfg.to) {
    return { ok: false, error: '还没有配置邮箱，请先在设置里填一次发件邮箱和授权码' };
  }
  if (!cfg.host) return { ok: false, error: 'SMTP 服务器不能为空' };
  const allowInsecure = Boolean(cfg.allowInsecure) && (cfg.host === '127.0.0.1' || cfg.host === 'localhost');
  const client = new SmtpClient(cfg.host, cfg.port, cfg.secure, 15000, allowInsecure);
  try {
    const ehlo = await client.connect();
    await client.auth(cfg.from, cfg.password, ehlo);
    return await client.sendMail(cfg.from, cfg.to, subject, body);
  } finally {
    client.close();
  }
}

module.exports = {
  CONFIG_FILE,
  detectSmtp,
  readConfig,
  writeConfig,
  clearConfig,
  publicConfig,
  sendMail,
};
