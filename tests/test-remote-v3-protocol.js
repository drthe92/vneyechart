#!/usr/bin/env node
/**
 * tests/test-remote-v3-protocol.js — Đợt 1 Remote v3:
 *  - SHA-256 thuần JS khớp FIPS 180-4 + deriveChannelId / deriveHostProof.
 *  - URL fragment #kiosk=...&k=... (không query) + parseRemoteHash (ưu tiên kiosk, alias r).
 *  - 17 lệnh whitelist, MIRROR_MAX_BYTES 4096, sanitizeMirror lọc PHI lồng nhau.
 *  - remote_catalog khớp 100% 33 data-test của #menu-diagnostic trong index.html.
 *  - KioskStore (localStorage thuần, không cookie) sinh 1 lần / revoke / rotate / enabled.
 *  - firestore.rules có RemoteKiosks v3 + giữ RemoteRooms cũ 1 bản.
 *  - LAN relay v3 thật (spawn python3): chờ Host trước, subscribe không duyệt tay,
 *    sai channelId bị chặn, mirror + lệnh, rotate/revoke chặn ngay phone cũ.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitUntil(fn, timeoutMs = 4000, label = 'điều kiện') {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if (fn()) return true; } catch (e) { /* thử lại */ }
    await sleep(25);
  }
  throw new Error(`Timeout ${timeoutMs}ms chờ ${label}`);
}

async function expectReject(fn, code) {
  let rejected = false;
  try { await fn(); } catch (e) {
    rejected = true;
    if (code && e && e.code !== code) {
      throw new Error(`Sai mã lỗi: mong ${code}, nhận ${e.code} (${e.message})`);
    }
  }
  assert.ok(rejected, 'Phải bị từ chối');
}

// ----------------------------------------------------------------------------
// WebSocket client tối giản (Node built-in net, không thêm dependency)
// Dùng đúng interface browser (onopen/onmessage/send/close) để test transport thật.
// ----------------------------------------------------------------------------
class MiniWebSocket {
  constructor(urlString) {
    this.url = urlString;
    this.readyState = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    this._buf = Buffer.alloc(0);
    this._upgraded = false;
    this._closed = false;
    const u = new URL(urlString);
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(Number(u.port) || 80, u.hostname, () => {
      const req = `GET ${u.pathname}${u.search || ''} HTTP/1.1\r\n` +
        `Host: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`;
      sock.write(req);
    });
    this._sock = sock;
    sock.on('data', (chunk) => this._onData(chunk));
    sock.on('error', (err) => {
      try { if (typeof this.onerror === 'function') this.onerror({ message: err.message }); } catch (e) { /* ignore */ }
      this._fireClose();
    });
    sock.on('close', () => this._fireClose());
  }

  _onData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    if (!this._upgraded) {
      const idx = this._buf.indexOf('\r\n\r\n');
      if (idx < 0) return;
      const head = this._buf.slice(0, idx).toString('utf8');
      this._buf = this._buf.slice(idx + 4);
      if (!/^HTTP\/1\.1 101\b/.test(head)) {
        try { if (typeof this.onerror === 'function') this.onerror({ message: 'Upgrade failed' }); } catch (e) { /* ignore */ }
        this._fireClose();
        return;
      }
      this._upgraded = true;
      this.readyState = 1;
      try { if (typeof this.onopen === 'function') this.onopen({}); } catch (e) { /* ignore */ }
    }
    this._parseFrames();
  }

  _parseFrames() {
    for (;;) {
      if (this._buf.length < 2) return;
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this._buf.length < 4) return;
        len = this._buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this._buf.length < 10) return;
        len = Number(this._buf.readBigUInt64BE(2));
        off = 10;
      }
      let mask = null;
      if (masked) {
        if (this._buf.length < off + 4) return;
        mask = this._buf.slice(off, off + 4);
        off += 4;
      }
      if (this._buf.length < off + len) return;
      let payload = this._buf.slice(off, off + len);
      if (mask) {
        const out = Buffer.alloc(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i % 4];
        payload = out;
      }
      this._buf = this._buf.slice(off + len);
      if (opcode === 0x1) {
        try { if (typeof this.onmessage === 'function') this.onmessage({ data: payload.toString('utf8') }); }
        catch (e) { /* ignore */ }
      } else if (opcode === 0x8) {
        this._fireClose();
        return;
      } else if (opcode === 0x9) {
        try { this._sendFrame(0x0A, payload); } catch (e) { /* ignore */ }
      }
    }
  }

  _sendFrame(opcode, payload) {
    const mask = crypto.randomBytes(4);
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i % 4];
    this._sock.write(Buffer.concat([header, mask, masked]));
  }

  send(text) {
    if (this.readyState !== 1) throw new Error('WebSocket chưa mở');
    this._sendFrame(0x1, Buffer.from(String(text), 'utf8'));
  }

  close() {
    if (this.readyState >= 2) return;
    try { this._sendFrame(0x8, Buffer.alloc(0)); } catch (e) { /* ignore */ }
    this.readyState = 2;
    try { this._sock.end(); } catch (e) { /* ignore */ }
    this._fireClose();
  }

  _fireClose() {
    if (this._closed) return;
    this._closed = true;
    this.readyState = 3;
    try { this._sock.destroy(); } catch (e) { /* ignore */ }
    try { if (typeof this.onclose === 'function') this.onclose({ code: 1000 }); } catch (e) { /* ignore */ }
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = require('http').get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(body) }); }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(1000, () => { req.destroy(new Error('timeout')); });
  });
}

// ============================================================================
// 1. SHA-256 + kiosk crypto
// ============================================================================
test('SHA-256 thuần JS khớp vector chuẩn FIPS 180-4', async () => {
  const { sha256Hex } = await import('../js/remote_protocol.js');
  assert.strictEqual(sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.strictEqual(sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.strictEqual(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  // Unicode UTF-8 (tiếng Việt) không lỗi và ổn định
  assert.strictEqual(sha256Hex('Tiếng Việt'), sha256Hex('Tiếng Việt'));
  assert.strictEqual(sha256Hex('Tiếng Việt').length, 64);
});

test('deriveChannelId / deriveHostProof đúng công thức, 32 hex, khác secret', async () => {
  const p = await import('../js/remote_protocol.js');
  const kid = p.generateKioskId();
  const secret = p.generateKioskSecret();
  const master = p.generateHostMasterKey();
  assert.match(kid, /^[A-Z2-9]{10}$/);
  assert.match(secret, /^[A-Z2-9]{24}$/);
  assert.match(master, /^[A-Z2-9]{24}$/);
  const ch = p.deriveChannelId(kid, secret);
  const hp = p.deriveHostProof(kid, master);
  assert.strictEqual(ch, p.sha256Hex(`vt-ch-v3:${kid}:${secret}`).slice(0, 32));
  assert.strictEqual(hp, p.sha256Hex(`vt-owner-v3:${kid}:${master}`).slice(0, 32));
  assert.match(ch, /^[0-9a-f]{32}$/);
  assert.match(hp, /^[0-9a-f]{32}$/);
  assert.notStrictEqual(ch, p.deriveChannelId(kid, p.generateKioskSecret()));
  assert.notStrictEqual(ch, hp);
});

// ============================================================================
// 2. URL + whitelist + sanitize
// ============================================================================
test('URL cố định chỉ fragment #kiosk&k (không query) + parse ưu tiên kiosk/alias r', async () => {
  const p = await import('../js/remote_protocol.js');
  const kid = 'ABCDEFGHJK';
  const sec = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const wan = p.buildKioskRemoteUrl('https://app.matcauvong.com/', kid, sec);
  assert.strictEqual(wan, `https://app.matcauvong.com/remote.html#kiosk=${kid}&k=${sec}`);
  assert.ok(!wan.includes('?'));
  const lan = p.buildKioskLanRemoteUrl('http://192.168.1.9:8787/', kid, sec);
  assert.strictEqual(lan, `http://192.168.1.9:8787/remote-lan.html#kiosk=${kid}&k=${sec}`);
  assert.ok(!lan.includes('?'));

  const parsed = p.parseRemoteHash(`#kiosk=${kid}&k=${sec}`);
  assert.strictEqual(parsed.kioskId, kid);
  assert.strictEqual(parsed.roomId, kid);
  assert.strictEqual(parsed.secret, sec);
  assert.strictEqual(parsed.isKiosk, true);

  const legacy = p.parseRemoteHash('#r=ROOM2345&k=secret123');
  assert.strictEqual(legacy.kioskId, null);
  assert.strictEqual(legacy.roomId, 'ROOM2345');
  assert.strictEqual(legacy.secret, 'secret123');
  assert.strictEqual(legacy.isKiosk, false);

  const both = p.parseRemoteHash(`#kiosk=${kid}&r=OLDROOM2&k=${sec}`);
  assert.strictEqual(both.kioskId, kid);
  assert.strictEqual(both.roomId, kid);
  assert.strictEqual(both.secret, sec);
  assert.strictEqual(p.parseRemoteHash('#'), null);
  assert.strictEqual(p.parseRemoteHash('#k=onlysecret'), null);
});

test('17 lệnh whitelist + MIRROR_MAX_BYTES 4096 khớp hợp đồng v3', async () => {
  const p = await import('../js/remote_protocol.js');
  assert.strictEqual(p.MIRROR_MAX_BYTES, 4096);
  assert.strictEqual(p.COMMAND_WHITELIST.length, 17);
  assert.strictEqual(new Set(p.COMMAND_WHITELIST).size, 17);
  for (const name of ['SELECT_TEST', 'NEXT', 'PREV', 'SHUFFLE', 'BACK',
    'SET_EYE', 'SET_LENS', 'SET_OPTOTYPE', 'SCORE_SET', 'LETTER_TOGGLE', 'SAVE',
    'ACTION', 'DPAD', 'PAUSE', 'MUTE', 'STOP_AND_SAVE', 'DISCONNECT']) {
    assert.ok(p.COMMAND_WHITELIST.includes(name), `Thiếu lệnh ${name}`);
  }
});

test('sanitizeMirror lọc sạch PHI lồng nhau, giữ generic/ETDRS/VA/M1, ≤4096 byte', async () => {
  const { sanitizeMirror, MIRROR_MAX_BYTES } = await import('../js/remote_protocol.js');
  const input = {
    view: 'generic', workspace: 'diagnostic', testId: 'retina-ishihara', label: 'Ishihara',
    phase: 'screening', summary: 'Bảng 3/24', eye: 'OD', eyes: ['OD', 'OS'],
    metrics: [{ k: 'Điểm', v: '4/4', patientId: 'P-LEAK' }],
    actions: [{ name: 'toggle_layout', value: 'grid', label: 'Lưới', active: false, tone: 'primary' }],
    save: { supported: true, enabled: true, saved: false, label: 'Lưu kết quả' },
    note: 'Gợi ý bác sĩ',
    patientId: 'P1', patientName: 'Nguyễn Văn A', phone: '0901234567',
    yob: '1990', dob: '1990-01-01', address: 'Hà Nội',
    nested: { patientName: 'Leak Nested', safe: 1 },
    rowIndex: 7, rowTotal: 14, rowLogmar: 0.1, letters: ['C', 'D', 'H', 'N', 'V'],
    wrongIndices: [1], correctCount: 4, provisionalLogmar: 0.1, provisionalDecimal: 0.8,
    vaGroup: 'near', optotype: 'sloan', layout: 'row', level: 2, score: 7,
  };
  const clean = sanitizeMirror(input);
  const json = JSON.stringify(clean);
  assert.ok(!/patientId|patientName|phone|yob|dob|address|P-LEAK|Nguyễn Văn A|0901234567|Leak Nested/.test(json), json);
  assert.strictEqual(clean.actions[0].name, 'toggle_layout', 'Phải giữ action.name (không phải PHI)');
  assert.strictEqual(clean.metrics.length, 1);
  assert.strictEqual(clean.metrics[0].v, '4/4');
  assert.strictEqual(clean.nested.safe, 1);
  // Giữ đủ trường ETDRS/VA/M1/generic khi dưới hạn
  for (const k of ['rowIndex', 'letters', 'wrongIndices', 'provisionalDecimal',
    'vaGroup', 'optotype', 'layout', 'level', 'score', 'metrics', 'actions', 'save', 'note']) {
    assert.ok(clean[k] !== undefined, `Mất trường ${k}`);
  }

  const huge = sanitizeMirror({
    workspace: 'diagnostic', testId: 'far-vision-etdrs', label: 'ETDRS',
    letters: Array(4000).fill('C'),
    note: 'ệ'.repeat(8000),
    patientName: 'PHI',
  });
  const bytes = Buffer.byteLength(JSON.stringify(huge), 'utf8');
  assert.ok(bytes <= MIRROR_MAX_BYTES, `Payload ${bytes} byte > ${MIRROR_MAX_BYTES}`);
  assert.strictEqual(huge.testId, 'far-vision-etdrs');
  assert.strictEqual(JSON.stringify(huge).includes('PHI'), false);
  assert.deepStrictEqual(sanitizeMirror(null), {});
  assert.deepStrictEqual(sanitizeMirror('x'), {});
});

// ============================================================================
// 3. Catalog 33 bài khớp index.html
//    (A6 Đợt 3 bổ sung bài thứ 30: emr-refraction-summary — Tóm tắt Khúc xạ & Hai mắt)
//    (A2 Đợt 4 bổ sung bài thứ 31: binocular-near-assessment — CISS · NPC · NRA/PRA)
//    (A4 Đợt 3 bổ sung bài thứ 32: binocular-aniseikonia-cyclotorsion — Aniseikonia · Xoay trục)
//    (A5 Đợt 2 bổ sung bài thứ 33: binocular-oculomotor-dem — Vận nhãn đọc số (DEM))
// ============================================================================
test('remote_catalog đủ 33/33 data-test của #menu-diagnostic (không thiếu/dư/trùng)', async () => {
  const cat = await import('../js/remote_catalog.js');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const start = html.indexOf('<nav id="menu-diagnostic">');
  const end = html.indexOf('</nav>', start);
  assert.ok(start >= 0 && end > start, 'Không tìm thấy #menu-diagnostic');
  const block = html.slice(start, end);
  const htmlIds = [];
  for (const m of block.matchAll(/<a\b[^>]*>/g)) {
    const tag = m[0];
    if (!/class="[^"]*\bmenu-item\b/.test(tag)) continue;
    const dt = tag.match(/data-test="([^"]+)"/);
    if (dt) htmlIds.push(dt[1]);
  }
  assert.strictEqual(htmlIds.length, 33, `index.html có ${htmlIds.length} bài Khám`);
  assert.strictEqual(cat.REMOTE_TEST_CATALOG.length, 33);
  assert.strictEqual(cat.REMOTE_TEST_IDS.length, 33);
  assert.strictEqual(new Set(cat.REMOTE_TEST_IDS).size, 33, 'Catalog bị trùng testId');
  assert.strictEqual(new Set(htmlIds).size, 33, 'index.html bị trùng data-test');
  assert.deepStrictEqual([...cat.REMOTE_TEST_IDS].sort(), [...htmlIds].sort());

  const counts = Object.fromEntries(cat.REMOTE_TEST_GROUPS.map((g) => [g.id, g.tests.length]));
  assert.deepStrictEqual(counts, { far: 3, near: 3, binocular: 10, neuro: 10, pediatric: 2, auto: 5 });
  assert.strictEqual(cat.isValidRemoteTestId('maddox-grid'), true);
  assert.strictEqual(cat.isValidRemoteTestId('catch'), false);
  assert.strictEqual(cat.getRemoteTest('neuro-okn').group, 'neuro');
  assert.strictEqual(cat.getRemoteTestsByGroup('auto').length, 5);
  for (const item of cat.REMOTE_TEST_CATALOG) {
    assert.strictEqual(item.testId, item.id);
    assert.ok(item.label && item.title && item.groupLabel);
  }
});

// ============================================================================
// 4. KioskStore localStorage thuần
// ============================================================================
test('KioskStore lưu localStorage vt.remote.kiosk.v3: sinh 1 lần, bền F5, revoke/rotate/enabled', async () => {
  const { KioskStore, KIOSK_STORAGE_KEY } = await import('../js/remote_kiosk_store.js');
  assert.strictEqual(KIOSK_STORAGE_KEY, 'vt.remote.kiosk.v3');
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
  const store = new KioskStore(storage);
  assert.strictEqual(store.read(), null);
  const created = store.ensure(1766130000000);
  assert.match(created.kioskId, /^[A-Z2-9]{10}$/);
  assert.match(created.hostMasterKey, /^[A-Z2-9]{24}$/);
  assert.match(created.pairSecret, /^[A-Z2-9]{24}$/);
  assert.strictEqual(created.keyVersion, 1);
  assert.strictEqual(created.revoked, false);
  assert.strictEqual(created.enabled, true);
  assert.strictEqual(created.createdAt, 1766130000000);
  assert.strictEqual(created.rotatedAt, 1766130000000);

  const keys = Object.keys(JSON.parse(mem.get(KIOSK_STORAGE_KEY))).sort();
  assert.deepStrictEqual(keys, ['createdAt', 'enabled', 'hostMasterKey', 'keyVersion',
    'kioskId', 'pairSecret', 'revoked', 'rotatedAt'].sort());
  assert.strictEqual(mem.size, 1, 'Chỉ ghi đúng localStorage, không ghi cookie/khoá khác');

  // F5: instance mới đọc lại đúng định danh, không sinh mới
  const store2 = new KioskStore(storage);
  const again = store2.ensure(1766199999999);
  assert.strictEqual(again.kioskId, created.kioskId);
  assert.strictEqual(again.pairSecret, created.pairSecret);
  assert.strictEqual(again.hostMasterKey, created.hostMasterKey);
  assert.strictEqual(again.createdAt, 1766130000000);

  const revoked = store2.setRevoked(true);
  assert.strictEqual(revoked.revoked, true);
  assert.strictEqual(new KioskStore(storage).read().revoked, true);

  const rotated = store2.rotateSecret();
  assert.strictEqual(rotated.keyVersion, 2);
  assert.notStrictEqual(rotated.pairSecret, created.pairSecret);
  assert.strictEqual(rotated.kioskId, created.kioskId);
  assert.strictEqual(rotated.hostMasterKey, created.hostMasterKey);
  assert.strictEqual(rotated.revoked, false);
  assert.ok(rotated.rotatedAt >= created.rotatedAt);

  const disabled = store2.setEnabled(false);
  assert.strictEqual(disabled.enabled, false);
  assert.strictEqual(new KioskStore(storage).read().enabled, false);

  // Không dùng SettingsStore/CONFIG_KEYS/cookie trong code
  const src = fs.readFileSync(path.join(ROOT, 'js/remote_kiosk_store.js'), 'utf8');
  assert.ok(!/settings_store/.test(src));
  assert.ok(!/document\.cookie\s*=|\.cookie\s*=/.test(src));
});

// ============================================================================
// 5. Firestore rules: RemoteKiosks v3 + giữ RemoteRooms cũ 1 bản
// ============================================================================
test('firestore.rules có RemoteKiosks/Channels/Commands v3, whitelist 17, giữ RemoteRooms', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.ok(rules.includes('match /RemoteRooms/{roomId}'), 'Phải giữ RemoteRooms cũ 1 bản');
  assert.ok(rules.includes('match /RemoteKiosks/{kioskId}'));
  assert.ok(rules.includes('match /channels/{channelId}'));
  assert.ok(rules.includes('match /commands/{cmdId}'));
  assert.ok(rules.includes('allow list: if false;'));
  assert.ok(rules.includes('hostProof'));
  assert.ok(rules.includes('activeChannelId'));
  assert.ok(rules.includes("resource.data.status == 'online'"));
  assert.ok(rules.includes('SELECT_TEST') && rules.includes('ACTION') && rules.includes('DPAD'));
  assert.ok(rules.includes('payload.keys().size() <= 6'));
  // Đếm lệnh trong khối RemoteKiosks command whitelist
  const block = rules.slice(rules.indexOf('match /RemoteKiosks/{kioskId}'));
  const listMatch = block.match(/request\.resource\.data\.type in \[([\s\S]*?)\]/);
  assert.ok(listMatch, 'Thiếu whitelist lệnh trong commands create');
  const cmds = [...listMatch[1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  assert.strictEqual(cmds.length, 17);
});

// ============================================================================
// 6. LAN relay v3 thật qua transport (WebSocket node tối giản)
// ============================================================================
test('LAN relay v3: waiting_host → zero-confirm → mirror/lệnh → rotate/revoke chặn ngay', async () => {
  const p = await import('../js/remote_protocol.js');
  const port = await freePort();
  const relayPath = path.join(ROOT, 'tools/lan-relay/lan-relay.py');
  const proc = spawn('python3', [relayPath, '--port', String(port), '--root', ROOT], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let relayLog = '';
  proc.stdout.on('data', (c) => { relayLog += c.toString(); });
  proc.stderr.on('data', (c) => { relayLog += c.toString(); });

  const origWebSocket = global.WebSocket;
  global.WebSocket = MiniWebSocket;
  const transports = [];
  try {
    // Chờ relay /health sẵn sàng (đọc lanUrls động)
    let health = null;
    const started = Date.now();
    while (Date.now() - started < 5000) {
      try {
        const res = await httpGetJson(`http://127.0.0.1:${port}/health`);
        if (res.status === 200 && res.json && res.json.ok) { health = res.json; break; }
      } catch (e) { /* chưa lên */ }
      await sleep(50);
    }
    assert.ok(health, 'Relay /health không phản hồi');
    assert.ok(Array.isArray(health.lanUrls), 'thiếu lanUrls');
    assert.ok(health.lanUrls.every((u) => /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/.test(u) && !/127\.0\.0\.1/.test(u)));

    const kioskId = p.generateKioskId();
    const masterKey = p.generateHostMasterKey();
    const secret1 = p.generateKioskSecret();
    const ch1 = p.deriveChannelId(kioskId, secret1);
    const secret2 = p.generateKioskSecret();
    const ch2 = p.deriveChannelId(kioskId, secret2);
    const hostProof = p.deriveHostProof(kioskId, masterKey);

    const mk = (role, uid) => {
      const t = p.createLanWebSocketTransport({ host: '127.0.0.1', port, role, uid });
      transports.push(t);
      return t;
    };

    // --- Phone nối TRƯỚC khi Host đăng ký kiosk → waiting_host (không permission-denied)
    const phone = mk('phone', 'PHONE1');
    await phone.ready;
    const phoneStates = [];
    phone.onChannel(kioskId, ch1, (ch) => phoneStates.push(ch), (err) => phoneStates.push({ error: err.code }));
    await waitUntil(() => phoneStates.some((s) => s && s.waitingHost === true), 4000, 'phone waiting_host');
    assert.strictEqual(phoneStates[0].waitingHost, true);
    assert.strictEqual(phoneStates[0].kioskId, kioskId);
    assert.strictEqual(await phone.probeChannel(kioskId, ch1), null, 'probe trước Host → null/waiting');

    // --- Host mở kiosk + kênh online → phone tự nhận mirror, 0 bước xác nhận
    const host = mk('host', 'HOST1');
    await host.ready;
    const reg = await host.registerKiosk(kioskId, {
      hostUid: 'HOST1', hostProof, activeChannelId: ch1,
      revoked: false, keyVersion: 1, updatedAt: Date.now(),
    });
    assert.strictEqual(reg.kioskId, kioskId);
    assert.strictEqual(reg.activeChannelId, ch1);

    const mirror1 = {
      view: 'etdrs', workspace: 'diagnostic', testId: 'far-vision-etdrs',
      letters: ['C', 'D', 'H', 'N', 'V'], rowIndex: 7, rowTotal: 14,
      correctCount: null, eye: 'OD', lens: 'UCVA', saved: false,
    };
    await host.setChannel(kioskId, ch1, {
      hostUid: 'HOST1', status: 'online', hostHeartbeatAt: Date.now(),
      hostUpdatedAt: Date.now(), lastAckSeq: 0, lastResult: null, mirror: mirror1,
    });
    await waitUntil(() => phoneStates.some((s) => s && s.mirror && s.status === 'online'),
      4000, 'phone nhận mirror sau khi Host mở kênh');
    const firstMirror = phoneStates.find((s) => s && s.mirror).mirror;
    assert.deepStrictEqual(firstMirror.letters, mirror1.letters);
    assert.strictEqual(phoneStates.some((s) => s && s.waitingHost), true);

    // --- Sai channelId → permission-denied
    const wrong = mk('phone', 'PHONE_WRONG');
    await wrong.ready;
    const wrongCh = p.deriveChannelId(kioskId, p.generateKioskSecret());
    await expectReject(() => wrong.probeChannel(kioskId, wrongCh), 'permission-denied');
    let wrongErr = null;
    wrong.onChannel(kioskId, wrongCh, () => {}, (err) => { wrongErr = err; });
    await waitUntil(() => wrongErr && wrongErr.code === 'permission-denied', 3000, 'sai channel bị chặn');

    // --- Lệnh: phone addCommand → host onCommands; delete/clear hoạt động
    let hostCmds = [];
    host.onCommands(kioskId, ch1, (list) => { hostCmds = list; });
    await waitUntil(() => Array.isArray(hostCmds), 3000, 'host subscribe commands');

    const added = await phone.addCommand(kioskId, ch1, {
      seq: 1, type: 'NEXT', payload: {},
      senderUid: 'PHONE1', createdAt: Date.now(), expiresAt: Date.now() + 15000,
    });
    await waitUntil(() => hostCmds.some((c) => c.type === 'NEXT' && c.senderUid === 'PHONE1'),
      3000, 'host nhận NEXT');
    const nextCmd = hostCmds.find((c) => c.type === 'NEXT');
    assert.ok(nextCmd.id);
    assert.strictEqual(added.id, nextCmd.id);
    await host.deleteCommand(kioskId, ch1, nextCmd.id);
    await waitUntil(() => hostCmds.length === 0, 3000, 'host xoá command');

    // Lệnh mới hợp lệ trong whitelist (ACTION/DPAD/SELECT_TEST) vẫn qua
    await phone.addCommand(kioskId, ch1, {
      seq: 2, type: 'SELECT_TEST', payload: { testId: 'retina-ishihara' },
      senderUid: 'PHONE1', createdAt: Date.now(), expiresAt: Date.now() + 15000,
    });
    await waitUntil(() => hostCmds.some((c) => c.type === 'SELECT_TEST'), 3000, 'host nhận SELECT_TEST');
    await host.clearCommands(kioskId, ch1);
    await waitUntil(() => hostCmds.length === 0, 3000, 'host clear commands');

    // --- Update mirror đẩy realtime
    const mirror2 = { ...mirror1, letters: ['Z', 'V', 'C', 'D', 'N'], rowIndex: 8 };
    await host.updateChannel(kioskId, ch1, { mirror: mirror2 });
    await waitUntil(() => phoneStates.some((s) => s && s.mirror && s.mirror.letters
      && s.mirror.letters.join('') === 'ZVCDN'), 3000, 'phone nhận mirror cập nhật');

    // --- Rotate: đóng kênh cũ + tăng keyVersion + mở kênh mới
    await host.updateChannel(kioskId, ch1, { status: 'revoked', mirror: null });
    await waitUntil(() => phoneStates.some((s) => s && s.status === 'revoked'), 3000, 'phone cũ nhận revoked');
    await host.updateKiosk(kioskId, { activeChannelId: ch2, revoked: false, keyVersion: 2 });
    const mirror3 = {
      view: 'generic', workspace: 'diagnostic', testId: 'retina-ishihara',
      label: 'Ishihara Test', phase: 'screening', summary: 'Bảng 3/24',
      actions: [{ name: 'toggle_layout', value: 'grid', label: 'Lưới' }],
      save: { supported: true, enabled: true, saved: false, label: 'Lưu kết quả' },
    };
    await host.setChannel(kioskId, ch2, {
      hostUid: 'HOST1', status: 'online', hostHeartbeatAt: Date.now(),
      hostUpdatedAt: Date.now(), lastAckSeq: 0, lastResult: null, mirror: mirror3,
    });
    await expectReject(() => phone.probeChannel(kioskId, ch1), 'permission-denied');
    await expectReject(() => phone.addCommand(kioskId, ch1, {
      seq: 3, type: 'NEXT', payload: {}, senderUid: 'PHONE1',
      createdAt: Date.now(), expiresAt: Date.now() + 15000,
    }), 'permission-denied');

    const phone2 = mk('phone', 'PHONE2');
    await phone2.ready;
    const ch2Data = await phone2.probeChannel(kioskId, ch2);
    assert.ok(ch2Data && ch2Data.mirror && ch2Data.mirror.testId === 'retina-ishihara');

    const phone2States = [];
    phone2.onChannel(kioskId, ch2, (ch) => phone2States.push(ch), (err) => phone2States.push({ error: err.code }));
    await waitUntil(() => phone2States.some((s) => s && s.mirror), 3000, 'phone mới nhận mirror');

    let hostCmds2 = [];
    host.onCommands(kioskId, ch2, (list) => { hostCmds2 = list; });
    await waitUntil(() => Array.isArray(hostCmds2), 3000, 'host subscribe kênh mới');
    await phone2.addCommand(kioskId, ch2, {
      seq: 4, type: 'DPAD', payload: { dir: 'ok' }, senderUid: 'PHONE2',
      createdAt: Date.now(), expiresAt: Date.now() + 15000,
    });
    await waitUntil(() => hostCmds2.some((c) => c.type === 'DPAD' && c.payload && c.payload.dir === 'ok'),
      3000, 'host nhận DPAD kênh mới');

    // --- Revoke kiosk: phone hiện tại khóa ngay, lệnh mới bị từ chối
    await host.updateKiosk(kioskId, { revoked: true });
    await waitUntil(() => phone2States.some((s) => s && s.status === 'revoked'), 3000, 'phone mới nhận revoke');
    await expectReject(() => phone2.addCommand(kioskId, ch2, {
      seq: 5, type: 'NEXT', payload: {}, senderUid: 'PHONE2',
      createdAt: Date.now(), expiresAt: Date.now() + 15000,
    }), 'permission-denied');

    // --- Relay không log/không lộ secret hay nội dung mirror
    await sleep(50);
    assert.ok(!relayLog.includes(secret1) && !relayLog.includes(secret2), 'Relay không được log pairSecret');
    assert.ok(!relayLog.includes('ZVCDN') && !relayLog.includes('Ishihara'), 'Relay không log nội dung mirror');
    assert.ok(!/patientId|patientName/.test(relayLog));
  } finally {
    for (const t of transports) {
      try { if (typeof t.dispose === 'function') t.dispose(); } catch (e) { /* ignore */ }
    }
    global.WebSocket = origWebSocket;
    try { proc.kill('SIGTERM'); } catch (e) { /* ignore */ }
    await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(800)]);
  }
});

// ============================================================================
// Chạy tuần tự
// ============================================================================
(async () => {
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log(`PASS  ${t.name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL  ${t.name}\n      ${err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n      ') : err}`);
    }
  }
  console.log(`\n${passed}/${tests.length} PASS${failed ? `, ${failed} FAIL` : ''}`);
  process.exitCode = failed ? 1 : 0;
})();
