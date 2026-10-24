/**
 * Module 2: Shape Alignment Game (Khớp khung - MFBF - Monocular Fixation Binocular Fusion)
 *
 * Trò chơi huấn luyện định thị Fovea và chống nhiễu đám đông (Crowding):
 * - Target Shape (Left Eye/Cyan): Khung rỗng tĩnh, viền dày, kích thước theo Level
 * - Player Shape (Right Eye/Red): Khối đặc động, kích thước bằng target, di chuyển theo chuột
 * - Mục tiêu: Kéo khối vào khung và GIỮ YÊN đủ Hold Time để khớp khung thành công
 * - Mỗi phiên chơi 1 Level: PHẢI khớp khung 5 lần LIÊN TIẾP (không trượt giữa chừng
 *   trong lúc đang đếm ngược Hold Time) để qua màn và mở khóa Level kế tiếp.
 *
 * Bảng độ khó 10 mức (M2_LEVELS):
 * - sizePx    : Kích thước khung & khối (To 20% màn hình → Siêu nhỏ 20px)
 * - holdTimeMs: Thời gian duy trì giữ yên (1s → 3s)
 * - noise     : Độ nhiễu nền (0 = trơn, 1 = vài đốm, 2 = đốm nhấp nháy rải màn, 3 = "rừng" nhiễu động)
 */

import BinocularGameEngine from './binocular_game_engine.js';

// ============================================================
// BẢNG ĐỘ KHÓ 10 MỨC (M2)
// [A4] sizeDeg: Kích thước khung & khối theo GÓC THỊ GIÁC tuyệt đối (°)
// — quy đổi sang px thực tế bằng this.arcsecToPixels() của Engine theo
// hiệu chuẩn màn hình, thay cho kích thước cứng px (trôi tỷ lệ vật lý).
// ============================================================
const M2_LEVELS = [
    { level: 1,  sizeDeg: 5.4, holdTimeMs: 1000, noise: 0 },
    { level: 2,  sizeDeg: 4.8, holdTimeMs: 1000, noise: 0 },
    { level: 3,  sizeDeg: 4.2, holdTimeMs: 1000, noise: 0 },
    { level: 4,  sizeDeg: 3.3, holdTimeMs: 2000, noise: 1 },
    { level: 5,  sizeDeg: 2.7, holdTimeMs: 2000, noise: 1 },
    { level: 6,  sizeDeg: 2.1, holdTimeMs: 2000, noise: 1 },
    { level: 7,  sizeDeg: 1.5, holdTimeMs: 3000, noise: 2 },
    { level: 8,  sizeDeg: 1.2, holdTimeMs: 3000, noise: 2 },
    { level: 9,  sizeDeg: 0.9, holdTimeMs: 3000, noise: 2 },
    { level: 10, sizeDeg: 0.6, holdTimeMs: 3000, noise: 3 }
];

const M2_NOISE_LABELS = ['Trơn', 'Vài đốm nhiễu', 'Nhiễu động rải màn', 'Rừng nhiễu động'];
const M2_PASS_STREAK = 5;    // Số lần khớp khung LIÊN TIẾP để qua màn
const M2_MAX_ATTEMPTS = 15;  // Tối đa số lần khớp trong 1 phiên (quá = CHƯA ĐẠT)

class ShapeAlignmentGame extends BinocularGameEngine {
    /**
     * Khởi tạo trò chơi Shape Alignment
     * Thiết lập trạng thái game, vị trí ban đầu, và event SPA
     */
    constructor() {
        super(); // Khởi tạo cha: kiểm tra anaglyphColors, tạo canvas, bind event SPA

        // --- Tên game cho EMR identification ---
        this.gameName = 'M2: Khớp khung (Flat Fusion)';

        // --- Trạng thái cấp độ (đọc từ Lobby qua config) ---
        this.level = 1;
        // [A4] Kích thước khung/khối (px THỰC TẾ từ góc thị giác theo hiệu chuẩn)
        this.sizePx = Math.max(12, Math.round(this.arcsecToPixels(4.2 * 3600) || 140));
        this.holdTimeMs = 1000;   // Thời gian giữ yên để khớp khung (ms)
        this.noise = 0;           // Mức nhiễu nền (0..3)

        // --- Trạng thái phiên ---
        this.streak = 0;          // Số lần khớp liên tiếp hiện tại
        this.attempts = 0;        // Tổng số lần khớp đã thực hiện (giới hạn phiên)
        this.healthyAlpha = 0.3;  // Tương phản khởi đầu của mắt lành (khối kéo)
        this.state = 'PLAYING';   // 'PLAYING' | 'ENDED'
        this.alignState = 'SEEKING'; // 'SEEKING' (chưa vào khung) | 'HOLDING' (đang đếm giữ)
        this.holdStart = 0;       // timestamp bắt đầu hold
        this._boardStart = performance.now(); // timestamp bắt đầu bàn hiện tại (giới hạn 1 phút/bàn)

        // --- Vị trí ---
        this.targetPos = { x: this.canvas.width / 2, y: this.canvas.height / 2 };
        this.playerPos = { x: this.canvas.width / 2 + 100, y: this.canvas.height / 2 + 100 };

        // --- Con trỏ chuột ẩn ---
        this.canvas.style.cursor = 'none';

        // --- Sự kiện chuột: Điều khiển Player Position ---
        this._handleMouseMove = this._handleMouseMove.bind(this);
        this.canvas.addEventListener('mousemove', this._handleMouseMove);
    }

    /**
     * Bắt đầu phiên ở 1 Level do Lobby truyền vào
     * @param {Object} config - { level }
     */
    start(config = {}) {
        this.level = this._applyLevel(config && config.level);
        // [MẮT NHƯỢC THỊ] R (mặc định) = hành vi cũ: khung đích kênh đỏ
        // (mắt phải). L = đảo: khung đích kênh cyan (mắt trái), khối kéo đổi bên.
        this.weakEye = (config && config.weakEye === 'L') ? 'L' : 'R';
        this.weakColor = this.weakEye === 'L' ? this.colors.right : this.colors.left;
        this.healthyColor = this.weakEye === 'L' ? this.colors.left : this.colors.right;
        // Tương phản mắt lành (khối kéo) — mặc định 30% theo phác đồ chống ức chế.
        const fellow = parseInt(config && config.fellowContrast, 10);
        this.healthyAlpha = !isNaN(fellow) ? Math.max(0.15, Math.min(1.0, fellow / 100)) : 0.3;
        this._randomizeTargetPosition();
        super.start();
        this.canvas.style.cursor = 'none';

        // Khởi tạo AudioContext sớm (sau cử chỉ click của người dùng) để
        // âm thanh phản hồi Khớp thành công / Trượt hoạt động ngay từ đầu phiên
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (AC) {
                this._audioCtx = new AC();
                if (this._audioCtx.state === 'suspended') this._audioCtx.resume();
            }
        } catch (e) { /* im lặng */ }
    }

    /**
     * Ánh xạ Level → cấu hình bảng M2_LEVELS
     * [A4] sizeDeg (góc thị giác) → px thực tế bằng arcsecToPixels của Engine
     * @param {number|string} level
     * @returns {number} Level hợp lệ (clamp 1..10)
     */
    _applyLevel(level) {
        const lvl = Math.max(1, Math.min(10, parseInt(level, 10) || 1));
        const cfg = M2_LEVELS.find(l => l.level === lvl) || M2_LEVELS[0];
        this.sizePx = Math.max(12, Math.round(this.arcsecToPixels(cfg.sizeDeg * 3600)));
        this.holdTimeMs = cfg.holdTimeMs;
        this.noise = cfg.noise;
        return lvl;
    }

    /**
     * Xử lý sự kiện di chuyển chuột → cập nhật playerPos (tâm chuột)
     * @param {MouseEvent} e
     */
    _handleMouseMove(e) {
        const rect = this.canvas.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        this.playerPos.x = mouseX;
        this.playerPos.y = mouseY;
    }

    /**
     * Random vị trí target trong canvas (giữ margin an toàn 80px từ mép)
     */
    _randomizeTargetPosition() {
        const margin = 80;
        this.targetPos.x = margin + Math.random() * (this.canvas.width - margin * 2);
        this.targetPos.y = margin + Math.random() * (this.canvas.height - margin * 2);
        // Reset trạng thái khớp của bàn mới
        this.alignState = 'SEEKING';
        this.holdStart = 0;
        this._boardStart = performance.now(); // Reset đồng hồ 1 phút/bàn
    }

    /**
     * Tính khoảng cách Euclidean giữa playerPos và targetPos
     * @returns {number} Khoảng cách vector giữa hai tâm
     */
    _euclideanDistance() {
        const dx = this.targetPos.x - this.playerPos.x;
        const dy = this.targetPos.y - this.playerPos.y;
        return Math.sqrt(dx * dx + dy * dy);
    }

    /**
     * Cập nhật logic §ước khớp khung & cơ chế Hold Time
     * - SEEKING → (player vào trong khung) → HOLDING, bắt đầu đếm giữ
     * - HOLDING → đủ holdTimeMs → khớp khung THÀNH CÔNG (streak++),
     *             sinh khung mới; chưa đủ mà ra ngoài → TRƯỢT (streak = 0)
     */
    update() {
        if (this.state !== 'PLAYING') return;

        // Giới hạn thời gian tối đa 1 phút mỗi bàn: quá hạn = TRƯỢT (gãy chuỗi),
        // sang bàn mới — tránh trẻ kẹt vô hạn ở 1 bàn khó.
        if (performance.now() - this._boardStart > 60000) {
            this.streak = 0;
            this._playTone(160, 'square', 0.18); // Buzzer (hết giờ bàn)
            this._randomizeTargetPosition();
            return;
        }

        const dist = this._euclideanDistance();
        // Dung hợp (Fusion Lock): Sai số tâm tối đa 5 pixel
        const inTarget = dist <= 5;

        if (inTarget) {
            if (this.alignState === 'SEEKING') {
                // Bắt đầu đếm giữ
                this.alignState = 'HOLDING';
                this.holdStart = performance.now();
            } else if (this.alignState === 'HOLDING') {
                // Kiểm tra đủ Hold Time → Khớp khung thành công
                if (performance.now() - this.holdStart >= this.holdTimeMs) {
                    this._onAlignComplete();
                }
            }
        } else {
            if (this.alignState === 'HOLDING') {
                // TRƯỢT giữa chừng lúc đang đếm ngược Hold → phá vỡ chuỗi liên tiếp
                this.streak = 0;
                this._playTone(160, 'square', 0.18); // Buzzer (trượt khi đang giữ) — pitch thấp
            }
            this.alignState = 'SEEKING';
            this.holdStart = 0;

            // Giới hạn thời gian mỗi bàn: phải khớp được trong 30s?
            // (Không giới hạn — chờ trẻ từ từ kiểm soát chuột)
        }
    }

    /**
     * Xử lý khi 1 lần khớp khung thành công
     * @private
     */
    _onAlignComplete() {
        this.streak += 1;
        this.attempts += 1;
        this._playTone(880, 'sine', 0.12); // Ting (khớp khung thành công) — pitch cao

        // Đạt 5 lần liên tiếp → QUA MÀN
        if (this.streak >= M2_PASS_STREAK) {
            this._endGame(true);
            return;
        }

        // Quá số lần khớp tối đa trong 1 phiên mà chưa đủ chuỗi → CHƯA ĐẠT
        if (this.attempts >= M2_MAX_ATTEMPTS) {
            this._endGame(false);
            return;
        }

        // Sang bàn mới (khung mới ở vị trí ngẫu nhiên)
        this._randomizeTargetPosition();
    }

    /**
     * Phát âm thanh phản hồi (ting / buzzer) qua WebAudio
     * @param {number} freq - Tần số (Hz)
     * @param {string} type - Dạng sóng ('sine' | 'square')
     * @param {number} duration - Thời lượng (giây)
     */
    _playTone(freq, type, duration) {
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
        } catch (e) {
            // Im lặng nếu trình duyệt chặn audio
        }
    }

    /**
     * Render đồ họa trò chơi
     * Áp dụng Crowding Effect: Target khung rỗng + 4 vạch nhiễu + Player khối đặc + Đốm nhiễu nền
     */
    render() {
        // Bắt buộc gọi super.render() ở dòng đầu
        super.render();
        const ctx = this.ctx;
        ctx.globalCompositeOperation = 'source-over';

        const targetSize = this.sizePx;
        const playerSize = Math.max(8, targetSize - 8); // Player nhỏ hơn 8px để lọt khít
        const gap = Math.max(4, this.sizePx * 0.15);
        const barThickness = Math.max(3, targetSize * 0.06);

        const now = performance.now();
        const progress = this.alignState === 'HOLDING'
            ? Math.min(1, (now - this.holdStart) / this.holdTimeMs)
            : 0;

        // --- A. Vẽ Đốm nhiễu nền (Crowding Noise) theo mức noise ---
        if (this.noise > 0) {
            const count = this.noise === 1 ? 6 : this.noise === 2 ? 16 : 28;
            const blinkSpeed = this.noise >= 2 ? 4 : 0.8;
            for (let i = 0; i < count; i++) {
                // Vị trí ngẫu nhiên ổn định theo seed i (không nhảy múa vị trí)
                const seed = (i * 7919) % 997;
                const nx = ((seed * 73) % (this.canvas.width - 40)) + 20;
                const ny = ((seed * 37 + i * 13) % (this.canvas.height - 40)) + 20;
                // Nhấp nháy: alpha dao động theo thời gian (nhiễu ĐỘNG)
                const alpha = this.noise === 1
                    ? 0.12
                    : 0.12 + 0.28 * (0.5 + 0.5 * Math.sin(now / 1000 * blinkSpeed + i * 1.7));
                ctx.fillStyle = `rgba(100, 100, 100, ${alpha.toFixed(3)})`;
                const dotR = this.noise === 1 ? 3 : (this.noise === 2 ? 4 : 5);
                ctx.beginPath();
                ctx.arc(nx, ny, dotR, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // --- B. Vẽ Text HUD ---
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 18px Arial, sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText(`Level ${this.level}/10 | Chuỗi khớp: ${this.streak}/${M2_PASS_STREAK} | Lần khớp: ${this.attempts}/${M2_MAX_ATTEMPTS}`, 15, 15);

        // Thanh tiến trình hold
        const barWidth = 200;
        const barHeight = 14;
        const barX = 15;
        const barY = 42;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.15)';
        ctx.fillRect(barX, barY, barWidth, barHeight);
        ctx.fillStyle = '#00AA00';
        ctx.fillRect(barX, barY, barWidth * progress, barHeight);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1;
        ctx.strokeRect(barX, barY, barWidth, barHeight);
        ctx.fillStyle = '#000000';
        ctx.font = '12px Arial, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${Math.floor(progress * 100)}%`, barX + barWidth / 2 - 10, barY + barHeight / 2);

        // Cấu hình Level đang chơi
        ctx.fillStyle = '#334155';
        ctx.font = '12px Arial, sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText(`Khung ${targetSize}px | Giữ ${(this.holdTimeMs / 1000).toFixed(1)}s | Nền: ${M2_NOISE_LABELS[this.noise] || 'Trơn'}`, 15, 66);
        ctx.fillText(`Tương phản mắt lành: ${Math.round(this.healthyAlpha * 100)}%`, 15, 84);

        // Hướng dẫn ESC mờ ở góc phải
        ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
        ctx.font = '14px Arial, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText('[ESC] Thoát', this.canvas.width - 15, 15);
        ctx.textAlign = 'left'; // Reset
        ctx.textBaseline = 'alphabetic';

        // --- C. Vẽ Mắt Nhược thị (Target & Flanking Bars) ---
        // Target + thanh nhiễu = mắt NHƯỢC THỊ (kênh theo lựa chọn lobby).
        ctx.strokeStyle = this.weakColor || this.colors.left;
        ctx.fillStyle = this.weakColor || this.colors.left;
        ctx.lineWidth = Math.max(3, targetSize * 0.05);

        // Tọa độ tâm Target
        const tx = this.targetPos.x;
        const ty = this.targetPos.y;

        // Vẽ Target (Khung rỗng) với cạnh targetSize, tại tâm this.targetPos
        ctx.strokeRect(tx - targetSize / 2, ty - targetSize / 2, targetSize, targetSize);

        // Vẽ 4 Thanh nhiễu (Crowding Bars)
        ctx.fillRect(tx - targetSize / 2, ty - targetSize / 2 - gap - barThickness, targetSize, barThickness);
        ctx.fillRect(tx - targetSize / 2, ty + targetSize / 2 + gap, targetSize, barThickness);
        ctx.fillRect(tx - targetSize / 2 - gap - barThickness, ty - targetSize / 2, barThickness, targetSize);
        ctx.fillRect(tx + targetSize / 2 + gap, ty - targetSize / 2, barThickness, targetSize);

        // --- D. Vẽ Mắt Lành (Player) ---
        // Player (khối kéo) = mắt LÀNH (kênh còn lại).
        // globalAlpha giảm theo slider "Tương phản mắt lành" để phá ức chế.
        ctx.globalAlpha = this.healthyAlpha;
        ctx.fillStyle = this.healthyColor || this.colors.right;
        const px = this.playerPos.x - playerSize / 2;
        const py = this.playerPos.y - playerSize / 2;
        ctx.fillRect(px, py, playerSize, playerSize);
        ctx.globalAlpha = 1.0;
    }

    /**
     * Kết thúc phiên (qua màn hoặc hết giới hạn lượt)
     * @param {boolean} passed - Đạt 5 lần liên tiếp?
     * @private
     */
    _endGame(passed) {
        this.state = 'ENDED';

        // Mở khóa Level kế tiếp nếu QUA MÀN và chưa phải Level tối đa
        // [FIX LEVEL] Đọc/ghi theo từng bệnh nhân (helper trong therapeutic_menu_controller)
        const maxLevel = (typeof window.getTherapyMaxLevel === 'function')
            ? window.getTherapyMaxLevel('M2')
            : (parseInt(localStorage.getItem('vision-therapy-m2-max-level') || '1', 10) || 1);
        let unlockedNew = false;
        if (passed && this.level >= maxLevel && this.level < 10) {
            if (typeof window.setTherapyMaxLevel === 'function') {
                window.setTherapyMaxLevel('M2', this.level + 1);
            } else {
                localStorage.setItem('vision-therapy-m2-max-level', String(this.level + 1));
            }
            unlockedNew = true;
        }
        // [TỐT NGHIỆP L10] Đồng bộ M4: vượt qua Level 10 = tốt nghiệp module
        const graduated = passed && this.level >= 10;

        // Quy đổi kích thước → Góc thị giác (Visual Angle - Độ)
        const visualAngleDeg = this.pixelsToVisualAngle(this.sizePx);

        // Đóng gói sessionMetrics trước khi stop
        this.sessionMetrics.level = this.level;
        this.sessionMetrics.customData = {
            weakEye: this.weakEye || 'R',
            level: this.level,
            passed: passed,
            streak: this.streak,
            attempts: this.attempts,
            sizePx: this.sizePx,
            holdTimeMs: this.holdTimeMs,
            noiseLevel: this.noise,
            fellowContrast: Math.round(this.healthyAlpha * 100),
            visualAngleDeg: visualAngleDeg,
            nextLevelUnlocked: unlockedNew,
            graduated: graduated
        };
        this.finishSession();

        this.canvas.style.cursor = 'default';
        this.stop();

        const overlayId = 'shape-alignment-end-overlay';
        const oldOverlay = document.getElementById(overlayId);
        if (oldOverlay) oldOverlay.remove();

        const evalColor = passed ? '#34d399' : '#f87171';
        const evalText = passed
            ? (graduated
                ? '🏆 TỐT NGHIỆP — Bạn đã chinh phục toàn bộ 10 Level!'
                : (unlockedNew ? `🏆 QUA MÀN — Đã mở khóa Level ${this.level + 1}!` : '🏆 QUA MÀN — Chuỗi khớp hoàn hảo!'))
            : 'CHƯA ĐẠT — Chưa đủ 5 lần khớp LIÊN TIẾP (trượt làm gãy chuỗi). Hãy thử lại!';

        const overlay = document.createElement('div');
        overlay.id = overlayId;
        overlay.style.cssText = 'position:fixed; inset:0; z-index:2147483001; background:rgba(15,23,42,0.95); display:flex; align-items:center; justify-content:safe center; flex-direction:column; color:white; text-align:center; padding:40px; overflow-y:auto;';

        overlay.innerHTML = `
            <h1 style="font-size: 26px; color: ${evalColor}; margin: 0 0 20px 0;">
                ${passed ? 'BÁO CÁO LÂM SÀNG: QUA MÀN' : 'BÁO CÁO LÂM SÀNG: HOÀN THÀNH PHIÊN TẬP'}
            </h1>

            <div style="width: 92%; max-width: 620px; background: #1e293b; border-radius: 12px; padding: 14px 22px; margin: 0 auto 20px auto; box-sizing: border-box; text-align: left;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 10px 0; border-bottom: 1px dashed rgba(148, 163, 184, 0.25);"><span style="font-size: 15px; color: #94a3b8;">⭐ Cấp độ đã chinh phục</span><span style="font-size: 17px; font-weight: bold; color: #fbbf24; white-space: nowrap;">Level ${this.level}/10</span></div>
<div style="display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 10px 0; border-bottom: 1px dashed rgba(148, 163, 184, 0.25);"><span style="font-size: 15px; color: #94a3b8;">🔗 Chuỗi khớp</span><span style="font-size: 17px; font-weight: bold; color: #22d3ee; white-space: nowrap;">${this.streak}/${M2_PASS_STREAK} lần liên tiếp</span></div>
<div style="display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 10px 0; border-bottom: 1px dashed rgba(148, 163, 184, 0.25);"><span style="font-size: 15px; color: #94a3b8;">🎯 Tổng lần khớp</span><span style="font-size: 17px; font-weight: bold; color: #e2e8f0; white-space: nowrap;">${this.attempts}/${M2_MAX_ATTEMPTS}</span></div>
<div style="display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 10px 0; border-bottom: 1px dashed rgba(148, 163, 184, 0.25);"><span style="font-size: 15px; color: #94a3b8;">⚙️ Cấu hình</span><span style="font-size: 17px; font-weight: bold; color: #94a3b8; white-space: nowrap;">Khung ${this.sizePx}px · Giữ ${(this.holdTimeMs / 1000).toFixed(1)}s · Nền: ${M2_NOISE_LABELS[this.noise] || 'Trơn'}</span></div>
<div style="display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 10px 0; border-bottom: 1px dashed rgba(148, 163, 184, 0.25);"><span style="font-size: 15px; color: #94a3b8;">📐 Góc thị giác Foveal</span><span style="font-size: 17px; font-weight: bold; color: #fbbf24; white-space: nowrap;">${visualAngleDeg.toFixed(2)}°</span></div>
            </div>

            <p style="font-size: 17px; color: ${evalColor}; margin: 0 0 20px 0; font-weight: bold;">${evalText}</p>

            <button id="btn-go-module3" style="
                padding: 14px 44px; font-size: 17px; cursor: pointer;
                background: #3b82f6; color: white; border: none; border-radius: 8px;
                font-weight: bold; transition: background 0.3s;
            ">Trở về Lobby</button>
        `;

        document.body.appendChild(overlay);

        document.getElementById('btn-go-module3').addEventListener('click', () => {
            overlay.remove();
            // Trở về Sảnh game (menu huấn luyện) — closeTherapyModule idempotent:
            // dừng game, dọn canvas, thoát fullscreen và vẽ lại Lobby.
            if (typeof window.closeTherapyModule === 'function') {
                window.closeTherapyModule();
            } else if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
            }
        });
    }

    /**
     * Ghi đè stop() để dọn dẹp event listener và khôi phục con trỏ chuột
     */
    stop() {
        // Khôi phục con trỏ chuột (guard: canvas có thể đã bị _forceClean() xóa
        // khi stop() được gọi lần 2 qua stopCurrentGame() trên fullscreenchange)
        if (this.canvas) {
            this.canvas.style.cursor = 'default';
        }

        // Dọn dẹp event listener chuột
        if (this.canvas) {
            this.canvas.removeEventListener('mousemove', this._handleMouseMove);
        }

        super.stop(); // Gọi cha: cancelAnimationFrame, remove DOM, clear SPA listener
    }
}

// Xuất module cho ES Module import
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ShapeAlignmentGame };
}

export default ShapeAlignmentGame;