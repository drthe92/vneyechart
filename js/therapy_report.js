/**
 * therapy_report.js — Bộ sinh báo cáo huấn luyện thị giác (Phần II).
 *
 * Tách từ js/main.js — B8 phần 1 (pure refactor, hành vi giữ nguyên):
 *   - formatTherapyClinicalResult(): chuỗi kết quả lâm sàng theo từng module.
 *   - generateTherapyReportHTML(): bảng HTML Phần II của báo cáo hợp nhất.
 *
 * Hai hàm vốn là hàm thuần (chỉ dùng localStorage + navigator), không phụ thuộc
 * trạng thái/closure của main.js. exam_session_manager.js (script cổ điển) gọi
 * qua window.generateTherapyReportHTML nên module tự gắn lại global ở cuối file.
 */
import {
    computeAdherenceStats,
    classifyAlert,
    ALERT_LABELS,
    DEFAULT_SCHEDULE,
} from './home_adherence.js';

function _isHomeTherapyRecord(record) {
    if (!record || typeof record !== 'object') return false;
    if (record.source === 'home') return true;
    const cd = record.metrics && record.metrics.customData;
    return !!(cd && cd.source === 'home');
}

function _findClinicHomePlan(patientId) {
    try {
        const raw = localStorage.getItem('vt.home.clinic.plans.v1');
        if (!raw) return null;
        const plans = JSON.parse(raw);
        if (!Array.isArray(plans)) return null;
        return plans.find((p) => p && p.patientId === patientId) || null;
    } catch (e) {
        return null;
    }
}

function _buildHomeAdherenceSummaryHTML(patientId, records) {
    const homeRecords = (Array.isArray(records) ? records : []).filter(_isHomeTherapyRecord);
    if (!homeRecords.length) return '';
    const plan = _findClinicHomePlan(patientId);
    const accessDoc = (plan && plan.accessDoc) || {};
    const firstTs = homeRecords.reduce((min, r) => {
        const ms = (typeof r.timestamp === 'number') ? r.timestamp : new Date(r.timestamp).getTime();
        return Number.isFinite(ms) && ms > 0 && (min === 0 || ms < min) ? ms : min;
    }, 0);
    const doc = {
        schedule: accessDoc.schedule || { ...DEFAULT_SCHEDULE },
        createdAt: accessDoc.createdAt || firstTs || Date.now(),
        reviewDate: accessDoc.reviewDate || '',
    };
    const logs = homeRecords.map((r) => {
        const cd = (r.metrics && r.metrics.customData) || {};
        const ts = (typeof r.timestamp === 'number') ? r.timestamp : new Date(r.timestamp).getTime();
        return {
            logId: r.id || '',
            clientTimestampMs: Number.isFinite(ts) ? ts : 0,
            durationSeconds: Number(r.durationSeconds) || 0,
            interrupted: r.interrupted === true || cd.interrupted === true,
            symptom: { level: cd.symptomLevel || 'none' },
        };
    });
    const stats = computeAdherenceStats(doc, logs, Date.now());
    const alert = classifyAlert(stats, doc, Date.now());
    const warnings = [];
    if (stats.hasRecentStop) warnings.push('⚠️ Có dấu hiệu cần dừng trong 14 ngày');
    else if (stats.consecutiveMild >= 2) warnings.push('⚠️ Nhiều phiên mỏi mắt liên tiếp');
    const warnText = warnings.length ? ` · ${warnings.join(' · ')}` : '';
    return `<div data-test="therapy-report-home-summary"
        style="margin-top:10px;padding:10px 12px;border:1px solid #bfdbfe;border-radius:8px;background:#eff6ff;color:#1e3a8a;font-size:13px;line-height:1.5;">
        🏠 <strong>Tập tại nhà trong kỳ:</strong> ${homeRecords.length} phiên
        (${stats.validSessionCount} phiên hợp lệ) ·
        ${stats.activeDays7}/${stats.schedule.sessionsPerWeek} ngày tập trong 7 ngày qua ·
        Tuân thủ <strong>${stats.adherence7dPct}%</strong> ·
        Mức: <strong>${ALERT_LABELS[alert.level] || alert.level}</strong>${warnText}
    </div>`;
}
function formatTherapyClinicalResult(input) {
    // Hỗ trợ truyền cả record (có .metrics) hoặc metrics trực tiếp
    const metrics = (input && input.metrics) ? input.metrics : input;
    const gameName = metrics?.gameName || input?.gameName || '';

    // Combo Đánh Giá Nhược Thị — 7 thông số OD/OS + Stereo (KHÔNG đánh giá ĐẠT/CHƯA ĐẠT)
    if (gameName === 'Combo Đánh Giá Nhược Thị') {
        const cd = metrics?.customData || {};
        const fmtVA = (v) => (v === undefined || v === null || isNaN(v))
            ? 'N/A'
            : `${Math.round(v * 10)}/10`;
        const fmtCS = (v) => (v === undefined || v === null || isNaN(v))
            ? 'N/A'
            : v.toFixed(2);
        const fmtStereo = (v) => {
            if (v === undefined || v === null || isNaN(v)) return 'N/A';
            return v >= 800 ? 'Trượt' : `${v} giây cung`;
        };
        const duration = input.durationSeconds != null ? `${input.durationSeconds} giây` : 'N/A';
        return `Xa: OD ${fmtVA(cd.distance_OD)}, OS ${fmtVA(cd.distance_OS)} | ` +
               `Gần: OD ${fmtVA(cd.near_OD)}, OS ${fmtVA(cd.near_OS)} | ` +
               `Tương phản: OD ${fmtCS(cd.contrast_OD)}, OS ${fmtCS(cd.contrast_OS)} | ` +
               `Hình nổi: ${fmtStereo(cd.stereo)} | Thời gian: ${duration}`;
    }

    // Ưu tiên xử lý M11 (chặn rơi vào khối C-Ratio mặc định của M1)
    if (gameName && gameName.includes('M11')) {
        let logCS = metrics?.customData?.finalLogCS || 0;
        let revs = metrics?.customData?.reversals || 0;
        let lv = metrics?.customData?.level;

        // Chuyển đổi LogCS sang % tương phản
        let contrastPct = (Math.pow(10, -logCS) * 100).toFixed(1);

        // Phân loại diễn giải theo mốc lâm sàng
        let interpretation = "";
        if (logCS >= 1.5) {
            interpretation = "Đạt mục tiêu nhược thị nhẹ (Tiệm cận mắt người bình thường)";
        } else if (logCS >= 1.3) {
            interpretation = "Đạt mục tiêu nhược thị trung bình";
        } else if (logCS >= 1.0) {
            interpretation = "Đạt mục tiêu nhược thị nặng";
        } else {
            interpretation = "Chưa đạt ngưỡng tối thiểu (Cần đạt ≥ 1.0 LogCS)";
        }

        return `LogCS: <b>${logCS.toFixed(2)}</b> (Tương phản: <b>${contrastPct}%</b>) | Đảo chiều: ${revs}${ lv ? ` | Level ${ lv }` : '' }<br><small><i>Diễn giải: ${interpretation}</i></small>`;
    }

    // Module 12: Dichoptic Smooth Pursuit — tracking accuracy & out-of-bounds
    if (gameName && gameName.includes('M12')) {
        let accuracy = metrics?.customData?.trackingAccuracy || 0;
        let outOfBounds = metrics?.customData?.outOfBoundsHits || 0;
        return `Chính xác bám đuôi: <b>${accuracy.toFixed(1)}%</b> | Chệch hướng: ${outOfBounds} lần`;
    }

    // Module 1: Contrast threshold fusion (C-Ratio) + tỷ lệ trúng
    if (gameName.startsWith('M1:') || metrics?.moduleType === 1) {
        const alpha = metrics.customData?.finalAlpha;
        const level = metrics.customData?.level;
        const rate = metrics.customData?.completionRate;
        const hits = metrics.customData?.hits;
        const misses = metrics.customData?.misses;
        if (alpha !== undefined && alpha !== null) {
            const levelStr = level !== undefined && level !== null ? ` | Level ${level}` : '';
            const rateStr = rate !== undefined && rate !== null
                ? ` | Tỷ lệ trúng: ${Number(rate).toFixed(1)}% (${hits ?? 0} trúng/${misses ?? 0} trượt)`
                : '';
            return `Ngưỡng tương phản dung hợp (C-Ratio): ${ (alpha * 100).toFixed(0) }%${rateStr}${levelStr}`;
        }
    }

    // Module 2: Foveal visual angle
    if (gameName.startsWith('M2:') || metrics?.moduleType === 2) {
        const angle = metrics.customData?.visualAngleDeg;
        const lv = metrics.customData?.level;
        const streak = metrics.customData?.streak;
        if (angle !== undefined && angle !== null) {
            return `Góc thị giác Foveal: ${ angle.toFixed(2) }°${ lv ? ` | Level ${ lv }` : '' }${ streak !== undefined ? ` | Chuỗi: ${ streak }/5` : '' }`;
        }
    }

    // Module 3: Vergence measurements (BO/BI)
    if (gameName.startsWith('M3:') || metrics?.moduleType === 3) {
        const bo = metrics.customData?.avgBaseOut;
        const bi = metrics.customData?.avgBaseIn;
        if (bo !== undefined && bo !== null && bi !== undefined && bi !== null) {
            return `Hội tụ (BO): ${ bo.toFixed(1) } Δ | Phân kỳ (BI): ${ bi.toFixed(1) } Δ`;
        }
    }

    // Module 4: Saccadic (reaction time)
    if (gameName.startsWith('M4:') || metrics?.moduleType === 4) {
        const latency = metrics.customData?.avgLatencyMs;
        const lv = metrics.customData?.level;
        if (latency !== undefined && latency !== null) {
            return `Thời gian phản xạ: ${ latency } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 5: Global Stereopsis (RDS) — Arcsec
    if (gameName.startsWith('M5:') || metrics?.moduleType === 5) {
        const finalArcsec = metrics.customData?.finalArcsec;
        const lv = metrics.customData?.level;
        if (finalArcsec !== undefined && finalArcsec !== null) {
            return `Ngưỡng thị giác nổi (Stereoacuity): ${ finalArcsec } Arcsec${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 13: Convergence Therapy (M13) — Dự trữ Hợp thị Hội tụ (PFV - Positive Fusional Vergence)
    // LƯU Ý: Phải đặt TRƯỚC khối M3 vì chuỗi 'M13' chứa 'M3'
    if (gameName && gameName.includes('M13')) {
        const diopter = metrics?.customData?.finalConvergenceDiopter ?? metrics?.finalConvergenceDiopter ?? metrics?.score;
        const lv = metrics?.customData?.level;
        if (diopter !== undefined && diopter !== null) {
            return `Dự trữ Hợp thị Hội tụ (PFV): <strong style="color: #00e676;">${diopter} &Delta;</strong>${lv ? ` | Level ${ lv }` : ''}`;
        }
    }

    // Module 6: Divergence Therapy (M6) — Dự trữ Hợp thị Phân kỳ (NFV - Negative Fusional Vergence)
    const gameId = input?.gameId || metrics?.gameId || '';
    if (gameId === 'M6' || (gameName && gameName.includes('M6'))) {
        const diopter = metrics?.customData?.finalDivergenceDiopter ?? metrics?.finalDivergenceDiopter ?? metrics?.score;
        const lv = metrics?.customData?.level;
        if (diopter !== undefined && diopter !== null) {
            return `Dự trữ Hợp thị Phân kỳ (NFV): <strong style="color: #00e676;">${diopter} &Delta;</strong>${lv ? ` | Level ${ lv }` : ''}`;
        }
    }

    // Module 7: CAM Visual Stimulator (Monocular) — accuracy & reaction time
    if (gameName.includes('M7')) {
        const acc = metrics.customData?.accuracyRate;
        const rt = metrics.customData?.avgReactionTimeMs;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null && rt !== undefined && rt !== null) {
            return `Tỷ lệ chính xác: ${ acc.toFixed(0) }% | Phản xạ: ${ rt.toFixed(0) } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 8: Anti-Crowding Tracker (Monocular) — accuracy & narrowest spacing
    if (gameName.includes('M8')) {
        const acc = metrics.customData?.accuracy;
        const minSpacing = metrics.customData?.minimumSpacingReached;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null) {
            return `Chính xác: ${ acc.toFixed(0) }% | Khoảng cách hẹp nhất: ${ minSpacing !== undefined ? minSpacing : 'N/A' }${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 9: RED-Cone Stimulator (Monocular) — accuracy & avg reaction time
    if (gameName.includes('M9')) {
        const acc = metrics.customData?.accuracy;
        const rt = metrics.customData?.avgReactionTimeMs;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null && rt !== undefined && rt !== null) {
            return `Chính xác: ${ acc.toFixed(0) }% | Phản xạ trung bình: ${ rt.toFixed(0) } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Module 10: OKN Tracker (Monocular) — accuracy & avg reaction time
    if (gameName.includes('M10')) {
        const acc = metrics.customData?.accuracy;
        const rt = metrics.customData?.avgReactionTimeMs;
        const lv = metrics.customData?.level;
        if (acc !== undefined && acc !== null && rt !== undefined && rt !== null) {
            return `Chính xác: ${ acc.toFixed(0) }% | Phản xạ trung bình: ${ rt.toFixed(0) } ms${ lv ? ` | Level ${ lv }` : '' }`;
        }
    }

    // Fallback: generic score
    const score = metrics?.score;
    if (score !== undefined && score !== null) {
        return `Hoàn thành bài tập: Score ${ score }`;
    }

    return 'Hoàn thành bài tập';
}

/**
 * Generate therapy report HTML for a given patient
 * @param {string} patientId - The patient identifier
 * @param {Array|null} recordsOverride - Nếu được truyền (Array), dùng đúng
 *        therapy_records của phiên khám đang xem (Lịch sử/EMR cũ) thay vì đọc
 *        session mới nhất trong localStorage.
 * @returns {string} HTML string for Part II of unified report
 */
function generateTherapyReportHTML(patientId, recordsOverride = null) {
    let sessions = [];
    try {
        sessions = JSON.parse(localStorage.getItem('emr_patient_sessions') || '[]');
    } catch (e) {
        console.warn('[TherapyReport] Failed to parse emr_patient_sessions:', e);
        sessions = [];
    }

    // [FIX] Ưu tiên bản ghi của đúng phiên đang xem (tránh hiển thị
    // dữ liệu huấn luyện của phiên mới nhất khi xem lịch sử phiên cũ)
    let records;
    if (Array.isArray(recordsOverride)) {
        records = recordsOverride;
    } else {
        const activeSession = sessions.find(s => s.patientId === patientId);
        records = activeSession && Array.isArray(activeSession.therapy_records)
            ? activeSession.therapy_records
            : [];
    }
    
    if (records.length === 0) {
        return `<p style="font-style: italic; color: #64748b;">Không thực hiện huấn luyện thị giác trong phiên khám này.</p>`;
    }
    
    // Build table rows
    let rowsHTML = '';
    records.forEach((record, index) => {
        // D-15 / sàng lọc sắc giác đã hiển thị ở PHẦN I (Khám & Chẩn đoán).
        // Không lặp lại ở bảng Phần II (Huấn luyện thị giác) và không gán
        // ĐẠT/CHƯA ĐẠT sai ngữ cảnh.
        if (String(record.test_id || '').startsWith('color-vision-')) return;
        // Format timestamp
        let timeStr = '-';
        if (record.timestamp) {
            try {
                const ts = new Date(record.timestamp);
                timeStr = ts.toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit'
                });
            } catch (e) {
                timeStr = record.timestamp;
            }
        }
        
        // Game name
        const gameName = record.gameName || '-';
        const homeBadge = _isHomeTherapyRecord(record)
            ? ' <span data-test="therapy-home-badge" style="display:inline-block;padding:1px 6px;margin-left:4px;border-radius:999px;background:#dbeafe;color:#1d4ed8;font-size:11px;font-weight:700;vertical-align:middle;">[Tại nhà]</span>'
            : '';
        
        // Duration in seconds
        const durationSec = record.durationSeconds != null ? record.durationSeconds : '-';
        
        // === LOGIC MỚI: Parse customData & đánh giá ĐẠT/CHƯA ĐẠT ===
        // === Sử dụng hàm định dạng tập trung formatTherapyClinicalResult ===
        const clinicalResultString = formatTherapyClinicalResult(record);

        // Tính isPassed (ĐẠT/CHƯA ĐẠT) theo từng module
        const cd = record.metrics?.customData || {};
        const isComboRecord = record.gameName === 'Combo Đánh Giá Nhược Thị';
        let isPassed = false;
        if (isComboRecord) {
            // Combo là bài đánh giá tổng hợp — không xét ĐẠT/CHƯA ĐẠT
            isPassed = false;
        } else if (record.gameName.startsWith('M1:')) {
            // M1: tiêu chí ĐẠT DUY NHẤT = tỷ lệ hứng trúng >= 80%.
            // Không dùng finalAlpha/C-Ratio để xét ĐẠT (chỉ là số liệu lâm sàng).
            const passApi = (typeof window !== 'undefined') ? window.__therapyPassCriterion : null;
            const rate = cd.completionRate;
            const computedRate = (rate !== undefined && rate !== null)
                ? Number(rate)
                : (passApi ? passApi.computeCompletionRate(cd.hits, cd.misses) : 0);
            isPassed = (cd.passed === true)
                || (cd.passed === undefined && (passApi ? passApi.isCatchPassed(computedRate) : computedRate >= 80));
        } else if (record.gameName.includes('M2')) {
            // M2: QUA MÀN khi khớp khung đủ 5 lần LIÊN TIẾP (passed=true)
            isPassed = cd.passed === true;
        } else if (record.gameName.includes('M3')) {
            isPassed = (cd.avgBaseOut ?? 0) >= 15 && (cd.avgBaseIn ?? 0) >= 8;
        } else if (record.gameName.includes('M4')) {
            // TIÊU CHÍ QUA MÀN ĐỘNG M4 theo Chặng (dựa trên Level đã lưu trong customData)
            const lvl = parseInt(cd.level ?? 1, 10) || 1;
            const acc = cd.accuracy ?? 0;
            const rt = cd.avgLatencyMs ?? 0;
            const isTouch = (cd.deviceType === 'Cảm ứng')
                || (navigator.maxTouchPoints > 0 && cd.deviceType !== 'Chuột');
            if (lvl <= 3) {
                isPassed = acc > 90;
            } else if (lvl <= 6) {
                isPassed = acc > 85 && rt > 0 && rt <= 1500;
            } else if (lvl <= 9) {
                isPassed = acc > 85 && rt > 0 && rt <= 1000;
            } else {
                const t = isTouch ? 600 : 800;
                isPassed = acc > 90 && rt > 0 && rt <= t;
            }
        } else if (record.gameName.includes('M5')) {
            // M5: QUA MÀN khi đạt ≥ 10 Hits VÀ chinh phục Đích arcsec của Level
            // (fallback bản ghi cũ: ngưỡng 40 arcsec)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.finalArcsec ?? 0) > 0 && (cd.finalArcsec ?? 0) <= 40);
        } else if (record.gameName.includes('M13')) {
            // M13: QUA MÀN khi ĐẠT Level (giữ hợp thị ở mức đích 20 giây) — `passed` có sẵn;
            // fallback bản ghi cũ (chưa có passed): đạt mục tiêu Δ do bác sĩ chỉ định
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.maxDiopter ?? 0) >= (cd.targetDiopter ?? 15));
        } else if (record.gameName.includes('M6')) {
            // M6: QUA MÀN khi ĐẠT Level (giữ hợp thị ở mức đích 20 giây) — `passed` có sẵn;
            // fallback bản ghi cũ (chưa có passed): đạt mục tiêu Δ do bác sĩ chỉ định
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.maxDiopter ?? 0) >= (cd.targetDiopter ?? 8));
        } else if (record.gameName.includes('M7')) {
            // M7: QUA MÀN khi đạt tiêu chí Level (≥ 85% chính xác + phản xạ theo Level)
            // (fallback bản ghi cũ: ≥ 80% chính xác + phản xạ ≤ 800ms)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.accuracyRate ?? 0) >= 80 && (cd.avgReactionTimeMs ?? 0) <= 800);
        } else if (record.gameName.includes('M8')) {
            // M8: QUA MÀN khi đạt tiêu chí Level (chính xác ≥ 85% + khoảng cách hẹp theo Level)
            // (fallback bản ghi cũ: chính xác ≥ 75%)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.accuracy ?? 0) >= 75);
        } else if (record.gameName.includes('M9')) {
            // M9: Chính xác > 85% VÀ Phản xạ < 1200ms (nới lỏng hơn M4 — mắt lười Giai đoạn 1)
            isPassed = (cd.accuracy ?? 0) > 85 && (cd.avgReactionTimeMs ?? 0) > 0 && (cd.avgReactionTimeMs ?? 0) < 1200;
        } else if (record.gameName.includes('M10')) {
            isPassed = (cd.accuracy ?? 0) >= 80;
        } else if (record.gameName.includes('M12')) {
            // M12: Accuracy bám đuôi > 85%
            isPassed = (cd.trackingAccuracy ?? 0) > 85;
        } else if (record.gameName.includes('M11')) {
            // M11: QUA MÀN khi hội tụ đủ đảo chiều Level + ngưỡng đạt mức xuất phát Level
            // (fallback bản ghi cũ: LogCS ≥ 1.0 và ≥ 4 đảo chiều)
            isPassed = (cd.passed ?? false) === true
                || ((cd.passed === undefined) && (cd.finalLogCS ?? 0) >= 1.0 && (cd.reversals ?? 0) >= 4);
        }

        const statusHTML = isComboRecord
            ? '<span style="color:#2563eb; font-weight:bold;">ĐÃ HOÀN THÀNH</span>'
            : (isPassed
                ? '<span style="color:#16a34a; font-weight:bold;">ĐẠT</span>'
                : '<span style="color:#dc2626; font-weight:bold;">CHƯA ĐẠT</span>');

        const resultHTML = `${clinicalResultString}<br>Đánh giá: ${statusHTML}`;
        
        rowsHTML += `
            <tr>
                <td style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">${ index + 1 }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px;">${ timeStr }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px;">${ gameName }${ homeBadge }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">${ durationSec }</td>
                <td style="border: 1px solid #cbd5e1; padding: 8px;">${ resultHTML }</td>
            </tr>`;
    });
    
    return `
        <table style="width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; margin-top: 10px;">
            <thead>
                <tr style="background-color: #f1f5f9;">
                    <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: center; width: 50px;">STT</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">Thời gian</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px;">Phác đồ</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px; text-align: center;">Thời lượng (giây)</th>
                    <th style="border: 1px solid #cbd5e1; padding: 8px;">Kết quả lâm sàng</th>
                </tr>
            </thead>
            <tbody>
                ${ rowsHTML }
            </tbody>
        </table>${ _buildHomeAdherenceSummaryHTML(patientId, records) }`;
}

export { formatTherapyClinicalResult, generateTherapyReportHTML };

// exam_session_manager.js (script cổ điển) gọi qua window.generateTherapyReportHTML
if (typeof window !== 'undefined') {
    window.generateTherapyReportHTML = generateTherapyReportHTML;
}
