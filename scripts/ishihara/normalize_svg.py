#!/usr/bin/env python3
"""Chuẩn hóa 3 SVG Ishihara nguồn Wikimedia Commons cho bộ v2.

- Xóa metadata/namespace Inkscape/Sodipodi.
- Ishihara_12.svg: đổi <path sodipodi:type="arc"> -> <circle> (áp transform).
- Ishihara_2.svg: path cubic mô tả đường tròn -> <circle>.
- Ishihara_74.svg: làm tròn toạ độ, gom theo fill.
- Thêm viewBox chuẩn; giữ nguyên màu hex.
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

SVG_NS = 'http://www.w3.org/2000/svg'
SODI = 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd'
INK = 'http://www.inkscape.org/namespaces/inkscape'


def _fill_of(elem):
    style = elem.get('style', '')
    m = re.search(r'fill:\s*(#[0-9a-fA-F]{3,8})', style)
    if m:
        return m.group(1)
    return elem.get('fill')


def _matrix(transform):
    """matrix(a,b,c,d,e,f) -> (a,d,e,f) cho trường hợp scale/translate."""
    m = re.search(r'matrix\(([^)]+)\)', transform or '')
    if not m:
        return 1.0, 1.0, 0.0, 0.0
    parts = [float(x.strip()) for x in m.group(1).split(',')]
    a, b, c, d, e, f = parts
    if abs(b) > 1e-9 or abs(c) > 1e-9:
        raise ValueError('transform có xoay/skew — cần xử lý riêng: %s' % transform)
    return a, d, e, f


def _r2(v):
    s = f'{float(v):.2f}'
    return s.rstrip('0').rstrip('.') if '.' in s else s


def normalize_12(src, dst):
    root = ET.parse(src).getroot()
    circles = []
    for e in root.iter():
        if e.tag.split('}')[-1] != 'path':
            continue
        if e.get(f'{{{SODI}}}type') != 'arc':
            continue
        fill = _fill_of(e)
        cx = float(e.get(f'{{{SODI}}}cx'))
        cy = float(e.get(f'{{{SODI}}}cy'))
        rx = float(e.get(f'{{{SODI}}}rx'))
        ry = float(e.get(f'{{{SODI}}}ry'))
        a, d, tx, ty = _matrix(e.get('transform'))
        circles.append(((cx * a + tx), (cy * d + ty), rx * a, fill))
    if not circles:
        raise SystemExit('Không tìm thấy path sodipodi:type="arc" trong %s' % src)
    _write(dst, 1440, 1440, circles)


def normalize_2(src, dst):
    root = ET.parse(src).getroot()
    circles = []
    pat = re.compile(r'M\s*([-\d.]+),([-\d.]+)\s*c(.*)')
    for e in root.iter():
        if e.tag.split('}')[-1] != 'path':
            continue
        fill = _fill_of(e)
        if not fill or fill.lower() in ('none', 'transparent'):
            continue
        m = pat.search(e.get('d', ''))
        if not m:
            continue
        x, y = float(m.group(1)), float(m.group(2))
        nums = re.findall(r'-?\d*\.?\d+', m.group(3))
        if len(nums) < 5:
            raise SystemExit('Path cung tròn không đủ điểm: %s' % e.get('d', '')[:80])
        dx = float(nums[4])
        r = abs(dx)
        circles.append((x - r, y, r, fill))
    _write(dst, 297, 297, circles)


def normalize_74(src, dst):
    root = ET.parse(src).getroot()
    circles = []
    for e in root.iter():
        if e.tag.split('}')[-1] != 'circle':
            continue
        fill = _fill_of(e) or (e.get('fill') if e.get('fill') else None)
        if not fill:
            # Kế thừa fill từ <g> cha
            for p in root.iter():
                if e in list(p):
                    fill = _fill_of(p)
                    break
        circles.append((float(e.get('cx')), float(e.get('cy')), float(e.get('r')), fill))
    _write(dst, 360, 360, circles)


def _write(dst, w, h, circles):
    groups = {}
    for cx, cy, r, fill in circles:
        if not fill or fill.lower() in ('none', 'transparent'):
            continue
        groups.setdefault(fill, []).append((cx, cy, r))
    parts = [
        f'<svg xmlns="{SVG_NS}" viewBox="0 0 {w} {h}" width="{w}" height="{h}" '
        'shape-rendering="geometricPrecision">',
        f'<rect width="{w}" height="{h}" fill="#ffffff"/>',
    ]
    for fill, items in groups.items():
        parts.append(f'<g fill="{fill}">')
        for cx, cy, r in items:
            parts.append(f'<circle cx="{_r2(cx)}" cy="{_r2(cy)}" r="{_r2(r)}"/>')
        parts.append('</g>')
    parts.append('</svg>')
    Path(dst).write_text(''.join(parts), encoding='utf-8')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('usage: normalize_svg.py <source_svg_dir> <out_dir>')
    src_dir, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    normalize_12(src_dir / 'Ishihara_12.svg', out_dir / 'plate_01_12.svg')
    normalize_74(src_dir / 'Ishihara_74.svg', out_dir / 'plate_07_74.svg')
    normalize_2(src_dir / 'Ishihara_2.svg', out_dir / 'plate_ext_02_2.svg')
    print('OK')
