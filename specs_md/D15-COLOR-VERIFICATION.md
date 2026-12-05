# CỔNG 0 — XÁC MINH MÀU 16 MẢNH FARNSWORTH–MUNSELL D-15

> Trạng thái: **ĐẠT** — 16/16 mảnh nằm trong gamut sRGB, ΔE2000 ≤ 0.43, Δh° ≤ 1.70°.
> Hằng số đã khóa trong [`modules/color_vision_d15_data.js`](../modules/color_vision_d15_data.js).
> Báo cáo này do quy trình chuyển đổi tự động sinh số liệu, **không có mã hex hoặc tọa độ nào được ước lượng bằng mắt**.

---

## 1. Nguồn trích và hiệu chỉnh so với kế hoạch

### 1.1. Nguồn tọa độ màu (nguồn số 1 — bác sĩ đã duyệt)

**Vingrys, A. J., & King-Smith, P. E. (1988).** *A quantitative scoring technique for panel tests of color vision.* Investigative Ophthalmology & Visual Science, 29(1), 50–63.

- Dữ liệu màu D-15 chuẩn nằm ở **Appendix 2 — BASIC Program**, các câu `DATA` cho `STANDARD D-15`:
  - `DATA 15, -21.54,-38.39` → Pilot P
  - tiếp theo là 15 cặp cho cap 1..15
- Đây là tọa độ **CIELUV `u*, v*`** trong mặt phẳng 1976 CIELUV dưới **CIE Illuminant C** (2°), đúng như hình 2 và Appendix 1 của bài báo.
- Kiểm tra chéo nội tại theo chính tác giả: **Σu\* = 41.26; Σv\* = −4.92**. 16 cặp dưới đây cộng lại đúng hai giá trị này (đã kiểm bằng script).

> **Điểm cần ghi rõ:** “Bảng 1” của bài báo là bảng **kết quả vector analysis** (Angle, Radius, S-index, C-index cho các kiểu xếp), không phải bảng tọa độ màu. Tọa độ màu D-15 nằm ở **Appendix 2 DATA**. Kế hoạch ghi “Bảng 1” là chưa chính xác về vị trí trích dẫn; giá trị dùng để khóa hằng số là DATA Appendix 2 ở trên.

### 1.2. Độ sáng L\* của cap

Bộ D-15 chuẩn là Munsell Value 5. Dưới Illuminant C, Munsell V = 5 tương ứng **Y = 19.77 %** (chuẩn Munsell renotation), do đó:

```text
L* = 116 · (0.1977)^(1/3) − 16 = 51.576
```

Dùng L\* = 51.576 cho cả 16 cap (đúng điều kiện “L\* fixed plane” mà Vingrys & King-Smith mô tả). Không dùng L\* = 50 cho cap; `L* = 50` chỉ dùng cho **nền vùng làm bài** (`#777777`).

### 1.3. Nguồn đối chiếu độc lập (chỉ để kiểm chéo)

**CVD R package — `FarnsworthD15`** (dữ liệu Munsell/Farnsworth 1947): cột `x.C`, `y.C` là tọa độ CIE 1931 xy dưới Illuminant C. Nguồn này **không được dùng để khóa hằng số**; chỉ dùng để phát hiện khác biệt giữa hai bộ đo (xem §4).

---

## 2. Chuỗi chuyển đổi (deterministic)

1. Từ `u*, v*` + `L* = 51.576`:
   ```text
   u' = u'_n + u* / (13·L*)
   v' = v'_n + v* / (13·L*)
   ```
   với Illuminant C: `u'_n = 0.200888`, `v'_n = 0.460890`.
2. `u', v'` + `Y = 0.1977` → `XYZ_C`:
   ```text
   X = 9·Y·u' / (4·v')
   Z = (9·Y / v' − X − 15·Y) / 3
   ```
3. **Bradford C → D65**:
   - Ma trận Bradford chuẩn, trắng C `(0.98074, 1, 1.18232)`, trắng D65 `(0.95047, 1, 1.08883)`.
4. `XYZ_D65` → **linear sRGB** bằng ma trận IEC 61966-2-1.
5. **Kiểm tra gamut**: nếu kênh nào ngoài `[0,1]` thì nén Chroma trong CIELCH (giữ nguyên `L*` và `h°`) bằng tìm kiếm nhị phân — **tuyệt đối không clamp từng kênh RGB**.
6. Gamma sRGB chuẩn → lượng tử hóa 8-bit `#RRGGBB`.
7. **Tính toán chấm điểm dùng `u', v'` gốc**, không tính ngược từ hex.

Kết quả kiểm tra: **16/16 mảnh nằm trong gamut sRGB** → không phải nén Chroma. ΔE2000 và Δh° dưới đây chỉ còn sai số lượng tử hóa 8-bit.

---

## 3. Bảng xác minh 16 mảnh

| ID | Munsell | u\* | v\* | u' | v' | Trong gamut | `#RRGGBB` | ΔE2000 | Δh° |
|---|---|---|---:|---:|---:|---:|---|---:|---:|---:|
| P  | 10B 5/6    | −21.54 | −38.39 | 0.16876 | 0.40363 | ✅ | `#517FA5` | 0.25 | 0.66 |
| 1  | 5B 5/4     | −23.26 | −25.56 | 0.16620 | 0.42277 | ✅ | `#4E8298` | 0.37 | 1.29 |
| 2  | 10BG 5/4   | −22.41 | −15.53 | 0.16746 | 0.43773 | ✅ | `#52828E` | 0.26 | 0.93 |
| 3  | 5BG 5/4    | −23.11 | −7.45  | 0.16642 | 0.44978 | ✅ | `#518386` | 0.43 | 1.70 |
| 4  | 10G 5/4    | −22.45 | 1.10   | 0.16740 | 0.46253 | ✅ | `#54847C` | 0.13 | 0.51 |
| 5  | 5G 5/4     | −21.67 | 7.35   | 0.16857 | 0.47185 | ✅ | `#568475` | 0.07 | 0.14 |
| 6  | 10GY 5/4   | −14.08 | 18.74  | 0.17989 | 0.48884 | ✅ | `#658267` | 0.29 | 0.81 |
| 7  | 5GY 5/4    | −2.72  | 28.13  | 0.19683 | 0.50284 | ✅ | `#777F59` | 0.23 | 0.37 |
| 8  | 5Y 5/4     | 14.84  | 31.13  | 0.22302 | 0.50732 | ✅ | `#8C7951` | 0.13 | 0.03 |
| 9  | 10YR 5/4   | 23.87  | 26.35  | 0.23649 | 0.50019 | ✅ | `#967557` | 0.15 | 0.10 |
| 10 | 2.5YR 5/4  | 31.82  | 14.76  | 0.24835 | 0.48290 | ✅ | `#9F6F65` | 0.24 | 0.20 |
| 11 | 7.5R 5/4   | 31.42  | 6.99   | 0.24775 | 0.47131 | ✅ | `#9F6E6F` | 0.09 | 0.14 |
| 12 | 2.5R 5/4   | 29.79  | 0.10   | 0.24532 | 0.46104 | ✅ | `#9E6E77` | 0.29 | 0.90 |
| 13 | 5RP 5/4    | 26.64  | −9.38  | 0.24062 | 0.44690 | ✅ | `#9C6D82` | 0.13 | 0.21 |
| 14 | 10P 5/4    | 22.92  | −18.65 | 0.23507 | 0.43307 | ✅ | `#996D8D` | 0.19 | 0.34 |
| 15 | 5P 5/4     | 11.20  | −24.61 | 0.21759 | 0.42419 | ✅ | `#8B7294` | 0.09 | 0.20 |

- **ΔE2000 max = 0.43**, **Δh° max = 1.70°** — đều dưới ngưỡng nhận biết trên màn hình 8-bit.
- Không có mảnh nào ngoài gamut; không có kênh RGB nào bị cắt cụt.
- `L*` giữ nguyên 51.576 cho mọi mảnh trước và sau chuyển đổi (gamut mapping không kích hoạt).

---

## 4. Đối chiếu với nguồn Munsell/Farnsworth 1947 (CVD `FarnsworthD15`)

Đây là **điểm lệch cần báo cáo** theo yêu cầu Cổng 0. Hai bộ dữ liệu không trùng khớp tuyệt đối:

- Chuyển `x.C, y.C` của CVD (cùng Y = 0.1977) sang `u', v'` rồi so với `u', v'` từ V&K:
  - Δu' lớn nhất ≈ **0.0098**
  - Δv' lớn nhất ≈ **0.0142** (v' của V&K thấp hơn)
  - **ΔE2000 giữa hai nguồn: 1.70 – 5.11** (max 5.11 ở cap 5)
- Nguyên nhân: đây là **hai bộ đo quang phổ khác nhau** (V&K dùng tristimulus do Bowman cung cấp; CVD dùng bảng Munsell/Farnsworth 1947). Không phải lỗi chuyển đổi màu của pipeline.
- **Quyết định:** bác sĩ đã duyệt nguồn **Vingrys & King-Smith 1988** cho cả màu và chấm điểm, nên hằng số khóa theo V&K. Bảng trên là bảng duy nhất được dùng trong code.
- Nếu sau này bác sĩ muốn dùng bộ Munsell/Farnsworth 1947 thay thế, cần chạy lại toàn bộ Cổng 0 và đổi cả `u',v'` lẫn hex; **không trộn hai nguồn**.

---

## 5. Nền vùng làm bài

- `#777777` (RGB 119) ↔ **L\* = 50.0** trên sRGB D65.
- `#808080` (RGB 128) ↔ L\* ≈ 53.6 — **không dùng**.
- Nền đặt trong `D15_BACKGROUND` và áp trực tiếp lên `.d15-root`, không dùng filter/gradient.

---

## 6. Kết luận Cổng 0

| Tiêu chí | Kết quả |
|---|---|
| Đủ 16 mảnh (P + 15) | ✅ |
| Nguồn tọa độ rõ ràng, tái lập được | ✅ V&K 1988 Appendix 2 DATA |
| Tổng kiểm tra Σu\*, Σv\* khớp tác giả | ✅ 41.26 / −4.92 |
| Trong gamut sRGB | ✅ 16/16 |
| Không clamp RGB thô | ✅ (không cần nén Chroma) |
| ΔE2000 sau chuyển đổi | ✅ max 0.43 |
| Δh° sau chuyển đổi | ✅ max 1.70° |
| L\* nhất quán | ✅ 51.576 (Munsell V=5) |
| Khác biệt nguồn đối chiếu | ⚠️ ΔE2000 1.70–5.11 — đã báo cáo, khóa theo nguồn bác sĩ duyệt |

**Hằng số đã khóa trong code.** Mọi thay đổi sau này phải cập nhật lại bảng này và chạy `npm run test:unit`.
