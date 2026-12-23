# ĐẶC TẢ NÂNG CẤP BÀI TEST BÃO HOÀ MÀU ĐỎ CHIA ĐÔI MÀN HÌNH QUA VÁCH NGĂN (`prompt-red-desat-split.md`)

**File mục tiêu cần sửa:** `modules/red_desat.js` và `js/exam_session_manager.js` (hàm `getClinicalInterpretation`)
**Môi trường thực thi:** OpenChamber (`deepseek-flash-v4.1`)

---

## 1. BỐI CẢNH LÂM SÀNG & LÝ DO THIẾT KẾ LẠI
Trong thực hành Thần kinh Nhãn khoa (Neuro-Ophthalmology), bài kiểm tra **Bão hoà màu đỏ (Red Desaturation Test)** dùng để phát hiện tổn thương dẫn truyền dây thần kinh thị giác (như viêm thị thần kinh).
* **Hạn chế của giao diện 1 ô vuông hiện tại:** Bệnh nhân phải che luân phiên từng mắt rồi cố nhớ độ đỏ của mắt trước để chỉnh thanh trượt, gây sai số trí nhớ màu sắc lớn và bị hiện tượng lóa/thích nghi võng mạc (Troxler fading).
* **Thiết kế mới (Split-Screen Septum Comparison):**
  1. Chia đôi màn hình thành **2 ngăn Trái / Phải đối xứng** ngăn cách bởi một **vách ngăn dọc ở chính giữa (Septum Divider)**.
  2. Trên lâm sàng, bác sĩ dựng tấm che (bìa chắn dọc) từ sống mũi bệnh nhân tới vạch chia giữa màn hình:
     * **Ngăn bên TRÁI màn hình** nằm trực diện trước **Mắt Trái (OS)** của bệnh nhân.
     * **Ngăn bên PHẢI màn hình** nằm trực diện trước **Mắt Phải (OD)** của bệnh nhân.
  3. **Quy trình cân chỉnh màu của bệnh nhân:**
     * Khởi đầu: Cả 2 ô màu đỏ ở Ngăn Trái (`OS`) và Ngăn Phải (`OD`) đều ở mức **100% bão hòa (`rgb(255, 0, 0)`)**.
     * Nếu một mắt bị tổn thương thần kinh thị giác, mắt đó sẽ nhìn thấy ô đỏ bên mình bị **xỉn/bạc màu hơn**, còn mắt lành nhìn thấy ô đỏ bên mình **đỏ tươi rực hơn**.
     * Vì màn hình không thể phát độ bão hòa lớn hơn `100%` cho mắt xỉn, người bệnh/bác sĩ sẽ **giữ nguyên ô của mắt nhìn xỉn ở `100%`** và **giảm dần thanh trượt của bên mắt nhìn tươi hơn** (ví dụ từ `100%` xuống `70%`) cho đến khi 2 mắt nhìn thấy 2 ô hai bên có màu đỏ xỉn **giống hệt nhau**.

---

## 2. LOGIC QUY ĐỔI KẾT QUẢ LÂM SÀNG (CỰC KỲ QUAN TRỌNG — TRÁNH ĐẢO NGƯỢC MẮT BỆNH!)
Khi người bệnh hạ thanh trượt của **mắt nhìn tươi hơn (mắt lành)** xuống mức $X\%$ (ví dụ `70%`) để trông giống với **mắt nhìn xỉn hơn (mắt bệnh)** đang để ở mức phát `100%`:
* **Ý nghĩa sinh lý:** 100% ánh sáng đỏ đi vào mắt xỉn chỉ tạo ra cảm giác màu tương đương 70% ánh sáng đỏ đi vào mắt lành!
* **Do đó, công thức quy đổi ra Kết quả Cảm nhận Bão hoà Đỏ của từng mắt (Perceived Red Saturation) để báo cáo bệnh án là:**
  * Giả sử thanh trượt màn hình bên Trái (`OS`) là $S_{\text{left}}$ (`0–100%`) và bên Phải (`OD`) là $S_{\text{right}}$ (`0–100%`):
  * **Trường hợp cả 2 bên bằng nhau ($S_{\text{left}} === S_{\text{right}}$):**
    * Cảm nhận Mắt Phải (`OD`): **`100%`**
    * Cảm nhận Mắt Trái (`OS`): **`100%`**
    * Chênh lệch ($\Delta$): **`0%`** $\rightarrow$ *Hai mắt cảm nhận bão hòa đỏ cân bằng (Bình thường)*.
  * **Trường hợp hạ Ngăn Trái ($S_{\text{left}} < S_{\text{right}}$, thường là $S_{\text{left}} < 100\%$ và $S_{\text{right}} = 100\%$):**
    * Nghĩa là **Mắt Trái (OS) nhìn tươi hơn** (nên phải hạ màu màn hình bên trái xuống để khớp với mắt phải bị xỉn).
    * **Cảm nhận Mắt Trái (`OS` - Mắt tươi hơn):** **`100%`** (Mắt tham chiếu)
    * **Cảm nhận Mắt Phải (`OD` - Mắt xỉn hơn):** **$\text{round}\left(\frac{S_{\text{left}}}{S_{\text{right}}} \times 100\right)\%$** (khi $S_{\text{right}} = 100\%$ thì chính bằng **$S_{\text{left}}\%$**)
    * **Độ suy giảm ($\Delta$):** **`(100 - OD_perceived)%`** tại **Mắt Phải (OD)**.
  * **Trường hợp hạ Ngăn Phải ($S_{\text{right}} < S_{\text{left}}$, thường là $S_{\text{right}} < 100\%$ và $S_{\text{left}} = 100\%$):**
    * Nghĩa là **Mắt Phải (OD) nhìn tươi hơn** (nên phải hạ màu màn hình bên phải xuống để khớp với mắt trái bị xỉn).
    * **Cảm nhận Mắt Phải (`OD` - Mắt tươi hơn):** **`100%`** (Mắt tham chiếu)
    * **Cảm nhận Mắt Trái (`OS` - Mắt xỉn hơn):** **$\text{round}\left(\frac{S_{\text{right}}}{S_{\text{left}}} \times 100\right)\%$** (khi $S_{\text{left}} = 100\%$ thì chính bằng **$S_{\text{right}}\%$**)
    * **Độ suy giảm ($\Delta$):** **`(100 - OS_perceived)%`** tại **Mắt Trái (OS)**.

---

## 3. YÊU CẦU GIAO DIỆN (UI) & TRẢI NGHIỆM ĐIỀU KHIỂN (UX) TRONG `modules/red_desat.js`

### 3.1. Bố cục Chia đôi Màn hình (Split-Screen 50/50) & Vạch đặt Tấm che
1. **Nền toàn vùng đo:** Màu xám trung tính đẳng chói (`#808080` / `rgb(128, 128, 128)`) để không gây lệch thích nghi sáng tối và khớp với điểm bão hòa 0% của `hsl(0, S%, 50%)`.
2. **Vạch phân cách dọc chính giữa (Septum Line):**
   * Đường kẻ dọc ở chính giữa màn hình (`width: 4px`, nét đứt hoặc vạch chia rõ ràng màu trắng/vàng dịu `#E5E7EB` trên nền xám).
   * Ở phía trên đỉnh vạch phân cách, hiển thị badge hướng dẫn gọn:
     `👃 Vạch đặt tấm che dọc giữa 2 mắt — Hãy giảm thanh trượt của bên nhìn ĐỎ TƯƠI HƠN cho đến khi 2 bên giống màu nhau`
3. **Hai Ngăn Trái (OS) và Phải (OD) đối xứng:**
   * **Ngăn Bên Trái:**
     * Tiêu đề phía trên ô màu: `👁️ MẮT TRÁI (OS) — Ngăn Trái`
     * Ô vuông màu đỏ bo góc lớn ở tâm ngăn trái (màu nội suy theo `hsl(0, S_left%, 50%)`).
     * Cụm điều khiển ngay dưới ô bên trái: Nút `▼ (-5%)`, Thanh trượt `S_left` (`0% – 100%`, bước `1%`, mặc định `100%`), Nút `▲ (+5%)`, và nhãn hiển thị: `Mức phát màn hình OS: [S_left]%`.
   * **Ngăn Bên Phải:**
     * Tiêu đề phía trên ô màu: `👁️ MẮT PHẢI (OD) — Ngăn Phải`
     * Ô vuông màu đỏ bo góc lớn ở tâm ngăn phải (màu nội suy theo `hsl(0, S_right%, 50%)`).
     * Cụm điều khiển ngay dưới ô bên phải: Nút `▼ (-5%)`, Thanh trượt `S_right` (`0% – 100%`, bước `1%`, mặc định `100%`), Nút `▲ (+5%)`, và nhãn hiển thị: `Mức phát màn hình OD: [S_right]%`.
   * **Thanh trượt phụ điều chỉnh "Khoảng cách giữa 2 ô đỏ (Septum Gap)":** Cho phép thu hẹp hoặc nới rộng khoảng cách ngang giữa 2 ô vuông đỏ (từ `40px` đến `320px`, mặc định `140px`) để phù hợp với cả tấm che ngắn (30–40 cm) lẫn tấm che dài.

### 3.2. Hỗ trợ Bàn phím Laptop & Điều khiển từ xa GS10
* Dùng phím **`ArrowLeft` / `ArrowRight`**: Chọn ngăn đang điều chỉnh (chuyển khung viền sáng active giữa **Ngăn Trái - OS** và **Ngăn Phải - OD**).
* Dùng phím **`ArrowDown` / `ArrowUp`**: Giảm / Tăng độ bão hòa (`-5%` / `+5%`, giữ `Shift` là `±1%`) của ngăn đang được chọn.
* Dùng phím **`R` hoặc nút `"↺ Đặt lại 100%"`**: Đưa cả 2 ngăn về `100% - 100%`.
* Dùng phím **`Enter` hoặc nút `"💾 Lưu kết quả vào bệnh án"`**: Lưu ngay kết quả khám.

### 3.3. Bảng Kết quả Lâm sàng Trực tiếp (Live Clinical Result Card)
Hiển thị rõ ràng bảng tổng hợp kết quả thời gian thực (ở dưới cùng hoặc góc phải trên, không đè lên 2 ô màu):
* **Mức phát màn hình hiện tại:** `Ngăn Trái (OS): [S_left]% | Ngăn Phải (OD): [S_right]%`
* **Báo cáo Cảm nhận Bão hoà Đỏ (Ghi vào Bệnh án):**
  * **Mắt Phải (OD):** `[OD_perceived]%` *(kèm nhãn: `Mắt nhìn tươi hơn / Tham chiếu` hoặc `Mắt nhìn xỉn hơn — Giảm [Δ]%`)*
  * **Mắt Trái (OS):** `[OS_perceived]%` *(kèm nhãn: `Mắt nhìn tươi hơn / Tham chiếu` hoặc `Mắt nhìn xỉn hơn — Giảm [Δ]%`)*
  * **Độ chênh lệch hai mắt ($\Delta$):** `[Δ]%`
* **Cảnh báo tự động:**
  * Nếu $\Delta = 0\%$: Nhãn xanh `✓ Hai mắt cảm nhận bão hòa màu đỏ cân bằng (OD: 100%, OS: 100%)`.
  * Nếu $1\% \le \Delta < 15\%$: Nhãn vàng `ℹ️ Chênh lệch nhẹ ([Δ]%) tại [Mắt xỉn] — Trong giới hạn theo dõi`.
  * Nếu $\Delta \ge 15\%$: Nhãn cảnh báo đỏ `⚠️ [Mắt xỉn] suy giảm bão hòa màu đỏ [Δ]% (Chỉ đạt [Perceived]% so với [Mắt tươi] 100%) — Nghi ngờ tổn thương dẫn truyền dây thần kinh thị giác (Optic Neuropathy), khuyến nghị kiểm tra RAPD (Marcus Gunn).`

---

## 4. CẤU TRÚC DỮ LIỆU GỬI VÀO BỆNH ÁN (`visionTestCompleted` & PDF Report)
Khi bấm **"💾 Lưu kết quả"**, phát sự kiện `visionTestCompleted` với đầy đủ thông tin một lần duy nhất (không cần lưu rời từng mắt như bản cũ):
```javascript
{
  test_type: 'Red Desaturation (Bão hoà màu đỏ)',
  eye: 'OU (So sánh 2 mắt qua vách ngăn)',
  value: `OD: ${odPerceived}% | OS: ${osPerceived}% (Chênh lệch: ${delta}%)`,
  metrics: {
    'Cảm nhận Mắt Phải (OD)': `${odPerceived}%`,
    'Cảm nhận Mắt Trái (OS)': `${osPerceived}%`,
    'Mắt nhìn xỉn hơn': weakerEyeLabel, // 'Không (Cân bằng)' | 'Mắt Phải (OD)' | 'Mắt Trái (OS)'
    'Chênh lệch OD/OS': `${delta}%`,
    'Mức phát màn hình (Trái OS / Phải OD)': `${sLeft}% / ${sRight}%`,
    'Cảnh báo lâm sàng': clinicalWarningText
  }
}
```
Đồng thời cập nhật hàm `getClinicalInterpretation(result)` trong `js/exam_session_manager.js` để hiển thị chính xác mắt nào đạt bao nhiêu `%` và mắt nào bị suy giảm bao nhiêu `%` trong cột **"Nhận định Lâm sàng Tham chiếu"** của báo cáo PDF.

---

## 5. KIỂM CHỨNG BẮT BUỘC (PLAYWRIGHT TEST)
1. Mở bài test **Bão hoà màu đỏ**: xác nhận có đủ 2 ô đỏ bên Trái (`OS`) và bên Phải (`OD`) ngăn cách bởi vạch chia dọc ở giữa, cả 2 khởi đầu ở `100%`.
2. Kéo giảm thanh trượt **Ngăn Trái (`OS`)** xuống `75%` (giữ Ngăn Phải `OD` ở `100%`):
   * Ô bên trái đổi sang màu đỏ nhạt `hsl(0, 75%, 50%)`, ô bên phải giữ nguyên đỏ tươi `rgb(255, 0, 0)`.
   * Bảng kết quả hiển thị đúng: **Cảm nhận Mắt Trái (OS): `100%` (Mắt tươi hơn)**, **Cảm nhận Mắt Phải (OD): `75%` (Mắt xỉn hơn — Giảm `25%`)**, và hiện cảnh báo đỏ nghi ngờ bệnh lý thị thần kinh tại **Mắt Phải (OD)** kèm khuyến nghị khám RAPD.
3. Thử phím `ArrowLeft` / `ArrowRight` để đổi ngăn active và `ArrowDown` / `ArrowUp` để chỉnh % bão hòa: hoạt động mượt mà, không văng lỗi console.
4. Bấm **"💾 Lưu kết quả"** và mở báo cáo khám bệnh: cột kết quả và cột Nhận định Lâm sàng hiển thị đúng `OD: 75% | OS: 100% (OD giảm 25%)`.
