# KẾ HOẠCH HOTFIX TRƯỚC KHI PUSH GITHUB (`hotfix-before-push.md`)

**Mục tiêu:** Khắc phục triệt để lỗi **liệt 4 phím điều hướng trên bàn phím laptop**, khôi phục **chức năng Chuột phải = `PREV` đúng thiết kế ban đầu**, và xử lý dứt điểm 3 điểm tồn đọng trong báo cáo của DeepSeek trước khi `git commit & push`.

---

## HOTFIX-01 [P0 - Blocker]: Khôi phục Chuột phải = `PREV` đúng thiết kế gốc trong `js/controller.js`

### 1. Nguyên nhân lỗi hiện tại
Trong đợt sửa `TASK-06`, ở file `js/controller.js`:
* Đã xóa hành vi phát lệnh `PREV` ở sự kiện `mousedown` khi bấm chuột phải (`e.button === 2`).
* Đã gán sự kiện `contextmenu` (chuột phải) thành lệnh `BACK` (`this._emit('BACK', { source: 'gs10-airmouse-rightclick' })`).
* **Hậu quả:** Theo thiết kế chuẩn của ứng dụng, bác sĩ dùng **Chuột trái = `NEXT` (tiến 1 dòng / giảm cỡ chữ)** và **Chuột phải = `PREV` (lùi 1 dòng / tăng cỡ chữ)**. Việc đổi chuột phải thành `BACK` khiến mỗi lần bác sĩ bấm chuột phải để lùi dòng thì ứng dụng lại **thoát văng khỏi bài test**!

### 2. Yêu cầu sửa trong `js/controller.js`
1. **Tại sự kiện `mousedown` (hoặc `pointerdown`):**
   * Khi `e.button === 0` (Chuột trái): giữ nguyên phát `NEXT` (khi không click vào vùng điều khiển UI như button/input/sidebar).
   * Khi `e.button === 2` (Chuột phải): **khôi phục lại phát lệnh `PREV`** (`this._emit('PREV', { source: 'mouse', button: 2 })`), ngoại trừ khi `window.__state?.currentTest` đang là `'hiding-heidi'` hoặc `'dynamic-fixation'` (vì 2 module này tự dùng chuột phải cho mục đích riêng), và không phát khi click vào sidebar/modal/control panel.
2. **Tại sự kiện `contextmenu`:**
   * Chỉ gọi `e.preventDefault()` để chặn menu chuột phải mặc định của trình duyệt.
   * **XÓA BỎ HOÀN TOÀN** dòng `this._emit('BACK', { source: 'gs10-airmouse-rightclick' })` khỏi listener `contextmenu`.

---

## HOTFIX-02 [P0 - Blocker]: Sửa lỗi 4 phím điều hướng (`ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`) trên bàn phím Laptop không hoạt động

### 1. Bốn nguyên nhân gốc rễ trong code vừa sửa làm liệt 4 phím mũi tên
1. **Rò rỉ trạng thái `universalInput.suspend()` khi đổi bài từ Menu Sidebar (`js/main.js`):**
   * Bạn mới thêm lệnh gọi `cleanup()` vào hàm `back()` trong `js/main.js`, nhưng khi người dùng đang ở một module gọi `universalInput.suspend()` (như `auto_contrast_e`, `accommodation`, `astigmatism`) mà mở Sidebar chọn sang bài test khác (qua hàm `loadTest` / `renderTest`), hoặc khi `renderStep()` gọi lại `module.render()`, trạng thái `universalInput` không được `resume()` trước khi nạp bài mới hoặc bị `suspend()` chồng lên nhau, khiến toàn bộ 4 phím mũi tên bị khóa chết ở các bài tiếp theo.
2. **Cơ chế chống dội phím (Debounce / Cooldown) trong `_emit()` của `js/controller.js` nuốt mất lệnh `PREV` / `NEXT`:**
   * Trong `_handleKeyDown(e)` của `js/controller.js`, khi bấm 1 phím mũi tên, code đang gọi 2 lệnh `_emit` liên tiếp ở cùng một thời điểm (0ms):
     ```javascript
     this._emit('UP', ...);
     this._emit('PREV', ...);
     ```
   * Nếu trong `_emit()` có biến kiểm tra thời gian chống lặp (`lastEmitTime` / `cooldown` / `debounce`), lệnh `this._emit('UP')` chạy trước sẽ cập nhật `lastEmitTime = Date.now()`, làm lệnh `this._emit('PREV')` (và `NEXT`) ngay dòng dưới bị chặn và bị hủy bỏ! Trong khi đó `main.js` và các bảng thị lực lại chỉ lắng nghe `app:prev` / `app:next` (chứ không lắng nghe `app:up` / `app:down` / `app:left` / `app:right`).
3. **Các nút bấm / ô nhập mới thêm ở `TASK-12, 13, 14, 15` (Panel chấm điểm ETDRS, Pelli-Robson, Duochrome, Điều tiết) cướp Focus bàn phím:**
   * Khi người dùng click vào bất kỳ `<button>` hoặc `<select>` nào trong panel chấm điểm mới thêm, phần tử đó giữ `document.activeElement`. Khi bấm 4 phím mũi tên hoặc `Space` trên laptop, trình duyệt ưu tiên điều hướng nội bộ của `<select>` / `<button>` hoặc bị guard `activeElement` trong `js/controller.js` chặn lại.
4. **Mục `Điều tiết` (`modules/accommodation_test.js` - `TASK-12`) làm mất 6 tiêu bản nhìn gần điều khiển bằng phím mũi tên:**
   * Bản gốc của mục *Điều tiết* có 6 tiêu bản nhìn gần (`1 / 6`) chuyển qua lại bằng 4 phím mũi tên (`NEXT` / `PREV`). Bản mới thay hoàn toàn bằng form Hofstetter và gọi `universalInput.suspend()`, nên khi vào mục *Điều tiết* bấm 4 phím mũi tên không có gì nhúc nhích.

### 2. Yêu cầu sửa chi tiết cho `js/controller.js`, `js/main.js` và các Module
1. **Trong `js/controller.js`:**
   * Kiểm tra hàm `_emit(action, payload)`: Đảm bảo nếu có cơ chế debounce/cooldown thì phải tính riêng theo từng `action` (`this._lastEmitByAction[action]`) hoặc **không áp dụng debounce giữa `(UP/DOWN/LEFT/RIGHT)` và `(PREV/NEXT)` trong cùng một lần bấm phím**.
   * Trong `_handleKeyDown(e)`:
     * Chỉ bỏ qua sự kiện bàn phím khi `document.activeElement` là `'INPUT'` (kiểu text/number/search) hoặc `'TEXTAREA'` và phím bấm **không phải** là `Escape`. Nếu `document.activeElement` là `'BUTTON'` hoặc `'SELECT'`, khi người dùng bấm `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, hãy gọi `document.activeElement.blur()` và `e.preventDefault()`, sau đó phát sự kiện `PREV` / `NEXT` và `UP` / `DOWN` / `LEFT` / `RIGHT` bình thường!
     * Bắt buộc gọi `e.preventDefault()` ở cả 4 nhánh `case 'ArrowUp':`, `case 'ArrowDown':`, `case 'ArrowLeft':`, `case 'ArrowRight':` để trình duyệt không cuộn trang.
2. **Trong `js/main.js`:**
   * Tại điểm bắt đầu của hàm chuyển/mở bài test mới (`loadTest` / `switchTest` VÀ `back()`), **bắt buộc luôn gọi**:
     ```javascript
     if (currentModule && typeof currentModule.cleanup === 'function') {
       try { currentModule.cleanup(); } catch (err) { console.error(err); }
     } else if (currentModule && typeof currentModule.destroy === 'function') {
       try { currentModule.destroy(); } catch (err) { console.error(err); }
     }
     if (window.universalInput && typeof window.universalInput.resume === 'function') {
       window.universalInput.resume();
     }
     ```
   * Tuyệt đối không để `universalInput` bị kẹt ở trạng thái `suspended` khi chuyển giữa bất kỳ bài test nào.
3. **Trong `modules/accommodation_test.js` (`TASK-12`):**
   * **KHÔNG gọi `universalInput.suspend()`** toàn cục làm chết phím mũi tên (chỉ chặn khi con trỏ đang gõ trực tiếp vào ô `<input type="number">` Tuổi / NPA).
   * Khôi phục lại vùng hiển thị **6 tiêu bản nhìn gần (`1 / 6`)** ở khung bên trái/trung tâm (chuyển qua lại mượt mà bằng 4 phím mũi tên `ArrowLeft/Up` = tiêu bản trước, `ArrowRight/Down` = tiêu bản sau, hoặc click chuột trái/phải), và đặt bảng **Máy tính Điều tiết Hofstetter + Đồng hồ Flipper 60s** ở cột điều khiển bên phải.

---

## HOTFIX-03 [P2]: Giải quyết dứt điểm 3 điểm DeepSeek xin ý kiến trong `PLAN.md`

1. **Về `modules/jcc_simulation.js` (TASK-08):**
   * Phản biện của bạn hoàn toàn chính xác: `modules/astigmatism_jcc.js` mới là module đang chạy thật. Hãy **xóa bỏ file mồ côi `modules/jcc_simulation.js`** để làm sạch kho mã nguồn, tránh nhầm lẫn về sau.
2. **Về `M12: Bám đuổi động` (`modules/dichoptic_pursuit_game.js` - TASK-11):**
   * Phát hiện của bạn rất chuẩn xác. Hãy chuyển luôn `modules/dichoptic_pursuit_game.js` (M12) sang **nền trắng trừ màu (`#FFFFFF`)** đồng bộ với hệ thống:
     * Đổi màu nền canvas sang `#FFFFFF`.
     * Bỏ `globalCompositeOperation = 'lighter'`, chuyển sang cơ chế trừ màu trên nền trắng (`window.__anaglyphColors?.red || '#FF4D4D'` và `window.__anaglyphColors?.cyan || '#4DFFFF'`, phần vật tiêu chung hai mắt dùng `#000000`, dùng `multiply` khi giao nhau).
     * Bổ sung thanh trượt `fellowContrast` (`15% – 100%`, mặc định `30%`) vào cấu hình M12 trong `modules/therapeutic_menu_controller.js` và áp dụng `healthyAlpha` cho mắt lành giống M1 và M2.
3. **Về fallback màu trong `saveClinicSettings()` (`js/exam_session_manager.js` - Đề xuất TASK-05 của bạn):**
   * Đổi fallback mặc định trong `saveClinicSettings()` từ `#FF0000` / `#00FFFF` về đúng cặp màu trừ chuẩn `#FF4D4D` / `#4DFFFF` như bạn đã đề xuất.

---

## KIỂM CHỨNG BẮT BUỘC SAU KHI SỬA (PLAYWRIGHT TEST)
1. Mở lần lượt `ETDRS`, `Snellen`, `Landolt C`, `Tumbling E`, `Chữ số (0-9)`, `Ishihara`, `Pelli-Robson`, `Điều tiết`:
   * Bấm phím `ArrowDown` và `ArrowRight` trên bàn phím thật / Playwright `page.keyboard.press('ArrowDown')`: chỉ số dòng/bước phải **tiến lên (`NEXT`)** ngay lập tức.
   * Bấm phím `ArrowUp` và `ArrowLeft`: chỉ số dòng/bước phải **lùi lại (`PREV`)** ngay lập tức.
   * Click vào một nút trên panel chấm điểm `ETDRS` rồi bấm `ArrowDown` / `ArrowUp`: bảng thị lực vẫn phải đổi dòng bình thường (không bị nút bấm cướp focus).
2. Kiểm tra Chuột phải (`button: 'right'`):
   * Đang ở dòng 3 của bảng `ETDRS` hoặc `Snellen`, click chuột phải vào bảng thị lực $\rightarrow$ phải **lùi về dòng 2 (`PREV`)**, tuyệt đối **KHÔNG được thoát khỏi bài test (`BACK`)** và không hiện menu chuột phải của trình duyệt.
3. Kiểm tra chuyển bài từ các module có `suspend()`:
   * Mở `Auto Contrast E` $\rightarrow$ mở Sidebar chọn sang `ETDRS` $\rightarrow$ bấm 4 phím mũi tên phải hoạt động ngay 100%.
