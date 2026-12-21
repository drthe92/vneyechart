#!/usr/bin/env node
/**
 * gen-sw-manifest.js — Sinh precache manifest cho Service Worker (PWA offline).
 *
 * Chạy:
 *   npm run sw:gen     # quét repo, ghi sw-precache.js + cập nhật version.json
 *   npm run sw:check   # chỉ kiểm tra, exit != 0 nếu có file tĩnh bị sót
 *
 * Nguyên tắc:
 *  - Không phụ thuộc ngoài: chỉ dùng fs/path/crypto của Node 18+.
 *  - Ưu tiên quét thư mục thật; chỉ ghi cứng App Shell tối thiểu.
 *  - APP_CACHE = 'vision-emr-app-<hash 8 ký tự>' tính từ nội dung toàn bộ file
 *    App Shell → mỗi lần đổi JS/CSS/HTML là một cache mới, không trộn phiên bản.
 *  - SW_BUILD: stamp tất định ghi vào đầu sw.js. Trình duyệt chỉ chắc chắn cài SW
 *    mới khi BYTE của sw.js đổi — không phải engine nào cũng kiểm tra lại
 *    importScripts (Chrome cũ, engine khác), nên nếu chỉ đổi sw-precache.js thì
 *    máy đã cài có thể mãi phục vụ App Shell cũ. Stamp băm toàn bộ manifest
 *    (4 bucket: danh sách file + nội dung mọi file precache) nên sw.js đổi byte
 *    khi bất kỳ file precache nào đổi/thêm/bớt.
 *
 * Ghi ra sw-precache.js (nạp bằng importScripts('/sw-precache.js') trong sw.js):
 *   self.APP_CACHE, self.PRECACHE_APP_SHELL, self.PRECACHE_STATIC_ASSETS,
 *   self.PRECACHE_ISHIHARA, self.PRECACHE_VENDOR, self.PRECACHE_VERSION
 * và cập nhật dòng `// SW_BUILD: <hash>` ở đầu sw.js.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'sw-precache.js');
const SW_FILE = path.join(ROOT, 'sw.js');
const VERSION_FILE = path.join(ROOT, 'version.json');
const DEFAULT_VERSION = '2.1.1';

/* Dòng stamp duy nhất trong sw.js — sửa tại chỗ, không append (giữ diff 1 dòng). */
const SW_BUILD_LINE = /^\/\/ SW_BUILD: [0-9a-f]+$/m;

/** App Shell tối thiểu — ghi cứng theo plan §1.1, phần còn lại do quét sinh. */
const APP_SHELL_CORE = [
  '/index.html',
  '/home.html',
  '/remote.html',
  '/offline.html',
  '/manifest.json',
];

/**
 * Gốc optotype SVG — quét ĐỆ QUY toàn bộ cây con (sloan, numbers, Auckland,
 * svg/…). Không ghi cứng từng thư mục: bộ optotype mới ở thư mục con bất kỳ
 * sẽ tự vào precache, tránh điểm mù khi thêm bộ mới.
 */
const OPTOTYPE_ROOT = 'generated/drthe_optotype';

const isSvg = (p) => p.endsWith('.svg');
const isCss = (p) => p.endsWith('.css');
const isJs = (p) => p.endsWith('.js');
const isImage = (p) => /\.(png|svg|ico|webp|jpg|jpeg)$/i.test(p);

/**
 * Quét đệ quy một thư mục (đường dẫn POSIX tương đối gốc repo).
 * Trả về danh sách URL dạng '/css/style.css' đã sắp xếp ổn định.
 */
function walk(relDir, accept) {
  const absDir = path.join(ROOT, relDir);
  const found = [];
  if (!fs.existsSync(absDir)) return found;

  const entries = fs.readdirSync(absDir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const rel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      found.push(...walk(rel, accept));
    } else if (entry.isFile() && accept(rel)) {
      found.push(`/${rel}`);
    }
  }
  return found;
}

/** Chuẩn hóa & sắp xếp danh sách URL, bỏ trùng. */
function uniqueSorted(urls) {
  return Array.from(new Set(urls)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Thu thập toàn bộ danh sách precache từ trạng thái repo hiện tại. */
function collectManifest() {
  // 1. App Shell: HTML gốc + mọi CSS/JS/modules/docs.
  const appShell = [
    ...APP_SHELL_CORE,
    ...walk('css', isCss),
    ...walk('js', (p) => isJs(p) && !p.startsWith('js/vendor/')),
    ...walk('modules', isJs),
    ...walk('docs', (p) => /\.(html|css|js)$/.test(p)),
  ];

  // 2. Asset bất biến: toàn bộ optotype SVG (đệ quy) + icons PWA.
  const staticAssets = [
    ...walk(OPTOTYPE_ROOT, isSvg),
    ...walk('icons', isImage),
  ];

  // 3. Bộ đĩa Ishihara (bucket riêng để không mất cache máy cũ).
  const ishihara = walk('generated/ishihara_color_test', isSvg);

  // 4. Vendor nội bộ (same-origin, không CDN).
  const vendor = walk('js/vendor', isJs);

  return {
    appShell: uniqueSorted(appShell),
    staticAssets: uniqueSorted(staticAssets),
    ishihara: uniqueSorted(ishihara),
    vendor: uniqueSorted(vendor),
  };
}

/** SHA-256 rút gọn 8 ký tự trên nội dung toàn bộ file App Shell. */
function computeAppHash(urls) {
  const hash = crypto.createHash('sha256');
  for (const url of uniqueSorted(urls)) {
    const rel = url.replace(/^\//, '');
    const abs = path.join(ROOT, rel);
    hash.update(rel);
    hash.update('\0');
    hash.update(fs.readFileSync(abs));
    hash.update('\n');
  }
  return hash.digest('hex').slice(0, 8);
}

function appCacheName(hash) {
  return `vision-emr-app-${hash}`;
}

/**
 * Stamp tất định cho sw.js: băm (a) nội dung manifest đã render (đủ 4 danh sách
 * bucket + APP_CACHE + version) và (b) nội dung byte của MỌI file precache.
 * Cùng trạng thái repo → cùng stamp; đổi/thêm/bớt bất kỳ file precache nào →
 * stamp đổi → sw.js đổi byte → trình duyệt cài SW mới (plan §1.3 vòng đời cập nhật).
 */
function computeBuildStamp(manifest, appCache, version) {
  const hash = crypto.createHash('sha256');
  hash.update(renderManifest(manifest, appCache, version));

  const buckets = [
    ['appShell', manifest.appShell],
    ['staticAssets', manifest.staticAssets],
    ['ishihara', manifest.ishihara],
    ['vendor', manifest.vendor],
  ];
  for (const [bucket, urls] of buckets) {
    hash.update(`\n#${bucket}\n`);
    for (const url of urls) {
      const rel = url.replace(/^\//, '');
      hash.update(rel);
      hash.update('\0');
      hash.update(fs.readFileSync(path.join(ROOT, rel)));
      hash.update('\n');
    }
  }
  return hash.digest('hex').slice(0, 12);
}

/** Đọc stamp hiện có trong sw.js (null nếu chưa có). */
function readSwBuildStamp() {
  if (!fs.existsSync(SW_FILE)) return null;
  const match = SW_BUILD_LINE.exec(fs.readFileSync(SW_FILE, 'utf8'));
  return match ? match[0].replace('// SW_BUILD: ', '') : null;
}

/**
 * Ghi stamp vào dòng đầu sw.js. Chỉ thay đúng dòng `// SW_BUILD: …` nếu có,
 * ngược lại chèn 1 dòng ở đầu file. Trả về true nếu sw.js thực sự đổi byte.
 */
function writeSwBuildStamp(stamp) {
  if (!fs.existsSync(SW_FILE)) {
    throw new Error('không tìm thấy sw.js — stamp SW_BUILD cần sw.js tồn tại');
  }
  const source = fs.readFileSync(SW_FILE, 'utf8');
  const line = `// SW_BUILD: ${stamp}`;
  const next = SW_BUILD_LINE.test(source)
    ? source.replace(SW_BUILD_LINE, line)
    : `${line}\n${source}`;
  if (next === source) return false;
  fs.writeFileSync(SW_FILE, next, 'utf8');
  return true;
}

function readVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
    return typeof raw.version === 'string' && raw.version ? raw.version : DEFAULT_VERSION;
  } catch (err) {
    return DEFAULT_VERSION;
  }
}

function formatList(name, urls) {
  const lines = urls.map((url) => `  '${url}'`);
  return `self.${name} = [\n${lines.join(',\n')}${lines.length ? ',\n' : ''}];\n`;
}

/** Sinh nội dung sw-precache.js (hoàn toàn tất định, không timestamp). */
function renderManifest(manifest, appCache, version) {
  return [
    '/* sw-precache.js — TỰ SINH, KHÔNG SỬA TAY.',
    ' * Nguồn: scripts/gen-sw-manifest.js — sinh lại bằng `npm run sw:gen`.',
    ' * Kiểm tra thiếu file: `npm run sw:check`.',
    ' */',
    '',
    `self.PRECACHE_VERSION = '${version}';`,
    `self.APP_CACHE = '${appCache}';`,
    '',
    formatList('PRECACHE_APP_SHELL', manifest.appShell),
    formatList('PRECACHE_STATIC_ASSETS', manifest.staticAssets),
    formatList('PRECACHE_ISHIHARA', manifest.ishihara),
    formatList('PRECACHE_VENDOR', manifest.vendor),
  ].join('\n');
}

function countLabel(list) {
  return `${list.length} file`;
}

function summaryLines(manifest, appCache) {
  return [
    `[sw] App Shell          : ${countLabel(manifest.appShell)}`,
    `[sw] Static (optotype…) : ${countLabel(manifest.staticAssets)}`,
    `[sw] Ishihara           : ${countLabel(manifest.ishihara)}`,
    `[sw] Vendor             : ${countLabel(manifest.vendor)}`,
    `[sw] APP_CACHE          : ${appCache}`,
  ];
}

/** Đọc manifest đã sinh (eval với `self` giả) để so sánh ở chế độ --check. */
function readExistingManifest() {
  const code = fs.readFileSync(OUT_FILE, 'utf8');
  const sandbox = {};
  // eslint-disable-next-line no-new-func
  new Function('self', code)(sandbox);
  return sandbox;
}

function listDiff(expected, actual) {
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  return {
    missing: expected.filter((url) => !actualSet.has(url)),
    stale: actual.filter((url) => !expectedSet.has(url)),
  };
}

function runCheck() {
  const manifest = collectManifest();
  const expectedCache = appCacheName(computeAppHash(manifest.appShell));

  if (!fs.existsSync(OUT_FILE)) {
    console.error('[sw:check] FAIL — chưa có sw-precache.js. Chạy `npm run sw:gen`.');
    process.exit(1);
  }

  let existing;
  try {
    existing = readExistingManifest();
  } catch (err) {
    console.error(`[sw:check] FAIL — không đọc được sw-precache.js: ${err.message}`);
    process.exit(1);
  }

  const groups = [
    ['PRECACHE_APP_SHELL', manifest.appShell, existing.PRECACHE_APP_SHELL],
    ['PRECACHE_STATIC_ASSETS', manifest.staticAssets, existing.PRECACHE_STATIC_ASSETS],
    ['PRECACHE_ISHIHARA', manifest.ishihara, existing.PRECACHE_ISHIHARA],
    ['PRECACHE_VENDOR', manifest.vendor, existing.PRECACHE_VENDOR],
  ];

  let failures = 0;

  for (const [name, expected, actualRaw] of groups) {
    const actual = Array.isArray(actualRaw) ? actualRaw : [];
    const { missing, stale } = listDiff(expected, actual);
    const ok = missing.length === 0 && stale.length === 0;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name.padEnd(22)} ${actual.length}/${expected.length}`);
    if (missing.length) {
      failures += missing.length;
      console.log('  Thiếu trong manifest (file mới bị quên):');
      missing.forEach((url) => console.log(`    - ${url}`));
    }
    if (stale.length) {
      failures += stale.length;
      console.log('  Thừa trong manifest (file không còn tồn tại):');
      stale.forEach((url) => console.log(`    - ${url}`));
    }
  }

  if (existing.APP_CACHE !== expectedCache) {
    failures += 1;
    console.log(`FAIL APP_CACHE           manifest=${existing.APP_CACHE || '(trống)'} mong đợi=${expectedCache}`);
  } else {
    console.log(`OK   APP_CACHE           ${expectedCache}`);
  }

  /* Stamp trong sw.js phải khớp nội dung precache hiện tại, nếu không thì máy đã
   * cài SW có thể không thấy byte-diff để cài bản mới. */
  const expectedStamp = computeBuildStamp(manifest, expectedCache, readVersion());
  const currentStamp = readSwBuildStamp();
  if (currentStamp !== expectedStamp) {
    failures += 1;
    console.log(`FAIL SW_BUILD            sw.js=${currentStamp || '(thiếu)'} mong đợi=${expectedStamp}`);
  } else {
    console.log(`OK   SW_BUILD            ${expectedStamp}`);
  }

  if (failures > 0) {
    console.error(`[sw:check] FAIL — ${failures} sai lệch. Chạy \`npm run sw:gen\` rồi kiểm tra lại.`);
    process.exit(1);
  }
  console.log('[sw:check] PASS — manifest precache đầy đủ, APP_CACHE khớp nội dung.');
}

function runGenerate() {
  const manifest = collectManifest();
  const hash = computeAppHash(manifest.appShell);
  const appCache = appCacheName(hash);
  const version = readVersion();
  const stamp = computeBuildStamp(manifest, appCache, version);

  fs.writeFileSync(OUT_FILE, renderManifest(manifest, appCache, version), 'utf8');
  const swChanged = writeSwBuildStamp(stamp);

  // version.json: giữ nguyên version, chỉ cập nhật mốc thời gian build.
  const updatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  fs.writeFileSync(
    VERSION_FILE,
    `${JSON.stringify({ version, updatedAt })}\n`,
    'utf8'
  );

  console.log(summaryLines(manifest, appCache).join('\n'));
  console.log(`[sw] SW_BUILD           : ${stamp}${swChanged ? ' (sw.js đã cập nhật)' : ' (sw.js không đổi)'}`);
  console.log(`[sw:gen] Đã ghi sw-precache.js + version.json (${version} @ ${updatedAt}).`);
}

const isCheckMode = process.argv.slice(2).includes('--check');
if (isCheckMode) runCheck();
else runGenerate();
