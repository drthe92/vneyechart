#!/usr/bin/env node
/**
 * UI smoke test — Vision Therapy WebApp
 * -------------------------------------
 * Chạy app tĩnh bằng python http.server rồi điều khiển Chromium headless
 * như người dùng thật (bàn phím remote, click menu, chuyển workspace).
 *
 * Cách chạy:
 *   npm install
 *   npx playwright install chromium
 *   npm run test:ui
 *
 * Yêu cầu: Node 18+, Python 3 (để serve tĩnh), Playwright.
 * Biến môi trường:
 *   TEST_BASE_URL — bỏ qua server nội bộ, test thẳng URL đang chạy
 *   TEST_PORT     — cổng server nội bộ (mặc định tự chọn cổng trống)
 *   HEADED=1      — hiện trình duyệt để xem
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');

/** Lấy cổng trống bất kỳ để không đụng server đang chạy. */
function getFreePort() {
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

// Lưu ý: không dùng PORT/BASE_URL chung — môi trường dev có thể đã đặt sẵn.
let PORT = Number(process.env.TEST_PORT || 0);
let BASE_URL = process.env.TEST_BASE_URL || '';
const ARTIFACTS = path.join(__dirname, 'artifacts');
const results = [];

function check(name, pass, extra = '') {
  results.push({ name, pass: !!pass, extra });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
}

async function waitServer(url, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      // Kiểm tra đúng app (tránh nhầm cổng đang có service khác, vd OpenChamber)
      const html = await res.text();
      if (res.ok && /Eye Chart Cầu vồng|id="display-board"/.test(html)) return true;
    } catch (_) { /* chưa lên */ }
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
}

async function dismissCalibrationGate(page) {
  // Dialog chào mừng hiệu chuẩn (bản sạch) và gate "Xem demo" đều là confirm.
  const cancel = page.locator('.global-dialog-cancel:visible');
  if (await cancel.count()) {
    await cancel.first().click();
    await page.waitForTimeout(400);
    return true;
  }
  return false;
}

(async () => {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  let server = null;

  if (!BASE_URL) {
    if (!PORT) PORT = await getFreePort();
    BASE_URL = `http://localhost:${PORT}/`;
    server = spawn('python3', ['-m', 'http.server', String(PORT)], {
      cwd: ROOT, stdio: 'ignore', detached: true,
    });
    server.unref();
    if (!(await waitServer(BASE_URL))) {
      console.error('Không start được server tĩnh tại', BASE_URL);
      process.exit(1);
    }
  }

  const browser = await chromium.launch({ headless: !process.env.HEADED });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const consoleErrors = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => consoleErrors.push('PAGEERROR: ' + e.message.slice(0, 200)));

  try {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3500);
    await dismissCalibrationGate(page);

    const boot = await page.evaluate(() => ({
      title: document.title,
      menuItems: document.querySelectorAll('.menu-item').length,
      inputReady: !!window.universalInput,
      calibrator: !!window.__calibrator,
    }));
    check('Boot: menu + UniversalInput + calibrator sẵn sàng',
      boot.menuItems >= 20 && boot.inputReady && boot.calibrator, `${boot.menuItems} menu`);

    // Mở ETDRS (click bằng JS để không phụ thuộc layout sidebar)
    await page.evaluate(() => document.querySelector('[data-test="far-vision-etdrs"]').click());
    await page.waitForTimeout(600);
    await dismissCalibrationGate(page);
    await page.waitForTimeout(1200);

    const render1 = await page.evaluate(() => ({
      svg: document.querySelectorAll('#display-board svg').length,
      step: window.__state.stepIndex,
    }));
    check('ETDRS render được (qua gate Xem demo)', render1.svg > 0, `${render1.svg} SVG`);

    // Remote: mũi tên đổi hàng khi menu đóng
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const render2 = await page.evaluate(() => ({ step: window.__state.stepIndex }));
    check('Menu đóng: mũi tên đổi hàng thị lực', render2.step > render1.step,
      `step ${render1.step} → ${render2.step}`);

    // Mở menu bằng phím ` — mũi tên thuộc menu, không đổi bài
    await page.keyboard.press('`');
    await page.waitForTimeout(400);
    const openState = await page.evaluate(() => ({
      open: !document.getElementById('sidebar').classList.contains('sidebar-hidden'),
      step: window.__state.stepIndex,
    }));
    check('Phím ` mở menu', openState.open);
    check('Menu mở: mũi tên KHÔNG đổi bài test', openState.step === render2.step);

    // Đóng menu — phím phải hoạt động lại ngay (regression remote focus)
    await page.keyboard.press('`');
    await page.waitForTimeout(400);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    const render4 = await page.evaluate(() => ({ step: window.__state.stepIndex }));
    check('Đóng menu: mũi tên đổi bài lại ngay (không kẹt focus)',
      render4.step > render2.step, `step ${render2.step} → ${render4.step}`);

    // Chuyển workspace Huấn luyện
    await page.evaluate(() => document.getElementById('workspace-toggle-btn').click());
    await page.waitForTimeout(1500);
    const ther = await page.evaluate(() => ({
      visible: document.getElementById('workspace-therapeutic').style.display !== 'none',
      lobbyText: (document.getElementById('menu-therapeutic').innerText || '').slice(0, 80),
    }));
    check('Chuyển workspace Huấn luyện + lobby hiển thị', ther.visible, ther.lobbyText.replace(/\s+/g, ' '));

    await page.screenshot({ path: path.join(ARTIFACTS, 'ui-smoke.png') });

    const realErrors = consoleErrors.filter(e =>
      !/enableIndexedDbPersistence|App Check|recaptcha|favicon|Deprecation/i.test(e));
    check('Không có lỗi console nghiêm trọng', realErrors.length === 0,
      realErrors.length ? realErrors.slice(0, 3).join(' | ') : 'sạch');

    const passed = results.filter(r => r.pass).length;
    console.log(`\nRESULT: ${passed}/${results.length} PASS`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    await browser.close();
    if (server) server.kill();
  }
})().catch(err => {
  console.error('FATAL', err);
  process.exit(1);
});
