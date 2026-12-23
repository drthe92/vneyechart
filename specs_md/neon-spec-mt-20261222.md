# SPEC KIẾN TRÚC MULTI-TENANT — VISION THERAPY WEBAPP (MẮT CẦU VỒNG)

Trạng thái: **Bản trình Muse duyệt tạm**.
Chốt an toàn phát hành: **TUYỆT ĐỐI CHƯA publish `firestore.rules` mới** lên Firebase production (`matcauvong-app`) và **CHƯA sửa các file thuộc vùng cấm** khi chưa có lời duyệt chính thức của bác sĩ.

---

## 1. Hiện trạng mã nguồn & lỗ hổng cần xử lý (rà soát trực tiếp code + Rules)

1. **`firestore.rules` ([firestore.rules](file:///home/thebom/vision-therapy-webapp/firestore.rules)):**
   - `Patients/{patientId}` và `Patients/{patientId}/Sessions/{sessionId}` đang dùng `allow read: if request.auth != null;` và không có trường `clinicId`. Bất kỳ phiên ẩn danh nào đều đọc/ghi chéo được hồ sơ của mọi phòng khám.
   - `RemoteRooms/**`, `RemoteKiosks/**` (Remote v2/v3) và `HomePlans/**` (Tập tại nhà G3) đều dùng anonymous auth + bí mật trong fragment `#`, đã có bộ lọc PHI. Cần giữ nguyên khả năng chạy anonymous cho Remote khách và cổng bệnh nhi `/home.html`.
2. **Khởi tạo Firebase & Auth ([js/firebase_config.js](file:///home/thebom/vision-therapy-webapp/js/firebase_config.js)):**
   - Dùng duy nhất 1 project `matcauvong-app`.
   - Đang tự gọi `firebase.auth().signInAnonymously()` ngay khi tải trang và `window.__ensureFirebaseAuth()` luôn fallback anonymous → xung đột với phiên đăng nhập phòng khám và cho phép khách chạm `Patients/**`.
   - Đang bật `window.db.enablePersistence({ synchronizeTabs: true })`: nếu đổi tài khoản phòng khám trên cùng trình duyệt mà không `terminate()` + `clearPersistence()`, cache đọc Firestore có nguy cơ rò rỉ dữ liệu giữa 2 phòng khám.
3. **Định danh bệnh nhân & EMR Cloud/Local ([js/exam_session_flow.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_flow.js), [js/offline_sync_queue.js](file:///home/thebom/vision-therapy-webapp/js/offline_sync_queue.js), [js/exam_session_manager.js](file:///home/thebom/vision-therapy-webapp/js/exam_session_manager.js), [js/emr_record_builder.js](file:///home/thebom/vision-therapy-webapp/js/emr_record_builder.js)):**
   - `patientId` hiện có dạng `phone_name_yob` → nếu 2 phòng khám khám cùng 1 bệnh nhân sẽ đụng độ docId trên `Patients/{patientId}` (gây `permission-denied` và lộ tồn tại hồ sơ).
   - `offline_sync_queue.js` (IndexedDB `vt_sync_db_v1`) đang whitelist cứng payload `patient_upsert` và `session_create` nên sẽ cắt mất `clinicId` và trường đồng ý nếu không được mở rộng (file này thuộc **vùng cấm sửa**, cần duyệt riêng).
   - Các khóa `localStorage` EMR (`emr_patient_sessions`, `vision_emr_history_v1`, `vision_therapy_active_session`, `currentPatientId`, `vision-therapy-<pid>-mX-max-level`, `vt.home.clinic.plans.v1`) đang dùng chung toàn trình duyệt, chưa phân tách theo `clinicId`.
4. **Các điểm đọc trực tiếp `Patients/**` trên Firestore:**
   - [modules/therapeutic_menu_controller.js](file:///home/thebom/vision-therapy-webapp/modules/therapeutic_menu_controller.js) (`_getPatientSessionsCached`), [js/dashboard_controller.js](file:///home/thebom/vision-therapy-webapp/js/dashboard_controller.js), [js/combo_banner.js](file:///home/thebom/vision-therapy-webapp/js/combo_banner.js), [js/home_emr_bridge.js](file:///home/thebom/vision-therapy-webapp/js/home_emr_bridge.js) (`resolvePlanForPatient`).
   - [js/home_prescribe_ui.js](file:///home/thebom/vision-therapy-webapp/js/home_prescribe_ui.js) đang gán cứng `DEFAULT_CLINIC_NAME = 'Phòng khám Mắt Cầu Vồng'`.
5. **Giấy phép & tài liệu ([README.md](file:///home/thebom/vision-therapy-webapp/README.md), [package.json](file:///home/thebom/vision-therapy-webapp/package.json)):**
   - Chưa có file `LICENSE` ở gốc repo; `README.md` đang ghi nhầm `MIT License`; `package.json` chưa khai báo `"license"`.
6. **Service Worker ([sw.js](file:///home/thebom/vision-therapy-webapp/sw.js), [scripts/gen-sw-manifest.js](file:///home/thebom/vision-therapy-webapp/scripts/gen-sw-manifest.js)):**
   - `BYPASS_HOSTS` đã loại trừ `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com` → đăng nhập Email/Password + làm mới ID token không bị SW chặn/cache.

---

## 2. Quyết định kiến trúc (ADR)

### ADR-MT-01 — Một Firebase chung & Tài khoản phòng khám gắn Claim (không phân vai)
- **Hạ tầng:** Dùng duy nhất Firebase project `matcauvong-app` (không tách project).
- **Xác thực phòng khám:** Firebase Auth **Email/Password** (không có nút tự đăng ký công khai). Mỗi phòng khám có **01 tài khoản phẳng**, **không phân vai** (không chia bác sĩ / KTV / admin trong phòng khám).
- **Gắn mã chủ vào Token:** Admin (bác sĩ) cấp Custom Claim qua script Admin SDK ngoài client:
  `{ clinicId: "<opaque_code>", betaCohort: "closed-beta-1" }`
  - Quy ước `clinicId`: chuỗi thường 4–32 ký tự `^[a-z0-9][a-z0-9_-]{3,31}$`.
  - **Beta kín mã ẩn danh:** dùng mã không chứa danh tính thật (ví dụ `cln_b01_k9m2`, `cln_b02_x4p7`, không chứa tên phòng khám, tên bác sĩ, SĐT hay địa chỉ). Tài khoản Mắt Cầu Vồng dùng mã riêng định danh rõ (ví dụ `cln_mcv_core` hoặc mã bác sĩ chốt).
  - Client đọc `user.getIdTokenResult()` để lấy `claims.clinicId`. Nếu user đăng nhập nhưng thiếu claim `clinicId` hợp lệ → coi như chưa được cấp quyền phòng khám, khóa lưu EMR cloud và hiện thông báo liên hệ quản trị.
- **Tài khoản ẩn danh (Anonymous Auth) chỉ dùng cho non-EMR:**
  - `firebase_config.js` KHÔNG tự gọi `signInAnonymously()` nếu đang có phiên phòng khám (`!user.isAnonymous`).
  - Khách chưa đăng nhập chỉ khởi tạo anonymous auth theo nhu cầu khi dùng **Remote** (`RemoteRooms` / `RemoteKiosks`) hoặc cổng **Tập tại nhà** (`/home.html`).
  - `window.__ensureClinicAuth()` (mới, tách riêng khỏi `__ensureFirebaseAuth()` của Remote/Home) chỉ chấp nhận user đã đăng nhập có `claims.clinicId` hợp lệ; tuyệt đối không fallback `signInAnonymously()` cho Outbox EMR.

### ADR-MT-02 — Mô hình dữ liệu & Quy tắc hồ sơ không mã (tuyệt đối không mặc định Mắt Cầu Vồng)
- **Schema Firestore cho `Patients` & `Sessions`:**
  - Giữ collection `Patients/{patientDocId}` và subcollection `Patients/{patientDocId}/Sessions/{sessionId}` để giảm tối đa phạm vi thay đổi.
  - **Định dạng `patientDocId` mới (chống đụng độ & existence oracle giữa 2 phòng khám):**
    `{clinicId}__{phone}_{normalizedName}_{yob}`
    - Mọi phòng khám tạo hồ sơ mới đều dùng tiền tố `{clinicId}__`.
    - Trường bắt buộc trên `Patients/{patientDocId}`: `clinicId` (bất biến), `phone`, `patientName`, `yob`, `examTimestamp`, `status`, `protocol`, `consents: { cloudEmr: true, cloudEmrAt, researchDeid: bool, researchDeidAt, version }`.
    - Trường bắt buộc trên `Patients/{patientDocId}/Sessions/{sessionId}`: `clinicId` (khớp parent + token), `gameName`, `timestamp`, `updatedAt`, `metrics`, `durationSeconds`, `test_id`.
- **Quy tắc bất biến cho hồ sơ KHÔNG có `clinicId` (legacy):**
  - Trong `firestore.rules`: **TUYỆT ĐỐI KHÔNG** có nhánh fallback gán hồ sơ thiếu `clinicId` về Mắt Cầu Vồng. Mọi document thiếu trường `clinicId` (hoặc `clinicId == null` / `""`) đều bị **TỪ CHỐI ĐỌC/GHI 100%** với mọi tài khoản phòng khám, kể cả tài khoản Mắt Cầu Vồng.
  - Việc phân loại & backfill `clinicId` cho dữ liệu hiện có trên `matcauvong-app` chỉ được thực hiện bởi **script quản trị Admin SDK** do bác sĩ tự chạy và xác nhận từng lô (audit log + dry-run trước khi ghi).
  - Trên `localStorage` của máy cũ: dữ liệu EMR legacy không có `clinicId` được gắn trạng thái `unassigned_legacy` — chỉ cho xem/xuất cục bộ để sao lưu, không tự gán vào phòng khám đang đăng nhập và không tự đẩy lên cloud.
- **`HomePlans/{planId}` (Tập tại nhà G3):**
  - Khi phòng khám đã đăng nhập kê đơn, ghi thêm `clinicId` trên root `HomePlans/{planId}` và `access/{accessId}` (giữ nguyên `clinicUid` + `clinicProof` và không chứa PHI).
  - Rules `HomePlans` cho phép phòng khám quản trị khi `resource.data.clinicId == authClinicId()` (hỗ trợ nhiều máy cùng phòng khám) HOẶC tương thích `clinicProof` trong trường hợp đơn có `clinicId` khớp; bệnh nhi trên `/home.html` vẫn dùng anonymous auth + `accessId` như hiện tại.
  - `home_prescribe_ui.js` bỏ fallback cứng `'Phòng khám Mắt Cầu Vồng'`, lấy từ `vision_clinic_settings.clinicName` của phòng khám đang đăng nhập (trống thì để placeholder).

### ADR-MT-03 — Khách chưa đăng nhập (Guest Mode): Test & Remote đầy đủ, KHÔNG lưu EMR thật
- Khi chưa đăng nhập tài khoản phòng khám (`activeClinicId == null`):
  - **Được phép:** chạy toàn bộ 33 bài chẩn đoán, hiệu chuẩn thẻ tín dụng, cài đặt hiển thị / Mirror Mode / màu kính, 13 bài luyện tập chế độ thử, và **Remote v3** (LAN + Firestore anonymous).
  - **Cấm tuyệt đối:** đọc/ghi `Patients/**` trên Firestore, xếp bản ghi vào `OfflineSyncQueue` (tránh báo đỏ `failed_perm`), lưu hồ sơ bệnh nhân thật lâu dài vào Kho bệnh án, kê đơn `HomePlans` cloud.
  - **UX nút "Bắt đầu khám":**
    - Hiện rõ badge trạng thái: **"Chế độ Khách (không lưu EMR)"** vs **"Phòng khám: `<clinicId>`"**.
    - Ở chế độ Khách, mở phiên chỉ chạy ở **Phiên thử tạm (RAM/`sessionStorage`, ẩn danh)** để dùng các tiện ích như xem báo cáo tạm/in nháp trong phiên, nhưng không nhập/lưu SĐT-Họ tên vào Firestore hay `vision_emr_history_v1`, kèm nút **"Đăng nhập phòng khám để lưu EMR"**.
    - **Chốt tương thích test hiện có:** giữ nguyên hoạt động offline/local cho các luồng smoke test không chạm Firebase; chỉ chặn các ghi/đọc Firestore EMR thật và không làm gãy 316 check UI hiện có.

### ADR-MT-04 — Hai đồng ý tách riêng (Opt-in độc lập, mặc định TẮT)
1. **Đồng ý 1 — Lưu hồ sơ bệnh nhân trực tuyến (Cloud EMR Sync):**
   - Khóa schema: `consents.cloudEmr` (`boolean`, mặc định `false`), `consents.cloudEmrAt` (ms/timestamp), `consents.version` (vd `"1.0"`).
   - **TẮT:** toàn bộ hồ sơ + phiên đo/tập chỉ lưu cục bộ trong namespace `clinicId` trên máy này; tuyệt đối KHÔNG gọi `db.collection('Patients')` và KHÔNG enqueue `OfflineSyncQueue`. Hiện chỉ báo nhẹ *"Chỉ lưu trên máy (chưa bật đồng bộ online)"*.
   - **BẬT** (chỉ khả dụng khi đã đăng nhập phòng khám): mới đồng bộ `Patients` + `Sessions` lên Firestore.
2. **Đồng ý 2 — Chia sẻ dữ liệu ẩn danh cho nghiên cứu khoa học:**
   - Khóa schema: `consents.researchDeid` (`boolean`, mặc định `false`), `consents.researchDeidAt`, `consents.version`.
   - **Độc lập hoàn toàn với Đồng ý 1:** không được gộp chung 1 checkbox, không bắt buộc bật để được dùng app hay lưu online; có thể bật/tắt rút lại bất cứ lúc nào.
   - **Nguyên tắc chống rò rỉ PHI:** trong giai đoạn này, client chỉ lưu cờ đồng ý rõ ràng và **không tự gửi bất kỳ bản ghi nào sang tập nghiên cứu**. Khi có đề cương được bác sĩ duyệt, bộ xuất nghiên cứu bắt buộc loại bỏ 100% PHI (tên, SĐT, patientId gốc, tên phòng khám/bác sĩ, ghi chú tự do) và chỉ xuất chỉ số lâm sàng + năm sinh/nhóm tuổi + mã giả 1 chiều.
3. **Vị trí UI:**
   - Mức phòng khám (trong Cài đặt tài khoản phòng khám): xem văn bản giải thích ngắn gọn + thiết lập mặc định ban đầu cho phòng khám (vẫn mặc định `false` lần đầu).
   - Mức từng hồ sơ bệnh nhân (trong modal **Bắt đầu khám**): hiển thị rõ 2 checkbox tách rời, có thể thay đổi trước khi bắt đầu phiên và cập nhật lại trong Kho bệnh án / Hồ sơ.

### ADR-MT-05 — Cô lập dữ liệu cục bộ trên máy dùng chung
- Mọi lưu trữ cục bộ mang PHI phải gắn theo `clinicId`:
  - `localStorage` namespace: `vt.emr.<clinicId>.sessions.v1`, `vt.emr.<clinicId>.history.v1`, `vt.emr.<clinicId>.active_session.v1`, `vt.emr.<clinicId>.levels.<pid>.<mod>`, `vt.home.<clinicId>.plans.v1`, `vt.home.<clinicId>.contacts.v1`.
  - **Không phân tách theo clinic:** hiệu chuẩn phần cứng màn hình (`vision-therapy-cc-pxpermm`, `vision_distance_far_m`, `vision_distance_near_m`, `vision-therapy-display-preset`, `vision-therapy-mirror-mode`) vì gắn với màn hình vật lý của máy khám.
  - **Outbox IndexedDB (`vt_sync_db_v1`):** mỗi item bắt buộc có `clinicId`; `flush()` chỉ xử lý các item có `item.clinicId === activeClinicId`.
  - **Quy trình đăng xuất / đổi phòng khám:**
    1. Nếu còn item `pending` trong Outbox của phòng khám hiện tại → cảnh báo rõ (khuyến nghị đồng bộ trước khi đăng xuất; không tự xóa mất dữ liệu chưa sync, chỉ ngừng hiển thị cho tài khoản khác).
    2. Xóa state RAM (`window.__currentExam`, cache Sessions 60s, state dashboard/combo/banner).
    3. `signOut()` → `db.terminate()` → `db.clearPersistence()` (xóa cache đọc Firestore cục bộ) → reload sạch trang để đảm bảo 0 byte dữ liệu của phòng khám A tồn tại trong RAM/cache khi phòng khám B đăng nhập.

### ADR-MT-06 — Xuất & Xoá dữ liệu theo phòng khám
- **Xuất theo phòng khám (`Export Clinic Data`):**
  - Khả dụng trong modal **Tài khoản & Dữ liệu phòng khám** (chỉ cho tài khoản đã đăng nhập có `clinicId`).
  - Nguồn dữ liệu: gộp bản ghi cục bộ của `clinicId` + truy vấn Firestore `Patients` (`.where('clinicId', '==', clinicId)`) và subcollection `Sessions` theo phân trang (batch 50 hồ sơ, có thanh tiến trình).
  - Định dạng xuất:
    1. **JSON đầy đủ** (`emr_<clinicId>_<YYYYMMDD>.json`): `schemaVersion`, `clinicId`, `exportedAt`, `patients[]` kèm `sessions[]`, `homePlans[]` — kèm cảnh báo bảo mật tệp chứa PHI.
    2. **CSV/Excel** (mở rộng `emr_history_viewer.js`): chỉ xuất đúng hồ sơ thuộc `clinicId` đang đăng nhập.
- **Xoá theo phòng khám (`Erase Clinic Data`):**
  - **Xoá cục bộ trên thiết bị này:** xóa toàn bộ khóa `localStorage` của `clinicId` hiện tại + item Outbox của `clinicId` + cache Firestore persistence (giữ nguyên hiệu chuẩn thẻ/khoảng cách); yêu cầu nhập lại đúng `clinicId` để xác nhận.
  - **Xoá dữ liệu trên Cloud Firestore:** vì `firestore.rules` hiện khóa `allow delete: if false` trên `Patients` & `Sessions` để bảo vệ tính bất biến bệnh án y tế, thiết kế 2 lớp an toàn:
    1. Khuyến khích (hoặc bắt buộc) bấm **Xuất sao lưu JSON** trước khi yêu cầu xoá.
    2. Phòng khám gửi yêu cầu xoá append-only vào `ClinicRequests/{reqId}` (`clinicId == authClinicId()`, `type: 'clinic_erasure'`, `status: 'requested'`, `requestedAt`, xác nhận nhập lại `clinicId`).
    3. Script quản trị phía operator (`tools/admin/erase-clinic.mjs`, dùng Admin SDK, không nằm trong bundle web) xác minh và thực hiện xoá sạch toàn bộ `Patients` + `Sessions` + `HomePlans` thuộc `clinicId` đó (hoặc thu hồi tài khoản) và ghi biên bản audit.
    - *(Ghi chú điểm mở cho bác sĩ chốt: có cần cho phòng khám tự xoá cứng ngay từ client hay giữ quy trình yêu cầu + Admin script để chống nhân viên xoá nhầm bệnh án.)*

### ADR-MT-07 — Form báo lỗi trong app (Zero-PHI)
- **Điểm mở UI:** nút **"Báo lỗi"** trong header/Cài đặt (dùng `.vt-btn`, modal dùng `z-index: var(--z-modal)`, tuyệt đối không thêm `z-index` cứng).
- **Trường gửi lên Firestore `BugReports/{reportId}` (chỉ cho phép `create`, cấm `read`/`update`/`delete` từ client):**
  - `category`: `'ui' | 'measurement' | 'sync' | 'remote' | 'home' | 'other'`
  - `summary`: chuỗi ≤ 160 ký tự
  - `description`: chuỗi ≤ 2000 ký tự
  - `appVersion`, `currentTestId`, `workspace`, `online`, `calibrated`, `viewport` (vd `"1600x900"`), `clinicCode` (chỉ mã ẩn danh `clinicId` hoặc `'guest'`, KHÔNG tên phòng khám/bác sĩ), `lastErrorCode` (chỉ mã lỗi ngắn, không message chứa PHI), `createdAt` (`serverTimestamp`).
- **Chốt chặn Zero-PHI 2 lớp:**
  1. **Client guard (`js/bug_report_sanitizer.js`):**
     - Từ chối gửi nếu `summary`/`description` chứa: chuỗi khớp `window.__currentExam.patientName`, `patientId`, SĐT đang mở; số điện thoại VN (`0[35789]\d{8}`), số CCCD/CMND (9 hoặc 12 chữ số liên tiếp), email, hoặc từ khóa nhạy cảm đi kèm giá trị; hiển thị cảnh báo đỏ chỉ rõ đoạn nghi chứa thông tin bệnh nhân để người dùng tự xoá trước khi gửi.
     - Whitelist cứng khóa JSON khi gửi; không bao giờ đính kèm `localStorage`, `emr_patient_sessions`, `clinicName`, `doctorName`.
  2. **Firestore Rules `BugReports/{reportId}`:**
     - Chỉ chấp nhận `keys().hasOnly([...whitelist])`, kiểm kiểu + độ dài từng trường, `!keys().hasAny(phiKeys())`, yêu cầu `request.auth != null` (kể cả khách dùng anonymous auth để báo lỗi được), `allow read, update, delete: if false;`.
  - Khi offline: cho phép **Sao chép nội dung báo lỗi sạch (đã lọc PHI)** để gửi thủ công sau.

### ADR-MT-08 — Giấy phép AGPL-3.0
- Thêm tệp `LICENSE` toàn văn **GNU Affero General Public License v3.0** ở repo root.
- Cập nhật `package.json` (`"license": "AGPL-3.0-only"`) và `README.md` (bỏ dòng `MIT License` sai hiện tại, nêu rõ AGPL-3.0 + điều khoản §13).
- Thêm `THIRD_PARTY_LICENSES.md` liệt kê thư viện vendored trong `js/vendor/` (Firebase JS SDK Apache-2.0, Chart.js MIT, qrcode-generator MIT) và `html2pdf.js` (MIT) — tất cả tương thích một chiều với AGPL-3.0.
- **Tuân thủ §13 AGPL-3.0 (tương tác qua mạng):** hiển thị rõ thông báo giấy phép `AGPL-3.0` + link tới kho mã nguồn công khai (Corresponding Source) trong giao diện app (modal Giới thiệu / Cài đặt + chân trang `/docs/index.html` + `/home.html`).

### ADR-MT-09 — Dự thảo cấu trúc `firestore.rules` mới (CHƯA PUBLISH)
Các nguyên tắc cốt lõi sẽ viết trong `firestore.rules` (chỉ publish sau khi bác sĩ duyệt và bộ test Rules cách ly chéo PASS 100%):
- Helper chung:
  - `isSignedIn()` → `request.auth != null`
  - `hasClinicClaim()` → `isSignedIn() && request.auth.token.clinicId is string && request.auth.token.clinicId.matches('^[a-z0-9][a-z0-9_-]{3,31}$')`
  - `authClinicId()` → `request.auth.token.clinicId`
  - `isSameClinic(data)` → `hasClinicClaim() && ('clinicId' in data) && data.clinicId is string && data.clinicId == authClinicId()`
  - `hasValidConsents(data)` → `('consents' in data) && data.consents is map && data.consents.cloudEmr == true && data.consents.researchDeid is bool`
- **`Patients/{patientId}`:**
  - `allow read`: `isSameClinic(resource.data)` (chặn tuyệt đối khách, phòng khám khác, và mọi hồ sơ thiếu `clinicId` — KHÔNG fallback Mắt Cầu Vồng).
  - `allow create`: `hasClinicClaim() && patientId.matches('^' + authClinicId() + '__.+') && request.resource.data.clinicId == authClinicId() && hasValidConsents(request.resource.data) && ...validate phone/patientName/yob`.
  - `allow update`: `isSameClinic(resource.data) && request.resource.data.clinicId == resource.data.clinicId && ...` (cấm đổi `clinicId`).
  - `allow delete`: `false`.
- **`Patients/{patientId}/Sessions/{sessionId}`:**
  - `parentClinicOk()`: `exists(/databases/$(database)/documents/Patients/$(patientId)) && get(/databases/$(database)/documents/Patients/$(patientId)).data.clinicId == authClinicId()`
  - `allow read`: `isSameClinic(resource.data) && parentClinicOk()`.
  - `allow create`: `hasClinicClaim() && request.resource.data.clinicId == authClinicId() && parentClinicOk() && ...validate gameName/timestamp`.
  - `allow update, delete`: `false`.
- **`RemoteRooms/**` & `RemoteKiosks/**`:** giữ nguyên 100% quy tắc hiện hành (anonymous auth OK, không PHI) để khách chưa đăng nhập dùng Remote bình thường.
- **`HomePlans/{planId}`:** giữ nguyên luồng bệnh nhi anonymous theo `accessId` + `phiFree()`; siết phía phòng khám yêu cầu `hasClinicClaim()` khi tạo mới và gắn `clinicId == authClinicId()` (giữ tương thích đọc/thu hồi đơn đã cấp khi `clinicId` khớp).
- **`ClinicRequests/{reqId}`:** `allow create` chỉ khi `hasClinicClaim() && request.resource.data.clinicId == authClinicId()` + whitelist type (`clinic_erasure`); `allow read` chỉ đúng `clinicId`; `allow update, delete: if false`.
- **`BugReports/{reportId}`:** `allow create` khi `isSignedIn()` + whitelist trường + `!phiKeys()` + giới hạn độ dài; `allow read, update, delete: if false`.
- **Catch-all cuối file:** `match /{document=**} { allow read, write: if false; }`.

---

## 3. Vùng cấm sửa & Ma trận xin duyệt riêng (theo `AGENTS.md`)

| Vùng / Tệp | Trạng thái theo `AGENTS.md` | Ảnh hưởng của SPEC Multi-Tenant | Hành động bắt buộc |
|---|---|---|---|
| `js/calibration.js`, `modules/va_chart_unified.js`, `modules/snellen_chart.js`, `modules/etdrs_chart.js`, `modules/auto_*_va.js` | **Vùng cấm sửa** | **KHÔNG ĐỤNG** (0 dòng thay đổi) | Bảo toàn tuyệt đối |
| `modules/maddox_grid_module.js` | **Vùng cấm sửa** | **KHÔNG ĐỤNG** (0 dòng thay đổi) | Bảo toàn tuyệt đối |
| `css/style.css` (`:root` đầu file), `css/ui_kit.css` (`--vt-*`, `--z-*`) | **Vùng cấm sửa** | **KHÔNG SỬA token cũ**; UI mới dùng lại `--vt-*`, `--z-modal`, `--z-modal-top`, `--z-toast`; không thêm `z-index` số cứng mới trong `css/*.css` | Bảo toàn tuyệt đối; kiểm bằng `audit:ui` |
| `js/remote_client.js`, `js/remote_host.js`, `js/remote_protocol.js`, `tools/lan-relay/lan-relay.py` | **Vùng cấm sửa** | **KHÔNG ĐỤNG** giao thức Remote; chỉ đảm bảo `firebase_config.js` vẫn cấp anonymous UID khi khách mở Remote | Bảo toàn tuyệt đối |
| `js/offline_sync_queue.js` | **Vùng cấm sửa (Schema EMR/Outbox)** | **CẦN SỬA CÓ DUYỆT RIÊNG** ở Đợt 2: bổ sung `clinicId` + `consents` vào `normalizePatientPayload()` / `buildSessionItem()`, lọc `flush()` theo `clinicId` đang đăng nhập, và dùng `__ensureClinicAuth()` thay vì anonymous | **Chặn cứng: chỉ sửa sau khi bác sĩ duyệt riêng** (nêu rõ lý do + bộ test kiểm chứng) |
| `firestore.rules` | **Cổng an toàn production** | **CẦN SỬA + TEST EMULATOR**, nhưng **KHÔNG publish** | Chỉ viết file + chạy test cách ly chéo; **chỉ bác sĩ quyết định thời điểm publish** sau khi chốt backfill dữ liệu cũ |

---

## 4. Kế hoạch triển khai theo đợt (mỗi đợt 5–8 file)

Mỗi đợt kết thúc bằng: `npm run test:unit`, `npm run test:ui`, `npm run sw:gen && npm run sw:check`; các đợt chạm UI kiểm thêm `npm run audit:ui` (gồm viewport `390×844`).

### Đợt 0 — Pháp lý AGPL-3.0 & Công cụ quản trị Beta kín (6 file)
- `[NEW]` `LICENSE` — toàn văn AGPL-3.0.
- `[NEW]` `THIRD_PARTY_LICENSES.md` — kiểm kê giấy phép thư viện vendored.
- `[MODIFY]` `package.json` — thêm `"license": "AGPL-3.0-only"`, script chạy test rules/tenant mới.
- `[MODIFY]` `README.md` — sửa `MIT` → `AGPL-3.0`, bổ sung hướng dẫn multi-tenant & beta kín.
- `[NEW]` `tools/admin/set-clinic-claim.mjs` — script Admin SDK cấp/thu hồi custom claim `clinicId` (chạy ngoài client, có chế độ `--dry-run`, không chứa secret).
- `[NEW]` `tools/admin/backfill-clinic-id.mjs` — script Admin SDK phân loại & gán `clinicId` tường minh cho hồ sơ legacy (mặc định `--dry-run`, yêu cầu truyền tường minh `--clinic-id`, tuyệt đối không mặc định Mắt Cầu Vồng).
- **DoD:** kiểm tra sạch giấy phép, không đụng runtime app, `test:ui` giữ nguyên baseline.

### Đợt 1 — Lõi Auth Phòng khám, Chế độ Khách & Cô lập Storage cục bộ (7 file)
- `[NEW]` `js/tenant_auth.js` — trạng thái phiên phòng khám (`clinicId` từ ID token claim, `signIn`, `signOut` kèm `terminate()` + `clearPersistence()`, chế độ khách, kiểm tra claim hợp lệ).
- `[NEW]` `js/tenant_storage.js` — namespace hóa `localStorage` theo `clinicId` (`emr_patient_sessions`, `vision_emr_history_v1`, `vision_therapy_active_session`, levels), gắn nhãn dữ liệu legacy là `unassigned_legacy` (không tự gán Mắt Cầu Vồng).
- `[MODIFY]` `js/firebase_config.js` — bỏ ép `signInAnonymously()` đè lên tài khoản phòng khám; giữ `__ensureFirebaseAuth()` (anonymous lazy cho Remote/Home) và bổ sung `__ensureClinicAuth()` (yêu cầu claim `clinicId`).
- `[NEW]` `js/tenant_auth_ui.js` — nút trạng thái Phòng khám/Khách trên header + modal đăng nhập Beta kín (Email/Password) + chỉ báo AGPL-3.0 (§13 link mã nguồn).
- `[NEW]` `css/tenant.css` — style cho modal đăng nhập/tài khoản/báo lỗi (chỉ dùng `--vt-*` và `--z-modal`, 0 `z-index` cứng, responsive `390×844`).
- `[MODIFY]` `index.html` — nạp `css/tenant.css`, `js/tenant_storage.js`, `js/tenant_auth.js`, `js/tenant_auth_ui.js` đúng thứ tự trước `exam_session_manager.js`.
- `[NEW]` `tests/test-tenant-auth-storage.js` — unit test claim validation, guest mode, cô lập namespace localStorage, legacy không mặc định Mắt Cầu Vồng.
- **DoD:** khách dùng đủ 33 test + 13 game + Remote không lỗi; đăng nhập/đăng xuất sạch persistence; `test:unit` + `test:ui` + `audit:ui` PASS.

### Đợt 2 — Hai đồng ý tách riêng, Gắn `clinicId` vào EMR & Outbox (7 file — **cần bác sĩ duyệt vùng cấm `offline_sync_queue.js`**)
- `[NEW]` `js/consent_manager.js` — mô hình 2 đồng ý độc lập (`cloudEmr`, `researchDeid`, mặc định `false`), helper validate & lịch sử cập nhật.
- `[MODIFY]` `js/offline_sync_queue.js` *(VÙNG CẤM — chỉ làm khi có duyệt riêng)* — thêm `clinicId` + `consents` vào payload patient/session, gắn `clinicId` trên từng item IndexedDB, `flush()` chỉ xả item thuộc `activeClinicId` và dùng `__ensureClinicAuth()`, chặn enqueue khi là khách hoặc `cloudEmr !== true`.
- `[MODIFY]` `js/exam_session_flow.js` — đổi `buildPatientId` sang `{clinicId}__{phone_name_yob}` khi có `clinicId`; chế độ khách chỉ mở phiên thử tạm (không ghi EMR thật); kiểm tra `consentCloudEmr` trước mọi thao tác Firestore.
- `[MODIFY]` `js/exam_session_manager.js` — thêm 2 checkbox đồng ý tách riêng trong modal **Bắt đầu khám**; cập nhật UI nút khám theo chế độ Khách/Phòng khám; guard `addTherapyRecord` không đẩy cloud nếu khách hoặc tắt `cloudEmr`.
- `[MODIFY]` `js/emr_record_builder.js` — dùng `tenant_storage.js`; guard `_b7SyncDiagnosticResult` theo `clinicId` + `cloudEmr`.
- `[MODIFY]` `js/dashboard_controller.js` + `[MODIFY]` `js/combo_banner.js` + `[MODIFY]` `modules/therapeutic_menu_controller.js` *(nếu vượt 8 file, tách 3 file đọc này sang đầu Đợt 3; tổng Đợt 2 giữ 7 file bằng cách gộp phần đọc sang Đợt 3)*.
  → Chốt Đợt 2 gồm đúng **7 file**: `js/consent_manager.js`, `js/offline_sync_queue.js`, `js/exam_session_flow.js`, `js/exam_session_manager.js`, `js/emr_record_builder.js`, `tests/test-consent-gates.js`, `tests/test-outbox-multitenant.js`.
- **DoD:** tắt `cloudEmr` → 0 request Firestore; bật `cloudEmr` + tắt `researchDeid` → chỉ đồng bộ EMR với `researchDeid: false`; khách → 0 ghi Firestore & 0 item vào Outbox.

### Đợt 3 — Đồng bộ các điểm đọc EMR, Tập tại nhà (G3) & Xuất/Xoá theo phòng khám (8 file)
- `[MODIFY]` `js/dashboard_controller.js` — chỉ gọi Firestore khi đã đăng nhập phòng khám & có `cloudEmr`, đọc đúng namespace `clinicId`.
- `[MODIFY]` `js/combo_banner.js` — chỉ fallback Firestore khi đã đăng nhập phòng khám & `cloudEmr`.
- `[MODIFY]` `modules/therapeutic_menu_controller.js` — `_getPatientSessionsCached` guard theo `clinicId` + hủy cache khi đổi phòng khám.
- `[MODIFY]` `js/home_firestore_client.js` + `[MODIFY]` `js/home_prescribe_ui.js` + `[MODIFY]` `js/home_emr_bridge.js` — chặn khách kê đơn cloud, gắn `clinicId` trên `HomePlans`, bỏ tên mặc định cứng `'Phòng khám Mắt Cầu Vồng'`, đọc namespace `clinicId`.
- `[NEW]` `js/clinic_data_portability.js` — Xuất JSON/CSV theo phòng khám (gộp local + Firestore lọc `clinicId`) + Xoá cục bộ theo phòng khám + gửi yêu cầu xoá cloud `ClinicRequests` (yêu cầu nhập lại `clinicId` xác nhận).
- `[MODIFY]` `js/clinic_settings.js` — nối nút Xuất/Xoá theo phòng khám, hiển thị chính sách 2 đồng ý và thông báo AGPL-3.0 (§13).
- **DoD:** phòng khám A xuất/xoá chỉ chạm dữ liệu phòng khám A; `HomePlans` không mặc định tên Mắt Cầu Vồng; cổng bệnh nhi `/home.html` vẫn hoạt động bình thường.

### Đợt 4 — Form báo lỗi Zero-PHI trong app (6 file)
- `[NEW]` `js/bug_report_sanitizer.js` — hàm thuần kiểm tra & lọc PHI (whitelist trường, regex SĐT/CCCD/email, đối chiếu tên/ID bệnh nhân đang mở).
- `[NEW]` `js/bug_report_ui.js` — nút + modal Báo lỗi trong app, tự điền metadata kỹ thuật vô danh, chặn gửi khi phát hiện PHI, hỗ trợ sao chép báo cáo sạch khi offline.
- `[MODIFY]` `index.html` — nạp `js/bug_report_sanitizer.js`, `js/bug_report_ui.js` (và gắn liên kết AGPL-3.0 nhỏ gọn ở khu vực thông tin/cài đặt).
- `[MODIFY]` `home.html` — bổ sung ghi chú bản quyền AGPL-3.0 + link mã nguồn ở chân trang cổng nhà.
- `[NEW]` `tests/test-bug-report-phi.js` — unit test chặn 100% mẫu PHI (họ tên, SĐT, CCCD, email, patientId, clinicName thật).
- `[NEW]` `tools/admin/erase-clinic.mjs` — script Admin SDK thực thi xoá cloud theo `ClinicRequests` (chỉ chạy tay bởi bác sĩ/operator, có `--dry-run`).
- **DoD:** gửi báo lỗi sạch thành công; gõ SĐT/tên bệnh nhân bị chặn ngay tại client; không có PHI trong payload gửi đi.

### Đợt 5 — `firestore.rules` Multi-Tenant + Bộ Test Cách Ly Chéo Bắt Buộc + Docs + Smoke/Audit (8 file)
- `[MODIFY]` `firestore.rules` — áp dụng toàn bộ quy tắc ADR-MT-09 (**KHÔNG publish** cho đến khi bác sĩ duyệt).
- `[NEW]` `tests/rules/test-firestore-isolation.js` — bộ test cách ly chéo chạy trên Firestore Emulator (ma trận quyền chi tiết ở Mục 6).
- `[NEW]` `docs/multi_tenant_privacy.html` — hướng dẫn phòng khám (đăng nhập beta kín, chế độ khách, 2 đồng ý, xuất/xoá dữ liệu, báo lỗi Zero-PHI, AGPL-3.0).
- `[MODIFY]` `docs/js/sidebar.js` — thêm mục tài liệu mới vào sidebar `/docs/`.
- `[MODIFY]` `docs/index.html` + `[MODIFY]` `docs/overview.html` — cập nhật mô hình đa phòng khám, quyền riêng tư, AGPL-3.0.
- `[MODIFY]` `tests/run-ui-smoke.js` — thêm test E2E chế độ khách, 2 checkbox đồng ý, cô lập local khi đổi clinic, form báo lỗi Zero-PHI, xuất/xoá cục bộ.
- `[REGEN]` `sw-precache.js` + `sw.js` (qua `npm run sw:gen` & `npm run sw:check`).
- **DoD:** toàn bộ test cách ly chéo Emulator PASS 100%, `test:unit` PASS, `test:ui` PASS, `audit:ui` PASS (gồm `390×844` và kiểm tra `z-index` cứng = 0 tăng mới).

---

## 5. Kế hoạch Tài liệu (Docs)

1. **`docs/multi_tenant_privacy.html` (mới):**
   - Cách đăng nhập tài khoản beta kín bằng mã ẩn danh; phân biệt rõ **Phòng khám đã đăng nhập** vs **Khách chưa đăng nhập**.
   - Giải thích dễ hiểu **2 đồng ý tách riêng** (lưu online vs chia sẻ ẩn danh nghiên cứu) và cách rút lại đồng ý.
   - Quy trình **Xuất sao lưu JSON/CSV** và **Xoá dữ liệu theo phòng khám** (cục bộ vs yêu cầu xoá cloud).
   - Hướng dẫn dùng **Form báo lỗi trong app** và lưu ý không nhập thông tin bệnh nhân.
   - Tuyên bố giấy phép **AGPL-3.0** + đường dẫn mã nguồn công khai.
2. **Cập nhật docs hiện có:**
   - [docs/index.html](file:///home/thebom/vision-therapy-webapp/docs/index.html), [docs/overview.html](file:///home/thebom/vision-therapy-webapp/docs/overview.html), [docs/js/sidebar.js](file:///home/thebom/vision-therapy-webapp/docs/js/sidebar.js).
3. **Tài liệu vận hành cho bác sĩ/admin (`docs_ops` hoặc `tools/admin/README.md`, không precache vào SW):**
   - Quy trình cấp tài khoản beta kín (mã ẩn danh + claim `clinicId`).
   - Quy trình kiểm kê & backfill hồ sơ legacy (dry-run → kiểm tra → chạy thật) **trước khi** bác sĩ publish `firestore.rules`.
   - Quy trình xử lý `ClinicRequests` (xoá dữ liệu phòng khám) và đọc `BugReports`.

---

## 6. Kế hoạch Kiểm thử bắt buộc (Test Matrix)

### 6.1. Test cách ly chéo Firestore Rules (BẮT BUỘC — chạy Firestore Emulator)
File: `tests/rules/test-firestore-isolation.js` (mọi case đều phải khẳng định `assertSucceeds` / `assertFails`):

| # | Tác nhân (Auth / Claim) | Thao tác & Mục tiêu | Kết quả bắt buộc |
|---|---|---|---|
| 1 | Clinic A (`clinicId: "cln_a"`) | Tạo/đọc/cập nhật `Patients/cln_a__...` (`clinicId: "cln_a"`, `consents.cloudEmr: true`) | **ALLOW** |
| 2 | Clinic A (`clinicId: "cln_a"`) | Tạo/đọc `Patients/cln_a__.../Sessions/s1` (`clinicId: "cln_a"`) | **ALLOW** |
| 3 | Clinic A (`clinicId: "cln_a"`) | `get` hoặc `list` `Patients` / `Sessions` của Clinic B (`clinicId: "cln_b"`) | **DENY** |
| 4 | Clinic A (`clinicId: "cln_a"`) | `list` `Patients` không có `.where('clinicId', '==', 'cln_a')` | **DENY** |
| 5 | Clinic A (`clinicId: "cln_a"`) | Tạo hồ sơ với `clinicId: "cln_b"` hoặc `patientId` không bắt đầu bằng `cln_a__` | **DENY** |
| 6 | Clinic A (`clinicId: "cln_a"`) | Update hồ sơ A để đổi `clinicId` sang `"cln_b"` hoặc xóa trường `clinicId` | **DENY** |
| 7 | Clinic A (`clinicId: "cln_a"`) | Tạo `Patients` với `consents.cloudEmr: false` hoặc thiếu `consents` | **DENY** |
| 8 | Clinic A, Clinic B, **VÀ tài khoản Mắt Cầu Vồng** | `get` / `list` / `update` / thêm `Session` vào hồ sơ legacy **không có `clinicId`** (hoặc `clinicId: ""` / `null`) | **DENY 100%** |
| 9 | Khách chưa đăng nhập (`null`) | Đọc/ghi `Patients/**`, `HomePlans/**` | **DENY** |
| 10 | Khách Anonymous (không có `clinicId`) | Đọc/ghi `Patients/**`, `Sessions/**`, `ClinicRequests/**` | **DENY** |
| 11 | Khách Anonymous (không có `clinicId`) | Tạo/điều khiển `RemoteKiosks/**`, `RemoteRooms/**` (không PHI) | **ALLOW** |
| 12 | Bệnh nhi Anonymous (`/home.html`) | Đọc `HomePlans/{p}/access/{activeAccessId}` & tạo log append-only (không PHI) | **ALLOW** |
| 13 | Clinic A (`clinicId: "cln_a"`) | Đọc/sửa `HomePlans` của Clinic B (`clinicId: "cln_b"`) | **DENY** |
| 14 | Clinic A hoặc Khách Anonymous | Tạo `BugReports/{id}` payload sạch (không PHI, đúng whitelist) | **ALLOW** |
| 15 | Clinic A hoặc Khách Anonymous | Tạo `BugReports/{id}` có key PHI (`patientName`, `phone`, `patientId`...) hoặc đọc/sửa/xoá `BugReports` | **DENY** |
| 16 | Clinic A (`clinicId: "cln_a"`) | `delete` trên `Patients/**` hoặc `Sessions/**` | **DENY** |
| 17 | Clinic A (`clinicId: "cln_a"`) | Tạo `ClinicRequests` với `clinicId: "cln_a"` → ALLOW; với `clinicId: "cln_b"` → DENY | **ALLOW / DENY** |

### 6.2. Unit Tests (Node)
- `tests/test-tenant-auth-storage.js`: validate định dạng `clinicId`, tách namespace `localStorage`, hồ sơ legacy không mặc định Mắt Cầu Vồng, đăng xuất dọn RAM/cache.
- `tests/test-consent-gates.js`: 2 đồng ý mặc định `false`, độc lập nhau; tắt `cloudEmr` chặn hoàn toàn ghi Firestore; bật `cloudEmr` + tắt `researchDeid` giữ đúng cờ.
- `tests/test-outbox-multitenant.js`: Outbox chỉ xả item khớp `activeClinicId`, không xả khi anonymous/khách, giữ item của clinic A an toàn nếu clinic B đăng nhập trên cùng máy.
- `tests/test-bug-report-phi.js`: phát hiện & chặn SĐT VN, CCCD, email, họ tên/patientId đang mở; payload đầu ra đúng whitelist.

### 6.3. UI Smoke & Audit (Playwright)
- `npm run test:ui` (mở rộng `tests/run-ui-smoke.js`):
  - Khách chưa đăng nhập: mở 33 test + Remote hoạt động; mở "Bắt đầu khám" thấy cảnh báo chế độ Khách, không đẩy EMR lên Firestore.
  - Phòng khám đã đăng nhập (mock token claim `clinicId`): tạo hồ sơ có 2 checkbox đồng ý tách riêng, kiểm tra đổi phòng khám A → B không thấy Kho bệnh án của A, kiểm tra Xuất & Xoá cục bộ theo phòng khám.
  - Form báo lỗi: chặn khi gõ SĐT/tên bệnh nhân; cho gửi khi nội dung sạch.
- `npm run audit:ui`: không lỗi nghiêm trọng trên 33 test + 13 game + 3 viewport (gồm **`390×844`**), `z-index` cứng không vượt baseline.
- `npm run sw:check`: sạch precache manifest.

---

## 7. Điểm cần chốt trước khi triển khai / Publish

1. **Cho Muse duyệt tạm (kỹ thuật):**
   - Phê duyệt định dạng docId mới `Patients/{clinicId}__{phone_name_yob}` và kiến trúc 5 đợt (5–8 file/đợt) ở Mục 4.
   - Xác nhận cơ chế chạy Firestore Emulator trong môi trường test (cần thêm `firebase-tools` / `@firebase/rules-unit-testing` làm `devDependency` hay chạy qua CLI cài sẵn trên máy).
2. **Cần bác sĩ chốt riêng (CHẶN trước khi làm Đợt 2 & Publish Rules):**
   - **Duyệt sửa vùng cấm** [js/offline_sync_queue.js](file:///home/thebom/vision-therapy-webapp/js/offline_sync_queue.js) để bổ sung `clinicId` + `consents` và lọc `flush()` theo phòng khám.
   - **Chốt quy trình xoá Cloud theo phòng khám:** giữ `allow delete: if false` + gửi yêu cầu `ClinicRequests` để bác sĩ chạy `erase-clinic.mjs` (khuyến nghị), hay cho phòng khám tự xoá cứng trực tiếp từ client.
   - **Chốt lịch backfill hồ sơ hiện có trên `matcauvong-app`:** vì Rules mới sẽ chặn 100% hồ sơ chưa có `clinicId` (kể cả với tài khoản Mắt Cầu Vồng), bác sĩ cần chọn mã `clinicId` của Mắt Cầu Vồng, chạy `--dry-run` rồi backfill các hồ sơ cũ **TRƯỚC KHI** bác sĩ đích thân duyệt publish `firestore.rules`.
   - **Chốt URL kho mã nguồn công khai** cho thông báo giấy phép **AGPL-3.0 (§13)** hiển thị trong app.
