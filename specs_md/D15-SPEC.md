# ĐẶC TẢ YÊU CẦU KỸ THUẬT (PRD / SRS)
## Tích hợp Module Khám & Sàng Lọc Sắc Giác vào Hệ Thống `dev.matcauvong.com`

---

## 1. Tổng quan & Phạm vi tích hợp

### 1.1. Mục tiêu
Xây dựng và tích hợp module khám sắc giác trên nền tảng web (`dev.matcauvong.com`), hỗ trợ quy trình khám nhãn khoa chuẩn hóa theo từng mắt (`OD`, `OS`) hoặc hai mắt (`OU`), bao gồm:
1. **Tiền kiểm tra & Hiệu chuẩn hiển thị (Pre-test Calibration & Environment Check):** Hiệu chuẩn kích thước vật lý (`px/mm`), kiểm tra thang độ sáng/tương phản và ghi nhận ngữ cảnh môi trường.
2. **Nghiệm pháp Sàng lọc Bảng giả đồng màu (Pseudoisochromatic Screening):** Đánh giá nhanh trục Đỏ – Lục (`Protan` / `Deutan`) và Xanh – Vàng (`Tritan`).
3. **Nghiệm pháp Sắp xếp Sắc độ Farnsworth–Munsell D-15:** Kéo-thả 15 mảnh màu, tự động tính điểm lỗi bước, đếm số đường cắt (crossings), tính góc trục nhầm lẫn và dựng biểu đồ vòng D-15 (Canvas/SVG).
4. **Lưu trữ & Xuất báo cáo lâm sàng:** Lưu kết quả gắn với hồ sơ bệnh nhân/phiên khám trên hệ thống hiện hữu, kèm siêu dữ liệu (metadata) về độ tin cậy hiển thị.

### 1.2. Nguyên tắc an toàn y khoa (Bắt buộc)
* **Định vị sản phẩm:** Công cụ phục vụ **sàng lọc, theo dõi hỗ trợ và định hướng lâm sàng**; không thay thế thiết bị quang học chuẩn (Anomaloscope) hoặc bộ bảng in tiêu chuẩn trong giám định y khoa chính thức.
* **Khám độc lập từng mắt:** Luồng nghiệp vụ phải hỗ trợ và khuyến khích khám riêng **Mắt phải (`OD`)** và **Mắt trái (`OS`)** để phát hiện bất đối xứng (dấu chỉ quan trọng của bệnh lý võng mạc / thần kinh thị giác mắc phải).
* **Tách biệt lớp logic y khoa và lớp giao diện:** Toàn bộ thuật toán tính điểm, tính góc trục, phân loại kết quả và kiểm tra điều kiện hiển thị phải được đóng gói thành các hàm thuần (pure functions / service module) độc lập với UI framework của `dev.matcauvong.com`.

---

## 2. Kiến trúc luồng người dùng (User Flow)

```text
[Hồ sơ bệnh nhân / Phiên khám trên dev.matcauvong.com]
       │
       ▼
[Bước 1: Chọn chế độ khám & Mắt khám (OD / OS / OU) + Tình trạng kính]
       │
       ▼
[Bước 2: Hiệu chuẩn hiển thị (Pre-test Calibration)]
  ├── 2a. Hiệu chuẩn kích thước vật lý (Thẻ chuẩn 85.60×53.98 mm / Thước 10 cm)
  ├── 2b. Kiểm tra thang độ sáng 7–9 bậc xám
  └── 2c. Checklist điều kiện (Tắt Night Shift/True Tone, ánh sáng phòng, khoảng cách)
       │
       ▼
[Bước 3: Thực hiện Bài Test]
  ├── Luồng A: Sàng lọc Bảng giả đồng màu (Đỏ–Lục & Xanh–Vàng)
  └── Luồng B: Sắp xếp Farnsworth–Munsell D-15 (Pilot cap + 15 caps)
       │
       ▼
[Bước 4: Tính toán tự động & Hiển thị Kết quả]
  ├── Biểu đồ D-15 (Canvas/SVG) + Chỉ số lỗi + Góc trục nhầm lẫn + Cờ cảnh báo
  └── Lưu vào Database / Xuất ảnh PNG-SVG / In phiếu kết quả khám
```

---

## 3. Đặc tả chi tiết từng phân hệ

### Phân hệ A: Tiền kiểm tra & Hiệu chuẩn hiển thị (Pre-test Calibration)

#### A.1. Hiệu chuẩn kích thước vật lý (`px_per_mm`)
* **Mục đích:** Quy đổi chính xác kích thước góc thị giác ($\alpha$) sang pixel thực tế trên từng màn hình tại khoảng cách nhìn $d$ (mặc định $40\text{ cm}$ hoặc $50\text{ cm}$):
  $$S_{\text{mm}} = 2 \cdot d_{\text{mm}} \cdot \tan\!\left(\frac{\alpha}{2}\right), \qquad S_{\text{px}} = S_{\text{mm}} \times \text{px\_per\_mm}$$
* **Giao diện:**
  * Khung tham chiếu tỷ lệ chuẩn thẻ ngân hàng/CCCD: $85.60\text{ mm} \times 53.98\text{ mm}$ (cho phép chuyển sang thước thẳng $0\text{–}100\text{ mm}$).
  * Thanh trượt điều chỉnh + nút tinh chỉnh `-1 px` / `+1 px` + nút `Đặt lại`.
  * Bộ chọn khoảng cách nhìn: `40 cm` (mặc định), `50 cm`, hoặc nhập tùy chỉnh ($30\text{–}100\text{ cm}$).
* **Công thức & Quy tắc:**
  * $\text{px\_per\_mm} = \frac{w_{\text{px}}}{85.60}$ (với $w_{\text{px}}$ là chiều rộng khung thẻ theo CSS pixel).
  * Cho phép bỏ qua (`Bỏ qua hiệu chuẩn`), khi đó hệ thống gán giá trị fallback ước lượng và bật cờ `size_calibrated = false`.

#### A.2. Kiểm tra thang độ sáng & tương phản
* **Giao diện:** Đặt trên nền xám trung tính mờ (`#808080` hoặc tương đương CIELAB $L^* = 50$). Hiển thị dải **8 ô thang xám** có bước chênh sáng nhỏ (4 ô vùng tối/trung tính, 4 ô vùng trung tính/sáng nhẹ).
* **Tương tác xác nhận:**
  * Nút `Phân biệt rõ tất cả các bậc` $\rightarrow$ `luminance_check = "passed"`.
  * Nút `Khó phân biệt / Bị dính màu` $\rightarrow$ hiển thị gợi ý tăng độ sáng màn hình, giảm lóa, gán `luminance_check = "warn_low_contrast"` (vẫn cho phép tiếp tục làm bài).

#### A.3. Checklist điều kiện làm bài & Khóa UI khi thi
* Các mục xác nhận trước khi bấm `Bắt đầu`:
  1. Đã tắt Night Shift / Night Light / True Tone / bộ lọc ánh sáng xanh / Dark Reader.
  2. Không có ánh nắng hoặc đèn chói phản chiếu trực tiếp lên màn hình.
  3. Giữ nguyên khoảng cách mắt tới màn hình đã chọn và không zoom trình duyệt.
  4. Xác nhận mắt khám (`OD` / `OS` / `OU`) và tình trạng đeo kính (`none` / `glasses` / `contact_lens`).
* **Ràng buộc kỹ thuật trong lúc làm bài:**
  * Vô hiệu hóa mọi CSS filter (`filter`, `backdrop-filter`, `mix-blend-mode`) trên vùng chứa bài test.
  * Lắng nghe sự kiện thay đổi `window.devicePixelRatio` hoặc `visualViewport.scale`; nếu người dùng zoom giữa chừng, ghi nhận cờ `zoom_changed_during_test = true`.

---

### Phân hệ B: Module Sàng lọc Bảng giả đồng màu (Screening Plates)

* **Cấu trúc ngân hàng câu hỏi (Data-driven):**
  * Cấu hình qua JSON để dễ cập nhật bộ bảng chuẩn nội bộ (bảng demo/kiểm tra hợp tác, bảng trục Đỏ–Lục `protan`/`deutan`, bảng trục Xanh–Vàng `tritan`).
  * Hỗ trợ 2 dạng tương tác: **Nhập chữ số** (kèm nút `Không thấy số / Không rõ`) và **Chọn ký hiệu hình học** (Tam giác, Tròn, Vuông, Chữ X — dùng cho trẻ em hoặc người không đọc chữ số).
* **Ghi nhận dữ liệu từng câu:**
  * Lưu `plate_id`, `target_axis` (`control` | `protan_deutan` | `tritan`), `expected_answer`, `user_answer`, `is_correct`, `response_time_ms`.
* **Tổng hợp kết quả sàng lọc:**
  * Tính tỷ lệ đúng chung và tỷ lệ đúng theo từng trục (`red_green_score`, `blue_yellow_score`).
  * Đưa ra gợi ý chuyển tiếp tự động sang bài **D-15** nếu phát hiện bất thường ở bước sàng lọc.

---

### Phân hệ C: Module Farnsworth–Munsell D-15

#### C.1. Cấu hình dữ liệu 16 mảnh màu (1 Pilot + 15 Caps)
Mỗi mảnh màu được lưu trong bảng cấu hình chuẩn gồm:
* `id`: `"P"` (Pilot) và `"1"` đến `"15"` (thứ tự chuẩn).
* `order_index`: `0` (Pilot) và `1..15`.
* `cie_lab`: `{ L, a, b }` và `cie_uv`: `{ u_prime, v_prime }` (tọa độ tham chiếu dùng để tính góc trục nhầm lẫn).
* `srgb_hex`: Mã màu sRGB đã thực hiện gamut mapping bảo toàn sắc độ (hue) và độ sáng tương đối.

#### C.2. Giao diện & Tương tác sắp xếp
* **Khu vực khay dưới (Nguồn):** Hiển thị ngẫu nhiên (Fisher–Yates shuffle) 15 mảnh màu chưa xếp.
* **Khu vực thanh rãnh trên (Đích):** Ô đầu tiên bên trái cố định mảnh neo **`P` (Pilot)** không thể di chuyển; bên cạnh là **15 ô trống** đánh số thứ tự `1..15`.
* **Thao tác hỗ trợ đầy đủ:**
  * Kéo-thả (Drag & Drop) mượt trên cả chuột (Desktop) và cảm ứng (Tablet/Mobile).
  * Hỗ trợ **Click-to-place / Click-to-swap** (nhấp chọn mảnh rồi nhấp vào ô đích) để giảm sai sót thao tác trên màn hình cảm ứng hoặc người lớn tuổi.
  * Nút `Kiểm tra lại thứ tự` và `Hoàn tất bài test` (chỉ bật khi đã điền đủ 15 ô).

#### C.3. Thuật toán chấm điểm & Xác định trục nhầm lẫn (Core Logic)

Gọi chuỗi mảnh người bệnh đặt vào 15 ô đích là $S = [c_1, c_2, \dots, c_{15}]$, với $\text{idx}(c_k) \in \{1..15\}$ là chỉ số chuẩn của mảnh ở vị trí $k$.

1. **Độ dài bước chuyển tiếp ($\Delta_k$):**
   * Tính từ mảnh Pilot (`idx = 0`) tới $c_1$ và giữa các mảnh liền kề:
     $$\Delta_0 = |\text{idx}(c_1) - 0|, \qquad \Delta_k = |\text{idx}(c_{k+1}) - \text{idx}(c_k)| \quad (k = 1 \dots 14)$$

2. **Tổng điểm lỗi bước ($E_{\text{step}}$):**
   $$E_{\text{step}} = \sum_{k=0}^{14} \max(0,\; \Delta_k - 1)$$
   *(Chuỗi sắp xếp hoàn hảo có $E_{\text{step}} = 0$).*

3. **Đếm đoạn nhảy lớn (Major Jumps) & Số đường cắt (Crossings):**
   * **Major Jumps:** Số liên kết có $\Delta_k \ge 2$ (lưu danh sách các cặp mảnh lỗi `error_edges`).
   * **Crossings:** Đặt 16 đỉnh (`P` và `1..15`) cách đều trên đường tròn đơn vị. Dựng 15 đoạn thẳng nối theo thứ tự $\text{P} \to c_1 \to c_2 \to \dots \to c_{15}$. Duyệt mọi cặp đoạn thẳng không chung đỉnh $(A_1, B_1)$ và $(A_2, B_2)$, kiểm tra giao cắt bằng tích có hướng 2D (orientation / cross product) để đếm tổng số giao điểm `crossing_count`.

4. **Tính góc trục nhầm lẫn có trọng số ($\bar{\theta}$):**
   * Xét tập các liên kết lỗi có $\Delta_k \ge 2$. Với mỗi liên kết nối mảnh $A$ và mảnh $B$, lấy tọa độ trên mặt phẳng sắc độ chuẩn $(u'_A, v'_A)$ và $(u'_B, v'_B)$:
     $$\Delta u = u'_B - u'_A, \qquad \Delta v = v'_B - v'_A$$
   * Tính góc phương chuẩn hóa về khoảng $[0^\circ, 180^\circ)$:
     $$\theta_j = \left(\operatorname{atan2}(\Delta v, \Delta u) \cdot \frac{180}{\pi}\right) \bmod 180^\circ$$
   * Gán trọng số $w_j = \Delta_{k_j} - 1$ (hoặc độ dài Euclidean trên mặt phẳng $u'v'$). Tính trung bình góc chu kỳ $180^\circ$:
     $$C = \sum_j w_j \cos(2\theta_j), \qquad S = \sum_j w_j \sin(2\theta_j)$$
     $$\bar{\theta} = \left(\frac{1}{2}\operatorname{atan2}(S, C) \cdot \frac{180}{\pi}\right) \bmod 180^\circ$$
   * Tính độ tập trung hướng (Resultant Vector Length $R \in [0, 1]$):
     $$R = \frac{\sqrt{C^2 + S^2}}{\sum_j w_j}$$
     * Nếu `crossing_count` dưới ngưỡng lỗi (ví dụ $\le 1$ đường cắt và $E_{\text{step}} \le 2$): Phân loại **`normal_or_mild`** (Đạt D-15 / Không ghi nhận rối loạn rõ trên D-15).
     * Nếu vượt ngưỡng lỗi và $R \ge 0.55$: Đối chiếu $\bar{\theta}$ với dải góc tham chiếu trên hệ $u'v'$ của bộ D-15 để gán **`protan`**, **`deutan`**, hoặc **`tritan`**.
     * Nếu vượt ngưỡng lỗi nhưng $R < 0.55$: Gán **`nonspecific_or_mixed`** (Rối loạn không đặc hiệu / hỗn hợp).

#### C.4. Dựng biểu đồ vòng D-15 (Visualization)
* Render bằng **SVG** hoặc **HTML5 Canvas** (hỗ trợ `devicePixelRatio` để xuất ảnh sắc nét).
* **3 lớp hiển thị:**
  1. **Vòng 16 mốc màu:** Đặt `P` tại góc $-90^\circ$ (12 giờ), các mảnh `1..15` phân bố đều theo chiều kim đồng hồ; hiển thị chấm màu sRGB chuẩn kèm nhãn số.
  2. **Đường nối kết quả:** Vẽ chuỗi $\text{P} \to c_1 \to \dots \to c_{15}$. Bước chuẩn ($\Delta_k = 1$) vẽ nét mảnh xám nhạt; bước lỗi ($\Delta_k \ge 2$) vẽ nét đậm màu cảnh báo kèm mũi tên chỉ chiều nối.
  3. **Lớp tham chiếu trục (Toggleable):** Cho phép bác sĩ bật/tắt 3 đường trục mẫu **Protan**, **Deutan**, **Tritan** đi qua tâm vòng tròn để đối chiếu trực quan.
* Hỗ trợ nút **Xuất ảnh biểu đồ (PNG/SVG)** để đính kèm bệnh án điện tử hoặc in phiếu khám.

---

## 4. Lược đồ dữ liệu chuẩn (JSON Schema / Payload lưu trữ)

Payload gửi về API của `dev.matcauvong.com` sau mỗi lượt khám (mỗi mắt là một bản ghi riêng trong phiên khám):

```json
{
  "session_id": "uuid-v4",
  "patient_id": "string",
  "clinician_id": "string",
  "recorded_at": "2026-12-05T14:30:00+07:00",
  "eye": "OD",
  "correction_used": "glasses",
  "pretest_context": {
    "size_calibrated": true,
    "calibration_method": "card",
    "px_per_mm": 4.32,
    "viewing_distance_cm": 45,
    "luminance_check": "passed",
    "environment_checklist_confirmed": true,
    "zoom_changed_during_test": false,
    "viewport": {
      "width_px": 1440,
      "height_px": 900,
      "device_pixel_ratio": 2
    },
    "reliability_level": "high"
  },
  "screening_result": {
    "performed": true,
    "total_plates": 12,
    "correct_count": 8,
    "red_green_accuracy": 0.6,
    "blue_yellow_accuracy": 1.0,
    "duration_ms": 34200,
    "responses": [
      {
        "plate_id": "RG_01",
        "target_axis": "protan_deutan",
        "expected": "74",
        "actual": "21",
        "is_correct": false,
        "response_time_ms": 3100
      }
    ]
  },
  "d15_result": {
    "performed": true,
    "arranged_sequence": ["1", "2", "3", "14", "13", "4", "5", "12", "11", "6", "7", "10", "9", "8", "15"],
    "step_error_score": 42,
    "major_jumps_count": 7,
    "crossing_count": 6,
    "confusion_angle_deg": 12.4,
    "axis_concentration_r": 0.84,
    "classification": "deutan",
    "duration_ms": 68500
  },
  "clinical_notes": "",
  "disclaimer_acknowledged": true
}
```

### Quy tắc tính `reliability_level` tự động:
* `"high"`: `size_calibrated === true` AND `luminance_check === "passed"` AND `zoom_changed_during_test === false`.
* `"medium"`: Thiếu 1 trong các điều kiện trên (ví dụ bỏ qua bước đo thẻ nhưng đạt thang xám và không zoom).
* `"low"`: Bỏ qua hiệu chuẩn kích thước VÀ cảnh báo độ sáng thấp, hoặc thay đổi zoom giữa chừng.

---

## 5. Yêu cầu tích hợp vào `dev.matcauvong.com`

### 5.1. Kiến trúc mã nguồn đề xuất
Tổ chức thành một module độc lập (ví dụ `src/modules/color-vision/`) để dễ nhúng vào router và hệ thống quản lý hồ sơ hiện có:
* `constants/d15Caps.ts`: Dữ liệu 16 mảnh màu chuẩn (tọa độ $u'v'$, $L^*a^*b^*$, mã màu sRGB đã hiệu chuẩn, bảng dải góc trục Protan/Deutan/Tritan).
* `core/d15Scoring.ts`: Hàm thuần tính `step_error_score`, `crossing_count`, `confusion_angle_deg`, `axis_concentration_r`, và `classification`.
* `core/calibration.ts`: Tính `px_per_mm`, quy đổi góc thị giác sang pixel, đánh giá `reliability_level`.
* `components/PreTestCalibration.tsx`: Wizard 3 bước hiệu chuẩn (Thẻ/Thước $\rightarrow$ Thang xám $\rightarrow$ Checklist).
* `components/ScreeningTest.tsx`: Giao diện làm bài bảng giả đồng màu.
* `components/D15ArrangementTest.tsx`: Giao diện kéo-thả / click sắp xếp 15 mảnh màu.
* `components/D15ResultChart.tsx`: Component vẽ biểu đồ vòng D-15 (SVG/Canvas) kèm chức năng xuất ảnh và so sánh `OD` vs `OS`.

### 5.2. Tiêu chí nghiệm thu (Acceptance Criteria)
1. **Độc lập hai mắt:** Bác sĩ/người dùng có thể thực hiện liên tiếp `OD` rồi `OS` trong cùng một phiên khám và xem màn hình **so sánh song song 2 mắt** (hiển thị cả 2 biểu đồ D-15 cạnh nhau).
2. **Kiểm thử đơn vị (Unit Tests) cho thuật toán D-15:**
   * Chuỗi chuẩn `1..15`: trả về `step_error_score = 0`, `crossing_count = 0`, `classification = "normal_or_mild"`.
   * Chuỗi mô phỏng lỗi Protan, Deutan, Tritan mẫu: trả về đúng trục phân loại và số đường cắt chính xác.
   * Chuỗi ngẫu nhiên hoàn toàn: trả về `axis_concentration_r < 0.55` và `classification = "nonspecific_or_mixed"`.
3. **Tính tương thích thiết bị:** Hoạt động ổn định trên trình duyệt desktop (Chrome, Edge, Safari) và máy tính bảng (iPad/Android tablet), hỗ trợ cả chuột và cảm ứng.
4. **An toàn hiển thị:** Có banner/ghi chú miễn trừ trách nhiệm y khoa rõ ràng trên màn hình kết quả và bản in.