# TÀI LIỆU LÂM SÀNG & HƯỚNG DẪN THỰC HIỆN: ĐO BIÊN ĐỘ HỢP THỊ ĐỘNG (DYNAMIC FUSIONAL VERGENCE)

> **Cảnh báo lâm sàng:** Đây là **công cụ hỗ trợ sàng lọc và theo dõi lâm sàng trên màn hình**, **không thay thế** đo biên độ hợp thị chuẩn bằng lăng kính xoay **Risley (phoropter)** hoặc **thanh lăng kính (prism bar)** trong không gian tự do. Kết quả phụ thuộc trực tiếp vào độ chính xác hiệu chuẩn kích thước (`px/mm`), khoảng cách thực tế (**40 cm**), mức độ khử xuyên âm của kính đỏ–xanh và kích thước mục tiêu hiển thị.

---

## 1. Nguyên lý quang học – sinh lý & so sánh với các nghiệm pháp hai mắt khác

### 1.1. Hợp thị động (Dynamic Fusional Vergence) là gì?
- **Hợp thị (Binocular Fusion)** gồm hai thành phần: **hợp thị cảm giác** (*sensory fusion* — vỏ não thị giác chập hình từ hai võng mạc thành một cảm nhận đơn nhất) và **hợp thị vận động** (*motor fusion* — phản xạ điều khiển các cơ vận nhãn xoay trục thị giác sao cho ảnh luôn rơi vào hai điểm võng mạc tương ứng, chủ yếu vùng hoàng điểm).
- **Hợp thị động (Fusional Vergence / Dự trữ hợp thị — Fusional Reserves)** là khả năng hai mắt **chủ động hội tụ (quy tụ) hoặc phân kỳ** để duy trì thị giác đơn hai mắt trước nhu cầu lăng kính tăng dần liên tục:
  - **Lăng kính đáy ngoài — BO (Base-Out):** dịch chuyển ảnh về phía mũi của từng mắt → buộc hai mắt **quy tụ (hội tụ)** → đánh giá **hợp thị quy tụ dương (PFV — Positive Fusional Vergence)**.
  - **Lăng kính đáy trong — BI (Base-In):** dịch chuyển ảnh về phía thái dương của từng mắt → buộc hai mắt **phân kỳ** → đánh giá **hợp thị phân kỳ âm (NFV — Negative Fusional Vergence)**.
- **Ba mốc sinh lý khi tăng dần nhu cầu lăng kính** (Scheiman & Wick):
  1. **Điểm Nhòe (Blur):** giới hạn tối đa của **hợp thị thuần** (*pure fusional vergence*). Vượt quá mốc này, mắt phải huy động **điều tiết** (qua liên kết **AC/A**) để giữ hình không tách đôi, khiến ảnh mất nét nhưng vẫn còn là 1 hình.
  2. **Điểm Vỡ / Tách (Break):** giới hạn tối đa của **tổng biên độ hợp thị** (hợp thị thuần + hợp thị điều tiết). Vượt mốc này, dung hợp bị phá vỡ → xuất hiện **song thị** (hoặc **ức chế** làm mất một hình).
  3. **Điểm Phục hồi (Recovery):** mức lăng kính khi giảm ngược trở lại mà phản xạ hợp thị vận động đủ sức **tái gộp** hai hình thành một.

### 1.2. Cơ chế thực thi trong ứng dụng
Trong [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L1-L87):
- **Tách thị trường bằng thuật toán trừ màu anaglyph trên nền trắng (`#FFFFFF`):** sử dụng quy ước **Mắt phải (OD) đeo kính Đỏ** nhìn cột chữ màu **Lục lam** (`#4DFFFF`), **Mắt trái (OS) đeo kính Xanh/Lục lam** nhìn cột chữ màu **Đỏ** (`#FF4D4D`), chồng bằng `mix-blend-mode: multiply` để tạo khóa dung hợp màu xám đậm khi hai ảnh trùng khớp ở `0Δ`.
- **Quang học tách dịch chuyển:** theo định nghĩa lăng kính ($1\Delta$ = độ lệch 10 mm ở 1 m), tổng độ lệch ngang giữa hai lớp là $s = \Delta \times 10 \times d\text{ (m)}$ (mm), chia đôi `s/2` tịnh tiến ngược chiều cho hai mắt. Ở **0,4 m**, mỗi **1Δ tương đương 4 mm** tổng độ lệch (2 mm mỗi kênh).
  - Chế độ **BO**: ảnh của OD dịch sang trái (phía mũi OD), ảnh của OS dịch sang phải (phía mũi OS) → kích thích **quy tụ**.
  - Chế độ **BI**: ngược chiều → kích thích **phân kỳ**.

### 1.3. Phân biệt Hợp thị động với Hợp thị tĩnh, Schober và Maddox

| Nghiệm pháp | Trạng thái hợp thị | Bản chất đo lường | Câu hỏi lâm sàng trả lời |
| :--- | :--- | :--- | :--- |
| **Hợp thị động** (`dynamic-vergence`) | Duy trì dung hợp dưới áp lực lăng kính tăng/giảm dần | Đo **dự trữ / biên độ bù trừ** (PFV BO & NFV BI: Blur/Break/Recovery) | Hai mắt có đủ sức **gồng bù trừ** khi nhìn gần lâu hay không? |
| **Hợp thị tĩnh — Worth 4 Dot** (`binocular`) | Quan sát tĩnh, không tăng áp lực lăng kính | Định tính **hợp thị phẳng**, **song thị**, hay **ức chế** một mắt | Tại thời điểm khám, hai mắt có đang dùng chung hay bị ức chế? |
| **Schober Test** (`schober-heterophoria`) | **Phân ly hoàn toàn** (chữ thập đỏ vs vòng tròn xanh — không có hình giống nhau để gộp) | Đo **độ lác ẩn (heterophoria)** ngang & đứng (Δ) | Khi phá vỡ hợp thị, mắt lệch ở vị trí nghỉ bao nhiêu? |
| **Maddox Grid** (`maddox-grid`) | **Phân ly hoàn toàn** (đèn chấm vs vạch Maddox) | Đo **độ lác ẩn** và tính tỷ số **AC/A** | Mắt lệch bao nhiêu và liên kết điều tiết–quy tụ có cân bằng không? |

> **Nguyên tắc phối hợp:** Schober/Maddox cho biết **nhu cầu lệch (phoria)**, còn Hợp thị động cho biết **năng lực bù trừ (vergence reserve)**. Phải đọc đồng thời cả hai (ví dụ theo **tiêu chuẩn Sheard**) để quyết định có triệu chứng hay cần tập thị giác/kính lăng kính.

---

## 2. Mục đích lâm sàng, Chỉ định & Chống chỉ định

### 2.1. Mục đích lâm sàng
- Định lượng **dự trữ hợp thị quy tụ (PFV — BO)** và **phân kỳ (NFV — BI)** ở cự ly gần (**40 cm**).
- Phân loại các rối loạn thị giác hai mắt không do lác rõ (*non-strabismic binocular vision anomalies*): **thiểu năng hội tụ (CI)**, **hội tụ quá mức (CE)**, **rối loạn hợp thị (FVD)**, **lác ẩn ngoài/trong mất bù**.
- Theo dõi đáp ứng điều trị trước và sau **huấn luyện thị giác (Vision Therapy)**, chỉnh kính cộng nhìn gần, hoặc chỉnh lăng kính.

### 2.2. Chỉ định chính
- **Nghi ngờ suy giảm biên độ hợp thị / thiểu năng hội tụ (CI):** mỏi mắt (asthenopia), đau đầu vùng trán–hốc mắt, nhòe chữ, nhảy dòng, buồn ngủ, mất tập trung hoặc nhìn đôi thoáng qua khi đọc sách / dùng máy tính > 15–30 phút.
- **Lác ẩn lớn trên cover test / Schober / Maddox** (đặc biệt exophoria gần ≥ 4–6Δ hoặc esophoria gần ≥ 2Δ) cần đánh giá khả năng bù trừ.
- **Cận thị mới chỉnh kính / tăng độ nhanh, viễn thị chưa chỉnh hoặc tiền lão thị / lão thị** có triệu chứng khó chịu khi nhìn gần (đánh giá tương tác điều tiết–quy tụ).
- **Theo dõi sau điều trị lác (phẫu thuật/lăng kính) hoặc sau điều trị nhược thị** khi thị lực hai mắt đã cân bằng hơn và có hợp thị cơ bản.
- **Bệnh nhân sau chấn động não / chấn thương sọ não nhẹ (mTBI)** có triệu chứng nhìn gần kém, chóng mặt thị giác.

### 2.3. Chống chỉ định & Lưu ý không nên thực hiện
- **Song thị hằng định (constant diplopia)** hoặc **lác rõ hằng định (constant manifest strabismus / tropia)** không có hợp thị ở cự ly 40 cm (không thể bắt đầu từ 1 hình hợp nhất ở `0Δ`).
- **Ức chế sâu một mắt** (Worth 4 Dot chỉ thấy 2 hoặc 3 hình ở cự ly gần): người bệnh sẽ chỉ thấy 1 cột chữ từ đầu đến cuối, không bao giờ tách đôi.
- **Thị lực chỉnh kính tối ưu (BCVA) một mắt quá kém** (không phân biệt rõ mục tiêu) hoặc bất đồng ảnh (aniseikonia) quá lớn cản trở dung hợp.
- **Trẻ quá nhỏ (thường < 5–6 tuổi) hoặc không đủ khả năng hợp tác / mô tả chủ quan** 3 cảm giác *nhòe – tách – gộp lại*.
- **Rối loạn sắc giác trục Đỏ–Lục nặng (đặc biệt Protanopia):** độ chói cảm nhận qua kính lọc đỏ giảm mạnh, có thể gây giả ức chế hoặc khó dung hợp trên bài test anaglyph.

---

## 3. Chuẩn bị khám & Lời giải thích mẫu cho người bệnh

### 3.1. Chuẩn bị thiết bị, môi trường & người bệnh
1. **Hiệu chuẩn kích thước vật lý (bắt buộc):** thực hiện **Hiệu chuẩn thẻ tín dụng (85,6 mm)** để app có `pxPerMm` chính xác (nếu chưa hiệu chuẩn, [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L387-L390) sẽ chặn bằng màn hình cảnh báo `⚠️ Yêu Cầu Hiệu Chuẩn`).
2. **Khoảng cách khám chuẩn: `40 cm (0,4 m)`:**
   - Trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L278), `dynamic-vergence` thuộc nhóm `NEAR` (tự áp `distanceNearM = 0.4 m` và hiện chip `Đo tại: 0.4 m` theo [DISTANCE_INDICATOR_IDS](file:///home/thebom/vision-therapy-webapp/js/main.js#L314)).
   - Đo thực tế bằng thước từ mặt phẳng kính của bệnh nhân đến màn hình **đúng 40 cm**; giữ đầu thẳng, mắt ngang tầm tâm cột chữ `E – T – V`, tránh cúi sát hoặc ngả ra sau.
3. **Kính đỏ–xanh (quy ước toàn app):**
   - **Mắt phải (OD): tròng ĐỎ — Mắt trái (OS): tròng XANH/LỤC LAM.**
   - Đeo kính đỏ–xanh **chồng lên kính thuốc điều chỉnh khúc xạ tối ưu nhìn gần** của bệnh nhân (không bỏ kính cận/loạn/lão khi đo).
   - **Hiệu chuẩn khử xuyên âm trước khi đo:** vào `Cài đặt phòng khám (⚙️)` → mục *Hiệu chuẩn màng lọc khử xuyên âm*, cho bệnh nhân nhắm từng mắt và chọn ô màu biến mất hoàn toàn qua tròng kính tương ứng (lưu ý: nếu đã mở bài test mới đổi màu, cần tải lại bài test vì app chưa live-refresh).
4. **Ánh sáng & màn hình:**
   - Ánh sáng phòng khám **dịu, đồng đều**, không rọi trực tiếp gây lóa lên nền trắng màn hình.
   - Tắt hoàn toàn **Night Shift / True Tone / Eye Comfort / lọc ánh sáng xanh** vì làm lệch phổ màu và tăng xuyên âm anaglyph.
5. **Mở phiên khám EMR:** bấm **Bắt đầu khám** và nhập/chọn hồ sơ bệnh nhân trước khi mở test để kết quả được lưu vào bệnh án.

### 3.2. Câu nói mẫu hướng dẫn người bệnh
- **Xác nhận dung hợp ban đầu ở `0Δ`:**
  > *"Anh/chị (hoặc con) đeo kính đỏ bên mắt phải, xanh bên mắt trái chồng lên kính thường dùng nhé. Nhìn thẳng vào 3 chữ E – T – V ở giữa màn hình. Hiện tại mình thấy **một** hàng chữ rõ hay **hai** hàng chữ?"*
  - Nếu thấy 1 hàng chữ màu xám đậm rõ → đủ điều kiện bắt đầu. Nếu ngay ở `0Δ` đã thấy 2 hàng chữ hoặc chỉ thấy màu đỏ/xanh nhạt → kiểm tra lại kính, xuyên âm, hoặc loại trừ lác rõ/ức chế.
- **Giải thích 3 mốc cần báo:**
  > *"Bây giờ tôi sẽ tăng dần độ lăng kính, chữ sẽ hơi khó nhìn dần. Anh/chị giữ thẳng đầu, cố gắng nhìn giữ cho chữ luôn rõ và là một hàng, rồi báo ngay cho tôi 3 thời điểm:*
  > 1. ***Nhòe (Blur):** ngay khi chữ bắt đầu mờ đi, không còn sắc nét dù cố nhìn rõ, nhưng **vẫn còn là 1 hàng chữ** → nói **'Nhòe'**.*
  > 2. ***Tách đôi (Break):** tiếp tục nhìn, ngay khi chữ tách ra thành **2 hàng chữ** (hoặc một hàng đột ngột biến mất) → nói **'Tách / Hai hình'**.*
  > 3. ***Gộp lại (Recovery):** sau đó tôi sẽ giảm dần lại, ngay khi 2 hàng chữ **nhập lại thành 1 hàng duy nhất** → nói **'Gộp / Một hình'**."*

---

## 4. Quy trình thực hiện từng bước (khớp giao diện ứng dụng hiện tại)

### 4.1. Mở bài test & nhận diện bảng điều khiển
1. Từ menu phòng khám ([index.html](file:///home/thebom/vision-therapy-webapp/index.html#L291-L299)), chọn **Hợp thị Động** (nằm trong nhóm cuối sidebar). Xác nhận ô **Khoảng cách: `0.4m`** ở góc trên sidebar phải và chip `Đo tại: 0.4 m`.
2. **Các nút & phím tắt thực tế trong [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L184-L224):**
   - `◀ Giảm Prism` / phím `←` / cuộn chuột xuống: **giảm `1Δ`**.
   - `Tăng Prism ▶` / phím `→` / cuộn chuột lên: **tăng `1Δ`**.
   - `[Space] Đổi: Đáy Ngoài (BO)` / `Đáy Trong (BI)`: đổi chiều lăng kính (màu đỏ = BO, màu xanh dương = BI).
   - `[Enter] Ghi nhận: Điểm Mờ` → tự chuyển nhãn lần lượt sang `Điểm Vỡ` → `Phục Hồi` → `Đã hoàn tất đo lường`.
   - `Lưu & Hoàn thành` (nút xanh lá, chỉ hiện sau khi chốt đủ 3 mốc) và `Làm lại từ đầu`.

### 4.2. Thứ tự đo chuẩn y văn: **ĐO BI TRƯỚC, BO SAU**
> **QUAN TRỌNG:** Khi mở bài test, ứng dụng **mặc định đang ở `BO` (Đáy Ngoài)** ([dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L53)). Theo chuẩn lâm sàng (**Scheiman & Wick**), **BẮT BUỘC bấm `[Space]` chuyển sang `BI` (Đáy Trong — Phân kỳ) để đo BI trước, sau đó mới đo BO (Đáy Ngoài — Quy tụ)**. Đo BO trước gây thích nghi hội tụ (*vergence adaptation*), làm tụt giả tạo kết quả BI đo ngay sau đó.

### 4.3. Các bước đo chi tiết cho từng hướng
- **Bước 1 — Đo hướng BI (Đáy Trong / Phân kỳ) trước:**
  1. Xác nhận nút đổi hướng đang hiển thị **`Đáy Trong (BI)`** (chữ xanh dương) và giá trị lăng kính **`0Δ`**.
  2. Tăng lăng kính đều đặn với tốc độ khuyến nghị **~1–2Δ/giây** (bấm `→` hoặc cuộn chuột lên từng nấc `1Δ`).
  3. Khi bệnh nhân báo chữ bắt đầu mờ nhưng vẫn là 1 hàng → bấm **`[Enter]` (Ghi nhận: Điểm Mờ)**.
     - *Lưu ý thao tác thực tế:* nếu bệnh nhân **không thấy nhòe** mà tách đôi luôn, ứng dụng hiện **không có nút bỏ qua mốc Blur**; KTV tạm bấm `[Enter]` ngay tại mốc tách đôi (hoặc `0Δ`) rồi ghi chú rõ **"Không có Blur (X)"** vào hồ sơ để tránh đọc nhầm.
  4. Tiếp tục tăng lăng kính đều tay cho đến khi bệnh nhân báo thấy **2 hàng chữ tách rời** (hoặc 1 hàng biến mất hoàn toàn — ghi nhận nghi ức chế) → bấm **`[Enter]` (Ghi nhận: Điểm Vỡ)**.
  5. **Vượt quá điểm vỡ thêm `2–4Δ`** để bảo đảm hai mắt đã hoàn toàn phá vỡ dung hợp, sau đó **giảm dần lăng kính `1–2Δ/giây`** (bấm `←` hoặc cuộn chuột xuống) cho đến khi bệnh nhân báo **2 hàng gộp lại thành 1 hàng duy nhất** → bấm **`[Enter]` (Ghi nhận: Phục Hồi)**.
  6. Bấm **`Lưu & Hoàn thành`** (nút màu xanh lá). App sẽ ghi kết quả hướng BI vào phiên khám và tự reset các mốc về trống.
  7. **TUYỆT ĐỐI KHÔNG bấm `[Space]` đổi hướng trước khi bấm `Lưu & Hoàn thành`** (vì lỗi code hiện tại không reset các mốc khi bấm `[Space]`, sẽ làm gán nhầm số liệu BI thành BO — xem Mục 10).

- **Bước 2 — Nghỉ ngắn & đo hướng BO (Đáy Ngoài / Quy tụ):**
  1. Cho bệnh nhân thả lỏng mắt nhìn ra xa khoảng **15–30 giây** rồi nhìn lại mục tiêu ở 40 cm.
  2. Bấm **`[Space]`** chuyển sang **`Đáy Ngoài (BO)`** (chữ đỏ), kiểm tra lăng kính ở **`0Δ`** và 3 ô kết quả đang là `--`.
  3. Thực hiện tăng lăng kính (`1–2Δ/giây`) → ghi **Điểm Mờ** (`Enter`) → tiếp tục tăng → ghi **Điểm Vỡ** (`Enter`) → vượt thêm `2–4Δ` → giảm dần (`1–2Δ/giây`) → ghi **Phục Hồi** (`Enter`).
  4. Bấm **`Lưu & Hoàn thành`** để lưu lượt đo BO.

### 4.4. Số lần đo mỗi hướng & Tiêu chuẩn dừng
- **Số lần đo:** thực hiện **1 lượt đo chuẩn** cho mỗi hướng sau khi đã hướng dẫn rõ (có thể chạy nháp 5–10 giây để trẻ hiểu khái niệm tách/gộp). Nếu bệnh nhân lúng túng, báo bất nhất hoặc kết quả giảm bất thường, cho nghỉ **30–60 giây** rồi **đo lặp lại tối đa 1 lần nữa** (không đo lặp quá nhiều lần liên tiếp gây mệt cơ và vergence adaptation).
- **Khi nào dừng tăng lăng kính:**
  1. Bệnh nhân đã báo **Break** (tách 2 hình) → vượt thêm `2–4Δ` rồi quay lại đo **Recovery**.
  2. Bệnh nhân báo **một hàng chữ đột ngột biến mất** (ức chế một mắt) → dừng tăng, ghi nhận vị trí mất hình như giới hạn dung hợp và ghi chú *ức chế*.
  3. Bệnh nhân **đau nhức mắt, buồn nôn, chóng mặt, chảy nước mắt**.
  4. **Giới hạn hình học màn hình:** dừng ngay khi một trong hai cột chữ **chạm mép trái màn hình hoặc bắt đầu bị thanh sidebar phải (rộng 320 px) che khuất** (app hiện chưa có trần prism tối đa — cần ghi nhận `> XΔ` tại giới hạn màn hình).

---

## 5. Cách đọc kết quả & Bảng giá trị bình thường

> **Lưu ý về ứng dụng:** Trong mã nguồn hiện tại ([dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js), [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L857-L1165)), ứng dụng **chưa cài đặt ngưỡng tự động đánh giá bình thường/bất thường** (cột nhận định trong báo cáo trả về `—`). Bác sĩ đối chiếu trực tiếp với bảng y văn dưới đây.

### 5.1. Bảng giá trị bình thường theo y văn chuẩn

| Nhóm đối tượng / Phương pháp | Nguồn y văn | Cự ly | BI — Phân kỳ (NFV): Blur / Break / Rec (Δ) | BO — Quy tụ (PFV): Blur / Break / Rec (Δ) |
| :--- | :--- | :--- | :--- | :--- |
| **Người lớn — Smooth vergence (Risley / phoropter)** *(tham chiếu chính cho bước 1Δ)* | **Morgan (1944)**; trích lại trong **Scheiman & Wick (2014, 2020)** | **Gần 40 cm** | **13 ± 4 / 21 ± 4 / 13 ± 5** *(khoảng ±1 SD: 9–17 / 17–25 / 8–18)* | **17 ± 5 / 21 ± 6 / 11 ± 7** *(khoảng ±1 SD: 12–22 / 15–27 / 4–18)* |
| **Người lớn — Step vergence (Thanh lăng kính, không gian tự do)** | **Scheiman & Wick (2014, 2020)** | **Gần 40 cm** | **X / 13 ± 6 / 10 ± 5** *(không đánh giá Blur)* | **X / 19 ± 9 / 14 ± 7** *(hoặc tới 25–35Δ ở một số nghiên cứu prism bar)* |
| **Trẻ em 6 tuổi — Step vergence (Thanh lăng kính)** | **Scheiman et al. (1989)** (*J Am Optom Assoc*) | **Gần 40 cm** | **X / 12 ± 5 / 7 ± 4** | **X / 16 ± 6 / 11 ± 4** |
| **Trẻ em 7–12 tuổi — Step vergence (Thanh lăng kính)** | **Scheiman et al. (1989)** (*J Am Optom Assoc*) | **Gần 40 cm** | **X / 12 ± 5 / 7 ± 4** | **X / 23 ± 8 / 16 ± 6** |
| **Trẻ em 6–12 tuổi — Smooth vergence (Risley)** | **Jiménez et al. (2004)** (*Ophthalmic Physiol Opt*) | **Gần 40 cm** | **11 ± 3 / 14 ± 4 / 9 ± 3** | **15 ± 5 / 21 ± 6 / 13 ± 5** |
| **Người lớn — Smooth vergence (đối chiếu nhìn xa)** | **Morgan (1944)**; **Scheiman & Wick** | **Xa 6 m** | **X / 7 ± 3 / 4 ± 2** *(không có Blur sinh lý)* | **9 ± 4 / 19 ± 8 / 10 ± 4** |
| **Trẻ em 7–12 tuổi — Step vergence (đối chiếu nhìn xa)** | **Scheiman et al. (1989)** | **Xa 6 m** | **X / 7 ± 3 / 4 ± 2** | **X / 15 ± 6 / 10 ± 5** |

*Ghi chú về sự không đồng nhất giữa các nguồn:* Giá trị chuẩn giữa **smooth vergence (Risley)** và **step vergence (prism bar)** khác nhau đáng kể ở **BI Break gần** (**21 ± 4Δ** ở Morgan vs **13 ± 6Δ** ở Scheiman & Wick prism bar) và **BO Recovery gần** (**11 ± 7Δ** ở Morgan vs **14–16Δ** ở prism bar). Bài test trên app tăng **1Δ/bước** (gần với smooth vergence) nhưng thực hiện trong **không gian tự do với kính đỏ–xanh** (gần với free-space). Do đó, nên lấy **Morgan (1944)** làm mốc chuẩn chính ở 40 cm và xem xét thêm khoảng dao động của **Scheiman & Wick / Jiménez (2004)** (đặc biệt với trẻ em và khi đánh giá BI).

### 5.2. Cách tính biên độ & Ngưỡng kết luận giảm hợp thị / bất thường
1. **Biên độ hợp thị tổng tại 40 cm:**
   - $\text{Biên độ tổng (Total Amplitude)} = \text{BI Break} + \text{BO Break}$.
   - Giá trị kỳ vọng người lớn (Morgan 1944): **~42Δ** (thực hành lâm sàng thường yêu cầu **≥ 30–35Δ**; nếu **< 25–30Δ** gợi ý hẹp biên độ hợp thị tổng thể).
   - **Tuy nhiên không chỉ dựa vào tổng số**, phải đánh giá **từng hướng độc lập** và **đối chiếu với độ lác ẩn gần**.
2. **Tiêu chuẩn chẩn đoán giảm PFV (BO) ở 40 cm — Tiêu chuẩn CITT (Convergence Insufficiency Treatment Trial, Scheiman et al. 2008/2009) & Scheiman & Wick:**
   - **BO Blur hoặc BO Break < 15Δ** (khi không có Blur thì dùng Break), **HOẶC**
   - **Không đạt tiêu chuẩn Sheard (Sheard's Criterion):** dự trữ hợp thị đối kháng (lấy mốc **Blur**; nếu không có Blur lấy **Break**) phải **≥ 2 × độ lác ẩn** (ví dụ: exophoria gần `8Δ` đòi hỏi BO Blur/Break **≥ 16Δ**).
   - Kết hợp với exophoria gần lớn hơn xa ≥ 4Δ và điểm cận quy tụ (NPC) ≥ 6 cm → định hướng **Thiểu năng hội tụ (Convergence Insufficiency — CI)**.
3. **Tiêu chuẩn gợi ý giảm NFV (BI) ở 40 cm (Scheiman & Wick):**
   - **BI Break < 13–17Δ** (dưới 1 SD của Morgan là **< 17Δ**, hoặc **< 13Δ** theo ngưỡng step vergence chặt) và/hoặc **không đạt tiêu chuẩn Sheard** khi có esophoria gần (BI Blur/Break **< 2 × độ esophoria**).
   - Gợi ý **Hội tụ quá mức (Convergence Excess — CE)** hoặc **Esophoria cơ bản mất bù** (nếu tỷ số AC/A cao).
4. **Ngưỡng phục hồi kém (Recovery thấp):**
   - **Recovery < 50% giá trị Break**, hoặc **Break − Recovery > 10Δ**, hoặc **BO Recovery < 7–10Δ** / **BI Recovery < 7–8Δ** (đặc biệt nếu Recovery về `0Δ` hoặc phải chuyển sang chiều đối diện mới gộp được) → dự trữ tái hợp thị kém, dễ mất bù thành lác từng lúc.
5. **Khi nào nghi ngờ bệnh lý thần kinh – cơ / thực thể (cần chuyển khám chuyên sâu, theo AAO PPP):**
   - Giảm đột ngột biên độ hợp thị mới khởi phát kèm **song thị thực sự**, **sụp mi**, **lệch dọc**, **hạn chế vận nhãn không đồng hành (incomitant)**, hoặc **biến thiên rõ theo thời gian trong ngày** → loại trừ **nhược cơ (myasthenia gravis)**, **bệnh mắt tuyến giáp**, **liệt dây thần kinh vận nhãn III/IV/VI**, hoặc **tổn thương thân não / hậu chấn thương sọ não**.

### 5.3. Ý nghĩa lâm sàng của từng mốc bất thường riêng lẻ

| Dạng bất thường riêng lẻ | Cơ chế sinh lý | Gợi ý lâm sàng & hướng xử trí |
| :--- | :--- | :--- |
| **Chỉ mất mốc Blur** (chuyển thẳng sang Break: `X/Break/Rec`) | Không nhận diện được hoặc không còn dự trữ điều tiết bù trừ trước khi vỡ hợp thị | Bình thường ở **BI nhìn xa**. Ở **40 cm**: hay gặp ở **lão thị / thiểu năng điều tiết**, **trẻ nhỏ**, **AC/A rất thấp**, hoặc **lỗi kỹ thuật do chữ quá to** (100 px trên app). Kiểm tra thêm biên độ điều tiết (NRA/PRA, AA). |
| **Blur rất thấp nhưng Break bình thường** (khoảng Blur→Break rộng) | Hợp thị thuần yếu; mắt sớm phải huy động điều tiết (AC/A) để giữ ảnh đơn | Nguy cơ cao **mỏi mắt, nhòe chữ, nhức đầu** khi đọc lâu. Kiểm tra phoria, AC/A và đánh giá theo tiêu chuẩn Sheard dùng mốc **Blur**. |
| **Break bình thường nhưng Recovery rất thấp** (khoảng Break−Rec lớn) | Phản xạ tái lập hợp thị vận động yếu hoặc có ức chế nhẹ lúc vỡ | Mắt dễ **mất bù khi mệt mỏi** (lác ẩn chuyển lác từng lúc). Là chỉ số rất nhạy để theo dõi hiệu quả **Vision Therapy**. |
| **Giảm Break ở CẢ HAI hướng BO và BI** | Thu hẹp toàn bộ vùng hợp thị vận động | Gợi ý **Rối loạn hợp thị thuần túy (FVD)** (nếu phoria bình thường), **hậu chấn động não**, mệt mỏi nặng, hoặc **bệnh lý thần kinh–cơ vận nhãn**. |
| **Một hình tự biến mất thay vì tách đôi tại Break** | Vỏ não kích hoạt cơ chế **ức chế một mắt** để tránh song thị | Nghi **ức chế thị giác** (nhược thị, vi lác, lác từng lúc) hoặc **đeo sai/xuyên âm kính lọc**. Kiểm tra lại Worth 4 Dot và kính lọc. |

---

## 6. Lỗi thường gặp, Cách tránh & Giới hạn của test trên màn hình

### 6.1. Lỗi thường gặp khi đo và cách phòng tránh
1. **Đo BO trước BI (do app mặc định BO):** gây thích nghi hội tụ, làm giảm giả tạo BI. → *Cách tránh:* luôn kiểm tra nút `[Space]` và **chuyển sang `BI` trước khi đo**.
2. **Thay đổi khoảng cách đầu so với 40 cm:** bệnh nhân cúi gần 30 cm làm góc lăng kính thực tế tăng **+33%**, ngả ra 50 cm làm góc giảm **−20%**. → *Cách tránh:* đo thước 40 cm trước khi bắt đầu và nhắc giữ cố định tư thế đầu (dùng tựa cằm nếu có).
3. **Quên lưu hoặc bấm `[Space]` đổi hướng giữa chừng:** bấm `[Space]` không xóa các mốc đã ghi, dẫn đến trộn số liệu hoặc gắn nhầm hướng BO/BI. → *Cách tránh:* hoàn thành đủ 3 bước và bấm **`Lưu & Hoàn thành`** rồi mới bấm `[Space]`.
4. **Bệnh nhân đoán, nheo mắt, hoặc chờ quá lâu:** tăng lăng kính quá chậm gây mỏi mắt/thích nghi vergence; tăng quá nhanh làm bệnh nhân không kịp báo Blur và vượt lố Break. → *Cách tránh:* duy trì tốc độ đều **1–2Δ/giây**; không đọc to số prism đang tăng để tránh bệnh nhân đoán.
5. **Đeo ngược kính đỏ–xanh (OS đỏ / OD xanh):** đảo ngược hoàn toàn chiều BO thành BI và ngược lại! → *Cách tránh:* KTV tự tay kiểm tra **Đỏ = Mắt phải (OD), Xanh = Mắt trái (OS)** trước mỗi ca.
6. **Xuyên âm (crosstalk / bóng ma) qua kính lọc:** bệnh nhân nhìn thấy mờ mờ hình của mắt kia qua cùng một tròng kính → đánh giá sai điểm Break/Recovery. → *Cách tránh:* hiệu chuẩn khử xuyên âm trong Settings và tắt mọi chế độ lọc màu hệ điều hành.

### 6.2. Giới hạn của bài test trên màn hình
1. **Không thay thế phoropter (Risley prism) hay thanh lăng kính thật:** màn hình phẳng tạo tách hình anaglyph (độ sáng và màu hai mắt không đối xứng tuyệt đối), trong khi lăng kính quang học thật giữ nguyên mục tiêu đen–trắng tự nhiên.
2. **Hạn chế về kích thước mục tiêu (`100px` cố định):** chữ quá lớn (~25 mm ở 40 cm, tương đương ~20/600–20/900 thay vì chuẩn **20/30 ≈ 0,87 mm**) làm **giảm mạnh độ nhạy phát hiện mốc Blur**.
3. **Khóa dung hợp ngoại vi từ giao diện:** thanh điều khiển bên phải (`320px`) và viền màn hình hiển thị rõ ở cả hai mắt, tạo điểm bám hợp thị ngoại vi cạnh tranh với mục tiêu trung tâm.
4. **Giới hạn góc lớn & chiều rộng màn hình:** trên màn hình phẳng ở 40 cm, lăng kính lớn (ví dụ > 30–40Δ) đẩy mục tiêu ra xa tâm, thay đổi khoảng cách quang học thực tế và có thể chạm mép khung hiển thị / bị sidebar che khuất.
5. **Phụ thuộc hiệu chuẩn `pxPerMm`:** chỉ cần sai lệch 10% khi kéo thẻ tín dụng là toàn bộ giá trị `Δ` sai lệch tương ứng 10%.

---

## 7. Cách ghi EMR trong app & Mẫu diễn giải dán vào hồ sơ

### 7.1. Cấu trúc dữ liệu EMR trong app hiện tại
- **Đăng ký test:** `testId = 'dynamic-vergence'` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L278), [L314](file:///home/thebom/vision-therapy-webapp/js/main.js#L314), [L805](file:///home/thebom/vision-therapy-webapp/js/main.js#L805)), nhóm `NEAR` (**0,4 m**).
- **Payload phát ra khi bấm `Lưu & Hoàn thành`** ([dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L304-L323)):
  - `test_type`: `'Dynamic_Fusional_Vergence'`
  - `direction`: `'BO'` hoặc `'BI'` *(đang nằm ở cấp ngoài, chưa nằm trong `clinical_metrics`)*
  - `clinical_metrics`:
    - `'Khoảng cách (m)'`: `0.4` (lấy từ `window.__calibrator.distanceM`)
    - `blur`: số nguyên (Δ) hoặc `null`
    - `break`: số nguyên (Δ) hoặc `null`
    - `recovery`: số nguyên (Δ) hoặc `null`
- **Nơi lưu trữ:** listener `visionTestCompleted` trong [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1756-L1798) lưu vào `window.__currentExam.results` → tự lưu vào lịch sử EMR cục bộ (`vision_emr_history_v1`) khi kết thúc phiên (xem báo cáo, in, xuất PDF/CSV). Bài test này **không** tự đẩy vào biểu đồ tiến triển Therapy (`emr_patient_sessions`).
- **Lưu ý vận hành thực tế:**
  - Phải bấm **Bắt đầu khám** trước; nếu chưa mở phiên khám, bấm `Lưu & Hoàn thành` sẽ làm mất số đo mà không có thông báo.
  - Vì báo cáo EMR hiện tại **không in trường `direction` (`BO`/`BI`)**, sau khi đo xong cả hai hướng, KTV nên ghi thêm một dòng tóm tắt thủ công (bấm `F2` / `Ctrl+Space` → chọn `Dynamic Fusional Vergence` → điền vào ô **Khác** dạng `40cm | BI: X/Y/ZΔ; BO: A/B/CΔ`).

### 7.2. Mẫu diễn giải ngắn để dán vào hồ sơ bệnh án
- **Bình thường (40 cm):**
  > *Hợp thị động (40 cm, anaglyph màn hình): BI (NFV) `12/20/12 Δ`, BO (PFV) `16/24/14 Δ` (tổng biên độ Break `44 Δ`). Biên độ hợp thị quy tụ và phân kỳ trong giới hạn bình thường theo tham chiếu Morgan (1944).*
- **Giảm hợp thị quy tụ — nghi thiểu năng hội tụ (CI):**
  > *Hợp thị động (40 cm, anaglyph màn hình): BI `12/18/11 Δ` (bình thường); BO `8/12/5 Δ` (**giảm PFV < 15Δ**, phục hồi kém). Gợi ý giảm dự trữ hợp thị quy tụ nhìn gần — đối chiếu thêm phoria gần (Schober/Cover test) và NPC để xác định thiểu năng hội tụ (CI).*
- **Giảm hợp thị phân kỳ — nghi hội tụ quá mức (CE):**
  > *Hợp thị động (40 cm, anaglyph màn hình): BI `6/10/4 Δ` (**giảm NFV < 13–17Δ**, phục hồi kém); BO `18/26/16 Δ` (bình thường). Gợi ý giảm dự trữ phân kỳ nhìn gần — cần đánh giá khúc xạ liệt điều tiết, esophoria gần và tỷ số AC/A.*
- **Giảm cả hai hướng / ức chế:**
  > *Hợp thị động (40 cm, anaglyph màn hình): BI `X/10/4 Δ`, BO `X/12/4 Δ` (biên độ tổng `22 Δ`, giảm cả hai hướng / có dấu hiệu ức chế tại điểm vỡ). Khuyến nghị kiểm tra lại bằng thanh lăng kính chuẩn, Worth 4 Dot và khám vận nhãn đầy đủ.*

---

## 8. Miễn trừ y khoa

- Bài test **Hợp thị Động** trên ứng dụng chỉ mang tính **công cụ hỗ trợ sàng lọc, định hướng và theo dõi lâm sàng**.
- Kết quả trên màn hình **không thay thế** thăm khám nhãn khoa – khúc xạ – thị giác hai mắt đầy đủ bằng thiết bị quang học chuẩn hóa (**phoropter/Risley prism**, **thanh lăng kính không gian tự do**, **cover test**, **khám vận nhãn 9 hướng**, **đo khúc xạ liệt điều tiết**).
- Mọi quyết định kê kính lăng kính, chỉ định luyện tập thị giác (Vision Therapy), phẫu thuật lác hoặc chẩn đoán bệnh lý thần kinh–nhãn khoa phải do bác sĩ nhãn khoa / cử nhân khúc xạ nhãn khoa thực hiện dựa trên tổng thể lâm sàng.

---

## 9. Nguồn tham khảo y văn chuẩn

1. **Morgan MW.** *The clinical aspects of accommodation and convergence.* Am J Optom Arch Am Acad Optom. 1944;21(8):301–313. (Bảng giá trị bình thường Morgan cho smooth fusional vergence ở 40 cm và 6 m).
2. **Scheiman M, Wick B.** *Clinical Management of Binocular Vision: Heterophoric, Accommodative, and Eye Movement Disorders.* 4th ed. (2014) & 5th ed. (2020). Philadelphia: Wolters Kluwer. (Cơ chế hợp thị, quy trình đo BI trước BO, mục tiêu 20/30, bảng giá trị smooth & step vergence, tiêu chuẩn Sheard, phân tích mốc Blur/Break/Recovery).
3. **Convergence Insufficiency Treatment Trial (CITT) Study Group** (Scheiman M et al.). *Randomized clinical trial of treatments for symptomatic convergence insufficiency in children.* Arch Ophthalmol. 2008;126(10):1336–1349; *Optom Vis Sci.* 2009;86(5):E460–E469. (Ngưỡng chẩn đoán giảm PFV gần: BO Blur/Break < 15Δ hoặc không đạt tiêu chuẩn Sheard).
4. **Scheiman M, Herzberg H, Frantz K, Margolies M.** *A normative study of step vergence in elementary schoolchildren.* J Am Optom Assoc. 1989;60(4):276–284. (Bảng giá trị bình thường step vergence theo tuổi cho trẻ 6 tuổi và 7–12 tuổi).
5. **Jiménez R, Pérez MA, García JA, González MD.** *Statistical normal values of visual parameters that characterize binocular function in children.* Ophthalmic Physiol Opt. 2004;24(6):528–542. (Giá trị chuẩn smooth vergence ở trẻ 6–12 tuổi).
6. **American Academy of Ophthalmology (AAO) Pediatric Ophthalmology/Strabismus Panel.** *Esotropia and Exotropia Preferred Practice Pattern (PPP)* & *Pediatric Eye Evaluations PPP.* Ophthalmology (2022/2023). (Chỉ định khám thị giác hai mắt, phát hiện lác mất bù và loại trừ bệnh lý thần kinh–cơ).

---

## 10. Điểm cần kiểm tra lại trong code *(đối chiếu code vs y văn — chưa sửa code)*

Qua rà soát [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js), [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js), [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js) và [index.html](file:///home/thebom/vision-therapy-webapp/index.html), phát hiện **10 điểm lệch / thiếu sót cần xem xét kỹ thuật**:

1. **Báo cáo EMR/PDF/CSV mất hoàn toàn hướng đo `BO` / `BI` (mức nghiêm trọng cao):**
   - [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L307-L318) đặt `direction: this._direction` ở cấp ngoài của `payload`, không đưa vào `clinical_metrics`.
   - Trong khi đó, `generateReportHTML()` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1397)) và `exportHistoryToCSV()` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L3101)) chỉ xuất `test_type` + `clinical_metrics` → báo cáo hoàn toàn không phân biệt được dòng nào là BO, dòng nào là BI.
2. **Đổi hướng `[Space]` không reset `_stepIndex` và `_results` (mức nghiêm trọng cao — nguy cơ sai dữ liệu bệnh án):**
   - `_toggleDirection()` ([dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L271-L276)) chỉ đặt `_currentPrism = 0`, không reset `_stepIndex` và `_results`. Nếu đã ghi nhận 1–3 mốc ở hướng này rồi bấm `[Space]` trước khi lưu, dữ liệu của hướng cũ sẽ bị lưu dưới nhãn hướng mới hoặc trộn lẫn 2 hướng.
3. **Kích thước mục tiêu cố định `100px`, lệch rất xa chuẩn `20/30` (mức lâm sàng cao):**
   - [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L111-L119) hardcode `font-size: 100px; gap: 30px;` không tính theo `pxPerMm` hay góc nhìn (tương đương ~25 mm ≈ 20/600–20/900 ở 40 cm thay vì chuẩn 20/30 ≈ 0,87 mm trong Scheiman & Wick), làm mất độ nhạy đo **Blur point**.
4. **Mặc định hướng đo là `BO` trước thay vì `BI` trước:**
   - [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L53) khởi tạo `_direction: 'BO'`, trái khuyến cáo y văn chuẩn (đo BI trước để tránh vergence adaptation làm giảm giả BI).
5. **Bắt buộc ghi đủ 3 mốc, không cho bỏ qua `Blur` (`X`) và không kiểm tra thứ tự logic:**
   - `_recordStep()` ([dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L278-L285)) không có tùy chọn "Không có Blur (`X`)" (rất thường gặp ở trẻ nhỏ, lão thị, hoặc nhìn xa BI) và không cảnh báo nếu ghi `Blur > Break` hay `Recovery > Break`.
6. **Không có giới hạn trần lăng kính (`maxPrism`) & sidebar `320px` cố định gây khóa dung hợp ngoại vi:**
   - `_adjustPrism()` ([dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L264-L269)) chỉ chặn dưới `Math.max(0, ...)`, không chặn trên theo chiều rộng vùng vẽ → mục tiêu có thể trôi ra khỏi màn hình hoặc chui dưới sidebar `320px`. Ngoài ra, sidebar luôn hiển thị (khác `schober_test.js` có nút ẩn HUD) tạo khung tham chiếu hai mắt ngoại vi.
7. **Fallback khoảng cách `1.0 m` lệch với cấu hình `NEAR 0.4 m`:**
   - [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L66) và [L91](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L91) fallback `distanceM` về `1.0` thay vì `0.4` (khi `window.__calibrator` chưa sẵn sàng hoặc `distanceM <= 0`), gây sai lệch hệ số prism→mm gấp 2,5 lần.
8. **Chú thích mô tả mốc `Blur` trên UI chưa chính xác về sinh lý & thiếu nhắc đeo kính OD Đỏ / OS Xanh:**
   - [dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L164) ghi *"mất khả năng dung hợp tinh vi"* (đúng y văn phải là *vượt giới hạn hợp thị thuần, bắt đầu huy động điều tiết gây nhòe ảnh trong khi vẫn giữ đơn thị*).
   - Giao diện không hiển thị nhắc nhở `[ĐỎ MẮT PHẢI - XANH MẮT TRÁI]` như `schober_test.js`.
9. **Mất kết quả âm thầm khi chưa mở phiên khám & chưa có nhận định lâm sàng tự động:**
   - Khi `!window.__currentExam`, listener trong [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1758-L1761) chỉ `console.warn` không hiện toast, còn `_dispatchResult()` ([dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js#L322)) vẫn gọi `_resetTest()` xóa sạch số đo.
   - `getClinicalInterpretation()` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L857-L1165)) chưa có nhánh xử lý `Dynamic_Fusional_Vergence` (luôn trả về `—`).
10. **Hook tích hợp cũ trong `exam_session_manager.js` không khớp module hiện tại (dead code) & phân nhóm menu:**
    - `refreshTestViews()` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1190-L1195)) tìm `#dv-red-layer`, `#dv-cyan-layer` và `DynamicVergenceRefresh` (không tồn tại trong `dynamic_vergence.js`) → đổi màu hiệu chuẩn anaglyph không cập nhật trực tiếp.
    - `tryAutoDetectAndSave()` ([exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1646-L1653)) tìm `#dynamic-vergence-container` và `window.DynamicVergence.prototype.saveResults` (không tồn tại) → phím tắt `F2` / `Ctrl+Space` không tự lưu được.
    - [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L291) xếp `dynamic-vergence` vào `data-group="pediatric"` trong khi về mặt lâm sàng đây là bài đo chức năng hai mắt dùng cho cả người lớn và trẻ em (nhóm `binocular`).
