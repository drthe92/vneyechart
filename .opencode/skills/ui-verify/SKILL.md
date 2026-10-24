---
name: UI Verify (Vision Therapy)
description: >-
  Dùng trước khi báo "xong" hoặc commit bất kỳ thay đổi UI nào trong
  vision-therapy-webapp: chạy Playwright smoke, đọc artifact, kiểm console và
  responsive, chỉ PASS khi có bằng chứng. Không dùng cho thay đổi chỉ doc, hoặc
  kiểm màu/kính lâm sàng (cần người đeo kính).
---

# UI Verify — Vision Therapy

Cổng kiểm chứng cho webapp tĩnh `vision-therapy-webapp`. Mục tiêu không phải
"chạy test cho có", mà là **không được tuyên bố xong khi chưa có bằng chứng**.

## Khi nào dùng

- Sửa `index.html`, `css/`, `js/`, `modules/`, `sw.js`, `manifest.json`.
- Trước khi commit hoặc trước khi báo "đã sửa xong".
- Trước khi deploy Firebase Hosting / cập nhật bản production.
- Sau khi merge hoặc pull thay đổi UI từ người khác.

## Không dùng khi

- Chỉ sửa `README.md`, `docs/`, `PLAN.md` — không chạm UI.
- Thay đổi nội dung y khoa không ảnh hưởng giao diện.
- Kiểm tra màu sắc/kính lâm sàng: Playwright không thay được người đeo kính;
  ghi rõ "cần kiểm thủ công" thay vì coi test PASS là đủ.

## Đầu vào cần biết trước khi chạy

1. **Flow vừa thay đổi** (ví dụ: menu remote, calibration gate, workspace Huấn luyện).
2. **Phạm vi**: chỉ CSS/text, hay có layout/màu/module?
3. **Có chạm Firebase/auth không?**
4. **Baseline**: trước khi sửa, repo đang PASS hay FAIL?

Nếu chưa biết baseline, chạy test trên trạng thái hiện tại và ghi lại trước khi
kết luận bất cứ điều gì.

## Quy trình

### 1. Chuẩn bị

```sh
npm install --include=dev --no-package-lock
npx playwright install chromium
```

Nếu máy thiếu thư viện hệ thống: `npx playwright install --with-deps chromium`.

Trên server headless đã chuẩn bị sẵn libs/fonts, dùng:

```sh
export LD_LIBRARY_PATH=/tmp/opencode/pw/libs/usr/lib/x86_64-linux-gnu
export FONTCONFIG_PATH=/tmp/opencode/pw/libs/etc/fonts
export FONTCONFIG_FILE=/tmp/opencode/pw/libs/etc/fonts/fonts.conf
```

Thiếu `FONTCONFIG_*` thì chữ/số trên canvas và panel info có thể biến mất, tạo
false alarm "UI hỏng" dù app bình thường.

### 2. Quick gate — mọi thay đổi UI

```sh
npm run test:ui
```

- Exit 0 + tất cả check PASS → tiếp bước 3.
- FAIL → mở `tests/artifacts/ui-smoke.png`, đọc check fail, sửa app, chạy lại.
- **Không sửa test để pass.** Nếu test sai, sửa test có lý do và ghi rõ.

### 3. Full gate — layout, màu, module, trước release

```sh
npm run audit:ui
```

Đọc `tests/artifacts/audit-report.json`:

| Khối | Cần xem |
|---|---|
| `diagnostics` | 32 bài test có render + phím remote đúng |
| `therapy` | 13 game trị liệu vào lobby + canvas |
| `assets` | ảnh/font/asset tĩnh không 404 |
| `responsive` | 1280, 1920, 390×844 không tràn ngang |
| `regressions` | flow Maddox đóng/mở đúng |
| `console` | không lỗi nghiêm trọng |

### 4. Mobile

Viewport 390×844, mở đúng flow vừa sửa, chụp ảnh. Kiểm:

- không tràn ngang,
- nút/remote vẫn bấm được,
- dialog/gate không che nội dung.

### 5. Firebase / auth

- Chỉ test trên staging hoặc local.
- Không test production, không ghi dữ liệu bệnh nhân thật.
- `audit:ui` đã chặn Firebase để không ghi dữ liệu thật; đừng bỏ chặn.

### 6. Báo cáo

Trả lời theo mẫu:

```text
FLOW: <tên flow>
BASELINE: <PASS/FAIL + artifact cũ>
AFTER: <PASS/FAIL từng check>
ARTIFACT: tests/artifacts/ui-smoke.png, tests/artifacts/audit-report.json
RỦI RO CÒN LẠI: <...>
KẾT LUẬN: PASS / FAIL / PASS CÓ ĐIỀU KIỆN
```

## Tiêu chí PASS

- `npm run test:ui` exit 0, **tất cả** check PASS.
- `npm run audit:ui` exit 0 nếu có chạy full gate.
- 0 lỗi console nghiêm trọng (đã lọc các cảnh báo Firebase/deprecation đã biết).
- Artifact tồn tại và đúng flow vừa sửa.
- Flow mới chưa có test → đã thêm test vào `tests/run-ui-smoke.js`.
- Baseline đã FAIL thì **không** được nhận là regression của thay đổi mới; phải
  nói rõ "lỗi có sẵn".

## Bẫy thường gặp

| Bẫy | Xử lý |
|---|---|
| Thiếu Chromium | `npx playwright install chromium` |
| Chromium lỗi `libglib-2.0.so.0` trên server headless | Dùng libs đã chuẩn bị: `LD_LIBRARY_PATH=/tmp/opencode/pw/libs/usr/lib/x86_64-linux-gnu npm run test:ui` (nếu `/tmp` bị xóa thì cài lại deps) |
| Chữ/số biến mất, `innerText` rỗng, panel bị co | Thiếu fontconfig: thêm `FONTCONFIG_PATH=/tmp/opencode/pw/libs/etc/fonts` và `FONTCONFIG_FILE=/tmp/opencode/pw/libs/etc/fonts/fonts.conf` |
| Cổng bận / nhầm server khác | `TEST_PORT=<port>` hoặc `TEST_BASE_URL=...` |
| Animation chưa xong | `waitForTimeout` sau thao tác animate/fullscreen |
| Firebase/network flaky | Tách test riêng; không làm hỏng bộ chính |
| Test pass nhưng UI sai | Chụp ảnh + kiểm mobile; test không thay mắt người |
| Repo có file sửa dở | Không commit/discard; chỉ chạy test và ghi baseline |
| `astigmatism` báo `adv=false` | Module `customControls` dùng ←/→ để xoay dial, không tăng step. Kiểm phản hồi qua `.astig-info`/board, đừng sửa app theo oracle cũ |

## Tham chiếu

- `tests/README.md` — cách chạy, selector ổn định, test nào cần người kiểm.
- `AGENTS.md` — luật bất biến của repo.
- `tests/run-ui-smoke.js` — 7 check nhanh.
- `tests/audit-all.js` — audit 32 bài + 13 game + asset + responsive.
