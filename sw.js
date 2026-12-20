// SW_BUILD: 859294b28767
/* sw.js — Service Worker cho PWA Vision EMR (plan PWA offline §1.3)
 *
 * 4 cache bucket độc lập:
 *   - APP_CACHE           App Shell (HTML/CSS/JS/modules/docs) — sinh tự động
 *                         từ sw-precache.js, đổi hash mỗi lần release.
 *   - STATIC_ASSET_CACHE  Optotype SVG + icons PWA (bất biến).
 *   - ISHIHARA_ASSET_CACHE 24 đĩa Ishihara (giữ tên cũ để không mất cache).
 *   - VENDOR_CACHE        Thư viện nội bộ /js/vendor/ (bất biến).
 *
 * Chiến lược: App Shell Cache-First (không trộn 2 phiên bản), navigation trả
 * cache trong 0 ms, asset Cache-First, install nguyên tử (sau khi thử lại có
 * backoff, lỗi 1 file critical → hủy install, giữ nguyên SW + cache bản cũ
 * đang chạy ổn định trên kiosk).
 *
 * Dữ liệu EMR nằm ở localStorage/IndexedDB — SW tuyệt đối không cache API
 * Firestore (xem danh sách bypass bên dưới).
 */

importScripts('/sw-precache.js');

/* APP_CACHE lấy từ manifest tự sinh — KHÔNG ghi cứng hash ở đây. */
const APP_CACHE = self.APP_CACHE || 'vision-emr-app-bootstrap';
const STATIC_ASSET_CACHE = 'vision-emr-assets-v1';
const ISHIHARA_ASSET_CACHE = 'vision-emr-ishihara-v1';
const VENDOR_CACHE = 'vision-emr-vendor-v1';

/* Danh sách precache do scripts/gen-sw-manifest.js sinh (npm run sw:gen). */
const PRECACHE_APP_SHELL = self.PRECACHE_APP_SHELL || ['/index.html', '/remote.html', '/offline.html', '/manifest.json'];
const PRECACHE_STATIC_ASSETS = self.PRECACHE_STATIC_ASSETS || [];
const PRECACHE_ISHIHARA = self.PRECACHE_ISHIHARA || [];
const PRECACHE_VENDOR = self.PRECACHE_VENDOR || [];

const OFFLINE_URL = '/offline.html';
const NAV_TIMEOUT_MS = 4000;

/* Precache chịu mạng chập chờn (kiosk AOpen):
 *  - mỗi file có timeout riêng để một request treo không giữ install vô hạn;
 *  - thử lại có backoff trước khi kết luận file critical hỏng;
 *  - giới hạn request song song để không dội hàng trăm request lên đường
 *    truyền yếu (nguyên nhân hỏng lẻ tẻ trước đây);
 *  - ngân sách thời gian cho cả install: quá hạn → hủy, giữ nguyên bản cũ. */
const PRECACHE_MAX_ATTEMPTS = 3;          // 1 lần gốc + 2 lần thử lại
const PRECACHE_BACKOFF_MS = 400;          // 400ms → 800ms giữa các lần thử
const PRECACHE_FETCH_TIMEOUT_MS = 20000;  // 1 file không được treo quá 20s
const PRECACHE_CONCURRENCY = 10;          // số request song song tối đa
const PRECACHE_BUDGET_MS = 3 * 60 * 1000; // toàn bộ install tối đa 3 phút

/* Host API động: SW phải để trình duyệt/SDK tự xử lý (kể cả lỗi mạng),
 * tránh respondWith() trả undefined làm nhiễu cơ chế retry của Firestore. */
const BYPASS_HOSTS = [
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'www.googleapis.com',
  'google-analytics.com',
  'recaptcha.net',
];

/* /version.json + /sw.js (+ manifest SW) luôn Network-Only. */
const NETWORK_ONLY_PATHS = new Set(['/version.json', '/sw.js', '/sw-precache.js']);

function isBypassHost(hostname) {
  return BYPASS_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

/** Địa chỉ LAN nội bộ (Remote LAN WebSocket) — không đi qua SW. */
function isLanHost(hostname) {
  if (hostname.endsWith('.local')) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  const m = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(hostname);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/** Fetch bỏ qua HTTP cache của trình duyệt/CDN — luôn lấy bản mới trên server.
 *  Có timeout: mạng chập chờn không được giữ install treo vô hạn. */
async function fetchReload(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PRECACHE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(new Request(url, {
      cache: 'reload',
      credentials: 'same-origin',
      signal: controller.signal,
    }));
    if (!response || !response.ok) {
      const status = response ? `HTTP ${response.status}` : 'không có response';
      throw new Error(`Precache thất bại: ${url} (${status})`);
    }
    return response;
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(`Precache quá hạn ${PRECACHE_FETCH_TIMEOUT_MS}ms: ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function waitForRetry(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Thử lại có backoff trước khi coi file critical là hỏng thật. */
async function fetchReloadWithRetry(url) {
  let lastError = null;
  for (let attempt = 1; attempt <= PRECACHE_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await fetchReload(url);
    } catch (error) {
      lastError = error;
      if (attempt >= PRECACHE_MAX_ATTEMPTS) break;
      await waitForRetry(PRECACHE_BACKOFF_MS * (2 ** (attempt - 1)));
    }
  }
  const reason = lastError && lastError.message ? lastError.message : String(lastError);
  const error = new Error(
    `Precache thất bại sau ${PRECACHE_MAX_ATTEMPTS} lần thử: ${url} (${reason})`
  );
  error.cause = lastError;
  throw error;
}

/** File Critical: tải lại (có retry) và lưu; hết lượt thử → throw để hủy install. */
async function precacheRequired(cache, url) {
  const response = await fetchReloadWithRetry(url);
  await cache.put(url, response);
}

/** File thuộc bucket bất biến: chỉ tải khi chưa có trong cache. */
async function precacheIfMissing(cache, url) {
  const key = new Request(url);
  const hit = await cache.match(key, { ignoreSearch: true });
  if (hit) return;
  const response = await fetchReloadWithRetry(url);
  await cache.put(key, response);
}

/**
 * Chạy tác vụ precache với giới hạn song song + dừng sớm khi lỗi/ quá ngân sách.
 * Chờ TẤT CẢ runner kết thúc trước khi throw để không còn cache.put() nào
 * đang bay khi installAtomic() xóa cache dở dang (giữ tính nguyên tử).
 */
async function precacheAll(urls, worker, budget) {
  if (!urls || urls.length === 0) return;

  const stopAt = budget && budget.stopAt ? budget.stopAt : Infinity;
  let cursor = 0;
  let firstError = null;
  const runners = [];
  const runnerCount = Math.min(PRECACHE_CONCURRENCY, urls.length);

  for (let i = 0; i < runnerCount; i += 1) {
    runners.push((async () => {
      while (!firstError && cursor < urls.length) {
        if (Date.now() > stopAt) {
          firstError = new Error('Precache vượt ngân sách thời gian — hủy install, giữ bản cũ');
          return;
        }
        const url = urls[cursor];
        cursor += 1;
        try {
          await worker(url);
        } catch (error) {
          if (!firstError) firstError = error;
        }
      }
    })());
  }

  await Promise.all(runners);
  if (firstError) throw firstError;
}

async function installAtomic() {
  const budget = { stopAt: Date.now() + PRECACHE_BUDGET_MS };
  /* Ghi nhận cache này có sẵn từ release trước hay không — quyết định việc xóa
   * khi install hỏng (xem catch bên dưới). */
  const appCacheExisted = await caches.has(APP_CACHE);
  const appCache = await caches.open(APP_CACHE);
  try {
    /* Nhóm Critical 1 — App Shell (trừ /docs/ là tài liệu phụ). */
    const shellCritical = PRECACHE_APP_SHELL.filter((url) => !url.startsWith('/docs/'));
    await precacheAll(shellCritical, (url) => precacheRequired(appCache, url), budget);

    /* Nhóm Critical 2 — Vendor lõi (same-origin, không CDN). */
    const vendorCache = await caches.open(VENDOR_CACHE);
    await precacheAll(PRECACHE_VENDOR, (url) => precacheRequired(vendorCache, url), budget);

    /* Nhóm Critical 3 — Optotype SVG + icons (chỉ tải file còn thiếu). */
    const staticCache = await caches.open(STATIC_ASSET_CACHE);
    await precacheAll(PRECACHE_STATIC_ASSETS, (url) => precacheIfMissing(staticCache, url), budget);

    /* Bộ đĩa Ishihara — bucket riêng, cũng chỉ tải file còn thiếu. */
    const ishiharaCache = await caches.open(ISHIHARA_ASSET_CACHE);
    await precacheAll(PRECACHE_ISHIHARA, (url) => precacheIfMissing(ishiharaCache, url), budget);
  } catch (error) {
    /* Atomic: file critical lỗi sau khi đã thử lại → xóa cache dở dang rồi hủy
     * install. Kiosk giữ nguyên 100% SW + cache phiên bản cũ.
     * CHỈ xóa khi APP_CACHE do lần cài này tạo: nếu tên trùng cache đang được
     * SW cũ phục vụ (ví dụ chỉ sw.js đổi byte, nội dung shell y nguyên) thì
     * xóa đi sẽ làm kiosk mất luôn khả năng offline hiện tại. */
    if (!appCacheExisted) {
      await caches.delete(APP_CACHE);
    }
    throw error;
  }

  /* Nhóm Tùy chọn — Docs phụ: lỗi không hủy install. */
  const docsOptional = PRECACHE_APP_SHELL.filter((url) => url.startsWith('/docs/'));
  await Promise.allSettled(docsOptional.map((url) => precacheRequired(appCache, url)));
}

/* Cài đặt: pre-cache nguyên tử. Không skipWaiting tự động để không cắt
 * ngang phiên khám đang chạy (chờ tín hiệu SKIP_WAITING từ Update Toast). */
self.addEventListener('install', (event) => {
  event.waitUntil(installAtomic());
});

/* Kích hoạt: dọn sạch mọi cache vision-emr-* không còn thuộc 4 bucket. */
self.addEventListener('activate', (event) => {
  const keep = new Set([APP_CACHE, STATIC_ASSET_CACHE, ISHIHARA_ASSET_CACHE, VENDOR_CACHE]);
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith('vision-emr-') && !keep.has(name))
        .map((name) => caches.delete(name))
    );
    await self.clients.claim();
  })());
});

/** Fetch có timeout cho navigation chưa precache (kiosk mất WAN không treo). */
function fetchWithTimeout(request, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(request, { signal: controller.signal, cache: 'no-store' })
    .finally(() => clearTimeout(timer));
}

/** Navigation: tra APP_CACHE theo pathname (bỏ query, '/' → /index.html). */
async function handleNavigation(request) {
  const url = new URL(request.url);
  const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
  const appCache = await caches.open(APP_CACHE);

  const cached = await appCache.match(pathname, { ignoreSearch: true });
  if (cached) return cached;

  try {
    const response = await fetchWithTimeout(request, NAV_TIMEOUT_MS);
    if (response && response.ok) return response;
  } catch (err) {
    /* rơi xuống trang offline */
  }

  const offline = await appCache.match(OFFLINE_URL, { ignoreSearch: true });
  if (offline) return offline;

  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Ngoại tuyến</title>' +
    '<body style="font-family:system-ui;padding:40px">Không có kết nối mạng và trang chưa được lưu trên máy. ' +
    'Vui lòng kết nối mạng rồi thử lại.</body>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

/**
 * Cache-First trên đúng bucket của asset. Khóa cache bỏ query string
 * (cache-bust) và tra với ignoreSearch để không sinh bản trùng.
 */
async function cacheFirst(request, cacheName) {
  const url = new URL(request.url);
  const key = new Request(`${url.origin}${url.pathname}`);
  const cache = await caches.open(cacheName);

  const cached = (await cache.match(key, { ignoreSearch: true }))
    || (await cache.match(request, { ignoreSearch: true }));
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      /* File phụ chưa precache → lưu lại cho lần sau (lỗi cache đầy: bỏ qua). */
      try {
        await cache.put(key, response.clone());
      } catch (err) {
        /* bỏ qua */
      }
    }
    return response;
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Asset offline' });
  }
}

/* Sự kiện fetch — bypass rõ ràng theo plan §1.3. */
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isBypassHost(url.hostname)) return;

  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin) {
    /* LAN nội bộ (Remote LAN) và mọi host ngoài origin: để trình duyệt xử lý. */
    if (isLanHost(url.hostname)) return;
    return;
  }

  /* Network-Only: kiểm tra mạng/phiên bản phải luôn hỏi server. */
  if (NETWORK_ONLY_PATHS.has(url.pathname)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  const pathname = url.pathname;
  if (pathname.startsWith('/generated/ishihara_color_test/')) {
    event.respondWith(cacheFirst(request, ISHIHARA_ASSET_CACHE));
    return;
  }
  if (pathname.startsWith('/generated/drthe_optotype/') || pathname.startsWith('/icons/')) {
    event.respondWith(cacheFirst(request, STATIC_ASSET_CACHE));
    return;
  }
  if (pathname.startsWith('/js/vendor/')) {
    event.respondWith(cacheFirst(request, VENDOR_CACHE));
    return;
  }
  if (pathname.startsWith('/docs/img/')) {
    event.respondWith(cacheFirst(request, STATIC_ASSET_CACHE));
    return;
  }
  if (
    pathname.startsWith('/css/')
    || pathname.startsWith('/js/')
    || pathname.startsWith('/modules/')
    || pathname.startsWith('/docs/')
    || pathname === '/manifest.json'
    || pathname.endsWith('.html')
  ) {
    event.respondWith(cacheFirst(request, APP_CACHE));
    return;
  }
  /* Tài nguyên cùng origin khác: để trình duyệt tự xử lý. */
});

/* Tín hiệu cấp phép cập nhật từ trang (người dùng bấm "Tải lại" trong Update Toast) */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
