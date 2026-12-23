/**
 * bug_report_sanitizer.js — Lọc & chặn PHI cho form Báo lỗi (Multi-Tenant, Đợt 4).
 *
 * ADR-MT-07 (Zero-PHI):
 *  - Chỉ cho phép đúng whitelist trường của `BugReports/{reportId}`.
 *  - Chặn họ tên / patientId / SĐT đang mở, SĐT VN, CCCD/CMND (9-12 số),
 *    email, tên phòng khám/bác sĩ thật và từ khóa nhạy cảm kèm giá trị.
 *  - Metadata kỹ thuật được làm sạch: `clinicCode` chỉ nhận clinicId hợp lệ
 *    hoặc 'guest'; `lastErrorCode` chỉ nhận mã lỗi ngắn, không nhận message.
 *  - Không bao giờ đính kèm localStorage, emr_patient_sessions, clinicName,
 *    doctorName hay bất kỳ khóa ngoài whitelist.
 *
 * Hàm thuần, classic script (IIFE): expose `window.BugReportSanitizer`
 * (và module.exports khi chạy test Node).
 */
(function initBugReportSanitizer(root) {
    'use strict';

    const CATEGORIES = ['ui', 'measurement', 'sync', 'remote', 'home', 'other'];
    const LIMITS = { summary: 160, description: 2000 };

    const ALLOWED_KEYS = [
        'category', 'summary', 'description',
        'appVersion', 'currentTestId', 'workspace', 'online', 'calibrated',
        'viewport', 'clinicCode', 'lastErrorCode', 'createdAt',
    ];

    const FORBIDDEN_KEYS = [
        'patientName', 'patient_name', 'patientId', 'patient_id',
        'phone', 'patientPhone', 'patient_phone', 'clinicName', 'clinic_name',
        'doctorName', 'doctor_name', 'localStorage', 'emr_patient_sessions',
        'vision_emr_history_v1', 'consents', 'yob', 'address', 'email', 'name',
    ];

    const CLINIC_ID_RE = /^[a-z0-9][a-z0-9_-]{3,31}$/;
    const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
    const PHONE_VN_RE = /(^|[^\d])((?:\+84|0)[35789]\d{8})(?=$|[^\d])/;
    const CITIZEN_ID_RE = /(^|[^\d])((?:\d{12}|\d{9}))(?=$|[^\d])/;

    // Nhãn nhạy cảm phải đi kèm dấu : / = mới coi là "kèm giá trị".
    const SENSITIVE_LABEL_RE = /(patientname|patientid|patient_name|patient_id|clinicname|clinic_name|doctorname|doctor_name|ho\s*ten|ten\s*benh\s*nhan|so\s*dien\s*thoai|sdt|dien\s*thoai|cccd|cmnd|email|dia\s*chi|ten\s*phong\s*kham|bac\s*si)\s*[:：=]\s*\S+/;
    const CAMEL_KEY_RE = /\b(patientName|patientId|clinicName|doctorName|patient_name|patient_id|clinic_name|doctor_name)\b/;

    const TYPE_LABELS = {
        patient_name: 'họ tên bệnh nhân',
        patient_id: 'mã hồ sơ bệnh nhân',
        patient_phone: 'số điện thoại bệnh nhân',
        clinic_name: 'tên phòng khám thật',
        doctor_name: 'tên bác sĩ',
        phone: 'số điện thoại',
        citizen_id: 'số CCCD/CMND',
        email: 'địa chỉ email',
        sensitive_key: 'từ khóa nhạy cảm kèm giá trị',
    };

    const CONTEXT_MIN_LEN = {
        patientName: 2,
        patientId: 3,
        phone: 4,
        clinicName: 2,
        doctorName: 2,
    };

    function getRoot() {
        if (typeof window !== 'undefined') return window;
        if (typeof globalThis !== 'undefined') return globalThis;
        return root || {};
    }

    function collapse(value) {
        return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    }

    function stripDiacritics(value) {
        const s = String(value == null ? '' : value);
        if (typeof s.normalize !== 'function') return s;
        return s.normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd')
            .replace(/Đ/g, 'D');
    }

    function normalizeForMatch(value) {
        return collapse(value).toLowerCase();
    }

    function matchVariants(value) {
        const raw = normalizeForMatch(value);
        if (!raw) return [];
        const stripped = normalizeForMatch(stripDiacritics(value));
        return stripped && stripped !== raw ? [raw, stripped] : [raw];
    }

    function isValidClinicId(value) {
        return typeof value === 'string' && CLINIC_ID_RE.test(value);
    }

    function snippetAround(text, start, length) {
        const pad = 18;
        const from = Math.max(0, start - pad);
        const to = Math.min(text.length, start + length + pad);
        const prefix = from > 0 ? '…' : '';
        const suffix = to < text.length ? '…' : '';
        return prefix + text.slice(from, to) + suffix;
    }

    function addFinding(list, seen, field, type, matchText, sample) {
        const key = field + '|' + type + '|' + normalizeForMatch(matchText);
        if (seen.has(key)) return;
        seen.add(key);
        list.push({
            field: field,
            type: type,
            label: TYPE_LABELS[type] || type,
            match: matchText,
            snippet: String(sample || matchText),
        });
    }

    function addContextFindings(list, seen, field, textNorm, fieldRaw, context) {
        const ctx = context || {};
        const contextKeys = ['patientName', 'patientId', 'phone', 'clinicName', 'doctorName'];
        const contextType = {
            patientName: 'patient_name',
            patientId: 'patient_id',
            phone: 'patient_phone',
            clinicName: 'clinic_name',
            doctorName: 'doctor_name',
        };
        contextKeys.forEach(function checkKey(key) {
            const val = ctx[key];
            if (val == null || typeof val !== 'string') return;
            const clean = collapse(val);
            if (clean.length < (CONTEXT_MIN_LEN[key] || 2)) return;
            const variants = matchVariants(clean);
            const strippedClean = normalizeForMatch(stripDiacritics(clean));
            if (key === 'doctorName') {
                const noTitle = strippedClean.replace(/^(?:bs\.?|bac\s*si|bac\s*sy|dr\.?|thac\s*si)\s+/, '');
                if (noTitle && noTitle !== strippedClean && noTitle.length >= 2) variants.push(noTitle);
            } else if (key === 'clinicName') {
                const noTitle = strippedClean.replace(/^phong\s*kham\s+/, '');
                if (noTitle && noTitle !== strippedClean && noTitle.length >= 2) variants.push(noTitle);
            }
            for (let i = 0; i < variants.length; i += 1) {
                const needle = variants[i];
                if (!needle) continue;
                const idx = textNorm.indexOf(needle);
                if (idx !== -1) {
                    addFinding(
                        list, seen, field, contextType[key], clean,
                        snippetAround(textNorm, idx, needle.length)
                    );
                    break;
                }
            }
        });
    }

    /**
     * Phát hiện PHI trong một đoạn văn bản.
     * @param {string} text
     * @param {{patientName?:string, patientId?:string, phone?:string, clinicName?:string, doctorName?:string}} [context]
     * @returns {Array<{field:string,type:string,label:string,match:string,snippet:string}>}
     */
    function detectPhi(text, context, field) {
        const raw = typeof text === 'string' ? text : '';
        const out = [];
        if (!raw.trim()) return out;
        const seen = new Set();
        const fieldName = field || 'text';
        const textNorm = normalizeForMatch(raw);
        const textStripped = normalizeForMatch(stripDiacritics(raw));

        addContextFindings(out, seen, fieldName, textNorm, raw, context);
        // Nếu chuỗi có dấu, thử thêm bản không dấu để so khớp tên/ID.
        if (textStripped !== textNorm) {
            addContextFindings(out, seen, fieldName, textStripped, raw, context);
        }

        // SĐT VN: 0[35789] + 8 số (hoặc +84).
        let m = PHONE_VN_RE.exec(textNorm);
        if (m) {
            addFinding(out, seen, fieldName, 'phone', m[2], snippetAround(textNorm, m.index + m[1].length, m[2].length));
        }
        // CCCD/CMND: 9 hoặc 12 chữ số liên tiếp.
        m = CITIZEN_ID_RE.exec(textNorm);
        if (m) {
            addFinding(out, seen, fieldName, 'citizen_id', m[2], snippetAround(textNorm, m.index + m[1].length, m[2].length));
        }
        // Email.
        m = EMAIL_RE.exec(raw);
        if (m) {
            addFinding(out, seen, fieldName, 'email', m[0], snippetAround(textNorm, Math.max(0, textNorm.indexOf(m[0].toLowerCase())), m[0].length));
        }
        // Từ khóa nhạy cảm kèm giá trị (dùng bản bỏ dấu để bắt cả có/không dấu).
        const labelTarget = textStripped;
        m = SENSITIVE_LABEL_RE.exec(labelTarget);
        if (m) {
            addFinding(out, seen, fieldName, 'sensitive_key', m[0], snippetAround(labelTarget, m.index, m[0].length));
        } else if (CAMEL_KEY_RE.test(raw)) {
            m = CAMEL_KEY_RE.exec(raw);
            if (m) {
                addFinding(out, seen, fieldName, 'sensitive_key', m[0], snippetAround(textNorm, m.index, m[0].length));
            }
        }
        return out;
    }

    function formatPhiWarning(findings) {
        if (!findings || !findings.length) return '';
        const parts = findings.map(function fmt(f) {
            return (f.label || f.type) + ' (“' + String(f.snippet || f.match || '').trim() + '”)';
        });
        return 'Phát hiện thông tin có thể là dữ liệu bệnh nhân (PHI): '
            + parts.join('; ')
            + '. Vui lòng xoá các đoạn này trước khi gửi báo lỗi.';
    }

    /**
     * Kiểm tra dữ liệu form + quét PHI.
     * @param {{category:string,summary:string,description:string}} input
     * @param {Object} [context]
     */
    function validateReport(input, context) {
        const data = (input && typeof input === 'object') ? input : {};
        const errors = [];
        const category = typeof data.category === 'string' ? data.category.trim() : '';
        if (CATEGORIES.indexOf(category) === -1) {
            errors.push({ field: 'category', code: 'INVALID_CATEGORY', message: 'Danh mục không hợp lệ.' });
        }
        const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
        if (!summary) {
            errors.push({ field: 'summary', code: 'SUMMARY_REQUIRED', message: 'Vui lòng nhập tóm tắt lỗi.' });
        } else if (summary.length > LIMITS.summary) {
            errors.push({ field: 'summary', code: 'SUMMARY_TOO_LONG', message: 'Tóm tắt tối đa ' + LIMITS.summary + ' ký tự.' });
        }
        let description = '';
        if (data.description == null) {
            description = '';
        } else if (typeof data.description !== 'string') {
            errors.push({ field: 'description', code: 'DESCRIPTION_INVALID', message: 'Mô tả không hợp lệ.' });
        } else {
            description = data.description.trim();
            if (description.length > LIMITS.description) {
                errors.push({ field: 'description', code: 'DESCRIPTION_TOO_LONG', message: 'Mô tả tối đa ' + LIMITS.description + ' ký tự.' });
            }
        }
        const findings = detectPhi(summary, context, 'summary')
            .concat(detectPhi(description, context, 'description'));
        const ok = errors.length === 0 && findings.length === 0;
        return {
            ok: ok,
            errors: errors,
            findings: findings,
            message: findings.length ? formatPhiWarning(findings)
                : (errors.length ? errors.map(function formatErr(err) { return err.message; }).join(' ') : ''),
        };
    }

    function sanitizeAppVersion(value) {
        if (typeof value === 'string') {
            const trimmed = value.trim();
            if (/^[A-Za-z0-9.+_-]{1,32}$/.test(trimmed)) return trimmed;
        }
        return 'unknown';
    }

    function sanitizeToken(value, fallback, maxLength) {
        const limit = maxLength || 64;
        if (typeof value === 'string') {
            const trimmed = value.trim();
            if (trimmed && trimmed.length <= limit && /^[A-Za-z0-9_.:/-]+$/.test(trimmed)) {
                return trimmed;
            }
        }
        return fallback;
    }

    function sanitizeViewport(value) {
        if (typeof value === 'string' && /^\d{3,5}x\d{3,5}$/.test(value.trim())) {
            return value.trim();
        }
        return '0x0';
    }

    function sanitizeClinicCode(value) {
        if (isValidClinicId(value)) return value;
        return 'guest';
    }

    function sanitizeErrorCode(value) {
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > 64) return null;
        if (!/^[A-Za-z0-9_.:/-]+$/.test(trimmed)) return null;
        if (EMAIL_RE.test(trimmed)) return null;
        if (PHONE_VN_RE.test(trimmed) || CITIZEN_ID_RE.test(trimmed)) return null;
        return trimmed;
    }

    /** Làm sạch metadata kỹ thuật, chỉ giữ khóa trong whitelist. */
    function sanitizeMetadata(meta) {
        const m = (meta && typeof meta === 'object') ? meta : {};
        return {
            appVersion: sanitizeAppVersion(m.appVersion),
            currentTestId: sanitizeToken(m.currentTestId, 'none', 64),
            workspace: sanitizeToken(m.workspace, 'unknown', 32),
            online: m.online === true,
            calibrated: m.calibrated === true,
            viewport: sanitizeViewport(m.viewport),
            clinicCode: sanitizeClinicCode(m.clinicCode),
            lastErrorCode: sanitizeErrorCode(m.lastErrorCode),
        };
    }

    /**
     * Dựng payload cuối cùng đúng whitelist để gửi Firestore.
     * Trả `{ok, payload?, errors, findings, message}`.
     */
    function buildSafePayload(input, meta, context) {
        const data = (input && typeof input === 'object') ? input : {};
        const category = typeof data.category === 'string' ? data.category.trim() : '';
        const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
        const description = typeof data.description === 'string' ? data.description.trim() : '';
        const validation = validateReport({ category: category, summary: summary, description: description }, context);
        if (!validation.ok) {
            return {
                ok: false,
                errors: validation.errors,
                findings: validation.findings,
                message: validation.message,
            };
        }
        const safeMeta = sanitizeMetadata(meta);
        const m = (meta && typeof meta === 'object') ? meta : {};
        const createdAt = Object.prototype.hasOwnProperty.call(m, 'createdAt')
            ? m.createdAt
            : null;
        const payload = {
            category: category,
            summary: summary,
            description: description,
            appVersion: safeMeta.appVersion,
            currentTestId: safeMeta.currentTestId,
            workspace: safeMeta.workspace,
            online: safeMeta.online,
            calibrated: safeMeta.calibrated,
            viewport: safeMeta.viewport,
            clinicCode: safeMeta.clinicCode,
            lastErrorCode: safeMeta.lastErrorCode,
            createdAt: createdAt,
        };
        // Chốt chặn lớp cuối: chỉ đúng whitelist, không có khóa PHI.
        const keys = Object.keys(payload);
        const badKeys = keys.filter(function isBad(k) {
            return ALLOWED_KEYS.indexOf(k) === -1 || FORBIDDEN_KEYS.indexOf(k) !== -1;
        });
        if (badKeys.length) {
            return {
                ok: false,
                errors: [{ field: 'payload', code: 'FORBIDDEN_KEY', message: 'Payload chứa khóa không được phép.' }],
                findings: [],
                message: 'Payload chứa khóa không được phép.',
            };
        }
        return { ok: true, payload: payload, errors: [], findings: [], message: '' };
    }

    function isValidPayloadKeys(payload) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
        const keys = Object.keys(payload);
        return keys.every(function allowed(k) {
            return ALLOWED_KEYS.indexOf(k) !== -1 && FORBIDDEN_KEYS.indexOf(k) === -1;
        });
    }

    /**
     * Chuỗi JSON sạch để sao chép khi offline (không PHI, đúng whitelist).
     * Nếu có findings/validation lỗi → trả `{ok:false,...}` để UI chặn copy.
     */
    function buildCleanReport(input, meta, context) {
        const m = Object.assign({}, meta || {});
        if (m.createdAt == null || (typeof m.createdAt === 'object')) {
            m.createdAt = new Date().toISOString();
        }
        const built = buildSafePayload(input, m, context);
        if (!built.ok) return built;
        if (!isValidPayloadKeys(built.payload)) {
            return {
                ok: false,
                errors: [{ field: 'payload', code: 'FORBIDDEN_KEY', message: 'Payload chứa khóa không được phép.' }],
                findings: [],
                message: 'Payload chứa khóa không được phép.',
            };
        }
        return {
            ok: true,
            payload: built.payload,
            text: JSON.stringify(built.payload, null, 2),
            errors: [],
            findings: [],
            message: '',
        };
    }

    /**
     * Lấy ngữ cảnh bệnh nhân/phòng khám đang mở trên máy (chỉ dùng để chặn,
     * không bao giờ đưa vào payload).
     */
    function collectActivePhiContext(rootArg) {
        const r = rootArg || getRoot();
        const ctx = {
            patientName: null,
            patientId: null,
            phone: null,
            clinicName: null,
            doctorName: null,
        };
        try {
            const exam = r.__currentExam;
            if (exam && typeof exam === 'object') {
                if (typeof exam.patientName === 'string') ctx.patientName = exam.patientName;
                else if (typeof exam.name === 'string') ctx.patientName = exam.name;
                if (typeof exam.patientId === 'string') ctx.patientId = exam.patientId;
                else if (typeof exam.patient_id === 'string') ctx.patientId = exam.patient_id;
                const phone = exam.phone || exam.patientPhone || exam.patient_phone || exam.mobile;
                if (typeof phone === 'string') ctx.phone = phone;
            }
        } catch (e) { /* ignore */ }
        try {
            const doc = r.document;
            if (doc && typeof doc.getElementById === 'function') {
                const nameEl = doc.getElementById('patient-name');
                if (nameEl && typeof nameEl.value === 'string' && nameEl.value.trim() && !ctx.patientName) {
                    ctx.patientName = nameEl.value;
                }
                const phoneEl = doc.getElementById('input_phone') || doc.getElementById('patient-phone');
                if (phoneEl && typeof phoneEl.value === 'string' && phoneEl.value.trim() && !ctx.phone) {
                    ctx.phone = phoneEl.value;
                }
            }
        } catch (e) { /* ignore */ }
        try {
            const ls = r.localStorage;
            if (ls && typeof ls.getItem === 'function') {
                let raw = ls.getItem('vision_clinic_settings');
                let settings = null;
                if (raw) {
                    try { settings = JSON.parse(raw); } catch (e2) { settings = null; }
                    if (typeof settings === 'string') {
                        try { settings = JSON.parse(settings); } catch (e3) { settings = null; }
                    }
                }
                if (settings && typeof settings === 'object') {
                    if (typeof settings.clinicName === 'string' && settings.clinicName.trim()) {
                        ctx.clinicName = settings.clinicName;
                    }
                    if (typeof settings.doctorName === 'string' && settings.doctorName.trim()) {
                        ctx.doctorName = settings.doctorName;
                    }
                }
            }
        } catch (e) { /* ignore */ }
        try {
            const ts = r.TenantStorage;
            if (ts && typeof ts.getJSON === 'function') {
                const activeName = ts.getJSON('currentPatientName');
                if (typeof activeName === 'string' && activeName.trim() && !ctx.patientName) {
                    ctx.patientName = activeName;
                }
                const activePhone = ts.getJSON('currentPatientPhone');
                if (typeof activePhone === 'string' && activePhone.trim() && !ctx.phone) {
                    ctx.phone = activePhone;
                }
            }
        } catch (e) { /* ignore */ }
        return ctx;
    }

    function extractErrorCode(err) {
        if (!err) return null;
        if (typeof err === 'string') return sanitizeErrorCode(err);
        if (typeof err === 'object') {
            return sanitizeErrorCode(err.code || err.errorCode || null);
        }
        return null;
    }

    const BugReportSanitizer = {
        CATEGORIES: CATEGORIES.slice(),
        LIMITS: Object.assign({}, LIMITS),
        ALLOWED_KEYS: ALLOWED_KEYS.slice(),
        FORBIDDEN_KEYS: FORBIDDEN_KEYS.slice(),
        TYPE_LABELS: Object.assign({}, TYPE_LABELS),
        isValidClinicId: isValidClinicId,
        detectPhi: detectPhi,
        formatPhiWarning: formatPhiWarning,
        validateReport: validateReport,
        sanitizeMetadata: sanitizeMetadata,
        sanitizeErrorCode: sanitizeErrorCode,
        sanitizeClinicCode: sanitizeClinicCode,
        buildSafePayload: buildSafePayload,
        isValidPayloadKeys: isValidPayloadKeys,
        buildCleanReport: buildCleanReport,
        collectActivePhiContext: collectActivePhiContext,
        extractErrorCode: extractErrorCode,
    };

    if (root) root.BugReportSanitizer = BugReportSanitizer;
    if (typeof window !== 'undefined' && window !== root) window.BugReportSanitizer = BugReportSanitizer;
    if (typeof module !== 'undefined' && module.exports) module.exports = BugReportSanitizer;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
