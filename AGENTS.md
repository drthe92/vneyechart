# AGENTS.md — Vision Therapy WebApp

> Webapp tĩnh (vanilla JS/ES modules) cho đo thị lực và huấn luyện thị giác.
> Offline-first, chạy trên trình duyệt. Production: GitHub Pages phục vụ từ
> repo root, domain riêng `app.matcauvong.com` (file `CNAME`).

## Lệnh chuẩn

```sh
npm run serve       # http://localhost:8080
npm run test:ui     # smoke 316 check, artifact tests/artifacts/ui-smoke.png
npm run audit:ui    # audit 28 bài + 13 game + 33 asset + 3 viewport + 1 regression + z-index
```

Trên server headless thiếu `libglib-2.0.so.0`, chạy kèm:

```sh
export LD_LIBRARY_PATH=/tmp/opencode/pw/libs/usr/lib/x86_64-linux-gnu
export FONTCONFIG_PATH=/tmp/opencode/pw/libs/etc/fonts
export FONTCONFIG_FILE=/tmp/opencode/pw/libs/etc/fonts/fonts.conf
npm run test:ui
npm run audit:ui
```

Thiếu `FONTCONFIG_*` thì chữ/số trên canvas và panel info có thể biến mất —
đừng kết luận UI hỏng khi chưa bật fontconfig.

## Deploy

- Production là **GitHub Pages**, phục vụ trực tiếp từ nhánh `main` (repo root);
  `CNAME` = `app.matcauvong.com`. Push lên `main` = deploy.
- `firebase.json` chỉ còn dùng cho Firestore rules (`firestore.rules`). Phần
  `hosting.headers` KHÔNG có hiệu lực trên production GitHub Pages — đừng dựa
  vào nó để đặt cache/security header.
- Service Worker và manifest dùng đường dẫn tuyệt đối (`/sw.js`,
  `/manifest.json`) → phải host ở domain root, không sub-path.
- Đổi/thêm/xóa file tĩnh trong release → chạy `npm run sw:gen` (sinh lại
  `sw-precache.js`, stamp `SW_BUILD` trong `sw.js`, cập nhật `version.json`).
  `npm run sw:check` phải sạch trước khi release.

## Cổng bắt buộc

- **Không commit** nếu `npm run test:ui` FAIL.
- Thay đổi UI phải kèm artifact + flow đã kiểm; không nhận "đã xong" bằng lời.
- Trước release/deploy: chạy `npm run audit:ui`, không được có lỗi nghiêm trọng.
- Thay đổi layout/màu/module: kiểm thêm viewport 390×844.
- Flow mới chưa có test → thêm test vào `tests/run-ui-smoke.js`.
- **Không sửa test để pass.** Sửa app; nếu test sai, sửa test có lý do và ghi rõ.
- Không thêm `z-index` số cứng mới trong `css/*.css` — dùng token `--z-*`;
  `audit:ui` chặn giá trị cứng mới ngoài baseline.

## Vùng cấm sửa (cần duyệt riêng)

Các vùng dưới đây ảnh hưởng độ chính xác lâm sàng hoặc dữ liệu bệnh án. Chỉ sửa
khi được duyệt riêng; báo cáo phải nêu lý do + cách kiểm chứng.

- **Màu/kích thước optotype + công thức hiệu chuẩn px/mm**: `js/calibration.js`
  (`getOptotypeSize()`, `getValidPxPerMm()`, `DisplayCalibrator`) và nơi tính cỡ
  hiển thị `modules/va_chart_unified.js` (nguyên tắc kích thước tuyệt đối theo
  hiệu chuẩn). Các chart dùng chung công thức này (`modules/snellen_chart.js`,
  `modules/etdrs_chart.js`, `modules/auto_*_va.js`) cũng không được đổi cỡ/màu.
- **`modules/maddox_grid_module.js`** — thang tiếp tuyến, tính AC/A.
- **Thang `--z-*` và token giao diện**: `css/style.css` (`:root` đầu file) và
  `css/ui_kit.css` (`--vt-*`, `--z-*`). Không có `tokens.css`.
- **Schema EMR/Outbox**: `js/offline_sync_queue.js` (collection `Patients` /
  `Sessions`, outbox trong localStorage).
- **Giao thức Remote**: `js/remote_client.js`, `js/remote_host.js`,
  `js/remote_protocol.js`, relay `tools/lan-relay/lan-relay.py`.

## Baseline & regression

- Chạy test trước khi sửa nếu có thể; ghi lại PASS/FAIL gốc.
- Baseline đã FAIL thì không được báo là regression của thay đổi mới.
- Không commit/discard file đang sửa dở của người khác.

## An toàn dữ liệu

- Không test/ghi dữ liệu production; không dùng dữ liệu bệnh nhân thật.
- `audit:ui` chặn Firebase để tránh ghi dữ liệu thật — không bỏ chặn.
- Không xóa `localStorage` chứa phiên khám/bệnh án khi chưa hỏi.
- Không đưa PHI ra khỏi máy; không gửi lên dịch vụ ngoài.

## Quy ước code

- Vanilla JS ES modules, không thêm framework/dependency nếu không cần.
- Giữ dynamic import và global event delegation hiện có.
- Selector test ưu tiên `[data-test="..."]`, `#id`, class có nghĩa.
- UI tiếng Việt; comment code ngắn, rõ; không thêm log rác vào production.
- Không force-push, không rewrite lịch sử.

## Giao việc & thay đổi lớn

- Trước khi sửa file lớn hoặc hàm dùng chung, grep rà các điểm mù của AST:
  `window.*` (global ngầm), DOM ID, localStorage key, CSS class. Không có
  type-checker bắt các ràng buộc này.
- Xong một nhiệm vụ lớn đã kiểm chứng thì push (qua hook pre-push) trước khi
  bắt đầu nhiệm vụ kế tiếp — tránh gộp nhiều thay đổi khó truy vết.
- Test đỏ: sửa app trước. Chỉ sửa test khi test sai thật, và ghi lý do rõ trong
  commit message. Không nới assertion/giảm check để cho xanh.

## Git hooks

- Bật một lần: `./scripts/setup-hooks.sh` (đặt `core.hooksPath=.githooks`).
- `pre-commit`: staged files chạm UI/test → `npm run test:ui`; FAIL thì chặn commit.
- `pre-push`: có thay đổi UI/test so với upstream → `npm run audit:ui`; FAIL thì chặn push.
- Khẩn cấp: `git commit --no-verify` / `git push --no-verify`; ghi lý do.
- Hook là enforcement; skill `ui-verify` là hướng dẫn. Không thay thế nhau.

## Skill

- `.opencode/skills/ui-verify/SKILL.md` — chạy trước khi báo xong/commit UI.
