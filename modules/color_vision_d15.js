/**
 * color_vision_d15.js
 * =====================================================
 * Module khám sắc giác Farnsworth–Munsell D-15 (v2.2).
 *
 * - Tiền kiểm: hiệu chuẩn thẻ, thang 8 bậc xám, checklist, chọn mắt/kính,
 *   khoảng cách gần 30–80 cm (mặc định 40 cm), tạm tắt CSS filter.
 * - Làm bài: 15 cap Fisher–Yates, kéo-thả Pointer Events + click-to-place,
 *   không hiện số trên mảnh khi đang làm.
 * - Kết quả: biểu đồ vòng SVG 3 lớp, toggle 3 trục, OD/OS song song,
 *   xuất SVG/PNG, banner miễn trừ y khoa.
 * - EMR: phát visionTestCompleted với clinical_metrics đọc được +
 *   color_vision_payload đầy đủ (nhánh riêng, không dính Combo Nhược Thị).
 */

import { getValidPxPerMm, getActiveNearDistanceM } from '../js/calibration.js';
import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';
import {
  isChecklistHiddenNow,
  writeChecklistHidePref,
  clearChecklistHidePref,
  buildChecklistHidePref,
  getCurrentExamSessionKey,
} from './color_pretest_helper.js';
import {
  D15_BY_ID,
  D15_BACKGROUND,
  D15_CAP_DIAMETER_MM,
  D15_DEFAULT_DISTANCE_CM,
  D15_MIN_DISTANCE_CM,
  D15_MAX_DISTANCE_CM,
  D15_DISTANCE_PRESETS_CM,
  D15_DISCLAIMER,
  D15_AXIS_REFERENCES,
  D15_LUMINANCE_STEPS,
  D15_CLASSIFICATION_LABELS,
} from './color_vision_d15_data.js';
import {
  scoreD15,
  evaluateReliability,
  visualAngleToPx,
  cyclicDistance,
  shuffleCaps,
} from './color_vision_d15_scoring.js';

const MODULE_ID = 'color-vision-d15';
const ALL_CAPS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'];
const EYE_LABELS = { OD: 'Mắt phải (OD)', OS: 'Mắt trái (OS)', OU: 'Hai mắt (OU)' };
const CORRECTION_LABELS = { none: 'Không kính', glasses: 'Kính gọng', contact_lens: 'Kính áp tròng' };
const RELIABILITY_LABELS = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' };

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function sessionId() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `d15-${window.crypto.randomUUID()}`;
    }
  } catch (e) { /* ignore */ }
  return `d15-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function wrapText(text, maxChars) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > maxChars && line) {
      lines.push(line.trim());
      line = w;
    } else {
      line += ' ' + w;
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

/**
 * Vẽ một biểu đồ D-15 (không gồm tiêu đề) dưới dạng <g>.
 * @param {Object} result  kết quả scoreD15 + eye
 * @param {{size?:number, axes?:Object}} opts
 */
function d15ChartGroup(result, opts = {}) {
  const size = opts.size || 420;
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.36;
  const dotR = Math.max(5, size * 0.017);
  const labelR = r + Math.max(12, size * 0.035);
  const axes = opts.axes || {};
  const seq = result && Array.isArray(result.arranged_sequence) ? result.arranged_sequence : [];
  const full = ['P', ...seq];
  const pts = {};
  for (let i = 0; i <= 15; i++) {
    const a = (-90 + 22.5 * i) * Math.PI / 180;
    pts[i === 0 ? 'P' : String(i)] = {
      x: cx + r * Math.cos(a),
      y: cy + r * Math.sin(a),
    };
  }

  const parts = [];
  parts.push(`<g data-layer="ring">`);
  parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#ffffff55" stroke-width="1.2"/>`);
  for (let i = 0; i <= 15; i++) {
    const id = i === 0 ? 'P' : String(i);
    const p = pts[id];
    const cap = D15_BY_ID[id];
    const la = (-90 + 22.5 * i) * Math.PI / 180;
    const lx = cx + labelR * Math.cos(la);
    const ly = cy + labelR * Math.sin(la);
    parts.push(`<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="${dotR.toFixed(2)}" fill="${cap.srgb_hex}" stroke="#ffffff" stroke-width="1.4"/>`);
    parts.push(`<text x="${lx.toFixed(2)}" y="${(ly + 4).toFixed(2)}" text-anchor="middle" font-size="${Math.max(10, size * 0.028).toFixed(1)}" font-weight="700" fill="#1f2937">${id}</text>`);
  }
  parts.push(`</g>`);

  parts.push(`<g data-layer="path">`);
  for (let i = 0; i < full.length - 1; i++) {
    const a = pts[full[i]];
    const b = pts[full[i + 1]];
    const d = cyclicDistance(full[i], full[i + 1]);
    let stroke = '#cbd5e1';
    let width = 1.3;
    let dash = '';
    let marker = '';
    if (d === 2) { stroke = '#f59e0b'; width = 2; dash = ' stroke-dasharray="6 5"'; }
    else if (d >= 3) { stroke = '#dc2626'; width = 3.2; marker = ' marker-end="url(#d15-arrow)"'; }
    parts.push(`<line x1="${a.x.toFixed(2)}" y1="${a.y.toFixed(2)}" x2="${b.x.toFixed(2)}" y2="${b.y.toFixed(2)}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"${dash}${marker} data-delta="${d}"/>`);
  }
  parts.push(`</g>`);

  parts.push(`<g data-layer="axes">`);
  for (const axis of D15_AXIS_REFERENCES) {
    const visible = axes[axis.id] === true;
    const screenAngle = (-axis.angleDeg) * Math.PI / 180;
    const dx = Math.cos(screenAngle) * r * 0.96;
    const dy = Math.sin(screenAngle) * r * 0.96;
    parts.push(`<g data-axis-line="${axis.id}" style="display:${visible ? 'inline' : 'none'}">`);
    parts.push(`<line x1="${(cx - dx).toFixed(2)}" y1="${(cy - dy).toFixed(2)}" x2="${(cx + dx).toFixed(2)}" y2="${(cy + dy).toFixed(2)}" stroke="${axis.color}" stroke-width="2.2" stroke-dasharray="9 6" opacity="0.85"/>`);
    parts.push(`<text x="${(cx + dx * 1.04).toFixed(2)}" y="${(cy + dy * 1.04).toFixed(2)}" font-size="${Math.max(10, size * 0.026).toFixed(1)}" font-weight="700" fill="${axis.color}" text-anchor="middle">${axis.label}</text>`);
    parts.push(`</g>`);
  }
  parts.push(`</g>`);

  return { markup: parts.join(''), cx, cy, r };
}

function d15Svg(result, opts = {}) {
  const size = opts.size || 420;
  const axes = opts.axes || {};
  const { markup } = d15ChartGroup(result, { size, axes });
  return `<svg viewBox="0 0 ${size} ${size}" width="100%" role="img" aria-label="Biểu đồ vòng D-15" data-test="d15-svg" data-axes="${Object.keys(axes).filter(k => axes[k]).join(',')}" style="display:block;width:100%;height:auto;" xmlns="http://www.w3.org/2000/svg">
    <defs><marker id="d15-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" fill="#dc2626"/></marker></defs>
    ${markup}
  </svg>`;
}

/** SVG xuất file: tiêu đề + biểu đồ + tóm tắt + banner miễn trừ. */
function buildExportSvg(result, opts = {}) {
  const axes = opts.axes || {};
  const chartSize = 440;
  const width = 760;
  const chartY = 96;
  const summaryY = chartY + chartSize + 24;
  const lines = wrapText(D15_DISCLAIMER, 92);
  const height = summaryY + 120 + lines.length * 20;
  const { markup } = d15ChartGroup(result.d15_result || result, { size: chartSize, axes });
  const d = result.d15_result || {};
  const eye = result.eye || '';
  const cls = D15_CLASSIFICATION_LABELS[d.classification] || d.classification || '';
  const rel = (result.pretest_context && result.pretest_context.reliability_level) || '';
  const summary = [
    `Mắt: ${eye}  |  Phân loại: ${cls}  |  Độ tin cậy: ${rel}`,
    `C-index: ${d.c_index}   S-index: ${d.s_index}   Angle: ${d.confusion_angle_deg}°   Major crossings: ${d.major_crossings_count}`,
    `Step error: ${d.step_error_score}   TES: ${d.tes}   Bowman CCI: ${d.cci}`,
  ];
  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs><marker id="d15-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" fill="#dc2626"/></marker></defs>
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="24" y="34" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#111827">Kết quả Farnsworth–Munsell D-15</text>
    <text x="24" y="60" font-family="Arial, sans-serif" font-size="13" fill="#4b5563">Biểu đồ vòng 16 mốc — đường nối thứ tự bệnh nhân xếp</text>
    <g transform="translate(${(width - chartSize) / 2}, ${chartY})">${markup}</g>
    ${summary.map((line, i) => `<text x="24" y="${summaryY + i * 22}" font-family="Arial, sans-serif" font-size="14" fill="#111827">${esc(line)}</text>`).join('')}
    <text x="24" y="${summaryY + summary.length * 24 + 12}" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#b91c1c">MIỄN TRỪ Y KHOA</text>
    ${lines.map((line, i) => `<text x="24" y="${summaryY + summary.length * 24 + 34 + i * 18}" font-family="Arial, sans-serif" font-size="11.5" fill="#7f1d1d">${esc(line)}</text>`).join('')}
  </svg>`;
}

function downloadBlob(blob, filename) {
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch (e) {
    return false;
  }
}

const colorVisionD15 = {
  id: MODULE_ID,
  label: 'Khám sắc giác D-15',
  customControls: true,
  steps: ['d15'],

  _phase: 'pretest',
  _eye: 'OD',
  _correction: 'none',
  _correctionSessionKey: null,
  _boundSessionReset: null,
  _hideChecklist: false,
  _distanceCm: D15_DEFAULT_DISTANCE_CM,
  _luminance: '',
  _checks: [false, false, false, false],
  _sizeCalibrated: false,
  _pxPerMm: 0,
  _tray: [],
  _slots: Array(15).fill(null),
  _history: [],
  _selected: null,
  _drag: null,
  _suppressClick: false,
  _results: { OD: null, OS: null, OU: null },
  _saved: new Set(),
  _testStartedAt: 0,
  _zoomFlag: false,
  _zoomBaseline: null,
  _boundZoom: null,
  _dprMedia: null,
  _boundWorkspace: null,
  _boundKeydown: null,
  _filterBackup: null,
  _filterWasActive: false,
  _boundCalib: null,

  // ============================================================
  //  Lifecycle
  // ============================================================
  render() {
    try { window.universalInput?.suspend(); } catch (e) { /* ignore */ }
    this._bindSessionReset();
    this._syncSessionCorrection();
    this._hideChecklist = isChecklistHiddenNow();

    this._phase = 'pretest';
    this._results = { OD: null, OS: null, OU: null };
    this._saved = new Set();
    this._zoomFlag = false;
    this._tray = shuffleCaps(ALL_CAPS);
    this._slots = Array(15).fill(null);
    this._selected = null;
    this._pxPerMm = getValidPxPerMm() || 3.78;
    this._sizeCalibrated = getValidPxPerMm() > 0;
    const activeNear = Math.round((getActiveNearDistanceM() || 0.4) * 100);
    this._distanceCm = Math.min(D15_MAX_DISTANCE_CM,
      Math.max(D15_MIN_DISTANCE_CM, activeNear || D15_DEFAULT_DISTANCE_CM));

    this._neutralizeDisplayFilter();
    this._bindWorkspace();
    this._bindEscape();
    this._bindCalibration();

    this._renderPretestBoard();
  },

  _renderPretestBoard() {
    const board = document.getElementById('display-board');
    if (board) board.innerHTML = this._buildPretestHTML();
    this._wirePretest();
    this._renderFilterBadge();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  cleanup() {
    if (this._drag) {
      if (this._drag.move) document.removeEventListener('pointermove', this._drag.move);
      if (this._drag.up) {
        document.removeEventListener('pointerup', this._drag.up);
        document.removeEventListener('pointercancel', this._drag.up);
      }
      this._drag = null;
    }
    this._stopZoomWatch();
    if (this._boundWorkspace) {
      document.removeEventListener('onWorkspaceChanged', this._boundWorkspace);
      this._boundWorkspace = null;
    }
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown, true);
      this._boundKeydown = null;
    }
    if (this._boundCalib) {
      document.removeEventListener('app:calibration_updated', this._boundCalib);
      this._boundCalib = null;
    }
    if (this._boundSessionReset) {
      document.removeEventListener('exam:session-started', this._boundSessionReset);
      this._boundSessionReset = null;
    }
    this._removeGhost();
    this._restoreDisplayFilter();
    try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
  },

  randomize() {
    if (this._phase !== 'test') return;
    this._tray = shuffleCaps(this._tray.length ? this._tray : ALL_CAPS);
    this._renderTest();
  },

  /** Mở lại bài đang chọn: đồng bộ lại pref ẩn checklist (hết hạn/đổi màn hình). */
  refreshSessionUI() {
    if (this._phase !== 'pretest') return;
    const hidden = isChecklistHiddenNow();
    if (hidden === this._hideChecklist) return;
    this._hideChecklist = hidden;
    this._renderPretestBoard();
  },

  _bindWorkspace() {
    if (this._boundWorkspace) return;
    this._boundWorkspace = () => {
      this._restoreDisplayFilter();
      try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
    };
    document.addEventListener('onWorkspaceChanged', this._boundWorkspace);
  },

  _bindSessionReset() {
    if (this._boundSessionReset) return;
    this._boundSessionReset = () => {
      const changed = this._syncSessionCorrection();
      if (!changed) return;
      if (this._phase === 'pretest') this._renderPretestBoard();
    };
    document.addEventListener('exam:session-started', this._boundSessionReset);
  },

  /** Reset chọn kính khi sang ca/bệnh nhân khác; giữ nguyên trong cùng ca. */
  _syncSessionCorrection() {
    const key = getCurrentExamSessionKey();
    if (this._correctionSessionKey === null) {
      this._correctionSessionKey = key;
      return false;
    }
    if (key !== this._correctionSessionKey) {
      this._correctionSessionKey = key;
      this._correction = 'none';
      return true;
    }
    return false;
  },

  _checksConfirmed() {
    return this._hideChecklist || this._checks.every(Boolean);
  },

  _bindCalibration() {
    if (this._boundCalib) return;
    this._boundCalib = () => this._onCalibrationUpdated();
    document.addEventListener('app:calibration_updated', this._boundCalib);
  },

  _onCalibrationUpdated() {
    if (typeof window === 'undefined' || window.__state?.currentTest !== MODULE_ID) return;
    const px = getValidPxPerMm();
    this._sizeCalibrated = px > 0;
    this._pxPerMm = px || 3.78;
    const st = document.getElementById('d15-calib-status');
    if (st) {
      st.textContent = this._sizeCalibrated
        ? `Đã hiệu chuẩn thẻ (${this._pxPerMm.toFixed(2)} px/mm)`
        : 'Chưa hiệu chuẩn — dùng fallback 3.78 px/mm';
    }
    const root = document.querySelector('.d15-root');
    if (root) root.style.setProperty('--d15-cap-base', `${this._capPx()}px`);
    this._refreshStart?.();
  },

  _bindEscape() {
    if (this._boundKeydown) return;
    this._boundKeydown = (e) => {
      if (e.key !== 'Escape') return;
      const hasWork = this._phase === 'test' && (this._slots.some(Boolean) || this._tray.length < 15);
      if (!hasWork) return;
      const msg = 'Bạn đang xếp dở bài D-15. Rời bài test và bỏ kết quả đang làm?';
      if (typeof window.showGlobalConfirm === 'function') {
        e.preventDefault();
        e.stopPropagation();
        window.showGlobalConfirm(msg, {
          title: 'Rời bài D-15',
          type: 'warning',
          confirmText: 'Rời bài',
          cancelText: 'Ở lại',
          onConfirm: () => document.dispatchEvent(new CustomEvent('app:back')),
        });
      }
    };
    document.addEventListener('keydown', this._boundKeydown, true);
  },

  // ============================================================
  //  Display filter / zoom
  // ============================================================
  _neutralizeDisplayFilter() {
    const dm = window.__displayManager || null;
    const app = document.getElementById('app');
    const main = document.getElementById('main-area');
    this._filterBackup = {
      preset: dm ? dm.currentPreset : null,
      app: app ? (app.style.filter || '') : '',
      main: main ? (main.style.filter || '') : '',
    };
    this._filterWasActive = !!(dm && dm.currentPreset && dm.currentPreset !== 'standard');
    if (app) app.style.filter = 'none';
    if (main) main.style.filter = 'none';
  },

  _restoreDisplayFilter() {
    const backup = this._filterBackup;
    if (!backup) return;
    this._filterBackup = null;
    const dm = window.__displayManager || null;
    if (dm && backup.preset && typeof dm.applyPreset === 'function') {
      try { dm.applyPreset(backup.preset); return; } catch (e) { /* fall through */ }
    }
    const app = document.getElementById('app');
    const main = document.getElementById('main-area');
    if (app) app.style.filter = backup.app;
    if (main) main.style.filter = backup.main;
  },

  _renderFilterBadge() {
    const badge = document.querySelector('.d15-filter-badge');
    if (!badge) return;
    badge.style.display = this._filterWasActive ? 'block' : 'none';
    badge.textContent = this._filterWasActive
      ? 'Đã tạm tắt chế độ lọc màu màn hình để đo sắc giác.'
      : 'Chế độ lọc màu màn hình: đang tắt.';
  },

  _startZoomWatch() {
    this._stopZoomWatch();
    this._zoomFlag = false;
    this._zoomBaseline = {
      dpr: window.devicePixelRatio || 1,
      scale: (window.visualViewport && window.visualViewport.scale) || 1,
    };
    const check = () => {
      const b = this._zoomBaseline;
      if (!b) return;
      const dpr = window.devicePixelRatio || 1;
      const scale = (window.visualViewport && window.visualViewport.scale) || 1;
      if (Math.abs(dpr - b.dpr) > 0.01 || Math.abs(scale - b.scale) > 0.01) {
        this._zoomFlag = true;
      }
    };
    this._boundZoom = check;
    window.addEventListener('resize', check, { passive: true });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', check);
    try {
      this._dprMedia = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      if (this._dprMedia.addEventListener) this._dprMedia.addEventListener('change', check);
      else if (this._dprMedia.addListener) this._dprMedia.addListener(check);
    } catch (e) { this._dprMedia = null; }
  },

  _stopZoomWatch() {
    const handler = this._boundZoom;
    if (handler) {
      window.removeEventListener('resize', handler);
      if (window.visualViewport) window.visualViewport.removeEventListener('resize', handler);
      this._boundZoom = null;
    }
    if (this._dprMedia) {
      try {
        if (handler && this._dprMedia.removeEventListener) this._dprMedia.removeEventListener('change', handler);
        else if (handler && this._dprMedia.removeListener) this._dprMedia.removeListener(handler);
      } catch (e) { /* ignore */ }
      this._dprMedia = null;
    }
    this._zoomBaseline = null;
  },

  // ============================================================
  //  Pretest
  // ============================================================
  _capPx() {
    const base = D15_CAP_DIAMETER_MM * (this._pxPerMm || 3.78);
    return Math.max(44, Math.min(74, Math.round(base)));
  },

  _buildPretestHTML() {
    const distanceOptions = D15_DISTANCE_PRESETS_CM.map((cm) => (
      `<option value="${cm}"${this._distanceCm === cm ? ' selected' : ''}>${cm} cm</option>`
    )).join('');
    const isCustom = !D15_DISTANCE_PRESETS_CM.includes(this._distanceCm);
    const grays = D15_LUMINANCE_STEPS.map((g) => (
      `<div class="d15-gray" style="background:${g.hex}" title="Bậc L* ${g.L}" data-l="${g.L}"></div>`
    )).join('');
    const checks = [
      'Đã tắt Night Shift / Night Light / True Tone / bộ lọc ánh sáng xanh / Dark Reader.',
      'Không có ánh nắng hoặc đèn chói phản chiếu trực tiếp lên màn hình.',
      'Giữ nguyên khoảng cách mắt–màn hình đã chọn và không zoom trình duyệt khi làm bài.',
      'Đã xác nhận mắt khám và tình trạng đeo kính bên cạnh.',
    ];
    const checkboxes = checks.map((text, i) => `
      <label class="d15-check">
        <input type="checkbox" id="d15-check-${i + 1}" data-test="d15-check-${i + 1}"${this._checks[i] ? ' checked' : ''}>
        <span>${esc(text)}</span>
      </label>`).join('');

    return `
    <div class="d15-root" data-test="d15-root" style="--d15-cap-base:${this._capPx()}px;background:${D15_BACKGROUND};">
      <div class="d15-pretest" data-test="d15-pretest">
        <header class="d15-header vt-hud--top">
          <div>
            <h1>Khám sắc giác Farnsworth–Munsell D-15</h1>
            <p class="d15-sub">Tiền kiểm hiển thị &amp; điều kiện làm bài (v2.2)</p>
          </div>
          <span class="d15-chip">D-15</span>
        </header>

        <div class="d15-filter-badge"></div>

        <div class="d15-pretest-grid">
          <section class="d15-card">
            <h2>1. Hiệu chuẩn kích thước</h2>
            <p class="d15-muted">Trạng thái: <b id="d15-calib-status">${this._sizeCalibrated ? `Đã hiệu chuẩn thẻ (${(this._pxPerMm).toFixed(2)} px/mm)` : 'Chưa hiệu chuẩn — dùng fallback 3.78 px/mm'}</b></p>
            <button type="button" class="d15-btn" id="d15-calib-btn" data-test="d15-calib-btn">Hiệu chuẩn bằng thẻ tín dụng</button>
            <label class="d15-field">Khoảng cách nhìn
              <select id="d15-distance" data-test="d15-distance">
                ${distanceOptions}
                <option value="custom"${isCustom ? ' selected' : ''}>Tùy chỉnh (30–80 cm)</option>
              </select>
            </label>
            <label class="d15-field" id="d15-distance-custom-wrap" style="display:${isCustom ? 'flex' : 'none'}">
              Nhập khoảng cách (cm)
              <input type="number" id="d15-distance-custom" data-test="d15-distance-custom" min="${D15_MIN_DISTANCE_CM}" max="${D15_MAX_DISTANCE_CM}" value="${this._distanceCm}">
            </label>
            <p class="d15-muted" id="d15-cap-size-note">Đường kính cap ≈ ${D15_CAP_DIAMETER_MM} mm ≈ ${(2 * Math.atan((D15_CAP_DIAMETER_MM / 2) / (this._distanceCm * 10)) * 180 / Math.PI).toFixed(2)}° tại ${this._distanceCm} cm.</p>
          </section>

          <section class="d15-card">
            <h2>2. Thang 8 bậc xám</h2>
            <p class="d15-muted">Quan sát trên nền xám L*≈50. Chọn đúng mức bạn phân biệt được.</p>
            <div class="d15-gray-row" data-test="d15-gray-row">${grays}</div>
            <div class="d15-row-btns">
              <button type="button" class="d15-btn d15-btn-pass" id="d15-lum-pass" data-test="d15-lum-pass">Phân biệt rõ tất cả các bậc</button>
              <button type="button" class="d15-btn d15-btn-warn" id="d15-lum-warn" data-test="d15-lum-warn">Khó phân biệt / bị dính màu</button>
            </div>
            <p class="d15-status" id="d15-lum-status" data-test="d15-lum-status">${this._luminance ? (this._luminance === 'passed' ? 'Đã ghi nhận: phân biệt rõ.' : 'Đã ghi nhận: khó phân biệt — nên tăng sáng/giảm lóa.') : 'Chưa xác nhận.'}</p>
          </section>

          ${this._hideChecklist ? '' : `<section class="d15-card">
            <h2>3. Checklist môi trường</h2>
            <div class="d15-checks">${checkboxes}</div>
            <label class="d15-hide-opt">
              <input type="checkbox" id="d15-hide-checklist" data-test="d15-hide-checklist">
              <span>Ẩn checklist môi trường trong 15 ngày</span>
            </label>
          </section>`}

          <section class="d15-card">
            <h2>4. Mắt &amp; kính</h2>
            <label class="d15-field">Mắt khám
              <select id="d15-eye" data-test="d15-eye">
                <option value="OD"${this._eye === 'OD' ? ' selected' : ''}>Mắt phải (OD)</option>
                <option value="OS"${this._eye === 'OS' ? ' selected' : ''}>Mắt trái (OS)</option>
                <option value="OU"${this._eye === 'OU' ? ' selected' : ''}>Hai mắt (OU)</option>
              </select>
            </label>
            <label class="d15-field">Tình trạng kính
              <select id="d15-correction" data-test="d15-correction">
                <option value="none"${this._correction === 'none' ? ' selected' : ''}>Không kính</option>
                <option value="glasses"${this._correction === 'glasses' ? ' selected' : ''}>Kính gọng</option>
                <option value="contact_lens"${this._correction === 'contact_lens' ? ' selected' : ''}>Kính áp tròng</option>
              </select>
            </label>
            <p class="d15-muted">Độ tin cậy dự kiến: <b id="d15-reliability-preview">${RELIABILITY_LABELS[this._reliabilityPreview()]}</b></p>
          </section>
        </div>

        <div class="d15-start-row">
          <p class="d15-muted">Mẹo: cầm thiết bị ở đúng khoảng cách đã chọn; không nghiêng màn hình hoặc đổi độ sáng giữa chừng. Phím S lưu kết quả ở màn kết quả.</p>
          ${this._hideChecklist ? `<label class="d15-hide-opt d15-hide-opt--hidden">
            <input type="checkbox" id="d15-hide-checklist" data-test="d15-hide-checklist" checked>
            <span>Đang ẩn checklist môi trường 15 ngày (bỏ chọn để hiện lại)</span>
          </label>` : ''}
          <button type="button" class="d15-btn d15-btn-primary" id="d15-start-btn" data-test="d15-start-btn" disabled>Bắt đầu làm bài</button>
          ${renderVtDocsLink({ href: VT_DOCS_HREF.d15, testId: 'd15-pretest-doc-link' })}
        </div>
      </div>
    </div>`;
  },

  _wirePretest() {
    const root = document.querySelector('.d15-root');
    if (!root) return;

    const refreshStart = () => {
      const btn = document.getElementById('d15-start-btn');
      if (!btn) return;
      btn.disabled = !(this._luminance && this._checksConfirmed());
      const preview = document.getElementById('d15-reliability-preview');
      if (preview) preview.textContent = RELIABILITY_LABELS[this._reliabilityPreview()];
    };
    this._refreshStart = refreshStart;

    root.querySelector('#d15-calib-btn')?.addEventListener('click', () => {
      if (window.__ccCal && typeof window.__ccCal.showModal === 'function') {
        window.__ccCal.showModal();
      } else if (typeof window.showGlobalToast === 'function') {
        window.showGlobalToast('Không tìm thấy công cụ hiệu chuẩn thẻ.', 'error');
      }
    });

    const distanceSelect = root.querySelector('#d15-distance');
    const customWrap = root.querySelector('#d15-distance-custom-wrap');
    const customInput = root.querySelector('#d15-distance-custom');
    const updateDistance = () => {
      let cm = Number(this._distanceCm);
      if (distanceSelect) {
        if (distanceSelect.value === 'custom') {
          cm = Number(customInput?.value) || this._distanceCm;
        } else {
          cm = Number(distanceSelect.value) || D15_DEFAULT_DISTANCE_CM;
        }
      }
      cm = Math.min(D15_MAX_DISTANCE_CM, Math.max(D15_MIN_DISTANCE_CM, Math.round(cm)));
      this._distanceCm = cm;
      if (customInput) customInput.value = String(cm);
      if (customWrap && distanceSelect) customWrap.style.display = distanceSelect.value === 'custom' ? 'flex' : 'none';
      const note = document.getElementById('d15-cap-size-note');
      if (note) {
        const deg = 2 * Math.atan((D15_CAP_DIAMETER_MM / 2) / (cm * 10)) * 180 / Math.PI;
        note.textContent = `Đường kính cap ≈ ${D15_CAP_DIAMETER_MM} mm ≈ ${deg.toFixed(2)}° tại ${cm} cm.`;
      }
      this._refreshStart?.();
    };
    distanceSelect?.addEventListener('change', updateDistance);
    customInput?.addEventListener('input', updateDistance);

    const setLum = (value) => {
      this._luminance = value;
      const st = document.getElementById('d15-lum-status');
      if (st) {
        st.textContent = value === 'passed'
          ? 'Đã ghi nhận: phân biệt rõ.'
          : 'Đã ghi nhận: khó phân biệt — nên tăng sáng/giảm lóa.';
      }
      root.querySelector('#d15-lum-pass')?.classList.toggle('is-active', value === 'passed');
      root.querySelector('#d15-lum-warn')?.classList.toggle('is-active', value === 'warn_low_contrast');
      this._refreshStart?.();
    };
    root.querySelector('#d15-lum-pass')?.addEventListener('click', () => setLum('passed'));
    root.querySelector('#d15-lum-warn')?.addEventListener('click', () => setLum('warn_low_contrast'));

    this._checks.forEach((_, i) => {
      const cb = root.querySelector(`#d15-check-${i + 1}`);
      cb?.addEventListener('change', () => {
        this._checks[i] = !!cb.checked;
        this._refreshStart?.();
      });
    });

    root.querySelector('#d15-eye')?.addEventListener('change', (e) => {
      this._eye = e.target.value;
      this._refreshStart?.();
    });
    root.querySelector('#d15-correction')?.addEventListener('change', (e) => {
      this._correction = e.target.value;
      this._refreshStart?.();
    });

    root.querySelector('#d15-hide-checklist')?.addEventListener('change', (e) => {
      const checked = !!e.target.checked;
      if (checked) writeChecklistHidePref(buildChecklistHidePref());
      else clearChecklistHidePref();
      this._hideChecklist = checked;
      this._renderPretestBoard();
    });

    root.querySelector('#d15-start-btn')?.addEventListener('click', () => this._startTest());
    refreshStart();
  },

  _reliabilityPreview() {
    return evaluateReliability({
      size_calibrated: this._sizeCalibrated,
      luminance_check: this._luminance,
      zoom_changed_during_test: false,
      environment_checklist_confirmed: this._checksConfirmed(),
    });
  },

  _startTest() {
    if (!(this._luminance && this._checksConfirmed())) return;
    // Làm mới tình trạng hiệu chuẩn ngay trước khi đo.
    const px = getValidPxPerMm();
    this._sizeCalibrated = px > 0;
    this._pxPerMm = px || 3.78;
    this._eye = document.getElementById('d15-eye')?.value || this._eye;
    this._correction = document.getElementById('d15-correction')?.value || this._correction;
    this._startEye(this._eye);
  },

  _startEye(eye) {
    this._eye = eye;
    this._phase = 'test';
    this._tray = shuffleCaps(ALL_CAPS);
    this._slots = Array(15).fill(null);
    this._history = [];
    this._selected = null;
    this._testStartedAt = Date.now();
    this._startZoomWatch();
    const board = document.getElementById('display-board');
    if (board) board.innerHTML = this._buildTestHTML();
    this._wireTest();
    this._renderFilterBadge();
  },

  // ============================================================
  //  Test UI
  // ============================================================
  _buildTestHTML() {
    const slots = this._slots.map((capId, i) => {
      const label = String(i + 1);
      const cap = capId ? this._capHTML(capId, { source: 'slot', slot: i + 1 }) : '';
      return `<div class="d15-slot${capId ? ' is-filled' : ''}" data-slot="${i + 1}" data-test="d15-slot-${i + 1}" tabindex="0" role="button" aria-label="Ô đích ${label}">
        <div class="d15-slot-cap">${cap}</div>
        <span class="d15-slot-label">${label}</span>
      </div>`;
    }).join('');

    const tray = this._tray.map((capId) => this._capHTML(capId, { source: 'tray', slot: null })).join('');
    const emptySlots = this._slots.filter(Boolean).length;
    return `
    <div class="d15-root d15-test" data-test="d15-test" style="--d15-cap-base:${this._capPx()}px;background:${D15_BACKGROUND};">
      <header class="d15-test-header vt-hud--top">
        <div class="d15-test-title">
          <b>D-15</b> — ${esc(EYE_LABELS[this._eye] || this._eye)}
          <span class="d15-muted">· ${esc(CORRECTION_LABELS[this._correction] || this._correction)} · ${this._distanceCm} cm</span>
        </div>
        <div class="d15-test-meta">
          <span class="d15-chip">${emptySlots}/15</span>
          <span class="d15-chip d15-chip-rel">Tin cậy dự kiến: ${RELIABILITY_LABELS[this._reliabilityPreview()]}</span>
        </div>
      </header>
      <p class="d15-instruction">Hãy xếp 15 mảnh màu vào 15 ô theo thứ tự màu tự nhiên, bắt đầu từ mảnh neo <b>P</b>. Không nhìn số — số chỉ là vị trí ô đích.</p>
      <div class="d15-filter-badge"></div>

      <div class="d15-slots" data-test="d15-slots">
        <div class="d15-slot d15-slot-p" data-slot="P" data-test="d15-slot-p">
          <div class="d15-slot-cap">
            ${this._capHTML('P', { source: 'anchor', slot: null, anchor: true })}
          </div>
          <span class="d15-slot-label">Neo</span>
        </div>
        ${slots}
      </div>

      <div class="d15-tray-wrap">
        <div class="d15-tray-title">Khay 15 mảnh (đã xáo trộn)</div>
        <div class="d15-tray" id="d15-tray" data-test="d15-tray">${tray}</div>
      </div>

      <div class="d15-actions">
        <button type="button" class="d15-btn" id="d15-undo" data-test="d15-undo">Hoàn tác bước vừa xếp</button>
        <button type="button" class="d15-btn" id="d15-review" data-test="d15-review">Kiểm tra lại thứ tự</button>
        <button type="button" class="d15-btn" id="d15-shuffle" data-test="d15-shuffle">Xáo trộn khay</button>
        <button type="button" class="d15-btn d15-btn-primary" id="d15-finish" data-test="d15-finish"${emptySlots < 15 ? ' disabled' : ''}>Hoàn tất bài test</button>
        ${renderVtDocsLink({ href: VT_DOCS_HREF.d15, testId: 'd15-test-doc-link' })}
      </div>
      <div class="d15-review-panel" id="d15-review-panel" data-test="d15-review-panel"></div>
    </div>`;
  },

  _capHTML(capId, { source, slot, anchor = false }) {
    const cap = D15_BY_ID[capId];
    const selected = this._selected && this._selected.capId === capId
      && this._selected.source === source && this._selected.slot === slot;
    const cls = `d15-cap${anchor ? ' d15-cap-fixed' : ''}${selected ? ' is-selected' : ''}`;
    // Neo P dùng cùng nguồn màu D15_BY_ID với các mảnh khác (không hardcode hex rời).
    const content = anchor ? '<span class="d15-anchor">P</span>' : '';
    const a11y = anchor
      ? 'aria-label="Mảnh neo P"'
      : 'role="button" tabindex="0" aria-label="Mảnh màu D-15"';
    return `<div class="${cls}" data-d15-cap="${esc(capId)}" data-source="${source}"${slot ? ` data-slot="${slot}"` : ''} ${a11y} style="background:${cap.srgb_hex}">${content}</div>`;
  },

  _activateCapElement(capEl) {
    if (!capEl) return;
    const capId = capEl.getAttribute('data-d15-cap');
    if (capId === 'P') return;
    const source = capEl.getAttribute('data-source') || 'tray';
    const slot = capEl.getAttribute('data-slot');
    const slotNum = slot ? Number(slot) : null;
    if (this._selected) {
      const sel = this._selected;
      const same = sel.capId === capId && sel.source === source && sel.slot === slotNum;
      if (same) {
        this._selected = null;
        this._renderTest();
        return;
      }
      if (source === 'slot') {
        // Click-to-swap / click-to-place lên ô đã có mảnh.
        this._placeSelected(slotNum);
        return;
      }
      if (source === 'tray' && sel.source === 'slot') {
        this._returnToTray(sel.capId, sel.slot);
        return;
      }
    }
    this._selectCap(capId, source, slotNum);
  },

  _wireTest() {
    const root = document.querySelector('.d15-root');
    if (!root) return;

    root.addEventListener('click', (e) => {
      if (this._suppressClick) return;
      const capEl = e.target.closest('[data-d15-cap]');
      if (capEl) {
        this._activateCapElement(capEl);
        return;
      }
      const slotEl = e.target.closest('[data-slot]');
      if (slotEl) {
        const slot = slotEl.getAttribute('data-slot');
        if (slot === 'P') return;
        this._handleSlotClick(Number(slot));
      }
    });

    // Bàn phím: Enter/Space chọn hoặc đặt mảnh (cap) vào ô đích.
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ' && e.code !== 'Space') return;
      const t = e.target;
      if (!t || typeof t.closest !== 'function') return;
      const capEl = t.closest('[data-d15-cap]');
      if (capEl) {
        if (capEl.getAttribute('data-d15-cap') === 'P') return;
        e.preventDefault();
        this._activateCapElement(capEl);
        return;
      }
      const slotEl = t.closest('[data-slot]');
      if (slotEl) {
        const slot = slotEl.getAttribute('data-slot');
        if (slot === 'P') return;
        e.preventDefault();
        this._handleSlotClick(Number(slot));
      }
    });

    root.querySelectorAll('[data-d15-cap]').forEach((el) => {
      if (el.getAttribute('data-d15-cap') === 'P') return;
      el.addEventListener('pointerdown', (e) => this._onPointerDown(e, el));
    });

    root.querySelector('#d15-finish')?.addEventListener('click', () => this._finish());
    root.querySelector('#d15-shuffle')?.addEventListener('click', () => {
      this._snapshot();
      this._tray = shuffleCaps(this._tray);
      this._selected = null;
      this._renderTest();
    });
    root.querySelector('#d15-review')?.addEventListener('click', () => this._review());
    root.querySelector('#d15-undo')?.addEventListener('click', () => this._undo());
  },

  _selectCap(capId, source, slot) {
    if (this._selected && this._selected.capId === capId
      && this._selected.source === source && this._selected.slot === slot) {
      this._selected = null;
    } else {
      this._selected = { capId, source, slot };
    }
    this._renderTest();
  },

  _handleSlotClick(slot) {
    if (!this._selected) return;
    this._placeSelected(slot);
  },

  _snapshot() {
    this._history.push({ slots: this._slots.slice(), tray: this._tray.slice() });
    if (this._history.length > 30) this._history.shift();
  },

  _placeSelected(targetSlot) {
    const sel = this._selected;
    if (!sel) return;
    const t = Number(targetSlot) - 1;
    if (t < 0 || t >= 15) return;
    this._snapshot();
    if (sel.source === 'tray') {
      const idx = this._tray.indexOf(sel.capId);
      if (idx < 0) return;
      this._tray.splice(idx, 1);
      const existing = this._slots[t];
      if (existing) this._tray.push(existing);
      this._slots[t] = sel.capId;
    } else {
      const f = Number(sel.slot) - 1;
      if (f < 0 || f >= 15) return;
      const existing = this._slots[t];
      this._slots[t] = sel.capId;
      this._slots[f] = existing || null;
    }
    this._selected = null;
    this._renderTest();
  },

  _returnToTray(capId, slot) {
    if (slot == null) return;
    const idx = Number(slot) - 1;
    if (idx < 0 || idx >= 15) return;
    if (this._slots[idx] === capId) {
      this._snapshot();
      this._slots[idx] = null;
      this._tray.push(capId);
      this._selected = null;
      this._renderTest();
    }
  },

  _undo() {
    if (this._history.length) {
      const prev = this._history.pop();
      this._slots = prev.slots.slice();
      this._tray = prev.tray.slice();
      this._selected = null;
      this._renderTest();
      return;
    }
    if (this._selected && this._selected.source === 'slot') {
      this._returnToTray(this._selected.capId, this._selected.slot);
      return;
    }
    this._selected = null;
    this._renderTest();
  },

  _review() {
    const panel = document.getElementById('d15-review-panel');
    const filled = this._slots.filter(Boolean).length;
    const root = document.querySelector('.d15-root');
    root?.querySelectorAll('.d15-slot').forEach((el) => el.classList.remove('d15-slot-warn', 'd15-slot-minor'));
    if (filled < 15) {
      if (panel) panel.innerHTML = `<div class="d15-review-note">Còn ${15 - filled} ô trống. Hãy xếp đủ 15 mảnh trước khi kiểm tra.</div>`;
      return;
    }
    let major = 0;
    let minor = 0;
    for (let i = 0; i < 15; i++) {
      const from = i === 0 ? 'P' : this._slots[i - 1];
      const to = this._slots[i];
      const d = cyclicDistance(from, to);
      if (d >= 3) {
        major++;
        root?.querySelector(`.d15-slot[data-slot="${i + 1}"]`)?.classList.add('d15-slot-warn');
        if (i > 0) root?.querySelector(`.d15-slot[data-slot="${i}"]`)?.classList.add('d15-slot-warn');
      } else if (d === 2) {
        minor++;
        root?.querySelector(`.d15-slot[data-slot="${i + 1}"]`)?.classList.add('d15-slot-minor');
      }
    }
    const minorEvents = Math.floor(minor / 2);
    if (panel) {
      panel.innerHTML = `<div class="d15-review-note ${major ? 'is-warn' : ''}">
        Đã kiểm tra: <b>${major}</b> bước chuyển lớn, <b>${minorEvents}</b> hoán vị kề.
        ${major ? 'Các ô được viền đỏ là bước chuyển đột ngột — hãy xem lại trước khi chốt.' : 'Không thấy bước chuyển đột ngột.'}
      </div>`;
    }
  },

  _renderTest() {
    const board = document.getElementById('display-board');
    if (board) board.innerHTML = this._buildTestHTML();
    this._wireTest();
    this._renderFilterBadge();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  // ============================================================
  //  Pointer drag
  // ============================================================
  _onPointerDown(e, el) {
    if (e.button != null && e.button !== 0) return;
    const capId = el.getAttribute('data-d15-cap');
    if (!capId || capId === 'P') return;
    const source = el.getAttribute('data-source') || 'tray';
    const slot = el.getAttribute('data-slot');
    this._drag = {
      capId,
      source,
      slot: slot ? Number(slot) : null,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      ghost: null,
      pointerId: e.pointerId,
    };
    const move = (ev) => this._onPointerMove(ev);
    const up = (ev) => this._onPointerUp(ev);
    this._drag.move = move;
    this._drag.up = up;
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  },

  _onPointerMove(e) {
    const d = this._drag;
    if (!d) return;
    if (!d.active && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 7) return;
    if (!d.active) {
      d.active = true;
      this._suppressClick = true;
      const cap = D15_BY_ID[d.capId];
      const ghost = document.createElement('div');
      ghost.className = 'd15-ghost';
      ghost.style.background = cap.srgb_hex;
      ghost.style.width = `${this._capPx()}px`;
      ghost.style.height = `${this._capPx()}px`;
      document.body.appendChild(ghost);
      d.ghost = ghost;
    }
    e.preventDefault();
    if (d.ghost) {
      d.ghost.style.left = `${e.clientX}px`;
      d.ghost.style.top = `${e.clientY}px`;
    }
  },

  _onPointerUp(e) {
    const d = this._drag;
    if (!d) return;
    document.removeEventListener('pointermove', d.move);
    document.removeEventListener('pointerup', d.up);
    document.removeEventListener('pointercancel', d.up);
    this._removeGhost();
    this._drag = null;
    if (d.active) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const slotEl = el && el.closest ? el.closest('[data-slot]') : null;
      const trayEl = el && el.closest ? el.closest('#d15-tray') : null;
      if (slotEl && slotEl.getAttribute('data-slot') !== 'P') {
        this._placeDrag(d, Number(slotEl.getAttribute('data-slot')));
      } else if (trayEl && d.source === 'slot') {
        this._returnToTray(d.capId, d.slot);
      }
      setTimeout(() => { this._suppressClick = false; }, 30);
    }
  },

  _placeDrag(d, targetSlot) {
    const t = targetSlot - 1;
    this._snapshot();
    if (d.source === 'tray') {
      const idx = this._tray.indexOf(d.capId);
      if (idx < 0) return;
      this._tray.splice(idx, 1);
      const existing = this._slots[t];
      if (existing) this._tray.push(existing);
      this._slots[t] = d.capId;
    } else {
      const f = Number(d.slot) - 1;
      const existing = this._slots[t];
      this._slots[t] = d.capId;
      this._slots[f] = existing || null;
    }
    this._selected = null;
    this._renderTest();
  },

  _removeGhost() {
    if (this._drag && this._drag.ghost) {
      this._drag.ghost.remove();
      this._drag.ghost = null;
    }
    document.querySelectorAll('.d15-ghost').forEach((el) => el.remove());
  },

  // ============================================================
  //  Finish / result
  // ============================================================
  _buildPretestContext() {
    const confirmed = this._checksConfirmed();
    const ctx = {
      size_calibrated: this._sizeCalibrated,
      calibration_method: this._sizeCalibrated ? 'card' : 'fallback',
      px_per_mm: Number((this._pxPerMm || 3.78).toFixed(3)),
      viewing_distance_cm: this._distanceCm,
      luminance_check: this._luminance || 'not_tested',
      environment_checklist_confirmed: confirmed,
      display_filter_neutralized: true,
      display_filter_was_active: this._filterWasActive,
      zoom_changed_during_test: this._zoomFlag,
      viewport: {
        width_px: window.innerWidth,
        height_px: window.innerHeight,
        device_pixel_ratio: Number((window.devicePixelRatio || 1).toFixed(3)),
      },
    };
    ctx.reliability_level = evaluateReliability(ctx);
    return ctx;
  },

  _finish() {
    if (this._slots.some((s) => !s)) return;
    const durationMs = Math.max(0, Date.now() - this._testStartedAt);
    const d15Result = scoreD15(this._slots, { durationMs });
    const pretest = this._buildPretestContext();
    const result = {
      eye: this._eye,
      correction_used: this._correction,
      session_id: sessionId(),
      recorded_at: new Date().toISOString(),
      d15_result: d15Result,
      pretest_context: pretest,
      saved: false,
    };
    this._results[this._eye] = result;
    this._phase = 'result';
    this._stopZoomWatch();
    this._renderResult();
  },

  _currentResult() {
    return this._results[this._eye];
  },

  _otherEyeFor(result) {
    if (!result) return null;
    if (result.eye === 'OD' && !this._results.OS) return 'OS';
    if (result.eye === 'OS' && !this._results.OD) return 'OD';
    return null;
  },

  _renderResult() {
    const result = this._currentResult();
    if (!result) return;
    const board = document.getElementById('display-board');
    if (!board) return;
    const d = result.d15_result;
    const rel = result.pretest_context.reliability_level;
    const clsLabel = D15_CLASSIFICATION_LABELS[d.classification] || d.classification;
    const hasBoth = !!(this._results.OD && this._results.OS);
    const needOther = this._otherEyeFor(result);
    const axes = this._axesVisible();
    const svg = d15Svg(d, { size: 420, axes });

    board.innerHTML = `
    <div class="d15-root d15-result" data-test="d15-result" style="background:${D15_BACKGROUND};">
      <header class="d15-result-header">
        <div>
          <h1>Kết quả Farnsworth–Munsell D-15 — ${esc(EYE_LABELS[result.eye] || result.eye)}</h1>
          <p class="d15-sub">${esc(CORRECTION_LABELS[result.correction_used] || '')} · ${result.pretest_context.viewing_distance_cm} cm · Thời gian ${(d.duration_ms / 1000).toFixed(1)} s</p>
        </div>
        <span class="d15-badge-class ${d.classification === 'normal_or_mild' ? 'is-good' : 'is-bad'}">${esc(clsLabel)}</span>
      </header>

      <div class="d15-result-grid">
        <section class="d15-card d15-chart-card">
          <div class="d15-chart-wrap" data-test="d15-chart-wrap">${svg}</div>
          <div class="d15-axis-toggles" data-test="d15-axis-toggles">
            <span>Trục tham chiếu:</span>
            ${D15_AXIS_REFERENCES.map((a) => `<label class="d15-axis-toggle"><input type="checkbox" id="d15-axis-${a.id}" data-test="d15-axis-${a.id}"${axes[a.id] ? ' checked' : ''}> <span style="color:${a.color}">${a.label}</span></label>`).join('')}
          </div>
        </section>

        <section class="d15-card">
          <h2>Chỉ số chấm điểm</h2>
          <table class="d15-metrics" data-test="d15-metrics">
            <tbody>
              <tr><th>C-index</th><td>${d.c_index.toFixed(2)} <span class="d15-muted">(bình thường 1.00; ≥1.60 bất thường)</span></td></tr>
              <tr><th>S-index</th><td>${d.s_index.toFixed(2)} <span class="d15-muted">(bình thường ≈1.38; định hướng ≥1.8)</span></td></tr>
              <tr><th>Góc trục</th><td>${d.confusion_angle_deg.toFixed(1)}° <span class="d15-muted">([−90°, +90°])</span></td></tr>
              <tr><th>Major crossings</th><td>${d.major_crossings_count}</td></tr>
              <tr><th>Minor errors</th><td>${d.minor_errors}</td></tr>
              <tr><th>Step error (vòng)</th><td>${d.step_error_score}</td></tr>
              <tr><th>TES</th><td>${d.tes.toFixed(2)}</td></tr>
              <tr><th>Bowman CCI</th><td>${d.cci.toFixed(2)}</td></tr>
              <tr><th>Đảo ngược lành tính</th><td>${d.is_reversed_normal ? 'Có (P→15→…→1)' : 'Không'}</td></tr>
              <tr><th>Độ tập trung R</th><td>${d.axis_concentration_r.toFixed(2)}${d.axis_concentration_valid ? '' : ' <span class="d15-muted">(chưa đủ major crossings để tin)</span>'}</td></tr>
              <tr><th>Độ tin cậy</th><td><b class="d15-rel-${rel}">${RELIABILITY_LABELS[rel]}</b></td></tr>
            </tbody>
          </table>
          ${rel !== 'high' ? `<p class="d15-warn-text">⚠️ Độ tin cậy ${RELIABILITY_LABELS[rel].toLowerCase()} — diễn giải thận trọng; kiểm tra hiệu chuẩn/ánh sáng/zoom.</p>` : ''}
        </section>
      </div>

      <div class="d15-session-banner" data-test="d15-session-banner">
        ${renderNoSessionBanner({
          bannerId: 'd15-no-session',
          startButtonId: 'd15-start-exam-btn',
          startButtonTestId: 'd15-start-exam-btn',
          hidden: !!window.__currentExam,
        })}
      </div>

      <div class="d15-actions">
        <button type="button" class="d15-btn" id="d15-export-svg" data-test="d15-export-svg">Xuất SVG</button>
        <button type="button" class="d15-btn" id="d15-export-png" data-test="d15-export-png">Xuất PNG</button>
        <button type="button" class="d15-btn" id="d15-print" data-test="d15-print">In / PDF</button>
        ${needOther ? `<button type="button" class="d15-btn d15-btn-primary" id="d15-continue-os" data-test="d15-continue-os" data-next-eye="${needOther}">Tiếp tục đo Mắt ${needOther === 'OS' ? 'trái (OS)' : 'phải (OD)'}</button>` : ''}
        ${hasBoth ? '<button type="button" class="d15-btn" id="d15-compare-btn" data-test="d15-compare-btn">So sánh OD vs OS</button>' : ''}
        <button type="button" class="vt-btn vt-btn--save d15-btn d15-btn-save" id="d15-save" data-test="d15-save"${this._saved.has(result.eye) ? ' disabled' : ''}><span data-vt-save-label>${this._saved.has(result.eye) ? 'Đã lưu vào hồ sơ' : 'Lưu vào hồ sơ'}</span></button>
        ${renderVtDocsLink({ href: VT_DOCS_HREF.d15, testId: 'd15-doc-link' })}
      </div>
      <p class="vt-hud-bottom__hint d15-save-hint">S lưu kết quả vào hồ sơ</p>
      <div id="d15-save-status" class="d15-save-status" data-test="d15-save-status" role="status"></div>

      <div class="d15-disclaimer" data-test="d15-disclaimer">
        <b>Miễn trừ y khoa:</b> ${esc(D15_DISCLAIMER)}
      </div>

      ${hasBoth ? this._buildCompareHTML() : ''}
    </div>`;

    this._wireResult();
    this._renderFilterBadge();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _axesVisible() {
    const out = {};
    for (const a of D15_AXIS_REFERENCES) {
      const cb = document.querySelector(`#d15-axis-${a.id}`);
      out[a.id] = !!(cb && cb.checked);
    }
    return out;
  },

  _applyAxisToggles() {
    const axes = this._axesVisible();
    document.querySelectorAll('.d15-root [data-axis-line]').forEach((el) => {
      const id = el.getAttribute('data-axis-line');
      el.style.display = axes[id] ? 'inline' : 'none';
    });
  },

  _buildCompareHTML() {
    const od = this._results.OD;
    const os = this._results.OS;
    if (!od || !os) return '';
    const axes = this._axesVisible();
    const a = od.d15_result;
    const b = os.d15_result;
    const diffAngle = Math.abs((((a.confusion_angle_deg - b.confusion_angle_deg) + 90) % 180 + 180) % 180 - 90);
    const asymmetry = (a.classification === 'normal_or_mild') !== (b.classification === 'normal_or_mild')
      || (a.classification !== 'normal_or_mild' && b.classification !== 'normal_or_mild' && a.classification !== b.classification)
      || diffAngle > 20;
    const row = (label, av, bv) => `<tr><th>${esc(label)}</th><td>${esc(av)}</td><td>${esc(bv)}</td></tr>`;
    return `
      <section class="d15-compare" data-test="d15-compare">
        <h2>So sánh OD vs OS</h2>
        <div class="d15-compare-grid">
          <div class="d15-compare-panel" data-test="d15-compare-od">
            <h3>Mắt phải (OD)</h3>
            <div class="d15-chart-wrap">${d15Svg(a, { size: 340, axes })}</div>
          </div>
          <div class="d15-compare-panel" data-test="d15-compare-os">
            <h3>Mắt trái (OS)</h3>
            <div class="d15-chart-wrap">${d15Svg(b, { size: 340, axes })}</div>
          </div>
        </div>
        <div class="d15-compare-table-wrap">
          <table class="d15-metrics d15-compare-table">
            <thead><tr><th>Chỉ số</th><th>OD</th><th>OS</th></tr></thead>
            <tbody>
              ${row('Phân loại', D15_CLASSIFICATION_LABELS[a.classification], D15_CLASSIFICATION_LABELS[b.classification])}
              ${row('C-index', a.c_index.toFixed(2), b.c_index.toFixed(2))}
              ${row('S-index', a.s_index.toFixed(2), b.s_index.toFixed(2))}
              ${row('Góc trục', `${a.confusion_angle_deg.toFixed(1)}°`, `${b.confusion_angle_deg.toFixed(1)}°`)}
              ${row('Major crossings', a.major_crossings_count, b.major_crossings_count)}
              ${row('Độ tin cậy', RELIABILITY_LABELS[od.pretest_context.reliability_level], RELIABILITY_LABELS[os.pretest_context.reliability_level])}
            </tbody>
          </table>
        </div>
        <div class="d15-asym ${asymmetry ? 'is-warn' : ''}" data-test="d15-asymmetry">
          ${asymmetry
            ? '⚠️ Bất đối xứng giữa hai mắt (khác phân loại/trục hoặc lệch góc >20°) — gợi ý đánh giá thêm bệnh lý võng mạc/thần kinh thị giác mắc phải.'
            : 'Hai mắt tương đồng về phân loại và hướng trục trong giới hạn theo dõi.'}
        </div>
      </section>`;
  },

  _wireResult() {
    const root = document.querySelector('.d15-root');
    if (!root) return;

    root.querySelectorAll('.d15-axis-toggle input').forEach((cb) => {
      cb.addEventListener('change', () => this._applyAxisToggles());
    });

    root.querySelector('#d15-export-svg')?.addEventListener('click', () => this._exportSvg());
    root.querySelector('#d15-export-png')?.addEventListener('click', () => this._exportPng());
    root.querySelector('#d15-print')?.addEventListener('click', () => {
      try { window.print(); } catch (e) { /* ignore */ }
    });
    root.querySelector('#d15-continue-os')?.addEventListener('click', (e) => {
      const next = e.currentTarget?.getAttribute('data-next-eye') || 'OS';
      this._startEye(next === 'OD' ? 'OD' : 'OS');
    });
    root.querySelector('#d15-compare-btn')?.addEventListener('click', () => {
      const cmp = document.querySelector('.d15-compare');
      if (cmp) cmp.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    const saveBtn = root.querySelector('#d15-save');
    if (saveBtn) {
      const res = this._currentResult();
      const saved = !!(res && this._saved.has(res.eye));
      setSaveButtonState(saveBtn, saved ? 'saved' : 'idle', {
        idleLabel: 'Lưu vào hồ sơ',
        savedLabel: 'Đã lưu vào hồ sơ',
      });
      saveBtn.addEventListener('click', () => this._saveToEmr());
    }
    const startExamBtn = root.querySelector('#d15-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        document.getElementById('start-exam-btn')?.click();
      });
    }
  },

  _exportSvg() {
    const result = this._currentResult();
    if (!result) return false;
    const svg = buildExportSvg(result, { axes: this._axesVisible() });
    const ok = downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `d15-${result.eye}-${Date.now()}.svg`);
    window.__d15LastExport = { ...(window.__d15LastExport || {}), svg: ok };
    return ok;
  },

  _exportPng() {
    const result = this._currentResult();
    if (!result) return Promise.resolve(false);
    const svg = buildExportSvg(result, { axes: this._axesVisible() });
    const scale = Math.max(2, window.devicePixelRatio || 1);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.scale(scale, scale);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, img.width, img.height);
          ctx.drawImage(img, 0, 0, img.width, img.height);
          canvas.toBlob((blob) => {
            let ok = false;
            if (blob) ok = downloadBlob(blob, `d15-${result.eye}-${Date.now()}.png`);
            window.__d15LastExport = { ...(window.__d15LastExport || {}), png: ok };
            resolve(ok);
          }, 'image/png');
        } catch (e) {
          window.__d15LastExport = { ...(window.__d15LastExport || {}), png: false };
          resolve(false);
        }
      };
      img.onerror = () => {
        window.__d15LastExport = { ...(window.__d15LastExport || {}), png: false };
        resolve(false);
      };
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
  },

  _buildVisionPayload(result) {
    const d = result.d15_result;
    const pre = result.pretest_context;
    const exam = window.__currentExam || {};
    let clinic = {};
    try {
      const raw = (window.SettingsStore && window.SettingsStore.get)
        ? window.SettingsStore.get('vision_clinic_settings')
        : localStorage.getItem('vision_clinic_settings');
      clinic = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {};
    } catch (e) { clinic = {}; }
    const clinician = clinic.doctorName || clinic.doctor || '';
    const clinicalMetrics = {
      'Mắt': result.eye,
      'Phân loại': D15_CLASSIFICATION_LABELS[d.classification] || d.classification,
      'C-index': d.c_index,
      'S-index': d.s_index,
      'Đường cắt lớn': d.major_crossings_count,
      'Góc trục (°)': d.confusion_angle_deg,
      'Lỗi bước': d.step_error_score,
      'Độ tin cậy': pre.reliability_level,
      'Tình trạng kính': CORRECTION_LABELS[result.correction_used] || result.correction_used,
      'Khoảng cách (cm)': pre.viewing_distance_cm,
      'Lưu ý': D15_DISCLAIMER,
    };
    return {
      test_type: 'Farnsworth D-15',
      clinical_metrics: clinicalMetrics,
      color_vision_payload: {
        session_id: result.session_id,
        patient_id: exam.patientId || localStorage.getItem('currentPatientId') || '',
        clinician_id: clinician,
        recorded_at: result.recorded_at,
        eye: result.eye,
        correction_used: result.correction_used,
        pretest_context: pre,
        screening_result: { performed: false },
        d15_result: d,
        clinical_notes: '',
        disclaimer_acknowledged: true,
      },
    };
  },

  _saveToEmr() {
    const result = this._currentResult();
    if (!result) return;
    const status = document.getElementById('d15-save-status');
    const btn = document.getElementById('d15-save');
    if (!window.__currentExam) {
      if (btn) {
        setSaveButtonState(btn, 'blocked', { blockedLabel: 'Lưu vào hồ sơ' });
      }
      const banner = document.querySelector('.d15-session-banner .vt-no-session-banner');
      if (banner) {
        banner.hidden = false;
        banner.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      if (status) status.textContent = '';
      return;
    }
    if (this._saved.has(result.eye)) return;
    const payload = this._buildVisionPayload(result);
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    this._saved.add(result.eye);
    result.saved = true;
    if (btn) {
      setSaveButtonState(btn, 'saved', { savedLabel: 'Đã lưu vào hồ sơ' });
    }
    const banner = document.querySelector('.d15-session-banner .vt-no-session-banner');
    if (banner) banner.hidden = true;
    if (status) status.innerHTML = '<span class="d15-save-ok">Đã lưu kết quả D-15 vào hồ sơ.</span>';
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },
};

export default colorVisionD15;
