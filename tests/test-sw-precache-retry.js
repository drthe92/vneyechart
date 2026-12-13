#!/usr/bin/env node
/**
 * test-sw-precache-retry.js — Unit test cho cơ chế precache chịu mạng chập chờn
 * trong sw.js (kiosk AOpen: curl tới app 3,8s có timeout).
 *
 * Vì sao: install trước đây `Promise.all` hàng trăm request, không timeout,
 * không thử lại → một file critical lỗi tạm thời (mạng chập chờn) là hủy TOÀN
 * BỘ install. SW mới không bao giờ cài được → kiosk offline tiếp tục dùng App
 * Shell cũ (menu cũ, ETDRS thiếu CSS/optotype).
 *
 * Test nạp sw.js thật trong vm với Cache Storage/fetch giả lập:
 *   1. File critical lỗi 1 lần rồi thành công → install PASS, file có trong cache.
 *   2. File critical lỗi mọi lần → install FAIL sau số lần thử giới hạn,
 *      cache APP_CACHE mới bị xóa (không để lại bản cài dở).
 *   3. APP_CACHE đã tồn tại từ release trước → install FAIL vẫn GIỮ cache đó
 *      (không làm kiosk đang chạy mất khả năng offline).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SW_SOURCE = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const APP_CACHE = 'test-app-cache';

function makeCacheStorage(initialCacheNames) {
  const stores = new Map();
  (initialCacheNames || []).forEach((name) => stores.set(name, new Map()));

  return {
    _stores: stores,
    cacheHas(name) {
      return stores.has(name);
    },
    async has(name) {
      return stores.has(name);
    },
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async put(key, response) {
          store.set(typeof key === 'string' ? key : key.url, response);
        },
        async match(key) {
          const url = typeof key === 'string' ? key : key.url;
          return store.has(url) ? store.get(url) : undefined;
        },
      };
    },
    async delete(name) {
      return stores.delete(name);
    },
    async keys() {
      return Array.from(stores.keys());
    },
  };
}

/** Request tối giản: Node's Request từ chối URL tương đối, SW dùng URL tương đối. */
class FakeRequest {
  constructor(url, init) {
    this.url = url;
    this.init = init || {};
    this.method = (init && init.method) || 'GET';
  }
}

function makeResponse(url) {
  return {
    ok: true,
    status: 200,
    url,
    clone() { return this; },
  };
}

/**
 * @param {{ failUrls?: Record<string, number>, alwaysFail?: string[] }} options
 *   failUrls: URL → số lần lỗi đầu tiên trước khi thành công (Infinity = luôn lỗi)
 */
function loadServiceWorker(options = {}) {
  const failUrls = options.failUrls || {};
  const alwaysFail = new Set(options.alwaysFail || []);
  const fetchCalls = [];
  const fetchState = {};

  const caches = makeCacheStorage(options.existingCaches);

  const context = {
    console,
    URL,
    AbortController,
    Request: FakeRequest,
    Response: FakeResponseForGlobal(),
    setTimeout,
    clearTimeout,
    importScripts() {},
    caches,
    addEventListener() {},
    skipWaiting() {},
    clients: { claim: async () => {} },
    location: { origin: 'https://app.test' },
    APP_CACHE,
    PRECACHE_APP_SHELL: ['/index.html'],
    PRECACHE_STATIC_ASSETS: [],
    PRECACHE_ISHIHARA: [],
    PRECACHE_VENDOR: [],
    fetch: async (request) => {
      const url = typeof request === 'string' ? request : request.url;
      fetchCalls.push(url);
      const seen = (fetchState[url] || 0) + 1;
      fetchState[url] = seen;

      if (alwaysFail.has(url)) throw new Error(`mạng lỗi: ${url}`);
      const allowedFailures = Number(failUrls[url]) || 0;
      if (seen <= allowedFailures) throw new Error(`mạng chập chờn lần ${seen}: ${url}`);
      return makeResponse(url);
    },
  };
  context.self = context;

  const sandbox = vm.createContext(context);
  vm.runInContext(SW_SOURCE, sandbox, { filename: 'sw.js' });

  return { context, caches, fetchCalls, fetchState };
}

/** Response toàn cục chỉ để sw.js không lỗi khi tham chiếu (không dùng trong test). */
function FakeResponseForGlobal() {
  return class FakeResponse {
    constructor(body, init) {
      this.body = body;
      this.init = init || {};
      this.ok = true;
      this.status = (init && init.status) || 200;
    }
  };
}

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`PASS  ${name}`))
    .catch((error) => {
      console.error(`FAIL  ${name}`);
      throw error;
    });
}

(async () => {
  // 1. Lỗi tạm thời 1 lần → thử lại thành công, không hủy install.
  await test('file critical lỗi 1 lần rồi OK → install PASS nhờ retry (không hủy cả gói)', async () => {
    const sw = loadServiceWorker({ failUrls: { '/index.html': 1 } });
    await sw.context.installAtomic();
    assert.strictEqual(sw.fetchCalls.filter((u) => u === '/index.html').length, 2,
      'phải gọi lại /index.html đúng 1 lần sau lỗi đầu');
    assert.strictEqual(sw.caches.cacheHas(APP_CACHE), true, 'APP_CACHE phải tồn tại');
    const cache = await sw.caches.open(APP_CACHE);
    assert.ok(await cache.match('/index.html'), 'file critical phải nằm trong cache');
  });

  // 2. Lỗi mọi lần → hủy install sau giới hạn, xóa cache mới (nguyên tử).
  await test('file critical lỗi mọi lần → install FAIL sau 3 lần thử + xóa APP_CACHE mới', async () => {
    const sw = loadServiceWorker({ alwaysFail: ['/index.html'] });
    let failed = false;
    try {
      await sw.context.installAtomic();
    } catch (error) {
      failed = true;
      assert.ok(/3 lần thử/.test(error.message), `thông điệp lỗi phải nêu số lần thử: ${error.message}`);
    }
    assert.strictEqual(failed, true, 'install phải reject khi file critical hỏng thật');
    assert.strictEqual(sw.fetchState['/index.html'], 3, 'đúng 3 lần thử (1 gốc + 2 lại)');
    assert.strictEqual(sw.caches.cacheHas(APP_CACHE), false,
      'cache dở dang của release mới phải bị xóa');
  });

  // 3. APP_CACHE dùng chung với SW đang chạy → KHÔNG được xóa khi install hỏng.
  await test('APP_CACHE đã tồn tại (SW cũ đang dùng) → install FAIL nhưng giữ nguyên cache', async () => {
    const sw = loadServiceWorker({
      alwaysFail: ['/index.html'],
      existingCaches: [APP_CACHE],
    });
    await sw.context.installAtomic().then(
      () => { throw new Error('install phải reject'); },
      () => {}
    );
    assert.strictEqual(sw.caches.cacheHas(APP_CACHE), true,
      'không được xóa cache mà SW đang chạy phục vụ offline');
  });

  console.log('\nSW precache retry: ALL PASS (3 nhóm kiểm tra)');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
