/**
 * Clinical Report — Báo cáo EMR Phần I + In/PDF
 * (B8 P5, tách khỏi exam_session_manager.js)
 *
 * Classic script (IIFE), KHÔNG phải ES module — giữ nguyên thứ tự nạp script.
 * Toàn bộ HTML báo cáo, luồng modal "Chỉ xem kết quả", in và xuất PDF giữ y hệt
 * bản gốc (từng ký tự). Helper của module chủ (modal/toast, reset phiên, nhận
 * định lâm sàng, header phòng khám) được truyền vào qua create().
 *
 * API nội bộ: window.ClinicalReport (không thuộc public API cũ).
 */
(function () {
    'use strict';

    // Tham chiếu DOM do module chủ tạo trong createUI(); create() gán lại.
    let reportModal = null;
    let printContainer = null;

    // Helper của module chủ (exam_session_manager.js). Giá trị dự phòng chỉ chạy
    // khi create() chưa được gọi (trước DOMContentLoaded).
    let showModal = function (modal) {
        if (!modal) return;
        modal.style.display = 'flex';
    };
    let hideModal = function (modal) {
        if (!modal) return;
        modal.style.display = 'none';
    };
    let showToast = function (message) {
        if (typeof window.showGlobalToast === 'function') window.showGlobalToast(message, 'info');
    };
    let resetSession = function () {};
    let escapeHtml = function (value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };
    let getClinicalInterpretation = function () { return '—'; };
    let formatClinicalMetrics = function () { return 'N/A'; };
    let generateClinicHeaderHTML = function () { return ''; };

    // Ép timestamp (ms number | chuỗi ISO) → epoch ms. Bản dự phòng y hệt
    // _tsMs() của module chủ; create() ghi đè bằng hàm thật.
    let _tsMs = function (ts) {
        if (ts == null || ts === '') return NaN;
        const n = (typeof ts === 'number') ? ts : new Date(ts).getTime();
        return isNaN(n) ? NaN : n;
    };

    /**
     * Helper: Generate report HTML for both Modal View and Print
     * @param {boolean} isPrintMode - true for print layout, false for modal layout
     * @returns {string}
     */
    /**
     * Helper: Generate report HTML for both Modal View and Print
     * @param {boolean} isPrintMode - true for print layout, false for modal layout
     * @param {Object|null} examData - Optional exam data object. Defaults to window.__currentExam
     * @returns {string}
     */
    /**
     * Badge cảnh báo "Chưa hiệu chuẩn màn hình" trên báo cáo (modal + PDF).
     * Hiện khi: chưa có pxPerMm, hoặc đang ở chế độ demo (bỏ qua hiệu chỉnh),
     * hoặc màn hình hiện tại khác lúc hiệu chuẩn.
     * @returns {string} HTML (rỗng nếu đã hiệu chuẩn đúng)
     */
    function generateUncalibratedBadge() {
        try {
            const isDemo = sessionStorage.getItem('vision-demo-uncalibrated') === '1';
            const valid = (typeof window.isCalibrationValid === 'function')
                ? window.isCalibrationValid()
                : (parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm') || '0') > 0);
            if (valid && !isDemo) return '';
            const why = isDemo
                ? 'Đang xem demo (bỏ qua hiệu chuẩn trong phiên này)'
                : 'Màn hình chưa được hiệu chuẩn thẻ tín dụng';
            return `
                <div style="background:#fef3c7; border:2px solid #f59e0b; color:#92400e; border-radius:8px;
                            padding:10px 14px; margin:12px 0; font-size:13px; font-weight:600; text-align:center;">
                    ⚠️ ${why} — Kết quả đo có thể KHÔNG chính xác về mặt lâm sàng.
                </div>
            `;
        } catch (e) {
            return '';
        }
    }

    function generateReportHTML(isPrintMode, examData = null) {
        const exam = examData || window.__currentExam;
        const startDate = new Date(exam.startTime);
        
        let formattedDate, formattedTime;
        if (isPrintMode) {
            formattedDate = startDate.toLocaleDateString('vi-VN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            });
        } else {
            formattedDate = startDate.toLocaleDateString('vi-VN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            });
            formattedTime = startDate.toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit'
            });
        }

        // Build patient info rows (supports both old format with patientYOB and legacy format without)
        // [XSS] Mọi chuỗi nhập tay (họ tên, năm sinh) được escape trước khi chèn vào HTML
        const patientYOB = exam.patientYOB || 'N/A';
        const patientAge = exam.patientAge || 'N/A';
        const safePatientName = escapeHtml(exam.patientName);
        const safePatientYOB = escapeHtml(patientYOB);
        const safePatientAge = escapeHtml(patientAge);
        const ageSuffix = (patientYOB !== 'N/A' && patientAge !== 'N/A')
            ? ` (${safePatientAge} tuổi)`
            : '';
        let patientInfoRows = '';

        if (isPrintMode) {
            patientInfoRows = `
                <tr><td class="label">Họ và tên:</td><td>${safePatientName}</td></tr>
                <tr><td class="label">Năm sinh:</td><td>${safePatientYOB}${ageSuffix}</td></tr>
                <tr><td class="label">Ngày khám:</td><td>${formattedDate}</td></tr>
            `;
        } else {
            patientInfoRows = `
                <tr><td class="label">Họ và tên:</td><td>${safePatientName}</td></tr>
                <tr><td class="label">Năm sinh:</td><td>${safePatientYOB}${ageSuffix}</td></tr>
                <tr><td class="label">Ngày khám:</td><td>${formattedDate} ${formattedTime || ''}</td></tr>
            `;
        }

        let html = '';

        if (isPrintMode) {
            // Print mode HTML structure
            html += `<div class="print-report">`;

            // Inject clinic header if settings exist
            const clinicHeader = generateClinicHeaderHTML();
            if (clinicHeader) {
                html += clinicHeader;
            }

            html += `
                <div class="print-header">
                    <h1>PHÒNG KHÁM NHÃN KHOA</h1>
                    <h2>BÁO CÁO KẾT QUẢ KHÁM MẮT</h2>
                </div>
                ${generateUncalibratedBadge()}
                <div class="print-patient-info">
                    <h3>THÔNG TIN BỆNH NHÂN</h3>
                    <table class="print-table">
                        ${patientInfoRows}
                    </table>
                </div>
                <div class="print-results">
                    <!-- PHẦN I: KHÁM & CHẨN ĐOÁN -->
                    <h3 style="font-size: 18px; font-weight: bold; color: #1e293b; margin-bottom: 15px; padding-bottom: 8px; border-bottom: 2px solid #10b981;">PHẦN I: KHÁM & CHẨN ĐOÁN</h3>
            `;
        } else {
            // Modal view HTML structure
            // Inject clinic header if settings exist
            const clinicHeader = generateClinicHeaderHTML();
            if (clinicHeader) {
                html += `<div class="clinic-report-header-wrapper">${clinicHeader}</div>`;
            }

            html += `
                <div class="report-patient-info">
                    <h4>Thông tin bệnh nhân</h4>
                    <table class="report-table">
                        ${patientInfoRows}
                    </table>
                </div>
                ${generateUncalibratedBadge()}
                <div class="report-results">
                    <!-- PHẦN I: KHÁM & CHẨN ĐOÁN -->
                    <h4 style="font-size: 16px; font-weight: bold; color: #1e293b; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 2px solid #10b981;">PHẦN I: KHÁM & CHẨN ĐOÁN</h4>
            `;
        }

        // [CẢI THIỆN] Chỉ hiển thị PHIÊN HIỆN TẠI trên báo cáo: exam trong RAM đã
        // hydrate TOÀN BỘ lịch sử bệnh nhân từ emr_patient_sessions — nếu không
        // lọc, báo cáo (modal / in / PDF) sẽ trùng lặp kết quả các phiên trước.
        // Áp dụng cho mọi nguồn (currentExam, history) khi có startTime hợp lệ.
        const reportStartTs = Number(exam.startTime) || 0;
        const _inCurrentSession = (r) => {
            if (!r || r.timestamp == null || !reportStartTs) return true;
            const ts = _tsMs(r.timestamp);
            return !isNaN(ts) && ts >= reportStartTs;
        };

        // [FIX] Guard legacy: phiên khám cũ có thể không có mảng results
        const examResults = (Array.isArray(exam.results) ? exam.results : []).filter(_inCurrentSession);
        const reportTherapyRecords = (Array.isArray(exam.therapy_records) ? exam.therapy_records : []).filter(_inCurrentSession);

        // A6 — Tách bản ghi Tóm tắt Khúc xạ & Hai mắt khỏi bảng test lẻ:
        // chỉ dựng 1 khối .emr-rsum-card từ bản ghi mới nhất trong phiên.
        const _isRefractionSummary = (r) => {
            if (!r || typeof r !== 'object') return false;
            const id = String(r.testId || r.test_id || '').trim();
            const type = String(r.test_type || '').trim();
            return id === 'emr-refraction-summary' || type === 'Tóm tắt Khúc xạ & Hai mắt';
        };
        // A2 — Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA): dựng 1 khối
        // .emr-bnear-card từ bản ghi mới nhất trong phiên, không lặp ở bảng test lẻ.
        const _isBinocularNear = (r) => {
            if (!r || typeof r !== 'object') return false;
            const id = String(r.testId || r.test_id || '').trim();
            const type = String(r.test_type || '').trim();
            return id === 'binocular-near-assessment' ||
                type === 'Khám Hai mắt & Điều tiết Gần (CISS · NPC · NRA/PRA)';
        };
        const refractionResults = examResults.filter(_isRefractionSummary);
        const binocularNearResults = examResults.filter(_isBinocularNear);
        const reportResults = examResults.filter((r) => !_isRefractionSummary(r) && !_isBinocularNear(r));
        let rsumCardHtml = '';
        if (refractionResults.length > 0 && window.EmrRefractionModel &&
            typeof window.EmrRefractionModel.buildReportSummaryHTML === 'function') {
            let latest = refractionResults[0];
            let latestTs = _tsMs(latest.timestamp);
            if (isNaN(latestTs)) latestTs = -Infinity;
            for (let i = 1; i < refractionResults.length; i++) {
                let ts = _tsMs(refractionResults[i].timestamp);
                if (isNaN(ts)) ts = -Infinity;
                if (ts >= latestTs) {
                    latest = refractionResults[i];
                    latestTs = ts;
                }
            }
            try {
                rsumCardHtml = window.EmrRefractionModel.buildReportSummaryHTML(latest, !!isPrintMode) || '';
            } catch (e) {
                rsumCardHtml = '';
            }
        }
        if (rsumCardHtml) html += rsumCardHtml;
        let bnearCardHtml = '';
        if (binocularNearResults.length > 0 && window.EmrBinocularNearModel &&
            typeof window.EmrBinocularNearModel.buildReportSummaryHTML === 'function') {
            let latest = binocularNearResults[0];
            let latestTs = _tsMs(latest.timestamp);
            if (isNaN(latestTs)) latestTs = -Infinity;
            for (let i = 1; i < binocularNearResults.length; i++) {
                let ts = _tsMs(binocularNearResults[i].timestamp);
                if (isNaN(ts)) ts = -Infinity;
                if (ts >= latestTs) {
                    latest = binocularNearResults[i];
                    latestTs = ts;
                }
            }
            try {
                bnearCardHtml = window.EmrBinocularNearModel.buildReportSummaryHTML(latest, !!isPrintMode) || '';
            } catch (e) {
                bnearCardHtml = '';
            }
        }
        if (bnearCardHtml) html += bnearCardHtml;

        // [P#4] Sắp xếp kết quả theo thứ tự lâm sàng chuẩn để Báo cáo EMR liền mạch:
        // 1) Thị lực Nhìn Xa → 2) Nhìn Gần → 3) Tương phản → 4) Hình nổi → 5) còn lại
        const CLINICAL_ORDER = {
            'Auto Distance VA': 1, 'Auto BCVA (Crowding Eval)': 1, 'Tumbling E': 1,
            'LogMAR Distance VA': 1, 'ETDRS Distance VA': 1, 'Snellen Chart': 1,
            'Auto Near VA': 2, 'Near LogMAR': 2, 'Near Lea Symbols': 2,
            'Auto Contrast E': 3, 'Retina Pelli-Robson': 3, 'Retina Contrast': 3,
            'Auto Stereo Random Dot': 4, 'Worth 4 Dot': 4,
            'Worth 4 Dot (Xa)': 4, 'Worth 4 Dot (Gần)': 4.1,
            'Aniseikonia & Cyclotorsion (Kính Đỏ–Xanh)': 4.2,
            'Vận nhãn đọc số kiểu DEM (DEM-Style)': 4.3,
            'HRR Color Vision (Screening)': 5,
        };
        const _clinicalRank = (r) => (r && CLINICAL_ORDER[r.test_type] != null) ? CLINICAL_ORDER[r.test_type] : 5;
        const orderedResults = reportResults.slice().sort((a, b) => _clinicalRank(a) - _clinicalRank(b));

        if (orderedResults.length === 0) {
            if (!rsumCardHtml && !bnearCardHtml) html += '<p>Chưa có kết quả bài test nào.</p>';
        } else {
            if (isPrintMode) {
                html += `
                    <table class="print-table results-table">
                        <thead>
                            <tr><th>STT</th><th>Tên bài test</th><th>Kết quả lâm sàng</th><th>Nhận định Lâm sàng Tham chiếu</th></tr>
                        </thead>
                        <tbody>
                `;
            } else {
                html += `
                    <table class="report-table results-table">
                        <thead>
                            <tr><th>STT</th><th>Tên bài test</th><th>Kết quả lâm sàng</th><th>Nhận định Lâm sàng Tham chiếu</th><th>Thời gian</th></tr>
                        </thead>
                        <tbody>
                `;
            }

            orderedResults.forEach((result, index) => {
                const resultTime = new Date(result.timestamp);
                const timeStr = resultTime.toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit'
                });
                const metricsStr = formatClinicalMetrics(result.clinical_metrics);
                const reportTestType = (window.BinocularDistanceModel &&
                    typeof window.BinocularDistanceModel.getReportTestTypeLabel === 'function')
                    ? window.BinocularDistanceModel.getReportTestTypeLabel(result)
                    : result.test_type;
                const safeTestType = escapeHtml(reportTestType);
                const interpretation = escapeHtml(getClinicalInterpretation(result));

                if (isPrintMode) {
                    html += `
                        <tr>
                            <td>${index + 1}</td>
                            <td>${safeTestType}</td>
                            <td>${metricsStr}</td>
                            <td>${interpretation}</td>
                        </tr>
                    `;
                } else {
                    html += `
                        <tr>
                            <td>${index + 1}</td>
                            <td>${safeTestType}</td>
                            <td>${metricsStr}</td>
                            <td>${interpretation}</td>
                            <td>${timeStr}</td>
                        </tr>
                    `;
                }
            });

            html += '</tbody></table>';
        }

        // ================================================================
        //  UNIFIED REPORT: Add PART I header & PART II Therapy Section
        //  Position: After results table, before footer
        // ================================================================
        
        if (isPrintMode) {
            html += `
                </div>
                <!-- PHẦN I: KHÁM & CHẨN ĐOÁN - Header already added above results table -->
                
                <!-- PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY) -->
                <div class="therapy-report-section" style="margin-top: 30px; page-break-inside: avoid;">
                    <h3 style="font-size: 18px; font-weight: bold; color: #1e293b; margin-bottom: 15px; padding-bottom: 8px; border-bottom: 2px solid #3b82f6;">PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY)</h3>
                    ${window.generateTherapyReportHTML ? window.generateTherapyReportHTML(exam.patientId || '', reportTherapyRecords) : '<p style="font-style: italic; color: #64748b;">Không có dữ liệu huấn luyện.</p>'}
                </div>
                
                <div class="print-footer">
                    <p>--- HẾT ---</p>
                    <p><em>Báo cáo được tạo tự động bởi Hệ thống Khám Mắt</em></p>
                </div>
            </div>
            `;
        } else {
            html += `
                </div>
                <!-- PHẦN I: KHÁM & CHẨN ĐOÁN - Header already added above results table -->
                
                <!-- PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY) -->
                <div class="therapy-report-section" style="margin-top: 30px;">
                    <h4 style="font-size: 16px; font-weight: bold; color: #1e293b; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 2px solid #3b82f6;">PHẦN II: HUẤN LUYỆN THỊ GIÁC (VISION THERAPY)</h4>
                    ${window.generateTherapyReportHTML ? window.generateTherapyReportHTML(exam.patientId || '', reportTherapyRecords) : '<p style="font-style: italic; color: #64748b;">Không có dữ liệu huấn luyện.</p>'}
                </div>
            </div>
            `;
        }

        return html;
    }

    /**
     * Show report in modal view ("Chỉ xem kết quả")
     * @param {Object|null} examData - Optional exam data object. Defaults to window.__currentExam
     * @param {boolean} isFromHistory - True if viewing from history (prevents saveToHistory on close)
     */
    function showReportModal(examData = null, isFromHistory = false) {
        const exam = examData || window.__currentExam;
        if (!exam) return;

        // Temporarily replace current exam for rendering
        const originalExam = window.__currentExam;
        window.__currentExam = exam;

        const reportContent = document.getElementById('report-content');
        if (!reportContent) {
            window.__currentExam = originalExam;
            return;
        }

        // Generate and inject report HTML using shared helper
        reportContent.innerHTML = generateReportHTML(false, exam);

        // Get the reset button and remove old listeners before adding new ones
        const resetBtn = document.getElementById('reset-session-btn');
        if (resetBtn) {
            // Clone and replace to remove all event listeners
            const newResetBtn = resetBtn.cloneNode(true);
            resetBtn.parentNode.replaceChild(newResetBtn, resetBtn);

            if (isFromHistory === true) {
                // History mode: Just close modal, NO resetSession
                newResetBtn.textContent = 'Đóng';
                newResetBtn.addEventListener('click', function() {
                    hideModal(reportModal);
                    // Restore original exam state
                    window.__currentExam = originalExam;
                });
            } else {
                // Normal mode: Close and reset session
                newResetBtn.textContent = 'Đóng & Hoàn Tất Khám';
                newResetBtn.addEventListener('click', function() {
                    hideModal(reportModal);
                    resetSession();
                });
            }
        }

        showModal(reportModal);
    }

    /**
     * Print report ("In Hồ Sơ")
     * Creates div, appends to body, waits 300ms for repaint, then calls window.print()
     * Uses window.onafterprint to cleanup and reset session
     */
    function printReport() {
        if (!window.__currentExam) return;

        // Generate report HTML using shared helper
        const reportHTML = generateReportHTML(true);

        // Create/Update print container and append to body
        printContainer.innerHTML = reportHTML;
        printContainer.style.display = 'block';
        document.body.appendChild(printContainer);

        // Wait 300ms for browser to repaint DOM before printing
        setTimeout(() => {
            window.print();
        }, 300);
    }

    // Hook afterprint để dọn dẹp sau khi hộp thoại in đóng.
    // Dùng addEventListener thay vì gán window.onafterprint (tránh ghi đè handler khác).
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const _handleAfterPrint = function() {
            // Remove print container from DOM
            if (printContainer && printContainer.parentNode) {
                printContainer.parentNode.removeChild(printContainer);
            }
            // Reset session after print completes
            resetSession();
        };
        if (window.__examAfterPrintBound !== true) {
            window.__examAfterPrintBound = true;
            window.addEventListener('afterprint', _handleAfterPrint);
        }
    }

    /**
     * Export report as PDF file using html2pdf.js
     * Creates a temporary element, renders it to PDF, and triggers download
     */
    /**
     * Export report as PDF file using html2pdf.js
     * @param {Object|null} examData - Optional exam data object. Defaults to window.__currentExam
     */
    function exportPDF(examData = null) {
        const exam = examData || window.__currentExam;
        if (!exam) return;

        // Check if html2pdf library is loaded
        if (typeof html2pdf === 'undefined') {
            console.error('[ExamSessionManager] html2pdf library not loaded');
            showToast('Lỗi: Thư viện xuất PDF chưa được tải');
            return;
        }

        // Generate report HTML using shared helper (print mode)
        const element = document.createElement('div');
        element.className = 'print-report-container';
        element.innerHTML = generateReportHTML(true, exam);

        // [FIX] PDF trắng tinh: html2canvas (bundle html2pdf 0.10.1) đo sai chiều
        // cao = 0 khi phần tử được chụp có position: fixed/absolute. Phải giữ phần
        // tử ở flow tĩnh (position: static) với height:auto để chụp TRỌN nội dung
        // (kể cả báo cáo nhiều trang), rồi đặt nó vào wrapper off-screen để không
        // hiện flash khi đang render.
        // [FIX] Header/tên phòng khám bị cụt phía phải: html2pdf giới hạn chiều rộng
        // chụp đúng bằng vùng in được (A4 210mm − 2×margin 10mm = 190mm ≈ 719px);
        // phần tử rộng hơn (794px) sẽ bị CẮT BỎ phần thừa bên phải (chữ canh phải
        // như tên phòng khám/bác sĩ mất trước tiên). Nên đặt đúng width 190mm.
        element.style.cssText = 'position: static; width: 190mm; height: auto; overflow: visible; ' +
            'padding: 24px; margin: 0; color: #000; background: #fff; ' +
            'font-family: "Times New Roman", serif; box-sizing: border-box;';
        const printWrapper = document.createElement('div');
        printWrapper.style.cssText = 'position: absolute; top: 0; left: -9999px; width: 190mm; pointer-events: none;';
        printWrapper.appendChild(element);
        document.body.appendChild(printWrapper);

        // Create safe filename from patient name and date
        const date = new Date(exam.startTime);
        const dateStr = date.toISOString().slice(0, 10).replace(/-/g, '');
        const safeName = exam.patientName
            .replace(/[^a-z0-9A-Z_À-ỹ]/gi, '_')
            .replace(/\s+/g, '_');
        const filename = `Kham_Mat_${safeName}_${dateStr}.pdf`;

        // PDF configuration
        const opt = {
            margin:       10,
            filename:     filename,
            image:        { type: 'jpeg', quality: 0.98 },
            html2canvas:  { scale: 2, useCORS: true, letterRendering: true },
            jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };

        // Show loading toast
        showToast('Đang tạo file PDF...');

        // Generate and save PDF
        html2pdf().set(opt).from(element).save().then(() => {
            showToast('Đã tải xuống file PDF thành công');
        }).catch((err) => {
            console.error('[ExamSessionManager] PDF export failed:', err);
            showToast('Lỗi: Không thể tạo file PDF');
        }).finally(() => {
            // Dọn DOM sau khi xong (kể cả lỗi) — chống rò rỉ phần tử
            if (printWrapper.parentNode) {
                printWrapper.parentNode.removeChild(printWrapper);
            }
        });
    }

    /**
     * Khởi tạo module (module chủ gọi sau createUI).
     * @param {Object} options tham chiếu DOM + helper từ module chủ
     */
    function create(options) {
        options = options || {};
        if (options.reportModal !== undefined) reportModal = options.reportModal || null;
        if (options.printContainer !== undefined) printContainer = options.printContainer || null;
        if (typeof options.showModal === 'function') showModal = options.showModal;
        if (typeof options.hideModal === 'function') hideModal = options.hideModal;
        if (typeof options.showToast === 'function') showToast = options.showToast;
        if (typeof options.resetSession === 'function') resetSession = options.resetSession;
        if (typeof options.escapeHtml === 'function') escapeHtml = options.escapeHtml;
        if (typeof options.getClinicalInterpretation === 'function') getClinicalInterpretation = options.getClinicalInterpretation;
        if (typeof options.formatClinicalMetrics === 'function') formatClinicalMetrics = options.formatClinicalMetrics;
        if (typeof options.generateClinicHeaderHTML === 'function') generateClinicHeaderHTML = options.generateClinicHeaderHTML;
        if (typeof options.tsMs === 'function') _tsMs = options.tsMs;
    }

    // API toàn cục nội bộ cho exam_session_manager.js (không thuộc public API cũ).
    window.ClinicalReport = {
        create: create,
        generateReportHTML: generateReportHTML,
        showReportModal: showReportModal,
        printReport: printReport,
        exportPDF: exportPDF
    };
})();
