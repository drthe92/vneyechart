# TÀI LIỆU CƠ SỞ Y VĂN VÀ ĐỐI CHIẾU THUẬT TOÁN HIỂN THỊ BẢNG THỊ LỰC XA / GẦN (MANUAL CHARTS)

**Ứng dụng:** `vision-therapy-webapp`  
**Phạm vi mã nguồn đối chiếu (chỉ đọc):** [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js) (965 dòng), [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js), [style.css](file:///home/thebom/vision-therapy-webapp/css/style.css), cùng các tệp phụ thuộc trực tiếp phục vụ hiển thị và hiệu chuẩn gồm [calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js), [credit_card_calibration.js](file:///home/thebom/vision-therapy-webapp/js/credit_card_calibration.js), [optotype_paths.js](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js), [drthe_optotype_loader.js](file:///home/thebom/vision-therapy-webapp/modules/drthe_optotype_loader.js), [index.html](file:///home/thebom/vision-therapy-webapp/index.html) và mẫu tài nguyên SVG trong `generated/drthe_optotype/`.  
**Ngoài phạm vi tài liệu này:** Bảng ETDRS ([etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js) — chuẩn riêng) và các bài đo tự động Auto VA (`auto_distance_va.js`, `auto_near_va.js`, `auto_BCVA_tumbling_e_for_amblyopia.js` — dự kiến gộp phase 3).

---

## 1. Cơ sở y văn từng bộ ký tự (Optotypes)

Nguyên tắc quang học chung cho optotype chữ/hình chuẩn hóa: ở mức thị lực chuẩn 20/20 (LogMAR 0.0, decimal 1.0), chi tiết tối thiểu cần phân giải (Minimum Angle of Resolution — MAR) trương một góc thị giác **1 phút cung (1')**, và toàn bộ chiều cao optotype trên lưới **5×5** trương một góc **5 phút cung (5')** với bề rộng nét (stroke width) bằng **1/5 chiều cao chữ** (Sloan 1959, PubMed PMID: 13831682 / ScienceDirect DOI: 10.1016/0002-9394(59)90626-9; Bailey & Lovie-Kitchin 2013, PubMed PMID: 23685164 / ScienceDirect DOI: 10.1016/j.visres.2013.05.004).

### 1.1. Sloan Letters
- **Nguồn gốc:** Do Louise L. Sloan xây dựng và công bố năm 1959 nhằm chuẩn hóa chữ cái đo thị lực cho cả nhìn xa và nhìn gần (Sloan 1959, *Am J Ophthalmol*, PubMed PMID: 13831682 / ScienceDirect DOI: 10.1016/0002-9394(59)90626-9).
- **Đối tượng sử dụng:** Người lớn và trẻ em đã biết đọc bảng chữ cái Latin thành thạo (thường từ ≥ 6–7 tuổi); là tiêu chuẩn vàng trong thực hành lâm sàng và nghiên cứu nhãn khoa (Hutchinson et al., AAO Pediatric Eye Evaluations PPP 2023, PubMed PMID: 36543666 / ScienceDirect DOI: 10.1016/j.ophtha.2022.10.030; Hamm et al. 2018, PubMed PMID: 30575072).
- **Thiết kế chuẩn:** Gồm đúng **10 chữ cái in hoa không chân (sans-serif)**: `C, D, H, K, N, O, R, S, V, Z`, thiết kế trên **lưới vuông 5×5** (tỷ lệ rộng:cao = 1:1), bề rộng nét = **1/5 chiều cao chữ** (Sloan 1959, PMID: 13831682). Bộ 10 chữ này được chọn lọc để có độ khó nhận diện trung bình tương đương với vòng Landolt C và loại bỏ các chữ quá dễ nhận biết (như L, T, I) hoặc dễ gây nhiễu không đồng nhất (chưa tra nguồn cho danh sách loại trừ chi tiết từng chữ, nhưng đặc tính cân bằng độ dễ nhận diện của 10 chữ Sloan được ghi nhận trong Sloan 1959 và Ferris et al. 1982, PMID: 7091289).
- **Tài liệu tham khảo:** Sloan LL (1959), *Am J Ophthalmol* 48(6):807–813 (PubMed PMID: 13831682, ScienceDirect); Ferris FL et al. (1982), *Am J Ophthalmol* 94(1):91–96 (PubMed PMID: 7091289, ScienceDirect); Hutchinson AK et al. (AAO PPP 2023), *Ophthalmology* 130(3):P222–P270 (PubMed PMID: 36543666).

### 1.2. Numbers (Chữ số 0–9)
- **Nguồn gốc:** Chữ số Ả Rập được sử dụng trong đo thị lực lâm sàng như giải pháp thay thế chữ cái Latin cho quần thể không dùng chữ Latin hoặc quen số hơn chữ; phiên bản chuẩn hóa tâm vật lý phổ biến trong y văn hiện đại là **LEA Numbers** (do Lea Hyvärinen phát triển nhằm đạt đặc tính mờ đồng nhất như LEA Symbols) hoặc các bộ chữ số lưới 5×5 chuẩn hóa (PubMed tổng hợp các nghiên cứu về LEA Numbers và chữ số thị lực; chưa tra nguồn bài gốc công bố năm đầu tiên của LEA Numbers).
- **Đối tượng sử dụng:** Trẻ em giai đoạn chuyển tiếp từ hình ảnh sang ký tự, người lớn không quen bảng chữ cái Latin, người mù chữ nhưng nhận diện được số, và bệnh nhân thị lực kém (low vision) khi dùng sổ/bảng chữ số chuẩn hóa (PubMed tổng hợp nghiên cứu so sánh LEA Numbers Low Vision Book với ETDRS/Feinbloom).
- **Thiết kế chuẩn:** Để đạt độ tin cậy tương đương chữ Sloan, chữ số thị lực chuẩn cần thiết kế trên lưới chuẩn hóa (thường **5×5**, bề rộng nét **1/5 chiều cao**, hoặc hiệu chuẩn kích thước theo ngưỡng Landolt C như LEA Numbers), bảo đảm chiều cao thực của ký tự khớp 100% khung đo và các chữ số được chọn lọc/thiết kế có độ khó nhận diện tương đương (ví dụ LEA Numbers chỉ sử dụng tập con chữ số có độ đồng nhất mờ cao như 5, 6, 8, 9 — chưa tra nguồn trực tiếp cho danh sách 4 chữ số của LEA Numbers; đặc tính đồng đều độ phân biệt qua ma trận nhầm lẫn của LEA Numbers được ghi nhận trong tổng hợp PubMed). Không có chuẩn y văn quốc tế nào công nhận chữ số kiểu đèn LED 7 đoạn có chiều cao nhỏ hơn khung hoặc bề rộng nét 1/6 là optotype đạt chuẩn.
- **Tài liệu tham khảo:** Bailey IL & Lovie-Kitchin JE (2013), *Vision Res* 90:2–9 (PubMed PMID: 23685164, ScienceDirect); các nghiên cứu đánh giá độ tin cậy chữ số thị lực trên PubMed (tổng hợp mục 1.2).

### 1.3. LEA Symbols
- **Nguồn gốc:** Do Lea Hyvärinen, Risto Näsänen và Pentti Laurinen phát triển và công bố năm 1980 dành riêng cho trẻ mầm non (Hyvärinen et al. 1980, *Acta Ophthalmol (Copenh)*, PubMed PMID: 7211248).
- **Đối tượng sử dụng:** Trẻ nhỏ tuổi tiền học đường (thường 3–5 tuổi) hoặc trẻ chưa biết đọc chữ cái, sử dụng bằng cách gọi tên hoặc chỉ đối chiếu (matching card) (Hyvärinen et al. 1980, PMID: 7211248; Hutchinson et al., AAO PPP 2023, PMID: 36543666).
- **Thiết kế chuẩn:** Gồm **4 biểu tượng chuẩn**: **vòng tròn (circle), hình vuông (square), ngôi nhà (house), và quả táo (apple)** (Hyvärinen et al. 1980, PMID: 7211248). Điểm cốt lõi của thiết kế chuẩn LEA Symbols là **dạng đường viền rỗng (outline)** (chưa tra nguồn trực tiếp tỷ lệ % bề rộng nét chính xác trên PubMed, kiến thức nền: ~13.7–14% chiều cao) và được **hiệu chuẩn tâm vật lý đối chiếu với vòng Landolt C** sao cho khi giảm kích thước đến ngưỡng nhận diện, cả 4 biểu tượng đều mờ đi thành hình vòng tròn đồng nhất (equal blur characteristics) và đo được ngưỡng thị lực tương đương Landolt C (Hyvärinen et al. 1980, PMID: 7211248). Do sự khác biệt giữa nhận diện hình dạng (recognition) và phân giải khe hở (resolution), một số nghiên cứu lâm sàng trên PubMed ghi nhận LEA Symbols có thể cho kết quả tốt hơn ETDRS khoảng ~0.5 hàng. Hình vẽ dạng **đặc kín (solid silhouette)** phá vỡ đặc tính tần số không gian và đặc tính mờ đồng nhất của chuẩn LEA gốc.
- **Tài liệu tham khảo:** Hyvärinen L, Näsänen R, Laurinen P (1980), *Acta Ophthalmol (Copenh)* 58(4):507–511 (PubMed PMID: 7211248); Hutchinson AK et al. (AAO PPP 2023, PMID: 36543666); Cruz OA et al. (AAO Amblyopia PPP 2023, *Ophthalmology* 130(3):P136–P178, PubMed PMID: 36526450).

### 1.4. HOTV
- **Nguồn gốc:** Bắt nguồn từ bộ chữ đối chiếu STYCAR của Sheridan tại Anh và được Otto Lippmann phổ biến tại Hoa Kỳ cho tầm soát thị lực trẻ em (chưa tra nguồn PMID bài gốc Lippmann 1969/1971); sau đó được chuẩn hóa chặt chẽ thành giao thức **ATS-HOTV** bởi nhóm Pediatric Eye Disease Investigator Group (PEDIG) cho các thử nghiệm điều trị nhược thị (Holmes et al. 2001, *Arch Ophthalmol*, PubMed PMID: 11545641; Moke et al. 2001, *Am J Ophthalmol*, PubMed PMID: 11730656).
- **Đối tượng sử dụng:** Trẻ em tuổi mầm non và đầu tiểu học (thường 3–7 tuổi) chưa thuộc toàn bộ bảng chữ cái; trẻ có thể đọc tên hoặc chỉ vào bảng đối chiếu (matching card). Được AAO khuyến cáo là một trong hai bộ optotype ưu tiên hàng đầu cho trẻ nhỏ cùng với LEA Symbols (Hutchinson et al., AAO PPP 2023, PMID: 36543666; Cruz et al., AAO Amblyopia PPP 2023, PMID: 36526450).
- **Thiết kế chuẩn:** Gồm **4 chữ cái có tính đối xứng gương qua trục dọc**: `H, O, T, V` — giúp loại bỏ nhầm lẫn trái–phải (mirror confusion) vốn rất thường gặp ở trẻ nhỏ (PubMed; Holmes et al. 2001, PMID: 11545641). Các chữ được thiết kế theo **chuẩn Sloan lưới 5×5**, không chân, bề rộng nét = **1/5 chiều cao chữ** (chưa tra nguồn trực tiếp chi tiết vẽ từng nét của riêng chữ T vì T không thuộc bộ 10 chữ Sloan, nhưng theo quy ước Sloan/ATS cùng lưới 5×5 và nét 1/5). Do chỉ có 4 lựa chọn (4-AFC), xác suất đoán đúng ngẫu nhiên là **25%**.
- **Tài liệu tham khảo:** Holmes JM et al. (PEDIG) (2001), *Arch Ophthalmol* 119(9):1345–1353 (PubMed PMID: 11545641); Moke PS et al. (2001), *Am J Ophthalmol* 132(6):903–909 (PubMed PMID: 11730656, ScienceDirect); Hutchinson AK et al. (AAO PPP 2023, PMID: 36543666).

### 1.5. Tumbling E (Chữ E xoay / Illiterate E)
- **Nguồn gốc:** Bắt nguồn từ optotype chữ E chuẩn Snellen (thế kỷ 19, chưa tra nguồn bài gốc Snellen 1862) và được áp dụng rộng rãi trong các bảng LogMAR chuẩn hóa (ví dụ Taylor 1978, chưa tra nguồn PMID).
- **Đối tượng sử dụng:** Người không biết chữ, bệnh nhân không quen hệ chữ Latin, và trẻ em đủ khả năng phối hợp chỉ hướng (thường từ ≥ 4–5 tuổi, lưu ý trẻ nhỏ có thể gặp khó khăn phân biệt hướng trái–phải so với dùng bảng đối chiếu LEA/HOTV — AAO PPP ưu tiên LEA/HOTV hơn Tumbling E cho trẻ mầm non; chưa tra nguồn khẳng định so sánh trực tiếp trong AAO PPP 2023).
- **Thiết kế chuẩn:** Chữ in hoa `E` xây dựng chính xác trên **lưới vuông 5×5**: gồm 3 thanh ngang và 1 trục dọc có bề rộng nét bằng **1/5 chiều cao**, xen kẽ 2 khe trống bằng **1/5 chiều cao** (PubMed tổng hợp so sánh Tumbling E và Landolt C). Thường xoay theo **4 hướng vuông góc** (lên, xuống, trái, phải — 90° mỗi bước), tạo bài toán lựa chọn cưỡng bức 4 phương án (4-AFC, xác suất đoán ngẫu nhiên 25%) (PubMed tổng hợp). Cần lưu ý chữ E mang đặc tính cách tử không gian (grating-like), có thể nhạy với trục loạn thị nếu loạn thị chưa được chỉnh kính tối ưu (chưa tra nguồn).
- **Tài liệu tham khảo:** Tổng hợp nghiên cứu so sánh optotype Tumbling E và Landolt C trên PubMed; Bailey IL & Lovie-Kitchin JE (2013), *Vision Res* 90:2–9 (PubMed PMID: 23685164, ScienceDirect).

### 1.6. Landolt C (Vòng hở Landolt)
- **Nguồn gốc:** Do bác sĩ nhãn khoa Edmund Landolt giới thiệu (1888, chưa tra nguồn bài gốc) và được Hội nghị Nhãn khoa Quốc tế cũng như tiêu chuẩn **ISO 8596** chọn làm **optotype tham chiếu chuẩn quốc tế** (reference optotype) để hiệu chuẩn mọi bộ optotype khác (PubMed trích dẫn ISO 8596; Hyvärinen et al. 1980, PMID: 7211248).
- **Đối tượng sử dụng:** Người lớn, người không biết chữ, bệnh nhân đa ngôn ngữ, kiểm định pháp y/nghề nghiệp và nghiên cứu tâm vật lý cần đo thị lực phân giải thuần túy (resolution acuity) không phụ thuộc kiến thức chữ cái (PubMed tổng hợp). Ít ưu tiên cho trẻ rất nhỏ do khó mô tả hướng khe hở.
- **Thiết kế chuẩn:** Vòng tròn rỗng có đường kính ngoài bằng **5 đơn vị** (5×MAR), đường kính trong bằng **3 đơn vị**, bề rộng nét vòng bằng **1/5 đường kính** (1×MAR), và khe hở bằng **1/5 đường kính** (1×MAR) (PubMed tổng hợp; ISO 8596). Chuẩn ISO 8596 ưu tiên sử dụng **8 hướng** (4 hướng chính + 4 hướng chéo, xác suất đoán 12.5%) để giảm tỷ lệ đoán đúng, dù trong thực hành lâm sàng phổ thông thường rút gọn về **4 hướng chính** (lên, xuống, trái, phải — 4-AFC, xác suất đoán 25%) (chưa tra nguồn nguyên văn ISO 8596 cho quy định 8 hướng; 4-AFC 25% được ghi nhận trên PubMed).
- **Tài liệu tham khảo:** PubMed tổng hợp tiêu chuẩn ISO 8596 và so sánh Landolt C / Tumbling E; Hyvärinen L et al. (1980), *Acta Ophthalmol* (PubMed PMID: 7211248); Bailey IL & Lovie-Kitchin JE (2013), *Vision Res* (PubMed PMID: 23685164, ScienceDirect).

### 1.7. The Auckland Optotypes (TAO)
- **Nguồn gốc:** Do nhóm nghiên cứu Đại học Auckland (Lisa M. Hamm, Janice P. Yeoman, Nicola Anstice, Steven C. Dakin) thiết kế và công bố mã nguồn mở năm 2018 nhằm cung cấp bộ hình ảnh (pictogram) hiện đại, chuẩn hóa hình học cho đo thị lực nhận diện ở trẻ em (Hamm et al. 2018a, *J Vis* 18(3):13, PubMed PMID: 29677328; Hamm et al. 2018b, *Ophthalmic Physiol Opt* 38(6):612–624, PubMed PMID: 30575072).
- **Đối tượng sử dụng:** Trẻ em (đã đánh giá thực địa trên trẻ 5–12 tuổi và hướng tới trẻ nhỏ chưa sẵn sàng đọc chữ Sloan) ở môi trường lâm sàng và cộng đồng (Hamm et al. 2018b, PMID: 30575072).
- **Thiết kế chuẩn:** Bộ gồm **10 biểu tượng quen thuộc** (trong đó phiên bản mã nguồn mở sử dụng các hình động vật/vật thể như bướm, ô tô, vịt, hoa, trái tim, ngôi nhà, mặt trăng, thỏ, tên lửa, cây), tuân thủ các ràng buộc thiết kế riêng thay cho lưới chữ 5×5 cổ điển: **tỷ lệ khung 1:1**, **bề rộng nét đồng nhất**, **đường viền khép kín hoàn toàn không có nét bên trong** và hạn chế góc nhọn (Hamm et al. 2018a, PMID: 29677328). TAO có hai định dạng: **regular** (đường viền đen trên nền trắng) và **vanishing** (nét đen–trắng hòa vào nền xám trung bình giúp giảm dao động test–retest). Lưu ý: vì không xây dựng trên lưới chữ 5×5 nét 1/5 (tệp chuẩn có bề rộng nét ~1/8.2 khung), việc quy đổi ngưỡng thị lực từ TAO sang thang Sloan/ETDRS cần lưu ý hệ số hiệu chuẩn theo nghiên cứu chuẩn hóa giữa TAO và EVA-Sloan (Hamm et al. 2018b, PMID: 30575072). **Giá trị hệ số quy đổi đã xác lập:** hệ số **7,6** (tức **K = 1,52** so với khung Sloan 5′) theo README dự án OpenOptotypes của chính nhóm tác giả (OpenOptotypes README, nhóm Dakin — chiều cao khung TAO regular chia 7,6 để tương đương 0,0 LogMAR), và đã được kiểm chứng độc lập trong Hamm et al. 2018b (PMID: 30575072) trên 121 trẻ 5–12 tuổi so với EVA/Sloan, độ lệch **±0,14 logMAR** (nằm trong sai số lặp lại của chính EVA). Đáp án lý thuyết nếu muốn khớp bề dày nét đúng **1,00 MAR** là **K = 1,646** (khung 8,23′); so với K = 1,52 đang dùng chỉ chênh **0,035 logMAR** (~1/3 dòng, không có ý nghĩa lâm sàng) nên giữ K = 1,52. Phương án **K = 1,00** (khớp chiều cao khung Sloan) **đã bị bác**: khi đó nét Auckland chỉ còn **0,61 MAR**, làm bài đo khó hơn Sloan ~0,18 logMAR (gần 2 dòng). Lý do cốt lõi: thang LogMAR chuẩn hóa theo **chi tiết tới hạn (bề dày nét)**, không theo chiều cao khung.
- **Tài liệu tham khảo:** Hamm LM, Yeoman JP, Anstice N, Dakin SC (2018), *J Vis* 18(3):13 (PubMed PMID: 29677328); Hamm LM, Anstice NS, Black JM, Dakin SC (2018), *Ophthalmic Physiol Opt* 38(6):612–624 (PubMed PMID: 30575072).

---

## 2. Thang LogMAR / Bailey-Lovie

### 2.1. Nguyên tắc thiết kế Bailey-Lovie (1976) và ETDRS (1982)
Ian L. Bailey và Jan E. Lovie (1976) đề xuất hệ thống nguyên tắc chuẩn hóa để khắc phục sai số cấu trúc của bảng Snellen truyền thống, đòi hỏi nhiệm vụ thị giác phải đồng nhất tại mọi mức kích thước trên bảng (Bailey & Lovie 1976, *Am J Optom Physiol Opt* 53(11):740–745, PubMed PMID: 998716; Ferris et al. 1982, *Am J Ophthalmol* 94(1):91–96, PubMed PMID: 7091289; Bailey & Lovie-Kitchin 2013, *Vision Res*, PubMed PMID: 23685164 / ScienceDirect):
1. **Tiến trình kích thước theo cấp số nhân (logarithmic progression):** Bước nhảy giữa hai hàng liên tiếp là **0.1 đơn vị LogMAR** ($\Delta\text{LogMAR} = 0.1$), tương ứng tỷ số chiều cao giữa hai hàng liên tiếp là $10^{0.1} \approx 1.2589$ (mỗi 3 hàng kích thước thay đổi đúng 2 lần: $10^{0.3} \approx 1.9953 \approx 2$).
2. **Số ký tự trên mỗi hàng cố định:** Thường là **5 ký tự/hàng** trên tất cả các mức, giúp mỗi ký tự mang trọng số bằng nhau ($0.1 / 5 = 0.02$ LogMAR/ký tự) để chấm điểm chính xác theo từng ký tự (letter-by-letter scoring).
3. **Khoảng cách tỷ lệ thuận với kích thước ký tự:**
   - Khoảng cách ngang giữa các ký tự trên cùng hàng = **1.0× bề rộng ký tự** của hàng đó.
   - Khoảng cách dọc giữa hai hàng liên tiếp = **1.0× chiều cao ký tự** của hàng nhỏ hơn ngay bên dưới.
4. **Độ dễ nhận diện đồng đều giữa các hàng:** Sử dụng bộ ký tự chuẩn hóa (Bailey-Lovie dùng 10 chữ British Standards không chân tỷ lệ 5×4; ETDRS dùng 10 chữ Sloan 5×5) và phân bổ để độ khó trung bình của mỗi hàng tương đương nhau (chưa tra nguồn riêng tỷ lệ 5×4 của chữ British Standards 1968 trong bài tóm tắt PubMed, kiến thức nền).

### 2.2. Các mức LogMAR, tương đương Snellen và thập phân (Decimal)
Định nghĩa: $\text{LogMAR} = \log_{10}(\text{MAR})$, với $\text{MAR}$ tính bằng phút cung. Quy đổi:
- $\text{Decimal} = 10^{-\text{LogMAR}}$
- $\text{Snellen (feet)} = 20 / (20 \times 10^{\text{LogMAR}})$; trong y văn chuẩn hóa (chuỗi số tròn kiểu ETDRS/ISO), các mẫu số lẻ như `158.9` và `126.2` được làm tròn quy ước thành `20/160` và `20/125` (Ferris et al. 1982, PMID: 7091289; Bailey & Lovie-Kitchin 2013, PMID: 23685164):

| LogMAR | MAR (phút cung) | Snellen chuẩn hóa (20 ft) | Snellen chuẩn hóa (6 m) | Decimal ($10^{-\text{LogMAR}}$) | Chiều cao chuẩn ở 4 m (mm) | Chiều cao chuẩn ở 40 cm (mm) |
|---:|---:|---:|---:|---:|---:|---:|
| `1.0` | 10.00 | 20/200 | 6/60 | 0.10 | 58.18 | 5.818 |
| `0.9` | 7.94 | 20/160 | 6/48 | 0.125 | 46.21 | 4.621 |
| `0.8` | 6.31 | 20/125 | 6/38 | 0.16 | 36.71 | 3.671 |
| `0.7` | 5.01 | 20/100 | 6/30 | 0.20 | 29.16 | 2.916 |
| `0.6` | 3.98 | 20/80 | 6/24 | 0.25 | 23.16 | 2.316 |
| `0.5` | 3.16 | 20/63 | 6/19 | 0.32 | 18.40 | 1.840 |
| `0.4` | 2.51 | 20/50 | 6/15 | 0.40 | 14.61 | 1.461 |
| `0.3` | 2.00 | 20/40 | 6/12 | 0.50 | 11.61 | 1.161 |
| `0.2` | 1.58 | 20/32 | 6/9.5 | 0.63 | 9.22 | 0.922 |
| `0.1` | 1.26 | 20/25 | 6/7.5 | 0.80 | 7.33 | 0.733 |
| `0.0` | 1.00 | 20/20 | 6/6 | 1.00 | 5.82 | 0.582 |
| `-0.1` | 0.79 | 20/16 | 6/4.8 | 1.25 | 4.62 | 0.462 |
| `-0.2` | 0.63 | 20/12.5 (hoặc 20/13) | 6/3.8 | 1.60 | 3.67 | 0.367 |
| `-0.3` | 0.50 | 20/10 | 6/3 | 2.00 | 2.92 | 0.292 |

*(Chiều cao tính theo công thức quang học $H = D \cdot \tan(5' \times 10^{\text{LogMAR}})$).*

### 2.3. Khoảng cách đo chuẩn
- **Đo thị lực nhìn xa:** Chuẩn nghiên cứu ETDRS là **4 m** (giảm nhu cầu điều tiết xuống còn 0.25 D, thuận tiện cho phòng khám tiêu chuẩn và chuyển đổi dễ sang 2 m hoặc 1 m cho thị lực kém nhờ hệ logarit) (Ferris et al. 1982, PMID: 7091289; Bailey & Lovie 1976, PMID: 998716). Khoảng cách truyền thống **6 m** (20 feet) cũng được sử dụng (nhu cầu điều tiết 0.17 D), và **3 m** được sử dụng trong giao thức nhi khoa PEDIG ATS (Holmes et al. 2001, PMID: 11545641).
- **Đo thị lực nhìn gần:** Chuẩn lâm sàng quốc tế là **40 cm (0.4 m)** (tương ứng ~16 inch), sử dụng thẻ/bảng LogMAR thu tỷ lệ đúng 1/10 so với khoảng cách 4 m để bảo toàn góc thị giác 5' ở LogMAR 0.0 (PubMed tổng hợp thẻ nhìn gần LogMAR/ETDRS; Bailey & Lovie-Kitchin 2013, PMID: 23685164). Khi đo ở khoảng cách khác 40 cm, kích thước vật lý cần nhân tỷ lệ tuyến tính theo khoảng cách thực tế (hoặc hiệu chỉnh điểm LogMAR theo $\log_{10}(D_{\text{chuẩn}} / D_{\text{thực}})$).

---

## 3. Layout hiển thị và cơ sở lâm sàng

### 3.1. Một ký tự đơn lẻ (Single optotype)
- **Không có thanh crowding (Uncrowded single optotype):** Đo thị lực phân giải/nhận diện đơn thuần không có tương tác đường viền xung quanh. **Chống chỉ định/không khuyến cáo** dùng để tầm soát hoặc theo dõi **nhược thị (amblyopia)** vì hiện tượng crowding đặc trưng ở mắt nhược thị bị loại bỏ, dẫn đến **đánh giá quá cao thị lực thực tế** và bỏ sót nhược thị (AAO Pediatric Eye Evaluations PPP 2023, PMID: 36543666; AAO Amblyopia PPP 2023, PMID: 36526450). Chỉ dùng bổ trợ khi muốn đánh giá riêng hiệu ứng crowding (so sánh thị lực đơn lẻ với thị lực crowded) hoặc ở trẻ rất nhỏ/giảm chú ý nặng không thể hợp tác với hàng chữ (chưa tra nguồn quy định chi tiết ngoại lệ này).
- **Có thanh crowding (Crowded single optotype):** Là giải pháp tối ưu cho trẻ nhỏ (3–7 tuổi) và người giảm tập trung vì giảm gánh nặng định vị hàng chữ (giảm lỗi nhảy hàng/mất dấu) nhưng vẫn tái tạo hiệu ứng tương tác đường viền chuẩn hóa để phát hiện nhược thị tương đương hoặc nhạy hơn bảng hàng (Holmes et al. 2001, PMID: 11545641; AAO PPP 2023, PMID: 36543666; Lalor et al. 2016, PMID: 26878696).

### 3.2. Một hàng cô lập (Single row / Line of optotypes)
- **Cơ sở lâm sàng:** Trình bày đồng thời 1 hàng (chuẩn 5 ký tự) với khoảng cách ngang cố định theo kích thước ký tự. Cô lập từng hàng giúp bệnh nhân (đặc biệt trẻ em, người cao tuổi, bệnh nhân thị lực kém hoặc rối loạn định thị) tập trung đúng mức cần kiểm tra mà không bị rối mắt bởi các hàng trên/dưới, đồng thời vẫn duy trì crowding ngang giữa các ký tự trong hàng (AAO PPP 2023 khuyến cáo ưu tiên trình bày một hàng optotype hoặc một optotype có thanh crowding bao quanh — PMID: 36543666).
- **Lưu ý lâm sàng:** Các ký tự nằm ở hai đầu hàng (đầu trái và cuối phải) chịu hiệu ứng crowding ít hơn các ký tự ở giữa do chỉ có ký tự lân cận ở một phía (chưa tra nguồn nghiên cứu gốc đo hiệu ứng biên hàng, kiến thức nền; một số bảng hàng nhi khoa thêm khung bao quanh toàn hàng để đồng nhất crowding cho cả ký tự biên).

### 3.3. Toàn bảng nhiều hàng (Full LogMAR chart)
- **Cơ sở lâm sàng:** Áp dụng nguyên vẹn thiết kế Bailey-Lovie / ETDRS (đặc biệt trên thẻ nhìn gần 40 cm), cung cấp đồng thời crowding theo cả chiều ngang (giữa các ký tự) và chiều dọc (giữa các hàng kế cận, cách nhau 1.0× chiều cao hàng nhỏ hơn bên dưới), phản ánh gần nhất điều kiện đọc văn bản thực tế (Bailey & Lovie 1976, PMID: 998716; Bailey & Lovie-Kitchin 2013, PMID: 23685164).
- **Khi nào dùng:** Thích hợp đo thị lực nhìn gần ở người lớn và trẻ lớn hợp tác tốt, đo ngưỡng nhanh từ trên xuống dưới mà không cần chuyển từng màn hình.

### 3.4. Bảng kim tự tháp Snellen (Snellen Pyramid)
- **Cơ sở lâm sàng:** Là dạng trình bày lịch sử (từ 1862, chưa tra nguồn bài gốc), có số chữ ít ở các dòng thị lực kém (1–3 chữ) và tăng dần ở các dòng thị lực tốt (5–8 chữ), khoảng cách giữa các mức LogMAR không đều.
- **Hạn chế theo y văn hiện đại:** Bảng Snellen có 4 nhược điểm lớn: (1) bước nhảy kích thước không đều theo thang logarit; (2) số chữ trên mỗi hàng không bằng nhau dẫn đến sai lệch trọng số thống kê và xác suất đoán; (3) khoảng cách ngang/dọc không tỷ lệ đồng nhất làm hiệu ứng crowding biến thiên mạnh giữa các hàng (hàng trên hầu như không có crowding, hàng dưới crowding rất mạnh); (4) phông chữ và tập ký tự không chuẩn hóa giữa các nhà sản xuất (Bailey & Lovie 1976, PMID: 998716; Bailey & Lovie-Kitchin 2013, PMID: 23685164; AAO PPP 2023).
- **Khi nào dùng:** Chỉ dùng khi bác sĩ cần tham chiếu nhanh theo thói quen phòng khám truyền thống hoặc đối chiếu trực quan nhiều mức cùng lúc cho bệnh nhân người lớn; **không khuyến cáo** làm chuẩn theo dõi tiến triển nhược thị hay nghiên cứu lâm sàng (AAO Amblyopia PPP 2023, PMID: 36526450).

---

## 4. Thanh crowding (Crowding bars / Contour interaction bars)

### 4.1. Cơ sở sinh lý thị giác — Flom, Weymouth & Kahneman (1963)
Flom, Weymouth và Kahneman (1963) nghiên cứu tương tác đường viền (contour interaction) bằng cách đặt 4 thanh đen tiếp tuyến xung quanh vòng Landolt C ở các khoảng cách khác nhau (Flom et al. 1963, *J Opt Soc Am* 53(9):1026–1033, PubMed PMID: 14065335). Kết quả nền tảng:
- Tác động gây nhiễu phân giải của thanh bao quanh phụ thuộc vào khoảng cách tính theo **bội số của góc phân giải tối thiểu (MAR)** (tỷ lệ thuận với kích thước optotype tại ngưỡng), không phải khoảng cách góc tuyệt đối.
- Hiện tượng tương tác đường viền mạnh nhất khi thanh đặt gần trong phạm vi khoảng **0.4–0.5 bề rộng optotype** (~2.0–2.5 MAR tính từ mép optotype đến mép thanh; Flom et al. 1963, PMID: 14065335; PubMed tổng hợp nghiên cứu crowding bars) và suy giảm dần khi khoảng cách vượt quá ~1.0 bề rộng optotype (5 MAR) (chưa tra nguồn trị số chính xác điểm triệt tiêu trong toàn văn Flom 1963).
- Tác động này đặc biệt rõ rệt ở mắt **nhược thị**, phản ánh kích thước trường tiếp nhận vỏ não thị giác và cơ chế phân giải thần kinh (Flom et al. 1963, PMID: 14065335).

### 4.2. Chuẩn PEDIG ATS (Holmes et al. 2001; Moke et al. 2001) và AAO PPP (2023)
Trong giao thức Amblyopia Treatment Study (ATS-HOTV trên hệ thống EVA), nhóm PEDIG chuẩn hóa hình học 4 thanh crowding xung quanh 1 ký tự đơn lẻ (Holmes et al. 2001, PMID: 11545641; Moke et al. 2001, PMID: 11730656; AAO PPP 2023, PMID: 36543666; Lalor et al. 2016, PMID: 26878696):
- **Số lượng và hướng thanh:** **4 thanh độc lập** bao quanh 4 phía của ký tự:
  - Thanh **trên (top)** và **dưới (bottom)** nằm **ngang**, căn giữa theo bề ngang ký tự.
  - Thanh **trái (left)** và **phải (right)** nằm **dọc**, song song hai cạnh bên và căn giữa theo chiều cao ký tự.
- **Khoảng cách biên–biên (edge-to-edge gap):** **0.5× chiều cao/rộng ký tự (`0.5H`)**, tương đương **2.5 MAR** (hoặc 2.5 lần bề rộng nét chữ).
- **Độ dày thanh (thickness):** Bằng **1 bề rộng nét chữ = `0.2H`** (`1.0 MAR`).
- **Chiều dài thanh (length):** Bằng **chiều cao/rộng ký tự = `1.0H`** (`5.0 MAR`).
- **Tương phản:** Cùng màu đen và độ tương phản với optotype trên nền trắng đồng nhất.

### 4.3. So sánh với chuẩn LEA single-crowded
Trong hệ thống thẻ LEA Symbols có crowding (single crowded):
- Biểu tượng đơn lẻ được bao bởi 4 thanh (hoặc khung hộp vuông bao kín) có độ dày bằng bề rộng nét của biểu tượng LEA.
- Khoảng cách giữa mép biểu tượng và thanh/khung thường là **0.5× bề rộng biểu tượng** (ở phiên bản crowding chặt dùng tầm soát nhược thị) hoặc **1.0× bề rộng biểu tượng** (ở một số thẻ/bảng khoảng cách rộng hơn); nghiên cứu trên PubMed chỉ rõ sự khác biệt giữa khoảng cách 0.5H và 1.0H làm thay đổi trực tiếp ngưỡng thị lực LogMAR đo được (Lalor et al. 2016, PMID: 26878696; PubMed tổng hợp ATS-HOTV & LEA).

### 4.4. Phân biệt với cách vẽ cũ (gạch ngang 2 bên)
Một số cài đặt phần mềm hoặc thiết kế bảng không chuẩn trước đây vẽ hai vạch **nằm ngang** ở hai bên trái/phải ký tự (giống dấu trừ `- X -`) thay vì hai thanh **dọc** song song cạnh ký tự (`| X |`):
- Theo nguyên tắc Flom (1963) và PEDIG ATS (2001), tương tác đường viền đòi hỏi **đường viền song song trải dài dọc theo toàn bộ cạnh** đối diện của optotype (tức thanh trái/phải phải đặt **dọc** dài `1.0H`, thanh trên/dưới đặt **ngang** dài `1.0H`) để mô phỏng đường viền cạnh của các ký tự lân cận trong hàng/cột.
- Hai gạch ngang đặt ở trái/phải chỉ tiếp cận optotype bằng đầu mút hẹp `0.2H` (diện tích đối diện giảm 5 lần), không tạo ra tương tác đường viền đồng đều dọc theo chiều cao ký tự, làm suy giảm đáng kể hiệu ứng crowding và có thể gây sai lệch độ nhạy phát hiện nhược thị (chưa tra nguồn nghiên cứu thực nghiệm trực tiếp so sánh gạch ngang 2 bên vs thanh dọc 2 bên; suy luận trực tiếp từ hình học chuẩn Flom 1963, PMID: 14065335 và PEDIG ATS 2001, PMID: 11545641).

---

## 5. Thuật toán hiển thị HIỆN TẠI trong code

*(Mục này chỉ mô tả trung thực cách cài đặt hiện có trong mã nguồn, không đánh giá đúng/sai.)*

### 5.1. Kiến trúc module, menu và quản lý khoảng cách
- **Engine hợp nhất:** [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js) định nghĩa hàm factory `createVaChart(config)` (dòng 285–921) và xuất 2 thực thể (dòng 927–952):
  - `farVaChart`: `id: 'far-vision-snellen'`, `label: 'Bảng thị lực xa'`, `distance: 'FAR'`, mặc định `defaultOptotype: 'sloan'`, `defaultLayout: 'row'`, gồm 6 alias ID cũ (`far-vision-numbers`, `far-vision-lea`, `far-vision-landolt`, `far-vision-tumbling-e`, `far-vision-hotv`, `far-vision-auckland`).
  - `nearVaChart`: `id: 'near-vision-logmar'`, `label: 'Bảng thị lực gần'`, `distance: 'NEAR'`, mặc định `defaultOptotype: 'sloan'`, `defaultLayout: 'full'`, alias `['near-vision-lea']`.
- **Đăng ký menu & khoảng cách:**
  - Trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html) (dòng 76–81, 100–106), hai mục menu là `"Bảng thị lực xa"` (`data-test="far-vision-snellen"`) và `"Bảng thị lực gần"` (`data-test="near-vision-logmar"`).
  - Trong [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js) (dòng 238–317, 712–736), `TEST_DISTANCE_GROUPS` ánh xạ `far-vision-snellen` và các alias vào nhóm `'FAR'`, `near-vision-logmar` và alias vào nhóm `'NEAR'`. Khi nạp hoặc render bài test, `applyDistanceGroup(testId)` tự động chuyển `window.__calibrator.distanceM` sang `distanceFarM` (mặc định `4` m, biên clamp `[2.0, 6.0]` m) hoặc `distanceNearM` (mặc định `0.4` m, biên clamp `[0.2, 0.8]` m).
  - `DISTANCE_INDICATOR_IDS` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js), dòng 271–285) hiển thị chip `"Đo tại: X m"` cho nhóm FAR (`far-vision-snellen` và alias), không có `near-vision-logmar` trong danh sách này.
  - Cổng hiệu chuẩn mềm trong `loadTest()` ([main.js](file:///home/thebom/vision-therapy-webapp/js/main.js), dòng 76–110) kiểm tra `window.isCalibrationValid()` trước khi mở bài nhóm FAR/NEAR và cho phép chọn "Hiệu chỉnh ngay" hoặc "Xem demo (bỏ qua trong phiên này)".

### 5.2. Công thức tính `pxSize` từ hiệu chuẩn (`calibration`)
1. **Nguồn hiệu chuẩn vật lý ([credit_card_calibration.js](file:///home/thebom/vision-therapy-webapp/js/credit_card_calibration.js), dòng 22–24, 176–196):**
   - Dùng kích thước thẻ tín dụng chuẩn `CREDIT_CARD_WIDTH_MM = 85.6` mm.
   - Khi người dùng chỉnh khung thẻ `pxWidth`:
     $$\text{pxPerMm} = \frac{\text{pxWidth}}{85.6}, \qquad \text{ppi} = \text{pxPerMm} \times 25.4$$
   - Lưu `pxPerMm` vào `localStorage` khóa `'vision-therapy-cc-pxpermm'` và đồng bộ sang `window.__calibrator.ppi` và `window.__calibrator.pxPerMm`.
2. **Tính `pxSize` cho Bảng Xa (`isFar === true`, [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js) dòng 383–388 & [calibration.js](file:///home/thebom/vision-therapy-webapp/js/calibration.js) dòng 66–91):**
   - Gọi `getOptotypeSize(logmar, calib)` với `calib = { distanceM: cal.distanceM, ppi: cal.ppi }` nếu `cal && cal.ppi > 0`, ngược lại truyền `null` (khi đó `getOptotypeSize` thử đọc lại từ storage qua `_loadCalibFromStorage()`, nếu vẫn không có thì dùng `_estimatePPI()`).
   - Công thức trong `getOptotypeSize`:
     $$\text{arcminutes} = 5 \times 10^{\text{logmar}}$$
     $$\text{radians} = \frac{\text{arcminutes}}{60} \times \frac{\pi}{180}$$
     $$\text{heightMm} = (\text{distanceM} \times 1000) \times \tan(\text{radians})$$
     $$\text{heightPx} = \text{heightMm} \times \frac{\text{ppi}}{25.4}$$
   - Giá trị trả về là số thực dấu phẩy động, không làm tròn và không kẹp biên.
3. **Tính `pxSize` cho Bảng Gần (`isFar === false`, [va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js) dòng 42–58, 389–400):**
   - Lấy khoảng cách hiện hành `distanceM = getActiveNearDistanceM()` (đọc `cal.distanceM`, fallback `cal.distanceNearM`, rồi `0.4` m).
   - Tra bảng cố định `NEAR_HEIGHT_MM[logmar]` (mm tại mốc chuẩn `NEAR_REFERENCE_M = 0.4` m):
     - `1.0: 5.818`, `0.9: 4.621`, `0.8: 3.671`, `0.7: 2.916`, `0.6: 2.316`, `0.5: 1.840`, `0.4: 1.461`, `0.3: 1.161`, `0.2: 0.922`, `0.1: 0.733`, `0.0: 0.582`, `-0.1: 0.462`, `-0.2: 0.367`.
   - Nhân tỷ lệ tuyến tính theo khoảng cách:
     $$\text{heightMm} = \text{NEAR\_HEIGHT\_MM}[\text{logmar}] \times \frac{\text{distanceM}}{0.4}$$
   - Lấy `ppi = cal.ppi` nếu `cal && cal.ppi > 0`; ngược lại tính trực tiếp:
     $$\text{ppi} = \frac{\sqrt{\text{window.screen.width}^2 + \text{window.screen.height}^2}}{24}$$
   - Quy đổi sang pixel: $\text{heightPx} = (\text{heightMm} / 25.4) \times \text{ppi}$.

### 5.3. Dải LogMAR, bảng `SNELLEN_ROWS`, danh mục 7 bộ ký tự và nguồn đồ họa SVG
- **Dải LogMAR ([va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js), dòng 36–39):**
  - `FAR_LOGMAR`: 14 mức `[1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2, -0.3]`.
  - `NEAR_LOGMAR`: 13 mức `[1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0, -0.1, -0.2]`.
- **Bảng `SNELLEN_ROWS` dùng cho layout `pyramid` (dòng 61–74):** 11 hàng chia thành 2 phần (`SNELLEN_PARTS`):
  - Phần 0 (5 hàng): `20/200` (`1.00`, 1 chữ), `20/100` (`0.70`, 2 chữ), `20/70` (`0.54`, 3 chữ), `20/50` (`0.40`, 4 chữ), `20/40` (`0.30`, 5 chữ, `marker: 'red'`).
  - Phần 1 (6 hàng): `20/32` (`0.204`, 5 chữ), `20/25` (`0.097`, 5 chữ), `20/20` (`0.00`, 5 chữ, `marker: 'blue'`), `20/16` (`-0.097`, 5 chữ), `20/13` (`-0.187`, 5 chữ), `20/10` (`-0.301`, 5 chữ).
- **Quy đổi hiển thị trên HUD (`_buildInfoPanel`, dòng 171–173, 638–668):**
  - `LogMAR`: `logmar.toFixed(1)`
  - `Snellen`: `20/${Math.round(20 * Math.pow(10, logmar))}`
  - `Thập phân`: `Math.pow(10, -logmar).toFixed(2)`
  - `Hàng`: `${this._levelIndex + 1}/${LOGMAR.length}`
- **Cấu hình 7 bộ ký tự (`OPTO`, dòng 103–133) và nguồn path (`glyphMeta`, dòng 218–247; [optotype_paths.js](file:///home/thebom/vision-therapy-webapp/modules/optotype_paths.js); [drthe_optotype_loader.js](file:///home/thebom/vision-therapy-webapp/modules/drthe_optotype_loader.js)):**

| Bộ ký tự (`key`) | `pool` | `perRow` | `gapFar` / `gapNear` | `pyramid` | Nguồn SVG khi Xa (`isFar=true`) | Nguồn SVG khi Gần (`isFar=false`) |
|---|---|---:|---:|---|---|---|
| `sloan` | `C,D,H,K,N,O,R,S,V,Z` (10) | 5 | 1 / 1 | `true` | Fetch `generated/drthe_optotype/sloan/<K>.svg` (`viewBox 0 0 500 500`, `fill="#000"`, nét `100/500`); fallback `SLOAN` 5×5 | `SLOAN` trong `optotype_paths.js` (`viewBox 0 0 5 5`, `stroke-width="1"`, `linecap="square"`, `linejoin="miter"`) |
| `numbers` | `0..9` (10) | 5 | 1 / 1 | `true` | Fetch `generated/drthe_optotype/numbers/<N>.svg` (`viewBox 0 0 500 500`, `fill="#000"`, nét `100/500`); fallback `NUMBER_PATHS` | `NUMBER_PATHS` trong `optotype_paths.js` (kiểu 7 đoạn, `viewBox 0 0 500 500`, `stroke-width="72"`, `linecap="round"`, tọa độ `x: 90..410`, `y: 70..430`) |
| `lea` | `circle,square,house,heart` (4) | 4 | 1 / 1 | `true` | `LEA` trong `optotype_paths.js` (`viewBox 0 0 5 5`, `fill="#000"`, `stroke="none"`) | Giống bảng Xa |
| `hotv` | `H,O,T,V` (4) | 4 | 1 / 1 | `true` | `HOTV` trong `optotype_paths.js` (`viewBox 0 0 5 5`, `stroke-width="1"`, `linecap="square"`, `linejoin="miter"`) | Giống bảng Xa |
| `tumbling-e` | `['E']` (xoay 4 hướng) | 5 | 1 / 1 | `false` | `TUMBLING_E` (`viewBox 0 0 5 5`, polygon đặc, nét 1, khe 1) | Giống bảng Xa |
| `landolt-c` | `['C']` (xoay 4 hướng) | 5 | 1 / 1 | `false` | `LANDOLT_C` (`viewBox 0 0 5 5`, cung đặc `r_out=2.5`, `r_in=1.5`, khe `y=2..3`) | Giống bảng Xa |
| `auckland` | 10 tên hình (`butterfly`..`tree`) | 5 | 1 / 1 | `false` | Fetch `generated/drthe_optotype/Auckland/<name>.svg` (`viewBox ~41.14×41.14`, trích `<path d>` vẽ `fill="none" stroke="#000" stroke-width="5"`); lỗi asset fallback `LEA.circle` | Giống bảng Xa |

- **Sinh ngẫu nhiên và xoay hướng (dòng 83–84, 142–156, 250–255, 360–377):**
  - `_generateRows()` sinh cho mỗi mức LogMAR 5 phần tử bằng `pickN(spec.pool, 5)` (Fisher-Yates shuffle rồi lấy vòng tròn `bag[i % bag.length]`). Khi hiển thị `row` hoặc `full`, cắt còn `spec.perRow` phần tử đầu.
  - Phép xoay chỉ áp cho `tumbling-e` và `landolt-c` với 4 góc `ROTATION_ANGLE = { right: 0, left: 180, up: 270, down: 90 }` quanh tâm `(base/2, base/2)`. Ở `row` và `full`, mỗi ký tự gọi `_rotationFor()` chọn ngẫu nhiên độc lập trong 4 hướng; ở `single`, mỗi lần `render()` gán lại `this._rotation` ngẫu nhiên trong 4 hướng.

### 5.4. Cách dựng khung SVG, margin, gap và thanh crowding cho từng layout
Code hỗ trợ 4 giá trị `DISPLAY_MODE`: `'pyramid'`, `'row'`, `'full'`, `'single'`.

1. **Layout `row` (`_buildRow`, dòng 452–470):**
   - `gap = pxSize * this._gapFactor()` (hiện bằng `1.0 * pxSize` cho cả 7 bộ).
   - Tính số ký tự vừa chiều rộng khung `#display-board`: `avail = Math.max(180, (board.clientWidth || window.innerWidth) - 48)`. Vòng lặp `_fitCount()` giảm `n` từ `Math.min(keys.length, spec.perRow)` xuống tối thiểu `1` cho tới khi `n * pxSize + (n - 1) * gap <= avail`.
   - Mỗi ký tự render thành 1 thẻ `<svg class="va-glyph-svg">` độc lập có thuộc tính tuyệt đối `width="${num(pxSize)}" height="${num(pxSize)}"`, `style="flex:0 0 auto;display:block;"`.
   - Container `<div class="va-chart-row">` dùng CSS `display:flex; flex-direction:row; flex-wrap:nowrap; justify-content:center; align-items:center; gap:${num(gap)}px; max-width:100%; overflow:hidden;`.

2. **Layout `single` (`_buildSingle`, dòng 586–620):**
   - `margin = showBars ? pxSize * 0.8 : pxSize * 0.3`.
   - `viewSize = pxSize + margin * 2`.
   - Khung SVG: `<svg class="va-chart-single" viewBox="0 0 ${viewSize} ${viewSize}" width="${viewSize}" height="${viewSize}" style="max-width:100%;height:auto;">`.
   - Ký tự đặt tại tọa độ góc trên-trái `(margin, margin)` với `scale = pxSize / meta.base`.
   - Khi `this._crowdingBars === true` (mặc định `true`), vẽ 4 hình chữ nhật `<rect class="va-crowding-bar" fill="#000">` với `barThickness = pxSize * 0.2`, `gap = pxSize * 0.5`, `barLength = pxSize * 1.0`, đặt tại gốc ký tự `(cx, cy) = (margin, margin)`:
     - `top`: `x = cx + (pxSize - barLength)/2`, `y = cy - gap - barThickness`, `width = barLength`, `height = barThickness` (thanh ngang).
     - `bottom`: `x = cx + (pxSize - barLength)/2`, `y = cy + pxSize + gap`, `width = barLength`, `height = barThickness` (thanh ngang).
     - `left`: `x = cx - gap - barThickness`, `y = cy + (pxSize - barLength)/2`, `width = barThickness`, `height = barLength` (thanh dọc).
     - `right`: `x = cx + pxSize + gap`, `y = cy + (pxSize - barLength)/2`, `width = barThickness`, `height = barLength` (thanh dọc).
   - Khoảng trắng còn lại từ cạnh ngoài thanh crowding tới biên `viewBox` SVG là `margin - (gap + barThickness) = 0.8H - 0.7H = 0.1H`.

3. **Layout `pyramid` (`_buildPyramid`, dòng 76–81, 472–523 — chỉ ở bảng Xa):**
   - Chiều rộng SVG cố định `PYRAMID_W = 1000`.
   - Chiều cao `vbH`: cộng dồn cho từng hàng `i` của phần đang mở (`SNELLEN_PARTS[this._partIndex]`): `px + (i < last ? rowSizes[i+1].px * 0.5 : px * 0.5)`, sau đó `vbH = Math.max(vbH, 400)`.
   - Khung SVG: `<svg class="va-chart-pyramid" viewBox="0 0 1000 ${vbH}" width="1000" height="${vbH}" style="max-width:100%;height:auto;">`.
   - Khoảng cách ngang trong hàng: `spacing = px * 2` (tâm–tâm `2H`, tương đương biên–biên `1H`), `totalW = count * spacing - px`, căn giữa theo `startX = (1000 - totalW) / 2`.
   - Khoảng cách dọc giữa hàng `i` và hàng `i+1`: `rowSizes[i+1].px * 0.5`.
   - Nhãn trái (`snellen`) tại `x = 20`, nhãn phải (`decimal`) tại `x = 980`, `font-size = Math.max(px * 0.3, 12)`, màu `#999`.
   - Vạch màu đánh dấu (`marker`): nếu hàng có `marker` (`red` ở `20/40`, `blue` ở `20/20`), vẽ 2 đoạn ngang dày `4` tại hai bên `x: -16..90` (trái) và `x: 910..1016` (phải), màu `#e53935` hoặc `#1e88e5`.

4. **Layout `full` (`_buildNearFull`, dòng 525–584 — chỉ ở bảng Gần):**
   - Dựng toàn bộ 13 hàng `NEAR_LOGMAR` trong 1 SVG duy nhất.
   - Chiều rộng từng hàng: `rowWidth = n * px + (n - 1) * (px * gapFactor)` với `n = spec.perRow`, `gapFactor = 1`. Chiều rộng SVG: `svgWidth = Math.max(...rowWidths)` (chính là chiều rộng hàng lớn nhất LogMAR 1.0).
   - Tọa độ dọc `rowY[i]`: bước dịch xuống hàng kế tiếp là `rowPxSizes[i] + rowPxSizes[i+1]` (tức khoảng cách dọc giữa hàng `i` và hàng `i+1` bằng `1.0 * rowPxSizes[i+1]`). Tổng chiều cao SVG: `totalHeight = currentY + rowPxSizes[last] * 0.5`.
   - Khung SVG: `<svg class="va-chart-full" viewBox="0 0 ${svgWidth} ${totalHeight}" width="${svgWidth}" height="${totalHeight}" style="max-width:100%;height:auto;">`.
   - Hàng `i === this._levelIndex` hiển thị `opacity="1.0"` kèm khung chữ nhật nét đứt màu `#4a90d9` bao quanh cách biên hàng `0.2 * px` về 4 phía (`stroke-width = px/20`, `stroke-dasharray = px/5, px/5`); các hàng còn lại đặt `opacity="0.2"`.
   - Nhãn LogMAR căn phải tại `x = svgWidth - 4`, `y = y + px * 0.7`, `font-size = rowPxSizes[0] * 0.35`. Giữa hai hàng liên tiếp vẽ đường kẻ ngang nét đứt `#eee` tại `y + px + rowPxSizes[i+1]/2`.

### 5.5. Cách chuyển layout, điều khiển và bố cục CSS
- **Danh sách layout khả dụng (`_layoutsFor`, dòng 335–342):**
  - Bảng Xa: nếu `spec.pyramid === true` (`sloan`, `numbers`, `lea`, `hotv`) → `['pyramid', 'row', 'single']`; nếu `false` (`tumbling-e`, `landolt-c`, `auckland`) → `['row', 'single']` (nút `"Snellen"` bị `disabled`).
  - Bảng Gần: cả 7 bộ đều hỗ trợ `['full', 'row', 'single']`.
- **Chuyển layout khi đổi bộ ký tự (`_fallbackLayout`, dòng 345–354):**
  - Ở bảng Xa: chọn `tumbling-e` hoặc `landolt-c` → luôn chuyển sang `single`; chọn `auckland` → luôn chuyển sang `row`; các bộ khác giữ layout hiện tại nếu được hỗ trợ, ngược lại rơi về `row`.
  - Ở bảng Gần: giữ layout hiện tại nếu được hỗ trợ, ngược lại rơi về `full`.
- **Đồng bộ bước điều hướng (`_syncLayoutSteps`, dòng 869–881; `render`, dòng 730–735):**
  - Khi ở bảng Xa + `pyramid`: `steps` co về `[0, 1]` (2 phần); nếu `_levelIndex <= indexOf(0.3)` thì vào phần 0, ngược lại vào phần 1; khi render `pyramid`, `_levelIndex` gán `indexOf(0.3)` (phần 0) hoặc `indexOf(0.2)` (phần 1).
  - Các layout khác: `steps` là toàn bộ mảng `LOGMAR` (14 bước Xa hoặc 13 bước Gần), giữ nguyên `_levelIndex`.
- **Phím tắt & sự kiện (`_wireToolbar`, dòng 779–866):** Event delegation trên `#display-board` xử lý `opt-*`, `layout-*`, `toggle-bars`, `prev`, `next`, `shuffle`; phím `O` xoay vòng 7 bộ ký tự; phím `Space` đảo ký tự (có blur nút toolbar); chặn `mousedown` trên `.va-chart-stage` để click nền trống không tự chuyển dòng.
- **Bố cục CSS ([style.css](file:///home/thebom/vision-therapy-webapp/css/style.css), dòng 2671–2972):**
  - `#display-board.va-chart-active` đặt `padding: 12px`, `overflow: hidden`; bên trong `.va-chart-root` chia flex dọc 3 tầng: `.va-chart-hud` (trên cùng, cố định 1 dòng), `.va-chart-stage` (giữa, `flex: 1 1 auto`, căn giữa `safe center`, `overflow: auto`), `.va-chart-toolbar` (dưới cùng, 1 dòng có `overflow-x: auto`).
  - Nền toàn vùng hiển thị `--main-bg: #ffffff` ([style.css](file:///home/thebom/vision-therapy-webapp/css/style.css), dòng 22).
  - Trên màn hình `≤ 768px`: HUD xếp dọc 2 dòng (`margin-top: 38px`), toolbar chuyển sang CSS Grid 5 cột với kích thước nút tối thiểu `44×44 px`, `#display-board.va-chart-active` thêm `padding-bottom: 84px`.

---

## 6. Bảng đối chiếu tham số hiển thị trong code với khuyến cáo y văn

| STT | Tham số | Giá trị trong code | Khuyến cáo y văn | Đánh giá |
|---:|---|---|---|---|
| 1 | Dải & bước LogMAR bảng Xa (`FAR_LOGMAR`) | 14 mức từ `1.0` đến `-0.3`, bước đều `0.1` log unit | Bước đều `0.1` log unit (tỷ số $10^{0.1}$), dải chuẩn 14 hàng `1.0 → -0.3` ở 4 m (Bailey & Lovie 1976, PMID: 998716; Ferris et al. 1982, PMID: 7091289) | **KHỚP** |
| 2 | Dải & bước LogMAR bảng Gần (`NEAR_LOGMAR`) | 13 mức từ `1.0` đến `-0.2`, bước đều `0.1` log unit | Bước đều `0.1` log unit, dải tiêu biểu `1.0 → -0.2` trên thẻ gần 40 cm (Bailey & Lovie 1976, PMID: 998716; Bailey & Lovie-Kitchin 2013, PMID: 23685164) | **KHỚP** |
| 3 | Khoảng cách đo mặc định & biên an toàn | Xa mặc định `4 m` (clamp `2.0–6.0 m`, preset `3/4/5/6 m`); Gần mặc định `0.4 m` (`40 cm`, clamp `0.2–0.8 m`) | Xa chuẩn `4 m` (ETDRS — Ferris et al. 1982, PMID: 7091289) hoặc `6 m` / `3 m`; Gần chuẩn `40 cm` (PubMed tổng hợp thẻ gần LogMAR; Bailey & Lovie-Kitchin 2013, PMID: 23685164) | **KHỚP** |
| 4 | Công thức chiều cao quang học `pxSize` từ hiệu chuẩn | Xa: $D_{\text{mm}} \cdot \tan(5' \cdot 10^{\text{LogMAR}}) \times \text{pxPerMm}$; Gần: `NEAR_HEIGHT_MM` ở 40 cm nhân $D/0.4$ (sai số < 0.01%) nhân `pxPerMm` (thẻ tín dụng ISO `85.6 mm`), giữ số thực | Chiều cao optotype 5×5 thỏa $\theta = 5' \times 10^{\text{LogMAR}}$, $H = D \cdot \tan\theta$, tỷ lệ tuyến tính theo khoảng cách đo (Sloan 1959, PMID: 13831682; Bailey & Lovie 1976, PMID: 998716) | **KHỚP** |
| 5 | Cơ chế fallback khi chưa hiệu chuẩn (`_estimatePPI`) | Ước lượng `PPI = sqrt(screen.width² + screen.height²) / 24` (dùng CSS px, giả định màn 24"); nhánh Gần bỏ qua `_loadCalibFromStorage()` khi `cal.ppi <= 0` | Đo thị lực lâm sàng bắt buộc kích thước góc thị giác chính xác sau hiệu chuẩn vật lý; ước lượng đường chéo mặc định 24" gây sai số kích thước nghiêm trọng trên laptop/tablet/TV/Retina (Bailey & Lovie-Kitchin 2013, PMID: 23685164; chưa tra nguồn ngưỡng sai số % cụ thể cho fallback web) | **LỆCH** |
| 6 | Quy đổi Snellen trên HUD (`snellenFromLogmar`) | `Math.round(20 * 10^LogMAR)` hiển thị `20/159` (LogMAR `0.9`) và `20/126` (LogMAR `0.8`) | Mẫu số Snellen quy ước chuẩn hóa tương ứng LogMAR `0.9` và `0.8` là `20/160` và `20/125` (Ferris et al. 1982, PMID: 7091289; Bailey & Lovie-Kitchin 2013, PMID: 23685164) | **LỆCH** |
| 7 | Tiến trình LogMAR & số ký tự bảng Pyramid (`SNELLEN_ROWS`) | 11 hàng bước LogMAR không đều (`1.00, 0.70, 0.54, 0.40, 0.30, 0.204, 0.097, 0.00, -0.097, -0.187, -0.301`), số chữ tăng 1→5 | Khuyến cáo hiện đại dùng tiến trình đều `0.1` log unit và số ký tự/hàng cố định; bảng Snellen bước không đều và số chữ thay đổi gây sai lệch crowding & thống kê (Bailey & Lovie 1976, PMID: 998716; AAO PPP 2023, PMID: 36543666) | **LỆCH** |
| 8 | Bộ Sloan — danh mục ký tự & hình học bảng Xa | 10 chữ `C, D, H, K, N, O, R, S, V, Z`; SVG `drthe` `500×500`, nét đặc `100/500 = 1/5` | Đúng 10 chữ Sloan in hoa không chân, lưới `5×5`, bề rộng nét `1/5` chiều cao (Sloan 1959, PMID: 13831682) | **KHỚP** |
| 9 | Bộ Sloan — hình học bảng Gần (`optotype_paths.js`) | Vẽ bằng `stroke-width="1"` trên `viewBox 0..5` với `stroke-linecap="square"`, `stroke-linejoin="miter"` → đỉnh góc nhọn `N, V, Z` nhô quá khung bị cắt bởi `viewBox`, đầu nét `square` trên cung tròn chữ `C` làm thu hẹp khe mở | Các ký tự Sloan phải giữ chính xác hình học lưới `5×5` và kích thước khe/nét `1/5` không bị biến dạng bởi đầu nét hay đỉnh miter (Sloan 1959, PMID: 13831682) | **LỆCH** |
| 10 | Bộ Số (0–9) — tỷ lệ khung & nét ở bảng Xa | 10 chữ số `0–9`, SVG `drthe` `500×500`, nét đặc `100/500 = 1/5`, chiều cao đủ `500/500` | Tuân thủ khung lưới `5×5` và tỷ lệ nét `1/5` chiều cao optotype (Sloan 1959, PMID: 13831682; Bailey & Lovie-Kitchin 2013, PMID: 23685164) | **KHỚP** |
| 11 | Bộ Số (0–9) — tính đồng đều độ dễ nhận diện (legibility) của bộ glyph `drthe` 0–9 | Dùng đủ 10 chữ số `0–9` từ bộ `generated/drthe_optotype/numbers/` | Chưa có công bố y văn kiểm định tâm vật lý độ dễ nhận diện đồng đều và ma trận nhầm lẫn của riêng bộ chữ số `drthe` 0–9 so với ETDRS/Landolt C (khác với LEA Numbers đã qua hiệu chuẩn — PubMed tổng hợp) | **CHƯA CÓ Y VĂN** |
| 12 | Bộ Số (0–9) — hình học bảng Gần (`NUMBER_PATHS`) | Bảng Gần luôn dùng chữ số LED 7 đoạn (`viewBox 500×500`, `stroke-width="72"`, `y=70..430`) → chiều cao thực chỉ `432/500 = 86.4%` khung hiệu chuẩn (~lệch `-0.06` LogMAR), bề rộng nét `72/432 = 1/6` (16.7%), số `1` chỉ là 1 nét dọc hẹp | Chiều cao thực phải đạt 100% khung hiệu chuẩn, bề rộng nét `1/5` (20%) và hình dạng đồng đều độ phân biệt; không có chuẩn chấp nhận số 7 đoạn thu nhỏ (Sloan 1959, PMID: 13831682; Bailey & Lovie 1976, PMID: 998716) | **LỆCH** |
| 13 | Bộ LEA Symbols — danh mục hình & thiết kế hình học | 4 hình `circle, square, house, heart` (dùng `heart` thay `apple`), vẽ **đặc kín (`fill`)**, chiều cao thực không đều trong `viewBox 0..5` (`circle` 5.0, `square`/`house` 4.4, `heart` ~3.6–4.0) | 4 biểu tượng chuẩn `circle, square, house, apple`, dạng **đường viền rỗng (outline)** hiệu chuẩn cùng đặc tính mờ thành vòng tròn và tương đương ngưỡng Landolt C (Hyvärinen et al. 1980, PMID: 7211248; AAO PPP 2023, PMID: 36543666) | **LỆCH** |
| 14 | Bộ HOTV — danh mục ký tự & hình học cơ bản | 4 chữ đối xứng dọc `H, O, T, V`, lưới `5×5`, `stroke-width="1"` (`1/5`) *(lưu ý kỹ thuật nhỏ: nét chữ `V` dùng `stroke` + `square`/`miter` hơi khác polygon kín)* | Đúng 4 chữ đối xứng trục dọc `H, O, T, V` tỷ lệ `5×5`, nét `1/5` (Holmes et al. 2001, PMID: 11545641; AAO PPP 2023, PMID: 36543666) | **KHỚP** |
| 15 | Bộ Tumbling E — hình học & số hướng xoay | Polygon đặc lưới `5×5`, nét `1/5`, khe `1/5`; xoay 4 hướng vuông góc (`0°, 90°, 180°, 270°`) | Lưới `5×5`, nét và khe = `1/5` chiều cao, 4 hướng vuông góc (4-AFC) (PubMed tổng hợp so sánh Tumbling E và Landolt C) | **KHỚP** |
| 16 | Bộ Landolt C — hình học vòng & khe mở | Đường kính ngoài `5`, đường kính trong `3` → bề rộng nét `1/5`, khe mở `1/5` đường kính | Đường kính `5×MAR`, bề rộng nét `1×MAR`, khe mở `1×MAR` (ISO 8596 trích dẫn trên PubMed) | **KHỚP** |
| 17 | Bộ Landolt C — số hướng xoay | 4 hướng chính (`right, left, up, down`; xác suất đoán 25%) | Chuẩn ISO 8596 ưu tiên 8 hướng (4 chính + 4 chéo; xác suất đoán 12.5%) để giảm nhiễu đoán ngẫu nhiên (chưa tra nguồn nguyên văn ISO 8596; PubMed ghi nhận 4 hướng là biến thể 4-AFC) | **LỆCH** |
| 18 | Bộ Auckland (TAO) — danh mục 10 pictogram & đồ họa gốc | Đúng 10 hình open-access TAO (`butterfly`..`tree`), nét viền rỗng đồng nhất, khép kín, không nét bên trong, tỷ lệ `1:1` (`viewBox ~41.14×41.14`, `stroke 5px`) | 10 pictogram chuẩn TAO định dạng `regular` có tỷ lệ `1:1`, nét đều, khép kín không nét trong (Hamm et al. 2018a, PMID: 29677328; Hamm et al. 2018b, PMID: 30575072) | **KHỚP** |
| 19 | Bộ Auckland (TAO) — quy đổi kích thước & fallback lỗi asset | Gắn trực tiếp chiều cao khung `41.14` bằng chiều cao Sloan 5' (không hiệu chỉnh tương đương theo chuẩn hóa TAO); khi lỗi tải SVG âm thầm fallback sang `LEA.circle` | Không được thay thế âm thầm bằng optotype khác bộ khi lỗi tài nguyên; định dạng `regular` của TAO cần lưu ý hiệu chuẩn tương đương ngưỡng so với Sloan/EVA (Hamm et al. 2018b, PMID: 30575072) | **LỆCH** |
| 20 | Số ký tự/hàng (`perRow`) — Sloan, Số, E, C, Auckland | `5` ký tự/hàng ở chế độ `row` và `full` | `5` ký tự/hàng cố định trên mọi mức LogMAR (Bailey & Lovie 1976, PMID: 998716; Ferris et al. 1982, PMID: 7091289) | **KHỚP** |
| 21 | Số ký tự/hàng (`perRow`) — LEA, HOTV | `4` ký tự/hàng ở chế độ `row` và `full` | Bảng hàng LogMAR tiêu chuẩn dùng `5` ký tự/hàng cố định (trọng số 0.02 LogMAR/ký tự, đồng nhất crowding) (Bailey & Lovie 1976, PMID: 998716; Ferris et al. 1982, PMID: 7091289) | **LỆCH** |
| 22 | Tự rút số ký tự trên hàng (`_fitCount`) khi màn hình hẹp | Giảm dần số ký tự xuống tới `1` khi vượt `clientWidth - 48`, không tự bật crowding bars khi `n = 1` | Không được thay đổi số ký tự/hàng theo kích thước chữ và không được hiển thị 1 optotype đơn lẻ không có crowding bars khi đánh giá nhược thị (Bailey & Lovie 1976, PMID: 998716; AAO PPP 2023, PMID: 36543666) | **LỆCH** |
| 23 | Khoảng cách ngang biên–biên giữa các ký tự — bộ Sloan / bảng dòng LogMAR chuẩn | `1.0 × H` (`gapFar = 1`, `gapNear = 1`) | `1.0 × H` (bằng 1 bề rộng ký tự cùng hàng) (Bailey & Lovie 1976, PMID: 998716; Ferris et al. 1982, PMID: 7091289) | **KHỚP** |
| 24 | Khoảng cách ngang biên–biên giữa các ký tự — Landolt C & bảng nhi khoa LEA/HOTV | Cố định `1.0 × H` cho tất cả các mức thị lực và tất cả các bộ | ISO 8596 (Landolt C) quy định khoảng cách tăng theo thị lực (`0.4D` đến `3.0D`, chưa tra nguồn nguyên văn ISO 8596); nhiều giao thức nhi khoa tầm soát nhược thị (LEA/HOTV) ưu tiên khoảng cách chặt `0.5H` để tối đa hóa hiệu ứng crowding (Lalor et al. 2016, PMID: 26878696; PubMed tổng hợp) | **LỆCH** |
| 25 | Khoảng cách dọc giữa các hàng — bảng Gần `full` (`_buildNearFull`) | `1.0 × H` của hàng nhỏ hơn ngay bên dưới | `1.0 × H` của hàng nhỏ hơn ngay bên dưới (Bailey & Lovie 1976, PMID: 998716; Ferris et al. 1982, PMID: 7091289) | **KHỚP** |
| 26 | Khoảng cách dọc giữa các hàng — Pyramid Snellen (`_buildPyramid`) | `0.5 × H` của hàng nhỏ hơn ngay bên dưới | `1.0 × H` của hàng nhỏ hơn ngay bên dưới để tránh nhiễu đường viền dọc quá mức giữa các hàng (Bailey & Lovie 1976, PMID: 998716; Ferris et al. 1982, PMID: 7091289) | **LỆCH** |
| 27 | Thanh crowding (`_buildSingle`) — hình học & trạng thái mặc định | 4 thanh (trên/dưới ngang, trái/phải dọc), gap biên–biên `0.5H` (2.5 MAR), dày `0.2H` (1 MAR), dài `1.0H` (5 MAR), bật mặc định (`true`) *(lưu ý nhỏ: với Auckland nét thực ~0.122H thì thanh dày 0.2H dày hơn nét ký hiệu)* | 4 thanh bao quanh 4 phía (trên/dưới ngang, trái/phải dọc), gap `0.5H`, dày `0.2H` (bằng 1 bề rộng nét chữ), dài `1.0H` (Flom et al. 1963, PMID: 14065335; Holmes et al. 2001, PMID: 11545641; Moke et al. 2001, PMID: 11730656; AAO PPP 2023, PMID: 36543666) | **KHỚP** |
| 28 | Bảo toàn kích thước hiệu chuẩn SVG & margin nội SVG | `_buildSingle`, `_buildPyramid` (`width="1000"` cố định), `_buildNearFull` đều đặt `style="max-width:100%;height:auto;"` → tự thu nhỏ SVG khi rộng hơn viewport (sai góc thị giác mà không cảnh báo); margin ngoài crowding bars trong SVG chỉ `0.1H` | Kích thước góc thị giác đã hiệu chuẩn phải được bảo toàn tuyệt đối (không co tỷ lệ âm thầm); vùng nền đồng nhất bao quanh mở rộng tối thiểu `0.5°` (chưa tra nguồn nguyên văn ISO 8596 cho ngưỡng `0.5°`; nguyên tắc bảo toàn kích thước góc thị giác theo Bailey & Lovie-Kitchin 2013, PMID: 23685164) | **LỆCH** |
| 29 | Khung highlight nét đứt & làm mờ hàng khác trong bảng Gần `full` | Vẽ khung chữ nhật nét đứt xanh `#4a90d9` cách mép chữ `0.2H`, đồng thời giảm các hàng khác xuống `opacity: 0.2`; nhãn LogMAR dùng cỡ chữ cố định `rowPxSizes[0] * 0.35` (dễ chồng nhãn ở các hàng nhỏ dưới cùng) | Đường viền đặt cách mép optotype `< 0.5H` rơi vào vùng tương tác đường viền mạnh (Flom et al. 1963, PMID: 14065335); giảm độ tương phản hàng lân cận làm sai khác crowding dọc so với thẻ LogMAR chuẩn (Bailey & Lovie 1976, PMID: 998716) | **LỆCH** |
| 30 | Ngẫu nhiên hóa hàng ký tự & hướng xoay (`pickN`, `_rotationFor`) | Không lặp ký tự trên 1 hàng (`row` cho Sloan/Numbers/Auckland/LEA/HOTV), nhưng không cân bằng độ khó trung bình giữa các hàng Sloan; E/C xoay ngẫu nhiên độc lập có thể lặp nhiều hướng giống nhau liên tiếp | Các hàng Sloan chuẩn ETDRS được cân bằng độ khó trung bình từng hàng (Ferris et al. 1982, PMID: 7091289); nên tránh lặp chuỗi cùng hướng liên tiếp ở bài đo 4-AFC (chưa tra nguồn quy tắc cứng cho chống lặp hướng E/C) | **LỆCH** |
| 31 | Màu sắc & độ tương phản thiết kế | Optotype `#000000` trên nền `#ffffff` *(lưu ý: trình duyệt web không đo/khống chế được độ chói tuyệt đối cd/m² phần cứng)* | Optotype đen tương phản cao trên nền trắng đồng nhất (Bailey & Lovie-Kitchin 2013, PMID: 23685164; AAO PPP 2023, PMID: 36543666; chuẩn độ chói 80–320 cd/m² — chưa tra nguồn nguyên văn ISO 8596) | **KHỚP** |
| 32 | Bố cục HUD, toolbar, phím tắt (`O`, `Space`, `◀/▶`) & quy tắc tự chuyển layout (`_fallbackLayout`) | HUD 1 dòng cố định trên cùng, toolbar dưới cùng (grid 5 cột ở `≤ 768px`) không đè optotype; bảng Xa chọn E/C tự về `single`, Auckland tự về `row` | Không có quy chuẩn y văn bắt buộc về thiết kế HUD/toolbar phần mềm hay luồng tự chuyển layout (miễn không che khuất optotype) | **CHƯA CÓ Y VĂN** |
| 33 | Vạch màu đánh dấu trên Pyramid Snellen (`20/40` đỏ, `20/20` xanh dương) | Vẽ vạch ngang `#e53935` hai bên dòng `20/40` và `#1e88e5` hai bên dòng `20/20` | Quy ước trực quan truyền thống của một số bảng Snellen treo tường (thường dùng đỏ/xanh lá), không có khuyến cáo y văn hiện đại bắt buộc | **CHƯA CÓ Y VĂN** |

---

## Tóm tắt kết quả đối chiếu

- **Tổng số mục đối chiếu:** 33
- **Số mục KHỚP:** 15 (các mục: 1, 2, 3, 4, 8, 10, 14, 15, 16, 18, 20, 23, 25, 27, 31)
- **Số mục LỆCH:** 15 (các mục: 5, 6, 7, 9, 12, 13, 17, 19, 21, 22, 24, 26, 28, 29, 30)
- **Số mục CHƯA CÓ Y VĂN:** 3 (các mục: 11, 32, 33)

---

## 7. Ghi chú triển khai v4 (05/12/2026)

Các mục đã được duyệt sửa và đã cập nhật trong code, kèm test đo số thực
trong `tests/run-ui-smoke.js` (khối `VA CHART v4 — Docs Neon`):

| Mục | Thay đổi đã triển khai |
|---:|---|
| 6 | Nhãn Snellen dùng bảng mẫu số quy ước chuẩn (0.9→20/160, 0.8→20/125, -0.2→20/12.5); giá trị LogMAR không đổi. |
| 9 | Sloan Gần dùng `stroke-linecap`/`stroke-linejoin="round"`; N/V/Z giữ lưới 5×5, nét 1/5 và không bị cắt ở viewBox. |
| 12 | Bộ số Gần vẽ lại bằng nét liền (không phải LED 7 đoạn): cao thực 500/500 = 100% khung, nét 100/500 = 1/5. Số Xa giữ nguyên asset drthe. |
| 13 | LEA đúng 4 hình circle/square/house/apple (bỏ heart), dạng outline `fill="none"`, nét 0.7/5, cao thực 5.0; dùng chung cho Xa và Gần. |
| 19 | Auckland quy đổi theo chuẩn TAO regular: khung 7.6′ tương đương 0.0 LogMAR → hệ số 7.6/5 = 1.52 lần Sloan (không gắn thô 41.14 = 5′). Lỗi asset hiện ô lỗi + cảnh báo đỏ, không fallback sang LEA.circle. |
| 21 | LEA và HOTV dùng 5 ký tự/hàng (0.02 LogMAR/ký tự). |
| 22 | `_fitCount` không rút số ký tự; luôn giữ đủ 5 chữ/hàng, màn hẹp hiện cảnh báo thay vì rút còn 1. |
| 24 | Landolt C dùng khoảng cách ISO 8596 theo mức thị lực (1.0D/1.5D/2.0D/3.0D); LEA/HOTV dùng 0.5H. |
| 26 | Pyramid dùng khoảng dọc 1.0H của hàng nhỏ hơn bên dưới (trước là 0.5H). |
| 28 | Bỏ `max-width:100%;height:auto;` ở `_buildSingle`/`_buildPyramid`/`_buildNearFull` và `overflow:hidden` ở hàng; SVG vượt vùng hiển thị sẽ hiện cảnh báo, không tự co. Margin nội SVG của crowding bars giữ nguyên theo phạm vi được duyệt. |
| 29 | Khung highlight near-full cách mép chữ ≥0.5H, bỏ làm mờ hàng khác, nhãn LogMAR co cỡ/ẩn ở hàng nhỏ để không chồng. |

Các mục **không sửa** theo quyết định duyệt: 5 (fallback PPI), 7 (bước
pyramid Snellen cổ điển), 17 (Landolt C 4 hướng), 30 (cân bằng độ khó Sloan),
11/32/33 (chưa có y văn chuẩn để sửa).
