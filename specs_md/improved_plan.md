# KẾ HOẠCH CẢI THIỆN & SỬA LỖI TOÀN DIỆN DỰ ÁN VNEYECHART (`improved-plan.md`)

**Kho mã nguồn mục tiêu:** `https://github.com/drthe92/vneyechart`
**Môi trường thực thi AI Agent:** OpenChamber (`deepseek-flash-v4.1`)
**Phần cứng triển khai thực tế:** Mini-PC (Kiosk Mode) & Android TV Box (Kiosk Mode) kèm điều khiển chuột bay / giọng nói **GS10 (2.4GHz USB HID)**

## NGUYÊN TẮC BẮT BUỘC DÀNH CHO AI AGENT (`deepseek-flash-v4.1`)
1. **Bảo toàn kiến trúc gốc:** Giữ nguyên kiến trúc ES Modules thuần (Vanilla JS), cơ chế Offline-first (`localStorage` / `SettingsStore`) và hệ thống tính toán góc thị giác chuẩn 5 arcmin trong `js/calibration.js`.
2. **Bảo toàn thuật toán Bù màu Đỏ - Xanh trên nền trắng (Subtractive Anaglyph on White Background `#FFFFFF`):** Tuyệt đối KHÔNG chuyển các bài test Đỏ - Xanh (`worth4dot.js`, `schober_test.js`, `stereo_anaglyph.js`, `dynamic_vergence.js`, `rds_therapy_game.js`, `anti_suppression_game.js`) về nền đen truyền thống. Phải giữ nguyên cơ chế trừ màu trên nền trắng `#FFFFFF` để chống rò sáng màn hình (backlight bleed) và khử bóng mờ (crosstalk/ghosting) trên tấm nền LCD/LED tiêu chuẩn.
3. **Thực thi tuần tự từng Task:** Thực hiện lần lượt từ `TASK-01` đến `TASK-15`. Ở mỗi Task, chỉ sửa đúng các file được chỉ định và kiểm tra kỹ tiêu chí nghiệm thu (Acceptance Criteria) trước khi chuyển sang Task tiếp theo.

## BẢNG TỔNG HỢP 15 TASK CẢI THIỆN THEO MỨC ĐỘ ƯU TIÊN

| Mã Task | Mức ưu tiên | Hạng mục sửa lỗi / nâng cấp | File mục tiêu trong Repo |
| :--- | :--- | :--- | :--- |
| **TASK-01** | **P0 - Blocker** | Đồng bộ tức thời `pxPerMm` giữa `CreditCardCalibrator`, `DisplayCalibrator` (`window.__calibrator`) và các module yêu cầu PPD | `js/credit_card_calibration.js`, `js/calibration.js`, `modules/schober_test.js`, `modules/dynamic_vergence.js` |
| **TASK-02** | **P0 - Blocker** | Sửa lỗi treo Modal trắng khi bấm *"Hiệu chỉnh ngay"* trong Phác đồ Điều trị Nhược thị (M1–M13) | `modules/therapeutic_menu_controller.js`, `js/credit_card_calibration.js` |
| **TASK-03** | **P0 - Critical** | Sửa lỗi bài test *"Chữ số (0–9)"* hiển thị chữ cái `Z, T, R, K, N` do lỗi fallback trong `drthe_optotype_loader.js` | `modules/number_chart.js`, `modules/drthe_optotype_loader.js`, `modules/optotype_paths.js` |
| **TASK-04** | **P0 - Critical** | Khôi phục điều khiển phím mũi tên, Remote GS10 và thêm cụm nút D-Pad trên màn hình cho *"Auto Contrast E"* | `modules/auto_contrast_e.js` |
| **TASK-05** | **P1 - Core Optical** | Nâng cấp thuật toán Bù màu Đỏ - Xanh trên nền trắng (Subtractive Anaglyph), đồng bộ Gamma & nhân màu (`multiply`) chống Crosstalk | `modules/crosstalk.js`, `modules/crosstalk_calibration.js`, `modules/worth4dot.js`, `modules/stereo_anaglyph.js`, `modules/rds_therapy_game.js` |
| **TASK-06** | **P1 - Hardware** | Chuẩn hóa bộ điều khiển `UniversalInput` cho Remote chuột bay **GS10** trên Mini-PC Kiosk & Android Box Kiosk | `js/controller.js`, `js/main.js` |
| **TASK-07** | **P1 - Major UI** | Sửa lỗi thanh trạng thái đỏ `#offline-banner` / Patient Bar đè lấp giao diện các bài test (Trục loạn thị, Ishihara, Amsler, Biểu đồ) | `index.html`, `css/style.css` |
| **TASK-08** | **P1 - Major Compatibility** | Bổ sung trình dựng hình dự phòng **Canvas 2D Fallback** cho `jcc_simulation.js` và `neuro_okn.js` khi thiết bị Kiosk thiếu WebGL | `modules/jcc_simulation.js`, `modules/neuro_okn.js` |
| **TASK-09** | **P1 - Major UI** | Sửa lỗi cắt xén viền ảnh (Hình 3, 5) và mất ảnh (Hình 6, 7) ở chế độ Grid của bài test mù màu Ishihara | `modules/retina_ishihara.js`, `css/style.css` |
| **TASK-10** | **P2 - Localization & UI** | Chuẩn hóa tiếng Việt có dấu UTF-8 cho *Kho Bệnh Án*, hỗ trợ tìm kiếm không dấu và thay thế icon Unicode lỗi font (`🖙`, `🗙`) | `js/dashboard_controller.js`, `js/exam_session_manager.js`, `modules/retina_ishihara.js`, `modules/retina_pelli_robson.js` |
| **TASK-11** | **P2 - UX & Therapy** | Bổ sung bộ chọn Cấp độ (`Level 1–10`) bị khuyết cho bài tập **M3 (Theo vết Vận nhãn)** và thêm thanh trượt Cân bằng Tương phản Hai mắt (Dichoptic Contrast) | `modules/therapeutic_menu_controller.js`, `modules/vergence_tracker_game.js`, `modules/anti_suppression_game.js` |
| **TASK-12** | **P3 - Clinical Logic** | Bổ sung Máy tính Điều tiết theo phương trình **Hofstetter** và đồng hồ bấm giờ Flipper ($\pm 2.00\text{D}$ cpm) cho module *Điều tiết* | `modules/accommodation_test.js` |
| **TASK-13** | **P3 - Clinical Logic** | Bổ sung tính năng chọn vạch đậm nhất tính trục trụ âm theo **Quy tắc 30 (Rule of 30)** cho *Trục loạn thị* và gợi ý chỉnh cầu cho *Duochrome* | `modules/astigmatism_axis.js`, `modules/duochrome_test.js` |
| **TASK-14** | **P3 - Clinical Logic** | Nâng cấp *Maddox Grid*, *Amsler Grid* (vẽ đánh dấu vùng ám điểm/méo hình) và *Bão hoà màu đỏ* (cảnh báo chênh lệch $\ge 15\%$ thần kinh thị giác) | `modules/maddox_grid_module.js`, `modules/retina_amsler.js`, `modules/red_desat.js` |
| **TASK-15** | **P3 - Clinical Scoring** | Chuẩn hóa chấm điểm từng chữ cái (`0.02 LogMAR` cho ETDRS, `0.05 LogCS` cho Pelli-Robson) và nhận định lâm sàng tự động khi xuất PDF | `modules/etdrs_chart.js`, `modules/retina_pelli_robson.js`, `js/exam_session_manager.js` |

## CHI TIẾT ĐẶC TẢ KỸ THUẬT TỪNG TASK CHO `deepseek-flash-v4.1`

### TASK-01 [P0 - Blocker]: Đồng bộ trạng thái Hiệu chuẩn (`pxPerMm`) toàn cục
* **Files cần sửa:** `js/credit_card_calibration.js`, `js/calibration.js`, `modules/schober_test.js`, `modules/dynamic_vergence.js`, `modules/therapeutic_menu_controller.js`
* **Nguyên nhân gốc rễ trong code:**
  1. Trong `js/credit_card_calibration.js`, hàm `_saveAndSync(widthPx)` lưu giá trị `pxPerMm = widthPx / 85.6` vào `localStorage.setItem('vision-therapy-cc-pxpermm', pxPerMm.toString())`. Tuy nhiên, nếu người dùng mở modal hiệu chuẩn và bấm ngay nút *"Đóng & Hoàn tất"* mà chưa kéo thanh trượt, hoặc sau khi lưu xong, đối tượng toàn cục `window.__calibrator` (instance của `DisplayCalibrator` trong `js/calibration.js`) không tự động cập nhật lại thuộc tính `pxPerMm` trong bộ nhớ.
  2. Trong `modules/schober_test.js` và `modules/dynamic_vergence.js`, câu lệnh kiểm tra `const cal = window.__calibrator; if (!cal || cal.pxPerMm <= 0)` đọc biến cũ trong RAM nên vẫn báo lỗi `⚠️ Yêu Cầu Hiệu Chuẩn`.
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `js/calibration.js` (Lớp `DisplayCalibrator`):
     * Thêm getter động cho `pxPerMm` và phương thức `reloadFromStorage()` để luôn đọc giá trị mới nhất từ `localStorage`:
     ```javascript
     reloadFromStorage() {
       const savedPxPerMm = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
       if (!isNaN(savedPxPerMm) && savedPxPerMm > 0) {
         this._pxPerMm = savedPxPerMm;
         this.pxPerMm = savedPxPerMm;
       }
       const savedDist = parseFloat(localStorage.getItem('vision-therapy-calibrate-distance-m') || localStorage.getItem('vision_distance_far_m'));
       if (!isNaN(savedDist) && savedDist > 0) {
         this.distanceM = savedDist;
       }
       return this;
     }

     isCalibrated() {
       this.reloadFromStorage();
       return typeof this.pxPerMm === 'number' && this.pxPerMm > 0;
     }
     ```
  2. Trong `js/credit_card_calibration.js`:
     * Tại sự kiện click nút *"Đóng & Hoàn tất"* (hoặc nút lưu), bắt buộc gọi `this._saveAndSync(this.currentWidthPx)` ngay cả khi người dùng giữ nguyên kích thước mặc định trên màn hình (ví dụ `400 px = 85.6 mm -> 4.673 px/mm`).
     * Cuối hàm `_saveAndSync(widthPx)`, cập nhật trực tiếp `window.__calibrator` và phát sự kiện toàn cục:
     ```javascript
     if (window.__calibrator) {
       window.__calibrator.pxPerMm = pxPerMm;
       window.__calibrator._pxPerMm = pxPerMm;
       if (typeof window.__calibrator.reloadFromStorage === 'function') {
         window.__calibrator.reloadFromStorage();
       }
     }
     window.dispatchEvent(new CustomEvent('calibration:updated', { detail: { pxPerMm } }));
     ```
  3. Trong `modules/schober_test.js`, `modules/dynamic_vergence.js` và `modules/therapeutic_menu_controller.js`:
     * Viết một hàm helper thống nhất để kiểm tra hiệu chuẩn:
     ```javascript
     function getValidPxPerMm() {
       if (window.__calibrator && typeof window.__calibrator.reloadFromStorage === 'function') {
         window.__calibrator.reloadFromStorage();
       }
       const fromCal = window.__calibrator?.pxPerMm;
       if (fromCal && fromCal > 0) return fromCal;
       const fromStorage = parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
       return (!isNaN(fromStorage) && fromStorage > 0) ? fromStorage : 0;
     }
     ```
     * Bổ sung nút **"Đóng (ESC)"** và nút **"Hiệu chỉnh ngay"** hoạt động trực tiếp trên hộp thoại `_showCalibrationWarning` của `schober_test.js` và `dynamic_vergence.js`.
* **Tiêu chí nghiệm thu:** Sau khi bấm *"Đóng & Hoàn tất"* ở công cụ hiệu chuẩn thẻ từ trên Header, mở `Schober Test`, `Hợp thị Động` và cả 13 bài tập trong `Phác đồ Điều trị Nhược thị` đều vào thẳng bài test/bài tập, không còn bị kẹt ở popup cảnh báo.

### TASK-02 [P0 - Blocker]: Sửa lỗi treo Modal trắng khi bấm "Hiệu chỉnh ngay" trong Phác đồ Nhược thị
* **Files cần sửa:** `modules/therapeutic_menu_controller.js`, `js/credit_card_calibration.js`
* **Nguyên nhân gốc rễ trong code:**
  * Khi người dùng đang ở giao diện `Phác đồ Điều trị Nhược thị` (`therapeutic_menu_controller.js`) và bấm nút `"▶ Hiệu chỉnh ngay"` trong popup cảnh báo chưa hiệu chuẩn, hàm xử lý đang cố gắng hiển thị một DOM container trống hoặc chưa khởi tạo instance `new CreditCardCalibrator().showModal()`, dẫn đến một khung modal trắng rỗng làm treo màn hình.
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/therapeutic_menu_controller.js`, import trực tiếp `CreditCardCalibrator` từ `../js/credit_card_calibration.js`.
  2. Khi người dùng bấm nút `"▶ Hiệu chỉnh ngay"`, đóng popup cảnh báo hiện tại và gọi trực tiếp:
     ```javascript
     if (!window.__ccCalibrator) {
       window.__ccCalibrator = new CreditCardCalibrator({
         onSave: (pxPerMm) => {
           if (window.__calibrator) window.__calibrator.reloadFromStorage();
           // Tự động mở lại bài tập vừa chọn sau khi lưu hiệu chuẩn
           if (this._pendingModuleId) {
             this.openModuleConfig(this._pendingModuleId);
           }
         }
       });
     }
     window.__ccCalibrator.showModal();
     ```
* **Tiêu chí nghiệm thu:** Bấm *"▶ Hiệu chỉnh ngay"* từ bất kỳ bài tập nào (M1–M13) sẽ bật ngay giao diện hiệu chuẩn thẻ tín dụng đầy đủ thanh trượt và nút lưu, lưu xong tự động quay lại bài tập.

### TASK-03 [P0 - Critical]: Sửa lỗi bài test "Chữ số (0–9)" hiển thị chữ cái `Z, T, R, K, N`
* **Files cần sửa:** `modules/number_chart.js`, `modules/drthe_optotype_loader.js`, `modules/optotype_paths.js`
* **Nguyên nhân gốc rễ trong code:**
  * Module `modules/number_chart.js` khai báo đúng `DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']` và gọi `loadOptotype('numbers', d)` từ `modules/drthe_optotype_loader.js`.
  * Tuy nhiên, khi `loadOptotype('numbers', d)` fetch file SVG chữ số không thành công (hoặc thiếu path SVG của bộ số trong `generated/drthe_optotype/numbers/`), khối `catch` trong `drthe_optotype_loader.js` lại fallback về bảng chữ cái Sloan (`Z, T, R, K, N...`) trong `optotype_paths.js`!
* **Hướng dẫn sửa code chi tiết:**
  1. Kiểm tra thư mục `generated/` xem các file SVG của `'numbers'` có tồn tại không; nếu không tồn tại hoặc lỗi đường dẫn tương đối khi chạy PWA (`sw.js`), hãy bổ sung trực tiếp bộ `NUMBER_PATHS` (vector `<path>` hoặc `<text>` chuẩn tỷ lệ khung 5×5) cho các chữ số `'0', '1', '2', '3', '4', '5', '6', '7', '8', '9'` vào `modules/optotype_paths.js`.
  2. Trong `modules/drthe_optotype_loader.js`, sửa nhánh fallback khi `category === 'numbers'`: nếu không tải được file SVG ngoài, bắt buộc render từ `NUMBER_PATHS[digit]` (hoặc SVG `<text>` chuẩn hóa tỷ lệ 5×5 góc nhìn cho chữ số `digit`), **tuyệt đối không fallback chữ số sang chữ cái Sloan**.
* **Tiêu chí nghiệm thu:** Mở bài kiểm tra *"Chữ số (0–9)"* hiển thị đúng 100% các chữ số từ `0` đến `9` ở mọi chế độ (Toàn bảng, 1 dòng, 1 ký tự, Crowding).

### TASK-04 [P0 - Critical]: Khôi phục điều khiển bàn phím, Remote GS10 & nút bấm màn hình cho "Auto Contrast E"
* **Files cần sửa:** `modules/auto_contrast_e.js`
* **Nguyên nhân gốc rễ trong code:**
  * Sau khi bấm nút `"▶ Bắt đầu"`, màn hình chuyển sang trạng thái đo (`OD · LogCS: 0.00`), nhưng phần tử chứa bài test mất focus bàn phím, không lắng nghe sự kiện từ `UniversalInput` (`js/controller.js`), và không có cụm nút chọn 4 hướng trên màn hình cho chuột bay GS10 hoặc màn hình cảm ứng.
* **Hướng dẫn sửa code chi tiết:**
  1. Đăng ký listener trực tiếp trên `window` (`window.addEventListener('keydown', this._boundKeyHandler)`) ngay khi bắt đầu bài test và dọn dẹp (`removeEventListener`) trong hàm `destroy()` / `stop()`.
  2. Xử lý đầy đủ các phím: `ArrowUp` (hướng Lên), `ArrowDown` (hướng Xuống), `ArrowLeft` (hướng Trái), `ArrowRight` (hướng Phải), và phím `Space` / `0` / `Backspace` cho lựa chọn *"Không nhìn thấy (Pass/Blank)"*.
  3. Render bổ sung cụm 4 nút hướng trực quan (`⬆️ Lên`, `⬇️ Xuống`, `⬅️ Trái`, `➡️ Phải`) và nút `👁️‍🗨️ Không nhìn thấy` ở góc dưới màn hình (với độ tương phản dịu nhẹ để không gây lóa mắt bệnh nhân) để bác sĩ hoặc bệnh nhân dùng chuột bay GS10 click chọn trực tiếp.
* **Tiêu chí nghiệm thu:** Có thể hoàn thành trọn vẹn bài đo `Auto Contrast E` cho cả hai mắt (OD, OS) bằng cả bàn phím, điều khiển GS10 và chuột click.

### TASK-05 [P1 - Core Optical]: Tinh chỉnh Thuật toán Bù màu Đỏ - Xanh trên nền trắng (Subtractive Anaglyph Crosstalk Calibration)
* **Files cần sửa:** `modules/crosstalk.js`, `modules/crosstalk_calibration.js`, `modules/worth4dot.js`, `modules/schober_test.js`, `modules/stereo_anaglyph.js`, `modules/rds_therapy_game.js`, `js/main.js`
* **Phân tích chuyên môn & Nguyên nhân cần tinh chỉnh:**
  * Dự án đã áp dụng rất xuất sắc nguyên lý **Trừ màu trên nền trắng (`#FFFFFF`)**:
    * Nền màn hình giữ ở mức sáng cực đại `#FFFFFF` (`RGB: 255, 255, 255`) để triệt tiêu hoàn toàn hiện tượng rò sáng đèn nền (backlight bleed) ở vùng tối của màn hình LCD/LED tiêu chuẩn và giữ võng mạc ở trạng thái thích nghi sáng (photopic), giúp giảm độ nhạy với nhiễu bóng mờ theo định luật Weber.
    * Mắt đeo kính Đỏ (OD) nhìn nền trắng thành trường màu đỏ; các hình mục tiêu màu **Lục lam đã bù (`#4DFFFF`)** hấp thụ ánh sáng đỏ nên hiện lên thành **hình tối/đen sắc nét** đối với mắt Đỏ, đồng thời có độ sáng kênh Lục/Lam ngang với nền trắng qua kính Xanh nên **tàng hình hoàn toàn (bù màu triệt tiêu)** đối với mắt Trái (OS).
    * Ngược lại, hình mục tiêu màu **Đỏ san hô đã bù (`#FF4D4D`)** tàng hình đối với mắt Đỏ (OD) nhưng hiện lên thành **hình tối/đen sắc nét** đối với mắt Xanh (OS).
    * Hình mục tiêu màu **Đen (`#000000`)** hấp thụ cả 2 kênh nên được nhìn thấy bởi **cả hai mắt (Binocular target)**.
  * **4 điểm hạn chế trong code hiện tại cần cải thiện:**
    1. **Mất đồng bộ màu đã hiệu chuẩn (`window.__anaglyphColors`) khi tải lại trang:** Trong `modules/worth4dot.js` và `modules/schober_test.js`, hàm đọc `window.__anaglyphColors?.cyan || '#4DFFFF'` và `window.__anaglyphColors?.red || '#FF4D4D'`. Tuy nhiên khi khởi động Kiosk (`js/main.js`), dữ liệu từ `crosstalk_calibration.js` lưu trong `localStorage` chưa được nạp tự động vào `window.__anaglyphColors` trước khi các module chạy, làm hệ thống luôn quay về mã màu cứng `#4DFFFF` / `#FF4D4D`.
    2. **Chưa hiệu chỉnh phi tuyến Gamma ($\gamma \approx 2.2$) trong `modules/crosstalk.js`:** Công thức `compensate(r, g, b, ct)` trong `modules/crosstalk.js` hiện đang tính tổ hợp tuyến tính trực tiếp trên giá trị sRGB (`0–255`): `rSrc = (r - ct.kRG * g) / det`. Trên màn hình LCD/TV thực tế, cường độ phát sáng vật lý $L$ tỷ lệ với $(V/255)^\gamma$ với $\gamma \approx 2.2$. Tính tuyến tính trên miền sRGB sẽ làm lệch điểm triệt tiêu khoảng 12%–18% độ sáng trên các dòng TV Android Box khác nhau.
    3. **Hiện tượng chồng lấp điểm ảnh (Pixel Occlusion) ở biên hình 3D trong `stereo_anaglyph.js` và `rds_therapy_game.js`:** Khi dịch chuyển hạt ngẫu nhiên (Random-Dot) giữa mắt Đỏ (`#4DFFFF`) và mắt Xanh (`#FF4D4D`) trên nền trắng `#FFFFFF`, tại các điểm ảnh mà cả hai mắt đều có hạt đen trùng nhau, nếu vẽ đè bình thường (`source-over`) thì hạt vẽ sau sẽ xóa mất hạt vẽ trước, gây ra hiệu ứng lấp lánh đơn thị (monocular rivalry). Trên nền trắng trừ màu, hai hạt trùng nhau bắt buộc phải trộn theo phép **Nhân kênh màu (`globalCompositeOperation = 'multiply'`)** hoặc lấy `Math.min(R1, R2), Math.min(G1, G2), Math.min(B1, B2)` để tạo thành điểm tối `#4D4D4D` cho cả hai mắt cùng nhìn thấy.
    4. **Làm rõ nhãn hướng dẫn lâm sàng trong `modules/worth4dot.js`:** Trên nền trắng bù màu, bệnh nhân đeo kính Đỏ (OD) - Xanh (OS) sẽ nhìn thấy các hình mục tiêu dưới dạng **hình tối trên nền màu**, với bố cục: **1 hình trên (chỉ OD thấy)**, **2 hình trái & phải (chỉ OS thấy)**, và **1 hình dưới (cả 2 mắt đều thấy)**. Cần ghi chú rõ trên bảng điều khiển bên phải của `worth4dot.js`:
       * *Hợp thị (4 hình):* Thấy đủ cả 4 hình (Trên, Dưới, Trái, Phải).
       * *Ức chế Mắt Phải - OD (3 hình):* Mất hình phía trên, chỉ thấy 3 hình (Trái, Phải, Dưới) qua mắt Trái.
       * *Ức chế Mắt Trái - OS (2 hình):* Mất 2 hình hai bên, chỉ thấy 2 hình (Trên, Dưới) qua mắt Phải.
       * *Song thị (5 hình):* Hình phía dưới tách đôi (2 hình trên-dưới của OD + 3 hình trái-phải-dưới của OS).
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/crosstalk.js`, cập nhật hàm `compensate` có chuyển đổi Gamma chuẩn sRGB ($\gamma = 2.2$) và thêm hàm khởi tạo toàn cục `initAnaglyphColorsFromStorage()`:
     ```javascript
     const toLinear = (v) => Math.pow(v / 255, 2.2);
     const toSRGB = (lin) => Math.round(255 * Math.pow(Math.max(0, Math.min(1, lin)), 1 / 2.2));

     export function loadAnaglyphColors() {
       try {
         const saved = JSON.parse(localStorage.getItem('vision-therapy-anaglyph-colors') || 'null');
         window.__anaglyphColors = {
           cyan: saved?.cyan || '#4DFFFF',
           red: saved?.red || '#FF4D4D',
           both: '#000000',
           bg: '#FFFFFF'
         };
       } catch (e) {
         window.__anaglyphColors = { cyan: '#4DFFFF', red: '#FF4D4D', both: '#000000', bg: '#FFFFFF' };
       }
       return window.__anaglyphColors;
     }
     ```
  2. Gọi `loadAnaglyphColors()` ngay trong `js/main.js` lúc khởi động ứng dụng và mỗi khi lưu ở `modules/crosstalk_calibration.js`.
  3. Trong `modules/stereo_anaglyph.js` và `modules/rds_therapy_game.js`, khi vẽ lớp hạt của mắt thứ hai lên nền trắng đã có lớp hạt của mắt thứ nhất, sử dụng `ctx.globalCompositeOperation = 'multiply'` (sau khi vẽ xong trả về `'source-over'`).
* **Tiêu chí nghiệm thu:** Màu bù Đỏ/Xanh đã tinh chỉnh trong `crosstalk_calibration.js` được giữ nguyên xuyên suốt mọi bài test sau khi F5; hình khối 3D trong `stereo_anaglyph.js` và `rds_therapy_game.js` không còn viền nhiễu đơn thị; nhãn lâm sàng trong `worth4dot.js` mô tả chính xác vị trí hình bị mất khi ức chế OD/OS.

### TASK-06 [P1 - Hardware]: Chuẩn hóa điều khiển từ xa **GS10** cho Mini-PC Kiosk & Android Box Kiosk
* **Files cần sửa:** `js/controller.js`, `js/main.js`
* **Phân tích phần cứng điều khiển GS10 (2.4GHz Composite HID Keyboard + Air Mouse):**
  * Tay cầm **GS10** hoạt động ở 2 chế độ chuyển đổi qua lại bằng nút **Chuột bay (Cursor Toggle)**:
    1. **Chế độ Phím bấm D-Pad (Air Mouse OFF):**
       * Cụm 4 hướng gửi `ArrowUp` (`38`), `ArrowDown` (`40`), `ArrowLeft` (`37`), `ArrowRight` (`39`).
       * Nút `OK` giữa vòng tròn gửi `Enter` (`13`), `NumpadEnter`, `Select` (trên Android WebView `keyCode = 23`), hoặc `F12` (`keyCode = 123` trên một số firmware GS10).
       * Nút `Back/Return` gửi `Escape` (`27`), `Backspace` (`8`), `BrowserBack` (`166`), hoặc trên **Android Box Kiosk** kích hoạt sự kiện lùi trang của hệ điều hành (`window.onpopstate` / `history.back()`).
       * Hai phím `Pg+` / `Pg-` gửi `PageUp` (`33`) và `PageDown` (`34`).
    2. **Chế độ Chuột bay con quay hồi chuyển (Air Mouse ON):**
       * Nút `OK` không còn gửi sự kiện bàn phím mà gửi **Click Chuột Trái (`click` / `mousedown` với `e.button === 0`)**.
       * Nút `Back/Return` trên GS10 khi đang bật Chuột bay sẽ gửi **Click Chuột Phải (`contextmenu` với `e.button === 2`)**! Nếu không chặn `contextmenu`, bấm nút Back trên GS10 sẽ làm bung menu chuột phải của trình duyệt ngay trên màn hình Kiosk phòng khám.
  * **Lỗi trong `js/controller.js` hiện tại:** Đang gộp chung `ArrowRight` và `ArrowDown` thành một sự kiện duy nhất `NEXT` (`app:next`), và gộp `ArrowLeft` với `ArrowUp` thành `PREV` (`app:prev`). Điều này làm các bài kiểm tra cần phân biệt 4 hướng (như *Tumbling E, Landolt C, Auto Contrast E, Bảng thị lực ETDRS đổi cỡ chữ Lên/Xuống vs đổi chữ Trái/Phải*) không thể điều khiển đầy đủ bằng cụm D-Pad của GS10.
* **Hướng dẫn sửa code chi tiết trong `js/controller.js`:**
  1. Giữ nguyên sự kiện `NEXT` / `PREV` để tương thích ngược, nhưng **phát thêm các sự kiện hướng độc lập** (`UP`, `DOWN`, `LEFT`, `RIGHT`, `OK`, `BACK`, `PAGE_UP`, `PAGE_DOWN`, `MENU`):
     ```javascript
     // Trong js/controller.js (Lớp UniversalInput)
     _handleKeyDown(e) {
       // Hỗ trợ nút OK đặc thù của GS10 (keyCode 123 / 23 / Enter)
       if (e.keyCode === 123 || e.keyCode === 23 || e.key === 'Enter' || e.key === 'Select') {
         this._emit('OK', { source: 'gs10', originalEvent: e });
         this._emit('NEXT', { source: 'gs10', key: 'OK', keyCode: e.keyCode });
         return;
       }
       switch (e.key) {
         case 'ArrowUp':
           this._emit('UP', { source: 'gs10', originalEvent: e });
           this._emit('PREV', { source: 'gs10', key: e.key });
           break;
         case 'ArrowDown':
           this._emit('DOWN', { source: 'gs10', originalEvent: e });
           this._emit('NEXT', { source: 'gs10', key: e.key });
           break;
         case 'ArrowLeft':
           this._emit('LEFT', { source: 'gs10', originalEvent: e });
           this._emit('PREV', { source: 'gs10', key: e.key });
           break;
         case 'ArrowRight':
           this._emit('RIGHT', { source: 'gs10', originalEvent: e });
           this._emit('NEXT', { source: 'gs10', key: e.key });
           break;
         case 'PageUp':
           this._emit('PAGE_UP', { source: 'gs10', originalEvent: e });
           break;
         case 'PageDown':
           this._emit('PAGE_DOWN', { source: 'gs10', originalEvent: e });
           break;
         case 'Escape':
         case 'Backspace':
         case 'BrowserBack':
         case 'GoBack':
           // Không chặn Backspace nếu đang gõ trong ô input/textarea
           if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
           e.preventDefault();
           this._emit('BACK', { source: 'gs10', key: e.key });
           break;
         case 'ContextMenu':
         case 'F1':
           e.preventDefault();
           this._emit('MENU', { source: 'gs10', key: e.key });
           break;
       }
     }
     ```
  2. **Bắt sự kiện Chuột phải của GS10 (khi đang bật chế độ Chuột bay):**
     ```javascript
     window.addEventListener('contextmenu', (e) => {
       e.preventDefault();
       // Nếu đang ở bài test Hiding Heidi thì để module tự xử lý chuột phải, ngược lại phát lệnh BACK để thoát bài test
       if (window.__activeModuleId !== 'hiding-heidi') {
         this._emit('BACK', { source: 'gs10-airmouse-rightclick' });
       }
     });
     ```
  3. **Bẫy sự kiện Hardware Back trên Android Box Kiosk (`popstate`):**
     ```javascript
     // Giữ ứng dụng Kiosk không bị thoát ra màn hình chính Android Box khi bấm nút Back trên GS10
     window.history.pushState({ kioskLock: true }, '');
     window.addEventListener('popstate', (e) => {
       window.history.pushState({ kioskLock: true }, '');
       this._emit('BACK', { source: 'android-hardware-back' });
     });
     ```
* **Tiêu chí nghiệm thu:** Trên cả Mini-PC Kiosk và Android Box Kiosk, dùng điều khiển GS10 ở cả 2 chế độ (D-Pad và Chuột bay) đều điều hướng mượt mà, bấm nút Back thoát từ bài test về Sảnh chính mà không làm bung menu chuột phải hay thoát khỏi trình duyệt Kiosk.

### TASK-07 [P1 - Major UI]: Sửa lỗi thanh trạng thái đỏ `#offline-banner` đè lấp giao diện bài test
* **Files cần sửa:** `index.html`, `css/style.css`
* **Nguyên nhân gốc rễ trong code:**
  * Cụm huy hiệu đỏ hiển thị trạng thái ngoại tuyến (`Ngoại tuyến - Dữ liệu lưu nội bộ`) và thanh bệnh nhân (`Kết thúc khám`) đang dùng `position: fixed; top: ...; left: 50%; transform: translateX(-50%); z-index: 9999` nằm lơ lửng chính giữa đỉnh màn hình, đè trực tiếp lên số `12` của **Trục loạn thị**, tiêu đề `"Chế độ Slider"` của **Ishihara**, nút `"Chuyển đổi"` của **Amsler Grid** và tiêu đề modal **Biểu đồ Tiến triển Thị giác**.
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `index.html` và `css/style.css`, đưa chỉ báo trạng thái ngoại tuyến và thông tin bệnh nhân tích hợp gọn vào bên trong thanh Header chính (hoặc thu gọn thành một thanh pill nhỏ ở góc trên bên phải khi đang ở Sảnh chính).
  2. Khi người dùng mở bất kỳ bài kiểm tra toàn màn hình nào (class `.test-active` hoặc khi vùng `#test-container` hiển thị), tự động thu nhỏ thanh trạng thái bệnh nhân về góc trên bên phải với độ mờ `opacity: 0.35` (chỉ sáng rõ `opacity: 1` khi di chuột vào) hoặc dành riêng vùng đệm `padding-top: 52px` cho container bài test để không bao giờ che khuất vật tiêu ở vị trí 12 giờ.
* **Tiêu chí nghiệm thu:** Mở *Trục loạn thị*, *Ishihara Slider*, *Amsler Grid* và *Biểu đồ Tiến triển* không còn bất kỳ phần tử nào bị thanh trạng thái đỏ đè khuất.

### TASK-08 [P1 - Major Compatibility]: Bổ sung Canvas 2D Fallback cho `jcc_simulation.js` và `neuro_okn.js`
* **Files cần sửa:** `modules/jcc_simulation.js`, `modules/neuro_okn.js`
* **Nguyên nhân gốc rễ trong code:**
  * Cả `modules/jcc_simulation.js` và `modules/neuro_okn.js` đều khởi tạo ngữ cảnh dựng hình WebGL (`canvas.getContext('webgl')`). Trên nhiều đầu **Android TV Box giá rẻ** hoặc **Mini-PC chạy Chromium Kiosk** bị tắt GPU rasterization/WebGL, `getContext('webgl')` trả về `null` (hoặc lỗi biên dịch shader), khiến `jcc_simulation.js` hiển thị một vùng trắng trống ở trung tâm và `neuro_okn.js` báo lỗi dừng hoạt động.
  * Ngoài ra trong `modules/jcc_simulation.js`, dòng chữ hướng dẫn ở góc dưới bên trái đang bị nút `Menu` nổi đè lên.
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/jcc_simulation.js`:
     * Nếu WebGL không khả dụng hoặc texture trống, tự động chuyển sang dùng `canvas.getContext('2d')` để vẽ trực tiếp **biểu đồ 19 hoặc 37 chấm tròn đen tổ ong (Honeycomb Dot Cluster)** sắc nét ở trung tâm kèm 2 trục chính Đỏ (trục trừ) và Xanh/Trắng (trục cộng) xoay theo góc lắp đặt.
     * Chuyển dòng chữ hướng dẫn (*"Hướng dẫn: Click trực tiếp vào màn hình hoặc bấm phím [1]/[2] để lật kính..."*) lên vị trí `bottom: 76px` (hoặc căn giữa đáy màn hình) để không chạm vào nút `Menu` ở góc dưới trái.
  2. Trong `modules/neuro_okn.js`:
     * Khi `canvas.getContext('webgl')` trả về `null`, tự động chuyển sang hàm `renderCanvas2D()` sử dụng `ctx.fillRect()` trong vòng lặp `requestAnimationFrame` để vẽ các sọc đen - trắng di chuyển mượt mà theo đúng tần số không gian (`cpd`) và vận tốc góc (`°/s`) đã cấu hình.
* **Tiêu chí nghiệm thu:** Cả `JCC Simulation` và `OKN Test` chạy mượt mà 60 FPS ngay cả khi tắt hoàn toàn WebGL trên trình duyệt Kiosk của Android Box và Mini-PC.

### TASK-09 [P1 - Major UI]: Sửa lỗi cắt xén ảnh và mất ảnh đĩa 6, 7 ở chế độ Grid của `retina_ishihara.js`
* **Files cần sửa:** `modules/retina_ishihara.js`, `css/style.css`
* **Nguyên nhân gốc rễ trong code:**
  * Ở chế độ xem lưới (Grid view) của `modules/retina_ishihara.js`, các khung chứa đĩa màu có chiều cao cố định kết hợp `overflow: hidden` làm cắt mất phần đỉnh tròn của Hình 3 và Hình 5; đồng thời Hình 6 và Hình 7 bị lỗi tải/render trong lưới khiến ô hiển thị trắng trống.
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/retina_ishihara.js` và `css/style.css`, áp dụng CSS thống nhất cho mọi ô đĩa Ishihara trong Grid:
     ```css
     .ishihara-grid-item {
       aspect-ratio: 1 / 1;
       display: flex;
       flex-direction: column;
       align-items: center;
       justify-content: center;
       padding: 8px;
       overflow: visible;
     }
     .ishihara-grid-item img,
     .ishihara-grid-item canvas {
       width: 100%;
       height: 100%;
       max-width: 180px;
       max-height: 180px;
       object-fit: contain;
       display: block;
     }
     ```
  2. Kiểm tra mảng dữ liệu nguồn của các đĩa màu trong `retina_ishihara.js` để đảm bảo chế độ Grid sử dụng cùng hàm nạp ảnh/vẽ đĩa như chế độ Slider cho toàn bộ các đĩa (đặc biệt là đĩa số 6 và số 7).
* **Tiêu chí nghiệm thu:** Chế độ Grid của *Ishihara Test* hiển thị đầy đủ, tròn đều toàn bộ các đĩa màu, không còn đĩa nào bị cắt viền hay bị trắng khung.

### TASK-10 [P2 - Localization & UI]: Chuẩn hóa tiếng Việt có dấu cho Kho Bệnh Án & sửa lỗi Icon Unicode
* **Files cần sửa:** `js/dashboard_controller.js`, `js/exam_session_manager.js`, `modules/retina_ishihara.js`, `modules/retina_pelli_robson.js`
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `js/dashboard_controller.js` và `js/exam_session_manager.js`:
     * Cập nhật toàn bộ các chuỗi giao diện đang bị viết không dấu trong modal **Kho Bệnh Án** sang tiếng Việt có dấu chuẩn UTF-8:
       * `"Kho Benh An"` $\rightarrow$ `"Kho Bệnh Án"`
       * `"NGAY KHAM"` $\rightarrow$ `"NGÀY KHÁM"`
       * `"BENH NHAN"` $\rightarrow$ `"BỆNH NHÂN"`
       * `"NAM SINH"` $\rightarrow$ `"NĂM SINH"`
       * `"THAO TAC"` $\rightarrow$ `"THAO TÁC"`
       * `"Chua co benh an nao trong lich su."` $\rightarrow$ `"Chưa có bệnh án nào trong lịch sử."`
       * `"Dong"` $\rightarrow$ `"Đóng"`
     * Trong hàm `filterPatients(query)` của `js/dashboard_controller.js`, chuẩn hóa cả chuỗi tìm kiếm và tên bệnh nhân bằng `.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()` để bác sĩ gõ tên có dấu hay không dấu đều tìm ra bệnh nhân.
  2. Trong `modules/retina_ishihara.js` và `modules/retina_pelli_robson.js`:
     * Thay thế các ký tự unicode lạ (`🖙`, `🗙`) trên nút *"Trước"* và *"Sau"* bằng mũi tên chuẩn (`← Trước`, `Sau →`) hoặc icon SVG nội tuyến.
* **Tiêu chí nghiệm thu:** Modal *Kho Bệnh Án* hiển thị 100% tiếng Việt có dấu chuẩn; nút *Trước / Sau* trong *Ishihara* và *Pelli-Robson* không còn ô vuông lỗi font trên Android Box và Mini-PC.

### TASK-11 [P2 - UX & Therapy]: Bổ sung chọn Cấp độ (Level 1–10) cho M3 & Thanh trượt Cân bằng Tương phản Hai mắt
* **Files cần sửa:** `modules/therapeutic_menu_controller.js`, `modules/vergence_tracker_game.js`, `modules/anti_suppression_game.js`
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/therapeutic_menu_controller.js`, kiểm tra cấu hình metadata của bài tập **M3 (`VergenceTrackerGame` - Theo vết Vận nhãn)** và bật cờ hiển thị bộ chọn `Level 1–10` đồng bộ với 12 bài tập còn lại (mỗi Level tăng dần vận tốc mục tiêu và độ đòi hỏi lăng kính hợp thị).
  2. Trong các bài tập Giai đoạn 2 — Chống ức chế (`M1: CatchGame`, `M2: ShapeAlignmentGame`, `M12: DichopticPursuitGame`), bổ sung thêm thanh trượt **"Độ tương phản mắt lành (Fellow Eye Contrast: 15% – 100%, mặc định 30%)"** trong bảng cài đặt trước khi tập. Trên nền trắng `#FFFFFF`, giảm độ tương phản của mắt lành bằng cách pha màu mục tiêu của mắt lành tiến gần về màu trắng `#FFFFFF` (ví dụ `opacity` hoặc nội suy RGB về `255, 255, 255`), trong khi giữ nguyên độ tương phản `100%` cho mắt nhược thị để phá vỡ cơ chế ức chế vỏ não.
* **Tiêu chí nghiệm thu:** Bài tập M3 hiển thị đầy đủ các nút chọn Level 1–10; các bài tập chống ức chế cho phép điều chỉnh độ tương phản mắt lành linh hoạt.

### TASK-12 [P3 - Clinical Logic]: Tích hợp Máy tính Điều tiết Hofstetter & Bộ đếm Flipper vào `accommodation_test.js`
* **File cần sửa:** `modules/accommodation_test.js`
* **Hướng dẫn sửa code chi tiết:**
  * Bổ sung bảng công cụ lâm sàng thu gọn ở góc màn hình của module *Điều tiết*:
    1. Ô nhập **Tuổi bệnh nhân** và ô nhập **Điểm cận điều tiết (NPA tính bằng cm)** cho từng mắt (`OD`, `OS`, `OU`).
    2. Tự động tính **Biên độ điều tiết thực tế**: $\text{AA}_{\text{đo}} = \frac{100}{\text{NPA (cm)}}\text{ (Diop)}$.
    3. Tự động tính và hiển thị ngưỡng tham chiếu theo **Phương trình Hofstetter**:
       * Kỳ vọng trung bình: $\text{AA}_{\text{tb}} = 18.5 - 0.30 \times \text{Tuổi}$
       * Ngưỡng tối thiểu sinh lý: $\text{AA}_{\text{min}} = 15.0 - 0.25 \times \text{Tuổi}$
       * Nếu $\text{AA}_{\text{đo}} < \text{AA}_{\text{min}} - 2.0\text{D}$, hiển thị nhãn cảnh báo: `⚠️ Thiểu năng điều tiết (Accommodative Insufficiency)`.
    4. Thêm **Đồng hồ bấm giờ 60 giây đo Linh hoạt điều tiết (Accommodative Facility với kính Flipper $\pm 2.00\text{D}$)**: mỗi lần bác sĩ bấm phím `Space` hoặc nút `OK` (trên GS10) khi bệnh nhân đọc rõ chữ qua 1 mặt kính sẽ tính `0.5 chu kỳ` (2 lần lật = `1 cpm`), cuối 60 giây tự động so sánh với ngưỡng chuẩn (Đơn thị $\ge 11\text{ cpm}$, Hai mắt $\ge 8\text{ cpm}$).
* **Tiêu chí nghiệm thu:** Nhập tuổi và khoảng cách NPA (cm) tự động tính ra Diop điều tiết, so sánh chuẩn Hofstetter và lưu thẳng vào hồ sơ bệnh án hiện tại.

### TASK-13 [P3 - Clinical Logic]: Tích hợp Quy tắc 30 (Rule of 30) cho `astigmatism_axis.js` & Gợi ý cầu cho `duochrome_test.js`
* **Files cần sửa:** `modules/astigmatism_axis.js`, `modules/duochrome_test.js`
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/astigmatism_axis.js` (Đồng hồ loạn thị):
     * Cho phép bác sĩ click chuột (hoặc dùng phím Trái/Phải trên GS10) chọn vạch giờ mà bệnh nhân nhìn thấy **đậm và rõ nét nhất** (từ hướng 1h–7h đến 6h–12h, hỗ trợ cả bước nửa giờ như 1.5h).
     * Tự động nhân số giờ nhỏ hơn với $30^\circ$ theo **Quy tắc 30 (Rule of 30)** để hiển thị ngay kết quả: `Trục kính trụ âm dự kiến (Minus Cylinder Axis): [Số giờ × 30]°` (ví dụ chọn vạch 2h–8h $\rightarrow$ `Trục 60°`; chọn vạch 6h–12h $\rightarrow$ `Trục 180°`) và có nút *"Lưu vào bệnh án"*.
  2. Trong `modules/duochrome_test.js` (Cân bằng Đỏ - Xanh lá):
     * Thêm 3 nút ghi nhận nhanh ở thanh công cụ dưới cùng:
       * `🔴 Đỏ rõ hơn` $\rightarrow$ Hiển thị gợi ý lâm sàng: *"Tiêu điểm trước võng mạc (Nhược chỉnh cận / Quá chỉnh viễn) → Thêm -0.25D DS"*.
       * `🟢 Xanh rõ hơn` $\rightarrow$ Hiển thị gợi ý lâm sàng: *"Tiêu điểm sau võng mạc (Quá chỉnh cận / Nhược chỉnh viễn) → Thêm +0.25D DS"*.
       * `⚖️ Đỏ - Xanh rõ bằng nhau` $\rightarrow$ *"Đã cân bằng cầu tối ưu → Lưu kết quả"*.
* **Tiêu chí nghiệm thu:** Click vào vạch đồng hồ loạn thị tự động tính ra độ trục trụ âm; bấm chọn phản hồi ở Duochrome hiển thị gợi ý chỉnh cầu chính xác.

### TASK-14 [P3 - Clinical Logic]: Nâng cấp `maddox_grid_module.js`, `retina_amsler.js` & `red_desat.js`
* **Files cần sửa:** `modules/maddox_grid_module.js`, `modules/retina_amsler.js`, `modules/red_desat.js`
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/maddox_grid_module.js`:
     * Hiển thị rõ chú thích công thức tính tỷ số **Calculated AC/A** ngay trong khung điều khiển: $\text{AC/A} = \text{IPD (cm)} + \frac{H_n - H_d}{2.5}$ (với quy ước Lác trong / Esophoria mang dấu `+`, Lác ngoài / Exophoria mang dấu `-`), kèm nhãn đánh giá tự động: `Bình thường (3:1 – 5:1 Δ/D)`, `AC/A Thấp (< 3:1 — Gợi ý Thiểu năng hội tụ nếu Exo gần cao)`, hoặc `AC/A Cao (> 6:1 — Gợi ý Hội tụ quá mức nếu Eso gần cao)`.
  2. Trong `modules/retina_amsler.js`:
     * Chuyển nút `"Chuyển đổi"` xuống thanh công cụ phía dưới để không bị đè ở đỉnh màn hình.
     * Bổ sung công cụ **Vẽ đánh dấu vùng tổn thương hoàng điểm trên lưới Amsler**: cho phép dùng chuột bay GS10 hoặc chuột máy tính tô đánh dấu các ô vuông bị **Méo hình / Sóng lượn (màu Vàng bán trong suốt)** và vùng **Ám điểm mờ / Mất lưới (màu Đỏ bán trong suốt)**, lưu kèm tọa độ vùng tổn thương vào hồ sơ bệnh án.
  3. Trong `modules/red_desat.js` (Bão hoà màu đỏ):
     * Sau khi bác sĩ lưu kết quả % bão hòa của cả `OD` và `OS`, tự động tính độ chênh lệch $\Delta S = |\text{OD} - \text{OS}|$. Nếu $\Delta S \ge 15\%$, hiển thị cảnh báo lâm sàng: `⚠️ Chênh lệch bão hòa màu đỏ ≥ 15% giữa hai mắt — Nghi ngờ tổn thương dẫn truyền dây thần kinh thị giác (Optic Neuropathy), khuyến nghị kiểm tra phản xạ đồng tử hướng tâm tương đối (RAPD).`
* **Tiêu chí nghiệm thu:** Các chỉ số lâm sàng và cảnh báo tự động hiển thị chính xác ngay khi nhập/lưu dữ liệu ở cả 3 module.

### TASK-15 [P3 - Clinical Scoring]: Chấm điểm từng chữ (`0.02 LogMAR` / `0.05 LogCS`) & Nhận định tự động trong PDF Bệnh án
* **Files cần sửa:** `modules/etdrs_chart.js`, `modules/retina_pelli_robson.js`, `js/exam_session_manager.js`
* **Hướng dẫn sửa code chi tiết:**
  1. Trong `modules/etdrs_chart.js`:
     * Cho phép bác sĩ bấm chọn số chữ đọc đúng trên dòng ngưỡng cuối cùng (từ `1/5` đến `5/5` chữ) hoặc click trực tiếp vào chữ đọc sai trên dòng đó để tự động tính điểm LogMAR nội suy chuẩn quốc tế (mỗi chữ tương ứng `0.02 LogMAR`).
     * Hiển thị song song thêm thang thị lực phân số hệ mét Việt Nam (`1/10` đến `10/10`) cạnh chỉ số Decimal và Snellen.
  2. Trong `modules/retina_pelli_robson.js`:
     * Thêm nút cộng/trừ số chữ đọc đúng trong bộ 3 chữ cuối cùng (mỗi chữ cộng thêm `0.05 LogCS`) và hiển thị ngưỡng tham chiếu theo tuổi ($\ge 1.80\text{ LogCS}$ cho người $< 50$ tuổi; $\ge 1.65\text{ LogCS}$ cho người $\ge 60$ tuổi; $< 1.50\text{ LogCS}$ là suy giảm độ nhạy tương phản).
  3. Trong `js/exam_session_manager.js`:
     * Khi xuất báo cáo PDF bệnh án, bổ sung cột **"Nhận định Lâm sàng Tham chiếu"** bên cạnh kết quả số của từng bài kiểm tra để bản in PDF gửi cho bệnh nhân/bác sĩ có đầy đủ giá trị bình thường và cảnh báo bất thường.
* **Tiêu chí nghiệm thu:** Bảng ETDRS và Pelli-Robson chấm được điểm lẻ đến từng chữ cái; file PDF xuất ra hiển thị đầy đủ nhận định lâm sàng tiếng Việt chuẩn.
