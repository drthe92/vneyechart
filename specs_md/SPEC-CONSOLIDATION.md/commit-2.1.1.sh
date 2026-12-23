#!/bin/bash
# Commit 2.1.1 — remote M1 bang dien thoai + fix-001 (Muse's commit step). Run on dell5468.
set -e
cd /home/thebom/vision-therapy-webapp

echo "== git identity =="
git config user.name; git config user.email

echo "== version check (da 2.1.1 / cache v11 tu task build) =="
grep '"version"' package.json
grep -n "vision-emr-cache-v" sw.js | head -n 1

echo "== PLAN.md header =="
python3 - <<'PYEOF'
lines = open('PLAN.md').read().splitlines(True)
header = "> **Cập nhật 2026-12-04 (v2.1.1):** Remote M1 (Hứng hạt) bằng điện thoại: bảng giám sát + tạm dừng/tắt tiếng/dừng-lưu, mirror throttle 1000ms, không kéo paddle. Fix-001 sau review Hydrogen (BLOCK): sảnh Huấn luyện/M2–M13 không còn fallback về ETDRS, _notifyMirror({immediate}) để gameOver không bị nuốt khi đạt 30 điểm, thoát M1 về Lobby cập nhật mirror, MUTE khi gameOver trả ok:false, banner sảnh/bài chưa hỗ trợ. Rules đã publish 04/12 (thêm PAUSE/MUTE/STOP_AND_SAVE). test:ui 64/64 PASS (local + dev.matcauvong.com), audit:ui xanh toàn bộ.\n\n"
if 'v2.1.1' not in lines[2]:
    lines.insert(2, header)
open('PLAN.md', 'w').writelines(lines)
print('PLAN.md updated')
PYEOF

echo "== status =="
git status --short

echo "== add v2.1.1 files only (NOT specs_md/, NOT commit-*.sh) =="
git add PLAN.md package.json sw.js firestore.rules index.html \
  css/remote.css remote.html \
  js/remote_client.js js/remote_host.js js/remote_protocol.js \
  modules/anti_suppression_catch.js modules/therapeutic_menu_controller.js \
  tests/audit-all.js tests/run-ui-smoke.js
git status --short

echo "== commit (pre-commit hook chay test:ui) =="
git commit -m "v2.1.1: remote M1 bang dien thoai (giam sat + pause/mute/stop-save)

- Remote M1: getMirrorState/handleRemoteCommand (PAUSE/MUTE/
  STOP_AND_SAVE, STOP qua _endGame -> finishSession/EMR dung 1 lan),
  mirror throttle >=1000ms tren su kien roi rac, khong keo paddle;
  routing qua therapeuticMenu.currentGame (state.currentTest khong
  bao gio la 'catch'); lenh moi them vao whitelist firestore.rules
- Fix-001 (sau Hydrogen review BLOCK): therapeutic khong fallback
  getTestId()/getModule() (tra game hien tai hoac null), chi goi
  thang handleRemoteCommand khi workspace === 'therapeutic' (bo
  || input.isSuspended), khoa #eye-seg/#lens-seg theo !supported,
  banner sanh Huan luyen/bai chua ho tro; _notifyMirror({immediate})
  cho _endGame/_setPaused/_setMuted (gameOver khong bi nuot khi dat
  30 diem), stopCurrentGame publish mirror, MUTE khi gameOver tra
  {ok:false}; 7 check moi + TEST_CACHE_BUST=1 cho test dev (CDN
  cache 4h)
- Rules Firestore publish 04/12 (them PAUSE/MUTE/STOP_AND_SAVE)
- Kiem chung: test:ui 64/64 PASS (local + dev.matcauvong.com),
  audit:ui xanh toan bo; Hydrogen review BLOCK da sua het P0+P1+P2"

echo "== log =="
git log --oneline -2
git status --short
