# Third-Party Licenses

Dự án này được phát hành theo **GNU Affero General Public License v3.0 only**
(`AGPL-3.0-only`, xem [LICENSE](LICENSE)). Các thư viện bên thứ ba dưới đây
được sử dụng/vendored trong repo và đều có giấy phép tương thích một chiều với
AGPL-3.0 (Apache-2.0, MIT).

| Thư viện | Vị trí | Phiên bản | Giấy phép | Bản quyền / Nguồn |
|---|---|---|---|---|
| Firebase JS SDK (compat: app, auth, firestore) | `js/vendor/firebase-*-compat.js` | 10.x compat | Apache-2.0 | Copyright Google LLC — https://firebase.google.com/ |
| Chart.js | `js/vendor/chart.umd.min.js` | 4.4.7 | MIT | Copyright 2014-2024 Chart.js Contributors — https://www.chartjs.org/ |
| qrcode-generator | `js/vendor/qrcode-generator.js` | 1.4.4 | MIT | Copyright (c) 2009 Kazuhiko Arase — http://www.d-project.com/ |
| html2pdf.js | Nạp từ CDN `cdnjs` trong `index.html` (không vendored) | 0.10.1 | MIT | Copyright (c) 2017-2021 Erik Koopmans — https://github.com/eKoopmans/html2pdf.js |

## Ghi chú tuân thủ

- **Apache-2.0** (Firebase JS SDK): cho phép sử dụng, phân phối lại và tạo tác
  phẩm phái sinh; không áp đặt điều khoản copyleft tương thích ngược, tương
  thích với AGPL-3.0. Không có thay đổi nào đối với mã nguồn vendored.
- **MIT** (Chart.js, qrcode-generator, html2pdf.js): giấy phép permissive, cho
  phép kết hợp vào dự án AGPL-3.0.
- Toàn văn giấy phép của từng thư viện được giữ trong header/comment của file
  vendored tương ứng (khi thư viện cung cấp) và tại các URL nguồn ở trên.
- `html2pdf.js` được tải từ CDN khi in/xuất PDF trong trình duyệt; nếu triển
  khai offline hoàn toàn, cần vendored kèm giấy phép MIT tương ứng.

_Windows/Mac/Linux:_ Mã nguồn tương ứng của ứng dụng (Corresponding Source)
theo AGPL-3.0 §13: https://github.com/drthe92/vneyechart
