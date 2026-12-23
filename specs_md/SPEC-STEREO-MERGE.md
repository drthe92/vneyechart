**Kết luận ngay: NÊN BỎ module manual riêng (`binocular-stereo` / `stereo_anaglyph.js`) và rút gọn thành 1 mục menu duy nhất, nhưng KHÔNG nên xóa trắng khả năng điều khiển tay — phương án tối ưu là (c) gộp thành 1 test duy nhất trên nền `Auto Stereo Random Dot` có chế độ Tự động (mặc định) và Thủ công (KTV điều khiển).** Module manual hiện tại có nhiều lỗi quang học/thuật toán nghiêm trọng (ngược kênh kính trái–phải so với toàn app, không có sub-pixel, xung đột phím điều hướng) nên không thể giữ song song như hiện nay.

---

### 1. Phân tích kỹ thuật 2 module hiện có

* **Manual — `binocular-stereo`** ([stereo_anaglyph.js](file:///home/thebom/vision-therapy-webapp/modules/stereo_anaglyph.js)):
  * **Đại lượng & dải đo:** Ngưỡng stereoacuity (arcsec) ở cự ly gần 40 cm (nhóm `NEAR` trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L270)); **6 mức** `[400, 200, 100, 50, 40, 20]"`, hạt nhiễu 4 arcmin, 3 hình (Tròn/Vuông/Tam giác) cố định ở tâm màn hình.
  * **Phương pháp:** WebGL static RDS gồm 2 chế độ:
    1. *Thủ công mặc định:* KTV bấm `↑/↓` đổi mức, `←/→` đổi hình — **không có nút lưu EMR** và thiếu `customControls: true` nên **xung đột trực tiếp** với `UniversalInput` ([controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L350-L458)).
    2. *Test bán tự động (phím `T` / nút "Bắt đầu Test Tự động"):* KTV hỏi trẻ rồi bấm Đúng/Sai; cầu thang 1-down/1-up từ 400", dừng khi đạt 20" hoặc sai 2 lần.
  * **Thời gian:** ~15–60 giây.
  * **Độ tin cậy (thấp do lỗi code):**
    * **Ngược kính toàn app:** Shader ([stereo_anaglyph.js](file:///home/thebom/vision-therapy-webapp/modules/stereo_anaglyph.js#L87-L111)) viết cho *Trái Đỏ – Phải Xanh*, ngược với chuẩn toàn app *Phải Đỏ (OD) – Trái Xanh (OS)* → khi đeo kính chuẩn app, hình bị đảo từ **nổi (crossed)** sang **lõm (uncrossed)**.
    * **Lượng tử hóa pixel:** Dùng `floor(src / u_dot_size)` nên ở 40 cm (96 PPI), độ lệch 20" (~0.15 px) đến 50" (~0.37 px) bị làm tròn thô, không chính xác quang học.
    * **Lỗi đếm lỗi & đoán mò:** 3-AFC cố định ở tâm (tỷ lệ đoán trúng 33%), `currentLevelWrongCount` không reset khi lùi mức ([stereo_anaglyph.js](file:///home/thebom/vision-therapy-webapp/modules/stereo_anaglyph.js#L335-L350)), dừng do sai 2 lần vẫn báo `finalLevel` là mức **vừa bị sai** (sai 2 lần ở 400" vẫn báo 400"), hướng vuốt cảm ứng ngược với hướng dẫn ([stereo_anaglyph.js](file:///home/thebom/vision-therapy-webapp/modules/stereo_anaglyph.js#L513-L517)), màu hardcode `#FF6666/#66FFFF` không đọc `window.__anaglyphColors`.

* **Auto — `binocular-auto-stereo-random-dot`** ([auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js)):
  * **Đại lượng & dải đo:** Ngưỡng stereoacuity (arcsec) ở cự ly gần 40 cm (`getActiveNearDistanceM()`); **7 mức** `[800, 600, 400, 200, 100, 60, 40]"`, hạt nhiễu 4 arcmin, 3 hình (Tròn/Vuông/Tam giác) **vị trí ngẫu nhiên toàn màn hình** (`HIT_RADIUS_PX = 100px`).
  * **Phương pháp:** Canvas 2D bilinear noise (`sampleNoise` hỗ trợ dịch chuyển **sub-pixel**), đúng quy ước kính toàn app (OD Đỏ – OS Xanh, crossed/nổi ra ngoài), có hướng dẫn giọng nói tiếng Việt và `customControls: true`. Cầu thang **1-down/1-up + "Bức tường 3 lỗi" riêng theo từng mức** (`_mistakesMap[idx] >= 3` → dừng), timeout **15 giây/lượt**.
  * **Thời gian:** ~20–90 giây (tối đa vài phút nếu hay chạm timeout 15s).
  * **Độ tin cậy (cao hơn rõ rệt, còn 3 lỗi nhẹ cần vá):** Chống đoán mò rất tốt (chạm trúng vùng ~2–5% diện tích màn hình thay vì gọi tên 1/3). Tuy nhiên đang có lỗi: (i) khi chạm tường 3 lỗi ở `idx > 0` (vd trượt 3 lần tại 100"), [auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js#L403-L408) báo `ARCSEC_STEPS[idx]` (100") thay vì mức cuối cùng vượt qua `ARCSEC_STEPS[idx - 1]` (200"); (ii) chưa đọc `window.__anaglyphColors` dù màn intro có nhắc ([auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js#L311-L312)); (iii) không hiển thị chip `"Đo tại: 0.4 m"` và chưa ghi `'Khoảng cách (m)'` vào EMR.

---

### 2. Đối chiếu y văn — Tương đương lâm sàng?

**Hai test KHÔNG tương đương lâm sàng** do khác dải đo (800–40" vs 400–20"), khác chiều disparity thực tế trên cùng kính chuẩn app (Auto = crossed vs Manual = uncrossed do lỗi shader), và khác tác vụ tâm lý học vật lý (định vị không gian 2D có giới hạn 15s vs 3-AFC tại tâm không giới hạn thời gian).

* **Đối chiếu test chuẩn quốc tế (tại 40 cm):**
  * **Randot Preschool Stereotest** (Birch et al., 1997, *J AAPOS*; chuẩn vàng PEDIG cho trẻ em, thuần global RDS): dải **800", 400", 200", 100", 60", 40"**.
  * **TNO Stereotest** (anaglyph đỏ–xanh giống app, thuần global RDS): sàng lọc ~1980", định lượng **480", 240", 120", 60", 30", 15"**. Lưu ý y văn (Simons 1981; Garnham & Sloper 2006): anaglyph gây phân ly mạnh hơn kính phân cực nên ngưỡng đo thường kém hơn ~1 bậc ở ca có lác ẩn/phoria.
  * **Titmus Circles** (local/contour stereo): **800" → 40"** (nhiều monocular cues ở mức thô, dễ dương tính giả).
  * **Lang I/II** (không cần kính, thuần RDS): **1200"/600"/550"** và **600"/400"/200"**.
  * **Randot Circles**: **400" → 20"** (phần Shapes global RDS là 500" & 250").
* **Ngưỡng bình thường theo tuổi** (Birch et al., 2008, *J AAPOS*; AAO PPP Pediatric Eye Evaluations):
  * 3 tuổi: trung vị **100"** (giới hạn bình thường ≤ 200").
  * 4 tuổi: **60–100"**.
  * 5 tuổi: **60"**.
  * ≥ 6–7 tuổi & người lớn: **≤ 40"** (siêu tinh: 20–30"; suy giảm nhẹ: 60–100"; suy giảm thô: 200–800").
* **Test gần chuẩn lâm sàng hơn:** **`Auto Stereo Random Dot` gần chuẩn lâm sàng hơn hẳn** (trùng gần như 1:1 dải **800" → 40"** của **Randot Preschool**, thuần global RDS không có monocular cues, có sub-pixel và chống đoán mò kiểu Asteroid/digital RDS — Vancleef et al., 2019). Test Manual thiếu hoàn toàn vùng gross stereopsis **800"–600"** nên bỏ sót khả năng đánh giá giai đoạn đầu phục hồi ở bệnh nhân nhược thị/lác.

---

### 3. Giá trị riêng của chế độ Manual & điểm thiếu của Auto

* **Module `stereo_anaglyph.js` hiện tại** không có giá trị riêng nào cần giữ nguyên (chủ yếu là code cũ có bug; Combo và Dashboard cũng không dùng nó).
* **Tuy nhiên, nguyên lý "Chế độ Thủ công / KTV điều khiển" vẫn có 3 giá trị lâm sàng mà bản Auto hiện tại đang thiếu:**
  1. **Trẻ nhỏ 3–5 tuổi / màn hình TV không cảm ứng:** Trẻ không tự di chuột/click chính xác được → KTV cần hỏi trẻ "con thấy hình gì / chỉ tay lên hình" rồi tự chấm Đúng/Sai hoặc chuyển mức bằng phím.
  2. **Bệnh nhân chậm stereo-lock (> 15 giây):** Trẻ nhược thị, lác mới phục hồi hợp thị thường cần > 15–30 giây mới thấy hình nổi; timeout cứng 15s của Auto dễ chấm trượt oan.
  3. **Kiểm tra nhanh 1 mức đích & đo mức fine 20":** Auto bắt chạy tuần tự từ 800", không dừng tay sớm để lưu được, và dừng trần ở 40" (trong khi game luyện tập M5 [rds_therapy_game.js](file:///home/thebom/vision-therapy-webapp/modules/rds_therapy_game.js#L35) luyện tới 20").

---

### 4. Khuyến nghị & Kế hoạch Migration

**Khuyến nghị: Chọn phương án (c) — BỎ hẳn module cũ `stereo_anaglyph.js` và mục menu `Stereo Random-Dot`, gộp thành 1 test duy nhất trên nền `Auto Stereo Random Dot` (chế độ Tự động là mặc định cho Combo; thêm nút chuyển sang chế độ Thủ công/KTV không giới hạn 15s, chọn mức tay 800"→40" [tùy chọn thêm 20" khi PPI đủ], và nút Lưu EMR).** *(Nếu muốn tinh gọn tối đa trước mắt, có thể làm bước 1 = phương án (a) bỏ manual ngay, rồi bổ sung toggle Thủ công ở bước 2).*

**Kế hoạch migration cụ thể khi bỏ `binocular-stereo`:**
1. **Menu ([index.html](file:///home/thebom/vision-therapy-webapp/index.html#L146-L164)):** Xóa mục `<a data-test="binocular-stereo">`; giữ duy nhất `<a data-test="binocular-auto-stereo-random-dot">` (có thể đặt nhãn gọn `"Stereo Random-Dot (Auto)"` hoặc giữ `"Auto Stereo Random Dot"`).
2. **Đăng ký & testId alias ([js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L39-L40), [L265-L319](file:///home/thebom/vision-therapy-webapp/js/main.js#L265-L319), [L771-L772](file:///home/thebom/vision-therapy-webapp/js/main.js#L771-L772)):**
   * Bỏ import `stereoAnaglyphModule`; thêm alias `testModules['binocular-stereo'] = autoStereoRandomDotModule;` (theo đúng pattern `farVaChart.aliases` ở [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L761)) để mọi deep-link/script cũ gọi `binocular-stereo` không bị crash.
   * Thêm `'binocular-auto-stereo-random-dot'` vào `DISTANCE_INDICATOR_IDS` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L297-L319)) để hiện chip `"Đo tại: 0.4 m"`, giữ `'binocular-stereo': 'NEAR'` trong `TEST_DISTANCE_GROUPS` cho alias.
3. **Lịch sử EMR & Dashboard cũ ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js), [dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js)):**
   * Bản ghi cũ của manual lưu trong `exam.results[]` dưới dạng JSON tĩnh (`test_type: 'Stereo Anaglyph'`), **không phụ thuộc module JS khi xem lại/in PDF**, nên không mất lịch sử. Bản ghi `therapy_records`/Firestore chưa từng có `test_id: 'binocular-stereo'`.
   * Xóa dead code `StereoAnaglyphRefresh` tại [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1184-L1188).
   * **Vá bug nhận định tự động** tại [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1039-L1049): bổ sung `'stereo'`, `'hình nổi'`, `'độ nổi'` vào danh sách key của `find(...)` và xử lý chuỗi `'Không đạt (Trượt 800 arcsec)'` — hiện tại **cả 2 test** đều đang trả `'Chưa đủ dữ liệu để nhận định'` trên báo cáo PDF!
   * Đồng thời vá 3 điểm nhỏ ở [auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js): (i) chạm tường 3 lỗi ở `idx > 0` trả `ARCSEC_STEPS[idx - 1]` thay vì mức vừa trượt; (ii) đọc `window.__anaglyphColors`; (iii) ghi thêm `'Khoảng cách (m)'` vào `clinical_metrics`.
4. **Combo Test:** **Không bị ảnh hưởng** — `COMBO_TEST_IDS`, `collectComboResult`, `persistComboRecord` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L225-L230), [L600-L604](file:///home/thebom/vision-therapy-webapp/js/main.js#L600-L604), [L2397](file:///home/thebom/vision-therapy-webapp/js/main.js#L2397)) và Combo Banner ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L4085-L4121)) đều đã gọi duy nhất `binocular-auto-stereo-random-dot` (`window.__comboResults.stereo`).
5. **Remote Control điện thoại:** **Không cần sửa** — [remote_protocol.js](file:///home/thebom/vision-therapy-webapp/js/remote_protocol.js), [remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js), [remote_client.js](file:///home/thebom/vision-therapy-webapp/js/remote_client.js) chỉ hỗ trợ ETDRS, bảng VA hợp nhất và M1, không tham chiếu stereo.
6. **PWA Cache ([sw.js](file:///home/thebom/vision-therapy-webapp/sw.js#L11), [L107](file:///home/thebom/vision-therapy-webapp/sw.js#L107)):** Nếu xóa file `modules/stereo_anaglyph.js`, xóa dòng `'/modules/stereo_anaglyph.js'` khỏi `urlsToCache` và tăng `APP_CACHE` (`v15` → `v16`).
7. **Test tự động:**
   * [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L1108-L1162): Chuyển 3 check `'Stereo distance: ...'` sang test `binocular-auto-stereo-random-dot` (kiểm tra `distanceM = 0.4m`, chip `"Đo tại: 0.4 m"`, công thức `deltaXPx` theo `0.4m` và payload EMR có `'Khoảng cách (m)'`), đồng thời thêm check alias `window.__getTestModule('binocular-stereo')`.
   * [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L2410-L2411): Cập nhật assertion cứng `vaMenu.count === 28` → `27`.
   * [tests/audit-all.js](file:///home/thebom/vision-therapy-webapp/tests/audit-all.js#L140-L143): Quét động `.menu-item`, không cần sửa.

---

### 5. Rủi ro nếu bỏ sai

* **Không mất dữ liệu lịch sử nếu giữ JSON đọc cũ**, nhưng sẽ **gãy deep-link / test smoke** nếu quên alias `binocular-stereo` hoặc quên cập nhật `vaMenu.count === 28` và 3 check Stereo trong `tests/run-ui-smoke.js`.
* **Mất khả năng khám nhóm bệnh nhân đặc biệt** (trẻ 3–5 tuổi chưa dùng được chuột, bệnh nhân khám trên TV không cảm ứng, bệnh nhân stereo-lock chậm > 15s) nếu xóa hẳn chế độ thủ công mà không bổ sung chế độ KTV/tắt timeout 15s vào bản Auto.
* **Lệch ngưỡng lâm sàng +1 bậc trên toàn bộ ca dừng sớm** nếu chuyển sang dùng duy nhất Auto mà không vá lỗi `ARCSEC_STEPS[idx]` (báo mức bị trượt 3 lần thay vì mức đạt cuối cùng).
* **Báo cáo PDF tiếp tục thiếu nhận định Stereo** nếu không sửa bộ tìm key trong `getClinicalInterpretation()`.
* **Lỗi cài đặt PWA / cache rác** nếu xóa file `modules/stereo_anaglyph.js` mà quên gỡ khỏi `sw.js` và quên bump `APP_CACHE`.

---

### Bảng so sánh 2 test Stereo Random-Dot

| Tiêu chí | Manual (`Stereo Random-Dot`) | Auto (`Auto Stereo Random Dot`) |
|---|---|---|
| **Module / Menu** | [stereo_anaglyph.js](file:///home/thebom/vision-therapy-webapp/modules/stereo_anaglyph.js) (`data-test="binocular-stereo"`) | [auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js) (`data-test="binocular-auto-stereo-random-dot"`) |
| **Đại lượng đo** | Ngưỡng stereoacuity (arcsec), global RDS WebGL (đang bị ngược kênh → uncrossed khi đeo kính chuẩn app; không sub-pixel) | Ngưỡng stereoacuity (arcsec), global RDS Canvas 2D (đúng chuẩn OD Đỏ – OS Xanh → crossed; có bilinear sub-pixel) |
| **Dải đo & bước nhảy** | **6 mức:** `400, 200, 100, 50, 40, 20"` (thiếu gross 800"/600"; mức 20–50" sai số lượng tử pixel) | **7 mức:** `800, 600, 400, 200, 100, 60, 40"` (khớp Randot Preschool; chưa có mức fine 20") |
| **Phương pháp** | Manual (`↑/↓` mức, `←/→` hình, không lưu EMR) + bán tự động 1-down/1-up, 3-AFC tại tâm, 2 lỗi dừng (nhiều bug) | Tự động hoàn toàn: hình hiện vị trí ngẫu nhiên toàn màn hình, click/chạm trong 15s, 1-down/1-up + tường 3 lỗi theo từng mức, có giọng nói VI |
| **Thời gian làm bài** | ~15–60 giây (không giới hạn thời gian/lượt) | ~20–90 giây (tối đa 15 giây/lượt) |
| **EMR `test_id` / `test_type`** | Không có trong `VISION_TYPE_TO_TEST_ID` / Combo / Dashboard; lưu `results[]` với `test_type: 'Stereo Anaglyph'` (chỉ ở chế độ phím `T`) | `test_id: 'binocular-auto-stereo-random-dot'`, `test_type: 'Auto Stereo Random Dot'`; tích hợp đầy đủ Combo (`window.__comboResults.stereo`), Banner & Dashboard (`y-stereo`) |

*(Lưu ý: Theo yêu cầu của bạn, đây là báo cáo rà soát đọc-only bằng văn bản thuần — chưa sửa file hay chạy lệnh nào. Khi bạn duyệt phương án, mình sẽ triển khai bước tiếp theo.)*
