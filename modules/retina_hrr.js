/**
 * retina_hrr.js
 * =====================================================
 * Sàng lọc Sắc giác Hình học kiểu HRR (HRR-Style).
 *
 * id: 'retina-hrr', label: 'Sắc giác HRR (Sàng lọc)'
 *
 * - Sinh 24 bảng bằng thuật toán LMS/sRGB (không ảnh scan bản quyền).
 * - Chỉ dùng 3 ký hiệu ○ / ✕ / △ + bảng trống #4 + 4 góc phần tư.
 * - Nhánh: Demo 1–4 → Screening 5–10 → dừng sớm 6/6 hoặc Diagnostic
 *   R-G (11–20) / B-Y (21–24).
 * - 2 chế độ: Trực tiếp và Bác sĩ chấm (mặc định Clinician Mode).
 * - Tiền kiểm dùng chung color_pretest_helper.js.
 */

import {
  ALGORITHM_VERSION,
  HRR_DISCLAIMER,
  LUMINANCE_LEVELS,
  SEVERITY_LABELS,
  CLASSIFICATION_LABELS,
  SHAPE_LABELS,
  QUADRANT_LABELS,
  SHAPES,
  QUADRANTS,
  buildSessionPlates,
  computePlateColors,
  generateDotLayout,
  classifyPlateDots,
  SYMBOL_RADIUS,
  scoreHrrSession,
  describeHrrResult,
  DEMO_SYMBOL_COLOR,
} from './color_hrr_engine.js';
import {
  ColorPretestWizard,
  RELIABILITY_LABELS,
  getCurrentExamSessionKey,
} from './color_pretest_helper.js';
import { renderNoSessionBanner, setSaveButtonState, renderVtDocsLink, VT_DOCS_HREF } from '../js/ui_helpers.js';

const MODULE_ID = 'retina-hrr';
const STYLE_ID = 'hrr-color-vision-style';
const FLOW_PREFIX = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const RG_PLATES = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const BY_PLATES = [21, 22, 23, 24];

const EYE_LABELS = { OD: 'Mắt phải (OD)', OS: 'Mắt trái (OS)', OU: 'Hai mắt (OU)' };
const CORRECTION_LABELS = {
  none: 'Không kính',
  glasses_clear: 'Kính gọng tròng trắng',
  glasses_bluecut: 'Kính gọng blue-cut',
  contact_lens: 'Kính áp tròng',
};
// Tâm ký hiệu ở giữa mỗi phần tư của hình vuông đơn vị [-1, 1]².
// Bán kính ký hiệu 0.38 → mép ngoài cách biên bảng 0.12 và cách trục giữa 0.12,
// nên hai ký hiệu kề nhau luôn tách rời, không chạm biên hay tâm bảng.
const QUAD_POS = {
  TL: [-0.5, -0.5],
  TR: [0.5, -0.5],
  BL: [-0.5, 0.5],
  BR: [0.5, 0.5],
};
const GROUP_LABELS = {
  DEMO: 'Demo',
  SCREENING: 'Sàng lọc',
  DIAGNOSTIC_RG: 'Chẩn đoán Đỏ–Lục',
  DIAGNOSTIC_BY: 'Chẩn đoán Xanh–Vàng',
};
const SHAPE_GLYPHS = { circle: '○', cross: '✕', triangle: '△' };
const KEY_SHAPE = { '1': 'circle', '2': 'cross', '3': 'triangle' };

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function sessionSeed() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `hrr-${window.crypto.randomUUID()}`;
    }
  } catch (e) { /* ignore */ }
  return `hrr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
  .hrr-root {
    --hrr-line: var(--vt-border-strong, #cbd5e1);
    --hrr-accent: var(--vt-primary, #2563eb);
    position: relative;
    width: 100%;
    min-height: 100%;
    box-sizing: border-box;
    padding: 12px;
    color: var(--vt-text, #0f172a);
    background: #808080;
    overflow-x: hidden;
    font-family: var(--vt-font-family, inherit);
  }
  .hrr-root *, .hrr-root *::before, .hrr-root *::after { box-sizing: border-box; }
  .hrr-topbar { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:8px; }
  .hrr-title { display:flex; flex-direction:column; gap:2px; }
  .hrr-title b { font-size: clamp(1rem, 2vw, 1.25rem); }
  .hrr-title span { font-size: .82rem; color:var(--vt-text-soft, #475569); }
  .hrr-meta { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
  .hrr-chip { display:inline-flex; align-items:center; gap:4px; padding:4px 9px; border-radius:999px; background:rgba(255,255,255,.82); border:1px solid var(--vt-border-strong, #cbd5e1); color:var(--vt-text, #0f172a); font-weight:700; font-size:.76rem; white-space:nowrap; }
  .hrr-chip-warn { background:var(--vt-warning-bg, #fffbeb); border-color:var(--vt-warning-border, #f59e0b); color:var(--vt-warning-text, #92400e); }
  .hrr-filter-badge { margin:0 0 8px; padding:6px 10px; border-radius:8px; background:var(--vt-warning-bg, #fffbeb); color:var(--vt-warning-text, #92400e); border:1px solid var(--vt-warning-border, #f59e0b); font-size:.8rem; font-weight:600; }
  .hrr-body { display:grid; grid-template-columns:minmax(0,1fr) minmax(260px, 330px); gap:12px; align-items:start; }
  .hrr-stage { display:flex; flex-direction:column; align-items:center; gap:8px; min-width:0; }
  .hrr-canvas-wrap { background:#ffffff; display:flex; align-items:center; justify-content:center; max-width:100%; }
  .hrr-canvas { display:block; background:#ffffff; border:0; box-shadow:none; max-width:100%; }
  .hrr-hint { margin:0; font-size:.8rem; color:var(--vt-text, #0f172a); text-align:center; }
  .hrr-size-note { margin:0; font-size:.74rem; color:var(--vt-text-soft, #475569); text-align:center; max-width:52ch; }
  .hrr-answer-panel { background:rgba(255,255,255,.96); border-radius:12px; padding:10px; border:1px solid var(--vt-border, #e2e8f0); min-width:0; }
  .hrr-quad-grid { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:8px; margin-bottom:8px; }
  .hrr-quad-cell { position:relative; display:flex; }
  .hrr-quad { min-height:62px; min-width:44px; width:100%; padding:6px; border-radius:10px; border:2px solid var(--hrr-line); background:var(--vt-surface-muted, #f8fafc); color:var(--vt-text, #0f172a); cursor:pointer; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; font:inherit; }
  .hrr-quad:disabled { opacity:.45; cursor:not-allowed; }
  .hrr-quad.is-active { border-color:var(--hrr-accent); box-shadow:0 0 0 3px rgba(37,99,235,.18); }
  .hrr-quad.has-shape { background:var(--vt-primary-soft, #eff6ff); border-color:var(--vt-primary, #2563eb); }
  .hrr-quad-clear { position:absolute; top:-8px; right:-8px; width:44px; height:44px; min-width:44px; min-height:44px; padding:0; border-radius:50%; border:1px solid var(--vt-danger-border, #ef4444); background:var(--vt-danger-bg, #fef2f2); color:var(--vt-danger-hover, #b91c1c); font:inherit; font-weight:800; line-height:1; display:flex; align-items:center; justify-content:center; cursor:pointer; }
  .hrr-q-label { font-size:.72rem; color:var(--vt-text-muted, #64748b); }
  .hrr-q-glyph { font-size:1.5rem; line-height:1; font-weight:700; }
  .hrr-shape-row { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px; }
  .hrr-answer-section { margin-bottom:10px; padding-top:10px; border-top:1px solid var(--hrr-line); }
  .hrr-answer-section:first-child { padding-top:0; border-top:0; }
  .hrr-answer-section-title { margin:0 0 6px; font-size:.72rem; font-weight:800; letter-spacing:.05em; text-transform:uppercase; color:var(--vt-text-muted, #64748b); }
  .hrr-shape-btn { min-height:48px; min-width:64px; flex:1 1 30%; padding:6px 8px; border-radius:10px; border:2px solid var(--hrr-line); background:var(--vt-surface-muted, #f8fafc); color:var(--vt-text, #0f172a); font:inherit; font-weight:700; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:6px; }
  .hrr-shape-btn.is-active { border-color:var(--hrr-accent); background:var(--vt-primary-soft, #eff6ff); }
  .hrr-shape-btn .hrr-glyph { font-size:1.2rem; }
  .hrr-none-btn { min-height:48px; flex:1 1 100%; padding:8px; border-radius:10px; border:2px solid var(--vt-border-strong, #cbd5e1); background:var(--vt-surface-muted, #f8fafc); color:var(--vt-text, #0f172a); font:inherit; font-weight:700; cursor:pointer; }
  .hrr-none-btn.is-active { background:var(--vt-warning-bg, #fffbeb); border-color:var(--vt-warning-border, #f59e0b); }
  .hrr-answer-actions { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
  .hrr-answer-status { font-size:.78rem; color:var(--vt-text-soft, #475569); flex:1 1 120px; }
  .hrr-btn { min-height:44px; padding:8px 14px; border-radius:10px; border:1px solid var(--vt-border-strong, #cbd5e1); background:var(--vt-surface, #fff); color:var(--vt-text, #0f172a); font:inherit; font-weight:700; cursor:pointer; }
  .hrr-btn:disabled { opacity:.5; cursor:not-allowed; }
  .hrr-btn-primary { background:var(--vt-primary, #2563eb); border-color:var(--vt-primary, #2563eb); color:var(--vt-on-primary, #fff); }
  .hrr-btn-primary:hover:not(:disabled) { background:var(--vt-primary-hover, #1d4ed8); border-color:var(--vt-primary-hover, #1d4ed8); }
  .hrr-btn-save { background:var(--vt-success-strong, #065f46); border-color:var(--vt-success-strong, #065f46); color:var(--vt-on-primary, #fff); }
  .hrr-btn-save:hover:not(:disabled) { background:var(--vt-success-hover, #047857); border-color:var(--vt-success-hover, #047857); }
  .hrr-btn-save.is-saved { background:var(--vt-teal-hover, #0f766e); border-color:var(--vt-teal-hover, #0f766e); color:var(--vt-on-primary, #fff); }
  .hrr-btn-warn { background:var(--vt-warning-bg, #fffbeb); border-color:var(--vt-warning-border, #f59e0b); color:var(--vt-warning-text, #92400e); }
  .hrr-clinician { display:flex; flex-direction:column; gap:8px; }
  .hrr-clin-actions { display:flex; flex-direction:column; gap:8px; }
  .hrr-clin-actions .hrr-btn { width:100%; min-height:52px; font-size:.95rem; }
  .hrr-clin-note { margin:0; font-size:.78rem; color:var(--vt-text-soft, #475569); }
  .hrr-pretest { max-width:1100px; margin:0 auto; }
  .hrr-pretest .hrr-filter-badge { background:var(--vt-warning-bg, #fffbeb); }
  .hrr-zoom-warning { margin:0 0 8px; padding:7px 10px; border-radius:8px; background:var(--vt-danger-bg, #fef2f2); color:var(--vt-danger-hover, #b91c1c); border:1px solid var(--vt-danger-border, #ef4444); font-size:.8rem; font-weight:700; }
  .hrr-pretest-grid { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:10px; }
  .hrr-card { background:rgba(255,255,255,.97); border-radius:12px; padding:12px; border:1px solid var(--vt-border, #e2e8f0); min-width:0; }
  .hrr-card h2 { margin:0 0 8px; font-size:.98rem; color:var(--vt-text, #0f172a); }
  .hrr-muted { margin:4px 0; font-size:.8rem; color:var(--vt-text-soft, #475569); }
  .hrr-field { display:flex; flex-direction:column; gap:4px; margin:8px 0; font-size:.8rem; font-weight:600; color:var(--vt-text-soft, #334155); }
  .hrr-field select, .hrr-field input { min-height:44px; padding:6px 8px; border-radius:8px; border:1px solid var(--vt-border-strong, #cbd5e1); background:var(--vt-surface, #fff); color:var(--vt-text, #0f172a); font:inherit; }
  .hrr-btn { touch-action: manipulation; }
  .hrr-gray-row { display:flex; gap:4px; padding:8px; border-radius:8px; background:#808080; margin:8px 0; }
  .hrr-gray { flex:1; height:42px; border-radius:4px; border:1px solid rgba(0,0,0,.18); }
  .hrr-row-btns { display:flex; gap:8px; flex-wrap:wrap; }
  .hrr-row-btns .hrr-btn { flex:1 1 46%; }
  .hrr-btn-pass.is-active { background:var(--vt-success-soft, #ecfdf5); border-color:var(--vt-success, #059669); }
  .hrr-btn-warn.is-active { background:var(--vt-warning-bg, #fffbeb); border-color:var(--vt-warning-border, #f59e0b); }
  .hrr-status { margin:6px 0 0; font-size:.8rem; color:var(--vt-text-soft, #475569); }
  .hrr-checks { display:flex; flex-direction:column; gap:6px; }
  .hrr-check { display:flex; align-items:flex-start; gap:8px; font-size:.8rem; color:var(--vt-text-soft, #334155); line-height:1.35; }
  .hrr-check input { width:20px; height:20px; margin-top:1px; flex:0 0 auto; }
  .hrr-hide-opt { display:flex; align-items:flex-start; gap:8px; margin-top:8px; font-size:.78rem; color:var(--vt-text-soft,#334155); line-height:1.35; cursor:pointer; }
  .hrr-hide-opt input { width:20px; height:20px; margin-top:1px; flex:0 0 auto; }
  .hrr-hide-opt--hidden { margin:0; }
  .hrr-mode-row { display:flex; gap:6px; flex-wrap:wrap; }
  .hrr-mode-btn { min-height:44px; flex:1 1 46%; padding:6px 8px; border-radius:8px; border:1px solid var(--vt-border-strong, #cbd5e1); background:var(--vt-surface, #fff); color:var(--vt-text, #0f172a); font:inherit; font-weight:600; cursor:pointer; }
  .hrr-mode-btn.is-active { background:var(--vt-primary-soft, #eff6ff); border-color:var(--vt-primary, #2563eb); }
  .hrr-warn { margin:6px 0 0; font-size:.78rem; color:var(--vt-warning-text, #92400e); font-weight:600; }
  .hrr-start-row { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-top:12px; background:rgba(255,255,255,.95); border-radius:12px; padding:10px 12px; }
  .hrr-start-row .hrr-btn-primary { min-width:180px; }
  .hrr-summary { max-width:1100px; margin:0 auto; display:flex; flex-direction:column; gap:10px; }
  .hrr-summary-head { background:rgba(255,255,255,.97); border-radius:12px; padding:12px; border:1px solid var(--vt-border, #e2e8f0); }
  .hrr-summary-head h1 { margin:0 0 4px; font-size:clamp(1.05rem,2.2vw,1.35rem); }
  .hrr-summary-grid { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:10px; }
  .hrr-summary-card { background:rgba(255,255,255,.97); border-radius:12px; padding:12px; border:1px solid var(--vt-border, #e2e8f0); min-width:0; }
  .hrr-summary-card h2 { margin:0 0 8px; font-size:1rem; }
  .hrr-metrics { width:100%; border-collapse:collapse; font-size:.82rem; }
  .hrr-metrics th, .hrr-metrics td { padding:6px 8px; border-bottom:1px solid var(--vt-border, #e2e8f0); text-align:left; vertical-align:top; }
  .hrr-metrics th { color:var(--vt-text-muted, #64748b); font-weight:700; width:42%; }
  .hrr-badge-good { display:inline-flex; padding:4px 10px; border-radius:999px; background:var(--vt-success-soft, #ecfdf5); color:var(--vt-success-strong, #065f46); font-weight:800; font-size:.8rem; }
  .hrr-badge-bad { display:inline-flex; padding:4px 10px; border-radius:999px; background:var(--vt-danger-bg, #fef2f2); color:var(--vt-danger-hover, #b91c1c); font-weight:800; font-size:.8rem; }
  .hrr-badge-neutral { display:inline-flex; padding:4px 10px; border-radius:999px; background:var(--vt-border, #e2e8f0); color:var(--vt-text-soft, #334155); font-weight:800; font-size:.8rem; }
  .hrr-asym { background:var(--vt-warning-bg, #fffbeb); border:1px solid var(--vt-warning-border, #f59e0b); color:var(--vt-warning-text, #92400e); border-radius:10px; padding:10px 12px; font-weight:700; font-size:.86rem; }
  .hrr-ok { background:var(--vt-success-soft, #ecfdf5); border:1px solid var(--vt-success, #059669); color:var(--vt-success-strong, #065f46); border-radius:10px; padding:10px 12px; font-weight:700; font-size:.86rem; }
  .hrr-invalid { background:var(--vt-danger-bg, #fef2f2); border:1px solid var(--vt-danger-border, #ef4444); color:var(--vt-danger-hover, #b91c1c); border-radius:10px; padding:10px 12px; font-weight:700; font-size:.86rem; }
  .hrr-actions { display:flex; gap:8px; flex-wrap:wrap; }
  .hrr-actions .hrr-btn { flex:1 1 210px; }
  .hrr-disclaimer { background:var(--vt-warning-bg, #fffbeb); border:1px solid var(--vt-warning-border, #f59e0b); color:var(--vt-warning-text, #92400e); border-radius:10px; padding:10px 12px; font-size:.78rem; line-height:1.4; }
  .hrr-save-status { font-size:.82rem; font-weight:700; color:var(--vt-success-strong, #065f46); min-height:20px; }
  .hrr-save-status .vt-banner { width:100%; }
  .hrr-save-warn { background:var(--vt-warning-bg, #fffbeb); border:1px solid var(--vt-warning-border, #f59e0b); color:var(--vt-warning-text, #92400e); border-radius:8px; padding:8px 10px; display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  @media (max-width: 900px) {
    .hrr-body { grid-template-columns:minmax(0,1fr); }
    .hrr-pretest-grid { grid-template-columns:minmax(0,1fr); }
    .hrr-summary-grid { grid-template-columns:minmax(0,1fr); }
  }
  @media (max-width: 600px) {
    /* 390×844: chừa dải trên cho nút menu 44×44 (8 + 44 = 52 px). */
    .hrr-root { padding:52px 6px 72px; }
    .hrr-answer-panel { padding:8px; }
    .hrr-shape-btn { min-width:52px; }
    .hrr-start-row { flex-direction:column; align-items:stretch; }
    .hrr-start-row .hrr-btn-primary { width:100%; }
  }
  `;
  document.head.appendChild(style);
}

const hrrColorTest = {
  id: MODULE_ID,
  label: 'Sắc giác HRR (Sàng lọc)',
  customControls: true,
  steps: ['pretest', 'demo', 'screening', 'diagnostic', 'summary'],

  _phase: 'pretest',
  _sessionActive: false,
  _mode: 'clinician',
  _eye: 'OD',
  _distanceCm: 50,
  _seed: '',
  _plateSets: null,
  _plates: [],
  _flow: [],
  _flowIndex: 0,
  _responses: [],
  _results: { OD: null, OS: null, OU: null },
  _saved: false,
  _savedEyes: new Set(),

  _wiz: null,
  _ctx: null,
  _correction: 'none',
  _correctionSessionKey: null,
  _boundSessionReset: null,
  _testStartedAt: 0,
  _plateStartedAt: 0,
  _timer: null,
  _resizeHandler: null,
  _boundKeydown: null,

  _answers: [],
  _noShape: false,
  _selectedShape: null,
  _activeQuadrant: 'TL',
  _detailOpen: false,
  _clampedNote: '',
  _lastRenderedPlate: null,

  // ============================================================
  //  Lifecycle
  // ============================================================
  render() {
    injectStyle();
    try { window.universalInput?.suspend(); } catch (e) { /* ignore */ }
    this._teardownRuntimeListeners();
    this._bindSessionReset();
    this._syncSessionCorrection();
    if (!this._sessionActive) {
      this._phase = 'pretest';
      this._results = { OD: null, OS: null, OU: null };
      this._saved = false;
      this._savedEyes = new Set();
      this._plateSets = null;
      this._seed = sessionSeed();
      this._flow = [];
      this._flowIndex = 0;
      this._responses = [];
      this._renderPretest();
    } else if (this._phase === 'pretest') {
      this._renderPretest();
    } else if (this._phase === 'summary') {
      this._renderSummary();
    } else {
      this._renderPlate();
    }
    this._bindKeydown();
  },

  cleanup() {
    this._sessionActive = false;
    this._teardownRuntimeListeners();
    try { this._wiz?.cleanup(); } catch (e) { /* ignore */ }
    this._wiz = null;
    this._unbindKeydown();
    if (this._boundSessionReset) {
      document.removeEventListener('exam:session-started', this._boundSessionReset);
      this._boundSessionReset = null;
    }
    try { window.universalInput?.resume(); } catch (e) { /* ignore */ }
  },

  _bindSessionReset() {
    if (this._boundSessionReset) return;
    this._boundSessionReset = () => {
      const changed = this._syncSessionCorrection();
      if (!changed) return;
      if (this._wiz) this._wiz.correction = this._correction;
      if (this._phase === 'pretest') this._renderPretest();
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

  randomize() {
    // Chỉ đổi seed khi chưa bắt đầu; đang làm bài là no-op.
    if (this._phase !== 'pretest') return;
    this._seed = sessionSeed();
    this._plateSets = null;
    this._renderPretest();
  },

  _syncStateStep() {
    const idx = this.steps.indexOf(this._phase);
    try {
      if (window.__state) window.__state.stepIndex = idx >= 0 ? idx : 0;
    } catch (e) { /* ignore */ }
  },

  _teardownRuntimeListeners() {
    this._stopTimer();
    if (this._resizeHandler) {
      window.removeEventListener('resize', this._resizeHandler);
      this._resizeHandler = null;
    }
  },

  // ============================================================
  //  Pretest
  // ============================================================
  _renderPretest() {
    const board = document.getElementById('display-board');
    if (!board) return;
    this._phase = 'pretest';
    this._syncStateStep();

    board.innerHTML = `
      <div class="hrr-root hrr-workspace" data-test="hrr-root" data-phase="pretest">
        <div class="hrr-topbar vt-hud--top">
          <div class="hrr-title">
            <b>Sắc giác HRR (Sàng lọc)</b>
            <span>HRR-Style · Bản thuật toán LMS/sRGB · Không dùng ảnh scan bản quyền</span>
          </div>
          <div class="hrr-meta">
            <span class="hrr-chip">HRR-Style v1</span>
            <span class="hrr-chip">S lưu ở màn kết quả</span>
            ${renderVtDocsLink({ href: VT_DOCS_HREF.hrr, testId: 'hrr-pretest-doc-link' })}
          </div>
        </div>
        <div id="hrr-pretest-mount"></div>
      </div>`;

    if (!this._wiz) {
      this._wiz = new ColorPretestWizard({
        mount: document.getElementById('hrr-pretest-mount'),
        prefix: 'hrr',
        title: 'Sắc giác HRR (Sàng lọc)',
        subtitle: 'Tiền kiểm hiển thị & điều kiện làm bài',
        distancesCm: [40, 50, 75],
        defaultDistanceCm: 50,
        modes: ['direct', 'clinician'],
        initialCorrection: this._correction,
        onCorrectionChange: (value) => { this._correction = value; },
        docUrl: '/docs/hrr_color_vision.html',
        onStart: (ctx) => this._startSession(ctx),
      });
    } else {
      this._wiz.mount = document.getElementById('hrr-pretest-mount');
      this._wiz.correction = this._correction;
    }
    this._wiz.render();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _startSession(ctx) {
    this._ctx = ctx;
    if (ctx && ctx.correction_used) this._correction = ctx.correction_used;
    this._sessionActive = true;
    this._mode = ctx.mode === 'direct' ? 'direct' : 'clinician';
    this._distanceCm = Number(ctx.viewing_distance_cm) || 50;
    if (!this._plateSets) this._plateSets = buildSessionPlates({ seed: this._seed });
    this._startEye(ctx.eye || 'OD', ctx);
  },

  _startEye(eye, ctx) {
    this._eye = ['OD', 'OS', 'OU'].includes(eye) ? eye : 'OD';
    this._ctx = ctx || this._ctx || (this._wiz ? this._wiz.getContext() : {});
    this._plates = (this._plateSets && this._plateSets[this._eye]) || this._plateSets?.OD || [];
    this._flow = FLOW_PREFIX.slice();
    this._flowIndex = 0;
    this._responses = [];
    this._saved = this._savedEyes.has(this._eye);
    this._testStartedAt = Date.now();
    this._lastRenderedPlate = null;
    this._resetAnswerState();
    this._renderPlate();
  },

  _resetAnswerState() {
    this._answers = [];
    this._noShape = false;
    this._selectedShape = null;
    this._activeQuadrant = 'TL';
    this._detailOpen = false;
    this._clampedNote = '';
  },

  // ============================================================
  //  Plate rendering
  // ============================================================
  _currentPlate() {
    const n = this._flow[this._flowIndex];
    return this._plates.find((p) => p.plate === n) || null;
  },

  _phaseForPlate(n) {
    if (n <= 4) return 'demo';
    if (n <= 10) return 'screening';
    return 'diagnostic';
  },

  _renderPlate() {
    const plate = this._currentPlate();
    if (!plate) { this._finishEye(); return; }
    this._teardownRuntimeListeners();
    this._phase = this._phaseForPlate(plate.plate);
    this._syncStateStep();
    if (this._lastRenderedPlate !== plate.plate) this._resetAnswerState();
    this._lastRenderedPlate = plate.plate;
    this._plateStartedAt = performance.now();

    const board = document.getElementById('display-board');
    if (!board) return;
    const ctx = this._ctx || {};
    const reliability = RELIABILITY_LABELS[ctx.reliability_level] || '—';
    const filterText = this._wiz ? this._wiz.getBadgeText() : '';
    const tinted = this._wiz && this._wiz.filterWasActive;
    const plateSize = this._plateSize();

    board.innerHTML = `
      <div class="hrr-root hrr-workspace" data-test="hrr-root" data-phase="${this._phase}" data-plate="${plate.plate}" data-mode="${this._mode}">
        <header class="hrr-topbar vt-hud--top">
          <div class="hrr-title">
            <b>Sắc giác HRR (Sàng lọc)</b>
            <span>${esc(EYE_LABELS[this._eye])} · ${esc(CORRECTION_LABELS[ctx.correction_used] || '')} · ${this._distanceCm} cm</span>
          </div>
          <div class="hrr-meta">
            <span class="hrr-chip" data-test="hrr-progress">Bảng ${plate.plate}/24 · ${esc(GROUP_LABELS[plate.group] || plate.group)}</span>
            <span class="hrr-chip" data-test="hrr-timer">0.0 s</span>
            <span class="hrr-chip ${/low/i.test(String(ctx.reliability_level)) ? 'hrr-chip-warn' : ''}" data-test="hrr-reliability">Tin cậy: ${esc(reliability)}</span>
          </div>
        </header>
        ${tinted ? `<div class="hrr-filter-badge" data-test="hrr-filter-badge">${esc(filterText)}</div>` : ''}
        <div class="hrr-body">
          <div class="hrr-stage">
            <div class="hrr-canvas-wrap">
              <canvas class="hrr-canvas" data-test="hrr-canvas" width="${plateSize.size}" height="${plateSize.size}" style="width:${plateSize.size}px;height:${plateSize.size}px;"></canvas>
            </div>
            <p class="hrr-hint">Nêu đúng cả <b>hình</b> và <b>góc phần tư</b> · gợi ý 3–5 giây/bảng (không khóa cứng).</p>
            <p class="hrr-size-note" data-test="hrr-size-note">${esc(plateSize.note)}</p>
          </div>
          <aside class="hrr-answer-panel" id="hrr-answer-panel" data-test="hrr-answer-panel">
            ${this._answersHTML(plate)}
            <div class="hrr-plate-docs">
              ${renderVtDocsLink({ href: VT_DOCS_HREF.hrr, testId: 'hrr-plate-doc-link', className: 'hrr-plate-doc-link' })}
            </div>
          </aside>
        </div>
      </div>`;

    this._wirePlate();
    this._requestDraw();
    this._startTimer();

    this._resizeHandler = () => {
      const next = this._plateSize();
      const canvas = document.querySelector('[data-test="hrr-canvas"]');
      if (canvas) {
        canvas.style.width = `${next.size}px`;
        canvas.style.height = `${next.size}px`;
      }
      const note = document.querySelector('[data-test="hrr-size-note"]');
      if (note) note.textContent = next.note;
      this._requestDraw();
    };
    window.addEventListener('resize', this._resizeHandler, { passive: true });
  },

  _plateSize() {
    const pxPerMm = this._wiz ? this._wiz.getPxPerMm() : 3.78;
    const distMm = this._distanceCm * 10;
    // CẠNH hình vuông = 10° góc thị giác (bảng vuông kiểu HRR 4th ed.).
    // Ở 50 cm: 2 × 500 × tan(5°) ≈ 87.5 mm mỗi cạnh.
    const targetMm = 2 * distMm * Math.tan((10 * Math.PI / 180) / 2);
    const computed = targetMm * pxPerMm;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const mobile = vw <= 600;
    const maxPx = mobile ? 0.86 * vw : 0.58 * Math.min(vw, vh);
    const size = Math.max(160, Math.round(Math.min(computed, maxPx)));
    const clamped = computed > maxPx + 0.5;
    const note = clamped
      ? `Bảng 10° ở ${this._distanceCm} cm cần ≈ ${Math.round(computed)} px nhưng bị giới hạn màn hình còn ${size} px. Hãy ngồi gần hơn (ví dụ 40 cm) để đủ góc thị giác.`
      : `Bảng mục tiêu ≈ 10° góc thị giác ≈ ${Math.round(computed)} px tại ${this._distanceCm} cm.`;
    return { size, computed: Math.round(computed), clamped, note };
  },

  _requestDraw() {
    const draw = () => this._drawPlate();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(draw);
    else setTimeout(draw, 0);
  },

  _drawPlate() {
    const plate = this._currentPlate();
    const canvas = document.querySelector('[data-test="hrr-canvas"]');
    if (!plate || !canvas) return;
    const cssSize = parseFloat(canvas.style.width) || canvas.width;
    const dpr = window.devicePixelRatio || 1;
    const px = Math.max(1, Math.round(cssSize * dpr));
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }
    const c = canvas.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, cssSize, cssSize);
    // Nền khe trắng của giấy bảng HRR (surround .hrr-root vẫn xám #808080).
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, cssSize, cssSize);

    const layout = generateDotLayout({ seed: `${this._seed}|${this._eye}|plate-${plate.plate}` });
    const half = cssSize / 2;
    const colorCache = new Map();
    const colorSetFor = (symbol) => {
      const key = `${symbol.axis}|${symbol.polarity}|${symbol.chroma_level}`;
      if (!colorCache.has(key)) {
        colorCache.set(key, computePlateColors(
          symbol.axis, symbol.polarity, symbol.chroma_level, LUMINANCE_LEVELS
        ));
      }
      return colorCache.get(key);
    };
    const neutralSet = computePlateColors('protan', 1, 'low', LUMINANCE_LEVELS);
    const symbols = plate.symbols.map((s) => ({
      ...s,
      pos: QUAD_POS[s.quadrant] || QUAD_POS.TL,
      colorSet: s.axis === 'demo' ? null : colorSetFor(s),
    }));
    const demoFill = DEMO_SYMBOL_COLOR.hex;

    // 1 vòng lặp DUY NHẤT trên ma trận chấm chung: chấm nào rơi vào ký hiệu thì
    // tô màu ký hiệu, còn lại tô xám nền. Vị trí/r/bậc sáng của mọi chấm độc lập
    // với việc thuộc nền hay ký hiệu → mất màu là hình tàng hình (camouflage).
    const { symbolIndexByDot } = classifyPlateDots(
      layout.points, symbols, QUAD_POS, SYMBOL_RADIUS
    );
    for (let i = 0; i < layout.points.length; i++) {
      const dot = layout.points[i];
      const symbolIndex = symbolIndexByDot[i];
      let fill;
      if (symbolIndex >= 0) {
        const s = symbols[symbolIndex];
        fill = s.axis === 'demo'
          ? demoFill
          : s.colorSet.levels[dot.luminanceIndex].target.hex;
      } else {
        fill = neutralSet.levels[dot.luminanceIndex].background.hex;
      }
      c.beginPath();
      c.arc(half + dot.x * half, half + dot.y * half, Math.max(1, dot.r * half), 0, Math.PI * 2);
      c.fillStyle = fill;
      c.fill();
    }
  },

  // ============================================================
  //  Answer panel
  // ============================================================
  _answersHTML() {
    if (this._mode === 'clinician' && !this._detailOpen) {
      return `
        <div class="hrr-clinician" data-test="hrr-clinician">
          <p class="hrr-clin-note">Bác sĩ chấm theo lời bệnh nhân. Đáp án không hiển thị để tránh gợi ý.</p>
          <div class="hrr-clin-actions">
            <button type="button" class="hrr-btn hrr-btn-primary" id="hrr-clin-correct" data-test="hrr-clin-correct">Đúng đủ →</button>
            <button type="button" class="hrr-btn" id="hrr-clin-detail" data-test="hrr-clin-detail">Chọn chi tiết hình &amp; góc</button>
            <button type="button" class="hrr-btn hrr-btn-warn" id="hrr-clin-none" data-test="hrr-clin-none">Không đọc được</button>
          </div>
        </div>`;
    }
    const direct = this._directAnswersHTML();
    if (this._mode === 'clinician') {
      return `
        <div class="hrr-clinician" data-test="hrr-clinician">
          <div class="hrr-clin-actions">
            <button type="button" class="hrr-btn hrr-btn-primary" id="hrr-clin-correct" data-test="hrr-clin-correct">Đúng đủ →</button>
            <button type="button" class="hrr-btn" id="hrr-clin-detail" data-test="hrr-clin-detail">Ẩn chi tiết</button>
            <button type="button" class="hrr-btn hrr-btn-warn" id="hrr-clin-none" data-test="hrr-clin-none">Không đọc được</button>
          </div>
          ${direct}
        </div>`;
    }
    return direct;
  },

  _directAnswersHTML() {
    const quadDisabled = !this._selectedShape;
    const quadButtons = QUADRANTS.map((q) => {
      const answer = this._answers.find((a) => a.quadrant === q);
      const clear = answer
        ? `<button type="button" class="hrr-quad-clear" data-clear-quad="${q}" data-test="hrr-quad-clear-${q}" aria-label="Xóa đáp án ${esc(QUADRANT_LABELS[q])}">×</button>`
        : '';
      return `<div class="hrr-quad-cell">
        <button type="button" class="hrr-quad${q === this._activeQuadrant ? ' is-active' : ''}${answer ? ' has-shape' : ''}" data-quad="${q}" data-test="hrr-quad-${q}" aria-label="${esc(QUADRANT_LABELS[q])}"${quadDisabled ? ' disabled aria-disabled="true"' : ''}>
          <span class="hrr-q-label">${esc(QUADRANT_LABELS[q])}</span>
          <span class="hrr-q-glyph">${answer ? SHAPE_GLYPHS[answer.shape] : '·'}</span>
        </button>
        ${clear}
      </div>`;
    }).join('');
    const shapeButtons = SHAPES.map((s) => (
      `<button type="button" class="hrr-shape-btn${this._selectedShape === s ? ' is-active' : ''}" data-shape="${s}" data-test="hrr-shape-${s}" aria-pressed="${this._selectedShape === s}"><span class="hrr-glyph">${SHAPE_GLYPHS[s]}</span><span>${esc(SHAPE_LABELS[s])}</span></button>`
    )).join('');
    const canConfirm = this._noShape || this._answers.length > 0;
    const status = this._noShape
      ? 'Đã chọn: Không thấy hình'
      : this._answers.length
        ? `Đã chọn ${this._answers.length} ký hiệu · bấm × trên ô góc để xoá`
        : 'Chọn hình trước, rồi chạm góc phần tư.';
    return `
      <div class="hrr-direct" data-test="hrr-direct">
        <div class="hrr-answer-section" data-test="hrr-section-shape">
          <p class="hrr-answer-section-title">1 · Chọn hình</p>
          <div class="hrr-shape-row">${shapeButtons}</div>
        </div>
        <div class="hrr-answer-section" data-test="hrr-section-quad">
          <p class="hrr-answer-section-title">2 · Chọn góc phần tư</p>
          <div class="hrr-quad-grid">${quadButtons}</div>
        </div>
        <button type="button" class="hrr-none-btn${this._noShape ? ' is-active' : ''}" id="hrr-no-shape" data-test="hrr-no-shape">Ø Không thấy hình</button>
        <div class="hrr-answer-actions" style="margin-top:8px;">
          <span class="hrr-answer-status" id="hrr-answer-status">${esc(status)}</span>
          <button type="button" class="hrr-btn hrr-btn-primary" id="hrr-confirm" data-test="hrr-confirm"${canConfirm ? '' : ' disabled'}>Xác nhận →</button>
        </div>
      </div>`;
  },

  _wirePlate() {
    const root = document.querySelector('.hrr-root');
    if (!root) return;
    const panel = document.getElementById('hrr-answer-panel');
    if (!panel) return;

    panel.querySelectorAll('[data-quad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        // Thứ tự bắt buộc: phải chọn hình trước. Chưa chọn hình thì chạm góc
        // không ghi, không xoá đáp án nào.
        if (!this._selectedShape) return;
        const q = btn.getAttribute('data-quad');
        this._activeQuadrant = q;
        this._assignQuadrant(q, this._selectedShape);
        this._selectedShape = null;
        this._refreshAnswers();
      });
    });

    panel.querySelectorAll('[data-clear-quad]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const q = btn.getAttribute('data-clear-quad');
        this._answers = this._answers.filter((a) => a.quadrant !== q);
        this._refreshAnswers();
      });
    });

    panel.querySelectorAll('[data-shape]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._selectedShape = btn.getAttribute('data-shape');
        this._noShape = false;
        this._refreshAnswers();
      });
    });

    panel.querySelector('#hrr-no-shape')?.addEventListener('click', () => {
      this._noShape = !this._noShape;
      if (this._noShape) this._answers = [];
      this._refreshAnswers();
    });

    panel.querySelector('#hrr-confirm')?.addEventListener('click', () => this._confirmPlate());

    panel.querySelector('#hrr-clin-correct')?.addEventListener('click', () => {
      const plate = this._currentPlate();
      if (!plate) return;
      if (plate.symbols.length === 0) {
        this._confirmPlate({ answers: [], no_shape: true });
        return;
      }
      this._confirmPlate({
        answers: plate.symbols.map((s) => ({ shape: s.shape, quadrant: s.quadrant })),
        no_shape: false,
      });
    });
    panel.querySelector('#hrr-clin-none')?.addEventListener('click', () => {
      this._confirmPlate({ answers: [], no_shape: true });
    });
    panel.querySelector('#hrr-clin-detail')?.addEventListener('click', () => {
      this._detailOpen = !this._detailOpen;
      this._refreshAnswers();
    });
  },

  _assignQuadrant(quadrant, shape) {
    this._noShape = false;
    const idx = this._answers.findIndex((a) => a.quadrant === quadrant);
    if (idx >= 0) this._answers[idx] = { shape, quadrant };
    else this._answers.push({ shape, quadrant });
  },

  _refreshAnswers() {
    const panel = document.getElementById('hrr-answer-panel');
    if (!panel) return;
    panel.innerHTML = this._answersHTML();
    this._wirePlate();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _moveQuadrant(key) {
    const [row, col] = this._activeQuadrant === 'TL' ? [0, 0]
      : this._activeQuadrant === 'TR' ? [0, 1]
        : this._activeQuadrant === 'BL' ? [1, 0] : [1, 1];
    let r = row, c = col;
    if (key === 'ArrowLeft') c = Math.max(0, c - 1);
    else if (key === 'ArrowRight') c = Math.min(1, c + 1);
    else if (key === 'ArrowUp') r = Math.max(0, r - 1);
    else if (key === 'ArrowDown') r = Math.min(1, r + 1);
    this._activeQuadrant = r === 0 ? (c === 0 ? 'TL' : 'TR') : (c === 0 ? 'BL' : 'BR');
    const panel = document.getElementById('hrr-answer-panel');
    if (panel) {
      panel.querySelectorAll('[data-quad]').forEach((b) => {
        b.classList.toggle('is-active', b.getAttribute('data-quad') === this._activeQuadrant);
      });
    }
  },

  // ============================================================
  //  Timer
  // ============================================================
  _startTimer() {
    this._stopTimer();
    const update = () => {
      const el = document.querySelector('[data-test="hrr-timer"]');
      if (!el) return;
      const s = Math.max(0, (performance.now() - this._plateStartedAt) / 1000);
      el.textContent = `${s.toFixed(1)} s`;
      el.style.color = s > 5 ? 'var(--vt-warning-text, #92400e)' : '';
    };
    update();
    this._timer = setInterval(update, 100);
  },

  _stopTimer() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  },

  // ============================================================
  //  Confirm / branching
  // ============================================================
  _confirmPlate(overrides = null) {
    const plate = this._currentPlate();
    if (!plate) return;
    const answers = overrides && Array.isArray(overrides.answers)
      ? overrides.answers.map((a) => ({ shape: a.shape, quadrant: a.quadrant }))
      : (this._noShape ? [] : this._answers.map((a) => ({ ...a })));
    const noShape = overrides && overrides.no_shape != null ? overrides.no_shape : this._noShape;
    if (!noShape && answers.length === 0) return;

    const responseTime = Math.max(0, performance.now() - this._plateStartedAt);
    this._responses.push({
      plate: plate.plate,
      group: plate.group,
      symbols: plate.symbols.map((s) => ({ ...s })),
      answers,
      no_shape: !!noShape,
      response_time_ms: Math.round(responseTime),
    });

    if (plate.plate === 4) {
      const s = scoreHrrSession(this._responses);
      if (!s.demo_passed) { this._finishEye(s); return; }
    }

    if (plate.plate === 10) {
      const s = scoreHrrSession(this._responses);
      if (s.screening.passed) { this._finishEye(s); return; }
      const extra = [];
      if (s.screening.rg_errors > 0) extra.push(...RG_PLATES);
      if (s.screening.by_errors > 0) extra.push(...BY_PLATES);
      this._flow.push(...extra);
    }

    this._flowIndex += 1;
    if (this._flowIndex >= this._flow.length) { this._finishEye(); return; }
    this._renderPlate();
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _finishEye(preScore = null) {
    const score = preScore || scoreHrrSession(this._responses);
    this._results[this._eye] = {
      eye: this._eye,
      score,
      responses: this._responses.map((r) => ({ ...r })),
      duration_ms: Math.max(0, Date.now() - this._testStartedAt),
      pretest_context: this._wiz ? this._wiz.getContext() : (this._ctx || {}),
    };
    this._saved = this._savedEyes.has(this._eye);
    this._teardownRuntimeListeners();
    this._phase = 'summary';
    this._syncStateStep();
    this._renderSummary();
  },

  // ============================================================
  //  Summary
  // ============================================================
  _severityRank(value) {
    return value === 'strong' ? 3 : value === 'medium' ? 2 : value === 'mild' ? 1 : 0;
  },

  _isAbnormal(result) {
    return !!(result && result.score &&
      result.score.classification !== 'normal' &&
      result.score.classification !== 'invalid_demo');
  },

  _computeAsymmetry() {
    const od = this._results.OD;
    const os = this._results.OS;
    if (!od || !os) return false;
    const odBad = this._isAbnormal(od);
    const osBad = this._isAbnormal(os);
    if (odBad !== osBad) return true;
    if (!odBad) return false;
    if (od.score.classification !== os.score.classification) return true;
    return Math.abs(this._severityRank(od.score.severity_estimate) -
      this._severityRank(os.score.severity_estimate)) >= 1;
  },

  _reliabilityOf(result) {
    const level = (result && (result.pretest_context?.reliability_level ||
      result.score?.reliability_level)) || 'low';
    return RELIABILITY_LABELS[level] || level;
  },

  _eyeCardHTML(result, label) {
    if (!result) {
      return `<section class="hrr-summary-card"><h2>${esc(label)}</h2><p class="hrr-muted">Chưa đo.</p></section>`;
    }
    const s = result.score;
    const rel = result.pretest_context?.reliability_level || 'low';
    const bad = s.classification !== 'normal';
    const badgeClass = s.classification === 'normal' ? 'hrr-badge-good'
      : s.classification === 'invalid_demo' ? 'hrr-badge-neutral' : 'hrr-badge-bad';
    const screening = s.screening || {};
    const rg = s.diagnostic_rg || {};
    const by = s.diagnostic_by || {};
    const avgMs = result.responses.length
      ? Math.round(result.responses.reduce((sum, r) => sum + (r.response_time_ms || 0), 0) / result.responses.length)
      : 0;
    return `
      <section class="hrr-summary-card" data-test="hrr-summary-${result.eye}">
        <h2>${esc(label)} <span class="${badgeClass}">${esc(CLASSIFICATION_LABELS[s.classification] || s.classification)}</span></h2>
        <table class="hrr-metrics">
          <tbody>
            <tr><th>Phân độ gợi ý</th><td>${esc(s.severity_label || '—')}</td></tr>
            <tr><th>Demo (1–4)</th><td>${s.demo_passed ? 'Hợp lệ' : 'Không hợp lệ'}</td></tr>
            <tr><th>Sàng lọc (5–10)</th><td>${screening.correct_plates || 0}/6 · lỗi RG ${screening.rg_errors || 0}, BY ${screening.by_errors || 0}${s.early_stopped ? ' · dừng sớm' : ''}</td></tr>
            <tr><th>Chẩn đoán Đỏ–Lục</th><td>${rg.performed ? `P:${rg.protan_errors || 0} · D:${rg.deutan_errors || 0}` : 'Không chạy'}</td></tr>
            <tr><th>Chẩn đoán Xanh–Vàng</th><td>${by.performed ? `T:${by.tritan_errors || 0}` : 'Không chạy'}</td></tr>
            <tr><th>Thời gian / bảng</th><td>${(result.duration_ms / 1000).toFixed(1)} s tổng · TB ${(avgMs / 1000).toFixed(1)} s</td></tr>
            <tr><th>Độ tin cậy</th><td><b>${esc(RELIABILITY_LABELS[rel] || rel)}</b></td></tr>
          </tbody>
        </table>
      </section>`;
  },

  _renderSummary() {
    const board = document.getElementById('display-board');
    if (!board) return;
    this._teardownRuntimeListeners();
    this._phase = 'summary';
    this._syncStateStep();
    const od = this._results.OD;
    const os = this._results.OS;
    const ou = this._results.OU;
    const asym = this._computeAsymmetry();
    const anyBad = this._isAbnormal(od) || this._isAbnormal(os) || this._isAbnormal(ou);
    const anyInvalidDemo = [od, os, ou].some((r) => r && r.score && r.score.classification === 'invalid_demo');
    const ctx = this._wiz ? this._wiz.getContext() : (this._ctx || {});
    const rel = ctx.reliability_level || 'low';
    const needOther = !!(od && !os && this._eye !== 'OU') ? 'OS'
      : (os && !od && this._eye !== 'OU') ? 'OD' : null;
    const canD15 = !!document.querySelector('[data-test="color-vision-d15"]');
    const canRedDesat = !!document.querySelector('[data-test="neuro-red-desat"]');

    board.innerHTML = `
      <div class="hrr-root hrr-workspace" data-test="hrr-root" data-phase="summary">
        <div class="hrr-summary" data-test="hrr-summary">
          <section class="hrr-summary-head">
            <div class="hrr-topbar vt-hud--top">
              <div class="hrr-title">
                <h1>Sắc giác HRR (Sàng lọc) — Tổng kết</h1>
                <span>HRR-Style v1 · mặc định Clinician Mode · ${this._distanceCm} cm</span>
              </div>
              <div class="hrr-meta">
                <span class="hrr-chip ${rel === 'low' ? 'hrr-chip-warn' : ''}" data-test="hrr-summary-reliability">Độ tin cậy: ${esc(RELIABILITY_LABELS[rel] || rel)}</span>
                <span class="hrr-chip">${esc(EYE_LABELS[this._eye] || '')}</span>
              </div>
            </div>
            ${this._wiz?.filterWasActive ? `<div class="hrr-filter-badge">${esc(this._wiz.getBadgeText())}</div>` : ''}
          </section>

          ${asym
            ? '<div class="hrr-asym" data-test="hrr-asymmetry">⚠️ Phát hiện bất đối xứng sắc giác giữa 2 mắt — gợi ý bệnh lý võng mạc / thần kinh thị giác mắc phải.</div>'
            : (od && os ? '<div class="hrr-ok" data-test="hrr-asymmetry">Hai mắt tương đồng trong giới hạn theo dõi.</div>' : '')}
          ${anyInvalidDemo
            ? '<div class="hrr-invalid" data-test="hrr-demo-invalid">⚠️ Demo không hợp lệ (sai bảng mẫu hoặc thấy hình ở bảng trống #4) — kết quả không dùng để phân loại.</div>' : ''}

          <div class="hrr-summary-grid">
            ${this._eyeCardHTML(od, 'Mắt phải (OD)')}
            ${this._eyeCardHTML(os, 'Mắt trái (OS)')}
            ${ou ? this._eyeCardHTML(ou, 'Hai mắt (OU)') : ''}
          </div>

          <div class="hrr-actions vt-hud-bottom" data-test="hrr-summary-actions">
            ${needOther ? `<button type="button" class="hrr-btn hrr-btn-primary" id="hrr-continue-other" data-test="hrr-continue-other">Đo ${needOther === 'OS' ? 'Mắt trái (OS)' : 'Mắt phải (OD)'}</button>` : ''}
            ${anyBad && canD15 ? '<button type="button" class="hrr-btn" id="hrr-d15-btn" data-test="hrr-d15-btn">Chuyển Farnsworth D-15 →</button>' : ''}
            ${anyBad && canRedDesat ? '<button type="button" class="hrr-btn" id="hrr-red-desat-btn" data-test="hrr-red-desat-btn">Red Desaturation</button>' : ''}
            <button type="button" class="hrr-btn" id="hrr-retry-btn" data-test="hrr-retry-btn">Làm lại mắt này</button>
            <button type="button" class="vt-btn vt-btn--save hrr-btn hrr-btn-save" id="hrr-save-btn" data-test="hrr-save-btn"${this._saved ? ' disabled' : ''}><span data-vt-save-label>${this._saved ? 'Đã lưu ✓' : 'Lưu vào hồ sơ'}</span></button>
            ${renderVtDocsLink({ href: VT_DOCS_HREF.hrr, testId: 'hrr-doc-link' })}
            <div class="vt-hud-bottom__foot">
              <p class="vt-hud-bottom__hint">Chọn mắt/kết quả · S lưu vào hồ sơ</p>
            </div>
          </div>
          <div class="hrr-save-status" id="hrr-save-status" data-test="hrr-save-status" role="status">
            ${renderNoSessionBanner({
              bannerId: 'hrr-no-session',
              startButtonId: 'hrr-start-exam-btn',
              startButtonTestId: 'hrr-start-exam-btn',
              hidden: !!window.__currentExam,
            })}
          </div>

          <div class="hrr-disclaimer" data-test="hrr-disclaimer">
            <b>Miễn trừ y khoa:</b> ${esc(HRR_DISCLAIMER)}
          </div>
        </div>
      </div>`;

    this._wireSummary(needOther);
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  _wireSummary(needOther) {
    document.getElementById('hrr-continue-other')?.addEventListener('click', () => {
      this._results[this._eye] = this._results[this._eye] || null;
      this._startEye(needOther, this._wiz ? this._wiz.getContext() : this._ctx);
    });
    document.getElementById('hrr-retry-btn')?.addEventListener('click', () => {
      delete this._results[this._eye];
      this._savedEyes.delete(this._eye);
      this._startEye(this._eye, this._wiz ? this._wiz.getContext() : this._ctx);
    });
    document.getElementById('hrr-save-btn')?.addEventListener('click', () => this._saveToEmr());
    const saveBtn = document.getElementById('hrr-save-btn');
    if (saveBtn) {
      setSaveButtonState(saveBtn, this._saved ? 'saved' : 'idle', {
        idleLabel: 'Lưu vào hồ sơ',
        savedLabel: 'Đã lưu ✓',
      });
    }
    const startExamBtn = document.getElementById('hrr-start-exam-btn');
    if (startExamBtn) {
      startExamBtn.addEventListener('click', () => {
        document.getElementById('start-exam-btn')?.click();
      });
    }
    document.getElementById('hrr-d15-btn')?.addEventListener('click', () => {
      document.querySelector('[data-test="color-vision-d15"]')?.click();
    });
    document.getElementById('hrr-red-desat-btn')?.addEventListener('click', () => {
      document.querySelector('[data-test="neuro-red-desat"]')?.click();
    });
  },

  // ============================================================
  //  EMR
  // ============================================================
  _buildPayload() {
    const od = this._results.OD;
    const os = this._results.OS;
    const ou = this._results.OU;
    const ctx = this._wiz ? this._wiz.getContext() : (this._ctx || {});
    const asym = this._computeAsymmetry();
    const clinical = {};
    if (od) clinical['OD (Mắt phải)'] = describeHrrResult(od.score);
    if (os) clinical['OS (Mắt trái)'] = describeHrrResult(os.score);
    if (ou) clinical['OU (Hai mắt)'] = describeHrrResult(ou.score);
    clinical['Bất đối xứng 2 mắt'] = asym ? 'CÓ — nghi bệnh lý mắc phải' : 'Không';
    clinical['Độ tin cậy hiển thị'] =
      `${RELIABILITY_LABELS[ctx.reliability_level] || ctx.reliability_level} (${ctx.reliability_level})` +
      ` — ${ctx.viewing_distance_cm} cm, ${ctx.size_calibrated ? 'đã hiệu chuẩn thẻ' : 'chưa hiệu chuẩn thẻ'}`;
    clinical['Ghi chú sàng lọc'] = 'Bản thuật toán HRR-Style trên màn hình sRGB; không thay thế bảng in HRR chuẩn';

    const exportEye = (r) => (r ? {
      summary: describeHrrResult(r.score),
      classification: r.score.classification,
      axis: r.score.axis,
      severity_estimate: r.score.severity_estimate,
      severity_label: r.score.severity_label,
      demo_passed: r.score.demo_passed,
      screening_pass: r.score.screening_pass,
      early_stopped: r.score.early_stopped,
      screening: r.score.screening,
      diagnostic_rg: r.score.diagnostic_rg,
      diagnostic_by: r.score.diagnostic_by,
      errors_by_column: r.score.errors_by_column,
      duration_ms: r.duration_ms,
      responses: r.responses,
    } : null);

    return {
      test_type: 'HRR Color Vision (Screening)',
      test_id: MODULE_ID,
      clinical_metrics: clinical,
      hrr_data: {
        algorithm_version: ALGORITHM_VERSION,
        pretest_context: ctx,
        od: exportEye(od),
        os: exportEye(os),
        ou: exportEye(ou),
        asymmetry_detected: asym,
        disclaimer_acknowledged: true,
      },
    };
  },

  _saveToEmr() {
    const status = document.getElementById('hrr-save-status');
    const btn = document.getElementById('hrr-save-btn');
    if (!window.__currentExam) {
      if (btn) {
        setSaveButtonState(btn, 'blocked', { blockedLabel: 'Lưu vào hồ sơ' });
      }
      if (status) {
        let banner = status.querySelector('.vt-no-session-banner');
        if (!banner) {
          status.innerHTML = renderNoSessionBanner({
            bannerId: 'hrr-no-session',
            startButtonId: 'hrr-start-exam-btn',
            startButtonTestId: 'hrr-start-exam-btn',
          });
          banner = status.querySelector('.vt-no-session-banner');
          status.querySelector('#hrr-start-exam-btn')?.addEventListener('click', () => {
            document.getElementById('start-exam-btn')?.click();
          });
        }
        if (banner) {
          banner.hidden = false;
          banner.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
      return;
    }
    // Khóa theo từng mắt: tránh lưu lặp OD (hoặc OS) khi bấm Lưu 2 lần.
    if (this._saved || this._savedEyes.has(this._eye)) return;
    this._saved = true;
    this._savedEyes.add(this._eye);
    const payload = this._buildPayload();
    document.dispatchEvent(new CustomEvent('visionTestCompleted', { detail: payload, bubbles: true }));
    if (btn) {
      setSaveButtonState(btn, 'saved', { savedLabel: 'Đã lưu ✓' });
    }
    if (status) status.innerHTML = '<span>Đã lưu kết quả HRR Color Vision (Screening) vào hồ sơ.</span>';
    try { if (typeof window !== 'undefined') window.__remotePublishMirror?.(); } catch (e) { /* Remote tuỳ chọn */ }
  },

  // ============================================================
  //  Keyboard
  // ============================================================
  _isEditableTarget(target) {
    if (!target || target === document || target === window) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!target.isContentEditable;
  },

  _hasOpenModal() {
    const sel = '.exam-modal, .modal-optimized, .global-dialog-overlay, .cc-modal-overlay, ' +
      '.calib-modal-overlay, .remote-modal-overlay, .okn-warning-overlay, .vt-dialog-overlay, .custom-modal';
    const nodes = document.querySelectorAll(sel);
    for (const el of nodes) {
      if (!el || el.hidden) continue;
      if (el.getClientRects().length === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      return true;
    }
    return false;
  },

  _bindKeydown() {
    this._unbindKeydown();
    this._boundKeydown = (e) => {
      // Không nuốt phím khi đang gõ trong ô nhập hoặc khi modal đang mở.
      if (this._isEditableTarget(e.target)) return;
      if (this._hasOpenModal()) return;
      if (this._phase === 'pretest') {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          if (this._wiz) {
            this._wiz.cycleDistance(e.key === 'ArrowRight' ? 1 : -1);
            e.preventDefault();
            e.stopPropagation();
          }
        } else if (e.key === 'Escape' || e.key === 'Backspace') {
          e.preventDefault();
          e.stopPropagation();
          document.dispatchEvent(new CustomEvent('app:back'));
        }
        return;
      }

      if (this._phase === 'summary') {
        if (e.key === 'Escape' || e.key === 'Backspace') {
          e.preventDefault();
          e.stopPropagation();
          document.dispatchEvent(new CustomEvent('app:back'));
        }
        return;
      }

      if (this._phase !== 'demo' && this._phase !== 'screening' && this._phase !== 'diagnostic') return;

      if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        const msg = 'Bạn đang làm dở bài Sắc giác HRR. Rời bài và bỏ kết quả đang làm?';
        if (typeof window.showGlobalConfirm === 'function') {
          window.showGlobalConfirm(msg, {
            title: 'Rời bài HRR',
            type: 'warning',
            confirmText: 'Rời bài',
            cancelText: 'Ở lại',
            onConfirm: () => document.dispatchEvent(new CustomEvent('app:back')),
          });
        } else {
          document.dispatchEvent(new CustomEvent('app:back'));
        }
        return;
      }

      if (KEY_SHAPE[e.key]) {
        e.preventDefault();
        e.stopPropagation();
        const shape = KEY_SHAPE[e.key];
        if (this._mode === 'clinician' && !this._detailOpen) this._detailOpen = true;
        this._selectedShape = shape;
        this._noShape = false;
        this._assignQuadrant(this._activeQuadrant, shape);
        this._selectedShape = null;
        this._refreshAnswers();
        return;
      }

      if (e.key === '0' || e.key === ' ') {
        if (e.key === ' ' || e.code === 'Space') e.preventDefault();
        e.stopPropagation();
        this._noShape = !this._noShape;
        if (this._noShape) this._answers = [];
        this._refreshAnswers();
        return;
      }

      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        this._moveQuadrant(e.key);
        return;
      }

      if (e.key === 'Enter' || e.keyCode === 13 || e.keyCode === 123 || e.keyCode === 23) {
        e.preventDefault();
        e.stopPropagation();
        if (this._mode === 'clinician' && !this._detailOpen) {
          const plate = this._currentPlate();
          if (!plate) return;
          if (plate.symbols.length === 0) {
            this._confirmPlate({ answers: [], no_shape: true });
            return;
          }
          this._confirmPlate({
            answers: plate.symbols.map((s) => ({ shape: s.shape, quadrant: s.quadrant })),
            no_shape: false,
          });
        } else {
          this._confirmPlate();
        }
      }
    };
    document.addEventListener('keydown', this._boundKeydown, true);
  },

  _unbindKeydown() {
    if (this._boundKeydown) {
      document.removeEventListener('keydown', this._boundKeydown, true);
      this._boundKeydown = null;
    }
  },
};

// Re-export vài hằng số hữu ích cho test/khác.
export { HRR_DISCLAIMER, ALGORITHM_VERSION };
export default hrrColorTest;
