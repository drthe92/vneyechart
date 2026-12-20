/**
 * Module 1: Anti-suppression Catch (Hứng hạt) - Adaptive Staircase Edition
 *
 * Trò chơi huấn luyện thị giác hai mắt (Dichoptic):
 * - Hạt màu (mắt nhược thị): Rơi từ trên xuống, tương phản cố định 100%
 * - Thanh hứng (mắt lành): Di chuyển ngang, tương phản thay đổi (healthyAlpha)
 *
 * Thuật toán Cầu thang Thích ứng (theo chiều điều trị Hess):
 * - HỨNG TRÚNG: TĂNG tương phản mắt lành +5% (về cân bằng 1:1) → khó hơn
 * - HỨNG TRƯỢT: GIẢM tương phản mắt lành −10% → dễ hơn
 * - Sàn healthyAlpha = 0.15 (thống nhất với slider Lobby 15–100%)
 *
 * Tiêu chí ĐẠT duy nhất: tỷ lệ hứng trúng ≥ 80% (xem computeCompletionRate).
 *
 * Giới hạn an toàn phiên: tối đa 180 giây HOẶC 60 hạt (điều kiện nào tới trước).
 *
 * Kế thừa từ BinocularGameEngine để tái sử dụng:
 * - Ràng buộc y khoa: Kiểm tra anaglyph colors, canvas setup
 * - Môi trường quang học: super.render() tạo nền trắng + viền đen khóa dung hợp
 * - Quản lý bộ nhớ: start/stop lifecycle
 */

import BinocularGameEngine, { computeCompletionRate, isCatchPassed } from './binocular_game_engine.js';

const MAX_DURATION_MS = 180000; // 3 phút
const MAX_DROPS = 60;           // 60 hạt/phiên
const ALPHA_FLOOR = 0.15;       // Sàn tương phản mắt lành (15%)
const ALPHA_CEIL = 1.0;

class CatchGame extends BinocularGameEngine {
    /**
     * Khởi tạo trò chơi Catch với cơ chế Cầu thang Thích ứng
     * Sử dụng mảng drops (thay vì particles) và paddle (thay vì catcher)
     */
    constructor() {
        super(); // Khởi tạo cha: kiểm tra anaglyphColors, tạo canvas, bind event SPA

        // --- Tên game cho EMR identification ---
        this.gameName = 'M1: Hứng hạt (Anti-suppression)';
        // Định danh cho Remote v2.1.1 (getTestId của app không đổi khi chạy game).
        this.testId = 'catch';
        this.label = 'M1: Hứng hạt';

        // --- Cấu hình điểm số và mục tiêu ---
        this.score = 0;
        this.targetScore = 30;
        this.hits = 0;
        this.misses = 0;
        this.startTime = Date.now();
        this.gameOver = false;

        // --- Giới hạn an toàn phiên ---
        this.maxDurationMs = MAX_DURATION_MS;
        this.maxDrops = MAX_DROPS;
        this.dropsSpawned = 0;
        this._endReason = null;

        // --- Cấu hình Level (gamify) ---
        this.level = 1;
        this.fallSpeedPxPerSec = 180;
        this.spawnIntervalMs = 1000;
        this.dropSizePx = 30;

        // --- Cơ chế Cầu thang Thích ứng ---
        // healthyAlpha: độ tương phản thanh hứng (mắt lành), 0.15–1.0
        this.healthyAlpha = 1.0;

        // --- Vật thể rơi ---
        this.drops = [];

        // --- Thanh hứng ---
        this.paddle = {
            x: 0,
            y: this.canvas.height - 40,
            width: 100,
            height: 20
        };

        // --- Sinh hạt theo thời gian ---
        this.lastSpawnTime = Date.now();

        // --- Điều khiển ---
        this._mouseX = this.canvas.width / 2;
        this._keyDir = 0;
        this._touchActive = false;
        this._touchOffsetY = 36; // nâng thanh hứng để ngón tay không che

        // --- Đếm ngược 3-2-1 + tạm dừng ---
        this._countdownActive = true;
        this._countdownRemaining = 3.2;
        this._countdownTotalMs = 3200;
        this._paused = false;
        this._muted = false;
        // Thời gian tạm dừng không được tính vào giới hạn 180 giây.
        this._pausedTotalMs = 0;
        this._pauseStartedAt = null;

        // --- Remote mirror: chỉ đẩy khi sự kiện rời rạc, throttle ≥ 1000ms ---
        this._lastMirrorPushAt = 0;

        // --- Chuột ---
        this.handleMouseMove = this._handleMouseMove.bind(this);
        this.canvas.addEventListener('mousemove', this.handleMouseMove);

        // --- Touch: touchstart + touchmove (passive:false) ---
        this.canvas.style.touchAction = 'none';
        this.handleTouchStart = this._handleTouchStart.bind(this);
        this.handleTouchMove = this._handleTouchMove.bind(this);
        this.handleTouchEnd = this._handleTouchEnd.bind(this);
        this.canvas.addEventListener('touchstart', this.handleTouchStart, { passive: false });
        this.canvas.addEventListener('touchmove', this.handleTouchMove, { passive: false });
        this.canvas.addEventListener('touchend', this.handleTouchEnd, { passive: false });
        this.canvas.addEventListener('touchcancel', this.handleTouchEnd, { passive: false });

        // --- Bàn phím/Remote: trái/phải theo dt, P tạm dừng, M tắt tiếng ---
        this.handleKeyDown = this._handleKeyDown.bind(this);
        this.handleKeyUp = this._handleKeyUp.bind(this);
        window.addEventListener('keydown', this.handleKeyDown);
        window.addEventListener('keyup', this.handleKeyUp);

        // --- Tự động tạm dừng khi tab bị ẩn ---
        this.handleVisibility = () => {
            if (document.hidden && this._running && !this.gameOver) this._setPaused(true);
        };
        document.addEventListener('visibilitychange', this.handleVisibility);
    }

    onResize(w, h, cx, cy) {
        if (!this.paddle) return;
        this.paddle.y = Math.max(0, h - 40 - (this._touchActive ? this._touchOffsetY : 0));
        this.paddle.x = Math.max(0, Math.min(this.paddle.x, w - this.paddle.width));
        this._mouseX = Math.max(0, Math.min(this._mouseX, w));
        this._layoutGameControls(w);
    }

    _applyLevel(level) {
        const lvl = Math.max(1, Math.min(10, parseInt(level, 10) || 1));
        // [A1] px/frame (@60fps) → px/s để đồng nhất 60Hz/144Hz
        const pxPerFrame = Math.min(7, Math.round((3 + (lvl - 1) * 0.45) * 10) / 10);
        this.fallSpeedPxPerSec = pxPerFrame * 60;
        this.paddle.width = Math.max(60, Math.round(120 - (lvl - 1) * 6.67));
        this.dropSizePx = Math.max(20, Math.round(34 - (lvl - 1) * 1.56));
        this.spawnIntervalMs = Math.max(500, 1000 - (lvl - 1) * 55);
        return lvl;
    }

    start(config = {}) {
        this.level = this._applyLevel(config && config.level);
        // [MẮT NHƯỢC THỊ] R (mặc định): nhược thị nhận kênh đỏ (mắt phải qua
        // kính). L: đảo — nhược thị nhận kênh cyan (mắt trái).
        // Nguyên tắc: mắt LÀNH luôn là bên bị giảm tín hiệu (healthyAlpha).
        this.weakEye = (config && config.weakEye === 'L') ? 'L' : 'R';
        this.weakColor = this.weakEye === 'L' ? this.colors.right : this.colors.left;
        this.healthyColor = this.weakEye === 'L' ? this.colors.left : this.colors.right;

        // Tương phản khởi đầu của mắt lành (15–100%). Cầu thang tiếp tục
        // điều chỉnh quanh giá trị này trong phiên.
        const fellow = parseInt(config && config.fellowContrast, 10);
        this.healthyAlpha = !isNaN(fellow)
            ? Math.max(ALPHA_FLOOR, Math.min(ALPHA_CEIL, fellow / 100))
            : 0.5;

        // Reset toàn bộ trạng thái phiên
        this.score = 0;
        this.hits = 0;
        this.misses = 0;
        this.drops = [];
        this.dropsSpawned = 0;
        this.gameOver = false;
        this._endReason = null;
        this.startTime = Date.now();
        this.lastSpawnTime = Date.now();
        this._mouseX = this.canvas.width / 2;
        this._keyDir = 0;
        this._paused = false;
        this._countdownActive = true;
        this._countdownRemaining = 3.2;
        this._pausedTotalMs = 0;
        this._pauseStartedAt = null;
        this._lastMirrorPushAt = 0;

        super.start();
        this.canvas.style.cursor = 'none';

        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (AC) {
                this._audioCtx = new AC();
                if (this._audioCtx.state === 'suspended') this._audioCtx.resume();
            }
        } catch (e) { /* im lặng */ }

        this._createGameControls();
        this._notifyMirror();
    }

    _createGameControls() {
        if (!this.workspaceContainer) return;
        const wrap = document.createElement('div');
        wrap.id = 'm1-game-controls';
        // Mọi thông tin/nút điều khiển nằm ở TOP; hàng dưới cùng chỉ dành cho
        // vùng chơi game (thanh hứng + hạt rơi).
        wrap.style.cssText = 'position:absolute;top:10px;right:68px;left:auto;z-index:1100;display:flex;gap:8px;';
        const mk = (id, text, label) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.id = id;
            b.setAttribute('aria-label', label);
            b.textContent = text;
            b.style.cssText = 'min-width:48px;height:44px;padding:0 12px;border-radius:22px;border:2px solid rgba(255,255,255,0.4);background:rgba(15,23,42,0.55);color:#fff;font-size:15px;font-weight:700;cursor:pointer;';
            return b;
        };
        const pauseBtn = mk('m1-pause-btn', '⏸ Tạm dừng', 'Tạm dừng bài tập');
        const muteBtn = mk('m1-mute-btn', '🔊', 'Tắt/bật âm thanh');
        pauseBtn.addEventListener('click', (e) => { e.preventDefault(); this._setPaused(!this._paused); });
        muteBtn.addEventListener('click', (e) => {
            e.preventDefault();
            this._setMuted(!this._muted);
        });
        wrap.appendChild(pauseBtn);
        wrap.appendChild(muteBtn);
        this.workspaceContainer.appendChild(wrap);
        this._controlsEl = wrap;
        this._pauseBtn = pauseBtn;
        this._muteBtn = muteBtn;
        this._layoutGameControls();
    }

    /**
     * Đặt cụm nút ở góc phải TOP, cạnh nút ✖ (trên desktop). Trên màn hẹp
     * (<720px) đặt ngay dưới cụm HUD để không đè chữ HUD góc trái — vẫn ở
     * nửa trên màn hình, tuyệt đối không vào vùng chơi game ở đáy.
     * @param {number} [w] chiều rộng canvas (mặc định đọc từ DOM)
     */
    _layoutGameControls(w) {
        const wrap = this._controlsEl;
        if (!wrap) return;
        const width = w || (this.canvas && this.canvas.clientWidth)
            || (this.workspaceContainer && this.workspaceContainer.clientWidth) || 0;
        if (width > 0 && width < 720) {
            wrap.style.top = '122px';
            wrap.style.right = '10px';
        } else {
            wrap.style.top = '10px';
            wrap.style.right = '68px';
        }
        wrap.style.left = 'auto';
    }

    _setPaused(paused) {
        if (this.gameOver) return;
        const next = !!paused;
        if (next && !this._paused && this._pauseStartedAt === null) {
            this._pauseStartedAt = Date.now();
        } else if (!next && this._paused && this._pauseStartedAt !== null) {
            this._pausedTotalMs += Date.now() - this._pauseStartedAt;
            this._pauseStartedAt = null;
        }
        this._paused = next;
        if (this._pauseBtn) this._pauseBtn.textContent = this._paused ? '▶ Tiếp tục' : '⏸ Tạm dừng';
        if (this._paused) this._keyDir = 0;
        this._notifyMirror({ immediate: true });
    }

    _setMuted(muted) {
        this._muted = !!muted;
        if (this._muteBtn) this._muteBtn.textContent = this._muted ? '🔇' : '🔊';
        this._notifyMirror({ immediate: true });
    }

    /**
     * Cập nhật vật lý, điểm số, cầu thang thích ứng.
     * @param {number} dt - Delta-time (giây)
     */
    update(dt = 0) {
        if (this.gameOver || this._paused) return;

        // 0. Đếm ngược 3-2-1 trước khi hạt bắt đầu rơi
        if (this._countdownActive) {
            this._countdownRemaining -= dt;
            if (this._countdownRemaining <= 0) {
                this._countdownActive = false;
                this.lastSpawnTime = Date.now();
                this._notifyMirror();
            }
            return;
        }

        const nowMs = Date.now();
        const pausedNowMs = (this._pauseStartedAt !== null) ? (nowMs - this._pauseStartedAt) : 0;
        const elapsed = nowMs - this.startTime - this._countdownTotalMs
            - this._pausedTotalMs - pausedNowMs;
        // 1. Giới hạn an toàn: 180 giây (điều kiện nào tới trước)
        if (elapsed >= this.maxDurationMs) {
            this._endGame('time_limit');
            return;
        }
        // 2. Đủ 60 hạt và không còn hạt nào đang rơi → kết thúc
        if (this.dropsSpawned >= this.maxDrops && this.drops.length === 0) {
            this._endGame('drop_limit');
            return;
        }
        // 3. Đạt điểm mục tiêu
        if (this.score >= this.targetScore) {
            this._endGame('target_score');
            return;
        }

        // 4. Sinh hạt mới — chặn ở maxDrops, kẹp trong [10, width−10−size]
        const now = Date.now();
        if (this.dropsSpawned < this.maxDrops && now - this.lastSpawnTime > this.spawnIntervalMs) {
            const maxX = Math.max(10, this.canvas.width - 10 - this.dropSizePx);
            const x = 10 + Math.random() * Math.max(0, maxX - 10);
            this.drops.push({
                x,
                y: -this.dropSizePx,
                width: this.dropSizePx,
                height: this.dropSizePx
            });
            this.dropsSpawned += 1;
            this.lastSpawnTime = now;
        }

        // 5. Bàn phím/Remote: di chuyển theo dt (không phụ thuộc tần số quét)
        if (this._keyDir) {
            this._mouseX = Math.max(0, Math.min(this.canvas.width, this._mouseX + this._keyDir * 720 * dt));
        }

        // 6. Thanh hứng bám theo chuột/ngón tay; nâng lên khi chạm để không bị che
        this.paddle.y = Math.max(0, this.canvas.height - 40 - (this._touchActive ? this._touchOffsetY : 0));
        this.paddle.x = Math.max(0, Math.min(this._mouseX - this.paddle.width / 2, this.canvas.width - this.paddle.width));

        // 7. Duyệt ngược mảng drops
        for (let i = this.drops.length - 1; i >= 0; i--) {
            const d = this.drops[i];
            d.y += this.fallSpeedPxPerSec * dt;

            // HỨNG TRÚNG → TĂNG tương phản mắt lành (+5%, tối đa 1.0)
            if (
                d.x < this.paddle.x + this.paddle.width &&
                d.x + d.width > this.paddle.x &&
                d.y < this.paddle.y + this.paddle.height &&
                d.y + d.height > this.paddle.y
            ) {
                this.score += 1;
                this.hits += 1;
                this._playTone(880, 'sine', 0.12);
                this.healthyAlpha = Math.min(ALPHA_CEIL, this.healthyAlpha + 0.05);
                this.drops.splice(i, 1);
                this._notifyMirror();
                continue;
            }

            // HỨNG TRƯỢT → GIẢM tương phản mắt lành (−10%, sàn 0.15)
            if (d.y > this.canvas.height) {
                this.score = Math.max(0, this.score - 1);
                this.misses += 1;
                this._playTone(160, 'square', 0.18);
                this.healthyAlpha = Math.max(ALPHA_FLOOR, this.healthyAlpha - 0.10);
                this.drops.splice(i, 1);
                this._notifyMirror();
            }
        }
    }

    /**
     * Kết thúc phiên: đóng gói metrics → finishSession → Global Result Modal.
     * Không tự dựng overlay; chỉ dùng #global-result-modal.
     */
    _endGame(reason = 'complete') {
        if (this.gameOver) return;
        this.gameOver = true;
        this._endReason = reason;

        const totalAttempts = this.hits + this.misses;
        const completionRate = computeCompletionRate(this.hits, this.misses);
        const passed = isCatchPassed(completionRate);

        // Mở khóa Level kế tiếp nếu ĐẠT và đang ở Level cao nhất đã mở
        const maxLevel = (typeof window.getTherapyMaxLevel === 'function')
            ? window.getTherapyMaxLevel('M1')
            : (parseInt(localStorage.getItem('vision-therapy-m1-max-level') || '1', 10) || 1);
        let unlockedNew = false;
        if (passed && this.level >= maxLevel && this.level < 10) {
            if (typeof window.setTherapyMaxLevel === 'function') {
                window.setTherapyMaxLevel('M1', this.level + 1);
            } else {
                localStorage.setItem('vision-therapy-m1-max-level', String(this.level + 1));
            }
            unlockedNew = true;
        }
        const graduated = passed && this.level >= 10;

        // Đồng bộ sessionMetrics TRƯỚC khi finishSession/EMR
        this.sessionMetrics.score = this.score;
        this.sessionMetrics.hits = this.hits;
        this.sessionMetrics.misses = this.misses;
        this.sessionMetrics.level = this.level;
        this.sessionMetrics.customData = {
            weakEye: this.weakEye || 'R',
            level: this.level,
            completionRate,
            passed,
            finalAlpha: this.healthyAlpha,
            hits: this.hits,
            misses: this.misses,
            totalAttempts,
            nextLevelUnlocked: unlockedNew,
            graduated,
            endReason: reason,
            interrupted: false
        };
        // Bắt buộc đẩy ngay: nếu vừa hit/miss trong <1000ms, throttle sẽ nuốt
        // mất gameOver:true và điện thoại kẹt "Đang chơi".
        this._notifyMirror({ immediate: true });
        this.finishSession();

        this.canvas.style.cursor = 'default';
        this.stop();

        // Nếu không có phiên khám (hiếm — Lobby đã chặn), không để màn trắng
        if (!window.__currentExam) {
            if (typeof window.showGlobalToast === 'function') {
                window.showGlobalToast('Chưa mở phiên khám — kết quả M1 không được lưu.', 'warning');
            }
            if (typeof window.closeTherapyModule === 'function') window.closeTherapyModule();
            return;
        }

        // Lưới an toàn: nếu vì lý do nào đó Global Result Modal không mở được
        // (lỗi lưu EMR/quota), trả người bệnh về Lobby thay vì kẹt nền trắng.
        // Chỉ đóng khi phiên này vẫn là currentGame: tránh timer cũ đóng nhầm
        // phiên M1 mới vừa khởi động sau khi người dùng đóng modal kết quả.
        setTimeout(() => {
            if (!window.therapeuticMenu || window.therapeuticMenu.currentGame !== this) return;
            const modal = document.getElementById('global-result-modal');
            if (!modal || modal.style.display !== 'flex') {
                if (typeof window.closeTherapyModule === 'function') window.closeTherapyModule();
            }
        }, 700);
    }

    /**
     * Thời gian chơi thực tế (đã trừ đếm ngược + các lần tạm dừng), khớp
     * công thức trong update() — dùng cho mirror Remote.
     * @returns {number} mili giây, kẹp trong [0, maxDurationMs]
     */
    _elapsedMs() {
        const now = Date.now();
        const pausedNow = (this._pauseStartedAt !== null) ? (now - this._pauseStartedAt) : 0;
        const elapsed = now - this.startTime - this._countdownTotalMs
            - this._pausedTotalMs - pausedNow;
        return Math.max(0, Math.min(elapsed, this.maxDurationMs));
    }

    // ================================================================
    //  Remote v2.1.1 — bảng giám sát & 3 nút điều khiển (KHÔNG kéo paddle)
    // ================================================================

    /** Trạng thái công khai cho Remote — KHÔNG chứa PHI. */
    getMirrorState() {
        return {
            testId: this.testId || 'catch',
            label: this.label || 'M1: Hứng hạt',
            level: this.level,
            weakEye: this.weakEye || 'R',
            score: this.score,
            targetScore: this.targetScore,
            hits: this.hits,
            misses: this.misses,
            completionRate: computeCompletionRate(this.hits, this.misses),
            healthyContrastPct: Math.round(this.healthyAlpha * 100),
            dropsSpawned: this.dropsSpawned,
            maxDrops: this.maxDrops,
            elapsedSec: Math.floor(this._elapsedMs() / 1000),
            maxDurationSec: Math.round(this.maxDurationMs / 1000),
            paused: !!this._paused,
            countdownActive: !!this._countdownActive,
            muted: !!this._muted,
            gameOver: !!this.gameOver,
        };
    }

    /**
     * Thực thi lệnh chuyên biệt M1 từ Remote.
     * @param {{type:string, payload?:Object}} cmd
     * @returns {{ok:boolean, message?:string}}
     */
    handleRemoteCommand(cmd) {
        const type = cmd && cmd.type;
        switch (type) {
            case 'PAUSE': {
                if (this.gameOver) return { ok: false, message: 'Bài tập đã kết thúc' };
                this._setPaused(!this._paused);
                return { ok: true, message: this._paused ? 'Đã tạm dừng' : 'Đã tiếp tục' };
            }
            case 'MUTE': {
                if (this.gameOver) return { ok: false, message: 'Bài tập đã kết thúc' };
                this._setMuted(!this._muted);
                return { ok: true, message: this._muted ? 'Đã tắt âm thanh' : 'Đã bật âm thanh' };
            }
            case 'STOP_AND_SAVE': {
                if (this.gameOver) return { ok: false, message: 'Bài tập đã kết thúc' };
                // Dùng đúng đường kết thúc sẵn có: đóng gói metrics → finishSession
                // → Global Result Modal + EMR; không có đường lưu thứ hai.
                this._endGame('remote_stop');
                return { ok: true, message: 'Đã dừng và lưu bài tập' };
            }
            default:
                return { ok: false, message: 'Lệnh không hỗ trợ' };
        }
    }

    /**
     * Đẩy mirror sang Host. CHỈ gọi ở sự kiện rời rạc (hit/miss/pause/mute/end),
     * throttle ≥ 1000ms — tuyệt đối không gọi trong update/render mỗi khung hình.
     */
    _notifyMirror(opts = {}) {
        const now = Date.now();
        if (!opts.immediate && now - this._lastMirrorPushAt < 1000) return;
        this._lastMirrorPushAt = now;
        try {
            if (typeof window !== 'undefined' && window.__remoteHost &&
                typeof window.__remoteHost.publishMirror === 'function') {
                window.__remoteHost.publishMirror(this.getMirrorState());
            }
        } catch (e) { /* Remote là tuỳ chọn — không được phá luồng tập */ }
    }

    /**
     * Ngắt giữa chừng (nút ✖ / ESC / chuyển workspace): đóng gói ĐẦY ĐỦ
     * sessionMetrics trước khi engine bắn EMR interrupted.
     */
    _finishInterrupted() {
        if (this.sessionMetrics) {
            const completionRate = computeCompletionRate(this.hits || 0, this.misses || 0);
            this.sessionMetrics.score = this.score || 0;
            this.sessionMetrics.hits = this.hits || 0;
            this.sessionMetrics.misses = this.misses || 0;
            this.sessionMetrics.level = this.level || 1;
            this.sessionMetrics.customData = {
                weakEye: this.weakEye || 'R',
                level: this.level || 1,
                completionRate,
                passed: false,
                finalAlpha: this.healthyAlpha,
                hits: this.hits || 0,
                misses: this.misses || 0,
                totalAttempts: (this.hits || 0) + (this.misses || 0),
                nextLevelUnlocked: false,
                graduated: false,
                endReason: 'interrupted',
                interrupted: true
            };
        }
        super._finishInterrupted();
    }

    // _requestExit(): dùng chung từ BinocularGameEngine (đã xử lý non-fullscreen).

    _handleMouseMove(e) {
        const rect = this.canvas.getBoundingClientRect();
        this._mouseX = e.clientX - rect.left;
    }

    _handleTouchStart(e) {
        if (e.touches.length === 0) return;
        e.preventDefault();
        this._touchActive = true;
        const rect = this.canvas.getBoundingClientRect();
        this._mouseX = e.touches[0].clientX - rect.left;
    }

    _handleTouchMove(e) {
        if (e.touches.length === 0) return;
        // passive:false + preventDefault: chặn cuộn/zoom khi đang hứng hạt
        e.preventDefault();
        this._touchActive = true;
        const rect = this.canvas.getBoundingClientRect();
        this._mouseX = e.touches[0].clientX - rect.left;
    }

    _handleTouchEnd(e) {
        if (e && e.cancelable) e.preventDefault();
        this._touchActive = false;
    }

    _handleKeyDown(e) {
        if (e.repeat) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            this._keyDir = e.key === 'ArrowLeft' ? -1 : 1;
        } else if (e.key === 'p' || e.key === 'P') {
            e.preventDefault();
            this._setPaused(!this._paused);
        } else if (e.key === 'm' || e.key === 'M') {
            this._setMuted(!this._muted);
        }
    }

    _handleKeyUp(e) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this._keyDir = 0;
    }

    _playTone(freq, type, duration) {
        if (this._muted) return;
        try {
            if (!this._audioCtx) {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return;
                this._audioCtx = new AC();
            }
            const ctx = this._audioCtx;
            if (ctx.state === 'suspended') ctx.resume();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = type;
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.0001, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + duration + 0.02);
        } catch (e) { /* im lặng nếu trình duyệt chặn audio */ }
    }

    render() {
        // A. Môi trường quang học an toàn (nền trắng + viền đen)
        super.render();
        const ctx = this.ctx;
        ctx.globalCompositeOperation = 'source-over';

        // ============================================
        // HUD — góc trái, không bị nút thoát (góc phải) đè
        // ============================================
        ctx.globalAlpha = 1.0;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 22px Arial, sans-serif';
        ctx.fillText(`Điểm số: ${this.score} / ${this.targetScore} | Level ${this.level}`, 15, 18);

        // Nhãn mắt tập rõ ràng: OD = mắt phải, OS = mắt trái
        const eyeLabel = this.weakEye === 'L' ? 'OS (Mắt trái)' : 'OD (Mắt phải)';
        ctx.font = 'bold 20px Arial, sans-serif';
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText(`Mắt tập (nhược thị): ${eyeLabel}`, 15, 48);

        // Tương phản mắt lành — reset fillStyle/font trước khi vẽ
        const contrastPercent = Math.round(this.healthyAlpha * 100);
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 20px Arial, sans-serif';
        ctx.fillText(`Tương phản mắt lành: ${contrastPercent}%`, 15, 76);

        // Gợi ý điều khiển — đưa lên TOP (dưới cụm HUD), không để chữ ở hàng
        // dưới cùng vì đó là vùng chơi game (thanh hứng + hạt rơi).
        ctx.fillStyle = 'rgba(120,120,120,0.8)';
        ctx.font = '12px Arial';
        ctx.fillText('ESC để thoát toàn màn hình · ← → di chuyển · P tạm dừng', 15, 102);

        // A11y + kiểm thử: mô tả HUD đang hiển thị trên canvas.
        const hudLabel = `Điểm số: ${this.score} / ${this.targetScore}; Level ${this.level}; `
            + `Mắt tập (nhược thị): ${eyeLabel}; Tương phản mắt lành: ${contrastPercent}%`;
        if (this.canvas.getAttribute('aria-label') !== hudLabel) {
            this.canvas.setAttribute('aria-label', hudLabel);
        }

        // ============================================
        // ĐẾM NGƯỢC 3-2-1
        // ============================================
        if (this._countdownActive) {
            const num = Math.max(1, Math.ceil(this._countdownRemaining));
            ctx.globalAlpha = 1.0;
            ctx.fillStyle = 'rgba(255,255,255,0.88)';
            ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            ctx.fillStyle = '#0f172a';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = 'bold 120px Arial, sans-serif';
            ctx.fillText(String(num), this.canvas.width / 2, this.canvas.height / 2);
            ctx.font = 'bold 24px Arial, sans-serif';
            ctx.fillText('Sẵn sàng hứng hạt…', this.canvas.width / 2, this.canvas.height / 2 + 92);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        }

        // ============================================
        // HẠT RƠI = MẮT NHƯỢC THỊ (alpha cố định 1.0)
        // ============================================
        ctx.globalAlpha = 1.0;
        ctx.fillStyle = this.weakColor || this.colors.left;
        for (const d of this.drops) {
            ctx.fillRect(d.x, d.y, d.width, d.height);
        }

        // ============================================
        // THANH HỨNG = MẮT LÀNH (healthyAlpha)
        // ============================================
        ctx.globalAlpha = this.healthyAlpha;
        ctx.fillStyle = this.healthyColor || this.colors.right;
        ctx.fillRect(this.paddle.x, this.paddle.y, this.paddle.width, this.paddle.height);

        // ============================================
        // LỚP TẠM DỪNG
        // ============================================
        if (this._paused) {
            ctx.globalAlpha = 1.0;
            ctx.fillStyle = 'rgba(15,23,42,0.82)';
            ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = 'bold 44px Arial, sans-serif';
            ctx.fillText('TẠM DỪNG', this.canvas.width / 2, this.canvas.height / 2 - 16);
            ctx.font = '20px Arial, sans-serif';
            ctx.fillText('Nhấn P hoặc nút “Tiếp tục” để chơi tiếp', this.canvas.width / 2, this.canvas.height / 2 + 36);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        }
    }

    stop() {
        if (this.canvas) {
            this.canvas.style.cursor = 'default';
            this.canvas.removeEventListener('mousemove', this.handleMouseMove);
            this.canvas.removeEventListener('touchstart', this.handleTouchStart);
            this.canvas.removeEventListener('touchmove', this.handleTouchMove);
            this.canvas.removeEventListener('touchend', this.handleTouchEnd);
            this.canvas.removeEventListener('touchcancel', this.handleTouchEnd);
        }
        window.removeEventListener('keydown', this.handleKeyDown);
        window.removeEventListener('keyup', this.handleKeyUp);
        document.removeEventListener('visibilitychange', this.handleVisibility);

        if (this._controlsEl && this._controlsEl.parentNode) {
            this._controlsEl.parentNode.removeChild(this._controlsEl);
        }
        this._controlsEl = null;
        this._pauseBtn = null;
        this._muteBtn = null;

        // Đóng AudioContext để giải phóng tài nguyên
        if (this._audioCtx) {
            try { this._audioCtx.close(); } catch (e) { /* ignore */ }
            this._audioCtx = null;
        }

        super.stop();
    }
}

// Xuất module cho ES Module import
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { CatchGame };
}

export default CatchGame;
