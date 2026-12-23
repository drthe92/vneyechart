# ĐẶC TẢ CHUẨN HÓA NGHIỆM PHÁP OKN TEST & TÀI LIỆU Y KHOA (`prompt-okn-upgrade.md`)

**Files mục tiêu cần sửa / tạo mới:**
1. `modules/neuro_okn.js` — Chuẩn hóa toàn bộ thông số kỹ thuật tần số không gian (`cpd`), tần số thời gian (`Hz`), vận tốc góc (`°/s`), khoảng cách khám gần (`50 cm`), quy ước chiều giải phẫu (`Thái dương → Mũi` vs `Mũi → Thái dương`), 5 chế độ khám lâm sàng và lưu bệnh án.
2. `docs/okn_clinical_guide.html` — Tạo trang Tài liệu Y khoa chuyên sâu cho Nghiệm pháp OKN (không dùng CDN ngoài để chạy 100% offline trên Kiosk).
3. `docs/index.html` và `js/exam_session_manager.js` — Thêm thẻ liên kết đến `docs/okn_clinical_guide.html` và cập nhật hàm `getClinicalInterpretation(result)` cho kết quả OKN.

---

## PHẦN 1: PHÂN TÍCH CÁC LỖI THÔNG SỐ KỸ THUẬT TRONG `modules/neuro_okn.js` HIỆN TẠI

Qua đối chiếu y văn Nhãn khoa Nhi & Thần kinh Nhãn khoa (Schor & Levi 1980, Tychsen & Lisberger 1986, Ciancia, Teller & Dobson), code hiện tại của `modules/neuro_okn.js` đang mắc **4 sai lệch kỹ thuật cốt lõi** khiến bác sĩ không thể đo đúng chuẩn:

1. **Sai lệch 1 — Không khóa Tần số thời gian ($f_t = f_s \times v$) gây nhòe và đảo chiều giả (Stroboscopic Aliasing) trên màn hình 60Hz:**
   * Trong vật lý thị giác, tần số thời gian $f_t\text{ (Hz)}$ (số cặp sọc đen-trắng đi qua 1 điểm cố định trong 1 giây) bằng tích của Tần số không gian $f_s\text{ (cpd)}$ và Vận tốc góc $v\text{ (°/s)}$:
     $$f_t\text{ (Hz)} = f_s\text{ (cpd)} \times v\text{ (°/s)}$$
   * Phản xạ OKN ở người chỉ đạt biên độ tối ưu khi **$f_t \in [2.0\text{ Hz}, 6.0\text{ Hz}]$** (tương ứng 2 đến 6 nhịp giật nhãn cầu/giây để bác sĩ quan sát rõ bằng mắt thường) và **tuyệt đối không được vượt quá $10–12\text{ Hz}$** (vì trên $15\text{ Hz}$ vừa rơi vào vùng nguy cơ kích phát động kinh nhạy cảm ánh sáng vừa vượt ngưỡng Nyquist trên màn hình 60Hz gây hiện tượng sọc đứng yên hoặc chạy giật lùi).
   * Code hiện tại cho phép tăng $f_s$ lên cao trong khi vẫn giữ $v$ ở mức $10–30^\circ/\text{s}$, làm $f_t$ vọt lên $50–150\text{ Hz}$ khiến màn hình biến thành một mảng xám nhấp nháy!

2. **Sai lệch 2 — Thiếu công thức quy đổi chuẩn từ Tần số không gian ($f_s$ - cpd) sang Thị lực quy đổi (Snellen / LogMAR) theo lứa tuổi:**
   * Một chu kỳ sọc ($1\text{ cycle}$) gồm $1\text{ sọc đen} + 1\text{ sọc trắng} = 2 \times \text{MAR (phút góc)}$. Do $1^\circ = 60\text{ phút góc}$, công thức quy đổi chính xác là:
     $$\text{MAR (arcmin)} = \frac{30}{f_s\text{ (cpd)}} \quad \Longleftrightarrow \quad f_s\text{ (cpd)} = \frac{30}{\text{MAR}} = \frac{600}{\text{Mẫu số Snellen (20/X)}}$$
     $$\text{LogMAR} = \log_{10}\left(\frac{30}{f_s\text{ (cpd)}}\right), \quad \text{Snellen (ft)} = 20 / \left(\frac{600}{f_s}\right), \quad \text{Snellen (m)} = 6 / \left(\frac{180}{f_s}\right)$$
   * Áp dụng công thức này cho các mốc phát triển thị lực trẻ nhũ nhi trong y văn:
     * **Trống OKN chuẩn khám Thần kinh / Vờ mù / Cogan / Parinaud:** $f_s = \mathbf{0.5\text{ cpd}}$ ($\text{MAR} = 60'$, mỗi sọc rộng $1^\circ \approx 8.73\text{ mm}$ ở cự ly $50\text{ cm}$), vận tốc góc $v = \mathbf{10^\circ/\text{s} - 12^\circ/\text{s}} \implies f_t = \mathbf{5.0 - 6.0\text{ Hz}}$.
     * **Trẻ sơ sinh ($0–1\text{ tháng}$):** Thị lực $\approx \mathbf{20/400}$ ($6/120$, $\text{LogMAR } 1.30$) $\Longleftrightarrow f_s = \mathbf{1.5\text{ cpd}}$, $v = \mathbf{4.0^\circ/\text{s}} \implies f_t = \mathbf{6.0\text{ Hz}}$.
     * **Trẻ $2–3\text{ tháng tuổi}$:** Thị lực $\approx \mathbf{20/300}$ ($6/90$, $\text{LogMAR } 1.18$) $\Longleftrightarrow f_s = \mathbf{2.0\text{ cpd}}$, $v = \mathbf{3.0^\circ/\text{s}} \implies f_t = \mathbf{6.0\text{ Hz}}$.
     * **Trẻ $6\text{ tháng tuổi}$:** Thị lực $\approx \mathbf{20/200}$ ($6/60$, $\text{LogMAR } 1.00$) $\Longleftrightarrow f_s = \mathbf{3.0\text{ cpd}}$, $v = \mathbf{2.0^\circ/\text{s}} \implies f_t = \mathbf{6.0\text{ Hz}}$.
     * **Trẻ $9\text{ tháng tuổi}$:** Thị lực $\approx \mathbf{20/100}$ ($6/30$, $\text{LogMAR } 0.70$) $\Longleftrightarrow f_s = \mathbf{6.0\text{ cpd}}$, $v = \mathbf{1.0^\circ/\text{s}} \implies f_t = \mathbf{6.0\text{ Hz}}$.
     * **Trẻ $12\text{ tháng tuổi}$:** Thị lực $\approx \mathbf{20/60}$ ($6/18$, $\text{LogMAR } 0.48$) $\Longleftrightarrow f_s = \mathbf{10.0\text{ cpd}}$, $v = \mathbf{0.6^\circ/\text{s}} \implies f_t = \mathbf{6.0\text{ Hz}}$.
     * **Trẻ $18–24\text{ tháng tuổi}$:** Thị lực $\approx \mathbf{20/40}$ ($6/12$, $\text{LogMAR } 0.30$) $\Longleftrightarrow f_s = \mathbf{15.0\text{ cpd}}$, $v = \mathbf{0.4^\circ/\text{s}} \implies f_t = \mathbf{6.0\text{ Hz}}$.

3. **Sai lệch 3 — Đang lấy khoảng cách khám nhìn xa (6m) thay vì khoảng cách khám OKN chuẩn (50 cm = 0.5 m):**
   * Nghiệm pháp OKN bắt buộc phải thực hiện ở khoảng cách gần **$D = 0.5\text{ m}$ ($50\text{ cm}$, cho phép chỉnh $40\text{ cm} - 100\text{ cm}$)** để dải sọc lấp đầy trường nhìn rộng ($\ge 30^\circ - 45^\circ$).
   * Do đó, trong `modules/neuro_okn.js`, mật độ điểm ảnh trên mỗi độ góc nhìn ($\text{PPD}$) phải được tính riêng theo khoảng cách khám OKN $D_{\text{okn}}$ (mặc định $0.5\text{ m}$):
     $$\text{PPD} = 2 \times D_{\text{okn}}\text{ (m)} \times 1000 \times \text{pxPerMm} \times \tan\left(\frac{0.5^\circ \times \pi}{180^\circ}\right) \approx 17.4533 \times D_{\text{okn}}\text{ (m)} \times \text{pxPerMm}$$
   * Bề rộng 1 chu kỳ (1 đen + 1 trắng) là $\text{cyclePx} = \frac{\text{PPD}}{f_s}$, và bề rộng 1 sọc đơn là $\text{stripeWidthPx} = \frac{\text{PPD}}{2 \times f_s}$. Nếu $\text{stripeWidthPx} < 2.0\text{ px}$ (vượt giới hạn phân giải pixel của màn hình ở khoảng cách hiện tại), hệ thống phải hiển thị cảnh báo nhắc bác sĩ lùi khoảng cách khám ra $1.0\text{ m}$.

4. **Sai lệch 4 — Thiếu nhãn chiều giải phẫu `Thái dương → Mũi (T→N)` vs. `Mũi → Thái dương (N→T)` theo từng mắt để chẩn đoán Lác bẩm sinh (Hội chứng Ciancia):**
   * Khi khám đơn nhãn (che 1 mắt):
     * Nếu đang khám **Mắt Phải (OD):** Sọc chạy **Phải $\rightarrow$ Trái (`RTL`)** là chiều **Thái dương $\rightarrow$ Mũi (`T→N`)**; sọc chạy **Trái $\rightarrow$ Phải (`LTR`)** là chiều **Mũi $\rightarrow$ Thái dương (`N→T`)**.
     * Nếu đang khám **Mắt Trái (OS):** Sọc chạy **Trái $\rightarrow$ Phải (`LTR`)** là chiều **Thái dương $\rightarrow$ Mũi (`T→N`)**; sọc chạy **Phải $\rightarrow$ Trái (`RTL`)** là chiều **Mũi $\rightarrow$ Thái dương (`N→T`)**.
   * Nếu không hiển thị nhãn `T→N` và `N→T` tự động theo mắt đang chọn (`OD` hay `OS`), kỹ thuật viên rất dễ nhầm lẫn khi đánh giá bất đối xứng OKN ở trẻ lác trong bẩm sinh!

---

## PHẦN 2: YÊU CẦU NÂNG CẤP CHI TIẾT TRONG `modules/neuro_okn.js`

### 1. Bổ sung Thanh Chọn Nhanh 5 Chế Độ Lâm Sàng (Clinical Presets)
Trên bảng điều khiển (Sidebar/HUD) của `modules/neuro_okn.js`, thiết kế bộ chọn **Mục đích khám (Clinical Mode)** gồm 5 chế độ chuẩn:
1. **`👶 Đo thị lực khách quan trẻ nhũ nhi (0–24 tháng)`:**
   * Hiển thị dãy nút bấm chọn nhanh 7 bậc thị lực chuẩn:
     * `0.5 cpd (Đếm ngón tay / Làm quen)` — $v = 10.0^\circ/\text{s}$ ($f_t = 5.0\text{ Hz}$)
     * `1.5 cpd (≈ 20/400 | 6/120 — Chuẩn Sơ sinh)` — $v = 4.0^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$)
     * `2.0 cpd (≈ 20/300 | 6/90 — Chuẩn 2–3 tháng)` — $v = 3.0^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$)
     * `3.0 cpd (≈ 20/200 | 6/60 — Chuẩn 6 tháng)` — $v = 2.0^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$)
     * `6.0 cpd (≈ 20/100 | 6/30 — Chuẩn 9 tháng)` — $v = 1.0^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$)
     * `10.0 cpd (≈ 20/60 | 6/18 — Chuẩn 12 tháng)` — $v = 0.6^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$)
     * `15.0 cpd (≈ 20/40 | 6/12 — Chuẩn 18–24 tháng)` — $v = 0.4^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$)
2. **`👀 Khám Bất đối xứng Mũi – Thái dương (Lác bẩm sinh / Ciancia / Nhược thị)`:**
   * Tự động đặt $f_s = 0.5\text{ cpd}$, $v = 12.0^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$).
   * Bắt buộc chọn mắt đơn nhãn (`OD - Mắt Phải` hoặc `OS - Mắt Trái`).
   * Hiển thị 2 nút đảo chiều giải phẫu lớn:
     * `▶ Chiều Thái dương → Mũi (T→N)` (tự động chạy `RTL` nếu là `OD`, chạy `LTR` nếu là `OS`).
     * `◀ Chiều Mũi → Thái dương (N→T)` (tự động chạy `LTR` nếu là `OD`, chạy `RTL` nếu là `OS`).
   * Có bộ nút chấm đáp ứng: `Đối xứng 2 chiều (Bình thường)` | `Giảm/Mất chiều Mũi → Thái dương (Dương tính Bất đối xứng Nasotemporal — Gợi ý Lác trong bẩm sinh / Nhược thị sớm)`.
3. **`🕵️ Kiểm tra Vờ mù / Mù chức năng (Malingering Test)`:**
   * Tự động đặt $f_s = 1.0\text{ cpd}$ ($\approx 20/600$), $v = 6.0^\circ/\text{s}$ ($f_t = 6.0\text{ Hz}$), cho phép nâng lên $3.0\text{ cpd}$ ($20/200$) và $6.0\text{ cpd}$ ($20/100$).
   * Nút chấm kết quả: `Có phản xạ giật nhãn cầu OKN (+)` $\rightarrow$ Kết luận: *"Đường dẫn truyền thị giác vỏ não V1 còn nguyên vẹn, thị lực thực tế đạt tối thiểu [Snellen tương ứng] (Gợi ý giảm thị lực chức năng / vờ mù)"*.
4. **`🧠 Định khu Thùy Đỉnh (Dấu hiệu Cogan) & Mất vận nhãn COMA`:**
   * Tự động đặt $f_s = 0.5\text{ cpd}$, $v = 12.0^\circ/\text{s}$, khám hai mắt (`OU`), so sánh chiều `Trái → Phải` và `Phải → Trái`.
   * Nút chấm kết quả: `Đối xứng 2 bên` | `Giảm OKN khi sọc chạy sang Phải (Gợi ý tổn thương thùy đỉnh Phải - Cogan (+))` | `Giảm OKN khi sọc chạy sang Trái (Gợi ý tổn thương thùy đỉnh Trái - Cogan (+))` | `Mất pha nhanh, mắt kẹt ở góc hốc mắt (Gợi ý COMA)`.
5. **`⬆️ Hội chứng Parinaud (Trung não lưng / Củ não sinh tư trên)`:**
   * Tự động chuyển hướng sọc sang **Chiều dọc từ TRÊN XUỐNG DƯỚI (`DOWN`)** với $f_s = 0.5\text{ cpd}$, $v = 10.0^\circ/\text{s}$ ($f_t = 5.0\text{ Hz}$) để kích thích pha nhanh giật ngược lên trên, giúp bộc lộ **Rung giật quy tụ - rút nhãn cầu (Convergence-Retraction Nystagmus)**.

### 2. Tự động Khóa An toàn Tần số Thời gian (Auto-Clamping $f_t = f_s \times v$)
* Bổ sung công tắc `🔒 Tự động tối ưu vận tốc theo tần số sọc (Giữ nhịp OKN ~ 5–6 Hz)` (mặc định **BẬT**):
  * Khi công tắc này bật, mỗi khi bác sĩ đổi $f_s\text{ (cpd)}$, vận tốc góc $v$ tự động tính theo:
    $$v = \text{clamp}\left(\frac{6.0}{f_s}, 0.3, 20.0\right)\text{ (°/s)}$$
  * Ngay cả khi bác sĩ chỉnh tay thanh trượt $v$, hệ thống luôn hiển thị rõ chỉ số **Tần số thời gian thực tế: $f_t = (f_s \times v).\text{toFixed}(1)\text{ Hz}$ (Số nhịp sọc/giây)** và tự động chặn trần $f_t \le 12.0\text{ Hz}$ để không bao giờ gây nhòe màn hình 60Hz hay gây nguy cơ động kinh ánh sáng.

### 3. Nút Liên kết Trực tiếp sang Tài liệu Y khoa (`docs/okn_clinical_guide.html`)
* Ngay trên thanh tiêu đề / bảng điều khiển của `modules/neuro_okn.js`, thêm nút nổi bật:
  **`📖 Tài liệu Y khoa & Phác đồ OKN`**
* Khi click vào nút này: mở một Modal đọc tài liệu ngay trong ứng dụng (nhúng `<iframe src="docs/okn_clinical_guide.html">` kèm nút *"Mở tab riêng"* và nút *"Đóng"*), giúp kỹ thuật viên và bác sĩ tra cứu ngay lập tức bảng thị lực quy đổi theo tháng tuổi và cách đọc dấu hiệu Ciancia / Cogan / Parinaud mà không bị mất trạng thái phiên khám!

### 4. Lưu Kết quả vào Hồ sơ Bệnh án (`visionTestCompleted`) & Báo cáo PDF
* Thêm nút **`💾 Lưu kết quả OKN vào bệnh án`** phát sự kiện `visionTestCompleted`:
  ```javascript
  {
    test_type: 'Neuro OKN (Rung giật nhãn cầu quang động)',
    eye: selectedEye, // 'OD' | 'OS' | 'OU'
    value: `${acuityEquivalent} (${spatialFreq} cpd · ${temporalFreq} Hz) — ${clinicalOutcome}`,
    metrics: {
      'Chế độ khám': modeLabel,
      'Mắt khám': selectedEye,
      'Khoảng cách khám': `${oknDistanceCm} cm`,
      'Tần số không gian (f_s)': `${spatialFreq} cpd (MAR: ${marArcmin}')`,
      'Vận tốc góc & Tần số thời gian': `${velocityDeg} °/s (${temporalFreq} Hz)`,
      'Thị lực quy đổi tương đương': `${snellenFt} (${snellenM} · LogMAR ${logmarVal})`,
      'Chiều kích thích': directionLabel,
      'Đáp ứng & Kết luận lâm sàng': clinicalOutcome
    }
  }
  ```
* Cập nhật hàm `getClinicalInterpretation(result)` trong `js/exam_session_manager.js` để trích xuất đúng trường `'Đáp ứng & Kết luận lâm sàng'` và `'Thị lực quy đổi tương đương'` đưa vào cột Nhận định Lâm sàng của báo cáo PDF.

---

## PHẦN 3: TẠO FILE TÀI LIỆU `docs/okn_clinical_guide.html` & CẬP NHẬT `docs/index.html`
1. Lưu nội dung file `okn_clinical_guide.html` (đã được chuẩn hóa đầy đủ 5 phần lý thuyết y khoa + Phần IV Công thức toán học & Bảng thông số kỹ thuật chuẩn trên phần mềm, dùng CSS nội tuyến thuần không phụ thuộc mạng internet) vào đúng đường dẫn **`docs/okn_clinical_guide.html`**.
2. Trong file **`docs/index.html`**, thêm một thẻ (Card) nổi bật trong danh mục tài liệu hướng dẫn:
   * **Tiêu đề:** `🧠 Nghiệm pháp OKN Test (Nhãn khoa Nhi & Thần kinh Nhãn khoa)`
   * **Mô tả:** `Nguyên lý sinh lý phản xạ OKN, bảng quy đổi tần số không gian (cpd) sang thị lực khách quan ở trẻ nhũ nhi (0–24 tháng), chẩn đoán lác bẩm sinh (Ciancia), dấu hiệu Cogan và hội chứng Parinaud.`
   * **Liên kết:** `href="okn_clinical_guide.html"`

---

## PHẦN 4: KIỂM CHỨNG BẮT BUỘC (PLAYWRIGHT TEST)
1. Mở bài test **OKN Test** (`neuro-okn`):
   * Kiểm tra khoảng cách mặc định của OKN là `50 cm` (`0.5 m`).
   * Chọn mốc **`Sơ sinh (1.5 cpd)`** $\rightarrow$ xác nhận UI hiển thị đúng thị lực quy đổi **`≈ 20/400 (6/120 · LogMAR 1.30)`**, vận tốc tự động đặt **`4.0 °/s`** (`6.0 Hz`).
   * Chọn mốc **`6 tháng (3.0 cpd)`** $\rightarrow$ xác nhận UI hiển thị đúng **`≈ 20/200 (6/60 · LogMAR 1.00)`**, vận tốc **`2.0 °/s`** (`6.0 Hz`).
   * Chọn mốc **`12 tháng (10.0 cpd)`** $\rightarrow$ xác nhận UI hiển thị đúng **`≈ 20/60 (6/18 · LogMAR 0.48)`**, vận tốc **`0.6 °/s`** (`6.0 Hz`).
2. Chuyển sang chế độ **`Khám Bất đối xứng Mũi – Thái dương`**:
   * Khi chọn `OD (Mắt Phải)`: nút chiều `Thái dương → Mũi (T→N)` phải chạy sọc hướng `RTL` (Phải sang Trái); khi đổi sang `OS (Mắt Trái)`: nút `Thái dương → Mũi (T→N)` phải tự động đổi sang chạy sọc hướng `LTR` (Trái sang Phải).
3. Click nút **`📖 Tài liệu Y khoa & Phác đồ OKN`**: xác nhận modal/trang `docs/okn_clinical_guide.html` mở thành công, hiển thị đầy đủ nội dung tiếng Việt và bảng thông số.
4. Bấm **`💾 Lưu kết quả OKN vào bệnh án`**: xác nhận sự kiện `visionTestCompleted` được ghi nhận và hiển thị đúng trong báo cáo khám bệnh.
