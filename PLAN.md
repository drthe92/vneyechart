# Vision Therapy Web Application - Project Plan (Mini-EMR)

> **Cập nhật 2026-12-08 (sửa test Sắc giác HRR: ký hiệu rõ + thứ tự hình trước, góc sau):** ký hiệu dùng lưới chấm mịn riêng r=0,014 (tỉ lệ chấm/ký hiệu 0,085, gate ≥30 chấm/ký hiệu); chọn hình trước rồi chạm góc sau — nút góc disabled tới khi chọn hình, chạm góc khi chưa chọn hình không làm gì (bỏ xóa âm thầm), chọn xong tự reset, nút × xóa rõ ràng; bố cục vùng chọn hình ở trên ('1 · Chọn hình'), vùng chọn góc ở dưới ('2 · Chọn góc phần tư'), tách rõ 2 khu. Kiểm chứng độc lập: unit D-15 10/10 + HRR 25 nhóm, test:ui 194/194 PASS local, dev 192/194 — 2 check Remote M1 flake (race fullscreen đã biết; cùng code này lần chạy dev 2 PASS cả 2 check, local 194/194), commit với ngoại lệ đã ghi rõ; audit xanh cả 2 môi trường, 0 lỗi console nghiêm trọng.

> **Cập nhật 2026-12-08 (sửa test Hợp thị động — 10 điểm Neon + sidebar + neo D-15):** EMR/PDF/CSV giữ hướng BO/BI trong clinical_metrics + nhận định Morgan/Scheiman/CITT; đổi hướng reset; mặc định BI; mục tiêu 20/30 = 0,87mm theo pxPerMm; fallback 0,4m; nút bỏ qua Blur (X) + toast cảnh báo logic; trần lăng kính theo vùng vẽ (1920: 104Δ/125Δ; 390: 2Δ/24Δ); sidebar theo tông app + phím H; lưu khi chưa mở phiên giữ số đo; menu nhóm Binocular; neo D-15 hiển thị đúng màu #517FA5. Kiểm chứng độc lập: unit D-15 10/10 + HRR 22/22, test:ui 189/189 PASS local + dev, audit xanh cả 2 môi trường, 0 lỗi console nghiêm trọng.

> **Cập nhật 2026-12-06 (thêm test Sắc giác HRR-Style):** bảng sàng lọc sắc giác kiểu HRR (24 bảng: 4 Demo + 6 Sàng lọc + 10 chẩn đoán R-G + 4 B-Y), ký hiệu ○/✕/△, bảng VUÔNG như sách HRR (ký hiệu giữa góc phần tư ±0.5), màu tạo theo thuật toán LMS/sRGB (không phải bảng HRR gốc có bản quyền); Demo hồng magenta đậm #d91a99; thang chroma theo tỉ lệ dải gamut (low 0.60/medium 0.75/strong 0.90), cổng saturation ≥0.30 + ΔE2000 ≥10; tiền kiểm dùng chung với D-15 (thẻ + thang xám + checklist); 2 chế độ Clinician/TV, mặc định Clinician; dừng sớm + gợi ý D-15 khi bất thường; EMR OD/OS/OU + cảnh báo bất đối xứng; docs hrr_color_vision.html + link sidebar. Kiểm chứng độc lập: unit D-15 10/10 + HRR 22/22 (test:unit đã nối cả 2), test:ui 170/170 PASS local + dev, audit:ui xanh cả 2 môi trường (responsive 390 overflowX=0 ở lần audit cuối), 0 lỗi console nghiêm trọng.

> **Cập nhật 2026-12-06 (nâng cấp Ishihara v2):** thay toàn bộ 8 bảng cũ (gồm typo `shihara_3.jpg`, 2 PNG không rõ license, 2 JPG ố giấy) bằng bộ 24 bảng SVG vector (907 KB, ΔE2000 = 0) — nguồn NDL1679359 ấn bản 1937 7th ed. (Public Domain theo hết bảo hộ 50 năm sau khi Ishihara mất 1963; Commons/NDL gắn PD; lưu ý thời hạn 95 năm của Hoa Kỳ trong LICENSES.md) + 3 SVG Commons; preset quick14 (11 bảng sàng lọc, mặc định) và full24 (14 bảng sàng lọc) với ngưỡng chuẩn; trục chỉ kết luận khi ≥2 bảng diagnostic đồng thuận; banner đỏ bất đối xứng OD/OS; chấm điểm + EMR OD/OS/OU có guard phiên khám; gợi ý đáp án mặc định ẩn; phím 1–4/H/S; offline 2 cache riêng (app v14 + ishihara v1, Cache First). Kiểm chứng độc lập: unit 10/10, test:ui 156/156 PASS local + dev (baseline 149/149, +7 check Ishihara v2), audit:ui xanh cả 2 môi trường, 0 lỗi console nghiêm trọng. Lưu ý: dùng SVG thay WebP Lossless (đo thực tế WebP 0,53–0,69 MB/bảng → 22 bảng 3,3–15 MB, vượt ngân sách 2 MB); preset Nhi khoa + Tritan hoãn đợt 2.

> **Cập nhật 2026-12-06 (tách Snellen về module riêng, giữ kích thước chuẩn):** `modules/snellen_chart.js` khôi phục từ bản trước consolidation (testId `far-vision-snellen`, kim tự tháp 2 phần 20/200→20/10, chữ Sloan, vạch đỏ 20/40 / xanh 20/20, SVG width=1000 theo đúng px hiệu chuẩn, KHÔNG max-width:100%); bảng Xa hợp nhất bỏ layout pyramid, đổi id thành `far-vision-unified`, còn 6 bộ (Số, LEA, HOTV, Chữ E, Vòng C, Auckland) với row + single; menu thêm mục Snellen riêng (27 mục, 8 mục Xa/Gần), alias cũ vẫn hoạt động; màn bé cuộn ngang được (390px: scroll 1000/370 → 630/630, hàng 20/200 cao 219.99px so với chuẩn 219.93px) + banner ghi rõ đúng kích thước thật + hướng dẫn vuốt; remote Snellen đủ mirror, Đổi bảng + NEXT/PREV đổi 2 phần. Kiểm chứng độc lập: unit 10/10, test:ui 149/149 PASS local + dev (baseline 144/144, +5 check Snellen), audit:ui xanh cả 2 môi trường, 0 lỗi console nghiêm trọng.

> **Cập nhật 2026-12-05 (thêm module Farnsworth–Munsell D-15 v2.2):** tiền kiểm (thang xám 8 bước + checklist + OD/OS) → xếp 15 mảnh P + 15 (kéo-thả Pointer Events + click-to-place, không kích hoạt NEXT/PREV của UniversalInput) → chấm điểm Vingrys & King-Smith 1988 (góc nhầm lẫn, C-index, S-index, TES, major crossings Δcyc≥3, miễn chuỗi đảo chiều) → biểu đồ vòng SVG 3 lớp + toggle 3 trục + xuất SVG/PNG → EMR nhánh riêng (không dính Combo Nhược Thị) + Dashboard nhóm C-index riêng. Cổng 0: 16/16 mảnh trong gamut sRGB, ΔE2000 ≤ 0.43 (nguồn Appendix 2 DATA của Vingrys & King-Smith, không phải Bảng 1); nền #777777; mặc định 40cm; tạm tắt filter màn hình + suspend UniversalInput khi làm bài, rời bài khôi phục lại. Kiểm chứng độc lập: unit 10/10, test:ui 142/142 PASS local (baseline 130/130, +12 check D-15), audit:ui xanh cả 2 môi trường; dev 141/142 — 1 FAIL duy nhất là check ETDRS shuffle (đã chứng minh bằng probe riêng trên dev: shuffle + xóa điểm đều đúng ở cả chờ 800ms và 2000ms; FAIL là flake timing của harness trên dev, không phải regression — controller.js chỉ thêm .d15-root vào ignore-list). Lưu ý: session bridge của task này timeout 1800s nên outbox không có báo cáo cuối; toàn bộ kiểm chứng trên là chạy độc lập của Muse.

> **Cập nhật 2026-12-05 (sửa khoảng cách 4 test nhìn gần):** cùng lỗi như Hợp thị động (5d990fa) — Schober khai FAR, Stereo/RedDesat/Ishihara không có trong TEST_DISTANCE_GROUPS nên mặc định 4m. Nay Schober + Stereo + Red Desaturation → NEAR 0.4m; Ishihara riêng 0.75m (chuẩn 75cm) qua map override TEST_DISTANCE_M, preset chung không đổi; chip 'Đo tại' hiện đúng cự ly từng bài; payload EMR ghi 'Khoảng cách (m)'. Số đo thật: Schober offset 100mm → 25.00Δ ở 0.4m (cũ 2.50Δ ở 4m, lệch 10×); Stereo 400 arcsec → disparity 2.932px ở 0.4m (4m sẽ là 29.322px). Kiểm chứng độc lập: test:ui 130/130 PASS cả local lẫn dev (baseline 120/120, +10 check mới), audit:ui xanh cả 2 môi trường, mở lại ETDRS vẫn đúng 4m.

> **Cập nhật 2026-12-05 (sửa bảng thị lực theo docs Neon v4):** sửa các mục lệch ảnh hưởng phép đo: số Gần bỏ kiểu LED 7 đoạn → glyph 5×5 nét 1/5 cao thực 100%; LEA vẽ lại outline (circle/square/house/apple, bỏ heart, nét 0.7/5, cao bằng nhau); LEA/HOTV 5 hình/hàng, gap 0.5H; Landolt C gap theo ISO 8596 theo mức LogMAR; pyramid khoảng dọc 1.0H; nhãn Snellen chuẩn 20/160, 20/125; Auckland hiệu chỉnh TAO (không gắn thô 41.14=5′) + lỗi tải hiện cảnh báo đỏ thay vì fallback âm thầm; không co SVG khi vượt màn (hiện cảnh báo), màn hẹp giữ 5 chữ/hàng. Kiểm chứng độc lập: test:ui 120/120 PASS cả local lẫn dev (baseline 106/106, +14 check v4), audit:ui xanh cả 2 môi trường, 0 lỗi console nghiêm trọng.

> **Cập nhật 2026-12-05 (sửa khoảng cách bài Hợp thị động):** testId 'dynamic-vergence' thiếu trong TEST_DISTANCE_GROUPS nên applyDistanceGroup() mặc định FAR (4m) thay vì NEAR (0.4m), độ lệch prism→mm tính gấp 10 lần (10Δ → 400mm thay vì 40mm). Nay thêm 'dynamic-vergence': 'NEAR' + chip 'Đo tại: 0.4 m', payload EMR ghi rõ 'Khoảng cách (m)': 0.4. Kiểm chứng độc lập: test:ui 106/106 PASS cả local lẫn dev (baseline 100/100, +6 check mới), audit:ui xanh cả 2 môi trường, mở lại ETDRS vẫn đúng 4m.

> **Cập nhật 2026-12-05 (sửa hồi quy chuột bảng hợp nhất):** display-fix dcd9472 chặn mọi mousedown trên `.va-chart-stage` làm chết chuột trái/phải/giữa của UniversalInput; nay chỉ chặn khi click nền trống (target ngoài `.va-optotype-glyph`), click trên chữ nổi lên document (trái→NEXT, phải→PREV, giữa→SHUFFLE). Kiểm chứng độc lập: test:ui local 99/100 + dev 100/100 (1 FAIL local là flake timing ở test Remote ETDRS, không liên quan, pass ở dev), khối Mouse 6/6 cả 2 môi trường, audit:ui xanh.

> **Cập nhật 2026-12-05 (remote cho bảng thị lực hợp nhất):** điện thoại điều khiển được bảng Xa/Gần (mirror đủ trường, nút "Đổi bảng" chuyển vòng bộ ký tự cùng thứ tự phím O, lệnh mới SET_OPTOTYPE trong whitelist rules). Sửa lỗi mirror Xa: host xác định workspace theo vùng đang hiển thị thật (không theo cờ toggle cũ) — giữ nguyên guard v2.1.1 (lobby therapeutic không game tuyệt đối không điều khiển ETDRS ngầm); điện thoại đánh giá lại supported/isVa khi mirror tới nên banner không hỗ trợ tự ẩn. test:ui 94/94 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ. Rules mới (SET_OPTOTYPE) cần publish qua Console sau commit.

> **Cập nhật 2026-12-05 (sửa thanh crowding theo chuẩn PEDIG ATS/Flom):** 4 thanh crowding thống nhất toàn app (gap 0.5H, dày 0.2H, dài 1.0H; left/right DỌC); khung chế độ 1 chữ thu về 2.6H; gap LEA/HOTV nhìn xa chuẩn hoá 1.0H. Auto BCVA Phase 2: start = P1, chỉ chạy khi P1 >= 0.20, dừng sớm khi xác nhận chênh 0.2 (ghi "≤ target", chỉ kết luận hiệu ứng đám đông), xác nhận đủ 3 lần đúng tại mức đích mới chốt dương tính; nút Start qua màn hình che mắt. EMR đọc được Phase 1 + trạng thái Crowding. Phím O đổi bộ ký tự (Xa+Gần); Auckland vào bảng Gần (đủ 7 bộ); menu đổi tên "Bảng thị lực xa/gần". test:ui 89/89 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ.

> **Cập nhật 2026-12-05 (sửa hiển thị bảng hợp nhất):** HUD kết quả lên thanh cố định dòng trên cùng (mẫu ETDRS), vùng chữ flex riêng không bị HUD/toolbar đè; toolbar quấn ổn định theo viewport (màn rộng 1 hàng, ≤768px 3 hàng, nút ≥44px ở 390); Space sau khi bấm nút toolbar vẫn đảo chữ; bỏ bấm nền trống nhảy dòng; nút "Snellen" từ chế độ 1 chữ chuyển đúng sang pyramid và giữ dòng; chữ 1 hàng dòng 1 không còn bị cắt ở mép trên 390; nút menu đầy đủ ở 390. test:ui 80/80 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ.

> **Cập nhật 2026-12-05 (gộp bảng thị lực):** 9 bảng thị lực thủ công (Snellen, Số, LEA, HOTV, Landolt C, Tumbling E, Auckland, LogMAR gần, LEA gần) gộp thành engine chung modules/va_chart_unified.js (tham số hoá optotype + cự ly + kiểu hiển thị); xoá 10 file (thêm distance_va.js dead code + alias etdrsChartFarVision). Menu Thị lực 14 → 7 mục (tổng 25), 7 testId cũ qua alias, ETDRS giữ riêng chuẩn Sloan. Mặc định bảng Xa = 1 hàng LogMAR (kiểu LogMAR giữ riêng, không trộn vào kim tự tháp Snellen). Sửa 2 lỗi hiển thị: căn giữa 1 ký tự + crowding bars, SVG bảng Gần có width/height pixel tuyệt đối. sw.js cache v12. test:ui 73/73 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ.

> **Cập nhật 2026-12-04 (v2.1.1):** Remote M1 (Hứng hạt) bằng điện thoại: bảng giám sát + tạm dừng/tắt tiếng/dừng-lưu, mirror throttle 1000ms, không kéo paddle. Fix-001 sau review Hydrogen (BLOCK): sảnh Huấn luyện/M2–M13 không còn fallback về ETDRS, _notifyMirror({immediate}) để gameOver không bị nuốt khi đạt 30 điểm, thoát M1 về Lobby cập nhật mirror, MUTE khi gameOver trả ok:false, banner sảnh/bài chưa hỗ trợ. Rules đã publish 04/12 (thêm PAUSE/MUTE/STOP_AND_SAVE). test:ui 64/64 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ.

> **Cập nhật 2026-12-01 (v2.1.0):** Remote ETDRS bằng điện thoại (QR + Firestore signaling, mirror hàng/chữ, điều khiển qua UniversalInput, room 2h, ẩn danh). Fix-001 sau review Hydrogen: khóa ngay khi bị từ chối, TTL QR 5 phút, mirror chờ render xong, nút Ngắt gửi DISCONNECT, tự đóng room 30 phút không lệnh. Rules đã publish 11:42 01/12; TTL bật sau phòng thật đầu tiên. test:ui 50/50 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ, Hydrogen APPROVE, không P0.

> **Cập nhật 2026-11-30 (v2.0.0):** Pilot ETDRS + M1 Hứng hạt làm lại theo spec v2.0.0 — Sloan 10 chữ, dừng khi sai 2 chữ/dòng, tính điểm letter-by-letter, staircase Hess (trúng +5% tương phản mắt lành), tiêu chí ĐẠT duy nhất >=80%, khoảng cách Nhìn Xa 4m, Dashboard vẽ Decimal. test:ui 37/37 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ, Hydrogen re-review APPROVE.

> **Cập nhật 2026-10-23:** Đã thực thi 15 task góp ý của Argon. Xem mục **“NHẬT KÝ THỰC THI GÓP Ý ARGON”** ở cuối file và **“TỔNG HỢP CUỐI”** để biết trạng thái từng task, điểm đồng thuận/phản biện, bug phát hiện thêm và việc cần Argon/bác sĩ xử lý.

## Project Overview

Hệ thống Mini-EMR cho phòng khám nhãn khoa — ứng dụng web đơn trang (SPA) hỗ trợ quản lý phiên khám, lưu trữ hồ sơ offline, và chạy 30+ bài test thị lực chuẩn lâm sàng.

- **Frontend**: Vanilla JavaScript (ES6+ Modules), HTML5 Canvas, WebGL, SVG
- **Storage**: `localStorage` cho cài đặt, calibration, và EMR history (tối đa 200 bản ghi)
- **Architecture**: Module-based với dynamic imports, Global Event Delegation

### Mục tiêu dự án
Xây dựng công cụ đo thị lực kỹ thuật số chính xác, hoạt động offline, hỗ trợ đa nền tảng cho bác sĩ nhãn khoa.

---

## Version History

### ✅ V1.0 — STABLE (Đã hoàn thành)

#### Quản lý phiên khám (Exam Session Management)
- [x] Khởi tạo luồng nhập liệu bệnh nhân (Start Exam Modal)
- [x] Tự động tính tuổi từ năm sinh (`patientAge = currentYear - patientYOB`)
- [x] Hỗ trợ chế độ "Khám ẩn danh" (Anonymous mode)
- [x] Auto-save phiên khám vào `localStorage` (key: `vision_therapy_active_session`)
- [x] Khôi phục phiên khám sau khi reload/trang bị tắt nhầm
- [x] Enter fullscreen mode tự động khi bắt đầu khám
- [x] Keyboard shortcut `Ctrl+Space` / `F2` để lưu kết quả nhanh

#### Quản lý hồ sơ & Lịch sử (EMR History Viewer)
- [x] Lưu trữ bệnh án offline vào `localStorage` (key: `vision_emr_history_v1`)
- [x] Tối đa 200 bản ghi, tự động xóa bản ghi cũ nhất
- [x] Tìm kiếm bệnh nhân theo tên (real-time search filter)
- [x] Hiển thị thông tin: Ngày khám, Tên, Năm sinh (tuổi), Thao tác
- [x] Xem chi tiết kết quả từ lịch sử (View Report Modal)
- [x] Xuất dữ liệu ra PDF (sử dụng `html2pdf.js`)
- [x] Xuất dữ liệu ra Excel/CSV (UTF-8 BOM, key: `btn-export-csv`)

#### Giao diện Cài đặt Phòng khám (Clinic Settings)
- [x] Tự động sinh DOM cho Modal cài đặt (tránh lỗi sập UI)
- [x] Quản lý thông tin định danh: Tên phòng khám, Tên bác sĩ, Địa chỉ
- [x] Upload và quản lý Logo phòng khám (tự động nén qua Canvas)
- [x] Live Preview logo trong header báo cáo
- [x] Sử dụng Global Event Delegation đảm bảo nút Settings luôn hoạt động
- [x] Lưu cài đặt vào `localStorage` (key: `vision_clinic_settings`)

#### Hệ thống Hiệu chuẩn Kính lọc (Crosstalk Cancellation)
- [x] Bảng chọn màu động trong Modal Cài đặt:
  - 8 mức độ Đỏ: `#FF4D4D` → `#FFF0F0` (từ đậm đến nhạt)
  - 8 mức độ Lục Lam: `#4DFFFF` → `#F0FFFF` (từ đậm đến nhạt)
- [x] Lưu màu cá nhân hóa vào `localStorage` (key: `vision_color_calibration`)
- [x] Áp dụng vào biến toàn cục `window.__anaglyphColors`
- [x] Thiết lập CSS Custom Properties: `--calibrated-red`, `--calibrated-cyan`
- [x] Mã màu dự phòng an toàn (Fallback): `#FF4D4D` (Đỏ) và `#4DFFFF` (Lục Lam)
- [x] Hàm `window.refreshTestViews()` tự động re-render các bài test khi đổi màu

#### Các bài test đã tích hợp sẵn dynamic color
- [x] Schober Test (Heterophoria) — Canvas 2D render
- [x] Worth 4 Dot — SVG DOM render
- [x] Stereo Anaglyph (Random-Dot Stereogram) — WebGL RDS
- [x] Dynamic Vergence — Dual-layer CSS compositing
- [x] Dynamic Fixation — Animated fixation target

---

### 🔄 V1.1 — TODO (Sẽ làm với Model Pro)

#### Đồng bộ hóa màu động vào tất cả bài test (Crosstalk Color Sync)

**Mục tiêu**: Thay thế toàn bộ mã màu hardcode (`#FF0000`, `#00FFFF`, v.v.) bằng biến động `window.__anaglyphColors`.

##### Bước 1: Quét và thay thế hardcode colors
- [ ] Quét tất cả file `modules/*.js` tìm string pattern `#FF0000`, `#00FFFF`, `rgb\(255,0,0\)`, `rgb\(0,255,255\)`
- [ ] Thay thế bằng hàm fallback an toàn:
  ```javascript
  // Chuẩn fallback: dùng màu đã hiệu chuẩn, nếu không có thì dùng màu mặc định
  const RED   = window.__anaglyphColors?.red   || '#FF4D4D';
  const CYAN  = window.__anaglyphColors?.cyan  || '#4DFFFF';
  ```
- [ ] Ưu tiên thay thế trong các module sau:
  - [`modules/schober_test.js`](modules/schober_test.js) — Schober Heterophoria
  - [`modules/worth4dot.js`](modules/worth4dot.js) — Worth 4 Dot
  - [`modules/stereo_anaglyph.js`](modules/stereo_anaglyph.js) — Stereo Random-Dot
  - [`modules/dynamic_vergence.js`](modules/dynamic_vergence.js) — Dynamic Vergence
  - [`modules/dynamic_fixation.js`](modules/dynamic_fixation.js) — Dynamic Fixation
  - [`modules/crosstalk.js`](modules/crosstalk.js) — Crosstalk compensation matrix

##### Bước 2: Xây dựng hàm `refreshTestViews()` mở rộng
- [ ] Mở rộng hàm `window.refreshTestViews()` (đã có trong [`js/exam_session_manager.js:463-496`](js/exam_session_manager.js:463))
- [ ] Thêm logic gọi lại `render()` hoặc `init()` của từng module đang active
- [ ] Đảm bảo re-render xảy ra ngay khi người dùng bấm "Lưu cấu hình" trong Clinic Settings
- [ ] Thêm debounce (300ms) để tránh re-render quá nhiều lần

```javascript
// Pseudocode cho refreshTestViews() mở rộng
window.refreshTestViews = function() {
    // Lấy màu mới từ CSS variables
    const styles = getComputedStyle(document.documentElement);
    const red   = styles.getPropertyValue('--calibrated-red').trim() || '#FF4D4D';
    const cyan  = styles.getPropertyValue('--calibrated-cyan').trim() || '#4DFFFF';

    // Schober Test
    const schoberCanvas = document.getElementById('schober-canvas');
    if (schoberCanvas && schoberCanvas.offsetParent !== null && typeof SchoberTestRender === 'function') {
        SchoberTestRender(red, cyan);
    }

    // Worth 4 Dot
    const worthSvg = document.querySelector('.worth4dot-svg');
    if (worthSvg && typeof Worth4DotRender === 'function') {
        Worth4DotRender(red, cyan);
    }

    // Stereo Anaglyph
    const stereoCanvas = document.getElementById('stereo-canvas');
    if (stereoCanvas && stereoCanvas.offsetParent !== null && typeof StereoAnaglyphRefresh === 'function') {
        StereoAnaglyphRefresh(red, cyan);
    }

    // Dynamic Vergence
    const redLayer = document.getElementById('dv-red-layer');
    const cyanLayer = document.getElementById('dv-cyan-layer');
    if (redLayer && cyanLayer && typeof DynamicVergenceRefresh === 'function') {
        DynamicVergenceRefresh(red, cyan);
    }

    // Dynamic Fixation
    const dfContainer = document.getElementById('dynamic-fixation-container');
    if (dfContainer && dfContainer.offsetParent !== null && typeof DynamicFixationRefresh === 'function') {
        DynamicFixationRefresh(red, cyan);
    }

    console.log('[refreshTestViews] All active test views refreshed.');
};
```

##### Bước 3: Tích hợp vào saveClinicSettings()
- [ ] Đảm bảo `saveClinicSettings()` trong [`js/exam_session_manager.js:1901-1940`](js/exam_session_manager.js:1901) gọi `refreshTestViews()` SAU KHI cập nhật `window.__anaglyphColors`
- [ ] Thêm toast notification "Đã cập nhật màu cho tất cả bài test"

##### Bước 4: Testing
- [ ] Verify mỗi bài test hiển thị đúng màu sau khi đổi trong Settings
- [ ] Kiểm tra không còn hardcode color nào trong 6 module mục tiêu
- [ ] Test trên trình duyệt Chrome, Firefox, Edge

---

## System Architecture

### Directory Structure
```
vision-therapy-webapp/
├── index.html              # Entry point
├── css/                   # Stylesheets
│   ├── style.css         # Main styles
│   └── credit_card_calibration.css
├── js/                   # Core JavaScript
│   ├── main.js          # Application entry & state management
│   ├── controller.js    # UniversalInput (keyboard/mouse/touch)
│   ├── calibration.js   # Display calibration & PPI calculation
│   ├── settings.js      # Display presets management
│   ├── exam_session_manager.js  # V1.0: Exam session, EMR history, Clinic settings
│   └── credit_card_calibration.js
├── modules/              # Test modules (30+ modules)
│   ├── schober_test.js      # V1.1 target: hardcode color sync
│   ├── worth4dot.js         # V1.1 target: hardcode color sync
│   ├── stereo_anaglyph.js   # V1.1 target: hardcode color sync
│   ├── dynamic_vergence.js  # V1.1 target: hardcode color sync
│   ├── dynamic_fixation.js  # V1.1 target: hardcode color sync
│   ├── crosstalk.js         # V1.1 target: hardcode color sync
│   └── ... (24+ more modules)
├── generated/            # Generated optotype assets
└── neuro_ophthalmology/ # Python module (separate)
```

---

## Data Flow Analysis

### Vision Testing Workflow

```mermaid
graph TD
    A[User opens app] --> B[Load index.html]
    B --> C[Initialize exam_session_manager.js]
    C --> D[Load color calibration from localStorage]
    D --> E[Apply window.__anaglyphColors + CSS vars]
    E --> F[Display sidebar menu]
    F --> G{User selects test}
    G --> H[main.js: loadTest]
    H --> I[Call module.render]
    I --> J[Module uses dynamic colors or hardcoded?]
    J -->|V1.0: Partial| K[Schober, W4D, Stereo use dynamic]
    J -->|V1.1: All| L[All modules use window.__anaglyphColors]
    K --> M[Display on display-board]
    L --> M
    M --> N[Wait for user input]
    N --> O[controller.js: UniversalInput]
    O --> P[Dispatch visionTestCompleted event]
    P --> Q[exam_session_manager: saveResults]
    Q --> R[Auto-save to localStorage]
    R --> S[Show toast notification]
```

### Color Calibration Flow

```mermaid
graph LR
    A[User opens Settings Modal] --> B[Load palette from localStorage]
    B --> C[Display 8 Red + 8 Cyan swatches]
    C --> D[User clicks swatch]
    D --> E[Update active state on swatch]
    E --> F[User clicks Save]
    F --> G[Save to localStorage: vision_color_calibration]
    G --> H[Update window.__anaglyphColors]
    H --> I[Set CSS --calibrated-red, --calibrated-cyan]
    I --> J[Call refreshTestViews]
    J --> K[Re-render all active test modules]
```

---

## Current Status Analysis

### Completed Modules (V1.0 Stable)

#### Core Framework
- [x] **State Management** ([`js/main.js`](js/main.js)) - Centralized state with history stack
- [x] **Module Registry** ([`js/main.js`](js/main.js)) - Dynamic test loading system
- [x] **Universal Input Controller** ([`js/controller.js`](js/controller.js)) - Keyboard/mouse/touch support
- [x] **Display Calibration** ([`js/calibration.js`](js/calibration.js)) - PPI calculation, distance setting
- [x] **Credit Card Calibration** ([`js/credit_card_calibration.js`](js/credit_card_calibration.js)) - Physical calibration
- [x] **Settings Management** ([`js/settings.js`](js/settings.js)) - Display presets (Standard, High Contrast, Low Glare)

#### Exam Session Manager (V1.0 New)
- [x] **Exam Session Management** ([`js/exam_session_manager.js`](js/exam_session_manager.js)) - Patient intake, auto-age calculation, session persistence
- [x] **EMR History Viewer** ([`js/exam_session_manager.js`](js/exam_session_manager.js)) - Search, view, PDF export, CSV/Excel export
- [x] **Clinic Settings Modal** ([`js/exam_session_manager.js`](js/exam_session_manager.js)) - Dynamic DOM generation, logo upload, live preview
- [x] **Crosstalk Color Calibration** ([`js/exam_session_manager.js`](js/exam_session_manager.js)) - 8-shade palette, localStorage persistence, CSS variable injection
- [x] **Global refreshTestViews()** ([`js/exam_session_manager.js:463-496`](js/exam_session_manager.js:463)) - Re-render active tests after color change

#### Vision Test Modules (Far)
- [x] **ETDRS Chart** ([`modules/etdrs_chart.js`](modules/etdrs_chart.js))
- [x] **Snellen Chart** ([`modules/snellen_chart.js`](modules/snellen_chart.js))
- [x] **LEA Symbols** ([`modules/lea_symbols.js`](modules/lea_symbols.js))
- [x] **Landolt C** ([`modules/landolt_c.js`](modules/landolt_c.js))
- [x] **Tumbling E** ([`modules/tumbling_e.js`](modules/tumbling_e.js))
- [x] **HOTV** ([`modules/hotv.js`](modules/hotv.js))
- [x] **Numbers Chart** ([`modules/number_chart.js`](modules/number_chart.js))
- [x] **Auckland LogMAR** ([`modules/auckland_logmar.js`](modules/auckland_logmar.js))

#### Vision Test Modules (Near)
- [x] **Near LogMAR** ([`modules/near_logmar.js`](modules/near_logmar.js))
- [x] **Near N-point** ([`modules/near_npoint.js`](modules/near_npoint.js))
- [x] **Near LEA** ([`modules/near_lea.js`](modules/near_lea.js))

#### Specialized Tests
- [x] **Worth 4 Dot** ([`modules/worth4dot.js`](modules/worth4dot.js)) - Binocular vision (dynamic color ready)
- [x] **Duochrome Test** ([`modules/duochrome_test.js`](modules/duochrome_test.js))
- [x] **Red Desaturation** ([`modules/red_desat.js`](modules/red_desat.js))
- [x] **Astigmatism** ([`modules/astigmatism.js`](modules/astigmatism.js))
- [x] **JCC Simulation** ([`modules/astigmatism_jcc.js`](modules/astigmatism_jcc.js))
- [x] **Neuro OKN** ([`modules/neuro_okn.js`](modules/neuro_okn.js))
- [x] **Crosstalk** ([`modules/crosstalk.js`](modules/crosstalk.js)) - LCD/LED channel compensation
- [x] **Stereo Random-Dot (Anaglyph)** ([`modules/stereo_anaglyph.js`](modules/stereo_anaglyph.js)) - WebGL RDS (dynamic color ready)
- [x] **Schober Test** ([`modules/schober_test.js`](modules/schober_test.js)) - Heterophoria (dynamic color ready)
- [x] **Dynamic Vergence** ([`modules/dynamic_vergence.js`](modules/dynamic_vergence.js)) - Fusional vergence (dynamic color ready)
- [x] **Dynamic Fixation** ([`modules/dynamic_fixation.js`](modules/dynamic_fixation.js)) - Central fixation target (dynamic color ready)

#### Retina/Color Vision
- [x] **Amsler Grid** (in [`modules/retina_subs.js`](modules/retina_subs.js))
- [x] **Ishihara Test** (in [`modules/retina_subs.js`](modules/retina_subs.js))
- [x] **Pelli-Robson** (in [`modules/retina_subs.js`](modules/retina_subs.js))

---

## Actionable Tasks

### Phase 1: V1.0 — STABLE (Hoàn thành)
- [x] Quản lý phiên khám với auto-save và khôi phục
- [x] EMR History Viewer với tìm kiếm, PDF, CSV export
- [x] Clinic Settings Modal với dynamic DOM và logo upload
- [x] Crosstalk Color Calibration với 8-shade palette
- [x] refreshTestViews() cơ bản cho 5 module chính

### Phase 2: V1.1 — Color Sync (TODO)
- [ ] Quét và thay thế hardcode colors trong 6 module mục tiêu
- [ ] Mở rộng `refreshTestViews()` với parameter truyền màu động
- [ ] Tích hợp vào `saveClinicSettings()` với debounce
- [ ] Testing cross-browser

### Phase 3: Tương lai (Backlog)
- [ ] Patient Management System đầy đủ (CRUD operations)
- [ ] Progress Tracking & Charts (Chart.js)
- [ ] Multi-language Support (i18n)
- [ ] PWA Support (Service Worker, Manifest)
- [ ] Unit Tests (Jest/Mocha)
- [ ] Cross-browser Compatibility Testing

---

## Constraints & Considerations

### Technical Constraints
1. **Client-side Only**: Không có backend, giới hạn localStorage ~5-10MB
2. **Browser Compatibility**: Yêu cầu ES6 Modules, SVG rendering phụ thuộc browser
3. **Display Calibration Dependency**: Độ chính xác phụ thuộc vào hiệu chuẩn màn hình

### Clinical Constraints
1. **Not for Self-Diagnosis**: Chỉ hỗ trợ bác sĩ, không thay thế chẩn đoán y khoa
2. **Environmental Factors**: Cần điều kiện ánh sáng chuẩn khi đo
3. **Data Privacy**: Tuân thủ quy định bảo vệ dữ liệu y tế

---

## Appendix: Key File References

| Component | File | Key Lines |
|-----------|------|-----------|
| Exam Session Manager | [`js/exam_session_manager.js`](js/exam_session_manager.js) | Full file (2464 lines) |
| Color Calibration | [`js/exam_session_manager.js:24-30`](js/exam_session_manager.js:24) | Palettes definition |
| refreshTestViews() | [`js/exam_session_manager.js:463-496`](js/exam_session_manager.js:463) | Re-render logic |
| saveClinicSettings() | [`js/exam_session_manager.js:1901-1940`](js/exam_session_manager.js:1901) | Save + refresh call |
| Display Settings | [`js/settings.js`](js/settings.js) | Display presets |
| Crosstalk Module | [`modules/crosstalk.js`](modules/crosstalk.js) | Compensation matrix |
| Schober Test | [`modules/schober_test.js`](modules/schober_test.js) | V1.1 target |
| Worth 4 Dot | [`modules/worth4dot.js`](modules/worth4dot.js) | V1.1 target |
| Stereo Anaglyph | [`modules/stereo_anaglyph.js`](modules/stereo_anaglyph.js) | V1.1 target |

---

**Last Updated**: 2026-08-12
**Version**: 1.0 (Stable) → Preparing 1.1 (Color Sync)
**Author**: ZooCode AI Architect

---

# NHẬT KÝ THỰC THI GÓP Ý ARGON (improved_plan.md)

> Quy ước: mỗi task ghi rõ **Đánh giá**, **Đồng thuận / Phản biện**, **Thay đổi**, **Kiểm chứng**, **Bug phát hiện thêm**, **Đề xuất tiếp**.
> Môi trường kiểm chứng: Chromium headless (Playwright), server tĩnh `python3 -m http.server`.

## TASK-01 [P0] — Đồng bộ `pxPerMm` toàn cục

**Đánh giá:** Lỗi có thật, tái hiện được 100%.
- Mở modal Thẻ tín dụng → bấm "Đóng & Hoàn tất" ngay (không kéo slider): `localStorage` không có `vision-therapy-cc-pxpermm`, `window.__calibrator.pxPerMm = 0`, `isCalibrationValid() = false`.
- Trước khi sửa, sau khi qua cổng hiệu chuẩn và lưu, bài test được yêu cầu **không tự mở** (phải bấm lại menu).

**Quan điểm:** **ĐỒNG THUẬN** hướng sửa, có điều chỉnh:
1. Không thêm trường `_pxPerMm` cho `DisplayCalibrator` (hiện chỉ có `pxPerMm`/`ppi`); thêm `reloadFromStorage()` + `isCalibrated()` đọc đúng `SettingsStore` (có fallback cookie), không chỉ `localStorage`.
2. **Không đồng thuận** với việc `reloadFromStorage()` tự ghi đè `distanceM` từ key legacy: sẽ phá cơ chế tách khoảng cách Xa/Gần đang active. Chỉ đồng bộ `pxPerMm`/`ppi`; khoảng cách do `loadDistanceSettings()` quản lý.
3. Bổ sung save-on-confirm cho nút "Đóng & Hoàn tất" (đúng ca lỗi), nhưng nút X/ESC/click nền **không** tự lưu giá trị 400 px mặc định — tránh tạo hiệu chuẩn giả nếu người dùng mở modal rồi huỷ.
4. Helper dùng chung `getValidPxPerMm()` export từ `js/calibration.js` thay vì copy hàm ở từng module.

**Thay đổi:**
- `js/calibration.js`: thêm `reloadFromStorage()`, `isCalibrated()`, export `getValidPxPerMm()`.
- `js/credit_card_calibration.js`: thêm callback `onSave`/`onClose`; `_confirmAndClose()` luôn lưu giá trị slider; `_saveAndSync()` gọi `reloadFromStorage()` và phát cả `app:calibration_updated` + `calibration:updated`.
- `js/main.js`: cổng hiệu chuẩn ghi nhớ bài test đang chờ (`window.__afterCalibration`), lưu xong mở đúng bài đó; ccCal nhận `onSave`/`onClose`.
- `modules/schober_test.js`, `modules/dynamic_vergence.js`: dùng `getValidPxPerMm()`; màn hình cảnh báo có nút **"▶ Hiệu chỉnh ngay"** và **"← Đóng (ESC)"**; dọn listener ESC khi cleanup.
- `modules/etdrs_chart.js`: thêm render token + `cleanup()` chống race async (xem mục bug).

**Kiểm chứng (Playwright):**
- Lưu mặc định 400 px → `pxPerMm = 4.6729`, `ppi = 118.69`, `isCalibrationValid() = true`.
- Mở Schober ngay sau lưu: render đủ sidebar, không còn popup cảnh báo.
- F5: px/mm giữ nguyên, Schober vẫn mở bình thường.
- Luồng cổng hiệu chuẩn: bấm "Hiệu chỉnh ngay" → lưu → **tự mở Schober** (`currentTest = schober-heterophoria`, sidebar hiển thị).
- Không có lỗi console nghiêm trọng.

**Bug phát hiện thêm (đã sửa):** `modules/etdrs_chart.js` render bất đồng bộ. Khi `app:calibration_updated` render lại ETDRS trong lúc cổng hiệu chuẩn đang mở, promise cũ resolve sau và **ghi đè `#display-board`** lên bài Schober vừa mở (sidebar biến mất, board rỗng/SVG ETDRS). Đã thêm `_renderToken` + kiểm tra token sau `await`, và `cleanup()` tăng token.

**Đề xuất tiếp:** Rà các module render async khác (Ishihara/Pelli tải ảnh) áp cùng cơ chế token để tránh ghi đè chéo khi đổi bài nhanh.

## TASK-02 [P0] — Modal trắng khi "Hiệu chỉnh ngay" từ Phác đồ Nhược thị

**Đánh giá:** Lỗi có thật nhưng **nguyên nhân khác mô tả của Argon**.
- `therapeutic_menu_controller.js` không tự dựng modal rỗng; dialog do `BinocularGameEngine` hiển thị.
- Nguyên nhân thật: `_startFullscreenGame()` gọi `requestFullscreen(#workspace-therapeutic)` **trước**, rồi mới khởi tạo game. Khi thiếu hiệu chuẩn, dialog/CC modal được append vào `body` — nằm **ngoài fullscreen element** nên bị trình duyệt ẩn/không nhận click. Người dùng chỉ thấy nền trắng.
- Nguyên nhân phụ: `.cc-modal-overlay` có `z-index: 2000`, thấp hơn Lobby (2147483000) và global dialog (2147483001), nên khi Lobby còn mở, modal thẻ tín dụng bị che.

**Quan điểm:** **ĐỒNG THUẬN** mục tiêu (bấm Hiệu chỉnh phải mở modal đầy đủ và quay lại bài tập), **KHÔNG ĐỒNG THUẬN** cách sửa "import CreditCardCalibrator rồi new instance trong controller" vì tạo instance thứ hai, mất callback `onSave` của main. Thay vào đó:
1. Preflight hiệu chuẩn **trước** `requestFullscreen`: hiện dialog khi app còn ở cửa sổ thường → click được.
2. Nâng `z-index` modal CC lên trên Lobby/dialog.
3. Lưu xong tự chạy lại đúng bài tập với `config` đã chọn (không chỉ mở lại Lobby).

**Thay đổi:**
- `modules/therapeutic_menu_controller.js`: thêm `_hasRequiredCalibration()`; preflight trước fullscreen; `window.__afterCalibration = () => this._startFullscreenGame(module, config)`; giữ fallback trong catch `CALIBRATION_REQUIRED` (mở lại Lobby nếu engine vẫn chặn).
- `css/credit_card_calibration.css`: `.cc-modal-overlay { z-index: 2147483600; }`.

**Kiểm chứng (Playwright, phiên ẩn danh + protocol Nhược thị):**
- Bấm BẮT ĐẦU TẬP khi chưa hiệu chuẩn → dialog "Bắt buộc hiệu chuẩn trước khi tập" hiện và **click được**.
- Bấm "▶ Hiệu chỉnh ngay" → modal thẻ tín dụng hiển thị (z-index 2147483600, `elementFromPoint` trả về modal), nhập/xác nhận được.
- Lưu → modal đóng, tự khởi chạy `CatchGame` (canvas có, `currentGame = CatchGame`), không còn màn hình trắng.
- Không có lỗi console nghiêm trọng.

**Bug phát hiện thêm:** Fullscreen API che dialog/modal nằm ngoài fullscreen element — cùng lớp lỗi có thể ảnh hưởng mọi dialog phát sinh trong game. Đã xử lý ca hiệu chuẩn; đề xuất tiếp: mọi dialog khẩn cấp trong game nên append vào `workspace-therapeutic` hoặc thoát fullscreen trước khi hiện.

## TASK-03 [P0] — Bảng "Chữ số (0–9)" hiển thị chữ cái

**Đánh giá:** **KHÔNG tái hiện được lỗi Argon mô tả.**
- `modules/drthe_optotype_loader.js` hiện **không** fallback sang Sloan; khi lỗi chỉ trả chuỗi rỗng.
- 10 file `generated/drthe_optotype/numbers/0.svg … 9.svg` tồn tại, có `<g id="optotype">` + `<path>`; render thực tế ra đúng chữ số 0–9 (đã chụp ảnh 2 phần của bảng).
- Module hiện chỉ có 2 phần (nửa trên/nửa dưới), không có các chế độ "1 dòng / 1 ký tự / Crowding" như mô tả.

**Quan điểm:** **KHÔNG ĐỒNG THUẬN** với mô tả "fallback sang Z,T,R,K,N" (không có trong code hiện tại). **ĐỒNG THUẬN** với mục tiêu phòng ngừa: nếu file số hỏng/mất, bảng số không được để ô trống hoặc rơi sang chữ cái. Đã bổ sung fallback vector số nội bộ.

**Thay đổi:**
- `modules/optotype_paths.js`: thêm `NUMBER_PATHS` 0–9 (7 đoạn, viewBox 500×500, nét tròn).
- `modules/drthe_optotype_loader.js`: `builtinFallback('numbers', name)`; dùng khi fetch lỗi **hoặc** SVG không trích được `<path>`; không bao giờ trả chữ Sloan.
- `modules/number_chart.js`: thêm `_renderToken` + `cleanup()` chống race async (cùng lớp bug ETDRS).

**Kiểm chứng (Playwright):**
- Bình thường: 15 path số, không có path Sloan, ảnh chụp hiển thị đúng 0–9.
- Chặn toàn bộ request `numbers/*.svg` (giả lập mất asset): vẫn render 15 path, 11 path mang hình học fallback, **0 path Sloan**; ảnh chụp hiển thị đủ chữ số.
- Không lỗi console.

**Đề xuất tiếp:** Nếu cần các chế độ "1 dòng / 1 ký tự / Crowding" như Argon nêu, phải bổ sung tính năng mới (không phải bug fix) — nên tách thành task riêng.

## TASK-04 [P0] — Điều khiển Auto Contrast E (bàn phím / GS10 / nút màn hình)

**Đánh giá:** **ĐỒNG THUẬN một phần.**
- Module **đã có** listener `keydown` trên `document`, đã xử lý 4 phím mũi tên → mô tả "mất focus, không nghe phím" không đúng hoàn toàn.
- Nhưng có lỗi thật:
  1. `main.js`/`UniversalInput` cũng nghe 4 phím + Space + Backspace. Space bị hiểu là `SHUFFLE` → `renderStep()` → module `render()` **reset toàn bộ staircase**; Backspace bị hiểu là BACK → thoát bài.
  2. Không có phím/nút "Không nhìn thấy (Blank)".
  3. Không có cụm D-Pad trên màn hình cho GS10/cảm ứng.
  4. Nút "▶ Bắt đầu" nhảy thẳng vào đo, bỏ qua màn hình che mắt (không nhất quán với phím Enter vốn vào màn hình prep).

**Quan điểm:** **ĐỒNG THUẬN** bổ sung điều khiển; **PHẢN BIỆN** cách chỉ "thêm listener window" vì sẽ tiếp tục xung đột với UniversalInput. Cần tạm khóa UniversalInput trong thời gian module tự xử lý phím, và tự phát `app:back` cho ESC.

**Thay đổi:**
- `modules/auto_contrast_e.js`:
  - `render()` gọi `universalInput.suspend()`; `cleanup()` resume.
  - Keydown chuyển sang **capture phase**, `stopImmediatePropagation` cho phím module đã xử lý.
  - Thêm `Space` / `0` / `Backspace` = "Không nhìn thấy" (tính là trả lời sai tại mức hiện tại).
  - Thêm ESC → phát `app:back` (vì UniversalInput đang suspend).
  - Thêm cụm 4 nút hướng + nút "Không nhìn thấy" ở đáy màn hình, nền trắng mờ dịu, `min-width/height` đủ lớn cho GS10, `tabindex=-1` để không cướp focus.
  - Nút "Bắt đầu" → màn hình che mắt OD (thống nhất với Enter).
- `js/main.js`: `back()` gọi `cleanup()` module đang rời (trước đây bỏ qua → listener/loop cũ sống sót, UniversalInput có thể bị kẹt suspend).

**Kiểm chứng (Playwright):**
- Có đủ 4 nút hướng + nút Blank; kích thước hiển thị đúng.
- Space khi đang đo: giữ `state = test_od`, **không reset** staircase, không đổi bài.
- Click D-Pad: ghi nhận đúng hướng, LogCS tăng/giảm theo đáp án.
- Hoàn thành trọn OD + OS bằng bàn phím: kết quả `OD 1.80`, `OS 1.80`, state `done`.
- Không lỗi console.

**Đề xuất tiếp:** Các module `customControls` khác (auto_distance_va, auto_BCVA, hiding_heidi…) cũng nên suspend UniversalInput tương tự để tránh Space/Backspace tác động kép; nên làm thành task riêng có kiểm thử từng module.

## TASK-05 [P1] — Bù màu Đỏ – Xanh trên nền trắng (Gamma, multiply, nhãn W4D)

**Đánh giá:** Nhiều điểm Argon nêu **đã có sẵn** hoặc **không đúng với code hiện tại**:
1. **Lưu/khôi phục màu sau F5: ĐÃ HOẠT ĐỘNG.** `exam_session_manager.loadColorCalibration()` chạy khi init, đọc `vision_color_calibration` qua `SettingsStore` (có cookie dự phòng), gán `window.__anaglyphColors` + CSS vars. Kiểm chứng: đặt `#AA2222/#22AAAA`, F5 → Worth 4 Dot render đúng `#22AAAA/#AA2222/#AA2222/#000000`.
2. **`modules/crosstalk_calibration.js` KHÔNG TỒN TẠI.** UI hiệu chuẩn màu nằm trong `js/exam_session_manager.js`.
3. **`rds_therapy_game.js` ĐÃ dùng `globalCompositeOperation = 'multiply'`** cho lớp noise đỏ; `stereo_anaglyph.js` là WebGL một pass, shader tự tổ hợp 2 mắt (`vec4(r_val, gb_val, gb_val, 1)`) nên không có "pixel occlusion". `worth4dot.js` vẽ 4 hình rời nhau, không chồng lấn; `dynamic_vergence.js` đã dùng CSS `mix-blend-mode: multiply`.
4. **Công thức gamma Argon ghi $\gamma \approx 2.2$ là xấp xỉ thô.** sRGB thực tế là đường cong mảnh (linear below 0.04045, power 2.4 above). Nếu đã làm thì nên làm đúng chuẩn sRGB.

**Quan điểm:** **ĐỒNG THUẬN** mục tiêu đồng bộ màu + nhãn lâm sàng; **KHÔNG ĐỒNG THUẬN** việc thêm multiply lần nữa (đã có, thêm sẽ làm tối sai) và **KHÔNG ĐỒNG THUẬN** công thức gamma xấp xỉ 2.2. Đã:
- Tập trung hàm `loadAnaglyphColors()` vào `modules/crosstalk.js` (SettingsStore + CSS vars + `both/bg`), gọi sớm trong `main.js`; exam_session_manager gọi lại sau khi lưu màu.
- Viết lại `compensate()` theo **linear-light sRGB chuẩn** (giữ `{linear:false}` để so sánh/tương thích), thay vì áp ma trận trực tiếp trên sRGB.
- Sửa nhãn Worth 4 Dot cho đúng bản chất: **OD = hình trên, OS = 2 hình bên, cả 2 = hình dưới**; ức chế OD → 3 hình (mất trên); ức chế OS → 2 hình (mất 2 bên). Bỏ chữ "3 hình xanh / 2 hình đỏ" dễ gây hiểu sai.

**Thay đổi:**
- `modules/crosstalk.js`: `ANAGLYPH_STORAGE_KEY`, `DEFAULT_ANAGLYPH`, `loadAnaglyphColors()`; `compensate()` chuyển sang linear-light.
- `js/main.js`: import + gọi `loadAnaglyphColors()` khi init; bỏ đoạn đọc localStorage rời rạc.
- `js/exam_session_manager.js`: sau khi lưu màu gọi `window.loadAnaglyphColors()` (2 luồng lưu).
- `modules/worth4dot.js`: nhãn kết quả + dòng giải thích vị trí hình.

**Kiểm chứng:**
- F5 với màu tuỳ chỉnh → `window.__anaglyphColors` đủ `{red, cyan, both, bg}`, CSS vars đúng, Worth 4 Dot dùng đúng màu.
- `compensate()`: đỏ thuần vẫn `#ff0000`; trắng → `#f9f6ff`; xám 128 → `#7d7b80` (khác math tuyến tính cũ, đúng hướng bù vật lý).
- Nhãn W4D mới hiển thị đúng.
- Không sửa cơ chế nền trắng `#FFFFFF` của bất kỳ module nào.

**Đề xuất tiếp:**
- Nếu muốn "chống crosstalk" thực sự trên từng TV, cần đo hệ số kRG/kGR bằng ảnh chụp qua kính + colorimeter; hiện `CROSSTALK` là hằng số 0.06/0.08 và `compensate()` chưa được nối vào pipeline render. Không nên bật mặc định khi chưa đo.
- `saveClinicSettings()` đang fallback `#FF0000/#00FFFF` nếu không tìm thấy swatch active — nên đổi về `#FF4D4D/#4DFFFF` để không phá màu đã hiệu chuẩn.

## TASK-06 [P1] — Chuẩn hóa điều khiển GS10 (D-Pad, Air Mouse, Android Back)

**Đánh giá:** **ĐỒNG THUẬN** phần lớn.
- Lỗi gộp hướng là thật: `ArrowRight/Down → NEXT`, `ArrowLeft/Up → PREV`; không có sự kiện hướng riêng.
- `keyCode 123` chỉ phát NEXT, chưa phát OK; chưa hỗ trợ `keyCode 23` (Android DPAD_CENTER) và `BrowserBack/GoBack`.
- `contextmenu` mới chỉ `preventDefault`, chưa map thành BACK.
- Chưa có bẫy `popstate` cho nút Back cứng Android Box.
- **Phản biện:** không thể map vô điều kiện chuột phải → BACK vì `hiding_heidi.js` và `dynamic_fixation.js` dùng `contextmenu` làm chức năng lâm sàng (trả lời sai / chuyển grading). Phải có guard theo module đang active. Ngoài ra `window.__activeModuleId` không tồn tại; dùng `window.__state.currentTest`.

**Thay đổi `js/controller.js`:**
- Phát thêm sự kiện hướng độc lập: `app:up`, `app:down`, `app:left`, `app:right`, `app:ok`, `app:back`, `app:page_up`, `app:page_down`, `app:menu`; vẫn giữ `NEXT/PREV/BACK/SHUFFLE` để tương thích.
- GS10 OK: `keyCode 123`, `keyCode 23`, `Enter`, `Select` → phát `OK` + `NEXT` (Enter không phát trùng OK hai lần).
- `BrowserBack` / `GoBack` → BACK. `ContextMenu` / `F1` → MENU (chặn menu native).
- Air Mouse chuột phải: bỏ PREV ở `mousedown` (tránh một click phải vừa PREV vừa BACK), `contextmenu` → BACK; **guard** `hiding-heidi`, `dynamic-fixation`. Luôn `preventDefault` kể cả khi UniversalInput suspend.
- `popstate`: pushState mồi + push lại sau mỗi lần Back, phát BACK. Chỉ bỏ qua khi có modal **đang hiển thị thật** (không dùng querySelector thô vì `.exam-modal` luôn tồn tại với `display:none`).

**Kiểm chứng (Playwright):**
- Bàn phím: `ArrowUp/Down/Left/Right` → đủ cặp `up/prev`, `down/next`, `left/prev`, `right/next`; `PageUp/PageDown` → `page_up/page_down`; Enter → `ok` + `next`.
- Chuột phải → đúng 1 sự kiện `back:gs10-airmouse-rightclick`, **không** phát PREV.
- Đang ở Hiding Heidi, chuột phải **không** phát BACK (module tự xử lý).
- `history.back()` → URL vẫn ở app, phát `back:android-hardware-back`; bài test trước được khôi phục.
- Smoke test cũ: **8/8 PASS**, không lỗi console.

**Đề xuất tiếp:**
- Nên có màn hình "Kiểm tra remote" trong Settings để bác sĩ bấm thử từng phím GS10 và xem mã keyCode thực tế của firmware (mỗi lô GS10 có thể khác).
- Trong game trị liệu, nút Back cứng hiện bị chặn an toàn (không thoát Kiosk) nhưng chưa đóng game; nên nối `app:kiosk-back` → `stopCurrentGame()` + quay về Lobby.

## TASK-07 [P1] — Thanh trạng thái đỏ / Patient Bar đè giao diện test

**Đánh giá:** Một phần đúng, một phần **không khớp code hiện tại**:
- Không có `#offline-banner`; badge thật là `#pwa-offline-badge` tạo động trong `js/main.js` (PWA). Nó `position: fixed; top:12px; left:50%; z-index: 2147483000` → đúng là đè vùng 12 giờ và cả tiêu đề modal (modal chỉ z 9999).
- "Patient Bar" (`#exam-session-container` + `Kết thúc khám`) **nằm trong `#sidebar-header`**, không phải fixed. Khi menu đóng, cả sidebar `translateX(-100%)` + `opacity:0` nên không thể đè bài test. **Không tái hiện được** lỗi patient bar đè lên Trục loạn thị/Ishihara/Amsler.

**Quan điểm:** **ĐỒNG THUẬN** sửa badge offline; **KHÔNG ĐỒNG THUẬN** việc thêm `padding-top:52px` cho mọi test hay làm mờ patient bar — không cần thiết và sẽ làm lệch bố cục vật tiêu. Chỉ cần đưa badge ra khỏi vùng trung tâm.

**Thay đổi:**
- `js/main.js`: badge dùng class `.pwa-offline-badge`, text rút gọn `● Ngoại tuyến`, `title` đầy đủ; bỏ inline style top-center.
- `css/style.css`: badge góc trên-trái (12px), `z-index: 40` (dưới sidebar 50 và menu toggle 60), `pointer-events: none`, opacity 0.6, max-width 140px; responsive mobile.

**Kiểm chứng (Playwright, giả lập `offline`):**
- Badge tồn tại ở `x=12,y=12`; `z-index=40`; `pointer-events=none`.
- `elementFromPoint(giữa màn hình, y=20)` **không** phải badge (là `#display-board`), tức vùng 12 giờ đã trống.
- Mở Amsler: vùng trung tâm trên là `amsler-wrapper`, không bị badge che.
- Badge không còn nằm trên modal (z 40 < mọi modal 9999+).

**Đề xuất tiếp:**
- Các overlay fixed khác cần rà cùng nguyên tắc: `.pelli-warning` (top-right) và `#distance-indicator` (top-right) — hiện chỉ hiện ở một số bài, nhưng nếu bài test có nhãn ở góc phải trên thì vẫn có thể chồng.
- Nếu muốn badge chỉ hiện ở Sảnh (không hiện khi đo), thêm body class `test-active` khi render test và ẩn badge khi class này bật.

## TASK-08 [P1] — Canvas 2D fallback cho JCC & OKN

**Đánh giá:** **ĐỒNG THUẬN** vấn đề, nhưng **sai file**: `modules/jcc_simulation.js` **không được import/đăng ký** ở đâu; module JCC thực tế đang chạy là `modules/astigmatism_jcc.js` (main.js dòng 43). `jcc_simulation.js` là bản cũ bị bỏ rơi.
- `astigmatism_jcc.js`: nếu `getContext('webgl')` null, constructor `return` sớm; sau đó `start()` gọi `_resizeCanvas()` → `this.gl.viewport` → **TypeError**, màn hình trắng. Đúng là lỗi thật.
- `neuro_okn.js`: cùng pattern; constructor return sớm rồi `start()` gọi `this.gl.viewport` → crash.

**Quan điểm:** **ĐỒNG THUẬN** fallback 2D; **PHẢN BIỆN** việc sửa file chết `jcc_simulation.js` thay vì file đang chạy. Đã sửa `astigmatism_jcc.js` + `neuro_okn.js`. Không sửa `jcc_simulation.js` (orphan) để tránh tạo code trùng lặp không kiểm chứng. **Hotfix 24/10:** đã xóa hẳn file orphan này.

**Thay đổi:**
- `modules/neuro_okn.js`:
  - Constructor: nếu không có WebGL → `canvas.getContext('2d')`; chỉ báo lỗi nếu cả 2D cũng null; `disabled` để `start()` không crash.
  - `_resizeCanvas()` chỉ gọi `gl.viewport` khi có gl.
  - `_loop()` rẽ nhánh `_drawCanvas2D()`: nền đen + sọc trắng `fillRect`, `stripeWidth = PPD/(2·cpd)`, tốc độ `PPD×°/s`, hỗ trợ LTR/RTL/UP/DOWN, có modulo dương.
  - HUD hiển thị `Engine: Canvas 2D / WebGL`.
- `modules/astigmatism_jcc.js`:
  - Constructor lưu tham số trước, fallback 2D; `disabled` nếu không có cả 2.
  - `_create2DTarget()` 256×256 (vòng + thanh ngang, cùng tỉ lệ texture WebGL).
  - `_rebuildBlurredTarget2D()`: convolution có hướng 31 mẫu trên CPU, chạy khi tham số đổi (không mỗi frame) → mô phỏng đúng trục nhòe JCC.
  - `_render2DFrame()` scale ảnh blurred ra canvas; `renderFrame()` rẽ nhánh.
  - `cleanup()` chỉ detach/delete shader khi có `gl` (trước đây crash nếu fallback).
  - Dòng hướng dẫn chuyển từ góc dưới-trái (bị nút Menu đè) sang giữa-đáy.

**Kiểm chứng (Playwright, chặn toàn bộ WebGL bằng init script):**
- JCC: canvas 1552×952, có pixel tối (dark ratio 4.6%), đổi Option/trục/công suất không lỗi; ảnh chụp thấy vòng nhòe có hướng rõ.
- OKN: canvas 1552×952, engine `2D`, dòng quét giữa ảnh có **710 pixel đen / 710 pixel trắng** (đúng 50/50), sọc di chuyển.
- Không có pageerror.
- Chạy lại với WebGL bật: JCC canvas + OKN engine `WebGL running=true`, không lỗi → không regression.

**Đề xuất tiếp:** Đã xóa `modules/jcc_simulation.js` trong HOTFIX-03.1 (499 dòng trùng lặp, không dùng).

## TASK-09 [P1] — Ishihara Grid: cắt viền / mất ảnh

**Đánh giá:**
- **Không tái hiện được lỗi cắt viền** Hình 3, 5: CSS hiện tại không có `overflow:hidden` trên figure; 8/8 ảnh render đủ, đo được `187×187`, `naturalWidth>0`, `figure` cao 211px, ảnh nằm trọn trong figure.
- **Mất ảnh Hình 6, 7**: 8/8 file tồn tại và hợp lệ (PNG/JPEG/SVG). Tuy nhiên grid dùng `loading="lazy"` + 2 ảnh JPEG rất lớn (4.0 MB và 4.5 MB), trong vùng cuộn `max-height:80vh`; trên Kiosk/Android Box chậm, ảnh hàng dưới có thể chưa tải kịp → ô trắng (đúng hiện tượng Argon thấy). Đây là **lỗi hiệu năng/tải ảnh**, không phải ảnh hỏng.
- Toggle Grid ↔ Slider luôn reset về Hình 1 (lỗi UX phát hiện thêm).

**Quan điểm:** **ĐỒNG THUẬN** tăng độ bền grid; **KHÔNG ĐỒNG THUẬN** thêm class `.ishihara-grid-item` (không tồn tại trong DOM) hay `overflow:visible` máy móc — CSS hiện tại đã đúng. Tập trung vào nguyên nhân thật: tải ảnh và fallback lỗi.

**Thay đổi:**
- `modules/retina_ishihara.js`:
  - `loading="lazy"` → `loading="eager"` + `decoding="async"` (chỉ 8 ảnh, cần hiện đủ ngay).
  - `_wireGrid()`: bắt `error`, ẩn ảnh lỗi và chèn note `⚠️ Không tải được hình` (kèm title đường dẫn) thay vì ô trắng câm.
  - Giữ vị trí Hình khi chuyển Grid ↔ Slider (không reset về 1).
- `css/style.css`: `.ishihara-grid` thêm `overflow-x:hidden`, `overscroll-behavior:contain`, `align-content:start`, `min-height:0`; `.ishihara-figure` `overflow:visible`, `min-width:0`; `.ishihara-img` `display:block`, nền trắng, `object-fit:contain`; style cho note lỗi.

**Kiểm chứng (Playwright):**
- Grid bình thường: 8/8 ảnh `complete=true`, `naturalWidth>0`, khung 187×187, ảnh chụp đủ 8 đĩa không cắt.
- Chặn `ishihara_45.jpg`: hiện đúng 1 note "⚠️ Không tải được hình", không có khoảng trắng câm.
- Slider: sang Hình 2 → Grid → Slider, vẫn ở `stepIndex=1`, caption "Hình 2 / 8".
- Không lỗi console.

**Đề xuất tiếp:** Nén 2 ảnh JPEG 4 MB xuống ~300–500 KB (hoặc tạo thumbnail 800×800) để giảm thời gian tải/cache trên Android Box. Đây là việc xử lý asset, nên làm ở bước build.

## TASK-10 [P2] — Tiếng Việt Kho Bệnh Án, tìm không dấu, icon lỗi font

**Đánh giá:**
- **ĐỒNG THUẬN** phần Kho Bệnh Án: modal đúng là dùng chuỗi không dấu (`Kho Benh An`, `Ngay kham`, `Benh nhan`, `Nam sinh`, `Thao tac`, `Chua co benh an...`, `Dong`, `Hien thi...`, `Tim thay...`, `Xem chi tiet`, `Xuat PDF`, CSV header, toast lỗi/xuất).
- `js/dashboard_controller.js` **không có** `filterPatients(query)` — chức năng Kho Bệnh Án nằm ở `js/exam_session_manager.js`.
- `🖙` / `🗙` **không tồn tại** trong code. Ishihara/Pelli đang dùng `❮`/`❯` (U+276E/U+276F) — không lỗi font trên Chromium nhưng có thể thiếu glyph trên một số Android TV. Đã đổi sang `← Trước` / `Sau →` theo đúng yêu cầu.

**Quan điểm:** **ĐỒNG THUẬN** Việt hoá + search không dấu; **PHẢN BIỆN** việc sửa `dashboard_controller.js` (không liên quan) và thay icon không tồn tại. Đã mở rộng tìm kiếm thêm Năm sinh/Mã bệnh nhân.

**Thay đổi:**
- `js/exam_session_manager.js`:
  - Việt hoá toàn bộ chuỗi UI Kho Bệnh Án + CSV header + toast + aria title.
  - `renderHistoryTable()` dùng `normalizeString()` (NFD → bỏ dấu → đ→d → bỏ khoảng trắng) cho cả query và `patientName/patientYOB/patientId` → gõ `nguyen van` khớp `Nguyễn Văn An`.
  - Sửa `'Thao tac'` → `'Thao tác'` trong điều kiện canh phải cột.
- `modules/retina_ishihara.js`, `modules/retina_pelli_robson.js` (và `retina_subs.js` orphan): `← Trước` / `Sau →`.

**Kiểm chứng (Playwright, seed 2 bệnh án):**
- Title `📋 Kho Bệnh Án`; headers `Ngày khám / Bệnh nhân / Năm sinh / Thao tác`; placeholder `🔍 Tìm tên bệnh nhân...`; nút `Đóng`; empty state có dấu.
- Search `nguyen van` → 1 dòng `Nguyễn Văn An`; `Trần Thị` → 1 dòng; `zzz` → 0 dòng + `Không tìm thấy bệnh án nào phù hợp với "zzz"`.
- Nút Ishihara: `← Trước`, `Sau →`.
- Không lỗi console.

**Ghi chú môi trường:** Chromium headless trong sandbox thiếu fontconfig gây crash khi render tiếng Việt; đã test với `FONTCONFIG_PATH` trỏ bộ font của Playwright. Không phải lỗi ứng dụng. Trên Android Box cần đảm bảo firmware có font tiếng Việt (Google Sans/Roboto) — nếu không, dùng font nhúng (Noto Sans) trong CSS.

## TASK-11 [P2] — Level M3 & Tương phản hai mắt (Dichoptic Contrast)

**Đánh giá:**
- **M3 thiếu Level: ĐÚNG.** Nguyên nhân chính xác hơn Argon: `_renderLobby()` có điều kiện cứng `module.id !== 'vergence'` nên **ẩn toàn bộ form cài đặt** của M3; metadata M3 cũng không có `settings`. Không phải "thiếu metadata" đơn thuần.
- **M1 đã có** cơ chế cầu thang thích ứng `healthyAlpha` (1.0 → giảm khi trúng, tăng khi trượt) và HUD hiển thị %. Chưa có slider khởi đầu.
- **M2 chưa có** giảm tương phản mắt lành; khối kéo vẽ full alpha.
- **`modules/anti_suppression_game.js` KHÔNG TỒN TẠI**; các game thật là `anti_suppression_catch.js`, `shape_alignment.js`, `dichoptic_pursuit_game.js`.
- **M12 đang dùng nền ĐEN + `globalCompositeOperation='lighter'`**, không phải nền trắng trừ màu. Đây là vi phạm nguyên tắc #2 của chính kế hoạch Argon.

**Quan điểm:**
- **ĐỒNG THUẬN** thêm Level cho M3 và slider tương phản cho M1/M2.
- **PHẢN BIỆN** việc khóa Level M3 theo tiến trình: M3 là bài **ĐO** dự trữ hợp thị, bác sĩ cần chọn mọi mức 1–10; đã bật `unlockAll`, mặc định Level 1.
- **PHẢN BIỆN** thêm slider vào M12 lúc này: M12 dùng nền đen + cộng sáng; giảm alpha trên nền đen là giảm độ sáng, không phải "đưa màu về trắng" như phác đồ subtractive. Cần một task riêng chuyển M12 sang nền trắng trừ màu trước khi thêm tham số này. Không tự ý đổi nền M12 trong task UI. **Hotfix 24/10:** đã chuyển M12 sang nền trắng + thêm slider trong HOTFIX-03.2.

**Thay đổi:**
- `modules/therapeutic_menu_controller.js`:
  - Bỏ điều kiện ẩn form cài đặt M3.
  - Thêm metadata M3 `Cấp độ 1–10` (`unlockAll: true`), help mô tả tốc độ.
  - Thêm kiểu setting `range` (slider + output %) và handler cập nhật output.
  - M1/M2 metadata thêm `fellowContrast` 15–100%, mặc định 30%.
- `modules/vergence_tracker_game.js`: `start(config)` đọc level; `speed = 0.08 → 0.30 px/frame` theo Level; HUD hiển thị cấp độ; EMR `customData.level`.
- `modules/anti_suppression_catch.js`: `healthyAlpha` khởi đầu = `fellowContrast/100` (clamp 0.15–1); cầu thang thích ứng tiếp tục chạy.
- `modules/shape_alignment.js`: thêm `healthyAlpha`, vẽ khối kéo (mắt lành) bằng `globalAlpha`, HUD %, EMR `fellowContrast`.

**Kiểm chứng (Playwright, phiên ẩn danh + protocol Nhược thị):**
- M3 lobby: **10 nút Level, 0 nút bị khóa**, mặc định `1`; chọn Level 7 → `VergenceTrackerGame.level=7`, `speed=0.2267`.
- M1: slider tồn tại, mặc định `30`/`30%`; kéo 20 → game `healthyAlpha=0.2`.
- M2: kéo 25 → game `healthyAlpha=0.25`.
- Không lỗi console.

**Đề xuất tiếp:** Đã thực hiện trong HOTFIX-03.2: M12 nền trắng, bỏ `lighter`, dùng `multiply`, cross đen, thêm `weakEye` + `fellowContrast`. Cần kiểm tra với kính thật trước khi dùng lâm sàng.

## TASK-12 [P3] — Máy tính Điều tiết Hofstetter & Flipper ±2.00D

**Đánh giá:** **ĐỒNG THUẬN** nội dung lâm sàng. Tuy nhiên `modules/accommodation_test.js` **không tồn tại**; mục "Điều tiết" trong menu chỉ là placeholder `makeModule('accommodation', ...)` vẽ 6 ký tự. Vì vậy phải **tạo module mới** và đăng ký thay placeholder, không phải "bổ sung vào file có sẵn".

**Quan điểm:** **ĐỒNG THUẬN** toàn bộ công thức/ngưỡng Argon nêu; bổ sung 2 điểm:
- NPA/AA tính riêng OD, OS, OU; Hofstetter dùng chung theo tuổi.
- Flipper chia 2 chế độ đơn thị (≥11 cpm) / hai mắt (≥8 cpm); mỗi lần lật = 0.5 chu kỳ.

**Thay đổi:**
- Tạo `modules/accommodation_test.js` (module id `accommodation`, `customControls: true`) gồm:
  - Nhập Tuổi, NPA OD/OS/OU (cm); nút Tính.
  - `AA = 100/NPA`; Hofstetter TB `18.5 − 0.30×Tuổi`; Min `15.0 − 0.25×Tuổi` (clamp ≥0).
  - Cảnh báo đỏ khi `AA < Min − 2.0D`; nhãn vàng khi dưới Min; xanh khi trong ngưỡng.
  - Đồng hồ 60 giây; nút lớn "Lật kính / +0.5 chu kỳ"; Space/OK/0 cũng đếm; live cpm; tự kết thúc và kết luận ĐẠT/CHƯA ĐẠT theo ngưỡng.
  - "Lưu & gửi kết quả" phát `visionTestCompleted` với đầy đủ metric (tuổi, NPA/AA/đánh giá từng mắt, Hofstetter, flipper).
  - Suspend UniversalInput khi chạy; ESC phát `app:back`; cleanup clear timer + resume.
- `js/main.js`: import + `registerTestModule(accommodationModule)`, bỏ placeholder.

**Kiểm chứng (Playwright):**
- Tuổi 45, NPA OD 60 / OS 12 / OU 15 cm → Hofstetter TB 5.0D, Min 3.8D; AA lần lượt 1.7 / 8.3 / 6.7D; OD báo **Thiểu năng điều tiết** (1.7 < 1.75), OS/OU bình thường.
- Flipper đơn thị: 22 lần lật → 11.0 cpm, kết luận **ĐẠT** (ngưỡng 11).
- Sự kiện `visionTestCompleted` chứa đủ 14 metric, sẵn sàng vào EMR.
- Không lỗi console.

**Đề xuất tiếp:** Cần test lâm sàng với bệnh nhân thật để chốt ngưỡng tuổi (Hofstetter gốc dùng 18.5/15.0; một số tài liệu dùng 18.5 − 0.3×tuổi và 15 − 0.25×tuổi). Nên thêm biểu đồ theo dõi AA/cpm vào Dashboard (metric đã có trong EMR).

## TASK-13 [P3] — Rule of 30 cho Trục loạn thị & gợi ý Duochrome

**Đánh giá:**
- `modules/astigmatism_axis.js` **không tồn tại**; module thật là `modules/astigmatism.js` (Mặt số đồng hồ 180 bước).
- Module hiện chỉ cho xoay bằng NEXT/PREV (1°/bước), **không click được vạch**, không có kết quả Rule of 30, không lưu bệnh án.
- **Bug phát hiện thêm:** module định nghĩa `destroy()` nhưng main.js gọi `cleanup()` → handler phím `D` và canvas **không được dọn** khi chuyển bài (rò rỉ listener).
- Duochrome hiện chỉ là bảng 2 nửa, không có nút ghi nhận/gợi ý chỉnh cầu.

**Quan điểm:** **ĐỒNG THUẬN** Rule of 30 và gợi ý Duochrome. Về quy ước: dùng đúng **giờ nhỏ hơn × 30°** cho trục trụ âm (2h–8h → 60°; 6h–12h → 180°), hỗ trợ bước 0,5 giờ (15°). Không đồng ý dùng 1°/bước cho arrow vì quá chậm; đổi thành 15°/bước (Shift = 5°).

**Thay đổi `modules/astigmatism.js`:**
- `customControls: true`; suspend UniversalInput khi chạy (tránh click canvas vừa NEXT vừa chọn vạch), cleanup resume.
- Click trực tiếp lên canvas → quy đổi góc → giờ gần nhất (bước 0,5h) → `axis = giờ nhỏ hơn × 30°`; vạch đậm nhất được tô xanh, Maddox V xoay theo trục.
- Arrow ←/→ = ±15° (Shift ±5°); ESC phát `app:back`; giữ [D] đổi nền Đỏ-Xanh.
- Thanh thông tin giữa-đáy (không bị nút Menu che) hiển thị `Vạch đậm nhất: 2h–8h · Trục trụ âm: 60°` + nút **💾 Lưu vào bệnh án** → phát `visionTestCompleted` với `test_type='Astigmatism Dial (Rule of 30)'`.
- Thêm `cleanup()` (gỡ click + keydown, resume UniversalInput); `destroy()` gọi lại cleanup.

**Thay đổi `modules/duochrome_test.js`:**
- Bọc bảng trong layout cột; thêm thanh dưới với 3 nút: `🔴 Đỏ rõ hơn`, `⚖️ Đỏ – Xanh rõ bằng nhau`, `🟢 Xanh rõ hơn`.
- Gợi ý đúng sinh lý: đỏ rõ → thêm −0.25D; xanh rõ → thêm +0.25D; bằng nhau → đã cân bằng.
- Nút **Lưu kết quả** chỉ hiện khi bằng nhau; phát `visionTestCompleted` với kết quả + gợi ý + trạng thái.

**Kiểm chứng (Playwright):**
- Click đúng vị trí 2 giờ → info `2h–8h`, `Trục trụ âm 60°`, nút Lưu bật; lưu → event đúng 4 metric.
- Arrow phải → trục 75° (15°).
- Duochrome: 3 nút; chọn Đỏ → gợi ý −0.25D, nút Lưu ẩn; chọn Bằng nhau → nút Lưu hiện; lưu → event `Đỏ – Xanh rõ bằng nhau / Đã cân bằng`.
- ESC thoát về bài trước, không lỗi console.

**Đề xuất tiếp:** Cần xác nhận quy ước "giờ nhỏ hơn" với bác sĩ (một số nơi đọc giờ theo vạch sáng nhất phía trên, có thể lệch 90° nếu dùng trục dương). Nên thêm nút "Đảo trục +90°" để đối chiếu.

## TASK-14 [P3] — Maddox AC/A, Amsler đánh dấu, Red Desaturation ≥15%

**Đánh giá:**
- **Maddox:** công thức AC/A **đã có** `IPD(cm) + (Hn−Hd)/ΔD` với dấu Eso+/Exo−; thiếu nhãn diễn giải. **Bug phát hiện thêm:** `_hdValue/_hnValue` khởi tạo `null` nhưng code dùng `!== undefined` → lần tính đầu lấy `null` (→0), bỏ qua số bác sĩ nhập nếu chưa gõ lại.
- **Amsler:** toolbar đang ở trên (dễ bị badge/menu che); chưa có công cụ đánh dấu. Có 2 định nghĩa `destroy()` trùng nhau (code smell).
- **Red Desat:** chỉ lưu từng mắt, không tính chênh lệch, không cảnh báo; text cũ ghi ngưỡng 25% (mâu thuẫn với yêu cầu 15%). `_results` không reset khi đổi bệnh nhân → nguy cơ dùng nhầm kết quả người trước.

**Quan điểm:**
- **ĐỒNG THUẬN** nhãn AC/A, công cụ Amsler, cảnh báo 15%.
- **PHẢN BIỆN** công thức Argon dùng mẫu số cố định `/2.5`: chỉ đúng xấp xỉ cho 6m–40cm (ΔD thực = 1/0.4 − 1/6 = 2.33D). Giữ `ΔD` động theo khoảng cách bác sĩ chọn — chính xác hơn. Ghi rõ công thức trong UI.

**Thay đổi:**
- `modules/maddox_grid_module.js`: thêm dòng công thức + dấu; nhãn `#maddox-aca-interp` (Thấp <3 / Bình thường 3–5 / Giới hạn 5–6 / Cao >6) và đưa `acaInterpretation` vào EMR; sửa fallback `null` cho Hd/Hn.
- `modules/retina_amsler.js`: toolbar xuống đáy (CSS `column-reverse`); thêm 3 chế độ đánh dấu **Méo hình (vàng) / Ám điểm (đỏ) / Tẩy**, tô theo ô 0–19 bằng pointer events; lưu `_marks` qua lần đổi nền/resize; nút **💾 Lưu vùng** phát EMR kèm tọa độ; nút Xoá; cleanup gỡ pointer listeners.
- `modules/red_desat.js`: tính Δ = |OD−OS| từ lần lưu gần nhất mỗi mắt; Δ ≥ 15% hiện cảnh báo đỏ + khuyến nghị RAPD; thêm Δ và cảnh báo vào EMR; reset `_results` khi `currentPatientId` đổi; cập nhật text ngưỡng 15%.

**Kiểm chứng (Playwright):**
- Amsler: toolbar ở `y=928` dưới canvas `y=168`; tô 2 ô vàng + 1 ô đỏ → `_marks` đúng; lưu → event có 2 ô méo, 1 ô ám + tọa độ; đổi nền vẫn giữ 3 marks.
- Red Desat: OD 100% → OS 80% → Δ20%, cảnh báo đỏ hiển thị đúng câu RAPD; event có `Chênh lệch OD/OS=20%`, cảnh báo.
- Maddox: IPD 60mm, Hd +2, Hn −2.5, xa 6m/gần 40cm → AC/A **4.1 Δ/D**, nhãn **Bình thường (3:1–5:1)**; EMR có `acaInterpretation`, Hd/Hn đúng.
- Không lỗi console.

**Đề xuất tiếp:** Gộp 2 `destroy()` của Amsler làm một; thêm nút "Đảo dấu phoria" hoặc tooltip rõ Eso/Exo; cân nhắc lưu ảnh chụp vùng Amsler (dataURL) vào EMR để bác sĩ đối chiếu theo thời gian.

## TASK-15 [P3] — Chấm điểm từng chữ ETDRS/Pelli-Robson & nhận định trong PDF

**Đánh giá:** **ĐỒNG THUẬN** nội dung. Hiện trạng:
- ETDRS chỉ hiển thị bảng, **không có chấm điểm**, không phát EMR.
- Pelli-Robson chỉ hiển thị 16 bộ ba, **không có chấm điểm**, không phát EMR.
- Báo cáo PDF/modal chỉ có cột kết quả số, không có nhận định tham chiếu.
- Lưu ý vật lý: dòng 20/200 ở 4m trên màn 1600px chỉ đủ chỗ cho **3 chữ** (5 chữ cần ~2450px). Không thể ép đủ 5 chữ mà vẫn đúng góc thị giác; UI chấm điểm phải thích ứng theo số chữ thực hiển thị.

**Quan điểm:** **ĐỒNG THUẬN** chấm từng chữ; điều chỉnh cho thực tế hiển thị: panel chấm 0..N chữ (N = số chữ thực tế), công thức `LogMAR = LogMAR dòng + 0.02 × (N − số đúng)`. Pelli dùng `LogCS = LogCS bộ ba + 0.05 × (số đúng − 2)`, clamp 0–2.25, theo quy ước 2/3 là mốc bộ ba, 3/3 +0.05.

**Thay đổi:**
- `modules/etdrs_chart.js`:
  - Mỗi chữ SVG có `data-letter-index`; click chữ đọc SAI → giảm 0.02 LogMAR, làm mờ chữ.
  - Panel chọn số chữ đúng `0/N … N/N`, nút Lưu; hiển thị song song LogMAR, Snellen, thập phân, **hệ mét Việt Nam (`x/10`)**, điểm chữ.
  - Lưu phát `visionTestCompleted` với `test_type='ETDRS Distance VA'` + 6 metric.
- `modules/retina_pelli_robson.js`:
  - Panel chọn **bộ ba cuối** (LogCS 0.00–2.25), nút +/− số chữ đúng 0–3, nhập Tuổi (tự điền từ phiên khám).
  - Tính LogCS từng chữ; ngưỡng theo tuổi: `<50 → ≥1.80`, `50–59 → ≥1.75`, `≥60 → ≥1.65`; `<1.50` cảnh báo suy giảm.
  - Lưu phát `visionTestCompleted` `test_type='Retina Pelli-Robson'` + nhận định.
- `js/exam_session_manager.js`:
  - Thêm hàm `getClinicalInterpretation(result)` cho ETDRS/Snellen/LogMAR, Pelli, Worth, Red Desat, Duochrome, Amsler, Schober, Accommodation, Maddox, Astigmatism.
  - Thêm cột **“Nhận định Lâm sàng Tham chiếu”** vào bảng kết quả cả modal và bản in/PDF.

**Kiểm chứng (Playwright):**
- ETDRS dòng 20/200 (3 chữ): chọn 3/3 → LogMAR 1.00, `1.0/10`; click 2 chữ sai → 1/3, LogMAR **1.04**, chữ sai opacity 0.18; lưu event đủ metric.
- ETDRS dòng 20/20: đủ **5 chữ**, nút `0/5…5/5`.
- Pelli: bộ ba LogCS 1.80, 3/3, tuổi 45 → **1.85 LogCS**, “Trong giới hạn bình thường (≥1.80)”; lưu event đủ metric.
- Báo cáo seed 9 bài: cột thứ 4 hiển thị đúng nhận định (ETDRS bình thường, Pelli <1.50 cảnh báo, Worth ức chế, Red Desat 20% cảnh báo RAPD, Duochrome cân bằng, Amsler 2 méo + 1 ám, Accommodation thiểu năng, Maddox AC/A thấp, Astigmatism trục 60°).
- Không lỗi console.

**Bug phát hiện thêm (đã sửa):**
- Nhận định Red Desaturation lấy nhầm key `Chênh lệch` trước `Cảnh báo` → không cảnh báo dù Δ=20%. Đã ưu tiên key cảnh báo + kiểm tra số Δ.
- Nhận định Maddox bị nhánh Schober bắt trước vì test_type chứa chữ "Heterophoria" → trả "Chưa đủ dữ liệu". Đã đổi nhánh Schober chỉ khớp `/schober/`, ưu tiên `acaInterpretation` trước `acaRatio`.

**Đề xuất tiếp:**
- Bổ sung cột nhận định vào CSV export (hiện CSV chỉ có kết quả số).
- ETDRS trên màn hình nhỏ nên có chế độ "thu nhỏ toàn bảng" hoặc dùng màn 4K để đủ 5 chữ ở dòng 20/200; hiện đã ghi rõ “chỉ hiển thị N/5 chữ do giới hạn màn hình”.
- Nhận định tự động chỉ là tham chiếu, cần bác sĩ xác nhận trước khi ký PDF.

---

# TỔNG HỢP CUỐI — 15 TASK THEO GÓP Ý ARGON

**Ngày hoàn tất:** 2026-10-23
**Môi trường kiểm chứng:** Chromium headless (Playwright 1.64), `python3 -m http.server`, fontconfig của Playwright.
**Kết quả smoke test cũ:** `8/8 PASS` (boot, ETDRS, remote, menu, workspace, console sạch).
**Quét 32 mục menu:** không pageerror, không console error.

## Bảng trạng thái

| Task | Trạng thái | Quan điểm | Ghi chú chính |
| :--- | :--- | :--- | :--- |
| TASK-01 | ✅ Hoàn tất | Đồng thuận, có điều chỉnh | Save-on-confirm, reload PPI, gate mở lại đúng bài; sửa race ETDRS |
| TASK-02 | ✅ Hoàn tất | Đồng thuận mục tiêu, phản biện cách làm | Preflight trước fullscreen; z-index modal; tự chạy lại game |
| TASK-03 | ✅ Hoàn tất (dự phòng) | Không đồng thuận mô tả lỗi | Không có fallback Sloan; thêm NUMBER_PATHS vector |
| TASK-04 | ✅ Hoàn tất | Đồng thuận một phần | Space/Backspace blank, D-Pad, suspend UniversalInput |
| TASK-05 | ✅ Hoàn tất (phần khả thi) | Đồng thuận có phản biện | Màu đã persist sẵn; gamma linear-light; W4D labels; multiply đã có |
| TASK-06 | ✅ Hoàn tất (mô phỏng) | Đồng thuận, có guard | Hướng riêng, OK, Back, contextmenu, popstate |
| TASK-07 | ✅ Hoàn tất | Đồng thuận một phần | Chỉ badge offline là thủ phạm; patient bar nằm trong sidebar |
| TASK-08 | ✅ Hoàn tất | Phản biện file mục tiêu | Sửa `astigmatism_jcc.js` + `neuro_okn.js`; đã xóa file chết `jcc_simulation.js` |
| TASK-09 | ✅ Hoàn tất | Không đồng thuận mô tả lỗi | Không cắt viền; sửa lazy-load/fallback + giữ vị trí slider |
| TASK-10 | ✅ Hoàn tất | Đồng thuận, phản biện file | Việt hoá Kho Bệnh Án + search không dấu; icon vốn đã chuẩn |
| TASK-11 | ✅ Hoàn tất | Đồng thuận M3/M1/M2; M12 chuyển trong hotfix | M3 10 level; slider M1/M2/M12; M12 nền trắng subtractive |
| TASK-12 | ✅ Hoàn tất | Đồng thuận | Tạo mới module Điều tiết + Hofstetter + Flipper |
| TASK-13 | ✅ Hoàn tất | Đồng thuận, sửa quy ước | Click vạch Rule of 30; Duochrome gợi ý; sửa leak `destroy` |
| TASK-14 | ✅ Hoàn tất | Đồng thuận, phản biện /2.5 | AC/A động theo ΔD; Amsler vẽ vùng; Red Δ≥15% |
| TASK-15 | ✅ Hoàn tất | Đồng thuận, thích ứng màn hình | ETDRS/Pelli chấm từng chữ; cột nhận định PDF |

## Bug phát hiện thêm (ngoài 15 task)

1. **ETDRS async render ghi đè bài mới** — promise cũ resolve sau khi chuyển bài → board trắng/bài cũ. Đã sửa bằng `_renderToken` + `cleanup()`.
2. **Số chữ ETDRS bị cắt theo bề rộng** — dòng 20/200 ở 4m trên 1600px chỉ đủ 3 chữ. Không phải bug code nhưng cần ghi rõ trong UI; panel chấm điểm đã thích ứng `0/N`.
3. **`main.back()` không cleanup module đang rời** — listener/loop cũ sống sót, UniversalInput có thể kẹt suspend. Đã thêm cleanup.
4. **Maddox Hd/Hn = null** — lần tính đầu bỏ qua số đã nhập. Đã sửa fallback.
5. **Nhận định PDF bắt nhầm nhánh** — Schober bắt "Heterophoria" của Maddox; Red Desat lấy key "Chênh lệch" trước "Cảnh báo". Đã sửa.
6. **Ishihara lazy-load** — ảnh 4MB hàng dưới chưa tải kịp trên Kiosk → ô trắng. Đã eager + fallback lỗi.
7. **Astigmatism `destroy()` không được main gọi** — rò rỉ handler phím D. Đã thêm `cleanup()`.
8. **M12 dùng nền đen + additive** — vi phạm nguyên tắc nền trắng subtractive của kế hoạch; chưa đổi vì cần quyết định lâm sàng.

## Việc không tự làm được / cần Argon hoặc bác sĩ

- **Kiểm thử phần cứng thật:** GS10 firmware có thể gửi keyCode khác (123/23/166/F12); cần cắm thử trên Mini-PC và Android Box, xem log keyCode. Nên làm màn hình “Test Remote” trong Settings.
- **Đo crosstalk thực tế:** hệ số `kRG/kGR` cần đo bằng colorimeter/ảnh chụp qua kính; hiện là hằng số 0.06/0.08 và `compensate()` chưa nối vào render.
- **M12 nền trắng subtractive:** đã chuyển trong HOTFIX-03.2; còn cần test với kính Đỏ-Xanh thật và xác nhận mapping mắt/phân thị trước khi dùng lâm sàng.
- **Xác nhận quy ước Rule of 30:** “giờ nhỏ hơn” vs “giờ vạch sáng nhất”; nên có nút đảo trục +90° để đối chiếu.
- **Nén 2 ảnh Ishihara 4MB** và có thể tạo thumbnail; cần xử lý asset ở bước build.
- **Test lâm sàng Hofstetter/Flipper** với bệnh nhân thật để chốt ngưỡng tuổi và cách tính cpm.
- **Ký PDF:** nhận định tự động chỉ là tham chiếu; cần bác sĩ xác nhận trước khi ký.

## Lệnh kiểm chứng đã dùng

```bash
# Smoke test gốc
TEST_BASE_URL=http://localhost:8099 NODE_PATH=<playwright> node tests/run-ui-smoke.js

# Kiểm tra cú pháp toàn bộ file đã sửa
node --check js/main.js && node --check js/controller.js && ...
node --input-type=module --check < modules/<module>.js

# Các bộ test tạm trong /tmp/opencode: verify-task01..15, sweep-menu.js
```

> Ghi chú: các file `modules/rds_therapy_game.js`, `sw.js`, `modules/saccadic_tracking_game.js` có thay đổi **trước** phiên làm việc này (git diff sẵn có); không phải do các task trên tạo ra.

---

# HOTFIX TRƯỚC KHI PUSH GITHUB (24/10/2026)

## HOTFIX-01 [P0] — Chuột phải = PREV

**Quan điểm: ĐỒNG THUẬN.** Thiết kế gốc của bảng thị lực là chuột trái `NEXT`, chuột phải `PREV`; đổi chuột phải thành `BACK` trong TASK-06 là regression thật, làm bác sĩ thoát bài khi chỉ muốn lùi dòng.

**Đã sửa `js/controller.js`:**
- `mousedown` button 2 → phát `PREV` trở lại, trừ `hiding-heidi` / `dynamic-fixation` (2 module tự dùng chuột phải).
- Không phát PREV khi click vào button/link/input/select/textarea/sidebar/modal/score panel/control panel.
- `contextmenu` chỉ `preventDefault()`, **xóa hoàn toàn** `BACK` khỏi listener chuột phải.
- **Đánh đổi:** GS10 Air Mouse bấm chuột phải giờ là PREV, không còn là BACK. Nút Back cứng Android vẫn đi qua `popstate` → `BACK`; nếu cần Back trên GS10, dùng nút Back/keyCode thay vì chuột phải.

**Kiểm chứng:** ETDRS đang ở dòng 3, right-click → dòng 2, `currentTest` không đổi; Snellen tương tự; không bung menu native.

## HOTFIX-02 [P0] — 4 phím mũi tên

**Quan điểm: ĐỒNG THUẬN triệu chứng, KHÔNG ĐỒNG THUẬN một phần chẩn đoán.**

1. **“Rò rỉ `universalInput.suspend()`”**: triệu chứng đúng nhưng nguyên nhân chính xác hơn là cờ `moduleSwitchingEnabled` **không được tắt sau khi chọn bài từ Sidebar**. UniversalInput bỏ qua toàn bộ phím mũi tên khi cờ này còn bật. Đã sửa:
   - `loadTest()`: `resume()` + `disableModuleSwitching()`.
   - Click lại bài đang mở (nhánh early-return) và click bài mới: `disableModuleSwitching()`.
   - `advanceCombo()`, nút “Bắt đầu Combo”, `back()`: `disableModuleSwitching()`.
   - `renderStep()`: phòng hờ `resume()` nếu bài chuẩn mà UniversalInput đang kẹt suspend.
2. **“Debounce trong `_emit()` nuốt PREV/NEXT”**: **KHÔNG ĐÚNG với code hiện tại.** `_emit()` chỉ dispatch CustomEvent, không có `lastEmitTime/cooldown/debounce`. Không thêm debounce; việc phát `UP` + `PREV` trong cùng một keydown là an toàn.
3. **Focus ở BUTTON/SELECT**: **ĐÚNG.** Đã sửa `_onKeydown`: nếu `activeElement` là BUTTON/SELECT và phím là mũi tên → `blur()` rồi xử lý NEXT/PREV bình thường; Enter/Space vẫn để button/select hoạt động. **Phản biện:** không cướp mũi tên khi đang ở INPUT/TEXTAREA (number input dùng mũi tên để tăng/giảm giá trị); chỉ nhường khi gõ.
4. **Điều tiết mất 6 tiêu bản**: **ĐÚNG.** Đã khôi phục 6 tiêu bản Sloan 3 chữ, đổi bằng ← ↑ / → ↓ hoặc nút Trước/Sau; bảng Hofstetter + Flipper chuyển sang cột phải. Module dùng **window-capture** thay vì `suspend()` toàn cục, nên Space/OK/arrows của module không bị UniversalInput xử lý trùng và chuyển bài khác không kẹt phím.

**Kiểm chứng:**
- ETDRS, Snellen, Landolt C, Tumbling E, Chữ số, Ishihara, Pelli: ArrowDown/Right tiến, ArrowUp/Left lùi đúng.
- Click nút chấm điểm ETDRS rồi ArrowDown → dòng tiến (focus về BODY).
- Chọn select Pelli rồi ArrowDown → slide tiến.
- Auto Contrast E (suspend) → Sidebar → ETDRS: `suspend=false`, ArrowDown tiến ngay.
- Điều tiết: 1/6 → ArrowRight → 2/6 → ArrowLeft → 1/6; Space khi đo tăng 1 lần lật; `suspend=false`.

## HOTFIX-03 [P2] — 3 điểm tồn đọng

1. **Xóa `modules/jcc_simulation.js`: ĐỒNG THUẬN.** File không được import/đăng ký; đã xóa để tránh sửa nhầm. Module JCC thật `astigmatism_jcc.js` vẫn giữ fallback 2D.
2. **M12 sang nền trắng subtractive: ĐỒNG THUẬN**, đã làm:
   - `bgColor = #FFFFFF`, bỏ `lighter`, dùng `multiply`.
   - `pathColor`/`shipColor` lấy từ `window.__anaglyphColors`; thêm `weakEye` (R/L) để đảm bảo mắt nhược thị nhận Tàu, mắt lành nhận đường ray.
   - `healthyAlpha` từ slider `fellowContrast` 15–100%, mặc định 30%; đường ray (mắt lành) mờ, Tàu (mắt nhược thị) đầy đủ.
   - Cross định thị đen (cả 2 mắt); viền canvas xám đậm, nháy đỏ khi lệch.
   - Thêm `weakEye` + `fellowContrast` vào metadata M12; EMR lưu 2 giá trị này.
   - **Lưu ý lâm sàng:** với `weakEye=R`, đường ray đỏ (mắt trái/lành), Tàu cyan (mắt phải/nhược thị); đổi `weakEye=L` sẽ đảo màu. Cần kiểm tra với kính thật.
3. **Fallback màu `saveClinicSettings()`: ĐỒNG THUẬN.** Đã đổi `#FF0000/#00FFFF` → `#FF4D4D/#4DFFFF` ở cả 2 luồng lưu và fallback hiển thị.

**Kiểm chứng M12 (Playwright):** lobby có `weakEye`, `fellowContrast=30`, `level`; game `bgColor=#FFFFFF`, `pathColor=#FF4D4D`, `shipColor=#4DFFFF`, `healthyAlpha=0.3`; ảnh chụp nền trắng, đường ray hồng nhạt, Tàu cyan, cross đen; không lỗi console.

## Kết quả kiểm chứng hotfix

- Smoke test gốc: **8/8 PASS**.
- Quét 32 mục menu: không pageerror/console error.
- Ma trận phím: ETDRS/Snellen/Landolt/Tumbling/Numbers/Ishihara/Pelli đều NEXT/PREV đúng; Accommodation đổi 1/6–6/6.
- Chuột phải: PREV đúng trên ETDRS + Snellen, không thoát bài.
- Focus: nút chấm điểm ETDRS + select Pelli không còn làm chết phím.
- Chuyển từ Auto Contrast E sang ETDRS: phím hoạt động ngay.
- M12: nền trắng + màu phân thị + slider + EMR; cần test kính thật.

## Bug phát hiện thêm trong lúc hotfix

- **Game trị liệu có thể có canvas 0×0 nếu mở từ Sidebar khi đang ở workspace Khám.** `startTherapyModule()` render lobby nhưng `#workspace-therapeutic` không có class `active` (CSS `display:none`), nên `canvas.clientWidth/Height = 0`; game chạy nhưng màn hình trắng. Đã thêm `ensureTherapeuticWorkspace()` trong `js/main.js`, gọi ở `startTherapyModule()` và đầu `_startFullscreenGame()`. Kiểm chứng M12 mở trực tiếp từ workspace Khám: canvas **1600×1000**, nền trắng, path/ship đúng.
- **Dòng hướng dẫn M12 bị nút thoát (X) che.** Đã dời text sang `w - 96, 24`, không còn chồng nút thoát.
- **Nhánh “click lại bài đang mở” trong Sidebar** đóng menu nhưng không tắt `moduleSwitchingEnabled`, khiến phím mũi tên chết. Đã tắt cờ trong nhánh này (cùng với các nhánh menu khác).

## HOTFIX UI ETDRS — bảng kết quả che hàng thị lực (24/10/2026)

**Vấn đề:** result card `position:absolute; bottom:150px; right:30px` nằm đè lên chữ cuối của hàng 20/100 (chữ S trong ảnh), vì hàng optotype rất rộng và trong suốt. Bác sĩ cần số lớn nhưng không được che vật tiêu.

**Đã sửa `modules/etdrs_chart.js`:**
- Bỏ hoàn toàn result card absolute.
- Thêm **HUD trên cùng trong luồng flex** (không absolute): chỉ hiển thị **LogMAR** và **Hệ thập phân**, cỡ lớn `2.2rem`, tabular-nums, nền trắng mờ, không bao giờ đè lên hàng chữ.
- Bố cục 3 tầng: HUD (flex-shrink 0) → vùng hàng thị lực (`flex:1`, căn giữa) → panel chấm điểm (flex-shrink 0). Không còn phần tử absolute nào trên vùng đo.
- Bỏ Snellen, hệ mét, dòng “Điểm chữ” khỏi HUD theo yêu cầu; panel chấm điểm vẫn giữ nút 0/N…N/N và vẫn cập nhật LogMAR/hệ thập phân.
- EMR chỉ lưu 4 metric: LogMAR, Hệ thập phân, Số chữ đúng dòng ngưỡng, Khoảng cách.
- Nếu màn hình không đủ chỗ cho 5 chữ, panel ghi rõ “Dòng này chỉ hiển thị N/5 chữ do giới hạn màn hình”.

**Kiểm chứng (Playwright, 1600×1000):**
- 20/200: HUD `LOGMAR 1.00 · HỆ THẬP PHÂN 0.10`; HUD không giao với chữ; panel chấm không giao với chữ.
- 20/100: HUD `LOGMAR 0.90 · HỆ THẬP PHÂN 0.13`; không overlap; ảnh chụp sạch.
- Chấm 3/4 → LogMAR `0.92`, thập phân `0.12`; lưu EMR đúng 4 metric.
- Không lỗi console.

> **Ghi đè TASK-15 (theo yêu cầu 24/10):** ETDRS chỉ hiển thị **LogMAR** và **Hệ thập phân** trong HUD; đã bỏ Snellen, hệ mét và dòng “Điểm chữ” khỏi HUD/EMR của bài này. Panel chấm điểm chữ vẫn giữ để nhập số chữ đúng.

## RED DESAT SPLIT-SCREEN — Bão hoà màu đỏ qua vách ngăn (24/10/2026)

**Đánh giá:** **ĐỒNG THUẬN** đặc tả. Thiết kế split-screen loại bỏ sai số “nhớ màu” và giảm Troxler fading; logic quy đổi mắt tươi/mắt xỉn rõ ràng, tránh đảo mắt bệnh.

**Đã sửa `modules/red_desat.js`:**
- Bố cục 50/50: ngăn **TRÁI = OS**, ngăn **PHẢI = OD**; vạch ngăn dọc giữa 4px nét đứt.
- Badge hướng dẫn đặt tấm che; nền xám `#808080`; mỗi ngăn có ô đỏ `hsl(0, S%, 50%)`, tiêu đề, nút `▼ (-5%)` / `▲ (+5%)`, slider 0–100%, nhãn mức phát.
- Slider **Septum Gap** 40–320px (mặc định 140px) thay đổi khoảng cách 2 ô theo thời gian thực.
- Active side có viền xanh; click/focus vào ngăn hoặc slider để chọn.
- Bàn phím: `←/→` chọn ngăn; `↑/↓` ±5% (Shift ±1%); `R` reset 100/100; `Enter`/`S` lưu. Slider khoảng cách vẫn dùng phím native.
- Result card live (dưới cùng, không đè ô màu): mức phát OS/OD, cảm nhận OD/OS, mắt xỉn hơn, Δ, cảnh báo xanh/vàng/đỏ.
- Quy đổi:
  - `S_left === S_right` → OD 100%, OS 100%, Δ 0.
  - `S_left < S_right` → OS 100% (tươi, tham chiếu); OD = round(S_left/S_right×100); Δ = 100−OD; mắt xỉn = OD.
  - `S_right < S_left` → OD 100%; OS = round(S_right/S_left×100); Δ = 100−OS; mắt xỉn = OS.
- Lưu **một lần** qua `visionTestCompleted`: `test_type='Red Desaturation (Bão hoà màu đỏ)'`, `eye='OU (So sánh 2 mắt qua vách ngăn)'`, `value`, `clinical_metrics` + alias `metrics` đúng schema đặc tả.
- Reset state khi đổi `currentPatientId`; cleanup gỡ keydown và trả padding/overflow cho `#display-board`.

**Đã sửa `js/exam_session_manager.js` — `getClinicalInterpretation`:**
- Đọc `Cảm nhận Mắt Phải (OD)`, `Cảm nhận Mắt Trái (OS)`, `Mắt nhìn xỉn hơn`, `Chênh lệch OD/OS`.
- Δ=0 → cân bằng; Δ<15% → chênh lệch nhẹ tại mắt xỉn; Δ≥15% → nêu rõ mắt xỉn, % còn lại, % mắt tham chiếu, nghi ngờ Optic Neuropathy/RAPD.
- Vẫn tương thích format cũ (`OD (Mắt phải)`, `OS (Mắt trái)`).

**Kiểm chứng (Playwright, 1600×1000):**
- Layout: 2 ô 280×280, vạch giữa x=798–802, gap 140px, nền `rgb(128,128,128)`, cả 2 ô `rgb(255,0,0)`, active left.
- Hạ trái 75% / giữ phải 100%: ô trái `rgb(223,32,32)`, phải `rgb(255,0,0)`; kết quả **OD 75% / OS 100% / Δ25%**, nhãn “OD xỉn hơn — giảm 25%”, cảnh báo đỏ đúng câu RAPD.
- Lưu: event đúng `test_type`, `eye`, `value`, 6 metric (cả `clinical_metrics` và `metrics`).
- Bàn phím: chọn phải + ArrowDown → OD 100%, OS 95%, Δ5%, mắt xỉn OS; gap slider native 140→150px.
- Reset → 100/100, Δ0.
- Báo cáo seed: cột “Nhận định Lâm sàng Tham chiếu” hiển thị đúng `⚠️ Mắt Phải (OD) suy giảm ... 25% (chỉ đạt 75% so với 100%) — ... RAPD`.
- Không lỗi console.

**Lưu ý lâm sàng:** bài test so sánh **tương đối** hai mắt; nếu cả hai mắt cùng giảm bão hòa đối xứng, kết quả vẫn có thể 100/100. Cần đối chiếu triệu chứng, RAPD, OCT/visual field. Đây không phải đo tuyệt đối.

## OKN TEST UPGRADE — Chuẩn hóa cpd, f_t, 5 chế độ lâm sàng & tài liệu (24/10/2026)

**Đánh giá:** **ĐỒNG THUẬN** với mô hình của đặc tả. Các công thức đã đối chiếu lại:
- `MAR (arcmin) = 30 / f_s (cpd)`; `1 cycle = 2 × MAR`.
- `Snellen 20/X` với `X = 600 / f_s`; `Snellen 6/Y` với `Y = 180 / f_s`; `LogMAR = log10(30 / f_s)`.
- `f_t (Hz) = f_s (cpd) × v (°/s)`; mục tiêu ~6 Hz, trần an toàn ≤ 12 Hz.
- PPD tại 50 cm tính riêng theo `D_okn`, không dùng khoảng cách nhìn xa 6 m.

**Đã sửa `modules/neuro_okn.js`:**
- Bố cục mới: thẻ chọn 5 chế độ lâm sàng, thông số kích thích, kết luận; nút start/save/docs; HUD live khi chạy.
- 5 chế độ:
  1. Nhũ nhi 0–24 tháng: 7 preset 0.5; 1.5; 2.0; 3.0; 6.0; 10.0; 15.0 cpd. Preset 0.5 giữ đúng đặc tả `v=10.0°/s` (f_t 5 Hz); các mốc còn lại `v=6/f_s` (f_t 6 Hz).
  2. Bất đối xứng Mũi–Thái dương / Ciancia: 0.5 cpd, 12°/s, bắt buộc OD/OS, nút T→N / N→T tự đổi RTL/LTR theo mắt.
  3. Vờ mù / mù chức năng: 1.0 cpd / 6°/s, preset 3.0 và 6.0 cpd; kết luận có/không OKN.
  4. Cogan / COMA: 0.5 cpd, 12°/s, OU, 4 kết luận định khu.
  5. Parinaud: 0.5 cpd, 10°/s, mặc định `DOWN` (Trên → Xuống), kết luận quy tụ–rút nhãn cầu.
- Khoảng cách mặc định **50 cm**, cho chỉnh 40–100 cm; PPD tính lại theo khoảng cách.
- Auto-lock mặc định BẬT: đổi cpd tự đặt `v = clamp(6/f_s, 0.3, 20)`; chỉnh tay v vẫn bị chặn trần `f_t ≤ 12 Hz`.
- Hiển thị `f_t`, thị lực quy đổi (`20/X`, `6/Y`, LogMAR), PPD và bề rộng sọc; cảnh báo khi sọc < 2 px.
- Chiều giải phẫu: OD `T→N = RTL`, `N→T = LTR`; OS `T→N = LTR`, `N→T = RTL`. Đã kiểm chứng bằng state và nhãn nút.
- Nút `📖 Tài liệu Y khoa & Phác đồ OKN` mở modal iframe; có `Mở tab riêng`, `Đóng`, link về docs hub. Khi mở tài liệu lúc đang chạy, renderer tạm dừng rồi tự chạy lại khi đóng.
- Nút lưu phát `visionTestCompleted` với `test_type='Neuro OKN (Rung giật nhãn cầu quang động)'`, `eye`, `value`, `clinical_metrics` + alias `metrics` đúng 8 khóa đặc tả.
- Kết luận mặc định là ô trống `— Chọn kết luận lâm sàng —`; nếu bác sĩ lưu khi chưa chọn, ghi neutral “Chưa chọn kết luận lâm sàng” (không tự gán bình thường), báo cáo sẽ ghi “Chưa đủ dữ liệu để nhận định”.

**Đã thêm `docs/okn_clinical_guide.html`:**
- Giữ toàn bộ 5 phần nội dung từ `specs_md/okn_test_docs.html`, gồm 2 bảng thông số và phần công thức.
- Dùng `docs/css/docs.css` + `docs/js/sidebar.js` của app, không CDN; sidebar tự đánh dấu active.
- Có link `← Trung tâm Tài liệu` ở đầu/cuối trang.
- Thêm mục sidebar nhóm 3 trong `docs/js/sidebar.js` và `docs/index.html`.
- Thêm card nổi bật tại `docs/index.html` với tiêu đề `🧠 Nghiệm pháp OKN Test...`, mô tả và link đúng file.
- Thêm trang + CSS + JS vào cache `sw.js`; nâng cache lên `vision-emr-cache-v8`.

**Đã sửa `js/exam_session_manager.js`:**
- Nhánh `getClinicalInterpretation()` cho `/okn|rung giật nhãn cầu/`: đọc `'Đáp ứng & Kết luận lâm sàng'` và `'Thị lực quy đổi tương đương'`; trả về kết luận kèm thị lực quy đổi, có tiền tố ✅/⚠️ theo kết luận.
- Các trường hợp “Không có dấu hiệu Parinaud”, “Đối xứng” được nhận là bình thường; “Chưa chọn kết luận” trả về chưa đủ dữ liệu.

**Kiểm chứng:**
- Playwright OKN: mặc định 50 cm; preset 1.5 → `20/400 (6/120 · LogMAR 1.30)`, v 4.0, 6 Hz; preset 3.0 → `20/200 (6/60 · LogMAR 1.00)`, v 2.0, 6 Hz; preset 10.0 → `20/60 (6/18 · LogMAR 0.48)`, v 0.6, 6 Hz; preset 0.5 → `≥20/1200`, v 10.0, 5 Hz.
- 15 cpd/50 cm → sọc `1.36 px`, cảnh báo hiện đúng; 10 cpd → 2.04 px, không cảnh báo.
- Chỉnh tay 3 cpd + 6°/s → tự chặn còn 4°/s, f_t 12.0 Hz.
- Asymmetry OD/OS: state `_direction` đúng `RTL/LTR`; nhãn T→N/N→T đổi đúng.
- Parinaud: mặc định `DOWN`, 0.5 cpd, 10°/s, 5 Hz.
- Docs modal: iframe `docs/okn_clinical_guide.html` mở được; docs page 5 section, 2 table, sidebar active, không tràn ngang; mobile 390 px không tràn ngang; docs hub card + sidebar link hiện đúng.
- Report seed: cột “Nhận định Lâm sàng Tham chiếu” hiển thị đúng ✅/⚠️ + kết luận + thị lực quy đổi cho 4 nhóm kết quả.
- `tests/run-ui-smoke.js`: **8/8 PASS**; không lỗi console nghiêm trọng.

**Lưu ý lâm sàng:** OKN là ước lượng thị lực khách quan/định khu thần kinh, không thay thế đo thị lực chủ quan chuẩn hóa; kết quả phụ thuộc hợp tác, lứa tuổi, môi trường và kỹ thuật che mắt.
