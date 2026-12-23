/**
 * tenant_auth_ui.js — Nút trạng thái Phòng khám/Khách trên header + modal
 * đăng nhập beta kín (Email/Password) + chỉ báo AGPL-3.0 (§13).
 *
 * Chỉ dùng DOM/CSS module (không framework). Không gọi mạng khi chưa bấm.
 * Không tự tạo tài khoản (không có đăng ký công khai).
 */
(function initTenantAuthUi(root) {
    'use strict';

    const SOURCE_URL = 'https://github.com/drthe92/vneyechart';
    const MODAL_ID = 'tenant-auth-modal';
    let uiRefs = null;

    function getRoot() {
        if (typeof window !== 'undefined') return window;
        return root || {};
    }

    function getTenantAuth() {
        const r = getRoot();
        return r.TenantAuth || null;
    }

    function getState() {
        const ta = getTenantAuth();
        if (ta && typeof ta.getState === 'function') return ta.getState();
        return { mode: 'guest', clinicId: null, email: null, betaCohort: null };
    }

    function statusText(state) {
        const mode = state.mode || 'guest';
        if (mode === 'clinic') {
            return {
                badge: 'Phòng khám: ' + state.clinicId,
                short: state.clinicId || 'Phòng khám',
                title: 'Phòng khám: ' + state.clinicId + ' — bấm để quản lý tài khoản',
                note: 'Đang đăng nhập phòng khám. Hồ sơ EMR cloud (khi bật đồng ý lưu trực tuyến) gắn với mã phòng khám này.',
            };
        }
        if (mode === 'unclaimed') {
            return {
                badge: 'Tài khoản chưa được cấp quyền phòng khám',
                short: 'Chưa cấp quyền',
                title: 'Tài khoản chưa được cấp quyền phòng khám — liên hệ quản trị',
                note: 'Đã đăng nhập nhưng ID token thiếu claim clinicId hợp lệ. Hồ sơ EMR cloud bị khóa; vui lòng liên hệ quản trị để được cấp mã phòng khám (clinicId).',
            };
        }
        return {
            badge: 'Chế độ Khách (không lưu EMR)',
            short: 'Khách',
            title: 'Chế độ Khách (không lưu EMR) — bấm để đăng nhập phòng khám',
            note: 'Chế độ Khách: dùng đủ bài test và Remote, KHÔNG lưu hồ sơ bệnh nhân thật lên cloud hoặc vào Kho bệnh án lâu dài.',
        };
    }

    function mapErrorMessage(code) {
        switch (code) {
            case 'auth/invalid-credential':
            case 'auth/wrong-password':
            case 'auth/user-not-found':
                return 'Email hoặc mật khẩu không đúng.';
            case 'auth/invalid-email':
                return 'Email không hợp lệ.';
            case 'auth/too-many-requests':
                return 'Quá nhiều lần thử đăng nhập. Vui lòng thử lại sau.';
            case 'auth/network-request-failed':
                return 'Không kết nối được mạng để đăng nhập. Kiểm tra Wi-Fi rồi thử lại.';
            case 'auth/operation-not-allowed':
                return 'Phương thức Email/Mật khẩu chưa được bật cho dự án Firebase này.';
            case 'auth/user-disabled':
                return 'Tài khoản phòng khám đã bị khóa.';
            case 'MISSING_CLINIC_CLAIM':
            case 'missing_clinic_claim':
            case 'INVALID_CLINIC_ID':
                return 'Tài khoản đã đăng nhập nhưng chưa được cấp mã phòng khám (clinicId) hợp lệ. Vui lòng liên hệ quản trị.';
            case 'CLAIM_FETCH_FAILED':
                return 'Không lấy được thông tin quyền phòng khám từ máy chủ. Kiểm tra mạng và thử lại.';
            case 'ALREADY_SIGNED_IN':
                return 'Cần đăng xuất phòng khám hiện tại trước khi đổi tài khoản.';
            case 'INVALID_INPUT':
                return 'Vui lòng nhập đầy đủ email và mật khẩu.';
            default:
                return 'Không đăng nhập được. Vui lòng thử lại.';
        }
    }

    function toast(message, type) {
        const r = getRoot();
        if (typeof r.showGlobalToast === 'function') {
            try { r.showGlobalToast(message, type || 'info'); return; } catch (e) { /* ignore */ }
        }
    }

    function createButton(refs) {
        if (!root.document) return;
        const doc = root.document;
        if (doc.getElementById('tenant-status-btn')) {
            refs.button = doc.getElementById('tenant-status-btn');
            refs.buttonLabel = refs.button.querySelector('.tenant-status-btn__label');
            return;
        }
        const btn = doc.createElement('button');
        btn.id = 'tenant-status-btn';
        btn.type = 'button';
        btn.className = 'vt-btn tenant-status-btn';
        btn.dataset.test = 'tenant-status-btn';
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.setAttribute('aria-controls', MODAL_ID);
        btn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
            + '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z"></path>'
            + '<circle cx="12" cy="10.5" r="2.2"></circle>'
            + '<path d="M8.5 16c.8-1.5 2-2.2 3.5-2.2s2.7.7 3.5 2.2"></path>'
            + '</svg>'
            + '<span class="tenant-status-btn__label">Khách</span>';
        btn.addEventListener('click', openModal);
        const systemGroup = doc.querySelector('.sidebar-header__group--system, [data-test="header-group-system"]');
        if (systemGroup) {
            systemGroup.appendChild(btn);
        } else {
            const hdr = doc.getElementById('sidebar-header');
            if (hdr) hdr.insertBefore(btn, hdr.querySelector('#sidebar-title') || null);
            else return;
        }
        refs.button = btn;
        refs.buttonLabel = btn.querySelector('.tenant-status-btn__label');
    }

    function createModal(refs) {
        if (!root.document) return;
        const doc = root.document;
        if (doc.getElementById(MODAL_ID)) {
            refs.modal = doc.getElementById(MODAL_ID);
            return;
        }
        const overlay = doc.createElement('div');
        overlay.id = MODAL_ID;
        overlay.className = 'tenant-modal-overlay';
        overlay.dataset.test = 'tenant-auth-modal';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'tenant-modal-title');
        overlay.innerHTML = ''
            + '<div class="tenant-modal-panel" role="document">'
            + '  <div class="tenant-modal-header">'
            + '    <h2 id="tenant-modal-title">Tài khoản phòng khám</h2>'
            + '    <button type="button" class="vt-btn vt-btn--ghost tenant-modal-close" id="tenant-modal-close" data-test="tenant-modal-close" aria-label="Đóng" title="Đóng">×</button>'
            + '  </div>'
            + '  <div class="tenant-modal-body">'
            + '    <div class="tenant-status-badge" id="tenant-status-badge" data-test="tenant-status-badge" data-mode="guest" aria-live="polite">Chế độ Khách (không lưu EMR)</div>'
            + '    <p class="tenant-status-note" id="tenant-status-note" data-test="tenant-status-note"></p>'
            + '    <div class="tenant-notice tenant-notice--danger" id="tenant-unclaimed-notice" data-test="tenant-unclaimed-notice" hidden>'
            + '      Tài khoản đã đăng nhập nhưng chưa được cấp mã phòng khám hợp lệ. Vui lòng liên hệ quản trị để được cấp claim <strong>clinicId</strong> trước khi lưu EMR cloud.'
            + '    </div>'
            + '    <form id="tenant-login-form" class="tenant-form" data-test="tenant-login-form" novalidate>'
            + '      <div class="tenant-field">'
            + '        <label for="tenant-login-email">Email phòng khám</label>'
            + '        <input id="tenant-login-email" data-test="tenant-login-email" name="email" type="email" autocomplete="username" inputmode="email" required>'
            + '      </div>'
            + '      <div class="tenant-field">'
            + '        <label for="tenant-login-password">Mật khẩu</label>'
            + '        <input id="tenant-login-password" data-test="tenant-login-password" name="password" type="password" autocomplete="current-password" required>'
            + '      </div>'
            + '      <div class="tenant-form-error" id="tenant-login-error" data-test="tenant-login-error" role="alert" hidden></div>'
            + '      <button type="submit" class="vt-btn vt-btn--primary tenant-submit" id="tenant-login-submit" data-test="tenant-login-submit">Đăng nhập phòng khám</button>'
            + '      <p class="tenant-hint">Beta kín: tài khoản do quản trị cấp, không có đăng ký công khai. Chưa có tài khoản? Liên hệ quản trị để nhận mã phòng khám ẩn danh.</p>'
            + '    </form>'
            + '    <div class="tenant-account-panel" id="tenant-account-panel" data-test="tenant-account-panel" hidden>'
            + '      <dl class="tenant-account-list">'
            + '        <dt>Email</dt><dd id="tenant-account-email" data-test="tenant-account-email"></dd>'
            + '        <dt>Mã phòng khám</dt><dd id="tenant-account-clinic" data-test="tenant-account-clinic"></dd>'
            + '        <dt>Beta</dt><dd id="tenant-account-cohort" data-test="tenant-account-cohort"></dd>'
            + '      </dl>'
            + '      <button type="button" class="vt-btn vt-btn--danger-ghost" id="tenant-signout-btn" data-test="tenant-signout-btn">Đăng xuất phòng khám</button>'
            + '    </div>'
            + '    <div class="tenant-agpl" data-test="tenant-agpl">'
            + '      <strong>Giấy phép AGPL-3.0 (§13):</strong> ứng dụng cung cấp mã nguồn tương ứng (Corresponding Source) tại '
            + '      <a href="' + SOURCE_URL + '" target="_blank" rel="noopener noreferrer" data-test="tenant-agpl-link">github.com/drthe92/vneyechart</a>.'
            + '    </div>'
            + '  </div>'
            + '</div>';
        doc.body.appendChild(overlay);

        refs.modal = overlay;
        refs.closeBtn = overlay.querySelector('#tenant-modal-close');
        refs.badge = overlay.querySelector('#tenant-status-badge');
        refs.note = overlay.querySelector('#tenant-status-note');
        refs.unclaimedNotice = overlay.querySelector('#tenant-unclaimed-notice');
        refs.form = overlay.querySelector('#tenant-login-form');
        refs.email = overlay.querySelector('#tenant-login-email');
        refs.password = overlay.querySelector('#tenant-login-password');
        refs.error = overlay.querySelector('#tenant-login-error');
        refs.submit = overlay.querySelector('#tenant-login-submit');
        refs.accountPanel = overlay.querySelector('#tenant-account-panel');
        refs.accountEmail = overlay.querySelector('#tenant-account-email');
        refs.accountClinic = overlay.querySelector('#tenant-account-clinic');
        refs.accountCohort = overlay.querySelector('#tenant-account-cohort');
        refs.signoutBtn = overlay.querySelector('#tenant-signout-btn');

        refs.closeBtn.addEventListener('click', closeModal);
        overlay.addEventListener('click', function onOverlayClick(ev) {
            if (ev.target === overlay) closeModal();
        });
        doc.addEventListener('keydown', function onEscape(ev) {
            if (ev.key === 'Escape' && overlay.classList.contains('is-open')) closeModal();
        });
        refs.form.addEventListener('submit', handleLoginSubmit);
        refs.signoutBtn.addEventListener('click', handleSignOutClick);
    }

    function setError(message) {
        if (!uiRefs || !uiRefs.error) return;
        if (!message) {
            uiRefs.error.textContent = '';
            uiRefs.error.hidden = true;
            return;
        }
        uiRefs.error.textContent = message;
        uiRefs.error.hidden = false;
    }

    function render() {
        if (!uiRefs) return;
        const state = getState();
        const info = statusText(state);
        if (uiRefs.button) {
            uiRefs.button.dataset.mode = state.mode || 'guest';
            uiRefs.button.setAttribute('title', info.title);
            uiRefs.button.setAttribute('aria-label', info.title);
        }
        if (uiRefs.buttonLabel) {
            uiRefs.buttonLabel.textContent = info.short;
        }
        if (!uiRefs.modal) return;
        uiRefs.badge.textContent = info.badge;
        uiRefs.badge.dataset.mode = state.mode || 'guest';
        uiRefs.note.textContent = info.note;
        uiRefs.unclaimedNotice.hidden = state.mode !== 'unclaimed';

        const isClinic = state.mode === 'clinic';
        const isUnclaimed = state.mode === 'unclaimed';
        uiRefs.form.hidden = isClinic;
        uiRefs.accountPanel.hidden = !(isClinic || isUnclaimed);
        if (isClinic || isUnclaimed) {
            uiRefs.accountEmail.textContent = state.email || '—';
            uiRefs.accountClinic.textContent = state.clinicId || 'Chưa cấp quyền';
            uiRefs.accountCohort.textContent = state.betaCohort || '—';
        }
        if (isClinic) {
            uiRefs.password.value = '';
        }
    }

    function openModal() {
        if (!uiRefs || !uiRefs.modal) return;
        setError('');
        render();
        uiRefs.modal.classList.add('is-open');
        const state = getState();
        if (state.mode !== 'clinic' && uiRefs.email && !uiRefs.email.value) {
            setTimeout(function focusEmail() {
                try { uiRefs.email.focus(); } catch (e) { /* ignore */ }
            }, 10);
        } else if (uiRefs.closeBtn) {
            setTimeout(function focusClose() {
                try { uiRefs.closeBtn.focus(); } catch (e) { /* ignore */ }
            }, 10);
        }
    }

    function closeModal() {
        if (!uiRefs || !uiRefs.modal) return;
        uiRefs.modal.classList.remove('is-open');
        if (uiRefs.password) uiRefs.password.value = '';
        setError('');
    }

    async function handleLoginSubmit(ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        const ta = getTenantAuth();
        if (!ta || typeof ta.signIn !== 'function') {
            setError('Firebase Auth chưa sẵn sàng. Vui lòng tải lại trang.');
            return;
        }
        const email = uiRefs.email ? uiRefs.email.value.trim() : '';
        const password = uiRefs.password ? uiRefs.password.value : '';
        if (!email || !password) {
            setError(mapErrorMessage('INVALID_INPUT'));
            return;
        }
        setError('');
        uiRefs.submit.disabled = true;
        const oldText = uiRefs.submit.textContent;
        uiRefs.submit.textContent = 'Đang đăng nhập…';
        try {
            const result = await ta.signIn(email, password);
            if (!result || !result.ok) {
                setError(mapErrorMessage(result && result.code));
                if (result && result.code === 'MISSING_CLINIC_CLAIM') {
                    render();
                }
                return;
            }
            if (uiRefs.password) uiRefs.password.value = '';
            render();
            toast('Đã đăng nhập phòng khám: ' + (result.state && result.state.clinicId ? result.state.clinicId : ''), 'success');
        } catch (err) {
            setError('Không đăng nhập được. Vui lòng thử lại.');
        } finally {
            uiRefs.submit.disabled = false;
            uiRefs.submit.textContent = oldText || 'Đăng nhập phòng khám';
        }
    }

    async function handleSignOutClick() {
        const ta = getTenantAuth();
        if (!ta || typeof ta.signOut !== 'function') return;
        setError('');
        uiRefs.signoutBtn.disabled = true;
        try {
            let result = await ta.signOut({ force: false, reload: false });
            if (result && !result.ok && result.code === 'PENDING_OUTBOX') {
                const msg = 'Còn ' + result.pendingCount + ' bản ghi chưa đồng bộ trong Outbox của phòng khám này. Khuyến nghị đồng bộ trước khi đăng xuất; nếu vẫn đăng xuất, dữ liệu chưa đồng bộ sẽ không bị xóa và chỉ ẩn với tài khoản khác.';
                const r = getRoot();
                if (typeof r.showGlobalConfirm === 'function') {
                    r.showGlobalConfirm(msg, {
                        title: 'Còn dữ liệu chưa đồng bộ',
                        type: 'warning',
                        confirmText: 'Vẫn đăng xuất',
                        cancelText: 'Hủy',
                        onConfirm: async function confirmForce() {
                            await ta.signOut({ force: true, reload: false });
                            reloadClean();
                        },
                    });
                }
                return;
            }
            if (result && result.ok) {
                reloadClean();
            } else {
                setError('Không đăng xuất được. Vui lòng thử lại.');
            }
        } catch (err) {
            setError('Không đăng xuất được. Vui lòng thử lại.');
        } finally {
            if (uiRefs && uiRefs.signoutBtn) uiRefs.signoutBtn.disabled = false;
        }
    }

    function reloadClean() {
        const r = getRoot();
        if (r && r.location && typeof r.location.reload === 'function') {
            try { r.location.reload(); return; } catch (e) { /* ignore */ }
        }
        render();
    }

    function init() {
        if (!root.document) return;
        if (uiRefs) {
            render();
            return;
        }
        const refs = {};
        uiRefs = refs;
        createButton(refs);
        createModal(refs);
        render();
        const ta = getTenantAuth();
        if (ta && typeof ta.subscribe === 'function') {
            ta.subscribe(function onStateChange() {
                if (uiRefs && uiRefs.modal && uiRefs.modal.classList.contains('is-open')) {
                    render();
                } else if (uiRefs) {
                    render();
                }
            });
        }
    }

    if (root) {
        root.TenantAuthUI = {
            init: init,
            open: openModal,
            close: closeModal,
            refresh: render,
            getStatusText: function getStatusText() { return statusText(getState()); },
            SOURCE_URL: SOURCE_URL,
        };
    }
    if (typeof window !== 'undefined' && window !== root) {
        window.TenantAuthUI = root.TenantAuthUI;
    }

    if (root && root.document) {
        if (root.document.readyState === 'loading') {
            root.document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
