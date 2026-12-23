# SPEC v2.1.0 — REMOTE ĐIỀU KHIỂN BẰNG ĐIỆN THOẠI (DRAFT)
# Soạn: Muse, 30/11/2026, từ thiết kế kiến trúc của Neon (log:
# ~/workspace/agy-reviews/v2.1-remote-neon.log, AGY_EXIT:0, 16:30).
# Trình bác sĩ chốt 4 quyết định ở mục 9 — ĐÃ CHỐT HẾT 30/11 20:14, giao OpenCode làm
# (task vision-remote-v2.1-001).

## 0. Bối cảnh
- v2.0.0 đã commit (eb0cb51): pilot ETDRS + M1, test:ui 37/37, audit xanh.
- Yêu cầu bác sĩ 30/11: điện thoại bất kỳ, quét QR rồi remote. Trên điện thoại vừa
  điều khiển, vừa lưu kết quả, vừa xem được hàng thị lực đang hiển thị. Lý do chính:
  người khám xem được hàng chữ đang hiển thị trên điện thoại, đỡ phải quay đầu.
- Ràng buộc: app static (Firebase Hosting prod; dev là python http.server) — KHÔNG
  có server WebSocket thô. Dùng **Firestore realtime listeners làm kênh tín hiệu**.
  Không đổi màu/kích thước optotype. Không phá offline-first EMR. Không dịch vụ trả phí.

## 1. Luồng end-to-end
1. **Tạo room (Host — màn chính)**: bác sĩ bấm nút "Remote QR" trên `#sidebar-header`.
   Host đảm bảo có `auth.currentUser.uid` (anonymous), sinh `roomId` + `pairSecret`,
   tạo doc `RemoteRooms/{roomId}` (`status: 'waiting'`), render QR offline chứa URL
   `https://<origin>/remote.html#r=<roomId>&k=<pairSecret>` (fragment `#`, KHÔNG query
   `?` — secret không lọt vào log/Referer), mở `onSnapshot` trên `joinRequests`.
2. **Quét QR & xin ghép (Remote — điện thoại)**: mở `remote.html`, tự
   `signInAnonymously()` (KHÔNG gọi `enablePersistence()` — tránh hàng đợi lệnh cũ
   phát lại sau khi mất mạng), ghi 1 doc vào `joinRequests/{remoteUid}` kèm
   `secret: k` + `deviceLabel` ngắn (vd "Safari · iPhone").
3. **Xác nhận ghép**: Host thấy `joinRequests` → dialog xác nhận (`window.showGlobalConfirm`,
   main.js:459-515) → bác sĩ bấm "Chấp nhận" → Host cập nhật `remoteUid`,
   `status: 'paired'`, `mirror` hiện tại, bắt đầu `onSnapshot` trên `commands`.
   Remote lắng nghe `onSnapshot` trên `RemoteRooms/{roomId}` để nhận `mirror`.
4. **Gửi lệnh → thực thi qua UniversalInput**: điện thoại `add()` 1 doc vào `commands`
   (`seq`, `type`, `payload`, `createdAt`). Host nhận snapshot → lọc trùng
   (`seq > lastProcessedSeq`, bỏ lệnh cũ >15s) → gọi cửa công khai mới
   `universalInput.inject(action, detail)` (controller.js:557-571, `detail.source =
   'phone-remote'`). Lệnh điều hướng (`NEXT/PREV/SHUFFLE/BACK`) đi vào luồng
   `app:next|prev|shuffle|back` hiện có (main.js:1827-1830). Lệnh chuyên biệt module
   (ETDRS chấm chữ, đổi mắt/kính, lưu) cũng qua `inject()` để tôn trọng `isSuspended`
   và ghi log thống nhất. Lệnh Lưu luôn thực thi 100% ở Host (EMR localStorage +
   Firestore `Patients/.../Sessions`).
5. **Mirror ngược**: sau khi module cập nhật state, Host gọi `remoteHost.publishMirror(state)`
   → `update({ mirror, lastAckSeq, lastResult, hostUpdatedAt })` trên `RemoteRooms/{roomId}`.
   Điện thoại nhận qua `onSnapshot` và vẽ lại.

## 2. Firestore schema (tuyệt đối KHÔNG chứa PHI — không tên/SĐT/năm sinh/patientId)
- `RemoteRooms/{roomId}`: `hostUid`, `remoteUid` (string|null), `pairSecret`,
  `status` (`waiting|paired|closed`), `createdAt` (serverTimestamp),
  `expiresAt` (now + 2 giờ, TTL), `hostHeartbeatAt` (cập nhật mỗi 30s khi paired),
  `lastAckSeq`, `lastResult` (`{seq, ok, message}` vd "Đã lưu OD 0.00"),
  `mirror` (object < 2KB).
- `RemoteRooms/{roomId}/joinRequests/{reqUid}`: `uid`, `secret`, `deviceLabel` (≤60 ký tự),
  `createdAt`, `expiresAt`.
- `RemoteRooms/{roomId}/commands/{cmdId}` (append-only — bấm nhanh 2 chữ sai liên tiếp
  không bị ghi đè mất lệnh): `seq`, `type` (enum whitelist), `payload` nhỏ,
  `senderUid`, `createdAt`, `expiresAt`.
- TTL: bật **Firestore Native TTL Policy** (miễn phí, trên Console) cho field `expiresAt`
  ở 3 collection/subcollection group; Rules chặn tức thì `request.time < expiresAt`;
  Host đóng room thì set `status: 'closed'`, `remoteUid: null`, xóa `joinRequests`/
  `commands` trong batch (best-effort).

## 3. Bảo mật
- Sinh mã bằng `crypto.getRandomValues()`: `roomId` 8 ký tự Base32 bỏ ký tự dễ nhầm
  (40 bit ≈ 1.1×10^12 tổ hợp); `pairSecret` 16 ký tự Base32 (80 bit), chỉ trong fragment QR.
- Hết hạn: mặc định 2 giờ từ lúc tạo (hoặc 30 phút không có lệnh); QR chưa quét tự hết
  hiệu lực sau 5 phút nếu vẫn `waiting` (Host tự đóng/tạo lại khi mở modal).
- Thu hồi/kick: nút "Ngắt điện thoại" + "Đổi mã QR" trên màn chính. Bấm Ngắt → Host set
  `remoteUid: null`, `status: 'closed'` → Rules chặn mọi lệnh tiếp theo; điện thoại nhận
  `permission-denied` hoặc `status === 'closed'` → khóa giao diện, báo "Đã ngắt kết nối".
- Ẩn danh: tái dùng `signInAnonymously()` (firebase_config.js:25-27). Mỗi thiết bị có
  `request.auth.uid` riêng để Rules phân biệt `hostUid`/`remoteUid`.
- Sửa `firestore.rules` (giữ nguyên rules `Patients`/`Sessions`, chỉ bổ sung block
  `RemoteRooms` trước `match /{document=**}`): cấm `list`; `get` chỉ khi là host/remote
  + còn hạn; `create` chỉ host, `remoteUid == null`, `status == 'waiting'`,
  `pairSecret` dài 16–32, `expiresAt <= now + 4h`; `update/delete` chỉ host.
  `joinRequests create`: `uid == reqUid`, room `waiting` + còn hạn + `secret == pairSecret`.
  `commands create`: `uid == room.remoteUid`, `status == 'paired'`, còn hạn, `type`
  trong whitelist, payload giới hạn; `update: if false`.
- **Lưu ý ngoài phạm vi (Neon phát hiện, KHÔNG sửa ở v2.1)**: `firestore.rules:32` đang
  cho `Patients` đọc với mọi anonymous auth. App Check đang tắt (lỗi 400).
- **Bước tay của bác sĩ (OpenCode không làm được)**: publish `firestore.rules` bản mới
  lên Firebase Console + bật TTL Policy cho `expiresAt`.

## 4. Trang remote
- File mới: `remote.html` (mobile-first, `viewport`, chống double-tap zoom, không nạp
  sidebar/EMR/optotype SVG/Chart.js — tải nhẹ); `css/remote.css` (nút ≥48px, 390×844
  chuẩn); `js/remote_protocol.js` (hằng số lệnh, schema mirror, sinh mã Base32);
  `js/remote_host.js` (vòng đời room, modal QR, duyệt ghép, kick, nghe commands →
  `UniversalInput.inject()`, publish mirror, hỗ trợ transport mock cho test);
  `js/remote_client.js` (ghép phòng, gửi commands, render mirror ETDRS);
  `js/vendor/qrcode-generator.js` (Kazuhiko Arase, MIT, ~6KB, vanilla JS, xuất SVG,
  offline hoàn toàn — không gọi API QR ngoài, không rò URL room).
- QR mã hóa `${location.origin}/remote.html#r=<roomId>&k=<pairSecret>` — tự đúng cho
  prod, dev.matcauvong.com và LAN dev. Quét → mở thẳng trình duyệt, không cài app.
- Giao diện remote (ETDRS trước):
  - Thanh trạng thái: `● Đã kết nối` / `Mất kết nối — đang nối lại`, tên module đang mở,
    cảnh báo vàng nếu Host chưa mở phiên khám (`hasExamSession === false`), nút Ngắt.
  - Khung Mirror hàng hiện tại (nổi bật trên cùng): LogMAR hiện tại & LogMAR tạm tính
    (`1.1 − 0.02 × tổng đúng`), Hệ thập phân, `Dòng X/14`, **5 ô chữ Sloan lớn dễ bấm**
    (chữ sai tô đỏ/gạch chéo — chạm trực tiếp để chấm sai/bỏ sai, khớp `_toggleLetter`).
  - Hàng chấm nhanh `0`..`5` (hợp đồng phím 0–5, nút đang chọn tô xanh).
  - Điều hướng lớn (1 tay): `◀ Dòng trên (Lớn hơn)` (PREV), `▶ Dòng dưới (Nhỏ hơn)` (NEXT),
    `🔀 Đổi chữ` (SHUFFLE).
  - Chọn Mắt & Kính: segmented `OD|OS|OU` và `UCVA|BCVA|Kính lỗ` (đồng bộ `#etdrs-eye`,
    `#etdrs-lens`).
  - Nút `💾 Lưu kết quả` (kích hoạt `_saveScore()` trên Host — disable khi chưa chấm hoặc
    `saved === true`, nhãn `"Đã lưu ✓"`). Nếu đạt ngưỡng dừng (sai ≥ 2 chữ), banner đỏ
    nhắc lưu.
- M1 (phase 2 / v2.1.1): KHÔNG dùng Firestore để kéo thanh hứng 60fps (trễ 150–400ms
  làm game không chơi được). Remote chỉ là **bảng giám sát & điều khiển của bác sĩ**:
  `⏸ Tạm dừng / ▶ Tiếp tục`, `🔊/🔇`, `✖ Dừng & Lưu bài tập` (có xác nhận).

## 5. Mirror view
- Mỗi module lộ trạng thái qua method chuẩn optional `getMirrorState()` (KHÔNG lộ PHI).
- Chung (Host ghép thêm): `workspace`, `testId`, `label`, `hasExamSession`, `updatedAt`.
- ETDRS: `rowIndex` (0..13), `rowTotal` (14), `rowLogmar`, `letters` (5 ký tự đang hiển
  thị thực tế), `wrongIndices`, `correctCount`, `totalShown`, `totalCorrect`,
  `provisionalLogmar`, `provisionalDecimal`, `eye`, `lens`, `stopReached`, `saved`,
  `insufficientRow`, `demo`, `loadError`. Hook `notifyMirror()` tại 2 điểm duy nhất
  trong etdrs_chart.js: cuối `_updateScoreUI()` (:506) và khi đổi bài/cleanup (:587).
- M1 (sau): `level`, `weakEye`, `score`, `targetScore`, `hits`, `misses`,
  `completionRate`, `healthyContrastPct`, `dropsSpawned`, `maxDrops`, `elapsedSec`,
  `maxDurationSec`, `paused`, `countdownActive`, `muted`, `gameOver`. Giới hạn: KHÔNG
  ghi theo `requestAnimationFrame`; chỉ đẩy khi sự kiện rời rạc (hit/miss/pause/end)
  + throttle ≥ 1000ms.
- Cơ chế: `onSnapshot` trên **1 document duy nhất** `RemoteRooms/{roomId}` (payload
  < 1.5KB; ETDRS ~350 byte JSON). 1 lần `update({ mirror, lastAckSeq, lastResult,
  hostUpdatedAt })` = 1 write + 1 read, đồng bộ nguyên tử.
- Độ trễ: ETDRS **150–400ms** (bấm → màn chính đổi → mirror phản hồi) — đạt chuẩn lâm
  sàng vì nhịp đọc là 1–3 giây/chữ. UI điện thoại hiện "đang gửi" nhẹ và chỉ chốt
  trạng thái mới khi `lastAckSeq >= sentSeq`.

## 6. Ngắt kết nối
- Mất mạng giữa phiên: Host hoạt động 100% bình thường (bàn phím/chuột/GS10/lưu EMR
  localStorage + IndexedDB offline queue không ảnh hưởng); badge Remote trên Host
  chuyển vàng "Remote mất kết nối". Điện thoại: bắt event `offline` + kiểm tra
  `hostHeartbeatAt` (> 65s không cập nhật → cảnh báo "Màn chính mất tín hiệu"); khóa
  nút gửi lệnh khi `navigator.onLine === false`.
- Reconnect: Firestore SDK tự nối lại `onSnapshot`. Điện thoại tắt màn hình/F5:
  `remote.html` lưu `roomId` trong `sessionStorage`, mở lại tự đọc room — nếu
  `remoteUid === currentUser.uid` và chưa hết hạn thì **tự nối lại không cần quét QR**,
  nhận luôn `mirror` mới nhất. Host bỏ qua command cũ (`> 15s` hoặc `seq <= lastProcessedSeq`).
- Hết phiên khám: `doClearSession()` phát event `exam:session-ended`. **ĐÃ CHỐT
  30/11 20:14: giữ room sống qua nhiều bệnh nhân trong cùng ca khám** (chỉ cập nhật
  ngay `mirror.hasExamSession = false` và xóa trạng thái bài cũ). Room chỉ đóng khi
  bác sĩ bấm "Ngắt Remote", hết hạn 2 giờ (tự gia hạn tối đa 4 giờ nếu đang dùng),
  hoặc đóng tab Host.
- 2 điện thoại cùng lúc: **CHẶN (1 room = đúng 1 `remoteUid`)** — tránh 2 người cùng bấm
  gây nhảy hàng/chấm nhầm. Room đã `paired` thì Rules chặn `joinRequests` mới. Đổi điện
  thoại: bác sĩ bấm "Đổi điện thoại / Tạo QR mới" → Host thu hồi `remoteUid` cũ, tạo
  room/QR mới.

## 7. Phạm vi v2.1
- **ĐÃ CHỐT 30/11 20:14: ETDRS trước trong v2.1.0; M1 sang v2.1.1/v2.2** — nhu cầu cốt
  lõi bác sĩ nêu là xem hàng chữ ETDRS; M1 remote chỉ giám sát/pause, giá trị thấp hơn.
  Kiến trúc `getMirrorState()` + `handleRemoteCommand()` thiết kế mở theo `testId`
  nên thêm M1 sau chỉ ~40 dòng/module.
- Version bump: `package.json` 2.0.0 → 2.1.0; `sw.js` cache v9 → v10; bổ sung file mới
  (`/remote.html`, `/css/remote.css`, `/js/remote_protocol.js`, `/js/remote_host.js`,
  `/js/remote_client.js`, `/js/vendor/qrcode-generator.js`) + vá thiếu
  `firebase-auth-compat.js` vào `urlsToCache`.
- File tạo mới (6): `remote.html`, `css/remote.css`, `js/remote_protocol.js`,
  `js/remote_host.js`, `js/remote_client.js`, `js/vendor/qrcode-generator.js`.
- File chỉnh sửa (8): `firestore.rules` (block RemoteRooms — phải publish lên Console),
  `js/controller.js` (thêm `inject(action, detail)` qua `_emit()`, tôn trọng `isSuspended`),
  `js/main.js` (khởi tạo `RemoteHost`, nút QR trên `#sidebar-header`, phát mirror khi
  `loadTest`/`renderStep`/`toggleWorkspace`), `index.html` (nút `#remote-qr-btn` +
  badge trạng thái), `modules/etdrs_chart.js` (`getMirrorState()`,
  `handleRemoteCommand(cmd)`, hook `_updateScoreUI()`/`cleanup()`),
  `js/exam_session_manager.js` (phát `exam:session-started`/`exam:session-ended`,
  không đụng logic lưu EMR), `sw.js` (v10 + file mới + `firebase-auth-compat.js`),
  `package.json` & `tests/run-ui-smoke.js` (version 2.1.0 + bộ test Remote).

## 8. Kiểm chứng
- Smoke test mới trong `tests/run-ui-smoke.js` (không cần điện thoại thật; giữ chặn
  Firebase như hiện tại): 2 tab Playwright trong cùng `BrowserContext` (Tab 1:
  `index.html` 1600×900, Tab 2: `remote.html` 390×844) nối qua **In-Memory Firestore
  Stub** (mô phỏng collection/doc/set/update/add/onSnapshot + `BroadcastChannel`
  trong cùng origin, theo pattern stub `window.db` đã có).
  1. QR & Pairing: Host bấm Remote → sinh SVG QR + URL `#r=...&k=...`; Tab 2 mở URL →
     Host hiện dialog duyệt → Chấp nhận → cả 2 tab "Đã kết nối".
  2. Mirror đồng bộ: Tab 2 hiện đúng `Dòng X/14`, đúng 5 ký tự Sloan trên Tab 1,
     **không chứa PHI** (kiểm tra payload không có tên/SĐT/`patientId`).
  3. Điều khiển qua `UniversalInput`: bấm `▶/◀/Đổi chữ` trên Tab 2 → Tab 1 đổi đúng
     `stepIndex`/bộ 5 chữ → Tab 2 cập nhật mirror khớp 100%.
  4. Chấm sai & Lưu: chạm 2 chữ sai trên Tab 2 → Tab 1 mờ đúng 2 chữ, hiện cảnh báo
     ngưỡng dừng; đổi mắt `OS`, bấm `Lưu kết quả` → Tab 1 ghi EMR, cả 2 tab `"Đã lưu ✓"`
     + khóa double-save. Chưa mở phiên khám → Tab 2 cảnh báo `"Chưa mở phiên khám"`.
  5. Kick/Thu hồi & Offline: Host bấm "Ngắt điện thoại" → Tab 2 chuyển trạng thái ngắt,
     lệnh gửi thêm bị từ chối; Tab 1 vẫn thao tác bàn phím bình thường.
  6. Responsive 390×844: artifact `tests/artifacts/remote-390.png`, không tràn ngang
     (`overflowX <= 2`), nút bấm ≥ 44px.
  - Chạy thêm `npm run audit:ui` đảm bảo không regression.
- Test thực tế trên `dev.matcauvong.com` (có Firebase thật):
  1. Publish `firestore.rules` mới + bật TTL Policy cho `expiresAt` trên Console.
  2. Mở dev trên máy tính/TV → ETDRS → nút Remote QR.
  3. Điện thoại thật (iOS Safari + Android Chrome, cùng Wi-Fi và 4G khác mạng) quét QR →
     duyệt trên màn chính.
  4. 5 kịch bản: (a) đổi dòng/chấm sai/shuffle/lưu OD & OS khi có và chưa có phiên khám;
     (b) tắt màn hình 10s rồi bật lại (tự reconnect); (c) bật chế độ máy bay 10s rồi tắt
     (không dồn lệnh cũ); (d) điện thoại thứ 2 quét QR (bị chặn); (e) kiểm tra doc
     `RemoteRooms` không chứa PHI + Rules Playground chặn đọc trái phép.

## 9. QUYẾT ĐỊNH CẦN BÁC SĨ CHỐT (trước khi giao OpenCode)
1. **Xác nhận ghép phòng**: có cần popup "Chấp nhận / Từ chối" mỗi lần quét QR không,
   hay quét QR (đã có `pairSecret` 80-bit + 1 điện thoại/room) là vào luôn?
   → ĐÃ CHỐT 30/11 20:14: **giữ nút Chấp nhận 1 bấm** (đơn giản, an toàn; 1 lần bấm cho
   cả ca khám nên không làm chậm thao tác).
2. **Vòng đời room giữa các bệnh nhân**: chuyển bệnh nhân thì **giữ nguyên kết nối**
   hay **tự ngắt** sau mỗi bệnh nhân?
   → ĐÃ CHỐT 30/11 20:14: **giữ kết nối suốt ca** (tự hết hạn sau 2 giờ hoặc khi bác sĩ
   bấm Ngắt) — quét lại QR mỗi bệnh nhân sẽ rất bất tiện.
3. **Phạm vi v2.1.0**: **ETDRS trước** (M1 sang v2.1.1/v2.2) hay bắt buộc cả M1 ngay
   trong v2.1.0?
   → ĐÃ CHỐT 30/11 20:14: **ETDRS trước**.
4. **Đăng nhập hay ẩn danh**: xác nhận giữ **ẩn danh** (`signInAnonymously`) — điện
   thoại bất kỳ quét QR là dùng ngay, không cần tài khoản bác sĩ.
   → ĐÃ CHỐT 30/11 20:14: **giữ ẩn danh** (đúng yêu cầu 30/11).
