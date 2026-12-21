# Vision Therapy Web Application

A comprehensive web-based vision therapy application with various optotype tests and diagnostic tools for ophthalmology and optometry practice.

## Features

- **Multiple Vision Tests**:
  - ETDRS Chart (LogMAR)
  - Snellen Chart
  - Landolt C
  - Tumbling E
  - HOTV
  - LEA Symbols
  - Duochrome Test
  - Red Desaturation Test
  - Worth 4 Dot Test
  - Neuro-ophthalmology Tests

- **Calibration System**:
  - Screen calibration with PPI calculation
  - Distance measurement
  - Optotype sizing based on LogMAR values

- **Responsive Design**:
  - Works on various screen sizes
  - Properly sized optotypes for accurate testing

## Installation

1. Clone the repository:
```bash
git clone https://github.com/drthe92/vneyechart.git
cd vneyechart
```

2. Serve tĩnh từ thư mục gốc rồi mở bằng trình duyệt (BẮT BUỘC qua
http/https — KHÔNG mở `index.html` trực tiếp bằng `file://` vì ES modules
và Service Worker bị trình duyệt chặn):
```bash
python3 -m http.server 8080
# mở http://localhost:8080/
```

3. Yêu cầu deploy: host ở **domain root** (vd `app.matcauvong.com`),
không host dưới sub-path (Service Worker + manifest đang dùng đường dẫn
tuyệt đối `/sw.js`, `/manifest.json`). Mỗi đợt release có đổi file tĩnh
thì chạy `npm run sw:gen` (sinh lại precache manifest + stamp SW_BUILD) rồi `npm run sw:check` để client tự cập nhật.

## Usage

The application is designed to be used in clinical settings for vision testing. All optotypes are properly sized according to standard clinical protocols.

## Modules

- `modules/` - Core functionality modules
- `js/` - JavaScript utilities and controllers
- `css/` - Styling files
- `assets/` - Static assets
- `generated/` - Generated optotype files

## Development

This is a client-side web application built with HTML, CSS, and JavaScript. No server-side dependencies are required.

## Multi-tenant & Closed Beta

Ứng dụng hỗ trợ nhiều phòng khám trên cùng một Firebase project
(`matcauvong-app`), dùng tài khoản **Email/Password** cấp thủ công (không có
đăng ký công khai). Mỗi tài khoản phòng khám được gắn custom claim:

```json
{ "clinicId": "cln_b01_k9m2", "betaCohort": "closed-beta-1" }
```

- `clinicId` là mã ẩn danh 4–32 ký tự, khớp `^[a-z0-9][a-z0-9_-]{3,31}$`,
  không chứa tên phòng khám/bác sĩ/SĐT/địa chỉ.
- Khách chưa đăng nhập vẫn dùng đầy đủ bài đo, luyện tập và Remote v3; **không
  lưu EMR thật** lên Firestore.
- Hồ sơ Cloud EMR chỉ đồng bộ khi đã đăng nhập phòng khám, có claim hợp lệ và
  bật đồng ý `cloudEmr`; đồng ý `researchDeid` là tùy chọn độc lập, mặc định tắt.
- `firestore.rules` multi-tenant **chưa được publish** cho đến khi bác sĩ duyệt
  và chạy backfill `clinicId` cho hồ sơ legacy.

### Công cụ quản trị (chạy tay, ngoài bundle web)

Cần `firebase-admin` (`npm install --no-save firebase-admin`) và Application
Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS` hoặc
`gcloud auth application-default login`). Các script mặc định **dry-run**,
không chứa secret và không có giá trị `clinicId` mặc định.

Cấp / thu hồi claim cho tài khoản phòng khám:

```bash
node tools/admin/set-clinic-claim.mjs --email clinic@example.com \
  --clinic-id cln_b01_k9m2 --beta-cohort closed-beta-1 --dry-run
node tools/admin/set-clinic-claim.mjs --email clinic@example.com \
  --clinic-id cln_b01_k9m2 --beta-cohort closed-beta-1 --apply
node tools/admin/set-clinic-claim.mjs --uid <uid> --revoke --apply
```

Phân loại & backfill `clinicId` cho hồ sơ legacy (chỉ chạy sau khi bác sĩ chốt
mã `clinicId`; luôn dry-run trước, không ghi đè hồ sơ đã có `clinicId` khác):

```bash
node tools/admin/backfill-clinic-id.mjs --clinic-id cln_mcv_core
node tools/admin/backfill-clinic-id.mjs --clinic-id cln_mcv_core --apply \
  --audit-file /tmp/opencode/backfill-audit.json
```

Test (khi đã cài emulator / các file test tương ứng):

```bash
npm run test:tenant   # unit test tenant/auth/consent/outbox/bug-report
npm run test:rules    # test cách ly chéo trên Firestore Emulator
```

## License

Dự án được phát hành theo **GNU Affero General Public License v3.0 only**
(`AGPL-3.0-only`) — xem toàn văn tại [LICENSE](LICENSE) và danh mục thư viện
bên thứ ba tại [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). Theo **§13
AGPL-3.0**, người dùng tương tác với ứng dụng qua mạng có quyền truy cập mã
nguồn tương ứng (Corresponding Source):
https://github.com/drthe92/vneyechart

## Contributing

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Push to the branch
5. Create a new Pull Request