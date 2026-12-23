# BÁO CÁO NGHIÊN CỨU KHẢ THI, ĐẶC TẢ & TÀI LIỆU KỸ THUẬT: SỐ HOÁ TEST ANOMALOSCOPE

> **Vai trò đánh giá:** Kiến trúc sư trưởng / Reviewer (Neon) — dự án `vision-therapy-webapp` (`app.matcauvong.com`)  
> **Nguồn đối chiếu bắt buộc đã rà soát:** [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md), [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md), [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md), [package.json](file:///home/thebom/vision-therapy-webapp/package.json), [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js), [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js), [calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js), [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js), [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) (và đối chiếu thêm [index.html](file:///home/thebom/vision-therapy-webapp/index.html), [red_desat.js](file:///home/thebom/vision-therapy-webapp/modules/red_desat.js), [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js)).

---

## 1. Y VĂN ANOMALOSCOPE

### 1.1. Nguyên lý quang học Nagel (Rayleigh Match — trục Đỏ–Lục)
Anomaloscope kiểu Nagel (Nagel Type I, 1907; cùng các biến thể hiện đại chuẩn DIN 6160 như Oculus HMC-Anomaloskop) khai thác **phương trình Rayleigh (1881)**:
- **Trường quan sát:** Hình tròn đường kính góc thị giác **$2^\circ$** nhìn qua thị kính tối (loại bỏ ánh sáng tạp, khu trú trong hố trung tâm *fovea*, hạn chế ảnh hưởng tế bào que và sắc tố hoàng điểm ngoại tâm), chia ngang thành 2 bán nguyệt tiếp giáp nhau:
  - **Nửa hỗn hợp (trên):** Hỗn hợp cộng tính của hai ánh sáng **đơn sắc quang phổ hẹp** ($\text{FWHM} \approx 5\text{–}10\text{ nm}$): **Lục $\lambda_G = 546\text{ nm}$** (vạch thủy ngân) và **Đỏ $\lambda_R = 670\text{ nm}$** (hoặc $666\text{ nm}$ trên HMC). Núm xoay hỗn hợp chia thang chuẩn **$0 \rightarrow 73$** ($0$: thuần lục; $73$: thuần đỏ).
  - **Nửa tham chiếu (dưới):** Ánh sáng **đơn sắc Vàng $\lambda_Y = 589\text{ nm}$** (vạch D của Natri). Núm xoay thứ hai điều chỉnh **độ sáng (luminance)** trên thang chuẩn **$0 \rightarrow 73$**.
- **Bản chất sinh lý (tại sao chỉ 3 bước sóng trên $540\text{ nm}$):** Ở vùng $\lambda > 540\text{ nm}$, độ nhạy của tế bào nón S (*short-wavelength*) gần như bằng $0$. Không gian sắc giác 3 chiều thu gọn thành **không gian 2 chiều thuần túy của nón L và nón M**. Do đó, một hỗn hợp $R(670) + G(546)$ tạo cảm giác trùng khít (*metameric match*) với $Y(589)$ khi và chỉ khi tổng kích thích lên nón L và nón M của hai nửa bằng nhau — **mặc dù phổ vật lý của hai nửa hoàn toàn khác nhau**.

### 1.2. Nguyên lý Moreland Match (trục Xanh–Vàng / Tritan)
Đánh giá trục xanh–vàng (hệ nón S — bẩm sinh rất hiếm, nhưng **rất quan trọng trong bệnh lý võng mạc / thần kinh thị giác mắc phải** theo quy luật Köllner) khó hơn vì ánh sáng bước sóng ngắn bị hấp thụ mạnh và biến thiên lớn theo tuổi bởi **thủy tinh thể** và **sắc tố hoàng điểm** (*macular pigment*, đỉnh hấp thụ ~460 nm).
- **Phương trình Moreland (1978/1984, tích hợp trên HMC-Anomaloskop):**
  - **Nửa hỗn hợp:** Ánh sáng đơn sắc **Chàm-Lam $436\text{ nm}$** + **Lục-Lam $490\text{ nm}$**.
  - **Nửa tham chiếu:** Ánh sáng đơn sắc **Lam-Lục $480\text{ nm}$** được khử bão hoà có kiểm soát bằng một lượng nhỏ ánh sáng **Vàng $580\text{ nm}$**.
- Cặp bước sóng $436\text{ nm} / 490\text{ nm}$ được chọn sao cho sự thay đổi mật độ sắc tố hoàng điểm ảnh hưởng tương đương lên cả hai thành phần, từ đó cô lập sự biến đổi của opsin nón S hoặc tổn thương đường dẫn truyền xanh–vàng.

### 1.3. Các đại lượng đo chuẩn
1. **Điểm giữa khoảng khớp (Matching Midpoint, $R_m$):** Trung điểm của dải giá trị tỷ lệ đỏ–lục mà bệnh nhân thấy hai nửa hoàn toàn giống nhau. Ở người tam sắc bình thường, $R_m \approx 40\text{–}45$ (thang 0–73, tùy hiệu chuẩn máy).
2. **Độ rộng khoảng khớp (Matching Range, $\Delta R = R_{\max} - R_{\min}$):**
   - Bình thường: rất hẹp ($\Delta R \approx 2\text{–}5$ đơn vị).
   - Bất thường tam sắc (*anomalous trichromacy*): dịch chuyển $R_m$ và thường mở rộng $\Delta R$; thể nặng (*extreme anomalous trichromacy*) có $\Delta R$ rất rộng, có thể chạm một hoặc gần hết hai đầu thang nhưng vẫn từ chối khớp ở ít nhất một vùng hoặc có hành vi thích nghi khác dichromat.
   - Nhị sắc (*dichromacy* — protanopia / deuteranopia): **khớp toàn bộ dải $0 \rightarrow 73$** ($\Delta R = 73$) chỉ cần chỉnh độ sáng nửa vàng $Y$ tương ứng.
3. **Thương số bất thường — Anomalous Quotient ($AQ$, Trendelenburg / Franceschetti):**
   $$AQ = \frac{(73 - R_p) / R_p}{(73 - R_n) / R_n} = \frac{(G/R)_{\text{bệnh nhân}}}{(G/R)_{\text{chuẩn bình thường}}}$$
   - **Bình thường (Normal trichromat):** $AQ \approx 0.7 \text{–} 1.4$ (chuẩn hóa quanh $1.0$).
   - **Protanomaly (yếu đỏ — nón L bị dịch đỉnh sang sóng ngắn $L'$):** cần nhiều ánh sáng đỏ 670 nm hơn để cân bằng $\Rightarrow R_p > R_n \Rightarrow \mathbf{AQ < 0.7}$ (điển hình $0.1\text{–}0.6$).
   - **Deuteranomaly (yếu lục — nón M bị dịch đỉnh sang sóng dài $M'$):** cần nhiều ánh sáng lục 546 nm hơn $\Rightarrow R_p < R_n \Rightarrow \mathbf{AQ > 1.4}$ (điển hình $1.5\text{–}10+$).
4. **Độ dốc độ sáng nửa vàng theo tỷ lệ đỏ ($Y(R)$ — đặc hiệu cho phân biệt Protanope vs Deuteranope):**
   - **Protanope (mất nón L):** ánh sáng đỏ 670 nm trở nên **rất tối** (giảm nhạy sáng vùng bước sóng dài). Khi khớp ở thuần lục ($R=0$) cần $Y \approx 30\text{–}40$, nhưng ở thuần đỏ ($R=73$) phải hạ đèn vàng xuống rất tối ($Y \approx 2\text{–}5$) $\Rightarrow$ đường $Y(R)$ có **độ dốc âm rất mạnh**.
   - **Deuteranope (mất nón M):** độ nhạy sáng vùng 670 nm gần như bảo toàn, nên khớp được toàn dải $0\text{–}73$ với $Y \approx 14\text{–}16$ **gần như không đổi** (đường $Y(R)$ gần nằm ngang).

### 1.4. Vì sao Anomaloscope là tiêu chuẩn vàng (Gold Standard)
- **Tách biệt tuyệt đối Protan vs Deutan** ở mức sinh lý thụ thể quang (vùng $> 540\text{ nm}$ không nhiễu nón S).
- **Phân biệt chắc chắn *Anomalous Trichromacy* vs *Dichromacy*** (điều mà Ishihara không làm được, và D-15 thường bỏ sót các ca anomaly nhẹ–trung bình hoặc dễ nhầm giữa extreme anomaly với dichromacy).
- **Định lượng chính xác mức độ nặng** qua cặp chỉ số $(AQ, \Delta R)$ và đánh giá hiện tượng thích nghi sắc thái (*chromatic adaptation / Umstimmung*), là căn cứ pháp lý trong giám định nghề nghiệp (hàng không, hàng hải, đường sắt, quân sự) và phân loại kiểu hình đối chiếu di truyền học gen `OPN1LW`/`OPN1MW`.

---

## 2. ĐÁNH GIÁ KHẢ THI SỐ HOÁ (TRUNG THỰC & KHÓ TÍNH)

**Kết luận thẳng thắn:** **KHÔNG KHẢ THI ở mức lâm sàng / chẩn đoán** trên màn hình sRGB phổ thông (máy tính, tablet, TV/Android Box phòng khám). Đây **không phải bài toán thuật toán có thể "khắc phục bằng phần mềm"**, mà là **giới hạn vật lý tuyệt đối của phần cứng hiển thị 3 kênh phổ rộng**.

### 2.1. Bốn rào cản vật lý không thể vượt qua

#### Rào cản 1 (Chí mạng nhất): Sụp đổ Metamerism — "Bẫy Isomeric Match"
Anomaloscope chỉ hoạt động được vì hai nửa trường có **phổ phát xạ vật lý khác nhau** (hỗn hợp $546 + 670\text{ nm}$ vs đơn sắc $589\text{ nm}$), buộc hệ nón L/M của bệnh nhân phải tích phân phổ khác nhau rồi mới so sánh.

Trên màn hình sRGB 3 kênh phát xạ $S_R(\lambda), S_G(\lambda), S_B(\lambda)$:
- Nửa "hỗn hợp đỏ + lục" phát phổ: $P_{\text{mix}}(\lambda) = a \cdot S_R(\lambda) + b \cdot S_G(\lambda)$.
- Nửa "vàng tham chiếu" **không hề có đèn đơn sắc 589 nm**; màn hình chỉ tạo màu vàng bằng cách trộn chính 2 kênh đỏ và lục đó: $P_{\text{ref}}(\lambda) = c \cdot (r_0 S_R(\lambda) + g_0 S_G(\lambda))$.
- Khi bệnh nhân kéo thanh trượt đến đúng tỷ lệ $a/b = r_0/g_0$ và độ sáng $a = c \cdot r_0$, ta thu được:
  $$P_{\text{mix}}(\lambda) \equiv P_{\text{ref}}(\lambda) \quad \forall \lambda$$
- Tức là hai nửa trở thành **đồng phổ tuyệt đối (isomeric match)** chứ không phải đồng sắc cảm nhận (*metameric match*). Với **mọi hàm nhạy phổ tế bào nón** $C^*(\lambda)$ — kể cả bình thường, protanomalous nặng, deuteranomalous nặng, dichromat hay thậm chí người mù màu hoàn toàn (achromat):
  $$\int P_{\text{mix}}(\lambda)\,C^*(\lambda)\,d\lambda \equiv \int P_{\text{ref}}(\lambda)\,C^*(\lambda)\,d\lambda$$
- **Hệ quả thảm họa:** Bệnh nhân rối loạn sắc giác nặng vẫn sẽ khớp hai nửa tại **đúng vị trí bình thường ($r_0/g_0$)**! Nói cách khác, **không tồn tại dịch chuyển điểm khớp ($AQ$ luôn giả tạo quanh $1.0$)** — bất kỳ phần mềm web nào tuyên bố tính ra $AQ$ từ phép trộn R+G so với vàng sRGB đều **sai về bản chất vật lý**.
- *(Ghi chú phản biện nâng cao)*: Muốn phá đồng phổ trên màn hình 3 kênh để tạo metamerism yếu (kiểu thí nghiệm phòng lab), buộc phải thêm kênh $B$ vào một nửa — nhưng kênh $B$ lập tức kích thích **nón S**, phá hủy giả thiết 2 chiều L/M của phương trình Rayleigh và đưa sai số hấp thụ thủy tinh thể/hoàng điểm vào phép đo. Muốn làm Rayleigh match điện tử đúng vật lý cần phần cứng **4 nguồn phát độc lập (4-primary display / 3 LED băng hẹp riêng biệt + nguồn vàng 589 nm)**, không phải màn hình sRGB.

#### Rào cản 2: Phổ phát xạ băng rộng & thiếu bước sóng đỏ sâu 670 nm
- Đỉnh phát xạ kênh Đỏ của đa số tấm nền W-LED IPS/VA/TN phổ thông nằm ở **$610\text{–}635\text{ nm}$**, không phải $670\text{ nm}$; kênh Lục có $\text{FWHM} \approx 50\text{–}80\text{ nm}$ tràn sang cả vùng lam ($<500\text{ nm}$) lẫn vùng vàng–đỏ ($>600\text{ nm}$).
- Tại $670\text{ nm}$, tỷ số nhạy sáng $L/M \approx 10\text{–}20:1$ và protan bị tối sập độ sáng rất rõ. Tại $620\text{ nm}$, tỷ số $L/M$ giảm mạnh và hiện tượng giảm sáng đặc hiệu của protan yếu đi nhiều $\Rightarrow$ **không thể tách Protanope vs Deuteranope dựa vào độ dốc $Y(R)$** như Nagel.

#### Rào cản 3: Thiếu hiệu chuẩn quang phổ, phi tuyến Gamma/EOTF & biến thiên thiết bị
- Ứng dụng web chỉ xuất tín hiệu sRGB 8-bit (`0..255`), không đọc được phổ phát xạ thực tế (SPD) của màn hình, không kiểm soát được:
  - Profile ICC của hệ điều hành / trình duyệt, chế độ màu TV (*Vivid / Dynamic / Cinema* trên Android TV Box — thiết bị thực tế của dự án theo [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md) và [controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js)).
  - Gamma/EOTF thực tế (chỉ sai lệch $\gamma = 2.0$ vs $2.4$ đã làm biến dạng hoàn toàn tỷ lệ tuyến tính năng lượng $R/G$).
  - Độ lệch màu theo góc nhìn (tấm nền TN/VA), lão hóa đèn nền, Night Shift / True Tone / lọc ánh sáng xanh.
- Ngay trong [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L491-L493) (TASK-05), dự án đã từng rút kinh nghiệm với `modules/crosstalk.js`: không thể tin hằng số bù màu khi chưa đo bằng colorimeter trên từng TV cụ thể. Với Anomaloscope, yêu cầu chính xác quang phổ còn khắt khe hơn anaglyph gấp nhiều lần.

#### Rào cản 4: Điều kiện môi trường & góc thị giác mở
- Anomaloscope có ống quan sát tối chuẩn hoá đồng tử/độ rọi võng mạc và góc $2^\circ$ cố định. Màn hình phòng khám chịu ánh sáng trần phản chiếu (*veiling glare*) làm giảm độ bão hòa và thay đổi độ tương phản sáng giữa hai nửa trường.

### 2.2. Một bài "matching" bằng sRGB trên màn hình đo được gì và KHÔNG đo được gì?

| Hạng mục | Đo / làm được trên sRGB? | Giải thích ngắn gọn |
|---|---|---|
| Điểm khớp Rayleigh & chỉ số $AQ$ | **KHÔNG** | Đồng phổ (*isomeric match*) khi dùng chung 2 kênh R, G; bệnh nhân anomaly vẫn khớp tại cùng điểm với người bình thường. |
| Phân biệt Protanomaly vs Deuteranomaly | **KHÔNG** | Không có dịch chuyển $AQ$ đáng tin cậy và không có bước sóng 670 nm để đo suy giảm sáng đặc hiệu của protan. |
| Phân biệt Dichromacy vs Anomalous Trichromacy | **KHÔNG** (đáng tin cậy) | Không xác định được đường $Y(R)$ chuẩn Nagel; chỉ nhận diện được biên độ bất nhạy thô khi bệnh nhân kéo rất rộng nhưng rất dễ âm tính giả / dương tính giả do sai lệch luminance màn hình. |
| Moreland match (trục Tritan) | **KHÔNG** | Càng bất khả thi do không có nguồn đơn sắc 436/480/490 nm để triệt tiêu sắc tố hoàng điểm. |
| Minh hoạ trực quan nguyên lý ghép màu cho tư vấn/giảng dạy | **CÓ** | Cho phép bác sĩ giải thích khái niệm "trộn đỏ + lục để khớp vàng" và minh hoạ mô phỏng (mô phỏng góc nhìn bình thường / protan / deutan theo ma trận Brettel/Viénot) cho bệnh nhân/phụ huynh. |

### 2.3. Nguy cơ an toàn y khoa lớn nhất & Mâu thuẫn với `specs_md/D15-SPEC.md`
1. **Nguy cơ lớn nhất — Âm tính giả có vỏ bọc "khoa học" (*False Negative / Automation Bias*):** Bệnh nhân protanomalous/deuteranomalous thật làm bài "Anomaloscope web", khớp đúng điểm đồng phổ $r_0/g_0$, app báo "$AQ \approx 1.00$ — Bình thường". Người bệnh hoặc KTV tin nhầm kết quả ngang máy Nagel thật $\Rightarrow$ **bỏ sót rối loạn sắc giác**, dẫn tới tư vấn sai nghề nghiệp hoặc bỏ sót bệnh lý thần kinh thị giác/võng mạc mắc phải.
2. **Mâu thuẫn trực diện với Mục 1.2 của [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L15-L19):**
   - Mục 1.2 ghi nguyên văn: *"Công cụ phục vụ **sàng lọc, theo dõi hỗ trợ và định hướng lâm sàng**; **không thay thế thiết bị quang học chuẩn (Anomaloscope)** hoặc bộ bảng in tiêu chuẩn trong giám định y khoa chính thức."*
   - Đưa một module chấm điểm "Anomaloscope số hoá" vào app sẽ **trực tiếp vi phạm cam kết an toàn y khoa** đã đóng đinh trong `D15-SPEC.md` và mục *Clinical Constraints* trong [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L326-L329).
3. **Cảnh báo bổ sung về lệch kiến trúc trong `D15-SPEC.md` (reviewer note):** Mục 5.1 của [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L222-L230) hiện đề xuất cấu trúc React/TypeScript (`src/modules/color-vision/*.ts`, `*.tsx`), **KHÔNG khớp** với kiến trúc thật của repo (`vision-therapy-webapp` là **Vanilla JS ES modules**, không bundler, không React/TS theo [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md#L51) và [package.json](file:///home/thebom/vision-therapy-webapp/package.json)). Mọi spec mới bắt buộc phải viết đúng kiến trúc Vanilla JS ES modules.

---

## 3. ĐỀ XUẤT PHƯƠNG ÁN THAY THẾ & ĐẶC TẢ PHẦN KHẢ THI DUY NHẤT (SPECS)

### 3.1. Lập trường kiến trúc (Reject chẩn đoán — Đề xuất thay thế)
- **Từ chối (REJECT)** việc xây dựng "Anomaloscope chẩn đoán / chấm điểm $AQ$" trên webapp.
- **Phương án thay thế khuyến nghị theo thứ tự ưu tiên:**
  1. **Ưu tiên 1 (Giá trị lâm sàng thật trên sRGB):** Chuyển nguồn lực sang triển khai **Module Sắc Giác Sàng Lọc + Farnsworth–Munsell D-15** theo [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md) (viết lại kiến trúc sang Vanilla JS ES modules), đồng thời nâng cấp [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) (hiện chỉ là 8 ảnh tĩnh Grid/Slider, chưa có chấm điểm, chưa tách OD/OS, chưa đẩy EMR). Trên màn hình sRGB, bộ đôi **Bảng giả đồng màu có nhiễu độ sáng (luminance noise) + Sắp xếp sắc độ D-15** (và nếu mở rộng sau: *Cone Contrast Test* dạng ngưỡng tương phản) mới có cơ sở khoa học khả thi ở mức sàng lọc.
  2. **Ưu tiên 2 (Chỉ làm nếu bác sĩ xác nhận có nhu cầu tư vấn/đào tạo):** Xây dựng **Module Mô phỏng Giáo dục Nguyên lý Anomaloscope (Rayleigh Match Explainer)** — công cụ trực quan hóa nguyên lý, **KHÔNG chấm điểm chẩn đoán, KHÔNG tính $AQ$, KHÔNG ghi kết luận Protan/Deutan vào EMR**.

Dưới đây là **SPECS đầy đủ cho đúng phần khả thi duy nhất (Phương án 2 — Module Giáo dục / Minh hoạ Nguyên lý)**, khớp 100% kiến trúc hiện hành của `vision-therapy-webapp`. Nếu bác sĩ chọn **hoãn hẳn**, không cần triển khai spec này.

---

### ĐẶC TẢ KỸ THUẬT (SPEC): MODULE MÔ PHỎNG GIÁO DỤC NGUYÊN LÝ RAYLEIGH MATCH (`retina-anomaloscope-edu`)

#### 3.2.1. Định vị, Phạm vi & Ràng buộc An toàn Cứng (Hard Safety Guardrails)
1. **Định danh & Nhãn hiển thị bắt buộc:**
   - `id`: `'retina-anomaloscope-edu'`
   - `label`: `'Mô phỏng Anomaloscope (Giáo dục)'`
   - Vị trí menu trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html): nhóm `data-group="neuro"` (ngay cạnh `retina-ishihara` và `neuro-red-desat`).
2. **Các cấm kỵ tuyệt đối (Non-negotiable):**
   - **CẤM** tính hoặc hiển thị `AQ` (Anomalous Quotient), điểm chẩn đoán, hay nhãn kết luận *"Bình thường / Protan / Deutan / Đạt / Không đạt"*.
   - **CẤM** gọi tên trên UI là "Đo Anomaloscope" hay "Chẩn đoán sắc giác".
   - **BẮT BUỘC** hiển thị banner miễn trừ cố định (không cho phép ẩn) ở đầu vùng mô phỏng:  
     *"MÔ PHỎNG GIÁO DỤC NGUYÊN LÝ — Màn hình sRGB không thể tái tạo ánh sáng đơn sắc của Anomaloscope quang học. KHÔNG dùng kết quả này để chẩn đoán hoặc loại trừ rối loạn sắc giác."*
3. **Hai chế độ hoạt động rõ ràng:**
   - **Chế độ A — Khám phá tương tác (Interactive Rayleigh Principle):** Hai bán nguyệt đặt trong trường tròn $2^\circ$ trên nền xám trung tính (`#808080`, cùng chuẩn với [red_desat.js](file:///home/thebom/vision-therapy-webapp/modules/red_desat.js) và mục A.2 của [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md)). Thanh trượt 1 chỉnh tỷ lệ trộn tuyến tính ánh sáng Đỏ–Lục ($0\text{–}73$ đơn vị mô phỏng), Thanh trượt 2 chỉnh độ sáng nửa Vàng ($0\text{–}73$). Có biểu đồ phổ minh hoạ (SVG) cho thấy rõ sự khác biệt giữa **phổ đơn sắc Nagel thật (3 vạch 546/589/670 nm)** và **phổ băng rộng màn hình sRGB** để người dùng hiểu trực tiếp giới hạn vật lý.
   - **Chế độ B — Mô phỏng góc nhìn bệnh lý (Clinician Teaching Presets):** Bác sĩ chọn preset minh hoạ (*Tam sắc bình thường / Protanomaly / Deuteranomaly / Protanopia / Deuteranopia*) để biểu diễn **vị trí khoảng khớp lý thuyết trên máy Nagel thật** (đường trục $0\text{–}73$ + dải khoảng khớp $\Delta R$ + đồ thị $Y(R)$ lý thuyết) kết hợp bộ lọc mô phỏng thị giác (Brettel/Viénot) minh hoạ cho bệnh nhân/phụ huynh.

#### 3.2.2. Kiến trúc mã nguồn (Khớp Vanilla JS ES Modules của repo)
Không thêm bất kỳ framework (React/TS) hay dependency npm mới nào (tuân thủ [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md) và [package.json](file:///home/thebom/vision-therapy-webapp/package.json)):
- **`modules/anomaloscope_edu_core.js`** (Pure functions, không chạm DOM — tách logic theo nguyên tắc mục 1.2 [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md#L18)):
  - `srgbToLinear(c)` / `linearToSrgb(c)` theo hàm mảnh sRGB chuẩn (tái sử dụng hoặc đồng bộ chuẩn với [modules/crosstalk.js](file:///home/thebom/vision-therapy-webapp/PLAN.md#L472-L481), **không** dùng xấp xỉ $\gamma = 2.2$).
  - `mixRayleighPreviewRgb(ratio0to73, yellowLum0to73)`: tính màu sRGB hiển thị trên nền tuyến tính (chỉ để minh hoạ mượt, kèm chú thích `isomeric_srgb_only: true`).
  - `computeFieldDiameterPx(pxPerMm, distanceM, angleDeg = 2)`: quy đổi trường $2^\circ$ sang pixel:
    $$D_{\text{px}} = 2 \cdot (d_{\text{m}} \cdot 1000) \cdot \tan\!\left(\frac{2^\circ}{2}\right) \cdot \text{px\_per\_mm}$$
    (kẹp an toàn hiển thị trong vùng viewport nếu màn hình quá nhỏ ở `390×844`).
  - `computeReliabilityContext({ sizeCalibrated, zoomChanged, dprInitial, dprCurrent })`: luôn trả về `reliability_level: 'educational_only'` cùng metadata kiểm tra kích thước góc $2^\circ$ và trạng thái zoom.
  - `THEORETICAL_NAGEL_PROFILES`: bảng dữ liệu y văn chuẩn cho 5 kiểu hình (Normal, Protanomaly, Deuteranomaly, Protanopia, Deuteranopia) gồm dải $R$, dải $Y(R)$, dải $AQ$ tham khảo y văn (chỉ hiển thị trong tab **Biểu đồ Y văn Nagel**, tách biệt hoàn toàn với thanh trượt người dùng).
- **`modules/anomaloscope_edu.js`** (Module UI đăng ký vào [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js)):
  - Export default `anomaloscopeEduModule` theo interface chuẩn: `{ id, label, steps: [0], customControls: true, render(), cleanup(), randomize() }`.
  - **Không** dùng CSS `filter`, `backdrop-filter`, `mix-blend-mode` lên vùng tròn kích thích.
  - Vẽ trường tròn $2^\circ$ bằng HTML5 Canvas 2D (nhân `window.devicePixelRatio` cho sắc nét) hoặc SVG sạch không viền khử răng cưa lem giữa 2 bán nguyệt (có đường ngăn mỏng đen 1px tùy chọn).

#### 3.2.3. Tích hợp với hệ lõi hiện hữu của `vision-therapy-webapp`
1. **Đăng ký & Khoảng cách (`js/main.js` & `js/calibration.js`):**
   - Import và gọi `registerTestModule(anomaloscopeEduModule)` trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js).
   - Xếp `'retina-anomaloscope-edu': 'NEAR'` trong `TEST_DISTANCE_GROUPS` nếu muốn áp cổng hiệu chuẩn mềm cho góc $2^\circ$ ở khoảng cách gần (`distanceNearM`, mặc định `0.4m`); **hoặc** không chặn cổng hiệu chuẩn vì là module giáo dục — dùng `getValidPxPerMm()` và `getActiveNearDistanceM()` từ [calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js) và hiển thị chip cảnh báo nhỏ *"Chưa hiệu chuẩn kích thước $2^\circ$"* khi `pxPerMm === 0`. *(Khuyến nghị: không chặn cổng hiệu chuẩn cứng để bác sĩ mở giải thích nhanh cho bệnh nhân, nhưng ghi rõ trạng thái trong `pretest_context`.)*
2. **Điều khiển `UniversalInput` (`js/controller.js`) & Remote GS10:**
   - Khai báo `customControls: true` trên module.
   - Trong `render()`: gọi `window.__universalInput?.suspend()` (hoặc cơ chế đang dùng ở `auto_contrast_e.js` theo [PLAN.md](file:///home/thebom/vision-therapy-webapp/PLAN.md#L448-L455)) để ngăn `Space`/`Backspace`/mũi tên/chuột phải bị `UniversalInput` hiểu nhầm thành `SHUFFLE`/`BACK`/`PREV`.
   - Gắn listener `keydown` ở **capture phase** (gỡ sạch trong `cleanup()` + gọi `universalInput.resume()`):
     - `ArrowLeft` / `ArrowRight`: giảm/tăng tỷ lệ Đỏ–Lục (`±2` đơn vị; giữ `Shift`: `±1`).
     - `ArrowDown` / `ArrowUp`: giảm/tăng độ sáng nửa Vàng (`±2`; giữ `Shift`: `±1`).
     - `1`–`5`: chuyển nhanh preset y văn ở Chế độ B.
     - `R`: đặt lại vị trí mặc định.
     - `Escape` / `BrowserBack` / `GoBack`: phát `document.dispatchEvent(new CustomEvent('app:back', { bubbles: true, detail: { source: 'anomaloscope-edu' } }))` để quay lại bài trước an toàn (đúng chuẩn TASK-04 & TASK-06).
   - Hỗ trợ nút chạm lớn ($\ge 44\times 44\text{ px}$) `−` / `+` hai bên mỗi thanh trượt cho tablet và viewport `390×844`.
   - Khôi phục `board.style.padding` / `board.style.overflow` trong `cleanup()` tương tự [red_desat.js](file:///home/thebom/vision-therapy-webapp/modules/red_desat.js#L684-L696).
3. **Chọn mắt quan sát (`OD` / `OS` / `OU`) & Theo dõi biến đổi hiển thị:**
   - Bộ chọnSegmented button `OD (Mắt phải)` / `OS (Mắt trái)` / `OU (Hai mắt)` để bác sĩ minh hoạ quy trình khám từng mắt (nhấn mạnh sự khác biệt bẩm sinh đối xứng 2 mắt vs mắc phải bất đối xứng 1 mắt).
   - Lắng nghe `visualViewport?.addEventListener('resize', ...)` để ghi nhận `zoom_changed_during_test` (dọn sạch listener trong `cleanup()`).
4. **Tích hợp EMR (`js/exam_session_manager.js`) — Chế độ an toàn chống ô nhiễm bệnh án:**
   - **Mặc định (Khuyến nghị):** **KHÔNG có nút "Lưu kết quả chẩn đoán vào bệnh án"**, tránh đưa dữ liệu không có giá trị lâm sàng vào bảng *"PHẦN I: KHÁM & CHẨN ĐOÁN"* của [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1224).
   - **Tùy chọn (chỉ bật nếu bác sĩ yêu cầu lưu vết đã tư vấn):** Nút *"Ghi nhận đã minh hoạ tư vấn (Không chẩn đoán)"* phát sự kiện `visionTestCompleted` với payload chuẩn hóa:
     ```js
     {
       test_type: 'Mô phỏng Anomaloscope (Giáo dục)',
       eye: 'OD', // hoặc 'OS' | 'OU'
       is_manual_entry: false,
       is_educational_only: true,
       clinical_diagnostic_valid: false,
       reliability_level: 'educational_only',
       pretest_context: {
         size_calibrated: true,
         px_per_mm: 4.32,
         viewing_distance_cm: 40,
         zoom_changed_during_test: false,
         display_space: 'uncalibrated_srgb_8bit'
       },
       clinical_metrics: {
         'Phạm vi': 'Chỉ minh hoạ giáo dục — KHÔNG có giá trị chẩn đoán',
         'Mắt quan sát': 'OD',
         'Chế độ minh hoạ': 'Rayleigh Match (sRGB mô phỏng)',
         'Độ tin cậy lâm sàng': 'educational_only (Không thay thế Anomaloscope quang học)'
       }
     }
     ```
   - Trong `getClinicalInterpretation(result)` của [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L856): thêm nhánh kiểm tra `/anomaloscope/i.test(type)` trả về cứng:  
     `'Chỉ phục vụ minh hoạ giáo dục — KHÔNG có giá trị chẩn đoán sắc giác; cần đo trên Anomaloscope quang học chuẩn nếu cần định lượng.'`
   - Thêm cảnh báo trên bản in / PDF nếu bản ghi có `is_educational_only: true`.

#### 3.2.4. Kế hoạch kiểm thử (`tests/run-ui-smoke.js` & `audit:ui`)
Tuân thủ cổng bắt buộc trong [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md#L27-L35):
- Bổ sung block smoke test mới trong [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js):
  1. Mở menu sidebar $\rightarrow$ click `[data-test="retina-anomaloscope-edu"]`.
  2. Xác nhận banner miễn trừ trách nhiệm hiển thị rõ ràng (`textContent` chứa `"KHÔNG dùng kết quả này để chẩn đoán"`).
  3. Xác nhận **KHÔNG** xuất hiện chuỗi chỉ số chẩn đoán (`AQ =`, `Anomalous Quotient`, `Kết luận: Bình thường`) trên vùng kết quả tương tác.
  4. Kiểm tra tương tác bàn phím (`ArrowRight`, `ArrowUp`, `Escape` quay về bài trước) và xác nhận `UniversalInput` được `resume()` sau khi thoát (không liệt phím ở bài ETDRS kế tiếp).
  5. Kiểm tra chuyển đổi `OD` / `OS` / `OU` và chuyển giữa Chế độ A (Tương tác) và Chế độ B (Biểu đồ Y văn Nagel).
  6. Kiểm tra responsive tại viewport **`390×844`**: không tràn ngang (`scrollWidth <= innerWidth`), các nút điều khiển $\ge 44\text{ px}$, trường tròn $2^\circ$ không bị cắt mép.
- Chạy đầy đủ `npm run test:ui` và `npm run audit:ui` (với `FONTCONFIG_*` nếu chạy headless server) trước khi commit/push.

#### 3.2.5. Tiêu chí nghiệm thu (Acceptance Criteria)
- **AC-1 (An toàn y khoa):** Banner miễn trừ trách nhiệm luôn hiển thị trên cả Chế độ A và Chế độ B; không có bất kỳ thuật toán nào tính hoặc in ra chỉ số $AQ$ từ thao tác kéo thanh trượt sRGB; không gán nhãn chẩn đoán Protan/Deutan từ dữ liệu màn hình.
- **AC-2 (Tính đúng kiến trúc):** 100% Vanilla JS ES modules, zero external runtime dependencies, tách riêng pure logic (`anomaloscope_edu_core.js`) và UI (`anomaloscope_edu.js`).
- **AC-3 (Điều khiển & Lifecycle):** `UniversalInput` được `suspend()` khi vào module và `resume()` sạch khi rời bằng `back()` hoặc chọn bài khác từ sidebar; không rò rỉ event listener (`keydown`, `visualViewport`).
- **AC-4 (Độ chính xác hình học & tuyến tính màu minh hoạ):** Khi đã hiệu chuẩn thẻ tín dụng, kích thước trường tròn $2^\circ$ tính đúng theo `getValidPxPerMm()` và `getActiveNearDistanceM()` (kẹp an toàn trên màn nhỏ); trộn màu minh hoạ thực hiện trong không gian linear-light sRGB chuẩn.
- **AC-5 (EMR & Kiểm thử tự động):** Không làm ô nhiễm bảng chẩn đoán EMR; `npm run test:ui` và `npm run audit:ui` PASS 100%, không lỗi console, đạt kiểm tra responsive `390×844`.

---

## 4. TÀI LIỆU Y VĂN & KỸ THUẬT (DOCS)

*(Nội dung dưới đây có thể lưu trực tiếp thành file `docs/anomaloscope-reference.md` trong repo.)*

### 4.1. Tổng quan lâm sàng về Anomaloscope
**Anomaloscope** là thiết bị quang học chuẩn vàng (*gold standard*) dùng để chẩn đoán xác định, phân loại (Protan vs Deutan; Tritan trên dòng máy hai phương trình) và định lượng mức độ rối loạn sắc giác.

#### Hai phương trình so khớp kinh điển
| Phương trình | Trục khảo sát | Nửa hỗn hợp (đơn sắc) | Nửa tham chiếu (đơn sắc) | Thiết bị tiêu biểu |
|---|---|---|---|---|
| **Rayleigh Match** | Đỏ–Lục (L-cone vs M-cone) | $546\text{ nm}$ (Lục) + $670\text{ nm}$ (Đỏ) | $589\text{ nm}$ (Vàng) | Nagel Type I, Neitz OT-II, Oculus HMC |
| **Moreland Match** | Xanh–Vàng (S-cone) | $436\text{ nm}$ (Chàm) + $490\text{ nm}$ (Lục-lam) | $480\text{ nm}$ + $580\text{ nm}$ (khử bão hoà) | Oculus HMC-Anomaloskop |

#### Bảng biện luận chỉ số Rayleigh Match (Thang Nagel 0–73)
| Phân loại lâm sàng | Khoảng khớp $R$ (0–73) | Độ rộng $\Delta R$ | Thương số $AQ$ | Độ sáng vàng $Y$ khi $R: 0 \to 73$ |
|---|---|---|---|---|
| **Tam sắc bình thường** | ~38–44 (quanh $R_n$) | Hẹp (2–5) | $0.7 \text{–} 1.4$ | ~14–16 (ổn định tại vùng khớp hẹp) |
| **Protanomaly** (Yếu đỏ) | Dịch sang phía Đỏ ($R > R_n$) | Hẹp đến rộng vừa | $< 0.7$ (vd. $0.1\text{–}0.6$) | Giảm nhẹ đến vừa theo hướng tăng đỏ |
| **Deuteranomaly** (Yếu lục) | Dịch sang phía Lục ($R < R_n$) | Hẹp đến rộng vừa | $> 1.4$ (vd. $1.5\text{–}10+$) | Gần như ổn định (~14–16) |
| **Extreme Anomalous** | Rất rộng, mở về phía Protan hoặc Deutan | Rất rộng (gần hết thang) | Rất thấp hoặc rất cao | Khác dichromat khi kiểm tra thích nghi sắc |
| **Protanopia** (Mù đỏ) | Toàn dải $0 \text{–} 73$ | $73$ | Không xác định (toàn dải) | **Giảm dốc mạnh:** $Y \approx 35$ (tại $R=0$) $\to$ $Y \approx 3$ (tại $R=73$) |
| **Deuteranopia** (Mù lục) | Toàn dải $0 \text{–} 73$ | $73$ | Không xác định (toàn dải) | **Gần phẳng:** $Y \approx 15$ trên toàn dải $0 \text{–} 73$ |
| **Achromatopsia** (Mù màu hoàn toàn / Rod monochromacy) | Toàn dải $0 \text{–} 73$ | $73$ | Không xác định | Giảm dốc **cực mạnh** (còn dốc hơn protanope do đường nhạy sáng tế bào que $V'(\lambda)$ đỉnh ~507 nm) |

### 4.2. So sánh kỹ thuật: Anomaloscope quang học vs Màn hình sRGB

| Tiêu chí vật lý | Anomaloscope quang học (Nagel / HMC) | Màn hình sRGB phổ thông (LCD/LED/OLED) |
|---|---|---|
| Nguồn sáng kích thích | Đơn sắc hẹp ($\text{FWHM} \le 10\text{ nm}$), chuẩn DIN 6160 | 3 kênh băng rộng ($\text{FWHM} \approx 30\text{–}80\text{ nm}$), chồng lấn phổ mạnh |
| Bậc tự do quang phổ cho Rayleigh | **3 nguồn độc lập** ($546, 589, 670\text{ nm}$) $\Rightarrow$ tạo **metameric match** | Chỉ **2 kênh R, G dùng chung** cho cả 2 nửa $\Rightarrow$ rơi vào **isomeric match** |
| Khả năng phát đỏ sâu $670\text{ nm}$ | Có, ổn định quang học | Không (đỉnh đỏ thường $610\text{–}635\text{ nm}$) |
| Kiểm soát độ sáng & Gamma | Quang cơ / LED dòng hằng định đã chuẩn hóa | 8-bit sRGB phi tuyến, phụ thuộc ICC/OS/TV mode/góc nhìn |
| Kiểm soát môi trường & góc nhìn | Ống kính tối, trường $2^\circ$ chính xác tuyệt đối | Phòng sáng hở, lóa nền (*veiling glare*), khoảng cách biến thiên |
| **Giá trị pháp lý / chẩn đoán** | **Tiêu chuẩn vàng (Gold Standard)** | **Không có giá trị chẩn đoán Anomaloscope** |

### 4.3. Tại sao "chỉ hiệu chuẩn màu bằng colorimeter" vẫn không cứu được Rayleigh Match trên sRGB?
Một hiểu lầm kỹ thuật rất phổ biến là nghĩ rằng *"chỉ cần dùng máy đo màu (colorimeter/spectrophotometer) hiệu chuẩn màn hình về đúng sRGB/D65 thì sẽ làm được Anomaloscope"*. Điều này **SAI** vì:
- Hiệu chuẩn màu giúp màn hình tái tạo đúng tọa độ màu $(x, y, Y)$ cho **người quan sát chuẩn CIE 1931 (tam sắc bình thường)**, chứ **không bổ sung thêm nguồn sáng đơn sắc thứ ba ở 589 nm hay bước sóng 670 nm**.
- Khi cả nửa hỗn hợp và nửa vàng đều phát ra từ tổ hợp tuyến tính của **chính 2 kênh R và G**, phép đo vẫn là *isomeric match*: hiệu chuẩn màn hình càng chuẩn, điểm đồng phổ $r_0/g_0$ càng trùng khít cho cả người bình thường lẫn người rối loạn sắc giác!

### 4.4. Quy định Miễn trừ Trách nhiệm Bắt buộc (Mandatory Disclaimers)

1. **Bản ngắn (bắt buộc cố định trên UI màn hình test/mô phỏng):**
   > **Cảnh báo y khoa:** Màn hình kỹ thuật số (sRGB) không thể tái tạo ánh sáng đơn sắc của Anomaloscope quang học. Công cụ này **chỉ phục vụ minh hoạ giáo dục**, tuyệt đối **không dùng để chẩn đoán, phân loại hay giám định rối loạn sắc giác**.
2. **Bản đầy đủ (cho báo cáo / tài liệu hướng dẫn bác sĩ & bệnh nhân):**
   > Phép đo Rayleigh match và Moreland match chuẩn đòi hỏi nguồn sáng đơn sắc hẹp (546/589/670 nm; 436/480/490/580 nm) trong điều kiện quang học kín. Màn hình máy tính, máy tính bảng và TV thương mại sử dụng phổ RGB băng rộng dẫn đến hiện tượng đồng phổ (*isomeric match*) và sai lệch quang học, có nguy cơ cao gây **âm tính giả**. Đối với chẩn đoán xác định hoặc giám định nghề nghiệp, bệnh nhân cần được thăm khám trên thiết bị Anomaloscope quang học đạt chuẩn (như Nagel Type I hoặc Oculus HMC-Anomaloskop) tại cơ sở chuyên khoa Mắt.
3. **Ghi chú kỹ thuật bắt buộc trong mã nguồn (cho lập trình viên tương lai):**
   > Không được thêm hàm tính `AQ` (Anomalous Quotient) hoặc tự động gán nhãn `protan`/`deutan`/`normal` từ thanh trượt trộn RGB trên màn hình 3 kênh. Xem `specs_md/D15-SPEC.md` (mục 1.2) và báo cáo khả thi Anomaloscope.

### 4.5. Tài liệu y văn tham chiếu
- Rayleigh, Lord (1881). *Experiments on colour*. Nature, 25, 64–66.
- Nagel, W. A. (1907). *Zwei Apparate für die augenärztliche Funktionsprüfung: Adaptometer und kleines Spektralphotometer (Anomaloskop)*. Zeitschrift für Augenheilkunde, 17, 201–222.
- Pokorny, J., Smith, V. C., Verriest, G., & Pinckers, A. J. L. G. (Eds.) (1979). *Congenital and Acquired Color Vision Defects*. Grune & Stratton.
- Moreland, J. D. (1984 / 2004). *Moreland match on the HMC-Anomaloskop*; *Colorimetry of the Moreland anomaloscope*.
- Birch, J. (2001). *Diagnosis of Defective Colour Vision* (2nd ed.). Butterworth-Heinemann.
- DIN 6160: *Anomaloscopes for testing colour vision* (quy chuẩn kỹ thuật bước sóng và hiệu chuẩn quang học cho thiết bị anomaloscope).
- Dain, S. J. (2004). *Clinical colour vision tests*. Clinical and Experimental Optometry, 87(4–5), 276–293.

---

## 5. CÂU HỎI MỞ CẦN THẢO LUẬN

1. **Ưu tiên lộ trình sắc giác:** Thay vì tốn công xây mô phỏng Anomaloscope (không có giá trị chẩn đoán), bác sĩ có đồng ý chuyển 100% ưu tiên sang triển khai **Farnsworth D-15** (chuyển đổi [D15-SPEC.md](file:///home/thebom/vision-therapy-webapp/specs_md/D15-SPEC.md) sang Vanilla JS ES modules) + nâng cấp [retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) (có chấm điểm, tách OD/OS, lưu EMR) trước không?
2. **Có thực sự cần bản giáo dục (`retina-anomaloscope-edu`) không?** Trong thực tế khám hàng ngày tại phòng khám, bác sĩ có thường xuyên phải giải thích cơ chế Rayleigh match cho bệnh nhân/phụ huynh/học viên không, hay module này sẽ làm rối menu chẩn đoán (hiện đã có 25 mục trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html))?
3. **Hạ tầng hiển thị thực tế của phòng khám:** Phòng khám hiện dùng cố định 1 màn hình IPS có khả năng hiệu chuẩn màu bằng thiết bị đo (colorimeter) hay triển khai phân tán trên nhiều TV/Android Box/tablet? *(Câu trả lời quyết định mức độ chặt của `reliability_level` cho cả D-15 và Ishihara về sau.)*
4. **Ngưỡng tin cậy & cổng chặn cho phân hệ sắc giác nói chung:** Khi triển khai D-15 (và các bài sắc giác sàng lọc khác), nếu người dùng bỏ qua thang xám / không xác nhận tắt Night Shift hoặc zoom giữa chừng (`reliability_level = "low"`), hệ thống chỉ gắn cảnh báo vàng trên báo cáo (như `generateUncalibratedBadge()` trong [exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L1128)) hay chặn không cho in kết quả?
5. **Chính sách EMR với công cụ giáo dục:** Nếu bác sĩ vẫn muốn làm bản mô phỏng giáo dục Anomaloscope, nên **cấm hẳn nút lưu EMR** (sạch bệnh án tuyệt đối) hay cho phép ghi một dòng nhật ký tư vấn (không tính vào kết luận lâm sàng)?

---

**VERDICT: KHÔNG KHẢ THI ở mức lâm sàng**

### Bảng quyết định cần bác sĩ chốt

| # | Hạng mục cần chốt | Các phương án | Khuyến nghị của Neon |
|---|---|---|---|
| 1 | Số phận module Anomaloscope | (A) Huỷ hẳn / (B) Chỉ làm bản mô phỏng giáo dục (không chấm điểm, không $AQ$) | **(A) Hoãn/Huỷ hẳn**, hoặc chỉ làm (B) sau khi xong D-15 |
| 2 | Ưu tiên triển khai sắc giác trên web | (A) Farnsworth D-15 + nâng cấp Ishihara (Vanilla JS) / (B) Làm Cone Contrast Test trước | **(A) D-15 + Ishihara có chấm điểm OD/OS & EMR** |
| 3 | Chỉnh sửa kiến trúc `D15-SPEC.md` | (A) Viết lại mục 5.1 sang Vanilla JS ES modules chuẩn repo / (B) Giữ nguyên React/TS | **(A) Chuyển sang Vanilla JS ES modules** (khớp `AGENTS.md`) |
| 4 | Chính sách lưu EMR nếu làm bản giáo dục | (A) Cấm hoàn toàn ghi vào EMR / (B) Chỉ ghi dòng log "Đã tư vấn minh hoạ" | **(A) Không ghi vào bảng chẩn đoán EMR** |
| 5 | Chính sách chặn khi `reliability_level = "low"` | (A) Cho chạy nhưng in banner cảnh báo rõ / (B) Chặn cứng không cho làm bài | **(A) Chặn mềm + gắn badge cảnh báo bắt buộc trên báo cáo** |
