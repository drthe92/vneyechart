# LAN Relay — Remote LAN WebSocket (PWA B9)

Relay nhỏ chạy **trên chính kiosk** (AOpen DE3450) để điện thoại điều khiển màn
chính khi **mất Internet (WAN) nhưng còn mạng nội bộ (LAN)**. Remote Firestore
giữ nguyên song song; app chọn transport theo trạng thái mạng.

- 1 file Python 3, **không cần cài thư viện ngoài** (Ubuntu 24.04 có sẵn Python 3).
- Bind `0.0.0.0`, cổng cố định **8787**. Không ghi cứng IP: relay tự dò IPv4 LAN
  của máy và báo về Host qua kết nối localhost (`hello.lanUrls`) để tạo QR.
- Không lưu PHI, không ghi log nội dung mirror/commands, không ghi đĩa.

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
| Điện thoại → trang remote | `http://<IP-LAN>:8787/remote-lan.html` | Relay phục vụ trang; QR chứa URL này. |
| Điện thoại → relay WebSocket | `ws://<IP-LAN>:8787/ws` | Trang và WS cùng scheme `http`/`ws`, cùng host → **không mixed content, không cần LNA** (local → same host). |

`pairSecret` chỉ nằm trong fragment `#r=...&k=...` của URL (không query), giống
Remote Firestore. Host vẫn xác nhận ghép nối trên màn chính (modal Chấp nhận /
Từ chối); pairSecret sai bị relay từ chối ngay.

## Cài đặt (làm trên máy MASTER trước khi chụp image Clonezilla)

> Yêu cầu: đã copy webapp vào `/opt/vision-therapy-webapp` (tối thiểu
> `remote-lan.html`, `css/remote.css`, `js/remote_client.js`,
> `js/remote_protocol.js`, `icons/`; copy cả repo cũng được).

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
máy clone có IP riêng nên QR/relay không xung đột trên cùng LAN.

### Cập nhật app về sau

Relay phục vụ bản tĩnh trong `--root` (mặc định `/opt/vision-therapy-webapp`),
không phải bản trên Firebase Hosting. Mỗi lần release có đổi remote, copy lại
tối thiểu các file sau vào `/opt/vision-therapy-webapp` (không cần restart
service vì file được đọc mỗi request, `Cache-Control: no-store`):

```
remote-lan.html
css/remote.css
js/remote_client.js
js/remote_protocol.js
icons/
```

## Chạy tay (dev/test)

```sh
python3 tools/lan-relay/lan-relay.py --port 8787 --root .
# mở http://127.0.0.1:8787/health
```

Tuỳ chọn: `--host`, `--port`, `--root`; biến môi trường `LAN_RELAY_PORT`,
`LAN_RELAY_ROOT`. Cổng mặc định 8787; test UI có thể override bằng
`window.__lanRelayPort` (chỉ trong test, production luôn 8787).

## Kiểm tra nhanh trên kiosk

1. Mở app, bấm nút Remote QR khi **đã rút WAN** (vẫn cắm LAN).
2. Panel hiện **Remote LAN (cùng Wi-Fi)** + QR `http://<IP-LAN>:8787/remote-lan.html#r=...&k=...`.
3. Điện thoại cùng Wi-Fi quét QR → bấm **Chấp nhận** trên màn chính.
4. Điều khiển ETDRS (▶/◀/Đổi chữ) và M1 (Tạm dừng/Tắt tiếng) bình thường.

## Bảo mật / giới hạn

- Relay chỉ nên chạy trong LAN phòng khám; **không** mở cổng 8787 ra Internet.
- Truy cập room cần `pairSecret` 80-bit + Host xác nhận; không có mật khẩu mặc định.
- Relay không xác thực người dùng cuối (không có Firebase Auth trong LAN). Ai có
  QR trong 15 phút mới gửi được yêu cầu ghép, và Host vẫn phải bấm Chấp nhận.
- Trang remote LAN dùng chung `js/remote_client.js` + `js/remote_protocol.js`
  với Remote Firestore; chỉ khác bootstrap transport (`window.__remoteLanConfig`).
- Relay không lưu mirror/commands sau khi room hết hạn +10 phút (dọn trong RAM).
