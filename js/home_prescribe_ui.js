/**
 * home_prescribe_ui.js — Modal kê/sửa protocol Tập tại nhà (G3 Đợt 1).
 *
 * Mở từ nút #home-therapy-btn trên header phòng khám (exam_session_manager).
 * - Chỉ ghi HomePlans qua home_firestore_client (không chứa PHI).
 * - Danh mục đơn lưu cục bộ máy phòng khám qua home_plan_store.
 * - Hard gate: bài nhạy sáng phải tick sàng lọc động kinh; phác đồ Hậu phẫu
 *   Lác khóa nhóm đơn thị M7–M11 trừ khi bật ghi đè có xác nhận.
 * - Sinh link /home.html#p=...&k=... (secret chỉ trong fragment) + QR.
 */

import {
  buildHomeUrl,
  validateAccessDoc,
  validatePlanDoc,
  toMillis,
  DEFAULT_PLAN_TTL_DAYS,
  DEFAULT_MAX_DAILY_MINUTES,
  DEFAULT_WARN_GAP_DAYS,
  DEFAULT_ALERT_GAP_DAYS,
} from './home_therapy_protocol.js';
import { getHomePlanStore } from './home_plan_store.js';
import { getHomeFirestoreClient } from './home_firestore_client.js';
import { renderHomeClinicMonitor, refreshHomeTherapyBadge } from './home_clinic_dashboard.js';
import {
  HOME_MODULE_CATALOG,
  HOME_PROTOCOL_TEMPLATES,
  getModuleMeta,
  buildTemplateItems,
  buildEyeModeInstruction,
  validateSafetyGate,
  getProtocolTemplate,
  isMonocularModule,
} from './home_prescription_catalog.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;

let modalEl = null;
let state = null;

/** [MULTI-TENANT Đợt 3] Phạm vi phiên phòng khám / khách. */
function getTenantInfo() {
  try {
    const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
    const hasTenant = !!(ta && (
      typeof ta.getActiveClinicId === 'function' ||
      typeof ta.isClinicMode === 'function'
    ));
    if (!hasTenant) return { hasTenant: false, isClinic: true, clinicId: null };
    const isClinic = (typeof ta.isClinicMode === 'function')
      ? !!ta.isClinicMode()
      : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
    const cid = (typeof ta.getActiveClinicId === 'function') ? ta.getActiveClinicId() : null;
    const valid = isClinic && typeof cid === 'string' && CLINIC_ID_RE.test(cid);
    return { hasTenant: true, isClinic: valid, clinicId: valid ? cid : null };
  } catch (e) {
    return { hasTenant: true, isClinic: false, clinicId: null };
  }
}

function getActiveClinicId() {
  const info = getTenantInfo();
  return info.isClinic && CLINIC_ID_RE.test(info.clinicId || '') ? info.clinicId : null;
}

function isGuestBlocked() {
  const info = getTenantInfo();
  return info.hasTenant && !info.isClinic;
}

function readScopedItem(key) {
  try {
    const info = getTenantInfo();
    if (info.hasTenant) {
      const ts = window.TenantStorage;
      if (info.isClinic) return (ts && typeof ts.getItem === 'function') ? ts.getItem(key) : null;
      return (ts && typeof ts.getGuestTrial === 'function') ? ts.getGuestTrial(key) : null;
    }
    return localStorage.getItem(key);
  } catch (e) { return null; }
}

function writeScopedItem(key, value) {
  try {
    const info = getTenantInfo();
    if (info.hasTenant) {
      const ts = window.TenantStorage;
      if (info.isClinic && ts && typeof ts.setItem === 'function') return ts.setItem(key, value);
      if (!info.isClinic && ts && typeof ts.setGuestTrial === 'function') return ts.setGuestTrial(key, value);
      return false;
    }
    localStorage.setItem(key, value);
    return true;
  } catch (e) { return false; }
}

/** Tên phòng khám lấy từ vision_clinic_settings của máy (trống → để placeholder). */
function getConfiguredClinicName() {
  try {
    let raw = null;
    if (typeof window !== 'undefined' && window.SettingsStore &&
      typeof window.SettingsStore.get === 'function') {
      raw = window.SettingsStore.get('vision_clinic_settings');
    } else if (typeof localStorage !== 'undefined') {
      raw = localStorage.getItem('vision_clinic_settings');
    }
    if (!raw) return '';
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const name = parsed && (parsed.clinicName || parsed.name);
    return typeof name === 'string' ? name.trim().slice(0, 120) : '';
  } catch (e) { return ''; }
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayLocalDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dateInputValue(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function formatDate(ms) {
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function toast(message, type = 'info') {
  if (typeof window !== 'undefined' && typeof window.showGlobalToast === 'function') {
    try { window.showGlobalToast(message, type); return; } catch (e) { /* ignore */ }
  }
  // eslint-disable-next-line no-console
  console.info(`[Home] ${message}`);
}

function confirmDialog(message, opts = {}) {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.showGlobalConfirm === 'function') {
      try {
        window.showGlobalConfirm(message, {
          title: opts.title || 'Xác nhận',
          confirmText: opts.confirmText || 'Đồng ý',
          cancelText: opts.cancelText || 'Hủy',
          type: opts.type || 'warning',
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        });
        return;
      } catch (e) { /* fallback */ }
    }
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      resolve(window.confirm(message));
      return;
    }
    resolve(true);
  });
}

function paramFieldHtml(meta, p, value) {
  const id = `home-p-${meta.moduleId}-${p.key}`;
  const val = value !== undefined ? value : p.default;
  if (p.type === 'checkbox') {
    return `
      <label class="home-field home-field--checkbox" for="${id}">
        <input type="checkbox" id="${id}" data-module-param="${meta.moduleId}:${p.key}" ${val ? 'checked' : ''}>
        <span>${escapeHtml(p.label)}</span>
      </label>`;
  }
  if (p.type === 'select') {
    const options = (p.options || []).map((opt) => {
      const selected = String(opt.value) === String(val) ? 'selected' : '';
      return `<option value="${escapeHtml(opt.value)}" ${selected}>${escapeHtml(opt.label)}</option>`;
    }).join('');
    return `
      <label class="home-field" for="${id}">
        <span>${escapeHtml(p.label)}</span>
        <select id="${id}" data-module-param="${meta.moduleId}:${p.key}">${options}</select>
      </label>`;
  }
  return `
    <label class="home-field" for="${id}">
      <span>${escapeHtml(p.label)}</span>
      <input type="number" id="${id}" data-module-param="${meta.moduleId}:${p.key}"
        min="${p.min != null ? p.min : ''}" max="${p.max != null ? p.max : ''}"
        step="${p.step != null ? p.step : 1}" value="${escapeHtml(val)}"
        title="${escapeHtml(p.help || '')}">
    </label>`;
}

function renderModuleCards(items = []) {
  const byId = new Map((Array.isArray(items) ? items : []).map((it) => [it && it.moduleId, it]));
  return HOME_MODULE_CATALOG.map((meta) => {
    const item = byId.get(meta.moduleId);
    const checked = !!item;
    const params = item && item.params ? item.params : {};
    const chips = [
      meta.group === 'monocular'
        ? '<span class="home-chip">Đơn thị · bịt mắt lành</span>'
        : '<span class="home-chip">Phân thị · kính Đỏ–Xanh</span>',
      meta.photosensitive
        ? '<span class="home-chip home-chip--warning">Nhạy sáng</span>'
        : '',
    ].filter(Boolean).join('');
    const paramHtml = meta.params.map((p) => paramFieldHtml(meta, p, params[p.key])).join('');
    return `
      <div class="home-module-card ${checked ? 'is-selected' : ''}" data-home-module="${meta.moduleId}">
        <div class="home-module-card__head">
          <input type="checkbox" data-home-item="${meta.moduleId}" id="home-item-${meta.moduleId}"
            aria-label="${escapeHtml(meta.name)}" ${checked ? 'checked' : ''}>
          <div>
            <label class="home-module-card__name" for="home-item-${meta.moduleId}">${meta.icon} ${escapeHtml(meta.name)}</label>
            <div class="home-module-card__meta">${chips}</div>
          </div>
        </div>
        <div class="home-module-card__params">
          ${paramHtml}
          <label class="home-field" for="home-dur-${meta.moduleId}">
            <span>Thời lượng (phút)</span>
            <input type="number" id="home-dur-${meta.moduleId}" data-item-duration="${meta.moduleId}"
              min="1" max="45" step="1" value="${item && item.targetDurationMin ? escapeHtml(item.targetDurationMin) : meta.defaultDurationMin}">
          </label>
          <label class="home-field" for="home-spw-${meta.moduleId}">
            <span>Buổi/tuần</span>
            <input type="number" id="home-spw-${meta.moduleId}" data-item-spw="${meta.moduleId}"
              min="1" max="7" step="1" value="${item && item.sessionsPerWeek ? escapeHtml(item.sessionsPerWeek) : 5}">
          </label>
          <label class="home-field" for="home-note-${meta.moduleId}">
            <span>Ghi chú cho phụ huynh</span>
            <input type="text" id="home-note-${meta.moduleId}" data-item-note="${meta.moduleId}"
              maxlength="160" value="${escapeHtml(item && item.note ? item.note : '')}" placeholder="VD: Ngồi thẳng, giữ khoảng cách 40 cm">
          </label>
        </div>
        <p class="home-warning-text">${escapeHtml(meta.mandatoryWarning || '')}</p>
      </div>`;
  }).join('');
}

function buildDefaultAccessDraft(patientAlias = 'Bé (HS)', templateId = 'amblyopia') {
  const tpl = getProtocolTemplate(templateId);
  const items = buildTemplateItems(templateId, 'R');
  return {
    planId: '',
    keyVersion: 1,
    status: 'active',
    clinicUid: '',
    clinicName: getConfiguredClinicName(),
    doctorLabel: '',
    displayAlias: patientAlias,
    protocolType: tpl.protocolType,
    reviewDate: todayLocalDate(),
    schedule: {
      sessionsPerWeek: tpl.schedule.sessionsPerWeek,
      targetSessionMinutes: tpl.schedule.targetSessionMinutes,
      maxDailyMinutes: tpl.schedule.maxDailyMinutes,
      warnGapDays: DEFAULT_WARN_GAP_DAYS,
      alertGapDays: DEFAULT_ALERT_GAP_DAYS,
    },
    optical: {
      distanceNearCm: 40,
      weakEye: 'R',
      eyeModeInstruction: buildEyeModeInstruction(items, 'R'),
      anaglyphPreset: { red: '#FF4D4D', cyan: '#4DFFFF' },
    },
    safety: {
      photosensitiveCleared: false,
      requireParentConfirm: true,
      requireCalibration: true,
      postOpNoPatching: tpl.postOpNoPatching,
    },
    items,
  };
}

function createModal() {
  modalEl = document.createElement('div');
  modalEl.id = 'home-prescribe-modal';
  modalEl.className = 'home-modal';
  modalEl.setAttribute('data-test', 'home-prescribe-modal');
  modalEl.setAttribute('role', 'dialog');
  modalEl.setAttribute('aria-modal', 'true');
  modalEl.setAttribute('aria-labelledby', 'home-prescribe-title');
  modalEl.innerHTML = `
    <div class="home-modal__content">
      <div class="home-modal__header">
        <h3 id="home-prescribe-title">🏠 Tập tại nhà có giám sát</h3>
        <button type="button" class="home-modal__close" data-home-action="close" aria-label="Đóng">×</button>
      </div>
      <div class="home-modal__tabs" role="tablist">
        <button type="button" class="home-tab-btn" role="tab" id="home-tab-prescribe"
          aria-selected="true" aria-controls="home-panel-prescribe" data-home-tab="prescribe">Kê đơn / Sửa đơn</button>
        <button type="button" class="home-tab-btn" role="tab" id="home-tab-monitor"
          aria-selected="false" aria-controls="home-panel-monitor" data-home-tab="monitor">Theo dõi tất cả bệnh nhân</button>
      </div>
      <div class="home-modal__body">
        <div class="home-tab-panel is-active" id="home-panel-prescribe" role="tabpanel" aria-labelledby="home-tab-prescribe">
          <div id="home-patient-context"></div>
          <div id="home-prescribe-banner"></div>
          <form id="home-prescribe-form" novalidate>
            <div class="home-section">
              <h4 class="home-section__title">1. Thông tin đơn & phác đồ</h4>
              <div class="home-form-grid">
                <label class="home-field" for="home-protocol-template">
                  <span>Mẫu phác đồ</span>
                  <select id="home-protocol-template">
                    ${Object.values(HOME_PROTOCOL_TEMPLATES).map((t) => `<option value="${t.id}">${escapeHtml(t.label)}</option>`).join('')}
                  </select>
                </label>
                <label class="home-field" for="home-clinic-name">
                  <span>Tên phòng khám</span>
                  <input type="text" id="home-clinic-name" maxlength="120" value="" placeholder="Tên phòng khám (theo Cài đặt phòng khám)">
                </label>
                <label class="home-field" for="home-doctor-label">
                  <span>Bác sĩ phụ trách</span>
                  <input type="text" id="home-doctor-label" maxlength="120" placeholder="VD: BS. Nguyễn A">
                </label>
                <label class="home-field" for="home-display-alias">
                  <span>Mã hiển thị (không dùng họ tên đầy đủ)</span>
                  <input type="text" id="home-display-alias" maxlength="80" placeholder="VD: Bé A (HS-01)">
                </label>
                <label class="home-field" for="home-review-date">
                  <span>Ngày tái khám dự kiến</span>
                  <input type="date" id="home-review-date" value="${todayLocalDate()}">
                </label>
                <label class="home-field" for="home-expires-days">
                  <span>Hạn link (ngày, tối đa 180)</span>
                  <input type="number" id="home-expires-days" min="1" max="180" step="1" value="${DEFAULT_PLAN_TTL_DAYS}">
                </label>
              </div>
              <div class="home-form-grid">
                <label class="home-field" for="home-spw">
                  <span>Buổi/tuần</span>
                  <input type="number" id="home-spw" min="1" max="7" step="1" value="5">
                </label>
                <label class="home-field" for="home-target-min">
                  <span>Mục tiêu mỗi buổi (phút)</span>
                  <input type="number" id="home-target-min" min="5" max="45" step="1" value="15">
                </label>
                <label class="home-field" for="home-max-daily">
                  <span>Trần mỗi ngày (phút, 5–45)</span>
                  <input type="number" id="home-max-daily" min="5" max="45" step="1" value="${DEFAULT_MAX_DAILY_MINUTES}">
                </label>
                <label class="home-field" for="home-warn-gap">
                  <span>Cảnh báo vàng sau (ngày)</span>
                  <input type="number" id="home-warn-gap" min="1" max="30" step="1" value="${DEFAULT_WARN_GAP_DAYS}">
                </label>
                <label class="home-field" for="home-alert-gap">
                  <span>Cảnh báo đỏ sau (ngày)</span>
                  <input type="number" id="home-alert-gap" min="1" max="60" step="1" value="${DEFAULT_ALERT_GAP_DAYS}">
                </label>
              </div>
            </div>

            <div class="home-section">
              <h4 class="home-section__title">2. Quang học & an toàn lâm sàng</h4>
              <div class="home-form-grid">
                <label class="home-field" for="home-distance-cm">
                  <span>Khoảng cách tập gần (cm)</span>
                  <input type="number" id="home-distance-cm" min="20" max="120" step="1" value="40">
                </label>
                <label class="home-field" for="home-weak-eye">
                  <span>Mắt nhược thị</span>
                  <select id="home-weak-eye">
                    <option value="R">Mắt phải</option>
                    <option value="L">Mắt trái</option>
                  </select>
                </label>
                <label class="home-field" for="home-eye-mode-instruction">
                  <span>Hướng dẫn chế độ mắt</span>
                  <input type="text" id="home-eye-mode-instruction" maxlength="240">
                </label>
              </div>
              <div class="home-form-grid">
                <label class="home-field home-field--checkbox" for="home-safety-photo">
                  <input type="checkbox" id="home-safety-photo">
                  <span><strong>Đã sàng lọc không có tiền sử động kinh nhạy sáng</strong> (bắt buộc nếu chọn M7/M9/M10/M12)</span>
                </label>
                <label class="home-field home-field--checkbox" for="home-safety-parent">
                  <input type="checkbox" id="home-safety-parent" checked>
                  <span>Yêu cầu phụ huynh xác nhận an toàn trước bài nhạy sáng</span>
                </label>
                <label class="home-field home-field--checkbox" for="home-safety-calib">
                  <input type="checkbox" id="home-safety-calib" checked>
                  <span>Bắt buộc hiệu chuẩn thiết bị tại nhà</span>
                </label>
                <label class="home-field home-field--checkbox" for="home-safety-postop">
                  <input type="checkbox" id="home-safety-postop">
                  <span>Phác đồ Hậu phẫu Lác — KHÔNG bịt mắt (khóa nhóm đơn thị M7–M11)</span>
                </label>
                <label class="home-field home-field--checkbox" for="home-postop-override">
                  <input type="checkbox" id="home-postop-override">
                  <span><strong>Ghi đè cảnh báo:</strong> bác sĩ xác nhận cho phép bài đơn thị dù là phác đồ Hậu phẫu Lác</span>
                </label>
              </div>
            </div>

            <div class="home-section">
              <h4 class="home-section__title">3. Chọn bài tập theo đơn (chỉ hiện các bài được kê)</h4>
              <div class="home-module-list" id="home-module-list"></div>
            </div>

            <div class="home-actions">
              <button type="submit" class="vt-btn vt-btn--save" id="home-save-btn">Lưu đơn & tạo link</button>
              <span id="home-save-status" class="home-link-meta"></span>
            </div>
          </form>

          <div class="home-link-panel" id="home-link-panel" hidden>
            <div>
              <label class="home-field" for="home-link-input">
                <span>Link tập tại nhà (bí mật chỉ nằm sau dấu #)</span>
                <input type="text" id="home-link-input" class="home-link-box" readonly>
              </label>
              <p class="home-link-meta" id="home-link-meta"></p>
              <div class="home-actions">
                <button type="button" class="vt-btn vt-btn--primary" data-home-action="copy">Sao chép link</button>
                <button type="button" class="vt-btn vt-btn--secondary" data-home-action="print">In phiếu hướng dẫn</button>
                <button type="button" class="vt-btn vt-btn--secondary" data-home-action="rotate">Xoay link mới</button>
                <button type="button" class="vt-btn vt-btn--danger" data-home-action="revoke">Thu hồi link</button>
              </div>
            </div>
            <div class="home-link-panel__qr" id="home-link-qr">QR</div>
          </div>
        </div>

        <div class="home-tab-panel" id="home-panel-monitor" role="tabpanel" aria-labelledby="home-tab-monitor">
          <div id="home-monitor-content"></div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modalEl);

  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) { closeModal(); return; }
    const actionEl = e.target.closest('[data-home-action]');
    if (actionEl) {
      const action = actionEl.getAttribute('data-home-action');
      if (action === 'close') closeModal();
      else if (action === 'copy') copyLink();
      else if (action === 'print') printInstruction();
      else if (action === 'rotate') handleRotate();
      else if (action === 'revoke') handleRevoke();
      return;
    }
    const tabBtn = e.target.closest('[data-home-tab]');
    if (tabBtn) {
      setActiveTab(tabBtn.getAttribute('data-home-tab'));
      return;
    }
    const editBtn = e.target.closest('[data-home-edit-plan]');
    if (editBtn) {
      const planId = editBtn.getAttribute('data-home-edit-plan');
      const rec = getHomePlanStore().getPlan(planId);
      if (rec) {
        state.plan = rec;
        state.access = rec.accessDoc || null;
        state.activePlanId = planId;
        populateForm(rec, state.access);
        renderLinkPanel();
        setActiveTab('prescribe');
      }
    }
  });

  modalEl.addEventListener('change', (e) => {
    const target = e.target;
    if (target.id === 'home-protocol-template') {
      applyTemplate(target.value);
      return;
    }
    if (target.id === 'home-safety-postop') {
      if (target.checked) {
        modalEl.querySelectorAll('[data-home-item]').forEach((cb) => {
          if (isMonocularModule(cb.getAttribute('data-home-item'))) cb.checked = false;
        });
      }
      refreshLockState();
      refreshItemCards();
      updateSafetyState();
      return;
    }
    if (target.id === 'home-postop-override') {
      refreshLockState();
      updateSafetyState();
      return;
    }
    if (target.matches('[data-home-item]')) {
      refreshItemCards();
      updateSafetyState();
      updateEyeInstructionIfAuto();
      return;
    }
    if (target.id === 'home-weak-eye') {
      updateEyeInstructionIfAuto();
      return;
    }
    if (target.id === 'home-safety-photo') {
      updateSafetyState();
    }
  });

  modalEl.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'home-eye-mode-instruction') {
      e.target.dataset.userEdited = 'true';
      return;
    }
    if (e.target && (e.target.id === 'home-weak-eye' || e.target.matches('[data-home-item]'))) {
      updateEyeInstructionIfAuto();
    }
  });

  const form = modalEl.querySelector('#home-prescribe-form');
  form.addEventListener('submit', handleSave);
}

function getModal() {
  if (!modalEl || !document.getElementById('home-prescribe-modal')) createModal();
  return modalEl;
}

function closeModal() {
  if (!modalEl) return;
  modalEl.classList.remove('is-open');
}

function setActiveTab(tab) {
  if (!modalEl) return;
  const isMonitor = tab === 'monitor';
  modalEl.querySelectorAll('[data-home-tab]').forEach((btn) => {
    btn.setAttribute('aria-selected', btn.getAttribute('data-home-tab') === tab ? 'true' : 'false');
  });
  const prescribe = modalEl.querySelector('#home-panel-prescribe');
  const monitor = modalEl.querySelector('#home-panel-monitor');
  if (prescribe) prescribe.classList.toggle('is-active', !isMonitor);
  if (monitor) monitor.classList.toggle('is-active', isMonitor);
  if (isMonitor) renderMonitorTab();
}

function refreshItemCards() {
  refreshLockState();
}

function refreshLockState() {
  if (!modalEl) return;
  const postOp = !!modalEl.querySelector('#home-safety-postop')?.checked;
  const override = !!modalEl.querySelector('#home-postop-override')?.checked;
  const locked = postOp && !override;
  modalEl.querySelectorAll('[data-home-module]').forEach((card) => {
    const moduleId = card.getAttribute('data-home-module');
    const cb = card.querySelector('[data-home-item]');
    const isMono = isMonocularModule(moduleId);
    card.classList.toggle('is-locked', locked && isMono);
    if (cb) {
      if (locked && isMono) {
        cb.disabled = true;
        cb.checked = false;
      } else {
        cb.disabled = false;
      }
    }
  });
  refreshItemCardsOnly();
}

function refreshItemCardsOnly() {
  if (!modalEl) return;
  modalEl.querySelectorAll('[data-home-module]').forEach((card) => {
    const cb = card.querySelector('[data-home-item]');
    const checked = !!(cb && cb.checked);
    card.classList.toggle('is-selected', checked);
    card.querySelectorAll('input, select').forEach((input) => {
      if (input === cb) return;
      input.disabled = !checked;
    });
  });
}

function updateEyeInstructionIfAuto() {
  if (!modalEl) return;
  const input = modalEl.querySelector('#home-eye-mode-instruction');
  if (!input || input.dataset.userEdited === 'true') return;
  const items = collectSelectedModuleIds().map((m) => ({ moduleId: m }));
  const weakEye = modalEl.querySelector('#home-weak-eye')?.value || 'R';
  input.value = buildEyeModeInstruction(items, weakEye);
}

function collectSelectedModuleIds() {
  if (!modalEl) return [];
  return Array.from(modalEl.querySelectorAll('[data-home-item]:checked'))
    .map((cb) => cb.getAttribute('data-home-item'))
    .filter(Boolean);
}

function collectSchedule() {
  const num = (sel, fallback) => {
    const el = modalEl.querySelector(sel);
    const n = Number(el && el.value);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    sessionsPerWeek: Math.min(7, Math.max(1, Math.round(num('#home-spw', 5)))),
    targetSessionMinutes: Math.min(45, Math.max(1, num('#home-target-min', 15))),
    maxDailyMinutes: Math.min(45, Math.max(5, num('#home-max-daily', DEFAULT_MAX_DAILY_MINUTES))),
    warnGapDays: Math.min(30, Math.max(1, Math.round(num('#home-warn-gap', DEFAULT_WARN_GAP_DAYS)))),
    alertGapDays: Math.min(60, Math.max(1, Math.round(num('#home-alert-gap', DEFAULT_ALERT_GAP_DAYS)))),
  };
}

function collectItems(schedule) {
  if (!modalEl) return [];
  const items = [];
  HOME_MODULE_CATALOG.forEach((meta) => {
    const cb = modalEl.querySelector(`[data-home-item="${meta.moduleId}"]`);
    if (!cb || !cb.checked) return;
    const params = {};
    meta.params.forEach((p) => {
      const el = modalEl.querySelector(`[data-module-param="${meta.moduleId}:${p.key}"]`);
      if (!el) return;
      if (p.type === 'checkbox') params[p.key] = !!el.checked;
      else if (p.type === 'number') params[p.key] = Number(el.value);
      else params[p.key] = el.value;
    });
    const durEl = modalEl.querySelector(`[data-item-duration="${meta.moduleId}"]`);
    const spwEl = modalEl.querySelector(`[data-item-spw="${meta.moduleId}"]`);
    const noteEl = modalEl.querySelector(`[data-item-note="${meta.moduleId}"]`);
    items.push({
      itemId: `item-${items.length + 1}`,
      moduleId: meta.moduleId,
      order: items.length + 1,
      targetDurationMin: Math.min(45, Math.max(1, Number(durEl && durEl.value) || meta.defaultDurationMin)),
      sessionsPerWeek: Math.min(7, Math.max(1, Math.round(Number(spwEl && spwEl.value) || schedule.sessionsPerWeek))),
      params,
      note: (noteEl && noteEl.value ? noteEl.value.trim() : '').slice(0, 160),
    });
  });
  return items;
}

function collectSafety() {
  return {
    photosensitiveCleared: !!modalEl.querySelector('#home-safety-photo')?.checked,
    requireParentConfirm: !!modalEl.querySelector('#home-safety-parent')?.checked,
    requireCalibration: !!modalEl.querySelector('#home-safety-calib')?.checked,
    postOpNoPatching: !!modalEl.querySelector('#home-safety-postop')?.checked,
  };
}

function collectFormData() {
  const schedule = collectSchedule();
  const items = collectItems(schedule);
  const safety = collectSafety();
  const weakEye = modalEl.querySelector('#home-weak-eye')?.value === 'L' ? 'L' : 'R';
  const distanceNearCm = Math.min(120, Math.max(20, Number(modalEl.querySelector('#home-distance-cm')?.value) || 40));
  const protocolType = modalEl.querySelector('#home-protocol-template')?.value === 'strabismus_postop'
    ? 'strabismus_postop' : 'amblyopia';
  const eyeInstruction = modalEl.querySelector('#home-eye-mode-instruction')?.value?.trim()
    || buildEyeModeInstruction(items, weakEye);
  const expiresDaysRaw = Number(modalEl.querySelector('#home-expires-days')?.value);
  const expiresDays = Math.min(180, Math.max(1, Number.isFinite(expiresDaysRaw) ? expiresDaysRaw : DEFAULT_PLAN_TTL_DAYS));
  return {
    protocolType,
    postOpOverride: !!modalEl.querySelector('#home-postop-override')?.checked,
    clinicName: (modalEl.querySelector('#home-clinic-name')?.value || '').trim().slice(0, 120),
    doctorLabel: (modalEl.querySelector('#home-doctor-label')?.value || '').trim().slice(0, 120),
    displayAlias: (modalEl.querySelector('#home-display-alias')?.value || 'Bé (HS)').trim().slice(0, 80),
    reviewDate: modalEl.querySelector('#home-review-date')?.value || todayLocalDate(),
    expiresDays,
    schedule,
    items,
    safety,
    optical: {
      distanceNearCm,
      weakEye,
      eyeModeInstruction: eyeInstruction.slice(0, 240),
      anaglyphPreset: { red: '#FF4D4D', cyan: '#4DFFFF' },
    },
  };
}

function updateSafetyState() {
  if (!modalEl) return;
  const data = collectFormData();
  const gate = validateSafetyGate({
    protocolType: data.protocolType,
    items: data.items,
    safety: data.safety,
    postOpOverride: data.postOpOverride,
  });
  const banner = modalEl.querySelector('#home-prescribe-banner');
  const saveBtn = modalEl.querySelector('#home-save-btn');
  const hasPatient = !!state.patientId;
  const errors = [];
  if (!hasPatient) errors.push('Chưa có bệnh nhân đang khám — hãy bắt đầu phiên khám trước khi kê đơn.');
  if (isGuestBlocked()) errors.push('Chế độ Khách không thể kê đơn cloud. Đăng nhập phòng khám để lưu đơn Tập tại nhà.');
  if (!gate.ok) errors.push(...gate.errors);
  if (banner) {
    if (errors.length) {
      banner.innerHTML = `<div class="home-alert ${hasPatient ? 'home-alert--danger' : 'home-alert--warning'}">${errors.map(escapeHtml).join('<br>')}</div>`;
    } else if (gate.hasPhotosensitive) {
      banner.innerHTML = '<div class="home-alert home-alert--warning">Đơn có bài nhạy sáng (M7/M9/M10/M12): đã xác nhận sàng lọc động kinh nhạy sáng. Phụ huynh vẫn cần xác nhận an toàn trên cổng nhà trước bài đầu tiên trong ngày.</div>';
    } else {
      banner.innerHTML = '';
    }
  }
  if (saveBtn) saveBtn.disabled = errors.length > 0;
}

function populateForm(rec, access) {
  const modal = getModal();
  const draft = access && Array.isArray(access.items) && access.items.length
    ? access
    : buildDefaultAccessDraft(rec && rec.displayAlias ? rec.displayAlias : 'Bé (HS)',
      rec && rec.protocolType === 'strabismus_postop' ? 'strabismus_postop' : 'amblyopia');
  const protocolType = (rec && rec.protocolType) || draft.protocolType || 'amblyopia';
  const templateId = protocolType === 'strabismus_postop' ? 'strabismus_postop' : 'amblyopia';
  const templateSel = modal.querySelector('#home-protocol-template');
  if (templateSel) templateSel.value = templateId;

  const setVal = (sel, val) => {
    const el = modal.querySelector(sel);
    if (el) el.value = val == null ? '' : val;
  };
  const setCheck = (sel, val) => {
    const el = modal.querySelector(sel);
    if (el) el.checked = !!val;
  };

  setVal('#home-clinic-name', draft.clinicName || getConfiguredClinicName() || '');
  setVal('#home-doctor-label', draft.doctorLabel || '');
  setVal('#home-display-alias', (rec && rec.displayAlias) || draft.displayAlias || 'Bé (HS)');
  setVal('#home-review-date', draft.reviewDate || todayLocalDate());
  const now = Date.now();
  const expMs = rec && rec.expiresAt ? rec.expiresAt : (draft.expiresAt || now + DEFAULT_PLAN_TTL_DAYS * DAY_MS);
  const daysLeft = Math.ceil((toMillis(expMs) - now) / DAY_MS);
  setVal('#home-expires-days', Math.min(180, Math.max(1, Number.isFinite(daysLeft) ? daysLeft : DEFAULT_PLAN_TTL_DAYS)));

  const schedule = draft.schedule || {};
  setVal('#home-spw', schedule.sessionsPerWeek || 5);
  setVal('#home-target-min', schedule.targetSessionMinutes || 15);
  setVal('#home-max-daily', schedule.maxDailyMinutes || DEFAULT_MAX_DAILY_MINUTES);
  setVal('#home-warn-gap', schedule.warnGapDays || DEFAULT_WARN_GAP_DAYS);
  setVal('#home-alert-gap', schedule.alertGapDays || DEFAULT_ALERT_GAP_DAYS);

  const optical = draft.optical || {};
  setVal('#home-distance-cm', optical.distanceNearCm || 40);
  setVal('#home-weak-eye', optical.weakEye === 'L' ? 'L' : 'R');
  const eyeInput = modal.querySelector('#home-eye-mode-instruction');
  if (eyeInput) {
    eyeInput.value = optical.eyeModeInstruction || buildEyeModeInstruction(draft.items || [], optical.weakEye || 'R');
    eyeInput.dataset.userEdited = 'false';
  }

  const safety = draft.safety || {};
  setCheck('#home-safety-photo', safety.photosensitiveCleared);
  setCheck('#home-safety-parent', safety.requireParentConfirm !== false);
  setCheck('#home-safety-calib', safety.requireCalibration !== false);
  setCheck('#home-safety-postop', protocolType === 'strabismus_postop' || safety.postOpNoPatching === true);

  const hasMono = (draft.items || []).some((it) => isMonocularModule(it && it.moduleId));
  setCheck('#home-postop-override', protocolType === 'strabismus_postop' && hasMono);

  const list = modal.querySelector('#home-module-list');
  if (list) list.innerHTML = renderModuleCards(draft.items || []);
  refreshItemCards();
  refreshLockState();
  updateSafetyState();
}

function applyTemplate(templateId) {
  if (!modalEl) return;
  const tpl = getProtocolTemplate(templateId);
  const items = buildTemplateItems(tpl.id, modalEl.querySelector('#home-weak-eye')?.value || 'R');
  const list = modalEl.querySelector('#home-module-list');
  if (list) list.innerHTML = renderModuleCards(items);
  const setVal = (sel, val) => { const el = modalEl.querySelector(sel); if (el) el.value = val; };
  setVal('#home-spw', tpl.schedule.sessionsPerWeek);
  setVal('#home-target-min', tpl.schedule.targetSessionMinutes);
  setVal('#home-max-daily', tpl.schedule.maxDailyMinutes);
  const postOp = modalEl.querySelector('#home-safety-postop');
  if (postOp) postOp.checked = tpl.postOpNoPatching;
  const override = modalEl.querySelector('#home-postop-override');
  if (override) override.checked = false;
  const eyeInput = modalEl.querySelector('#home-eye-mode-instruction');
  if (eyeInput) eyeInput.dataset.userEdited = 'false';
  refreshItemCards();
  refreshLockState();
  updateEyeInstructionIfAuto();
  updateSafetyState();
}

function buildAccessDocForSave(rec, data, uid, now, expiresMs, status, keyVersion) {
  return {
    planId: rec.planId,
    keyVersion,
    status,
    clinicUid: uid,
    clinicName: data.clinicName,
    doctorLabel: data.doctorLabel,
    displayAlias: data.displayAlias,
    protocolType: data.protocolType,
    createdAt: rec.createdAt || now,
    updatedAt: now,
    expiresAt: expiresMs,
    reviewDate: data.reviewDate,
    schedule: data.schedule,
    optical: data.optical,
    safety: data.safety,
    items: data.items,
  };
}

async function handleSave(e) {
  if (e && typeof e.preventDefault === 'function') e.preventDefault();
  if (!state || !state.patientId) {
    updateSafetyState();
    return;
  }
  if (isGuestBlocked()) {
    updateSafetyState();
    toast('Chế độ Khách không thể kê đơn cloud. Đăng nhập phòng khám để lưu đơn.', 'error');
    return;
  }
  const data = collectFormData();
  const gate = validateSafetyGate({
    protocolType: data.protocolType,
    items: data.items,
    safety: data.safety,
    postOpOverride: data.postOpOverride,
  });
  if (!gate.ok) {
    updateSafetyState();
    toast(gate.errors[0] || 'Đơn chưa hợp lệ', 'error');
    return;
  }

  const store = getHomePlanStore();
  const now = Date.now();
  const expiresMs = now + data.expiresDays * DAY_MS;
  let rec = state.plan || store.getPlanByPatientId(state.patientId);
  if (!rec) {
    rec = store.createForPatient({
      patientId: state.patientId,
      displayAlias: data.displayAlias,
      expiresAt: expiresMs,
      now,
    });
  }

  const client = getHomeFirestoreClient();
  const activeClinicId = getActiveClinicId();
  let uid = rec.clinicUid || '';
  let authOk = true;
  try {
    const authInfo = await client.ensureClinicAuth();
    uid = authInfo.uid;
  } catch (err) {
    authOk = false;
    uid = rec.clinicUid || 'offline-pending';
  }

  const accessDoc = buildAccessDocForSave(
    rec, data, uid, now, expiresMs,
    rec.revoked ? 'revoked' : 'active', rec.keyVersion || 1
  );
  if (activeClinicId) accessDoc.clinicId = activeClinicId;
  const accessCheck = validateAccessDoc(accessDoc, now);
  if (!accessCheck.ok) {
    const banner = modalEl.querySelector('#home-prescribe-banner');
    if (banner) {
      banner.innerHTML = `<div class="home-alert home-alert--danger">${accessCheck.errors.map(escapeHtml).join('<br>')}</div>`;
    }
    toast(`Đơn chưa hợp lệ: ${accessCheck.errors[0]}`, 'error');
    return;
  }

  const rootDraft = {
    clinicUid: uid,
    clinicProof: store.deriveProof(rec.planId),
    activeAccessId: rec.activeAccessId,
    keyVersion: rec.keyVersion || 1,
    revoked: !!rec.revoked,
    expiresAt: expiresMs,
    createdAt: rec.createdAt || now,
    updatedAt: now,
  };
  if (activeClinicId) rootDraft.clinicId = activeClinicId;
  const rootCheck = validatePlanDoc(rootDraft, now);
  if (!rootCheck.ok) {
    toast(`Metadata đơn chưa hợp lệ: ${rootCheck.errors[0]}`, 'error');
    return;
  }

  let syncOk = true;
  let syncError = '';
  let createdRoot = false;
  try {
    if (!authOk) throw new Error('Chưa xác thực được Firebase (đang offline?)');
    if (!rec.clinicUid) {
      await client.createPlan({
        planId: rec.planId,
        accessId: rec.activeAccessId,
        clinicId: activeClinicId,
        clinicProof: rootDraft.clinicProof,
        access: accessDoc,
        keyVersion: rec.keyVersion || 1,
        expiresAtMs: expiresMs,
      });
      createdRoot = true;
    } else {
      await client.updatePlanAccess({
        planId: rec.planId,
        accessId: rec.activeAccessId,
        clinicId: activeClinicId,
        access: accessDoc,
        expiresAtMs: expiresMs,
      });
    }
  } catch (err) {
    syncOk = false;
    syncError = err && err.message ? err.message : String(err);
  }

  const updatedRec = {
    ...rec,
    displayAlias: data.displayAlias,
    clinicUid: createdRoot || rec.clinicUid ? uid : rec.clinicUid,
    protocolType: data.protocolType,
    expiresAt: expiresMs,
    updatedAt: now,
    accessDoc: { ...accessDoc, clinicUid: uid },
  };
  // Nếu tạo root thất bại, giữ clinicUid trống để lần lưu sau thử createPlan lại.
  if (!rec.clinicUid && !createdRoot) delete updatedRec.clinicUid;
  const saved = store.upsertPlan(updatedRec);
  state.plan = saved;
  state.access = updatedRec.accessDoc;
  state.activePlanId = saved.planId;
  populateForm(saved, state.access);
  renderLinkPanel();
  renderMonitorTab({ force: true });

  const statusEl = modalEl.querySelector('#home-save-status');
  if (statusEl) {
    statusEl.textContent = syncOk
      ? `Đã lưu & đồng bộ Firestore lúc ${new Date(now).toLocaleTimeString('vi-VN')}.`
      : `Đã lưu cục bộ; CHƯA đồng bộ Firestore (${syncError}). Link chỉ hoạt động sau khi đồng bộ thành công.`;
  }
  toast(syncOk ? 'Đã lưu đơn tập tại nhà' : 'Đã lưu cục bộ — chưa đồng bộ Firestore', syncOk ? 'success' : 'warning');
}

function currentLink() {
  if (!state || !state.plan) return '';
  const origin = (typeof window !== 'undefined' && window.location && window.location.origin)
    ? window.location.origin : 'https://app.matcauvong.com';
  return buildHomeUrl(origin, state.plan.planId, state.plan.patientSecret);
}

function renderQr(container, url) {
  if (!container) return;
  if (!url) { container.textContent = 'Chưa có link'; return; }
  try {
    const factory = (typeof window !== 'undefined') ? window.qrcode : null;
    if (typeof factory === 'function') {
      const qr = factory(0, 'M');
      qr.addData(url);
      qr.make();
      container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      return;
    }
  } catch (e) { /* fallback text */ }
  container.textContent = url;
}

function renderLinkPanel() {
  if (!modalEl) return;
  const panel = modalEl.querySelector('#home-link-panel');
  if (!panel) return;
  if (!state || !state.plan) {
    panel.hidden = true;
    return;
  }
  const plan = state.plan;
  const url = currentLink();
  panel.hidden = false;
  const linkInput = modalEl.querySelector('#home-link-input');
  if (linkInput) linkInput.value = url;
  renderQr(modalEl.querySelector('#home-link-qr'), url);

  const meta = modalEl.querySelector('#home-link-meta');
  if (meta) {
    const revoked = !!plan.revoked;
    const exp = toMillis(plan.expiresAt);
    meta.innerHTML = `
      <span class="home-chip ${revoked ? 'home-chip--danger' : 'home-chip--success'}">${revoked ? 'Đã thu hồi — link bị khóa' : 'Đang hoạt động'}</span>
      <span class="home-chip">Plan ${escapeHtml(plan.planId)}</span>
      <span class="home-chip">Khóa v${escapeHtml(plan.keyVersion || 1)}</span>
      <span class="home-chip">Hạn ${escapeHtml(formatDate(exp))}</span>
      <br>Access ID: ${escapeHtml(plan.activeAccessId)}
      ${revoked ? '<br>Liên kết tập tại nhà đã hết hiệu lực — vui lòng liên hệ phòng khám. Bấm “Xoay link mới” để cấp lại liên kết.' : ''}`;
  }
  const revokeBtn = modalEl.querySelector('[data-home-action="revoke"]');
  if (revokeBtn) revokeBtn.disabled = !!plan.revoked;
  const rotateBtn = modalEl.querySelector('[data-home-action="rotate"]');
  if (rotateBtn) rotateBtn.textContent = plan.revoked ? 'Cấp link mới' : 'Xoay link mới';
}

function copyLink() {
  const url = currentLink();
  if (!url) return;
  const done = () => toast('Đã sao chép link tập tại nhà', 'success');
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
      return;
    }
  } catch (e) { /* fallback */ }
  fallbackCopy(url, done);
}

function fallbackCopy(text, done) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    if (typeof done === 'function') done();
  } catch (e) {
    toast('Không thể sao chép tự động — hãy chọn và sao chép thủ công.', 'warning');
  }
}

function printInstruction() {
  if (!state || !state.plan) return;
  const plan = state.plan;
  const access = state.access || plan.accessDoc || {};
  const url = currentLink();
  const items = Array.isArray(access.items) ? access.items : [];
  const schedule = access.schedule || {};
  const itemRows = items.map((it) => {
    const meta = getModuleMeta(it.moduleId);
    const params = it.params && typeof it.params === 'object' ? it.params : {};
    const paramText = Object.entries(params)
      .map(([k, v]) => `${escapeHtml(k)}=${escapeHtml(v)}`).join(', ');
    return `<tr>
      <td>${escapeHtml(it.order)}</td>
      <td>${escapeHtml(meta ? meta.name : it.moduleId)}</td>
      <td>${escapeHtml(it.targetDurationMin)} phút</td>
      <td>${escapeHtml(paramText)}${it.note ? `<br><em>${escapeHtml(it.note)}</em>` : ''}</td>
    </tr>`;
  }).join('');
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8">
    <title>Phiếu hướng dẫn tập tại nhà — ${escapeHtml(access.displayAlias || '')}</title>
    <style>body{font-family:Arial,sans-serif;padding:24px;color:#0f172a}h1{font-size:20px}
    table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;font-size:13px}
    th{background:#f1f5f9}.warn{color:#92400e;font-weight:700;margin-top:12px}.link{word-break:break-all;font-size:12px;background:#f8fafc;padding:8px;border:1px solid #e2e8f0}</style>
    </head><body>
    <h1>${escapeHtml(access.clinicName || getConfiguredClinicName() || 'Phòng khám')} — Phiếu hướng dẫn tập tại nhà</h1>
    <p><strong>Bệnh nhi:</strong> ${escapeHtml(access.displayAlias || '')} · <strong>Bác sĩ:</strong> ${escapeHtml(access.doctorLabel || '')}</p>
    <p><strong>Lịch tập:</strong> ${escapeHtml(schedule.sessionsPerWeek || 5)} buổi/tuần · mục tiêu ${escapeHtml(schedule.targetSessionMinutes || 15)} phút/buổi · tối đa ${escapeHtml(schedule.maxDailyMinutes || 30)} phút/ngày.</p>
    <p><strong>Hướng dẫn mắt:</strong> ${escapeHtml((access.optical && access.optical.eyeModeInstruction) || '')}</p>
    <table><thead><tr><th>#</th><th>Bài tập</th><th>Thời lượng</th><th>Thông số / ghi chú</th></tr></thead><tbody>${itemRows}</tbody></table>
    <p class="warn">⚠️ Dừng tập ngay và báo phòng khám nếu trẻ nhìn đôi, đau đầu hoặc chóng mặt. Không tự ý tăng thời lượng quá trần mỗi ngày.</p>
    <p><strong>Link tập tại nhà (chỉ mở trên máy đã hiệu chuẩn):</strong></p>
    <p class="link">${escapeHtml(url)}</p>
    </body></html>`;
  try {
    const w = window.open('', '_blank');
    if (w) {
      try { w.opener = null; } catch (e) { /* ignore */ }
      w.document.open();
      w.document.write(html);
      w.document.close();
      w.focus();
      setTimeout(() => { try { w.print(); } catch (e) { /* ignore */ } }, 200);
      return;
    }
  } catch (e) { /* fallback */ }
  toast('Trình duyệt chặn cửa sổ in — hãy dùng Sao chép link để gửi phụ huynh.', 'warning');
}

function buildAccessFromCurrentForm(rec, status, keyVersion, expiresMs, now, uid) {
  const data = collectFormData();
  return buildAccessDocForSave(rec, data, uid, now, expiresMs, status, keyVersion);
}

async function handleRotate() {
  if (!state || !state.plan) return;
  const ok = await confirmDialog(
    'Xoay link mới sẽ cấp bí mật mới và vô hiệu hóa link cũ ngay lập tức. Dữ liệu log cũ vẫn giữ nguyên. Tiếp tục?',
    { title: 'Xoay link tập tại nhà', confirmText: 'Xoay link mới' }
  );
  if (!ok) return;
  const store = getHomePlanStore();
  const now = Date.now();
  const oldRec = store.getPlan(state.plan.planId) || state.plan;
  const oldAccessId = oldRec.activeAccessId;
  const oldAccess = state.access || oldRec.accessDoc || null;
  const rotated = store.rotateSecret(oldRec.planId, now);
  const expiresMs = rotated.expiresAt && rotated.expiresAt > now
    ? rotated.expiresAt : now + DEFAULT_PLAN_TTL_DAYS * DAY_MS;
  const client = getHomeFirestoreClient();
  const activeClinicId = getActiveClinicId();
  let uid = rotated.clinicUid || (oldAccess && oldAccess.clinicUid) || '';
  let authOk = true;
  try { const authInfo = await client.ensureClinicAuth(); uid = authInfo.uid; }
  catch (e) { authOk = false; uid = uid || 'offline-pending'; }

  let accessDoc;
  if (oldAccess && Array.isArray(oldAccess.items) && oldAccess.items.length) {
    accessDoc = {
      ...oldAccess,
      planId: rotated.planId,
      clinicUid: uid,
      keyVersion: rotated.keyVersion,
      status: 'active',
      updatedAt: now,
      expiresAt: expiresMs,
    };
  } else {
    accessDoc = buildAccessFromCurrentForm(rotated, 'active', rotated.keyVersion, expiresMs, now, uid);
  }
  if (activeClinicId) accessDoc.clinicId = activeClinicId;
  const check = validateAccessDoc(accessDoc, now);
  if (!check.ok) {
    toast(`Không thể xoay link: ${check.errors[0]}`, 'error');
    return;
  }

  let syncOk = true;
  let syncError = '';
  try {
    if (!authOk) throw new Error('Chưa xác thực được Firebase (đang offline?)');
    await client.rotateKey({
      planId: rotated.planId,
      oldAccessId,
      newAccessId: rotated.activeAccessId,
      clinicId: activeClinicId,
      keyVersion: rotated.keyVersion,
      access: accessDoc,
      expiresAtMs: expiresMs,
    });
  } catch (err) {
    syncOk = false;
    syncError = err && err.message ? err.message : String(err);
  }
  const saved = store.upsertPlan({
    ...rotated,
    clinicUid: syncOk ? uid : rotated.clinicUid,
    expiresAt: expiresMs,
    accessDoc,
  });
  state.plan = saved;
  state.access = accessDoc;
  state.activePlanId = saved.planId;
  renderLinkPanel();
  renderMonitorTab({ force: true });
  refreshHomeTherapyBadge({ force: true }).catch(() => {});
  toast(syncOk
    ? `Đã xoay link mới (khóa v${saved.keyVersion})`
    : `Đã xoay cục bộ nhưng chưa đồng bộ Firestore (${syncError})`,
  syncOk ? 'success' : 'warning');
}

async function handleRevoke() {
  if (!state || !state.plan) return;
  const ok = await confirmDialog(
    'Thu hồi link sẽ khóa ngay quyền đọc/ghi của thiết bị đang dùng link này. Tiếp tục?',
    { title: 'Thu hồi link tập tại nhà', confirmText: 'Thu hồi', type: 'danger' }
  );
  if (!ok) return;
  const store = getHomePlanStore();
  const now = Date.now();
  const rec = store.getPlan(state.plan.planId) || state.plan;
  const revokedRec = store.setRevoked(rec.planId, true, now);
  const accessDoc = state.access || rec.accessDoc || null;
  const activeClinicId = getActiveClinicId();
  const nextAccess = accessDoc ? {
    ...accessDoc,
    ...(activeClinicId ? { clinicId: activeClinicId } : {}),
    status: 'revoked',
    updatedAt: now,
  } : null;
  const client = getHomeFirestoreClient();
  let syncOk = true;
  let syncError = '';
  try {
    await client.revokePlan({
      planId: revokedRec.planId,
      accessId: revokedRec.activeAccessId,
      clinicId: activeClinicId,
    });
  } catch (err) {
    syncOk = false;
    syncError = err && err.message ? err.message : String(err);
  }
  const saved = store.upsertPlan({ ...revokedRec, accessDoc: nextAccess || revokedRec.accessDoc });
  state.plan = saved;
  state.access = nextAccess || state.access;
  state.activePlanId = saved.planId;
  renderLinkPanel();
  renderMonitorTab({ force: true });
  refreshHomeTherapyBadge({ force: true }).catch(() => {});
  toast(syncOk
    ? 'Đã thu hồi link tập tại nhà'
    : `Đã thu hồi cục bộ nhưng chưa đồng bộ Firestore (${syncError})`,
  syncOk ? 'success' : 'warning');
}

function renderMonitorTab(opts = {}) {
  if (!modalEl) return;
  const host = modalEl.querySelector('#home-monitor-content');
  if (!host) return;
  renderHomeClinicMonitor(host, {
    store: getHomePlanStore(),
    force: opts.force === true,
    onOpenChart: (rec) => {
      if (!rec || !rec.patientId) return;
      writeScopedItem('currentPatientId', rec.patientId);
      closeModal();
      if (typeof window !== 'undefined' && typeof window.openDashboard === 'function') {
        window.openDashboard();
      }
    },
  });
}

function renderPatientContext() {
  if (!modalEl) return;
  const host = modalEl.querySelector('#home-patient-context');
  if (!host) return;
  const pName = state.patientId
    ? (readScopedItem('currentPatientName') || 'Bệnh nhân đang khám')
    : '';
  if (state.patientId) {
    host.innerHTML = `<div class="home-alert home-alert--success">Đang kê đơn cho: <strong>${escapeHtml(pName)}</strong>
      <span class="home-link-meta">Mã hồ sơ nội bộ chỉ lưu cục bộ phòng khám, KHÔNG gửi lên HomePlans.</span></div>`;
  } else {
    host.innerHTML = '<div class="home-alert home-alert--warning">Chưa có bệnh nhân đang khám. Hãy bấm “Bắt đầu khám” và nhập thông tin bệnh nhân trước khi kê đơn.</div>';
  }
}

/** Mở modal kê đơn / theo dõi. */
export function openHomePrescribeModal(opts = {}) {
  if (typeof document === 'undefined') return null;
  const modal = getModal();
  const store = getHomePlanStore();
  const patientId = opts.patientId !== undefined
    ? String(opts.patientId || '')
    : (readScopedItem('currentPatientId') || '');
  let plan = null;
  if (opts.planId) plan = store.getPlan(opts.planId);
  if (!plan && patientId) plan = store.getPlanByPatientId(patientId);
  if (!plan && opts.planId) plan = store.getPlan(opts.planId);

  state = {
    patientId,
    plan,
    access: plan ? (plan.accessDoc || null) : null,
    activePlanId: plan ? plan.planId : '',
  };

  renderPatientContext();
  populateForm(plan, state.access);
  renderLinkPanel();
  renderMonitorTab();
  setActiveTab('prescribe');
  modal.classList.add('is-open');
  if (typeof window !== 'undefined' && typeof window.enhanceModalUX === 'function') {
    try { window.enhanceModalUX(modal); } catch (e) { /* ignore */ }
  }
  const statusEl = modal.querySelector('#home-save-status');
  if (statusEl) statusEl.textContent = '';
  return modal;
}

export function closeHomePrescribeModal() {
  closeModal();
}

export const open = openHomePrescribeModal;

if (typeof window !== 'undefined') {
  window.HomePrescribeUI = {
    open: openHomePrescribeModal,
    openHomePrescribeModal,
    close: closeHomePrescribeModal,
  };
  window.openHomePrescribeModal = openHomePrescribeModal;
}

export default { open: openHomePrescribeModal, openHomePrescribeModal, close: closeHomePrescribeModal };
