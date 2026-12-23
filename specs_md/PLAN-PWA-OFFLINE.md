# KẾ HOẠCH TRIỂN KHAI PWA OFFLINE — EYE CHART CẦU VỒNG (`app.matcauvong.com`)

> **Phạm vi & Nguyên tắc bất biến:**
> - Giữ nguyên 100% logic đo/chấm điểm, schema EMR (`vision_emr_history_v1`, `emr_patient_sessions`, `Patients/{id}`, `Patients/{id}/Sessions/{docId}`), màu/kích thước optotype (kể cả `TAO_SIZE_FACTOR = 7.6 / 5`), màu anaglyph và nền sắc giác.
> - Giữ kiến trúc static vanilla JS / ES modules, không thêm framework, không thêm build step phức tạp, không phụ thuộc dịch vụ trả phí.
> - Đã kiểm tra mã nguồn hiện tại: [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js), [index.html](file:///home/thebom/vision-therapy-webapp/index.html), [firebase.json](file:///home/thebom/vision-therapy-webapp/firebase.json), [manifest.json](file:///home/thebom/vision-therapy-webapp/manifest.json), [offline.html](file:///home/thebom/vision-therapy-webapp/offline.html), [remote.html](file:///home/thebom/vision-therapy-webapp/remote.html), [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js), [js/firebase_config.js](file:///home/thebom/vision-therapy-webapp/js/firebase_config.js), [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js), [js/dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js), [js/settings_store.js](file:///home/thebom/vision-therapy-webapp/js/settings_store.js), [js/remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js), [js/remote_client.js](file:///home/thebom/vision-therapy-webapp/js/remote_client.js), [js/remote_protocol.js](file:///home/thebom/vision-therapy-webapp/js/remote_protocol.js), [modules/therapeutic_menu_controller.js](file:///home/thebom/vision-therapy-webapp/modules/therapeutic_menu_controller.js), [modules/drthe_optotype_loader.js](file:///home/thebom/vision-therapy-webapp/modules/drthe_optotype_loader.js), [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules).

---

## TÓM TẮT CÁC LỖ HỔNG HIỆN TẠI CẦN KHẮC PHỤC (PHÁT HIỆN TỪ CODE)

1. **`sw.js` thiếu tài nguyên sống còn khi offline:**
   - Thiếu `/css/ui_kit.css` và `/js/ui_helpers.js` (được import bởi `etdrs_chart.js` và 4 bài `auto_*` → mất mạng sẽ gãy module graph ngay khi khởi động).
   - Thiếu toàn bộ **30 file SVG optotype** trong `generated/drthe_optotype/` (`sloan` 10 file, `numbers` 10 file, `Auckland` 10 file) → ETDRS, Snellen, Auckland mất mạng sẽ báo lỗi tải chữ/hình `!`.
   - Thiếu `/manifest.json`, `/icons/icon-192.png`, `/icons/icon-512.png`, `/docs/index.html` và các trang docs còn lại.
   - `index.html:16` tải FontAwesome CSS từ CDN nhưng `sw.js` không cache file webfont `.woff2` → mất mạng icon workspace biến thành ô vuông `□`.
   - `index.html:23` tải `chart.js` không ghim phiên bản (redirect 302 dễ lệch cache). `index.html:20` tải `firebase-app-check-compat.js` (đã khóa trong `firebase_config.js`) nhưng chưa có trong `sw.js`.
2. **Lỗi trong `fetch` handler của `sw.js` (`sw.js:200-224`):**
   - Chặn nhầm cả `GET` request đi tới `firestore.googleapis.com` / `identitytoolkit.googleapis.com` / `securetoken.googleapis.com`; khi offline `caches.match()` trả `undefined` → gây `TypeError` trong `respondWith()`, làm nhiễu cơ chế retry của Firestore SDK.
   - Chiến lược `appNetworkFirst` hiện tại **không có timeout** (khi kiosk cắm dây LAN mà mất WAN internet, `fetch()` treo 15–60 giây trước khi fallback cache) và **không tự cập nhật cache** khi fetch thành công; nguy cơ trộn lẫn file bản cũ và bản mới nếu mạng chập chờn giữa chừng.
3. **Đăng ký SW bị lặp 2 lần:** cả [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L442-L450) lẫn [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L2976-L3003) đều gọi `navigator.serviceWorker.register('/sw.js')`.
4. **`firebase.json` chưa có cấu hình `"hosting"` và `Cache-Control` headers:** Hosting mặc định cache `sw.js` theo TTL CDN/browser → kiosk có nguy cơ chậm nhận bản mới hoặc kẹt bản cũ.
5. **Luồng lưu EMR offline & đồng bộ Firestore có 4 tử huyệt:**
   - `js/firebase_config.js:51` gọi `enablePersistence()` không có `{ synchronizeTabs: true }`.
   - `js/exam_session_manager.js:156` (`handleSessionStart` → `patientRef.get()`) và `:305` (`createNewPatientRecord` → `await patientRef.set()`) bị **treo vô hạn** khi `enablePersistence()` đang bật mà mất WAN.
   - `js/exam_session_manager.js:4633` (`sessionsRef.add(payload)`) dùng **auto-ID ngẫu nhiên** + `serverTimestamp()` + biến RAM `window.__pendingFirestoreWrites`:
     - Tắt/mở lại kiosk lúc mất mạng → biến RAM mất về 0, KTV không biết còn bao nhiêu bản ghi chưa đồng bộ.
     - Dùng `serverTimestamp()` → đo lúc 09:00 offline, 17:00 có mạng mới đồng bộ thì giờ đo bị ghi thành 17:00.
     - Nếu anonymous auth chưa kịp đăng nhập trước khi mất mạng → Firestore persistence queue đẩy lên bị `permission-denied` và **rớt vĩnh viễn**.
     - Auto-ID không chống ghi trùng nếu tầng ứng dụng retry.
6. **Phát hiện offline dựa thuần `navigator.onLine`:** trên kiosk cắm dây LAN vào router phòng khám (LAN còn, WAN đứt), `navigator.onLine` vẫn là `true` → app tưởng còn mạng, không hiện cảnh báo và bị treo các lời gọi Firestore/Remote.

---

## MỤC 1. SERVICE WORKER — CACHE TOÀN BỘ ASSET TĨNH & CHIẾN LƯỢC CẬP NHẬT

### 1.1. Danh sách chính xác các asset cần cache và phân tầng Cache Bucket

Tách làm **3 cache bucket độc lập** để khi vá JS/CSS không ép kiosk tải lại ~2 MB ảnh SVG và thư viện vendor:

1. **`APP_CACHE = 'vision-emr-app-v17'`** (App Shell + toàn bộ JS/CSS/HTML — cập nhật nguyên khối mỗi lần release):
   - **HTML & Manifest:**
     - `/`, `/index.html`, `/offline.html`, `/remote.html`, `/manifest.json`, `/version.json`
   - **CSS (6 file, bổ sung `ui_kit.css`):**
     - `/css/style.css`, `/css/style_new.css`, `/css/credit_card_calibration.css`, `/css/exam_session.css`, `/css/color_vision_d15.css`, `/css/remote.css`, `/css/ui_kit.css`
   - **JS lõi (bổ sung `ui_helpers.js` + 2 module mới):**
     - `/js/main.js`, `/js/controller.js`, `/js/settings.js`, `/js/calibration.js`, `/js/credit_card_calibration.js`, `/js/settings_store.js`, `/js/firebase_config.js`, `/js/exam_session_manager.js`, `/js/dashboard_controller.js`, `/js/ui_helpers.js`, `/js/remote_protocol.js`, `/js/remote_host.js`, `/js/remote_client.js`, `/js/vendor/qrcode-generator.js`
     - **Mới:** `/js/network_monitor.js`, `/js/offline_sync_queue.js`
   - **Modules khám + phụ trợ (35 file, giữ đầy đủ danh sách hiện tại):**
     - 5 bài `auto_*`: `auto_BCVA_tumbling_e_for_amblyopia.js`, `auto_distance_va.js`, `auto_near_va.js`, `auto_contrast_e.js`, `auto_stereo_random_dot.js`
     - 27 file Diagnostic + engine/data/scoring: `etdrs_chart.js`, `snellen_chart.js`, `va_chart_unified.js`, `worth4dot.js`, `astigmatism.js`, `astigmatism_jcc.js`, `retina_amsler.js`, `retina_ishihara.js`, `ishihara_plates.js`, `color_hrr_engine.js`, `color_pretest_helper.js`, `retina_hrr.js`, `color_vision_d15.js`, `color_vision_d15_data.js`, `color_vision_d15_scoring.js`, `retina_pelli_robson.js`, `near_npoint.js`, `neuro_okn.js`, `red_desat.js`, `duochrome_test.js`, `stereo_anaglyph.js`, `schober_test.js`, `dynamic_fixation.js`, `hiding_heidi.js`, `dynamic_vergence.js`, `maddox_grid_module.js`, `accommodation_test.js`
     - 3 file phụ trợ: `drthe_optotype_loader.js`, `optotype_paths.js`, `crosstalk.js`
   - **Modules Huấn luyện thị giác (15 file):**
     - `therapeutic_menu_controller.js`, `binocular_game_engine.js` và đủ 13 game (`anti_suppression_catch.js`, `shape_alignment.js`, `vergence_tracker_game.js`, `saccadic_tracking_game.js`, `rds_therapy_game.js`, `divergence_therapy_game.js`, `convergence_therapy_game.js`, `cam_visual_stimulator_game.js`, `anti_crowding_game.js`, `red_cone_stimulator_game.js`, `okn_stimulation_game.js`, `gabor_perceptual_learning_game.js`, `dichoptic_pursuit_game.js`).
   - **Tài liệu y khoa offline (`/docs/`):**
     - Bổ sung `/docs/index.html`, `/docs/overview.html`, `/docs/calibration.html`, `/docs/shortcuts.html`, `/docs/amblyopia_protocol.html`, `/docs/post_op_strabismus_protocol.html`, `/docs/m01_catch.html`..`/docs/m13_convergence.html` (cache lazy runtime hoặc precache nếu tổng < 300 KB; tối thiểu precache `/docs/index.html`, `etdrs_va.html`, `ishihara_clinical_guide.html`, `hrr_color_vision.html`, `okn_clinical_guide.html`, `docs/css/docs.css`, `docs/js/sidebar.js`).

2. **`STATIC_ASSET_CACHE = 'vision-emr-assets-v1'`** (Asset bất biến — chỉ bump khi thay hình/optotype/icons):
   - **24 đĩa Ishihara:** `/generated/ishihara_color_test/plate_01_12.svg` .. `plate_24_trace5.svg` (gộp hoặc giữ riêng `ISHIHARA_ASSET_CACHE = 'vision-emr-ishihara-v1'` để không làm mất cache đang có trên máy cũ).
   - **30 optotype SVG (`generated/drthe_optotype/`):**
     - `sloan`: `C, D, H, K, N, O, R, S, V, Z` (10 file)
     - `numbers`: `0, 1, 2, 3, 4, 5, 6, 7, 8, 9` (10 file)
     - `Auckland`: `butterfly, car, duck, flower, heart, house, moon, rabbit, rocket, tree` (10 file)
   - **Icons PWA:** `/icons/icon-192.png`, `/icons/icon-512.png`.

3. **`VENDOR_CACHE = 'vision-emr-vendor-v1'`** (Thư viện bên thứ 3 — ưu tiên vendor nội bộ hoặc ghim phiên bản cố định):
   - **Khuyến nghị mạnh (triển khai luôn trong plan này — không mất phí, giảm phụ thuộc CDN về 0):**
     - Thay 2 icon FontAwesome duy nhất trong app (`fa-gamepad` ở [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L74) & `#L352`, `fa-clinic-medical` ở [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L2148)) bằng **inline SVG** (đồng bộ với toàn bộ icon còn lại của header/menu) → **gỡ bỏ hoàn toàn CDN FontAwesome + webfont `.woff2`** (tiết kiệm ~160 KB, không bao giờ lỗi ô vuông `□` khi offline, không ảnh hưởng font chữ nào khác vì app dùng `system-ui`/`Segoe UI`/`Times New Roman`).
     - Gỡ `<script src="...firebase-app-check-compat.js">` ở [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L20) (vì App Check đã bị comment khóa trong `js/firebase_config.js:29-37`, để lại chỉ gây treo/lỗi khi offline) — hoặc giữ nhưng phải thêm vào `VENDOR_CACHE`.
     - **Vendor tĩnh** các file JS vào `/js/vendor/` (miễn phí, MIT/Apache-2.0) **HOẶC** ghim URL CDN tuyệt đối (không 302 redirect) vào `VENDOR_CACHE`:
       - `https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js`
       - `https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore-compat.js`
       - `https://www.gstatic.com/firebasejs/9.23.0/firebase-auth-compat.js`
       - Ghim `chart.js` về URL cố định (vd `https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js` hoặc tải về `/js/vendor/chart.umd.min.js`)
       - `https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js` (hoặc `/js/vendor/html2pdf.bundle.min.js`).
     - *Lý do ưu tiên vendor vào `/js/vendor/`*: 100% same-origin, không lo CORS/opaque response khi `cache.add()`, không bị ISP chặn CDN, tải tức thì. (Nếu tạm giữ CDN, bắt buộc ghim version `chart.js`, fetch với `mode: 'cors'` vào `VENDOR_CACHE` và đặt thuộc tính `defer` hoặc precache trước).

### 1.2. Cách liệt kê precache: Danh sách tự sinh qua script thuần Node (không build step cho runtime)

- **Cách làm:** Tạo 1 file thuần tĩnh [js/sw_manifest.js](file:///home/thebom/vision-therapy-webapp/js/sw_manifest.js) (hoặc `/sw-precache.js`) khai báo `self.__SW_PRECACHE = { version, appShell: [...], optotypes: [...], ishihara: [...], vendor: [...] }`, được `sw.js` nạp bằng `importScripts('/sw-precache.js')`.
- Tạo 1 script dev/CI không phụ thuộc ngoài [scripts/gen-sw-manifest.js](file:///home/thebom/vision-therapy-webapp/scripts/gen-sw-manifest.js) (dùng thuần `fs`/`path` của Node 18+):
  - Tự quét `css/`, `js/`, `modules/`, `generated/drthe_optotype/`, `generated/ishihara_color_test/`, `icons/`, `docs/`, cùng danh sách HTML gốc.
  - Tính **SHA-256 rút gọn (8 ký tự)** trên nội dung toàn bộ file App Shell → tự sinh `APP_CACHE = 'vision-emr-app-<hash>'` và cập nhật đồng thời [version.json](file:///home/thebom/vision-therapy-webapp/version.json).
  - Thêm vào `package.json`: `"sw:gen": "node scripts/gen-sw-manifest.js"` và `"sw:check": "node scripts/gen-sw-manifest.js --check"` (chạy kiểm tra xem có file mới nào bị quên chưa vào manifest không — có thể gắn vào `audit:ui` hoặc pre-deploy).
- **Ưu điểm:** App vẫn 100% static (deploy thẳng thư mục gốc lên Firebase Hosting, không webpack/vite), nhưng **không bao giờ lặp lại lỗi quên thêm `ui_helpers.js` / `ui_kit.css` / `drthe_optotype/*.svg`** vào `sw.js`.

### 1.3. Chiến lược Fetch, Cập nhật (Update / Invalidate) & Fallback khi tải dở

1. **Chiến lược Fetch trong [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js) (`fetch` listener):**
   - **Bỏ qua (return sớm, để trình duyệt tự xử lý):**
     - Mọi request không phải `GET`.
     - Mọi URL có scheme không phải `http:` / `https:` (`ws:`, `wss:`, `chrome-extension:`).
     - Mọi host API động: `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`, `www.googleapis.com`, `google-analytics.com`, `recaptcha.net`.
     - Mọi địa chỉ LAN nội bộ khi dùng Remote LAN (nếu khác `self.location.origin`, vd `192.168.*`, `10.*`, `172.16-31.*`, `*.local`).
     - `/version.json` và `/sw.js`: luôn **Network-Only** (`fetch(req, { cache: 'no-store' })`) để kiểm tra mạng/phiên bản chính xác.
   - **App Shell (same-origin HTML/CSS/JS/modules) — Atomic Cache-First:**
     - Với `request.mode === 'navigate'` (vd `/`, `/?action=practice&module=M1`, `/index.html`, `/remote.html`):
       - Tra `APP_CACHE` theo `pathname` (bỏ query string bằng `ignoreSearch: true`; `/` ánh xạ về `/index.html`).
       - Trả về ngay từ `APP_CACHE` (**0 ms**, khởi động tức thì kể cả khi mất WAN nhưng LAN còn).
       - Nếu không có trong cache (chưa precache) → `fetch()` với timeout 4 giây → nếu lỗi trả `/offline.html`.
     - Với CSS/JS/modules thuộc `APP_CACHE`: **Cache-First** từ `APP_CACHE` (đảm bảo 100% các module trong cùng 1 phiên thuộc đúng 1 phiên bản nhất quán, tuyệt đối không trộn JS bản cũ + bản mới). Fallback mạng + lưu cache nếu là file phụ chưa precache.
   - **Optotype SVG, Ishihara SVG, Icons, Vendor — Cache-First** trên `STATIC_ASSET_CACHE` / `ISHIHARA_ASSET_CACHE` / `VENDOR_CACHE` (bỏ query string cache-bust khi tra cache).

2. **Chiến lược cài đặt nguyên tử (Fallback khi bản mới tải dở):**
   - Trong sự kiện `install` của [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js):
     - Tách 2 nhóm: **Bắt buộc (Critical App Shell + 30 Optotype SVGs + Vendor lõi)** và **Tùy chọn (Docs phụ)**.
     - Fetch từng file Critical với `{ cache: 'reload' }` (bỏ qua HTTP cache của trình duyệt/CDN để chắc chắn lấy đúng bản mới nhất trên server).
     - **Quy tắc nguyên tử (Atomic Install):** Nếu **BẤT KỲ** file Critical nào lỗi/mất mạng giữa chừng → **`throw Error`** để hủy quá trình `install` của SW mới (`APP_CACHE` mới sẽ không kích hoạt, thậm chí xóa cache dở dang `caches.delete(APP_CACHE)` trong `catch`) → **kiosk giữ nguyên 100% SW và cache phiên bản cũ đang chạy ổn định**, không bao giờ rơi vào trạng thái tải dở/vỡ app.
     - Với `ISHIHARA_ASSET_CACHE` và `STATIC_ASSET_CACHE`: chỉ tải các file chưa tồn tại trong cache (`cache.match(url)`), tránh tải thừa lại 1–2 MB mỗi đợt release.

3. **Chiến lược Cập nhật / Invalidate (để kiosk không bao giờ kẹt bản cũ):**
   - **Cơ chế kích hoạt kiểm tra bản mới** trong [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js) (`initPWA()`):
     - Gỡ bỏ hoàn toàn đoạn đăng ký SW trùng ở [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L442-L450).
     - Gọi `reg.update()` tại 4 thời điểm: (a) lúc boot sau `load` (nếu online), (b) ngay khi sự kiện mạng chuyển `offline → online` (từ `network_monitor.js`), (c) định kỳ mỗi **30 phút** khi tab đang mở (kiosk chạy cả ngày không tắt), (d) khi vừa kết thúc phiên khám (`exam:session-ended`).
     - Kiểm tra ngay `if (reg.waiting)` lúc khởi động (trường hợp bản mới đã tải sẵn từ trước nhưng chưa reload).
   - **Chính sách `skipWaiting` + `clients.claim` an toàn trên Kiosk:**
     - **Đang có phiên khám (`window.__currentExam !== null`) hoặc đang chạy game (`window.currentTherapy != null`)**: KHÔNG tự reload; hiện Update Toast `"Có phiên bản mới — Bấm để tải lại"` như hiện tại (`js/main.js:2989`), đồng thời đặt cờ `pendingAutoReloadWhenIdle = true`.
     - **Kiosk đang rảnh (không có phiên khám, không mở modal, không có game chạy, không có ghi outbox dở trong RAM):**
       - Nếu đã chờ quá 60 giây ở trạng thái rảnh (hoặc ngay khi bác sĩ đóng phiên khám `exam:session-ended` và không còn modal nào mở) → tự gửi `{ type: 'SKIP_WAITING' }` → `controllerchange` tự `window.location.reload()`.
       - Kèm cơ chế **chống vòng lặp reload** (lưu `sessionStorage.setItem('vt_sw_last_reload', Date.now())`, không tự reload quá 1 lần trong 5 phút).
   - **Dọn cache cũ trong `activate` (`sw.js:170-179`):** giữ đúng danh sách `keep = new Set([APP_CACHE, STATIC_ASSET_CACHE, ISHIHARA_ASSET_CACHE, VENDOR_CACHE])`, xóa sạch mọi `vision-emr-*` cũ → không bao giờ phình ổ đĩa kiosk.

### 1.4. Xử lý Firebase Hosting Cache Headers ([firebase.json](file:///home/thebom/vision-therapy-webapp/firebase.json))

Bổ sung mục `"hosting"` vào [firebase.json](file:///home/thebom/vision-therapy-webapp/firebase.json) (giữ nguyên `"firestore"` hiện tại):
- `"public": "."`, `"ignore": ["firebase.json", "**/.*", "**/node_modules/**", "tests/**", "scripts/**"]`
- **Headers chuẩn PWA:**
  - `/sw.js`, `/sw-precache.js`, `/version.json`: `Cache-Control: no-cache, no-store, must-revalidate` (bắt buộc để trình duyệt và Firebase CDN luôn kiểm tra byte-diff của SW mới ngay lập tức).
  - `/index.html`, `/remote.html`, `/offline.html`, `/manifest.json`: `Cache-Control: no-cache, must-revalidate`.
  - `/js/**`, `/modules/**`, `/css/**`: `Cache-Control: public, max-age=300, must-revalidate` (ngắn hạn, kết hợp SW `{ cache: 'reload' }` khi install bản mới).
  - `/generated/**`, `/icons/**`, `/js/vendor/**`: `Cache-Control: public, max-age=2592000` (30 ngày, asset ít đổi).

### 1.5. Trường hợp nào vẫn BẮT BUỘC cần mạng?

- **Firestore Realtime/Cloud (`firestore.googleapis.com`):** đồng bộ bản ghi EMR mới lên máy chủ, tra cứu hồ sơ bệnh nhân cũ từ máy khác, đồng bộ level M1–M13 từ máy khác, và Remote điện thoại qua `RemoteRooms/`.
- **Firebase Anonymous Auth (`identitytoolkit.googleapis.com`, `securetoken.googleapis.com`):** cần mạng ít nhất 1 lần để cấp `uid` lần đầu và làm mới ID token khi có mạng trở lại.
- **Google Fonts:** kiểm tra toàn bộ CSS/HTML cho thấy app **KHÔNG dùng Google Fonts** (`css/style.css:25,91` dùng font hệ thống `Segoe UI`, `Roboto`, `Helvetica Neue`, `Arial`, `sans-serif`, `near_npoint.js` dùng `Times New Roman`) → không có rủi ro mất font khi offline.
- **CDN ngoài:** sau khi gỡ FontAwesome (thay 2 inline SVG) và vendor (hoặc precache cố định) `firebase-*-compat.js`, `chart.js`, `html2pdf.bundle.min.js`, **không còn tài nguyên giao diện nào cần mạng để render**.

---

## MỤC 2. LƯU KẾT QUẢ ĐO OFFLINE + ĐỒNG BỘ LÊN FIRESTORE

### 2.1. Phân tích & lựa chọn kiến trúc trên đúng Firebase Compat SDK `9.23.0`

Hiện tại app đã có 2 lớp lưu trữ:
- **Local:** `localStorage` (`vision_therapy_active_session`, `emr_patient_sessions`, `vision_emr_history_v1` tối đa 200 bản ghi, `vision_pending_patient_sync`).
- **Cloud:** Firestore compat 9.23.0 với `window.db.enablePersistence()` ở [js/firebase_config.js](file:///home/thebom/vision-therapy-webapp/js/firebase_config.js#L51) và ghi trực tiếp bằng `sessionsRef.add(payload)` trong [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L4633).

So sánh 3 phương án trên đúng SDK compat 9.23.0 + [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules):

| Tiêu chí | Chỉ dùng Firestore `enablePersistence()` | Chỉ dùng IndexedDB riêng | **Kiến trúc KẾT HỢP (Khuyến nghị)** |
|---|---|---|---|
| **Đọc lại dữ liệu cloud khi offline** (hồ sơ bệnh nhân đã từng khám, Dashboard, level M1–M13) | Tốt (tự cache đọc trong IndexedDB của SDK) | Phải tự nhân bản cache đọc phức tạp | **Giữ `enablePersistence({ synchronizeTabs: true })` làm lớp Read Cache** |
| **Biết chính xác còn N bản ghi chờ sync sau khi khởi động lại kiosk** | **KÉM** — Compat 9.23.0 không có API đếm số mutation đang chờ trong queue nội bộ | Tốt — đếm trực tiếp trong object store | **Dùng IndexedDB Outbox riêng (`vt_sync_outbox_v1`) cho mọi lệnh GHI** |
| **An toàn khi kiosk boot offline chưa có Anonymous Auth** | **NGUY HIỂM** — Khi có mạng lại, nếu mutation chạy trước auth hoặc token lỗi → `permission-denied` → SDK **hủy luôn** bản ghi | Kiểm soát được: `await ensureAuth()` trước khi gửi | **An toàn tuyệt đối**: Outbox chỉ xả sau khi xác nhận `auth.currentUser != null` |
| **Không treo `await ref.set()` / `patientRef.get()` lúc mất WAN** | **TREO** — `await set()` không resolve khi offline; `get()` chờ timeout dài | Không bao giờ treo — ghi IndexedDB local < 5ms | **Tức thì** — UI ghi outbox xong là hoàn tất, flush chạy nền |
| **Chống trùng lặp & giữ đúng giờ đo gốc** | `add()` tạo auto-ID, dễ trùng; `serverTimestamp()` sai giờ đo | Dùng `doc(deterministicId).set()` + `Timestamp.fromMillis(clientTs)` | **Idempotent 100%, giữ đúng giờ đo lâm sàng** |
| **Multi-tab (mở thêm tab Docs / tab thứ 2)** | `enablePersistence()` không tham số báo lỗi `failed-precondition` ở tab 2 | IndexedDB gốc hỗ trợ multi-tab | Bật `{ synchronizeTabs: true }` + dùng `navigator.locks` (fallback lock localStorage) khi flush Outbox |

**QUYẾT ĐỊNH KIẾN TRÚC:** Dùng **mô hình kết hợp**:
1. **Giữ & nâng cấp `enablePersistence({ synchronizeTabs: true })`** trong [js/firebase_config.js](file:///home/thebom/vision-therapy-webapp/js/firebase_config.js) (chỉ phục vụ read cache offline cho `Patients` và `Sessions`).
2. **Xây dựng module `js/offline_sync_queue.js` (IndexedDB `vt_sync_db_v1`, store `outbox`)** làm **nguồn sự thật duy nhất cho hàng đợi ghi lên Firestore**, thay thế `vision_pending_patient_sync` (localStorage) và thay lời gọi trực tiếp `sessionsRef.add(payload)` trong `addTherapyRecord()`.
3. **Giữ nguyên 100% luồng ghi local hiện tại** (`vision_therapy_active_session`, `emr_patient_sessions`, `vision_emr_history_v1` 200 bản ghi) để không đổi schema EMR và giữ tương thích toàn bộ Dashboard/Report/CSV/PDF/Unit test.

### 2.2. Thiết kế chi tiết IndexedDB Outbox (`js/offline_sync_queue.js`)

**Cấu trúc 1 item trong store `outbox` (`keyPath: 'opId'`):**
```js
{
  opId: 'session:0901234567_nguyenvana_2015:vision-far-vision-etdrs-1765432100000-a3f1',
  kind: 'patient_upsert' | 'session_create',
  priority: 1 | 2,              // 1 = patient_upsert luôn đẩy TRƯỚC 2 = session_create
  patientId: '...',
  docId: '...',                 // deterministic docId cho Sessions (sanitize <= 120 ký tự)
  payload: { ... },             // đúng 100% schema Firestore hiện tại
  clientTimestampMs: 1765432100000,
  createdAt: 1765432100000,
  status: 'pending' | 'syncing' | 'failed_perm',
  attempts: 0,
  nextRetryAt: 0,
  lastErrorCode: null
}
```

**Thứ tự, Retry, Kiểm soát ghi & Trạng thái hiển thị:**
1. **Khi lưu kết quả đo / mở phiên khám:**
   - **Mở phiên (`handleSessionStart` ở `js/exam_session_manager.js:120`):**
     - Nếu `NetworkMonitor.isOnline() === false` → KHÔNG chờ `patientRef.get()` mạng; đọc thử cache Firestore (`patientRef.get({ source: 'cache' })` với timeout 1.5s) để kiểm tra nếu máy đã từng cache hồ sơ bệnh nhân đó. Nếu có → mở phiên bình thường; nếu không → mở phiên **chế độ offline** (hoặc xác nhận nhanh 1 bước) và đưa `patient_upsert` vào `OfflineSyncQueue.enqueue(...)`.
     - Nếu `NetworkMonitor.isOnline() === true` nhưng `patientRef.get()` quá **4 giây** (mạng chập chờn/WAN vừa rớt) → `Promise.race` timeout, chuyển thẳng sang nhánh khám offline (không để KTV chờ treo màn hình).
     - Trong `createNewPatientRecord()` (`js/exam_session_manager.js:270`): nếu offline hoặc `set()` timeout 4 giây → ghi vào `OfflineSyncQueue` (`kind: 'patient_upsert'`) và mở phiên khám ngay, không chặn bác sĩ.
   - **Ghi kết quả (`addTherapyRecord` ở `js/exam_session_manager.js:4481`):**
     - Vẫn ghi cứng vào RAM + `emr_patient_sessions` như hiện tại.
     - Thay `sessionsRef.add(payload)` (`line 4633`) bằng `OfflineSyncQueue.enqueueSession(currentPatientId, safeRecord)`:
       - Sinh `docId` xác định từ `safeRecord.id` (nếu thiếu thì `'rec-' + safeRecord.timestamp + '-' + random4`, sanitize `/[^A-Za-z0-9_-]/g`).
       - Giữ nguyên cấu trúc `payload` hiện tại (`id`, `gameName`, `test_id`, `durationSeconds`, `metrics`, `opticalSettings`, `device_userAgent`), riêng:
         - `timestamp`: dùng `firebase.firestore.Timestamp.fromMillis(clientTs)` (khớp `request.resource.data.timestamp is timestamp` trong [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules#L62) — **giữ đúng giờ đo lâm sàng thực tế**, không bị dời sang giờ đồng bộ!).
         - `updatedAt`: `firebase.firestore.FieldValue.serverTimestamp()` (giữ dấu vết thời điểm lên server).
       - Sau khi enqueue xong vào IndexedDB, nếu `NetworkMonitor.isOnline()` thì gọi `OfflineSyncQueue.flush()` ngay (không chặn UI).
   - **Chú ý phạm vi đồng bộ hiện tại:** Các bài test lưu qua `addTherapyRecord` (Combo, 13 game M1–M13, 8 bài thị lực/tương phản/stereo trong `VISION_TYPE_TO_TEST_ID`, và `Farnsworth D-15` trong `COLOR_VISION_TYPE_TO_TEST_ID`) sẽ đi qua Outbox lên `Patients/{pid}/Sessions/{docId}`. Các bài khám còn lại trong `exam.results` (Ishihara, HRR, Amsler, Snellen, Maddox...) hiện chỉ lưu local ở `vision_emr_history_v1` + `emr_patient_sessions` — **giữ nguyên hành vi và schema EMR hiện tại** (xem mục *Ngoài phạm vi — đề xuất sau* nếu sau này muốn đưa toàn bộ `exam.results` lên Firestore).
2. **Cơ chế Flush khi có mạng lại (`OfflineSyncQueue.flush()`):**
   - **Kích hoạt tự động** tại 4 điểm: (a) sự kiện `network:online` từ `network_monitor.js`, (b) lúc app khởi động (`init()`), (c) `visibilitychange` khi tab hiện lại, (d) timer định kỳ mỗi 60 giây nếu còn item `pending` với `nextRetryAt <= Date.now()`, và (e) khi bác sĩ bấm nút **"Đồng bộ ngay"** trên pill trạng thái.
   - **Chống chạy trùng multi-tab:** bọc trong `navigator.locks.request('vt_offline_sync_flush', { ifAvailable: true }, ...)` (fallback in-memory flag nếu trình duyệt không hỗ trợ Web Locks).
   - **Bước 1 — Đảm bảo Auth:** gọi `await window.__ensureFirebaseAuth()` (trong `js/firebase_config.js`: nếu `auth.currentUser` có sẵn thì gọi `getIdToken()` nhẹ; nếu `null` thì gọi `signInAnonymously()` với timeout 8s). Nếu Auth thất bại do mạng → dừng flush, lên lịch retry, **không xóa item**.
   - **Bước 2 — Đẩy tuần tự theo thứ tự ưu tiên + FIFO:** sắp xếp `priority ASC, createdAt ASC` (`patient_upsert` luôn chạy trước `session_create`).
     - Với `patient_upsert`: kiểm tra `ref.get({ source: 'server' })` (timeout 8s). Nếu `!snap.exists` → `await ref.set(item.payload)`; nếu đã tồn tại → coi như đã xong (không ghi đè hồ sơ cũ). Xóa item khỏi `outbox`.
     - Với `session_create`: dùng `ref = db.collection('Patients').doc(pid).collection('Sessions').doc(item.docId)`. Thực hiện `await ref.set(payload)` (với timeout 10s).
       - Thành công → xóa item khỏi `outbox`, gọi `window.invalidatePatientSessionsCache(pid)`.
       - Lỗi `permission-denied` → kiểm tra `ref.get({ source: 'server' })`: nếu `snap.exists === true` nghĩa là bản ghi **đã từng được tạo trên server trước đó** (rules cấm `update`, nên `set` đè bị `permission-denied`) → coi là **đã đồng bộ thành công**, xóa khỏi `outbox`! Nếu `snap.exists === false` (thật sự sai rules/schema) → đánh dấu `status: 'failed_perm'`, báo cảnh báo rõ trên UI, không lặp vô hạn.
       - Lỗi mạng (`unavailable`, `deadline-exceeded`, timeout) → tăng `attempts`, tính **exponential backoff có jitter**: `delay = min(300_000, 3_000 * 2^attempts) + random(0..1000)` (3s → 6s → 12s → 24s → ... tối đa 5 phút), giữ nguyên `status: 'pending'`.
   - **Migration từ hàng đợi cũ:** lúc `OfflineSyncQueue.init()`, đọc `localStorage.getItem('vision_pending_patient_sync')`, chuyển toàn bộ sang IndexedDB `outbox` (`kind: 'patient_upsert'`) rồi xóa khóa cũ.
3. **Hiển thị trạng thái chờ đồng bộ cho người dùng:**
   - Phát sự kiện `sync:status-changed` (`{ pendingCount, syncing, failedCount, lastSyncedAt }`) để `network_monitor.js` cập nhật pill trạng thái góc màn hình:
     - Đang offline + có bản ghi chờ: `● Ngoại tuyến · Chờ đồng bộ: N`
     - Có mạng + đang đẩy: `↻ Đang đồng bộ (k/N)…`
     - Đồng bộ xong: hiện toast ngắn `✅ Đã đồng bộ N kết quả lên máy chủ`, ẩn pill.
     - Có bản ghi `failed_perm`: `⚠ N bản ghi lỗi đồng bộ` (bấm vào mở hộp thoại xem danh sách mã bài test + nút **Thử lại**).
   - Cập nhật `window.hasPendingFirestoreWrites()` trong [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L367):
     - Khi đang **offline**, **KHÔNG** bật hộp thoại cảnh báo chặn đóng phiên ở `resetSession()` (`line 2687`) (vì dữ liệu đã an toàn trong IndexedDB + localStorage, chặn KTV sau mỗi bệnh nhân lúc mất mạng sẽ làm tắc phòng khám!) — thay vào đó chỉ hiện toast nhẹ `"Đã lưu trên máy (chờ đồng bộ: N)"`. Chỉ cảnh báo nếu đang **online** và có lệnh ghi đang bay trong giây hiện tại.

### 2.3. Xử lý Xung đột & Trùng lặp

1. **Cùng một bệnh nhân đo 2 lần (hoặc nhiều lần) khi offline:**
   - `buildPatientId(phone, name, yob)` luôn ra cùng 1 `patientId` (khớp logic gốc).
   - Nếu `patient_upsert` đã có trong `outbox` cho `patientId` đó → dedupe bằng `opId = 'patient:' + patientId` (chỉ giữ 1 lệnh tạo hồ sơ).
   - Mỗi lần đo sinh `safeRecord.id` duy nhất: bổ sung hậu tố ngẫu nhiên 4 ký tự nếu chưa có (hoặc đảm bảo không trùng trong cùng 1 ms bằng counter tăng dần trong `addTherapyRecord` / `persistComboRecord` / `_captureSingleVisionRecord`) → sinh 2 `docId` khác nhau trong `Patients/{pid}/Sessions/{docId}` → **cả 2 lần đo đều được lưu đầy đủ, không ghi đè nhau**.
   - Trên Dashboard ([js/dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js#L653)), cơ chế dedup `localIds.has(data.id)` và `_aggregateByDay()` đã hỗ trợ nhiều phiên trong cùng 1 ngày (tính trung bình ngày + giữ đủ `rawSessions` khi click chi tiết).
2. **Ghi trùng do mất mạng ngay lúc server đã nhận nhưng client chưa nhận ACK (hoặc tắt máy đột ngột):**
   - Nhờ dùng `sessionsRef.doc(deterministicDocId).set(payload)` thay vì `sessionsRef.add(payload)` + kiểm tra `snap.exists` khi gặp `permission-denied` (vì [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules#L65) cấm `update`): **tuyệt đối không thể sinh bản ghi trùng trên Firestore**.
3. **Sửa / Xóa khi offline:**
   - Theo [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules#L48) (`Patients`: `allow delete: if false`) và `#L65` (`Sessions`: `allow update, delete: if false`), dữ liệu EMR trên cloud là **append-only bất biến y tế** và giao diện app không có thao tác sửa/xóa bản ghi đã chốt trên Firestore. Do đó không tồn tại xung đột update/delete hai chiều; nếu KTV đo nhầm thì đo lại bản mới (timestamp mới hơn).
4. **Hợp nhất level luyện tập M1–M13 khi có mạng lại:**
   - `modules/therapeutic_menu_controller.js:1820` đã dùng phép gộp `Math.max(localMax, firebaseUnlocked)` (CRDT monotone max) → không bao giờ hạ level bệnh nhân đã chinh phục lúc offline.

### 2.4. Quy tắc dữ liệu KHÔNG ĐƯỢC lưu offline (An toàn PHI)

- **TUYỆT ĐỐI KHÔNG** đưa bất kỳ dữ liệu bệnh nhân/EMR nào vào:
  - Service Worker **Cache Storage** (SW chỉ cache file tĩnh, cấm tuyệt đối cache response của `firestore.googleapis.com`).
  - **Cookies** (giữ nguyên danh sách `CONFIG_KEYS` chỉ chứa thông số thiết bị/phòng khám trong [js/settings_store.js](file:///home/thebom/vision-therapy-webapp/js/settings_store.js#L22-L30)).
  - URL query/fragment hoặc `RemoteRooms` mirror (giữ nguyên `sanitizeMirror()` lọc `PHI_KEYS` trong [js/remote_protocol.js](file:///home/thebom/vision-therapy-webapp/js/remote_protocol.js#L174-L208)).
  - `console.log` trong production (lưu ý xóa 2 dòng debug `console.log("Patient ID:", ...)` / `console.log("Payload:", ...)` ở [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L303-L304) để tránh lộ PHI ra log trình duyệt kiosk).
- **KHÔNG** tải trước (prefetch) toàn bộ collection `Patients` về kiosk (chỉ lưu đúng những bệnh nhân thực sự khám trên kiosk này, theo đúng phạm vi EMR hiện có).
- **KHÔNG** thêm trường PHI mới (CCCD, địa chỉ nhà, ảnh bệnh nhân, chẩn đoán ngoài EMR hiện có).
- **Xóa ngay item khỏi IndexedDB `outbox`** ngay sau khi Firestore xác nhận đã đồng bộ thành công (không lưu bản sao PHI dư thừa).

---

## MỤC 3. HÀNH VI TỪNG MODULE KHI OFFLINE & CƠ CHẾ PHÁT HIỆN MẠNG

### 3.1. Bảng hành vi offline cho đủ 28 module Chẩn đoán (Menu Diagnostic trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L84-L318))

| # | `data-test` (ID) | Tên hiển thị | File module | Offline Internet | Yêu cầu bắt buộc để chạy 100% offline & ghi chú |
|---|---|---|---|---|---|
| 1 | `far-vision-etdrs` | ETDRS | `modules/etdrs_chart.js` | **100% Offline** | Phải precache 10 SVG `drthe_optotype/sloan/*.svg` + `js/ui_helpers.js`. Remote qua Firestore cần mạng; Remote LAN WS chạy offline LAN. |
| 2 | `far-vision-snellen` | Snellen | `modules/snellen_chart.js` | **100% Offline** | Phải precache 10 SVG `drthe_optotype/sloan/*.svg`. |
| 3 | `far-vision-unified` | Bảng thị lực xa | `modules/va_chart_unified.js` | **100% Offline** | Phải precache 10 SVG `numbers/*.svg` + 10 SVG `Auckland/*.svg` (LEA/HOTV/E/C đã inline trong `optotype_paths.js`). |
| 4 | `near-vision-logmar` | Bảng thị lực gần | `modules/va_chart_unified.js` | **100% Offline** | Như trên (`numbers` + `Auckland` SVGs). |
| 5 | `near-vision-npoint` | N-points 40 cm | `modules/near_npoint.js` | **100% Offline** | Văn bản inline + font hệ thống Times New Roman. |
| 6 | `astigmatism` | Trục loạn thị | `modules/astigmatism.js` | **100% Offline** | Canvas 2D thuần. |
| 7 | `binocular` | Chức năng hai mắt (W4D) | `modules/worth4dot.js` | **100% Offline** | Inline SVG thuần. |
| 8 | `binocular-stereo` | Stereo Random-Dot | `modules/stereo_anaglyph.js` | **100% Offline** | WebGL procedural RDS thuần. |
| 9 | `accommodation` | Điều tiết | `modules/accommodation_test.js` | **100% Offline** | DOM + `optotype_paths.js` + timer 60s. |
| 10 | `jcc-simulation` | JCC Simulation | `modules/astigmatism_jcc.js` | **100% Offline** | WebGL + Canvas 2D fallback. |
| 11 | `dynamic-vergence` | Hợp thị Động | `modules/dynamic_vergence.js` | **100% Offline** | DOM/CSS `mix-blend-mode: multiply`. |
| 12 | `retina-amsler` | Amsler Grid | `modules/retina_amsler.js` | **100% Offline** | Inline SVG/DOM. |
| 13 | `retina-ishihara` | Ishihara Test | `modules/retina_ishihara.js` | **100% Offline** | Đã precache 24 SVG trong `ISHIHARA_ASSET_CACHE` + `/docs/ishihara_clinical_guide.html`. |
| 14 | `retina-hrr` | Sắc giác HRR | `modules/retina_hrr.js` | **100% Offline** | Sinh 24 đĩa bằng thuật toán LMS/sRGB thuần (`color_hrr_engine.js`), không dùng ảnh ngoài. |
| 15 | `color-vision-d15` | Sắc giác D-15 | `modules/color_vision_d15.js` | **100% Offline** | DOM/SVG thuần; kết quả lưu local + enqueue Outbox lên Firestore. |
| 16 | `retina-pelli-robson` | Pelli‑Robson | `modules/retina_pelli_robson.js` | **100% Offline** | Inline SVG/Canvas Bayer dithering + `optotype_paths.js`. |
| 17 | `neuro-red-desat` | Bão hoà màu đỏ | `modules/red_desat.js` | **100% Offline** | DOM/CSS HSL split-screen. |
| 18 | `neuro-okn` | OKN Test | `modules/neuro_okn.js` | **100% Offline** | WebGL + Canvas 2D fallback + doc offline. |
| 19 | `neuro-duochrome` | Duochrome Test | `modules/duochrome_test.js` | **100% Offline** | Inline SVG + `optotype_paths.js` + `crosstalk.js`. |
| 20 | `schober-heterophoria` | Schober Test | `modules/schober_test.js` | **100% Offline** | Canvas 2D thuần. |
| 21 | `maddox-grid` | Maddox Grid | `modules/maddox_grid_module.js` | **100% Offline** | Canvas 2D thuần. |
| 22 | `dynamic-fixation` | Định thị Nhi khoa | `modules/dynamic_fixation.js` | **100% Offline** | Inline SVG + Web Audio API beep. |
| 23 | `hiding-heidi` | Độ nhạy tương phản | `modules/hiding_heidi.js` | **100% Offline** | Inline SVG khuôn mặt thuần. |
| 24 | `far-vision-auto-distance-va` | Auto Distance VA | `modules/auto_distance_va.js` | **100% Offline** | Phải precache `js/ui_helpers.js`; kết quả lưu local + Outbox. |
| 25 | `near-vision-auto-near-va` | Auto Near VA | `modules/auto_near_va.js` | **100% Offline** | Phải precache `js/ui_helpers.js`; kết quả lưu local + Outbox. |
| 26 | `far-vision-auto-bcva-crowding` | Auto BCVA (Nhược thị) | `modules/auto_BCVA_tumbling_e_for_amblyopia.js` | **100% Offline** | Phải precache `js/ui_helpers.js`; kết quả lưu local + Outbox. |
| 27 | `retina-auto-contrast-e` | Auto Contrast E | `modules/auto_contrast_e.js` | **100% Offline** | Phải precache `js/ui_helpers.js`; kết quả lưu local + Outbox. |
| 28 | `binocular-auto-stereo-random-dot` | Auto Stereo Random Dot | `modules/auto_stereo_random_dot.js` | **100% Offline** | Canvas 2D procedural RDS; kết quả lưu local + Outbox. |

**Các thành phần hệ thống & Workspace 2 (Huấn luyện thị giác):**

| Thành phần | Offline Internet | Hành vi & Thông báo bắt buộc khi mất mạng |
|---|---|---|
| **13 game Huấn luyện (M1–M13)** (`modules/therapeutic_menu_controller.js`) | **100% Offline** | Chơi bình thường (Canvas 2D + Web Audio). Level mở khóa đọc/ghi từ `localStorage` theo `patientId`; khi có mạng lại tự gộp `max(local, firebase)`. Kết quả xếp hàng Outbox. |
| **Remote điện thoại qua Firestore mirror** ([js/remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js), [remote.html](file:///home/thebom/vision-therapy-webapp/remote.html)) | **CẦN INTERNET** | **Báo rõ cho người dùng:** Khi `NetworkMonitor.isOnline() === false` và bấm `#remote-qr-btn` → không treo 6s chờ `_resolveUid()`, hiện ngay hộp thoại/panel thông báo: *"Remote điện thoại qua Internet tạm không khả dụng khi mất mạng. Hãy điều khiển trực tiếp bằng bàn phím/chuột/màn cảm ứng (hoặc Remote LAN nếu đã kết nối mạng nội bộ)."* Nếu đang `PAIRED` mà rớt mạng → `#remote-status-badge` chuyển vàng `"Remote mất mạng"` ngay lập tức. |
| **Remote qua LAN WebSocket** *(theo plan màn cảm ứng — tách biệt)* | **Chạy Offline Internet (trên LAN)** | `sw.js` bỏ qua `ws://`/`wss://` và IP LAN; `NetworkMonitor` tách riêng trạng thái `wanOnline` với `lanConnected` để mất WAN không ngắt điều khiển LAN. |
| **Mở phiên khám / Tra cứu hồ sơ** ([js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js)) | **Chạy Offline (có giới hạn tra cloud)** | Không tra được bệnh nhân mới chỉ tồn tại trên máy khác; hiện chú thích trong modal *"Đang ngoại tuyến — phiên khám lưu trên máy này và tự đồng bộ khi có mạng."* |
| **Kho bệnh án, In hồ sơ, Xuất CSV, Xuất PDF** | **100% Offline** | Đọc hoàn toàn từ `localStorage`; `html2pdf.bundle.min.js` được cache/vendor offline; logo phòng khám lưu dạng base64. |
| **Biểu đồ tiến triển (Dashboard)** ([js/dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js)) | **Chạy Offline (dữ liệu máy + cache)** | `chart.js` được cache/vendor offline; đọc `_loadLocalEmr()` trước, nếu offline không chờ timeout Firestore dài (timeout 3s) và hiện banner nhỏ trong modal *"Đang hiển thị dữ liệu trên máy (Ngoại tuyến)."* |
| **Tài liệu hướng dẫn (`/docs/`)** | **100% Offline** | Sau khi bổ sung `/docs/index.html` và các trang docs vào precache/runtime cache. |

### 3.2. Cơ chế phát hiện Online/Offline (`js/network_monitor.js`) & Chỉ báo trạng thái trong app

**Tại sao KHÔNG chỉ dùng `navigator.onLine`?**
Trên kiosk AOpen DE3450 cắm dây Ethernet vào router phòng khám, khi đường truyền Internet (WAN) đứt nhưng router vẫn bật, `navigator.onLine` vẫn trả `true`. Vì vậy cần **cơ chế 3 lớp**:

1. **Lớp 1 — Tín hiệu OS tức thời:** `navigator.onLine` + listener `window` `'online'` / `'offline'`. Nếu `navigator.onLine === false` → chuyển ngay sang `offline` không cần chờ probe.
2. **Lớp 2 — Active WAN Probe (nhẹ, miễn phí, 0 lượt đọc Firestore):**
   - Thực hiện `fetch('/version.json?ping=' + Date.now(), { method: 'GET', cache: 'no-store' })` với `AbortController` timeout **3.5 giây** (endpoint này được `sw.js` bỏ qua, đi thẳng Firebase Hosting).
   - Kích hoạt probe khi: (a) khởi động app, (b) sự kiện `'online'`, (c) `visibilitychange`, (d) khi Firestore vừa trả lỗi mạng (`unavailable`/`deadline-exceeded`), (e) chu kỳ 30 giây khi đang `offline` hoặc còn item trong `outbox` (và 120 giây khi đang `online` bình thường).
   - **Phân biệt WAN vs Firestore:** không cần mở `onSnapshot` heartbeat giả lên Firestore (tốn read quota); chỉ dựa vào probe `/version.json` + báo lỗi thực tế từ thao tác Firestore (`NetworkMonitor.reportFirestoreFailure()`).
3. **Lớp 3 — Hook trạng thái LAN (sẵn sàng cho Remote LAN WebSocket):**
   - Expose `NetworkMonitor.setLanStatus(boolean)` độc lập với `wanOnline` (không ping quét LAN mù khi chưa cấu hình địa chỉ WebSocket LAN để tránh lỗi mixed-content/CORS).

**UI chỉ báo trạng thái (`#pwa-network-pill`, nâng cấp từ `#pwa-offline-badge` ở [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L2953-L2973)):**
- Vị trí: góc trên-trái (kế thừa `.pwa-offline-badge` trong [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css), `z-index: var(--z-shell-chrome)` = 40, thấp hơn sidebar 60, không đè optotype 12 giờ, responsive tốt ở 390×844).
- 4 trạng thái trực quan, gọn, không làm phiền khi bình thường:
  - `online` + `pending === 0` + `failed === 0`: **Ẩn hoàn toàn**.
  - `offline`: nền hổ phách tối — `● Ngoại tuyến` (nếu có bản ghi chờ: `● Ngoại tuyến · Chờ đồng bộ: N`).
  - `online` + `syncing`: nền xanh dương — `↻ Đang đồng bộ (k/N)…`.
  - `online` + `pending > 0` hoặc `failed > 0`: nền đỏ/cam — `⚠ Chờ đồng bộ: N` (bấm vào mở hộp thoại xem danh sách chờ + nút **"Đồng bộ ngay"**).
- Xuất global API `window.NetworkMonitor` (`isOnline()`, `checkNow()`, `onChange(cb)`, `reportFirestoreFailure()`) để `exam_session_manager.js`, `remote_host.js`, `dashboard_controller.js`, `offline_sync_queue.js` dùng chung 1 nguồn sự thật.

---

## MỤC 4. PHÍA KIOSK AOPEN DE3450 (ĐIỂM PHỐI HỢP — KHÔNG SỬA TRONG TASK NÀY)

### 4.1. Trả lời rõ yêu cầu tiên quyết về lần mở có mạng đầu tiên

- **Kiosk BẮT BUỘC phải mở có mạng ÍT NHẤT 1 LẦN** sau khi cài đặt (hoặc sau khi tạo mới/xóa profile Chrome) để trình duyệt tải `index.html`, đăng ký `sw.js`, precache toàn bộ `APP_CACHE` + `STATIC_ASSET_CACHE` + `ISHIHARA_ASSET_CACHE` + `VENDOR_CACHE` và khởi tạo Anonymous Auth `uid` ban đầu vào profile cục bộ.
- **Nếu cache trống hoàn toàn (chưa từng mở có mạng, hoặc profile Chrome bị xóa trắng) mà mất internet:**
  - Trình duyệt Chrome sẽ hiển thị trang lỗi mạng mặc định của Chrome (`ERR_INTERNET_DISCONNECTED` / `DNS_PROBE_FINISHED_NO_INTERNET`).
  - Webapp (`app.matcauvong.com`) **không thể** tự hiển thị `offline.html` trong trường hợp này vì trình duyệt chưa có Service Worker nào được cài trên đĩa.
  - Quy trình bàn giao kiosk bắt buộc có bước kiểm chứng: cắm mạng mở `https://app.matcauvong.com` lần đầu, chờ hiện toast `"Hệ thống đã sẵn sàng hoạt động ngoại tuyến"` (và kiểm tra `window.__pwaReady === true`), sau đó mới đưa vào sử dụng offline.

### 4.2. Điểm phối hợp với `kiosk.sh` (chỉ cần sửa đúng 1 chỗ trong `kiosk.sh`)

- **Chỗ cần đổi duy nhất trong `kiosk.sh`:**
  - Hiện tại: vòng lặp chờ vô hạn đến khi ping/curl `app.matcauvong.com` thành công mới chạy Chrome.
  - Đổi thành: chờ có giới hạn (ví dụ tối đa **5–10 giây** để network interface khởi động xong hoặc `curl -fsS --max-time 3 https://app.matcauvong.com/version.json`), **dù thành công hay timeout vẫn luôn mở Chrome** tới đúng URL `https://app.matcauvong.com`.
- **Ràng buộc cấu hình Chrome trên kiosk (không được vi phạm khi cấu hình `kiosk.sh`):**
  - **BẮT BUỘC** dùng `--user-data-dir` cố định trên ổ đĩa (ví dụ `/home/kiosk/.config/chromium-kiosk`); **TUYỆT ĐỐI KHÔNG** dùng `--incognito`, `--temp-profile`, hoặc lệnh `rm -rf` dọn `Cache Storage`/`Service Worker`/`IndexedDB`/`Local Storage` khi khởi động máy (xóa profile = mất cả cache PWA lẫn dữ liệu EMR chưa đồng bộ).
  - Nên bật persistent storage: app sẽ tự gọi `navigator.storage.persist()` lúc khởi động để Chrome không tự xóa IndexedDB/Cache khi ổ đĩa thấp.

### 4.3. Cam kết phía WebApp để `kiosk.sh` không phải xử lý thêm gì khác

1. Mở `https://app.matcauvong.com` lúc mất mạng → SW trả App Shell từ `APP_CACHE` trong **< 1 giây** (không chờ timeout mạng).
2. Không có bất kỳ tài nguyên `<head>`/`<body>` nào treo vô hạn khi mất mạng (đã bỏ FontAwesome CDN, đã cache/vendor Firebase + Chart.js + html2pdf, đã bỏ App Check script thừa).
3. Khởi động app không bật popup lỗi mạng chặn màn hình; tự chuyển sang pill `"● Ngoại tuyến"`.
4. Tự cập nhật phiên bản mới khi kiosk rảnh có mạng (không cần `kiosk.sh` xóa cache tay).
5. Tự xả hàng đợi IndexedDB Outbox ngay khi mạng khôi phục mà không cần khởi động lại kiosk.

---

## MỤC 5. THỨ TỰ TRIỂN KHAI CHI TIẾT, TIÊU CHÍ NGHIỆM THU & QUẢN TRỊ RỦI RO

### 5.1. Thứ tự các bước triển khai (OpenCode nhận làm tuần tự từng bước)

| Bước | Tên bước | Phụ thuộc | Độ phức tạp | File & Hàm cụ thể cần sửa / tạo mới |
|---|---|---|---|---|
| **B1** | **Chuẩn hóa Hosting headers, `version.json` & loại bỏ phụ thuộc CDN rủi ro** | Không | **Nhỏ** | • [firebase.json](file:///home/thebom/vision-therapy-webapp/firebase.json): thêm block `"hosting"` + `headers` cho `/sw.js`, `/sw-precache.js`, `/version.json`, `*.html`, `/js/**`, `/modules/**`, `/css/**`, `/generated/**`.<br>• Tạo mới `version.json` ở thư mục gốc.<br>• [index.html](file:///home/thebom/vision-therapy-webapp/index.html): gỡ link FontAwesome CDN (`L16`), thay `<i class="fas fa-gamepad">` (`L74`, `L352`) bằng inline SVG; gỡ `<script>` App Check chưa dùng (`L20`); ghim phiên bản `chart.js` (hoặc vendor vào `js/vendor/`); gỡ block đăng ký SW trùng (`L442-L450`); thêm thẻ `<script src="js/network_monitor.js">` và `<script src="js/offline_sync_queue.js">` trước `exam_session_manager.js`.<br>• [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L2145-L2178): `toggleWorkspace()` đổi SVG icon thay vì đổi class `fas fa-clinic-medical`/`fa-gamepad` (giữ `data-workspace-icon` để deep-link ở `L2525` hoạt động đúng). |
| **B2** | **Tự sinh precache manifest & nâng cấp Service Worker nguyên tử** | B1 | **Vừa** | • Tạo mới `scripts/gen-sw-manifest.js` + chạy tạo `sw-precache.js` (liệt kê đầy đủ App Shell, `css/ui_kit.css`, `js/ui_helpers.js`, 30 SVG `drthe_optotype`, 24 SVG Ishihara, icons, docs, vendor).<br>• [package.json](file:///home/thebom/vision-therapy-webapp/package.json): thêm script `sw:gen`, `sw:check`.<br>• [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js): `importScripts('/sw-precache.js')`; tách 4 cache bucket (`APP_CACHE`, `STATIC_ASSET_CACHE`, `ISHIHARA_ASSET_CACHE`, `VENDOR_CACHE`); sửa `install` tải atomic với `{ cache: 'reload' }` (lỗi critical → hủy install, xóa cache dở); sửa `activate` dọn cache cũ; sửa `fetch` **bypass** mọi API Firebase/Google/LAN WS/`version.json`, áp **Cache-First** cho App Shell + Static Assets (`ignoreSearch: true` cho navigation `/` → `/index.html`, fallback `/offline.html`). |
| **B3** | **Xây dựng `js/network_monitor.js` & nâng cấp vòng đời cập nhật SW trong `js/main.js`** | B1, B2 | **Vừa** | • Tạo mới `js/network_monitor.js`: cơ chế 3 lớp (`navigator.onLine` + probe `/version.json?ping=...` timeout 3.5s + hook `setLanStatus`), quản lý pill `#pwa-network-pill`, phát sự kiện `network:online` / `network:offline`, lắng nghe `sync:status-changed`.<br>• [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css): style cho `#pwa-network-pill` theo 4 trạng thái (kế thừa `.pwa-offline-badge`, giữ `--z-shell-chrome: 40`, responsive 390×844).<br>• [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L2935-L3011): trong `initPWA()`, bỏ badge offline cũ (nhường `network_monitor.js`), thêm `navigator.storage?.persist?.()`, kiểm tra `reg.waiting`, gọi `reg.update()` theo chu kỳ 30 phút / khi `network:online` / `exam:session-ended`, và cơ chế **auto-reload khi kiosk rảnh** (chống loop reload 5 phút) + giữ Update Toast khi đang khám. |
| **B4** | **Xây dựng IndexedDB Outbox & tích hợp luồng lưu/đồng bộ EMR** | B3 | **Lớn** | • [js/firebase_config.js](file:///home/thebom/vision-therapy-webapp/js/firebase_config.js): đổi `enablePersistence()` (`L51`) thành `enablePersistence({ synchronizeTabs: true })`; bổ sung `window.__ensureFirebaseAuth(timeoutMs)` trả Promise uid an toàn (retry `signInAnonymously()` khi mạng vừa có lại).<br>• Tạo mới `js/offline_sync_queue.js`: IndexedDB `vt_sync_db_v1` (`outbox`), API `init()`, `enqueuePatient(patientId, profile)`, `enqueueSession(patientId, record)`, `flush()`, `getStats()`, `getPendingItems()`; FIFO theo `priority`; Web Locks multi-tab; deterministic `docId`; `Timestamp.fromMillis(clientTs)`; kiểm tra `snap.exists` chống trùng; exponential backoff + jitter; migrate dữ liệu từ `vision_pending_patient_sync`.<br>• [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js):<br>  – `handleSessionStart()` (`L120`): kiểm tra `NetworkMonitor.isOnline()`, bọc `patientRef.get()` bằng timeout 4s + fallback `source: 'cache'` → enqueue offline không bị treo.<br>  – `createNewPatientRecord()` (`L270`): bọc `patientRef.set()` timeout 4s + fallback `OfflineSyncQueue.enqueuePatient()`, bỏ 2 dòng `console.log` lộ PHI (`L303-L304`).<br>  – `addTherapyRecord()` (`L4608-L4652`): sinh `safeRecord.id` đảm bảo duy nhất (thêm hậu tố chống trùng trong cùng 1 ms), thay `sessionsRef.add(payload)` bằng `OfflineSyncQueue.enqueueSession(...)`.<br>  – `resetSession()` (`L2687`): không hiện modal chặn đóng phiên khi đang offline (chỉ toast xác nhận đã lưu local & chờ đồng bộ).<br>  – `init()` (`L498-L506`): gọi `OfflineSyncQueue.init()` và nối sự kiện `network:online` → `OfflineSyncQueue.flush()`. |
| **B5** | **Xử lý trải nghiệm Offline cho Remote, Dashboard & Level Sync** | B3, B4 | **Nhỏ** | • [js/remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js): trong `openPanel()` (`L118`) kiểm tra `NetworkMonitor.isOnline()` ngay đầu hàm → nếu offline báo rõ *"Remote qua Internet cần mạng..."* thay vì đợi 6s; trong `_updateBadge()` (`L723`) dùng `NetworkMonitor.isOnline()` thay vì chỉ `navigator.onLine`; trong `_createRoom()` (`L238`) bọc timeout 5s tránh treo do persistence.<br>• [js/dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js#L615-L694): trong `fetchFirebaseData()`, nếu `!NetworkMonitor.isOnline()` → đọc local + cache Firestore nhanh (không chờ timeout mạng) và hiển thị nhãn rõ trong `#progress-dashboard-modal`.<br>• [modules/therapeutic_menu_controller.js](file:///home/thebom/vision-therapy-webapp/modules/therapeutic_menu_controller.js#L1620-L1641): trong `_getPatientSessionsCached()`, nếu offline dùng `{ source: 'cache' }` hoặc bỏ qua nhanh (timeout 3s) để không treo cờ `window.__levelSyncPending`. |
| **B6** | **Kiểm thử tự động (Playwright) + Kiểm chứng thực tế trên Kiosk AOpen** | B1–B5 | **Vừa** | • [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js): thêm test case PWA Offline end-to-end (kiểm `sw-precache.js` đủ file, `context.setOffline(true)`, reload trang từ cache, mở ETDRS/Snellen/Auckland/Ishihara/D-15/Auto VA, tạo phiên khám offline, lưu kết quả, kiểm IndexedDB `outbox`, bật online lại và kiểm `flush` + chống trùng).<br>• Chạy đầy đủ `npm run sw:check`, `npm run test:unit`, `npm run test:ui`, `npm run audit:ui` (bao gồm viewport `390×844` và chụp artifact).<br>• Triển khai staging/production và chạy checklist nghiệm thu rút dây LAN trên kiosk AOpen DE3450. |

### 5.2. Tiêu chí nghiệm thu (Acceptance Criteria)

1. **Test tự động đạt cổng bắt buộc:**
   - `npm run sw:check` PASS (0 file tĩnh nào bị sót khỏi `sw-precache.js`).
   - `npm run test:unit` PASS (không lệch chấm điểm D-15 / HRR).
   - `npm run test:ui` PASS 100% (bao gồm test case offline mới).
   - `npm run audit:ui` PASS 100% (đủ 28 bài chẩn đoán + 13 game + asset + responsive 390×844, 0 lỗi console nghiêm trọng).
2. **Test mất mạng hoàn toàn trên máy dev / Playwright (`context.setOffline(true)` + rút LAN):**
   - Lần 1 có mạng: mở app → SW `active`, toàn bộ 4 cache bucket đủ file, toast sẵn sàng offline xuất hiện.
   - Rút dây mạng (hoặc chặn toàn bộ WAN): nhấn F5 / tắt mở lại Chrome → app mở trong **< 2 giây**, **không** hiện `ERR_INTERNET_DISCONNECTED`, **không** trắng trang, pill hiển thị `● Ngoại tuyến`.
   - Kiểm tra hiển thị đủ: ETDRS (10 chữ Sloan), Snellen, Bảng Xa (Auckland đủ 10 hình, Số 0–9), Ishihara (24 đĩa), HRR, D-15, Auto Distance VA, và 1 game bất kỳ (vd M1).
   - Thực hiện đủ 1 ca khám offline: tạo phiên khám cho bệnh nhân thử nghiệm (không dùng dữ liệu thật), đo & lưu ETDRS + Auto Distance VA + D-15 + 1 phiên M1 → thấy pill `● Ngoại tuyến · Chờ đồng bộ: N`; đóng phiên khám không bị chặn, xem lại trong Kho bệnh án & Xuất PDF/CSV thành công offline.
   - Bấm nút Remote QR khi offline → hiện thông báo rõ ràng cần mạng (không treo 6 giây).
   - Đo lặp lại bệnh nhân đó lần 2 khi vẫn offline → số chờ đồng bộ tăng lên đúng, không ghi đè lần 1.
   - Tắt hẳn Chrome rồi mở lại khi vẫn rút mạng → app vẫn mở từ cache, pill vẫn hiển thị đúng số `N` bản ghi chờ đồng bộ (xác nhận IndexedDB bền qua reboot).
   - Cắm mạng lại → trong vòng **≤ 30 giây**, app tự nhận `online`, tự đăng nhập/làm mới Anonymous Auth, xả toàn bộ `outbox` theo thứ tự `Patients` → `Sessions` → pill biến mất, hiện toast đã đồng bộ. Kiểm tra Firestore (bằng tài khoản test): đủ số document, **0 bản ghi trùng**, `timestamp` giữ đúng giờ đo lúc offline.
3. **Kiểm chứng trên đúng Kiosk AOpen DE3450 tại phòng khám:**
   - Mở có mạng lần đầu → xác nhận SW active & persistent profile hoạt động.
   - Rút dây LAN của AOpen DE3450 → reboot máy → `kiosk.sh` (đã sửa bỏ chờ vô hạn) tự bật Chrome mở `https://app.matcauvong.com` thành công từ cache → đo 1 ca test → cắm dây LAN lại → kiểm tra đồng bộ thành công.
   - Test cập nhật phiên bản mới: deploy 1 bản tăng version → cắm mạng lại trên kiosk lúc đang rảnh → sau tối đa 30 phút (hoặc ngay sau khi kết thúc ca khám) kiosk tự cập nhật lên bản mới, không kẹt bản cũ.

### 5.3. Rủi ro lớn nhất & Cách giảm thiểu

| Rủi ro | Mức độ | Cách giảm thiểu thiết kế sẵn trong plan |
|---|---|---|
| **1. Kiosk bị kẹt bản cũ hoặc gãy nửa chừng khi tải bản mới giữa lúc mạng chập chờn** | **Cao** | Atomic `install` (lỗi 1 file critical → hủy SW mới, giữ nguyên cache cũ); `firebase.json` ép `no-cache` cho `sw.js`/`sw-precache.js`/`version.json`; `reg.update()` định kỳ 30 phút + auto-reload khi kiosk rảnh (có khóa chống loop 5 phút). |
| **2. Quên thêm file JS/SVG mới vào precache ở các đợt phát triển sau → lỗi trắng bài test lúc offline** | **Cao** | Script `scripts/gen-sw-manifest.js` tự quét repo sinh `sw-precache.js` + lệnh `npm run sw:check` tích hợp kiểm tra trước khi deploy. |
| **3. Mất dữ liệu hoặc ghi trùng khi đồng bộ lại sau offline dài ngày (Auth hết hạn / tắt máy đột ngột)** | **Cao** | IndexedDB Outbox độc lập với biến RAM; bắt buộc `await __ensureFirebaseAuth()` trước khi ghi; dùng deterministic `docId` + kiểm tra `snap.exists` khi gặp `permission-denied` → tuyệt đối idempotent, 0 trùng lặp, 0 rớt bản ghi. |
| **4. Mất WAN nhưng LAN vẫn sáng (`navigator.onLine === true`) khiến `get()`/`set()` Firestore treo 30s** | **Trung bình–Cao** | `NetworkMonitor` dùng active probe `/version.json` timeout 3.5s; mọi lời gọi Firestore tương tác UI (`handleSessionStart`, `createNewPatientRecord`, `RemoteHost._createRoom`) đều bọc `Promise.race` timeout 4–5s. |
| **5. Kiosk xóa profile / chạy chế độ ẩn danh (`--incognito`) làm mất sạch cache + EMR offline** | **Trung bình** | Ghi rõ ràng buộc `--user-data-dir` cố định ở Mục 4 (phối hợp `kiosk.sh`); app gọi `navigator.storage.persist()` để chống trình duyệt tự thu hồi storage. |
| **6. Trộn lẫn file CDN không tương thích offline (`chart.js` redirect 302, FontAwesome `.woff2`)** | **Trung bình** | Thay 2 icon FontAwesome bằng inline SVG (bỏ hẳn CDN này); ghim version tuyệt đối hoặc vendor nội bộ `chart.js`, `html2pdf`, `firebase-*-compat.js`. |

---

## CÁC BƯỚC TIẾP THEO B7–B9 — ĐÃ DUYỆT 11/12, LÀM DẦN SAU B6

> Bác sĩ duyệt ngày 11/12/2026: đưa cả 3 đề xuất sau vào plan chính thức, làm dần sau khi B1–B6 xong và đã kiểm chứng trên kiosk. Thứ tự: **B7 → B9 → B8** (B8 tách file làm CUỐI CÙNG, khi mọi tính năng đã ổn định, để chỉ tách một lần trên code cuối cùng). Mỗi bước là 1 task OpenCode riêng, kiểm chứng độc lập (test:ui local + dev + audit:ui) rồi commit, như B1–B6. (Muse bổ sung mục này theo duyệt của bác sĩ; nội dung gốc của Neon giữ nguyên trong từng bước.)

### B7. Đồng bộ đầy đủ toàn bộ `exam.results` (28 bài chẩn đoán) lên Firestore
- **Phụ thuộc:** B4 (Outbox IndexedDB) + B6 xong. **Độ phức tạp: Lớn.**
- **Vấn đề:** hiện chỉ các bản ghi qua `addTherapyRecord()` (13 game M1–M13, Combo, 8 bài VA/Contrast/Stereo, D-15) được đẩy lên `Patients/{pid}/Sessions`; các bài Ishihara, HRR, Amsler, Snellen, Maddox, Schober, OKN... chỉ nằm trong `vision_emr_history_v1` (localStorage 200 bản ghi) — bác sĩ không xem lại được hồ sơ chẩn đoán đa máy.
- **Việc làm:** rà soát mọi nơi ghi kết quả vào `vision_emr_history_v1` / `emr_patient_sessions` mà không qua `addTherapyRecord`; đưa từng loại qua `OfflineSyncQueue.enqueueSession()` với `docId` xác định + `Timestamp.fromMillis(clientTs)` như B4; giữ nguyên hành vi local và schema EMR hiện có; kiểm tra `firestore.rules` — rule Sessions hiện cho `create` với `gameName` + `timestamp` nên khả năng cao KHÔNG cần sửa rules, nhưng task phải xác nhận bằng cách đọc rules thật và chỉ sửa rules khi chứng minh được là cần (sửa rules thì publish riêng theo quy trình đã duyệt); mở rộng test PWA offline (B6) để kiểm tra đồng bộ đủ 28 bài + chống trùng.
- **Nghiệm thu:** đo đủ 28 bài offline → đồng bộ lên Firestore đủ số document, 0 trùng, đúng giờ đo gốc; xem lại được trên Dashboard/máy khác.

### B9. Tích hợp Remote LAN WebSocket song song Remote Firestore
- **Phụ thuộc:** B3 (`NetworkMonitor` + hook `setLanStatus()` đã chừa sẵn ở §3.2) + B6 xong. **Độ phức tạp: Lớn.**
- **Host relay (CHỐT 11/12): chạy trên chính kiosk AOpen DE3450, không đặt trên Vostro.** Relay là service nhỏ trên kiosk; điện thoại kết nối thẳng tới IP LAN của kiosk (QR). Yêu cầu bắt buộc: relay bind `0.0.0.0` (tuyệt đối không ghi cứng IP), điện thoại tìm IP thật của từng máy lúc chạy qua QR; relay phải được cài + bật (systemd enable) trên máy master TRƯỚC khi chụp image Clonezilla master 24.04 để máy clone nào cũng có sẵn tính năng này; mỗi máy clone có IP + relay riêng nên không xung đột nhau trên cùng LAN. Lý do chọn kiosk: kiosk là máy bị điều khiển nên remote không phụ thuộc máy khác; relay chỉ tốn vài chục MB RAM, không ảnh hưởng app (kiosk đang trống 6,6G RAM, đo 11/12).
- **Việc làm:** bổ sung `createLanWebSocketTransport()` trong `js/remote_protocol.js` (lớp `createTransport()` đã trừu tượng hóa sẵn), cắm vào `RemoteHost`/`RemoteClient`; dùng `NetworkMonitor.setLanStatus()` để tách trạng thái LAN khỏi WAN (mất WAN không ngắt điều khiển LAN); cách điện thoại tìm được địa chỉ WebSocket LAN của kiosk (vd QR hiển thị IP LAN — task triển khai quyết định phương án cụ thể, ưu tiên cách không cần nhập tay); Remote LAN phải chạy được khi chỉ có LAN mà không có WAN; giữ nguyên Remote Firestore như cũ (2 transport song song, chọn theo trạng thái mạng).
- **Nghiệm thu:** rút WAN giữ LAN → điều khiển remote qua LAN vẫn chạy (ETDRS + M1); cắm WAN lại → Remote Firestore hoạt động bình thường; test:ui bổ sung case LAN.

### B8. Tách dần file lớn `js/exam_session_manager.js` (~5.025 dòng) và `js/main.js` (~3.075 dòng)
- **Phụ thuộc:** B6 + B7 + B9 đều xong (làm CUỐI). **Độ phức tạp: Lớn, rủi ro cao.**
- **Việc làm:** tách logic UI modal, báo cáo HTML, xuất PDF/CSV và lớp dữ liệu EMR/Firestore trong 2 file IIFE lớn thành các ES module nhỏ hơn; PURE REFACTOR — tuyệt đối không đổi hành vi, không đổi logic đo/chấm điểm, schema EMR, màu/kích thước optotype; tách từng phần nhỏ theo từng commit (không tách 1 lần cả 5.000 dòng); mỗi phần tách xong chạy lại test:ui + audit:ui.
- **Nghiệm thu:** test:ui đủ số hiện hành (240/240 ở thời điểm duyệt) + audit:ui sạch sau mỗi phần tách; app chạy đúng mọi luồng cũ trên dev + kiosk.
