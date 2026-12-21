// Phòng hờ double-execute (SW cache race / load lại trang): nếu script chạy
// 2 lần trong cùng global scope, `const provider` sẽ ném SyntaxError.
if (window.__firebaseConfigLoaded) {
  window.db = window.db || firebase.firestore();
} else {
window.__firebaseConfigLoaded = true;

const firebaseConfig = {
    apiKey: "AIzaSyCIMRsiTlvJdxwwcxeT-D9oMKcmeF1Xcac",
    authDomain: "matcauvong-app.firebaseapp.com",
    projectId: "matcauvong-app",
    storageBucket: "matcauvong-app.firebasestorage.app",
    messagingSenderId: "586794377316",
    appId: "1:586794377316:web:181f26e23a9cb7f7ce7f71",
    measurementId: "G-3T9HM7GXFV"
};

if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
}

// [MULTI-TENANT Đợt 1] KHÔNG tự đăng nhập ẩn danh ngay khi tải trang:
//  - Nếu tài khoản phòng khám đã đăng nhập (Email/Password) thì giữ nguyên.
//  - Khách chưa đăng nhập: chỉ xin anonymous auth theo nhu cầu khi dùng
//    Remote/Home qua window.__ensureFirebaseAuth() (lazy, không gọi ở đây).
// Nhờ vậy không đè phiên phòng khám và không cấp anonymous UID mặc định
// cho các luồng EMR (Outbox dùng __ensureClinicAuth riêng).

// [APP CHECK — TẠM KHÓA LẠI 2026-10-04] Lần mở trước (key đúng console
// '...411c...') vẫn bị Google trả 400 Bad Request trên /recaptcha/enterprise/clr
// (nghi key giới hạn domain, không cover IP:port/dev subdomain) → spam lỗi đỏ
// mỗi lần gọi Firestore. Enforcement đang TẮT nên khóa lại không ảnh hưởng gì.
// Muốn mở lại: vào GCP reCAPTCHA Enterprise → cho key cover hết domain dùng
// thật (app/dev/localhost...) hoặc dùng debug token, rồi mới uncomment.
// const provider = new firebase.appCheck.ReCaptchaEnterpriseProvider('6Leih60tAAAAAA-DwVEce411cB6nDsxT2CRpJjyv');
// const appCheck = firebase.appCheck();
// appCheck.activate(provider, true);

window.db = firebase.firestore();

/**
 * [TỬ HUYẾT 3] Bật IndexedDB Persistence cho Firestore.
 * Khi bác sĩ bấm "Kết thúc khám" rồi tắt trình duyệt ngay lập tức, các lệnh
 * .add()/.set() chưa kịp đẩy lên mạng sẽ được OS lưu tạm vào IndexedDB và tự
 * động đồng bộ (flush) khi có kết nối lại → không rớt một dòng EMR nào.
 * Phải gọi TRƯỚC mọi thao tác đọc/ghi Firestore khác.
 */
try {
    // [FIX Compat SDK] Firebase v9 Compat dùng tên mới enablePersistence()
    // (không còn enableIndexedDbPersistence như v8) — tránh TypeError.
    // synchronizeTabs: true → tab 2 (Docs / tab phụ) dùng chung persistence
    // thay vì báo failed-precondition rồi mất read-cache offline (plan §2.1).
    window.db.enablePersistence({ synchronizeTabs: true })
        .then(() => {
            console.info('[Firebase] IndexedDB Persistence đã bật — Offline queue sẵn sàng.');
        })
        .catch((err) => {
            // Failures thường gặp: đã bật từ trước (multiple tabs) hoặc trình duyệt
            // không hỗ trợ IndexedDB → chỉ cảnh báo, không làm sập ứng dụng.
            if (err && err.code === 'failed-precondition') {
                console.warn('[Firebase] Persistence bỏ qua (nhiều tab cùng mở).');
            } else if (err && err.code === 'unimplemented') {
                console.warn('[Firebase] Persistence không được hỗ trợ trên trình duyệt này.');
            } else {
                console.warn('[Firebase] Không bật được Persistence:', err);
            }
        });
} catch (e) {
    console.warn('[Firebase] Lỗi khởi tạo Persistence:', e);
}
} // end if (!window.__firebaseConfigLoaded)

/**
 * Đảm bảo có Anonymous Auth trước khi Outbox xả lệnh ghi lên Firestore
 * (plan §2.2 bước 1). Kiosk boot lúc mất mạng có thể chưa kịp đăng nhập ẩn danh
 * → nếu ghi trước auth, Firestore trả `permission-denied` và rớt bản ghi.
 *
 * - Đã có `auth.currentUser` → chỉ làm mới token nhẹ (`getIdToken()`).
 * - Chưa có → `signInAnonymously()` với timeout (mặc định 8s).
 *
 * @param {number} [timeoutMs=8000]
 * @returns {Promise<string>} uid khi sẵn sàng; reject nếu lỗi mạng/timeout.
 */
window.__ensureFirebaseAuth = function __ensureFirebaseAuth(timeoutMs) {
    const ms = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 8000;
    const auth = firebase.auth();
    const current = auth.currentUser;
    if (current) {
        // getIdToken() chỉ chạm mạng khi token hết hạn; vẫn bọc timeout để
        // không treo flush khi mất WAN.
        return Promise.race([
            Promise.resolve(current.getIdToken()).then(() => current.uid),
            new Promise((_resolve, reject) => {
                setTimeout(() => {
                    const err = new Error('AUTH_TIMEOUT');
                    err.code = 'timeout';
                    reject(err);
                }, ms);
            }),
        ]);
    }
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            const err = new Error('AUTH_TIMEOUT');
            err.code = 'timeout';
            reject(err);
        }, ms);
        firebase.auth().signInAnonymously()
            .then((cred) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                const user = cred && cred.user ? cred.user : auth.currentUser;
                if (user && user.uid) resolve(user.uid);
                else {
                    const err = new Error('AUTH_NO_UID');
                    err.code = 'unauthenticated';
                    reject(err);
                }
            })
            .catch((err) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(err);
            });
    });
};

/**
 * [MULTI-TENANT Đợt 1] Đảm bảo phiên phòng khám hợp lệ trước khi ghi/đọc
 * EMR cloud hoặc xả Outbox EMR. TUYỆT ĐỐI KHÔNG fallback signInAnonymously():
 * - Phải có user đã đăng nhập (không anonymous).
 * - ID token phải có custom claim clinicId khớp ^[a-z0-9][a-z0-9_-]{3,31}$.
 * - Thiếu/sai claim → reject, khóa EMR cloud (mode unclaimed ở TenantAuth).
 *
 * @param {number} [timeoutMs=8000]
 * @returns {Promise<{uid: string, clinicId: string, betaCohort: string|null, email: string|null}>}
 */
window.__ensureClinicAuth = function __ensureClinicAuth(timeoutMs) {
    const ms = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 8000;
    if (window.TenantAuth && typeof window.TenantAuth.ensureClinicAuth === 'function') {
        return window.TenantAuth.ensureClinicAuth(ms);
    }
    const auth = firebase.auth();
    const current = auth.currentUser;
    const fail = (code, message) => {
        const err = new Error(message || code);
        err.code = code;
        return err;
    };
    if (!current || current.isAnonymous) {
        return Promise.reject(fail('clinic_auth_required', 'Cần đăng nhập phòng khám có claim clinicId.'));
    }
    let timer = null;
    const work = Promise.resolve(current.getIdTokenResult(true)).then((tokenResult) => {
        const claims = (tokenResult && tokenResult.claims) || {};
        const cid = claims.clinicId;
        if (typeof cid !== 'string' || !/^[a-z0-9][a-z0-9_-]{3,31}$/.test(cid)) {
            throw fail('missing_clinic_claim', 'Tài khoản chưa được cấp clinicId hợp lệ.');
        }
        return {
            uid: current.uid,
            clinicId: cid,
            betaCohort: typeof claims.betaCohort === 'string' ? claims.betaCohort : null,
            email: current.email || null,
        };
    });
    const timeout = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(fail('timeout', 'AUTH_TIMEOUT')), ms);
    });
    return Promise.race([work, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
};
