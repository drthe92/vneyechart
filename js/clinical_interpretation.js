/**
 * Clinical Interpretation — Chỉ số lâm sàng + nhận định tham chiếu
 * (B8 P6, tách khỏi exam_session_manager.js)
 *
 * Classic script (IIFE), KHÔNG phải ES module — giữ nguyên thứ tự nạp script.
 * Hai hàm thuần: formatClinicalMetrics() và getClinicalInterpretation().
 * Chữ ký công khai window.examSessionManager.* không đổi; module chủ truyền
 * escapeHtml vào create() để HTML xuất ra y hệt bản gốc.
 *
 * API nội bộ: window.ClinicalInterpretation (không thuộc public API cũ).
 */
(function () {
    'use strict';

    // Helper của module chủ (exam_session_manager.js). Giá trị dự phòng chỉ chạy
    // khi create() chưa được gọi (trước DOMContentLoaded).
    let escapeHtml = function (value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };

    /**
     * Helper: Safely parse clinical_metrics object to readable string
     * @param {object|string|null} metrics
     * @returns {string}
     */
    function formatClinicalMetrics(metrics) {
        if (!metrics || metrics === 'N/A') return 'N/A';
        if (typeof metrics === 'object') {
            return Object.entries(metrics)
                .map(([key, value]) => {
                    // Blur = null (mốc "Không có Nhòe") hiển thị X thay vì ô trống.
                    const display = (value === null && /blur/i.test(String(key))) ? 'X' : value;
                    return `${escapeHtml(key)}: ${escapeHtml(display)}`;
                })
                .join('<br>');
        }
        return escapeHtml(metrics);
    }

    /**
     * Nhận định lâm sàng tham chiếu cho từng bài test (dùng cho báo cáo/PDF).
     * Không thay thế chẩn đoán của bác sĩ; chỉ là mốc tham chiếu tự động.
     * @param {{test_type:string, clinical_metrics:object|string}} result
     * @returns {string}
     */
    function getClinicalInterpretation(result) {
        if (!result) return '—';
        const type = String(result.test_type || '').toLowerCase();
        const metrics = result.clinical_metrics;
        if (!metrics || typeof metrics !== 'object') return '—';

        const find = (needles) => {
            const list = Array.isArray(needles) ? needles : [needles];
            for (const [k, v] of Object.entries(metrics)) {
                const lk = String(k).toLowerCase();
                if (list.some((n) => lk.includes(String(n).toLowerCase()))) return v;
            }
            return null;
        };
        const num = (v) => {
            if (v === null || v === undefined) return null;
            const n = parseFloat(String(v).replace(',', '.'));
            return isNaN(n) ? null : n;
        };
        const moduleId = String(result.testId || result.test_id || '').toLowerCase();

        // A6 — Tóm tắt Khúc xạ & Hai mắt (EMR): ủy quyền cho lõi dùng chung.
        if (/emr-refraction-summary/.test(moduleId) || /tóm tắt khúc xạ/.test(type)) {
            const model = (typeof window !== 'undefined') ? window.EmrRefractionModel : null;
            if (model && typeof model.interpretRefractionSummary === 'function') {
                return model.interpretRefractionSummary(result);
            }
            return '—';
        }

        // A2 — Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA): ủy quyền cho lõi.
        if (/binocular-near-assessment/.test(moduleId) || /ciss|nra\s*\/\s*pra|điều tiết gần/.test(type)) {
            const model = (typeof window !== 'undefined') ? window.EmrBinocularNearModel : null;
            if (model && typeof model.interpretBinocularNear === 'function') {
                return model.interpretBinocularNear(result);
            }
            return '—';
        }

        // A4 — Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh): ủy quyền cho lõi dùng chung.
        if (/binocular-aniseikonia-cyclotorsion/.test(moduleId) ||
            /aniseikonia|cyclotorsion|xoay trục/.test(type)) {
            const model = (typeof window !== 'undefined') ? window.AniseikoniaCyclotorsionModel : null;
            if (model && typeof model.interpretAniseikoniaCyclotorsion === 'function') {
                return model.interpretAniseikoniaCyclotorsion(result);
            }
            return '—';
        }

        // A5 — Vận nhãn đọc số kiểu DEM (DEM-Style): ủy quyền cho lõi dùng chung.
        if (/binocular-oculomotor-dem/.test(moduleId) ||
            /vận nhãn đọc số|dem-style|\bdem\b/.test(type)) {
            const model = (typeof window !== 'undefined') ? window.OculomotorDemModel : null;
            if (model && typeof model.interpretDemResult === 'function') {
                return model.interpretDemResult(result);
            }
            return '—';
        }

        // Nhi khoa — Định thị động (CSM): module gửi testId + clinical_metrics.
        if (/dynamic[\s_-]?fixation|định thị nhi/.test(type) || /dynamic-fixation/.test(moduleId)) {
            const readGrade = (needle) => {
                for (const [k, v] of Object.entries(metrics)) {
                    if (!String(k).toLowerCase().includes(needle)) continue;
                    const s = String(v).toUpperCase();
                    if (/PASS|ĐẠT|BÌNH THƯỜNG|✓|\+/.test(s)) return true;
                    if (/FAIL|KHÔNG|✗|−|-/.test(s)) return false;
                }
                return null;
            };
            const c = readGrade('trung tâm');
            const s = readGrade('vững');
            const m = readGrade('duy trì');
            if (c === null && s === null && m === null) return 'Chưa đủ dữ liệu để nhận định';

            const mark = (v) => (v === true ? '+' : (v === false ? '−' : '?'));
            const csm = `C${mark(c)}S${mark(s)}M${mark(m)}`;
            if (c === true && s !== false && m !== false) {
                return `✅ Định thị trung tâm, vững và duy trì (${csm}) — phù hợp định thị hoàng điểm.`;
            }
            if (c === false) {
                return `⚠️ Mất định thị trung tâm (${csm}) — gợi ý lác hoặc giảm thị lực trung tâm; cần cover test và đánh giá hoàng điểm.`;
            }
            return `⚠️ Định thị trung tâm nhưng không vững/không duy trì (${csm}) — gợi ý rung giật nhãn cầu hoặc giảm chú ý; theo dõi.`;
        }

        // Nhi khoa — Hiding Heidi (preferential looking, ngưỡng tương phản %).
        // Đặt trước nhánh Pelli/contrast để không bị nhánh chung bắt nhầm.
        if (/heidi|preferential/.test(type) || /hiding-heidi/.test(moduleId)) {
            const raw = find(['contrast_threshold_percent', 'ngưỡng độ nhạy', 'ngưỡng']);
            const thresholdText = String(raw === null || raw === undefined ? '' : raw).trim();
            if (!thresholdText || /không đạt/i.test(thresholdText)) {
                return '⚠️ Không xác định được ngưỡng tương phản (không đạt mức thấp nhất) — cần kiểm tra lại hợp tác và thị lực.';
            }
            const n = num(raw);
            if (n === null) return 'Chưa đủ dữ liệu để nhận định';
            if (n <= 1.25) return `✅ Độ nhạy tương phản tốt (ngưỡng ${n}%) — trong giới hạn tham chiếu nhi khoa.`;
            if (n <= 2.5) return `Ngưỡng tương phản trong giới hạn tham chiếu nhi khoa (${n}%).`;
            if (n <= 5) return `Ngưỡng tương phản giảm nhẹ (${n}%) — theo dõi, đối chiếu thị lực và hợp tác của trẻ.`;
            return `⚠️ Ngưỡng tương phản giảm (${n}%) — gợi ý giảm độ nhạy tương phản; cần đánh giá thêm.`;
        }

        // HRR-Style (Sàng lọc sắc giác hình học) — đặt TRƯỚC nhánh D-15 để
        // không bị regex 'sắc giác' chung bắt nhầm.
        if (/hrr|sắc giác hrr/.test(type)) {
            const od = String(find(['od', 'mắt phải']) || '');
            const os = String(find(['os', 'mắt trái']) || '');
            const asym = String(find(['bất đối xứng', 'asymmetry']) || '');
            const rel = String(find(['độ tin cậy', 'reliability']) || '').toLowerCase();
            const both = `${od} ${os}`;

            let out;
            if (/có|yes|⚠️/i.test(asym)) {
                out = '⚠️ Bất đối xứng sắc giác giữa 2 mắt — gợi ý bệnh lý võng mạc / thần kinh thị giác mắc phải; ' +
                    'cần kiểm tra RAPD, Red Desaturation, Amsler và OCT.';
                const bits = [];
                if (od) bits.push(`OD: ${od}`);
                if (os) bits.push(`OS: ${os}`);
                if (bits.length) out += ` (${bits.join(' · ')})`;
            } else if (/nghi|bất thường|protan|deutan|tritan|hỗn hợp|không phân loại/i.test(both)) {
                out = '⚠️ Nghi bất thường sắc giác trên bản HRR-Style — cần đối chiếu lâm sàng và làm Farnsworth D-15.';
                const bits = [];
                if (od) bits.push(`OD: ${od}`);
                if (os) bits.push(`OS: ${os}`);
                if (bits.length) out += ` (${bits.join(' · ')})`;
            } else {
                out = 'Sàng lọc HRR-Style trong giới hạn bình thường (demo hợp lệ, 6/6 bảng sàng lọc).';
            }
            if (/low|thấp/.test(rel)) {
                out += ' (Độ tin cậy hiển thị thấp — cần kiểm tra lại dưới điều kiện chuẩn)';
            }
            return out;
        }

        // Farnsworth–Munsell D-15 (khám sắc giác định lượng)
        if (/farnsworth|d-15|d15|sắc giác/.test(type)) {
            const cls = String(find(['phân loại', 'classification']) || '').toLowerCase();
            const c = num(find(['c-index']));
            const s = num(find(['s-index']));
            const major = num(find(['đường cắt', 'major crossings']));
            const rel = String(find(['độ tin cậy', 'reliability']) || '').toLowerCase();

            let out = 'D-15 trong giới hạn bình thường / không ghi nhận rối loạn rõ';
            if (/protan/.test(cls)) out = 'Rối loạn sắc giác trục Protan (đỏ)';
            else if (/deutan/.test(cls)) out = 'Rối loạn sắc giác trục Deutan (lục)';
            else if (/tritan/.test(cls)) out = 'Rối loạn sắc giác trục Tritan (xanh–vàng)';
            else if (/nonspecific|mixed|không đặc hiệu|hỗn hợp/.test(cls)) {
                out = 'Rối loạn sắc giác không đặc hiệu / hỗn hợp — cần đối chiếu lâm sàng';
            }

            const bits = [];
            if (c !== null) bits.push(`C-index ${c.toFixed(2)}`);
            if (s !== null) bits.push(`S-index ${s.toFixed(2)}`);
            if (major !== null) bits.push(`${major} major crossing${major === 1 ? '' : 's'}`);
            if (bits.length) out += ` (${bits.join(', ')})`;
            if (rel && rel !== 'high') out += ' — độ tin cậy chưa cao, diễn giải thận trọng';
            return out;
        }

        // Ishihara / sàng lọc sắc giác giả đồng màu (Đỏ–Lục)
        if (/ishihara|sắc giác/.test(type)) {
            const demo = String(find(['bảng mẫu', 'demo']) || '');
            const score = String(find(['điểm sàng lọc']) || '').trim();
            const axis = String(find(['phân loại trục']) || '').trim();
            const nhan = String(find(['nhận định']) || '').trim();

            if (/không đạt|sai bảng mẫu|⚠️/i.test(demo) || /sai bảng mẫu/i.test(nhan)) {
                return '⚠️ Không đạt bảng mẫu (12) — cần kiểm tra lại hợp tác/thị lực; kết quả sàng lọc không đáng tin cậy';
            }
            if (/bất đối xứng/i.test(nhan)) {
                const detail = score ? `${score} bảng sàng lọc đúng` : '';
                const axisText = axis || 'Rối loạn Đỏ–Lục (chưa phân định rõ trục)';
                return `⚠️ ${detail ? detail + ' · ' : ''}${axisText} · Bất đối xứng OD/OS — ` +
                    'cần kiểm tra RAPD, Red Desaturation và OCT';
            }
            if (/bất thường/i.test(nhan)) {
                const detail = score ? `${score} bảng sàng lọc đúng` : '';
                const axisText = axis || 'Rối loạn Đỏ–Lục (chưa phân định rõ trục)';
                return `⚠️ ${detail ? detail + ' · ' : ''}${axisText} — cần khám chuyên sâu / Anomaloscope`;
            }
            // Kiểm tra "bình thường" TRƯỚC "giới hạn": câu bình thường có chứa
            // cụm "trong giới hạn sàng lọc" nên nếu đảo thứ tự sẽ bị phân loại nhầm.
            if (/bình thường/i.test(nhan)) {
                return `✅ Sắc giác Đỏ–Lục trong giới hạn sàng lọc (${score || '—'}) — tham chiếu, không loại trừ trục Tritan`;
            }
            if (/giới hạn/i.test(nhan)) {
                return `Giới hạn (${score || '—'}) — theo dõi / khám lại bằng bộ 24 bảng`;
            }
            if (/chưa chấm đủ/i.test(nhan)) {
                return `Chưa chấm đủ bảng sàng lọc (${score || '—'}) — chưa thể kết luận`;
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Auto BCVA (Crowding Eval): metric dạng
        // "Phase 1: [0.30] LogMAR | Phase 2: [≤ 0.10] LogMAR | Crowding: DƯƠNG TÍNH"
        if (/crowding|auto bcva/.test(type)) {
            const rows = Object.entries(metrics).map(([k, v]) => {
                const s = String(v);
                const st = s.match(/Crowding:\s*(DƯƠNG TÍNH|ÂM TÍNH)/i);
                const p1 = s.match(/Phase\s*1\s*[:=]\s*\[?\s*([^\]|]+)/i);
                return {
                    eye: String(k),
                    status: st ? st[1].toUpperCase() : '',
                    p1: p1 ? p1[1].trim() : '',
                };
            });
            const detail = (list) => list
                .map((r) => `${r.eye}${r.p1 ? ` (P1 ${r.p1})` : ''}`)
                .join('; ');
            const positive = rows.filter((r) => r.status.includes('DƯƠNG'));
            const negative = rows.filter((r) => r.status.includes('ÂM'));
            if (positive.length) return `Có hiệu ứng đám đông (Crowding +): ${detail(positive)}`;
            if (negative.length) return `Không có hiệu ứng đám đông (Crowding −): ${detail(negative)}`;
            return 'Chưa đủ dữ liệu để nhận định Crowding';
        }

        // Thị lực (ETDRS, Snellen, LogMAR, Auto VA, Near VA...)
        if (/etdrs|snellen|logmar|visual acuity|auto distance va|auto near va|near lea|hotv|numbers|tumbling|landolt|auckland|lea/.test(type)) {
            const logmar = num(find(['logmar', 'thị lực logmar']));
            if (logmar !== null) {
                if (logmar <= 0.1) return 'Thị lực tốt (LogMAR ≤ 0.10)';
                if (logmar <= 0.3) return 'Trong giới hạn bình thường (LogMAR ≤ 0.30)';
                if (logmar <= 0.5) return 'Giảm nhẹ (LogMAR 0.30–0.50)';
                return 'Giảm thị lực (LogMAR > 0.50) — cần đánh giá thêm';
            }
            const decimal = num(find(['hệ thập phân', 'decimal']));
            if (decimal !== null) {
                if (decimal >= 0.8) return 'Trong giới hạn bình thường (≥ 0.8 thập phân)';
                if (decimal >= 0.5) return 'Giảm nhẹ (0.5–0.8 thập phân)';
                return 'Giảm thị lực (< 0.5 thập phân) — cần đánh giá thêm';
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Auto Contrast E: metric dạng "OD (Mắt phải): 1.50 LogCS (~3.2%)"
        if (/auto contrast/.test(type)) {
            const vals = Object.values(metrics).map((v) => String(v));
            const logcsVals = vals.map((v) => {
                const m = v.match(/([0-9]+(?:\.[0-9]+)?)\s*LogCS/i);
                return m ? parseFloat(m[1]) : null;
            }).filter((v) => v !== null);
            if (logcsVals.length) {
                const min = Math.min(...logcsVals);
                if (min < 1.50) return `⚠️ Suy giảm độ nhạy tương phản (LogCS thấp nhất ${min.toFixed(2)} < 1.50)`;
                if (min < 1.80) return `Giới hạn dưới bình thường (LogCS thấp nhất ${min.toFixed(2)})`;
                return `Độ nhạy tương phản bình thường (LogCS thấp nhất ${min.toFixed(2)})`;
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Pelli-Robson / độ nhạy tương phản
        if (/pelli|contrast/.test(type)) {
            const logcs = num(find(['logcs']));
            if (logcs !== null) {
                if (logcs >= 1.80) return 'Độ nhạy tương phản bình thường (LogCS ≥ 1.80)';
                if (logcs >= 1.65) return 'Giới hạn dưới bình thường (LogCS 1.65–1.79)';
                if (logcs < 1.50) return '⚠️ Suy giảm độ nhạy tương phản (LogCS < 1.50)';
                return 'Dưới ngưỡng tham chiếu — theo dõi';
            }
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Stereo / RDS
        if (/stereo|rds|random dot|thị giác nổi/.test(type) && !/worth/.test(type)) {
            const arcsec = num(find(['arcsec', 'stereoacuity', 'giây cung']));
            if (arcsec !== null) {
                if (arcsec <= 40) return `Stereoacuity bình thường (≤ 40 arcsec)`;
                if (arcsec <= 100) return `Stereoacuity giảm nhẹ (${arcsec} arcsec)`;
                return `⚠️ Stereoacuity giảm (${arcsec} arcsec) — cần đánh giá thêm`;
            }
            const v = String(find(['kết quả', 'arcsec']) || '');
            if (v) return `Kết quả: ${v}`;
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Worth 4 Dot — A3 ủy quyền cho lõi dùng chung (Xa/Gần + chéo Monofixation).
        if (/worth/.test(type)) {
            const model = (typeof window !== 'undefined') ? window.BinocularDistanceModel : null;
            if (model && typeof model.interpretWorth4Dot === 'function') {
                return model.interpretWorth4Dot(result);
            }
            const v = String(find(['kết quả', 'result']) || '').toLowerCase();
            if (v.includes('hợp thị')) return 'Hợp thị bình thường (4 hình)';
            if (v.includes('song thị')) return '⚠️ Song thị — cần đánh giá hợp thị';
            if (v.includes('ức chế')) return '⚠️ Có ức chế một mắt — cần đánh giá thêm';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Red desaturation
        if (/red desat|bão hoà/.test(type)) {
            // Format mới: cảm nhận OD/OS + mắt xỉn hơn + delta.
            const od = num(find(['cảm nhận mắt phải', 'cảm nhận od']));
            const os = num(find(['cảm nhận mắt trái', 'cảm nhận os']));
            const weaker = String(find(['mắt nhìn xỉn']) || '').trim();
            let delta = num(find(['chênh lệch od/os', 'chênh lệch']));

            // Tương thích format cũ: key 'OD (Mắt phải)' / 'OS (Mắt trái)'.
            const odLegacy = num(find(['od (mắt phải)']));
            const osLegacy = num(find(['os (mắt trái)']));
            const odValue = od !== null ? od : odLegacy;
            const osValue = os !== null ? os : osLegacy;
            if (delta === null && odValue !== null && osValue !== null) {
                delta = Math.abs(odValue - osValue);
            }

            if (odValue === null || osValue === null || delta === null) {
                return 'Chưa đủ dữ liệu để nhận định';
            }

            if (delta === 0) {
                return `Hai mắt cảm nhận bão hòa đỏ cân bằng (OD ${odValue}%, OS ${osValue}%)`;
            }

            const weakLabel = weaker || (odValue < osValue ? 'Mắt Phải (OD)' : 'Mắt Trái (OS)');
            if (delta < 15) {
                return `Chênh lệch nhẹ ${delta}% tại ${weakLabel} (OD ${odValue}%, OS ${osValue}%) — trong giới hạn theo dõi`;
            }
            const weakValue = odValue < osValue ? odValue : osValue;
            const otherValue = odValue < osValue ? osValue : odValue;
            return `⚠️ ${weakLabel} suy giảm bão hòa màu đỏ ${delta}% (chỉ đạt ${weakValue}% so với ${otherValue}%) — nghi ngờ tổn thương dẫn truyền dây thần kinh thị giác (Optic Neuropathy), khuyến nghị kiểm tra RAPD (Marcus Gunn)`;
        }

        // Neuro OKN
        if (/okn|rung giật nhãn cầu/.test(type)) {
            const outcome = String(find(['đáp ứng & kết luận', 'kết luận lâm sàng', 'đáp ứng']) || '').trim();
            const acuity = String(find(['thị lực quy đổi']) || '').trim();
            if (!outcome || /chưa chọn|chưa chấm/i.test(outcome)) return 'Chưa đủ dữ liệu để nhận định';
            const explicitlyNormal = /không có dấu hiệu parinaud|đối xứng 2 chiều|đối xứng 2 bên|bình thường/i.test(outcome);
            const abnormal = !explicitlyNormal && /không có|mất|dương tính|coma|parinaud|giảm|bất đối xứng|kẹt/i.test(outcome);
            const prefix = abnormal ? '⚠️ ' : '✅ ';
            return `${prefix}${outcome}${acuity ? ` · Thị lực quy đổi: ${acuity}` : ''}`;
        }

        // Duochrome
        if (/duochrome/.test(type)) {
            const v = String(find(['kết quả']) || '').toLowerCase();
            if (v.includes('bằng nhau')) return 'Cân bằng cầu tối ưu';
            if (v.includes('đỏ')) return 'Cần thêm −0.25 D (đỏ rõ hơn)';
            if (v.includes('xanh')) return 'Cần thêm +0.25 D (xanh rõ hơn)';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Amsler
        if (/amsler/.test(type)) {
            const distort = num(find(['số ô méo', 'méo hình'])) || 0;
            const scotoma = num(find(['số ô ám', 'ám điểm'])) || 0;
            if (distort + scotoma === 0) return 'Không ghi nhận vùng méo hình/ám điểm';
            return `⚠️ Có ${distort} ô méo hình và ${scotoma} ô ám điểm — cần đánh giá hoàng điểm`;
        }

        // Hợp thị động (Dynamic Fusional Vergence) tại 40 cm — BI/BO.
        // Tham chiếu Morgan (1944) / Scheiman & Wick: BI 13/21/13, BO 17/21/11;
        // ngưỡng CITT cho PFV: BO Blur/Break < 15Δ; Sheard: dự trữ ≥ 2 × phoria.
        if (/dynamic_fusional_vergence|dynamic fusional|hợp thị động/.test(type)) {
            const model = (typeof window !== 'undefined') ? window.BinocularDistanceModel : null;
            if (model && typeof model.interpretDynamicVergence === 'function') {
                return model.interpretDynamicVergence(result);
            }
            const numLoose = (v) => {
                if (v === null || v === undefined) return null;
                const match = String(v).match(/-?\d+(?:[.,]\d+)?/);
                return match ? parseFloat(match[0].replace(',', '.')) : null;
            };
            const isCapped = (v) => /^\s*>/.test(String(v == null ? '' : v));
            const dirRaw = String(find(['hướng đo', 'direction']) || result.direction || '').toUpperCase();
            const dir = dirRaw.includes('BO') ? 'BO' : (dirRaw.includes('BI') ? 'BI' : '');
            const blurRaw = find(['blur', 'nhòe']);
            const breakRaw = find(['break', 'vỡ', 'tách']);
            const recoveryRaw = find(['recovery', 'phục hồi']);
            const blur = numLoose(blurRaw);
            const brk = numLoose(breakRaw);
            const rec = numLoose(recoveryRaw);
            const blurIsX = blurRaw !== null && blurRaw !== undefined &&
                String(blurRaw).trim().toUpperCase() === 'X';

            if (brk === null && rec === null) return 'Chưa đủ dữ liệu để nhận định (thiếu Break/Recovery)';

            const dirLabel = dir === 'BO' ? 'BO (PFV — quy tụ)'
                : (dir === 'BI' ? 'BI (NFV — phân kỳ)' : 'Hợp thị động');
            const blurText = (blurIsX || blur === null) ? 'X' : `${blur}`;
            const head = `${dirLabel}: ${blurText}/${brk !== null ? brk : '—'}/${rec !== null ? rec : '—'}Δ`;
            const notes = [];
            let abnormal = false;

            if (dir === 'BO') {
                const reserve = blur !== null ? blur : brk;
                if (reserve !== null && reserve < 15) {
                    abnormal = true;
                    notes.push(`dự trữ quy tụ ${blur !== null ? 'Blur' : 'Break'} < 15Δ — gợi ý giảm PFV (đối chiếu CITT/Sheard)`);
                }
            } else if (dir === 'BI') {
                if (brk !== null && brk < 13) {
                    abnormal = true;
                    notes.push('Break < 13Δ — dưới ngưỡng tham chiếu NFV (Scheiman & Wick)');
                } else if (brk !== null && brk < 17) {
                    notes.push('Break 13–16Δ — giới hạn dưới ±1 SD Morgan (17–25Δ), theo dõi');
                }
            }

            if (rec !== null) {
                const lowRec = dir === 'BO' ? 7 : 8;
                const wideGap = brk !== null && (brk - rec) > 10;
                const lowRatio = brk !== null && brk > 0 && rec < brk / 2;
                if (rec < lowRec || wideGap || lowRatio) {
                    abnormal = true;
                    notes.push('phục hồi kém (Rec thấp hoặc Break−Rec > 10Δ)');
                }
            }

            const phoria = numLoose(find(['phoria', 'lác ẩn', 'esophoria', 'exophoria']));
            const reserveForSheard = blur !== null ? blur : brk;
            if (phoria !== null && reserveForSheard !== null) {
                if (reserveForSheard < 2 * Math.abs(phoria)) {
                    abnormal = true;
                    notes.push(`không đạt Sheard (dự trữ ${reserveForSheard}Δ < 2 × phoria ${Math.abs(phoria)}Δ)`);
                } else {
                    notes.push(`đạt Sheard (dự trữ ${reserveForSheard}Δ ≥ 2 × phoria ${Math.abs(phoria)}Δ)`);
                }
            } else {
                notes.push('Sheard: cần phoria gần (Schober/cover test) để đối chiếu');
            }

            // Biên độ tổng Break = BI Break + BO Break (nếu phiên hiện tại có hướng kia).
            try {
                const all = Array.isArray(window.__currentExam?.results) ? window.__currentExam.results : [];
                const other = all.find((r) => {
                    if (!r || r === result) return false;
                    if (!/dynamic_fusional_vergence|dynamic fusional|hợp thị động/i.test(String(r.test_type || ''))) return false;
                    const otherDir = String(
                        (r.clinical_metrics && (r.clinical_metrics['Hướng đo'] || r.clinical_metrics['direction'])) ||
                        r.direction || ''
                    ).toUpperCase();
                    return dir && otherDir.includes(dir === 'BO' ? 'BI' : 'BO');
                });
                const otherBreak = other ? numLoose(other.clinical_metrics && other.clinical_metrics.break) : null;
                if (otherBreak !== null && brk !== null) {
                    const total = otherBreak + brk;
                    if (total < 30) notes.push(`biên độ tổng Break ${total}Δ < 30Δ — gợi ý hẹp`);
                    else if (total < 35) notes.push(`biên độ tổng Break ${total}Δ (30–34Δ) — giới hạn dưới`);
                    else notes.push(`biên độ tổng Break ${total}Δ`);
                }
            } catch (e) { /* không chặn báo cáo */ }

            // Ghi chú khi giá trị đã chạm trần hình học "> XΔ" (không kết luận thấp giả).
            if (isCapped(blurRaw) || isCapped(breakRaw) || isCapped(recoveryRaw)) {
                notes.push('giá trị "> XΔ" là giới hạn màn hình, không phải giá trị lâm sàng đầy đủ');
            }

            return `${abnormal ? '⚠️ ' : '✅ '}${head}${notes.length ? ' — ' + notes.join('; ') : ''}`;
        }

        // Schober heterophoria — A3 ủy quyền cho lõi dùng chung (ngưỡng Xa/Gần).
        if (/schober/.test(type)) {
            const model = (typeof window !== 'undefined') ? window.BinocularDistanceModel : null;
            if (model && typeof model.interpretSchober === 'function') {
                return model.interpretSchober(result);
            }
            const vals = Object.entries(metrics)
                .filter(([k]) => /prism|horizontal|vertical|lệch/.test(String(k).toLowerCase()))
                .map(([, v]) => num(v))
                .filter((v) => v !== null);
            if (vals.length === 0) return 'Chưa đủ dữ liệu để nhận định';
            const max = Math.max(...vals.map((v) => Math.abs(v)));
            if (max < 1) return 'Không có lệch đáng kể (< 1Δ)';
            return `⚠️ Lệch ${max.toFixed(2)}Δ — cần đánh giá lác ẩn`;
        }

        // Accommodation
        if (/accommodation|điều tiết/.test(type)) {
            const assessments = Object.entries(metrics)
                .filter(([k]) => /đánh giá|nhận định/.test(String(k).toLowerCase()))
                .map(([, v]) => String(v));
            if (assessments.some((v) => /thiểu năng/i.test(v))) return '⚠️ Thiểu năng điều tiết — cần đánh giá thêm';
            if (assessments.some((v) => /dưới ngưỡng/i.test(v))) return 'Dưới ngưỡng tham chiếu — theo dõi';
            if (assessments.length) return 'Trong giới hạn tham chiếu';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // Maddox AC/A
        if (/maddox|ac\/a/.test(type)) {
            // acaInterpretation phải được ưu tiên trước acaRatio (cùng chứa 'aca').
            const interp = String(find(['acainterpretation', 'aca interpretation']) || '');
            const ratio = num(find(['acaratio', 'aca ratio']));
            if (/thấp/i.test(interp) || (ratio !== null && ratio < 3)) return '⚠️ AC/A thấp (< 3:1) — gợi ý thiểu năng hội tụ';
            if (/cao/i.test(interp) || (ratio !== null && ratio > 6)) return '⚠️ AC/A cao (> 6:1) — gợi ý hội tụ quá mức';
            if (/bình thường/i.test(interp) || (ratio !== null && ratio >= 3 && ratio <= 5)) return 'AC/A trong giới hạn bình thường (3–5:1)';
            if (ratio !== null) return 'AC/A giới hạn trên (5–6:1) — theo dõi';
            return 'Chưa đủ dữ liệu để nhận định';
        }

        // JCC (Jackson Cross Cylinder) — trục & công suất trụ âm cuối
        if (/jcc|jackson cross/.test(type) || /jcc-simulation/.test(moduleId)) {
            const mode = String(find(['chế độ']) || '').trim();
            const eye = String(find(['mắt']) || result.eye_tested || '').trim();
            const axis = find(['trục trụ âm cuối', 'trục trụ âm', 'axis']);
            const cyl = find(['công suất trụ cuối (dc)', 'công suất trụ cuối', 'công suất trụ', 'cyl']);
            const seNote = String(find(['nhắc bù cầu se', 'nhắc bù cầu']) || '').trim();
            const axisText = axis !== null && axis !== undefined ? String(axis).trim() : '';
            const cylText = cyl !== null && cyl !== undefined ? String(cyl).trim() : '';
            if (!axisText && !cylText) return 'Chưa đủ dữ liệu để nhận định';
            const parts = [];
            if (eye) parts.push(`Mắt ${eye}`);
            if (axisText) parts.push(`trục trụ âm ${axisText}`);
            if (cylText) parts.push(`công suất trụ ${cylText}`);
            let out = `JCC: ${parts.join(' · ')}`;
            if (/mô phỏng/i.test(mode)) out += ' (chế độ mô phỏng đào tạo)';
            else if (/thật/i.test(mode)) out += ' (mục tiêu thật)';
            if (seNote) out += ` · ${seNote}`;
            return out;
        }

        // FCC gần 40 cm — công suất Add, phân biệt trung hòa / lag / lead
        if (/fcc/.test(type) || /near-fcc-grid/.test(moduleId)) {
            const response = String(find(['phản hồi lưới', 'phản hồi']) || '').trim();
            const powerRaw = find(['công suất fcc / add (d)', 'công suất fcc / add', 'công suất fcc', 'add']);
            const power = num(powerRaw);
            const hint = String(find(['gợi ý lâm sàng']) || '').trim();
            if (!response && power === null) return 'Chưa đủ dữ liệu để nhận định';
            const powerText = power !== null
                ? `FCC/Add ${power >= 0 ? '+' : ''}${power.toFixed(2)} D`
                : 'FCC/Add —';
            let verdict;
            if (/ngang rõ hơn/i.test(response)) {
                verdict = '⚠️ Còn lag điều tiết (Ngang rõ hơn) — thử thêm +0.25 D';
            } else if (/dọc rõ hơn/i.test(response)) {
                verdict = '⚠️ Lead / quá cộng (Dọc rõ hơn) — thử giảm −0.25 D';
            } else if (/bằng nhau/i.test(response)) {
                verdict = '✅ Đạt trung hòa điều tiết (Ngang – Dọc bằng nhau)';
            } else if (response) {
                verdict = `Phản hồi: ${response}`;
            } else {
                verdict = 'Chưa chọn phản hồi lưới';
            }
            let out = `FCC gần 40 cm: ${powerText} — ${verdict}`;
            if (hint) out += ` · ${hint}`;
            return out;
        }

        // Cân bằng cầu hai mắt (Binocular Spherical Balance)
        if (/binocular spherical balance|cân bằng cầu/.test(type) || /binocular-balance/.test(moduleId)) {
            const method = String(find(['phương pháp']) || '').trim();
            const resultRaw = String(find(['kết quả', 'phản hồi']) || '').trim();
            const od = String(find(['chỉnh cầu od (d)', 'chỉnh cầu od']) || '').trim();
            const os = String(find(['chỉnh cầu os (d)', 'chỉnh cầu os']) || '').trim();
            const hint = String(find(['gợi ý lâm sàng']) || '').trim();
            if (!resultRaw) return 'Chưa đủ dữ liệu để nhận định';
            let out;
            if (/bằng nhau/i.test(resultRaw)) {
                out = '✅ Đã cân bằng cầu hai mắt (OU)';
            } else if (/mắt phải|\bod\b/i.test(resultRaw)) {
                out = '⚠️ Còn lệch cân bằng cầu hai mắt: Mắt phải (OD) rõ hơn — thêm +0.25 D vào OD rồi kiểm tra lại';
            } else if (/mắt trái|\bos\b/i.test(resultRaw)) {
                out = '⚠️ Còn lệch cân bằng cầu hai mắt: Mắt trái (OS) rõ hơn — thêm +0.25 D vào OS rồi kiểm tra lại';
            } else {
                out = `Kết quả: ${resultRaw}`;
            }
            const bits = [];
            if (method) bits.push(method);
            if (od) bits.push(`OD ${od}`);
            if (os) bits.push(`OS ${os}`);
            if (bits.length) out += ` (${bits.join(' · ')})`;
            if (hint) out += ` · ${hint}`;
            return out;
        }

        // Astigmatism axis
        if (/astigmatism|loạn thị/.test(type)) {
            const axis = find(['trục trụ âm', 'axis']);
            if (axis) return `Trục trụ âm dự kiến: ${axis}`;
            return 'Chưa đủ dữ liệu để nhận định';
        }

        return '—';
    }

    /**
     * Khởi tạo module (module chủ gọi trong createUI).
     * @param {Object} options helper từ module chủ
     */
    function create(options) {
        options = options || {};
        if (typeof options.escapeHtml === 'function') escapeHtml = options.escapeHtml;
    }

    // API toàn cục nội bộ cho exam_session_manager.js (không thuộc public API cũ).
    window.ClinicalInterpretation = {
        create: create,
        formatClinicalMetrics: formatClinicalMetrics,
        getClinicalInterpretation: getClinicalInterpretation
    };
})();
