# Kế hoạch triển khai (Plan v2) — Vision Therapy WebApp

> Bản cập nhật v2 tiếp thu phản biện R1–R6 từ Muse, bổ sung phân tích nét (stroke) cho Mục 8, và thu hẹp câu hỏi xác nhận cho bác sĩ bằng đề xuất mặc định rõ ràng (không tự quyết thay bác sĩ). Chỉ trình bày kế hoạch, chưa sửa code.

---

## Tóm tắt câu hỏi cần bác sĩ chốt trước khi code

- **Chặn bắt buộc (không code mục tương ứng khi chưa có câu trả lời):**
  1. **Mục 8 (Auckland / TAO):** Bác sĩ thấy hình Auckland hiện tại đang **quá to** hay **quá nhỏ** so với Sloan/Numbers/LEA ở cùng mức LogMAR, và chốt hệ số `K` nào (`1.00` / `1.52` / `1.646` — xem bảng so sánh ở Mục 8)? *(Khả năng cao là thấy quá to do nhảy +52% so với các bộ khác, nhưng tuyệt đối không sửa theo phỏng đoán.)*
  2. **Mục 6 Q1 (Snellen trên màn hẹp):** Ở màn hẹp (vd điện thoại 390×844), bác sĩ có đồng ý áp dụng nguyên tắc **rút bớt số chữ/hàng + cảnh báo gọn** (tương tự Mục 7 mà bác sĩ đã đồng ý) cho bảng Snellen hay muốn giữ nguyên số chữ mỗi hàng và cho cuộn ngang?
- **Câu xác nhận có đề xuất mặc định (sẽ làm theo đề xuất nếu bác sĩ xác nhận/không phản đối):**
  3. **Mục 1 Q1 (Trục loạn thị):** Đề xuất mặc định: ẩn hoàn toàn khối V Maddox lúc mới mở; khi chọn trục thì **khối V + đường highlight xanh cùng hiện**.
  4. **Mục 1 Q2 (Nút Reset Trục loạn thị):** Đề xuất mặc định: Reset đưa về đồng hồ gốc **và tắt luôn nền Duochrome về nền trắng**.
  5. **Mục 4 (Hiệu chuẩn thẻ tín dụng bằng cuộn chuột):** Đề xuất mặc định theo quy ước web: **cuộn lên = to (+), cuộn xuống = nhỏ (−), bước 1 px, giữ Shift = 5 px**. (Tiến hành theo quy ước này nếu bác sĩ không phản đối.)
  6. **Mục 5 (Thứ tự 5 bài Auto):** Đề xuất mặc định: `Auto Distance VA` → `Auto Near VA` → `Auto BCVA (Nhược thị)` → `Auto Contrast E` → `Auto Stereo Random Dot`.
  7. **Mục 6 Q2 (Kiểu vạch đánh dấu Snellen):** Đề xuất mặc định: **gạch chân ngắn dưới số nhãn 2 bên** (giữ dáng vạch ngang quen thuộc, không cắt chữ số); thêm vạch màu cam `#ea580c` cho hàng 20/70 (cạnh đỏ 20/40 và xanh 20/20); cập nhật ghi chú docs là tùy chọn.

---

## Chi tiết 8 mục

### Mục 1 — Mặt đồng hồ loạn thị: ẩn Maddox V lúc mở, thêm Reset, dọn state khi rời bài

- **Hiện trạng & chứng cứ:**
  - [astigmatism.js](file:///home/thebom/vision-therapy-webapp/modules/astigmatism.js#L136-L138): `drawDial()` gọi `drawMaddoxIndicator(...)` vô điều kiện → mở bài lên đã thấy khối V ở 0° dù `_selectedAxis === null`.
  - [astigmatism.js](file:///home/thebom/vision-therapy-webapp/modules/astigmatism.js#L317-L357): `_renderInfo()` luôn hiện `Maddox V: ${rotation}°`, không có nút Reset / phím tắt Reset.
  - [astigmatism.js](file:///home/thebom/vision-therapy-webapp/modules/astigmatism.js#L359-L371): `cleanup()` chỉ gỡ canvas và event listener, không xóa `_selectedAxis`, `_selectedHour`, `_currentIndex`, `_isDuochrome` → thoát ra vào lại vẫn giữ trạng thái cũ.
- **Thay đổi dự kiến:**
  - Trong `drawDial()`: chỉ gọi `drawMaddoxIndicator(...)` khi có trục được chọn (`showMaddox = this._selectedAxis !== null`). Khi chọn trục bằng click hoặc phím `←`/`→`, khối V và highlight xanh cùng hiện *(chờ xác nhận Mục 1 Q1)*.
  - Thêm nút **↺ Đặt lại** (`#astig-reset-btn`) cạnh nút Lưu trong `_renderInfo()` và phím tắt `R` trong `_keyHandler`: đặt `_selectedAxis = null`, `_selectedHour = null`, `_currentIndex = 0`, và `_isDuochrome = false` *(chờ xác nhận Mục 1 Q2)* rồi render lại.
  - Khi chưa chọn trục, ẩn dòng `Maddox V: 0°` trong thanh info và ghi thêm `[R] đặt lại`.
  - Trong `cleanup()`: reset sạch `_selectedAxis = null`, `_selectedHour = null`, `_currentIndex = 0`, `_isDuochrome = false`.
- **Kiểm thử:** Thêm check trong [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js): mở `astigmatism` kiểm tra `_selectedAxis === null` (không vẽ V), click chọn trục → bật nút Lưu + nút Đặt lại → bấm Đặt lại → về trạng thái gốc; chuyển sang bài khác rồi quay lại xác nhận state đã sạch.

---

### Mục 2 — ETDRS: chuyển chọn mắt xuống panel, sửa cảnh báo mâu thuẫn `5/5` khi tràn dọc

- **Hiện trạng & chứng cứ:**
  - [etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L290-L292): cụm chọn mắt `#etdrs-eye` (`.vt-segmented` OD | OS | OU) đang đặt trong `#etdrs-hud` phía trên, lẫn control tương tác vào dải thông số.
  - [etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L253-L266): `this._insufficientRow = (n < LETTERS_PER_ROW) || tooTall;` nhưng text cảnh báo cố định viết `(hiển thị ${n}/5) — kết quả sẽ ghi “không đủ 5 chữ/dòng”`, và `_saveScore()` ([etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L753)) luôn ghi `'Lưu ý hiển thị': 'không đủ 5 chữ/dòng'`. Khi màn rộng đủ 5 chữ ngang (`n === 5`) nhưng thấp dọc (`tooTall === true`), UI hiện câu vô lý `hiển thị 5/5 — không đủ 5 chữ/dòng`.
- **Thay đổi dự kiến:**
  - Chuyển nguyên khối `#etdrs-eye` (giữ nguyên toàn bộ ID, `data-eye`, `data-test="etdrs-eye-OD|OS|OU"`, xác nhận P0-3 và Remote mirror) từ `_hudHtml()` xuống hàng đầu `.etdrs-panel__row` trong `_scorePanelHtml()`, đặt **trước** `#etdrs-lens` ([etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js#L322-L332)). Khi đó `#etdrs-hud` hoàn toàn chỉ hiển thị thông số (0 control tương tác).
  - Tách 2 cờ `_insufficientWidth = (n < LETTERS_PER_ROW)` và `_tooTall = tooTall` (`_insufficientRow = _insufficientWidth || _tooTall` để giữ tương thích mirror `insufficientRow`):
    - Chỉ thiếu ngang (`n < 5`, `!tooTall`): thông điệp gọn về thiếu ngang (`hiển thị ${n}/5`), EMR ghi `'Lưu ý hiển thị': 'không đủ 5 chữ/dòng'`.
    - Đủ 5 chữ nhưng tràn dọc (`n === 5`, `tooTall`): thông điệp gọn về tràn chiều cao khung đo, KHÔNG nói "5/5 — không đủ 5 chữ/dòng", EMR ghi `'Lưu ý hiển thị': 'chiều cao vượt khung hiển thị'`.
    - Cả hai: gộp ngắn gọn cả thiếu số chữ và tràn chiều cao.
- **Ảnh hưởng test (R6):**
  - Check C1 ở [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L6630-L6645) là **presence-based** (kiểm tra các điểm dừng OS, OU, `#etdrs-lens`, `#etdrs-shuffle-btn`, `#etdrs-save-btn` và ≥1 nút số có xuất hiện trong 22 lần Tab từ `#etdrs-eye [data-eye="OD"]`, không assert thứ tự tuyệt đối). Việc đặt `#etdrs-eye` vào `#etdrs-score-panel` trước `#etdrs-lens` giữ nguyên tập điểm dừng → **không cần sửa logic C1**.
  - **Thêm check mới** trong [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js):
    1. `document.querySelectorAll('#etdrs-hud button, #etdrs-hud select, #etdrs-hud input').length === 0`
    2. `!!document.querySelector('#etdrs-score-panel #etdrs-eye')`
    3. Case `n === 5 && tooTall`: không xuất hiện chuỗi `5/5` trong `#etdrs-warning`.

---

### Mục 3 — Nút menu: đưa lên góc trên-trái gọn 44×44, tắt tự mở khi rê chuột, chừa lề đúng phạm vi

- **Hiện trạng & chứng cứ:**
  - Nguyên nhân thật **duy nhất** gây mở menu nhầm khi rê chuột góc dưới-trái là listener `mousemove` toàn cục ở [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1822-L1833) (`e.clientX < 120 && e.clientY > window.innerHeight - 120`).
  - `#menu-hotzone` ở [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L331) và [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L464-L472) có `pointer-events: none` (div vô hình đang inert, không kích hoạt sự kiện gì).
  - Phím `` ` `` / `~` mở/đóng menu đã có ở [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1705), nhưng `title` của `#menu-toggle-btn` ở [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L323) đang viết sai là `(Tab / nút Forward / góc dưới-trái)` (phím `Tab` không mở menu mà chỉ di chuyển focus khi menu đã mở).
  - Nút `#menu-toggle-btn` đang chiếm `90×90 px` ở góc dưới-trái ([style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L430-L447)) và `72×72 px` ở ≤768px ([style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3150-L3156)), buộc nhiều khung phải chừa đáy 84 px:
    - [ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L440-L443): `.vt-shell--vertical, .vt-shell--split { padding-bottom: 84px; }`
    - [ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L466-L468): `.vt-result-page { padding: 12px 12px 84px; }`
    - [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L2933-L2934): `#display-board.va-chart-active { padding-bottom: 96px; }` (bị ghi đè bên dưới)
    - [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3081-L3082) và [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3145-L3146): `#display-board.va-chart-active { padding: 10px 10px 84px; }` (bị khai báo lặp 2 lần).
- **Thay đổi dự kiến:**
  1. **Bước bắt buộc (R1):** Xóa/vô hiệu hoàn toàn listener `mousemove` ở [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1822-L1833).
  2. **Dọn sạch:** Xóa luôn `#menu-hotzone` ở [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L331) và [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L464-L472) cho gọn DOM/CSS *(ghi rõ: div này vốn inert, xóa một mình nó không sửa được lỗi tự mở menu)*.
  3. **Vị trí & kích thước `#menu-toggle-btn`:** Đưa lên góc trên-trái (`top: 8px; left: 8px; bottom: auto; width: 44px; height: 44px; border-radius: 10px;`, SVG icon `24×24px`), giữ đủ chuẩn chạm tối thiểu `44×44 px` trên cả desktop lẫn mobile. Cập nhật tooltip ở [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L323) thành `"Hiện/ẩn menu (phím ~ / ` / nút chuột phụ)"`.
  4. **Chừa lề HUD đúng phạm vi (R2):**
     - **Desktop (>900px):** CHỈ thêm `padding-left: 64px` cho HUD **căn trái** — cụ thể là `.vt-hud--auto` ([ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L562)) và kiểm tra mọi HUD căn trái khác khi triển khai (vd `.vt-result-page__header` nếu tiêu đề sát mép trái ở viewport hẹp). **KHÔNG** áp `padding-left: 64px` lên `.vt-hud` nói chung, `#etdrs-hud` ([ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L716)) hay `.va-chart-hud` ([style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L2974)) vì chúng căn giữa — thêm padding trái sẽ làm lệch tâm HUD.
     - **Mobile/Tablet (≤900px):** Tăng `margin-top` từ `38px` lên `52px` cho `#etdrs-hud` ([ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L880)), `.va-chart-hud` ([style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3092)) và áp vùng trống trên tương ứng cho `.vt-hud--auto` để tránh cả `#menu-toggle-btn` góc trên-trái (`8 + 44 = 52px`) lẫn chip `#distance-indicator` góc trên-phải.
  5. **Dọn padding đáy 84px/96px không còn cần thiết (xem phản hồi R3 bên dưới):** Gỡ chừa đáy 84px/96px vốn dành cho nút menu cũ ở đáy màn hình tại [ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L442), [ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L467), [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L2934) và [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3082) / [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3146) (hợp nhất bỏ khối lặp), thay bằng padding đáy gọn (`12px`–`16px`) để giải phóng thêm chiều cao cho vùng đo trên mobile 390×844.
- **Kiểm thử:** Kiểm tra cả 1920×1080 và 390×844: rê chuột xuống góc dưới-trái không mở menu; nút menu nằm góc trên-trái 44×44; `#etdrs-hud` cân giữa; `.vt-hud--auto` không bị nút menu đè; mobile không đè chip khoảng cách và không còn khoảng trắng dư 84px ở đáy.

---

### Mục 4 — Hiệu chuẩn thẻ tín dụng: chặn wheel leak và hỗ trợ chỉnh cỡ thẻ bằng con lăn chuột

- **Hiện trạng & chứng cứ:**
  - [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L482-L496): `_onWheel()` không có guard `inModal` (khác với `_onKeydown` ở dòng 297–299 và `_onMouseDown` ở dòng 437) → khi modal đang mở, lăn chuột bị rò xuống bài test phía sau (`NEXT`/`PREV`) và `e.preventDefault()` chặn scroll trong modal.
  - [credit_card_calibration.js](file:///home/thebom/vision-therapy-webapp/js/credit_card_calibration.js#L90-L136) & [L238-L249](file:///home/thebom/vision-therapy-webapp/js/credit_card_calibration.js#L238-L249): slider `min="100" max="2500" step="0.5"`, nút `[−]`/`[+]` và phím `←`/`→` chỉnh `±0.5 px`, chưa có handler `wheel`.
- **Thay đổi dự kiến:**
  - **Chặn leak toàn cục:** Trong `_onWheel()` ở [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L482-L496), thêm guard `inModal` (cùng danh sách selector modal với `_onKeydown`, cộng thêm `#sidebar`) — nếu sự kiện nằm trong modal/sidebar thì `return` ngay, không phát `NEXT`/`PREV` và không gọi `e.preventDefault()`.
  - **Hỗ trợ con lăn chuột trong modal hiệu chuẩn:** Trong [credit_card_calibration.js](file:///home/thebom/vision-therapy-webapp/js/credit_card_calibration.js), gắn listener `wheel` (`{ passive: false }`) lên `.cc-modal-box` (hoặc vùng `.cc-stage` + `.cc-slider-container` để nếu modal dài cần cuộn dọc ở mobile vẫn không kẹt, còn trên desktop hộp modal không cuộn thì bắt trên toàn box) và gỡ sạch trong `hideModal()`:
    - Cuộn lên (`deltaY < 0`) → tăng kích thước (+), cuộn xuống (`deltaY > 0`) → giảm (−); bước `1 px`, giữ `Shift` = `5 px` *(theo đề xuất mặc định, tiến hành nếu bác sĩ không phản đối)*.
    - Clamp trong `[100, 2500]`, gọi `_applySize()` và `_saveAndSync()`, gọi `e.preventDefault()` + `e.stopPropagation()`.
    - Cập nhật hướng dẫn `.cc-instruction` ghi rõ hỗ trợ cuộn chuột (giữ `Shift` để chỉnh nhanh).
- **Kiểm thử:** Mở modal hiệu chuẩn trên nền ETDRS → lăn chuột: cỡ thẻ thay đổi đúng chiều/bước, `stepIndex` của ETDRS phía sau không đổi; đóng modal → lăn chuột trên ETDRS vẫn hoạt động bình thường.

---

### Mục 5 — Menu chính: gom 5 bài Auto về một cụm ở cuối danh sách

- **Hiện trạng & chứng cứ:**
  - 5 mục Auto hiện nằm rải ở 3 nhóm trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html):
    - `far-vision-auto-bcva-crowding` ([L102](file:///home/thebom/vision-therapy-webapp/index.html#L102), `far-vision`)
    - `far-vision-auto-distance-va` ([L111](file:///home/thebom/vision-therapy-webapp/index.html#L111), `far-vision`)
    - `near-vision-auto-near-va` ([L134](file:///home/thebom/vision-therapy-webapp/index.html#L134), `near-vision`)
    - `binocular-auto-stereo-random-dot` ([L168](file:///home/thebom/vision-therapy-webapp/index.html#L168), `binocular`)
    - `retina-auto-contrast-e` ([L248](file:///home/thebom/vision-therapy-webapp/index.html#L248), `neuro`)
  - `TEST_DISTANCE_GROUPS` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L241-L279)) ánh xạ theo `testId`, không phụ thuộc `data-group` trong DOM.
  - [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L2943-L2961) hiện kiểm tra `count === 28` và `vaItems.length === 8` (lọc `data-group === 'far-vision' || 'near-vision'`).
- **Thay đổi dự kiến:**
  - Di chuyển cả 5 thẻ `<a>` xuống cuối `.menu-items` trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html), đổi `data-group="auto"`, giữ nguyên `data-test` ID, icon và nhãn.
  - Thứ tự đề xuất *(chờ bác sĩ xác nhận)*: `Auto Distance VA` → `Auto Near VA` → `Auto BCVA (Nhược thị)` → `Auto Contrast E` → `Auto Stereo Random Dot`.
  - Cập nhật check ở [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L2943-L2961) có lý do rõ ràng: tổng menu giữ nguyên `28`, nhóm thủ công Xa/Gần còn `5` mục, nhóm `data-group="auto"` có đủ `5` mục ở cuối danh sách (kiểm tra thêm thứ tự và `COMBO_TEST_IDS` / `applyDistanceGroup` không đổi).

---

### Mục 6 — Bảng Snellen: chia 3 trang cố định (động fallback), sửa vạch cắt số, bỏ bề rộng cứng 1000px

- **Hiện trạng & chứng cứ:**
  - [snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js#L44-L47): `PARTS` chia 2 phần; Phần 1 (`20/200 → 20/40`) cao ~`813 px` ở 4 m, 96 PPI → vượt stage laptop 768p/900p và mobile 390×844.
  - [snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js#L49): `VB_W = 1000` cố định → mọi màn `< 1000 px` đều bị tràn ngang kể cả ở các hàng nhỏ.
  - [snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js#L131): `vbH = Math.max(vbH, 400)` ép chiều cao tối thiểu 400 px dù trang nhỏ hơn.
  - [snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js#L143-L152): vạch màu và chữ số nhãn dùng chung `y = yCursor + px * 0.5`, đồng thời đường `x1 = LABEL_X - 36` → `x2 = LABEL_X + 70` chạy xuyên qua `x = LABEL_X` → **vạch cắt ngang giữa chữ số** 20/40 và 20/20.
- **Thay đổi dự kiến:**
  1. **Chia trang mặc định 3 trang CỐ ĐỊNH, chia động chỉ là fallback (R4):**
     - 3 trang cố định:
       - Trang 1: `[20/200, 20/100]` — cao ~`440 px` (không tính đệm dưới) / ~`495 px` (có đệm `0.5H`) ở 4 m, 96 PPI.
       - Trang 2: `[20/70, 20/50, 20/40]` — cao ~`275 px` ở 4 m, 96 PPI.
       - Trang 3: `[20/32, 20/25, 20/20, 20/16, 20/13, 20/10]` — cao ~`220 px` ở 4 m, 96 PPI.
     - Vừa gọn từ laptop 768p tới điện thoại 390×844 ở 4 m, và nội dung trang ổn định khi resize (dễ đoán cho bác sĩ, dễ test, dễ đồng bộ Remote mirror).
     - **Fallback động (4+ trang):** chỉ tách thêm trang từ một trang cố định khi chiều cao thực của trang đó vẫn vượt `availH` của stage. Ví dụ cụ thể: ở khoảng cách **6 m** trên điện thoại **390×844**, Trang 1 (`20/200 + 20/100`) cao ~`660 px` > stage `~560 px` → tự tách Trang 1 thành `[20/200]` và `[20/100]`, tổng thành **4 trang**.
     - Gỡ sàn cứng `Math.max(vbH, 400)` ([snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js#L131)) để Trang 2 và Trang 3 không bị đệm thừa; cập nhật `steps`, HUD (`Snellen N phần`), và Remote mirror (`rowTotal`, `levelTotal`) dùng số trang hiện hành thay vì hằng 2.
  2. **Sửa vạch đánh dấu (Q2):**
     - Không vẽ vạch trùng `y` của chữ số. Theo đề xuất mặc định *(chờ xác nhận Q2)*: vẽ **gạch chân ngắn dưới số nhãn 2 bên** (`y = yCursor + px * 0.5 + labelSize * 0.65`, nằm trọn dưới nhãn trái/phải, tuyệt đối không chạm chữ số hay optotype).
     - 3 mốc màu: `20/70` cam `#ea580c`, `20/40` đỏ `#e53935`, `20/20` xanh dương `#1e88e5`.
  3. **Bề rộng SVG không cứng 1000px & xử lý màn hẹp (Q1):**
     - Tính `vbW` vừa khít nội dung thực (`maxRowGlyphsW + 2 * labelColW`, giữ nguyên `1px viewBox = 1 CSS px`, không co nhỏ optotype).
     - Nếu bác sĩ đồng ý ở **Mục 6 Q1**, áp dụng rút bớt số chữ/hàng khi bề rộng khả dụng cho glyph không đủ (kèm cảnh báo gọn trên HUD); nếu bác sĩ muốn giữ đủ số chữ, giữ nguyên và chỉ cảnh báo + cho cuộn ngang khi thật sự tràn.
- **Kiểm thử:** Kiểm tra ở 1920×1080 (4 m → đúng 3 trang), 390×844 (4 m → 3 trang, 6 m → fallback 4 trang); kiểm tra tọa độ SVG `line.y1 > text.y` (vạch không cắt chữ số); kiểm tra Remote mirror vẫn khớp `rowIndex/rowTotal`.

---

### Mục 7 — Bảng thị lực hợp nhất (`ROW`): tự rút số ký tự vừa khung thay vì tràn ngang + cảnh báo HUD

- **Hiện trạng & chứng cứ:**
  - [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L514-L516): `_fitCount(count)` trả thẳng `count` (= 5).
  - Trên điện thoại 390×844 (4 m, 96 PPI), chế độ 1 hàng (ROW) bị tràn ngang nặng ở các mức LogMAR lớn (`1.0` → `0.3`), buộc bác sĩ cuộn ngang.
  - Kiểm tra thực tế ở [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L518-L528): chế độ ROW hiện **không** render nhãn Snellen/thập phân 2 bên trong `.va-chart-row` (thông số nằm ở `.va-chart-hud` trên cùng), nhưng `#display-board.va-chart-active` có padding 10–12px và các bộ như Auckland có tỷ lệ `vb.w / vb.h ≠ 1` (`flower`: `41.98/40.5`).
- **Thay đổi dự kiến (R5):**
  - Đo `availW` là **bề rộng khả dụng thực dành cho glyph**: lấy `stage.clientWidth` trừ `paddingLeft + paddingRight` của stage/row (và trừ bề rộng nhãn 2 bên nếu sau này ROW có thêm nhãn; bước kiểm tra rõ ràng lúc code: xác nhận `.va-chart-row` không có nhãn bên hoặc cộng đúng kích thước thực của nhãn vào phần trừ).
  - Trong `_fitCount(keys, pxSize, logmar, availW)`: tính tổng bề rộng thực của `n` glyph đầu tiên (`Σ renderW_i + (n - 1) * gap`, với `renderW_i = pxSize * vb.w / vb.h` và `gap = pxSize * _gapFactor(logmar)`), giảm `n` từ `perRow` xuống tối thiểu `1` cho đến khi vừa `availW`.
  - Bảng tham khảo số chữ `n` với bộ vuông (`gap = 1.0H`, vd Số/Chữ E) ở 4 m, 96 PPI, `availW = 370 px` (390 − 2×10px, không nhãn bên):
    - LogMAR `1.0 / 0.9 / 0.8`: `n = 1` *(không có crowding bars!)*
    - LogMAR `0.7 / 0.6`: `n = 2`
    - LogMAR `0.5 / 0.4`: `n = 3`
    - LogMAR `0.3`: `n = 4`
    - LogMAR `≤ 0.2`: `n = 5`
  - Khi `n < spec.perRow`: hiển thị cảnh báo gọn trên thanh cảnh báo ngay dưới HUD:
    - Với `n >= 2`: ghi rõ đang rút còn `${n}/${perRow}` chữ do màn hẹp (giữ đúng kích thước góc hiệu chuẩn).
    - Với **`n === 1`** (LogMAR `1.0–0.8` ở 390px): cảnh báo **bắt buộc** nêu rõ đang hiển thị **1 ký tự đơn lẻ không có crowding bars** (gợi ý chuyển chế độ `1 chữ (+Bars)` nếu cần hiệu ứng chen chúc).
  - Khi resize cửa sổ (debounce): tính lại `_fitCount` và re-render hàng hiện tại (không chỉ gọi `_refreshWarning()` như [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L946-L948) hiện tại).
- **Kiểm thử:** Test 390×844 ở LogMAR `1.0` (`n=1` + cảnh báo không crowding bars), `0.5` (`n=3`), `0.2` (`n=5`, không cảnh báo); test 1920×1080 (`n=5` mọi mức); xác nhận `chartW <= availW` và kích thước `height` của từng `<svg>` giữ nguyên chuẩn hiệu chuẩn.

---

### Mục 8 — Auckland (TAO): chốt lại hệ số kích thước `K` dựa trên phân tích quang học (CHỜ BÁC SĨ CHỐT)

- **Hiện trạng & chứng cứ:**
  - [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L70-L72) và [L451](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L451): `TAO_SIZE_FACTOR = 7.6 / 5 = 1.52` (theo Hamm et al. 2018b, khung TAO regular tương đương 0.0 LogMAR ở 7.6').
  - 10 file SVG trong `generated/drthe_optotype/Auckland/`: 7 file `viewBox="0 0 41.14 41.14"`, `butterfly` `41.15×41.14`, `moon` `41.14×41`, `flower` `41.98×40.5`; tất cả có `stroke-width: 5px` (tỷ lệ nét/khung = `5 / 41.14 ≈ 0.1215`, mảnh hơn tỷ lệ `1/5 = 0.20` của Sloan).
- **Bảng đối chiếu kích thước & bề dày nét để bác sĩ cân nhắc (không quyết thay):**
  - Mốc chuẩn Sloan ở LogMAR `0.0`, 4 m, 96 PPI: chiều cao khung `5.0'` = `5.82 mm` (`22.0 px`), bề dày nét = **`1.00 MAR`** (`1.16 mm` / `4.40 px`).
  - Công thức nét Auckland theo hệ số `K`: `stroke_MAR = (5 / 41.14) × 5 × K ≈ 0.608 × K` MAR.

  | Phương án hệ số `K` | Góc khung ở 0.0 LogMAR | Chiều cao khung (4 m, 96 PPI) | So với Sloan cùng LogMAR | Bề dày nét (MAR) | Nhận xét lâm sàng |
  |---|---:|---:|---:|---:|---|
  | **`K = 1.00`** | `5.00'` | `5.82 mm` (`22.0 px`) | `1.00×` (bằng khung Sloan) | **`0.61 MAR`** | Khung đều hàng khi đổi bộ ký tự, nhưng nét mảnh hơn Sloan ~39% (khó nhìn hơn chuẩn 0.0 LogMAR). |
  | **`K = 1.52`** *(hiện tại)* | `7.60'` | `8.84 mm` (`33.4 px`) | `1.52×` (+52%) | **`0.92 MAR`** | Đúng bài báo Hamm et al. 2018b (TAO regular), nét gần sát Sloan; nhược điểm là hình nhảy to +52% khi chuyển từ Số/LEA/Sloan sang Auckland. |
  | **`K = 1.646`** (`41.14/25`) | `8.23'` | `9.57 mm` (`36.2 px`) | `1.65×` (+65%) | **`1.00 MAR`** | Bề dày nét khớp đúng chuẩn 1.00 MAR của Sloan, nhưng khung còn to hơn hiện tại (+8.3%). |

- **Cổng chặn bắt buộc:** Khả năng cao bác sĩ cảm thấy Auckland hiện tại **quá to** (vì nhảy +52% so với các bộ khác ở cùng LogMAR), nhưng **tuyệt đối không sửa theo phỏng đoán**. Chỉ sửa hằng số `TAO_SIZE_FACTOR` (và chú thích/tài liệu + test kèm theo) **sau khi bác sĩ trả lời rõ** là đang quá to hay quá nhỏ và chọn hệ số `K` cụ thể.

---

## Thứ tự thực thi (4 bước)

1. **Bước 1 — Hạ tầng điều hướng & hiệu chuẩn (không phụ thuộc câu hỏi chặn):**
   - **Mục 3** (nút menu lên trên-trái 44×44, xóa `mousemove`, dọn `#menu-hotzone`, chừa lề HUD căn trái + mobile 52px, dọn padding đáy 84px/96px).
   - **Mục 4** (guard `inModal` trong `controller.js:_onWheel` + hỗ trợ wheel trong `credit_card_calibration.js`).
   - Chạy `npm run test:ui` + kiểm viewport 1920×1080 & 390×844.
2. **Bước 2 — Chẩn đoán & tổ chức menu (sau khi bác sĩ xác nhận các đề xuất mặc định Q1/Q2/Mục 5):**
   - **Mục 1** (Trục loạn thị: ẩn Maddox V ban đầu, thêm Reset, dọn state trong `cleanup()`).
   - **Mục 2** (ETDRS: chuyển `#etdrs-eye` xuống panel trước `#etdrs-lens`, sửa bug cảnh báo `5/5` khi `tooTall`, thêm check mới).
   - **Mục 5** (Gom 5 bài Auto thành nhóm cuối menu + cập nhật check số mục nhóm trong `run-ui-smoke.js`).
   - Chạy `npm run test:ui`.
3. **Bước 3 — Bảng thị lực thủ công responsive (sau khi bác sĩ chốt Mục 6 Q1/Q2):**
   - **Mục 6** (Snellen: 3 trang cố định + fallback 4+ trang, vạch không cắt số + mốc 20/70 cam, `vbW` động).
   - **Mục 7** (Unified VA `ROW`: đo `availW` thực dành cho glyph, rút `n` theo bề rộng thực + cảnh báo HUD bắt buộc khi `n=1` không có crowding bars + re-fit khi resize).
   - Chạy `npm run test:ui` + kiểm 390×844 (4 m & 6 m).
4. **Bước 4 — Tinh chỉnh Auckland & nghiệm thu tổng thể (chỉ làm sau khi bác sĩ chốt Mục 8):**
   - **Mục 8** (Cập nhật `TAO_SIZE_FACTOR` theo hệ số `K` bác sĩ chọn + cập nhật test tương ứng).
   - Chạy đầy đủ `npm run test:ui` và `npm run audit:ui` (với `FONTCONFIG_*` nếu chạy headless), chụp đủ artifact desktop & 390×844 trước khi báo xong.

---

## Thay đổi so với v1 (đối chiếu R1–R6)

- **R1 (Đã áp dụng — Mục 3):** Xác nhận [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L464-L472) đặt `pointer-events: none` trên `#menu-hotzone`. Đã tách rõ: xóa listener `mousemove` ở [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1822-L1833) là bước bắt buộc duy nhất sửa lỗi mở menu nhầm; xóa `#menu-hotzone` chỉ là bước dọn sạch.
- **R2 (Đã áp dụng — Mục 3):** Thu hẹp phạm vi `padding-left: 64px` trên desktop chỉ cho HUD căn trái (`.vt-hud--auto` và kiểm tra thêm HUD căn trái khác nếu có), không áp lên `.vt-hud` chung / `#etdrs-hud` / `.va-chart-hud` căn giữa để không lệch tâm; giữ `margin-top: 52px` ở `≤900px`.
- **R3 (Không đồng ý một phần — bổ sung chứng cứ code):** Muse nhận định `style.css:3082,3146` không chứa `padding-bottom: 84px` do grep đúng chuỗi dài `padding-bottom: 84px`. Đối chiếu trực tiếp file cho thấy giá trị đáy `84px` **có thật** dưới dạng CSS shorthand (cộng thêm 2 vị trí khác):
  - [ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L440-L443): `.vt-shell--vertical, .vt-shell--split { padding-bottom: 84px; }`
  - [ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L466-L468): `.vt-result-page { padding: 12px 12px 84px; }`
  - [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3081-L3082) và [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3145-L3146): `#display-board.va-chart-active { padding: 10px 10px 84px; }` (bị lặp 2 khối `@media (max-width: 768px)`, trong khi `.va-chart-hud` là dòng 3087–3095)
  - [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L2933-L2934): `#display-board.va-chart-active { padding-bottom: 96px; }` (quy tắc cũ bị ghi đè bởi dòng 3082/3146).
  → Plan v2 trích dẫn chính xác cả 4 chỗ để khi đưa `#menu-toggle-btn` lên góc trên-trái không bị sót khoảng trắng 84px ở đáy trên mobile.
- **R4 (Đã áp dụng — Mục 6):** Đổi chiến lược phân trang Snellen thành mặc định **3 trang cố định** (`[20/200, 20/100]`, `[20/70, 20/50, 20/40]`, `[20/32→20/10]`), chỉ chia động sang 4+ trang làm fallback khi 1 trang vượt `availH` (ghi rõ ví dụ 6 m trên điện thoại 390px: Trang 1 ~660px > stage ~560px → tách thành 4 trang).
- **R5 (Đã áp dụng — Mục 7):** Làm rõ `availW` là bề rộng khả dụng thực dành cho glyph (trừ padding và nhãn bên nếu có), ghi rõ bước xác minh thực tế (hiện [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L518-L528) chưa có nhãn bên trong `.va-chart-row`), tính theo `renderW` thực của từng glyph, và giữ cảnh báo HUD bắt buộc khi `n = 1` không có crowding bars.
- **R6 (Đã áp dụng — Mục 2):** Ghi rõ check C1 ([run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L6630-L6645)) là presence-based nên giữ nguyên không cần đổi logic, chỉ thêm check mới khẳng định 0 control trong `#etdrs-hud` và `#etdrs-eye` nằm trong `#etdrs-score-panel`.
- **Bổ sung Mục 8 & thu hẹp câu hỏi:** Đã thêm bảng phân tích bề dày nét (0.61 / 0.92 / 1.00 MAR tương ứng K = 1.00 / 1.52 / 1.646) kèm lưu ý về hiện tượng nhảy +52% nhưng vẫn giữ cổng chặn hỏi bác sĩ, và gắn đề xuất mặc định cho các câu xác nhận Mục 1, 4, 5, 6.
