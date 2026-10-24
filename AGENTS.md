# AGENTS.md — Vision Therapy WebApp

> Webapp tĩnh (vanilla JS/ES modules) cho đo thị lực và huấn luyện thị giác.
> Offline-first, chạy trên trình duyệt, deploy Firebase Hosting.

## Lệnh chuẩn

```sh
npm run serve       # http://localhost:8080
npm run test:ui     # smoke 7 check, artifact tests/artifacts/ui-smoke.png
npm run audit:ui    # audit 32 bài + 13 game + asset + responsive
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

## Cổng bắt buộc

- **Không commit** nếu `npm run test:ui` FAIL.
- Thay đổi UI phải kèm artifact + flow đã kiểm; không nhận "đã xong" bằng lời.
- Trước release/deploy: chạy `npm run audit:ui`, không được có lỗi nghiêm trọng.
- Thay đổi layout/màu/module: kiểm thêm viewport 390×844.
- Flow mới chưa có test → thêm test vào `tests/run-ui-smoke.js`.
- **Không sửa test để pass.** Sửa app; nếu test sai, sửa test có lý do và ghi rõ.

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

## Git hooks

- Bật một lần: `./scripts/setup-hooks.sh` (đặt `core.hooksPath=.githooks`).
- `pre-commit`: staged files chạm UI/test → `npm run test:ui`; FAIL thì chặn commit.
- `pre-push`: có thay đổi UI/test so với upstream → `npm run audit:ui`; FAIL thì chặn push.
- Khẩn cấp: `git commit --no-verify` / `git push --no-verify`; ghi lý do.
- Hook là enforcement; skill `ui-verify` là hướng dẫn. Không thay thế nhau.

## Skill

- `.opencode/skills/ui-verify/SKILL.md` — chạy trước khi báo xong/commit UI.
