/* sw.js — Service Worker cho PWA Vision EMR
 * Chiến lược:
 *  - App Shell: Network First, Fallback to Cache (luôn ưu tiên bản mới).
 *  - Bộ đĩa Ishihara: Cache First, Fallback to Network (tên file bất biến,
 *    ~1 MB, cần mở tức thì và 100% offline trên Kiosk/Android Box).
 * Dữ liệu EMR bệnh nhân nằm ở localStorage nên SW chỉ quản lý tài nguyên tĩnh.
 */

// [BƯỚC 5] Tăng version mỗi đợt release có đổi file tĩnh — client cũ tự tải
// lại file mới ở lần online kế tiếp (qua Update Toast), cache cũ tự dọn ở activate.
const APP_CACHE = 'vision-emr-cache-v16';

// Cache riêng cho bộ ảnh Ishihara. Khi vá JS chỉ bump APP_CACHE, KHÔNG bắt
// Kiosk tải lại ~1 MB đĩa màu. Chỉ bump khi chính bộ ảnh thay đổi.
const ISHIHARA_ASSET_CACHE = 'vision-emr-ishihara-v1';
const ISHIHARA_ASSET_PREFIX = '/generated/ishihara_color_test/';

/* Bộ 24 bảng của preset quick14 + full24 (đợt 1). Giữ danh sách tường minh:
   SW cổ điển không import ES module, và pre-cache toàn bộ giúp AC-2 offline. */
const ISHIHARA_ASSETS = [
  '/generated/ishihara_color_test/plate_01_12.svg',
  '/generated/ishihara_color_test/plate_02_8.svg',
  '/generated/ishihara_color_test/plate_03_29.svg',
  '/generated/ishihara_color_test/plate_04_5.svg',
  '/generated/ishihara_color_test/plate_05_3.svg',
  '/generated/ishihara_color_test/plate_06_15.svg',
  '/generated/ishihara_color_test/plate_07_74.svg',
  '/generated/ishihara_color_test/plate_08_6.svg',
  '/generated/ishihara_color_test/plate_09_45.svg',
  '/generated/ishihara_color_test/plate_10_5.svg',
  '/generated/ishihara_color_test/plate_11_7.svg',
  '/generated/ishihara_color_test/plate_12_16.svg',
  '/generated/ishihara_color_test/plate_13_73.svg',
  '/generated/ishihara_color_test/plate_14_5.svg',
  '/generated/ishihara_color_test/plate_15_45.svg',
  '/generated/ishihara_color_test/plate_16_26.svg',
  '/generated/ishihara_color_test/plate_17_42.svg',
  '/generated/ishihara_color_test/plate_18_35.svg',
  '/generated/ishihara_color_test/plate_19_96.svg',
  '/generated/ishihara_color_test/plate_20_trace1.svg',
  '/generated/ishihara_color_test/plate_21_trace2.svg',
  '/generated/ishihara_color_test/plate_22_trace3.svg',
  '/generated/ishihara_color_test/plate_23_trace4.svg',
  '/generated/ishihara_color_test/plate_24_trace5.svg',
];

/* App Shell + tài nguyên tĩnh thiết yếu (đường dẫn tương đối với gốc trang) */
const urlsToCache = [
  '/',
  '/index.html',
  '/offline.html',
  '/remote.html',

  /* CSS */
  '/css/style.css',
  '/css/style_new.css',
  '/css/credit_card_calibration.css',
  '/css/exam_session.css',
  '/css/color_vision_d15.css',
  '/css/remote.css',

  /* JS lõi (App Shell) */
  '/js/main.js',
  '/js/controller.js',
  '/js/settings.js',
  '/js/calibration.js',
  '/js/credit_card_calibration.js',
  '/js/settings_store.js',
  '/js/firebase_config.js',
  '/js/exam_session_manager.js',
  '/js/dashboard_controller.js',

  /* Remote v2.1.x (ETDRS + M1) */
  '/js/remote_protocol.js',
  '/js/remote_host.js',
  '/js/remote_client.js',
  '/js/vendor/qrcode-generator.js',

  /* Modules auto_* (khám tự động) */
  '/modules/auto_BCVA_tumbling_e_for_amblyopia.js',
  '/modules/auto_distance_va.js',
  '/modules/auto_near_va.js',
  '/modules/auto_contrast_e.js',
  '/modules/auto_stereo_random_dot.js',

  /* Modules khám (Diagnostic) */
  '/modules/etdrs_chart.js',
  '/modules/snellen_chart.js',
  '/modules/va_chart_unified.js',
  '/modules/worth4dot.js',
  '/modules/astigmatism.js',
  '/modules/astigmatism_jcc.js',
  '/modules/retina_amsler.js',
  '/modules/retina_ishihara.js',
  '/modules/ishihara_plates.js',
  '/modules/color_hrr_engine.js',
  '/modules/color_pretest_helper.js',
  '/modules/retina_hrr.js',
  '/modules/color_vision_d15.js',
  '/modules/color_vision_d15_data.js',
  '/modules/color_vision_d15_scoring.js',
  '/modules/retina_pelli_robson.js',
  '/modules/near_npoint.js',
  '/modules/neuro_okn.js',
  '/modules/red_desat.js',
  '/modules/duochrome_test.js',
  '/modules/stereo_anaglyph.js',
  '/modules/schober_test.js',
  '/modules/dynamic_fixation.js',
  '/modules/hiding_heidi.js',
  '/modules/dynamic_vergence.js',
  '/modules/maddox_grid_module.js',
  '/modules/accommodation_test.js',

  /* Tài liệu y khoa (offline) */
  '/docs/etdrs_va.html',
  '/docs/ishihara_clinical_guide.html',
  '/docs/hrr_color_vision.html',
  '/docs/okn_clinical_guide.html',
  '/docs/css/docs.css',
  '/docs/js/sidebar.js',

  /* Modules phụ trợ (transitive dependencies) */
  '/modules/drthe_optotype_loader.js',
  '/modules/optotype_paths.js',
  '/modules/crosstalk.js',

  /* Modules Huấn luyện thị giác (Therapeutic) */
  '/modules/therapeutic_menu_controller.js',
  '/modules/binocular_game_engine.js',
  '/modules/anti_suppression_catch.js',
  '/modules/shape_alignment.js',
  '/modules/vergence_tracker_game.js',
  '/modules/saccadic_tracking_game.js',
  '/modules/rds_therapy_game.js',
  '/modules/divergence_therapy_game.js',
  '/modules/convergence_therapy_game.js',
  '/modules/cam_visual_stimulator_game.js',
  '/modules/anti_crowding_game.js',
  '/modules/red_cone_stimulator_game.js',
  '/modules/okn_stimulation_game.js',
  '/modules/gabor_perceptual_learning_game.js',
  '/modules/dichoptic_pursuit_game.js',

  /* Thư viện CDN (để UI hoạt động đầy đủ khi offline) */
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css',
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore-compat.js',
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-auth-compat.js',
  'https://cdn.jsdelivr.net/npm/chart.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js'
];

/* Sự kiện install — Pre-caching App Shell + bộ đĩa Ishihara */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const appCache = await caches.open(APP_CACHE);
    /* Cache từng file độc lập: một URL lỗi không làm hỏng toàn bộ cài đặt. */
    await Promise.allSettled(urlsToCache.map((url) => appCache.add(url)));

    const ishiharaCache = await caches.open(ISHIHARA_ASSET_CACHE);
    await Promise.allSettled(ISHIHARA_ASSETS.map((url) => ishiharaCache.add(url)));

    /* Cập nhật cần được người dùng cấp phép (xem sự kiện message SKIP_WAITING),
       KHÔNG tự động skipWaiting để tránh làm đứt gãy phiên khám đang diễn ra. */
  })());
});

/* Sự kiện activate — Dọn dẹp cache cũ không thuộc 2 cache hiện hành */
self.addEventListener('activate', (event) => {
  const keep = new Set([APP_CACHE, ISHIHARA_ASSET_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames.filter((name) => !keep.has(name)).map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

/* Cache First cho bộ đĩa Ishihara (tên file bất biến) */
async function ishiharaCacheFirst(request) {
  const url = new URL(request.url);
  // Bỏ query cache-bust để mỗi file chỉ có 1 bản trong cache.
  const key = new Request(`${url.origin}${url.pathname}`);
  const cache = await caches.open(ISHIHARA_ASSET_CACHE);
  const cached = await cache.match(key);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(key, response.clone());
    return response;
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Ishihara asset offline' });
  }
}

/* Network First cho App Shell (giữ hành vi cũ) */
function appNetworkFirst(request) {
  return fetch(request)
    .then((response) => response)
    .catch(() => caches.match(request).then((cached) => {
      /* Điều hướng tới URL chưa cache → hiển thị trang offline thân thiện */
      if (request.mode === 'navigate') {
        return cached || caches.match('/offline.html');
      }
      return cached;
    }));
}

/* Sự kiện fetch */
self.addEventListener('fetch', (event) => {
  /* Chỉ xử lý yêu cầu GET */
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith(ISHIHARA_ASSET_PREFIX)) {
    event.respondWith(ishiharaCacheFirst(event.request));
    return;
  }

  event.respondWith(appNetworkFirst(event.request));
});

/* Tín hiệu cấp phép cập nhật từ trang (người dùng bấm "Tải lại" trong Update Toast) */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
