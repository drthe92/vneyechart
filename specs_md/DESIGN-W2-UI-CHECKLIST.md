# Checklist UI cho Ngôn ngữ thiết kế Đợt 2 (nhóm Đo thị lực)

> **Nguồn:** `frontend-ui-engineering` — Addy Osmani, `addyosmani/agent-skills`,
> MIT, bản đọc ngày 10/12/2026 (SKILL.md 11,7 KiB + file tham chiếu
> `references/shared/accessibility-checklist.md` — file tham chiếu này
> CHƯA kéo về, có thể bổ sung sau).
> **Trạng thái:** đã chuyển đổi xong, sẵn sàng gài vào task Đợt 2.
> **Đợt 2 chưa launch** — file này chỉ là đầu vào chuẩn bị, không phải lệnh làm.

## 0. Phạm vi Đợt 2 (theo plan Neon, `specs_md/PLAN-DESIGN-LANGUAGE.md` §Đợt 2)

- **Module:** ETDRS (`modules/etdrs_chart.js`), Snellen
  (`modules/snellen_chart.js`), Bảng hợp nhất Xa/Gần
  (`modules/va_chart_unified.js`), Auto VA (`modules/auto_distance_va.js`,
  `modules/auto_near_va.js`, `modules/auto_BCVA_tumbling_e_for_amblyopia.js`,
  `modules/auto_contrast_e.js`).
- **Việc chính:** về Khuôn A (`.vt-shell--vertical`) + `.vt-hud` +
  `.vt-segmented` chọn mắt OD | OS | OU; `renderNoSessionBanner`; hỏi xác
  nhận khi đổi mắt mà có điểm chưa lưu (P0-3); chừa khoảng an toàn cho chip
  khoảng cách trên mobile; Auto VA có `.vt-intro` chung, HUD lên trên,
  pad mũi tên cảm ứng ≥52×52 px ở đáy, màn kết quả chuẩn `.vt-result-page`.
- **Test:** bổ sung check màn kết quả Auto VA + pad cảm ứng; giữ nguyên mọi
  check ETDRS/Snellen/unified hiện có.

## 1. Nguyên tắc chuyển đổi — đọc trước khi dùng checklist

Skill gốc viết cho React + Tailwind. Chỉ lấy phần chuyển được; phần còn lại
**bỏ hẳn, không áp** (ghi rõ ở mục 6). Mọi mục dưới đây đã được dịch sang
ngữ cảnh app này: vanilla JS/ES module, không build step, token `--vt-*`
(Đợt 0), kiểm chứng bằng `npm run test:ui` + `npm run audit:ui`.

### 1.1. Miễn trừ lâm sàng — luật cứng, checklist không bao giờ thắng luật này

Theo quyết của bạn ngày 29/11: **màu và kích thước hiện đúng theo phương
pháp trừ màu trên màn hình phổ thông; phát hiện sai báo lại mới được sửa.**

- Quy tắc tương phản 4.5:1 / 3:1 chỉ áp cho **chữ và điều khiển của HUD/
  thanh công cụ/màn kết quả** — KHÔNG áp cho optotype, vạch crowding,
  đĩa sắc giác, nền D-15/HRR, màu anaglyph.
- Quy tắc "không dùng giá trị px tùy tiện" chỉ áp cho **chrome của giao
  diện** (padding/gap/border-radius) — KHÔNG áp cho kích thước đã hiệu
  chuẩn trong vùng đo (`getOptotypeSize()`, vạch PEDIG, hệ số TAO,
  `NEAR_HEIGHT_MM`, công thức Prism/LogMAR).
- Không đổi: `window.__anaglyphColors`, `mix-blend-mode: multiply`, nền
  vùng đo, logic staircase/chấm điểm, schema EMR, nội dung y khoa trong
  `docs/*.html`.
- Nếu một mục checklist mâu thuẫn với các điểm trên → mục checklist thua,
  ghi lại lý do vào báo cáo task, không tự ý "sửa cho đúng checklist".

### 1.2. Công cụ kiểm chứng là công cụ sẵn có của dự án

Theo đúng nguyên tắc của skill gốc: **không cài thêm framework, test
runner hay toolchain chỉ để kiểm chứng.** Kiểm chứng của Đợt 2 = `test:ui`
+ `audit:ui` (local + dev) + ảnh chụp 1920×1080 và 390×844 + kiểm tra
bằng mắt của bạn. Mục nào không chạy được (vd. axe-core chưa cài) thì
**ghi rõ "không chạy được"** trong báo cáo, không bịa kết quả.

## 2. Checklist

Mỗi mục có: yêu cầu → cách chứng minh. Worker phải báo cáo từng mục
pass/fail trong báo cáo cuối task; Muse kiểm chứng độc lập sau đó.

### A. Design contract trước code (MỚI so với plan Neon — phần có giá trị nhất của skill)

Trước khi sửa mỗi module, viết 1 đoạn ngắn (5 dòng) trong báo cáo/đầu file
task, nêu rõ:

- [ ] **A1 — Việc của màn hình là gì:** 1 câu (vd. "ETDRS: đo thị lực xa
      theo hàng 5 chữ, chấm từng chữ, dừng khi sai 2/5").
- [ ] **A2 — Hành động chính duy nhất:** 1 nút/1 hành động (vd. Auto VA:
      "Bắt đầu đo"; màn kết quả: "Lưu kết quả").
- [ ] **A3 — Các trạng thái bắt buộc:** liệt kê loading / trống / lỗi /
      chưa mở phiên / đã lưu — màn nào thiếu trạng thái nào thì ghi rõ
      "không áp dụng vì…".
- [ ] **A4 — Quy tắc responsive:** hành vi ở 1920 và ở 390 (vd. "HUD lên
      trên, pad mũi tên ở đáy, không che chữ E").
- [ ] **A5 — Mẫu cần loại:** nêu 1–2 mẫu bị cấm với màn đó (vd. "không
      thêm nút màu mới ngoài thang `--vt-*`; không dùng gradient tím").

### B. Bám design system (token `--vt-*` của Đợt 0)

- [ ] **B1 — Chỉ dùng token, không dùng hex thô:** màu chữ/nền/viền của
      HUD, nút, banner, màn kết quả phải qua `--vt-primary`,
      `--vt-success`, `--vt-warning`, `--vt-teal`, `--vt-*-soft`…; không
      thêm mã hex mới vào CSS của Đợt 2 (trừ màu đã hiệu chuẩn trong vùng
      đo — xem 1.1).
- [ ] **B2 — Thang spacing có sẵn, không bịa số:** gap/padding của chrome
      chỉ dùng `--vt-gap-xs: 6px`, `--vt-gap-sm: 8px`, `--vt-gap-md: 12px`,
      `--vt-gap-lg: 20px` (đã có trong `css/style.css` L91–94). Cấm
      `padding: 13px`, `margin-top: 2.3rem` và các giá trị lẻ tương tự.
- [ ] **B3 — Bo góc nhất quán theo hệ:** dùng bán kính đã có trong
      `.vt-*`; không bo `rounded-2xl` tràn lan, không tự thêm kiểu bo mới.
- [ ] **B4 — Kiểu chữ đúng tầng:** 1 `h1` mỗi màn, không nhảy cấp heading
      (h1 → h2 → h3), không dùng style heading cho nội dung không phải
      heading (vd. nhãn nút, chip trạng thái).
- [ ] **B5 — Không "AI aesthetic":** không gradient tím/indigo làm nền,
      không gradient nặng, không padding phình đều mọi chỗ, không lưới
      card mẫu, không đổ bóng nặng, không chữ placeholder giả (dùng nội
      dung thật của phòng khám: tên test, LogMAR, OD/OS).
- [ ] **B6 — Màu không bao giờ là tín hiệu duy nhất:** mọi trạng thái
      (đã lưu / chưa lưu / lỗi / đang đo) phải có **chữ và/hoặc icon** đi
      kèm, không chỉ đổi màu. (Đây chính là vá P0-1: cấm "nháy xanh báo
      lưu giả" — trạng thái lưu phải là text `Đã lưu ✓` hoặc banner mở
      phiên + nút `Lưu kết quả`.)

### C. WCAG 2.1 AA — bàn phím, focus, ARIA (áp cho HUD + thanh công cụ + màn kết quả Đợt 2)

- [ ] **C1 — Mọi điều khiển đều tới được bằng bàn phím:** Tab đi hết các
      nút của HUD/thanh công cụ/màn kết quả; không có nút nào chỉ bấm
      được bằng chuột/chạm. Kiểm chứng bằng smoke check Tab-through.
- [ ] **C2 — Dùng `<button>` thật:** không dùng `<div role="button">`
      cho nút mới; nếu code cũ có, không đổi trong Đợt 2 trừ khi nút đó
      thuộc phạm vi sửa.
- [ ] **C3 — Nút chỉ có icon phải có `aria-label`:** vd. nút đảo ký tự,
      nút ẩn/hiện pad, nút đóng — icon không tự nói được tên.
- [ ] **C4 — Focus đi theo nội dung:** mở dialog/màn kết quả thì focus
      chuyển vào trong đó; đóng thì focus trở về nút đã mở. Dialog giữ
      focus bên trong khi mở (focus trap) — khớp hành vi `showGlobalDialog`
      đã chuẩn hóa ở Đợt 1.
- [ ] **C5 — Menu/dialog/tab/listbox theo đúng mẫu WAI-ARIA APG:** áp cho
      `.vt-segmented` chọn mắt OD | OS | OU và mọi dialog mới trong Đợt 2.
- [ ] **C6 — Tương phản chữ/điều khiển:** chữ thường ≥4.5:1, chữ lớn
      ≥3:1 — đo trên HUD/nút/banner/màn kết quả (không đo optotype, xem
      1.1). Đo bằng công cụ sẵn có của trình duyệt, ghi số đo vào báo cáo.

### D. Trạng thái — không màn hình trắng, không trạng thái câm

- [ ] **D1 — Chưa mở phiên khám:** module hiện `.vt-no-session-banner`
      (helper `renderNoSessionBanner` của Đợt 0) thay vì màn trắng hoặc nút
      Lưu bấm được nhưng không lưu đâu.
- [ ] **D2 — Đang tải:** vào module/kết quả không bao giờ hiện màn trắng;
      hiện `.vt-intro` / banner / dòng trạng thái trong lúc chờ (vd. đang
      nạp ảnh đĩa, đang khởi tạo Auto VA).
- [ ] **D3 — Lỗi có đường ra:** lỗi (vd. không lưu được, Remote mất kết
      nối) hiện `role="status"` + nội dung lỗi + nút hành động (Thử lại /
      Mở phiên), không chỉ đổi màu đỏ.
- [ ] **D4 — Màn kết quả Auto VA đầy đủ:** có `Làm lại`, trạng thái
      `Đã lưu ✓` hoặc banner mở phiên + `Lưu kết quả` — không còn màn cụt
      2 dòng như trước.

### E. Responsive

- [ ] **E1 — Cổng chính giữ nguyên:** 1920×1080 và 390×844, chụp ảnh cả
      hai cỡ cho header/HUD/màn kết quả/pad cảm ứng của từng module Đợt 2.
- [ ] **E2 — Spot-check 320px (MỚI so với plan Neon):** thanh công cụ
      của ETDRS/Snellen/unified không tràn ngang ở 320px (điện thoại nhỏ
      nhất); chỉ cần check thanh công cụ, không cần full màn.
- [ ] **E3 — Mobile-first trong code mới:** CSS mới viết cho 390 trước
      rồi mở rộng lên 1920, không viết cho desktop rồi vá mobile sau.
- [ ] **E4 — Pad cảm ứng Auto VA:** 4 nút mũi tên ≥52×52 px ở đáy, ẩn/
      hiện gọn, **không che chữ E**; kiểm chứng bằng smoke check + ảnh
      390px.
- [ ] **E5 — Chip khoảng cách có khoảng an toàn:** HUD mới không bị chip
      `#distance-indicator` đè lên ở 390px (P0-4 còn lại cho Đợt 2–3, nhưng
      riêng vùng HUD Đợt 2 sửa thì phải chừa chỗ).

### F. Cổng kiểm chứng (Verification gate — theo tool sẵn có của dự án)

- [ ] **F1 — `npm run test:unit` xanh** (D-15 10/10 + HRR 27/27).
- [ ] **F2 — `npm run test:ui` 100% PASS local + dev**, gồm check mới
      Đợt 2 (màn kết quả Auto VA, pad cảm ứng, xác nhận đổi mắt khi chưa
      lưu, chip không đè HUD) và giữ nguyên mọi check ETDRS/Snellen/
      unified cũ.
- [ ] **F3 — `npm run audit:ui` 0 lỗi console nghiêm trọng**, local + dev.
- [ ] **F4 — Không console error khi render** từng module Đợt 2 ở cả hai
      viewport.
- [ ] **F5 — Ảnh chụp 1920 + 390** cho từng module, đặt trong
      `tests/artifacts/design-d2-*.png`, bạn duyệt bằng mắt trước khi
      commit.
- [ ] **F6 — Mục không chạy được phải khai:** axe-core chưa cài nên check
      "không có cảnh báo axe" ghi là **không chạy được**; kiểm tra screen
      reader thật cũng ghi là **không chạy được** (chỉ làm Tab-through +
      focus + aria-label qua Playwright). Không bịa kết quả.

### G. Red flags — gặp 1 cái là dừng, sửa trước khi báo xong

- [ ] **G1 — Inline style mới trong chrome giao diện** (CSS phải vào
      `css/ui_kit.css` / `css/style.css` hoặc class `.vt-*`; ngoại lệ duy
      nhất: giá trị đo đã hiệu chuẩn trong vùng quang học).
- [ ] **G2 — Giá trị px lẻ trong chrome** (xem B2).
- [ ] **G3 — Thiếu trạng thái** (màn nào không có loading/empty/error/
      no-session theo A3).
- [ ] **G4 — Không test bàn phím** cho điều khiển mới (xem C1).
- [ ] **G5 — Màu là tín hiệu duy nhất** (xem B6).
- [ ] **G6 — Khối code UI mới >200 dòng trong một module** → tách helper
      nhỏ sang `js/ui_helpers.js` hoặc class sang `css/ui_kit.css`; không
      refactor module cũ chỉ vì dài trong Đợt 2.
- [ ] **G7 — "AI look" lọt vào** (xem B5).

## 3. Cách gài vào task Đợt 2

1. Khi viết task JSON `vision-design-w2-001.json`, dán nguyên mục 2 (A–G)
   vào prompt, kèm câu: "Checklist này là yêu cầu nghiệm thu bổ sung,
   đứng sau plan Neon và sau luật miễn trừ lâm sàng ở mục 1.1 — mâu thuẫn
   thì luật lâm sàng thắng, ghi lý do vào báo cáo."
2. Worker báo cáo cuối task phải có bảng từng mục A1–G7: pass/fail/không
   áp dụng (kèm lý do).
3. Muse kiểm chứng độc lập: chạy lại F1–F3, xem ảnh F5, Tab-through C1
   trên dev, rồi mới commit.

## 4. Nguồn và giấy phép

- Gốc: `frontend-ui-engineering`, Addy Osmani, MIT — dùng tự do, ghi nguồn.
- File này là bản chuyển đổi, không phải bản sao: đã bỏ phần React/TSX/
  Tailwind, đã thêm miễn trừ lâm sàng + cổng kiểm chứng của dự án.

## 5. Phần đã bỏ khỏi skill gốc (và lý do)

| Phần gốc | Lý do bỏ |
|---|---|
| Cấu trúc file `src/components/TaskList/TaskList.tsx`, colocate test/story/hook | App không có build step, module là file JS đơn trong `modules/`; không đổi cấu trúc thư mục trong Đợt 2 |
| Component patterns React (composition `<Card>`, `useState`, Context, Zustand, React Query) | Không dùng React; state của app là `window.__*` + UniversalInput + Firestore mirror |
| Tailwind responsive (`sm:grid-cols-2`, `lg:grid-cols-3`) | Không dùng Tailwind; responsive bằng media query `≤900px`/`≤600px` sẵn có |
| Storybook | Không có trong dự án |
| Skeleton loading React + optimistic updates (React Query) | Không có data fetching kiểu đó; thay bằng D2 (không màn trắng, hiện intro/banner/trạng thái) |
| `references/shared/accessibility-checklist.md` | Chưa kéo về; checklist ở mục 2 đã lấy phần lõi WCAG từ SKILL.md |

## 6. Lịch sử

- 10/12/2026: chuyển đổi từ SKILL.md gốc (đọc toàn văn qua alyn.dev),
  đối chiếu plan Neon §Đợt 2 + token `--vt-*` thật trong repo
  (`--vt-gap-xs/sm/md/lg`, `--vt-primary/success/warning/teal`).
