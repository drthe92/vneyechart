Dưới đây là báo cáo nghiên cứu, đối chiếu mã nguồn và kế hoạch chỉnh sửa chi tiết từ góc nhìn kiến trúc sư trưởng / reviewer (Neon). Báo cáo tuân thủ chế độ **chỉ đọc – nghiên cứu – lên plan**, không sửa file, không chạy lệnh shell và không tạo artifact.

---

# 1. NGHIÊN CỨU TEST HRR CHUẨN (HRR 4TH EDITION — RICHMOND PRODUCTS)

> **Nguyên tắc trung thực nguồn:** Các tài liệu thương mại của Richmond Products không công bố công khai bản vẽ kỹ thuật chi tiết từng milimet bán kính chấm hay công thức đóng gói ma trận chấm (đây là tài sản in ấn độc quyền). Do đó, mọi khẳng định dưới đây đều chỉ dẫn rõ từ **y văn công khai** hoặc **quan sát trực tiếp trên ảnh bảng sách** [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png); không bịa thông số không có nguồn.

### 1.1. Ma trận chấm, kích cỡ chấm và nền bảng
1. **Cấu trúc chấm đồng nhất giữa nền và ký hiệu (Spatial Camouflage):**
   - Trong thiết kế gốc **Hardy, Rand & Rittler (1954)** (*JOSA* & *AMA Arch Ophthalmol*, "H-R-R Polychromatic Plates") và bản tái thiết kế **HRR 4th Edition** (Richmond Products 2002; đánh giá bởi **Bailey, Neitz, Tait & Neitz, 2004**, *Visual Neuroscience* 21:431–436; **Dain, 2004**, *Clin Exp Optom* & *Visual Neuroscience*; **Cole, Lian & Lakkis, 2006**, *Clin Exp Optom* 89:73–80), toàn bộ bảng được cấu tạo từ **một ma trận các chấm tròn nhiều kích cỡ phân bố ngẫu nhiên**, phủ kín khung vuông.
   - **Chấm ký hiệu KHÔNG khác cỡ chấm nền và KHÔNG nằm trên lưới riêng.** Chấm ký hiệu chính là các chấm nằm trong ma trận chung đó, được in bằng mực sắc độ dọc theo đường nhầm lẫn (confusion line) thay vì mực xám trung tính.
   - Nguyên lý này cũng là nền tảng bắt buộc của mọi test giả đồng màu hiện đại, được công thức hóa rõ trong **Regan, Reffin & Mollon (1994)** (*Vision Research* 34:1279–1299 — nền tảng Cambridge Colour Test): cả vùng hình và vùng nền phải dùng **cùng phân bố kích thước chấm (spatial noise)** và **cùng dải biến thiên độ sáng ngẫu nhiên (luminance noise)** để người mất sắc giác không thể dùng manh mối biên dạng, kết cấu hạt hay độ sáng để đọc hình.
2. **Quan sát trực tiếp trên ảnh sách chuẩn [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png):**
   - **Nền khe giữa các chấm (substrate):** Là **nền giấy trắng sáng** (`~#FFFFFF`). Các chấm tách rời nhau rõ ràng, **không chồng lấn**, tạo mạng lưới khe trắng hẹp đều quanh mọi chấm.
   - **Đa dạng kích cỡ chấm (multi-scale packing):** Trộn đều khắp cả nền lẫn ký hiệu từ chấm lớn (ước ~4–5% cạnh bảng), chấm trung bình, chấm nhỏ cho đến các chấm rất nhỏ chèn kín vào khe hở giữa các chấm lớn. Cả chữ `X` (trên–phải) và chữ `O` (dưới–trái) đều chứa đầy đủ từ chấm lớn nhất tới chấm nhỏ nhất y hệt nền xám xung quanh.
   - **Nhiễu độ sáng (luminance noise):** Các chấm xám nền trải rộng từ xám rất đậm (charcoal) qua xám trung bình đến xám sáng; đồng thời các chấm màu hồng/tím của chữ `X` và `O` cũng trải đồng bộ từ tím đậm tới hồng nhạt.
3. **Kích thước vật lý & khoảng cách chuẩn:**
   - Theo hướng dẫn lâm sàng HRR 4th Edition và **Cole et al. (2006)** / **Bailey et al. (2004)**: khoảng cách đọc chuẩn **75 cm** dưới nguồn sáng chuẩn **CIE Illuminant C** (độ rọi ~100–650 lux). Khổ sách in thương mại khoảng 18 × 16 cm (bảng chấm vuông nằm bên trong trang, góc thị giác khoảng ~9°–10° tại 75 cm).

### 1.2. Cách tạo ký hiệu `○` / `✕` / `△`, màu sắc theo trục và vị trí góc phần tư
1. **Cách tạo hình và tỷ lệ ký hiệu:**
   - **Chỉ 3 hình học:** Tròn (`○`), Chữ thập/dấu nhân (`✕`), Tam giác (`△`); mỗi bảng có 0, 1 hoặc 2 hình nằm trong 4 góc phần tư (`TL`, `TR`, `BL`, `BR`) (**Hardy, Rand & Rittler 1954**; **Cole et al. 2006**).
   - **Quan sát trực tiếp trên [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png):**
     - **Chữ `O` (góc dưới–trái):** Là **vòng tròn RỖNG (hollow ring / outline)**, KHÔNG phải đĩa đặc. Phần ruột bên trong là các chấm xám nền. Đường kính ngoài rất lớn — chiếm gần trọn một góc phần tư (ước ~44–48% chiều rộng toàn bảng), bề dày nét vành khoảng 2–3 lớp chấm (~65–80 chấm màu nằm trong vành tròn).
     - **Chữ `X` (góc trên–phải):** Là **dấu nhân chéo 45° (`✕`)**, KHÔNG phải dấu cộng thẳng đứng (`+`). Chiều ngang/dọc chiếm ước ~38–42% chiều rộng bảng, mỗi cánh rộng khoảng 2 lớp chấm (~45–55 chấm màu).
     - **Hình tam giác (`△`):** Không xuất hiện trong ảnh [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png). Trong bộ sách HRR chuẩn, bệnh nhân được hướng dẫn gọi tên hoặc lần theo nét hình bằng cọ mềm; tam giác cũng mang kích thước lớn tương đương `O` và `X` ở mỗi góc phần tư (và theo tài liệu lâm sàng có thể xoay hướng ở một số bảng, tạo hình từ cùng ma trận chấm nền). *(Điểm rỗng viền vs đặc cho tam giác sẽ được đưa vào mục cần bác sĩ xác nhận trên mẫu thử ở phần 4.)*
2. **Màu sắc theo từng trục (Bailey et al. 2004; Dain 2004; Cole et al. 2006):**
   - **Demo (Plates 1–3):** Độ bão hòa cao, sắc độ tách xa các đường nhầm lẫn chính (kể cả người mù màu nặng vẫn đọc được để xác nhận hiểu luật chơi); Plate 4 là **bảng trống (Blank)** toàn chấm xám.
   - **Đỏ–Lục (Protan / Deutan — Screening 7–10, Diagnostic 11–20):** Các sắc độ nằm dọc đường nhầm lẫn Protan và Deutan đi qua điểm xám trung tính (thường thuộc dải đỏ–tím/hồng–tím và xanh lục–lam) với độ bão hòa tăng dần theo bậc Mild → Medium → Strong.
   - **Lam–Vàng (Tritan / Tetartan — Screening 5–6, Diagnostic 21–24):** Các sắc độ nằm dọc đường nhầm lẫn nón S đi qua điểm trung tính (dải tím–xanh lam và vàng–lục nhạt), độ bão hòa tăng dần từ Screening → Medium → Strong.

### 1.3. Điểm nào BẮT BUỘC về mặt chẩn đoán vs điểm nào là thẩm mỹ?

| Thành phần | Phân loại | Lý do khoa học / chẩn đoán |
| :--- | :---: | :--- |
| **Chấm ký hiệu CÙNG phân bố kích cỡ & kết cấu đóng gói với chấm nền** | **BẮT BUỘC (Sống còn)** | Nếu chấm ký hiệu nhỏ hơn, đều hơn hoặc xếp theo lưới riêng, người mù màu hoàn toàn vẫn đọc được hình bằng **tần số không gian / kết cấu (spatial-frequency & texture cue)** ngay cả trên ảnh đen trắng → **âm tính giả toàn phần** (Regan, Reffin & Mollon 1994). |
| **Nhiễu độ sáng ngẫu nhiên đồng bộ giữa chấm nền và chấm ký hiệu** | **BẮT BUỘC (Sống còn)** | Triệt tiêu manh mối độ sáng (luminance cue) do lệch gamma hoặc lệch nhạy sáng cá thể giữa nón L/M (Dain 2004; Regan et al. 1994). Không được gán độ sáng theo quy luật sọc lặp. |
| **Sắc độ chấm ký hiệu nằm đúng đường nhầm lẫn L/M/S từ điểm trung tính, không silent-clip** | **BẮT BUỘC (Sống còn)** | Xoay lệch góc đường nhầm lẫn sẽ làm mất khả năng phân tách Protan vs Deutan hoặc gây âm/dương tính giả (Bailey et al. 2004; Dain 2004). |
| **Kích thước ký hiệu đủ lớn (chiếm phần lớn góc phần tư) để chứa đủ chấm từ ma trận chung** | **BẮT BUỘC (Thực tế chẩn đoán)** | Nếu ký hiệu quá nhỏ (như `R=0.165` hiện tại), quá ít chấm rơi vào hình làm vỡ nhận dạng hình học ngay cả với người bình thường; đồng thời ký hiệu quá nhỏ dễ rơi vào vùng hoàng điểm trung tâm thiếu nón S (small-field tritanopia). |
| **Hình `✕` chéo 45° và `○` rỗng viền** | **Quan trọng (Chuẩn hóa hành vi & nhận diện)** | Đúng ký hiệu HRR chuẩn, khớp với nút bấm `✕`/`○` trên UI, giảm nhầm lẫn `○` đặc vs `△` đặc khi số lượng chấm vừa phải. |
| **Nền khe giữa các chấm màu trắng (`#FFFFFF`) vs xám trung tính (`#808080`)** | **Trung bình – Ảnh hưởng cảm nhận & ON/OFF pathway** | Trên sách in, giấy trắng giúp các chấm tách bạch, dễ gom hình (Gestalt grouping) mà không làm chấm xám `L*≈52` bị "chìm" vào nền `#808080`. Tuy nhiên, trên màn hình phát sáng, nền trắng diện tích lớn làm tăng tín hiệu đường OFF và hiệu ứng tương phản sáng đồng thời (simultaneous lightness contrast) — nên **chỉ đổi nền khe bên trong bảng canvas sang trắng/sáng**, còn **nền xung quanh trang (`.hrr-root`) giữ xám trung tính `#808080`** để duy trì thích nghi sáng võng mạc ổn định. |
| **Không chồng lấn chấm (khe trắng mảnh giữa chấm)** | **Thẩm mỹ + Hỗ trợ tách chấm** | Giúp chấm tròn sắc nét giống bảng in HRR, tránh tạo mảng bết màu hoặc biên giả ở vùng tiếp xúc giữa chấm màu và chấm xám. |

---

# 2. KIỂM TRA CODE HIỆN TẠI (ĐỐI CHIẾU TỪNG FILE & DÒNG)

### 2.1. [modules/color_hrr_engine.js](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js)
- **`LUMINANCE_LEVELS` ([L21](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L21)):** `[44, 52, 60, 68]`. Dải này hiện nằm khá gần mức sáng nền canvas `#808080` (`L* ≈ 53.6`), dẫn đến các chấm nền ở bậc `L* = 52` gần như tàng hình trên nền `#808080`.
- **`CHROMA_LEVELS` ([L32–L36](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L32-L36)):** `low: 0.60`, `medium: 0.75`, `strong: 0.90` (tính theo tỉ lệ phần gamut linear-RGB khả dụng ở từng `L*` qua `maxChromaDistance` [L259–L270](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L259-L270)). Logic toán học `computePlateColors` ([L295–L328](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L295-L328)) chặt chẽ, đúng sRGB từng mảnh, fail-fast `inGamut`.
- **`DEMO_SYMBOL_COLOR` ([L44–L48](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L44-L48)):** `#d91a99` (một màu phẳng duy nhất, không biến thiên độ sáng theo chấm ở Demo 1–3).
- **`DOT_RADIUS_CLASSES` ([L485](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L485)):** `[0.026, 0.034, 0.043, 0.052]`. Chỉ gồm các chấm cỡ trung bình–lớn; **thiếu hoàn toàn lớp chấm nhỏ lấp khe (`~0.012–0.020`)**.
- **`generateDotLayout` ([L494–L554](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L494-L554)):**
  - Dùng 1 vòng lặp chọn ngẫu nhiên `r` trong 4 bậc (`attempts = 40000`, `maxDots = 1200`). Vì không rải theo thứ tự từ chấm lớn xuống chấm nhỏ nên mật độ không tối ưu và còn nhiều khoảng hở lớn.
  - Dòng [L512](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L512): `const min = (r + d.r) * 0.97;` — **chủ động cho chấm chồng lấn 3%**, nhìn bết dính khác hẳn ảnh sách HRR.
- **`SYMBOL_RADIUS` ([L560](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L560)) & `SYMBOL_DOT_RADIUS` ([L566](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L566)):**
  - `SYMBOL_RADIUS = 0.165` → đường kính ký hiệu chỉ bằng `0.33 / 2.0 = 16.5%` chiều rộng bảng (nhỏ hơn ~2.4–2.8 lần so với ký hiệu trên ảnh sách HRR!). **Đây chính là nguyên nhân gốc** khiến bản trước đó tam giác chỉ hứng được 5 chấm nền.
  - `SYMBOL_DOT_RADIUS = 0.014` → nhỏ hơn chấm nền 1.9× đến 3.7×.
- **`generateSymbolDots` ([L578–L597](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L578-L597)) — ĐÂY LÀ NGUYÊN NHÂN PHÁ HỎNG CAMOUFLAGE:**
  - Sinh một **lưới so le đều tăm tắp (staggered regular grid)** với bước lưới cố định `spacing = dotRadius * 2.1 = 0.0294` và kích thước chấm đồng nhất `0.014`.
  - Gán độ sáng theo công thức tuần hoàn `luminanceIndex: (row * 2 + col) % LUMINANCE_LEVELS.length` ([L592](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L592)) tạo vân sọc chéo đều đặn thay vì nhiễu ngẫu nhiên.
- **`isPointInShape` ([L599–L623](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L599-L623)):**
  - `circle` ([L603–L605](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L603-L605)): đĩa tròn **đặc** (`dx² + dy² <= r²`), không phải vòng tròn rỗng.
  - `cross` ([L606–L610](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L606-L610)): **dấu cộng thẳng đứng `+`** (`|dx| <= arm || |dy| <= arm`), không phải dấu nhân chéo `✕` 45° như sách HRR và cũng lệch với glyph `✕` trên nút UI ([retina_hrr.js L68](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L68)).
  - `triangle` ([L611–L621](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js#L611-L621)): tam giác **đặc**, đỉnh `(0, -r)`, đáy `(-0.9r, 0.58r)` đến `(0.9r, 0.58r)` (trọng tâm lệch nhẹ lên trên `0.053r`).

### 2.2. [modules/retina_hrr.js](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js)
- **`QUAD_POS` ([L56–L61](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L56-L61)):** `TL: [-0.5, -0.5]`, `TR: [0.5, -0.5]`, `BL: [-0.5, 0.5]`, `BR: [0.5, 0.5]`. Tâm góc phần tư đặt chuẩn, khi tăng `SYMBOL_RADIUS` lên `~0.38` vẫn còn khoảng hở an toàn `0.12` tới cả biên bảng và trục tâm `(0, 0)`.
- **`injectStyle` ([L100, L115–L116](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L100-L116)):**
  - `.hrr-root`, `.hrr-canvas-wrap`, `.hrr-canvas` đều đặt `background: #808080`.
- **`_drawPlate` ([L479–L543](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L479-L543)):**
  - Tô nền canvas bằng `#808080` ([L494–L495](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L494-L495)).
  - Vòng lặp 1 ([L522–L528](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L522-L528)): vẽ chấm xám từ `layout.points`, nhưng **khoét bỏ** các chấm có tâm rơi vào ký hiệu (`if (insideSymbol(dot.x, dot.y)) continue;`).
  - Vòng lặp 2 ([L531–L542](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L531-L542)): vẽ đè lưới chấm mịn `generateSymbolDots(...)` vào chỗ vừa khoét. Vì chấm nền quanh viền lớn còn chấm trong ký hiệu siêu nhỏ và đều, nhìn trên [hrr-ref-app-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-app-20261209.png) thấy rõ một mảng chấm li ti đặc màu hồng nổi hẳn lên trên nền chấm to.

### 2.3. [tests/test-hrr-scoring.js](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js) và [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js)
1. **Trong [tests/test-hrr-scoring.js](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js):**
   - **Mục 4b ([L282–L308](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js#L282-L308)):** Đang khóa cứng kiến trúc sai: bắt buộc `E.SYMBOL_DOT_RADIUS / E.SYMBOL_RADIUS <= 0.10` và gọi `E.generateSymbolDots(...) >= 30`. Gate này phải **định nghĩa lại hoàn toàn** theo hướng đo số chấm rơi vào ký hiệu từ `generateDotLayout` + kiểm tính đồng nhất kích cỡ chấm (anti-texture-cue).
   - **Mục 4 ([L268–L279](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js#L268-L279)):** Dòng [L271](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js#L271) đang assert `E.isPointInShape(cx, cy, shape, cx, cy, 0.165)` phải `true` cho mọi `shape`. **Lưu ý kỹ thuật rất quan trọng:** khi `circle` (và `triangle` nếu chọn rỗng) đổi sang **viền rỗng (hollow)**, tâm `(cx, cy)` nằm trong lỗ rỗng màu xám nên `isPointInShape(cx, cy, ...)` sẽ trả `false`! Test mục 4 cần cập nhật để kiểm điểm trên nét hình (`true`) và lỗ rỗng trung tâm (`false`) tương ứng.
2. **Trong [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js):**
   - **[L5273–L5294](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5273-L5294):** Trùng lặp gate `SYMBOL_DOT_RADIUS / SYMBOL_RADIUS <= 0.10` và `generateSymbolDots` → cần cập nhật khớp unit test.
   - **[L5405](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5405):** Kiểm tra chấm phủ kín 4 góc bằng cách đếm pixel có `|r-128|+|g-128|+|b-128| > 6` (hardcode nền `#808080`!). Nếu đổi nền canvas sang trắng `#ffffff`, phải đổi mốc so sánh thành `255` (nền trắng), nếu không check sẽ sai ý nghĩa.
   - **[L5480](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5480) & [L5812](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5812):** Quét saturation pixel ký hiệu Sàng lọc #7 ở 1920 và 390 đang **hardcode bán kính quét `const r = 0.165 * (W / 2);`**! Khi vòng tròn đổi sang rỗng với `R_out = 0.38`, `R_in ≈ 0.21–0.22`, đĩa quét bán kính `0.165` sẽ **lọt thỏm vào lỗ rỗng xám ở giữa vòng tròn** và báo `maxSat = 0` (FAIL giả)! Bắt buộc phải sửa vòng quét sang bán kính `SYMBOL_RADIUS` (hoặc quét toàn bộ góc phần tư).

### 2.4. [specs_md/SPEC-HRR.md](file:///home/thebom/vision-therapy-webapp/specs_md/SPEC-HRR.md) và [docs/hrr_color_vision.html](file:///home/thebom/vision-therapy-webapp/docs/hrr_color_vision.html)
- **[specs_md/SPEC-HRR.md](file:///home/thebom/vision-therapy-webapp/specs_md/SPEC-HRR.md):**
  - [L112](file:///home/thebom/vision-therapy-webapp/specs_md/SPEC-HRR.md#L112) và [L260–L264](file:///home/thebom/vision-therapy-webapp/specs_md/SPEC-HRR.md#L260-L264) mô tả **ĐÚNG** theo nguyên lý HRR: *"Toàn bộ bảng gồm các chấm tròn nhiều kích cỡ phân bố ngẫu nhiên... tránh viền biên lộ hình"*.
  - Tuy nhiên [L147](file:///home/thebom/vision-therapy-webapp/specs_md/SPEC-HRR.md#L147) ghi *"bán kính ký hiệu 0.165"* và không tách rõ nền khe giấy trắng trong bảng vs nền xám `#808080` bao ngoài → cần cập nhật lại theo thiết kế mới.
- **[docs/hrr_color_vision.html](file:///home/thebom/vision-therapy-webapp/docs/hrr_color_vision.html):**
  - **[L56](file:///home/thebom/vision-therapy-webapp/docs/hrr_color_vision.html#L56)** hiện ghi: *"Vùng ký hiệu dùng lưới chấm riêng mịn hơn và nhỏ hơn chấm nền, nhờ vậy viền hình tròn / chữ thập / tam giác sắc nét hơn..."* — **mâu thuẫn trực tiếp với nguyên lý HRR chuẩn** và chính `SPEC-HRR.md` L112! Bắt buộc phải sửa lại ở Giai đoạn 2 sau khi bác sĩ duyệt mẫu hình mới.

---

# 3. ĐỐI CHIẾU APP HIỆN TẠI VS SÁCH HRR & PHÂN LOẠI MỨC ĐỘ NGHIÊM TRỌNG

Kiểm chứng trực tiếp 3 quan sát sơ bộ `(a)`, `(b)`, `(c)` và bổ sung 3 phát hiện mới `(d)`, `(e)`, `(f)` từ việc đọc ảnh [hrr-ref-app-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-app-20261209.png), [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png) và mã nguồn:

| # | Điểm đối chiếu | Sách HRR chuẩn | App hiện tại (`f318d39`) | Mức độ nghiêm trọng | Ảnh hưởng lâm sàng |
| :---: | :--- | :--- | :--- | :---: | :--- |
| **(a)** | **Chấm ký hiệu vs chấm nền** *(xác nhận quan sát sơ bộ)* | **Cùng 1 ma trận chấm, cùng phân bố cỡ chấm**, chỉ khác màu sắc dọc đường nhầm lẫn. | Lưới lục giác đều riêng (`generateSymbolDots`), chấm li ti đồng nhất `r=0.014` (nhỏ hơn nền 2–3.7×), độ sáng lặp theo chu kỳ `(row*2+col)%4`. | **NGHIÊM TRỌNG (CRITICAL — PHÁ HỎNG CHẨN ĐOÁN)** | Lộ hình 100% qua manh mối kích thước chấm & kết cấu ngay cả trên ảnh đen trắng → **bệnh nhân mù màu nặng vẫn đọc đúng (âm tính giả toàn phần)**. |
| **(b)** | **Màu nền bảng (khe giữa chấm)** *(xác nhận quan sát sơ bộ)* | Nền giấy **trắng sáng** (`~#FFFFFF`) giữa các chấm; chấm tách bạch rõ ràng. | Nền canvas **xám `#808080`** (`L*≈53.6`), trùng đúng với nền workspace và gần trùng bậc chấm `L*=52`. | **TRUNG BÌNH – CAO (Ảnh hưởng độ rõ & tương phản sáng)** | Làm chấm xám `L*=52` bị "chìm" vào nền, hình kém tách bạch, cảm quan khác xa bảng HRR. Tuy nhiên cần phân tách: **nền khe trong canvas đổi sang trắng/trắng ngà**, còn **nền xung quanh `.hrr-root` vẫn nên giữ `#808080`** để giữ thích nghi sáng võng mạc và khớp thang 8 bậc xám tiền kiểm. |
| **(c)** | **Phân bố cỡ chấm & chồng lấn toàn bảng** *(xác nhận quan sát sơ bộ)* | Đủ cỡ từ lớn → vừa → nhỏ → rất nhỏ lấp khe, phân bố đều khắp bảng, **không chồng lấn**. | Chỉ 4 cỡ lớn `0.026–0.052` rải 1 lượt ngẫu nhiên; **chồng lấn 3%** (`* 0.97`), thiếu hoàn toàn chấm nhỏ lấp khe. | **CAO (Ảnh hưởng trực tiếp độ rõ hình khi dùng ma trận chung)** | Khi bỏ lưới chấm mịn riêng, nếu giữ `DOT_RADIUS_CLASSES` cũ thì chấm quá thưa và quá to để tạo biên cong/góc nhọn của `○`, `✕`, `△` mượt mà. Bắt buộc nâng cấp packing đa cỡ nhiều tầng (large → tiny) và bỏ chồng lấn. |
| **(d)** | **Kích thước ký hiệu trong góc phần tư** *(phát hiện mới)* | Ký hiệu **rất lớn**, chiếm gần trọn góc phần tư (`R ≈ 0.38–0.44`, tức ~38–46% chiều rộng bảng). | `SYMBOL_RADIUS = 0.165` (chỉ ~16.5% chiều rộng bảng, nhỏ hơn ~2.5×). | **CAO (Nguyên nhân gốc của lỗi 5 chấm & ảnh hưởng chẩn đoán)** | Quá nhỏ nên không thể hứng đủ chấm từ ma trận chung (gây lỗi tam giác 5 chấm ở bản trước), đồng thời diện tích tích phân sắc giác nhỏ hơn chuẩn HRR. |
| **(e)** | **Kiểu hình học `○`, `✕`, `△`** *(phát hiện mới)* | `○` là **vòng tròn rỗng (outline)**, `✕` là **dấu nhân chéo 45°**, `△` cỡ lớn đồng tỷ lệ nét. | `○` là **đĩa đặc**, `cross` là **dấu cộng thẳng `+`**, `△` là **tam giác đặc**. | **TRUNG BÌNH – CAO** | Dấu `+` lệch hẳn cả sách HRR lẫn nút `✕` trên chính giao diện app; đĩa tròn đặc vs tam giác đặc ở mật độ chấm vừa phải dễ bị mờ góc gây nhầm lẫn hơn so với nét rỗng (`○` rỗng vs `△` rỗng/đặc). |
| **(f)** | **Dải độ sáng `L*` & Demo đơn sắc** *(phát hiện mới)* | Chấm xám nền & chấm màu trên sách có dải sáng rộng (từ đậm charcoal tới sáng nhạt). | `LUMINANCE_LEVELS = [44, 52, 60, 68]` hơi hẹp; Demo 1–3 dùng 1 mã `#d91a99` phẳng (không nhiễu sáng). | **THẤP – TRUNG BÌNH (Cần bác sĩ quyết)** | `L*=[44,52,60,68]` đang bảo đảm `inGamut` + `saturation≥0.30` + `ΔE2000≥10` cho toàn bộ 3 trục. **Không tự ý đổi ngưỡng màu/L\*** trong vòng này khi chưa có xác nhận của bác sĩ. |

---

# 4. CÁC ĐIỂM CẦN BÁC SĨ QUYẾT TRƯỚC / KHI DUYỆT MẪU HÌNH

Không tự ý thay đổi ngưỡng màu hay thông số lâm sàng chưa chốt; đề nghị bác sĩ lưu ý 4 điểm sau khi xem ảnh mẫu ở Giai đoạn 1:

1. **Giữ nguyên `CHROMA_LEVELS` và `LUMINANCE_LEVELS` (`[44, 52, 60, 68]`):**
   - **Mặc định Giai đoạn 1:** **GIỮ NGUYÊN 100%** `CHROMA_LEVELS` (`0.60 / 0.75 / 0.90`), `LUMINANCE_LEVELS` (`[44, 52, 60, 68]`), ma trận LMS/sRGB và ngưỡng cổng màu (`saturation ≥ 0.30`, `ΔE2000 ≥ 10`).
   - **Lưu ý cần bác sĩ quyết sau khi xem ảnh mẫu:** Khi nền khe trong canvas đổi từ `#808080` sang trắng `#ffffff`, hiệu ứng tương phản sáng đồng thời (simultaneous lightness contrast) có thể khiến chấm `L*=68` trông sáng hơn nhẹ và chấm `L*=44` trông đậm hơn nhẹ; ngoài ra dải xám `[44..68]` sẽ hơi hẹp hơn độ tương phản xám đậm–nhạt của sách in (trên sách ước từ `~32` đến `~76`). Nếu khi xem mẫu ảnh bác sĩ thấy các chấm xám cần đậm/sáng đa dạng hơn giống sách, ta sẽ tính toán riêng dải `L*` mới (có kiểm nghiệm lại `inGamut`, `saturation`, `ΔE2000`) trong một bước tách biệt.
2. **Màu nền khe bên trong bảng canvas (`#ffffff` vs `#f5f5f5`) và nền xung quanh (`.hrr-root`):**
   - **Khuyến nghị của Neon:** Đổi nền khe bên trong canvas sang **trắng `#ffffff`** (giống giấy bảng HRR), **giữ nguyên `.hrr-root` màu xám trung tính `#808080`** để ổn định thích nghi sáng võng mạc và không phá vỡ bài tiền kiểm thang 8 bậc xám trên `#808080` trong [modules/color_pretest_helper.js](file:///home/thebom/vision-therapy-webapp/modules/color_pretest_helper.js#L46-L56). Cần bác sĩ duyệt xem nền trắng tinh `#ffffff` trên màn hình phòng khám có bị chói hay nên dùng trắng dịu `#f7f7f7`.
3. **Hình tam giác (`△`): viền rỗng (outline) hay đặc?**
   - Với `SYMBOL_RADIUS = 0.38`, `○` chắc chắn là **vòng tròn rỗng** và `✕` chắc chắn là **dấu nhân chéo 45°** (khớp ảnh sách [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png)).
   - Với `△` (ngoại tiếp `R_tri ≈ 0.42`, trọng tâm tại tâm góc phần tư): làm **tam giác viền rỗng** (bề dày nét `~0.135`, lỗ rỗng giữa chứa ~8–12 chấm xám) giúp đồng nhất phong cách nét với `○` và `✕`. Tuy nhiên trên màn hình nhỏ 390×844 cần bác sĩ nhìn trực tiếp ảnh mẫu để quyết định giữa **tam giác viền rỗng** (khuyến nghị) hay tăng/giảm bề dày nét.
4. **Bảng Demo 1–3 (`DEMO_SYMBOL_COLOR = '#d91a99'`):**
   - Hiện giữ nguyên màu `#d91a99` (saturation 0.88, cách xa cả 3 trục nhầm lẫn ≥48°). Khi chấm ký hiệu Demo dùng chung ma trận chấm cỡ lớn–nhỏ, bác sĩ xem thử một sắc độ phẳng `#d91a99` đã đủ tự nhiên hay muốn tạo 4 bậc sáng cùng hue magenta để giống sách hơn (lưu ý: đổi thành 4 bậc sáng sẽ cần kiểm lại điều kiện `saturation ≥ 0.60` ở bậc sáng cao nhất).

---

# 5. PLAN CHI TIẾT CHO OPENCODE (TÁCH RÕ 2 GIAI ĐOẠN)

## GIAI ĐOẠN 1 — CHỈNH THỂ HIỆN THEO CHUẨN SÁCH HRR & XUẤT MẪU HÌNH DUYỆT BẰNG MẮT
*(Mục tiêu: sửa phần sinh chấm & vẽ hình, chưa động vào full test suite và chưa chốt commit cuối cho đến khi bác sĩ duyệt ảnh mẫu.)*

### 5.1. [modules/color_hrr_engine.js](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js)

1. **Cập nhật kích thước & đóng gói ma trận chấm chung (`DOT_RADIUS_CLASSES`, `generateDotLayout`):**
   - **Thay đổi hằng số bán kính chấm (hệ tọa độ `[-1, 1]²`, cạnh = `2.0`):**
     - Từ `[0.026, 0.034, 0.043, 0.052]` (4 bậc lớn, thiếu chấm lấp khe)
     - Sang **4 bậc đa tỷ lệ giảm dần (multi-scale)** khớp tỷ lệ trực quan trên ảnh sách [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png):
       - `DOT_RADIUS_CLASSES = Object.freeze([0.044, 0.032, 0.021, 0.013])`
       - *(Cơ sở tỷ lệ từ ảnh sách: đường kính chấm lớn nhất ~4.4% cạnh bảng, chấm trung bình ~3.2% và ~2.1%, chấm nhỏ lấp khe ~1.3% cạnh bảng; ở màn hình mobile 390px với canvas ~335px, `r=0.013` tương ứng đường kính ~4.4 CSS px — vẫn sắc nét hoàn toàn, không vỡ pixel.)*
     - **Khe tách chấm (không chồng lấn):** đặt `DOT_GAP = 0.005` (tương đương ~1.0–1.5 CSS px ở bảng 400–550 px). Điều kiện va chạm đổi từ `const min = (r + d.r) * 0.97;` sang:
       - `const min = r + d.r + DOT_GAP;`
       - Nhờ vậy mọi chấm tròn tách bạch hoàn toàn trên nền trắng, không dính bết vào nhau.
   - **Đổi thuật toán `generateDotLayout` sang rải nhiều lượt từ lớn xuống nhỏ (Multi-pass Poisson-disc):**
     - Lượt 0: giữ 4 chấm neo góc (không chồng biên trắng trống ở 4 góc bảng, dùng lớp bán kính trung bình–lớn).
     - Lượt 1 (`r = 0.044`): quota ~110–130 chấm (mục tiêu phủ ~18% diện tích bằng chấm lớn, phân bố ngẫu nhiên đều).
     - Lượt 2 (`r = 0.032`): quota ~180–210 chấm (lấp khoảng trống giữa chấm lớn).
     - Lượt 3 (`r = 0.021`): quota ~340–400 chấm.
     - Lượt 4 (`r = 0.013`): chạy đến khi bão hòa (quota ~600–750 chấm, tổng `maxDots` tăng từ `1200` lên `1600`, `attempts` phân bổ hợp lý theo từng lượt — tổng ~45,000–60,000 lượt thử với spatial hash grid nên chỉ tốn ~5–15 ms trên trình duyệt).
     - **Mật độ đạt được (tính toán hình học):** Tổng cộng khoảng **1.000–1.300 chấm** trên diện tích `4.0` đơn vị² (`~250–325 chấm / đơn vị²`, độ phủ diện tích chấm ~58–64%, khe trắng ~36–42% — rất sát mật độ trên ảnh sách).
     - Mỗi chấm đều mang `luminanceIndex = Math.floor(rng() * LUMINANCE_LEVELS.length)` ngẫu nhiên độc lập — dùng chung cho cả nền và ký hiệu.

2. **Cập nhật kích thước & hình dạng ký hiệu (`SYMBOL_RADIUS`, `isPointInShape`):**
   - **Tăng `SYMBOL_RADIUS`:** từ `0.165` → **`0.38`** (trong `[-1, 1]²`, đường kính ký hiệu = `0.76 / 2.0 = 38%` cạnh bảng; sát tỷ lệ ~38–46% trên ảnh sách).
     - Kiểm tra lề an toàn với `QUAD_POS = (±0.5, ±0.5)`:
       - Khoảng cách tới biên ngoài `±1.0`: `1.0 - (0.5 + 0.38) = 0.12` (6% cạnh bảng).
       - Khoảng cách tới trục giữa `0`: `0.5 - 0.38 = 0.12` → hai ký hiệu ở 2 góc phần tư kề nhau luôn cách nhau ít nhất `0.24` (12% cạnh bảng), không bao giờ chạm nhau và không dính tâm `(0, 0)`.
   - **Cập nhật `isPointInShape(px, py, shape, cx, cy, radius = SYMBOL_RADIUS)`:**
     - **`circle` (vòng tròn RỖNG — khớp chữ `O` ảnh sách):**
       - `R_out = radius` (`0.38`), `R_in = radius * 0.56` (`0.213`), bề dày nét `w = 0.167` (~2–3 lớp chấm).
       - Điều kiện: `dist2 <= R_out * R_out && dist2 >= R_in * R_in`.
       - Diện tích nét: `π(0.38² - 0.213²) ≈ 0.311` đơn vị² → kỳ vọng **~78–100 chấm** rơi vào vành tròn từ chính `generateDotLayout`!
     - **`cross` (dấu nhân chéo 45° `✕` — khớp chữ `X` ảnh sách & glyph UI):**
       - Xoay tọa độ tương đối `(dx, dy)` góc 45°: `u = (dx + dy) * Math.SQRT1_2`, `v = (dx - dy) * Math.SQRT1_2`.
       - Nửa chiều dài cánh `halfLen = radius * 1.12` (`0.426`), nửa bề dày nét `halfArm = radius * 0.22` (`0.084` → bề dày nét `0.168`, bằng đúng bề dày nét vòng tròn `O`!).
       - Kiểm tra hộp bao sau xoay: đỉnh xa nhất có `|dx|, |dy| = (0.426 + 0.084) / √2 ≈ 0.361 <= 0.38` (nằm gọn tuyệt đối trong góc phần tư!).
       - Điều kiện: `(Math.abs(u) <= halfLen && Math.abs(v) <= halfArm) || (Math.abs(v) <= halfLen && Math.abs(u) <= halfArm)`.
       - Diện tích nét: `≈ 0.258` đơn vị² → kỳ vọng **~65–84 chấm** rơi vào chữ `✕` từ chính `generateDotLayout`!
     - **`triangle` (tam giác đều VIỀN RỖNG `△` — đồng nhất phong cách nét với `○` và `✕`):**
       - Tam giác đều ngoài với bán kính ngoại tiếp `R_out = radius * 1.10` (`0.418`), **trọng tâm đặt đúng tại `(cx, cy)`** để tránh lệch centroid:
         - Đỉnh trên `(0, -R_out)`, hai đỉnh đáy `(±R_out * √3 / 2, +R_out / 2)` → `|dx| ≤ 0.362`, `y ∈ [-0.418, +0.209]`, vẫn giữ khoảng hở `≥ 0.082` tới biên và `≥ 0.29` tới tâm bảng!
       - Tam giác đều lỗ rỗng bên trong đồng tâm với bán kính ngoại tiếp `R_in = R_out - stroke / 0.5` — cụ thể với bề dày nét vuông góc cạnh `w ≈ 0.125` (khoảng 2 lớp chấm): do bán kính nội tiếp tam giác đều `r_in = R / 2`, ta có `r_in_outer = 0.209`, trừ bề dày nét `w = 0.125` → `r_in_inner = 0.084` → `R_in = 0.168` (`0.402 * R_out`).
       - Điều kiện: nằm trong tam giác ngoài AND **không** nằm trong tam giác trong.
       - Diện tích nét: `A_outer - A_inner = 0.227 - 0.037 = 0.190` đơn vị² → kỳ vọng **~48–62 chấm** màu tạo khung tam giác, cùng ~9–12 chấm xám bên trong lỗ rỗng!
       - *(Ghi chú: sử dụng helper nội bộ `pointInEquilateralTriangle(dx, dy, R)` sạch, chính xác, không còn lệch trọng tâm như bản cũ.)*

3. **Xử lý `generateSymbolDots` và `SYMBOL_DOT_RADIUS`:**
   - **Không dùng `generateSymbolDots` và `SYMBOL_DOT_RADIUS` trong luồng vẽ bảng nữa.**
   - Thêm hàm thuần **`classifyPlateDots(layoutPoints, symbols, quadPos, radius = SYMBOL_RADIUS)`** trả về `{ symbolDots: Map<symbolIndex, Dot[]>, backgroundDots: Dot[] }` (hoặc gắn chỉ số `symbolIndex` cho từng chấm). Hàm này dùng chung cho cả `_drawPlate()` (UI) và unit test (Node) để đảm bảo 100% logic phân loại nền/ký hiệu là nguồn chân lý duy nhất.
   - Ở Giai đoạn 1 (trước khi sửa test ở Giai đoạn 2), tạm giữ hoặc đánh dấu deprecated `generateSymbolDots` / `SYMBOL_DOT_RADIUS` trong khi xuất ảnh mẫu duyệt; đến Giai đoạn 2 thì **xóa sạch** `generateSymbolDots` và `SYMBOL_DOT_RADIUS` để không ai vô tình gọi lại cơ chế phá camouflage.

4. **NHỮNG THÀNH PHẦN GIỮ NGUYÊN TUYỆT ĐỐI trong [modules/color_hrr_engine.js](file:///home/thebom/vision-therapy-webapp/modules/color_hrr_engine.js):**
   - Toàn bộ ma trận màu `M_SRGB_TO_XYZ`, `M_XYZ_TO_LMS`, `invert3`, `srgbDecode`, `srgbEncode`, `lstarToY`, `yToLstar`, `inGamut`, `confusionDirection`, `computePlateColors`.
   - `CHROMA_LEVELS` (`0.60 / 0.75 / 0.90`), `LUMINANCE_LEVELS` (`[44, 52, 60, 68]`), `DEMO_SYMBOL_COLOR` (`#d91a99`).
   - Cấu trúc 24 bảng `HRR_PLATES`, `generatePlateStructure`, `buildSessionPlates`.
   - Toàn bộ hàm chấm điểm `scoreHrrSession`, `describeHrrResult`, nhãn tiếng Việt và `HRR_DISCLAIMER`.

---

### 5.2. [modules/retina_hrr.js](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js)

1. **`injectStyle()` ([L100, L115–L116](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L100-L116)):**
   - `.hrr-root`: **GIỮ NGUYÊN** `background: #808080;` (nền trung tính bao quanh workspace & tiền kiểm).
   - `.hrr-canvas-wrap` và `.hrr-canvas`: đổi `background: #808080;` → **`background: #ffffff;`** (nền giấy trắng của bảng HRR; không thêm `box-shadow` màu hay CSS filter).
2. **`_drawPlate()` ([L479–L543](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L479-L543)):**
   - Đổi `c.fillStyle = '#808080';` ([L494](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L494)) → **`c.fillStyle = '#ffffff';`** (tô nền khe trắng giữa các chấm).
   - **Bỏ hoàn toàn** vòng lặp khoét lỗ `if (insideSymbol(dot.x, dot.y)) continue;` ([L523](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L523)) và vòng lặp vẽ đè `generateSymbolDots` ([L531–L542](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js#L531-L542)).
   - Thay bằng **1 vòng lặp duy nhất** trên `layout.points`:
     - Tìm ký hiệu đầu tiên `matched = symbols.find((s) => isPointInShape(dot.x, dot.y, s.shape, s.pos[0], s.pos[1], SYMBOL_RADIUS))`.
     - Nếu `matched`:
       - `fill = matched.axis === 'demo' ? demoFill : matched.colorSet.levels[dot.luminanceIndex].target.hex`.
     - Nếu không (`background`):
       - `fill = neutralSet.levels[dot.luminanceIndex].background.hex`.
     - Vẽ chấm tại `(half + dot.x * half, half + dot.y * half)` với đúng bán kính `Math.max(1, dot.r * half)`.
     - **Bảo đảm tuyệt đối:** Vị trí `(x, y)`, bán kính `r` và bậc sáng `luminanceIndex` của mọi chấm hoàn toàn độc lập với việc chấm đó thuộc nền hay thuộc ký hiệu → khi chuyển sang thang xám (hoặc dưới mắt người mù màu theo đúng trục), ký hiệu **biến mất hoàn toàn không tì vết**.
3. **NHỮNG THÀNH PHẦN GIỮ NGUYÊN TUYỆT ĐỐI trong [modules/retina_hrr.js](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js):**
   - `QUAD_POS`, `_plateSize()` (cạnh bảng mục tiêu 10° góc thị giác), `ColorPretestWizard`, Color-Safety Guard, branching `DEMO → SCREENING → DIAGNOSTIC_RG/BY`, giao diện trả lời Clinician Mode & Direct Mode (thứ tự chọn hình trước → góc sau), bàn phím/GS10, tính bất đối xứng OD/OS, lưu EMR và payload `hrr_data`.

---

### 5.3. Xuất bộ ảnh mẫu duyệt bằng mắt (Tiêu chí nghiệm thu Giai đoạn 1)

Sau khi sửa xong 2 file trên, OpenCode chạy script chụp màn hình Playwright (bật đủ `LD_LIBRARY_PATH`, `FONTCONFIG_PATH`, `FONTCONFIG_FILE` theo [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md)) trên app chạy cục bộ, cố định 1 seed rõ ràng sao cho các ảnh mẫu bao phủ đủ cả 3 hình `○`, `✕`, `△`, và xuất **7 file ảnh mẫu** vào `tests/artifacts/` để bác sĩ kiểm tra trực quan:

| File ảnh xuất ra | Nội dung hiển thị | Viewport | Mục đích bác sĩ duyệt |
| :--- | :--- | :---: | :--- |
| `tests/artifacts/hrr-std-demo-1920.png` | Bảng Demo (1–3; khuyến nghị chụp bảng thể hiện rõ hình dạng cơ bản `○`/`✕`/`△` trên nền trắng) | `1920×1080` | Kiểm cảm quan tổng thể so với [hrr-ref-book-20261209.png](file:///home/thebom/agy-reviews/hrr-ref-book-20261209.png): cỡ chấm, khe trắng, cỡ hình trong góc phần tư. |
| `tests/artifacts/hrr-std-demo-390.png` | Cùng bảng Demo ở màn hình điện thoại | `390×844` | Kiểm độ sắc nét chấm nhỏ `r=0.013` và bố cục mobile. |
| `tests/artifacts/hrr-std-rg-1920.png` | 1 bảng Chẩn đoán Đỏ–Lục (ví dụ **Plate 16 — Medium** hoặc **Plate 11 — Mild**, chứa đủ 2 ký hiệu Protan + Deutan khác hình nhau) | `1920×1080` | Duyệt độ rõ hình + màu sắc trục Đỏ–Lục trên nền khe trắng (đặc biệt kiểm xem `L*=68` có bị nhạt không). |
| `tests/artifacts/hrr-std-rg-390.png` | Cùng bảng Chẩn đoán Đỏ–Lục ở mobile | `390×844` | Duyệt khả năng đọc hình R-G trên màn nhỏ. |
| `tests/artifacts/hrr-std-by-1920.png` | 1 bảng Chẩn đoán Lam–Vàng (ví dụ **Plate 21 — Medium**, 2 ký hiệu Tritan) | `1920×1080` | Duyệt độ rõ hình + màu sắc trục Lam–Vàng trên nền khe trắng (kiểm riêng xem vàng–lục trên nền trắng có bị chìm không!). |
| `tests/artifacts/hrr-std-by-390.png` | Cùng bảng Chẩn đoán Lam–Vàng ở mobile | `390×844` | Duyệt khả năng đọc hình B-Y trên màn nhỏ. |
| `tests/artifacts/hrr-std-rg-grayscale-1920.png` | **Ảnh đối chứng thang xám (grayscale)** cắt từ canvas của bảng Chẩn đoán Đỏ–Lục ở trên | `1920×1080` | **Bằng chứng camouflage:** Bác sĩ nhìn bằng mắt thường xác nhận khi mất màu, **không còn thấy bóng dáng hình dạng hay mảng chấm mịn** (khắc phục triệt để lỗi chí mạng ở `f318d39`). |

> **CỔNG DỪNG BẮT BUỘC GIỮA GIAI ĐOẠN 1 VÀ GIAI ĐOẠN 2:**
> OpenCode gửi 7 ảnh `tests/artifacts/hrr-std-*.png` cho bác sĩ xem trực tiếp. Chỉ khi bác sĩ xác nhận OK (hình dạng giống chuẩn HRR, đọc rõ `○`/`✕`/`△`, màu R-G và B-Y ổn trên nền trắng, ảnh grayscale tàng hình tốt) — hoặc sau khi tinh chỉnh thêm thông số theo góp ý của bác sĩ (như bề dày nét tam giác hay dải `L*`) — mới chuyển sang Giai đoạn 2.

---

## GIAI ĐOẠN 2 — CẬP NHẬT GATE KIỂM CHỨNG, UNIT/SMOKE TEST, DOCS & CHẠY FULL SUITE
*(Chỉ thực hiện SAU KHI bác sĩ duyệt mẫu hình ở Giai đoạn 1.)*

### 5.4. Định nghĩa lại Gate độ rõ ký hiệu & chống lộ kết cấu trong [tests/test-hrr-scoring.js](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js)

Thay thế hoàn toàn Mục 4b cũ ([L282–L308](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js#L282-L308)) — vốn ép dùng lưới chấm mịn riêng — bằng **3 cổng kiểm chứng mới dựa trên nguyên lý giả đồng màu HRR**:

1. **Cổng 4b-1 — Độ phủ chấm từ ma trận chung (Legibility Gate):**
   - Trên 10 seed khác nhau × 3 hình (`circle`, `cross`, `triangle`) × 4 góc phần tư (`TL`, `TR`, `BL`, `BR`):
   - Lấy chấm trực tiếp từ `E.generateDotLayout({ seed })` lọc qua `E.isPointInShape(...)`.
   - Yêu cầu: **Mọi trường hợp (min across 120 tổ hợp) phải có ≥ 35 chấm/ký hiệu** (với thiết kế mục tiêu đạt ~48–95 chấm/ký hiệu; chặn đứng hồi quy "tam giác 5 chấm").
2. **Cổng 4b-2 — Đồng nhất kích cỡ & chống lộ kết cấu (Camouflage Integrity Gate):**
   - Không còn tồn tại `generateSymbolDots` / `SYMBOL_DOT_RADIUS` tách riêng.
   - **Không chồng lấn:** Với mọi cặp chấm `(i, j)` trong `generateDotLayout`, khoảng cách tâm `hypot(dx, dy) >= d_i.r + d_j.r` (có khe trắng `> 0`).
   - **Đồng nhất cỡ chấm nền vs ký hiệu:** Trên 10 seed gộp lại, bán kính trung bình chấm nằm trong ký hiệu `mean(r_sym)` phải nằm trong khoảng **±15%** so với bán kính trung bình chấm nền `mean(r_bg)`, VÀ trong vùng ký hiệu phải xuất hiện **ít nhất 3/4 bậc bán kính** (chứng minh chấm ký hiệu đa cỡ y hệt nền, không bao giờ quay lại lưới chấm li ti một cỡ).
   - **Đủ biến thiên độ sáng:** Chấm trong mỗi ký hiệu xuất hiện đủ các bậc `LUMINANCE_LEVELS` (ngẫu nhiên, không đơn điệu).
3. **Cổng 4b-3 — Hình học chuẩn HRR (Hollow `○`/`△` & Diagonal `✕`):**
   - Cập nhật Mục 4 ([L268–L280](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js#L268-L280)):
     - Tâm bảng `(0, 0)` luôn nằm **ngoài** mọi ký hiệu ở cả 4 góc phần tư.
     - `circle`: tâm `(cx, cy)` nằm **ngoài** nét hình (`false` — xác nhận vòng tròn rỗng); điểm trên vành `(cx + 0.78*R, cy)` nằm **trong** nét hình (`true`).
     - `cross`: tâm `(cx, cy)` nằm **trong** hình (`true`); điểm trên đường chéo `(cx + 0.20, cy + 0.20)` và `(cx + 0.20, cy - 0.20)` nằm **trong** hình (`true`); điểm trên trục thẳng đứng ngoài giao tâm `(cx, cy + 0.30)` nằm **ngoài** hình (`false` — xác nhận là `✕` chéo 45°, không phải `+`).
     - `triangle`: kiểm đúng theo quyết định đã chốt ở Giai đoạn 1 (nếu rỗng: tâm `(cx, cy)` là `false`, trung điểm cạnh là `true`; nếu đặc: tâm là `true`).
   - Kiểm tra phạm vi: mọi chấm thuộc ký hiệu đều nằm gọn trong đúng góc phần tư của nó (không vượt qua trục `x = 0` hay `y = 0`).
4. **Cổng màu (Mục 3 & 3b) & Ma trận chấm điểm (Mục 5):** **GIỮ NGUYÊN 100%** (trừ trường hợp bác sĩ chủ động chốt đổi `LUMINANCE_LEVELS` sau Giai đoạn 1).

### 5.5. Cập nhật [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js)

Sửa đúng 3 chỗ bị gắn chặt với cách vẽ cũ (giữ nguyên toàn bộ kiểm tra luồng khám, Color-Safety Guard, EMR, bất đối xứng OD/OS và responsive 390×844):
1. **[L5273–L5294](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5273-L5294):** Thay gate gọi `generateSymbolDots` / `SYMBOL_DOT_RADIUS` bằng gate mới đo số chấm từ `generateDotLayout` rơi vào mỗi hình ≥ 35 và tỷ lệ bán kính trung bình ký hiệu/nền gần 1.0 (±15%).
2. **[L5405](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5405):** Cập nhật check phủ kín 4 góc: vì nền canvas đã chuyển sang trắng `#ffffff` (`255, 255, 255`), đổi phép so sánh `Math.abs(px[i] - 128)` thành `Math.abs(px[i] - 255) + Math.abs(px[i + 1] - 255) + Math.abs(px[i + 2] - 255) > 12` để đo đúng mật độ chấm phủ 4 góc trên nền trắng.
3. **[L5480](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5480) & [L5812](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js#L5812):** Thay `const r = 0.165 * (W / 2);` bằng bán kính thực `const r = 0.42 * (W / 2);` (hoặc import `SYMBOL_RADIUS` và quét toàn vùng ký hiệu) để không bị quét trúng lỗ rỗng xám bên trong vòng tròn `○` ở cả 1920×1080 và 390×844. Đồng thời kiểm tra thêm màu nền khe thực tế trên canvas là sáng (`#ffffff`) và tỷ lệ pixel màu hợp lệ.

### 5.6. Đồng bộ tài liệu & Service Worker
1. **[docs/hrr_color_vision.html](file:///home/thebom/vision-therapy-webapp/docs/hrr_color_vision.html) ([L51–L58](file:///home/thebom/vision-therapy-webapp/docs/hrr_color_vision.html#L51-L58)):** Sửa dòng [L56](file:///home/thebom/vision-therapy-webapp/docs/hrr_color_vision.html#L56) — xóa bỏ câu mô tả lưới chấm mịn riêng; viết lại đúng bản chất: chấm ký hiệu và chấm nền dùng chung một ma trận chấm tròn nhiều kích cỡ, không chồng lấn, đặt trên nền sáng, cùng nhiễu độ sáng ngẫu nhiên để triệt tiêu cả manh mối độ sáng lẫn manh mối kết cấu.
2. **[specs_md/SPEC-HRR.md](file:///home/thebom/vision-therapy-webapp/specs_md/SPEC-HRR.md) ([L112, L147](file:///home/thebom/vision-therapy-webapp/specs_md/SPEC-HRR.md#L112-L147)):** Cập nhật thông số `SYMBOL_RADIUS = 0.38`, hình `○` rỗng / `✕` chéo 45° / `△`, nền khe bảng `#ffffff` trong surround `#808080`.
3. **[sw.js](file:///home/thebom/vision-therapy-webapp/sw.js):** Tăng phiên bản `CACHE_NAME` khi hoàn tất để PWA trên thiết bị phòng khám không dính bản cũ.

### 5.7. Thứ tự chạy kiểm thử bắt buộc cuối Giai đoạn 2
Chạy đầy đủ với biến môi trường thư viện & fontconfig theo [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md):
1. `npm run test:unit` (chạy [tests/test-hrr-scoring.js](file:///home/thebom/vision-therapy-webapp/tests/test-hrr-scoring.js) và `test-d15-scoring.js`) — bắt buộc 100% PASS.
2. `npm run test:ui` (chạy [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js)) — bắt buộc 100% PASS, kiểm tra lại các artifact mới (`hrr-shape-demo-1920.png`, `hrr-screening-1920.png`, `hrr-shape-diagnostic-1920.png`, `hrr-390.png`, `hrr-screening-390.png`, `hrr-shape-diagnostic-390.png`).
3. `npm run audit:ui` (chạy [tests/audit-all.js](file:///home/thebom/vision-therapy-webapp/tests/audit-all.js)) — 0 lỗi nghiêm trọng trên 32 bài chẩn đoán + 13 game + asset + responsive 1280/1920/390.
4. Xóa các ảnh tạm không cần giữ (hoặc giữ bộ ảnh nghiệm thu trong `tests/artifacts/` không commit ảnh rác vào repo tùy `.gitignore`), rồi mới commit.
