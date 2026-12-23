# ĐÁNH GIÁ KHẢ THI SỐ HOÁ, ĐẶC TẢ KỸ THUẬT (SPECS) & TÀI LIỆU Y VĂN (DOCS) — TEST SẮC GIÁC HRR (HARDY–RAND–RITTLER)

> **Góc nhìn kiến trúc sư trưởng / reviewer (Neon):**
> Trước khi nói chuyện viết code, phải tách bạch rõ 2 khái niệm:
> 1. **Số hoá nguyên bản bộ HRR 4th Edition (scan/tái tạo 24 bảng gốc để chẩn đoán xác định):** **KHÔNG KHẢ THI** (chặn cứng bởi bản quyền thương mại Richmond Products và sai lệch vật lý màu trên màn hình sRGB phổ thông không hiệu chuẩn quang phổ).
> 2. **Xây dựng module sàng lọc sắc giác hình học kiểu HRR (HRR-Inspired Geometric Pseudoisochromatic Screening) sinh bằng thuật toán LMS/sRGB có khử manh mối độ sáng:** **KHẢ THI CÓ ĐIỀU KIỆN** — nhưng phải định vị trung thực là **sàng lọc định hướng trục & phân mức gợi ý**, tuân thủ cổng an toàn hiển thị nghiêm ngặt, và không tự ý mạo danh chuẩn HRR in gốc.
>
> Ngoài ra, lưu ý một điểm lệch kiến trúc trong [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L223-L230): tài liệu D-15 đó đề xuất cấu trúc `src/modules/color-vision/*.tsx` (React/TypeScript), **KHÔNG khớp** với ứng dụng thật `vision-therapy-webapp` vốn là **Vanilla JS ES Modules thuần, không bundler, không React/TS** ([AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md#L51), [package.json](file:///home/thebom/vision-therapy-webapp/package.json#L1-L14)). Toàn bộ SPECS ở Mục 3 dưới đây được viết bám sát 100% kiến trúc thật của app.

---

## 1. Y VĂN HRR (HARDY–RAND–RITTLER, 4TH EDITION — RICHMOND PRODUCTS, 2002)

### 1.1. Tổng quan & Đính chính hai hiểu nhầm phổ biến
- **Bản chuẩn lâm sàng hiện hành:** **HRR Pseudoisochromatic Plates — 4th Edition** (Richmond Products, 2002; hệ màu được tái thiết kế bởi Bailey, Neitz, Tait & Neitz, đánh giá lâm sàng bởi Cole et al., 2006). Bản gốc AO-HRR (1955/1957) chỉ có 20 bảng; bản 4th edition mở rộng thành **24 bảng**.
- **Đính chính #1 — Ký hiệu hình học:** HRR **CHỈ sử dụng 3 ký hiệu hình học**:
  1. **Hình tròn (`○` — Circle)**
  2. **Chữ thập / dấu nhân (`✕` — Cross)**
  3. **Tam giác (`△` — Triangle)**
  - **KHÔNG có hình vuông (`□`)** trong bộ HRR gốc! (Hình vuông thường bị nhầm từ LEA Symbols hoặc mô tả sàng lọc tự chế như trong [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L86)).
  - Mỗi bảng có **0, 1 hoặc 2 ký hiệu**, phân bố vào **4 góc phần tư** (trên-trái, trên-phải, dưới-trái, dưới-phải). Người được khám phải nêu **đúng cả hình dạng VÀ vị trí** để triệt tiêu xác suất đoán mò.
- **Đính chính #2 — Cơ chế ẩn hình:** HRR là bộ bảng **thuần dạng Vanishing (biến mất)** theo nguyên lý điểm trung tính (neutral-point confusion lines trên nền chấm xám trung tính có nhiễu độ sáng và kích thước). HRR **KHÔNG sử dụng** dạng *Transformation* (người bình thường thấy số A, người rối loạn thấy số B) và **KHÔNG sử dụng** dạng *Hidden-digit* (chỉ người rối loạn thấy).

### 1.2. Cấu trúc 24 bảng (HRR 4th Edition)

| Phân nhóm | Số bảng | Thứ tự bảng | Mục đích & Trục sắc giác | Độ bão hoà (Chroma) |
| :--- | :---: | :--- | :--- | :--- |
| **1. Minh hoạ (Demonstration)** | **4** | Plates 1–3 | Ký hiệu tương phản rõ, mọi người (kể cả mù màu nặng) đều đọc được để hiểu luật chơi. | Rất cao (ngoài đường nhầm lẫn) |
| | | Plate 4 | **Bảng trống (Blank)** — không có ký hiệu, bắt lỗi đoán mò / giả vờ. | 0 (thuần xám) |
| **2. Sàng lọc (Screening)** | **6** | Plates 5–6 | Sàng lọc trục **Xanh–Vàng (Blue–Yellow: Tritan / Tetartan)**. | Thấp (nhạy mức nhẹ) |
| | | Plates 7–10 | Sàng lọc trục **Đỏ–Lục (Red–Green: Protan / Deutan)**. | Thấp (nhạy mức nhẹ) |
| **3. Chẩn đoán Đỏ–Lục (R-G Diagnostic)** | **10** | Plates 11–15 | Phân loại **Protan vs Deutan** — bậc **Mild (Nhẹ)**. | Thấp → Nhẹ |
| | | Plates 16–18 | Phân loại **Protan vs Deutan** — bậc **Medium (Trung bình)**. | Trung bình |
| | | Plates 19–20 | Phân loại **Protan vs Deutan** — bậc **Strong (Nặng)**. | Rất cao |
| **4. Chẩn đoán Xanh–Vàng (B-Y Diagnostic)** | **4** | Plates 21–22 | Phân loại **Tritan / Tetartan** — bậc **Medium (Trung bình)**. | Trung bình |
| | | Plates 23–24 | Phân loại **Tritan / Tetartan** — bậc **Strong (Nặng)**. | Rất cao |

### 1.3. Trục phát hiện, quy tắc chấm điểm & phân độ nặng chuẩn
1. **Quy trình chạy theo nhánh (Branching & Early Stop):**
   - Chạy Plates 1–4 để xác nhận người khám hiểu quy tắc và không đoán bừa (trả lời đúng Plate 4 là "không thấy hình").
   - Chạy 6 bảng sàng lọc (Plates 5–10).
   - **Nếu đọc đúng 100% ký hiệu & vị trí trên cả 6 bảng (5–10):** Kết luận **Sắc giác bình thường (Normal)** và **dừng test ngay** (không cần chạy Plates 11–24).
   - **Nếu sai bất kỳ ký hiệu nào trên Plates 7–10 (hoặc sau khi kiểm tra lại 1 lần vẫn sai):** Chạy tiếp nhóm chẩn đoán Đỏ–Lục (**Plates 11–20**).
   - **Nếu sai bất kỳ ký hiệu nào trên Plates 5–6:** Chạy tiếp nhóm chẩn đoán Xanh–Vàng (**Plates 21–24**).
   - *(Thực hành nhãn khoa mắc phải:* Khi nghi tổn thương thần kinh thị giác/hoàng điểm, nhiều bác sĩ vẫn cho làm đủ nhóm liên quan và luôn khám **độc lập từng mắt OD và OS**.)
2. **Cách định loại trục (Classification):**
   - Trên phiếu chấm chuẩn (HRR 4th Ed. Score Sheet), mỗi ký hiệu trên Plates 11–20 được gắn sẵn vào cột **Protan** hoặc cột **Deutan**; mỗi ký hiệu trên Plates 21–24 gắn vào cột **Tritan** hoặc **Tetartan**.
   - **Đếm số lỗi** (thiếu ký hiệu, sai tên hình, hoặc sai góc phần tư đều tính là lỗi):
     - Nhóm Đỏ–Lục: Cột nào có **số lỗi nhiều hơn** → phân loại theo trục đó (**Protan** hoặc **Deutan**). Nếu số lỗi hai cột bằng nhau (hoặc trượt Screening 7–10 nhưng đúng hết 11–20) → **Red–Green Unclassified** (thường gặp ở thể rất nhẹ).
     - Nhóm Xanh–Vàng: Cột Tritan nhiều lỗi hơn → **Tritan** (trong sinh lý học hiện đại, thiếu nón S là trục xanh-vàng thực sự; lỗi ở cả 2 cột thường báo cáo là **Blue–Yellow / Tritan-type defect**).
3. **Cách phân độ nặng (Severity Grading) — theo "bảng cuối cùng bị lỗi" (Last Plate Missed):**
   - **Trục Đỏ–Lục (Protan / Deutan):**
     - **Mild (Nhẹ):** Chỉ có lỗi trong Screening (7–10) và/hoặc nhóm **Plates 11–15**; đọc đúng hoàn toàn 16–20.
     - **Medium (Trung bình):** Có lỗi trong nhóm **Plates 16–18**; đọc đúng hoàn toàn 19–20.
     - **Strong (Nặng):** Có bất kỳ lỗi nào trên **Plates 19–20**.
   - **Trục Xanh–Vàng (Tritan / B-Y):**
     - **Mild (Nhẹ):** Chỉ có lỗi trên Screening **Plates 5–6**; đọc đúng hoàn toàn 21–24.
     - **Medium (Trung bình):** Có lỗi trên **Plates 21–22**; đọc đúng hoàn toàn 23–24.
     - **Strong (Nặng):** Có bất kỳ lỗi nào trên **Plates 23–24**.
4. **Điều kiện tiêu chuẩn bản in gốc:**
   - Nguồn sáng bắt buộc: **CIE Illuminant C** (~6774 K, CRI ≥ 90, độ rọi 100–600 lux). Đèn vàng sợi đốt (~2800 K) hoặc đèn LED phổ khuyết làm hỏng toàn bộ kết quả.
   - Khoảng cách đọc chuẩn: **75 cm**, bảng vuông góc trục nhìn, thời gian ~3–5 giây/bảng.

---

## 2. ĐÁNH GIÁ KHẢ THI SỐ HOÁ (TRUNG THỰC & KHOA HỌC)

### 2.1. Màu của bảng HRR có tái tạo được trên màn hình sRGB phổ thông không?
Câu trả lời thẳng thắn gồm **2 mặt đối lập**:

1. **Về mặt không gian màu (Gamut sRGB) — ĐỦ cho phần lớn các bảng:**
   - Vì HRR thiết kế các màu dọc theo đường nhầm lẫn đi ra từ **điểm xám trung tính** với độ bão hoà thấp (Screening, Mild) đến trung bình (Medium), phần lớn sắc độ HRR **nằm lọt hoàn toàn trong gamut sRGB**. Chỉ một số điểm bão hoà cao nhất ở mức Strong (19–20, 23–24) tiến sát biên gamut sRGB và cần kiểm soát để không bị cắt (clip) lệch góc đường nhầm lẫn.
2. **Về mặt độ chính xác màu thực tế trên màn hình phổ thông (Chromaticity & Isoluminance) — NGUY CƠ SAI LỆCH RẤT CAO:**
   - **Rủi ro #1 — Vỡ tính đẳng sáng (Isoluminance failure → Âm tính giả):** HRR dựa vào việc chấm hình và chấm nền có **cùng độ sáng cảm nhận (luminance)**, chỉ khác sắc độ. Trên màn hình phổ thông không có colorimeter/ICC profile, sai lệch gamma thực tế (2.0 hoặc 2.4 thay vì đường cong sRGB chuẩn) hoặc lệch kênh R/G/B khiến chấm hình sáng hơn hoặc tối hơn nền xám → bệnh nhân mù màu vẫn đọc được hình bằng manh mối độ sáng.
   - **Rủi ro #2 — Xoay trục nhầm lẫn & lệch điểm trắng (White-point shift → Sai trục / Dương tính giả):** Đường nhầm lẫn Protan và Deutan tách nhau chỉ ~10–15° gần điểm trắng; trục Tritan phụ thuộc cực mạnh vào phổ LED xanh (~450 nm). Trên TV phòng khám, laptop văn phòng (phủ 55–72% sRGB, nhiệt độ màu 7500–9300 K) hoặc thiết bị bật Night Shift / True Tone / kính cận lọc ánh sáng xanh (blue-cut), trục **Tritan rất dễ dương tính giả hàng loạt**, còn phân biệt **Protan vs Deutan ở mức Mild dễ bị nhầm lẫn**.
   - **Rủi ro #3 — Lượng tử hoá 8-bit / 6-bit+FRC:** Ở các bảng Screening có độ bão hoà rất nhỏ (gần xám), màn hình 8-bit giá rẻ hoặc 6-bit+FRC không đủ độ mịn màu, dễ làm bết màu hoặc lệch sắc độ.
   - **Rủi ro #4 — Lỗi ngay trong chính app hiện tại:** [js/settings.js](file:///home/thebom/vision-therapy-webapp/js/settings.js#L20-L42) (`DisplayManager`) áp trực tiếp `filter: contrast(1.35) brightness(1.1) saturate(1.15)` (`highContrast`) hoặc `brightness(0.82) contrast(0.92) saturate(0.88)` (`lowGlare`) lên `#app` và `#main-area`! Nếu một phòng khám đang bật preset này mà mở test sắc giác, **toàn bộ tọa độ màu bị bóp méo ngay lập tức**.
   - **Tuân thủ nguyên tắc màu của dự án:** Không được âm thầm "chỉnh màu cho dễ nhìn" hoặc silent-clip màu vượt gamut. Mọi màu sinh ra phải đi qua phép biến đổi **linear-light sRGB ↔ CIE XYZ ↔ LMS** chuẩn (đã áp dụng tiền lệ ở `modules/crosstalk.js`, ghi trong [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L472-L476)), có kiểm tra `inGamut` tường minh, và **báo rõ giới hạn sàng lọc** khi màn hình không hiệu chuẩn quang phổ.

### 2.2. Nguồn tài nguyên bảng: Ảnh scan vs Sinh bằng thuật toán?

| Phương án | Bản quyền (IP) | Chất lượng màu / Y khoa | Phù hợp app offline | Kết luận của Neon |
| :--- | :--- | :--- | :--- | :--- |
| **A. Dùng ảnh scan/chụp bộ HRR 4th ed.** | **VI PHẠM BẢN QUYỀN** (bản 4th ed. 2002 đang được Richmond Products bảo hộ thương mại). | **RẤT KÉM:** Sai số kép (phổ đèn scan ≠ Illuminant C + nén ảnh + màn hình). Lộ manh mối độ sáng, vô giá trị chẩn đoán. | Nặng (24 ảnh lớn), giống nhược điểm tĩnh của [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js#L14-L23). | **CẤM TUYỆT ĐỐI.** |
| **B. Sinh bảng bằng thuật toán LMS/sRGB (HRR-Style Procedural)** | **AN TOÀN 100%** (tự chủ thuật toán dựa trên vật lý nón L/M/S + 3 hình cơ bản; không sao chép bố cục/tranh bản quyền và không mạo danh thương hiệu HRR 4th ed.). | **TỐT CHO SÀNG LỌC:** Tính chính xác đường nhầm lẫn từ điểm trắng D65 trong linear sRGB; **chủ động thêm nhiễu độ sáng nền rộng (±15–20% L\*)** (kỹ thuật Cambridge Colour Test) giúp triệt tiêu luminance cue ngay cả khi gamma màn hình hơi lệch; random vị trí/hình chống học thuộc. | **CỰC NHẸ** (0 KB ảnh, Canvas 2D thuần, offline PWA 100%). | **DUY NHẤT KHẢ THI** — với điều kiện định vị là **Sàng lọc HRR-Style**. |

### 2.3. Khác biệt cốt lõi với Ishihara khiến HRR dễ hơn và khó hơn khi số hoá
So với [modules/retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) (hiện chỉ là trình chiếu 8 ảnh tĩnh Grid/Slider, chưa có chấm điểm, chưa lưu EMR, chưa khám OD/OS):
- **Điểm HRR DỄ số hoá hơn Ishihara:**
  1. **Thuần Vanishing trên nền xám:** Chỉ cần 1 cơ chế toán học (dịch chuyển sắc độ từ điểm trung tính D65 dọc theo 3 trục cô lập nón L, M, S). Không phải thiết kế bảng *Transformation* hay *Hidden-digit* phức tạp như Ishihara.
  2. **Ký hiệu hình học đơn giản (`○`, `✕`, `△`):** Sinh mặt nạ hình học cực dễ, sạch, dùng được cho trẻ em và người không biết đọc số.
  3. **Dễ random hoá:** 3 hình × 4 góc phần tư cho phép tạo hàng nghìn tổ hợp chống học vẹt.
- **Điểm HRR KHÓ số hoá hơn Ishihara:**
  1. **Mức độ bão hoà siêu thấp ở bảng Screening & Mild:** Ishihara dùng màu bão hoà cao nên "chịu đòn" tốt hơn trên màn hình kém; HRR rất dễ hỏng ngưỡng **Normal vs Mild** nếu màn hình lệch tương phản/gamma.
  2. **Trục Tritan cực nhạy với phổ ánh sáng xanh & kính lọc xanh:** Yêu cầu cảnh báo nghiêm ngặt về Night Shift, True Tone và kính cận chống ánh sáng xanh của bệnh nhân.
  3. **Phân độ nặng (Mild/Medium/Strong) chưa có chuẩn hoá thực nghiệm trên màn hình:** Các bước chroma thuật toán chỉ cho phép kết luận **"gợi ý mức độ (nhẹ/trung bình/nặng)"**, không thể tuyên bố tương đương 1:1 với thang điểm mực in của Richmond Products nếu chưa kiểm định lâm sàng chéo.

---

## 3. ĐẶC TẢ KỸ THUẬT (SPECS) — MODULE SÀNG LỌC SẮC GIÁC HÌNH HỌC KIỂU HRR

> **Phạm vi SPECS:** Áp dụng cho phương án **KHẢ THI CÓ ĐIỀU KIỆN** — xây dựng module **Sàng lọc Sắc giác Hình học kiểu HRR (HRR-Style Geometric Pseudoisochromatic Screening)** sinh bảng bằng thuật toán LMS/sRGB thuần Vanilla JS ES Modules, tích hợp chặt vào kiến trúc hiện có của `vision-therapy-webapp`.

### 3.1. Kiến trúc file & Quy ước mã nguồn (Vanilla JS ES Modules)
Không thêm framework, không dùng React/TS, giữ nguyên kiến trúc module của [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md#L51-L55):

1. **`modules/color_hrr_engine.js` (Pure Logic — không phụ thuộc DOM, chạy được cả trên Node để unit test):**
   - Hằng số & hàm chuyển đổi không gian màu **Linear sRGB ↔ CIE XYZ (D65) ↔ Stockman–Sharpe / Smith–Pokorny LMS** dùng đúng transfer function sRGB chuẩn từng mảnh (`c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4`, tuyệt đối không dùng `Math.pow(c, 2.2)`).
   - Bảng vector hướng đường nhầm lẫn cô lập nón từ điểm trung tính D65 (`protan`, `deutan`, `tritan`) + 3 mức tương phản sắc độ (`low/screening-mild`, `medium`, `strong`).
   - Hàm `computePlateColors(axis, polarity, chromaLevel, luminanceLevels)`: tính màu cho từng mức độ sáng nền (`L* ∈ [44, 52, 60, 68]` — nhiễu độ sáng rộng để phá luminance cue) và **kiểm tra nghiêm ngặt `inGamut` cho mọi chấm**; nếu bất kỳ mức nào vượt `[0, 1]` thì báo lỗi cấu hình ngay (fail-fast, không silent-clip làm xoay góc trục).
   - Hàm sinh cấu trúc 24 bảng theo đúng khung HRR 4th edition (`DEMO 1–4` gồm `Blank #4`, `SCREENING 5–10` gồm `2 B-Y + 4 R-G`, `DIAGNOSTIC_RG 11–20` gồm `5 Mild + 3 Medium + 2 Strong`, `DIAGNOSTIC_BY 21–24` gồm `2 Medium + 2 Strong`), cho phép random hình (`circle` | `cross` | `triangle`) & góc phần tư (`TL` | `TR` | `BL` | `BR`) theo phiên/mắt để chống học thuộc (chắc chắn 2 mắt OD và OS không trùng bộ hình!).
   - Hàm sinh bố cục chấm tròn (circle packing / Poisson-disc đa kích cỡ bán kính 3–4 bậc, mật độ đều, tránh viền biên lộ hình) trong **khung vuông đơn vị `[-1, 1] × [-1, 1]`**; chấm phủ kín 4 góc, không xếp thành hàng/cột đều ở mép. *(Quyết định 2026-12: bảng vuông kiểu HRR 4th ed. thay cho đĩa tròn mượn quy ước Ishihara — xem §3.3.)*
   - Hàm chấm điểm thuần `scoreHrrSession(responses)`: tính Demo validity, Screening pass (dừng sớm nếu 6/6), số lỗi từng cột `protan`/`deutan`/`tritan`, phân loại trục (`normal`, `protan`, `deutan`, `red_green_unclassified`, `tritan`, `mixed`, `invalid_demo`), phân độ gợi ý (`mild`, `medium`, `strong` theo quy tắc "bảng cuối cùng bị lỗi"), và gợi ý chuyển tiếp D-15.
2. **`modules/color_pretest_helper.js` (Dùng chung cho HRR-Style và D-15 sau này):**
   - Quản lý bước tiền kiểm tra gọn (1 màn hình wizard 3 khối):
     - Đọc trạng thái hiệu chuẩn kích thước qua `getValidPxPerMm()` ([js/calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js#L99-L115)) và `window.isCalibrationValid()` ([js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L2012-L2024)); nút mở thẳng `window.__ccCal.showModal()` nếu chưa hiệu chuẩn.
     - Chọn khoảng cách khám gần: `40 cm` / `50 cm` / `75 cm` (mặc định đọc từ `getActiveNearDistanceM()`, khuyến nghị `50–75 cm` cho màn hình desktop/TV).
     - Kiểm tra **8 ô thang xám** đặt trên nền `#808080` (`passed` vs `warn_low_contrast`).
     - Checklist điều kiện bắt buộc: (1) Đã tắt Night Shift / True Tone / Dark Reader / lọc ánh sáng xanh màn hình; (2) Không chói lóa trực tiếp; (3) Lưu ý bệnh nhân **không đeo kính lọc ánh sáng xanh (blue-cut)** hoặc ghi nhận có đeo kính (`none` | `glasses_clear` | `glasses_bluecut` | `contact_lens`); (4) Chọn mắt khám (`OD` / `OS` / `OU`).
   - **Color-Safety Guard:**
     - Tự động kiểm tra `window.__displayManager?.currentPreset`: nếu khác `'standard'`, tạm đặt `#app` và `#main-area` về `filter: none`, hiển thị badge thông báo `"Đã tạm tắt bộ lọc hiển thị để bảo toàn màu sắc"`, và **khôi phục đúng preset cũ** khi `cleanup()`.
     - Lắng nghe thay đổi `window.devicePixelRatio` và `window.visualViewport?.scale` trong lúc làm bài để gắn cờ `zoom_changed_during_test`.
   - Hàm thuần `computeReliabilityLevel(ctx)`:
     - `'high'`: `size_calibrated === true` AND `luminance_check === 'passed'` AND `zoom_changed_during_test === false` AND `environment_checklist_confirmed === true` AND `correction_used !== 'glasses_bluecut'`.
     - `'medium'`: Thiếu đúng 1 điều kiện (ví dụ bỏ qua hiệu chuẩn thẻ nhưng đạt thang xám, không zoom, không đeo kính blue-cut).
     - `'low'`: Thiếu ≥ 2 điều kiện, HOẶC `zoom_changed_during_test === true`, HOẶC đang đeo `glasses_bluecut` (ảnh hưởng trực tiếp trục Tritan).
3. **`modules/retina_hrr.js` (UI Module chính):**
   - `id: 'retina-hrr'`
   - `label: 'Sắc giác HRR (Sàng lọc)'`
   - `customControls: true`
   - `steps: ['pretest', 'demo', 'screening', 'diagnostic', 'summary']`
   - Đầy đủ lifecycle: `render(index)`, `cleanup()`, `randomize()` (chỉ có tác dụng đổi seed ở trạng thái chưa bắt đầu; khi đang làm bài là no-op để không mất tiến trình).
   - Cơ chế chống race-condition / dọn dẹp sạch: xóa mọi event listener `keydown`, `resize`, `visualViewport` và khôi phục `DisplayManager` + `universalInput.resume()` trong `cleanup()`.

### 3.2. Đăng ký vào hệ thống (`index.html`, `js/main.js`, `sw.js`)
1. **`index.html`:** Thêm 1 mục trong `<nav id="menu-diagnostic">` thuộc `data-group="neuro"`, đặt ngay sau `retina-ishihara` ([index.html](file:///home/thebom/vision-therapy-webapp/index.html#L184-L191)):
   - Selector: `[data-test="retina-hrr"]`, nhãn `"Sắc giác HRR"`.
2. **`js/main.js`:**
   - Import và gọi `registerTestModule(hrrColorTest);` cạnh `ishiharaTest` ([js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L728-L731)).
   - Thêm `'retina-hrr': 'NEAR'` vào `TEST_DISTANCE_GROUPS` ([js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L256-L263)) để:
     - `applyDistanceGroup('retina-hrr')` tự động áp cự ly Nhìn Gần (không kế thừa 4 m của Nhìn Xa).
     - Cổng hiệu chuẩn mềm trong `loadTest()` ([js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L78-L110)) tự động nhắc hiệu chuẩn thẻ tín dụng và cho phép `"Xem demo"` (gán `size_calibrated = false`).
   - Không thêm `'retina-hrr'` vào `DISTANCE_INDICATOR_IDS` (vì `DISTANCE_INDICATOR_IDS` chỉ dành cho bài FAR; HRR tự hiển thị khoảng cách đang áp dụng trên thanh trạng thái nội bộ).
3. **`sw.js`:** Tăng `CACHE_NAME` lên `'vision-emr-cache-v13'` và thêm các file mới (`/modules/color_hrr_engine.js`, `/modules/color_pretest_helper.js`, `/modules/retina_hrr.js`, `/docs/hrr_color_vision.html`) vào `urlsToCache` ([sw.js](file:///home/thebom/vision-therapy-webapp/sw.js#L9-L75)).

### 3.3. Thiết kế Hiển thị, Kích thước góc thị giác & Nền trung tính
- **Vùng hiển thị bảng chấm (khung vuông):** Nền xung quanh bảng (`.hrr-root`) màu **xám trung tính chuẩn** (`#808080`, không CSS filter, không box-shadow màu) để duy trì thích nghi sáng màu ổn định cho võng mạc; **nền khe giữa các chấm bên trong bảng là nền giấy sáng `#ffffff`**. Ký hiệu đặt tại tâm mỗi góc phần tư (`TL (-0.5, -0.5)`, `TR (0.5, -0.5)`, `BL (-0.5, 0.5)`, `BR (0.5, 0.5)`), **bán kính ký hiệu `SYMBOL_RADIUS = 0.38`**.
- **Hình học ký hiệu chuẩn HRR (bác sĩ đã duyệt mẫu hình):** `○` là **vòng tròn rỗng** (vành ngoài `R = 0.38`, vành trong `0.56·R`); `✕` là **dấu nhân chéo 45°** (không phải dấu cộng `+`); `△` là **tam giác đều viền rỗng** (bán kính ngoại tiếp `1.10·R`, trọng tâm tại tâm góc phần tư, bề dày nét vuông góc cạnh `w ≈ 0.135`, lỗ rỗng giữa chứa vài chấm xám nền).
- **Ma trận chấm dùng chung (spatial camouflage):** chấm ký hiệu và chấm nền lấy từ **cùng một ma trận Poisson-disc đa kích cỡ** (`DOT_RADIUS_CLASSES = [0.044, 0.032, 0.021, 0.013]`, `DOT_GAP = 0.005`, không chồng lấn), mỗi chấm mang bậc sáng ngẫu nhiên trong `L* ∈ [44, 52, 60, 68]`. Chỉ màu tô khác nhau, nên khi mất màu hình hoàn toàn tàng hình, không lộ kết cấu hay độ sáng.
- **Kích thước vật lý theo góc thị giác (khi `pxPerMm > 0`):**
  - Cạnh bảng vuông mục tiêu $\alpha_{\text{plate}} = 10^\circ$ tại khoảng cách $d$ đã chọn (ví dụ ở 50 cm → $S_{\text{mm}} = 2 \cdot 500 \cdot \tan(5^\circ) \approx 87.5\text{ mm}$; ở 75 cm → ~131 mm — sát kích thước bảng HRR thật ~125 mm).
  - Clamp an toàn theo viewport (`min(computedPx, 0.58 * min(vw, vh))` trên desktop và `min(computedPx, 0.86 * vw)` trên mobile `390×844`) — nếu bị clamp do màn hình nhỏ hơn yêu cầu góc thị giác ở khoảng cách đã chọn, hiển thị ghi chú nhắc ngồi gần hơn (ví dụ 40 cm).
- **Render Canvas HiDPI:** Scale theo `window.devicePixelRatio` để chấm tròn sắc nét, không mờ răng cưa tạo giả cạnh.
- **Thời gian hiển thị khuyến nghị:** Có đồng hồ đếm nhẹ (không khóa cứng) hiển thị gợi ý `3–5 giây / bảng` và ghi lại `response_time_ms` cho từng bảng.

### 3.4. Giao diện Trả lời & Xử lý `UniversalInput` (`js/controller.js`)
1. **Cách trả lời: BẰNG KÝ HIỆU HÌNH HỌC × 4 GÓC PHẦN TƯ (KHÔNG dùng nhập số):**
   - Hỗ trợ **2 chế độ chuyển đổi nhanh** ở Pre-test:
     - **Chế độ Trực tiếp (Mặc định trên Desktop/Tablet):** Dưới/cạnh bảng chấm có **Khung 4 góc phần tư (`TL`, `TR`, `BL`, `BR`)** và **3 nút ký hiệu lớn (`○ Tròn`, `✕ Chữ thập`, `△ Tam giác`)** + nút **`Ø Không thấy hình`** + nút **`Xác nhận →`**.
       - Thao tác 2 chạm cực đơn giản: Chọn góc phần tư (hoặc chọn ký hiệu trước rồi chạm ô góc phần tư tương ứng — tối đa 2 ký hiệu/bảng; chạm lại ô để xóa).
       - Nút kích thước tối thiểu `44×44 px` (đạt chuẩn touch ở `390×844`).
     - **Chế độ Bác sĩ chấm (Clinician Mode — tối ưu cho TV/Android Box + GS10 & trẻ em):**
       - Trên màn hình hiển thị bảng chấm kích thước tối đa + thanh chấm gọn ở cạnh dưới với nút `Đúng đủ` / `Chọn chi tiết hình & góc` (ẩn hoàn toàn gợi ý đáp án khỏi tầm nhìn bệnh nhân; bác sĩ có thể bật/tắt ô "Đáp án nhỏ góc màn hình" chỉ khi dùng 2 màn hình hoặc tắt mặc định).
2. **Tích hợp `UniversalInput` không xung đột:**
   - Khai báo `customControls: true` trên module; gọi `window.universalInput?.suspend()` khi vào `render()` và `window.universalInput?.resume()` trong `cleanup()` (đúng mẫu `modules/auto_contrast_e.js` đã kiểm chứng ở [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L448-L455)).
   - Tự gắn listener `keydown` ở **capture phase** (gỡ trong `cleanup()`):
     - `1` = `○ Tròn`, `2` = `✕ Chữ thập`, `3` = `△ Tam giác`, `0` / `Space` = `Không thấy hình`.
     - `ArrowUp/Down/Left/Right`: di chuyển giữa 4 ô góc phần tư (hỗ trợ D-Pad GS10).
     - `Enter` / `keyCode 123` / `keyCode 23`: xác nhận bảng hiện tại → chuyển bảng tiếp theo theo nhánh (Screening → dừng sớm hoặc mở Diagnostic).
     - `Escape` / `Backspace`: nếu đang đo dở → mở `window.showGlobalConfirm` hỏi thoát; nếu xác nhận → `cleanup()` + dispatch `app:back`.
   - Thêm `.hrr-workspace` vào danh sách loại trừ trong `_onMouseDown` của [js/controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js#L437) làm lớp phòng vệ thứ hai.

### 3.5. Luồng khám độc lập từng mắt (`OD` / `OS` / `OU`) & Kết quả
- **Chuẩn nhãn khoa:** Khuyến nghị khám lần lượt **`OD` (Mắt phải)** → màn hình chuyển mắt che mắt phải → **`OS` (Mắt trái)** (cũng cho phép chỉ lưu 1 mắt hoặc khám `OU` khi sàng lọc nhanh bẩm sinh).
- **Trạng thái phiên theo bệnh nhân:** Lưu tạm kết quả OD/OS trong module gắn với `patientId = localStorage.getItem('currentPatientId') || 'anonymous'` (giống pattern [modules/retina_pelli_robson.js](file:///home/thebom/vision-therapy-webapp/modules/retina_pelli_robson.js#L247-L251)) để đổi bệnh nhân không bị dính kết quả cũ.
- **Màn hình Tổng kết (Summary):**
  - Bảng so sánh song song **OD vs OS**: Trạng thái (Bình thường / Nghi Protan / Deutan / Tritan / Không phân loại), Phân độ gợi ý (Nhẹ / Trung bình / Nặng), số lỗi từng phần (Demo, Screening R-G, Screening B-Y, Diag P/D/T), thời gian trung bình/bảng.
  - **Cảnh báo bất đối xứng 2 mắt (Asymmetry Alert):** Nếu 2 mắt lệch nhau (ví dụ OD bình thường nhưng OS bất thường, hoặc lệch ≥ 1 bậc độ nặng) → hiện banner cảnh báo `⚠️ Phát hiện bất đối xứng sắc giác giữa 2 mắt — gợi ý bệnh lý võng mạc / thần kinh thị giác mắc phải`.
  - **Nút chuyển tiếp lâm sàng:** Nếu phát hiện bất thường ở bất kỳ mắt nào → hiển thị gợi ý làm tiếp **Farnsworth D-15** (khi module D-15 sẵn sàng) hoặc **Red Desaturation** (`neuro-red-desat`, đã có sẵn trong app!).
  - **Banner độ tin cậy & Miễn trừ bắt buộc:** Hiển thị badge `Độ tin cậy hiển thị: Cao / Trung bình / Thấp` + dòng miễn trừ y khoa rõ ràng.

### 3.6. Tích hợp EMR, Báo cáo/PDF & Dashboard
1. **Kiểm tra phiên khám trước khi lưu (theo đúng chuẩn ETDRS trong [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L507-L560)):**
   - Nếu `!window.__currentExam`: hiển thị cảnh báo `"Chưa mở phiên khám"` + nút mở modal `"Bắt đầu khám"`, **KHÔNG** hiện toast `"Đã lưu"`.
   - Sau khi lưu thành công: nút chuyển thành `"Đã lưu ✓"` và `disabled = true` để khóa double-save; chỉ mở khóa lại nếu đo thêm mắt còn lại hoặc đo lại.
2. **Payload `visionTestCompleted` gửi sang [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1663-L1696):**
   ```javascript
   {
     test_type: 'HRR Color Vision (Screening)',
     test_id: 'retina-hrr',
     clinical_metrics: {
       'OD (Mắt phải)': 'Nghi Protan — Gợi ý Trung bình (Sàng lọc RG 2/4, BY 2/2; Lỗi P:6, D:1)',
       'OS (Mắt trái)': 'Bình thường (Sàng lọc 6/6)',
       'Bất đối xứng 2 mắt': 'CÓ — nghi bệnh lý mắc phải',
       'Độ tin cậy hiển thị': 'Cao (high) — 50 cm, đã hiệu chuẩn thẻ',
       'Ghi chú sàng lọc': 'Bản thuật toán HRR-Style trên màn hình sRGB; không thay thế bảng in HRR chuẩn'
     },
     hrr_data: {
       algorithm_version: 'hrr-style-v1',
       pretest_context: {
         size_calibrated: true,
         px_per_mm: 4.32,
         viewing_distance_cm: 50,
         luminance_check: 'passed',
         environment_checklist_confirmed: true,
         display_filter_bypassed: true,
         correction_used: 'none',
         zoom_changed_during_test: false,
         viewport: { width_px: 1600, height_px: 900, device_pixel_ratio: 1 },
         reliability_level: 'high'
       },
       od: { /* summary, axis, severity_estimate, demo_passed, early_stopped, duration_ms, responses[] */ },
       os: { /* ... */ },
       asymmetry_detected: true,
       disclaimer_acknowledged: true
     }
   }
   ```
3. **Cập nhật [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js):**
   - Thêm `'HRR Color Vision (Screening)'` vào `TEST_NAMES_LIST` (dòng 33–64) và `CLINICAL_ORDER` (dòng 1265–1271, nhóm sau Tương phản / Hình nổi).
   - Bổ sung nhánh `/hrr|sắc giác hrr/` vào `getClinicalInterpretation(result)` (dòng 856–1072):
     - Trả cảnh báo `⚠️` nếu phát hiện bất đối xứng 2 mắt, hoặc nghi bất thường trục Protan/Deutan/Tritan; gắn thêm hậu tố `(Độ tin cậy hiển thị thấp — cần kiểm tra lại dưới điều kiện chuẩn)` nếu `reliability_level === 'low'`.
4. **Quyết định về Dashboard ([js/dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js)):**
   - **KHÔNG đưa HRR vào `VISION_TEST_ID_TO_METRIC` hay nhóm `Combo Đánh Giá Nhược Thị`** (HRR là khám phân loại sắc giác, không phải chỉ số thị lực Decimal theo dõi tập nhược thị — nhồi vào sẽ làm bẩn biểu đồ Combo hoặc rơi vào nhánh generic).
   - Kết quả HRR hiển thị đầy đủ trên **Báo cáo khám / In / PDF / Kho bệnh án / Xuất CSV**.

### 3.7. Kế hoạch Kiểm thử (`tests/run-ui-smoke.js`, `audit:ui`, Unit Test)
Tuân thủ cổng bắt buộc trong [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md#L27-L34):
1. **Unit test thuần Node (không cần browser) cho `modules/color_hrr_engine.js`:**
   - Kiểm tra round-trip `linear sRGB ↔ CIE XYZ ↔ LMS` sai số `< 1e-6`.
   - Kiểm tra **100% màu sinh ra ở mọi bảng (1–24) và mọi mức luminance jitter đều `inGamut === true`** (không silent-clip).
   - Kiểm tra ma trận chấm điểm `scoreHrrSession()`:
     - Sai Demo hoặc thấy hình trên Plate 4 (Blank) → `invalid_demo`.
     - Đúng 6/6 Screening (5–10) → dừng sớm, `normal`.
     - Sai Screening R-G + lỗi cột Protan đến Plate 14 → `protan`, `mild`.
     - Sai Screening R-G + lỗi cột Deutan đến Plate 17 → `deutan`, `medium`.
     - Sai đến Plate 19 → `strong`.
     - Sai Screening B-Y + lỗi đến Plate 22 → `tritan`, `medium`.
     - Lỗi Protan = Deutan → `red_green_unclassified`.
2. **Bổ sung test vào [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js):**
   - Mở `[data-test="retina-hrr"]`: áp `applyDistanceGroup` sang `NEAR` (`distanceNearM`), không kế thừa `4m`.
   - **Color-Safety Guard:** Đặt `DisplayManager` sang `highContrast` trước khi vào `retina-hrr` → kiểm tra `filter === 'none'` trong lúc test → thoát sang `far-vision-etdrs` → kiểm tra khôi phục lại `highContrast` và `universalInput.isSuspended === false`.
   - **Luồng khám hoàn chỉnh:** Qua Pre-test → Demo (gồm trả lời `Không thấy hình` ở bảng #4) → Screening đúng 6/6 → dừng sớm `Normal`; kiểm tra nhánh lỗi Screening → mở Diagnostic.
   - **Lưu EMR:** Chưa mở phiên → hiện cảnh báo + nút Bắt đầu khám, không toast giả; đã mở phiên → lưu được cả OD và OS, khóa double-save, nhận diện bất đối xứng 2 mắt qua `getClinicalInterpretation()`.
   - **Responsive `390×844`:** Chụp artifact, kiểm tra `overflowX <= 2`, các nút chọn ký hiệu `≥ 44×44 px`, không bị `#menu-toggle-btn` đè lên vùng trả lời.
3. Chạy `npm run test:ui` và `npm run audit:ui` (có đủ `LD_LIBRARY_PATH` và `FONTCONFIG_*`), 0 lỗi console / pageerror.

### 3.8. Tiêu chí nghiệm thu (Acceptance Criteria)
1. **Không dùng ảnh scan bản quyền:** 100% 24 bảng được sinh bằng thuật toán LMS/sRGB trên Canvas, hoạt động hoàn toàn offline (PWA).
2. **An toàn màu nội bộ:** Mọi CSS filter từ `DisplayManager` bị vô hiệu hoá trong khi làm bài và khôi phục chính xác khi rời bài; mọi màu sinh ra đều đạt `inGamut === true` không cắt xén sai trục.
3. **Đúng logic HRR:** Chỉ dùng 3 hình (`○`, `✕`, `△`) + bảng trống #4 + 4 góc phần tư; đúng nhánh dừng sớm 6/6 Screening và phân độ theo bảng cuối bị lỗi.
4. **Độc lập 2 mắt & phát hiện bất đối xứng:** Hỗ trợ khám liên tiếp OD → OS (tự động đổi bộ hình giữa 2 mắt), hiển thị đối chiếu song song và cảnh báo khi 2 mắt bất đối xứng.
5. **Tương thích điều khiển & thiết bị:** Dùng mượt bằng chuột, cảm ứng (`390×844` không tràn, nút ≥ 44 px) và bàn phím/GS10 mà không xung đột `UniversalInput`.
6. **EMR & Minh bạch y khoa:** Lưu đúng vào phiên khám, xuất PDF/CSV/nhận định tham chiếu đầy đủ kèm `reliability_level` và banner miễn trừ sàng lọc bắt buộc.

---

## 4. TÀI LIỆU Y VĂN & KỸ THUẬT (DOCS) — SẴN SÀNG LƯU THÀNH `docs/hrr_color_vision.html` / `.md`

### 4.1. Nguyên lý khoa học của nghiệm pháp HRR
- **Cơ sở sinh lý võng mạc:** Thị giác màu bình thường ở người (trichromacy) dựa trên 3 loại tế bào nón: **L** (bước sóng dài — đỏ), **M** (trung bình — lục), và **S** (ngắn — lam). Khi một loại tế bào nón bị thiếu hụt hoặc dịch chuyển phổ hấp thụ, tồn tại các tập hợp màu gọi là **đường nhầm lẫn (confusion lines)** trong không gian sắc độ mà mắt bệnh nhân không phân biệt được với nhau — và đặc biệt không phân biệt được với **điểm trung tính (màu xám vô sắc)**.
- **Thiết kế bảng giả đồng màu HRR (Pseudoisochromatic Neutral-Point Design):**
  - Toàn bộ bảng gồm các chấm tròn nhiều kích cỡ phân bố ngẫu nhiên, không chồng lấn, trên nền khe sáng `#ffffff`.
  - Các chấm nền là **xám trung tính** trải trên nhiều mức độ sáng (luminance noise) để ngăn bệnh nhân dựa vào độ sáng/tối để đoán hình.
  - Các chấm tạo ký hiệu hình học (`○`, `✕`, `△`) được gán sắc độ nằm dọc đúng đường nhầm lẫn của **Protan (L-cone)**, **Deutan (M-cone)** hoặc **Tritan (S-cone)** đi qua điểm trung tính, với **độ bão hoà (chroma) tăng dần theo từng bậc** từ bảng sàng lọc → nhẹ → trung bình → nặng.
  - Khác với Ishihara, HRR chỉ dùng cơ chế **Vanishing (biến mất)**: người suy giảm sắc giác theo trục nào sẽ không thấy ký hiệu nằm trên trục đó cho đến khi độ bão hoà vượt ngưỡng phân biệt của họ.

### 4.2. Ưu điểm lâm sàng của HRR so với Ishihara

| Tiêu chí lâm sàng | Ishihara | HRR (4th Edition) |
| :--- | :--- | :--- |
| **Phát hiện trục Đỏ–Lục (Protan/Deutan)** | Rất nhạy (tiêu chuẩn sàng lọc bẩm sinh R-G), nhưng phân biệt Protan vs Deutan hạn chế (chỉ dựa vào vài bảng). | Nhạy cao và **phân tách Protan vs Deutan có hệ thống** qua 10 bảng chẩn đoán có cột đối chiếu riêng. |
| **Phát hiện trục Xanh–Vàng (Tritan / B-Y)** | **KHÔNG có** (bỏ sót hoàn toàn khiếm khuyết trục Xanh–Vàng). | **CÓ** (2 bảng sàng lọc + 4 bảng chẩn đoán). Rất giá trị trong **bệnh lý võng mạc & thần kinh thị giác mắc phải** (quy luật Köllner: bệnh lớp ngoài võng mạc/hoàng điểm/glaucoma/đục thể thủy tinh thường rối loạn Xanh–Vàng sớm). |
| **Phân độ nặng (Severity Grading)** | **KHÔNG có** (không phân biệt được mức độ nhẹ hay nặng). | **CÓ** 3 mức rõ rệt (**Mild / Medium / Strong**) dựa trên ngưỡng chroma cuối cùng bị mất. |
| **Đối tượng trẻ em / không đọc chữ số** | Hạn chế (chữ số Ả Rập; bản đường vẽ mất thời gian). | **Rất thuận lợi:** Chỉ dùng 3 hình cơ bản `○`, `✕`, `△` — phù hợp trẻ mẫu giáo, người không biết chữ, rào cản ngôn ngữ. |
| **Theo dõi bệnh lý mắc phải & ngộ độc thuốc** | Hạn chế (chủ yếu phát hiện muộn ở bệnh thần kinh thị giác). | Rất hữu ích khi **khám độc lập OD/OS** (phát hiện sớm bất đối xứng trong viêm thần kinh thị giác, độc tính Ethambutol, Hydroxychloroquine, bệnh lý hoàng điểm). |

### 4.3. Nguyên lý phiên bản số hoá HRR-Style trên `app.matcauvong.com`
- Phiên bản trên phần mềm là **bảng giả đồng màu hình học sinh bằng thuật toán (HRR-Style Procedural Plates)**, không sử dụng ảnh scan từ bộ bảng in bản quyền của Richmond Products.
- Hệ thống tính toán sắc độ chấm trực tiếp trong không gian **linear sRGB ↔ CIE XYZ ↔ LMS** quanh điểm trung tính D65, kết hợp **nhiễu độ sáng nền rộng** (kỹ thuật Cambridge Colour Test) để giảm thiểu nguy cơ bệnh nhân nhìn thấy hình nhờ sai lệch gamma màn hình.
- Hệ thống tự động áp dụng **cổng an toàn hiển thị**: tạm tắt các bộ lọc CSS (`High Contrast`, `Low Glare`), kiểm tra thang 8 bậc xám, kiểm tra hiệu chuẩn kích thước vật lý (`px/mm`), theo dõi trạng thái zoom trình duyệt, và gắn nhãn **Độ tin cậy hiển thị (`High` / `Medium` / `Low`)** cho từng bản ghi.

### 4.4. Giới hạn kỹ thuật của bản số hoá trên màn hình sRGB (Bác sĩ bắt buộc nắm rõ)
1. **Sai lệch phần cứng màn hình không hiệu chuẩn quang phổ:** Màn hình thương mại (laptop, máy tính bảng, TV phòng khám) có thể lệch điểm trắng (white balance), lệch đường cong gamma hoặc độ phủ màu hẹp (< 100% sRGB) / quá bão hoà (Wide-Gamut DCI-P3 không quản lý màu). Điều này có thể gây **dương tính giả** ở mức sàng lọc nhẹ (đặc biệt trục **Tritan**) hoặc **âm tính giả** nếu độ sáng bị lệch.
2. **Ảnh hưởng cực mạnh của ánh sáng xanh và kính đeo:** Night Shift, True Tone, chế độ bảo vệ mắt của hệ điều hành, đèn phòng hắt chói trực tiếp, và **kính cận có lớp phủ lọc ánh sáng xanh (blue-cut)** đều hấp thụ/lệch dải bước sóng ngắn → **làm sai lệch nghiêm trọng trục Xanh–Vàng (Tritan)**.
3. **Phân độ nặng mang tính gợi ý định hướng:** Các bậc *Nhẹ / Trung bình / Nặng* trên bản thuật toán chưa qua chuẩn hoá đối chứng với Anomaloscope như bộ bảng in HRR 4th edition gốc; chỉ dùng để định hướng mức độ và theo dõi tương đối (so sánh OD vs OS trên cùng 1 màn hình).
4. **Không dùng cho giám định y khoa / cấp phép nghề nghiệp:** Mọi trường hợp cần kết luận pháp lý (lái xe, hàng hải, hàng không, tuyển dụng ngành điện/y tế) hoặc nghi ngờ bất thường trên bản số hoá cần được kiểm chứng lại bằng **Farnsworth D-15**, **bộ bảng in HRR/Ishihara tiêu chuẩn dưới nguồn sáng CIE Illuminant C**, hoặc **Anomaloscope**.

### 4.5. Hướng dẫn quy trình khám chuẩn tại phòng khám
1. **Chuẩn bị màn hình & phòng khám:** Tắt hoàn toàn Night Shift / True Tone / chế độ đọc sách; tránh đèn chói chiếu thẳng mặt màn hình; đảm bảo màn hình đã hiệu chuẩn thẻ tín dụng (`px/mm`).
2. **Chuẩn bị bệnh nhân:** Đeo kính chỉnh tật khúc xạ phù hợp ở cự ly nhìn gần **50–75 cm**; **ưu tiên dùng kính tròng trắng (không phủ blue-cut)** nếu đang đánh giá trục Xanh–Vàng.
3. **Khám từng mắt độc lập:** Che mắt trái → khám **OD (Mắt phải)** trước; sau đó che mắt phải → khám **OS (Mắt trái)** (hệ thống tự đổi ngẫu nhiên hình và vị trí giữa 2 mắt).
4. **Quy tắc trả lời:** Yêu cầu bệnh nhân nêu **cả tên hình (`Tròn`, `Chữ thập`, `Tam giác`) và vị trí góc phần tư** trong vòng **3–5 giây/bảng**, không cố nheo mắt hay nghiêng màn hình. Nếu không thấy hình (kể cả ở bảng kiểm tra số 4), chọn `"Không thấy hình"`.
5. **Diễn giải & bước tiếp theo:**
   - Đạt 6/6 bảng sàng lọc ở cả 2 mắt (với độ tin cậy Cao) → Sàng lọc sắc giác trong giới hạn bình thường.
   - Bất thường 2 mắt đối xứng (cùng trục Protan/Deutan) → Gợi ý rối loạn sắc giác bẩm sinh; đề nghị làm thêm **Farnsworth D-15** để đánh giá mức độ ảnh hưởng chức năng.
   - **Bất thường 1 mắt / bất đối xứng OD vs OS / rối loạn trục Tritan đơn độc** → Cảnh giác cao với **bệnh lý võng mạc hoặc thần kinh thị giác mắc phải**; kiểm tra thêm phản xạ đồng tử (RAPD), **Red Desaturation**, **Amsler Grid**, thị trường và chụp OCT.

### 4.6. Tuyên bố miễn trừ trách nhiệm y khoa (Disclaimer bắt buộc hiển thị trên UI & bản in)
> *“Nghiệm pháp Sắc giác Hình học kiểu HRR trên màn hình chỉ phục vụ mục đích **sàng lọc, định hướng trục rối loạn và hỗ trợ theo dõi lâm sàng**. Do giới hạn tái tạo màu sắc của màn hình phổ thông không hiệu chuẩn quang phổ, kết quả này **không thay thế** bộ bảng in HRR 4th Edition chuẩn dưới nguồn sáng CIE Illuminant C, nghiệm pháp sắp xếp sắc độ chuẩn hoặc máy đo Anomaloscope trong chẩn đoán xác định và giám định y khoa.”*

---

## 5. CÂU HỎI MỞ (CẦN CHỐT TRƯỚC KHI VIẾT CODE)

1. **Nguồn bảng & tên gọi pháp lý:** Bác sĩ đồng ý 100% dùng **bộ bảng sinh bằng thuật toán LMS/sRGB** và đặt tên trung thực là **"Sắc giác HRR (Sàng lọc / HRR-Style)"** (tuyệt đối không scan/nhúng ảnh bản quyền Richmond Products)?
2. **Kiểm định ngưỡng màu an toàn (Chroma Calibration):** Trước khi mở rộng ra bệnh nhân thật, phòng khám có sẵn **bộ sách in HRR 4th edition** (hoặc ít nhất 1 màn hình chuẩn sRGB đã cân màu + một số tình nguyện viên sắc giác bình thường và bệnh nhân đã xác định Protan/Deutan) để tinh chỉnh 3 bậc chroma (`Mild` / `Medium` / `Strong`) cho sát thực tế, tránh quá dễ (âm tính giả) hoặc quá khó (dương tính giả) không?
3. **Xử lý kính cận lọc ánh sáng xanh (blue-cut) & trục Tritan:** Trên thực tế phòng khám Việt Nam rất nhiều bệnh nhân đeo kính chống ánh sáng xanh. Khi bệnh nhân không có kính tròng trắng dự phòng, ta nên **(a) vẫn cho làm trục Tritan nhưng hạ `reliability_level` xuống `low` + gắn cờ cảnh báo** hay **(b) hiển thị riêng nút bỏ qua nhánh Tritan**?
4. **Song song với Ishihara & D-15 như thế nào:** Hiện app đã có [modules/retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) (8 ảnh tĩnh, chưa có chấm điểm/EMR) và đang chuẩn bị làm module **D-15**. Bác sĩ muốn:
   - Giữ **cả 3** độc lập trên menu (Ishihara nhanh + HRR-Style hình học/tritan/trẻ em + D-15 sắp xếp)?
   - Hay gom thành 1 cụm quy trình liên hoàn **Sàng lọc (HRR-Style) → Nếu bất thường tự gợi ý chuyển tiếp D-15**?
5. **Chế độ vận hành ưu tiên tại phòng khám:** Phòng khám chủ yếu chạy HRR trên **TV/Android Box (bác sĩ dùng remote GS10 / chuột chấm theo lời bệnh nhân)** hay trên **Tablet/Laptop (bệnh nhân tự chạm chọn hình & góc phần tư)**? Điều này quyết định chế độ mặc định (Clinician Mode vs Self-Select Mode) để tối ưu tốc độ khám.

---

**VERDICT: KHẢ THI CÓ ĐIỀU KIỆN** *(Chỉ khả thi với bản sinh thuật toán HRR-Style phục vụ sàng lọc định hướng, có cổng an toàn màu/filter & disclaimer; KHÔNG khả thi cho việc số hoá nguyên bản 24 bảng HRR 4th ed. bản quyền để chẩn đoán xác định).*

### Bảng quyết định cần bác sĩ chốt (tối đa 5 mục)

| # | Quyết định cần chốt | Lựa chọn khuyến nghị (Neon) |
| :---: | :--- | :--- |
| 1 | **Phạm vi & nguồn bảng:** Bản thuật toán HRR-Style sàng lọc (không bản quyền) hay hoãn nếu bắt buộc phải chuẩn 1:1 như sách in HRR 4th ed.? | Chốt **bản thuật toán HRR-Style sàng lọc**, gắn disclaimer rõ ràng trên UI & PDF. |
| 2 | **Kiểm chứng ngưỡng màu thực địa:** Có thực hiện bước test đối chứng (nhóm bình thường + ca mù màu đã biết) trên màn hình phòng khám trước khi bật phân độ Mild/Medium/Strong không? | **Bắt buộc đối chứng** trên màn hình chuẩn sRGB trước khi dùng nhãn phân độ nặng; giai đoạn đầu chỉ gắn nhãn *"Gợi ý mức độ"*. |
| 3 | **Quan hệ với Ishihara & D-15:** Giữ song song Ishihara hiện tại và nối luồng HRR-Style → D-15 hay thay thế Ishihara? | **Giữ song song Ishihara**, dùng chung `color_pretest_helper.js` giữa HRR-Style và D-15, gợi ý tự động chuyển D-15 khi HRR bất thường. |
| 4 | **Chế độ tương tác mặc định:** Bệnh nhân tự chạm 3 hình × 4 góc phần tư (Tablet/Desktop) hay Bác sĩ chấm bằng bàn phím/GS10 (TV phòng khám)? | Hỗ trợ cả hai, đặt mặc định theo thiết bị chính của phòng khám (**Clinician Mode** cho TV/GS10 hoặc **Self-Select** cho Tablet). |
| 5 | **Xử lý kính lọc ánh sáng xanh (blue-cut) khi đo Tritan:** Vẫn đo và hạ `reliability_level = 'low'` hay cho phép bỏ qua nhánh Tritan? | **Vẫn cho đo nhưng tự động hạ `reliability_level = 'low'`** và in cảnh báo dương tính giả Tritan trên báo cáo EMR. |
