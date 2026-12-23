Dưới đây là báo cáo nghiên cứu kiến trúc, phương án nén ảnh, **SPECS** và **DOCS** cho việc mở rộng và chuẩn hóa bài test Ishihara trên `vision-therapy-webapp` (`app.matcauvong.com`).

> **Ghi chú minh bạch về phạm vi kiểm kê:** Phiên này tuân thủ nghiêm quy tắc chỉ đọc file (không chạy shell command `ls`/`stat`/`identify`). Các thông số byte/kích thước được đọc trực tiếp từ header file SVG, kết quả đo đã ghi nhận trong [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L574-L596), và kiểm tra trực quan từng ảnh raster qua công cụ đọc file. Trước khi bước vào pha thực thi, cần chạy 1 lệnh `ls -lh` + `file` trên thư mục `generated/ishihara_color_test/` để xác nhận không có file mồ côi ngoài danh sách khai báo và chốt số byte chính xác của 5 ảnh raster.

---

# 1. KIỂM KÊ HIỆN TRẠNG

## 1.1. Danh mục ảnh trong `generated/ishihara_color_test/`

Trong [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js#L14-L23), mảng `ISHIHARA_FILES` khai báo đúng **8 bảng** (sắp theo bảng chữ cái):

| # | Tên file | Số thực tế | Số bảng gốc (bộ 38 bảng) | Loại bảng | Bình thường / Đỏ-Lục | Định dạng & Kích thước | Dung lượng & Nhận xét kỹ thuật (Forensic) |
| :-: | :--- | :-: | :-: | :--- | :--- | :--- | :--- |
| 1 | [Ishihara_12.svg](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/Ishihara_12.svg) | **12** | Bảng 1 | Demo | 12 / 12 | SVG `1440×1440` (**thiếu `viewBox`**) | 5.916 dòng Inkscape 0.48.1 (`sodipodi:docname="Ishihara_1.svg"`), dùng `<path sodipodi:type="arc">` + `matrix()`, ước ~300–340 KB |
| 2 | [Ishihara_2.svg](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/Ishihara_2.svg) | **2** | *Không khớp chuẩn* (giống bảng 10 bản 38 nhưng vẽ lại) | Vanishing (bản vẽ lại) | 2 / Không thấy | SVG `296.642×296.643` (**thiếu `viewBox`**) | **96.179 bytes (~93,9 KB)** — 1 dòng `\r`, `<desc>Example of an Ishihara colour test (numeral 2)</desc>` (ảnh minh họa Wikimedia Commons, sắc độ không chuẩn hóa từ mực in) |
| 3 | [Ishihara_6.png](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/Ishihara_6.png) | **6** | Bảng 11 (bộ 24: bảng 8) | Vanishing | 6 / Không thấy | PNG raster (cần đo px) | Scan có hạt giấy, nền trắng, không số lề; nguồn web không rõ giấy phép |
| 4 | [Ishihara_74.svg](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/Ishihara_74.svg) | **74** | Bảng 9 (bộ 24: bảng 7) | Transformation | 74 / 21 | SVG `360×360` (`viewBox="0 0 360 360"`) | 731 dòng `<circle>` sạch, `< 46 KB` (ước ~31–33 KB) |
| 5 | [ishihara_42.png](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/ishihara_42.png) | **42** | Bảng 23 (bộ 24: bảng 17) | Diagnostic (Protan/Deutan) | 42 / Protan: **2**, Deutan: **4** | PNG raster (cần đo px) | Scan có hạt giấy, nền trắng, không số lề; nguồn web không rõ giấy phép |
| 6 | [ishihara_45.jpg](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/ishihara_45.jpg) | **45** | Bảng 13 (bộ 24: bảng 9) | Vanishing | 45 / Không thấy | JPEG raster (cần đo px) | **~4,0–4,5 MB** (theo [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L578)); **scan nguyên trang sách cũ, còn in số `13` ở cả 4 lề + ố giấy vàng (foxing)** |
| 7 | [ishihara_97.jpg](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/ishihara_97.jpg) | **97** | Bảng 12 (chỉ có ở bộ 38) | Vanishing | 97 / Không thấy | JPEG raster (cần đo px) | **~4,0–4,5 MB** (cùng cặp JPEG nặng ở [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L578)); **còn in số `12` ở 4 lề + ố giấy** |
| 8 | [shihara_3.jpg](file:///home/thebom/vision-therapy-webapp/generated/ishihara_color_test/shihara_3.jpg) | **3** | Bảng 7 (bộ 24: bảng 5) | Transformation | 3 / 5 | JPEG raster (cần đo px) | **Typo tên file** (thiếu chữ `i`); **còn in số `7` ở 4 lề + ố giấy** |

- **Tổng dung lượng ước tính hiện tại:** Chỉ riêng cặp `ishihara_45.jpg` + `ishihara_97.jpg` đã chiếm **~8,5 MB** (`4,0 MB + 4,5 MB` theo [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L578)); cộng 3 file raster còn lại và 3 SVG (~0,45 MB) → tổng thư mục hiện tại ước **~9,5–12 MB** (cần chốt số chính xác bằng `ls -lh`).

## 1.2. Cơ chế hiển thị, điều khiển, hiệu chuẩn, cache và EMR hiện tại

- **Đăng ký & Menu:** Đăng ký tại [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L729) với `id: 'retina-ishihara'`; mục menu nằm trong nhóm `neuro` tại [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L184-L191).
- **Hiển thị:** [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js#L37-L148) có 2 chế độ: **Grid** (mặc định, 4 cột / 2 cột ở `≤800px`, CSS tại [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L1287-L1450)) và **Slider** (1 đĩa + nút `← Trước` / `Sau →`). Đã có `loading="eager"`, giữ `stepIndex` khi chuyển Grid ↔ Slider, và fallback text `⚠️ Không tải được hình`.
- **Lỗi kỹ thuật & kiến trúc đang tồn tại:**
  1. **Mất offline hoàn toàn:** [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js#L12-L106) **KHÔNG hề cache bất kỳ ảnh nào** trong `generated/ishihara_color_test/`, và `fetch` handler ([sw.js](file:///home/thebom/vision-therapy-webapp/sw.js#L143-L162)) không runtime-cache response. Khi Kiosk mất mạng, mở Ishihara sẽ hiện 8 ô báo lỗi.
  2. **Dead code còn sót trong SW:** [retina_subs.js](file:///home/thebom/vision-therapy-webapp/modules/retina_subs.js#L267-L363) chứa bản copy cũ của `ishiharaTest` (vẫn dùng `loading="lazy"` và reset về 0 khi toggle) nhưng không được `main.js` import, vẫn đang bị pre-cache ở [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js#L79).
  3. **UX lỗi ở chế độ Grid:** Khi đang ở Grid, nhấn `ArrowRight`/`ArrowLeft` hoặc chuột trái/phải qua [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L350-L458) vẫn tăng/giảm `stepIndex` và gọi lại `render()` dựng lại toàn bộ 8 thẻ `<img>` mà không có bất kỳ thay đổi trực quan nào.
  4. **Chấm điểm & EMR = 0:** Không có UI chấm điểm từng bảng, không có chọn mắt `OD/OS/OU`, không phát sự kiện `visionTestCompleted`, không có nhánh nhận định trong `getClinicalInterpretation()` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L856-L1072)) — bác sĩ chỉ có thể tự gõ tay qua phím tắt `F2`/`Ctrl+Space` với mục `'Ishihara Color Test'` trong `TEST_NAMES_LIST` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L50)).
  5. **Khoảng cách & Hiệu chuẩn:** `'retina-ishihara'` không có trong `TEST_DISTANCE_GROUPS` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L238-L263)) nên bị fallback thành nhóm `FAR` (4m) trong `applyDistanceGroup()` dù lâm sàng Ishihara khám ở cự ly gần ~75 cm; kích thước đĩa cố định bằng CSS (`max-width: 200px` ở Grid, `500px / 60vh` ở Slider), chưa dùng `pxPerMm`.
  6. **Thiếu `cleanup()` và `_renderToken`:** Chưa có hàm dọn dẹp khi rời bài test.
  7. **Thiếu test chuyên sâu:** [audit-all.js](file:///home/thebom/vision-therapy-webapp/tests/audit-all.js) chỉ kiểm tra `img=8` và `ArrowRight` tăng `step` ([audit-report.json](file:///home/thebom/vision-therapy-webapp/tests/artifacts/audit-report.json#L271-L288)); [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js) chưa có kiểm thử riêng cho Ishihara.

## 1.3. Đối chiếu với bộ Ishihara chuẩn (Chọn bộ 24 bảng làm chuẩn đối chiếu chính)

**Vì sao chọn bộ 24 bảng (Kanehara Standard 24-Plate Edition) làm chuẩn đối chiếu chính thay vì bộ 38 bảng?**
- Bộ **38 bảng** (bản đầy đủ dùng trong nghiên cứu / giám định nghề nghiệp) có nhiều bảng trùng lặp mục đích (8 Transformation, 8 Vanishing, 4 Hidden, 4 Diagnostic, 13 Tracing), kéo dài thời gian khám không cần thiết cho phòng khám đa khoa/nhi khoa và tăng gấp 1,6× dung lượng asset.
- Bộ **24 bảng** được công nhận rộng rãi nhất trong lâm sàng nhãn khoa (độ nhạy ~96–98% với rối loạn đỏ-lục bẩm sinh), đủ trọn vẹn **5 nhóm thiết kế** (bao gồm cả nhóm trẻ em/không biết chữ), đồng thời có thể rút gọn mượt sang **gói 14 bảng sàng lọc nhanh** (Concise Edition) cho ca khám thường quy.

| Nhóm bảng | Chuẩn 24 bảng (Kanehara) | Chuẩn 38 bảng | Hiện có trong app (8 bảng) | Thiếu hụt so với chuẩn 24 bảng |
| :--- | :--- | :--- | :--- | :--- |
| **1. Demo (Kiểm tra hiểu lệnh)** | 1 bảng: `12` (bảng 1) | 1 bảng (`12`) | **1**: `12` | Đủ (nhưng cần tối ưu SVG + thêm `viewBox`) |
| **2. Transformation (Chuyển dạng)** | 6 bảng: `8→3`, `29→70`, `5→2`, `3→5`, `15→17`, `74→21` (bảng 2–7) | 8 bảng (`8, 6, 29, 57, 5, 3, 15, 74`) | **2**: `3` (`shihara_3`), `74` | **Thiếu 4 bảng** (`8`, `29`, `5`, `15`) |
| **3. Vanishing (Biến mất)** | 6 bảng: `6`, `45`, `5`, `7`, `16`, `73` (bảng 8–13) | 8 bảng (`2, 6, 97, 45, 5, 7, 16, 73`) | **4**: `6`, `45`, `97`*(bộ 38)*, `2`*(vẽ lại)* | **Thiếu 4 bảng** (`5`, `7`, `16`, `73`); bảng `2` hiện tại không đáng tin cậy |
| **4. Hidden Digit (Số ẩn — chỉ Đỏ-Lục thấy)** | 2 bảng: `5`, `45` (bảng 14–15) | 4 bảng (`5, 2, 45, 73`) | **0** | **Thiếu hoàn toàn (2/2)** |
| **5. Diagnostic (Phân loại Protan vs Deutan)** | 2 bảng: `26`, `42` (bảng 16–17) | 4 bảng (`26, 42, 35, 96`) | **1**: `42` | **Thiếu tối thiểu 1–3 bảng** (`26`, nên thêm `35`, `96` để phân loại trục chắc chắn) |
| **6. Tracing / Hình nhi khoa (Trẻ em / Không biết chữ)** | 7 bảng đường ngoằn ngoèo (bảng 18–24) | 13 bảng đường ngoằn ngoèo (bảng 26–38) | **0** | **Thiếu hoàn toàn (7/7)** — lỗ hổng lớn với phòng khám nhãn khoa nhi! |

---

# 2. PHƯƠNG ÁN MỞ RỘNG & PHÂN TÍCH BẢN QUYỀN

## 2.1. Các bảng cần bổ sung theo lộ trình lâm sàng

Để không biến bài test thành quá tải mà vẫn đạt giá trị lâm sàng thực thụ, đề xuất kiến trúc **3 gói khám (Presets)** dùng chung kho bảng:

1. **Gói Sàng lọc nhanh (14 bảng — mặc định phòng khám, ~60 giây/mắt):**
   - `1` Demo (`12`).
   - `5` Transformation (`8`, `29`, `5`, `3`, `74`).
   - `4` Vanishing (`6`, `45`, `16`, `73`).
   - `1–2` Hidden digit (`5`, `45`).
   - `2` Diagnostic (`26`, `42`) — nếu có bất thường sàng lọc, tự động gợi ý chuyển sang bộ phân loại mở rộng (`35`, `96`).
2. **Gói Đầy đủ (24 bảng — chuẩn đối chiếu):**
   - Toàn bộ 17 bảng chữ số của bộ 24 bảng + thêm 2 bảng Diagnostic (`35`, `96`) nếu cần tăng độ đặc hiệu phân loại Protan/Deutan + 5–7 bảng Tracing/Hình.
3. **Gói Nhi khoa / Không biết chữ (8–10 bảng — cực kỳ phù hợp đối tượng của app):**
   - `1` bảng Demo hình dễ nhận diện.
   - `6–7` bảng **Hình cơ bản** (Tròn, Vuông, Tam giác, Ngôi sao / bộ hình tương đồng LEA — trẻ chỉ hoặc gọi tên, nhanh và khách quan hơn đường vẽ ngoằn ngoèo trên TV xa) + `2` bảng Tracing đường nối để trẻ dùng tay/chuột chỉ theo.
4. **Mở rộng tùy chọn ngoài Ishihara (tách cờ rõ ràng):**
   - **2–4 bảng sàng lọc trục Tritan (xanh lam–vàng)** (kiểu HRR/pseudoisochromatic trục S-cone). **Bắt buộc** gắn nhãn riêng là *"Sàng lọc bổ sung trục Xanh–Vàng (ngoài chuẩn Ishihara)"*, phục vụ theo dõi bệnh lý võng mạc/thần kinh thị giác mắc phải (glaucoma, đái tháo đường, độc tính ethambutol).

## 2.2. Nguồn ảnh & Đánh giá rủi ro BẢN QUYỀN (Góc nhìn Reviewer Neon)

### Rủi ro của bộ ảnh hiện tại
- **3 file JPEG (`ishihara_45.jpg`, `ishihara_97.jpg`, `shihara_3.jpg`):** Scan nguyên trang từ sách in cũ. Nếu bản sách gốc được xuất bản năm **1917–1936** (Shinobu Ishihara mất năm 1963 → theo Luật SHTT Việt Nam là 50 năm sau khi tác giả mất = hết bảo hộ năm 2013; tại Mỹ/EU ấn bản 1917 cũng đã thuộc Public Domain), thì tác phẩm gốc đã hết bản quyền. **Tuy nhiên**, ta **không có hồ sơ provenance** chứng minh 3 file này là scan từ ấn bản 1917 hay là scan từ ấn bản tái bản sau 1964 của **Kanehara Trading Inc.** (vốn có chỉnh sửa sắc độ và còn bảo hộ phái sinh). Hơn nữa, giấy scan đã **ố vàng** làm hỏng hoàn toàn tính chính xác sắc độ!
- **2 file PNG (`Ishihara_6.png`, `ishihara_42.png`):** Cắt từ nguồn web không rõ xuất xứ/license → **rủi ro pháp lý cao nhất**, cần loại bỏ hoặc thay thế.
- **3 file SVG (`Ishihara_12.svg`, `Ishihara_2.svg`, `Ishihara_74.svg`):** Từ Wikimedia Commons (CC BY-SA / Public Domain). Nếu dùng nguồn CC BY-SA phải ghi nhận tác giả (attribution) trong Docs/About.
- **Rủi ro nhãn hiệu (Trademark):** Bản thân chữ **"Ishihara"** gắn với bộ sách chính hãng của Kanehara; về mặt thuật ngữ y khoa phổ thông vẫn được dùng để chỉ phương pháp, nhưng giao diện/docs nên ghi rõ *"Sàng lọc Sắc giác Giả đồng màu (kiểu Ishihara)"* khi không dùng bộ sách chính hãng.

### Đánh giá 3 phương án nguồn ảnh

| Phương án | Nguồn | Rủi ro bản quyền | Độ tin cậy lâm sàng | Dung lượng & Bảo trì | Khuyến nghị Neon |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PA1: Ảnh scan Public Domain (ấn bản 1917/1936)** | Wikimedia Commons / Internet Archive có ghi rõ ấn bản + license PD | Thấp (cần lưu file `LICENSES.md` ghi URL + license từng tấm) | Trung bình — giấy cũ bị ố vàng, lệch phổ mực in, thiếu đồng nhất giữa các đĩa | Nặng (phải crop, cân bằng trắng, nén) | Chỉ dùng tạm ngắn hạn nếu bác sĩ muốn giữ cảm giác "giống sách thật" |
| **PA2: Tự sinh bảng giả đồng màu theo thuật toán (Algorithmic CIE Confusion-Line Generator)** | Code nội bộ (Vanilla JS + Canvas/SVG), dùng điểm đồng nhất CIE 1931 (Smith–Pokorny / Stockman–Sharpe) + Poisson-disk packing + luminance jitter | **0% rủi ro (100% sạch bản quyền)** | **Cần kiểm định:** đúng lý thuyết quang sinh lý, nhưng **chưa có thử nghiệm lâm sàng quy mô lớn** (dễ lộ manh mối độ sáng nếu tính sai gamma sRGB→Linear) | **Siêu nhẹ (~15 KB JS)**, chống học thuộc, sinh được cả hình trẻ em & trục Tritan | **Khuyến nghị chiến lược dài hạn**, có thể pre-render ra SVG chuẩn hóa + kiểm chứng bằng mô phỏng Brettel/Viénot 1997 |
| **PA3: Lai (Hybrid — Khuyến nghị thực dụng nhất)** | Giai đoạn 1: Chuẩn hóa bộ SVG/WebP sạch license (PD/CC0 có ghi nguồn) cho 14–24 bảng số; Giai đoạn 2: Engine thuật toán cho **bảng hình nhi khoa** + **bảng Tritan** + chế độ chống học thuộc | Rất thấp (minh bạch license + sạch hoàn toàn cho phần mở rộng) | Cân bằng tốt nhất giữa quen thuộc lâm sàng và mở rộng nhi khoa | Tổng bộ ảnh ≤ 0,8–1,5 MB | **Khuyến nghị triển khai** |

---

# 3. PHƯƠNG ÁN NÉN ẢNH & BẢO TOÀN TÍN HIỆU MÀU CHẨN ĐOÁN

## 3.1. Cảnh báo quan trọng: Nén lossy có thể làm sai chẩn đoán sắc giác!

Khác với ảnh minh họa thông thường, trong bài test giả đồng màu, **tọa độ màu và tính đồng độ sáng (isoluminance) của từng chấm tròn chính là ngưỡng chẩn đoán**. Nén lossy thông thường (JPEG mặc định, WebP lossy, AVIF 4:2:0) gây 3 cơ chế phá hỏng chẩn đoán:

1. **Chroma Subsampling `4:2:0` (nguy hiểm nhất):** Chuẩn mặc định của JPEG và **mọi chế độ WebP lossy** giảm độ phân giải kênh sắc độ ($C_b, C_r$) xuống còn $1/4$ (gộp khối $2\times 2$ pixel) trong khi giữ nguyên độ chói $Y$. Trên đĩa Ishihara đầy các chấm tròn nhỏ sát nền trắng, `4:2:0` gây **loang màu (color bleeding)** ở viền chấm và làm nhạt/dịch sắc độ các chấm nhỏ → phá vỡ đường đồng nhất màu, có thể tạo **manh mối viền độ sáng** giúp người mù màu đoán đúng (âm tính giả).
2. **Ringing & Block quantization (DCT/Wavelet):** Tạo quầng sáng/tối giả quanh ranh giới chấm tròn sắc nét.
3. **Mất ICC Profile:** Nhiều công cụ nén mặc định strip metadata gồm cả ICC profile → trình duyệt trên màn hình wide-gamut (MacBook P3, iPad, TV OLED) hiển thị màu bị tăng bão hòa quá mức (oversaturation), làm sai lệch đường confusion line.

## 3.2. Phương án nén cụ thể theo từng định dạng

### A. Với 3 file SVG hiện có (`Ishihara_12.svg`, `Ishihara_2.svg`, `Ishihara_74.svg`)
- **KHÔNG rasterize sang WebP/JPG.** Giữ định dạng SVG (vô hạn độ nét, **0% sai lệch màu**).
- Chạy tối ưu **SVGO** + script chuẩn hóa:
  - Xóa toàn bộ namespace/metadata Inkscape/Sodipodi (`sodipodi:*`, `inkscape:*`, `<metadata>`).
  - Quy đổi `<path sodipodi:type="arc" transform="matrix(...)">` trong `Ishihara_12.svg` về `<circle cx="..." cy="..." r="..."/>`, nhóm theo `fill` giống cấu trúc gọn của `Ishihara_74.svg`.
  - **Bắt buộc thêm thuộc tính `viewBox`** chuẩn cho `Ishihara_12.svg` (`viewBox="0 0 1440 1440"`) và `Ishihara_2.svg` (`viewBox="0 0 297 297"`).
  - Làm tròn tọa độ 2 chữ số thập phân (sai số vị trí `<0,01 px`, màu hex giữ nguyên 100%).

### B. Với 5 file Raster hiện có (và bất kỳ ảnh scan bổ sung nào)
1. **Tiền xử lý bắt buộc trước khi nén:**
   - **Crop sát đĩa tròn** (padding trắng đều ~4%), **cắt bỏ hoàn toàn 4 con số in ở lề (`7`, `12`, `13`)** và mép giấy ố.
   - **Resize chuẩn `800×800 px`** (Lanczos3/Catmull-Rom): trong [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L1410-L1421), `.ishihara-slider-figure` tối đa `500px` (`max-height: 60vh`), nên `800×800` đủ sắc nét tới màn Retina/4K mà giảm >90% số pixel so với bản scan gốc.
   - **Chuyển đổi & gắn chuẩn sRGB** (`sRGB IEC61966-2.1`) trước khi xuất.
2. **Lựa chọn định dạng nén (so sánh thẳng thắn):**
   - **WebP Lossless (`cwebp -lossless -z 9 -metadata icc`) — KHUYẾN NGHỊ SỐ 1 cho ảnh raster:**
     - Bảo toàn **100% pixel RGB (ΔE₂₀₀₀ = 0,00)**, không chroma subsampling, không ringing.
     - Hỗ trợ 100% trên Chrome, Edge, Firefox, Safari ≥14, Android WebView ≥5 (toàn bộ thiết bị Kiosk/mobile mục tiêu).
     - Nhược điểm: ảnh scan có hạt giấy nén lossless vẫn còn ~150–320 KB/ảnh ở `800×800` (nhưng vẫn giảm ~93% so với 4,5 MB gốc!).
   - **JPEG `4:4:4` không subsampling (`cjpeg -quality 92 -sample 1x1`) hoặc WebP Near-Lossless (`-near_lossless 80 -lossless`):**
     - Chỉ dùng nếu tổng dung lượng bộ 24 bảng vượt ngân sách cache SW (`> 4 MB`).
     - **Điều kiện cổng bắt buộc:** Chạy script kiểm định đo **$\Delta E_{2000}$** trên trung tâm 50 chấm đại diện (chữ + nền) trước và sau nén: **mean $\Delta E_{2000} < 1,0$, max $\Delta E_{2000} < 2,0$** (ngưỡng JND — Just Noticeable Difference). Nếu vượt ngưỡng → từ chối bản nén.
   - **AVIF:** **KHÔNG khuyến nghị** — giải mã chậm trên CPU yếu của Android TV Box/Kiosk cũ, ít lợi thế ở chế độ lossless/4:4:4.
   - **Giữ PNG gốc làm fallback không?**
     - **KHÔNG** phục vụ 2 bản PNG+WebP song song trên production/SW (gây phình cache gấp đôi không cần thiết vì WebP lossless đã phổ cập >97% trình duyệt từ 2020).
     - Lưu ảnh gốc chưa nén ở thư mục nguồn ngoài deploy (hoặc git-ignored/archive riêng), tuyệt đối không deploy lên Firebase Hosting.

### C. Tùy chọn chuyển raster sang Vector SVG (Tối ưu triệt để nhất)
- Vì mọi đĩa Ishihara bản chất chỉ là **~400–700 hình tròn đơn sắc**, nếu chuyển đổi (hoặc dùng nguồn vector sạch / thuật toán sinh SVG) thì mỗi đĩa chỉ còn **~18–30 KB**, **ΔE = 0**, không phụ thuộc độ phân giải màn hình 4K, tải tức thì!

## 3.3. Ước tính dung lượng trước / sau & Tác động `sw.js`

| Kịch bản | Trước nén (8 bảng hiện tại) | Sau nén — 8 bảng | Mở rộng — 24 bảng | Ghi chú chất lượng màu |
| :--- | :---: | :---: | :---: | :--- |
| **Hiện trạng** | ~9,5–12 MB *(riêng 2 JPG = 8,5 MB)* | — | ~28–36 MB *(không khả thi PWA)* | Có giấy ố + số lề |
| **PA A: SVGO + WebP Lossless (`800×800`)** | ~9,5–12 MB | **~1,0–1,6 MB** *(giảm ~85–90%)* | **~3,5–5,0 MB** *(nếu 24 ảnh scan)* | **ΔE₂₀₀₀ = 0** (an toàn tuyệt đối) |
| **PA B: SVGO + WebP Near-Lossless / JPG 4:4:4 q92** | ~9,5–12 MB | **~0,45–0,75 MB** *(giảm ~94%)* | **~1,5–2,2 MB** | Cần đo kiểm ΔE₂₀₀₀ < 2,0 |
| **PA C: 100% Vector SVG tối ưu / Sinh thuật toán** | ~9,5–12 MB | **~0,18–0,25 MB** *(giảm ~98%)* | **~0,5–0,7 MB** *(hoặc ~15 KB JS)* | **ΔE₂₀₀₀ = 0**, nét vô hạn |

**Tác động lên [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js) & thời gian tải dev/prod:**
1. Hiện tại `sw.js` (`vision-emr-cache-v12`) dùng `Network First` cho mọi GET và **không liệt kê ảnh Ishihara** → luôn tải lại qua mạng (tốn ~10 MB mỗi lần mở Ishihara trên dev/prod) và **hỏng hoàn toàn khi offline**.
2. **Thay đổi kiến trúc `sw.js` bắt buộc:**
   - Tách 2 cache độc lập: `APP_CACHE = 'vision-emr-cache-v13'` (App Shell) và `ISHIHARA_ASSET_CACHE = 'vision-emr-ishihara-v1'` (bộ ảnh đĩa màu). Khi release bản vá JS sau này chỉ bump `APP_CACHE`, **không bắt Kiosk tải lại bộ ảnh Ishihara**.
   - Áp chiến lược **Cache First, Fallback to Network** riêng cho prefix `/generated/ishihara_color_test/` (vì tên file/version bất biến): lần đầu tải < 1 giây (với tổng ~0,6–2 MB), các lần sau và khi **offline tải tức thì < 50 ms** → triệt để hết lỗi ô trắng trên Android Box.
   - Bỏ `/modules/retina_subs.js` khỏi `urlsToCache` (hoặc xóa dead code sau khi kiểm tra không còn tham chiếu).

---

# 4. SPECS — ĐẶC TẢ MODULE ISHIHARA MỞ RỘNG (`SPEC-ISHIHARA-v2`)

> Khớp kiến trúc hiện hữu của `vision-therapy-webapp`: Vanilla JS ES modules, không framework/TS, offline-first, Global Event Delegation, `UniversalInput`, `ExamSessionManager`, `DisplayCalibrator`, Playwright `test:ui` / `audit:ui`.

## 4.1. Kiến trúc file & Đăng ký module

1. **Module chính:** [modules/retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) — giữ nguyên `id: 'retina-ishihara'`, `label: 'Ishihara Test'` (không phá menu [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L184), không phá [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L729), không phá `audit-all.js`).
2. **Tệp dữ liệu catalog bảng:** tạo mới `modules/ishihara_plates.js` (pure ES module, export `ISHIHARA_PLATES`, `ISHIHARA_PRESETS`, `scoreIshiharaSession()`). Tách dữ liệu đáp án & luật chấm điểm thành hàm thuần (pure function) để dễ kiểm thử đơn vị và kiểm chứng trong `run-ui-smoke.js`.
3. **Thư mục asset:** `generated/ishihara_color_test/` — đặt tên file chuẩn hóa lowercase, không typo (`plate_01_12.svg`, `plate_07_3.webp`, ...); bỏ typo `shihara_3.jpg`.
4. **Dọn dẹp:** Kiểm tra toàn repo và gỡ bản copy chết `ishiharaTest` trong [modules/retina_subs.js](file:///home/thebom/vision-therapy-webapp/modules/retina_subs.js) + [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js#L79).

## 4.2. Schema dữ liệu từng bảng (`modules/ishihara_plates.js`)

Mỗi bảng trong `ISHIHARA_PLATES` có cấu trúc:
```js
{
  id: 'p01',                 // mã ổn định dùng cho EMR
  plateNo: 1,                // số thứ tự theo bộ chuẩn 24 bảng
  file: 'plate_01_12.svg',   // đường dẫn trong generated/ishihara_color_test/
  type: 'demo',              // 'demo' | 'transformation' | 'vanishing' | 'hidden' | 'diagnostic' | 'pediatric' | 'tritan'
  normal: '12',              // đáp án mắt bình thường (hoặc 'none' với hidden)
  rgDeficient: '12',         // đáp án điển hình rối loạn đỏ-lục (null nếu không áp dụng)
  protan: null,              // đáp án riêng Protan (chỉ bảng diagnostic, vd '2' cho bảng 42)
  deutan: null,              // đáp án riêng Deutan (chỉ bảng diagnostic, vd '4' cho bảng 42)
  options: [                 // danh sách nút chấm nhanh cho bác sĩ
    { code: 'normal', label: '12 (Đúng)' },
    { code: 'other',  label: 'Sai / Khác' },
    { code: 'none',   label: 'Không thấy' }
  ],
  presets: ['quick14', 'full24', 'legacy8']
}
```

## 4.3. Giao diện, Chế độ hiển thị & Chống lộ đáp án

1. **Chế độ mặc định khi khám:**
   - **Slider + Chấm điểm (mặc định mới khi chọn từ menu, hoặc giữ toggle Grid ↔ Slider ở thanh công cụ trên cùng):**
     - **Thanh trên cùng (Toolbar — trong luồng flex, không `position:fixed` đè vật tiêu):** chọn Gói bảng (`Sàng lọc 14` | `Đầy đủ 24` | `Nhi khoa`), chọn Mắt (`OD` | `OS` | `OU`), nút chuyển `Lưới / Từng bảng`, nút `👁 Ẩn/Hiện gợi ý đáp án` (**mặc định ẨN** trên màn hình chính để bệnh nhân không nhìn thấy đáp án!), nút `📖 Tài liệu`.
     - **Vùng hiển thị đĩa màu (`flex: 1`, nền trắng trung tính `#FFFFFF`):** căn giữa tuyệt đối, không bị HUD/toolbar/menu toggle che. Nếu `getValidPxPerMm() > 0`, đặt kích thước ưu tiên ~100 mm (`100 * pxPerMm`, clamp tối đa `min(62vh, 88vw, 560px)` và tối thiểu `240px`) để đảm bảo góc nhìn gần chuẩn ~7,6° ở 75 cm; nếu chưa hiệu chuẩn thì fallback `min(60vh, 88vw, 480px)`.
     - **Cảnh báo hiển thị màu (nhỏ, có thể thu gọn, không đè đĩa):** *"Đo ở ~75 cm · Tắt Night Shift / Lọc ánh sáng xanh · Mỗi bảng ≤ 3 giây."*
     - **Panel chấm điểm dưới cùng (`#ishihara-score-panel`, khớp phong cách `#etdrs-score-panel`):**
       - Khi `Ẩn gợi ý` = BẬT (mặc định): chỉ hiện 3–4 nút trung tính `[1] Đúng`, `[2] Nhầm Đỏ-Lục`, `[3] Không thấy`, (và với bảng `diagnostic`: `[1] Đủ 2 số`, `[2] Chỉ số phải (Protan)`, `[3] Chỉ số trái (Deutan)`, `[4] Không thấy`). Bác sĩ nhìn đáp án trong đầu hoặc bật `Hiện gợi ý` khi xoay màn hình / dùng Remote.
       - Khi `Hiện gợi ý` = BẬT: hiển thị rõ nhãn số cụ thể trên từng nút (vd `42 (Đúng)`, `2 (Protan)`, `4 (Deutan)`).
       - Thanh tiến độ chấm (`Đã chấm: 7/14 · Đúng sàng lọc: 6/6`), bộ đếm thời gian xem bảng hiện tại (đổi màu hổ phách nếu `> 3 giây`, không tự nhảy), và nút **`💾 Lưu kết quả`**.
   - **Chế độ Grid (Xem tổng quan):**
     - Click trực tiếp vào 1 đĩa bất kỳ trong Grid → mở ngay đĩa đó ở chế độ Slider đúng `stepIndex`.
     - Ở chế độ Grid, hiển thị viền trạng thái nhỏ (`xanh`=đúng, `đỏ`=sai, `xám`=chưa chấm) — KHÔNG in đáp án số ra caption (chỉ ghi `Bảng 1`, `Bảng 2`...).

## 4.4. Điều khiển (`UniversalInput`, Phím tắt & Remote)

1. **Giữ tương thích chuẩn `UniversalInput`:**
   - KHÔNG gọi `universalInput.suspend()` toàn cục (tránh regression kẹt phím như `PLAN.md` HOTFIX-02).
   - Ở chế độ Slider: `ArrowRight`/`ArrowDown`/chuột trái → bảng kế (`app:next`); `ArrowLeft`/`ArrowUp`/chuột phải → bảng trước (`app:prev`); `Space`/chuột giữa → `randomize()` (đảo thứ tự các bảng trong nhóm, **luôn giữ Demo Plate 1 ở vị trí 0** để kiểm tra hiểu lệnh trước).
   - **Cập nhật [js/controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L437):** thêm `#ishihara-score-panel` và `.ishihara-figure` (khi đang ở Grid) vào danh sách `control` trong `_onMouseDown` để click chấm điểm hoặc click chọn đĩa trong Grid **không** kích hoạt nhầm `app:next`.
2. **Phím tắt chấm nhanh (listener riêng, gỡ sạch trong `cleanup()`):**
   - Chỉ kích hoạt khi `window.__state.currentTest === 'retina-ishihara'`, không mở modal, không focus trong `INPUT`/`TEXTAREA`/`SELECT`.
   - `1` = Đúng, `2` = Nhầm Đỏ-Lục / Protan (trên bảng diagnostic), `3` = Không thấy / Deutan (trên bảng diagnostic), `4` = Không thấy (trên bảng diagnostic), `H` = Bật/tắt gợi ý đáp án, `S` = Lưu EMR.
   - Sau khi bấm phím chấm ở chế độ Slider, tùy chọn tự tiến sang bảng tiếp theo sau 250 ms (toggle `Tự chuyển bảng`, mặc định BẬT để bác sĩ khám 14 bảng trong < 45 giây bằng 1 tay).
3. **Lifecycle an toàn:**
   - Cài đặt `_renderToken` + `cleanup()` (gỡ listener `keydown`, clear timer đếm giây, xóa `error` listener).
   - Reset trạng thái chấm khi `currentPatientId` đổi (khớp pattern của [retina_pelli_robson.js](file:///home/thebom/vision-therapy-webapp/modules/retina_pelli_robson.js#L247-L251) và `red_desat.js`).

## 4.5. Thuật toán Chấm điểm & Phân loại Lâm sàng

- **Bảng Demo (`type === 'demo'`):** KHÔNG tính vào mẫu số điểm sàng lọc! Nếu bệnh nhân trả lời sai bảng Demo → gắn cờ cảnh báo `⚠️ Sai bảng mẫu (12) — kiểm tra lại hiểu lệnh, thị lực quá thấp (< 20/200) hoặc nghi ngờ giả vờ (malingering); kết quả sàng lọc không đáng tin cậy`.
- **Nhóm Sàng lọc (Transformation + Vanishing + Hidden):**
  - Gói 14 bảng (11 bảng sàng lọc không tính Demo & 2 Diagnostic):
    - Đúng `≥ 10/11` (≤ 1 lỗi): **Bình thường (trong giới hạn sàng lọc)**.
    - Đúng `8–9/11` (2–3 lỗi): **Giới hạn / Nghi ngờ nhẹ — khuyến nghị khám lại bằng bộ 24 bảng đầy đủ**.
    - Đúng `≤ 7/11` (≥ 4 lỗi): **Bất thường — nghi ngờ rối loạn sắc giác Đỏ–Lục**.
  - Gói 24 bảng (14 bảng số sàng lọc không tính Demo & Diagnostic; theo chuẩn Kanehara 24-plate cho bảng 2–15):
    - Đúng `≥ 13/14` (≤ 1 lỗi, hoặc `≥ 10/13` theo tiêu chuẩn lỏng): **Bình thường**.
    - Sai `2–3` bảng: **Giới hạn — cần đối chiếu bảng phân loại & khám lại**.
    - Sai `≥ 4` bảng (≤ 10/14): **Bất thường — nghi ngờ rối loạn sắc giác Đỏ–Lục**.
- **Nhóm Phân loại trục (Diagnostic: `26`, `42`, `35`, `96`):**
  - Chỉ kết luận gợi ý trục khi có **≥ 2 bảng** đồng thuận cùng hướng (ví dụ ≥ 2 bảng chỉ đọc chữ số phía Protan → *"Gợi ý hướng Protan (đỏ)"*; ≥ 2 bảng hướng Deutan → *"Gợi ý hướng Deutan (lục)"*); nếu chỉ có 1 bảng hoặc mâu thuẫn → *"Rối loạn Đỏ–Lục (chưa phân định rõ trục Protan/Deutan)"*.
- **Cảnh báo bất đối xứng 2 mắt (`OD ≠ OS`):**
  - Nếu trong cùng phiên khám đã lưu cả `OD` và `OS` và kết quả lệch nhau rõ (chênh lệch ≥ 3 bảng đúng hoặc 1 mắt bình thường / 1 mắt bất thường) → hiển thị cảnh báo đỏ: **`⚠️ Bất đối xứng sắc giác OD/OS — gợi ý rối loạn sắc giác mắc phải (bệnh lý dây thần kinh thị giác / hoàng điểm), khuyến nghị kiểm tra RAPD, Red Desaturation và OCT`**.

## 4.6. Tích hợp EMR, Báo cáo PDF & Dashboard

1. **Guard phiên khám (khớp [etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js) & [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L508-L560)):**
   - Chưa có `window.__currentExam` → hiện cảnh báo inline + nút `Bắt đầu khám` (mở `#start-exam-modal`), KHÔNG phát toast lưu thành công giả.
   - Đã lưu → nút chuyển `Đã lưu ✓` + `disabled = true` (chống double-save); tự mở khóa khi đổi mắt (`OD`/`OS`/`OU`), đổi gói bảng, hoặc sửa điểm chấm bất kỳ bảng nào.
2. **Payload `visionTestCompleted`:**
   ```js
   document.dispatchEvent(new CustomEvent('visionTestCompleted', {
     detail: {
       test_type: 'Ishihara Color Test',
       eye: this._selectedEye, // 'OD' | 'OS' | 'OU'
       clinical_metrics: {
         'Mắt đo': EYE_LABELS[this._selectedEye],
         'Bộ bảng': presetLabel,              // vd: 'Sàng lọc 14 bảng'
         'Bảng mẫu (Demo 12)': demoOk ? 'Đạt' : '⚠️ Không đạt',
         'Điểm sàng lọc': `${screenCorrect}/${screenTotal}`,
         'Phân loại trục (gợi ý)': axisLabel, // vd: 'Không ghi nhận rối loạn Đỏ-Lục' / 'Gợi ý hướng Deutan'
         'Các bảng sai': wrongSummary || 'Không có',
         'Nhận định': summaryText,
         'Lưu ý': 'Sàng lọc trên màn hình — không thay thế sách in chuẩn / Anomaloscope'
       }
     },
     bubbles: true
   }));
   ```
3. **Cập nhật [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1065-L1072):**
   - Thêm nhánh `if (/ishihara|sắc giác/.test(type))` trong `getClinicalInterpretation(result)`:
     - Nếu `Bảng mẫu` không đạt → `⚠️ Không đạt bảng mẫu (12) — cần kiểm tra lại hợp tác/thị lực`.
     - Nếu `Nhận định` chứa `Bất thường` hoặc `Bất đối xứng` → tiền tố `⚠️` + điểm + gợi ý trục.
     - Nếu `Giới hạn` → ghi theo dõi / khám lại bộ 24 bảng.
     - Nếu `Bình thường` → `✅ Sắc giác Đỏ–Lục trong giới hạn sàng lọc (X/Y) — tham chiếu, không loại trừ trục Tritan`.
4. **Cập nhật [js/dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js):**
   - Không đưa `'Ishihara Color Test'` vào `VISION_TYPE_TO_TEST_ID` của biểu đồ Combo Nhược thị (vì là test sắc giác, không phải thị lực Decimal), tránh sinh chuỗi rác trên Dashboard.

## 4.7. Hiệu chuẩn & Khoảng cách

- **KHÔNG** đưa `'retina-ishihara'` vào `TEST_DISTANCE_GROUPS` bắt buộc chặn thẻ tín dụng (tránh làm bác sĩ không sàng lọc nhanh sắc giác được khi chưa hiệu chuẩn kích thước); nhưng trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L294-L317) vẫn giữ nguyên khoảng cách hiện có và không hiển thị chip `"Đo tại: 4 m"` (vốn không có trong `DISTANCE_INDICATOR_IDS`).
- Dùng `getValidPxPerMm()` từ [js/calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js#L99) theo cơ chế best-effort để đặt kích thước đĩa ~100 mm nếu đã hiệu chuẩn.

## 4.8. Yêu cầu Kiểm thử (`tests/run-ui-smoke.js` & `tests/audit-all.js`)

Thêm khối test `ISHIHARA v2` vào [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js) kiểm tra tối thiểu 7 ca:
1. Mở `[data-test="retina-ishihara"]`: toàn bộ ảnh của gói mặc định tải thành công (`naturalWidth > 0`), 0 lỗi console, 0 fallback note.
2. Điều hướng Slider bằng `ArrowRight`/`ArrowLeft` và nút `← Trước`/`Sau →`; chuyển Grid ↔ Slider giữ đúng `stepIndex`; click 1 đĩa ở Grid mở đúng đĩa ở Slider.
3. Mặc định **ẩn đáp án số** trên nút chấm (`data-hints="hidden"`); bấm nút `Hiện gợi ý` thì mới lộ số.
4. Chấm thử 1 ca bình thường + 1 ca sai ≥ 4 bảng + 2 bảng Diagnostic hướng Protan → kiểm tra kết quả phân loại khớp thuật toán thuần `scoreIshiharaSession()`.
5. Guard phiên khám & EMR: chưa có `__currentExam` → hiện cảnh báo, không toast giả; đã có `__currentExam` → lưu riêng `OD` và `OS` (kiểm tra cảnh báo bất đối xứng khi OD bình thường & OS bất thường), khóa double-save `Đã lưu ✓`, `getClinicalInterpretation()` trả đúng nhận định (không trả `—`).
6. Giả lập mất 1 ảnh (`page.route` abort) → hiện note `⚠️ Không tải được hình`, không crash.
7. Viewport **390×844**: `overflowX <= 2`, không che `#menu-toggle-btn`, các nút chấm ≥ 44×44 px, lưu artifact `tests/artifacts/ishihara-390.png`.

## 4.9. Acceptance Criteria (Tiêu chí nghiệm thu)

- **AC-1 (Asset & Nén):** Tổng dung lượng thư mục `generated/ishihara_color_test/` ≤ **2,0 MB** (với gói 14–24 bảng); mọi ảnh raster không còn số lề/viền giấy ố; mọi SVG có `viewBox` hợp lệ; sai lệch màu sau nén $\Delta E_{2000}$ trung bình `< 1,0`, tối đa `< 2,0` (hoặc `= 0` nếu Lossless/SVG).
- **AC-2 (Offline PWA):** Sau lần tải đầu, bật chế độ Offline trong DevTools/Playwright và mở `retina-ishihara` → **100% đĩa màu hiển thị bình thường** từ `ISHIHARA_ASSET_CACHE`.
- **AC-3 (Lâm sàng):** Đủ 5 nhóm bảng (Demo, Transformation, Vanishing, Hidden, Diagnostic ≥ 2 bảng) trong gói sàng lọc 14 / đầy đủ 24; mặc định ẩn đáp án số trên màn hình bệnh nhân; bảng Demo không tính vào điểm sàng lọc.
- **AC-4 (EMR & PDF):** Lưu được `OD`/`OS`/`OU` vào `window.__currentExam.results`, có cảnh báo bất đối xứng OD/OS, in/xuất PDF hiển thị đủ cột **"Nhận định Lâm sàng Tham chiếu"** kèm disclaimer.
- **AC-5 (Điều khiển & Ổn định):** `UniversalInput` không bị treo sau khi rời Ishihara; click panel chấm điểm không nhảy bảng ngoài ý muốn; `cleanup()` gỡ sạch listener/timer.
- **AC-6 (Cổng chất lượng bắt buộc):** `npm run test:ui` PASS 100% (bao gồm 7 check mới của Ishihara + artifact `ishihara-390.png`), `npm run audit:ui` PASS 100% không lỗi console nghiêm trọng ở cả 1600×900 và 390×844.

---

# 5. DOCS — TÀI LIỆU Y VĂN & KỸ THUẬT NGẮN GỌN (Sẵn sàng đưa vào `docs/ishihara_clinical_guide.html`)

## 5.1. Nguyên lý bảng giả đồng màu (Pseudoisochromatic Plates)

Thị giác màu bình thường ở người (tam sắc — *trichromacy*) dựa vào 3 loại tế bào nón võng mạc có đỉnh hấp thụ khác nhau:
- **Nón L (Long — Đỏ):** đỉnh ~560 nm.
- **Nón M (Medium — Lục):** đỉnh ~530 nm.
- **Nón S (Short — Lam):** đỉnh ~420 nm.

Trên biểu đồ sắc độ **CIE 1931**, các màu kích thích cùng một tỷ lệ ở hai loại tế bào nón còn lại (khi loại thứ ba bị mất hoặc dịch đỉnh hấp thụ) nằm trên cùng một đường thẳng gọi là **đường đồng nhất màu (confusion line)**, hội tụ về điểm đồng nhất (*copunctal point*) riêng cho từng khiếm khuyết.

Bảng giả đồng màu kiểu Ishihara chọn màu chữ số và màu nền nằm trên các đường confusion line của trục Đỏ–Lục, đồng thời **ngẫu nhiên hóa kích thước chấm tròn và độ chói (luminance jitter)** nhằm triệt tiêu mọi manh mối phi sắc độ (độ sáng, đường viền hình học). Nhờ vậy:
- **Bảng mẫu (Demonstration):** độ tương phản cả màu lẫn độ sáng rõ rệt → mọi người (kể cả mù màu hoàn toàn, miễn thị lực đủ đọc số) đều thấy.
- **Bảng chuyển dạng (Transformation):** chứa hai nhóm màu chồng khớp; người bình thường đọc 1 số (vd `74`), người rối loạn đỏ-lục đọc số khác (`21`).
- **Bảng biến mất (Vanishing):** chỉ người bình thường đọc được; người rối loạn đỏ-lục chỉ thấy đám chấm lẫn lộn.
- **Bảng số ẩn (Hidden digit):** thiết kế ngược — đối với mắt bình thường tín hiệu màu nền/nhiễu áp đảo nên không thấy số, nhưng mắt rối loạn đỏ-lục lại nhìn rõ số ẩn.
- **Bảng phân loại (Diagnostic/Classification):** ghép 2 chữ số với 2 dải màu riêng trên nền xám (1 chữ nằm trên confusion line Protan, 1 chữ nằm trên confusion line Deutan) để gợi ý phân biệt trục (vd `42`: Protan thấy `2`, Deutan thấy `4`).
- **Bảng đường nối / Hình (Tracing / Pediatric):** thay chữ số bằng đường ngoằn ngoèo hoặc hình học cơ bản cho trẻ nhỏ và người không biết đọc số.

## 5.2. Các trục rối loạn sắc giác (Protan / Deutan / Tritan) & Giá trị lâm sàng

| Trục | Tế bào nón bị ảnh hưởng | Mức độ (Nhẹ / Nặng) | Đặc điểm dịch tễ & Lâm sàng | Ishihara có phát hiện không? |
| :--- | :--- | :--- | :--- | :---: |
| **Protan** (Đỏ) | Nón **L** | Protanomaly / Protanopia | Di truyền lặn NST X (~1% nam Protanopia, ~1% Protanomaly). Giảm cảm nhận độ sáng vùng đỏ sẫm. | **Có** (sàng lọc + phân loại) |
| **Deutan** (Lục) | Nón **M** | Deuteranomaly / Deuteranopia | Phổ biến nhất (~5% nam Deuteranomaly, ~1% Deuteranopia; nữ ~0,4%). | **Có** (sàng lọc + phân loại) |
| **Tritan** (Lam–Vàng) | Nón **S** | Tritanomaly / Tritanopia | Hiếm bẩm sinh (<0,01%, NST thường số 7). **Rất hay gặp trong bệnh lý mắc phải** (glaucoma, bệnh võng mạc đái tháo đường, thoái hóa hoàng điểm, đục thủy tinh thể nhân, độc tính thuốc). | **KHÔNG** *(cần HRR, D-15, hoặc test Tritan riêng)* |

**Phân biệt nhanh Bẩm sinh vs Mắc phải trên lâm sàng:**
- **Bẩm sinh:** Thường là trục Đỏ–Lục, **hai mắt đối xứng (OD = OS)**, ổn định suốt đời, thị lực và thị trường bình thường.
- **Mắc phải:** Thường **không đối xứng giữa hai mắt (OD ≠ OS)**, có thể tiến triển hoặc hồi phục theo bệnh gốc, thường gặp trục Xanh–Vàng (bệnh võng mạc theo *quy luật Köllner*) hoặc trục Đỏ–Lục (bệnh dây thần kinh thị giác, viêm thị thần kinh). **Do đó, khi nghi ngờ bệnh lý thần kinh thị giác / võng mạc, BẮT BUỘC đo từng mắt riêng (OD và OS).**

## 5.3. Quy trình thực hành chuẩn trên màn hình

1. **Điều kiện màn hình & phòng khám:** Tắt chế độ lọc ánh sáng xanh (*Night Shift / True Tone / Eye Comfort / Reading Mode*), đặt độ sáng màn hình mức trung tính (~70–80%), tránh ánh nắng hoặc đèn rọi trực tiếp gây chói màn hình.
2. **Khoảng cách:** Đặt bệnh nhân cách màn hình khoảng **75 cm** (cánh tay duỗi thẳng), đeo kính điều chỉnh tật khúc xạ nhìn gần/trung gian nếu có (KHÔNG đeo kính màu/kính lọc anaglyph/kính đổi màu!).
3. **Thứ tự & thời gian:**
   - Khám sàng lọc bẩm sinh: có thể khám **OU** (hai mắt); nếu nghi mắc phải hoặc bất thường → khám riêng **OD** rồi **OS**.
   - Bắt đầu bằng **Bảng mẫu (12)** để xác nhận bệnh nhân hiểu yêu cầu.
   - Yêu cầu trả lời trong **≤ 3 giây/bảng** (người rối loạn sắc giác nhẹ thường cố dò lâu >5 giây để đoán ra số).
4. **Ẩn đáp án:** Giữ chế độ **Ẩn gợi ý** trên màn hình bệnh nhân để tránh đọc lỏm.

## 5.4. Giới hạn của bản số hóa trên màn hình

1. **Khác biệt vật lý phát xạ vs phản xạ:** Sách Ishihara chuẩn được in bằng mực sắc tố đặc biệt, thiết kế cho ánh sáng phản xạ dưới nguồn sáng ban ngày chuẩn (**CIE Illuminant C / D65**, ~6500K, CRI ≥ 90). Màn hình LCD/LED/OLED là nguồn **tự phát xạ** với đỉnh phổ hẹp (R/G/B) và không gian màu khác biệt (sRGB / Display P3 / NTSC rẻ tiền).
2. **Sai lệch hiệu chuẩn thiết bị:** Sự thay đổi gamma, nhiệt độ màu, góc nhìn (đặc biệt tấm nền TN/VA giá rẻ trên TV phòng khám), hoặc bật bộ lọc ánh sáng xanh có thể làm **lộ độ chói nhân tạo** (gây **âm tính giả** — bỏ sót bệnh nhân nhẹ) hoặc **dịch sắc độ** (gây **dương tính giả** — người bình thường đọc nhầm).
3. **Giới hạn độ nhạy trục:** Ishihara thuần chỉ đánh giá trục **Đỏ–Lục** và không định lượng chính xác mức độ nhẹ/trung bình/nặng của anomalous trichromacy.

## 5.5. Tuyên bố miễn trừ lâm sàng (Clinical Disclaimer — Bắt buộc hiện trong Docs & Báo cáo EMR)

> **Cảnh báo:** Bài test Ishihara kỹ thuật số trên ứng dụng chỉ có giá trị **SÀNG LỌC HỖ TRỢ LÂM SÀNG**. Kết quả trên màn hình **KHÔNG thay thế** bộ sách in Ishihara chính hãng dưới điều kiện ánh sáng chuẩn, **KHÔNG thay thế** tiêu chuẩn vàng định lượng **Nagel Anomaloscope**, **Farnsworth-Munsell 100 Hue / D-15**, hoặc **HRR (Hardy–Rand–Rittler)**; và **KHÔNG** dùng làm căn cứ pháp lý duy nhất cho khám tuyển dụng/cấp chứng nhận nghề nghiệp đặc thù (hàng không, hàng hải, lái xe, lực lượng vũ trang). Mọi trường hợp nghi ngờ bất thường hoặc bất đối xứng OD/OS cần được bác sĩ nhãn khoa thăm khám chuyên sâu và xác nhận bằng phương pháp chuẩn hóa.

---

# 6. CÂU HỎI MỞ & ĐIỂM CÒN KHÓ

1. **Pháp lý & Nguồn bộ ảnh chuẩn:** Nếu mở rộng lên 14 hoặc 24 bảng, phòng khám muốn (a) sưu tầm và lưu vết rõ nguồn **Public Domain (ấn bản 1917/1936 đã hết bản quyền)** kèm xử lý cân bằng trắng/crop sạch, hay (b) đầu tư **engine tự sinh thuật toán theo đường confusion line CIE** (sạch bản quyền 100%, siêu nhẹ, nhưng cần gắn nhãn chưa chuẩn hóa lâm sàng và kiểm định thử trên vài ca đã biết bệnh)?
2. **Ngưỡng nén vs dung lượng PWA:** Với ảnh raster, **WebP Lossless** bảo toàn 100% màu (`ΔE = 0`) nhưng 24 ảnh scan `800×800` sẽ tốn ~3,5–5 MB trong cache SW. Nếu chuyển sang **WebP Near-Lossless / JPEG 4:4:4 q92** giảm còn ~1,5–2 MB nhưng có sai số nhỏ `ΔE < 1,5–2,0`; còn nếu **vector hóa SVG / sinh thuật toán** chỉ tốn ~0,6 MB mà `ΔE = 0`. Phòng khám ưu tiên phương án nào?
3. **Có cần giữ bộ 8 bảng cũ song song không?** Thực tế bộ 8 bảng cũ có 2 ảnh bị số lề + ố giấy, 1 ảnh vẽ lại thiếu chuẩn (`Ishihara_2.svg`), và 1 file typo tên (`shihara_3.jpg`). Giữ song song chỉ hữu ích nếu bác sĩ đã quen mặt 8 đĩa cũ để đối chiếu bệnh nhân tái khám — nếu không có nhu cầu đó, nên thay hẳn bằng bộ 14/24 bảng chuẩn hóa để tránh nhầm lẫn và dư thừa dung lượng cache.
4. **Phạm vi nhi khoa & trục Tritan:** Phòng khám có muốn gộp luôn **bộ hình cho trẻ em** (tròn/vuông/tam giác/ngôi sao) và **2–4 bảng sàng lọc Tritan (xanh–vàng)** vào đợt nâng cấp này không, hay tách thành Phase 2 sau khi ổn định bộ Ishihara Đỏ–Lục?
5. **Tích hợp Remote điện thoại để giấu đáp án:** Ở phòng khám có TV lớn cho bệnh nhân ngồi xa 75 cm–1 m, cách tối ưu nhất để bác sĩ thấy đáp án + bấm chấm điểm mà bệnh nhân không nhìn thấy là đưa bảng đáp án lên **Remote điện thoại** (`remote.html`, tương tự ETDRS/VA Unified). Có cần làm Remote cho Ishihara ở đợt này (cần thêm lệnh vào `firestore.rules`) hay chỉ làm ẩn/hiện đáp án + phím tắt tại máy chủ trước?

---

# BẢNG QUYẾT ĐỊNH CẦN BÁC SĨ CHỐT

| # | Hạng mục cần chốt | Các phương án lựa chọn | Khuyến nghị Neon |
| :-: | :--- | :--- | :--- |
| 1 | **Nguồn bộ bảng & Bản quyền** | (A) Ảnh Public Domain 1917/1936 làm sạch · (B) Thuật toán CIE tự sinh 100% · (C) Lai: PD/SVG cho bảng số + Thuật toán cho hình trẻ em | **(C) Lai** (giai đoạn 1 sạch license + nhẹ; giai đoạn 2 bổ sung hình nhi khoa & Tritan) |
| 2 | **Quy mô gói khám** | (A) Chỉ 14 bảng sàng lọc · (B) Đủ 24 bảng (gồm preset 14 + 24 + Nhi khoa) · (C) 38 bảng | **(B) 24 bảng với preset mặc định 14 bảng** (nhanh cho ca thường, đủ sâu khi cần) |
| 3 | **Chuẩn nén & Chất lượng màu** | (A) SVG tối ưu + WebP Lossless (`ΔE=0`, ~1,5–4 MB) · (B) SVG + JPG 4:4:4/WebP q92 (`ΔE<2`, ~0,7–2 MB) · (C) 100% Vector SVG (~0,6 MB) | **(A) hoặc (C)** — tuyệt đối không dùng nén lossy `4:2:0` làm sai màu chẩn đoán |
| 4 | **Bộ 8 bảng cũ (`legacy`)** | (A) Thay thế hoàn toàn bằng bộ chuẩn mới · (B) Giữ thêm tab "Bộ 8 bảng cũ" song song | **(A) Thay thế hoàn toàn** (loại bỏ ảnh ố giấy, số lề, file typo `shihara_3.jpg` và `Ishihara_2.svg` không chuẩn) |
| 5 | **Phạm vi đợt 1 (EMR / Tritan / Remote)** | (A) Chấm điểm OD/OS + EMR/PDF + Docs + Nén/SW trước; Remote & Tritan sang đợt 2 · (B) Làm toàn bộ trong 1 đợt | **(A) Tách 2 đợt** — chốt nhanh lõi lâm sàng + nén + offline SW + `test:ui` trước, tránh phình scope sang `firestore.rules` |
