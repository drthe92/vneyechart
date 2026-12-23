Dưới đây là đề xuất tổng quan (đọc-only, chưa sửa code) sau khi kiểm tra toàn bộ các module thị lực, đăng ký menu/EMR/Dashboard/Remote/SW/test hiện có.

---

## 1. Bảng kiểm kê

| Module (file) | `testId` | Optotype & nguồn vẽ | Cự ly (`TEST_DISTANCE_GROUPS`) | Bản chất thật của test & lưu EMR |
|---|---|---|---|---|
| [etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L41-L44) | `far-vision-etdrs` *(+ clone `far-vision` tại [:737](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L737) không có trên menu)* | 10 chữ Sloan (`generated/drthe_optotype/sloan`, 500×500) | `FAR` ([main.js:250](file:///home/thebom/vision-therapy-webapp/js/main.js#L250)) | **Chuẩn ETDRS LogMAR** (14 hàng `1.0 → -0.3`, 5 chữ/dòng, gap = 1×). Có chấm từng chữ (`1.1 − 0.02×đúng`), quy tắc dừng sai ≥ 2 chữ, chọn mắt/kính, **tự lưu EMR** (`ETDRS Distance VA`), **Remote v2.1.0**. |
| [snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js#L63-L67) | `far-vision-snellen` | 10 chữ Sloan (`drthe_optotype/sloan`, 500×500) | `FAR` ([main.js:251](file:///home/thebom/vision-therapy-webapp/js/main.js#L251)) | **Bảng kim tự tháp Snellen** (11 dòng `20/200 → 20/10`, chia 2 phần `steps:[0,1]`, vạch đỏ `20/40`, vạch xanh `20/20`, gap = 1×). Chỉ hiển thị tĩnh, chưa tự lưu EMR. |
| [number_chart.js](file:///home/thebom/vision-therapy-webapp/modules/number_chart.js#L64-L69) | `far-vision-numbers` | 10 chữ số `0–9` (`drthe_optotype/numbers` + fallback 7-đoạn [optotype_paths.js:51-62](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js#L51-L62)) | `FAR` ([main.js:257](file:///home/thebom/vision-therapy-webapp/js/main.js#L257)) | **Bản sao 1:1 của `snellen_chart.js`** (11 dòng `20/200 → 20/10`, 2 phần, vạch đỏ/xanh, gap = 1×; chỉ thêm `_renderToken`/`cleanup` chống race). Chỉ hiển thị tĩnh. |
| [lea_symbols.js](file:///home/thebom/vision-therapy-webapp/modules/lea_symbols.js#L20-L24) | `far-vision-lea` | 4 hình LEA ([optotype_paths.js:94-102](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js#L94-L102), 5×5 fill) | `FAR` ([main.js:252](file:///home/thebom/vision-therapy-webapp/js/main.js#L252)) | **1 hàng LogMAR** (14 mức `1.0 → -0.3`, 4 hình/dòng, `gap = 0.4×px`). Chỉ hiển thị tĩnh. |
| [hotv.js](file:///home/thebom/vision-therapy-webapp/modules/hotv.js#L29-L33) | `far-vision-hotv` | 4 chữ `H, O, T, V` ([optotype_paths.js:122-130](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js#L122-L130), 5×5 stroke) | `FAR` ([main.js:259](file:///home/thebom/vision-therapy-webapp/js/main.js#L259)) | **1 hàng LogMAR** (14 mức `1.0 → -0.3`, 4 chữ/dòng, `gap = 0.3×px`). Gần giống hệt `lea_symbols.js`. Chỉ hiển thị tĩnh. |
| [auckland_logmar.js](file:///home/thebom/vision-therapy-webapp/modules/auckland_logmar.js#L127-L130) | `far-vision-auckland` | 10 hình vanishing Auckland (`drthe_optotype/Auckland/*.svg`, loader riêng [:99-121](file:///home/thebom/vision-therapy-webapp/modules/auckland_logmar.js#L99-L121), stroke-only `fill="none"`) | `FAR` ([main.js:258](file:///home/thebom/vision-therapy-webapp/js/main.js#L258)) | **1 hàng LogMAR** (14 mức `1.0 → -0.3`, tối đa 5 hình/dòng tự cắt nếu tràn, `gap = 1×px`, có info panel góc phải). Chỉ hiển thị tĩnh. |
| [landolt_c.js](file:///home/thebom/vision-therapy-webapp/modules/landolt_c.js#L24-L28) | `far-vision-landolt` | 1 vòng Landolt C ([optotype_paths.js:108-109](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js#L108-L109), 5×5 fill), xoay 4 hướng | `FAR` ([main.js:253](file:///home/thebom/vision-therapy-webapp/js/main.js#L253)) | **1 optotype đơn xoay 4 hướng** (14 mức LogMAR `1.0 → -0.3`). Chỉ hiển thị tĩnh. |
| [tumbling_e.js](file:///home/thebom/vision-therapy-webapp/modules/tumbling_e.js#L24-L28) | `far-vision-tumbling-e` | 1 chữ Tumbling E ([optotype_paths.js:115-116](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js#L115-L116), 5×5 fill), xoay 4 hướng | `FAR` ([main.js:254](file:///home/thebom/vision-therapy-webapp/js/main.js#L254)) | **Bản sao 99% của `landolt_c.js`** (1 chữ đơn xoay 4 hướng, 14 mức LogMAR). Chỉ hiển thị tĩnh. |
| [distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/distance_va.js#L25-L29) | `far-vision` | 10 chữ Sloan (`drthe_optotype/sloan`) | *(không dùng)* | **File chết (dead code)**: không được import ở [main.js:16-38](file:///home/thebom/vision-therapy-webapp/js/main.js#L16-L38) (id `far-vision` đang bị ghi đè bởi `etdrsChartFarVision` ở [main.js:722](file:///home/thebom/vision-therapy-webapp/js/main.js#L722)), nhưng vẫn nằm trong cache [sw.js:76](file:///home/thebom/vision-therapy-webapp/sw.js#L76). |
| [near_logmar.js](file:///home/thebom/vision-therapy-webapp/modules/near_logmar.js#L399-L402) | `near-vision-logmar` | 10 chữ Sloan ([optotype_paths.js:68-88](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js#L68-L88), 5×5 stroke) | `NEAR` ([main.js:267](file:///home/thebom/vision-therapy-webapp/js/main.js#L267)) | **Thẻ thị lực gần 40 cm** (13 mức `1.0 → -0.2`, 5 chữ/dòng, scale tuyến tính theo `getActiveNearDistanceM()`). Có toolbar 3 chế độ: Toàn bảng / 1 hàng / 1 ký tự + Crowding bars + Đảo. Chỉ hiển thị tĩnh. |
| [near_lea.js](file:///home/thebom/vision-therapy-webapp/modules/near_lea.js#L341-L344) | `near-vision-lea` | 4 hình LEA ([optotype_paths.js:94-102](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js#L94-L102), 5×5 fill) | `NEAR` ([main.js:269](file:///home/thebom/vision-therapy-webapp/js/main.js#L269)) | **Bản sao ~95% của `near_logmar.js`** (cùng bảng `PHYSICAL_HEIGHT_MM` 40 cm, cùng 3 chế độ Toàn bảng / 1 hàng / 1 hình + Crowding bars + Đảo; chỉ khác 4 hình/dòng). Chỉ hiển thị tĩnh. |
| [near_npoint.js](file:///home/thebom/vision-therapy-webapp/modules/near_npoint.js#L144-L147) | `near-vision-npoint` | Chữ văn bản Times New Roman (28 đoạn thơ/văn Việt Nam [:45-81](file:///home/thebom/vision-therapy-webapp/modules/near_npoint.js#L45-L81)) | `NEAR` ([main.js:268](file:///home/thebom/vision-therapy-webapp/js/main.js#L268)) | **Test đọc đoạn văn lão thị** (`N18 → N5`, 7 cấp). Bản chất là đánh giá chức năng đọc liên tục, không phải optotype rời. |
| [auto_distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_distance_va.js#L111-L115) | `far-vision-auto-distance-va` | Tumbling E + crowding bars (5×5 trong viewBox `-1 -1 7 7`) | `FAR` ([main.js:256](file:///home/thebom/vision-therapy-webapp/js/main.js#L256)) | **Đo thị lực xa tự động** (Hybrid Staircase `1.0 → 0.0`, tường 3 lỗi, OD rồi OS, TTS hướng dẫn che mắt). **Tự lưu EMR** (`Auto Distance VA`), bài 1 của Combo 4 bài ([main.js:231-236](file:///home/thebom/vision-therapy-webapp/js/main.js#L231-L236)). |
| [auto_near_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_near_va.js#L111-L115) | `near-vision-auto-near-va` | Tumbling E + crowding bars | `NEAR` ([main.js:270](file:///home/thebom/vision-therapy-webapp/js/main.js#L270)) | **Bản sao ~98% của `auto_distance_va.js`**, chỉ đổi cự ly `NEAR` (40 cm), tiêu đề, `test_type: 'Auto Near VA'` và nhãn metric OD/OS nhìn gần. **Tự lưu EMR**, bài 2 của Combo 4 bài. |
| [auto_BCVA_tumbling_e_for_amblyopia.js](file:///home/thebom/vision-therapy-webapp/modules/auto_BCVA_tumbling_e_for_amblyopia.js#L74-L78) | `far-vision-auto-bcva-crowding` | Tumbling E (Phase 1 có crowding bars, Phase 2 bỏ bars [:278](file:///home/thebom/vision-therapy-webapp/modules/auto_BCVA_tumbling_e_for_amblyopia.js#L278)) | `FAR` ([main.js:255](file:///home/thebom/vision-therapy-webapp/js/main.js#L255)) | **Đánh giá hiệu ứng đám đông (Crowding) cho nhược thị** — giao thức **2 pha** (bắt đầu `0.6 LogMAR`; nếu P1 > `0.1` thì chạy tiếp P2 không bars để kết luận `Crowding: DƯƠNG TÍNH / ÂM TÍNH` theo chênh lệch ≥ 0.2 LogMAR). **Tự lưu EMR** (`Auto BCVA (Crowding Eval)`). |
| [auto_contrast_e.js](file:///home/thebom/vision-therapy-webapp/modules/auto_contrast_e.js#L95-L99) | `retina-auto-contrast-e` | Tumbling E cỡ cố định `LogMAR 1.0`, đổi độ tương phản Weber (`rgb`) | `FAR` ([main.js:260](file:///home/thebom/vision-therapy-webapp/js/main.js#L260)) | **Đo độ nhạy tương phản tự động (LogCS `0.00 → 1.80`)**, có pad cảm ứng + nút "Không nhìn thấy (Blank)". **Tự lưu EMR** (`Auto Contrast E`), bài 3 của Combo 4 bài. |
| [auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js#L96-L100) | `binocular-auto-stereo-random-dot` | Canvas 2D Random-Dot Stereogram (Anaglyph Đỏ-Xanh, 3 hình Tròn/Vuông/Tam giác) | `NEAR` ([main.js:272](file:///home/thebom/vision-therapy-webapp/js/main.js#L272)) | **Đo thị giác nổi tự động (Stereoacuity `800 → 40 arcsec`)**, click/chạm trong 15s. **Tự lưu EMR** (`Auto Stereo Random Dot`), bài 4 (chốt chặng) của Combo 4 bài. |

**Ghi nhận kỹ thuật khi đọc code (chỉ báo cáo, không đề xuất đổi màu/kích thước chuẩn):**
- [near_logmar.js:295-314](file:///home/thebom/vision-therapy-webapp/modules/near_logmar.js#L295-L314) và [near_lea.js:251-266](file:///home/thebom/vision-therapy-webapp/modules/near_lea.js#L251-L266): ở chế độ 1 ký tự + crowding bars, optotype đặt tại `translate(center, center)` nhưng `center = viewSize / 2` (tâm SVG) thay vì góc trên-trái `(margin, margin)`, làm ký tự lệch xuống-phải so với 4 thanh crowding bars (thanh trên/dưới lấy tâm `cx = center`, còn chữ vẽ từ `center` đến `center + pxSize`).
- [snellen_chart.js:102](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js#L102), [number_chart.js:108](file:///home/thebom/vision-therapy-webapp/modules/number_chart.js#L108), [near_logmar.js:186](file:///home/thebom/vision-therapy-webapp/modules/near_logmar.js#L186), [near_lea.js:155](file:///home/thebom/vision-therapy-webapp/modules/near_lea.js#L155): thẻ `<svg>` chỉ có `viewBox` + `style="max-width:100%;height:auto;"` mà **không gắn `width`/`height` pixel tuyệt đối** như [etdrs_chart.js:212](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L212) và [auckland_logmar.js:186](file:///home/thebom/vision-therapy-webapp/modules/auckland_logmar.js#L186). Cần bác sĩ/dev rà lại khi refactor để bảo đảm đúng kích thước hiệu chuẩn trên mọi độ phân giải.

---

## 2. Nhóm thừa/trùng

### A. Nhóm chỉ khác **optotype** (trùng lặp 95–99% code & UX)
1. **Snellen chữ + Chữ số 0–9**: [snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js) và [number_chart.js](file:///home/thebom/vision-therapy-webapp/modules/number_chart.js) — giống từng hằng số (`ALL_ROWS`, `PARTS`, `VB_W = 1000`, vạch đỏ/xanh), chỉ khác `sloan` vs `numbers`.
2. **Landolt C + Tumbling E**: [landolt_c.js](file:///home/thebom/vision-therapy-webapp/modules/landolt_c.js) và [tumbling_e.js](file:///home/thebom/vision-therapy-webapp/modules/tumbling_e.js) — giống nhau 58/60 dòng, chỉ khác path `LANDOLT_C` vs `TUMBLING_E`.
3. **LEA xa + HOTV xa (+ Auckland xa)**: [lea_symbols.js](file:///home/thebom/vision-therapy-webapp/modules/lea_symbols.js), [hotv.js](file:///home/thebom/vision-therapy-webapp/modules/hotv.js), [auckland_logmar.js](file:///home/thebom/vision-therapy-webapp/modules/auckland_logmar.js) — đều là 1 hàng LogMAR `1.0 → -0.3` nhìn xa, chỉ khác bộ optotype (và chi tiết `gap`: `0.4×` vs `0.3×` vs `1×`, tự co số lượng hình ở Auckland).
4. **LogMAR 40 cm + LEA 40 cm**: [near_logmar.js](file:///home/thebom/vision-therapy-webapp/modules/near_logmar.js) và [near_lea.js](file:///home/thebom/vision-therapy-webapp/modules/near_lea.js) — cùng bảng chiều cao 40 cm, cùng 3 chế độ `FULL/ROW/SINGLE` + Crowding bars + Đảo, chỉ khác `SLOAN` (5/hàng) vs `LEA` (4/hàng).
5. **Mã chết/dư**: [distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/distance_va.js) (không dùng) và `etdrsChartFarVision` ([etdrs_chart.js:737](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L737), [main.js:722](file:///home/thebom/vision-therapy-webapp/js/main.js#L722)) không có nút menu.

### B. Nhóm chỉ khác **cự ly (Xa / Gần)**
1. **Auto Distance VA + Auto Near VA**: [auto_distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_distance_va.js) và [auto_near_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_near_va.js) — trùng ~98% (cùng 381 dòng, cùng Hybrid Staircase, TTS, SVG che mắt, crowding bars), chỉ khác cự ly `FAR` vs `NEAR` và chuỗi `test_type`/nhãn metric EMR.
2. **Các bảng thủ công Xa vs Gần**: về bản chất quang học đều tính kích thước theo góc thị giác ở `distanceFarM` hoặc `distanceNearM` (khác chủ yếu ở chế độ hiển thị: Gần có thêm chế độ "Toàn bảng" như thẻ đọc cầm tay, còn Xa thường dùng Snellen 2 nửa / 1 hàng / 1 ký tự).

### C. Nhóm bản chất lâm sàng khác thật sự — **PHẢI GIỮ RIÊNG**
- **ETDRS** ([etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js)): giao thức chuẩn Sloan + chấm từng chữ + Remote v2.1.0 (xem mục 4).
- **N-points 40 cm** ([near_npoint.js](file:///home/thebom/vision-therapy-webapp/modules/near_npoint.js)): test đọc đoạn văn liên tục cho lão thị (`N18–N5`, Times New Roman), không phải optotype rời.
- **Auto BCVA (Nhược thị / Crowding)** ([auto_BCVA_tumbling_e_for_amblyopia.js](file:///home/thebom/vision-therapy-webapp/modules/auto_BCVA_tumbling_e_for_amblyopia.js)): giao thức 2 pha có/không crowding bars để chẩn đoán riêng *Hiệu ứng đám đông* (có thể dùng chung hàm staircase nội bộ với Auto VA, nhưng giữ tách biệt chức năng/kết quả).
- **Auto Contrast E** ([auto_contrast_e.js](file:///home/thebom/vision-therapy-webapp/modules/auto_contrast_e.js)): đo độ nhạy tương phản `LogCS` (khác hẳn thị lực phân giải).
- **Auto Stereo Random Dot** ([auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js)): đo thị giác nổi 2 mắt `arcsec` (Anaglyph Canvas).
- **Toàn bộ 18 test ngoài nhóm thị lực** trên [index.html:169-319](file:///home/thebom/vision-therapy-webapp/index.html#L169-L319): Worth 4 Dot, Schober, Maddox Grid, Stereo Random-Dot, Astigmatism, JCC, Accommodation, Amsler, Ishihara, Pelli-Robson, Red Desat, OKN, Duochrome, Dynamic Fixation, Hiding Heidi, Dynamic Vergence — giữ nguyên, không gộp.

---

## 3. Phương án gộp đề xuất

### A. Kiến trúc module hợp nhất (2 engine dùng chung thay cho 11 file rời)

1. **Engine 1 — `modules/va_chart_unified.js` (Bảng thị lực thủ công đa optotype)**
   Gộp 9 module: `snellen_chart`, `number_chart`, `lea_symbols`, `hotv`, `auckland_logmar`, `landolt_c`, `tumbling_e`, `near_logmar`, `near_lea`.
   - **Tham số hoá theo 3 trục độc lập**:
     - `distanceMode`: `'FAR'` (áp `distanceFarM`) | `'NEAR'` (áp `distanceNearM`).
     - `optotype`: registry chuẩn hoá các bộ optotype sẵn có:
       - `sloan` (10 chữ Sloan — `drthe_optotype/sloan` hoặc `optotype_paths.SLOAN`)
       - `numbers` (0–9 — `drthe_optotype/numbers` + fallback `NUMBER_PATHS`)
       - `lea` (4 hình LEA)
       - `hotv` (4 chữ HOTV)
       - `tumbling-e` (chữ E xoay 4 hướng)
       - `landolt-c` (vòng C xoay 4 hướng)
       - `auckland` (10 hình vanishing Auckland — giữ nguyên loader `stroke-only` của [auckland_logmar.js:99-121](file:///home/thebom/vision-therapy-webapp/modules/auckland_logmar.js#L99-L121))
     - `layoutMode`:
       - `pyramid` (Snellen 2 phần `20/200→20/10`, vạch đỏ/xanh — khả dụng cho Xa với Sloan, Số, HOTV, LEA)
       - `full` (Toàn bảng thẻ 40 cm `1.0 → -0.2` — khả dụng cho Gần)
       - `row` (1 hàng LogMAR cô lập `1.0 → -0.3` cho Xa / `1.0 → -0.2` cho Gần)
       - `single` (1 optotype đơn lẻ + nút bật/tắt `Crowding bars`; với `tumbling-e`/`landolt-c` mặc định mở ở chế độ này và xoay 4 hướng)
   - **Cơ chế đổi optotype tại chỗ**: khi đổi bộ optotype, giữ nguyên mức LogMAR/`stepIndex` hiện tại (chỉ điều chỉnh nếu đang từ `pyramid` 2 phần sang `row`/`single` 14 mức thì quy đổi về mức gần nhất), tự reset/random bộ ký tự mới.

2. **Engine 2 — `modules/auto_va_engine.js` (Đo thị lực tự động Staircase)**
   Gộp 2 module trùng 98%: `auto_distance_va.js` và `auto_near_va.js` (và tách helper dùng chung `staircase`/`speak`/`eyeCoverSvg` cho `auto_BCVA_tumbling_e_for_amblyopia.js` tái sử dụng).
   - Nhận cấu hình `{ distanceMode: 'FAR' | 'NEAR', optotype: 'tumbling-e' | 'landolt-c' }`.
   - Export 2 preset instance giữ nguyên `id` và `test_type` cho Combo 4 bài: `far-vision-auto-distance-va` (`Auto Distance VA`) và `near-vision-auto-near-va` (`Auto Near VA`), đồng thời có nút chuyển nhanh `Xa | Gần` và `E | C` ngay trên màn hình Intro trước khi bấm Bắt đầu (nếu đang chạy lẻ ngoài Combo).

3. **Dọn rác**: bỏ hẳn [distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/distance_va.js) và alias không dùng `etdrsChartFarVision` ([etdrs_chart.js:737](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L737), [main.js:722](file:///home/thebom/vision-therapy-webapp/js/main.js#L722)).

### B. Vị trí & thiết kế nút chuyển optotype
- **Đặt tại thanh công cụ đáy màn hình đo** (dùng chung pattern với `.near-vision-toolbar` trong [near_logmar.js:371-393](file:///home/thebom/vision-therapy-webapp/modules/near_logmar.js#L371-L393) và `#etdrs-score-panel` trong [etdrs_chart.js:242-275](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L242-L275)):
  - Cụm chọn **Optotype** (segmented pills gọn trên desktop, `<select>` hoặc pills cuộn ngang trên `390×844`): `Chữ (Sloan) | Số (0–9) | LEA | HOTV | Chữ E | Vòng C | Auckland`.
  - Cụm chọn **Kiểu hiển thị**: ở Xa gồm `Snellen | 1 hàng | 1 chữ (+Bars)`; ở Gần gồm `Toàn bảng | 1 hàng | 1 chữ (+Bars)`.
  - Nút `🔀 Đảo` + nút `◀ / ▶` (dự phòng cho cảm ứng).
- **Tương thích `UniversalInput`**: mọi nút là `<button>` / `<select>` nên [controller.js:436-439](file:///home/thebom/vision-therapy-webapp/js/controller.js#L436-L439) tự chặn sự kiện chuột không phát nhầm `NEXT`, còn [controller.js:310-313](file:///home/thebom/vision-therapy-webapp/js/controller.js#L310-L313) tự `blur()` khi bấm mũi tên → không kẹt phím remote. Trên `≤ 768px`, chừa `padding-bottom: 80px` tránh nút `#menu-toggle-btn` góc dưới-trái.

### C. Menu mới đề xuất (khu vực Thị lực)
Từ **14 mục** (10 Nhìn xa + 4 Nhìn gần trên [index.html:70-166](file:///home/thebom/vision-therapy-webapp/index.html#L70-L166)) rút gọn còn **6 mục** rõ ràng (toàn bộ menu Diagnostic giảm từ **32 → 24 mục**, vẫn thỏa ngưỡng `>= 20` của smoke test):

| Nhóm | Menu mới (6 mục) | Thay thế cho các mục cũ |
|---|---|---|
| **Nhìn xa** | 1. **ETDRS** (`far-vision-etdrs`) | Giữ nguyên (chuẩn Sloan + chấm từng chữ + Remote) |
| **Nhìn xa** | 2. **Bảng Thị lực Xa** *(mặc định Snellen Sloan + nút đổi 7 bộ optotype & kiểu hiển thị)* | Thay **7 mục**: Snellen, Chữ số (0–9), LEA, Landolt C, Tumbling E, HOTV, LogMAR (Auckland) |
| **Nhìn xa** | 3. **Auto BCVA (Nhược thị)** (`far-vision-auto-bcva-crowding`) | Giữ nguyên (giao thức 2 pha Crowding) |
| **Nhìn gần** | 4. **Bảng Thị lực Gần** *(mặc định LogMAR 40 cm + nút đổi optotype & 3 chế độ)* | Thay **2 mục**: LogMAR 40 cm, LEA Symbols 40 cm |
| **Nhìn gần** | 5. **Đọc gần N-points** (`near-vision-npoint`) | Giữ nguyên (đọc đoạn văn lão thị) |
| **Tự động** | 6. **Auto VA (Xa / Gần)** *(chuyển Xa/Gần + E/C trên màn Intro)* | Thay **2 mục**: Auto Distance VA, Auto Near VA *(hoặc giữ 2 mục menu nếu bác sĩ muốn 1 bấm vào thẳng Xa/Gần — xem mục 7)* |

*(Lý do khuyên **tách riêng 2 nút menu "Bảng Thị lực Xa" và "Bảng Thị lực Gần"** thay vì gộp thành 1 nút duy nhất có toggle Xa/Gần: 1 bấm từ menu sẽ tự kích hoạt `applyDistanceGroup()` đúng 4m hoặc 0.4m, loại bỏ rủi ro lâm sàng do quên gạt nút Xa/Gần khi đổi khoảng cách đo).*

---

## 4. Riêng câu hỏi ETDRS: có thêm được nút chuyển optotype không?

- **Trả lời thẳng: KHÔNG NÊN.**
- **Lý do chuyên môn & kỹ thuật**:
  1. **Định nghĩa chuẩn ETDRS**: ETDRS (Ferris 1982 / ISO 8596) không chỉ là tiến trình LogMAR 0.1 mỗi dòng 5 ký tự, mà **gắn chặt với bộ 10 chữ cái Sloan** (`C, D, H, K, N, O, R, S, V, Z` — đã cân bằng độ khó nhận diện) và công thức chấm từng chữ `LogMAR = 1.1 − 0.02 × tổng chữ đúng` ([etdrs_chart.js:488](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L488)) với quy tắc dừng sai ≥ 2/5 chữ.
  2. **Đổi optotype → không còn là ETDRS**: Khi chuyển sang HOTV (4 chữ), LEA (4 hình), Tumbling E/Landolt C (4 hướng) thì xác suất đoán đúng ngẫu nhiên tăng từ 10% (1/10) lên 25% (1/4), làm sai lệch độ tin cậy của công thức chấm từng chữ và ngưỡng dừng 2 lỗi. Nếu vẫn ghi `test_type: 'ETDRS Distance VA'` ([etdrs_chart.js:664](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L664)) vào EMR cho kết quả đo bằng LEA/E/Số thì **sai chuẩn hồ sơ y khoa** và gây nhiễu so sánh dọc trên biểu đồ bệnh nhân.
  3. **Rủi ro với Remote v2.1.0 đang ổn định**: Giao diện điện thoại [remote_client.js:378-391](file:///home/thebom/vision-therapy-webapp/js/remote_client.js#L378-L391) được thiết kế chuyên biệt để render 5 nút ký tự text chữ Sloan (`data-letter`) và chạm chấm sai từng chữ. Đưa hình vẽ LEA/Auckland hoặc hướng xoay E/C vào `far-vision-etdrs` sẽ phá hợp đồng mirror hiện tại.
- **Giải pháp thay thế**:
  - Giữ `far-vision-etdrs` **thuần chuẩn ETDRS Sloan** (chuyên nghiệp, sạch dữ liệu EMR, an toàn cho Remote).
  - Đặt toàn bộ nút chuyển optotype (`Sloan | Số 0–9 | LEA | HOTV | Chữ E | Vòng C | Auckland`) ở module **Bảng Thị lực Xa** và **Bảng Thị lực Gần** mới. Khi bổ sung nút lưu EMR cho bảng chung này (giai đoạn sau), ghi rõ `test_type` + trường phụ `Bộ thị tiêu` (vd `Chữ số 0–9`, `LEA Symbols`, `Tumbling E`) để hồ sơ bệnh án minh bạch tuyệt đối.

---

## 5. Tác động

### 1. EMR & bản ghi cũ theo `testId` / `test_type` (tuyệt đối không mất dữ liệu)
- Dữ liệu đã lưu trong `localStorage` (`emr_patient_sessions`, `vision_emr_history_v1`) và Firestore (`Patients/{pid}/Sessions`) tham chiếu 2 khoá:
  - `test_type` (trong `exam.results`): dùng cho bảng báo cáo, nhận định tự động ([exam_session_manager.js:877](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L877)), sắp xếp `CLINICAL_ORDER` ([:1242-1248](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1242-L1248)), mapping `VISION_TYPE_TO_TEST_ID` ([:2003-2012](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L2003-L2012)), và Combo Banner ([:3926-3931](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L3926-L3931)).
  - `test_id` (trong `therapy_records` & Firestore `Sessions`): dùng cho Combo Banner `COMBO_TEST_ID_TO_TYPE` ([exam_session_manager.js:3895-3900](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L3895-L3900)).
- **Cách giữ đọc 100% dữ liệu cũ**:
  - **Không xoá bất kỳ entry cũ nào** trong `VISION_TYPE_TO_TEST_ID`, `CLINICAL_ORDER`, `TEST_NAMES_LIST`, `COMBO_TEST_ID_TO_TYPE`. Chỉ **bổ sung** mapping cho `testId`/`test_type` mới (nếu có).
  - Trong `testModules` ([main.js:721-753](file:///home/thebom/vision-therapy-webapp/js/main.js#L721-L753)): **giữ lại alias** (hoặc đăng ký lại `far-vision-snellen`, `near-vision-logmar`, `far-vision-auto-distance-va`, `near-vision-auto-near-va` trỏ vào instance cấu hình sẵn của engine mới) → `COMBO_TEST_IDS` ([main.js:231-236](file:///home/thebom/vision-therapy-webapp/js/main.js#L231-L236)), `TEST_DISTANCE_GROUPS` ([:247-273](file:///home/thebom/vision-therapy-webapp/js/main.js#L247-L273)), `DISTANCE_INDICATOR_IDS` ([:281-296](file:///home/thebom/vision-therapy-webapp/js/main.js#L281-L296)) và deep-link/history stack không bị gãy.

### 2. Dashboard (`js/dashboard_controller.js`)
- `VISION_TEST_ID_TO_METRIC` ([dashboard_controller.js:387-394](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js#L387-L394)) và `HISTORY_TEST_TYPE_TO_ID` ([:448-454](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js#L448-L454)) hiện chỉ nhận 5 ID: `far-vision-etdrs`, `far-vision-tumbling-e`, `far-vision-auto-distance-va`, `near-vision-logmar`, `near-vision-auto-near-va`.
- **Tác động**:
  - Giữ nguyên toàn bộ 5 key cũ trong 2 map trên → 100% điểm cũ vẽ bình thường, không mất điểm nào.
  - Nếu bảng hợp nhất mới dùng `testId` mới (vd `far-vision-chart`, `near-vision-chart`) và có lưu EMR, chỉ cần thêm 2 dòng vào `VISION_TEST_ID_TO_METRIC` và `HISTORY_TEST_TYPE_TO_ID` để đẩy lên đúng 2 series `distance_OD/OS` và `near_OD/OS`.

### 3. Remote v2.1.x (`remote_protocol.js`, `remote_host.js`, `remote_client.js`)
- Hiện chỉ mở cho đúng 2 `testId`: `ETDRS_TEST_ID = 'far-vision-etdrs'` ([remote_protocol.js:60](file:///home/thebom/vision-therapy-webapp/js/remote_protocol.js#L60)) và `M1_TEST_ID = 'catch'` ([:64](file:///home/thebom/vision-therapy-webapp/js/remote_protocol.js#L64)); [remote_client.js:351](file:///home/thebom/vision-therapy-webapp/js/remote_client.js#L351) khóa UI ETDRS khi `m.testId !== ETDRS_TEST_ID`.
- **Tác động**:
  - Vì **giữ nguyên `far-vision-etdrs` không đổi**, Remote v2.1.0 & v2.1.1 **không bị ảnh hưởng (0% regression)**.
  - Về sau, nếu muốn mở Remote cho "Bảng Thị lực Xa/Gần" hợp nhất thì lợi lớn: chỉ cần cài đặt `getMirrorState()` + `handleRemoteCommand()` **1 lần** trong `va_chart_unified.js` (thêm lệnh `SET_OPTOTYPE` vào whitelist `REMOTE_COMMANDS` + `firestore.rules`) là điều khiển được cả 7 bộ optotype từ điện thoại.

### 4. Automated tests (`npm run test:ui` và `npm run audit:ui`)
- [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js):
  - Dòng [:357](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L357): `boot.menuItems >= 20` — với đề xuất giảm 32 → 24 mục, check này **vẫn PASS**.
  - Dòng [:360, 742, 796, 878, 933, 1214, 1614](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L360): dùng `[data-test="far-vision-etdrs"]` — **vẫn PASS** vì giữ nguyên ETDRS.
  - Dòng [:740](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L740): gọi `openTest('near-vision-logmar')` — nếu nút menu "Bảng Thị lực Gần" giữ nguyên `data-test="near-vision-logmar"`, test này **không cần sửa và vẫn PASS**; ngược lại nếu đổi `data-test` sang ID mới thì phải cập nhật dòng này kèm lý do rõ ràng.
  - Bắt buộc **thêm test mới** vào `run-ui-smoke.js` cho flow đổi optotype, đổi chế độ hiển thị, và kiểm responsive `390×844` (theo quy tắc trong `AGENTS.md`).
- [tests/audit-all.js](file:///home/thebom/vision-therapy-webapp/tests/audit-all.js):
  - Dòng [:110-113](file:///home/thebom/vision-therapy-webapp/tests/audit-all.js#L110-L113) quét động `.menu-item`, không hardcode tên bài thị lực (chỉ hardcode `maddox-grid` ở [:181](file:///home/thebom/vision-therapy-webapp/tests/audit-all.js#L181)) → tự thích ứng với menu mới.

### 5. Service Worker cache (`sw.js`)
- [sw.js:9](file:///home/thebom/vision-therapy-webapp/sw.js#L9) đang ở `CACHE_NAME = 'vision-emr-cache-v11'`, liệt kê tĩnh từng file module từ [:43-77](file:///home/thebom/vision-therapy-webapp/sw.js#L43-L77) (kể cả file chết `/modules/distance_va.js` ở [:76](file:///home/thebom/vision-therapy-webapp/sw.js#L76)).
- Khi gộp/xoá file module cũ và thêm file mới, bắt buộc:
  1. Cập nhật danh sách `urlsToCache` (bỏ file đã xoá để tránh 404 làm rơi nhánh fallback `Promise.allSettled`, thêm file engine mới).
  2. Tăng `CACHE_NAME` (`v11 → v12`, ...) để client cũ hiện Update Toast và dọn cache cũ khi `activate`.

---

## 6. Kế hoạch làm theo giai đoạn

Triển khai tăng dần từ rủi ro thấp đến cao, mỗi giai đoạn độc lập, chạy đủ `npm run test:ui` + `npm run audit:ui` + kiểm viewport `390×844`:

- **Giai đoạn 0 — Dọn rác kỹ thuật (rủi ro ~0)**:
  - Xoá file chết `modules/distance_va.js`, bỏ dòng `/modules/distance_va.js` trong `sw.js`, bỏ đăng ký dư `etdrsChartFarVision` (`far-vision`) nếu xác nhận không còn nơi nào tham chiếu.
- **Giai đoạn 1 — Gộp các bảng thị lực thủ công Nhìn Gần (rủi ro thấp nhất)**:
  - Gộp `near_logmar.js` + `near_lea.js` thành **Bảng Thị lực Gần** (giữ `data-test="near-vision-logmar"` để không gãy smoke test & EMR cũ), thêm nút chuyển optotype (`Sloan | Số 0–9 | LEA | HOTV | Chữ E | Vòng C`) ngay trên `.near-vision-toolbar` có sẵn.
  - Gỡ mục `near-vision-lea` khỏi menu (vẫn giữ tương thích nếu cần). Giữ nguyên `near-vision-npoint`.
  - Lợi ích: đã có sẵn toolbar mẫu, không chạm Combo/Remote, xác nhận UX nút chuyển optotype trên desktop + `390×844` trước khi nhân rộng sang Nhìn Xa.
- **Giai đoạn 2 — Gộp 7 bảng thị lực thủ công Nhìn Xa (rủi ro trung bình)**:
  - Xây `modules/va_chart_unified.js` dùng chung engine với Giai đoạn 1, thay 7 mục (`far-vision-snellen`, `far-vision-numbers`, `far-vision-lea`, `far-vision-landolt`, `far-vision-tumbling-e`, `far-vision-hotv`, `far-vision-auckland`) bằng **1 mục menu "Bảng Thị lực Xa"** (khuyến nghị giữ `data-test="far-vision-snellen"` làm ID chính hoặc ID mới kèm alias trong `testModules`).
  - Bảo toàn đầy đủ 3 kiểu hiển thị: Snellen 2 phần (vạch đỏ/xanh), 1 hàng LogMAR (tự cắt tràn cho Auckland/Sloan), 1 ký tự đơn xoay 4 hướng (E/C) + Crowding bars.
  - **Không đụng `far-vision-etdrs`** và Remote v2.1.x.
  - Thêm smoke test cho chuyển 7 bộ optotype + chuyển kiểu hiển thị + `390×844`.
- **Giai đoạn 3 — Hợp nhất engine `auto_distance_va.js` & `auto_near_va.js` (rủi ro trung bình-cao vì gắn với Combo 4 bài & EMR/Dashboard)**:
  - Tách lõi Staircase chung vào `modules/auto_va_engine.js`, giữ nguyên 2 `testId` (`far-vision-auto-distance-va`, `near-vision-auto-near-va`) và payload `visionTestCompleted` để **Combo 4 bài nhược thị** và **Dashboard** hoạt động y hệt.
  - Tuỳ quyết định của bác sĩ ở mục 7: gộp 2 nút menu thành 1 nút "Auto VA (Xa/Gần)" (có gạt Xa/Gần ở Intro) hoặc giữ 2 nút menu gọn nhưng dùng chung 1 file code.
  - Bước phụ tùy chọn: cho `auto_BCVA_tumbling_e_for_amblyopia.js` tái sử dụng helper từ engine (giữ riêng nút menu và logic 2 pha).
- **Giai đoạn 4 — Dọn `sw.js` (bump cache) & Mở rộng Remote (tuỳ chọn sau khi chốt menu)**:
  - Sau khi menu và module ổn định, mới quay lại mở rộng pattern Remote (v2.1.x) sang `va_chart_unified.js` và các module trị liệu khác.

---

## 7. Cần quyết (câu hỏi cho Muse / bác sĩ trước khi làm code)

1. **Giữ hay đổi `testId` gốc của bảng hợp nhất?**
   - *Phương án A (khuyến nghị, ít rủi ro nhất)*: Tái dùng `far-vision-snellen` cho **Bảng Thị lực Xa** và `near-vision-logmar` cho **Bảng Thị lực Gần** (các `testId` cũ còn lại giữ alias trong `testModules` nếu cần, không mất dữ liệu EMR/Dashboard, `run-ui-smoke.js:740` pass ngay).
   - *Phương án B*: Đặt `testId` mới gọn hơn (vd `far-vision-chart`, `near-vision-chart`), giữ toàn bộ map `testId` cũ trong EMR/Dashboard để đọc lịch sử.
2. **Menu Nhìn Xa & Nhìn Gần của bảng thủ công**: Bác sĩ muốn **2 mục riêng trên menu** (`Bảng Thị lực Xa` và `Bảng Thị lực Gần` — 1 chạm là đúng cự ly 4m / 40cm) hay gộp thành **1 mục duy nhất** (`Bảng Thị lực`) rồi chọn `Xa | Gần` bên trong?
3. **Menu `Auto Distance VA` và `Auto Near VA`**: Muốn gộp thành **1 mục menu** `Auto VA (Xa / Gần)` (chọn Xa/Gần ở màn Intro; Combo 4 bài vẫn tự gọi đúng Xa rồi Gần), hay **giữ 2 mục menu riêng** nhưng gộp code nội bộ vào 1 engine?
4. **Tên hiển thị trên menu**: Có cần giữ từ khoá cũ trong nhãn menu cho quen mắt (vd: `"Snellen / Bảng Xa"`, `"LogMAR Gần 40 cm"`) hay đặt tên mới gọn hẳn (`"Bảng Thị lực Xa"`, `"Bảng Thị lực Gần"`)?
5. **Thống nhất kiểu hiển thị mặc định & lỗi nhỏ phát hiện**:
   - Khi mở **Bảng Thị lực Xa**, bác sĩ muốn mặc định vào **Snellen (kim tự tháp 2 phần)** hay **1 hàng LogMAR**?
   - Bác sĩ có muốn nhân dịp gộp ở Giai đoạn 1–2 cho phép dev sửa luôn 2 lỗi hiển thị phát hiện ở mục 1 (căn giữa optotype trong chế độ 1 ký tự + crowding bars ở bảng gần, và đảm bảo SVG kích thước pixel tuyệt đối khớp hiệu chuẩn ở Snellen/Near — *không đổi công thức hay màu sắc*) không?
