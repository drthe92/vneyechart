I will survey the current Remote architecture, protocol, relay, Firestore rules, and test/module catalog by reading the relevant source files directly.
I have read the core Remote protocol, client, relay, Firestore rules, and main menu markup. Next, I will read the rest of `remote_host.js`, `remote-lan.html`, `css/remote.css`, `js/main.js`, and the LAN relay docs to map all 27 diagnostic tests and their input/controller wiring.
I have reviewed `remote_host.js`, `remote-lan.html`, `remote.css`, and `network_monitor.js`. Next, I will read the rest of `js/main.js`, `js/controller.js`, `js/sidebar_nav.js`, and `js/firebase_config.js` to map the exact module registry, input routing, and Firebase auth persistence.
I have confirmed the 27 diagnostic tests registered in `index.html` and `js/main.js`. Next, I will inspect the test modules in batches to catalog their controls, steps, `customControls` flags, scoring, and save hooks so every test gets a tailored, accurate Remote schema.
I have inspected the first 8 diagnostic modules (ETDRS, Snellen, Unified VA, N-points, Astigmatism, Worth 4 Dot, Accommodation, JCC). Next, I will read the next 8 modules (Dynamic Vergence, Amsler, Ishihara, HRR, D-15, Pelli-Robson, Red Desat, OKN) to document their exact states and controls.
I have cataloged the middle 8 diagnostic modules. Next, I will read Duochrome, Schober, Maddox Grid, Dynamic Fixation, Hiding Heidi, and Auto Distance VA.
I have reviewed Duochrome, Schober, Maddox Grid, Dynamic Fixation, Hiding Heidi, and Auto Distance VA. Next, I will read the remaining 4 Auto test modules, the existing Remote handlers in `va_chart_unified.js` and `etdrs_chart.js`, and `js/settings_store.js`.
I have surveyed all 27 diagnostic test modules. Next, I will inspect the Remote hooks in `snellen_chart.js`, the existing test coverage in `tests/run-ui-smoke.js` and `tests/audit-all.js`, and the Service Worker manifest generator so the architecture and delivery phases fit seamlessly with existing gates.
I am reading the remaining Remote & LAN relay smoke test cases in `tests/run-ui-smoke.js` and `sw.js` to capture all existing invariants before finalizing the architecture spec.
I will check the control and save methods of several key modules (`maddox_grid_module.js`, `astigmatism.js`, `retina_pelli_robson.js`, `schober_test.js`, `dynamic_vergence.js`, `neuro_okn.js`, `retina_ishihara.js`, `astigmatism_jcc.js`) to ensure the per-test Remote command mapping is 100% exact and respects protected files.
Dưới đây là bản khảo sát hiện trạng và đặc tả kiến trúc viết lại **Remote v3** cho `app.matcauvong.com`, kèm kế hoạch chia đợt code và tiêu chí nghiệm thu cho OpenCode.

---

# 1. Khảo sát Remote hiện tại (v2.1.x + LAN Relay B9)

## 1.1. Các thành phần đang chạy
- Giao thức & transport: [remote_protocol.js](file:///home/thebom/vision-therapy-webapp/js/remote_protocol.js)
- Host (màn chính): [remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js), nối vào [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js#L1217-L1229)
- Client (điện thoại): [remote_client.js](file:///home/thebom/vision-therapy-webapp/js/remote_client.js), [remote.html](file:///home/thebom/vision-therapy-webapp/remote.html), [remote-lan.html](file:///home/thebom/vision-therapy-webapp/remote-lan.html), [remote.css](file:///home/thebom/vision-therapy-webapp/css/remote.css)
- LAN Relay B9: [lan-relay.py](file:///home/thebom/vision-therapy-webapp/tools/lan-relay/lan-relay.py), [README.md](file:///home/thebom/vision-therapy-webapp/tools/lan-relay/README.md)
- Bảo mật Firestore: [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules#L73-L180)

## 1.2. Các giới hạn gốc cần giải quyết
1. **Độ phủ chỉ 4/27 test Khám (+ 1 game M1)**:
   - Chỉ `far-vision-etdrs` ([etdrs_chart.js](file:///home/thebom/vision-therapy-webapp/modules/etdrs_chart.js)), `far-vision-snellen` ([snellen_chart.js](file:///home/thebom/vision-therapy-webapp/modules/snellen_chart.js)), `far-vision-unified` và `near-vision-logmar` ([va_chart_unified.js](file:///home/thebom/vision-therapy-webapp/modules/va_chart_unified.js)) có `getMirrorState()` / `handleRemoteCommand()`.
   - **23/27 test Khám còn lại**: [remote_client.js](file:///home/thebom/vision-therapy-webapp/js/remote_client.js#L430-L449) đánh dấu `.is-unsupported`, ẩn sạch điều khiển và chỉ hiện banner *"Bài này chưa hỗ trợ Remote"*.
   - **Bẫy `isSuspended`**: 15/27 bài Khám đặt `customControls: true` hoặc gọi `universalInput.suspend()` (ví dụ `astigmatism`, `dynamic-vergence`, `schober-heterophoria`, `neuro-okn`, `retina-hrr`, `color-vision-d15`, `neuro-red-desat`, `dynamic-fixation`, `hiding-heidi`, 5 bài Auto). Hiện [remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js#L755-L809) đi qua `universalInput.inject()` nên lệnh từ Remote bị chặn khi `isSuspended === true`.
2. **Chưa có chọn test trên Remote**:
   - Whitelist chỉ có 14 lệnh, không có lệnh mở bài (`SELECT_TEST`) và không có catalog 27 bài dùng chung giữa Host và Client.
3. **Mô hình room tạm thời + xác nhận từng lần không phù hợp kiosk cố định**:
   - `roomId` / `pairSecret` sinh ngẫu nhiên trong RAM, mất sạch khi F5 / reboot (`_closeOnUnload()` đóng phòng).
   - Bắt buộc qua `joinRequests` → modal `showGlobalConfirm()` trên Host → giới hạn TTL 15 phút (QR) / 2 giờ (idle) / tối đa 8 giờ / khóa cứng 1 `remoteUid`.
   - `remote_client.js` xóa `#r=&k=` khỏi URL ngay khi mở và chỉ lưu `roomId` vào `sessionStorage`, làm gãy việc ghim shortcut / bookmark cố định trên điện thoại.
4. **LAN Relay B9 và Firestore đang loại trừ nhau**:
   - [remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js#L149-L176) chỉ chọn `wan` HOẶC `lan` tại thời điểm bấm nút QR. Nếu WAN còn online mà điện thoại phòng khám mở link cố định LAN `http://<IP>:8787/remote-lan.html#...` thì Host không nối relay → chết kết nối.
   - [lan-relay.py](file:///home/thebom/vision-therapy-webapp/tools/lan-relay/lan-relay.py#L755) chỉ dò `lan_urls_for()` đúng 1 lần lúc khởi động process; nếu systemd chạy trước khi DHCP cấp IP thì `lanUrls` bị rỗng vĩnh viễn.
5. **Điểm kỹ thuật cần dọn kèm**:
   - [remote.html](file:///home/thebom/vision-therapy-webapp/remote.html#L190-L192) đang tải Firebase SDK từ CDN `gstatic.com`, trong khi [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L17-L19) đã vendor sẵn `js/vendor/firebase-*-compat.js`.

---

# 2. Spec Kiến trúc Remote v3

## 2.1. Mô hình Kiosk cố định, Không xác nhận từng lần, Thu hồi/Đổi khóa được

### A. Định danh & khóa lưu trên Kiosk (localStorage thuần, KHÔNG dùng cookie)
- Lưu tại `localStorage['vt.remote.kiosk.v3']` (tuyệt đối **không** thêm vào `CONFIG_KEYS` của [settings_store.js](file:///home/thebom/vision-therapy-webapp/js/settings_store.js), vì `SettingsStore` sao lưu sang `document.cookie` và sẽ gửi khóa bí mật qua HTTP header):
  ```json
  {
    "kioskId": "10-char Base32 (50-bit)",
    "hostMasterKey": "24-char Base32 (120-bit) — CHỈ ở Kiosk, không bao giờ vào URL/QR",
    "pairSecret": "24-char Base32 (120-bit) — nằm trong URL fragment #",
    "keyVersion": 1,
    "revoked": false,
    "enabled": true,
    "createdAt": 1766130000000,
    "rotatedAt": 1766130000000
  }
  ```
- Dẫn xuất mã băm (dùng **hàm SHA-256 thuần JS ~40 dòng** trong `remote_protocol.js` để chạy giống hệt nhau trên cả HTTPS lẫn HTTP LAN nơi `crypto.subtle` không khả dụng):
  - `channelId = sha256Hex("vt-ch-v3:" + kioskId + ":" + pairSecret).slice(0, 32)` (128-bit capability ID).
  - `hostProof = sha256Hex("vt-owner-v3:" + kioskId + ":" + hostMasterKey).slice(0, 32)` (dùng để Host lấy lại quyền sở hữu doc nếu Kiosk bị cấp lại Firebase Anonymous UID mà **không phải đổi link cố định trên điện thoại**).

### B. Link cố định theo Kiosk (Fragment-only)
- **Link LAN (khuyên dùng cho điện thoại cố định phòng khám)**:
  `http://<IP-LAN-KIOSK>:8787/remote-lan.html#kiosk=<kioskId>&k=<pairSecret>`
- **Link Firestore (WAN / dự phòng khi không có relay)**:
  `https://app.matcauvong.com/remote.html#kiosk=<kioskId>&k=<pairSecret>`
- `pairSecret` **chỉ nằm trong URL fragment `#`**, không bao giờ nằm trong query `?` (không lọt HTTP log / Referer).
- **Hành vi trên điện thoại cố định**:
  - Mở link có `#kiosk=...&k=...`: đọc `kioskId` + `pairSecret`, lưu vào `localStorage['vt.remote.phone.cred.v3']` theo map `{ [kioskId]: pairSecret }`, sau đó `history.replaceState(null, '', location.pathname + '#kiosk=' + encodeURIComponent(kioskId))` để ẩn `k=` khỏi thanh địa chỉ (chống lộ khi chụp màn hình).
  - Lần sau mở lại từ shortcut đã ghim Home Screen (dù còn `#k=...` hay chỉ còn `#kiosk=...` hoặc mất hash): tự lấy `pairSecret` từ `localStorage` của máy đó → tính `channelId` → subscribe trực tiếp → **thấy mirror và điều khiển luôn, 0 popup xác nhận**.
  - Nếu đổi khóa trên Host và bác sĩ quét lại QR mới: fragment `#k=...` mới tự ghi đè `localStorage`.

### C. Schema & Bảo mật trên Firestore (`firestore.rules`)
- Collection mới `RemoteKiosks/{kioskId}` (không đụng `Patients`/`Sessions`; giữ TTL/chặn PHI tuyệt đối):
  - `RemoteKiosks/{kioskId}`:
    - Trường: `{ hostUid, hostProof, activeChannelId, revoked, keyVersion, updatedAt }`.
    - `allow list: if false;`
    - `allow get`: chỉ `request.auth.uid == resource.data.hostUid` (điện thoại không cần đọc doc cha).
    - `allow create`: `request.auth != null && request.resource.data.hostUid == request.auth.uid && hostProof.size() == 32 && activeChannelId.size() == 32` + chặn PHI.
    - `allow update`: `request.auth.uid == resource.data.hostUid` **HOẶC** reclaim hợp lệ (`request.resource.data.hostProof == resource.data.hostProof && request.resource.data.hostUid == request.auth.uid`, không cho đổi `hostProof`). Chặn PHI.
  - `RemoteKiosks/{kioskId}/channels/{channelId}`:
    - Trường: `{ hostUid, status ('online'|'revoked'), hostHeartbeatAt, hostUpdatedAt, lastAckSeq, lastResult, mirror }`.
    - `allow list: if false;`
    - `allow get`: `request.auth != null` VÀ (`request.auth.uid == resource.data.hostUid` HOẶC (`resource.data.status == 'online'` VÀ `!parent.revoked` VÀ `parent.activeChannelId == channelId`)).
    - `allow create, update, delete`: chỉ Host (`request.auth.uid == parent.hostUid`) + chặn PHI trong doc và trong `mirror`.
  - `RemoteKiosks/{kioskId}/channels/{channelId}/commands/{cmdId}`:
    - `allow get, list, delete`: chỉ Host (`request.auth.uid == parent.hostUid`).
    - `allow create`: `request.auth != null` VÀ `channel.status == 'online'` VÀ `!parent.revoked` VÀ `parent.activeChannelId == channelId` VÀ `senderUid == request.auth.uid` VÀ `seq is int` VÀ `createdAt is timestamp` VÀ `expiresAt is timestamp` VÀ `type in COMMAND_WHITELIST` VÀ `payload is map && payload.keys().size() <= 6`.
    - `allow update: if false;`
- **Thu hồi & Đổi khóa tức thì**:
  - **Thu hồi (Revoke)**: Host ghi `RemoteKiosks/{kioskId}.revoked = true` và `channels/{activeChannelId}.status = 'revoked', mirror = null`. Mọi điện thoại đang mở nhận `permission-denied` / `status === 'revoked'` → khóa UI ngay lập tức; mọi lệnh mới bị Rules từ chối.
  - **Đổi khóa (Rotate)**: Host sinh `pairSecret` mới → tính `newChannelId` → đóng `oldChannelId` (`status: 'revoked'`, dọn `commands`) → cập nhật `RemoteKiosks/{kioskId}` `{ activeChannelId: newChannelId, revoked: false, keyVersion: +1 }` → mở `channels/{newChannelId}` và đẩy mirror hiện tại. Link cũ chết hoàn toàn, link mới chạy ngay.
- **Không tự hết hạn giữa ca**: bỏ `ROOM_TTL_MS` / `ROOM_IDLE_MS` / `QR_WAITING_TTL_MS`. Khi Host đóng tab/tắt máy, điện thoại thấy `hostHeartbeatAt > 65s` → hiện banner *"Màn chính đang ngoại tuyến — đang chờ kết nối lại…"* (không khóa vĩnh viễn); sáng hôm sau Host bật lên, điện thoại tự sống lại ngay.

### D. Song song LAN Relay B9 và Firestore (Dual-Active trên Host)
- Host **tự khởi động ngầm** khi `enabled !== false` (không cần mở panel QR mỗi lần boot).
- Host chạy **đồng thời 2 kênh** dùng chung `(kioskId, activeChannelId, hostProof, revoked)`:
  1. **LAN Relay B9** (`ws://127.0.0.1:8787/ws`): tự dò lúc boot; nếu chưa thấy thì retry nền (mỗi 5s → giãn dần 30s) để không bỏ lỡ trường hợp relay bật sau Chrome.
  2. **Firestore**: tự gắn khi `NetworkMonitor.isOnline()` và Firebase Auth UID sẵn sàng; mất WAN thì tạm nghỉ, có WAN lại tự đồng bộ tiếp.
- **Deduplication lệnh 2 kênh / nhiều lần reload**:
  - Thay `_lastProcessedSeq` toàn cục bằng `Map<senderUid, lastSeq>` + `Set<cmdId>` (giới hạn 500 phần tử) → điện thoại reload hoặc dùng 2 thiết bị cùng link không bị nuốt lệnh vì lệch seq.
- **Nâng cấp [lan-relay.py](file:///home/thebom/vision-therapy-webapp/tools/lan-relay/lan-relay.py)**:
  - Chuyển sang mô hình `KIOSKS[kioskId]` có `{ hostUid, hostProof, activeChannelId, revoked, channelData, commands, phones }`.
  - Xác thực `channelId` bằng `hmac.compare_digest` (không còn `joinRequests` / duyệt tay).
  - **Boot order safety**: nếu điện thoại nối vào trước khi Chrome Host kịp mở (chưa có `KIOSKS[kioskId]` trong RAM), relay trả trạng thái `{ t: 'channel:waiting_host', kioskId }` thay vì `permission-denied` → điện thoại giữ màn hình chờ kết nối và nhận mirror ngay khi Host mở lên. Chỉ trả `permission-denied` khi `KIOSKS[kioskId]` đã tồn tại và `revoked == True` hoặc `channelId != activeChannelId`.
  - Refresh `lan_urls_for(port)` động mỗi lần `/health` hoặc WS `hello` (tránh IP LAN rỗng khi service boot trước DHCP).
  - Giữ nguyên: 1 file Python 3 stdlib, bind `0.0.0.0:8787`, không lưu PHI, không ghi log nội dung, không ghi đĩa.

---

## 2.2. Chọn Test ngay trên Remote (`SELECT_TEST` + Catalog 27 bài)

- Tạo [remote_catalog.js](file:///home/thebom/vision-therapy-webapp/js/remote_catalog.js) là **Single Source of Truth** cho danh mục 27 bài Khám (khớp 100% `data-test` trong [index.html](file:///home/thebom/vision-therapy-webapp/index.html#L75-L270)), chia 6 nhóm:
  - `far` (3): `far-vision-etdrs`, `far-vision-snellen`, `far-vision-unified`
  - `near` (2): `near-vision-logmar`, `near-vision-npoint`
  - `binocular` (5): `astigmatism`, `binocular`, `accommodation`, `jcc-simulation`, `dynamic-vergence`
  - `neuro` (10): `retina-amsler`, `retina-ishihara`, `retina-hrr`, `color-vision-d15`, `retina-pelli-robson`, `neuro-red-desat`, `neuro-okn`, `neuro-duochrome`, `schober-heterophoria`, `maddox-grid`
  - `pediatric` (2): `dynamic-fixation`, `hiding-heidi`
  - `auto` (5): `far-vision-auto-distance-va`, `near-vision-auto-near-va`, `far-vision-auto-bcva-crowding`, `retina-auto-contrast-e`, `binocular-auto-stereo-random-dot`
- **UI trên điện thoại**:
  - Nút chip bài hiện tại trên header (hoặc thanh phụ dưới header) mở **Bottom Sheet chọn bài** có tab nhóm (`Tất cả`, `Xa`, `Gần`, `2 mắt`, `Võng mạc`, `Nhi`, `Auto`), đánh dấu bài đang mở, target chạm ≥ 48px, không tràn ngang ở `390×844`.
  - Chạm bài → gửi `SELECT_TEST { testId }` → Host chuyển bài và đẩy mirror mới → điện thoại chuyển thẳng sang giao diện điều khiển của bài mới.
- **Thực thi trên Host (`selectTest(testId)` tiêm từ `main.js`)**:
  - Kiểm tra `testId` thuộc danh mục 27 bài.
  - Nếu đang ở workspace Huấn luyện:
    - Ở Lobby (không có `currentGame`) → gọi `ensureDiagnosticWorkspace()` rồi mở bài bình thường.
    - Đang chơi game M1 chưa kết thúc → trả `{ ok: false, message: 'Đang chạy bài tập M1 — hãy Dừng & Lưu trước khi đổi bài' }` (bảo vệ dữ liệu phiên tập).
  - Nếu trên Host đang mở modal chặn toàn cục (hiệu chuẩn thẻ, phiên khám, dialog xác nhận) → trả `{ ok: false, message: 'Màn chính đang mở hộp thoại — hãy đóng trên màn chính' }`.
  - Gọi `cancelCombo()`, đóng sidebar, `highlightMenuItem(testId)`, `applyDistanceGroup(testId)`, `loadTest(testId, mod.steps)`, `updateDistanceIndicator()`.
  - Nếu `loadTest()` bị cổng hiệu chuẩn chặn (`state.currentTest !== testId`) → trả `{ ok: false, message: 'Màn chính cần hiệu chuẩn thẻ tín dụng trước khi mở bài này' }` và publish mirror kèm trạng thái cảnh báo.

---

## 2.3. Phủ 27/27 Test Khám — Không Test Nào Trắng

### A. Whitelist lệnh gọn cố định (17 lệnh — đồng bộ ở `remote_protocol.js`, `firestore.rules`, `lan-relay.py`)
```
SELECT_TEST, NEXT, PREV, SHUFFLE, BACK,
SET_EYE, SET_LENS, SET_OPTOTYPE, SCORE_SET, LETTER_TOGGLE, SAVE,
ACTION, DPAD,
PAUSE, MUTE, STOP_AND_SAVE, DISCONNECT
```
- `ACTION` mang `{ name, value? }` và `DPAD` mang `{ dir: 'up'|'down'|'left'|'right'|'ok' }`: giúp mọi bài test mở rộng nút điều khiển mà **không phải sửa Firestore Rules**.

### B. 4 View trên Remote Client (`js/remote_ui.js`) + Mirror chuẩn hóa (không PHI, giới hạn 4KB)
1. `view: 'etdrs'` — **ETDRS** (`far-vision-etdrs`): giữ nguyên toàn bộ UI chấm từng chữ Sloan, chấm nhanh 0..5, LogMAR/Tạm tính/Thập phân, mắt, kính, Lưu.
2. `view: 'va'` — **3 bảng thị lực** (`far-vision-snellen`, `far-vision-unified`, `near-vision-logmar`): giữ card VA + thêm nút đổi kiểu hiển thị (`ACTION: toggle_layout`) cho bảng hợp nhất Xa/Gần.
3. `view: 'm1'` — **M1 Hứng hạt** (`catch`, workspace Huấn luyện): giữ nguyên 100% bảng giám sát + 3 nút `PAUSE`/`MUTE`/`STOP_AND_SAVE` + throttle ≥ 1000ms.
4. `view: 'generic'` — **23 bài Khám còn lại** (và là fallback tự động cho mọi bài trong tương lai → không bao giờ trắng):
   ```json
   {
     "view": "generic",
     "workspace": "diagnostic",
     "testId": "...",
     "label": "...",
     "phase": "...",
     "summary": "1 dòng trạng thái chính",
     "metrics": [{ "k": "Nhãn", "v": "Giá trị" }],
     "eyes": ["OD", "OS"],
     "eye": "OD",
     "nav": { "prevLabel": "Trước", "nextLabel": "Sau", "canPrev": true, "canNext": true },
     "shuffle": { "label": "Đổi ..." },
     "dpad": { "mode": "arrows|schober", "okLabel": "Bắt đầu" },
     "choices": [{ "id": "...", "label": "...", "active": false, "tone": "default|danger|success" }],
     "actions": [{ "name": "...", "value": "...", "label": "...", "active": false, "disabled": false, "tone": "primary|secondary|danger" }],
     "save": { "supported": true, "enabled": true, "saved": false, "label": "Lưu kết quả" },
     "note": "Gợi ý/đáp án cho bác sĩ (không PHI)"
   }
   ```
   - **Tầng Adapter tập trung** ([remote_adapters.js](file:///home/thebom/vision-therapy-webapp/js/remote_adapters.js)): ánh xạ `getMirror(mod)` và `handleCommand(mod, cmd)` cho 23 bài còn lại. Module gốc chỉ cần thêm tối thiểu lời gọi `window.__remotePublishMirror?.()` khi state thay đổi cục bộ (và **TUYỆT ĐỐI KHÔNG sửa** [maddox_grid_module.js](file:///home/thebom/vision-therapy-webapp/modules/maddox_grid_module.js) — adapter đọc/điều khiển thông qua `maddoxGridModule._instance` + DOM control công khai `#btn-mode-far`, `#btn-mode-near`, `#sel-far-dist`, `#sel-near-dist`, `#maddox-ipd`, `#maddox-hd`, `#maddox-hn`, `#btn-toggle-maddox-panel`, `#btn-submit-maddox`).
   - **Tầng điều phối lệnh trên Host**: khi bài đang mở thuộc workspace `diagnostic` và có handler/adapter, `RemoteHost` gọi thẳng handler/adapter (bỏ rào `input.isSuspended` vốn làm liệt 15 bài `customControls: true`), thay bằng guard kiểm tra modal chặn toàn cục trên Host.

### C. Bảng ánh xạ điều khiển đủ 27/27 bài Khám
- **Nhóm Thị lực Xa (3)**:
  1. `far-vision-etdrs` (`etdrs`): 5 chữ Sloan, 0..5, Dòng trên/dưới, Đổi chữ, Mắt, Kính, Lưu.
  2. `far-vision-snellen` (`va`): Phần 1..3+, Đảo chữ, Mắt, Kính.
  3. `far-vision-unified` (`va`): Dòng 1..14, Đảo chữ, Đổi 6 bộ ký tự, Đổi kiểu Hàng/Đơn, Mắt, Kính.
- **Nhóm Thị lực Gần (2)**:
  4. `near-vision-logmar` (`va`): Dòng/Toàn bảng/Đơn, Đảo chữ, Đổi 7 bộ ký tự, Mắt, Kính.
  5. `near-vision-npoint` (`generic`): Cỡ `N18..N5`, mm/pt/cm, đoạn văn rút gọn; Tăng/Giảm cỡ (`PREV`/`NEXT`), Đổi đoạn (`SHUFFLE`), Lưu.
- **Nhóm Hai mắt & Điều tiết (5)**:
  6. `astigmatism` (`generic`): Mắt OD/OS, vạch giờ, trục trụ âm (°), nền Trắng/Đỏ-Xanh; nút −15°/−5°/+5°/+15°, Bật/tắt Đỏ-Xanh, Đặt lại, Lưu.
  7. `binocular` (Worth 4 Dot, `generic`): Khoảng cách, góc thị giác, nhấp nháy; Tăng/Giảm khoảng cách (`PREV`/`NEXT`), Đảo kênh (`SHUFFLE`), Bật/tắt nhấp nháy, 4 lựa chọn kết quả, Lưu.
  8. `accommodation` (`generic`): Tab Tiêu bản/Flipper, tiêu bản X/6 + 3 chữ Sloan, đồng hồ 60s + số lần lật + cpm; Đổi tab, Tiêu bản trước/sau, Mono/Bino, Bắt đầu 60s / Lật kính (+0.5 chu kỳ) / Đặt lại, Tính Hofstetter, Lưu.
  9. `jcc-simulation` (`generic`): Mắt OD/OS, Lựa chọn 1/2, Trục cơ sở, Công suất; Lật kính (1/2), Trục ±5°, Công suất ±0.5, Lưu.
  10. `dynamic-vergence` (`generic`): Hướng BI/BO, Prism `XΔ`, mốc 1/3 (Nhòe/Vỡ/Phục hồi), 3 giá trị; ±1Δ (`PREV`/`NEXT`), ±5Δ, Ghi nhận mốc, Không Nhòe (X), Đổi BI/BO, Ẩn/hiện bảng, Làm lại, Lưu.
- **Nhóm Võng mạc & Thần kinh (10)**:
  11. `retina-amsler` (`generic`): Mắt OD/OS, nền Đen/Trắng, bút Méo/Ám điểm/Tẩy, số ô đánh dấu; Đổi nền, Đổi bút, Xóa dấu, Lưu (tô ô lưới thực hiện trực tiếp trên màn chính).
  12. `retina-ishihara` (`generic`): Gói 14/24, Mắt, Bảng X/N, **hiển thị đáp án/gợi ý chuẩn trên điện thoại bác sĩ**, điểm hiện tại; chấm nhanh theo `plate.options` (1..4), Bảng trước/sau, Đảo bảng, Đổi gói, Đổi Lưới/Từng bảng, Hiện/ẩn gợi ý Host, Lưu.
  13. `retina-hrr` (`generic`): Phase (`pretest`/`demo`/`screening`/`diagnostic`/`summary`), Mắt, bảng #/N, **đáp án bảng hiện tại cho bác sĩ**; Pretest: chọn mắt/chế độ/Bắt đầu; Trong bài (Clinician): Đúng/Sai/Không thấy; Summary: Đổi mắt / Lưu.
  14. `color-vision-d15` (`generic`): Phase (`pretest`/`test`/`result`), Mắt, tiến độ X/15 mảnh, chỉ số C-index/S-index/Angle khi xong; Pretest: chọn mắt/xám đạt/Bắt đầu; Trong bài: Hoàn tác, Xáo lại, Chấm kết quả; Result: Đổi mắt / Lưu (kéo thả mảnh trực tiếp trên màn chính).
  15. `retina-pelli-robson` (`generic`): Slide X/N, Mắt, **danh sách bộ ba (3 chữ + LogCS) trên slide hiện tại**, bộ ba cuối + số chữ đúng + LogCS; Slide trước/sau, Đảo chữ, Chọn bộ ba cuối (±1), Chấm 0/1/2/3 chữ đúng, Lưu.
  16. `neuro-red-desat` (`generic`): Ngăn đang chọn OS/OD, mức phát OS%/OD%, cảm nhận OD%/OS%, chênh lệch Δ%; Chọn ngăn Trái/Phải, ±5%/±1%, chỉnh khoảng cách vách ngăn, Đặt lại 100%, Lưu.
  17. `neuro-okn` (`generic`): Trạng thái (`setup`/`running`/`paused`), chế độ (5 mode), Mắt, cpd, vận tốc °/s, `f_t` Hz, thị lực quy đổi, chiều chạy; Chọn chế độ, Chọn mắt, Chọn chiều (4 hướng / T→N, N→T), chỉnh cpd (±0.5), chỉnh vận tốc, Bắt đầu (yêu cầu xác nhận cảnh báo động kinh nhạy sáng trước khi chạy!), Tạm dừng/Tiếp tục, Dừng, Chọn kết luận lâm sàng, Lưu.
  18. `neuro-duochrome` (`generic`): Mắt OD/OS, lựa chọn hiện tại, gợi ý chỉnh cầu; 3 nút Đỏ rõ / Bằng nhau / Xanh rõ, Đảo chữ (`SHUFFLE`), Lưu.
  19. `schober-heterophoria` (`generic`): Trạng thái (Chờ / Đang đo ẩn HUD / Đã chốt), Mắt định thị/đo, Độ lệch ngang & đứng (Δ); Bắt đầu đo (ẩn HUD) / Kết thúc, **D-Pad 4 hướng** dịch chữ thập (1px và 5px), Đảo mắt định thị, Đặt lại, Chốt & Lưu.
  20. `maddox-grid` (`generic`, wrap ở `remote_adapters.js` — không sửa `maddox_grid_module.js`): Chế độ Xa/Gần, khoảng cách, IPD, `H_d`, `H_n`, kết quả AC/A; Đổi Xa/Gần, Chọn mốc khoảng cách, Chỉnh `H_d`/`H_n` (±0.5Δ / ±2Δ), Chỉnh IPD (±1mm), Hiện/ẩn bảng Host, Lưu.
- **Nhóm Nhi khoa (2)**:
  21. `dynamic-fixation` (`generic`): Phase (`guide`/`active`/`grading`/`result`), Icon hiện tại, trạng thái âm thanh, điểm CSM; Phase 1: Bắt đầu; Phase 2: Đổi icon+bíp, Tắt/bật tiếng, Kết thúc sang chấm CSM; Phase 3: Toggle C / S / M + Lưu; Phase 4: Làm lại / Lưu.
  22. `hiding-heidi` (`generic`): Trạng thái (`test`/`result`), mức tương phản (100%..1.25%), **vị trí góc mặt Heidi** (trên trái/trên phải/dưới trái/dưới phải), số lần sai, ngưỡng cuối; nút Đúng (giảm tương phản), Sai, Làm lại, Lưu.
- **Nhóm Đo tự động — Auto (5)**:
  23. `far-vision-auto-distance-va` (`generic`): Phase, Mắt, LogMAR, lỗi tại mức, kết quả OD/OS; Intro/Prep: Bắt đầu (`DPAD: ok`); Test: **D-Pad 4 hướng** trả lời hướng chữ E; Done: Lưu / Làm lại.
  24. `near-vision-auto-near-va` (`generic`): Tương tự #23 ở cự ly gần 40cm.
  25. `far-vision-auto-bcva-crowding` (`generic`): Phase, Mắt, Phase 1/2 (Crowding), LogMAR, lỗi tại mức, kết quả OD/OS + Crowding; Intro/Prep: Bắt đầu; Test: **D-Pad 4 hướng**; Done: Lưu / Làm lại.
  26. `retina-auto-contrast-e` (`generic`): Phase, Mắt, LogCS, lỗi tại mức, kết quả OD/OS; Intro/Prep: Bắt đầu; Test: **D-Pad 4 hướng** + nút *"Không thấy"* (`ACTION: blank`); Done: Lưu / Làm lại.
  27. `binocular-auto-stereo-random-dot` (`generic`): Phase, Mức (800..40 arcsec), hình (Tròn/Vuông/Tam giác), vị trí tương đối, lỗi X/3, kết quả cuối; Intro: Bắt đầu; Test: giám sát + nút hỗ trợ (Đúng / Bỏ qua nếu bác sĩ nhập hộ trẻ); Done: Lưu / Làm lại.

---

# 3. Chia đợt code cho OpenCode & Tiêu chí nghiệm thu từng đợt

> **Quy tắc bất biến xuyên suốt mọi đợt** (theo [AGENTS.md](file:///home/thebom/vision-therapy-webapp/AGENTS.md)):
> - Không sửa công thức/màu/cỡ optotype (`js/calibration.js`, logic đo trong `etdrs_chart.js`, `snellen_chart.js`, `va_chart_unified.js`, `auto_*_va.js`).
> - **Không sửa** `modules/maddox_grid_module.js`, `css/style.css` (`:root`), `css/ui_kit.css`, `js/offline_sync_queue.js`.
> - Không thêm `z-index` số cứng mới trong `css/*.css` ngoài baseline.
> - Kết thúc mỗi đợt: chạy `npm run test:unit` + `npm run test:ui`, và trước khi push chạy `npm run audit:ui` (với `LD_LIBRARY_PATH` và `FONTCONFIG_*` đầy đủ). Xong đợt nào push đợt đó trước khi sang đợt kế tiếp.

## Đợt 1 — Giao thức v3, Lưu trữ Kiosk, Catalog 27 bài, Firestore Rules & LAN Relay B9 v3
- **Phạm vi file**:
  - Sửa: [remote_protocol.js](file:///home/thebom/vision-therapy-webapp/js/remote_protocol.js), [lan-relay.py](file:///home/thebom/vision-therapy-webapp/tools/lan-relay/lan-relay.py), [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules)
  - Mới: `js/remote_kiosk_store.js`, `js/remote_catalog.js`, `tests/test-remote-v3-protocol.js`
  - Cập nhật `package.json` (`test:unit` thêm `tests/test-remote-v3-protocol.js`)
- **Công việc**:
  1. Cài đặt SHA-256 thuần JS (`sha256Hex`), `deriveChannelId(kioskId, secret)`, `deriveHostProof(kioskId, hostMasterKey)`, `buildKioskRemoteUrl` / `buildKioskLanRemoteUrl`, `parseRemoteHash` (ưu tiên `kiosk` + `k`, giữ tương thích alias `r`), whitelist 17 lệnh, `MIRROR_MAX_BYTES = 4096`, `sanitizeMirror()` bảo toàn các trường generic + ETDRS + VA + M1 và lọc sạch PHI.
  2. `js/remote_kiosk_store.js`: quản lý `vt.remote.kiosk.v3` trong `localStorage` (sinh 1 lần, đọc, `setRevoked(bool)`, `rotateSecret()`, `setEnabled(bool)`), tuyệt đối không ghi cookie.
  3. `js/remote_catalog.js`: khai báo đủ 27 bài Khám (6 nhóm, khớp `index.html`).
  4. `createFirestoreTransport()` & `createLanWebSocketTransport()` hỗ trợ API v3: `registerKiosk`, `updateKiosk`, `setChannel`, `updateChannel`, `probeChannel`, `onChannel`, `onCommands`, `addCommand`, `deleteCommand`, `clearCommands`.
  5. Cập nhật `lan-relay.py`: mô hình `kiosk + channel`, xác thực `hmac.compare_digest`, phân biệt `channel:waiting_host` vs `permission-denied`, whitelist 17 lệnh, refresh `lan_urls_for()` động ở `/health` và `hello`.
  6. Cập nhật `firestore.rules`: thêm khối `RemoteKiosks/{kioskId}` + `channels/{channelId}` + `commands/{cmdId}` đúng thiết kế mục 2.1.C; không đụng `Patients`/`Sessions`.
- **Tiêu chí nghiệm thu Đợt 1**:
  - `npm run test:unit` PASS 100% (bao gồm `tests/test-remote-v3-protocol.js`):
    - Test vector SHA-256 khớp chuẩn FIPS 180-4.
    - `remote_catalog.js` chứa đúng 27/27 `data-test` của `#menu-diagnostic` trong `index.html` (không thiếu, không dư, không trùng).
    - `sanitizeMirror()` loại sạch 100% khóa PHI (`patientId`, `patientName`, `phone`, `yob`, `dob`...) và giữ payload ≤ 4096 byte.
    - `lan-relay.py` pass bài kiểm tự động: Host đăng ký kiosk → Phone đúng `channelId` subscribe nhận ngay mirror không cần duyệt → Phone sai `channelId` bị `permission-denied` → Phone nối trước khi Host mở nhận `waiting_host` rồi nhận mirror khi Host mở → Revoke/Rotate chặn ngay Phone cũ.
  - `npm run test:ui` không regression.

## Đợt 2 — RemoteHost Dual-Transport (LAN + Firestore song song), Auto-Start, Quản trị Khóa & `SELECT_TEST`
- **Phạm vi file**:
  - Sửa: [remote_host.js](file:///home/thebom/vision-therapy-webapp/js/remote_host.js), [main.js](file:///home/thebom/vision-therapy-webapp/js/main.js)
- **Công việc**:
  1. Viết lại `RemoteHost` chạy **song song 2 transport** (`lan` + `firestore`) dùng chung `(kioskId, activeChannelId, hostProof)`:
     - Auto-start ngầm lúc boot nếu `kiosk.enabled !== false` (không chặn boot UI, lỗi mạng/không có relay chỉ đánh dấu kênh đó offline).
     - Tự reconnect LAN relay nền (5s → 30s) và tự bám sự kiện `network:online` / `network:offline` cho Firestore.
     - Không đóng/hủy kênh khi F5 (`pagehide`/`beforeunload` không đánh dấu `revoked`!).
     - Deduplication lệnh theo `Map<senderUid, lastSeq>` + `Set<cmdId>`.
  2. Viết lại Panel Remote (`#remote-panel-overlay`, giữ `z-index: var(--z-workspace-fs)`):
     - Hiện 2 khối link cố định + QR + nút Sao chép: **LAN nội bộ** (khi relay sống) và **Internet (Firestore)**.
     - Hiện trạng thái sống của từng kênh + số lần đổi khóa (`keyVersion`).
     - Nút **Thu hồi / Bật lại** và nút **Đổi khóa bí mật mới** (có `showGlobalConfirm()` xác nhận).
  3. Tiêm `selectTest(testId)` và `getActiveAdapter(testId)` từ `main.js` vào `RemoteHost`:
     - Xử lý lệnh `SELECT_TEST` đầy đủ guard (workspace Huấn luyện đang chạy M1, modal chặn toàn cục, Calibration Gate).
     - Gọi thẳng handler/adapter ở workspace `diagnostic` (không bị chặn bởi `universalInput.isSuspended`), vẫn chặn khi có modal toàn cục đang mở.
- **Tiêu chí nghiệm thu Đợt 2**:
  - Mở `app.matcauvong.com` (không cần bấm nút QR): Host tự đăng ký kênh lên cả LAN relay (nếu đang chạy) và Firestore mock.
  - F5 Host: `kioskId` và `pairSecret` giữ nguyên 100%, không tạo link mới.
  - Mở Panel Remote: thấy QR + link `#kiosk=...&k=...` (không có `?`), bấm **Thu hồi** → kênh chuyển `revoked`; bấm **Đổi khóa** → `pairSecret` & `activeChannelId` thay đổi, kênh cũ đóng `revoked`.
  - Lệnh `SELECT_TEST` chuyển đúng bài trên Host, áp đúng `applyDistanceGroup()`, cập nhật `#distance-indicator` và publish mirror bài mới; từ chối an toàn khi đang chơi M1 hoặc có modal hiệu chuẩn chặn.
  - `npm run test:ui` giữ nguyên xanh các luồng không thuộc v2.1 cũ (và cập nhật mock transport v3 nếu cần).

## Đợt 3 — Remote Client v3, Bộ chọn 27 Test & Generic View Engine (Mobile-First 390×844)
- **Phạm vi file**:
  - Sửa: [remote.html](file:///home/thebom/vision-therapy-webapp/remote.html), [remote-lan.html](file:///home/thebom/vision-therapy-webapp/remote-lan.html), [remote_client.js](file:///home/thebom/vision-therapy-webapp/js/remote_client.js), [remote.css](file:///home/thebom/vision-therapy-webapp/css/remote.css)
  - Mới: `js/remote_ui.js`
- **Công việc**:
  1. [remote.html](file:///home/thebom/vision-therapy-webapp/remote.html): đổi 3 `<script>` Firebase sang `js/vendor/firebase-*-compat.js` (bỏ CDN ngoài).
  2. [remote_client.js](file:///home/thebom/vision-therapy-webapp/js/remote_client.js):
     - Bỏ toàn bộ `joinRequests` / polling chờ duyệt.
     - Đọc `#kiosk=...&k=...` → lưu `localStorage['vt.remote.phone.cred.v3']` → `history.replaceState` giữ `#kiosk=...` (ẩn `k=`).
     - Tính `channelId` → subscribe trực tiếp `onChannel()` → nhận mirror & bật điều khiển ngay lập tức.
     - Phân biệt rành mạch 3 trạng thái:
       - `waiting_host` / `hostHeartbeatAt > 65s`: hiện banner vàng *"Màn chính đang ngoại tuyến — đang chờ kết nối lại…"* (tự hồi khi Host mở).
       - Mất mạng cục bộ: tự reconnect, không khóa vĩnh viễn.
       - `revoked` / `permission-denied`: hiện overlay khóa *"Khóa Remote đã bị thu hồi hoặc thay đổi — quét lại mã QR trên màn chính"* và xóa secret đã thu hồi khỏi `localStorage`.
  3. `js/remote_ui.js` + `css/remote.css`:
     - Drawer/Bottom Sheet **Chọn bài (27 bài, 6 nhóm)** ngay từ nút `📋 Đổi bài ▾` trên header; hỗ trợ lọc nhóm nhanh, highlight bài đang mở.
     - **Generic View Engine** render từ `mirror` (`metrics`, `eyes`, `nav`, `shuffle`, `dpad`, `choices`, `actions`, `save`, `note`) cùng 3 view chuyên biệt (`etdrs`, `va`, `m1`).
     - Bảo đảm `css/remote.css` không thêm `z-index` số cứng mới ngoài baseline.
- **Tiêu chí nghiệm thu Đợt 3**:
  - Mở link cố định trên tab điện thoại `390×844`: kết nối tức thì (**0 popup xác nhận trên Host**), hiện mirror + điều khiển ngay.
  - Reload tab điện thoại (kể cả khi URL chỉ còn `#kiosk=...`): tự đọc `localStorage` và kết nối lại ngay.
  - Bấm `📋 Đổi bài ▾` chọn chuyển qua lại giữa ETDRS / Snellen / Bảng Xa / Bảng Gần: Host đổi bài, điện thoại đổi view đúng bài, không tràn ngang (`overflowX <= 2`), mọi nút ≥ 44px.
  - Mở bài chưa có adapter chuyên biệt: Generic Fallback vẫn hiển thị tên bài + điều hướng cơ bản (không trắng, không còn màn *"chưa hỗ trợ Remote"*).
  - Kiểm tra `audit:ui` pass phần kiểm tra `z-index` và viewport `390×844`.

## Đợt 4 — Phủ Remote Adapters cho TOÀN BỘ 27/27 Test Khám
- **Phạm vi file**:
  - Mới: `js/remote_adapters.js`
  - Hook nhẹ `window.__remotePublishMirror?.()` khi state thay đổi cục bộ trong 23 module (tuyệt đối **không sửa** `modules/maddox_grid_module.js`, **không sửa** cỡ/màu optotype hay công thức hiệu chuẩn).
  - Nâng cấp nhỏ `va_chart_unified.js` (thêm `ACTION: toggle_layout` trong `handleRemoteCommand` và trả danh sách layout khả dụng trong `getMirrorState`, không đụng công thức cỡ chữ).
- **Chia 2 chặng nhỏ để OpenCode kiểm chứng gọn**:
  - **Chặng 4A (16 bài thủ công, sắc giác, thần kinh)**: `near-vision-npoint`, `astigmatism`, `binocular`, `accommodation`, `jcc-simulation`, `dynamic-vergence`, `retina-amsler`, `retina-ishihara`, `retina-hrr`, `color-vision-d15`, `retina-pelli-robson`, `neuro-red-desat`, `neuro-okn`, `neuro-duochrome`, `schober-heterophoria`, `maddox-grid` (bọc hoàn toàn ngoài `maddox_grid_module.js`).
  - **Chặng 4B (7 bài Nhi khoa & Auto)**: `dynamic-fixation`, `hiding-heidi`, `far-vision-auto-distance-va`, `near-vision-auto-near-va`, `far-vision-auto-bcva-crowding`, `retina-auto-contrast-e`, `binocular-auto-stereo-random-dot`.
- **Lưu ý an toàn lâm sàng bắt buộc**:
  - `neuro-okn`: lệnh bắt đầu kích thích từ Remote chỉ chạy sau khi bác sĩ xác nhận cảnh báo chống chỉ định động kinh nhạy sáng (không bỏ qua cảnh báo an toàn).
  - `neuro-okn` & `dynamic-fixation` & `maddox-grid`: **KHÔNG** publish mirror trong vòng `requestAnimationFrame` — chỉ publish ở sự kiện rời rạc (đổi thông số, đổi chế độ, tạm dừng, lưu).
  - Mọi nút Lưu từ Remote (`SAVE`) đều chạy qua đúng hàm lưu EMR của module trên Host; chưa mở phiên khám thì từ chối lưu giả và giữ nguyên số đo.
- **Tiêu chí nghiệm thu Đợt 4**:
  - 27/27 bài Khám đều có `getMirrorState` (trực tiếp hoặc qua `remote_adapters.js`) trả payload hợp lệ, không PHI, ≤ 4KB.
  - 100% lệnh điều khiển chính của từng bài (đối chiếu bảng mục 2.3.C) thực thi thật trên Host và phản hồi lại mirror trên điện thoại.
  - `git diff modules/maddox_grid_module.js` rỗng (0 dòng thay đổi); `git diff js/calibration.js` rỗng.
  - Toàn bộ `npm run test:unit` (D-15, HRR, Dynamic Vergence, Dynamic Fixation, Maddox, Duochrome...) PASS 100%.

## Đợt 5 — E2E Smoke 27/27 + Dual-Transport LAN/Firestore + SW Precache + Tài liệu Triển khai
- **Phạm vi file**:
  - Sửa: [run-ui-smoke.js](file:///home/thebom/vision-therapy-webapp/tests/run-ui-smoke.js), [README.md](file:///home/thebom/vision-therapy-webapp/tools/lan-relay/README.md)
  - Chạy sinh tự động: `npm run sw:gen` (cập nhật `sw-precache.js`, `sw.js`, `version.json`)
- **Công việc**:
  1. Cập nhật khối test Remote trong `tests/run-ui-smoke.js` (ghi rõ lý do thay thế các assert của flow xác nhận tay v2.1 bằng flow link cố định v3 trong commit message):
     - Zero-confirm mở link cố định `#kiosk=...&k=...` là thấy mirror + điều khiển ngay.
     - F5 cả Host lẫn Phone vẫn giữ nguyên link và kết nối.
     - Sai `secret` → bị khóa ngay, không thấy mirror, không gửi được lệnh.
     - Thu hồi (`revoke`) → điện thoại khóa ngay; Đổi khóa (`rotate`) → link cũ chết, link mới sống.
     - Không chứa PHI trong bản ghi Firestore mock lẫn LAN relay.
     - `SELECT_TEST` đổi bài từ Remote (gồm cả guard khi đang chơi M1).
     - **Vòng lặp kiểm chứng đủ 27/27 bài Khám** trên Host + Remote `390×844`: không bài nào trắng/unsupported, có mirror hợp lệ, `overflowX <= 2`, nút ≥ 44px, thực thi ít nhất 1 lệnh thật cho mỗi nhóm bài.
     - **Dual-transport thật**: khởi chạy `lan-relay.py` trên cổng test đồng thời với Firestore mock; kiểm tra điện thoại LAN và điện thoại Firestore cùng thấy mirror + điều khiển; giả lập rút WAN (`NetworkMonitor` offline) → điện thoại LAN vẫn điều khiển bình thường.
     - Giữ nguyên 100% check M1 (`catch`).
  2. Chạy `npm run sw:gen` và kiểm `npm run sw:check` sạch.
  3. Cập nhật [tools/lan-relay/README.md](file:///home/thebom/vision-therapy-webapp/tools/lan-relay/README.md): danh sách file cần copy vào `/opt/vision-therapy-webapp` (bổ sung `js/remote_catalog.js`, `js/remote_kiosk_store.js`, `js/remote_ui.js`, `js/remote_adapters.js` nếu client cần — thực tế client chỉ cần `remote-lan.html`, `css/remote.css`, `js/remote_client.js`, `js/remote_protocol.js`, `js/remote_catalog.js`, `js/remote_ui.js`, `icons/`), hướng dẫn ghim link cố định lên điện thoại phòng khám, cách thu hồi/đổi khóa, và nhắc publish [firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules) trên Firebase Console.
- **Tiêu chí nghiệm thu Đợt 5 (Cổng phát hành cuối)**:
  - `npm run sw:check` → 0 lỗi.
  - `npm run test:unit` → PASS 100%.
  - `npm run test:ui` (với `LD_LIBRARY_PATH` + `FONTCONFIG_*`) → PASS 100%, xuất đủ artifact ảnh chụp Remote `390×844` (Picker 27 bài, ETDRS, Generic/Ishihara, Auto D-Pad, M1).
  - `npm run audit:ui` → 0 lỗi nghiêm trọng trên 27 bài + 13 game + 33 asset + 3 viewport + regression + `z-index`.
  - Lưu ý triển khai production: **publish `firestore.rules` lên Firebase Console trước** khi push lên `main` (GitHub Pages), và cập nhật `/opt/vision-therapy-webapp` + restart `lan-relay.service` trên kiosk.

---

# 4. Điểm cần bác sĩ / chủ dự án chốt trước khi giao OpenCode
1. **Chuyển đổi Rules trên production**: Khi publish `firestore.rules` mới, có muốn giữ tạm nhánh `RemoteRooms/{roomId}` cũ song song với `RemoteKiosks/{kioskId}` trong 1 bản phát hành (tránh đứt kết nối máy nào chưa cập nhật SW) hay bỏ hẳn nhánh cũ luôn? *(Khuyến nghị: giữ tạm 1 bản phát hành rồi dọn ở bản sau.)*
2. **OKN trên Remote**: Xác nhận giữ yêu cầu bác sĩ phải tích xác nhận cảnh báo động kinh nhạy sáng trước khi bấm Bắt đầu OKN từ Remote (không chạy tắt bỏ qua cảnh báo).
3. **Vùng cấm sửa trong `AGENTS.md`**: Giao thức Remote (`js/remote_*.js`, `tools/lan-relay/lan-relay.py`) nằm trong mục cần duyệt riêng — xác nhận cho phép OpenCode triển khai 5 đợt theo spec này (riêng `modules/maddox_grid_module.js`, `js/calibration.js`, `js/offline_sync_queue.js` và cỡ/màu optotype vẫn giữ nguyên bất biến 100%).
