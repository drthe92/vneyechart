Tôi sẽ bắt đầu khảo sát khung giao diện chung của dự án (`index.html`, `css/style.css`, `js/main.js`, `js/controller.js`, `js/exam_session_manager.js`) trước khi đi sâu vào từng nhóm module.
Tiếp tục đọc phần còn lại của `css/style.css`, `css/exam_session.css`, và phần điều phối UI trong `js/main.js`.
Tiếp tục đọc phần cuối của `css/style.css`, `css/exam_session.css` và `js/main.js`, đồng thời bắt đầu khảo sát nhóm đo thị lực (`etdrs_chart.js`, `snellen_chart.js`).
Đã xong khung chung, ETDRS và Snellen. Tiếp tục đọc `va_chart_unified.js`, `dynamic_vergence.js`, `worth4dot.js`, `schober_test.js`, và `auto_stereo_random_dot.js`.
Tiếp tục khảo sát nhóm sắc giác (`retina_ishihara.js`, `color_vision_d15.js`, `css/color_vision_d15.css`, `retina_hrr.js`) và nhóm trò chơi huấn luyện (`anti_suppression_catch.js`).
Tiếp tục đọc `docs/css/docs.css`, `color_pretest_helper.js`, và phần màn hình kết quả/EMR ở nửa sau của `color_vision_d15.js`, `retina_hrr.js`, `va_chart_unified.js`.
Tôi sẽ đọc thêm 5 file quan trọng để đủ bức tranh toàn diện (Auto Distance VA, Maddox Grid, Therapeutic Lobby, BinocularGameEngine, và `tests/run-ui-smoke.js`) giúp bảng đối chiếu và plan triển khai chính xác tới từng file và selector test.
Đọc nốt một lượt cuối: Lobby huấn luyện (`therapeutic_menu_controller.js`), hiệu chuẩn thẻ (`css/credit_card_calibration.css`), và nhóm thần kinh (`neuro_okn.js`, `red_desat.js`, `retina_amsler.js`) để không sót chi tiết giao diện nào trước khi tổng hợp báo cáo và kế hoạch.
Dưới đây là báo cáo khảo sát hiện trạng giao diện toàn dự án `vision-therapy-webapp`, bảng đối chiếu các điểm thiếu nhất quán xếp hạng theo mức độ rủi ro lâm sàng, đề xuất ngôn ngữ thiết kế chung (UX trước UI), và kế hoạch triển khai phân đợt để bác sĩ xem xét trước khi quyết định.

---

# PHẦN 1: KHẢO SÁT TOÀN BỘ GIAO DIỆN HIỆN TẠI

## 1.1. Khung chung (App Shell, Input, EMR, Modal)

| Thành phần & File | Bố cục & Kiến trúc | Hệ nút & Màu sắc | Phản hồi & Điều khiển |
|---|---|---|---|
| **Shell & Menu**<br>[index.html](file:///home/thebom/vision-therapy-webapp/index.html)<br>[css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css) | `#sidebar` phủ toàn màn hình (`100vw`, nền `#0d1b2a`, lưới 4 cột ở desktop, 2 cột `≤1400px`, 1 cột `≤768px`). Khi chọn bài, sidebar ẩn đi để lộ `#main-area` → `#display-board` (nền trắng `#ffffff`, `padding: 24px`, `isolation: isolate`). Có 2 phần tử nổi toàn cục: `#menu-toggle-btn` (góc dưới-trái, `90×90px`, `72×72px` mobile, `opacity: 0.35`, `z-index: 60`) và `#distance-indicator` (góc trên-phải `top:16px; right:16px`, `z-index: 5000`). | Header trộn **3 phong cách nút khác nhau**: (1) 5 nút icon SVG/FontAwesome `64×64px` nền trong suốt mờ (Cài đặt, Hiệu chuẩn thẻ, Fullscreen, Remote QR, Đổi Workspace); (2) cụm `.exam-session-container` nền xám trắng chèn ngang header tối (nút `Bắt đầu khám` xanh gradient `#2563eb`, `Kết thúc khám` đỏ `#dc2626`); (3) các nút History (`#0d9488`), Clinic Settings (xám), Dashboard, Docs do JS chèn thêm. | `UniversalInput` + 2D Spatial Navigation trong [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1103-L1162) cho phép điều hướng menu/modal bằng 4 phím mũi tên + Enter + Esc. Đã có khóa History/Edge-swipe chống thoát Kiosk. |
| **Bộ điều khiển chung**<br>[js/controller.js](file:///home/thebom/vision-therapy-webapp/js/controller.js) | Phát CustomEvent toàn cục: `app:next`, `app:prev`, `app:back`, `app:shuffle`, cộng thêm `app:up/down/left/right/ok/menu`. Có cơ chế `suspend()`/`resume()` và danh sách loại trừ `.closest(...)` dài 20 selector ở dòng 437 để tránh bấm nút bị hiểu nhầm là NEXT. | Không tạo UI trực tiếp. | Chuột trái = NEXT, chuột phải = PREV, chuột giữa = SHUFFLE, con lăn = NEXT/PREV, vuốt ngang = NEXT/PREV, Space = SHUFFLE, mũi tên = NEXT/PREV, Esc/Backspace = BACK. **Rủi ro**: nhiều module đặt `customControls: true` rồi tự bắt keydown riêng nên cùng 1 phím (`Space`, `Enter`, `Esc`, mũi tên) có nghĩa hoàn toàn khác nhau giữa các bài. |
| **EMR, Modals & Global Result**<br>[js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js)<br>[css/exam_session.css](file:///home/thebom/vision-therapy-webapp/css/exam_session.css)<br>[index.html](file:///home/thebom/vision-therapy-webapp/index.html#L358-L411) | Song song tồn tại **4 kiểu modal khác nhau**:<br>1. `.exam-modal` (Bắt đầu khám, Kết thúc khám, Báo cáo, Nhập tay, Lịch sử): **nền sáng trắng**, header có vạch xanh dọc 4px, nút đóng `44×44px`.<br>2. `.settings-modal-box` / `.calib-modal-box` / `.cc-modal-box`: **nền sáng trắng**, viền/nút kiểu cũ (`#4a90d9`, nút lưu của CC lại là xanh lá `#27ae60`).<br>3. `showGlobalDialog` / `showGlobalConfirm` ([js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L441-L556)): **nền tối `#1e293b`**, inline CSS 100%, `z-index: 2147483001`.<br>4. `#global-result-modal` & `#progress-dashboard-modal`: **nền tối `#1e1e2d` / `#1a1a2e`**, viền `#4da6ff`, inline CSS. | Hệ token trong [css/exam_session.css](file:///home/thebom/vision-therapy-webapp/css/exam_session.css#L8-L53) khá sạch (`--exam-primary: #2563eb`, `--exam-danger: #dc2626`, `--exam-success: #059669`, `--exam-teal: #0d9488`, `--exam-warning: #d97706`, `--gray-50..900`), nhưng `style.css` lại dùng bộ màu riêng (`--sidebar-accent: #4a90d9`, `#0056b3`, `#28a745`, `#007bff`). | Đã thống nhất 1 hệ toast `showGlobalToast` (góc dưới-phải, `z-index: 2147483000`). Tuy nhiên các nút trong modal kết thúc khám lại dùng 4 màu sặc sỡ khác nhau cùng hàng (Xanh lá In / Teal PDF / Indigo Xem / Xám Hủy). |

> **Ghi chú kỹ thuật quan trọng về [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css):** File hiện dài 3.557 dòng, có dấu ngoặc nhọn đóng `}` thừa ở các dòng 2003–2004, 2306–2308, 2573–2575, 2812–2831 và định nghĩa trùng lặp nhiều block (`.workspace-view`, `.menu-item.menu-focus`, `.va-chart-stage`, `.near-vision-info`). Nếu không dọn nền móng trước thì mọi quy ước CSS mới rất dễ bị ghi đè ngoài ý muốn.

---

## 1.2. Khảo sát từng nhóm module tiêu biểu

### Nhóm A: Đo thị lực (ETDRS, Snellen, Bảng hợp nhất Xa/Gần, Auto Distance VA)

1. **ETDRS** — [modules/etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js)
   - **Bố cục:** Khuôn dọc 3 tầng sạch: HUD trên cùng (`#etdrs-hud`: LogMAR to `2.6rem` + Thập phân xanh lá `#15803d` + Dòng X/14) → Vùng optotype giữa (`flex: 1`) → Bảng chấm điểm dưới đáy (`#etdrs-score-panel`, gồm dropdown Mắt/Kính, link Docs, 6 nút `0/5..5/5`, nút `◀ ▶ Đổi chữ`, nút `Lưu kết quả`, dòng công thức, cảnh báo chưa mở phiên khám). Chừa `padding-bottom: 80px` ở `≤768px` để tránh `#menu-toggle-btn`.
   - **Hệ nút & Màu:** Inline style 100% + `<style>` tiêm trực tiếp trong `board.innerHTML` mỗi lần render. Nút chấm active xanh dương `#1d4ed8`, nút Lưu xanh lá `#15803d` (đã lưu chuyển teal `#0f766e`), nút cảnh báo mở phiên màu hổ phách `#b45309`.
   - **Phản hồi & Điều khiển:** Click thẳng chữ đọc sai (mờ `opacity: 0.18`), phím `0–5` chấm điểm, `S` lưu, `UniversalInput` chuyển dòng/Space đảo chữ, hỗ trợ đầy đủ Phone Remote. Chưa có nút hoàn tác riêng nhưng bấm lại chữ/số là ghi đè ngay.

2. **Snellen (2 phần)** — [modules/snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js) & **Bảng thị lực hợp nhất Xa/Gần** — [modules/va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js)
   - **Bố cục:** Đã theo chuẩn **Unified VA v2** trong [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3088-L3276): HUD 1 dòng trên cùng (`.va-chart-hud`) → Banner cảnh báo tràn kích thước (`.va-chart-warning`) → Stage cuộn được (`.va-chart-stage`) → Toolbar dưới đáy (`.va-chart-toolbar`, trên mobile biến thành lưới 5 cột `min-height: 44px`).
   - **Khác biệt ngay trong cùng nhóm thị lực:**
     - ETDRS có HUD `2.6rem`, có bảng chấm điểm + chọn mắt OD/OS/OU + tình trạng kính + nút Lưu EMR trực tiếp; trong khi Snellen và Bảng hợp nhất có HUD nhỏ hơn (`1.55rem` / `0.92rem`), **không có** bộ chọn mắt/kính hay nút lưu EMR trên Host (dù Remote lại có lệnh `SET_EYE`/`SET_LENS`).
     - ETDRS viết inline CSS hoàn toàn (`#etdrs-hud`), trong khi Snellen & Unified VA dùng class chuẩn (`.va-chart-hud`, `.va-chart-toolbar`).
     - Trên mobile (`≤768px`), `.va-chart-hud` đẩy `margin-top: 38px` để tránh `#distance-indicator`, còn `#etdrs-hud` thì không đẩy `margin-top`.

3. **Auto Distance VA** — [modules/auto_distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_distance_va.js) (đại diện nhóm Auto VA: Auto Distance, Auto Near, Auto BCVA, Auto Contrast E)
   - **Bố cục:** 4 màn hình nối tiếp trong `#display-board`: Intro (tiêu đề + nút `▶ Bắt đầu` màu `#0056b3`) → Prep che mắt (hình minh họa SVG + giọng nói TTS + nút `▶ Bắt đầu đo`) → Màn đo (1 chữ E + crowding bars ở giữa + **HUD nổi góc dưới-phải** `right:16px; bottom:16px`) → Màn kết quả (chỉ hiện 3 dòng chữ `✅ Hoàn thành bài test`, không nút `Đo lại`, không nút `Quay về`, tự động bắn `visionTestCompleted`).
   - **Điều khiển:** `customControls: true`, chỉ nhận phím mũi tên + `Enter`. **Không có nút bấm cảm ứng** ở màn đo (trừ Auto Contrast E có pad `#ac-e-pad`), nên KTV dùng tablet/màn cảm ứng sẽ bị khựng.

---

### Nhóm B: Thị giác hai mắt (Hợp thị động, Worth 4 Dot, Schober, Maddox, Auto Stereo)

4. **Hợp thị động (Dynamic Vergence)** — [modules/dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js) + [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L3295-L3557)
   - **Bố cục:** **Khuôn 2 cột**: vùng mục tiêu anaglyph bên trái (`right: 320px`) + sidebar điều khiển bên phải cố định `320px` (`.dv-sidebar`, có nút `Ẩn sidebar (H)` và nút nổi `Hiện HUD (H)` góc trên-phải — **trùng vị trí với `#distance-indicator`** ở `top:16px; right:16px`!).
   - **Hệ nút & Màu:** Mới được refactored sạch theo token `--exam-*` / `--gray-*` trong `style.css`: nút Ghi nhận chính xanh dương (`--exam-primary`), nút Lưu xanh lá (`--exam-success`, chỉ hiện sau khi đủ 3 bước), nút Không có Nhòe vàng nhạt (`--exam-warning`), nút Làm lại ghost.
   - **Phản hồi & Điều khiển:** `customControls: true` (mũi tên Trái/Phải chỉnh Prism, Space đổi BI/BO và **xóa luôn kết quả dở mà không hỏi xác nhận**, Enter ghi nhận, X bỏ qua Blur, H ẩn HUD, lăn chuột chỉnh Prism). **Chưa có responsive cho `≤768px`**: sidebar `320px` trên màn `390px` sẽ bóp vùng đo còn đúng `70px`!

5. **Worth 4 Dot** — [modules/worth4dot.js](file:///home/thebom/vision-therapy-webapp/modules/worth4dot.js)
   - **Bố cục:** SVG 4 hình chiếm 100% `#display-board` + sidebar phải nổi `210px` (`.worth4dot-info`, chiều cao `calc(100% - 90px)`), inline style đè lên class `.worth4dot-info` cũ trong `style.css` (vốn viết cho kiểu căn giữa ở đáy!).
   - **Hệ nút & Màu:** 4 nút ghi nhận kết quả (`.w4d-res-btn`) nhỏ xíu (`padding: 5px`, `font-size: 12px`, **không đạt touch 44px**), **bấm 1 cái là gửi thẳng lên EMR luôn**, không cần nút Lưu, không kiểm tra phiên khám đã mở hay chưa (nếu chưa mở phiên khám, nút vẫn nháy xanh `#d4edda` 300ms gây hiểu nhầm đã lưu!). Nút Nhấp nháy màu xám/xanh lá `#6c757d`/`#28a745` nằm dưới cùng.
   - **Điều khiển:** Dùng `UniversalInput` (mũi tên/chuột đổi khoảng cách mô phỏng, Space đảo kênh) + listener riêng phím `F` bật nhấp nháy. Không ẩn được sidebar phải; trên mobile `390px`, sidebar `210px` che hơn nửa vùng vẽ.

6. **Schober Test** — [modules/schober_test.js](file:///home/thebom/vision-therapy-webapp/modules/schober_test.js)
   - **Bố cục:** Khuôn 2 cột giống Dynamic Vergence nhưng sidebar rộng `340px`, 100% inline CSS, dùng bảng màu Bootstrap/FlatUI cũ (`#2c3e50`, `#e74c3c`, `#2980b9`, `#27ae60`, `#0056b3`).
   - **Hệ nút & Màu — ĐIỂM GÂY NHẦM LẪN NGHIÊM TRỌNG:**
     - Nút **`👁️ Bắt Đầu Test (Ẩn Giao Diện)` lại tô MÀU ĐỎ (`#e74c3c`)** — màu của hành động nguy hiểm/dừng!
     - Khi bấm Bắt đầu, code cố ẩn `#menu-btn, .menu, .nav, header` (selector cũ không khớp `#menu-toggle-btn` hay `#distance-indicator` hiện tại!).
     - Nút `Lưu & Gửi Kết Quả` màu `#0056b3` luôn bấm được kể cả khi chưa đo (`0.00Δ`), không chặn khi chưa có phiên khám, và khóa nút sau khi bấm dù EMR có thể chưa lưu được.
   - **Điều khiển:** `customControls: true`. Lúc chưa bật test: `Enter` = Bắt đầu test; lúc đang test: 4 mũi tên dịch chữ thập 1px, `Space` = Đảo mắt định thị, `Enter` = **Kết thúc & Lưu ngay**, `Esc` = Hiện lại HUD. Không có nút cảm ứng mũi tên cho tablet.

7. **Maddox Grid** — [modules/maddox_grid_module.js](file:///home/thebom/vision-therapy-webapp/modules/maddox_grid_module.js)
   - **Bố cục:** Tạo wrapper đen tràn màn hình (`position: absolute; z-index: 40`), nút `✕ ĐÓNG (ESC)` góc trên-phải đỏ sẫm khó thấy (`#7f1d1d` trên nền đen, đè gần vị trí `#distance-indicator`), HUD thả nổi góc dưới-phải siêu tối `250px` (chữ xám `#4b5563` trên nền `rgba(5,5,5,0.85)` — **độ tương phản rất kém**, rất khó đọc trong phòng khám).
   - **Hệ nút & Màu:** Màu xanh đậm `#1e3a8a` / xanh lá đậm `#064e3b`, font `10px–12px`, chạm khó, bấm `LƯU KẾT QUẢ` nằm chung trong hộp tối.

8. **Auto Stereo Random Dot** — [modules/auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js)
   - **Bố cục:** Intro (`#0056b3` nút `▶ Bắt đầu`) → Màn đo Canvas RDS toàn màn hình + **HUD nổi góc trên-trái** (`top:16px; left:16px`, đè vào vị trí `.pwa-offline-badge`!) + **banner hướng dẫn nổi giữa-đáy** (`bottom:16px`) → Màn hoàn thành 2 dòng chữ (`✅ Hoàn thành bài test`, không nút hành động).
   - **Điều khiển:** Chỉ chuột/chạm trực tiếp lên canvas, timeout 15 giây tự tính sai. Khi kết thúc trong luồng Combo, `main.js` tự bật `#global-result-modal`; còn khi chạy lẻ thì chỉ dừng ở 2 dòng chữ trắng.

---

### Nhóm C: Sắc giác (Ishihara, Farnsworth D-15, HRR)

9. **Ishihara Test** — [modules/retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) + [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L1291-L1732)
   - **Bố cục:** Khuôn dọc 4 dải: Toolbar trên cùng (tiêu đề + chọn Gói 14/24 + nhóm nút mắt `OD/OS/OU` màu teal `#0f766e` + Lưới/Từng bảng + Ẩn/Hiện gợi ý + Tài liệu + Mở D-15) → Stage nền trắng (đĩa tròn + nút `← Trước` / `X/Y` / `Sau →`) → Dòng lưu ý 75cm → Panel chấm điểm dưới đáy (`.ishihara-score-panel`, progress bar teal, timer, các nút đáp án `[1]..[4]` ≥ 44px, checkbox tự chuyển 250ms, nút `💾 Lưu kết quả` xanh lá `#15803d`, cảnh báo chưa mở phiên + bất đối xứng).
   - **Đánh giá:** Đây là một trong những module chăm chút nhất (có phím `1–4`, `H`, `S`, touch ≥ 44px, responsive mobile tốt), nhưng bảng màu lại chọn **Teal `#0f766e`** làm màu nhấn thay vì `#2563eb` của app, và vẫn phải nhường `padding-bottom: 68px` thủ công trên mobile cho `#menu-toggle-btn`.

10. **Farnsworth–Munsell D-15** — [modules/color_vision_d15.js](file:///home/thebom/vision-therapy-webapp/modules/color_vision_d15.js) + [css/color_vision_d15.css](file:///home/thebom/vision-therapy-webapp/css/color_vision_d15.css)
    - **Bố cục:** Nền xám trung tính chuẩn sắc giác (`#777777` — **bắt buộc giữ**), chia 3 màn hình trang riêng cuộn dọc:
      1. **Pretest tự viết riêng** (4 card lưới 2 cột: Hiệu chuẩn, 8 bậc xám, 4 checkbox môi trường, Mắt & kính — nút `Bắt đầu làm bài` xanh `#2563eb`).
      2. **Màn xếp màu**: Header tối mờ → hướng dẫn → hàng 16 ô đích (Neo P + 1..15) → khay 15 mảnh → hàng 4 nút hành động (`Hoàn tác`, `Kiểm tra lại`, `Xáo trộn`, `Hoàn tất` xanh `#2563eb`).
      3. **Trang kết quả riêng** (không dùng modal): Biểu đồ vòng SVG + toggle 3 trục + bảng 11 chỉ số + hàng 5–6 nút (`Xuất SVG`, `Xuất PNG`, `In/PDF`, `Tiếp tục đo OS` xanh dương, `So sánh OD vs OS`, **`Lưu vào hồ sơ` lại là nút phụ màu trắng xám**!) + miễn trừ y khoa + khu so sánh OD/OS.
    - **Điều khiển:** `customControls: true`, hỗ trợ kéo-thả Pointer Events + click-to-place + `Esc` có hộp xác nhận chống mất dữ liệu.

11. **Sắc giác HRR** — [modules/retina_hrr.js](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js) + [modules/color_pretest_helper.js](file:///home/thebom/vision-therapy-webapp/modules/color_pretest_helper.js)
    - **Bố cục:** Nền xám `#808080` (**bắt buộc giữ**), CSS tiêm động bằng `<style id="hrr-color-vision-style">`, 3 pha:
      1. **Pretest dùng `ColorPretestWizard`** (rất giống D-15 nhưng **là 2 bản code riêng**, khác nền `#808080` vs `#777777`, khác options kính có thêm `blue-cut`, có thêm chọn chế độ Trực tiếp / Bác sĩ chấm).
      2. **Màn đo 2 cột**: Trái = canvas vuông 10° + ghi chú kích thước; Phải = panel đáp án `260–330px` (Clinician mode: 3 nút lớn `Đúng đủ →`, `Chọn chi tiết`, `Không đọc được`; Direct mode: bước 1 chọn hình ○/✕/△ → bước 2 chọn góc phần tư → `Xác nhận →`).
      3. **Trang tổng kết riêng** (2 card OD/OS song song, hàng nút: `Đo mắt còn lại` xanh dương + `Lưu vào hồ sơ` **cũng xanh dương** → **2 nút Primary cạnh nhau!**).
    - **Điều khiển:** `customControls: true`, phím `1/2/3`, `0/Space`, mũi tên di chuyển góc phần tư, `Enter` xác nhận, `Esc` hỏi xác nhận trước khi thoát.

---

### Nhóm D: Thần kinh (OKN, Red Desaturation, Amsler, Duochrome)

12. **Red Desaturation** — [modules/red_desat.js](file:///home/thebom/vision-therapy-webapp/modules/red_desat.js)
    - **Bố cục:** Nền xám `#808080` (**bắt buộc giữ**), tiêm `<style>` trong `board.innerHTML` (lại có 1 bản CSS cũ chết trong [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L2314-L2575) mang tên `.red-desat-*` không còn khớp `.rds-*`!). Gồm badge hướng dẫn tròn phía trên → 2 ngăn OS/OD có vách ngăn dọc ở giữa + thanh trượt + nút `▼/▲` → thanh chỉnh khoảng cách 2 ô → hộp kết quả + nút `Đặt lại` & `Lưu kết quả vào bệnh án`.
    - **Điều khiển:** Mũi tên Trái/Phải chọn ngăn, Lên/Xuống tăng/giảm 5%, `R` đặt lại, `Enter` lưu. **Lưu ý:** module đặt `steps: [0]` nhưng không đặt `customControls: true`, phải tự quản lý xung đột phím.

13. **Amsler Grid** — [modules/retina_amsler.js](file:///home/thebom/vision-therapy-webapp/modules/retina_amsler.js) + [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L1216-L1289)
    - **Bố cục:** Dùng `flex-direction: column-reverse` để đẩy toolbar xuống đáy, canvas 20×20 ở giữa. Toolbar pha trộn class `.amsler-toggle-btn` với inline style cho nút `💾 Lưu vùng` (`#15803d`). Không có bộ chọn mắt OD/OS trên thanh công cụ (trong khi Amsler luôn khám từng mắt!).

14. **OKN Test** — [modules/neuro_okn.js](file:///home/thebom/vision-therapy-webapp/modules/neuro_okn.js) + [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L2010-L2292)
    - **Bố cục:** Cảnh báo an toàn động kinh bằng overlay tự dựng riêng (`.okn-warning-overlay`, nền trắng, `z-index: 20000`, nút xác nhận xanh lá `#28a745` + checkbox bắt buộc) → màn cấu hình 5 chế độ lâm sàng → canvas WebGL/2D tràn màn hình.

---

### Nhóm E: Trò chơi huấn luyện (M1 & Lobby M1–M13) và Tài liệu (Docs)

15. **Lobby Huấn luyện & M1: Hứng hạt** — [modules/therapeutic_menu_controller.js](file:///home/thebom/vision-therapy-webapp/modules/therapeutic_menu_controller.js), [modules/binocular_game_engine.js](file:///home/thebom/vision-therapy-webapp/modules/binocular_game_engine.js), [modules/anti_suppression_catch.js](file:///home/thebom/vision-therapy-webapp/modules/anti_suppression_catch.js)
    - **Bố cục Lobby:** Nền tối `#0d1b2a`, lưới hàng theo Giai đoạn (tiêu đề xanh lá neon `#00e676`, thẻ giai đoạn xanh `#4da6ff`, thẻ game `#2a2a3e`). Khi chọn game mở màn hình cấu hình tối phủ fullscreen (`z-index: 2147483000`), nút `BẮT ĐẦU TẬP` xanh `#3b82f6`, cảnh báo anaglyph.
    - **Bố cục trong game M1:** Canvas trắng + viền đen khóa dung hợp; HUD vẽ trực tiếp lên canvas góc trên-trái (`Điểm số`, `Mắt tập`, `Tương phản mắt lành`); góc trên-phải có nút `✖` (`48×48px` tròn tối mờ từ `BinocularGameEngine`) và cụm `⏸ Tạm dừng` + `🔊` do M1 tự tạo (`#m1-game-controls`, trên `<720px` nhảy xuống `top: 122px`). Kết thúc game đi qua **`#global-result-modal`** nền tối (`#1e1e2d`) nút `Xác nhận & Lưu hồ sơ` xanh `#4da6ff`.

16. **Trang Tài liệu (Docs)** — [docs/css/docs.css](file:///home/thebom/vision-therapy-webapp/docs/css/docs.css)
    - **Bố cục:** Rất sạch, thống nhất và dễ đọc: 2 cột (sidebar trái cố định `250px` nền `#f7f8fa` + nội dung chính `max-width: 800px` nền trắng), dùng đúng xanh y khoa `--doc-accent: #2563eb` và bảng xám Tailwind (`#1f2937`, `#4b5563`, `#6b7280`, `#e5e7eb`) — gần như trùng khớp với palette `--exam-*` trong `css/exam_session.css`!

---

# PHẦN 2: BẢNG ĐỐI CHIẾU CÁC ĐIỂM KHÔNG NHẤT QUÁN (XẾP HẠNG P0 / P1 / P2)

## Mức P0 — Rủi ro lâm sàng cao: dễ bấm nhầm, mất dữ liệu, hoặc tường thuật sai trạng thái lưu

| # | Điểm không nhất quán | Cụ thể trong code hiện tại | Tác động thực tế trong phòng khám |
|---|---|---|---|
| **P0-1** | **Lưu kết quả khi chưa mở phiên khám không đồng nhất (thậm chí báo "đã lưu giả")** | • ETDRS, Ishihara, D-15, HRR, Dynamic Vergence: chặn và hiện banner vàng + nút `Bắt đầu khám`, giữ nguyên số đo.<br>• **Worth 4 Dot** ([worth4dot.js](file:///home/thebom/vision-therapy-webapp/modules/worth4dot.js#L238-L259)) & **Schober** ([schober_test.js](file:///home/thebom/vision-therapy-webapp/modules/schober_test.js#L373-L411)): **không kiểm tra `window.__currentExam`**, bấm vẫn nháy xanh / đổi chữ thành `Đã Lưu & Gửi Kết Quả` rồi khóa nút dù EMR không ghi được!<br>• **Auto VA / Auto Stereo**: tự động bắn `visionTestCompleted` ở màn cuối, không có nút lưu lại nếu KTV quên mở phiên khám trước đó. | Bác sĩ tưởng đã lưu vào hồ sơ bệnh nhân; đến lúc in báo cáo cuối buổi mới phát hiện mất trắng kết quả Worth 4 Dot / Schober / Auto VA. |
| **P0-2** | **Màu nút hành động chính bị đảo ngược ngữ nghĩa (nút Bắt đầu màu ĐỎ)** | • **Schober**: nút `👁️ Bắt Đầu Test` màu **đỏ `#e74c3c`** (màu của nguy hiểm/kết thúc).<br>• **Dynamic Vergence**: nút Ghi nhận xanh dương, nút Lưu xanh lá.<br>• **ETDRS / Ishihara / Amsler**: nút Lưu xanh lá `#15803d`.<br>• **HRR**: có **2 nút xanh dương Primary cạnh nhau** (`Đo mắt còn lại` + `Lưu vào hồ sơ`).<br>• **D-15**: nút `Tiếp tục đo OS` xanh dương, còn `Lưu vào hồ sơ` lại là nút xám trắng mờ nhạt!<br>• **Maddox**: nút `LƯU KẾT QUẢ` xanh lá tối trên nền đen. | Trong phòng khám tối và nhịp làm việc nhanh, KTV dễ bấm nhầm nút hoặc bỏ quên thao tác Lưu ở D-15, hoặc ngập ngừng trước nút đỏ ở Schober. |
| **P0-3** | **Thao tác phá hủy dữ liệu dở dang không có xác nhận đồng bộ** | • D-15, HRR: bấm `Esc` khi làm dở đều bật `showGlobalConfirm` hỏi xác nhận.<br>• **Dynamic Vergence**: bấm `Space` đổi BI/BO **xóa trắng ngay kết quả Blur/Break/Recovery đang đo dở** không hỏi lại; nút `Làm lại từ đầu` cũng xóa ngay không hỏi.<br>• **ETDRS**: đổi mắt OD→OS xóa lịch sử chưa lưu không cảnh báo.<br>• **Amsler**: nút `↺ Xoá` xóa sạch vùng đã vẽ không hỏi lại, không có Hoàn tác. | Lỡ chạm `Space` hoặc bấm nhầm `Xoá` làm mất toàn bộ lượt đo vừa hỏi bệnh nhân mất 2–3 phút. |
| **P0-4** | **Vùng đo bị HUD / nút hệ thống đè che ở desktop & mobile `390×844`** | • `#distance-indicator` (`top:16px; right:16px; z-index:5000`) **đè lên** nút `Hiện HUD (H)` của Dynamic Vergence (`top:12px; right:12px`), nút `✕ ĐÓNG (ESC)` của Maddox (`top:15px; right:20px`), và góc trên-phải của D-15/HRR.<br>• `.pwa-offline-badge` (`top:12px; left:12px`) **đè lên** HUD của Auto Stereo (`top:16px; left:16px`).<br>• Sidebar phải cố định `320px` (Dynamic Vergence), `340px` (Schober), `210px` (Worth 4 Dot) **không collapse ở mobile `390×844`**, bóp nghẹt vùng quang học còn 50–70px.<br>• `#menu-toggle-btn` góc dưới-trái (`90×90px` / `72×72px`) đè lên thanh điều khiển dưới đáy của nhiều module chưa chừa lề. | Bệnh nhân không nhìn thấy vật tiêu hoặc KTV bấm nhầm mở menu/đổi khoảng cách khi định bấm nút trong bài test. |
| **P0-5** | **Schober ẩn nhầm selector menu cũ & nút bấm Worth 4 Dot / Maddox quá nhỏ cho cảm ứng** | • Schober ẩn `#menu-btn, .menu, .nav, header` thay vì `#menu-toggle-btn` + `#distance-indicator` → vật thể gây nhiễu ngoại vi vẫn còn nguyên trên màn hình khi đo lác ẩn.<br>• Nút ghi kết quả Worth 4 Dot cao ~24px (`padding:5px; font-size:12px`), nút Maddox cao ~24px (`font-size:10px`), chữ xám `#4b5563` trên nền đen. | Sai chuẩn tách định thị ngoại vi ở Schober và dễ bấm nhầm dòng kết quả liền kề ở Worth 4 Dot trên tablet. |

## Mức P1 — Phải học lại cách dùng khi chuyển giữa các module

| # | Điểm không nhất quán | Cụ thể trong code hiện tại | Tác động UX |
|---|---|---|---|
| **P1-1** | **Vị trí HUD & Toolbar nhảy loạn giữa 5 kiểu khác nhau** | 1. HUD trên + Toolbar dưới: ETDRS, Snellen, Unified VA, Ishihara.<br>2. Sidebar cố định bên phải: Dynamic Vergence (`320px`), Schober (`340px`), Worth 4 Dot (`210px`), HRR (`260–330px`).<br>3. HUD nổi góc trên-trái + hướng dẫn đáy: Auto Stereo.<br>4. HUD nổi góc dưới-phải: Auto Distance VA, Maddox (`250px`), Near Vision CSS cũ.<br>5. HUD vẽ trên canvas trên-trái + nút trên-phải: M1–M13. | Mắt KTV mỗi lần đổi bài phải quét lại khắp 4 góc màn hình để tìm chỉ số đang đo và nút thao tác. |
| **P1-2** | **Màn hình kết quả dùng 4 mô hình hoàn toàn khác nhau** | 1. **Inline không rời trang**: ETDRS, Ishihara, Dynamic Vergence, Schober, Red Desat, Worth 4 Dot.<br>2. **Trang tổng kết toàn màn hình riêng**: D-15, HRR (có biểu đồ, bảng chỉ số, đo mắt kia, lưu EMR).<br>3. **Màn hình cụt 2 dòng chữ** (không nút đo lại / không nút về menu): Auto Distance VA, Auto Stereo.<br>4. **Global Result Modal nền tối (`#global-result-modal`)**: Game M1–M13 và Combo Test. | Sau khi xong bài, bác sĩ không đoán trước được kết quả đã tự lưu chưa, có cần bấm Lưu không, và bấm đâu để đo tiếp mắt kia hoặc làm lại. |
| **P1-3** | **Phím tắt `Space`, `Enter`, `Esc`, mũi tên đổi nghĩa liên tục** | • `Space`: Đảo chữ (ETDRS/VA/Snellen) · Đảo kênh (Worth 4 Dot) · Đổi BI/BO + **xóa dữ liệu** (Dynamic Vergence) · Đảo mắt định thị (Schober) · Chọn "Không thấy hình" (HRR) · Đổi nền (Amsler).<br>• `Enter`: Next (UniversalInput) · Ghi mốc (Dynamic Vergence) · Bắt đầu / Chốt lưu (Schober) · Lưu (Red Desat) · Xác nhận bảng (HRR).<br>• Lưu nhanh: phím `S` (ETDRS, Ishihara), `Enter` (Schober, Red Desat), không có phím (D-15, HRR, Dynamic Vergence, Worth 4 Dot). | Bác sĩ dùng remote GS10 hoặc bàn phím rất hay bấm theo thói quen bài trước (ví dụ bấm `Space` ở Dynamic Vergence tưởng đổi/đảo thì bị mất hết số đo). |
| **P1-4** | **Trình tự chọn Mắt (OD/OS/OU) & Kính khác nhau từng bài** | • ETDRS: `<select>` Mắt + `<select>` Kính (UCVA/BCVA/Kính lỗ) ở dưới đáy.<br>• Ishihara: Segmented button `OD | OS | OU` ở thanh trên cùng, không chọn kính.<br>• D-15 & HRR: `<select>` trong trang Pretest 4 card trước khi vào bài (D-15 có 3 loại kính, HRR có 4 loại kính thêm blue-cut).<br>• Worth 4 Dot, Snellen, Unified VA, Amsler: không có bộ chọn mắt trên Host.<br>• Auto VA: luồng ép đo OD trước → tự nhảy sang OS. | Cùng một thao tác "ghi nhận đang đo mắt nào" nhưng mỗi bài đặt một nơi, thậm chí không có (Amsler, Snellen, VA unified). |
| **P1-5** | **Hai phiên bản Tiền kiểm Sắc giác (Pretest) tách rời nhau** | D-15 tự render Pretest riêng trong [color_vision_d15.js](file:///home/thebom/vision-therapy-webapp/modules/color_vision_d15.js#L417-L610), trong khi HRR dùng [color_pretest_helper.js](file:///home/thebom/vision-therapy-webapp/modules/color_pretest_helper.js) (có comment ghi rõ *"D-15 có thể tái dùng class này sau"*). Cùng bài sắc giác nhưng khác loại kính, khác kiểu hộp cảnh báo zoom. | KTV khám liên hoàn HRR → D-15 phải làm lại 2 lần tiền kiểm gần giống hệt nhau nhưng giao diện lệch nhau. |
| **P1-6** | **Luồng hỗ trợ cảm ứng (tablet) chắp vá** | ETDRS, Unified VA, Ishihara, D-15, HRR, M1 có nút chạm đầy đủ; trong khi Auto Distance VA, Schober thiếu nút chạm điều hướng/trả lời. | Khi dùng iPad/màn cảm ứng ở cự ly gần, một số bài không thao tác được nếu không gắn thêm bàn phím. |
| **P1-7** | **Nhãn nút & thuật ngữ thiếu thống nhất** | Lưu kết quả được gọi bằng 7 cách khác nhau: `Lưu kết quả`, `💾 Lưu kết quả`, `Lưu vào hồ sơ`, `Lưu & Hoàn thành`, `Lưu & Gửi Kết Quả`, `Lưu kết quả vào bệnh án`, `LƯU KẾT QUẢ`, `💾 Lưu vùng`. Đảo ký tự gọi là `Đổi chữ` (ETDRS) vs `🔀 Đảo` (VA/Snellen). | Tăng tải nhận thức không cần thiết, nhất là với kỹ thuật viên mới. |

## Mức P2 — Thẩm mỹ, phân mảnh CSS & nợ kỹ thuật

| # | Điểm không nhất quán | Cụ thể trong code hiện tại |
|---|---|---|
| **P2-1** | **Trộn 2 theme Sáng/Tối trong cùng một luồng modal** | `exam_session_manager` modals & Settings/Calib modal dùng **nền sáng trắng**; nhưng `showGlobalDialog`, `showGlobalConfirm`, `#global-result-modal`, `#progress-dashboard-modal` lại dùng **nền tối `#1e293b` / `#1e1e2d`**. |
| **P2-2** | **5 sắc xanh dương & 4 sắc xanh lá khác nhau** | Xanh dương: `#2563eb` (exam_session, D-15, HRR, Docs), `#4a90d9` (style.css sidebar/calib), `#0056b3` (Auto VA, Schober, Combo), `#1d4ed8` (ETDRS active), `#3b82f6` (Lobby), `#4da6ff` (Result modal, Dashboard). Xanh lá: `#059669`, `#15803d`, `#28a745`, `#27ae60`, `#0f766e` (Ishihara). |
| **P2-3** | **Header trên `#sidebar-header` ghép 3 kiểu nút chắp vá** | Nút icon vuông `64×64` trong suốt đứng cạnh hộp nền sáng trắng `.exam-session-container` có chữ nhỏ `13px`, cạnh nút vuông `34px–42px` emoji/chữ từ `exam_session_manager.js`. |
| **P2-4** | **Inline style & `<style>` tiêm trong JS tràn lan + CSS chết trong `style.css`** | ETDRS, Worth 4 Dot, Schober, Maddox, Auto VA, Auto Stereo, Red Desat, HRR, Therapeutic Lobby đều viết CSS inline hoặc tiêm `<style>` mỗi lần `render()`. Trong `style.css` còn tồn dư CSS chết (`.red-desat-*`, `.near-vision-*`, `.worth4dot-info` bản cũ) và 4 cụm dấu `}` thừa. |
| **P2-5** | **Hệ thống `z-index` "leo thang vũ trang"** | `40` (offline badge, Maddox) → `50` (sidebar) → `60` (menu toggle) → `100` (pelli warning) → `999` (game canvas) → `1100` (game exit) → `5000` (distance chip) → `9999` (exam modal) → `10000` (toast/calib) → `20000` (OKN warning) → `999999` (global result) → `2147483000` (Lobby/Toast global) → `2147483001` (dialog/start-exam) → `2147483600` (CC calib). Rất dễ phát sinh lỗi modal bị che khuất. |
| **P2-6** | **Kiểu chữ & bo góc lệch nhau** | Font lúc `Arial` (M1, Auto Stereo), lúc `sans-serif` (Schober, Worth 4 Dot), lúc `'Segoe UI', system-ui`; `border-radius` nhảy từ `4px`, `6px`, `8px`, `10px`, `12px`, `14px`, `16px`, `22px` tùy tác giả từng đợt. |

---

# PHẦN 3: ĐỀ XUẤT NGÔN NGỮ THIẾT KẾ CHUNG (DESIGN LANGUAGE — UX TRƯỚC UI)

## 3.1. Sáu nguyên tắc cốt lõi (Ưu tiên phòng khám, 40 cm – 4 m)

1. **Một màn hình = Một việc rõ ràng; Vùng quang học là bất khả xâm phạm.**
   Mọi thanh thông số (HUD), thanh công cụ, nút hệ thống không bao giờ được đè lên vật tiêu (optotype, đĩa màu, chữ thập, hình nổi) ở cả desktop 1920×1080 lẫn mobile 390×844. Khi cần tách định thị ngoại vi (Schober, Hợp thị động), có đúng 1 nút ẩn toàn bộ HUD + phần tử nổi toàn cục.
2. **Mỗi màn hình chỉ có 1 nút hành động chính duy nhất (Single Primary CTA) — đúng màu, đúng nghĩa.**
   - **Xanh dương (`#2563eb`)** = Tiến bước tiếp theo / Xác nhận / Bắt đầu.
   - **Xanh lá (`#059669`)** = Lưu vào hồ sơ EMR / Trạng thái Đạt & Đã lưu (dùng nhất quán cho hành động chốt dữ liệu).
   - **Đỏ (`#dc2626`)** = Chỉ dành cho hành động nguy hiểm / Kết thúc phiên / Cảnh báo chống chỉ định. Tuyệt đối không tô đỏ nút "Bắt đầu".
   - **Trung tính (viền xám nền trắng)** = Các thao tác phụ (Đổi chữ, Hoàn tác, Xuất file, Ẩn HUD).
3. **Không bao giờ mất dữ liệu âm thầm & Mọi thao tác xóa đều phải an toàn.**
   - Mọi thao tác xóa/reset/đổi hướng làm mất kết quả đang đo dở phải có **Hoàn tác (Undo)** hoặc **hỏi xác nhận qua `showGlobalConfirm`**.
   - Tuyệt đối không báo "Đã lưu" khi `window.__currentExam` chưa mở: mọi bài có nút Lưu đều dùng chung 1 **Banner Chưa mở phiên khám** có sẵn nút `Bắt đầu khám`, giữ nguyên số đo trên màn hình để mở phiên xong lưu ngay.
4. **Học một lần, dùng cho cả 28 module (Vị trí cố định, phím tắt nhất quán).**
   - Thông số đang đo (HUD) luôn nằm **cùng 1 vị trí** theo khuôn màn hình; thanh công cụ/chấm điểm luôn ở vùng điều khiển cố định.
   - Phím tắt lõi không đổi nghĩa giữa các bài: `Esc` = Quay lại/Đóng (hỏi xác nhận nếu đang đo dở); `S` = Lưu kết quả (ở mọi bài có nút Lưu); `Tab` = Mở/đóng menu; `H` = Ẩn/hiện HUD (ở bài có chế độ ẩn HUD). Các phím đặc thù bài test phải có dòng gợi ý ngắn gọn đặt đúng 1 chỗ.
5. **Chạm được bằng ngón tay (≥ 44×44 px), đọc được từ 40 cm đến 4 m.**
   - Mọi nút tương tác đạt tối thiểu `44×44 px` (`min-height: 44px`).
   - Chỉ số chính trên HUD (LogMAR, Prism Δ, Mức hiện tại) dùng `font-variant-numeric: tabular-nums` để số không nhảy ngang khi đổi giá trị; tương phản chữ/nền tối thiểu WCAG AA (`≥ 4.5:1`), khai tử chữ xám mờ trên nền đen như ở Maddox.
6. **Không hỏi lại cái hệ thống đã biết.**
   - Khoảng cách Xa/Gần, hiệu chuẩn thẻ tín dụng, thông tin phiên khám, mắt nhược thị của bệnh nhân đã có sẵn trong app → tự nạp mặc định và hiển thị gọn, chỉ cho phép chỉnh nhanh khi cần. Trong cùng 1 phiên khám, trạng thái tiền kiểm sắc giác (độ sáng 8 bậc xám + checklist môi trường) có thể tái dùng giữa HRR và D-15 trong vòng phiên khám thay vì bắt tick lại từ đầu.

---

## 3.2. Bộ Token chuẩn (Tái dùng class & biến sẵn có)

Thay vì tạo framework mới, hợp nhất token vào `:root` đầu [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css) (kế thừa trực tiếp bảng màu của [css/exam_session.css](file:///home/thebom/vision-therapy-webapp/css/exam_session.css) và [docs/css/docs.css](file:///home/thebom/vision-therapy-webapp/docs/css/docs.css) vốn đã chuẩn y khoa):

### Bảng màu ngữ nghĩa (Semantic Tokens)
- **Thương hiệu / Hành động chính:** `--vt-primary: var(--exam-primary, #2563eb)` · hover `#1d4ed8` · nhạt `#eff6ff` (thay thế dần `#0056b3`, `#007bff`, `#4a90d9`, `#3b82f6`).
- **Lưu EMR / Đạt:** `--vt-success: var(--exam-success, #059669)` · hover `#047857` · nhạt `#ecfdf5` (thay thế dần `#15803d`, `#28a745`, `#27ae60`).
- **Đã lưu / Trạng thái phụ nổi bật:** `--vt-teal: var(--exam-teal, #0d9488)` · hover `#0f766e` · nhạt `#f0fdfa`.
- **Cảnh báo / Chưa mở phiên / Nhòe:** `--vt-warning: var(--exam-warning, #d97706)` · chữ đậm `#92400e` · nền `#fffbeb` · viền `#f59e0b`.
- **Nguy hiểm / Dừng / Bất thường / Chống chỉ định:** `--vt-danger: var(--exam-danger, #dc2626)` · hover `#b91c1c` · nền `#fef2f2` · viền `#ef4444`.
- **Bề mặt & Chữ (Nền sáng phòng khám):**
  - `--vt-surface: #ffffff`, `--vt-surface-muted: #f8fafc`, `--vt-border: #e2e8f0`, `--vt-border-strong: #cbd5e1`
  - `--vt-text: #0f172a`, `--vt-text-soft: #475569`, `--vt-text-muted: #64748b`
- **Bề mặt tối (Sidebar Menu, Lobby Huấn luyện, Dashboard):**
  - `--vt-dark-bg: #0d1b2a` (giữ `--sidebar-bg`), `--vt-dark-surface: #1e293b`, `--vt-dark-border: #334155`, `--vt-dark-text: #f1f5f9`, `--vt-dark-muted: #94a3b8`.

### Chữ & Khoảng cách & Bo góc
- **Font:** `--font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;` (đồng nhất App + EMR + Docs).
- **Thang cỡ chữ:**
  - HUD chỉ số chính (đọc từ xa): `clamp(1.35rem, 2.5vw, 2.2rem)` (`font-weight: 800`, `tabular-nums`).
  - Tiêu đề màn hình / Modal: `1.125rem` – `1.35rem` (`font-weight: 700`).
  - Nút & nhãn điều khiển: `0.875rem` (`14px`, `font-weight: 600`) — không nhỏ hơn `12px` (`0.75rem`) ở bất kỳ nhãn phụ nào.
- **Khoảng cách & Bo góc:** `--gap-xs: 6px`, `--gap-sm: 8px`, `--gap-md: 12px`, `--gap-lg: 20px`; `--radius-sm: 6px`, `--radius-md: 10px`, `--radius-lg: 14px`.

### Thang `z-index` chuẩn (chỉ 7 tầng rõ ràng, chấm dứt `2147483xxx`)
- `--z-stage: 1` (vùng đo quang học)
- `--z-hud: 20` (HUD, toolbar, sidebar trong bài test)
- `--z-shell-chrome: 40` (`#distance-indicator`, `.pwa-offline-badge`)
- `--z-sidebar: 60` (`#sidebar` menu toàn màn hình)
- `--z-menu-toggle: 70` (`#menu-toggle-btn`)
- `--z-workspace-fs: 100` (fullscreen game / lobby huấn luyện)
- `--z-modal: 200` (mọi modal: Exam, Settings, Calib, Global Confirm/Dialog, Global Result)
- `--z-modal-top: 250` (modal mở chồng từ trong modal khác: Start Exam từ Lobby, CC Calib từ gate)
- `--z-toast: 300` (`#global-toast-container`)

---

## 3.3. Bộ Component dùng chung (Thiết kế kiến trúc)

Thay vì viết lại từ đầu, ta chuẩn hóa **7 khối UI dùng chung** (đặt trong 1 file CSS nhẹ `css/ui_kit.css` hoặc gom thành mục riêng trong `css/style.css`, kèm 1 helper thuần JS nhẹ `js/ui_helpers.js` không phụ thuộc framework):

### 1. Khung màn hình Test chuẩn (`.vt-shell`) — Chỉ đúng 2 khuôn hình
- **Khuôn A — Dọc 3 tầng (`.vt-shell--vertical`):** Dùng cho Chart & Test từng bảng/lượt (ETDRS, Snellen, Unified VA Xa/Gần, Ishihara, Amsler, Red Desat, Auto VA, Auto Stereo).
  - Tầng 1 (Top): **HUD 1 hàng** (`.vt-hud`, kế thừa trực tiếp `.va-chart-hud`) — hiển thị: Tên bài/Mắt | Chỉ số chính to rõ | Tiến độ (Dòng/Bảng X/Y) | Nút Tài liệu/Cài đặt nhanh. Luôn chừa vùng an toàn bên phải cho `#distance-indicator` (hoặc tích hợp khoảng cách ngay vào HUD và ẩn chip nổi để không bao giờ đè nhau).
  - Tầng 2 (Middle, `flex: 1; min-height: 0`): **Banner cảnh báo (nếu có)** + **Vùng đo quang học** (`.vt-stage`, kế thừa `.va-chart-stage`).
  - Tầng 3 (Bottom): **Thanh điều khiển / Bảng chấm điểm** (`.vt-panel` / `.vt-toolbar`). Trên mobile (`≤768px`) luôn tự chừa `padding-bottom: 84px` để không bao giờ va chạm `#menu-toggle-btn`.
- **Khuôn B — 2 Cột (`.vt-shell--split`):** Dùng cho Test cần nhìn vật tiêu song song với nhập/chấm chi tiết (Hợp thị động, Worth 4 Dot, Schober, HRR, Maddox).
  - Cột trái (`flex: 1`): Vùng đo quang học.
  - Cột phải (`.vt-sidepanel`, chuẩn rộng `320px` trên desktop, hỗ trợ nút `Ẩn bảng (H)` thu gọn thành 1 chip nhỏ).
  - **Responsive bắt buộc ở `≤900px` (bao gồm `390×844`):** Tự chuyển thành **xếp dọc** (vùng đo ở trên `min-height: 45vh`, bảng điều khiển ở dưới có scroll + chừa đáy `84px` cho nút menu). Không bao giờ để sidebar cố định bóp nghẹt vùng đo.

### 2. Hệ nút 4 vai trò chuẩn (`.vt-btn` — kế thừa phong cách `.exam-btn` / `.dv-btn`)
- Mọi nút: `min-height: 44px`, `padding: 8px 14px`, `border-radius: var(--radius-md)`, `font-weight: 600`, focus ring rõ ràng cho remote/bàn phím.
- `.vt-btn--primary` (`#2563eb`, chữ trắng): Bắt đầu / Tiếp tục / Ghi nhận bước / Xác nhận.
- `.vt-btn--save` (`#059669`, chữ trắng; trạng thái đã lưu: `.is-saved` chuyển `#0d9488` + dấu `✓`): **Duy nhất** cho hành động Lưu vào hồ sơ EMR — thống nhất nhãn **`Lưu kết quả`** (hoặc `Lưu vào hồ sơ`), đã lưu hiện **`Đã lưu ✓`**.
- `.vt-btn--secondary` (nền `#ffffff`, viền `#cbd5e1`, chữ `#1e293b`): Đổi chữ, Hoàn tác, Ẩn HUD, Xuất file, Làm lại.
- `.vt-btn--danger` (`#dc2626`, chữ trắng hoặc `.vt-btn--danger-ghost` viền đỏ chữ đỏ): Kết thúc phiên, Xóa toàn bộ, Dừng khẩn cấp.
- **Nhóm chọn trạng thái (Segmented Control `.vt-segmented`):** Dùng chung cho chọn mắt **`OD | OS | OU`** và chọn chế độ (kế thừa `.ishihara-eye-group` của Ishihara, đổi màu active sang `--vt-primary`, touch `≥ 44×38px`). Không dùng `<select>` nhỏ xíu cho chọn mắt nữa vì đổi OD ↔ OS là thao tác lặp đi lặp lại liên tục trong phòng khám.

### 3. Bảng đáp án & Chấm điểm chuẩn (`.vt-score-bar`)
- Cấu trúc thống nhất (học từ cái hay của ETDRS + Ishihara + HRR):
  1. Dòng ngữ cảnh: `[OD | OS | OU]` + `[Kính (nếu bài cần)]` + Tiến độ/Timer + nút `📖 Tài liệu`.
  2. Dãy nút đáp án/chấm điểm lớn (`min-height: 44px`, có gắn nhãn phím tắt nhỏ `[1]`, `[2]`…).
  3. Dòng hành động chốt: `Hoàn tác` (nếu có) + `Làm lại` + **`Lưu kết quả`** (nút `.vt-btn--save` luôn đặt góc phải cùng).

### 4. Quy ước Màn hình Kết quả (Chỉ đúng 2 mẫu, bỏ hẳn màn hình cụt 2 dòng chữ)
- **Mẫu 1 — Kết quả tại chỗ (Inline Result):** Dành cho bài đo trực tiếp 1 màn hình (ETDRS, Ishihara, Hợp thị động, Schober, Worth 4 Dot, Red Desat, Amsler). Kết quả hiện ngay trên HUD/panel, bấm `Lưu kết quả` → nút đổi thành `Đã lưu ✓` + 1 toast xác nhận duy nhất từ `examSessionManager`.
- **Mẫu 2 — Trang Tổng kết chuẩn (`.vt-result-page`):** Dành cho bài đo nhiều pha hoặc tự động (D-15, HRR, Auto Distance VA, Auto Near VA, Auto BCVA, Auto Contrast E, Auto Stereo). Luôn gồm đủ 4 phần:
  1. Tiêu đề + Badge phân loại (Xanh lá Bình thường / Đỏ Bất thường / Xám Không hợp lệ).
  2. Khối chỉ số chính (bảng hoặc biểu đồ) + Cảnh báo bất đối xứng 2 mắt (nếu có).
  3. Thanh hành động chuẩn (đúng thứ tự): `Làm lại` (secondary) · `Đo mắt kia` (primary nếu mới xong 1 mắt) · `Xuất/In` (secondary nếu có) · **`Lưu kết quả`** hoặc trạng thái **`Đã lưu vào hồ sơ ✓`** (nếu bài Auto đã tự lưu khi có phiên; nếu chưa có phiên thì hiện Banner Chưa mở phiên + nút `Lưu kết quả` để lưu lại không mất công đo!).
  4. Banner Miễn trừ y khoa (nếu bài sàng lọc).
- **Mẫu 3 — `#global-result-modal`:** Giữ riêng cho **Game Huấn luyện M1–M13** và **Combo Test** (khi cần popup nổi trên fullscreen game để tự quay về Lobby hoặc sang bài tiếp theo trong Combo). Chuẩn hóa style đồng bộ với hệ modal chung.

### 5. Banner cảnh báo chuẩn (`.vt-banner`) — 4 tông duy nhất
- `.vt-banner--warning` (nền `#fffbeb`, viền `#f59e0b`, chữ `#92400e`): Chưa mở phiên khám (có sẵn nút `Bắt đầu khám`), Chưa hiệu chuẩn, Tràn kích thước hiển thị, Tạm tắt bộ lọc màu.
- `.vt-banner--danger` (nền `#fef2f2`, viền `#ef4444`, chữ `#991b1b`): Lỗi tải tài nguyên optotype/ảnh, Bất đối xứng 2 mắt, Chống chỉ định lâm sàng (động kinh ánh sáng).
- `.vt-banner--info` (nền `#eff6ff`, viền `#93c5fd`, chữ `#1e3a8a`): Nhắc đeo kính Anaglyph / che mắt / hướng dẫn cự ly.
- `.vt-banner--success` (nền `#ecfdf5`, viền `#10b981`, chữ `#065f46`): Hai mắt tương đồng / Đã lưu thành công.
- Hợp nhất component **Banner Chưa mở phiên khám** (`.vt-no-session-banner`) vào `js/ui_helpers.js` để mọi module gọi 1 dòng thay vì copy-paste HTML ở ETDRS, Ishihara, D-15, HRR (và bổ sung ngay cho Worth 4 Dot, Schober, Auto VA, Amsler).

### 6. Toast & Modal xác nhận (1 cửa duy nhất)
- **Toast:** 100% đi qua `window.showGlobalToast(msg, type, opts)` (không tự tạo toast riêng). Quy tắc: 1 hành động lưu chỉ phát **đúng 1 toast** (để `examSessionManager` phát khi nhận `visionTestCompleted`).
- **Dialog thông báo & Xác nhận:** 100% đi qua `window.showGlobalDialog` / `window.showGlobalConfirm`.
- **Thống nhất sắc thái Modal:** Đồng bộ toàn bộ modal quản trị/xác nhận trong khu vực Phòng khám về **1 ngôn ngữ nhất quán** (đề xuất: **Nền sáng sạch** theo `.exam-modal` của [css/exam_session.css](file:///home/thebom/vision-therapy-webapp/css/exam_session.css) cho khu vực Phòng khám vì vùng đo nền trắng → giảm sốc sáng chói mắt cho bác sĩ/bệnh nhân khi popup bật lên; chỉ giữ nền tối cho Sidebar Menu, Lobby Huấn luyện và Dashboard biểu đồ).
- **Cảnh báo an toàn y khoa (như OKN động kinh ánh sáng):** Dùng biến thể `.vt-modal--safety` (có checkbox xác nhận bắt buộc + nút `Xác nhận & Bắt đầu` màu `--vt-primary`, bỏ `.okn-warning-overlay` viết riêng).

### 7. Khối Tiền kiểm Sắc giác dùng chung (`ColorPretestWizard`)
- Đưa D-15 về dùng chung [modules/color_pretest_helper.js](file:///home/thebom/vision-therapy-webapp/modules/color_pretest_helper.js) với HRR (chỉ tham số hóa nền `#777777` vs `#808080`, danh sách khoảng cách, bật/tắt chọn Mode). Nếu trong cùng 1 phiên khám bệnh nhân đã hoàn thành mục 2 (8 bậc xám) và mục 3 (4 checkbox môi trường) ở bài trước, hiển thị sẵn trạng thái đã xác nhận (vẫn cho bấm kiểm tra lại) để bác sĩ không phải tích lại 4 ô mỗi lần chuyển HRR → D-15.

---

## 3.4. Quy tắc & Checklist bắt buộc trước khi merge module/test mới

Mỗi PR thêm hoặc sửa module giao diện phải vượt qua checklist 8 mục sau:
1. **Khuôn màn hình:** Dùng `.vt-shell--vertical` hoặc `.vt-shell--split`; không đè `#menu-toggle-btn` và `#distance-indicator` ở cả `1920×1080` và `390×844`.
2. **Hệ nút & màu:** Dùng class `.vt-btn*` và token `--vt-*`; đúng 1 nút chính trên mỗi màn hình; nút Lưu luôn là `.vt-btn--save` (xanh lá); nút Bắt đầu không bao giờ màu đỏ; mọi nút chạm `≥ 44×44 px`.
3. **Chống mất dữ liệu:** Trước khi bắn `visionTestCompleted` bắt buộc kiểm tra `window.__currentExam`; nếu chưa mở phiên khám thì hiện `.vt-no-session-banner` + giữ nguyên số đo. Mọi thao tác xóa/reset/thoát khi đang làm dở phải có Undo hoặc `showGlobalConfirm`.
4. **Hiệu chuẩn & Miễn trừ:** Nếu bài đo phụ thuộc `pxPerMm` hoặc `distanceM`, khai báo đúng trong `TEST_DISTANCE_GROUPS` / `DISTANCE_INDICATOR_IDS` ([js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js)) và không tự thu nhỏ optotype.
5. **Điều khiển & Phím tắt:** Hỗ trợ đủ 3 đường: Chuột + Cảm ứng + Bàn phím/Remote (`Esc` quay lại, `S` lưu nếu có nút lưu, `Arrow`/nút chạm). Nếu đặt `customControls: true`, bắt buộc khôi phục `universalInput.resume()` và gỡ toàn bộ listener trong `cleanup()`.
6. **Remote (nếu áp dụng):** Implement `getMirrorState()` (không chứa PHI) + `handleRemoteCommand()`, và dùng `whenSettled()` nếu `render()` là async.
7. **Tích hợp EMR:** Phát `visionTestCompleted` chuẩn schema `clinical_metrics`; không toast trùng với `examSessionManager`.
8. **Tài liệu & Test:** Gắn link `📖 Tài liệu` trỏ tới `/docs/<ten_bai>.html` (dùng `docs/css/docs.css`); thêm selector `[data-test="..."]` và kiểm tra trong `tests/run-ui-smoke.js` + `npm run audit:ui` xanh ở cả 1920 và 390.

---

# PHẦN 4: PLAN TRIỂN KHAI THEO ĐỢT (ƯU TIÊN THEO TẦN SUẤT PHÒNG KHÁM)

## ⚠️ CẢNH BÁO KIẾN TRÚC — ĐÂY LÀ MỘT ĐỢT REFACTOR LỚN VỀ NGÔN NGỮ THIẾT KẾ

Tôi cần báo rõ trước để bác sĩ quyết định (tuyệt đối không tự động triển khai ồ ạt):
- **Phạm vi ảnh hưởng:** Toàn bộ app gồm **~6 file khung chung** (`index.html`, `css/style.css`, `css/exam_session.css`, `js/main.js`, `js/controller.js`, `js/exam_session_manager.js`), **1 file CSS kit mới + 1 helper UI nhỏ** (`css/ui_kit.css`, `js/ui_helpers.js`), và **~22–26 module khám + 13 game huấn luyện + ~2 file test Playwright** (`tests/run-ui-smoke.js`, `tests/audit-ui.js`).
- **Rủi ro chính:**
  1. **Vỡ test tự động:** [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js) (6.274 dòng) và `audit:ui` đang bám chặt vào nhiều `#id`, `.class` và `[data-test="..."]` hiện có (ví dụ `#etdrs-hud`, `#etdrs-save-btn`, `#dv-sidebar`, `.va-chart-hud`, `.d15-root`, `.hrr-root`, `.global-dialog-cancel`). Đổi tên class/ID bừa bãi sẽ làm test đỏ hàng loạt.
  2. **Đổi thói quen thao tác của bác sĩ/KTV:** Đổi vị trí nút hoặc đổi nghĩa phím tắt (đặc biệt `Space`/`Enter` ở Schober, Dynamic Vergence) nếu làm một lượt trên toàn app sẽ gây bỡ ngỡ ngay giữa ca khám thật.
  3. **Rủi ro quang học:** Đụng chạm cấu trúc flex/overflow quanh SVG/Canvas rất dễ vô tình bóp kích thước optotype, lệch tâm chữ thập Schober/Maddox, hoặc ảnh hưởng nền xám sắc giác.
- **Phương án chia nhỏ an toàn:** Chia thành **7 đợt độc lập (Đợt 0 → Đợt 6)**. Mỗi đợt đều giữ nguyên 100% `#id` và `[data-test]` cũ (chỉ **thêm** class `.vt-*` mới song song, không đập bỏ hook cũ), chạy xanh `test:ui` + `audit:ui` và nghiệm thu trực tiếp trên phòng khám xong mới chốt sang đợt tiếp theo. Bác sĩ có thể chọn chỉ làm **Đợt 0 + Đợt 1 + Đợt 2 + Đợt 3** (giải quyết >85% lỗi P0/P1 hàng ngày) rồi đánh giá trước khi làm tiếp Đợt 4–6.

---

## Danh sách TUYỆT ĐỐI KHÔNG ĐƯỢC ĐỤNG (Vùng cấm quang học & lâm sàng)

1. **Màu sắc & phương pháp trừ màu (Subtractive Anaglyph):** Không đổi `window.__anaglyphColors` (`#FF4D4D` / `#4DFFFF`), `mix-blend-mode: multiply`, `globalCompositeOperation = 'multiply'`, nền `#FFFFFF` của vùng đo Worth 4 Dot / Schober / Dynamic Vergence / Auto Stereo / Game M1–M13, cũng như ánh xạ mắt Đỏ = Phải / Xanh = Trái.
2. **Màu nền & công thức sinh màu Sắc giác:** Không đổi nền xám `#777777` (D-15), `#808080` (HRR, Red Desat), bảng màu sRGB/LMS của `color_vision_d15_data.js`, `color_hrr_engine.js`, ảnh đĩa `generated/ishihara_color_test/`, và logic `Color-Safety Guard` (tắt CSS filter của DisplayManager).
3. **Kích thước vật lý optotype & toán học quang học:** Không đổi `getOptotypeSize()`, `getValidPxPerMm()`, `NEAR_HEIGHT_MM`, `TAO_SIZE_FACTOR`, khoảng cách biên–biên ISO 8596 / PEDIG crowding bars, không thêm `max-width: 100%` ép co nhỏ `.snellen-chart` / `.va-chart-*` / `.etdrs-letter`, không đổi công thức Prism Diopter hay bảng tính LogMAR/C-index/S-index.
4. **Logic đo, chấm điểm & Schema EMR:** Không đổi thuật toán staircase (Auto VA / Auto Stereo / M1–M13), công thức chấm ETDRS/Ishihara/D-15/HRR, tên `test_type` và key trong `clinical_metrics` gửi qua `visionTestCompleted`, không đổi logic Firebase/Offline-queue.
5. **Tài liệu lâm sàng (`docs/*.html`) nội dung chuyên môn:** Chỉ chỉnh CSS khung nếu cần, không tự ý viết lại nội dung y khoa.

---

## Chi tiết kế hoạch từng đợt

### Đợt 0 — Nền móng Token, `ui_kit.css` & Dọn lỗi cú pháp CSS (Không đổi giao diện hiện tại)
- **Mục tiêu:** Dựng hệ token chung, sửa ngoặc nhọn thừa trong `css/style.css`, tạo sẵn lớp component `.vt-*` và helper `js/ui_helpers.js` chưa áp lên bài nào (0 rủi ro cho người dùng).
- **Files:**
  - Sửa [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css): sửa 4 cụm dấu `}` thừa, xóa block trùng (`.workspace-view`, `.menu-item.menu-focus`), dọn CSS chết `.red-desat-*` (đã thay bằng `.rds-*`), hợp nhất `:root` tokens và thang `--z-*`.
  - Tạo mới `css/ui_kit.css` (nhúng trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html)): định nghĩa `.vt-shell--vertical`, `.vt-shell--split`, `.vt-hud`, `.vt-stage`, `.vt-sidepanel`, `.vt-btn*`, `.vt-segmented`, `.vt-banner*`, `.vt-result-page`, responsive chuẩn `≤900px` và `≤600px`.
  - Tạo mới `js/ui_helpers.js`: cung cấp 3 hàm thuần nhỏ gọn (`renderNoSessionBanner`, `confirmDestructiveAction`, `setSaveButtonState`) dùng chung cho mọi module.
- **Test cần cập nhật:** Không đổi test cũ; chạy `npm run test:ui` và `npm run audit:ui` làm baseline xanh.
- **Ước lượng:** 4 file · **Rủi ro: Rất thấp**.

### Đợt 1 — Khung chung Shell, Header, Modal & Vùng an toàn toàn cục (Xử lý P0-4, P2-1, P2-3, P2-5)
- **Mục tiêu:** Thống nhất khung ngoài trước khi sửa từng bài: hết đè `#distance-indicator` / `.pwa-offline-badge` / `#menu-toggle-btn`, thống nhất 1 ngôn ngữ modal & nút header.
- **Files:**
  - [index.html](file:///home/thebom/vision-therapy-webapp/index.html), [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css), [css/exam_session.css](file:///home/thebom/vision-therapy-webapp/css/exam_session.css), [css/credit_card_calibration.css](file:///home/thebom/vision-therapy-webapp/css/credit_card_calibration.css):
    - Đồng bộ kích thước và phong cách nút trên `#sidebar-header` (nhóm trái: Công cụ hệ thống; nhóm giữa: Phiên khám + Hồ sơ; nhóm phải: Remote QR + Đổi Workspace), xử lý gọn trên `390×844`.
    - Chuẩn hóa `z-index` về 7 tầng `--z-*`.
    - Đồng bộ style `showGlobalDialog` / `showGlobalConfirm` trong [js/main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L441-L556) (chuyển từ inline CSS sang class `.vt-dialog-*` nền sáng sạch khớp `.exam-modal`, vẫn giữ class `.global-dialog-overlay`, `.global-dialog-ok`, `.global-dialog-confirm`, `.global-dialog-cancel` để không vỡ test!).
    - Chuẩn hóa nút ở Modal Kết thúc khám ([js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js#L718-L734)) về 3 bậc màu rõ ràng (Primary `In Hồ Sơ`, Secondary `Xuất PDF` / `Chỉ xem kết quả`, Ghost `Hủy`).
    - Quy hoạch vị trí `#distance-indicator`: ẩn tự động khi bài test đã có `.vt-hud` tự hiển thị khoảng cách (hoặc neo thành 1 chip nhỏ gọn trong thanh HUD), triệt tiêu xung đột góc trên-phải.
- **Test cần cập nhật:** Kiểm tra lại kiểm thử modal/dialog trong [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js) (đảm bảo `.global-dialog-cancel:visible` và 2D focus modal vẫn chạy y hệt).
- **Ước lượng:** 6 file · **Rủi ro: Trung bình** (đụng Shell/Modal toàn cục, phải kiểm kỹ 2D remote nav và z-index giữa Lobby + CC Calib + Start Exam).

### Đợt 2 — Nhóm Đo thị lực (Tần suất dùng cao nhất phòng khám: ETDRS, Snellen, Bảng hợp nhất Xa/Gần, Auto VA)
- **Mục tiêu:** Đưa toàn bộ nhóm thị lực về cùng **Khuôn A (`.vt-shell--vertical`)** + chuẩn hóa màn kết quả của nhóm Auto VA (không còn màn hình cụt).
- **Files:**
  - [modules/etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js): chuyển inline style HUD & score panel sang `.vt-shell--vertical` + `.vt-hud` + `.vt-segmented` cho chọn mắt `OD | OS | OU`, dùng `renderNoSessionBanner`, hỏi xác nhận khi đổi mắt mà có điểm chấm chưa lưu (P0-3), chừa khoảng an toàn cho chip khoảng cách trên mobile; giữ nguyên mọi `#etdrs-*` ID và Remote mirror.
  - [modules/snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js) & [modules/va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js): khớp token màu `.vt-*` với ETDRS (đồng nhất kích thước HUD, nhãn nút `Đảo ký tự`, style active `#2563eb`); giữ nguyên tuyệt đối cơ chế kích thước pixel thực và `.va-chart-*` selectors.
  - [modules/auto_distance_va.js](file:///home/thebom/vision-therapy-webapp/modules/auto_distance_va.js), `modules/auto_near_va.js`, `modules/auto_BCVA_tumbling_e_for_amblyopia.js`, `modules/auto_contrast_e.js`:
    - Dùng chung khung Intro/Prep chuẩn `.vt-intro` (nút `.vt-btn--primary` `#2563eb`).
    - Đưa HUD nhỏ góc dưới-phải lên **`.vt-hud` trên cùng** đồng bộ với ETDRS/VA.
    - Thêm **pad 4 nút mũi tên cảm ứng lớn (`≥ 52×52 px`)** ở đáy cho màn cảm ứng/tablet (ẩn/hiện gọn, không che chữ E).
    - Thay màn kết quả cụt 2 dòng bằng **`.vt-result-page`** chuẩn (có `Làm lại`, trạng thái `Đã lưu ✓` hoặc banner mở phiên + `Lưu kết quả`).
- **Test cần cập nhật:** Cập nhật/bổ sung check màn kết quả Auto VA & pad cảm ứng trong [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js); giữ nguyên toàn bộ check ETDRS/Snellen/VA unified hiện có.
- **Ước lượng:** 7–8 file · **Rủi ro: Trung bình** (bài dùng nhiều nhất, cần kiểm kỹ optotype size & Remote ETDRS/VA).

### Đợt 3 — Nhóm Thị giác hai mắt (Xử lý nhiều lỗi P0 nhất: Worth 4 Dot, Schober, Hợp thị động, Auto Stereo, Maddox)
- **Mục tiêu:** Vá triệt để 5 lỗi P0 của nhóm hai mắt và đưa về **Khuôn B (`.vt-shell--split`)** responsive được ở `390×844`.
- **Files:**
  - [modules/worth4dot.js](file:///home/thebom/vision-therapy-webapp/modules/worth4dot.js):
    - Đưa sidebar phải sang `.vt-sidepanel` (`320px`, tự xếp dọc ở `≤900px`, có nút `Ẩn bảng (H)`).
    - Phóng to 4 nút kết quả đạt `≥ 44px`, chuyển cơ chế sang **Chọn kết quả → bấm `Lưu kết quả` (`.vt-btn--save`)** (hoặc giữ bấm nhanh nhưng **bắt buộc kiểm tra `window.__currentExam`**, chưa mở phiên thì hiện `.vt-no-session-banner`, tuyệt đối không nháy xanh báo lưu giả).
  - [modules/schober_test.js](file:///home/thebom/vision-therapy-webapp/modules/schober_test.js):
    - Đổi nút `👁️ Bắt Đầu Test` từ **ĐỎ** sang **Xanh dương `.vt-btn--primary`** (vá P0-2).
    - Chuyển sidebar sang `.vt-sidepanel` responsive `≤900px`, gỡ toàn bộ màu Bootstrap cũ.
    - Sửa logic ẩn UI toàn cục khi bật test để ẩn đúng `#menu-toggle-btn` và `#distance-indicator` (và khôi phục chắc chắn trong `_endTest()` + `cleanup()`).
    - Kiểm tra `window.__currentExam` trước khi khóa nút Lưu; bổ sung pad mũi tên chạm cho tablet.
  - [modules/dynamic_vergence.js](file:///home/thebom/vision-therapy-webapp/modules/dynamic_vergence.js):
    - Map `.dv-sidebar` sang `.vt-sidepanel` để tự xếp dọc trên `390×844` (vá P0-4).
    - Khi bấm `Space` đổi BI/BO hoặc `Làm lại từ đầu` mà đã có mốc Blur/Break/Recovery → bật `confirmDestructiveAction` (vá P0-3).
    - Dời nút `Hiện HUD (H)` khỏi vị trí chồng `#distance-indicator`.
  - [modules/auto_stereo_random_dot.js](file:///home/thebom/vision-therapy-webapp/modules/auto_stereo_random_dot.js):
    - Chuyển HUD góc trên-trái (đang đè offline badge) sang `.vt-hud` trên cùng không che canvas RDS; thay màn hoàn thành 2 dòng bằng `.vt-result-page` chuẩn (vẫn tương thích luồng Combo Test tự mở `#global-result-modal`).
  - [modules/maddox_grid_module.js](file:///home/thebom/vision-therapy-webapp/modules/maddox_grid_module.js):
    - Giữ nền canvas `#000000` (bắt buộc cho đèn Maddox), nhưng nâng độ tương phản chữ HUD (tối thiểu `#cbd5e1` trên `#0f172a`), phóng to nút & input đạt `≥ 44px`, dùng `.vt-btn--save` cho nút Lưu + kiểm tra phiên khám, chỉnh vị trí nút Đóng tránh `#distance-indicator`.
- **Test cần cập nhật:** Thêm smoke test cho Worth 4 Dot / Schober (chặn lưu giả khi chưa mở phiên), Dynamic Vergence (mobile 390 + confirm đổi BI/BO), Maddox contrast/touch trong [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js).
- **Ước lượng:** 6 file · **Rủi ro: Cao** (có nhiều thay đổi luồng tương tác trực tiếp với thói quen bác sĩ ở Schober/Worth 4 Dot/Dynamic Vergence — **khuyến nghị bác sĩ duyệt riêng đợt này trước khi code**).

### Đợt 4 — Nhóm Sắc giác (Ishihara, D-15, HRR — Hợp nhất Tiền kiểm & Màn kết quả)
- **Mục tiêu:** Đồng bộ ngôn ngữ giữa 3 bài sắc giác vốn có mức độ hoàn thiện cao nhưng đang lệch màu nhấn, lệch Pretest và lệch thứ bậc nút ở màn kết quả.
- **Files:**
  - [modules/color_pretest_helper.js](file:///home/thebom/vision-therapy-webapp/modules/color_pretest_helper.js) & [modules/color_vision_d15.js](file:///home/thebom/vision-therapy-webapp/modules/color_vision_d15.js) + [css/color_vision_d15.css](file:///home/thebom/vision-therapy-webapp/css/color_vision_d15.css):
    - Chuyển D-15 sang dùng chung `ColorPretestWizard` (giữ nguyên nền `#777777`, tùy chọn khoảng cách tùy chỉnh 30–80cm, và data-test `d15-*`).
    - Ghi nhớ trạng thái tiền kiểm môi trường + 8 bậc xám trong phiên (`sessionStorage` theo phiên khám) để đi từ HRR → D-15 không phải tích lại từ đầu (vẫn có nút kiểm tra lại).
    - Ở trang kết quả D-15: đổi nút `Lưu vào hồ sơ` từ nút trắng phụ sang **`.vt-btn--save` (xanh lá)** để nổi bật đúng vai trò (vá P0-2).
  - [modules/retina_hrr.js](file:///home/thebom/vision-therapy-webapp/modules/retina_hrr.js):
    - Tách `<style id="hrr-color-vision-style">` gọn lại bằng cách tái dùng `.vt-btn*`, `.vt-banner*`, `.vt-shell--split` (vẫn giữ nền `#808080`).
    - Ở trang tổng kết HRR: nút `Đo mắt còn lại` giữ `.vt-btn--primary` (xanh dương), còn nút `Lưu vào hồ sơ` đổi sang **`.vt-btn--save` (xanh lá)** → hết lỗi 2 nút Primary giống màu nhau (vá P0-2).
  - [modules/retina_ishihara.js](file:///home/thebom/vision-therapy-webapp/modules/retina_ishihara.js) & [css/style.css](file:///home/thebom/vision-therapy-webapp/css/style.css#L1291-L1732):
    - Đồng bộ màu nhấn active của `.ishihara-eye-btn` và `.ishihara-score-btn.is-active` từ Teal `#0f766e` sang `--vt-primary` (`#2563eb`), giữ nút Lưu xanh lá `.vt-btn--save`; dùng chung `renderNoSessionBanner`.
- **Test cần cập nhật:** Kiểm tra lại toàn bộ suite D-15, HRR, Ishihara trong [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js) (đảm bảo toàn bộ `[data-test="d15-*"]`, `[data-test="hrr-*"]`, `[data-test="ishihara-*"]` không đổi).
- **Ước lượng:** 6 file · **Rủi ro: Trung bình** (tuyệt đối không chạm engine màu LMS/sRGB hay ảnh đĩa).

### Đợt 5 — Nhóm Thần kinh & Nhi khoa (Red Desaturation, Amsler, OKN, Duochrome, Pelli-Robson, Astigmatism, JCC, Accommodation, Fixation, Hiding Heidi)
- **Mục tiêu:** Đưa nhóm các bài khám chuyên sâu còn lại về cùng hệ nút, banner, cảnh báo và responsive mobile.
- **Files:**
  - [modules/red_desat.js](file:///home/thebom/vision-therapy-webapp/modules/red_desat.js): tách `<style>` inline về chuẩn `.vt-*` (giữ nền `#808080`), kiểm tra phiên khám bằng `renderNoSessionBanner`, nút Lưu dùng `.vt-btn--save`.
  - [modules/retina_amsler.js](file:///home/thebom/vision-therapy-webapp/modules/retina_amsler.js): thêm bộ chọn mắt `.vt-segmented` (`OD | OS | OU`) vào toolbar, thêm `confirmDestructiveAction` cho nút `Xoá tất cả` (hoặc thêm nút `Hoàn tác` 1 bước), đồng bộ nút `.vt-btn--save`.
  - [modules/neuro_okn.js](file:///home/thebom/vision-therapy-webapp/modules/neuro_okn.js): chuyển `.okn-warning-overlay` sang biến thể `.vt-modal--safety` (nút xác nhận `.vt-btn--primary`, z-index theo tầng `--z-modal-top`), đồng bộ bảng điều khiển về token `--vt-*`.
  - `modules/duochrome_test.js`, `modules/retina_pelli_robson.js`, `modules/astigmatism.js`, `modules/astigmatism_jcc.js`, `modules/accommodation_test.js`, `modules/near_npoint.js`, `modules/dynamic_fixation.js`, `modules/hiding_heidi.js`: rà soát nút `≥ 44px`, banner cảnh báo dùng `.vt-banner*`, chừa đáy `84px` trên `390×844` để không bị `#menu-toggle-btn` che.
- **Test cần cập nhật:** Bổ sung kiểm tra Amsler chọn mắt + OKN modal an toàn trong `tests/run-ui-smoke.js`; chạy full `npm run audit:ui` 32 bài.
- **Ước lượng:** 10–11 file · **Rủi ro: Thấp – Trung bình** (có thể tách nhỏ làm 2 sub-PR: 5a = Red Desat + Amsler + OKN; 5b = các bài còn lại).

### Đợt 6 — Nhóm Huấn luyện thị giác (Lobby M1–M13, Global Result Modal, Dashboard) & Docs
- **Mục tiêu:** Thống nhất lớp vỏ của khu vực Huấn luyện (không đổi gameplay/quang học của 13 game) và đảm bảo Docs khớp 100% tên gọi mới.
- **Files:**
  - [modules/therapeutic_menu_controller.js](file:///home/thebom/vision-therapy-webapp/modules/therapeutic_menu_controller.js) & [modules/binocular_game_engine.js](file:///home/thebom/vision-therapy-webapp/modules/binocular_game_engine.js):
    - Đưa CSS inline của Lobby lưới & màn cấu hình game ra class `.vt-lobby-*` dùng token `--vt-dark-*` và `--vt-primary` (`#2563eb`).
    - Chuẩn hóa vị trí cụm nút trên-phải trong game (đưa `⏸ Tạm dừng` + `🔊` + `✖` thành 1 thanh công cụ chung ở `BinocularGameEngine` thay vì M1 tự tạo `#m1-game-controls` riêng, tự xếp gọn trên `<720px`).
  - [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L358-L411) & [css/exam_session.css](file:///home/thebom/vision-therapy-webapp/css/exam_session.css): chuẩn hóa `#global-result-modal` và `#progress-dashboard-modal` bỏ inline style, đồng bộ token với hệ thống chung.
  - [docs/css/docs.css](file:///home/thebom/vision-therapy-webapp/docs/css/docs.css): đã rất gần chuẩn `--vt-*` (`#2563eb`, `#f7f8fa`, `#1f2937`), chỉ cần đối chiếu lại tên nút/phím tắt mới trong các bài hướng dẫn sau khi các đợt trước hoàn tất.
- **Test cần cập nhật:** Kiểm tra luồng mở Lobby → vào M1 → Tạm dừng/Âm thanh/Thoát → Global Result Modal trong `tests/run-ui-smoke.js` và `npm run audit:ui` (13 game).
- **Ước lượng:** 5–6 file chính (cộng dọn nút tạm dừng trùng ở các game kế thừa nếu cần) · **Rủi ro: Trung bình**.

---

# PHẦN 5: TIÊU CHÍ NGHIỆM THU CHO TỪNG ĐỢT

Một đợt chỉ được coi là **ĐẠT** khi thỏa mãn đồng thời cả 3 nhóm tiêu chí sau (không nghiệm thu bằng lời):

### 1. Kiểm thử tự động (Cổng kỹ thuật bắt buộc)
- Chạy `npm run test:ui` (bật đủ `LD_LIBRARY_PATH` và `FONTCONFIG_*` theo [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md)) → **100% PASS**, không có lỗi console/pageerror mới.
- Trước khi chốt mỗi đợt lớn (hoặc trước merge/deploy): chạy `npm run audit:ui` → **0 lỗi nghiêm trọng**, 32 bài + 13 game + asset + responsive đều xanh.
- Mỗi hành vi UX mới (ví dụ: chặn lưu giả khi chưa có phiên ở Worth 4 Dot/Schober, confirm khi đổi BI/BO ở Dynamic Vergence, màn kết quả mới của Auto VA) phải có **ít nhất 1 test case mới** trong [tests/run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js).

### 2. Kiểm tra bằng mắt & ảnh chụp ở 2 viewport chuẩn (`1920×1080` và `390×844`)
- **Desktop `1920×1080` (phòng khám / TV 4m):**
  - Chữ/số trên HUD rõ nét, không bị cắt, không nhảy ngang khi đổi giá trị.
  - Vùng đo quang học sạch 100%, không bị `#distance-indicator`, `.pwa-offline-badge`, `#menu-toggle-btn`, hay HUD đè lên vật tiêu.
  - Kích thước optotype / chữ thập / đĩa màu giữ nguyên kích thước thật theo hiệu chuẩn (so ảnh trước–sau không bị co nhỏ).
- **Mobile `390×844` (điện thoại / đo gần 40cm):**
  - Không tràn ngang (`scrollWidth <= clientWidth` trừ vùng cuộn ngang có chủ ý của bảng VA quá khổ kèm banner cảnh báo).
  - Mọi sidebar của Khuôn B đã tự xếp dọc dưới vùng đo; thanh công cụ dưới đáy chừa đủ khoảng trống cho nút `#menu-toggle-btn` góc dưới-trái.
  - Mọi nút bấm/chọn mắt/chọn đáp án đều chạm dễ dàng (`≥ 44×44 px`), không bị dính nhau.

### 3. Checklist UX phòng khám (Thử nghiệm 1 ca hoàn chỉnh không cần hỏi ai)
Cho bác sĩ hoặc kỹ thuật viên thực hiện liền mạch 1 kịch bản thực tế trên các module thuộc đợt vừa làm:
1. **Ca quên mở phiên khám:** Vào thẳng bài test, đo xong bấm `Lưu kết quả` → hệ thống báo rõ "Chưa mở phiên khám", **không mất số đo**, bấm `Bắt đầu khám` mở phiên xong quay lại bấm `Lưu kết quả` lưu được ngay (1 toast duy nhất, nút đổi thành `Đã lưu ✓`).
2. **Ca đo liên hoàn 2 mắt (OD → OS):** Chuyển mắt rõ ràng trong 1 chạm (`OD | OS | OU`), không bấm nhầm làm mất dữ liệu mắt trước; có cảnh báo rõ nếu thao tác sắp xóa dữ liệu dở dang.
3. **Ca thao tác đa thiết bị:** Làm được trọn vẹn bằng (a) Chuột, (b) Bàn phím/Remote GS10 (`Tab`, mũi tên, `Enter`, `S`, `Esc` đúng nghĩa xuyên suốt), và (c) Màn hình cảm ứng ở cự ly gần 40 cm.
4. **Ca kết thúc & in báo cáo:** Bấm `Kết thúc khám` → Xem/In/Xuất PDF → Toàn bộ chỉ số của các bài trong đợt hiển thị đầy đủ, đúng định dạng cũ trong báo cáo EMR.

---

### Đề xuất bước tiếp theo cho bác sĩ quyết định
1. Bác sĩ xem xét và chốt **3 lựa chọn thiết kế** còn mang tính thói quen cá nhân:
   - **(a) Sắc thái Modal trong khu vực Khám:** Chọn **Nền sáng sạch** (đồng bộ `.exam-modal`, giảm chói tương phản khi đo trên nền trắng) hay giữ **Nền tối** như `showGlobalConfirm` hiện tại?
   - **(b) Worth 4 Dot (Đợt 3):** Giữ bấm 1 chạm là lưu thẳng (chỉ bổ sung chặn khi chưa mở phiên khám) hay đổi thành 2 bước (chọn đáp án → bấm `Lưu kết quả`) giống ETDRS/Ishihara?
   - **(c) Phạm vi triển khai trước mắt:** Bắt đầu từ **Đợt 0 → Đợt 1 → Đợt 2 → Đợt 3** (giải quyết hết P0 và nhóm khám hàng ngày), hay duyệt triển khai trọn bộ **Đợt 0 → Đợt 6**?
2. Sau khi bác sĩ chốt phương án, ta sẽ đi từng đợt một (mỗi đợt 1 vòng code + test + chụp ảnh 1920 & 390 để bác sĩ duyệt mắt trực tiếp).
