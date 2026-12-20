#!/usr/bin/env python3
"""lan-relay.py — Relay WebSocket LAN cho Remote v3 (kiosk cố định) + B9.

MỤC ĐÍCH
  Chạy trên CHÍNH KIOSK (AOpen DE3450). Khi mất Internet (WAN) nhưng còn mạng
  nội bộ, điện thoại vẫn điều khiển màn chính qua WebSocket LAN:
    - Host (trang https://app.matcauvong.com) nối ws://127.0.0.1:<port>.
      Chrome coi 127.0.0.1 là secure context nên không bị chặn mixed content.
    - Điện thoại quét QR mở http://<IP-LAN-KIOSK>:<port>/remote-lan.html rồi
      nối ws:// cùng host/port → cùng scheme http, không mixed content.
    - IP LAN do relay tự dò và báo về Host qua kết nối localhost (hello.lanUrls),
      KHÔNG ghi cứng IP: mỗi máy clone có IP riêng.

PHẠM VI
  - KIOSKS[kioskId] (v3): xác thực channelId bằng hmac.compare_digest, không
    duyệt tay; phone nối trước Host nhận channel:waiting_host rồi tự nhận
    mirror khi Host mở. Vẫn giữ ROOMS cũ 1 bản phát hành.
  - KHÔNG lưu PHI, KHÔNG ghi log nội dung mirror/commands, không ghi đĩa.
  - pairSecret nằm trong fragment của URL (do Host tạo); relay chỉ kiểm tra.
  - Bind 0.0.0.0 (mặc định), cổng cố định 8787.

PHỤ THUỘC
  Không cần cài thêm gì: Python 3 có sẵn trên Ubuntu 24.04.

CHẠY
  python3 tools/lan-relay/lan-relay.py --port 8787 --root .
  # hoặc: LAN_RELAY_ROOT=/opt/vision-therapy-webapp lan-relay.py

Xem tools/lan-relay/README.md để cài systemd + chuẩn bị image master.
"""

import argparse
import base64
import hashlib
import hmac
import json
import os
import socket
import struct
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

DEFAULT_PORT = 8787
DEFAULT_HOST = "0.0.0.0"
MAX_FRAME_BYTES = 256 * 1024
ROOM_KEEP_AFTER_EXPIRY_SEC = 600
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

# Khớp COMMAND_WHITELIST (17 lệnh) trong js/remote_protocol.js — không thêm ở đây.
COMMAND_WHITELIST = {
    "SELECT_TEST", "NEXT", "PREV", "SHUFFLE", "BACK",
    "SET_EYE", "SET_LENS", "SET_OPTOTYPE", "SCORE_SET", "LETTER_TOGGLE", "SAVE",
    "ACTION", "DPAD",
    "PAUSE", "MUTE", "STOP_AND_SAVE", "DISCONNECT",
}

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
}

ROOMS = {}
ROOMS_LOCK = threading.RLock()
KIOSKS = {}
KIOSKS_LOCK = threading.RLock()
# kioskId -> [{"conn": WsConn, "channelId": str}] — phone chờ Host mở kiosk/kênh.
WAITING = {}
SERVER_STATE = {"lan_urls": [], "port": DEFAULT_PORT}


# ----------------------------------------------------------------------------
# Địa chỉ LAN thật của máy (không hard-code IP)
# ----------------------------------------------------------------------------
def _ioctl_ipv4(ifname):
    """Lấy IPv4 của interface qua SIOCGIFADDR (Linux). Trả None nếu không có."""
    try:
        import fcntl
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            packed = struct.pack("256s", ifname[:15].encode("utf-8"))
            res = fcntl.ioctl(sock.fileno(), 0x8915, packed)  # SIOCGIFADDR
            return socket.inet_ntoa(res[20:24])
        finally:
            sock.close()
    except Exception:
        return None


def _primary_ipv4():
    """IP của route mặc định (không gửi gói tin nào) — dùng xếp hạng ưu tiên."""
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("8.8.8.8", 80))
            return sock.getsockname()[0]
        finally:
            sock.close()
    except Exception:
        return None


def _lan_rank(ip):
    if ip.startswith("192.168."):
        return 0
    if ip.startswith("10."):
        return 1
    if ip.startswith("172."):
        try:
            second = int(ip.split(".")[1])
            if 16 <= second <= 31:
                return 2
        except Exception:
            pass
    return 3


def collect_lan_ips():
    """Danh sách IPv4 không loopback, ưu tiên interface có route mặc định."""
    ips = []
    primary = _primary_ipv4()
    if primary and not primary.startswith("127."):
        ips.append(primary)
    try:
        for _, name in socket.if_nameindex():
            if name == "lo":
                continue
            ip = _ioctl_ipv4(name)
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    return ips


def lan_urls_for(port):
    return ["http://%s:%d" % (ip, port) for ip in
            sorted(collect_lan_ips(), key=_lan_rank)]


def refresh_lan_urls():
    """Dò lại IPv4 LAN mỗi lần /health hoặc WS hello (tránh rỗng khi boot trước DHCP)."""
    urls = lan_urls_for(SERVER_STATE.get("port") or DEFAULT_PORT)
    SERVER_STATE["lan_urls"] = urls
    return urls


# ----------------------------------------------------------------------------
# Phòng (in-memory, không ghi đĩa, không log nội dung)
# ----------------------------------------------------------------------------
class Room:
    def __init__(self, room_id, data, host_conn):
        self.id = room_id
        self.data = dict(data)
        self.host = host_conn
        self.secret = str(data.get("pairSecret") or "")
        self.joins = {}
        self.commands = {}
        self.phones = set()
        self.last_seen = time.time()
        self.cmd_counter = 0

    @property
    def status(self):
        return self.data.get("status")


def room_view(room):
    return dict(room.data)


def _expired(room, now=None):
    expires = room.data.get("expiresAt")
    if isinstance(expires, (int, float)):
        return (now or time.time() * 1000) >= expires
    return False


def _authorized_viewer(room, conn):
    uid = conn.uid
    if not uid:
        return False
    if room.data.get("hostUid") == uid:
        return True
    remote_uid = room.data.get("remoteUid")
    if remote_uid and remote_uid == uid:
        return True
    if room.status == "waiting" and conn.role == "phone" and uid in room.joins:
        return True
    return False


def _push_room(room):
    with ROOMS_LOCK:
        conns = list(room.phones)
    payload = {"t": "room:state", "roomId": room.id, "room": room_view(room)}
    for conn in conns:
        conn.send_json_safe(payload)


def _push_join(room):
    host = room.host
    if not host:
        return
    with ROOMS_LOCK:
        requests = [dict(v, uid=u, id=u) for u, v in room.joins.items()]
    host.send_json_safe({"t": "join:list", "roomId": room.id, "requests": requests})


def _push_commands(room):
    host = room.host
    if not host:
        return
    with ROOMS_LOCK:
        commands = [dict(v, id=cid) for cid, v in room.commands.items()]
    host.send_json_safe({"t": "commands:list", "roomId": room.id, "commands": commands})


# ----------------------------------------------------------------------------
# Kiosk v3 (in-memory; không ghi đĩa, không log nội dung)
# ----------------------------------------------------------------------------
class Kiosk:
    def __init__(self, kiosk_id, data, host_conn):
        self.id = kiosk_id
        self.host_uid = str(data.get("hostUid") or "")
        self.host_proof = str(data.get("hostProof") or "")
        self.active_channel_id = str(data.get("activeChannelId") or "")
        self.revoked = bool(data.get("revoked"))
        self.key_version = data.get("keyVersion", 1)
        self.channels = {}          # channelId -> data
        self.commands = {}          # cmdId -> data (chỉ kênh active)
        self.phones = set()         # conn đang subscribe channel
        self.cmd_subs = {}          # conn -> channelId (host nghe lệnh)
        self.host = host_conn
        self.last_seen = time.time()
        self.cmd_counter = 0

    @property
    def channel_data(self):
        return self.channels.get(self.active_channel_id)


def kiosk_view(kiosk):
    return {
        "kioskId": kiosk.id,
        "hostUid": kiosk.host_uid,
        "activeChannelId": kiosk.active_channel_id,
        "revoked": kiosk.revoked,
        "keyVersion": kiosk.key_version,
    }


def _channel_available_state(kiosk, channel_id):
    """'ok' | 'waiting' | 'denied' — chỉ denied khi kiosk tồn tại và sai/revoked."""
    if kiosk is None:
        return "waiting"
    if kiosk.revoked:
        return "denied"
    if not channel_id or not hmac.compare_digest(str(channel_id), str(kiosk.active_channel_id)):
        return "denied"
    ch = kiosk.channels.get(kiosk.active_channel_id)
    if not isinstance(ch, dict):
        return "waiting"
    status = ch.get("status")
    if status == "online":
        return "ok"
    if status == "revoked":
        return "denied"
    return "waiting"


def _channel_view(kiosk, channel_id):
    ch = kiosk.channels.get(channel_id)
    return dict(ch) if isinstance(ch, dict) else None


def _waiting_add(kiosk_id, conn, channel_id):
    with KIOSKS_LOCK:
        entries = WAITING.setdefault(kiosk_id, [])
        exists = any(e["conn"] is conn and e["channelId"] == channel_id for e in entries)
        if not exists:
            entries.append({"conn": conn, "channelId": channel_id})
    conn.waiting_kiosks.add((kiosk_id, channel_id))


def _notify_waiting_kiosk(kiosk):
    deliver = []
    denied = []
    with KIOSKS_LOCK:
        entries = WAITING.get(kiosk.id) or []
        keep = []
        for entry in entries:
            conn = entry["conn"]
            cid = entry["channelId"]
            if conn.closed:
                continue
            state = _channel_available_state(kiosk, cid)
            if state == "ok":
                conn.kiosk_channels[kiosk.id] = cid
                kiosk.phones.add(conn)
                deliver.append((conn, cid))
            elif state == "denied":
                denied.append((conn, cid))
            else:
                keep.append(entry)
        if keep:
            WAITING[kiosk.id] = keep
        else:
            WAITING.pop(kiosk.id, None)
        views = {cid: _channel_view(kiosk, cid) for _, cid in deliver}
    for conn, cid in denied:
        conn.waiting_kiosks.discard((kiosk.id, cid))
        conn.send_json_safe({
            "t": "permission-denied", "kioskId": kiosk.id, "channelId": cid,
            "message": "Kênh Remote không hợp lệ hoặc đã bị thu hồi",
        })
    for conn, cid in deliver:
        conn.waiting_kiosks.discard((kiosk.id, cid))
        conn.send_json_safe({
            "t": "channel:state", "kioskId": kiosk.id, "channelId": cid,
            "channel": views.get(cid),
        })


def _push_kiosk_channel(kiosk, channel_id):
    with KIOSKS_LOCK:
        view = _channel_view(kiosk, channel_id)
        if view is None:
            return
        conns = [c for c in kiosk.phones if c.kiosk_channels.get(kiosk.id) == channel_id]
    payload = {
        "t": "channel:state", "kioskId": kiosk.id,
        "channelId": channel_id, "channel": view,
    }
    for conn in conns:
        conn.send_json_safe(payload)


def _revoke_kiosk_channel_watchers(kiosk, channel_id):
    with KIOSKS_LOCK:
        targets = [c for c in kiosk.phones if c.kiosk_channels.get(kiosk.id) == channel_id]
        view = _channel_view(kiosk, channel_id) or {"hostUid": kiosk.host_uid, "status": "revoked", "mirror": None}
        view = dict(view)
        view["status"] = "revoked"
        view["mirror"] = None
        for conn in targets:
            kiosk.phones.discard(conn)
            conn.kiosk_channels.pop(kiosk.id, None)
    payload = {
        "t": "channel:state", "kioskId": kiosk.id,
        "channelId": channel_id, "channel": view,
    }
    for conn in targets:
        conn.send_json_safe(payload)


def _revoke_inactive_kiosk_channels(kiosk, keep_channel_id=None):
    with KIOSKS_LOCK:
        targets = []
        for conn in list(kiosk.phones):
            cid = conn.kiosk_channels.get(kiosk.id)
            if cid is None:
                continue
            if keep_channel_id is not None and cid == keep_channel_id:
                continue
            targets.append((conn, cid))
            kiosk.phones.discard(conn)
            conn.kiosk_channels.pop(kiosk.id, None)
            view = _channel_view(kiosk, cid) or {"hostUid": kiosk.host_uid}
            view = dict(view)
            view["status"] = "revoked"
            view["mirror"] = None
            targets[-1] = (conn, cid, view)
    for conn, cid, view in targets:
        conn.send_json_safe({
            "t": "channel:state", "kioskId": kiosk.id,
            "channelId": cid, "channel": view,
        })


def _push_kiosk_commands(kiosk, channel_id):
    with KIOSKS_LOCK:
        conns = [c for c, cid in kiosk.cmd_subs.items() if cid == channel_id]
        if channel_id == kiosk.active_channel_id:
            commands = [dict(v, id=cid) for cid, v in kiosk.commands.items()]
        else:
            commands = []
    payload = {
        "t": "commands:list", "kioskId": kiosk.id,
        "channelId": channel_id, "commands": commands,
    }
    for conn in conns:
        conn.send_json_safe(payload)


def janitor():
    """Dọn room đã hết hạn quá lâu để relay chạy dài ngày không phình RAM."""
    while True:
        time.sleep(60)
        now_ms = time.time() * 1000
        with ROOMS_LOCK:
            for room_id, room in list(ROOMS.items()):
                expires = room.data.get("expiresAt")
                if isinstance(expires, (int, float)) and \
                        now_ms > expires + ROOM_KEEP_AFTER_EXPIRY_SEC * 1000:
                    ROOMS.pop(room_id, None)
                elif not room.host and not room.phones and \
                        time.time() - room.last_seen > 6 * 3600:
                    ROOMS.pop(room_id, None)


# ----------------------------------------------------------------------------
# WebSocket
# ----------------------------------------------------------------------------
class WsConn:
    def __init__(self, sock, rfile, wfile, lan_urls):
        self.sock = sock
        self.rfile = rfile
        self.wfile = wfile
        self.lan_urls = lan_urls
        self.send_lock = threading.Lock()
        self.role = None
        self.uid = None
        self.host_room = None
        self.phone_room = None
        self.kiosk_channels = {}    # kioskId -> channelId đang subscribe
        self.kiosk_cmd_subs = {}    # kioskId -> channelId (host nghe lệnh)
        self.waiting_kiosks = set() # {(kioskId, channelId)} đang chờ waiting_host
        self.closed = False

    # --- gửi ---
    def send_json_safe(self, obj):
        try:
            self.send_text(json.dumps(obj, separators=(",", ":")))
        except Exception:
            self.closed = True

    def send_text(self, text):
        self._send_frame(0x1, text.encode("utf-8"))

    def _send_frame(self, opcode, payload):
        if self.closed:
            raise ConnectionError("closed")
        header = bytearray([0x80 | opcode])
        length = len(payload)
        if length < 126:
            header.append(length)
        elif length < 65536:
            header.append(126)
            header += struct.pack("!H", length)
        else:
            header.append(127)
            header += struct.pack("!Q", length)
        with self.send_lock:
            self.wfile.write(bytes(header) + payload)
            self.wfile.flush()

    # --- nhận ---
    def _read_exact(self, size):
        data = b""
        while len(data) < size:
            chunk = self.rfile.read(size - len(data))
            if not chunk:
                raise EOFError("eof")
            data += chunk
        return data

    def _read_frame(self):
        b1, b2 = self._read_exact(2)
        fin = bool(b1 & 0x80)
        opcode = b1 & 0x0F
        masked = bool(b2 & 0x80)
        length = b2 & 0x7F
        if length == 126:
            length = struct.unpack("!H", self._read_exact(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", self._read_exact(8))[0]
        if length > MAX_FRAME_BYTES:
            raise ValueError("frame too large")
        mask = self._read_exact(4) if masked else None
        payload = self._read_exact(length) if length else b""
        if mask:
            payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        return fin, opcode, payload

    def serve(self):
        # Chào ngay để Host biết relay sống + địa chỉ LAN (không log nội dung).
        self.lan_urls = refresh_lan_urls()
        self.send_json_safe({"t": "net", "lanUrls": self.lan_urls,
                             "port": SERVER_STATE["port"]})
        buffer = bytearray()
        try:
            while not self.closed:
                fin, opcode, payload = self._read_frame()
                if opcode == 0x8:  # close
                    try:
                        self._send_frame(0x8, b"")
                    except Exception:
                        pass
                    break
                if opcode == 0x9:  # ping
                    self._send_frame(0xA, payload)
                    continue
                if opcode == 0xA:  # pong
                    continue
                if opcode in (0x1, 0x2):
                    buffer = bytearray(payload)
                    if fin:
                        self._on_text(bytes(buffer))
                        buffer = bytearray()
                    continue
                if opcode == 0x0:  # continuation
                    buffer.extend(payload)
                    if len(buffer) > MAX_FRAME_BYTES:
                        break
                    if fin:
                        self._on_text(bytes(buffer))
                        buffer = bytearray()
        except (EOFError, ConnectionError, OSError, ValueError):
            pass
        finally:
            self._cleanup()

    # --- xử lý message ---
    def _on_text(self, raw):
        try:
            msg = json.loads(raw.decode("utf-8"))
        except Exception:
            return
        if isinstance(msg, dict):
            self._dispatch(msg)

    def _dispatch(self, msg):
        kind = msg.get("t")
        rid = msg.get("id")

        if kind == "hello":
            self.role = "host" if msg.get("role") == "host" else "phone"
            self.uid = str(msg.get("uid") or "")[:64]
            self.lan_urls = refresh_lan_urls()
            room_id = msg.get("roomId")
            if room_id:
                self._resume(str(room_id))
            if rid is not None:
                self._reply(rid, {"lanUrls": self.lan_urls, "port": SERVER_STATE["port"]})
            return

        if kind == "host:resume":
            self._resume(str(msg.get("roomId") or ""))
            return
        if kind == "phone:resume":
            room = self._room(msg)
            if room and room.data.get("remoteUid") == self.uid:
                with ROOMS_LOCK:
                    room.phones.add(self)
                    self.phone_room = room
                self.send_json_safe({"t": "room:state", "roomId": room.id,
                                     "room": room_view(room)})
            return

        if kind == "kiosk:register":
            self._handle_kiosk_register(msg, rid)
        elif kind == "kiosk:update":
            self._handle_kiosk_update(msg, rid)
        elif kind == "channel:set":
            self._handle_channel_set(msg, rid)
        elif kind == "channel:update":
            self._handle_channel_update(msg, rid)
        elif kind == "channel:probe":
            self._handle_channel_probe(msg, rid)
        elif kind == "channel:subscribe":
            self._handle_channel_subscribe(msg, rid)
        elif kind == "room:set":
            self._handle_room_set(msg, rid)
        elif kind == "room:update":
            self._handle_room_update(msg, rid)
        elif kind == "room:probe":
            self._handle_room_probe(msg, rid)
        elif kind == "room:subscribe":
            self._handle_room_subscribe(msg, rid)
        elif kind == "join:subscribe":
            self._handle_join_subscribe(msg, rid)
        elif kind == "join:create":
            self._handle_join_create(msg, rid)
        elif kind == "join:delete":
            self._handle_join_delete(msg, rid)
        elif kind == "join:clear":
            self._handle_join_clear(msg, rid)
        elif kind == "cmd:subscribe":
            if msg.get("kioskId"):
                self._handle_kiosk_cmd_subscribe(msg, rid)
            else:
                self._handle_cmd_subscribe(msg, rid)
        elif kind == "cmd:add":
            if msg.get("kioskId"):
                self._handle_kiosk_cmd_add(msg, rid)
            else:
                self._handle_cmd_add(msg, rid)
        elif kind == "cmd:delete":
            if msg.get("kioskId"):
                self._handle_kiosk_cmd_delete(msg, rid)
            else:
                self._handle_cmd_delete(msg, rid)
        elif kind == "cmd:clear":
            if msg.get("kioskId"):
                self._handle_kiosk_cmd_clear(msg, rid)
            else:
                self._handle_cmd_clear(msg, rid)

    # --- tiện ích ---
    def _reply(self, rid, result=None):
        self.send_json_safe({"t": "ok", "id": rid, "result": result})

    def _fail(self, rid, code, message):
        self.send_json_safe({"t": "error", "id": rid, "code": code, "message": message})

    def _room(self, msg):
        room_id = str(msg.get("roomId") or "")
        if not room_id:
            return None
        with ROOMS_LOCK:
            return ROOMS.get(room_id)

    def _host_room(self, msg):
        room = self._room(msg)
        if not room:
            return None
        if room.host is not self and room.data.get("hostUid") != self.uid:
            return None
        return room

    def _resume(self, room_id):
        with ROOMS_LOCK:
            room = ROOMS.get(room_id)
        if not room:
            return
        if self.role == "host" and room.data.get("hostUid") == self.uid:
            with ROOMS_LOCK:
                room.host = self
            self.host_room = room
            self.send_json_safe({"t": "room:state", "roomId": room.id,
                                 "room": room_view(room)})
            _push_join(room)
            _push_commands(room)

    # --- kiosk v3 ---
    def _kiosk(self, kiosk_id):
        with KIOSKS_LOCK:
            return KIOSKS.get(kiosk_id)

    def _handle_kiosk_register(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        data = msg.get("data")
        if not kiosk_id or not isinstance(data, dict):
            self._fail(rid, "invalid-argument", "Thiếu kioskId/data")
            return
        host_uid = str(data.get("hostUid") or self.uid or "")
        if host_uid != self.uid:
            self._fail(rid, "permission-denied", "hostUid không khớp")
            return
        host_proof = str(data.get("hostProof") or "")
        active = str(data.get("activeChannelId") or "")
        if len(host_proof) != 32 or len(active) != 32:
            self._fail(rid, "invalid-argument", "hostProof/activeChannelId phải 32 ký tự")
            return
        fail_msg = None
        with KIOSKS_LOCK:
            kiosk = KIOSKS.get(kiosk_id)
            if kiosk is None:
                kiosk = Kiosk(kiosk_id, data, self)
                KIOSKS[kiosk_id] = kiosk
            elif kiosk.host_uid == self.uid:
                kiosk.host_proof = host_proof
                kiosk.active_channel_id = active
                kiosk.revoked = bool(data.get("revoked"))
                kiosk.key_version = data.get("keyVersion", kiosk.key_version)
                kiosk.host = self
                kiosk.last_seen = time.time()
            elif len(kiosk.host_proof) == 32 and hmac.compare_digest(host_proof, kiosk.host_proof):
                # Reclaim hợp lệ khi cùng hostProof (đúng chủ kiosk).
                kiosk.host_uid = self.uid
                kiosk.host_proof = host_proof
                kiosk.active_channel_id = active
                kiosk.revoked = bool(data.get("revoked"))
                kiosk.key_version = data.get("keyVersion", kiosk.key_version)
                kiosk.host = self
                kiosk.last_seen = time.time()
            else:
                fail_msg = "Kiosk thuộc Host khác"
        if fail_msg:
            self._fail(rid, "permission-denied", fail_msg)
            return
        self._reply(rid, {"kiosk": kiosk_view(kiosk)})
        if kiosk.revoked:
            _revoke_inactive_kiosk_channels(kiosk, keep_channel_id=None)
        else:
            _revoke_inactive_kiosk_channels(kiosk, keep_channel_id=kiosk.active_channel_id)
        _notify_waiting_kiosk(kiosk)

    def _handle_kiosk_update(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        patch = msg.get("patch")
        if not kiosk_id or not isinstance(patch, dict):
            self._fail(rid, "invalid-argument", "Thiếu kioskId/patch")
            return
        fail = None
        with KIOSKS_LOCK:
            kiosk = KIOSKS.get(kiosk_id)
            if kiosk is None:
                self._fail(rid, "not-found", "Kiosk không tồn tại")
                return
            is_owner = kiosk.host_uid == self.uid
            is_reclaim = (
                not is_owner
                and str(patch.get("hostUid") or "") == self.uid
                and str(patch.get("hostProof") or "") == kiosk.host_proof
                and len(kiosk.host_proof) == 32
            )
            if not is_owner and not is_reclaim:
                self._fail(rid, "permission-denied", "Không phải Host của kiosk")
                return
            old_active = kiosk.active_channel_id
            old_revoked = kiosk.revoked
            if is_reclaim:
                kiosk.host_uid = self.uid
                kiosk.host = self
            if is_owner and "hostUid" in patch:
                kiosk.host_uid = str(patch.get("hostUid") or kiosk.host_uid)
            if is_owner and "hostProof" in patch:
                np = str(patch.get("hostProof") or "")
                if len(np) == 32:
                    kiosk.host_proof = np
            if "activeChannelId" in patch:
                na = str(patch.get("activeChannelId") or "")
                if len(na) == 32:
                    kiosk.active_channel_id = na
            if "revoked" in patch:
                kiosk.revoked = bool(patch.get("revoked"))
            if "keyVersion" in patch:
                kiosk.key_version = patch.get("keyVersion")
            kiosk.last_seen = time.time()
            active_changed = old_active != kiosk.active_channel_id
            became_revoked = kiosk.revoked and not old_revoked
            if active_changed or became_revoked:
                kiosk.commands.clear()
        if fail:
            self._fail(rid, "permission-denied", fail)
            return
        self._reply(rid, {"kiosk": kiosk_view(kiosk)})
        if kiosk.revoked:
            _revoke_inactive_kiosk_channels(kiosk, keep_channel_id=None)
        else:
            _revoke_inactive_kiosk_channels(kiosk, keep_channel_id=kiosk.active_channel_id)
        _notify_waiting_kiosk(kiosk)

    def _handle_channel_set(self, msg, rid):
        self._store_channel(msg, rid, merge=False)

    def _handle_channel_update(self, msg, rid):
        self._store_channel(msg, rid, merge=True)

    def _store_channel(self, msg, rid, merge):
        kiosk_id = str(msg.get("kioskId") or "")
        channel_id = str(msg.get("channelId") or "")
        data = msg.get("data") if not merge else msg.get("patch")
        if not kiosk_id or not channel_id or not isinstance(data, dict):
            self._fail(rid, "invalid-argument", "Thiếu kioskId/channelId/data")
            return
        fail = None
        with KIOSKS_LOCK:
            kiosk = KIOSKS.get(kiosk_id)
            if kiosk is None:
                self._fail(rid, "not-found", "Kiosk không tồn tại")
                return
            if kiosk.host_uid != self.uid:
                self._fail(rid, "permission-denied", "Không phải Host của kiosk")
                return
            if merge:
                ch = kiosk.channels.get(channel_id)
                if not isinstance(ch, dict):
                    ch = {"hostUid": kiosk.host_uid}
                    kiosk.channels[channel_id] = ch
                ch.update(data)
            else:
                ch = dict(data)
                ch.setdefault("hostUid", kiosk.host_uid)
                kiosk.channels[channel_id] = ch
            kiosk.host = self
            kiosk.last_seen = time.time()
            view = dict(ch)
            if view.get("status") == "revoked" and channel_id == kiosk.active_channel_id:
                kiosk.commands.clear()
        if fail:
            self._fail(rid, "permission-denied", fail)
            return
        self._reply(rid, {"channel": view})
        if view.get("status") == "revoked":
            _revoke_kiosk_channel_watchers(kiosk, channel_id)
        else:
            _push_kiosk_channel(kiosk, channel_id)
            if channel_id == kiosk.active_channel_id and view.get("status") == "online" and not kiosk.revoked:
                _notify_waiting_kiosk(kiosk)

    def _handle_channel_probe(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        channel_id = str(msg.get("channelId") or "")
        if not kiosk_id or not channel_id:
            self._fail(rid, "invalid-argument", "Thiếu kioskId/channelId")
            return
        kiosk = self._kiosk(kiosk_id)
        if kiosk is not None and kiosk.host_uid == self.uid:
            ch = _channel_view(kiosk, channel_id)
            if ch is not None:
                self._reply(rid, {"channel": ch})
            else:
                _waiting_add(kiosk_id, self, channel_id)
                self.send_json_safe({"t": "channel:waiting_host", "id": rid,
                                     "kioskId": kiosk_id, "channelId": channel_id})
            return
        state = _channel_available_state(kiosk, channel_id)
        if state == "waiting":
            _waiting_add(kiosk_id, self, channel_id)
            self.send_json_safe({"t": "channel:waiting_host", "id": rid,
                                 "kioskId": kiosk_id, "channelId": channel_id})
        elif state == "denied":
            self._fail(rid, "permission-denied", "Kênh Remote không hợp lệ hoặc đã bị thu hồi")
        else:
            self._reply(rid, {"channel": _channel_view(kiosk, kiosk.active_channel_id)})

    def _handle_channel_subscribe(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        channel_id = str(msg.get("channelId") or "")
        if not kiosk_id or not channel_id:
            self._fail(rid, "invalid-argument", "Thiếu kioskId/channelId")
            return
        kiosk = self._kiosk(kiosk_id)
        if kiosk is not None and kiosk.host_uid == self.uid:
            ch = _channel_view(kiosk, channel_id)
            if ch is not None:
                with KIOSKS_LOCK:
                    kiosk.phones.add(self)
                    self.kiosk_channels[kiosk_id] = channel_id
                self._reply(rid, {"channel": ch})
            else:
                _waiting_add(kiosk_id, self, channel_id)
                self.send_json_safe({"t": "channel:waiting_host", "id": rid,
                                     "kioskId": kiosk_id, "channelId": channel_id})
            return
        state = _channel_available_state(kiosk, channel_id)
        if state == "waiting":
            _waiting_add(kiosk_id, self, channel_id)
            self.send_json_safe({"t": "channel:waiting_host", "id": rid,
                                 "kioskId": kiosk_id, "channelId": channel_id})
        elif state == "denied":
            self._fail(rid, "permission-denied", "Kênh Remote không hợp lệ hoặc đã bị thu hồi")
        else:
            with KIOSKS_LOCK:
                kiosk.phones.add(self)
                self.kiosk_channels[kiosk_id] = channel_id
                kiosk.last_seen = time.time()
                view = _channel_view(kiosk, kiosk.active_channel_id)
            self._reply(rid, {"channel": view})

    def _handle_kiosk_cmd_subscribe(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        channel_id = str(msg.get("channelId") or "")
        kiosk = self._kiosk(kiosk_id)
        if kiosk is None:
            self._fail(rid, "not-found", "Kiosk không tồn tại")
            return
        if kiosk.host_uid != self.uid:
            self._fail(rid, "permission-denied", "Không phải Host của kiosk")
            return
        with KIOSKS_LOCK:
            kiosk.cmd_subs[self] = channel_id
            self.kiosk_cmd_subs[kiosk_id] = channel_id
            if channel_id == kiosk.active_channel_id:
                commands = [dict(v, id=cid) for cid, v in kiosk.commands.items()]
            else:
                commands = []
        self._reply(rid, {"commands": commands})

    def _handle_kiosk_cmd_add(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        channel_id = str(msg.get("channelId") or "")
        data = msg.get("data")
        kiosk = self._kiosk(kiosk_id)
        if kiosk is None:
            self._fail(rid, "not-found", "Kiosk không tồn tại")
            return
        if not isinstance(data, dict):
            self._fail(rid, "invalid-argument", "Thiếu lệnh")
            return
        if data.get("senderUid") != self.uid:
            self._fail(rid, "permission-denied", "senderUid không khớp")
            return
        if data.get("type") not in COMMAND_WHITELIST:
            self._fail(rid, "permission-denied", "Lệnh không hợp lệ")
            return
        payload = data.get("payload")
        if payload is not None and (not isinstance(payload, dict) or len(payload) > 6):
            self._fail(rid, "invalid-argument", "payload không hợp lệ")
            return
        cmd_id = None
        fail_msg = None
        with KIOSKS_LOCK:
            if kiosk.revoked or not hmac.compare_digest(channel_id, kiosk.active_channel_id):
                fail_msg = "Kênh đã thu hồi hoặc đổi khóa"
            else:
                ch = kiosk.channels.get(kiosk.active_channel_id)
                if not isinstance(ch, dict) or ch.get("status") != "online":
                    fail_msg = "Kênh chưa online"
            if fail_msg is None:
                kiosk.cmd_counter += 1
                cmd_id = "c%d%d" % (int(time.time() * 1000), kiosk.cmd_counter)
                kiosk.commands[cmd_id] = dict(data, id=cmd_id)
                kiosk.last_seen = time.time()
        if fail_msg:
            self._fail(rid, "permission-denied", fail_msg)
            return
        self._reply(rid, {"id": cmd_id})
        _push_kiosk_commands(kiosk, channel_id)

    def _handle_kiosk_cmd_delete(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        channel_id = str(msg.get("channelId") or "")
        cmd_id = str(msg.get("cmdId") or "")
        kiosk = self._kiosk(kiosk_id)
        if kiosk is None:
            self._fail(rid, "not-found", "Kiosk không tồn tại")
            return
        if kiosk.host_uid != self.uid:
            self._fail(rid, "permission-denied", "Không phải Host của kiosk")
            return
        with KIOSKS_LOCK:
            kiosk.commands.pop(cmd_id, None)
        self._reply(rid, {})
        _push_kiosk_commands(kiosk, channel_id)

    def _handle_kiosk_cmd_clear(self, msg, rid):
        kiosk_id = str(msg.get("kioskId") or "")
        channel_id = str(msg.get("channelId") or "")
        kiosk = self._kiosk(kiosk_id)
        if kiosk is None:
            self._fail(rid, "not-found", "Kiosk không tồn tại")
            return
        if kiosk.host_uid != self.uid:
            self._fail(rid, "permission-denied", "Không phải Host của kiosk")
            return
        with KIOSKS_LOCK:
            kiosk.commands.clear()
        self._reply(rid, {})
        _push_kiosk_commands(kiosk, channel_id)

    # --- room (legacy 1 bản) ---
    def _handle_room_set(self, msg, rid):
        room_id = str(msg.get("roomId") or "")
        data = msg.get("data")
        if not room_id or not isinstance(data, dict):
            self._fail(rid, "invalid-argument", "Thiếu roomId/data")
            return
        with ROOMS_LOCK:
            existing = ROOMS.get(room_id)
            if existing and existing.data.get("hostUid") != self.uid:
                self._fail(rid, "permission-denied", "Room của Host khác")
                return
            room = Room(room_id, data, self)
            ROOMS[room_id] = room
            self.host_room = room
        self._reply(rid, {"room": room_view(room)})

    def _handle_room_update(self, msg, rid):
        room = self._host_room(msg)
        if not room:
            self._fail(rid, "permission-denied", "Không phải Host của room")
            return
        patch = msg.get("patch")
        if not isinstance(patch, dict):
            self._fail(rid, "invalid-argument", "Thiếu patch")
            return
        with ROOMS_LOCK:
            room.data.update(patch)
            room.last_seen = time.time()
        self._reply(rid, {"room": room_view(room)})
        _push_room(room)

    def _handle_room_probe(self, msg, rid):
        room = self._room(msg)
        if not room:
            self._reply(rid, {"room": None})
            return
        if not _authorized_viewer(room, self):
            self._fail(rid, "permission-denied", "Chưa được ghép room")
            return
        with ROOMS_LOCK:
            room.last_seen = time.time()
        self._reply(rid, {"room": room_view(room)})

    def _handle_room_subscribe(self, msg, rid):
        room = self._room(msg)
        if not room:
            self._fail(rid, "not-found", "Room không tồn tại")
            return
        if not _authorized_viewer(room, self):
            self._fail(rid, "permission-denied", "Chưa được ghép room")
            return
        with ROOMS_LOCK:
            room.phones.add(self)
            self.phone_room = room
            room.last_seen = time.time()
        self._reply(rid, {"room": room_view(room)})

    # --- join ---
    def _handle_join_subscribe(self, msg, rid):
        room = self._host_room(msg)
        if not room:
            self._fail(rid, "permission-denied", "Không phải Host của room")
            return
        with ROOMS_LOCK:
            requests = [dict(v, uid=u, id=u) for u, v in room.joins.items()]
        self._reply(rid, {"requests": requests})

    def _handle_join_create(self, msg, rid):
        room = self._room(msg)
        if not room:
            self._fail(rid, "not-found", "Room không tồn tại")
            return
        data = msg.get("data")
        req_uid = str(msg.get("uid") or self.uid or "")
        if not isinstance(data, dict) or not req_uid or req_uid != self.uid:
            self._fail(rid, "permission-denied", "Yêu cầu ghép không hợp lệ")
            return
        if room.status != "waiting" or room.data.get("remoteUid"):
            self._fail(rid, "permission-denied", "Room đã ghép hoặc đã đóng")
            return
        secret = str(data.get("secret") or "")
        if not room.secret or not hmac.compare_digest(secret, room.secret):
            self._fail(rid, "permission-denied", "pairSecret không đúng")
            return
        if _expired(room):
            self._fail(rid, "permission-denied", "Room đã hết hạn")
            return
        with ROOMS_LOCK:
            room.joins[req_uid] = dict(data, uid=req_uid)
            room.last_seen = time.time()
        self._reply(rid, {})
        _push_join(room)

    def _handle_join_delete(self, msg, rid):
        room = self._room(msg)
        if not room:
            self._fail(rid, "not-found", "Room không tồn tại")
            return
        target = str(msg.get("uid") or "")
        is_host = room.data.get("hostUid") == self.uid
        if not is_host and target != self.uid:
            self._fail(rid, "permission-denied", "Không có quyền xoá")
            return
        with ROOMS_LOCK:
            room.joins.pop(target, None)
        self._reply(rid, {})
        _push_join(room)

    def _handle_join_clear(self, msg, rid):
        room = self._host_room(msg)
        if not room:
            self._fail(rid, "permission-denied", "Không phải Host của room")
            return
        with ROOMS_LOCK:
            room.joins.clear()
        self._reply(rid, {})
        _push_join(room)

    # --- commands ---
    def _handle_cmd_subscribe(self, msg, rid):
        room = self._host_room(msg)
        if not room:
            self._fail(rid, "permission-denied", "Không phải Host của room")
            return
        with ROOMS_LOCK:
            commands = [dict(v, id=cid) for cid, v in room.commands.items()]
        self._reply(rid, {"commands": commands})

    def _handle_cmd_add(self, msg, rid):
        room = self._room(msg)
        if not room:
            self._fail(rid, "not-found", "Room không tồn tại")
            return
        data = msg.get("data")
        if not isinstance(data, dict):
            self._fail(rid, "invalid-argument", "Thiếu lệnh")
            return
        if room.status != "paired" or room.data.get("remoteUid") != self.uid:
            self._fail(rid, "permission-denied", "Chưa ghép hoặc room đã đóng")
            return
        if data.get("senderUid") != self.uid:
            self._fail(rid, "permission-denied", "senderUid không khớp")
            return
        if data.get("type") not in COMMAND_WHITELIST:
            self._fail(rid, "permission-denied", "Lệnh không hợp lệ")
            return
        if _expired(room):
            self._fail(rid, "permission-denied", "Room đã hết hạn")
            return
        with ROOMS_LOCK:
            room.cmd_counter += 1
            cmd_id = "c%d%d" % (int(time.time() * 1000), room.cmd_counter)
            room.commands[cmd_id] = dict(data, id=cmd_id)
            room.last_seen = time.time()
        self._reply(rid, {"id": cmd_id})
        _push_commands(room)

    def _handle_cmd_delete(self, msg, rid):
        room = self._host_room(msg)
        if not room:
            self._fail(rid, "permission-denied", "Không phải Host của room")
            return
        cmd_id = str(msg.get("cmdId") or "")
        with ROOMS_LOCK:
            room.commands.pop(cmd_id, None)
        self._reply(rid, {})

    def _handle_cmd_clear(self, msg, rid):
        room = self._host_room(msg)
        if not room:
            self._fail(rid, "permission-denied", "Không phải Host của room")
            return
        with ROOMS_LOCK:
            room.commands.clear()
        self._reply(rid, {})

    # --- dọn dẹp ---
    def _cleanup(self):
        self.closed = True
        with ROOMS_LOCK:
            if self.host_room and self.host_room.host is self:
                self.host_room.host = None
            if self.phone_room:
                self.phone_room.phones.discard(self)
        with KIOSKS_LOCK:
            for kiosk in KIOSKS.values():
                kiosk.phones.discard(self)
                kiosk.cmd_subs.pop(self, None)
                if kiosk.host is self:
                    kiosk.host = None
            for kiosk_id, entries in list(WAITING.items()):
                kept = [e for e in entries if e["conn"] is not self]
                if kept:
                    WAITING[kiosk_id] = kept
                else:
                    WAITING.pop(kiosk_id, None)


# ----------------------------------------------------------------------------
# HTTP: trang remote + asset + /health
# ----------------------------------------------------------------------------
class RelayHandler(BaseHTTPRequestHandler):
    server_version = "VTLanRelay/1.0"
    protocol_version = "HTTP/1.1"
    root = "."

    def log_message(self, fmt, *args):
        # Không log request (URL có thể chứa fragment? fragment không gửi lên
        # server, nhưng tránh log nói chung cho sạch + không lộ nội dung).
        pass

    def _send_bytes(self, status, body, content_type, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _safe_file(self, path):
        rel = path.lstrip("/")
        if not rel:
            return None
        if rel.startswith("css/") or rel.startswith("js/") or rel.startswith("icons/"):
            pass
        elif rel in ("remote-lan.html", "manifest.json"):
            pass
        else:
            return None
        if ".." in rel.split("/"):
            return None
        absolute = os.path.realpath(os.path.join(self.root, rel))
        root_real = os.path.realpath(self.root)
        if not absolute.startswith(root_real + os.sep):
            return None
        if not os.path.isfile(absolute):
            return None
        return absolute

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/ws":
            self._handle_websocket()
            return
        if path == "/health":
            refresh_lan_urls()
            body = json.dumps({
                "ok": True,
                "port": SERVER_STATE["port"],
                "lanUrls": SERVER_STATE["lan_urls"],
            }).encode("utf-8")
            self._send_bytes(200, body, "application/json; charset=utf-8")
            return
        if path in ("/", "/index.html"):
            self.send_response(302)
            self.send_header("Location", "/remote-lan.html")
            self.send_header("Content-Length", "0")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        absolute = self._safe_file(path)
        if not absolute:
            self._send_bytes(404, b"Not found", "text/plain; charset=utf-8")
            return
        try:
            with open(absolute, "rb") as handle:
                body = handle.read()
        except OSError:
            self._send_bytes(404, b"Not found", "text/plain; charset=utf-8")
            return
        ext = os.path.splitext(absolute)[1].lower()
        self._send_bytes(200, body, MIME_TYPES.get(ext, "application/octet-stream"))

    def _handle_websocket(self):
        key = self.headers.get("Sec-WebSocket-Key")
        upgrade = (self.headers.get("Upgrade") or "").lower()
        if not key or upgrade != "websocket":
            self._send_bytes(400, b"WebSocket upgrade required",
                             "text/plain; charset=utf-8")
            return
        accept = base64.b64encode(
            hashlib.sha1((key + WS_GUID).encode("utf-8")).digest()
        ).decode("ascii")
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.close_connection = True
        conn = WsConn(self.connection, self.rfile, self.wfile,
                      SERVER_STATE["lan_urls"])
        conn.serve()


class RelayServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main(argv=None):
    parser = argparse.ArgumentParser(description="Vision Therapy LAN relay (B9)")
    parser.add_argument("--host", default=DEFAULT_HOST,
                        help="Địa chỉ bind (mặc định 0.0.0.0 — không ghi cứng IP)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("LAN_RELAY_PORT", DEFAULT_PORT)),
                        help="Cổng cố định (mặc định %d)" % DEFAULT_PORT)
    parser.add_argument("--root", default=os.environ.get(
        "LAN_RELAY_ROOT",
        os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))),
        help="Thư mục gốc chứa remote-lan.html, css/, js/, icons/")
    args = parser.parse_args(argv)

    root = os.path.abspath(args.root)
    if not os.path.isfile(os.path.join(root, "remote-lan.html")):
        sys.stderr.write(
            "Không thấy remote-lan.html trong %s\n"
            "Dùng --root trỏ tới thư mục app (ví dụ /opt/vision-therapy-webapp).\n" % root
        )
        return 2

    RelayHandler.root = root
    SERVER_STATE["port"] = args.port
    refresh_lan_urls()

    server = RelayServer((args.host, args.port), RelayHandler)
    threading.Thread(target=janitor, daemon=True).start()

    print("LAN relay: http://%s:%d  (bind %s)" % (args.host, args.port, args.host), flush=True)
    for url in SERVER_STATE["lan_urls"]:
        print("  điện thoại mở: %s/remote-lan.html" % url, flush=True)
    if not SERVER_STATE["lan_urls"]:
        print("  CẢNH BÁO: chưa thấy IPv4 LAN — kiểm tra cáp/Wi-Fi.", flush=True)
    print("  sẵn sàng (root=%s)" % root, flush=True)

    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
