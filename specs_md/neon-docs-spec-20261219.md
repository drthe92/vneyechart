# SPEC KIẾN TRÚC TÀI LIỆU HƯỚNG DẪN (DOCS) — `app.matcauvong.com` (27 TEST NHÃN KHOA)

> **Kiến trúc sư:** Neon  
> **Người thực thi:** Hydrogen  
> **Phạm vi:** 27 bài test chẩn đoán trong `#menu-diagnostic` ([index.html](file:///home/thebom/vision-therapy-webapp/index.html#L83-L313)) + hạ tầng `/docs/` + gắn link tài liệu ngay trong màn test.

---

## 1. Mục tiêu, Đối tượng & Hiện trạng hệ thống

### 1.1. Bốn nhóm đối tượng đọc & nguyên tắc cân bằng
1. **Phụ huynh trẻ em:** cần hiểu nhanh *test này đo cái gì, chuẩn bị gì ở nhà/phòng khám, kết quả nào cần đưa con đi khám ngay*. Không cần công thức quang học hay thuật ngữ tiếng Anh khó hiểu.
2. **Kỹ thuật viên (KTV):** cần quy trình thao tác từng bước trên app, khẩu lệnh nói với bệnh nhân, phím tắt, cách lưu EMR và các lỗi hay làm sai kết quả.
3. **Cử nhân khúc xạ:** cần khoảng cách chuẩn, quy tắc chấm điểm/dừng, cách phối hợp chuỗi test (VD: Đo thị lực → Loạn thị → JCC → Duochrome → Điều tiết).
4. **Bác sĩ nhãn khoa junior:** cần bảng diễn giải nhanh ngưỡng bình thường/bất thường, dấu hiệu cảnh báo cần làm thêm test khác, và nguồn y văn ngắn gọn.

**Quy tắc 2 tầng để thỏa mãn cả 4 nhóm mà không làm rối bài:**
- **Thân bài chính (90% nội dung):** viết bằng tiếng Việt đời thường, gọn, trực quan, ai trong 4 nhóm cũng đọc hiểu trong **2–3 phút** (~500–850 từ/bài).
- **Khối gấp `<details>` ở cuối bài ("Ghi chú chuyên môn & Tham khảo"):** mặc định đóng; chỉ chứa công thức (nếu có), ngưỡng chi tiết, giới hạn kỹ thuật màn hình, trích dẫn y văn. Phụ huynh không bị ngợp, BS junior/cử nhân khúc xạ mở ra khi cần.

### 1.2. Hiện trạng codebase (khảo sát thực tế)
- **Số lượng test chẩn đoán:** đúng **27 test** chia 6 nhóm trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L86-L311).
- **Số bài docs đã có:** mới có **5 test** có tài liệu riêng (`etdrs_va.html`, `ishihara_clinical_guide.html`, `hrr_color_vision.html`, `d15_clinical_guide.html` + `d15_color_vision.html`, `okn_clinical_guide.html`), còn **22/27 test** đang trỏ tạm về `/docs/overview.html` (bao gồm **Hiding Heidi** — chưa có docs).
- **Thiếu nhất quán ở 5 bài cũ:**
  - [hrr_color_vision.html](file:///home/thebom/vision-therapy-webapp/docs/hrr_color_vision.html) tự viết CSS riêng, không dùng [docs.css](file:///home/thebom/vision-therapy-webapp/docs/css/docs.css) và [sidebar.js](file:///home/thebom/vision-therapy-webapp/docs/js/sidebar.js), ngôn ngữ quá sâu kỹ thuật (CIE XYZ/LMS, sRGB transfer function).
  - [d15_clinical_guide.html](file:///home/thebom/vision-therapy-webapp/docs/d15_clinical_guide.html) dài ~997 dòng; cần bản đọc nhanh gọn, đẩy phần chuyên sâu xuống phụ lục/link `d15_color_vision.html`.
  - Cả 5 bài cũ đều **chưa có ảnh chụp trực tiếp từ app**.
- **Vị trí link docs trong app:** đã có helper `renderVtDocsLink()` và bảng `VT_DOCS_HREF` tại [ui_helpers.js](file:///home/thebom/vision-therapy-webapp/js/ui_helpers.js#L325-L365), nhưng:
  - Nhiều bài đang đặt link ở dòng `.vt-hud-bottom__foot` tách khỏi nút Lưu.
  - [hiding_heidi.js](file:///home/thebom/vision-therapy-webapp/modules/hiding_heidi.js#L604) và [dynamic_fixation.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_fixation.js#L1037) chỉ hiện link ở màn Kết quả, **chưa hiện ngay lúc đang test**.
  - [neuro_okn.js](file:///home/thebom/vision-therapy-webapp/modules/neuro_okn.js#L612) mở docs dạng modal nội bộ thay vì link chuẩn.
- **Precache PWA:** [gen-sw-manifest.js](file:///home/thebom/vision-therapy-webapp/scripts/gen-sw-manifest.js#L98) hiện chỉ quét `docs/**/*.{html,css,js}`, chưa có chiến lược riêng cho thư mục ảnh chụp trong `/docs/img/`.

---

## 2. Bản đồ đầy đủ 27 Test & Quy ước đặt tên file

Tất cả đường dẫn khai báo tập trung tại `VT_DOCS_HREF` trong [ui_helpers.js](file:///home/thebom/vision-therapy-webapp/js/ui_helpers.js#L325-L333). Các bài đã có URL cũ **giữ nguyên tên file** để không hỏng bookmark/link ngoài; 22 bài mới đặt tên ngắn, nhất quán, chữ thường gạch dưới (`snake_case.html`).

### Nhóm 1 — Thị lực Nhìn xa (3 test)
| # | `data-test` | Tên trên app | Module JS | File docs (`/docs/...`) | Trạng thái | Lưu ý đặc thù |
|---|---|---|---|---|---|---|
| 1 | `far-vision-etdrs` | ETDRS | [etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js) | `etdrs_va.html` | Chuẩn hóa + thêm ảnh | Xa 4m (2–6m), 5 chữ Sloan/dòng, chấm từng chữ, phím 0–5 |
| 2 | `far-vision-snellen` | Snellen | [snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js) | `snellen_va.html` | **Viết mới** | Xa 4m, kim tự tháp 3 trang (20/200→20/10), vạch 20/70–20/40–20/20 |
| 3 | `far-vision-unified` | Bảng thị lực xa | [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js) | `far_va_unified.html` | **Viết mới** | 6 bộ thị tiêu (Số, LEA, HOTV, Chữ E, Vòng C, Auckland) + 1 chữ Crowding bars |

### Nhóm 2 — Thị lực Nhìn gần (2 test)
| # | `data-test` | Tên trên app | Module JS | File docs (`/docs/...`) | Trạng thái | Lưu ý đặc thù |
|---|---|---|---|---|---|---|
| 4 | `near-vision-logmar` | Bảng thị lực gần | [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js) | `near_va_logmar.html` | **Viết mới** | Gần 40 cm, 7 bộ thị tiêu (thêm Sloan), chế độ Toàn bảng / 1 hàng / 1 ký tự |
| 5 | `near-vision-npoint` | N-points 40 cm | [near_npoint.js](file:///home/thebom/vision-therapy-webapp/modules/near_npoint.js) | `near_npoint.html` | **Viết mới** | Gần 40 cm, đoạn văn tiếng Việt cỡ N18 → N5, đánh giá lão thị & tốc độ đọc |

### Nhóm 3 — Khúc xạ, Điều tiết & Hai mắt (5 test)
| # | `data-test` | Tên trên app | Module JS | File docs (`/docs/...`) | Trạng thái | Lưu ý đặc thù |
|---|---|---|---|---|---|---|
| 6 | `astigmatism` | Trục loạn thị | [astigmatism.js](file:///home/thebom/vision-therapy-webapp/modules/astigmatism.js) | `astigmatism_dial.html` | **Viết mới** | Đồng hồ 36 vạch, quy tắc nhân 30 (Rule of 30), phím `D` bật Đỏ–Xanh |
| 7 | `jcc-simulation` | JCC Simulation | [astigmatism_jcc.js](file:///home/thebom/vision-therapy-webapp/modules/astigmatism_jcc.js) | `jcc_simulation.html` | **Viết mới** | Mô phỏng lật kính 1/2 tinh chỉnh trục & công suất loạn thị |
| 8 | `accommodation` | Điều tiết | [accommodation_test.js](file:///home/thebom/vision-therapy-webapp/modules/accommodation_test.js) | `accommodation_test.html` | **Viết mới** | Gần 40 cm, 2 tab: NPA + Hofstetter và Flipper ±2.00D (60 giây) |
| 9 | `binocular` | Worth 4 Dot test | [worth4dot.js](file:///home/thebom/vision-therapy-webapp/modules/worth4dot.js) | `worth4dot.html` | **Viết mới** | **Kính Đỏ (OD) – Xanh (OS)**, đếm 4 hình (hợp thị / ức chế / song thị), phím `F` nhấp nháy |
| 10 | `dynamic-vergence` | Hợp thị Động | [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js) | `dynamic_vergence.html` | **Viết mới** | Gần 40 cm, **kính Đỏ–Xanh**, đo BI trước BO sau, ghi 3 mốc Nhòe–Vỡ–Phục hồi |

### Nhóm 4 — Võng mạc, Sắc giác & Thần kinh Nhãn khoa (10 test)
| # | `data-test` | Tên trên app | Module JS | File docs (`/docs/...`) | Trạng thái | Lưu ý đặc thù |
|---|---|---|---|---|---|---|
| 11 | `retina-amsler` | Amsler Grid | [retina_amsler.js](file:///home/thebom/vision-therapy-webapp/modules/retina_amsler.js) | `amsler_grid.html` | **Viết mới** | Khóa cự ly 33 cm, **bắt buộc hiệu chuẩn**, tô vàng méo hình / đỏ ám điểm |
| 12 | `retina-pelli-robson` | Pelli-Robson | [retina_pelli_robson.js](file:///home/thebom/vision-therapy-webapp/modules/retina_pelli_robson.js) | `pelli_robson.html` | **Viết mới** | Khóa cự ly 1 m, **bắt buộc hiệu chuẩn**, 16 bộ ba LogCS 0.00→2.25 |
| 13 | `retina-ishihara` | Ishihara Test | [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) | `ishihara_clinical_guide.html` | Chuẩn hóa + gọn + thêm ảnh | Khóa cự ly 75 cm, gói 14/24 bảng, tắt Night Shift, ≤ 3 giây/bảng |
| 14 | `retina-hrr` | Sắc giác HRR | [retina_hrr.js](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js) | `hrr_color_vision.html` | Chuẩn hóa layout + gọn + thêm ảnh | Gần 40–75 cm, 3 hình `○ ✕ △` ở 4 góc, phát hiện cả Đỏ–Lục & Xanh–Vàng |
| 15 | `color-vision-d15` | Sắc giác D-15 | [color_vision_d15.js](file:///home/thebom/vision-therapy-webapp/modules/color_vision_d15.js) | `d15_clinical_guide.html` | Rút gọn thân chính + thêm ảnh | Gần 40 cm, xếp 15 nắp màu quanh neo P; giữ `d15_color_vision.html` làm phụ lục kỹ thuật |
| 16 | `neuro-red-desat` | Bão hoà màu đỏ | [red_desat.js](file:///home/thebom/vision-therapy-webapp/modules/red_desat.js) | `red_desat.html` | **Viết mới** | Gần 40 cm, đặt tấm che giữa mũi, giảm thanh trượt bên nhìn tươi hơn |
| 17 | `neuro-okn` | OKN Test | [neuro_okn.js](file:///home/thebom/vision-therapy-webapp/modules/neuro_okn.js) | `okn_clinical_guide.html` | Chuẩn hóa + gọn + thêm ảnh | Gần 50 cm, **cảnh báo động kinh nhạy sáng**, 5 chế độ (nhũ nhi, bất đối xứng, vờ mù, Cogan, Parinaud) |
| 18 | `neuro-duochrome` | Duochrome Test | [duochrome_test.js](file:///home/thebom/vision-therapy-webapp/modules/duochrome_test.js) | `duochrome_test.html` | **Viết mới** | Xa, 2 nền Đỏ–Xanh, chỉnh cầu ±0.25D cân bằng cuối khúc xạ |
| 19 | `schober-heterophoria` | Schober Test | [schober_test.js](file:///home/thebom/vision-therapy-webapp/modules/schober_test.js) | `schober_test.html` | **Viết mới** | Gần 40 cm, **kính Đỏ–Xanh**, đưa chữ thập vào giữa vòng tròn đo lác ẩn |
| 20 | `maddox-grid` | Maddox Grid | [maddox_grid_module.js](file:///home/thebom/vision-therapy-webapp/modules/maddox_grid_module.js) | `maddox_grid.html` | **Viết mới** *(cần duyệt riêng khi đổi href trong module)* | Que Maddox + lưới tiếp tuyến Xa/Gần, tự tính tỷ số AC/A |

### Nhóm 5 — Nhi khoa (2 test)
| # | `data-test` | Tên trên app | Module JS | File docs (`/docs/...`) | Trạng thái | Lưu ý đặc thù |
|---|---|---|---|---|---|---|
| 21 | `dynamic-fixation` | Định thị Nhi khoa | [dynamic_fixation.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_fixation.js) | `dynamic_fixation.html` | **Viết mới** | Nền đen + icon động 2.5 cm + bíp hỗ trợ Cover Test; chấm CSM (Central–Steady–Maintained) |
| 22 | `hiding-heidi` | Độ nhạy tương phản (Hiding Heidi) | [hiding_heidi.js](file:///home/thebom/vision-therapy-webapp/modules/hiding_heidi.js) | `hiding_heidi.html` | **Viết mới (ƯU TIÊN — chưa có docs)** | Trẻ nhỏ/chưa biết nói; khuôn mặt cười 4 góc, 6 mức tương phản `100% → 25% → 10% → 5% → 2.5% → 1.25%`; bấm Đúng/Sai bằng chuột/phím/chạm |

### Nhóm 6 — Đo tự động / Auto (5 test)
| # | `data-test` | Tên trên app | Module JS | File docs (`/docs/...`) | Trạng thái | Lưu ý đặc thù |
|---|---|---|---|---|---|---|
| 23 | `far-vision-auto-distance-va` | Auto Distance VA | [auto_distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_distance_va.js) | `auto_distance_va.html` | **Viết mới** | Xa 4m, chữ E tự đổi cỡ, giọng nói nhắc che mắt, thuộc Combo Nhược thị (Bài 1/4) |
| 24 | `near-vision-auto-near-va` | Auto Near VA | [auto_near_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_near_va.js) | `auto_near_va.html` | **Viết mới** | Gần 40 cm, chữ E tự động, thuộc Combo Nhược thị (Bài 2/4) |
| 25 | `far-vision-auto-bcva-crowding` | Auto BCVA (Nhược thị) | [auto_BCVA_tumbling_e_for_amblyopia.js](file:///home/thebom/vision-therapy-webapp/modules/auto_BCVA_tumbling_e_for_amblyopia.js) | `auto_bcva_crowding.html` | **Viết mới** | Xa 4m, 2 pha (có thanh vây vs đứng riêng) phát hiện hiệu ứng đám đông (Crowding ≥ 0.2 LogMAR) |
| 26 | `retina-auto-contrast-e` | Auto Contrast E | [auto_contrast_e.js](file:///home/thebom/vision-therapy-webapp/modules/auto_contrast_e.js) | `auto_contrast_e.html` | **Viết mới** | Xa 4m, chữ E cỡ cố định nhạt dần (0.00→1.80 LogCS), thuộc Combo Nhược thị (Bài 3/4) |
| 27 | `binocular-auto-stereo-random-dot` | Auto Stereo Random Dot | [auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js) | `auto_stereo_rds.html` | **Viết mới** | Gần 40 cm, **kính Đỏ–Xanh**, tìm hình nổi Tròn/Vuông/Tam giác (800→40″), thuộc Combo Nhược thị (Bài 4/4) |

---

## 3. Yêu cầu viết nội dung (Content Spec & Template chuẩn)

### 3.1. Bộ khung 7 mục thống nhất cho mọi bài docs (27/27)
Mọi trang HTML trong `/docs/` bắt buộc dùng chung [docs.css](file:///home/thebom/vision-therapy-webapp/docs/css/docs.css) + [sidebar.js](file:///home/thebom/vision-therapy-webapp/docs/js/sidebar.js), cấu trúc `<div class="docs-container"><nav class="docs-sidebar"></nav><main class="docs-content">...</main></div>`.

**Độ dài mục tiêu:** **500–850 từ** phần thân chính (đọc trong 2–3 phút). Không viết đoạn văn quá 4 dòng.

1. **Header & Thẻ tóm tắt nhanh (Quick Facts Bar):**
   - Nhãn nhóm (badge): VD `Nhi khoa`, `Thị lực nhìn xa`, `Sắc giác`, `Đo tự động`...
   - `<h1>`: Tên bài đúng như menu app + tên tiếng Anh trong ngoặc nếu cần.
   - 1 câu mô tả mục đích bằng ngôn ngữ đời thường (≤ 25 từ).
   - Bảng/hàng 4–5 thẻ nhỏ:
     - **Dành cho:** (VD: Trẻ 6 tháng – 3 tuổi, trẻ chưa biết nói / Người lớn từ 40 tuổi...)
     - **Khoảng cách:** (đúng cự ly trong `main.js`: Xa 4 m / Gần 40 cm / Khóa 33 cm / 75 cm / 1 m / 50 cm)
     - **Dụng cụ / Kính:** Không cần / Miếng che mắt / Kính Đỏ (phải) – Xanh (trái) / Que Maddox / Flipper ±2.00D
     - **Hiệu chuẩn thẻ:** Bắt buộc / Khuyến nghị / Không bắt buộc
     - **Thời gian:** ~1–2 phút / ~3–5 phút
2. **Mục 1 — Test này kiểm tra gì? Khi nào nên dùng?**
   - 2–3 câu giải thích bằng ví dụ đời sống (VD với Hiding Heidi: *"Giúp biết bé có nhìn rõ những vật nhạt màu, mờ nét hay không — ví dụ khuôn mặt người thân trong phòng thiếu sáng hoặc bậc thang cùng màu"*).
   - 3–4 gạch đầu dòng nêu tình huống nên làm test này (chia rõ nếu hữu ích cho phụ huynh / KTV / BS).
   - Nếu có **cảnh báo an toàn** (như OKN — động kinh nhạy sáng; hoặc miễn trừ sàng lọc màu ở Ishihara/HRR/D-15) → đặt hộp cảnh báo màu cam/đỏ ngay cuối mục 1.
3. **Mục 2 — Chuẩn bị trước khi đo (30 giây)**
   - Danh sách 3–5 bước ngắn, có link chéo sang `calibration.html` (hiệu chuẩn thẻ/màu/khoảng cách) — **không lặp lại dài dòng** cách kéo thẻ 85.6 mm ở từng bài.
   - Nêu rõ quy tắc che mắt (`OD` trước, `OS` sau) hoặc chiều kính (`Đỏ mắt phải – Xanh mắt trái`), tắt Night Shift / True Tone (với bài màu & anaglyph).
4. **Mục 3 — Cách làm trên app (từng bước + ảnh chụp thật)**
   - Đánh số `1 → 4` hoặc `1 → 5`, khớp chính xác từng nút, tên nhãn, phím tắt thực tế trong code (không tự bịa nút không có trên app).
   - Gồm **khẩu lệnh mẫu** (1–2 câu trong hộp trích dẫn) để phụ huynh/KTV biết nói gì với trẻ hoặc bệnh nhân.
   - Chèn **2–3 ảnh chụp trực tiếp từ app** ngay sát bước tương ứng (xem Mục 4).
5. **Mục 4 — Cách đọc kết quả nhanh**
   - 1 bảng gọn **3–4 dòng** (Cột: *Kết quả trên app* | *Ý nghĩa dễ hiểu* | *Nên làm gì tiếp*).
   - Ghi rõ nút lưu vào hồ sơ bệnh án (`Lưu kết quả` / phím `S`) và lưu ý phải bấm `Bắt đầu khám` trước nếu muốn lưu EMR.
6. **Mục 5 — Lỗi hay gặp & cách tránh**
   - 3–4 gạch đầu dòng thực tế (VD: trẻ nheo mắt/hé khe tay, đeo ngược kính Đỏ–Xanh, bật lọc ánh sáng xanh, phòng bị chói màn hình, click nhầm vùng nền...).
7. **Mục 6 — Bài liên quan & Bước tiếp theo**
   - 3–5 thẻ link ngắn dẫn tới: test đo kế tiếp trong cùng chuỗi khám, bài tập trị liệu tương ứng (nếu có), phác đồ liên quan, và nút `Mở app để đo ngay` (`../index.html`).
8. **Khối gấp `<details class="doc-pro-notes">` — Ghi chú chuyên môn (tùy chọn, mặc định đóng):**
   - Dành riêng cho cử nhân khúc xạ & BS junior: công thức tính, quy chuẩn ISO/y văn, giới hạn màn hình sRGB, nguồn PubMed. Không làm dài thân bài chính.

### 3.2. Yêu cầu viết riêng cho Hiding Heidi (`docs/hiding_heidi.html`)
Vì user nhấn mạnh **Hiding Heidi chưa có docs**, Hydrogen ưu tiên làm bài này chuẩn mẫu trước để duyệt tone & hình ảnh:
- **Góc nhìn dễ hiểu:** giải thích đây là bài *tìm mặt cười mờ dần* theo nguyên lý *trẻ thích nhìn khuôn mặt* (Preferential Looking), không cần trẻ biết nói hay biết chữ.
- **Khớp 100% logic [hiding_heidi.js](file:///home/thebom/vision-therapy-webapp/modules/hiding_heidi.js):**
  - Vào thẳng vùng đo nền xám trung tính `#808080`, khuôn mặt Heidi hiện ngẫu nhiên ở 1 trong 4 góc.
  - 6 mức độ tương phản giảm dần: **100% → 25% → 10% → 5% → 2.5% → 1.25%**.
  - Cách chấm: quan sát hướng mắt trẻ liếc/chỉ vào mặt cười. Trẻ nhìn đúng → bấm **✓ Đúng** (hoặc chuột trái / `→` / `Space` / `Enter`) để mặt mờ hơn và nhảy góc khác. Trẻ không thấy → bấm **✗ Sai** (hoặc chuột phải / `←` / `Backspace`) để mặt đậm lại 1 bậc cho trẻ đỡ nản; sai 2 lần ở cùng 1 mức → tự chốt ngưỡng ở mức trước đó và sang màn Kết quả.
  - Cách đọc ngưỡng: trẻ bình thường thường đạt **1.25% – 2.5%**; ngưỡng **≥ 5% – 10%** hoặc **Không đạt** → nên kiểm tra lại hợp tác/ánh sáng và đánh giá nhãn khoa (tật khúc xạ, đục môi trường quang học, nhược thị, bệnh võng mạc/thần kinh thị giác).
  - Lưu ý giới hạn màn hình: độ tương phản thấp `2.5% / 1.25%` chịu ảnh hưởng mạnh của độ sáng, góc nhìn và ánh sáng chói; khuyến nghị ngồi thẳng góc, giảm đèn hắt lên màn hình.
  - Liên kết chéo: `Định thị Nhi khoa (CSM)` ↔ `Hiding Heidi` ↔ `OKN Test (nhũ nhi)` ↔ `Bảng thị lực xa/gần (LEA / Auckland)` ↔ `Pelli-Robson` / `Auto Contrast E` (cho trẻ lớn/người lớn).

### 3.3. Quy chuẩn ngôn ngữ & bảng dịch thuật ngữ
- Câu ngắn (≤ 25 từ), dùng động từ trực tiếp (*"Che mắt trái"*, *"Bấm Lưu kết quả"*), tránh câu bị động nặng nề.
- Khi buộc phải dùng thuật ngữ chuyên môn, lần đầu luôn giải thích bằng 3–5 chữ đời thường trong ngoặc:
  - `OD / OS / OU` → *Mắt phải (OD) / Mắt trái (OS) / Hai mắt (OU)*
  - `UCVA / BCVA` → *Thị lực không kính / Thị lực có kính chỉnh tối ưu*
  - `LogMAR` → *thang đo thị lực chuẩn (số càng nhỏ mắt càng tinh; 0.00 = 10/10)*
  - `LogCS / Contrast Sensitivity` → *độ nhạy tương phản (khả năng nhìn rõ vật nhạt màu)*
  - `Suppression (Ức chế)` → *não tạm "tắt" hình của một mắt*
  - `Fusion (Hợp thị)` → *hai mắt gộp hai hình thành một*
  - `Stereopsis` → *thị giác nổi 3D (nhìn thấy chiều sâu)*
  - `Crowding (Hiệu ứng đám đông)` → *khó đọc chữ khi có vật vây quanh — dấu hiệu hay gặp ở nhược thị*
  - `Heterophoria (Lác ẩn)` → *mắt có xu hướng lệch khi che tách hai mắt*
  - `Scotoma / Metamorphopsia` → *vùng khuyết/mất hình (ám điểm) / đường thẳng bị cong méo*
- **Cấm:** không viết mã code, tên biến JS, tên CSS class, hay công thức lập trình trong phần thân bài người dùng đọc (những lỗi đang có ở `d15_color_vision.html` và `hrr_color_vision.html`).

---

## 4. Quy chuẩn hình minh họa chụp trực tiếp từ App

### 4.1. Nguồn & số lượng ảnh
- **100% ảnh chụp thực tế từ app** (chạy `npm run serve` ở local hoặc chụp từ `app.matcauvong.com`, **bắt buộc bật `FONTCONFIG_*`** nếu chụp bằng Playwright headless theo `AGENTS.md` để chữ trên canvas không biến mất).
- **Không dùng:** ảnh tải trên mạng, ảnh vẽ minh họa ngoài app, ảnh chứa tên/SĐT bệnh nhân thật (chỉ dùng bệnh nhân mẫu ẩn danh như *"Nguyễn Minh An · 2018"* hoặc *"Mẫu minh họa"*).
- **Số lượng mỗi bài:** **2 đến 3 ảnh**:
  1. `01-screen`: Màn hình đang đo thực tế (để người đọc nhận diện ngay khi mở bài).
  2. `02-action` hoặc `02-result`: Màn chấm điểm / màn kết quả kèm nút **Lưu kết quả** và nút **📖 Tài liệu** ở góc dưới phải.
  3. `03-extra` *(chỉ khi bài có bước đặc biệt)*: VD biểu đồ vòng D-15, lưới Amsler đã tô vàng/đỏ, màn hình chọn chế độ OKN, bảng tính AC/A của Maddox, hoặc màn hình nhắc che mắt của nhóm Auto.

### 4.2. Quy chuẩn kỹ thuật ảnh & thư mục
- **Thư mục:** `docs/img/<slug>/` (VD: `docs/img/hiding_heidi/01-test.webp`, `docs/img/hiding_heidi/02-result.webp`).
- **Định dạng & kích thước:**
  - Chụp ở viewport desktop chuẩn **1280×720** (DPR 1 hoặc 1.5), crop sạch phần thừa nếu cần nhưng vẫn giữ ngữ cảnh giao diện app.
  - Xuất **WebP** chất lượng 82–85 (fallback PNG nếu cực nhỏ), bề rộng tối đa **1100 px**, dung lượng mục tiêu **≤ 120 KB/ảnh** (tối đa 200 KB cho ảnh chi tiết như Ishihara/RDS).
- **Chú thích trên ảnh (Callout):**
  - Đánh số tròn `① ② ③` màu xanh dương `#2563eb` (chữ trắng, viền trắng 2px) chỉ vào tối đa 3–4 điểm chính (VD: ① Vùng chọn mắt OD/OS, ② Nút chấm điểm, ③ Nút Lưu & Tài liệu góc dưới phải).
  - **Tuyệt đối không đặt số đè lên optotype/đĩa màu/lưới đo.**
- **Markup HTML chuẩn trong bài:**
  ```html
  <figure class="doc-figure">
    <img src="img/hiding_heidi/01-test.webp" alt="Màn hình đo Hiding Heidi với mặt cười trên nền xám và nút Đúng/Sai" width="1100" height="619" loading="lazy">
    <figcaption>Hình 1: Màn hình đo Hiding Heidi — quan sát hướng nhìn của trẻ rồi bấm Đúng hoặc Sai.</figcaption>
  </figure>
  ```
- **Bổ sung style dùng chung trong [docs.css](file:///home/thebom/vision-therapy-webapp/docs/css/docs.css):** thêm các class dùng chung `.doc-facts`, `.doc-callout`, `.doc-callout--warn`, `.doc-callout--tip`, `.doc-figure`, `.doc-table-wrap`, `.doc-related`, `.doc-pro-notes` để 27 bài không phải copy `<style>` inline lặp lại.

### 4.3. Chiến lược Service Worker / PWA cho ảnh docs
- **Không đưa `docs/img/*` vào `PRECACHE_APP_SHELL`** trong [gen-sw-manifest.js](file:///home/thebom/vision-therapy-webapp/scripts/gen-sw-manifest.js) — vì ~60–75 ảnh sẽ làm phình dung lượng cài đặt ban đầu trên kiosk và mỗi lần sửa code JS đều đổi hash `APP_CACHE`.
- **Cách xử lý đúng trong [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js):**
  - Giữ các file `docs/*.html`, `docs/css/docs.css`, `docs/js/sidebar.js` trong `PRECACHE_APP_SHELL` (nhóm `docsOptional`, lỗi không hủy install).
  - Với đường dẫn `/docs/img/`: thêm nhánh định tuyến riêng trong `fetch` handler của [sw.js](file:///home/thebom/vision-therapy-webapp/sw.js#L341) đưa vào `STATIC_ASSET_CACHE` (hoặc bucket `DOCS_MEDIA_CACHE` cache-on-demand `cacheFirst`) để ảnh được cache ngay từ lần xem đầu tiên, chạy offline ở các lần sau mà không ép kiosk tải trước toàn bộ ảnh.
  - Sau mỗi đợt thêm file HTML docs, bắt buộc chạy `npm run sw:gen` và `npm run sw:check`.

---

## 5. Cấu trúc liên kết giữa các bài (Information Architecture & Link Graph)

### 5.1. Tái cấu trúc Sidebar ([docs/js/sidebar.js](file:///home/thebom/vision-therapy-webapp/docs/js/sidebar.js))
Gỡ bỏ sự lẫn lộn cũ (mục "Các Module Chuyên biệt" đang trộn ETDRS/OKN với game M06/M13). Thay bằng cây mục lục 4 tầng, khớp 1-1 với menu app:

1. **Bắt đầu nhanh**
   - `index.html` — Trung tâm Tài liệu (Chọn nhanh theo đối tượng)
   - `overview.html` — Tổng quan & Lưu hồ sơ khám (EMR)
   - `calibration.html` — Hiệu chuẩn Thẻ tín dụng, Khoảng cách & Kính Đỏ–Xanh
   - `shortcuts.html` — Phím tắt, Chuột & Remote TV
2. **27 Test Nhãn khoa (Phòng khám)** — chia 6 tiểu nhóm khớp `#menu-diagnostic`:
   - *2.1. Thị lực Nhìn xa (3):* `etdrs_va.html`, `snellen_va.html`, `far_va_unified.html`
   - *2.2. Thị lực Nhìn gần (2):* `near_va_logmar.html`, `near_npoint.html`
   - *2.3. Khúc xạ, Điều tiết & Hai mắt (5):* `astigmatism_dial.html`, `jcc_simulation.html`, `accommodation_test.html`, `worth4dot.html`, `dynamic_vergence.html`
   - *2.4. Võng mạc, Sắc giác & Thần kinh (10):* `amsler_grid.html`, `pelli_robson.html`, `ishihara_clinical_guide.html`, `hrr_color_vision.html`, `d15_clinical_guide.html` *(kèm link phụ lục `d15_color_vision.html`)*, `red_desat.html`, `okn_clinical_guide.html`, `duochrome_test.html`, `schober_test.html`, `maddox_grid.html`
   - *2.5. Nhi khoa (2):* `dynamic_fixation.html`, `hiding_heidi.html`
   - *2.6. Đo tự động — Auto (5):* `auto_distance_va.html`, `auto_near_va.html`, `auto_bcva_crowding.html`, `auto_contrast_e.html`, `auto_stereo_rds.html`
3. **Phác đồ Lâm sàng**
   - `amblyopia_protocol.html` — Phác đồ Nhược thị
   - `post_op_strabismus_protocol.html` — Phác đồ Hậu phẫu Lác
4. **13 Bài tập Huấn luyện (Therapeutic)**
   - `m01_catch.html` … `m13_convergence.html` (đưa `m13_convergence.html` về đúng danh sách M01–M13).

*(Gợi ý nhỏ cho `sidebar.js` + `docs.css`: cho phép thu gọn/mở rộng từng tiểu nhóm 2.1–2.6 bằng `<details open>` cho nhóm chứa bài đang xem, các nhóm khác gọn lại để sidebar 27+13 bài không quá dài trên màn hình nhỏ.)*

### 5.2. Trang đích `docs/index.html` — Lối vào theo 4 đối tượng
Bổ sung khối **"Bạn đang cần làm gì?"** ngay đầu [docs/index.html](file:///home/thebom/vision-therapy-webapp/docs/index.html) gồm 4 thẻ:
- **Phụ huynh kiểm tra mắt con tại nhà:** Hiệu chuẩn 30s → Combo 4 bài Auto (`auto_distance_va`, `auto_near_va`, `auto_contrast_e`, `auto_stereo_rds`) + Nhóm Nhi khoa (`hiding_heidi`, `dynamic_fixation`) + `amblyopia_protocol.html`.
- **KTV & Cử nhân khúc xạ đo kính hàng ngày:** `snellen_va` / `far_va_unified` / `etdrs_va` → `astigmatism_dial` → `jcc_simulation` → `duochrome_test` → `near_va_logmar` / `near_npoint` → `accommodation_test`.
- **Đánh giá Lác, Mỏi mắt & Thị giác Hai mắt:** `worth4dot` → `schober_test` / `maddox_grid` → `dynamic_vergence` → `auto_stereo_rds` → `post_op_strabismus_protocol.html`.
- **Sàng lọc Võng mạc, Sắc giác & Thần kinh:** `amsler_grid`, `pelli_robson`, `ishihara_clinical_guide` → `hrr_color_vision` → `d15_clinical_guide`, `red_desat`, `okn_clinical_guide`.

### 5.3. Ma trận liên kết chéo giữa 27 bài (6 Chuỗi Lâm Sàng)
Mỗi bài ở **Mục 6 (Bài liên quan & Bước tiếp theo)** bắt buộc liên kết theo đúng chuỗi lâm sàng mà nó thuộc về (3–5 link, có mô tả 1 dòng *vì sao nên mở bài đó*):

1. **Chuỗi A — Khúc xạ cơ bản (Xa → Loạn → Tinh chỉnh → Gần → Điều tiết):**
   - `snellen_va` ↔ `etdrs_va` ↔ `far_va_unified` (so sánh chọn bảng theo tuổi/mục đích)
   - Thị lực xa → `astigmatism_dial` → `jcc_simulation` → `duochrome_test`
   - Xong nhìn xa → `near_va_logmar` ↔ `near_npoint` → `accommodation_test`
2. **Chuỗi B — Nhược thị & Combo 4 bài tự động:**
   - `auto_distance_va` → `auto_near_va` → `auto_contrast_e` → `auto_stereo_rds` (đánh dấu rõ thứ tự 1/4 → 4/4 trong Combo Nhược thị)
   - `auto_bcva_crowding` ↔ `etdrs_va` ↔ `far_va_unified` (chế độ 1 chữ Crowding bars) ↔ `amblyopia_protocol.html` ↔ `m08_anticrowding.html`
   - `auto_stereo_rds` ↔ `worth4dot` ↔ `m05_rds.html`
3. **Chuỗi C — Nhi khoa (từ nhỏ đến lớn):**
   - `dynamic_fixation` (Cover Test / CSM) ↔ `hiding_heidi` (tương phản trẻ chưa biết nói) ↔ `okn_clinical_guide` (thị lực khách quan 0–24 tháng)
   - Khi trẻ lớn hơn (≥ 2.5–3 tuổi) → `far_va_unified` / `near_va_logmar` (chọn bộ hình LEA / Auckland / Chữ E)
   - `hiding_heidi` ↔ `pelli_robson` / `auto_contrast_e` (khi trẻ biết chữ/chữ E)
4. **Chuỗi D — Thị giác Hai mắt, Lác & Mỏi mắt (NSBVA / Hậu phẫu lác):**
   - `worth4dot` (có hợp thị hay ức chế?) → `schober_test` / `maddox_grid` (đo độ lác ẩn & AC/A) → `dynamic_vergence` (dự trữ hợp thị BI/BO) → `accommodation_test` (phân biệt rối loạn điều tiết vs quy tụ) → `auto_stereo_rds`
   - Liên kết sang phác đồ & bài tập: `post_op_strabismus_protocol.html`, `m01_catch.html`, `m02_align.html`, `m03_vergence.html`, `m06_divergence.html`, `m13_convergence.html`
5. **Chuỗi E — Sắc giác (Sàng lọc → Phân loại trục → Loại trừ bệnh lý mắc phải):**
   - `ishihara_clinical_guide` (sàng lọc nhanh Đỏ–Lục) ↔ `hrr_color_vision` (sàng lọc cả Xanh–Vàng & dùng cho trẻ nhỏ) → `d15_clinical_guide` (phân loại trục & đánh giá ảnh hưởng chức năng)
   - Nếu bất đối xứng OD ≠ OS hoặc trục Xanh–Vàng → link sang `red_desat`, `amsler_grid`, `pelli_robson`
6. **Chuỗi F — Võng mạc & Thần kinh Nhãn khoa:**
   - `amsler_grid` (hoàng điểm) ↔ `pelli_robson` (tương phản sớm) ↔ `hrr_color_vision` / `d15_clinical_guide`
   - `red_desat` (thần kinh thị giác) ↔ `ishihara_clinical_guide` (bất đối xứng OD/OS) ↔ `pelli_robson` ↔ `okn_clinical_guide` (vận nhãn thần kinh / vờ mù)

### 5.4. Liên kết nền tảng & chống trùng lặp
- Mọi bài có gate hiệu chuẩn hoặc dùng kính Đỏ–Xanh đều trỏ về `calibration.html` (thêm các anchor `#ppi`, `#color`, `#distance` vào [calibration.html](file:///home/thebom/vision-therapy-webapp/docs/calibration.html)).
- Mọi bài có nhiều phím tắt trỏ về `shortcuts.html`.
- Không giải thích lại quy trình "Bắt đầu khám → Lưu → In/PDF EMR" ở từng bài — chỉ ghi 1 dòng nhắc và trỏ về `overview.html`.

---

## 6. Spec tích hợp UI trong App: Link Docs góc dưới phải cạnh nút Lưu

### 6.1. Nguồn sự thật duy nhất (`VT_DOCS_HREF` trong `js/ui_helpers.js`)
Mở rộng `VT_DOCS_HREF` trong [ui_helpers.js](file:///home/thebom/vision-therapy-webapp/js/ui_helpers.js#L325-L333) để chứa đủ **27 key** cho 27 test (giữ nguyên 7 key cũ để không phá tương thích ngược), cộng thêm helper tra cứu theo `testId` (`getDocsHrefForTest(testId)`):
- Không hardcode đường dẫn `/docs/...` trực tiếp trong từng module (ngoại lệ duy nhất nếu cần là `maddox_grid_module.js` — xem mục 6.4).
- Mọi link đều mở **tab mới** (`target="_blank" rel="noopener"`) để **tuyệt đối không làm mất phiên khám hoặc trạng thái đo đang chạy**.
- Nhãn nút thống nhất toàn app: **`📖 Hướng dẫn`** (hoặc `📖 Tài liệu`, giữ 1 nhãn duy nhất cả 27 bài; khuyến nghị **`📖 Tài liệu`** để khớp sẵn với 25+ `data-test="*-doc-link"` hiện hữu và ngắn gọn trên màn 390×844).
- Kích thước chạm tối thiểu **44×44 px** (dùng sẵn `.vt-btn.vt-btn--ghost.vt-hud-bottom__docs`), không thêm `z-index` số cứng mới (dùng token `--z-hud` nếu cần neo vị trí).

### 6.2. Quy tắc đặt vị trí "ngay lúc test, góc dưới phải cạnh nút Lưu" cho 3 nhóm layout

#### Nhóm layout 1 — Màn đo có thanh đáy ngang & có nút Lưu ngay lúc test (8 bài)
Gồm: `etdrs_chart`, `near_npoint`, `retina_amsler`, `retina_pelli_robson`, `retina_ishihara`, `red_desat`, `duochrome_test`, `accommodation_test`.
- **Thiết kế:** đặt `renderVtDocsLink(...)` **cùng hàng hành động** (`.vt-hud-bottom__actions` hoặc nhóm nút phải) **ngay bên phải nút `.vt-btn--save`** (để mắt người dùng luôn thấy cặp `[Lưu kết quả] [📖 Tài liệu]` ở góc dưới bên phải).
- Không đẩy link docs xuống dòng footnote `.vt-hud-bottom__foot` tách biệt khỏi nút Lưu.
- Trên mobile `390×844`: cụm `[Lưu kết quả] [📖 Tài liệu]` giữ nguyên kề nhau trên cùng 1 hàng hoặc không vượt bề rộng viewport (`overflowX <= 2`).
- Lưu ý [retina_pelli_robson.js](file:///home/thebom/vision-therapy-webapp/modules/retina_pelli_robson.js) & [ui_kit.css](file:///home/thebom/vision-therapy-webapp/css/ui_kit.css#L6183-L6186): hiện `.pelli-shell--compact .pelli-doc-link { display: none; }` đang **ẩn mất link docs** trên màn hẹp! Phải bỏ ẩn để màn 390×844 vẫn bấm mở docs được (chỉ thu gọn nhãn thành `📖` nếu quá hẹp, giữ `aria-label="Tài liệu Pelli-Robson"`).

#### Nhóm layout 2 — Khuôn B Sidepanel phải có nút Lưu (6 bài)
Gồm: `worth4dot`, `astigmatism`, `astigmatism_jcc`, `dynamic_vergence`, `schober_test`, `maddox_grid`.
- **Thiết kế:** ở cuối sidepanel bên phải (góc dưới phải màn hình), đặt cùng một hàng ngang: `[Lưu kết quả] [📖 Tài liệu]` (`display: flex; align-items: center; gap: 8px`).
- Với `dynamic_vergence`: nút Lưu chỉ hiện khi xong 3 mốc, nên khi nút Lưu đang ẩn, nút `📖 Tài liệu` vẫn luôn hiện cố định ở góc dưới phải sidepanel; khi nút Lưu hiện ra, nó nằm ngay bên trái nút `📖 Tài liệu`.
- Với `schober_test`: hiện rõ ở góc dưới phải sidepanel trước và sau khi bấm "Bắt đầu test (ẩn giao diện)"; trong trạng thái `is-testing` chủ ý ẩn toàn bộ chrome để tránh định thị ngoại vi (giữ nguyên nguyên tắc lâm sàng).
- Với `neuro_okn`: hiện có 2 màn (Setup và Live). Ở cả màn Setup (cạnh `#oknx-save-btn`) lẫn thanh Live góc dưới phải (cạnh `#oknx-live-save`), đặt link `📖 Tài liệu` bằng `renderVtDocsLink` (thay hoặc bổ sung cho nút modal cũ để mở tab mới đồng nhất, không đứt kích thích OKN nếu mở trên màn phụ).

#### Nhóm layout 3 — Màn đang đo chưa có nút Lưu trên stage (12 bài)
Gồm: `snellen_chart`, `va_chart_unified` (Xa & Gần), 5 bài `auto_*`, `retina_hrr` (lúc làm bảng), `color_vision_d15` (lúc xếp nắp), `dynamic_fixation` (Phase 2), và **`hiding_heidi` (lúc đang đo)**.
- **Nguyên tắc 2 vị trí (lúc đang đo + lúc ra kết quả):**
  1. **Ngay lúc đang đo:** link `📖 Tài liệu` luôn hiện ở **góc dưới bên phải** của thanh dưới (`.vt-hud-bottom` / `.va-chart-toolbar` / `.d15-actions` / góc dưới phải stage).
  2. **Khi sang màn Kết quả (`.vt-result-page`):** đặt nút `📖 Tài liệu` **ngay bên phải nút `.vt-btn--save`** trong `.vt-result-page__actions` (cần bổ sung vào `renderAutoVaResultPage()` trong [ui_helpers.js](file:///home/thebom/vision-therapy-webapp/js/ui_helpers.js#L686-L732) tham số `docsHref` để cả 5 bài Auto đều tự có link docs cạnh nút Lưu ở trang Kết quả!).
- **Lưu ý đặc biệt cho `hiding_heidi.js` và `dynamic_fixation.js` (Phase 2):**
  - Hiện cả 2 bài chỉ có link docs ở trang Kết quả — **phải thêm link docs ngay trên màn đang đo** ở góc dưới bên phải, tông dịu (không chói/không thu hút ánh nhìn của trẻ hơn mặt cười Heidi hay icon động).
  - Bắt buộc xử lý chặn sự kiện click:
    - Ở [hiding_heidi.js](file:///home/thebom/vision-therapy-webapp/modules/hiding_heidi.js#L51-L63): thêm `'a, .vt-hud-bottom__docs'` vào `CLICK_IGNORE_SELECTOR` + `stopPropagation()` trên thẻ link để bấm mở tài liệu **không bị tính là trẻ nhìn ĐÚNG**.
    - Ở [dynamic_fixation.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_fixation.js#L631-L658): đặt nút link docs ở góc dưới phải (cạnh nút `Kết thúc` hoặc hàng điều khiển đáy), gọi `e.stopPropagation()` để không kích hoạt đổi icon/chấm điểm.
- **Lưu ý cho `retina_hrr.js`:** hiện chưa có link docs ở màn làm từng bảng (chỉ có ở pretest/kết quả) → thêm `renderVtDocsLink({ href: VT_DOCS_HREF.hrr })` ở góc dưới phải `.hrr-answer-panel` lúc đang đo, và ngay cạnh nút Lưu ở màn Kết quả.

### 6.3. Cảnh báo Vùng cấm sửa (`AGENTS.md`)
Hydrogen phải tuân thủ nghiêm ngặt mục **Vùng cấm sửa** trong `AGENTS.md`:
- **`modules/maddox_grid_module.js`**: tuyệt đối không sửa thang tiếp tuyến, công thức AC/A, canvas. Việc thay đúng 1 dòng `href="/docs/overview.html"` → `href="/docs/maddox_grid.html"` (dòng 288) phải được **xin duyệt riêng** trước khi commit và ghi rõ lý do + kết quả test regression Maddox.
- **`modules/va_chart_unified.js`, `modules/snellen_chart.js`, `modules/etdrs_chart.js`, `modules/auto_*_va.js`**: chỉ cập nhật tham số `docsHref` / vị trí nút docs trong toolbar/HUD — **tuyệt đối không chạm** kích thước optotype, màu sắc, `getOptotypeSize()`, hay logic tính điểm.
- **`css/ui_kit.css` & `css/style.css`**: không đổi token `--vt-*` và thang `--z-*`; không thêm `z-index` số cứng mới.

---

## 7. Kế hoạch triển khai theo 4 đợt cho Hydrogen

- **Đợt 1 — Nền móng + Hiding Heidi + Nhóm Nhi khoa & Auto (8 bài):**
  - Mở rộng CSS dùng chung trong [docs/css/docs.css](file:///home/thebom/vision-therapy-webapp/docs/css/docs.css) (`.doc-facts`, `.doc-figure`, `.doc-callout`, `.doc-related`, `.doc-pro-notes`).
  - Mở rộng `VT_DOCS_HREF` + thêm `docsHref` cho `renderAutoVaResultPage()` trong [js/ui_helpers.js](file:///home/thebom/vision-therapy-webapp/js/ui_helpers.js).
  - Cập nhật `sw.js` xử lý `/docs/img/` qua cache runtime (không đưa ảnh vào `PRECACHE_APP_SHELL`).
  - Viết mới **Hiding Heidi (`docs/hiding_heidi.html`)** làm bài mẫu chuẩn (kèm ảnh chụp thật từ app) + gắn link góc dưới phải lúc đo và lúc kết quả trong `hiding_heidi.js`.
  - Viết mới `dynamic_fixation.html` + 5 bài Auto (`auto_distance_va`, `auto_near_va`, `auto_bcva_crowding`, `auto_contrast_e`, `auto_stereo_rds`) + gắn link chuẩn.
- **Đợt 2 — Nhóm Thị lực Xa/Gần & Khúc xạ (8 bài):**
  - Viết mới: `snellen_va`, `far_va_unified`, `near_va_logmar`, `near_npoint`, `astigmatism_dial`, `jcc_simulation`, `duochrome_test`, `accommodation_test`.
  - Chuẩn hóa + bổ sung ảnh cho `etdrs_va.html`.
  - Gắn link góc dưới phải cạnh nút Lưu cho các module tương ứng.
- **Đợt 3 — Nhóm Hai mắt, Võng mạc & Thần kinh (7 bài mới):**
  - Viết mới: `worth4dot`, `dynamic_vergence`, `schober_test`, `maddox_grid` *(xin duyệt riêng trước khi chạm `maddox_grid_module.js`)*, `amsler_grid`, `pelli_robson`, `red_desat`.
  - Gắn link góc dưới phải cạnh nút Lưu (nhớ bỏ quy tắc ẩn `.pelli-doc-link` trên màn hẹp).
- **Đợt 4 — Chuẩn hóa 4 bài cũ còn lại + Sidebar/Index + Audit toàn diện:**
  - Chuẩn hóa & rút gọn thân chính + thêm ảnh chụp app cho: `ishihara_clinical_guide.html`, `hrr_color_vision.html` (đưa về `docs.css` + `sidebar.js`), `d15_clinical_guide.html`, `okn_clinical_guide.html`.
  - Cập nhật [docs/js/sidebar.js](file:///home/thebom/vision-therapy-webapp/docs/js/sidebar.js), [docs/index.html](file:///home/thebom/vision-therapy-webapp/docs/index.html) và anchor trong [docs/calibration.html](file:///home/thebom/vision-therapy-webapp/docs/calibration.html).
  - Chạy `npm run sw:gen && npm run sw:check`, bổ sung kiểm tra 27/27 link docs vào `tests/run-ui-smoke.js`, chạy `npm run test:ui` và `npm run audit:ui` trên cả 1280×720 và 390×844.

---

## 8. Tiêu chí nghiệm thu (Definition of Done cho Hydrogen)

1. **Đủ 27/27 bài docs riêng** (bao gồm `docs/hiding_heidi.html`), không bài nào còn trỏ về `/docs/overview.html`.
2. **Mọi bài tuân thủ khung 7 mục**, dùng chung `docs/css/docs.css` + `docs/js/sidebar.js`, thân bài 500–850 từ, dễ hiểu với phụ huynh/KTV, thuật ngữ sâu nằm trong `<details>`.
3. **Mọi bài có 2–3 ảnh chụp trực tiếp từ app** (đúng font, không dữ liệu bệnh nhân thật, ≤ 120 KB/ảnh, `alt` + `figcaption` đầy đủ, không vỡ hình khi offline sau lần xem đầu).
4. **Liên kết nội bộ sạch 100%:** mọi link trong `sidebar.js`, `index.html`, khối Bài liên quan ở 27 bài và 27 link từ app trả HTTP 200 (0 link 404).
5. **Vị trí UI trong app đạt chuẩn:** khi mở từng bài trong 27 test, link `📖 Tài liệu` hiện **ngay lúc test**, nằm **góc dưới phải cạnh nút Lưu** (hoặc góc dưới phải cố định nếu màn đang đo chưa có nút Lưu, và cạnh nút Lưu ở màn Kết quả); bấm vào mở tab mới, không làm mất phiên đo và không kích hoạt nhầm thao tác Đúng/Sai trên Hiding Heidi / Định thị Nhi khoa.
6. **Cổng kiểm định xanh hoàn toàn:** `npm run sw:check`, `npm run test:ui`, `npm run audit:ui` (0 lỗi nghiêm trọng, 0 `z-index` cứng mới, không tràn ngang ở 390×844).

---

### Điểm cần bác sĩ/user xác nhận trước khi Hydrogen bắt đầu (nếu muốn chốt nhanh)
1. **Sửa 1 dòng `href` trong `modules/maddox_grid_module.js`:** xác nhận duyệt riêng cho phép đổi `/docs/overview.html` → `/docs/maddox_grid.html` (không đụng lưới/công thức AC/A).
2. **Nhãn nút trên app:** giữ **`📖 Tài liệu`** (đồng bộ với các module đã làm) hay đổi sang **`📖 Hướng dẫn`** (thân thiện hơn với phụ huynh)?
3. **5 bài docs cũ (`ETDRS`, `Ishihara`, `HRR`, `D-15`, `OKN`):** giữ nguyên phần nội dung sâu hiện có trong khối `<details>` mở rộng ở cuối trang (khuyến nghị) hay tách hoàn toàn thành 2 bản riêng?
