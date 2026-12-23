/**
 * bug_report_ui.js — Nút + modal Báo lỗi Zero-PHI trong app (Đợt 4).
 *
 * ADR-MT-07:
 *  - Chỉ gửi lên `BugReports/{reportId}` payload đã qua `BugReportSanitizer`.
 *  - Tự điền metadata kỹ thuật vô danh (không tên phòng khám/bác sĩ, không
 *    thông tin bệnh nhân, không localStorage).
 *  - Khi phát hiện PHI: cảnh báo đỏ nêu rõ đoạn nghi, chặn gửi & chặn copy.
 *  - Offline hoặc gửi lỗi: cho phép sao chép báo cáo sạch (JSON whitelist).
 *
 * Classic script (IIFE), expose `window.BugReportUI`.
 */
(function initBugReportUi(root) {
    'use strict';

    const MODAL_ID = 'bug-report-modal';
    const SOURCE_URL = 'https://github.com/drthe92/vneyechart';
    const CATEGORY_OPTIONS = [
        ['ui', 'Giao diện / thao tác'],
        ['measurement', 'Đo lường / kết quả'],
        ['sync', 'Đồng bộ / Offline'],
        ['remote', 'Remote'],
        ['home', 'Tập tại nhà'],
        ['other', 'Khác'],
    ];

    let uiRefs = null;
    let sending = false;

    function getRoot() {
        if (typeof window !== 'undefined') return window;
        return root || {};
    }

    function getSanitizer() {
        return getRoot().BugReportSanitizer || null;
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function toast(message, type) {
        const r = getRoot();
        if (typeof r.showGlobalToast === 'function') {
            try { r.showGlobalToast(message, type || 'info'); return; } catch (e) { /* ignore */ }
        }
    }

    function getActiveClinicId() {
        try {
            const r = getRoot();
            const ta = r.TenantAuth;
            if (ta && typeof ta.getActiveClinicId === 'function') {
                const cid = ta.getActiveClinicId();
                const s = getSanitizer();
                if (s && s.isValidClinicId(cid)) return cid;
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    function readStorage(key) {
        try {
            const r = getRoot();
            const ls = r.localStorage;
            return (ls && typeof ls.getItem === 'function') ? ls.getItem(key) : null;
        } catch (e) { return null; }
    }

    function resolveAppVersion() {
        const r = getRoot();
        const candidates = [r.__APP_VERSION__, r.APP_VERSION];
        try {
            const doc = r.document;
            if (doc && typeof doc.querySelector === 'function') {
                const meta = doc.querySelector('meta[name="app-version"]');
                if (meta) candidates.push(meta.getAttribute('content'));
            }
        } catch (e) { /* ignore */ }
        for (let i = 0; i < candidates.length; i += 1) {
            if (typeof candidates[i] === 'string' && candidates[i].trim()) return candidates[i].trim();
        }
        return 'unknown';
    }

    function resolveCurrentTestId() {
        const r = getRoot();
        if (typeof r.__currentTestId === 'string' && r.__currentTestId.trim()) return r.__currentTestId.trim();
        const exam = r.__currentExam;
        if (exam && typeof exam === 'object') {
            const direct = exam.currentTestId || exam.testId || exam.test_id;
            if (typeof direct === 'string' && direct.trim()) return direct.trim();
            const results = Array.isArray(exam.results) ? exam.results : [];
            if (results.length) {
                const last = results[results.length - 1] || {};
                const id = last.test_type || last.test_id || last.testId || last.id || last.type;
                if (typeof id === 'string' && id.trim()) return id.trim();
            }
        }
        return 'none';
    }

    function resolveWorkspace() {
        const r = getRoot();
        if (typeof r.__currentWorkspace === 'string' && r.__currentWorkspace.trim()) {
            return r.__currentWorkspace.trim();
        }
        const saved = readStorage('currentWorkspace');
        if (typeof saved === 'string' && saved.trim()) return saved.trim();
        try {
            const doc = r.document;
            if (doc && typeof doc.getElementById === 'function') {
                const th = doc.getElementById('workspace-therapeutic');
                if (th && th.classList && th.classList.contains('active')) return 'therapeutic';
                const diag = doc.getElementById('workspace-diagnostic');
                if (diag && diag.classList && diag.classList.contains('active')) return 'diagnostic';
            }
        } catch (e) { /* ignore */ }
        return 'diagnostic';
    }

    function resolveCalibrated() {
        const r = getRoot();
        try {
            if (r.__calibrator && Number(r.__calibrator.pxPerMm) > 0) return true;
        } catch (e) { /* ignore */ }
        const px = Number(readStorage('vision-therapy-cc-pxpermm'));
        if (Number.isFinite(px) && px > 0) return true;
        const far = Number(readStorage('vision_distance_far_m'));
        if (Number.isFinite(far) && far > 0) return true;
        const near = Number(readStorage('vision_distance_near_m'));
        if (Number.isFinite(near) && near > 0) return true;
        return false;
    }

    function resolveViewport() {
        const r = getRoot();
        const w = Math.round(Number(r.innerWidth) || 0);
        const h = Math.round(Number(r.innerHeight) || 0);
        return (w > 0 && h > 0) ? (w + 'x' + h) : '0x0';
    }

    function resolveLastErrorCode() {
        const r = getRoot();
        const raw = r.__lastErrorCode
            || r.__bugReportLastErrorCode
            || (r.__lastError && r.__lastError.code)
            || null;
        const s = getSanitizer();
        if (s && typeof s.sanitizeErrorCode === 'function') return s.sanitizeErrorCode(raw);
        return null;
    }

    /** Metadata kỹ thuật vô danh — chỉ mã clinicId ẩn danh hoặc 'guest'. */
    function buildMetadata() {
        const r = getRoot();
        const s = getSanitizer();
        const meta = {
            appVersion: resolveAppVersion(),
            currentTestId: resolveCurrentTestId(),
            workspace: resolveWorkspace(),
            online: (typeof r.navigator === 'undefined' || r.navigator.onLine !== false),
            calibrated: resolveCalibrated(),
            viewport: resolveViewport(),
            clinicCode: getActiveClinicId() || 'guest',
            lastErrorCode: resolveLastErrorCode(),
        };
        if (s && typeof s.sanitizeMetadata === 'function') {
            return s.sanitizeMetadata(meta);
        }
        return meta;
    }

    function getContext() {
        const s = getSanitizer();
        if (s && typeof s.collectActivePhiContext === 'function') {
            return s.collectActivePhiContext(getRoot());
        }
        return {};
    }

    function readInput() {
        if (!uiRefs) return { category: 'ui', summary: '', description: '' };
        return {
            category: uiRefs.category ? uiRefs.category.value : 'ui',
            summary: uiRefs.summary ? uiRefs.summary.value : '',
            description: uiRefs.description ? uiRefs.description.value : '',
        };
    }

    function updateCounters() {
        if (!uiRefs) return;
        const s = getSanitizer();
        const limits = (s && s.LIMITS) || { summary: 160, description: 2000 };
        if (uiRefs.summaryCount && uiRefs.summary) {
            uiRefs.summaryCount.textContent = uiRefs.summary.value.length + '/' + limits.summary;
        }
        if (uiRefs.descriptionCount && uiRefs.description) {
            uiRefs.descriptionCount.textContent = uiRefs.description.value.length + '/' + limits.description;
        }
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

    function setPhiWarning(message) {
        if (!uiRefs || !uiRefs.phiWarning) return;
        if (!message) {
            uiRefs.phiWarning.textContent = '';
            uiRefs.phiWarning.hidden = true;
            if (uiRefs.summary) uiRefs.summary.removeAttribute('aria-invalid');
            if (uiRefs.description) uiRefs.description.removeAttribute('aria-invalid');
            return;
        }
        uiRefs.phiWarning.textContent = message;
        uiRefs.phiWarning.hidden = false;
        if (uiRefs.summary) uiRefs.summary.setAttribute('aria-invalid', 'true');
        if (uiRefs.description) uiRefs.description.setAttribute('aria-invalid', 'true');
    }

    function setStatus(message, tone) {
        if (!uiRefs || !uiRefs.status) return;
        uiRefs.status.textContent = message || '';
        if (!message) {
            uiRefs.status.style.color = '';
            return;
        }
        if (tone === 'success') uiRefs.status.style.color = '#047857';
        else if (tone === 'error') uiRefs.status.style.color = '#b91c1c';
        else if (tone === 'warning') uiRefs.status.style.color = '#92400e';
        else uiRefs.status.style.color = '#475569';
    }

    function renderMetadata() {
        if (!uiRefs || !uiRefs.meta) return;
        const meta = buildMetadata();
        const rows = [
            ['Phiên bản ứng dụng', meta.appVersion],
            ['Bài đang mở', meta.currentTestId],
            ['Không gian', meta.workspace],
            ['Trạng thái mạng', meta.online ? 'online' : 'offline'],
            ['Hiệu chuẩn màn hình', meta.calibrated ? 'đã hiệu chuẩn' : 'chưa hiệu chuẩn'],
            ['Kích thước cửa sổ', meta.viewport],
            ['Mã phòng khám ẩn danh', meta.clinicCode],
            ['Mã lỗi cuối', meta.lastErrorCode || '—'],
        ];
        uiRefs.meta.innerHTML = rows.map(function row(r) {
            return '<div style="display:flex;justify-content:space-between;gap:10px;">'
                + '<span style="color:var(--vt-text-muted);">' + escapeHtml(r[0]) + '</span>'
                + '<strong style="overflow-wrap:anywhere;text-align:right;">' + escapeHtml(r[1]) + '</strong>'
                + '</div>';
        }).join('');
        uiRefs.meta.dataset.clinicCode = meta.clinicCode;
        uiRefs.meta.dataset.viewport = meta.viewport;
    }

    function validateLive() {
        const s = getSanitizer();
        if (!s || !uiRefs) return { ok: false, findings: [], errors: [] };
        const input = readInput();
        const result = s.validateReport(input, getContext());
        if (result.findings.length) {
            setPhiWarning(result.message);
        } else {
            setPhiWarning('');
        }
        updateCounters();
        return result;
    }

    function createButton(refs) {
        const r = getRoot();
        const doc = r.document;
        if (!doc) return;
        if (doc.getElementById('bug-report-btn')) {
            refs.button = doc.getElementById('bug-report-btn');
            return;
        }
        const btn = doc.createElement('button');
        btn.id = 'bug-report-btn';
        btn.type = 'button';
        btn.className = 'nav-btn vt-btn';
        btn.dataset.test = 'bug-report-btn';
        btn.setAttribute('aria-label', 'Báo lỗi ứng dụng');
        btn.setAttribute('title', 'Báo lỗi (không gửi thông tin bệnh nhân)');
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.setAttribute('aria-controls', MODAL_ID);
        btn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
            + '<path d="M12 3l9 16H3z"></path>'
            + '<line x1="12" y1="9" x2="12" y2="13"></line>'
            + '<circle cx="12" cy="16" r="0.6" fill="currentColor"></circle>'
            + '</svg>';
        btn.addEventListener('click', openModal);
        const systemGroup = doc.querySelector('.sidebar-header__group--system, [data-test="header-group-system"]');
        if (systemGroup) {
            systemGroup.appendChild(btn);
        } else {
            const hdr = doc.getElementById('sidebar-header');
            if (hdr) hdr.insertBefore(btn, hdr.querySelector('#sidebar-title') || null);
            else {
                doc.body.appendChild(btn);
            }
        }
        refs.button = btn;
    }

    function createModal(refs) {
        const r = getRoot();
        const doc = r.document;
        if (!doc) return;
        if (doc.getElementById(MODAL_ID)) {
            refs.modal = doc.getElementById(MODAL_ID);
            return;
        }
        const fieldStyle = 'width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--vt-border-strong);border-radius:var(--vt-radius-md);background:var(--vt-surface);color:var(--vt-text);font-family:var(--vt-font-family);font-size:0.9375rem;';
        const overlay = doc.createElement('div');
        overlay.id = MODAL_ID;
        overlay.className = 'tenant-modal-overlay';
        overlay.dataset.test = 'bug-report-modal';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'bug-report-title');
        overlay.innerHTML = ''
            + '<div class="tenant-modal-panel" role="document">'
            + '  <div class="tenant-modal-header">'
            + '    <h2 id="bug-report-title">Báo lỗi ứng dụng (Zero-PHI)</h2>'
            + '    <button type="button" class="vt-btn vt-btn--ghost tenant-modal-close" id="bug-report-close" data-test="bug-report-close" aria-label="Đóng" title="Đóng">×</button>'
            + '  </div>'
            + '  <div class="tenant-modal-body">'
            + '    <p class="tenant-status-note">Không nhập thông tin bệnh nhân (họ tên, số điện thoại, CCCD, email, mã hồ sơ...) hoặc tên phòng khám/bác sĩ. '
            + 'Hệ thống tự chặn nếu phát hiện dữ liệu bệnh nhân.</p>'
            + '    <form id="bug-report-form" class="tenant-form" data-test="bug-report-form" novalidate>'
            + '      <div class="tenant-field">'
            + '        <label for="bug-report-category">Danh mục lỗi</label>'
            + '        <select id="bug-report-category" data-test="bug-report-category" name="category" style="' + fieldStyle + '">'
            + CATEGORY_OPTIONS.map(function opt(o) {
                return '<option value="' + escapeHtml(o[0]) + '">' + escapeHtml(o[1]) + '</option>';
            }).join('')
            + '        </select>'
            + '      </div>'
            + '      <div class="tenant-field">'
            + '        <label for="bug-report-summary">Tóm tắt ngắn <span data-test="bug-report-summary-count" style="float:right;color:var(--vt-text-muted);font-weight:400;">0/160</span></label>'
            + '        <input id="bug-report-summary" data-test="bug-report-summary" name="summary" type="text" maxlength="160" autocomplete="off" placeholder="Ví dụ: Nút Bắt đầu khám không phản hồi" required>'
            + '      </div>'
            + '      <div class="tenant-field">'
            + '        <label for="bug-report-description">Mô tả chi tiết <span data-test="bug-report-description-count" style="float:right;color:var(--vt-text-muted);font-weight:400;">0/2000</span></label>'
            + '        <textarea id="bug-report-description" data-test="bug-report-description" name="description" rows="4" maxlength="2000" style="' + fieldStyle + 'resize:vertical;" placeholder="Các bước tái hiện, thông báo lỗi hiển thị (không kèm thông tin bệnh nhân)"></textarea>'
            + '      </div>'
            + '      <div class="tenant-notice tenant-notice--danger" id="bug-report-phi-warning" data-test="bug-report-phi-warning" role="alert" hidden></div>'
            + '      <div id="bug-report-meta" data-test="bug-report-meta" style="display:grid;gap:4px;padding:10px 12px;border:1px solid var(--vt-border);border-radius:var(--vt-radius-md);background:var(--vt-surface-muted);font-size:0.8125rem;"></div>'
            + '      <div class="tenant-form-error" id="bug-report-error" data-test="bug-report-error" role="alert" hidden></div>'
            + '      <div style="display:flex;gap:8px;flex-wrap:wrap;">'
            + '        <button type="submit" class="vt-btn vt-btn--primary" id="bug-report-submit" data-test="bug-report-submit" style="flex:1 1 160px;">Gửi báo lỗi</button>'
            + '        <button type="button" class="vt-btn vt-btn--secondary" id="bug-report-copy" data-test="bug-report-copy" style="flex:1 1 160px;">Sao chép báo cáo sạch</button>'
            + '      </div>'
            + '      <p id="bug-report-status" data-test="bug-report-status" role="status" aria-live="polite" style="margin:0;font-size:0.8125rem;line-height:1.45;color:var(--vt-text-soft);"></p>'
            + '    </form>'
            + '    <div class="tenant-agpl" data-test="bug-report-agpl">'
            + '      <strong>Giấy phép AGPL-3.0 (§13):</strong> mã nguồn tương ứng tại '
            + '      <a href="' + SOURCE_URL + '" target="_blank" rel="noopener noreferrer" data-test="bug-report-agpl-link">github.com/drthe92/vneyechart</a>.'
            + '    </div>'
            + '  </div>'
            + '</div>';
        doc.body.appendChild(overlay);

        refs.modal = overlay;
        refs.closeBtn = overlay.querySelector('#bug-report-close');
        refs.form = overlay.querySelector('#bug-report-form');
        refs.category = overlay.querySelector('#bug-report-category');
        refs.summary = overlay.querySelector('#bug-report-summary');
        refs.description = overlay.querySelector('#bug-report-description');
        refs.summaryCount = overlay.querySelector('#bug-report-summary-count');
        refs.descriptionCount = overlay.querySelector('#bug-report-description-count');
        refs.phiWarning = overlay.querySelector('#bug-report-phi-warning');
        refs.meta = overlay.querySelector('#bug-report-meta');
        refs.error = overlay.querySelector('#bug-report-error');
        refs.submit = overlay.querySelector('#bug-report-submit');
        refs.copy = overlay.querySelector('#bug-report-copy');
        refs.status = overlay.querySelector('#bug-report-status');

        refs.closeBtn.addEventListener('click', closeModal);
        overlay.addEventListener('click', function onOverlayClick(ev) {
            if (ev.target === overlay) closeModal();
        });
        doc.addEventListener('keydown', function onEscape(ev) {
            if (ev.key === 'Escape' && overlay.classList.contains('is-open')) closeModal();
        });
        refs.form.addEventListener('submit', handleSubmit);
        refs.copy.addEventListener('click', handleCopy);
        refs.summary.addEventListener('input', function onInput() {
            setError('');
            setStatus('');
            validateLive();
        });
        refs.description.addEventListener('input', function onInput() {
            setError('');
            setStatus('');
            validateLive();
        });
        refs.category.addEventListener('change', function onChange() {
            setError('');
        });
    }

    function openModal() {
        if (!uiRefs || !uiRefs.modal) return;
        setError('');
        setStatus('');
        renderMetadata();
        updateCounters();
        validateLive();
        uiRefs.modal.classList.add('is-open');
        const focusEl = uiRefs.summary || uiRefs.closeBtn;
        setTimeout(function focusFirst() {
            try { if (focusEl) focusEl.focus(); } catch (e) { /* ignore */ }
        }, 10);
    }

    function closeModal() {
        if (!uiRefs || !uiRefs.modal) return;
        uiRefs.modal.classList.remove('is-open');
        setError('');
    }

    function ensureFirebaseUser() {
        const r = getRoot();
        const fb = r.firebase;
        if (!fb || typeof fb.auth !== 'function') {
            return Promise.reject(Object.assign(new Error('Firebase Auth chưa sẵn sàng.'), { code: 'auth_unavailable' }));
        }
        const auth = fb.auth();
        if (auth && auth.currentUser) {
            return Promise.resolve(auth.currentUser.uid || 'ok');
        }
        // Khách được phép gửi báo lỗi bằng anonymous auth theo nhu cầu (ADR-MT-07).
        if (typeof r.__ensureFirebaseAuth === 'function') {
            return r.__ensureFirebaseAuth(8000);
        }
        return Promise.reject(Object.assign(new Error('Chưa đăng nhập.'), { code: 'auth_unavailable' }));
    }

    function mapSendError(err) {
        const code = (err && (err.code || err.errorCode)) || '';
        if (code === 'permission-denied') {
            return 'Máy chủ từ chối quyền gửi báo lỗi (permission-denied). Bạn có thể sao chép báo cáo sạch để gửi thủ công.';
        }
        if (code === 'unavailable' || code === 'deadline-exceeded' || code === 'network-request-failed') {
            return 'Không kết nối được máy chủ (' + code + '). Bạn có thể sao chép báo cáo sạch để gửi thủ công.';
        }
        return 'Không gửi được báo lỗi' + (code ? ' (' + code + ')' : '') + '. Bạn có thể sao chép báo cáo sạch để gửi thủ công.';
    }

    async function handleSubmit(ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        if (!uiRefs || sending) return;
        const s = getSanitizer();
        if (!s) {
            setError('Chưa tải bộ lọc báo lỗi. Vui lòng tải lại trang.');
            return;
        }
        const input = readInput();
        const context = getContext();
        const built = s.buildSafePayload(input, {}, context);
        if (!built.ok) {
            if (built.findings && built.findings.length) {
                setPhiWarning(built.message);
            } else {
                setPhiWarning('');
            }
            setError(built.message || 'Vui lòng kiểm tra lại nội dung báo lỗi.');
            return;
        }
        setPhiWarning('');
        setError('');
        const r = getRoot();
        if (typeof r.navigator !== 'undefined' && r.navigator.onLine === false) {
            setStatus('Đang offline — báo cáo chưa được gửi. Hãy bấm "Sao chép báo cáo sạch" để lưu và gửi thủ công khi có mạng.', 'warning');
            return;
        }
        const meta = buildMetadata();
        const fb = r.firebase;
        const hasServerTs = !!(fb && fb.firestore && fb.firestore.FieldValue &&
            typeof fb.firestore.FieldValue.serverTimestamp === 'function');
        meta.createdAt = hasServerTs ? fb.firestore.FieldValue.serverTimestamp() : new Date().toISOString();
        const finalBuilt = s.buildSafePayload(input, meta, context);
        if (!finalBuilt.ok) {
            if (finalBuilt.findings && finalBuilt.findings.length) setPhiWarning(finalBuilt.message);
            setError(finalBuilt.message || 'Nội dung báo lỗi không hợp lệ.');
            return;
        }
        const payload = finalBuilt.payload;
        if (!s.isValidPayloadKeys(payload)) {
            setError('Payload chứa trường không được phép. Vui lòng báo quản trị.');
            return;
        }
        sending = true;
        const oldLabel = uiRefs.submit.textContent;
        uiRefs.submit.disabled = true;
        uiRefs.submit.textContent = 'Đang gửi…';
        setStatus('Đang gửi báo lỗi…', 'info');
        try {
            await ensureFirebaseUser();
            const db = r.db;
            if (!db || typeof db.collection !== 'function') {
                throw Object.assign(new Error('Firestore chưa sẵn sàng.'), { code: 'firestore_unavailable' });
            }
            const ref = await db.collection('BugReports').add(payload);
            const reportId = ref && ref.id ? ref.id : '';
            if (uiRefs.summary) uiRefs.summary.value = '';
            if (uiRefs.description) uiRefs.description.value = '';
            updateCounters();
            setPhiWarning('');
            setStatus('Đã gửi báo lỗi' + (reportId ? ' (mã ' + reportId + ')' : '') + '. Cảm ơn bạn!', 'success');
            toast('Đã gửi báo lỗi ứng dụng', 'success');
        } catch (err) {
            const code = s.extractErrorCode(err);
            setStatus(mapSendError(err), 'error');
            setError(code && /^(permission-denied|unavailable|deadline-exceeded|network-request-failed|auth\/)/.test(code)
                ? 'Lỗi gửi báo lỗi: ' + code
                : 'Chưa gửi được báo lỗi. Có thể sao chép báo cáo sạch để gửi thủ công.');
        } finally {
            sending = false;
            if (uiRefs && uiRefs.submit) {
                uiRefs.submit.disabled = false;
                uiRefs.submit.textContent = oldLabel || 'Gửi báo lỗi';
            }
        }
    }

    async function writeClipboard(text) {
        const r = getRoot();
        try {
            if (r.navigator && r.navigator.clipboard && typeof r.navigator.clipboard.writeText === 'function') {
                await r.navigator.clipboard.writeText(text);
                return true;
            }
        } catch (e) { /* fallback bên dưới */ }
        try {
            const doc = r.document;
            if (!doc || !doc.body) return false;
            const ta = doc.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            doc.body.appendChild(ta);
            ta.select();
            const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
            ta.remove();
            return !!ok;
        } catch (e) {
            return false;
        }
    }

    async function handleCopy() {
        if (!uiRefs) return;
        const s = getSanitizer();
        if (!s) {
            setError('Chưa tải bộ lọc báo lỗi. Vui lòng tải lại trang.');
            return;
        }
        const input = readInput();
        const context = getContext();
        const meta = buildMetadata();
        const clean = s.buildCleanReport(input, meta, context);
        if (!clean.ok) {
            if (clean.findings && clean.findings.length) setPhiWarning(clean.message);
            setError(clean.message || 'Vui lòng kiểm tra lại nội dung trước khi sao chép.');
            return;
        }
        setPhiWarning('');
        setError('');
        const ok = await writeClipboard(clean.text);
        if (ok) {
            setStatus('Đã sao chép báo cáo sạch (không có thông tin bệnh nhân).', 'success');
        } else {
            setStatus('Không truy cập được bộ nhớ tạm. Vui lòng chọn và sao chép nội dung sau:\n' + clean.text, 'warning');
        }
    }

    function init() {
        const r = getRoot();
        if (!r.document) return;
        if (uiRefs) {
            renderMetadata();
            return;
        }
        const refs = {};
        uiRefs = refs;
        createButton(refs);
        createModal(refs);
        updateCounters();
        if (utilsListenersAttached) return;
        utilsListenersAttached = true;
        // Ghi nhớ mã lỗi ngắn (không bao giờ ghi message chứa PHI).
        try {
            r.addEventListener('error', function onError(ev) {
                const code = ev && ev.error && ev.error.code;
                const s = getSanitizer();
                if (s && code) {
                    const safe = s.sanitizeErrorCode(code);
                    if (safe) r.__bugReportLastErrorCode = safe;
                }
            });
            r.addEventListener('unhandledrejection', function onReject(ev) {
                const code = ev && ev.reason && ev.reason.code;
                const s = getSanitizer();
                if (s && code) {
                    const safe = s.sanitizeErrorCode(code);
                    if (safe) r.__bugReportLastErrorCode = safe;
                }
            });
        } catch (e) { /* ignore */ }
    }

    let utilsListenersAttached = false;

    const BugReportUI = {
        init: init,
        open: openModal,
        close: closeModal,
        buildMetadata: buildMetadata,
        validateLive: validateLive,
        SOURCE_URL: SOURCE_URL,
    };

    if (root) root.BugReportUI = BugReportUI;
    if (typeof window !== 'undefined' && window !== root) window.BugReportUI = BugReportUI;

    if (root && root.document) {
        if (root.document.readyState === 'loading') {
            root.document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
