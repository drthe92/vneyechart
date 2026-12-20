/**
 * DisplayManager — Quản lý hiển thị bằng CSS filter.
 *
 * Cung cấp 3 preset hiển thị:
 *   - 'standard'     (Mặc định)
 *   - 'highContrast' (Tương phản cao)
 *   - 'lowGlare'     (Giảm chói, giảm độ sáng)
 *
 * Preset được lưu vào localStorage và tự động khôi phục khi load lại trang.
 *
 * LƯU Ý (Tái cấu trúc UX/UI): Class này KHÔNG còn chứa bất kỳ mã HTML/DOM nào.
 * Toàn bộ giao diện chọn preset đã được chuyển vào Modal "Cấu hình phòng khám"
 * (xem js/exam_session_manager.js → openClinicSettingsModal).
 */

// ================================================================
//  CSS Filter Presets
// ================================================================

const PRESETS = {
  standard: {
    key: 'standard',
    label: 'Standard',
    description: 'Mặc định',
    filter: 'none',
    icon: '🌞',
  },
  highContrast: {
    key: 'highContrast',
    label: 'High Contrast',
    description: 'Tương phản cao',
    filter: 'contrast(1.35) brightness(1.1) saturate(1.15)',
    icon: '🔆',
  },
  lowGlare: {
    key: 'lowGlare',
    label: 'Low Glare',
    description: 'Giảm chói, giảm độ sáng',
    filter: 'brightness(0.82) contrast(0.92) saturate(0.88)',
    icon: '🌙',
  },
};

const STORAGE_KEY = 'vision-therapy-display-preset';
const DEFAULT_PRESET = 'standard';

// ================================================================
//  Mirror Mode (A1.1) — lật ngang stage quang học cho phòng khám hẹp
// ================================================================

const MIRROR_STORAGE_KEY = 'vision-therapy-mirror-mode';

/**
 * Whitelist đóng các bài nhìn xa được phép lật gương.
 * Maddox Grid, toàn bộ bài nhìn gần, Pelli-Robson, Worth 4 Dot và 13 game
 * Huấn luyện KHÔNG nằm trong danh sách này (loại trừ cứng).
 */
const MIRROR_ELIGIBLE_TEST_IDS = Object.freeze(new Set([
  'far-vision-etdrs',
  'far-vision-snellen',
  'far-vision-unified',
  // Alias của bảng xa hợp nhất
  'far-vision-lea',
  'far-vision-landolt',
  'far-vision-tumbling-e',
  'far-vision-numbers',
  'far-vision-auckland',
  'far-vision-hotv',
  'far-vision-auto-distance-va',
  'far-vision-auto-bcva-crowding',
  'retina-auto-contrast-e',
  'neuro-duochrome',
  'jcc-simulation',
  'astigmatism',
  'binocular-balance',
]));

// ================================================================
//  DisplayManager
// ================================================================

class DisplayManager {
  /**
   * @param {Object} [options]
   * @param {string} [options.targetSelector='#app']  Element được áp filter.
   * @param {boolean} [options.autoApply=true]          Tự động áp preset từ localStorage.
   */
  constructor(options = {}) {
    this.targetSelector = options.targetSelector || '#app';
    this.autoApply      = options.autoApply !== false;

    /** @type {string} Key của preset hiện tại. */
    this.currentPreset = DEFAULT_PRESET;

    /** @type {HTMLElement|null} */
    this._targetEl = null;

    /** @type {boolean} Mirror Mode bật/tắt (lưu bền localStorage + cookie). */
    this.mirrorMode = this._readMirrorMode();

    // Auto-apply on construction
    if (this.autoApply) {
      // Wait for DOM if not ready
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => this._init());
      } else {
        this._init();
      }
    }
  }

  // ================================================================
  //  Initialization
  // ================================================================

  /** @private */
  _init() {
    this._targetEl = document.querySelector(this.targetSelector);
    if (!this._targetEl) {
      console.warn(`[DisplayManager] Target "${this.targetSelector}" not found.`);
      return;
    }
    this._loadFromStorage();
  }

  // ================================================================
  //  Apply Preset
  // ================================================================

  /**
   * Áp dụng một preset.
   * @param {string} presetKey  'standard' | 'highContrast' | 'lowGlare'
   * @returns {boolean}  true nếu thành công.
   */
  applyPreset(presetKey) {
    const preset = PRESETS[presetKey];
    if (!preset) {
      console.warn(`[DisplayManager] Unknown preset: "${presetKey}"`);
      return false;
    }

    this.currentPreset = presetKey;

    if (this._targetEl) {
      this._targetEl.style.filter = preset.filter;
      // Also apply to #main-area for more precise control
      const mainArea = document.querySelector('#main-area');
      if (mainArea) {
        mainArea.style.filter = preset.filter;
      }
    }

    // Lưu vào localStorage (kèm cookie dự phòng qua SettingsStore)
    try {
      if (typeof window !== 'undefined' && window.SettingsStore) {
        window.SettingsStore.set(STORAGE_KEY, presetKey);
      } else {
        localStorage.setItem(STORAGE_KEY, presetKey);
      }
    } catch (e) {
      // localStorage may be unavailable in some contexts
    }

    return true;
  }

  /**
   * Lấy thông tin preset hiện tại.
   * @returns {Object}
   */
  getCurrentPreset() {
    return { ...PRESETS[this.currentPreset] };
  }

  /**
   * Lấy danh sách tất cả preset.
   * @returns {Object}
   */
  getPresets() {
    return { ...PRESETS };
  }

  // ================================================================
  //  Mirror Mode API
  // ================================================================

  /** @private */
  _readMirrorMode() {
    try {
      const raw = (typeof window !== 'undefined' && window.SettingsStore)
        ? window.SettingsStore.get(MIRROR_STORAGE_KEY)
        : (typeof localStorage !== 'undefined' ? localStorage.getItem(MIRROR_STORAGE_KEY) : null);
      return raw === '1';
    } catch (e) {
      return false;
    }
  }

  /** @private */
  _emitMirrorChanged(applied, testId) {
    if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
    try {
      document.dispatchEvent(new CustomEvent('display:mirror-changed', {
        detail: { enabled: this.isMirrorEnabled(), applied: !!applied, testId: testId || null },
      }));
    } catch (e) { /* ignore */ }
  }

  /** @returns {boolean} */
  isMirrorEnabled() {
    return !!this.mirrorMode;
  }

  /**
   * Bật/tắt Mirror Mode và lưu bền.
   * @param {boolean} enabled
   * @returns {boolean} trạng thái mới
   */
  setMirrorMode(enabled) {
    this.mirrorMode = !!enabled;
    const value = this.mirrorMode ? '1' : '0';
    try {
      if (typeof window !== 'undefined' && window.SettingsStore) {
        window.SettingsStore.set(MIRROR_STORAGE_KEY, value);
      } else if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MIRROR_STORAGE_KEY, value);
      }
    } catch (e) { /* ignore */ }
    this._emitMirrorChanged(false, null);
    return this.mirrorMode;
  }

  /** Đảo trạng thái Mirror Mode. @returns {boolean} */
  toggleMirrorMode() {
    return this.setMirrorMode(!this.mirrorMode);
  }

  /**
   * Bài có thuộc whitelist lật gương không (whitelist đóng).
   * @param {string} testId
   * @returns {boolean}
   */
  isMirrorEligibleTest(testId) {
    return MIRROR_ELIGIBLE_TEST_IDS.has(String(testId || ''));
  }

  /**
   * Gắn `data-mirror-applied` lên #workspace-diagnostic và phát sự kiện.
   * Chỉ lật khi Mirror bật + workspace Khám + bài thuộc whitelist.
   * @param {string} testId
   * @param {string} [workspace='diagnostic']
   * @returns {boolean} có áp dụng lật không
   */
  applyMirrorForTest(testId, workspace = 'diagnostic') {
    const applied = this.isMirrorEnabled()
      && workspace === 'diagnostic'
      && this.isMirrorEligibleTest(testId);
    if (typeof document !== 'undefined') {
      const ws = document.getElementById('workspace-diagnostic');
      if (ws && typeof ws.setAttribute === 'function') {
        ws.setAttribute('data-mirror-applied', applied ? 'true' : 'false');
      }
    }
    this._emitMirrorChanged(applied, testId);
    return applied;
  }

  // ================================================================
  //  Storage
  // ================================================================

  /** @private */
  _loadFromStorage() {
    try {
      const saved = (typeof window !== 'undefined' && window.SettingsStore)
        ? window.SettingsStore.get(STORAGE_KEY)
        : localStorage.getItem(STORAGE_KEY);
      if (saved && PRESETS[saved]) {
        this.applyPreset(saved);
        return;
      }
    } catch (e) {
      // ignore
    }
    // Fallback: apply default
    this.applyPreset(DEFAULT_PRESET);
  }
}

// ================================================================
//  Export
// ================================================================
export default DisplayManager;
export { DisplayManager, PRESETS, MIRROR_ELIGIBLE_TEST_IDS, MIRROR_STORAGE_KEY };
