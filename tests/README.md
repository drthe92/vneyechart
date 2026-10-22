# UI smoke test (Playwright)

Bộ test tự mở app trong Chromium headless, bấm phím như remote thật và kiểm tra
các luồng dễ gãy. Dùng cho **dev/test**, không chạy trên production.

## Cài 1 lần

```bash
npm install
npx playwright install chromium     # Linux thiếu thư viện: npx playwright install --with-deps chromium
```

## Chạy

```bash
npm run test:ui          # tự chọn cổng trống, serve rồi test
TEST_BASE_URL=http://localhost:8080 npm run test:ui   # test server đang chạy
HEADED=1 npm run test:ui # xem trình duyệt chạy
```

Ảnh chụp cuối phiên: `tests/artifacts/ui-smoke.png`.

## Đang kiểm tra gì

1. App boot: menu, `UniversalInput`, calibrator sẵn sàng.
2. Gate hiệu chuẩn → "Xem demo" → ETDRS render SVG.
3. Menu đóng: mũi tên đổi hàng thị lực.
4. Menu mở: mũi tên thuộc menu, không đổi bài test.
5. Đóng menu: phím hoạt động lại ngay (regression lỗi remote kẹt focus).
6. Chuyển workspace Huấn luyện, lobby hiển thị.
7. Không có lỗi console nghiêm trọng.

## Khi thêm test mới

- Ưu tiên selector ổn định: `[data-test="..."]`, `#id`, `.class` có nghĩa.
- Luôn `waitForTimeout` sau thao tác animate/fullscreen ngắn.
- Test nào cần Firebase/mạng thì đánh dấu riêng, tránh làm bộ test chính flaky.
- Test lâm sàng (màu/kính) không tự động hóa được bằng Playwright — cần người
  đeo kính kiểm.
