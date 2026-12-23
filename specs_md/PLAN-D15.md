# KẾ HOẠCH TRIỂN KHAI TÍCH HỢP MODULE KHÁM SẮC GIÁC (FARNSWORTH–MUNSELL D-15 + SÀNG LỌC + TIỀN KIỂM)

> **Lưu ý kiến trúc:** Toàn bộ đặc tả [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md) viết theo giả định React/TypeScript + REST API (`src/modules/color-vision/*.tsx`). Hệ thống thực tế là **Vanilla JS ES Modules tĩnh, không build step, offline-first, deploy Firebase Hosting**, chạy trên [index.html](file:///home/thebom/vision-therapy-webapp/index.html) + [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js) + [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js) + [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js). Kế hoạch dưới đây điều chỉnh toàn bộ thiết kế để khớp 100% kiến trúc thật, không thêm framework/dependency, không làm vỡ 25 module và 94 smoke check hiện có.

---

## 1. PHẠM VI & PHÂN KỲ

### 1.1. Chia kỳ phát hành

| Phân hệ | Kỳ triển khai | Lý do kiến trúc & lâm sàng |
|---|---|---|
| **Hiệu chuẩn tiền kiểm sắc giác** (tái dùng thẻ + bổ sung thang 8 bậc xám + checklist + khóa CSS filter + phát hiện zoom) | **v2.2 (Giai đoạn 1)** | Nền tảng bắt buộc để mọi kết quả sắc giác có siêu dữ liệu `reliability_level`; tái dùng trực tiếp [credit_card_calibration.js](file:///home/thebom/vision-therapy-webapp/js/credit_card_calibration.js) và [calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js). |
| **Farnsworth–Munsell D-15 lõi** (16 mảnh màu đã xác minh + kéo-thả/click-to-place + hàm thuần chấm điểm + biểu đồ vòng SVG 3 lớp + toggle trục) | **v2.2 (Giai đoạn 2)** | Giá trị lâm sàng cao nhất, tự chủ hoàn toàn dữ liệu màu (không vướng bản quyền ảnh bảng in), không cần asset ảnh nặng. |
| **Khám độc lập OD/OS + So sánh OD vs OS song song + Xuất ảnh SVG/PNG + Lưu EMR/Firestore + In/PDF** | **v2.2 (Giai đoạn 3)** | Bắt buộc theo nguyên tắc an toàn y khoa §1.2 & tiêu chí nghiệm thu §5.2 (phát hiện bất đối xứng mắc phải giữa 2 mắt). |
| **Nâng cấp Sàng lọc bảng giả đồng màu (Phân hệ B)** | **Hoãn sang v2.3** (chỉ gắn kết nối gợi ý chuyển sang D-15 từ [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) ở v2.2) | Hiện app chỉ có 8 ảnh Ishihara hỗn hợp `.svg`/`.png`/`.jpg` (không rõ bản quyền đồng nhất, **0 bảng Tritan Xanh–Vàng**, không có bảng hình học cho trẻ em). Làm vội bảng giả đồng màu tự sinh hoặc ảnh lấy trên mạng sẽ sai chuẩn y khoa & rủi ro bản quyền. Cần chốt nguồn bộ bảng sạch trước. |
| **Remote điều khiển D-15 từ điện thoại** | **Hoãn sang v2.4 (hoặc không làm cho D-15)** | D-15 là nghiệm pháp bệnh nhân tự kéo-thả 15 mảnh màu ở cự ly gần (40–50 cm) trên chính màn hình/tablet. Remote điện thoại chỉ hợp bài chiếu xa 4m (ETDRS/VA). Đưa vào v2.2 sẽ bắt sửa [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules), [remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js) và `remote_client.js` không cần thiết. (Remote cho sàng lọc bảng có thể xét ở v2.3 nếu bác sĩ cần). |
| **Chế độ thước 0–100 mm song song thẻ tín dụng** | **Hoãn sang v2.3** | App đã có hiệu chuẩn thẻ 85.60×53.98 mm ổn định toàn hệ thống; thêm thước ở v2.2 không tăng độ chính xác lâm sàng mà làm phình UI hiệu chuẩn dùng chung. |

### 1.2. Thứ tự triển khai trong v2.2
1. **Cổng 0 — Xác minh khoa học (chặn cứng trước khi code):** Chốt bảng 16 mảnh màu từ y văn + chốt dải góc Protan/Deutan/Tritan + chốt công thức chấm điểm.
2. **Bước 1 — Lớp lõi thuần (Pure JS, không DOM):** `modules/color_vision_d15_data.js` + `modules/color_vision_d15_scoring.js` + unit test Node thuần (`tests/test-d15-scoring.js`).
3. **Bước 2 — Tiền kiểm & khóa hiển thị:** Thành phần pre-test nội bộ tái dùng `getValidPxPerMm()` / `CreditCardCalibrator` + thang 8 bậc xám + checklist + cơ chế tạm vô hiệu CSS filter của [settings.js](file:///home/thebom/vision-therapy-webapp/js/settings.js) + theo dõi zoom.
4. **Bước 3 — UI D-15 + Biểu đồ vòng SVG + So sánh OD/OS + Xuất PNG/SVG:** `modules/color_vision_d15.js` + CSS riêng (`css/color_vision_d15.css`).
5. **Bước 4 — Tích hợp hệ thống:** Đăng ký trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js), thêm mục menu [index.html](file:///home/thebom/vision-therapy-webapp/index.html), tích hợp EMR/Report/PDF trong [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js), cập nhật [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js) (`CACHE_NAME` lên `v13`).
6. **Bước 5 — Kiểm thử & Nghiệm thu:** Bổ sung smoke test vào [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js) (desktop 1600×900 + mobile 390×844), chạy `npm run test:ui` và `npm run audit:ui`.

---

## 2. BẢN ĐỒ TÁI SỬ DỤNG

| Phân hệ trong [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md) | Hệ thống hiện có | Quyết định | Phần phải làm mới |
|---|---|---|---|
| **A.1 Hiệu chuẩn kích thước (`px_per_mm`, khoảng cách)** | [credit_card_calibration.js](file:///home/thebom/vision-therapy-webapp/js/credit_card_calibration.js) (thẻ 85.6×53.98 mm, lưu `vision-therapy-cc-pxpermm` + `vision-therapy-cc-fingerprint`), [calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js) (`getValidPxPerMm()`, `getActiveNearDistanceM()`, `distanceNearM` mặc định 0.4m, clamp `0.2–0.8m`), cổng hiệu chuẩn mềm trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L71-L110) | **Tái dùng 90%** | Thêm `'color-vision-d15': 'NEAR'` vào `TEST_DISTANCE_GROUPS` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L238-L263)); thêm nút gọi `window.__ccCal.showModal()` + chọn nhanh khoảng cách gần (`40 cm` / `50 cm` / tùy chỉnh trong `30–80 cm`) ngay trong bước tiền kiểm; thêm hàm thuần tính kích thước góc thị giác $S_{\text{px}} = 2 d_{\text{mm}} \tan(\alpha/2) \times \text{px\_per\_mm}$ (mảnh màu D-15 thực tế đường kính ~12 mm ≈ 1.4°–1.7° ở 40–50 cm, không để quá nhỏ khi thao tác cảm ứng). |
| **A.2 Thang độ sáng 8 bậc xám** | Chưa có | **Làm mới** | Màn tiền kiểm 8 ô xám phân bước hẹp trên nền xám trung tính chuẩn, ghi nhận `luminance_check` (`passed` / `warn_low_contrast`), có nút cảnh báo gợi ý tăng sáng/giảm lóa nhưng vẫn cho tiếp tục. |
| **A.3 Checklist + Khóa CSS filter + Phát hiện zoom** | [settings.js](file:///home/thebom/vision-therapy-webapp/js/settings.js) đang áp CSS `filter` trực tiếp lên `#app` và `#main-area` (`highContrast` / `lowGlare`)! [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1986-L1993) mới có fingerprint tĩnh lúc boot. | **Làm mới + nối với [settings.js](file:///home/thebom/vision-therapy-webapp/js/settings.js)** | 1) Khi vào D-15: tạm lưu preset hiện tại của `window.__displayManager`, đặt `filter = 'none'` trên `#app` và `#main-area` (vì CSS filter ở thẻ cha không thể hủy ở thẻ con!), khôi phục lại trong `cleanup()`; 2) Checklist 4 mục (Night Shift/True Tone/Dark Reader, chói đèn, khoảng cách/không zoom, mắt + kính); 3) Listener theo dõi `window.devicePixelRatio` (`matchMedia`) và `window.visualViewport` (`resize`) trong lúc làm bài → bật cờ `zoom_changed_during_test = true`. |
| **Chọn mắt OD/OS/OU + tình trạng kính** | Mẫu chọn mắt/kính đã có ở `etdrs_chart.js` và [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L310-L312), phiên khám quản lý tại [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js) (`window.__currentExam`) | **Tái dùng mẫu & phiên khám** | Bộ chọn riêng trong UI D-15: Mắt (`OD` / `OS` / `OU`, khuyến khích mặc định chạy tuần tự `OD` → `OS`), Tình trạng kính (`none` / `glasses` / `contact_lens`). Giữ kết quả `OD` và `OS` trong cùng phiên D-15 để hiển thị so sánh song song ngay lập tức. |
| **Đầu vào (`UniversalInput`)** | [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js) là phễu duy nhất cho phím/chuột/remote/chạm; [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L203) hỗ trợ `mod.customControls === true` | **Tái dùng cơ chế `customControls` + bảo vệ** | KHÔNG sửa hợp đồng NEXT/PREV/SHUFFLE của `UniversalInput`. Chi tiết bảo vệ ở Mục 5. |
| **B. Sàng lọc bảng giả đồng màu (Ishihara hiện có)** | [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) (`id: 'retina-ishihara'`) chỉ là trình xem 8 ảnh tĩnh (`generated/ishihara_color_test/*`) ở chế độ Grid/Slider, **không chấm điểm, không OD/OS, không bảng Tritan, không lưu EMR**. (Lưu ý: [retina_subs.js](file:///home/thebom/vision-therapy-webapp/modules/retina_subs.js) là bản cũ không còn đăng ký trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L25).) | **v2.2: Giữ nguyên `retina-ishihara` + thêm nút gợi ý chuyển nhanh sang D-15.** **v2.3: Xây mới `modules/color_vision_screening.js`** (data-driven JSON) thay vì vá đè vào viewer 8 ảnh cũ (giữ alias/khả năng tương thích `retina-ishihara` nếu quyết định nâng cấp thay thế). | v2.2 chỉ thêm 1 nút phụ trên toolbar Ishihara ("Mở D-15 đánh giá trục sắc giác →") để nối luồng lâm sàng. Phần ngân hàng câu hỏi JSON (nhập số + chọn hình học + Đỏ–Lục + Xanh–Vàng + `response_time_ms`) làm sạch ở v2.3 sau khi chốt nguồn bảng không vướng bản quyền. |
| **EMR / Báo cáo / PDF / Dashboard / Firestore** | [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js) (`visionTestCompleted`, `VISION_TYPE_TO_TEST_ID`, `addTherapyRecord`, `getClinicalInterpretation`, `generateReportHTML`), [dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js), [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules) | **Tái dùng hạ tầng lưu trữ, TÁCH nhánh xử lý** | Bắt buộc tách nhánh đồng bộ cho `color-vision-d15` (không nhồi vào `VISION_TYPE_TO_TEST_ID` hiện tại vì sẽ bị ép thành `'Combo Đánh Giá Nhược Thị'` — chi tiết ở Mục 6). Bổ sung `getClinicalInterpretation()` + render dòng báo cáo/PDF có nhúng tóm tắt chỉ số + miễn trừ y khoa. |
| **Menu & Routing** | [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L176-L248) có 25 `.menu-item` chia 5 nhóm (`far-vision`, `near-vision`, `binocular`, `neuro`, `pediatric`). Hiện `retina-ishihara` và `neuro-red-desat` nằm trong nhóm `neuro`. | **Thêm 1 mục vào nhóm `neuro` (tổng 25 → 26 mục)** | Đặt `<a href="#" class="menu-item" data-test="color-vision-d15" data-group="neuro" title="Sắc giác D-15 (Farnsworth–Munsell)">` **ngay cạnh `retina-ishihara`** trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L184-L191). Không đổi tên/ID 25 mục hiện có để không vỡ `audit:ui` và thói quen bác sĩ. |

---

## 3. DỮ LIỆU 16 MẢNH MÀU — ĐIỂM NÓNG NHẤT

### 3.1. Khoảng trống nghiêm trọng của đặc tả
[D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L97-L102) chỉ định nghĩa **schema** (`id`, `order_index`, `cie_lab`, `cie_uv`, `srgb_hex`) mà **không cung cấp giá trị số của 16 mảnh màu**. Tuyệt đối **không được tự bịa mã hex hoặc tọa độ ước lượng bằng mắt**, vì lệch hue vài độ sẽ phá hỏng trục Protan/Deutan (vốn chỉ cách nhau ~18° trên mặt phẳng sắc độ).

### 3.2. Nguồn số liệu chuẩn từ y văn (để trích xuất chính xác trước khi code)
Lấy từ chuỗi nguồn chuẩn được công nhận rộng rãi trong nhãn khoa:
1. **Nguồn gốc định nghĩa vật lý:** Farnsworth, D. (1947), *The Farnsworth Dichotomous Test for Color Blindness, Panel D-15 Manual* (Psychological Corporation, New York) — quy định ký hiệu Munsell chuẩn của 16 mảnh (Pilot + 15 caps, chuẩn Value 5 / Chroma 4).
2. **Nguồn tọa độ sắc độ chuẩn dùng trực tiếp cho chấm điểm (ưu tiên số 1):** **Vingrys, A. J., & King-Smith, P. E. (1988)**, *"A quantitative scoring technique for panel tests of color vision"*, *Investigative Ophthalmology & Visual Science (IOVS)*, 29(1): 50–63 — **Bảng 1** công bố tọa độ **CIE 1976 $(u', v')$** và **CIELUV $(L^*, u^*, v^*)$** đo quang phổ của đầy đủ 16 mảnh Farnsworth D-15 dưới nguồn sáng chuẩn **CIE Illuminant C** (góc quan sát 2°).
3. **Nguồn đối chiếu quang phổ độc lập:** **Paulson, H. M. (1973)** (Naval Submarine Medical Research Laboratory — *Comparison of color vision tests used by the Armed Forces*, National Academy of Sciences) công bố bảng đo CIE 1931 $(x, y, Y)$ thực nghiệm của bộ D-15; và **Munsell Renotation Data** (Newhall, Nickerson & Judd, 1943, *JOSA* 33:385; kho dữ liệu chuẩn *RIT Munsell Color Science Laboratory*) để kiểm chéo.

### 3.3. Quy trình chuyển đổi & Gamut Mapping bảo toàn Hue
- **Vấn đề nguồn sáng:** Bộ D-15 vật lý định chuẩn dưới **CIE Illuminant C** (~6774 K), còn không gian **sRGB** (IEC 61966-2-1) của màn hình web dùng điểm trắng **CIE D65** (~6504 K).
- **Chuỗi biến đổi bắt buộc (deterministic, tái lập được):**
  1. Từ tọa độ CIE chuẩn dưới Illuminant C ($(x, y, Y)_C$ hoặc $(L^*, u', v')_C$) $\rightarrow$ tính $XYZ_C$.
  2. **Thích ứng sắc độ Bradford** ($M_{\text{Bradford}}$ từ Illuminant C $\rightarrow$ D65) $\rightarrow$ $XYZ_{D65}$.
  3. Nhân ma trận chuẩn IEC 61966-2-1 $\rightarrow$ **linear sRGB** $(R_{\text{lin}}, G_{\text{lin}}, B_{\text{lin}})$.
  4. **Kiểm tra & Gamut Mapping bảo toàn Hue:**
     - Bộ D-15 chuẩn có độ bão hòa trung bình (Munsell Chroma ~4 tại Value 5), nên đa số hoặc toàn bộ 16 mảnh nằm trong gamut sRGB. Tuy nhiên, các mảnh vùng xanh lam–tím (`P`, `1`, `15`) phải được kiểm tra bằng công thức (không đoán).
     - Nếu bất kỳ kênh nào $< 0$ hoặc $> 1$: **CẤM cắt cụt từng kênh (naive RGB clamp)** vì sẽ làm xoay góc sắc độ (hue shift). Phải dùng **nén Chroma giữ nguyên $L^*$ và góc Hue $h^\circ$** trong không gian CIELCH (hoặc OKLCH) bằng tìm kiếm nhị phân giảm $C^*$ đến biên gamut sRGB, rồi ghi lại độ lệch $\Delta E_{2000}$ và $\Delta h^\circ$ (mục tiêu $\Delta h^\circ \approx 0$).
  5. Áp **hàm truyền sRGB chuẩn từng mảnh** (tuyến tính nếu $\le 0.0031308$, ngược lại $1.055 \cdot c^{1/2.4} - 0.055$ — thống nhất chuẩn đã áp ở TASK-05 trong [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L470)) $\rightarrow$ lượng tử hóa 8-bit `#RRGGBB`.
  6. **Tách biệt hiển thị và tính toán:** Giao diện dùng `srgb_hex`; thuật toán chấm điểm luôn dùng tọa độ CIE gốc $(u', v')$ / CIELUV đã trích từ y văn (không tính ngược từ hex 8-bit).

### 3.4. Hiển thị trên màn hình phổ thông & Bước xác minh màu bắt buộc (Quy tắc "BÁO TRƯỚC, không tự sửa")
- **Phát hiện mâu thuẫn màu nền trong spec:** [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L65) ghi nền `#808080 hoặc tương đương CIELAB L* = 50`. Thực tế trên sRGB chuẩn, $L^* = 50$ ($Y = 0.1842$) tương ứng **`#777777`** (RGB 119), còn `#808080` (RGB 128) tương ứng $L^* \approx 53.6$. Cần báo rõ để bác sĩ chọn 1 giá trị thống nhất (khuyến nghị `#777777` đúng $L^*=50$ để khớp độ sáng trung bình $V=5$ của các mảnh màu).
- **Màn hình phổ thông chưa cân màu (wide-gamut P3, IPS/TN giá rẻ, bật Night Shift/True Tone):** Web không thể đọc profile ICC hay đo quang phổ màn hình. Không dùng màu tự bịa hoặc tự chỉnh hex "cho đẹp mắt".
- **Bước xác minh màu BẮT BUỘC trước khi đưa dữ liệu vào code (Cổng 0):**
  1. Lập bảng kiểm chứng 16 mảnh ghi rõ: nguồn trích (Vingrys & King-Smith 1988 Bảng 1 / Paulson 1973), tọa độ gốc $(x, y, Y)_C$ & $(u', v')$, trạng thái trong/ngoài gamut sRGB, giá trị `#RRGGBB`, và sai số $\Delta E_{2000}$ sau chuyển đổi.
  2. Nếu phát hiện mảnh nào ngoài gamut, lệch sáng $L^*$, hoặc khác biệt đáng kể giữa hai nguồn y văn: **BÁO TRƯỚC bằng số liệu cụ thể để bác sĩ duyệt, tuyệt đối không tự ý chỉnh mã màu**.
  3. Chỉ sau khi bác sĩ xác nhận bảng 16 mảnh thì mới khóa hằng số vào `modules/color_vision_d15_data.js`.

---

## 4. THUẬT TOÁN CHẤM ĐIỂM — KIỂM CHỨNG VỚI Y VĂN

Kiểm chứng từng công thức trong [D15-SPEC.md §C.3](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L112-L141) đối chiếu với **Farnsworth (1947)**, **Bowman (1982)** và **Vingrys & King-Smith (1988, *IOVS* 29:50–63)** phát hiện **5 lỗi/khoảng trống lâm sàng nghiêm trọng** cần hiệu chỉnh trước khi code:

### 4.1. Phân tích từng công thức trong Spec

| Thành phần trong Spec | Đánh giá so với y văn | Kết luận / Hiệu chỉnh đề xuất |
|---|---|---|
| **1. `step_error_score` ($E_{\text{step}}$)** = $\sum \max(0, \|\text{idx}(c_{k+1})-\text{idx}(c_k)\| - 1)$ | Công thức đơn giản theo chỉ số nguyên (không tính khoảng cách tri giác $\Delta E$). **Lỗi biên nghiêm trọng (chuỗi đảo chiều):** Người bình thường xếp ngược chiều kim đồng hồ `P → 15 → 14 → ... → 1` (vì mảnh 15 liền kề P trên vòng màu!) sẽ bị $\Delta_0 = 15 \implies E_{\text{step}} = 14$, bị **chấm oan thành rối loạn sắc giác**. | Giữ `step_error_score` theo spec để tương thích báo cáo, **nhưng phải xử lý khoảng cách vòng (cyclic distance)** $\Delta_{\text{cyc}}(a,b) = \min(\|a-b\|, 16-\|a-b\|)$ và phát hiện **reversal lành tính** (`P→15→14→...→1` = bình thường, ghi chú "xếp ngược chiều"). Đồng thời tính bổ sung **Bowman CCI** và **Vingrys & King-Smith TES / C-index**. |
| **2. `major_jumps_count` ($\Delta_k \ge 2$)** | **Sai định nghĩa lâm sàng.** Một lỗi hoán vị 2 mảnh liền kề (`...2 → 4 → 3 → 5...`) là **lỗi nhẹ (minor transposition)** được chấp nhận ở người bình thường, nhưng công thức $\Delta_k \ge 2$ đếm thành **2 "major jumps"** (`2→4` và `3→5`) và đưa cả 2 cạnh nhiễu tiếp tuyến này vào tính góc trục! Trong y văn (Farnsworth 1947, Birch 1993), bước nhảy lớn (**major crossing**) là nhảy vượt ít nhất 2 mảnh ($\Delta_{\text{cyc}} \ge 3$). | Tách rõ: `minor_errors` ($\Delta_{\text{cyc}} = 2$, hoán vị lân cận) và **`major_crossings` ($\Delta_{\text{cyc}} \ge 3$)**. Chỉ dùng bước lớn (hoặc toàn bộ 15 vector theo Vingrys & King-Smith) để phân loại trục, tránh nhiễu từ hoán vị nhỏ. |
| **3. `crossing_count` bằng giao cắt 2D (orientation / cross product)** | **LỖI TOÁN HỌC – LÂM SÀNG LỚN NHẤT TRONG SPEC.** Trong nhãn khoa, "số đường cắt (crossings)" của D-15 là **số dây cung lớn vắt ngang vòng tròn sắc độ** (major diametral crossings), KHÔNG phải số giao điểm hình học giữa các cặp đoạn thẳng! **Phản ví dụ toán học:** Chuỗi mù màu nhị sắc (dichromat) kinh điển xếp zích-zắc song song `P→15→1→14→2→13→3→12→4→11→5→10→6→9→7→8` có **14 đường vắt ngang vòng tròn**, nhưng các dây cung gần như song song và **KHÔNG cắt nhau cặp nào $\implies$ thuật toán cross product trả về `crossing_count = 0`**! (Kể cả ví dụ JSON ở [D15-SPEC.md §4](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L199-L202) cũng mâu thuẫn nội bộ: chuỗi mẫu cho $E_{\text{step}}=36$, 6 bước $\ge 2$, 5 giao điểm hình học, nhưng JSON ghi `42`, `7`, `6`!) | **Hiệu chỉnh bắt buộc:** Chuẩn lâm sàng phải báo cáo **`major_crossings_count`** (số dây cung lớn $\Delta_{\text{cyc}} \ge 3$ vắt qua vùng trung tâm vòng tròn — chuẩn Farnsworth/Birch: $\ge 2$ là Fail D-15). Có thể tính thêm `geometric_intersections` như chỉ số phụ kỹ thuật, nhưng **TUYỆT ĐỐI KHÔNG dùng `geometric_intersections` làm ngưỡng Pass/Fail lâm sàng** hay báo cáo là "số đường cắt D-15". |
| **4. Góc trục nhầm lẫn $\bar{\theta}$ & độ tập trung $R$** | Công thức trung bình góc chu kỳ $180^\circ$ ($C = \sum w_j \cos 2\theta_j$, $S = \sum w_j \sin 2\theta_j$) có quan hệ gần với trục chính quán tính của **Vingrys & King-Smith (1988)**, **nhưng có 3 lỗ hổng:** (a) Trọng số $w_j = \Delta_{k_j}-1$ dùng khoảng cách chỉ số thay vì độ dài vector sắc độ trên mặt phẳng $(u', v')$; (b) Nếu chỉ có **1 cạnh lỗi** (hoặc 1 đảo chiều), $R = 1.00$ tầm thường $\implies$ vượt $R \ge 0.55$ dù dữ liệu không đủ để kết luận trục; (c) **Spec KHÔNG cho dải góc Protan / Deutan / Tritan**, và ví dụ JSON §4 ghi `12.4° → deutan` có nguy cơ **ngược dấu trục $v'$** (trên hệ CIE $(u', v')$ chuẩn hướng lên, Protan dương ~$+9^\circ$, Deutan âm ~$-9^\circ \equiv 171^\circ$ nếu modulo $180^\circ$!). | **Khuyến nghị nâng lên chuẩn Vingrys & King-Smith (1988)** trên hệ CIE $(u', v')$ / CIELUV: tính **Angle** $\in [-90^\circ, +90^\circ]$ (trục chính moment quán tính), **C-index** (Confusion Index, bình thường $= 1.00$, ngưỡng bất thường $\ge 1.60\text{–}1.77$), **S-index** (Selectivity Index, bình thường $\approx 1.38$, định hướng rõ $\ge 1.8\text{–}2.0$), và **TES**. Vẫn giữ trường `axis_concentration_r` ($R$, dùng trọng số Euclidean trên $u'v'$ và yêu cầu tối thiểu $\ge 2$ major crossings trước khi tin $R \ge 0.55$). |
| **5. Ngưỡng phân loại (`normal_or_mild` vs trục bệnh lý)** | Ngưỡng spec (`crossing_count ≤ 1` và `E_step ≤ 2`) vừa khít cho 1 hoán vị liền kề (`2-4-3-5`), nhưng quá chặt nếu 2 hoán vị liền kề độc lập (vốn vẫn Pass D-15 theo Birch 1993) và bị gãy với chuỗi đảo chiều. | Đề xuất ngưỡng kết hợp chuẩn y văn (cần bác sĩ duyệt): **Pass (`normal_or_mild`)** khi `major_crossings_count <= 1` VÀ `C-index < 1.60` (bao gồm reversal sạch `P-15-14-...-1`); **Bất thường có định hướng trục** khi `major_crossings_count >= 2` (hoặc `C-index >= 1.60`) VÀ `S-index >= 1.8` (hoặc $R \ge 0.55$); ngược lại $\rightarrow$ **`nonspecific_or_mixed`**. |

### 4.2. Khoảng trống dải góc trục tham chiếu (cần đối chiếu & chốt với bác sĩ)
Theo quy ước chuẩn **Vingrys & King-Smith (1988, Bảng 2, mặt phẳng $(u', v')$, $u'$ sang phải, $v'$ hướng lên, góc $\alpha \in [-90^\circ, +90^\circ]$)**:
- **Protan:** tâm khoảng **$+9^\circ$** (dải tham chiếu y văn khoảng **$+1^\circ$ đến $+18^\circ$**; theo $[0^\circ, 180^\circ)$ là $1^\circ\text{–}18^\circ$).
- **Deutan:** tâm khoảng **$-9^\circ$** (dải tham chiếu y văn khoảng **$-20^\circ$ đến $-1^\circ$**; theo $[0^\circ, 180^\circ)$ bị **cuộn qua $0^\circ/180^\circ$**: $160^\circ\text{–}179^\circ$).
- **Tritan:** tâm khoảng **$-87^\circ$ / $+87^\circ$** (dải tham chiếu y văn khoảng **$|\alpha| \ge 70^\circ$**, tức **$70^\circ\text{–}110^\circ$** theo $[0^\circ, 180^\circ)$).
- **Vùng xám / không đặc hiệu** (vd $-1^\circ \dots +1^\circ$ ranh giới Protan/Deutan, hoặc $18^\circ\text{–}70^\circ$ / $-70^\circ\text{–}-20^\circ$): gán `nonspecific_or_mixed` hoặc ghi rõ `"protan_or_deutan_borderline"` thay vì ép gán sai trục.
- **Khuyến nghị kỹ thuật:** Biểu diễn góc chuẩn nội bộ theo **$[-90^\circ, +90^\circ]$** (như Vingrys & King-Smith 1988) để **tránh lỗi cuộn góc quanh $0^\circ/180^\circ$ ở vùng Deutan**, chỉ quy đổi $[0^\circ, 180^\circ)$ khi hiển thị nếu cần.

---

## 5. GIAO DIỆN & TƯƠNG TÁC

### 5.1. Bảo toàn hợp đồng `UniversalInput` (Bài học hồi quy `dcd9472`)
- **Bối cảnh thực tế:** Trong [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L430-L560), `UniversalInput` nghe `mousedown` (trái $\rightarrow$ `NEXT`, phải $\rightarrow$ `PREV`, giữa $\rightarrow$ `SHUFFLE`), `wheel` (`NEXT`/`PREV`), `touchmove`/`touchend` (vuốt ngang $\ge 50\text{px} \rightarrow$ `NEXT`/`PREV` + `e.preventDefault()`), và `keydown` trên `document`. Bài học hồi quy `dcd9472` ở [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js#L808-L820) cho thấy: **tuyệt đối không chặn `mousedown` diện rộng hoặc sửa hành vi mặc định của `UniversalInput` cho các bảng thị lực**.
- **Thiết kế cô lập an toàn cho D-15 (3 lớp phòng thủ, 0 ảnh hưởng module khác):**
  1. Đặt `customControls: true` và `steps: ['d15']` trên module `colorVisionD15` (khớp chuẩn `auto_contrast_e.js` và logic kiểm tra `steps <= 1` trong [audit-all.js](file:///home/thebom/vision-therapy-webapp/tests/audit-all.js#L177-L196)).
  2. Trong `render()`: gọi `window.universalInput?.suspend()`. Trong `cleanup()` (và khi nhận `onWorkspaceChanged`): **luôn gọi `window.universalInput?.resume()`** để không bao giờ để kẹt phím khi rời D-15.
  3. **Phòng thủ bổ sung:** Thêm selector `.d15-root` vào danh sách bỏ qua tại `_onMouseDown` của [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L437) (cùng mẫu `.ishihara-toolbar`, `#ac-e-pad`, `.acc-wrap` đang có sẵn), và chỉ dùng **Pointer Events** (`pointerdown`/`pointermove`/`pointerup` + `touch-action: none` trên mảnh màu) bên trong `.d15-root`. Không chạm bất kỳ dòng nào liên quan tới `.va-optotype-glyph` hay NEXT/PREV/SHUFFLE toàn cục.
  4. **Phím `Escape` & nút Menu:** Menu bật/tắt bằng phím `` ` `` và nút `#menu-toggle-btn` nằm trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1670) (độc lập với `UniversalInput`), nên vẫn hoạt động bình thường. Nếu nhấn `Escape` khi đang xếp dở, hiện confirm nhẹ qua `window.showGlobalConfirm` trước khi phát `app:back`.

### 5.2. Luồng UI & Tương tác sắp xếp D-15
- **Nền vùng làm bài:** Xám trung tính (`#777777` nếu bác sĩ duyệt đúng $L^*=50$, hoặc `#808080`), **không đổ bóng màu, không gradient, không CSS filter**. Tạm tắt `DisplayManager` filter trên `#app`/`#main-area` suốt thời gian mở D-15 (hiển thị badge nhỏ báo *"Đã tạm tắt chế độ lọc màu màn hình để đo sắc giác"* nếu trước đó đang bật `highContrast`/`lowGlare`).
- **Khu vực thanh rãnh trên (Đích):**
  - Ô 0 bên trái **cố định mảnh neo `P` (Pilot)** (`draggable=false`, không đổi chỗ, có viền nhận diện neo trung tính).
  - 15 ô đích đánh số `1..15` (`data-slot="1".."15"`). Bố cục linh hoạt: màn rộng (1600×900 / tablet ngang) hiển thị 1 hàng ngang 16 ô (hoặc 2 hàng 8+8 nếu kích thước hiệu chuẩn lớn); màn dọc **390×844** hiển thị dạng lưới 4×4 hoặc cuộn ngang có nút chọn không tràn chiều ngang (`overflowX <= 2px`, vùng chạm tối thiểu `44×44px`).
- **Khu vực khay dưới (Nguồn):** 15 mảnh màu trộn bằng Fisher–Yates shuffle (chỉ hiện số thứ tự mảnh ở mặt sau/chế độ kết quả — **tuyệt đối KHÔNG hiện số `1..15` trên mảnh màu khi đang làm bài** để tránh bệnh nhân xếp theo số!).
- **Tương tác kép (Desktop + Tablet/Mobile):**
  - **Kéo–thả (Pointer Events thống nhất chuột + cảm ứng + bút):** Hỗ trợ kéo từ khay lên rãnh, kéo hoán đổi giữa 2 ô trên rãnh, kéo trả về khay. Dùng ghost/preview mảnh màu đi theo con trỏ, highlight ô đích khi hover. (Không dùng HTML5 Drag & Drop API thuần vì hoạt động kém trên iOS Safari / Android WebView).
  - **Click-to-place / Click-to-swap:** Chạm/click mảnh màu để chọn (viền trắng/đen tương phản cao), chạm/click ô đích để đặt hoặc hoán đổi; chạm lại để bỏ chọn; nút `Hoàn tác bước vừa xếp` hoặc đưa mảnh về khay.
- **Điều khiển hoàn tất:**
  - Nút **`Kiểm tra lại thứ tự`** (chế độ rà soát trực quan, nhắc kiểm tra các bước chuyển đột ngột, vẫn cho đổi vị trí trước khi chốt).
  - Nút **`Hoàn tất bài test`** (`disabled` cho tới khi đủ 15/15 ô đích có mảnh).
  - Khi bấm `Hoàn tất` cho mắt đầu tiên (vd `OD`): hiển thị kết quả + nút **`Tiếp tục đo Mắt trái (OS)`** (tự động xáo trộn lại khay mới) + nút **`Lưu vào hồ sơ`**.

### 5.3. Biểu đồ vòng D-15 (SVG), So sánh OD vs OS & Xuất ảnh
- **Biểu đồ vòng SVG 3 lớp** (render inline SVG sắc nét mọi `devicePixelRatio`, không cần thư viện ngoài):
  1. **Lớp 1 — Vòng 16 mốc màu:** Đặt `P` tại $-90^\circ$ (12 giờ), `1..15` phân bố đều theo chiều kim đồng hồ ($22.5^\circ$/mốc), mỗi mốc là chấm tròn màu `srgb_hex` chuẩn + nhãn số rõ nét.
  2. **Lớp 2 — Đường nối kết quả:** Vẽ $\text{P} \to c_1 \to \dots \to c_{15}$. Bước đúng ($\Delta_{\text{cyc}} = 1$) nét mảnh xám nhạt; lỗi nhẹ ($\Delta_{\text{cyc}} = 2$) nét đứt vàng/cam; bước lớn ($\Delta_{\text{cyc}} \ge 3$) nét đậm màu cảnh báo kèm `<marker>` mũi tên chỉ chiều.
  3. **Lớp 3 — Trục tham chiếu (Toggleable):** 3 công tắc độc lập bật/tắt đường trục **Protan**, **Deutan**, **Tritan** đi qua tâm vòng tròn (vẽ theo đúng hướng kết nối cặp mảnh nhầm lẫn kinh điển của từng trục trên vòng D-15).
- **So sánh OD vs OS song song:** Khi phiên hiện tại có đủ cả `OD` và `OS`, hiển thị chế độ **2 cột cạnh nhau** (trái: `OD`, phải: `OS` — trên màn 390×844 tự xếp dọc 2 tầng) kèm bảng đối chiếu chỉ số (`C-index`, `major_crossings`, góc trục, phân loại) và **cảnh báo bất đối xứng tự động** nếu 1 mắt `normal_or_mild` còn mắt kia bất thường hoặc 2 mắt khác trục (gợi ý bệnh lý võng mạc/thần kinh thị giác mắc phải).
- **Xuất ảnh PNG / SVG:**
  - **Xuất SVG:** Serialize inline `<svg>` kèm tiêu đề ẩn danh hóa (không nhúng SĐT), chỉ số tóm tắt và dòng miễn trừ y khoa $\rightarrow$ `Blob('image/svg+xml')` $\rightarrow$ tải xuống.
  - **Xuất PNG:** Vẽ chính SVG đó lên `<canvas>` nhân hệ số `Math.max(2, window.devicePixelRatio)` $\rightarrow$ `canvas.toBlob('image/png')` (không phụ thuộc mạng, hoạt động 100% offline).
- **Banner miễn trừ y khoa bắt buộc:** Hiển thị cố định trên màn hình kết quả, file ảnh xuất ra, và bản in/PDF theo đúng §1.2 & §5.2.

---

## 6. DỮ LIỆU & LƯU TRỮ

### 6.1. Map Payload Spec $\rightarrow$ Schema EMR / Firestore thực tế

| Trường trong [D15-SPEC.md §4](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L156-L210) | Nguồn thực tế trong app | Cách map |
|---|---|---|
| `session_id` | Không có UUID sẵn | Tạo `d15-${Date.now()}-${rand4}` (hoặc `crypto.randomUUID()` với fallback) gắn với phiên khám hiện tại (`window.__currentExam.startTime`). |
| `patient_id` | `window.__currentExam.patientId` (`phone_name_yob`) | Lấy trực tiếp; nếu chưa mở phiên khám thì cho xem kết quả tại chỗ + cảnh báo + nút *"Bắt đầu khám"* (đúng pattern ETDRS trong [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L507-L524)), **không tạo toast lưu giả**. |
| `clinician_id` | `localStorage['vision_clinic_settings']` (trường bác sĩ/phòng khám) | Đọc tên bác sĩ từ `vision_clinic_settings` nếu có (mặc định `""`), **không** đưa vào Remote/QR. |
| `recorded_at`, `eye`, `correction_used` | Local UI D-15 | Lưu ISO timestamp + epoch `timestamp`; `eye`: `'OD' \| 'OS' \| 'OU'`; `correction_used`: `'none' \| 'glasses' \| 'contact_lens'`. |
| `pretest_context` | `getValidPxPerMm()`, `getActiveNearDistanceM()`, thang xám, checklist, zoom listener, `DisplayManager` | Lưu đầy đủ: `size_calibrated`, `calibration_method` (`'card' \| 'fallback'`), `px_per_mm`, `viewing_distance_cm`, `luminance_check`, `environment_checklist_confirmed`, `display_filter_neutralized` (cờ mới), `zoom_changed_during_test`, `viewport`, `reliability_level`. |
| `d15_result` | Hàm thuần `scoreD15()` | Lưu cả bộ chỉ số spec (`arranged_sequence`, `step_error_score`, `major_jumps_count`, `crossing_count`, `confusion_angle_deg`, `axis_concentration_r`, `classification`, `duration_ms`) **VÀ** chỉ số chuẩn Vingrys & King-Smith (`major_crossings_count`, `c_index`, `s_index`, `tes`, `cci`, `is_reversed_normal`). |
| `screening_result` | Hoãn sang v2.3 | Trong v2.2 đặt `screening_result: { performed: false }` để giữ nguyên tương thích schema khi nâng cấp v2.3. |
| **API gửi về backend** | **App KHÔNG có REST API** — lưu qua `localStorage` + Firestore `Patients/{patientId}/Sessions` | Ghi 2 lớp đồng bộ qua [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js): xem §6.2. |

### 6.2. Bẫy kiến trúc lớn ở `VISION_TYPE_TO_TEST_ID` — Bắt buộc tách nhánh!
Trong [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L2034-L2063), `_captureSingleVisionRecord()` hiện gán cứng `gameName: 'Combo Đánh Giá Nhược Thị'` và chỉ trích 2 số `{ 'OD (Mắt phải)', 'OS (Mắt trái)' }`. Nếu nhét D-15 vào `VISION_TYPE_TO_TEST_ID`:
1. Sẽ **làm hỏng Combo Banner nhược thị** (tính nhầm mốc đánh giá nhược thị).
2. Sẽ **cắt sạch** `arranged_sequence`, góc trục, `C-index`, `pretest_context`, `reliability_level`.
3. Sẽ **tràn sang Phần II (Huấn luyện thị giác)** của báo cáo in và bị gán nhãn "ĐẠT/CHƯA ĐẠT" sai ngữ cảnh.

**Thiết kế lưu trữ sạch:**
- **Test IDs chuẩn mới:**
  - `'color-vision-d15'` (`test_type: 'Farnsworth D-15'`) — triển khai v2.2.
  - `'color-vision-screening'` (`test_type: 'Sàng lọc sắc giác'`) — đặt chỗ sẵn cho v2.3.
- **Luồng lưu kết quả (khi bấm Lưu cho mỗi mắt `OD`/`OS`, khóa chống double-save giống ETDRS):**
  1. Phát `visionTestCompleted` với `clinical_metrics` dạng đọc được (ví dụ: `Mắt`, `Phân loại`, `C-index`, `Đường cắt lớn`, `Góc trục`, `Độ tin cậy`) + trường có cấu trúc `color_vision_payload` (khớp JSON §4) $\rightarrow$ lưu vào `window.__currentExam.results` $\rightarrow$ hiển thị ở **PHẦN I: KHÁM & CHẨN ĐOÁN** của Báo cáo/In/PDF + lịch sử 200 bản ghi (`vision_emr_history_v1`).
  2. Bổ sung nhánh nhận diện riêng trong `setupVisionTestListener()` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1685-L1692)) cho `COLOR_VISION_TYPE_TO_TEST_ID`: đẩy bản ghi có `gameName: 'Khám sắc giác D-15'`, `test_id: 'color-vision-d15'`, `category: 'diagnostic_color'`, `metrics: { customData: structuredPayload }` qua `addTherapyRecord()` để đồng bộ lên **Firestore `Patients/{patientId}/Sessions`** và `emr_patient_sessions`.
  3. Tại [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L2750) (`generateTherapyReportHTML`): lọc bỏ bản ghi có `test_id?.startsWith('color-vision-')` khỏi bảng Phần II (tránh trùng lặp với Phần I).
  4. Tại [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L856) (`getClinicalInterpretation`): thêm nhánh nhận định lâm sàng tự động cho `Farnsworth D-15` (cảnh báo trục + nhắc đối chiếu độ tin cậy hiển thị nếu `reliability_level !== 'high'`).
  5. Tại [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L4170) (`_sanitizeNumericMetrics`): lưu ý hàm này tự ép `"1".."15"` thành số trong `arranged_sequence` — hàm đọc lại luôn chuẩn hóa `String(capId)`.
  6. Tại [dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js): bỏ qua hoặc tạo nhóm riêng `'Khám sắc giác D-15'` vẽ `c_index` (hoặc `step_error_score`) theo thời gian, **không để rơi vào nhánh generic** vẽ các trường rời rạc vô nghĩa (`viewport.width_px`, `px_per_mm`...).

### 6.3. Quy tắc tính `reliability_level` (làm rõ chỗ mơ hồ trong Spec)
Trong [D15-SPEC.md §4](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L213-L216), điều kiện `environment_checklist_confirmed === false` chưa được nêu rõ rơi vào mức nào, và chưa xét trường hợp `zoom_changed_during_test === true`. Chuẩn hóa dứt khoát (hàm thuần):
- **`"low"`** nếu: `zoom_changed_during_test === true` **HOẶC** (`size_calibrated === false` VÀ `luminance_check !== "passed"`).
- **`"high"`** nếu: `size_calibrated === true` **VÀ** `luminance_check === "passed"` **VÀ** `zoom_changed_during_test === false` **VÀ** `environment_checklist_confirmed === true`.
- **`"medium"`** trong các trường hợp còn lại (thiếu 1 điều kiện: bỏ qua đo thẻ, hoặc cảnh báo thang xám, hoặc chưa tick đủ checklist môi trường).

### 6.4. Kiểm tra [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules)
- **Với v2.2 (không làm Remote cho D-15):** **KHÔNG cần sửa `firestore.rules`!**
  - Kiểm chứng dòng [57–62](file:///home/thebom/vision-therapy-webapp/firestore.rules#L57-L62): `Patients/{patientId}/Sessions` chỉ yêu cầu `request.auth != null`, `gameName` là string `1..200` ký tự và `timestamp is timestamp`. Payload D-15 đáp ứng 100%, giữ nguyên tính bất biến (`allow update, delete: if false`).
  - Không thay đổi collection `RemoteRooms` (giữ nguyên whitelist 14 lệnh hiện có).

---

## 7. KIỂM THỬ & NGHIỆM THU

### 7.1. Unit Test hàm thuần (chạy độc lập bằng Node, không cần trình duyệt)
Tạo `tests/test-d15-scoring.js` (và thêm script `"test:unit": "node tests/test-d15-scoring.js"` trong [package.json](file:///home/thebom/vision-therapy-webapp/package.json)):
1. **Chuỗi chuẩn `1..15`:** `step_error_score = 0`, `major_crossings_count = 0`, `c_index = 1.00`, `classification = "normal_or_mild"`.
2. **Chuỗi đảo ngược lành tính `15, 14, ..., 1`:** nhận diện `is_reversed_normal = true`, `major_crossings_count = 0`, `classification = "normal_or_mild"` (không chấm oan!).
3. **1 hoán vị lân cận `1, 2, 4, 3, 5..15`:** `minor_errors = 1`, `major_crossings_count = 0`, `classification = "normal_or_mild"`.
4. **Chuỗi mẫu Protan kinh điển** (từ Vingrys & King-Smith 1988 / mẫu lâm sàng đã kiểm chứng): trả đúng `classification = "protan"`, `major_crossings_count >= 2`, `c_index >= 1.60`, góc trong dải Protan.
5. **Chuỗi mẫu Deutan kinh điển** (gồm cả ca zích-zắc song song không có giao điểm hình học!): trả đúng `classification = "deutan"`, `major_crossings_count >= 2` (chứng minh không dính bẫy `crossing_count = 0`), góc trong dải Deutan (kiểm đúng bọc góc quanh $0^\circ/180^\circ$).
6. **Chuỗi mẫu Tritan kinh điển:** trả đúng `classification = "tritan"`, `major_crossings_count >= 2`, góc trong dải Tritan.
7. **Chuỗi ngẫu nhiên / hỗn loạn (seed cố định để test deterministic):** trả về `axis_concentration_r < 0.55` (hoặc `s_index` thấp) và `classification = "nonspecific_or_mixed"`.
8. **Hàm thuần `evaluateReliability()` & `visualAngleToPx()`:** kiểm đủ 3 nhánh `high` / `medium` / `low` (bao gồm ca `zoom_changed_during_test = true` luôn ép xuống `low`), và công thức kích thước vật lý.

### 7.2. UI Smoke Test & Audit
- **Vị trí thêm test:** Thêm khối `// D-15 Color Vision (v2.2)` vào cuối [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js) (trước dòng chụp `ui-smoke.png` và kiểm `realErrors`), tuân thủ cổng bắt buộc trong `AGENTS.md`:
  1. Mở `[data-test="color-vision-d15"]` $\rightarrow$ xác nhận áp khoảng cách `NEAR` (`0.4 m`), tạm tắt `filter` của `DisplayManager` trên `#app`/`#main-area`.
  2. Đi qua bước tiền kiểm (thang xám + checklist + chọn mắt `OD`), xác nhận `Pilot P` cố định, 15 mảnh ở khay dưới **không hiển thị nhãn số**.
  3. Xếp đủ 15 mảnh bằng click-to-place (và kiểm tra kéo-thả trên 1 cặp mảnh), xác nhận nút `Hoàn tất` chỉ bật khi đủ 15/15 ô; xác nhận bấm/kéo trong `.d15-root` **không kích hoạt `app:next`/`app:prev`**.
  4. Hoàn tất `OD` $\rightarrow$ kiểm biểu đồ SVG 3 lớp, bật/tắt 3 trục tham chiếu, xuất SVG/PNG không lỗi console, có banner miễn trừ y khoa.
  5. Làm tiếp `OS` $\rightarrow$ xác nhận màn hình **so sánh OD vs OS song song** hiển thị đủ 2 biểu đồ SVG; lưu vào phiên khám $\rightarrow$ xác nhận có trong `window.__currentExam.results`, payload Firestore mock có `test_id: 'color-vision-d15'` (KHÔNG dính `'Combo Đánh Giá Nhược Thị'`), và Dashboard không rơi nhánh generic.
  6. Kiểm **regression `UniversalInput`**: rời D-15 sang `far-vision-snellen` $\rightarrow$ xác nhận `DisplayManager` filter được khôi phục, `UniversalInput` được resume, click trái/phải lên `.va-optotype-glyph` vẫn `NEXT`/`PREV` bình thường.
  7. Kiểm viewport **390×844** (chụp artifact `tests/artifacts/d15-390.png`): không tràn ngang (`overflowX <= 2`), không bị nút `#menu-toggle-btn` che nút thao tác chính, chạm đặt mảnh được.
- **Chạy `npm run audit:ui`:** Tự động quét toàn bộ 26 bài chẩn đoán + 13 game + responsive + asset (không lỗi nghiêm trọng, giữ nguyên chặn Firebase).

### 7.3. Ánh xạ tiêu chí nghiệm thu [D15-SPEC.md §5.2](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L232-L239)
1. **Độc lập hai mắt + so sánh song song:** Đạt ở v2.2 (kiểm bằng smoke test mục 7.2 #5 + artifact chụp 2 biểu đồ cạnh nhau).
2. **Unit Tests thuật toán D-15 (chuẩn / protan / deutan / tritan / ngẫu nhiên):** Đạt ở v2.2 qua `tests/test-d15-scoring.js` (bổ sung thêm case reversal + zích-zắc song song).
3. **Tương thích thiết bị (Desktop + Tablet/Mobile, chuột + cảm ứng):** Đạt ở v2.2 bằng Pointer Events + Click-to-place + smoke test 1600×900 và 390×844 (cần bác sĩ test tay thêm trên iPad/Safari thật vì CI chạy Chromium Linux).
4. **An toàn hiển thị (miễn trừ y khoa trên màn kết quả & bản in):** Đạt ở v2.2 (kiểm tự động trong smoke test cả DOM kết quả lẫn `generateReportHTML(true)`).

---

## 8. CÂU HỎI MỞ / KHÓ THỰC HIỆN

| # | Vấn đề | Phân tích ngắn | Verdict |
|---|---|---|---|
| 1 | **Nguồn số liệu 16 mảnh màu D-15** | Spec không có số liệu. Đề xuất trích trực tiếp **Vingrys & King-Smith (1988) Bảng 1** (CIE Illuminant C) + chuyển đổi Bradford C$\rightarrow$D65 sang sRGB, trình bảng xác minh $\Delta E_{2000}$ để bác sĩ duyệt trước khi code. | **Cần bác sĩ quyết** (duyệt nguồn & bảng xác minh Cổng 0) |
| 2 | **Thuật toán & Dải góc trục Protan/Deutan/Tritan** | Spec thiếu dải góc, công thức `crossing_count` hình học sai với dichromat zích-zắc, không xử lý chuỗi đảo ngược `15..1`, và đếm $\Delta=2$ là major jump. Đề xuất dùng chuẩn **Vingrys & King-Smith (1988)** (`C-index`, `S-index`, `Angle` $\in [-90^\circ, +90^\circ]$) + `major_crossings` ($\Delta_{\text{cyc}} \ge 3$). | **Cần bác sĩ quyết** (chốt ngưỡng & dải góc) |
| 3 | **Ảnh/tài nguyên bảng sàng lọc (Phân hệ B — Ishihara & Tritan)** | Hiện [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) chỉ có 8 ảnh Đỏ–Lục hỗn hợp `.svg`/`.png`/`.jpg` (nén JPEG làm sai màu giả đồng màu, chưa rõ bản quyền, **thiếu hoàn toàn bảng Xanh–Vàng Tritan và hình học cho trẻ em**). | **Cần bác sĩ quyết** (hoãn Phân hệ B sang v2.3 + cung cấp/duyệt nguồn bộ bảng chuẩn sạch bản quyền) |
| 4 | **Độ tin cậy màu trên màn hình chưa hiệu chuẩn** | Trình duyệt không đo được quang phổ/ICC/gamma thực của màn hình, không tự phát hiện được Night Shift / True Tone / bộ lọc ánh sáng xanh ở mức HĐH. Chỉ giảm thiểu được bằng: tắt CSS filter nội app (`DisplayManager`), thang 8 bậc xám, checklist tự xác nhận, gắn `reliability_level`, và miễn trừ y khoa. | **Khó kỹ thuật** (giới hạn vật lý web — chấp nhận kèm guardrails) |
| 5 | **Phát hiện zoom trình duyệt giữa chừng** | `visualViewport.scale` bắt tốt pinch-zoom trên tablet/mobile; `devicePixelRatio` bắt tốt browser zoom trên desktop (nhưng cũng đổi nếu kéo cửa sổ sang màn hình khác — có thể phân biệt phần nào bằng `screen.width/height`). Tuy nhiên, trên một số trình duyệt desktop không thể phân biệt tuyệt đối OS DPI scaling vs zoom 100% lúc *bắt đầu* bài. | **Khó kỹ thuật** (bắt tương đối sự *thay đổi* zoom trong lúc thi là khả thi và đủ cho cờ `zoom_changed_during_test`) |
| 6 | **Phạm vi Remote điện thoại cho D-15** | D-15 là tương tác kéo-thả trực tiếp ở cự ly gần, không phù hợp điều khiển qua remote điện thoại; làm thêm sẽ phải mở rộng [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules) và giao diện `remote.html`. | **Rõ** (đề xuất **hoãn/không đưa vào v2.2**, giữ nguyên Remote cho ETDRS/VA/M1) |
| 7 | **Màu nền trung tính `#808080` vs $L^*=50$ (`#777777`)** | Spec ghi hai giá trị không tương đương nhau (`#808080` có $L^* \approx 53.6$, `#777777` mới đúng $L^*=50$). | **Cần bác sĩ quyết** (khuyến nghị `#777777`) |
| 8 | **Giới hạn khoảng cách Nhìn Gần (`30–100 cm` vs `0.2–0.8 m`)** | [calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js#L40-L41) đang kẹp `NEAR_MAX_M = 0.8 m` (80 cm), trong khi spec ghi tùy chỉnh `30–100 cm`. D-15 chuẩn lâm sàng đo ở 40–50 cm nên `30–80 cm` đã dư dùng, không cần phá giới hạn an toàn toàn app. | **Rõ** (giữ `30–80 cm` khớp `NEAR_MIN_M/MAX_M`, mặc định `40 cm` hoặc `50 cm`) |

---

## BẢNG TÓM TẮT QUYẾT ĐỊNH CẦN BÁC SĨ CHỐT TRƯỚC KHI GIAO CODE

| # | Hạng mục cần chốt | Đề xuất của Kiến trúc sư (Neon) |
|---|---|---|
| 1 | **Phạm vi v2.2** | Làm **Pre-test + Farnsworth D-15 + So sánh OD/OS + Xuất PNG/SVG + Lưu EMR**; hoãn **Sàng lọc bảng mới** sang v2.3 và **hoãn Remote D-15**. |
| 2 | **Nguồn màu 16 mảnh (Cổng 0)** | Trích từ **Vingrys & King-Smith (1988) Bảng 1** (CIE Illum C $\rightarrow$ Bradford D65 $\rightarrow$ sRGB bảo toàn hue), gửi bảng xác minh $\Delta E_{2000}$ để bác sĩ duyệt trước khi code. |
| 3 | **Chuẩn chấm điểm & sửa lỗi Spec** | Áp **Vingrys & King-Smith (1988)** (`C-index`, `S-index`, `Angle` $\in [-90^\circ,+90^\circ]$) + đếm **major crossings** ($\Delta_{\text{cyc}} \ge 3$) + miễn lỗi cho **chuỗi đảo chiều `15..1`** (thay vì dùng giao cắt hình học). |
| 4 | **Dải góc trục Protan / Deutan / Tritan** | Duyệt dải góc y văn trên $(u', v')$: Protan $+1^\circ\text{..}+18^\circ$, Deutan $-20^\circ\text{..}-1^\circ$, Tritan $|\alpha|\ge 70^\circ$, ngưỡng bất thường `major_crossings >= 2` hoặc `C-index >= 1.60`. |
| 5 | **Màu nền & khoảng cách mặc định** | Dùng nền trung tính đúng $L^*=50$ (**`#777777`**) thay `#808080`; khoảng cách mặc định **`40 cm`** (hoặc `50 cm`), giới hạn `30–80 cm` khớp `DisplayCalibrator`. |
| 6 | **Nguồn bộ bảng sàng lọc (cho v2.3)** | Bác sĩ xác nhận nguồn bộ bảng Đỏ–Lục + Xanh–Vàng + hình học trẻ em sạch bản quyền (không dùng ảnh JPEG nén từ internet); v2.2 chỉ giữ `retina-ishihara` cũ + nút dẫn sang D-15. |
