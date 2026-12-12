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

// Đăng nhập ẩn danh ngầm: ứng dụng tự xin định danh ẩn danh từ máy chủ
// Firebase để mọi phiên đọc/ghi Firestore (EMR, level luyện tập...) hoạt
// động với quyền mặc định an toàn, không cần bệnh nhân thao tác trước.
firebase.auth().signInAnonymously().catch((error) => {
    console.error("Lỗi đăng nhập ẩn danh:", error);
});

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
