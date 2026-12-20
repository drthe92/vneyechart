# LAN Relay — Remote v3 (kiosk cố định) + B9

Relay nhỏ chạy **trên chính kiosk** (AOpen DE3450) để điện thoại điều khiển màn
chính qua **mạng nội bộ (LAN)** kể cả khi mất Internet (WAN). Remote v3 chạy
**song song 2 kênh** trên Host: LAN Relay (nếu relay sống) + Firestore
(Internet). Điện thoại dùng link cố định của kiosk, **không còn xác nhận ghép
nối từng lần**.

- 1 file Python 3, **không cần cài thư viện ngoài** (Ubuntu 24.04 có sẵn Python 3).
- Bind `0.0.0.0`, cổng cố định **8787**. Không ghi cứng IP: relay tự dò IPv4 LAN
  của máy và báo về Host qua kết nối localhost (`hello.lanUrls`) để tạo link/QR;
  IP được dò lại mỗi lần `/health` hoặc WS `hello` (không kẹt rỗng khi service
  boot trước DHCP).
- Kiosk cố định lưu định danh trong `localStorage['vt.remote.kiosk.v3']`
  (`kioskId`, `hostMasterKey`, `pairSecret`, `keyVersion`, `revoked`); **không
  dùng cookie**. `pairSecret` chỉ nằm trong fragment `#` của link.
- Relay xác thực `channelId = SHA-256("vt-ch-v3:" + kioskId + ":" + pairSecret)`
  bằng `hmac.compare_digest`; không lưu PHI, không ghi log nội dung
  mirror/commands, không ghi đĩa.

## BẮT BUỘC: policy Chrome trên kiosk (Local Network Access)

Từ Chrome 147 (2026), **WebSocket tới loopback/LAN bị Local Network Access (LNA)
chặn** khi trang gốc là HTTPS public — và WebSocket **không hiện prompt xin
quyền**, nên mặc định sẽ nhận `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`.
Đây là lý do phải cài policy doanh nghiệp trên máy master (ảnh hưởng mọi máy
clone). File mẫu: `chrome-policy/vision-remote-lan.json`.

```sh
# Google Chrome trên Ubuntu
sudo mkdir -p /etc/opt/chrome/policies/managed
sudo cp /opt/vision-therapy-webapp/tools/lan-relay/chrome-policy/vision-remote-lan.json \
        /etc/opt/chrome/policies/managed/
sudo chmod 644 /etc/opt/chrome/policies/managed/vision-remote-lan.json

# Nếu kiosk dùng Chromium (không phải Google Chrome):
# sudo mkdir -p /etc/chromium/policies/managed
# sudo cp ... /etc/chromium/policies/managed/

# Kiểm tra sau khi mở Chrome: chrome://policy → LoopbackNetworkAllowedForUrls = OK
```

Policy chỉ mở quyền LNA cho đúng origin `https://app.matcauvong.com`; không mở
toàn bộ. Nếu đổi domain app, sửa cả 3 mảng trong file JSON.

## Vì sao thiết kế này tránh mixed content

| Kết nối | Scheme | Ghi chú |
|---|---|---|
| Host (`https://app.matcauvong.com`) → relay | `ws://127.0.0.1:8787` | Chrome coi `127.0.0.1` là secure context → **không bị chặn mixed content**; nhưng vẫn cần policy LNA ở trên (WebSocket không prompt). |
| Điện thoại → trang remote LAN | `http://<IP-LAN>:8787/remote-lan.html` | Relay phục vụ trang; link cố định `#kiosk=...&k=...`. |
| Điện thoại → relay WebSocket | `ws://<IP-LAN>:8787/ws` | Trang và WS cùng scheme `http`/`ws`, cùng host → **không mixed content, không cần LNA** (local → same host). |

Link cố định:

- LAN: `http://<IP-LAN-KIOSK>:8787/remote-lan.html#kiosk=<kioskId>&k=<pairSecret>`
- Internet (Firestore): `https://app.matcauvong.com/remote.html#kiosk=<kioskId>&k=<pairSecret>`

`pairSecret` chỉ nằm trong fragment `#` (không bao giờ ở query `?`). Điện thoại
tự ẩn `k=` khỏi thanh địa chỉ sau lần mở đầu và lưu secret theo `kioskId` vào
`localStorage['vt.remote.phone.cred.v3']`; các lần mở sau (kể cả chỉ còn
`#kiosk=...` hoặc mất hash) tự kết nối lại ngay, **0 popup xác nhận trên Host**.

## Cài đặt (làm trên máy MASTER trước khi chụp image Clonezilla)

> Yêu cầu: đã copy webapp vào `/opt/vision-therapy-webapp`. Trang remote LAN
> dùng chung client với Firestore nên tối thiểu cần các file sau (copy cả repo
> cũng được):
>
> ```
> remote-lan.html
> css/remote.css
> js/remote_client.js
> js/remote_protocol.js
> js/remote_catalog.js
> js/remote_ui.js
> icons/
> ```
>
> `js/remote_kiosk_store.js` và `js/remote_adapters.js` chỉ Host/app chính dùng
> (không bắt buộc trên trang LAN, nhưng copy cả repo thì luôn đồng bộ).

```sh
# 1) User hệ thống (bỏ qua nếu dùng user kiosk hiện có — sửa User= trong unit)
sudo useradd --system --no-create-home --shell /usr/sbin/nologin vision

# 2) Cài service
sudo cp /opt/vision-therapy-webapp/tools/lan-relay/lan-relay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lan-relay.service

# 3) Policy Chrome (BẮT BUỘC — xem mục LNA phía trên)
sudo mkdir -p /etc/opt/chrome/policies/managed
sudo cp /opt/vision-therapy-webapp/tools/lan-relay/chrome-policy/vision-remote-lan.json \
        /etc/opt/chrome/policies/managed/

# 4) Kiểm tra
systemctl status lan-relay.service --no-pager
curl -s http://127.0.0.1:8787/health
curl -s http://<IP-LAN-CUA-MAY>:8787/health   # từ điện thoại cùng Wi-Fi
# mở chrome://policy → LoopbackNetworkAllowedForUrls: OK
```

Không cần cài thêm gói nào. Nếu bật `ufw`: `sudo ufw allow 8787/tcp`.

**Bắt buộc:** `systemctl enable` phải chạy trên máy master **trước khi** chụp
image Clonezilla 24.04, để mọi máy clone đều tự chạy relay khi khởi động. Mỗi
máy clone có IP riêng nên link/relay không xung đột trên cùng LAN.

### Cập nhật app về sau (và triển khai Remote v3)

Mỗi lần release có đổi Remote, làm theo thứ tự:

1. **Publish `firestore.rules` lên Firebase Console trước** (thêm khối
   `RemoteKiosks/{kioskId}` + `channels/{channelId}` + `commands/{cmdId}`; giữ
   tạm `RemoteRooms` 1 bản phát hành để máy chưa cập nhật SW không đứt). Chưa
   publish rules mà đã push `main` thì Host/Client v3 sẽ bị `permission-denied`.
2. Push webapp lên `main` (GitHub Pages).
3. Trên từng kiosk: copy lại tối thiểu các file sau vào
   `/opt/vision-therapy-webapp` (relay đọc file mỗi request,
   `Cache-Control: no-store`, không cần restart chỉ vì file tĩnh; nhưng nên
   `sudo systemctl restart lan-relay.service` sau khi cập nhật để chắc chắn
   process Python đang chạy bản mới):

   ```
   remote-lan.html
   css/remote.css
   js/remote_client.js
   js/remote_protocol.js
   js/remote_catalog.js
   js/remote_ui.js
   icons/
   ```

   Kèm `tools/lan-relay/lan-relay.py` nếu chạy relay từ repo; nếu unit trỏ
   thẳng tới `/opt/vision-therapy-webapp/tools/lan-relay/lan-relay.py` thì copy
   cả file này rồi restart service.

### Ghim link cố định lên điện thoại phòng khám

1. Trên Host (màn chính), mở app — Remote v3 **tự khởi động ngầm** (không cần
   bấm nút QR mỗi lần boot). Bấm nút Remote trên sidebar để xem 2 khối link/QR:
   **LAN nội bộ** và **Internet (Firestore)**.
2. Trên điện thoại cố định: mở link LAN (ưu tiên khi cùng Wi-Fi phòng khám)
   hoặc link Internet. Không cần bấm chấp nhận trên Host; điện thoại vào thẳng
   giao diện điều khiển.
3. Ghim link: trình duyệt → **Thêm vào màn hình chính / Dấu trang**. Có thể
   dùng link LAN làm chính và link Internet làm dự phòng (cả hai đều trỏ cùng
   một kiosk; link có `#kiosk=...`, secret đã được ẩn khỏi thanh địa chỉ và lưu
   trong máy).
4. Reload trang hoặc mở lại từ icon đã ghim: tự lấy secret đã lưu để kết nối
   lại; nếu Host tắt máy, điện thoại hiện banner *"Màn chính đang ngoại tuyến —
   đang chờ kết nối lại…"* và tự hồi khi Host bật lên (không hết hạn giữa ca).

### Thu hồi / Đổi khoá

Trong Panel Remote trên Host:

- **Thu hồi Remote**: ghi `revoked = true` và đóng kênh hiện tại (`status =
  revoked`, `mirror = null`). Mọi điện thoại đang mở bị khoá ngay với thông báo
  *"Khóa Remote đã bị thu hồi hoặc thay đổi — quét lại mã QR trên màn chính"*;
  mọi lệnh mới bị relay/Rules từ chối. Bấm **Bật lại Remote** để mở lại kênh cũ.
- **Đổi khoá bí mật mới**: sinh `pairSecret` mới, tính `channelId` mới, đóng
  kênh cũ (`revoked`), dọn lệnh, tăng `keyVersion`, cập nhật `activeChannelId`
  và mở kênh mới với mirror hiện tại. Link/QR cũ chết hoàn toàn; quét lại link
  mới trên điện thoại. Có hộp xác nhận trên Host trước khi đổi.

## Chạy tay (dev/test)

```sh
python3 tools/lan-relay/lan-relay.py --port 8787 --root .
# mở http://127.0.0.1:8787/health
```

Tuỳ chọn: `--host`, `--port`, `--root`; biến môi trường `LAN_RELAY_PORT`,
`LAN_RELAY_ROOT`. Cổng mặc định 8787; test UI có thể override bằng
`window.__lanRelayPort` (chỉ trong test, production luôn 8787).

## Kiểm tra nhanh trên kiosk

1. Mở app (có hoặc không có WAN). Panel Remote hiện trạng thái **LAN + Internet
   song song** (hoặc kênh còn sống) cùng link/QR cố định của kiosk.
2. Điện thoại cùng Wi-Fi mở link LAN `http://<IP-LAN>:8787/remote-lan.html#kiosk=...&k=...`
   → **vào thẳng**, không có popup xác nhận trên Host, thấy mirror + điều khiển.
3. Điều khiển ETDRS (▶/◀/Đổi chữ), chọn bài trong **📋 Đổi bài** (27 bài Khám),
   và M1 (Tạm dừng/Tắt tiếng/Dừng & Lưu) bình thường.
4. Rút WAN (vẫn cắm LAN): điện thoại LAN vẫn điều khiển bình thường; có WAN lại
   Host tự đồng bộ Firestore song song.
5. Thử **Thu hồi** → điện thoại khoá ngay; **Đổi khoá** → link cũ chết, link
   mới mở được ngay.

## Bảo mật / giới hạn

- Relay chỉ nên chạy trong LAN phòng khám; **không** mở cổng 8787 ra Internet.
- Truy cập kênh cần đúng `kioskId` + `pairSecret` 120-bit (suy ra `channelId`
  128-bit); không có mật khẩu mặc định, không còn duyệt tay từng lần.
- Ai có link/QR hợp lệ đều có thể mở cùng lúc (nhiều thiết bị cùng link); khi
  mất điện thoại, dùng **Đổi khoá** hoặc **Thu hồi** trên Host để cắt ngay.
- Điện thoại nối trước khi Host kịp mở kiosk sẽ nhận `channel:waiting_host`
  (giữ màn hình chờ) và tự nhận mirror ngay khi Host mở lên; chỉ bị
  `permission-denied` khi kiosk đã tồn tại và sai `channelId`/đã thu hồi.
- Relay không lưu PHI, không log nội dung; dữ liệu kiosk/channel/commands chỉ
  nằm trong RAM và được dọn dần; trang remote LAN dùng chung
  `js/remote_client.js` + `js/remote_protocol.js` + `js/remote_catalog.js` +
  `js/remote_ui.js` với Remote Firestore, chỉ khác bootstrap transport
  (`window.__remoteLanConfig`).
- Firestore Rules (`RemoteKiosks`, `channels`, `commands`) là lớp kiểm soát
  thật trên Internet: điện thoại chỉ đọc được channel đang `online` thuộc
  `activeChannelId` khi kiosk chưa thu hồi, và chỉ được append command đúng
  whitelist 17 lệnh; không đọc được doc kiosk hay danh sách lệnh.
