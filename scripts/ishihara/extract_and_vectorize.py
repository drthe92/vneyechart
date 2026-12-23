#!/usr/bin/env python3
"""Trích 32 bảng từ PDF NDL1679359 (1937) và vector hóa thành SVG.

Yêu cầu: PyMuPDF (pymupdf), opencv-python-headless, scikit-image, scipy, numpy, Pillow.

Ví dụ:
    python3 scripts/ishihara/extract_and_vectorize.py \
        /path/to/ishihara_complete.pdf /tmp/ishihara_out

Đầu ra: /tmp/ishihara_out/p01.svg ... p32.svg (đánh số theo ấn bản 1937).
Sau đó copy các bảng cần dùng vào generated/ishihara_color_test/ theo bảng
mapping trong LICENSES.md.

Lưu ý pháp lý: PDF nguồn phải là bản Public Domain (NDL1679359 / 1937).
Không dùng bản Kanehara tái bản hiện đại.
"""
import sys
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from skimage.feature import peak_local_max
from skimage.morphology import remove_small_objects
from skimage.segmentation import watershed


def _runs(v, thr):
    b = v > thr
    out, start = [], None
    for i, x in enumerate(b):
        if x and start is None:
            start = i
        if not x and start is not None:
            out.append((start, i - 1))
            start = None
    if start is not None:
        out.append((start, len(b) - 1))
    return out


def _octagon_bbox(sub):
    """Bounding box của tờ giấy trắng (octagon) trong nửa trang."""
    h, w, _ = sub.shape
    mn, mx = sub.min(2), sub.max(2)
    paper = (mn > 160) & ((mx - mn) < 60)
    y0, y1 = int(h * 0.06), int(h * 0.94)
    x0, x1 = int(w * 0.06), int(w * 0.94)
    p = paper[y0:y1, x0:x1]
    cols, rows = p.sum(0), p.sum(1)
    cr = [r for r in _runs(cols, cols.max() * 0.2) if r[1] - r[0] > w * 0.1]
    cx0, cx1 = max(cr, key=lambda r: cols[r[0]:r[1] + 1].sum())
    rows2 = p[:, cx0:cx1 + 1].sum(1)
    rr = [r for r in _runs(rows2, rows2.max() * 0.2) if r[1] - r[0] > h * 0.1]
    ry0, ry1 = max(rr, key=lambda r: rows2[r[0]:r[1] + 1].sum())
    return x0 + cx0, y0 + ry0, x0 + cx1, y0 + ry1


def extract_plate(page, side):
    """Crop đĩa + 4% trắng, resize 800×800. side = 'L' | 'R'."""
    pix = page.get_pixmap(dpi=96)
    im = Image.open(__import__('io').BytesIO(pix.tobytes('png'))).convert('RGB')
    a = np.asarray(im)
    h, w, _ = a.shape
    xoff = 0 if side == 'L' else w // 2
    sub = a[:, xoff:(w // 2 if side == 'L' else w)]
    ox0, oy0, ox1, oy1 = _octagon_bbox(sub)
    cx = xoff + (ox0 + ox1) / 2
    cy = (oy0 + oy1) / 2
    r = 0.375 * min(ox1 - ox0, oy1 - oy0)
    box = (cx - r * 1.10, cy - r * 1.10, cx + r * 1.10, cy + r * 1.10)
    crop = im.crop(tuple(int(round(v)) for v in box)).resize((800, 800), Image.LANCZOS)
    mask = Image.new('L', (800, 800), 0)
    k = 800 * (1.04 / 2.2)
    ImageDraw.Draw(mask).ellipse([400 - k, 400 - k, 400 + k, 400 + k], fill=255)
    out = Image.new('RGB', (800, 800), 'white')
    out.paste(crop, (0, 0), mask)
    return out


def vectorize(im):
    """Ảnh 800×800 -> list (cx, cy, r, '#rrggbb')."""
    a = np.asarray(im)
    h, w, _ = a.shape
    lab = cv2.cvtColor(a, cv2.COLOR_RGB2LAB).astype(np.float32)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (45, 45))
    bg = cv2.morphologyEx(a, cv2.MORPH_CLOSE, k)
    bglab = cv2.cvtColor(bg, cv2.COLOR_RGB2LAB).astype(np.float32)
    diff = np.linalg.norm(lab - bglab, axis=2)
    yy, xx = np.mgrid[0:h, 0:w]
    rr = np.hypot(xx - w / 2, yy - h / 2)
    fg = (diff > 5.5) & (rr < w * 0.465)
    fg = remove_small_objects(fg, min_size=22)
    dist = ndi.distance_transform_edt(fg)
    peaks = peak_local_max(dist, min_distance=6, threshold_abs=2.0, exclude_border=False)
    markers = np.zeros((h, w), np.int32)
    for i, (y, x) in enumerate(peaks):
        markers[y, x] = i + 1
    labels = watershed(-dist, markers, mask=fg)
    paper = np.median(lab[(diff < 2.5) & (rr < w * 0.44)], axis=0)

    circles = []
    for lbl in range(1, labels.max() + 1):
        m = labels == lbl
        area = int(m.sum())
        if area < 22:
            continue
        ys, xs = np.nonzero(m)
        cy, cx = float(ys.mean()), float(xs.mean())
        radius = float(np.sqrt(area / np.pi))
        cx_r, cy_r = round(cx, 2), round(cy, 2)
        xi, yi = int(round(cx_r)), int(round(cy_r))
        patch = a[max(0, yi - 2):yi + 3, max(0, xi - 2):xi + 3].reshape(-1, 3)
        col = np.median(patch, axis=0).astype(int)
        cl = cv2.cvtColor(np.uint8([[col]]), cv2.COLOR_RGB2LAB)[0, 0].astype(np.float32)
        if np.linalg.norm(cl - paper) < 5.0:
            continue
        circles.append((cx_r, cy_r, round(min(radius, 30.0), 2),
                        '#%02x%02x%02x' % tuple(col)))
    return circles


def to_svg(circles, size=800):
    groups = {}
    for x, y, r, color in circles:
        groups.setdefault(color, []).append((x, y, r))
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
        f'width="{size}" height="{size}" shape-rendering="geometricPrecision">',
        f'<rect width="{size}" height="{size}" fill="#ffffff"/>',
    ]
    for color, items in groups.items():
        parts.append(f'<g fill="{color}">')
        for x, y, r in items:
            parts.append(f'<circle cx="{x}" cy="{y}" r="{r}"/>')
        parts.append('</g>')
    parts.append('</svg>')
    return ''.join(parts)


def main():
    if len(sys.argv) != 3:
        raise SystemExit('usage: extract_and_vectorize.py <complete.pdf> <out_dir>')
    pdf_path, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open(pdf_path)

    # Ấn bản 1937 complete: bảng 1 ở trang 19 (nửa phải), bảng 2–31 ở trang
    # 20–34 (2 bảng/trang), bảng 32 ở trang 35 (nửa trái).
    pages = {1: (19, 'R')}
    for n in range(2, 32):
        pages[n] = (20 + (n - 2) // 2, 'L' if (n - 2) % 2 == 0 else 'R')
    pages[32] = (35, 'L')

    for n in sorted(pages):
        page_idx, side = pages[n]
        im = extract_plate(doc[page_idx], side)
        if n == 1:
            im = im.rotate(10, resample=Image.BICUBIC, fillcolor='white')
        circles = vectorize(im)
        (out_dir / f'p{n:02d}.svg').write_text(to_svg(circles), encoding='utf-8')
        print(n, len(circles), flush=True)


if __name__ == '__main__':
    main()
