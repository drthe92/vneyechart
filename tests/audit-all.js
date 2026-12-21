#!/usr/bin/env node
/**
 * Audit toàn cục UI — Vision Therapy WebApp
 * Quét lần lượt 33 bài test chẩn đoán + 13 game trị liệu, kiểm tra render,
 * phím remote, lobby, asset tĩnh và lỗi console. Kết quả: JSON + tóm tắt.
 *
 * Chạy: npm run audit:ui
 *       TEST_BASE_URL=http://localhost:8080 npm run audit:ui
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const ARTIFACTS = path.join(__dirname, 'artifacts');
const report = { startedAt: new Date().toISOString(), diagnostics: [], therapy: [], assets: [], responsive: [], home: null, console: [] };
let server = null;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
async function waitServer(url, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(url);
      const html = await r.text();
      if (r.ok && /Mắt Cầu Vồng|id="display-board"/.test(html)) return true;
    } catch (_) { /* retry */ }
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
}
const visibleDialog = async (page) => page.evaluate(() => {
  const el = Array.from(document.querySelectorAll('.global-dialog-overlay'))
    .find(e => getComputedStyle(e).display !== 'none');
  return el ? (el.innerText || '').replace(/\s+/g, ' ').slice(0, 160) : '';
});
async function dismissDialog(page) {
  const btn = page.locator('.global-dialog-cancel:visible, .global-dialog-ok:visible').first();
  if (await btn.count()) { await btn.click(); await page.waitForTimeout(250); return true; }
  return false;
}
const errSlice = (all, from) => all.slice(from).map(e => e.slice(0, 180));

(async () => {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  let baseUrl = process.env.TEST_BASE_URL || '';
  if (!baseUrl) {
    const port = Number(process.env.TEST_PORT || 0) || await freePort();
    baseUrl = `http://localhost:${port}/`;
    server = spawn('python3', ['-m', 'http.server', String(port)], { cwd: ROOT, stdio: 'ignore', detached: true });
    server.unref();
    if (!(await waitServer(baseUrl))) { console.error('Không start được server:', baseUrl); process.exit(1); }
  }
  console.log('Audit tại', baseUrl);

  // ---------- Z-INDEX CỨNG TRONG CSS ----------
  // Baseline chụp 13/12/2026: file → { giá trị: số lần }. Không khóa theo số
  // dòng (dòng dịch chuyển khi refactor) — chỉ chặn giá trị cứng MỚI phát sinh.
  // Bỏ qua `z-index: var(--z-*)` và khai báo token `--z-*: <số>`.
  // Muốn giảm baseline: chuyển giá trị cứng sang token --z-* rồi hạ số ở đây.
  const ZINDEX_BASELINE = {
    'css/color_vision_d15.css': { 9999: 1 },
    'css/exam_session.css': { 10: 1, 999: 1, 2147483000: 1 },
    'css/remote.css': { 5: 1, 50: 1 },
    'css/style.css': { 5: 1, 10: 1, 11: 1, 100: 1, 9999: 1, 10000: 1, 20000: 1 },
  };
  const zindexCheck = (() => {
    const cssDir = path.join(ROOT, 'css');
    const counts = {};
    const lines = {};
    const scannedFiles = [];
    for (const f of fs.readdirSync(cssDir).filter(f => f.endsWith('.css')).sort()) {
      const label = `css/${f}`;
      scannedFiles.push(label);
      // Bỏ comment nhưng giữ nguyên số dòng để báo đúng vị trí.
      const code = fs.readFileSync(path.join(cssDir, f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ''));
      code.split('\n').forEach((line, i) => {
        const m = line.match(/(^|[^-\w])z-index\s*:\s*([^;{}]+)/i);
        if (!m) return;
        const num = m[2].trim().match(/^([+-]?\d+)/);
        if (!num) return; // var(--z-*), auto, inherit, calc(...)…
        counts[label] = counts[label] || {};
        lines[label] = lines[label] || {};
        counts[label][num[1]] = (counts[label][num[1]] || 0) + 1;
        (lines[label][num[1]] = lines[label][num[1]] || []).push(i + 1);
      });
    }
    const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
    const baselineTotal = Object.values(ZINDEX_BASELINE).reduce((a, v) => a + sum(v), 0);
    const currentTotal = Object.values(counts).reduce((a, v) => a + sum(v), 0);
    const added = [];
    for (const [file, vals] of Object.entries(counts)) {
      for (const [value, n] of Object.entries(vals)) {
        const allowed = (ZINDEX_BASELINE[file] && ZINDEX_BASELINE[file][value]) || 0;
        if (n > allowed) added.push({ file, value, count: n, baseline: allowed, lines: lines[file][value] });
      }
    }
    let removed = 0;
    for (const [file, vals] of Object.entries(ZINDEX_BASELINE)) {
      for (const [value, allowed] of Object.entries(vals)) {
        removed += Math.max(0, allowed - ((counts[file] && counts[file][value]) || 0));
      }
    }
    const homeTherapyScanned = scannedFiles.includes('css/home_therapy.css');
    return { baselineTotal, currentTotal, added, removed, scannedFiles, homeTherapyScanned, pass: added.length === 0 };
  })();
  console.log('\n== Z-INDEX CỨNG (css/*.css) ==');
  console.log(`${zindexCheck.pass && zindexCheck.homeTherapyScanned ? 'PASS' : 'FAIL'}  baseline ${zindexCheck.baselineTotal} / hiện tại ${zindexCheck.currentTotal}` +
    `${zindexCheck.removed ? ` (giảm ${zindexCheck.removed})` : ''}` +
    `${zindexCheck.homeTherapyScanned ? ' · đã quét css/home_therapy.css' : ' · THIẾU css/home_therapy.css'}`);
  for (const a of zindexCheck.added) {
    console.log(`  NEW  ${a.file}:${a.lines.join(',')}  z-index: ${a.value}  (${a.count} lần, baseline ${a.baseline})`);
  }
  report.zindex = zindexCheck;

  // Trên máy audit tối giản có thể thiếu fontconfig hệ thống → Chromium crash
  // khi canvas vẽ text. Dùng fontconfig cục bộ nếu có (không ảnh hưởng máy khác).
  const launchEnv = { ...process.env };
  const localFontConf = '/tmp/opencode/pw/libs/etc/fonts/fonts.conf';
  if (!process.env.FONTCONFIG_FILE && fs.existsSync(localFontConf)) {
    launchEnv.FONTCONFIG_FILE = localFontConf;
    launchEnv.FONTCONFIG_PATH = '/tmp/opencode/pw/libs/etc/fonts';
  }
  const browser = await chromium.launch({ headless: true, env: launchEnv });
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  // Dev CDN có thể cache asset 4h → cho phép bust khi cần (TEST_CACHE_BUST=1).
  if (process.env.TEST_CACHE_BUST === '1') {
    await context.addInitScript(() => {
      try {
        const reg = {
          scope: '/', addEventListener() {}, removeEventListener() {},
          update() {}, installing: null, waiting: null, active: null,
        };
        Object.defineProperty(navigator, 'serviceWorker', {
          configurable: true,
          value: {
            register: () => Promise.resolve(reg),
            ready: Promise.resolve(reg),
            controller: null,
            addEventListener() {}, removeEventListener() {},
            getRegistration: () => Promise.resolve(reg),
            getRegistrations: () => Promise.resolve([reg]),
          },
        });
      } catch (e) { /* ignore */ }
    });
    const origin = new URL(baseUrl).origin;
    const cb = `cb=${Date.now()}`;
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== origin) return route.continue();
      u.searchParams.set('__cb', cb);
      return route.continue({ url: u.toString() });
    });
  }
  // Chặn Firebase để audit không ghi dữ liệu thật; app vẫn chạy offline.
  await context.route('**/firestore.googleapis.com/**', r => r.abort());
  await context.route('**/identitytoolkit.googleapis.com/**', r => r.abort());
  await context.route('**/securetoken.googleapis.com/**', r => r.abort());
  await context.addInitScript(() => {
    try {
      localStorage.setItem('vision-therapy-cc-pxpermm', '3.78');
      localStorage.setItem('vision-therapy-cc-fingerprint', `${screen.width}x${screen.height}@${window.devicePixelRatio || 1}`);
      localStorage.setItem('vision_distance_far_m', '4');
      localStorage.setItem('vision_distance_near_m', '0.4');
      localStorage.setItem('currentPatientId', 'AUDIT_LOCAL_ONLY');
      localStorage.setItem('currentPatientName', 'Audit');
      localStorage.setItem('currentPatientYob', '1990');
      localStorage.setItem('currentProtocol', 'amblyopia');
      sessionStorage.setItem('vision-demo-uncalibrated', '1');
    } catch (_) { /* ignore */ }
  });

  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
  page.on('pageerror', e => consoleErrors.push('PAGEERROR: ' + e.message.slice(0, 300)));
  page.on('requestfailed', r => {
    const u = r.url();
    if (!/firestore|identitytoolkit|securetoken|googleapis|gstatic|recaptcha|favicon/.test(u)) {
      consoleErrors.push(`REQFAIL ${u.slice(0, 120)} ${r.failure() && r.failure().errorText}`);
    }
  });

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3500);
    await dismissDialog(page);

    // ---------- CHẨN ĐOÁN ----------
    const items = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.menu-item')).map(e => ({
        id: e.dataset.test, label: e.getAttribute('title') || e.innerText.trim()
      })));
    console.log(`\n== CHẨN ĐOÁN (${items.length} bài) ==`);

    for (const item of items) {
      const errFrom = consoleErrors.length;
      const before = await page.evaluate(() => ({ step: window.__state.stepIndex, test: window.__state.currentTest }));
      await page.evaluate((id) => {
        const mod = window.__getTestModule && window.__getTestModule(window.__state.currentTest);
        if (mod && typeof mod.cleanup === 'function') { try { mod.cleanup(); } catch (_) {} }
        document.querySelector(`[data-test="${id}"]`).click();
      }, item.id);
      await page.waitForTimeout(900);
      let dialogText = await visibleDialog(page);
      if (dialogText) { await dismissDialog(page); await page.waitForTimeout(500); }
      await page.waitForTimeout(400);

      const rendered = await page.evaluate(() => {
        const b = document.getElementById('display-board');
        return {
          test: window.__state.currentTest,
          steps: window.__state.steps.length,
          step: window.__state.stepIndex,
          svg: b.querySelectorAll('svg').length,
          canvas: b.querySelectorAll('canvas').length,
          img: b.querySelectorAll('img').length,
          children: b.children.length,
          textLen: (b.innerText || '').trim().length,
          bodyHasContent: document.body.innerText.trim().length > 40,
        };
      });
      const beforeStep = rendered.step;

      // Module customControls (vd astigmatism) dùng ←/→ để xoay dial, không tăng
      // step. Với các module này, kiểm phản hồi qua nội dung board thay vì step.
      const customControls = await page.evaluate((id) => {
        const mod = window.__getTestModule && window.__getTestModule(id);
        return !!(mod && mod.customControls);
      }, item.id);
      const boardTextBefore = customControls
        ? await page.evaluate(() => (document.getElementById('display-board').innerText || ''))
        : '';

      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(650);
      const afterStep = await page.evaluate(() => window.__state.stepIndex);
      const boardTextAfter = customControls
        ? await page.evaluate(() => (document.getElementById('display-board').innerText || ''))
        : '';

      const okRender = rendered.test === item.id && (rendered.svg + rendered.canvas + rendered.img > 0 ||
        rendered.children > 0 || rendered.textLen > 5);
      const customResponded = customControls && boardTextAfter !== boardTextBefore;
      const advanced = rendered.steps <= 1 ? null
        : (customControls ? (customResponded || afterStep > beforeStep) : afterStep > beforeStep);
      const errs = errSlice(consoleErrors, errFrom);
      const pass = okRender && (advanced !== false) && errs.filter(e => !/Firebase|Firestore|auth|network|Failed to fetch|ERR_FAILED/i.test(e)).length === 0;
      const rec = { id: item.id, label: item.label, pass, render: rendered, advanced, dialog: dialogText, errors: errs };
      report.diagnostics.push(rec);
      console.log(`${pass ? 'PASS' : 'FAIL'}  ${item.id.padEnd(34)} svg=${rendered.svg} canvas=${rendered.canvas} child=${rendered.children} step=${rendered.step}/${rendered.steps} adv=${advanced}${errs.length ? ' err=' + errs.length : ''}`);
      if (!pass) {
        await page.screenshot({ path: path.join(ARTIFACTS, `fail-${item.id}.png`) });
      }
    }

    // ---------- REGRESSION: MADDOX ----------
    console.log('\n== REGRESSION: MADDOX ==');
    {
      const errFrom = consoleErrors.length;
      await page.evaluate(() => document.querySelector('[data-test="maddox-grid"]').click());
      await page.waitForTimeout(900);
      // Sidebar Maddox nay ẩn mặc định để không che lưới; mở bằng nút
      // hiện bảng trước khi đổi khoảng cách (không nới assertion).
      await page.click('[data-test="maddox-panel-toggle"]');
      await page.waitForTimeout(250);
      let selectOk = true;
      try {
        await page.selectOption('#sel-far-dist', '500');
        await page.waitForTimeout(400);
      } catch (e) { selectOk = false; }
      const distOk = await page.evaluate(() => {
        const el = document.getElementById('sel-far-dist');
        return el && el.value === '500' && window.__state.currentTest === 'maddox-grid';
      });
      await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => /ĐÓNG/.test(b.textContent || ''));
        if (btn) btn.click();
      });
      await page.waitForTimeout(900);
      const afterClose = await page.evaluate(() => ({
        test: window.__state.currentTest,
        boardChildren: document.getElementById('display-board').children.length,
        maddoxWrapper: !!document.querySelector('[style*="z-index: 40"]'),
      }));
      const regErrs = errSlice(consoleErrors, errFrom).filter(e => !/Firebase|Firestore|ERR_FAILED|Failed to fetch/i.test(e));
      const pass = selectOk && distOk && afterClose.test !== 'maddox-grid' && afterClose.boardChildren > 0 && regErrs.length === 0;
      report.regressions = report.regressions || [];
      report.regressions.push({ name: 'Maddox: đổi khoảng cách + đóng quay lại bài trước', pass, afterClose, errors: regErrs });
      console.log(`${pass ? 'PASS' : 'FAIL'}  Maddox đổi khoảng cách + đóng quay lại (${afterClose.test})`);
    }

    // ---------- HUẤN LUYỆN ----------
    console.log('\n== HUẤN LUYỆN (13 game) ==');
    await page.evaluate(() => document.getElementById('workspace-toggle-btn').click());
    await page.waitForTimeout(1200);
    await page.evaluate(() => { if (window.renderTherapeuticLobby) window.renderTherapeuticLobby(document.getElementById('menu-therapeutic')); });
    await page.waitForTimeout(500);
    const cards = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#menu-therapeutic .module-card')).map(e => ({
        id: (e.getAttribute('onclick') || '').match(/'(M\d+)'/)?.[1] || '',
        name: (e.innerText || '').replace(/\s+/g, ' ').trim(),
      })).filter(c => c.id));
    console.log('Tìm thấy', cards.length, 'game card');

    for (const card of cards) {
      const errFrom = consoleErrors.length;
      const startOk = await page.evaluate((id) => { try { window.startTherapyModule(id); return true; } catch (e) { return String(e && e.message); } }, card.id);
      await page.waitForTimeout(800);
      const lobby = await page.evaluate(() => {
        const txt = document.body.innerText.replace(/\s+/g, ' ');
        return {
          hasLobby: /BẮT ĐẦU TẬP|Bắt đầu tập/i.test(txt),
          hasWeakEye: !!document.querySelector('#catch-weak-eye, #align-weak-eye'),
          startBtn: !!document.getElementById('btn-start-fullscreen'),
          title: (document.body.innerText.match(/M\d+[^\n]{0,60}/) || [''])[0].slice(0, 70),
        };
      });
      let started = false, canvas = 0;
      if (lobby.startBtn) {
        await page.evaluate(() => document.getElementById('btn-start-fullscreen').click());
        await page.waitForTimeout(1400);
        const state = await page.evaluate(() => ({
          canvas: document.querySelectorAll('#workspace-therapeutic canvas').length,
          game: !!window.currentTherapy,
        }));
        started = state.canvas > 0 || state.game;
        canvas = state.canvas;
      }
      const errs = errSlice(consoleErrors, errFrom);
      const pass = lobby.hasLobby && started && errs.filter(e => !/Firebase|Firestore|auth|network|Failed to fetch|ERR_FAILED|fullscreen/i.test(e)).length === 0;
      report.therapy.push({ id: card.id, name: card.name, pass, lobby, started, canvas, errors: errs });
      console.log(`${pass ? 'PASS' : 'FAIL'}  ${card.id.padEnd(4)} ${card.name.slice(0, 40).padEnd(42)} lobby=${lobby.hasLobby} start=${started} canvas=${canvas}${lobby.hasWeakEye ? ' weakEye=yes' : ''}${errs.length ? ' err=' + errs.length : ''}`);
      if (!pass) await page.screenshot({ path: path.join(ARTIFACTS, `fail-${card.id}.png`) });

      await page.evaluate(() => { try { window.closeTherapyModule(); } catch (_) {} });
      await page.waitForTimeout(600);
      await page.evaluate(() => { if (window.renderTherapeuticLobby) window.renderTherapeuticLobby(document.getElementById('menu-therapeutic')); });
      await page.waitForTimeout(300);
    }

    // ---------- ASSET ----------
    console.log('\n== ASSET TĨNH ==');
    const assetUrls = await page.evaluate(() => {
      const urls = new Set();
      document.querySelectorAll('script[src], link[href]').forEach(el => {
        const u = el.getAttribute('src') || el.getAttribute('href');
        if (u && !/^https?:|^data:/.test(u)) urls.add(u);
      });
      return Array.from(urls);
    });
    for (const u of [...assetUrls, '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png', '/generated/drthe_optotype/sloan/C.svg', '/offline.html']) {
      const r = await page.request.get(baseUrl.replace(/\/$/, '') + (u.startsWith('/') ? u : '/' + u));
      report.assets.push({ url: u, status: r.status(), ok: r.ok() });
      if (!r.ok()) console.log('FAIL asset', u, r.status());
    }
    console.log(`Asset: ${report.assets.filter(a => a.ok).length}/${report.assets.length} OK`);

    // ---------- RESPONSIVE ----------
    for (const vp of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(600);
      const m = await page.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        sidebarVisible: !document.getElementById('sidebar').classList.contains('sidebar-hidden'),
      }));
      const ok = m.overflowX <= 2;
      report.responsive.push({ ...vp, ...m, ok });
      console.log(`${ok ? 'PASS' : 'FAIL'}  viewport ${vp.width}x${vp.height} overflowX=${m.overflowX}`);
    }

    // ---------- CỔNG TẬP TẠI NHÀ (/home.html) — G3 ----------
    // Kiểm tra: không lỗi console nghiêm trọng, không tải CDN/asset ngoài origin,
    // và z-index cứng đã quét css/home_therapy.css (không có giá trị cứng mới).
    const homeAudit = { url: 'home.html', externalRequests: [], seriousErrors: [], noLinkRendered: false, pass: false };
    {
      const homePage = await context.newPage();
      const homeOrigin = new URL(baseUrl).origin;
      const homeConsole = [];
      homePage.on('request', (req) => {
        try {
          const u = new URL(req.url());
          if (/^https?:$/.test(u.protocol) && u.origin !== homeOrigin) {
            homeAudit.externalRequests.push(req.url().slice(0, 180));
          }
        } catch (_) { /* ignore */ }
      });
      homePage.on('console', (m) => { if (m.type() === 'error') homeConsole.push(m.text().slice(0, 300)); });
      homePage.on('pageerror', (e) => homeConsole.push('PAGEERROR: ' + String(e && e.message || e).slice(0, 300)));
      homePage.on('requestfailed', (r) => {
        const u = r.url();
        if (!/firestore|identitytoolkit|securetoken|googleapis|gstatic|recaptcha|favicon/.test(u)) {
          homeConsole.push(`REQFAIL ${u.slice(0, 120)} ${r.failure() && r.failure().errorText}`);
        }
      });
      await homePage.goto(new URL('/home.html', baseUrl).toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
      try {
        await homePage.waitForSelector('[data-test="home-no-link"], [data-test="home-locked"], [data-test="home-error"]', { timeout: 12000 });
      } catch (_) { /* assert bên dưới báo đúng trạng thái */ }
      await homePage.waitForTimeout(400);
      const homeState = await homePage.evaluate(() => {
        const noLink = document.querySelector('[data-test="home-no-link"]');
        const externalTags = Array.from(document.querySelectorAll('script[src], link[href]'))
          .map((el) => el.getAttribute('src') || el.getAttribute('href') || '')
          .filter((u) => /^https?:\/\//i.test(u));
        return {
          noLinkRendered: !!noLink,
          title: document.title,
          externalTags,
          bodyLen: (document.body.innerText || '').trim().length,
        };
      });
      homeAudit.noLinkRendered = homeState.noLinkRendered;
      homeAudit.externalTags = homeState.externalTags;
      homeAudit.bodyLen = homeState.bodyLen;
      homeAudit.seriousErrors = homeConsole.filter((e) =>
        !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation|Firebase|Firestore|auth\/|ERR_FAILED|Failed to fetch|network/i.test(e));
      homeAudit.pass = homeAudit.noLinkRendered && homeAudit.bodyLen > 40 &&
        homeAudit.externalRequests.length === 0 && homeState.externalTags.length === 0 &&
        homeAudit.seriousErrors.length === 0;
      console.log('\n== CỔNG TẬP TẠI NHÀ (/home.html) ==');
      console.log(`${homeAudit.pass ? 'PASS' : 'FAIL'}  no-link=${homeAudit.noLinkRendered} ` +
        `external=${homeAudit.externalRequests.length + homeState.externalTags.length} ` +
        `console=${homeAudit.seriousErrors.length}`);
      if (homeAudit.seriousErrors.length) console.log(homeAudit.seriousErrors.slice(0, 5).join('\n'));
      await homePage.close();
    }
    report.home = homeAudit;

    // ---------- CONSOLE ----------
    const serious = consoleErrors.filter(e =>
      !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation|Firebase|Firestore|auth\/|ERR_FAILED|Failed to fetch|network/i.test(e));
    report.console = serious;
    console.log(`\nConsole lỗi nghiêm trọng: ${serious.length}`);
    if (serious.length) console.log(serious.slice(0, 10).join('\n'));

    report.summary = {
      diagnostics: { total: report.diagnostics.length, pass: report.diagnostics.filter(d => d.pass).length },
      therapy: { total: report.therapy.length, pass: report.therapy.filter(d => d.pass).length },
      assets: { total: report.assets.length, pass: report.assets.filter(a => a.ok).length },
      responsive: { total: report.responsive.length, pass: report.responsive.filter(a => a.ok).length },
      home: { pass: homeAudit.pass },
      regressions: report.regressions ? { total: report.regressions.length, pass: report.regressions.filter(r => r.pass).length } : { total: 0, pass: 0 },
      zindex: {
        baseline: zindexCheck.baselineTotal,
        current: zindexCheck.currentTotal,
        added: zindexCheck.added.length,
        removed: zindexCheck.removed,
        homeTherapyScanned: zindexCheck.homeTherapyScanned,
        pass: zindexCheck.pass && zindexCheck.homeTherapyScanned,
      },
      seriousConsoleErrors: serious.length,
    };
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(ARTIFACTS, 'audit-report.json'), JSON.stringify(report, null, 2));
    console.log('\n== TỔNG KẾT ==');
    console.log(JSON.stringify(report.summary, null, 2));
    console.log('Báo cáo:', path.join(ARTIFACTS, 'audit-report.json'));

    if (report.summary.diagnostics.pass < report.summary.diagnostics.total ||
        report.summary.therapy.pass < report.summary.therapy.total ||
        report.summary.assets.pass < report.summary.assets.total ||
        !homeAudit.pass ||
        !zindexCheck.pass || !zindexCheck.homeTherapyScanned ||
        (report.summary.regressions && report.summary.regressions.pass < report.summary.regressions.total) ||
        serious.length > 0) process.exitCode = 1;
  } finally {
    await browser.close();
    if (server) { try { process.kill(-server.pid); } catch (_) { server.kill(); } }
  }
})().catch(e => { console.error('FATAL', e); process.exit(1); });
