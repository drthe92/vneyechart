/**
 * retina_ishihara.js — Ishihara Test Module
 * ===========================================
 *
 * Standalone module for Ishihara Color Test.
 * id: 'retina-ishihara'
 */

// ================================================================
//  Constants
// ================================================================

/** Ishihara image files (sorted alphabetically). */
const ISHIHARA_FILES = [
  'Ishihara_12.svg',
  'Ishihara_2.svg',
  'Ishihara_6.png',
  'Ishihara_74.svg',
  'ishihara_42.png',
  'ishihara_45.jpg',
  'ishihara_97.jpg',
  'shihara_3.jpg',
];

// ================================================================
//  Ishihara Test Module
// ================================================================

const ishiharaTest = {
  id: 'retina-ishihara',
  label: 'Ishihara Test',
  steps: ISHIHARA_FILES,

  /** Which view mode: 'grid' or 'slider'. */
  _viewMode: 'grid',

  render(index) {
    const board = document.getElementById('display-board');
    if (!board) return;

    if (this._viewMode === 'slider') {
      board.innerHTML = this._buildSlider(index);
      this._wireSlider(index);
    } else {
      board.innerHTML = this._buildGrid();
      this._wireGrid();
    }

    // Nối luồng lâm sàng sang D-15 (v2.2 chỉ thêm nút gợi ý, không xây
    // module sàng lọc mới). Dùng chính menu item để main.js xử lý routing.
    document.getElementById('ishiharaD15Link')?.addEventListener('click', (e) => {
      e.preventDefault();
      const item = document.querySelector('[data-test="color-vision-d15"]');
      if (item) item.click();
    });

    // Also wire the toggle button after building DOM
    document.getElementById('ishiharaViewToggle')?.addEventListener('click', () => {
      const st = window.__state;
      const currentIdx = st && typeof st.stepIndex === 'number' ? st.stepIndex : index;
      this._viewMode = this._viewMode === 'grid' ? 'slider' : 'grid';
      // Giữ đúng vị trí đang xem khi chuyển Grid ↔ Slider (trước đây luôn về 0).
      this.render(this._viewMode === 'slider'
        ? Math.max(0, Math.min(this.steps.length - 1, currentIdx))
        : currentIdx);
    });
  },

  /** Build the 8‑image grid. */
  _buildGrid() {
    const parts = [];
    parts.push('<div class="ishihara-toolbar">');
    parts.push('  <span class="ishihara-mode-label">Chế độ lưới</span>');
    parts.push('  <button class="ishihara-view-toggle" id="ishiharaViewToggle">Chuyển sang Slider</button>');
    parts.push('  <button class="ishihara-view-toggle" id="ishiharaD15Link" data-test="ishihara-d15-link" title="Chuyển sang Farnsworth–Munsell D-15">Mở D-15 đánh giá trục sắc giác →</button>');
    parts.push('</div>');
    parts.push('<div class="ishihara-grid">');
    this.steps.forEach((file, i) => {
      const imgPath = `generated/ishihara_color_test/${file}`;
      parts.push('  <figure class="ishihara-figure">');
      // eager + async: chỉ 8 ảnh, cần hiện đủ ngay khi mở Grid. Trước đây
      // loading="lazy" trong vùng cuộn khiến các đĩa hàng dưới (Hình 6–8)
      // chưa tải kịp → ô trắng trên Kiosk/Android Box.
      parts.push(`    <img src="${imgPath}" alt="Ishihara hình ${i + 1}" class="ishihara-img" loading="eager" decoding="async" crossorigin="anonymous">`);
      parts.push(`    <figcaption class="ishihara-caption">Hình ${i + 1}</figcaption>`);
      parts.push('  </figure>');
    });
    parts.push('</div>');
    return parts.join('');
  },

  /** Build the single‑image slider view. */
  _buildSlider(index) {
    const file = this.steps[index];
    const imgPath = `generated/ishihara_color_test/${file}`;
    const parts = [];
    parts.push('<div class="ishihara-toolbar">');
    parts.push('  <span class="ishihara-mode-label">Chế độ Slider</span>');
    parts.push('  <button class="ishihara-view-toggle" id="ishiharaViewToggle">Chuyển sang Grid</button>');
    parts.push('  <button class="ishihara-view-toggle" id="ishiharaD15Link" data-test="ishihara-d15-link" title="Chuyển sang Farnsworth–Munsell D-15">Mở D-15 đánh giá trục sắc giác →</button>');
    parts.push('</div>');
    parts.push('<div class="ishihara-slider">');
    parts.push('  <figure class="ishihara-figure ishihara-slider-figure">');
    parts.push(`    <img src="${imgPath}" alt="Ishihara hình ${index + 1}" class="ishihara-img ishihara-slider-img" crossorigin="anonymous">`);
    parts.push(`    <figcaption class="ishihara-caption">Hình ${index + 1} / ${this.steps.length}</figcaption>`);
    parts.push('  </figure>');
    parts.push('</div>');
    // Navigation arrows
    parts.push('<div class="ishihara-slider-nav">');
    parts.push(`  <button class="ishihara-nav-btn" id="ishiharaPrevBtn" ${index === 0 ? 'disabled' : ''}>← Trước</button>`);
    parts.push(`  <button class="ishihara-nav-btn" id="ishiharaNextBtn" ${index === this.steps.length - 1 ? 'disabled' : ''}>Sau →</button>`);
    parts.push('</div>');
    return parts.join('');
  },

  _wireGrid() {
    // Ảnh lỗi/mất file: hiện thông báo rõ thay vì ô trắng im lặng.
    document.querySelectorAll('.ishihara-grid .ishihara-img').forEach((img) => {
      const showError = () => {
        const fig = img.closest('.ishihara-figure');
        if (!fig || fig.querySelector('.ishihara-img-error-note')) return;
        img.setAttribute('aria-hidden', 'true');
        img.style.display = 'none';
        const note = document.createElement('div');
        note.className = 'ishihara-img-error-note';
        note.textContent = '⚠️ Không tải được hình';
        note.title = img.getAttribute('src') || '';
        fig.insertBefore(note, fig.firstChild);
      };
      img.addEventListener('error', showError, { once: true });
      if (img.complete && img.naturalWidth === 0) showError();
    });
  },

  _wireSlider(index) {
    document.getElementById('ishiharaPrevBtn')?.addEventListener('click', () => {
      if (index > 0) {
        const newIdx = index - 1;
        const state = window.__state;
        if (state) state.stepIndex = newIdx;
        this.render(newIdx);
      }
    });
    document.getElementById('ishiharaNextBtn')?.addEventListener('click', () => {
      if (index < this.steps.length - 1) {
        const newIdx = index + 1;
        const state = window.__state;
        if (state) state.stepIndex = newIdx;
        this.render(newIdx);
      }
    });
  },

  randomize() {
    const idx = window.__state ? window.__state.stepIndex : 0;
    this.render(idx);
  },
};

export default ishiharaTest;
export { ishiharaTest };
