/**
 * EMR History Viewer — Kho bệnh án (B8 P3, tách khỏi exam_session_manager.js)
 *
 * Classic script (IIFE), KHÔNG phải ES module — giữ nguyên thứ tự nạp script,
 * không đổi tên toàn cục công khai. Chỉ ĐỌC localStorage; không ghi EMR.
 *
 * Phụ thuộc helper của module chủ (exam_session_manager.js) được truyền vào
 * qua create() để hành vi modal/toast/báo cáo/PDF y hệt bản gốc.
 */
(function () {
    'use strict';

    /**
     * Format timestamp to Vietnamese date string (dd/mm/yyyy HH:MM)
     * @param {number} timestamp - Unix timestamp in milliseconds
     * @returns {string}
     */
    function formatHistoryDate(timestamp) {
        const date = new Date(timestamp);
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        return `${day}/${month}/${year} ${hours}:${minutes}`;
    }

    /**
     * Build CSV text from exam history (tách khỏi download để kiểm thử được).
     * @param {Array} history
     * @returns {string}
     */
    function buildHistoryCSV(history) {
        // Initialize CSV content with UTF-8 BOM and header row
        var csvContent = "\uFEFF" + "Ngày Khám,Tên Bệnh Nhân,Năm sinh (Tuổi),Kết Quả Lâm Sàng\n";

        // Helper to escape cell values for CSV safety
        function escapeCell(value) {
            if (value === null || value === undefined) {
                return '';
            }
            var str = String(value);
            if (str.indexOf(',') !== -1 || str.indexOf('"') !== -1 || str.indexOf('\n') !== -1) {
                return '"' + str.replace(/"/g, '""') + '"';
            }
            return str;
        }

        // Process each exam record
        var i, exam, result, idx, testName, metrics, resultParts, clinicalResults, formattedDate, patientName, patientAge, row;

        for (i = 0; i < history.length; i++) {
            exam = history[i];

            // Format date
            formattedDate = formatHistoryDate(exam.startTime);

            // Patient info
            patientName = exam.patientName || 'N/A';
            const patientYOB = exam.patientYOB || 'N/A';
            const patientAgeValue = exam.patientAge || 'N/A';
            // Combine YOB and age for display: "1990 (36 tuổi)"
            patientAge = (patientYOB !== 'N/A' && patientAgeValue !== 'N/A')
                ? patientYOB + ' (' + patientAgeValue + ' tuổi)'
                : patientYOB;

            // Flatten clinical results
            clinicalResults = 'N/A';
            if (exam.results && exam.results.length > 0) {
                resultParts = [];
                for (idx = 0; idx < exam.results.length; idx++) {
                    result = exam.results[idx];
                    testName = result.test_type || ('Test ' + (idx + 1));
                    metrics = result.clinical_metrics || {};

                    if (typeof metrics === 'object' && Object.keys(metrics).length > 0) {
                        var metricEntries = Object.entries(metrics);
                        var metricParts = [];
                        var m;
                        for (m = 0; m < metricEntries.length; m++) {
                            var metricKey = metricEntries[m][0];
                            var metricValue = metricEntries[m][1];
                            // Bỏ qua giá trị object/array lồng (payload cấu trúc) — tránh "[object Object]".
                            if (metricValue !== null && typeof metricValue === 'object') continue;
                            // Blur = null (Không có Nhòe) hiển thị X thay vì "null".
                            if (metricValue === null && /blur/i.test(String(metricKey))) {
                                metricValue = 'X';
                            }
                            metricParts.push(metricKey + ': ' + metricValue);
                        }
                        var metricsStr = metricParts.join(', ');
                        resultParts.push(metricsStr
                            ? '[' + testName + '] ' + metricsStr
                            : '[' + testName + ']');
                    } else if (typeof metrics === 'string' && metrics !== 'N/A') {
                        resultParts.push('[' + testName + '] ' + metrics);
                    } else {
                        resultParts.push('[' + testName + ']');
                    }
                }
                clinicalResults = resultParts.join(' | ');
            }

            // Build CSV row
            row = [
                escapeCell(formattedDate),
                escapeCell(patientName),
                escapeCell(patientAge),
                escapeCell(clinicalResults)
            ].join(',');

            csvContent += row + '\n';
        }

        return csvContent;
    }

    /**
     * Create History Viewer UI (Button + Modal) và trả về API điều khiển.
     *
     * @param {Object} options
     * @param {string} options.historyKey           - Khóa localStorage EMR history
     * @param {Function} options.normalizeString    - Chuẩn hóa tìm kiếm không dấu
     * @param {Function} options.showModal          - Helper hiện modal của module chủ
     * @param {Function} options.hideModal          - Helper ẩn modal của module chủ
     * @param {Function} options.showToast          - Helper toast của module chủ
     * @param {Function} options.showReportModal    - Mở báo cáo chi tiết bệnh án
     * @param {Function} options.exportPDF          - Xuất PDF một bệnh án
     * @param {Function} options.allowTypingInModal - Chặn hotkey toàn cục trong modal
     * @returns {Object|null} API điều khiển (null nếu thiếu navbar)
     */
    function create(options) {
        const historyKey = options.historyKey;
        const normalizeString = options.normalizeString;
        const showModal = options.showModal;
        const hideModal = options.hideModal;
        const showToast = options.showToast;
        const showReportModal = options.showReportModal;
        const exportPDF = options.exportPDF;
        const allowTypingInModal = options.allowTypingInModal;

        let modal = null;

        const navbarHeader = document.getElementById('sidebar-header');
        if (!navbarHeader) {
            console.warn('[EMRHistory] Navbar header not found');
            return null;
        }

        const historyBtn = document.createElement('button');
        historyBtn.id = 'history-viewer-btn';
        // nav-btn: đăng ký với thuật toán điều hướng bàn phím 2D trong main.js (updateMenuFocus)
        historyBtn.className = 'header-tool-btn nav-btn vt-btn';
        historyBtn.setAttribute('title', 'Kho bệnh án');
        historyBtn.setAttribute('aria-label', 'Kho bệnh án');
        historyBtn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><ellipse cx="12" cy="5" rx="9" ry="3"></ellipse><path d="M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5"></path><path d="M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3"></path></svg>';

        // Cụm chức năng phòng khám nằm SAU nút toàn màn hình; neo vào #sidebar-title
        // để nút Lịch sử đứng sau cụm khám + cài đặt hiện có.
        navbarHeader.insertBefore(historyBtn, navbarHeader.querySelector('#sidebar-title'));

        historyBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            openModal();
        });

        modal = document.createElement('div');
        modal.id = 'history-modal';
        modal.className = 'exam-modal';

        const modalContent = document.createElement('div');
        modalContent.className = 'exam-modal-content history-modal-content';
        modalContent.style.maxWidth = '900px';
        modalContent.style.width = '94%';

        const modalHeader = document.createElement('div');
        modalHeader.className = 'exam-modal-header';
        const headerH3 = document.createElement('h3');
        headerH3.textContent = '\uD83D\uDCCB Kho Bệnh Án';
        const headerClose = document.createElement('button');
        headerClose.className = 'exam-modal-close';
        headerClose.type = 'button';
        headerClose.innerHTML = '&times;';
        modalHeader.appendChild(headerH3);
        modalHeader.appendChild(headerClose);

        const modalBody = document.createElement('div');
        modalBody.className = 'exam-modal-body history-modal-body';

        // Create search container with export button wrapper
        const searchWrapper = document.createElement('div');
        searchWrapper.className = 'search-export-wrapper';
        searchWrapper.style.cssText = 'display: flex; gap: 10px; align-items: center; margin-bottom: 8px;';

        const searchContainer = document.createElement('div');
        searchContainer.className = 'history-search-container';
        searchContainer.style.cssText = 'flex: 1;';

        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.id = 'history-search';
        searchInput.placeholder = '\uD83D\uDD0D Tìm tên bệnh nhân...';
        searchInput.addEventListener('input', function() {
            renderTable(this.value.trim());
        });
        searchContainer.appendChild(searchInput);

        // Export CSV Button
        const exportCsvBtn = document.createElement('button');
        exportCsvBtn.id = 'btn-export-csv';
        exportCsvBtn.className = 'exam-btn export-csv-btn';
        exportCsvBtn.textContent = '\uD83D\uDCCA Xuất Excel';
        exportCsvBtn.setAttribute('title', 'Xuất dữ liệu lịch sử ra file CSV (Excel)');
        exportCsvBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            exportCSV();
        });

        searchWrapper.appendChild(searchContainer);
        searchWrapper.appendChild(exportCsvBtn);

        const resultsCount = document.createElement('div');
        resultsCount.id = 'history-results-count';
        resultsCount.style.cssText = 'font-size: 13px; color: var(--gray-500); margin-top: 8px; font-weight: 500;';
        searchWrapper.appendChild(resultsCount);

        // Record count info (current/200)
        const recordCountInfo = document.createElement('div');
        recordCountInfo.id = 'history-record-count-info';
        recordCountInfo.style.cssText = 'font-size: 12px; color: var(--gray-400); margin-top: 4px; font-style: italic;';
        searchWrapper.appendChild(recordCountInfo);

        const tableContainer = document.createElement('div');
        tableContainer.id = 'history-table-container';
        tableContainer.className = 'history-table-container';
        tableContainer.style.cssText = 'margin-top: 16px; border: 1px solid var(--gray-200); border-radius: var(--radius-md); overflow: auto; max-height: 500px; box-shadow: var(--shadow-sm);';

        const table = document.createElement('table');
        table.id = 'history-table';
        table.className = 'history-table';
        table.style.cssText = 'width: 100%; border-collapse: collapse; font-size: 13.5px;';

        const thead = document.createElement('thead');
        thead.style.cssText = 'position: sticky; top: 0; z-index: 10;';
        const theadRow = document.createElement('tr');
        theadRow.style.cssText = 'background: linear-gradient(180deg, var(--exam-primary) 0%, #1d4ed8 100%);';
        ['Ngày khám', 'Bệnh nhân', 'Năm sinh', 'Thao tác'].forEach(text => {
            const th = document.createElement('th');
            th.textContent = text;
            th.style.cssText = 'padding: 12px 14px; text-align: left; font-weight: 600; font-size: 12.5px; letter-spacing: 0.04em; text-transform: uppercase; color: white; border: none;';
            if (text === 'Thao tác') {
                th.style.textAlign = 'center';
                th.style.width = '140px';
            }
            theadRow.appendChild(th);
        });
        thead.appendChild(theadRow);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        tbody.id = 'history-tbody';
        tbody.style.cssText = 'background: white;';
        table.appendChild(tbody);
        tableContainer.appendChild(table);

        const emptyState = document.createElement('div');
        emptyState.id = 'history-empty-state';
        emptyState.style.cssText = 'text-align: center; padding: 40px 20px; color: var(--gray-400); font-style: italic; display: none;';
        emptyState.textContent = 'Chưa có bệnh án nào trong lịch sử.';

        const formActions = document.createElement('div');
        formActions.className = 'form-actions';
        formActions.style.marginTop = '20px';

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'exam-btn cancel-btn';
        closeBtn.textContent = 'Đóng';
        closeBtn.addEventListener('click', function() {
            hideModal(modal);
        });
        formActions.appendChild(closeBtn);

        modalBody.appendChild(searchWrapper);
        modalBody.appendChild(tableContainer);
        modalBody.appendChild(emptyState);
        modalBody.appendChild(formActions);

        modalContent.appendChild(modalHeader);
        modalContent.appendChild(modalBody);
        modal.appendChild(modalContent);

        headerClose.addEventListener('click', function() {
            hideModal(modal);
        });

        modal.addEventListener('click', function(e) {
            if (e.target === modal) {
                hideModal(modal);
            }
        });

        document.body.appendChild(modal);
        allowTypingInModal(modal);
        renderTable();

        /**
         * Open History Modal and render table
         */
        function openModal() {
            renderTable();
            showModal(modal);
        }

        /**
         * Render history table with optional search filter
         * @param {string} searchTerm - Optional search term
         */
        function renderTable(searchTerm = '') {
            try {
                let history = localStorage.getItem(historyKey);
                history = history ? JSON.parse(history) : [];

                const tbody = document.getElementById('history-tbody');
                const emptyState = document.getElementById('history-empty-state');
                const resultsCount = document.getElementById('history-results-count');

                if (!tbody) return;

                let filtered = history;
                if (searchTerm) {
                    // Tìm không dấu: "nguyen van a" khớp "Nguyễn Văn A".
                    const term = normalizeString(searchTerm);
                    filtered = history.filter(exam => {
                        const haystack = normalizeString(
                            [exam.patientName, exam.patientYOB, exam.patientId].filter(Boolean).join(' ')
                        );
                        return haystack.includes(term);
                    });
                }

                if (resultsCount) {
                    resultsCount.textContent = filtered.length === history.length
                        ? `Hiển thị tất cả: ${history.length} bệnh án`
                        : `Tìm thấy: ${filtered.length} / ${history.length} bệnh án`;
                }

                // Update record count info (current/200)
                const recordCountInfo = document.getElementById('history-record-count-info');
                if (recordCountInfo) {
                    recordCountInfo.textContent = 'Đang hiển thị: ' + history.length + '/200 bản ghi';
                }

                tbody.innerHTML = '';

                if (filtered.length === 0) {
                    if (emptyState) {
                        emptyState.style.display = 'block';
                        emptyState.textContent = searchTerm
                            ? `Không tìm thấy bệnh án nào phù hợp với "${searchTerm}"`
                            : 'Chưa có bệnh án nào trong lịch sử.';
                    }
                    return;
                }

                if (emptyState) {
                    emptyState.style.display = 'none';
                }

                filtered.forEach((exam, index) => {
                    const tr = document.createElement('tr');
                    tr.style.cssText = 'transition: background var(--transition-fast);';
                    tr.addEventListener('mouseenter', function() {
                        this.style.background = 'var(--primary-light)';
                    });
                    tr.addEventListener('mouseleave', function() {
                        this.style.background = index % 2 === 0 ? 'white' : 'var(--gray-50)';
                    });

                    const tdDate = document.createElement('td');
                    tdDate.textContent = formatHistoryDate(exam.startTime);
                    tdDate.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); color: var(--gray-600); white-space: nowrap;';
                    tr.appendChild(tdDate);

                    const tdName = document.createElement('td');
                    tdName.textContent = exam.patientName || 'N/A';
                    tdName.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); color: var(--gray-800); font-weight: 600;';
                    tr.appendChild(tdName);

                    const tdYOB = document.createElement('td');
                    const yob = exam.patientYOB || 'N/A';
                    const age = exam.patientAge || 'N/A';
                    // Display "1990 (36 tuổi)" format if both available, otherwise just show what we have
                    if (yob !== 'N/A' && age !== 'N/A') {
                        tdYOB.textContent = `${yob} (${age} tuổi)`;
                    } else {
                        tdYOB.textContent = yob;
                    }
                    tdYOB.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); color: var(--gray-600);';
                    tr.appendChild(tdYOB);

                    const tdActions = document.createElement('td');
                    tdActions.style.cssText = 'padding: 11px 14px; border-bottom: 1px solid var(--gray-100); text-align: center; white-space: nowrap;';

                    const actionsWrapper = document.createElement('div');
                    actionsWrapper.style.cssText = 'display: flex; gap: 8px; justify-content: center;';

                    const viewBtn = document.createElement('button');
                    viewBtn.className = 'history-action-btn view-history-btn';
                    viewBtn.innerHTML = '\uD83D\uDC41\uFE0F Xem';
                    viewBtn.setAttribute('title', 'Xem chi tiết');
                    viewBtn.style.cssText = 'padding: 6px 12px; border: 1px solid var(--gray-300); border-radius: var(--radius-sm); background: white; color: var(--gray-700); font-size: 12px; font-weight: 600; cursor: pointer; transition: all var(--transition-fast); font-family: inherit;';
                    viewBtn.addEventListener('mouseenter', function() {
                        this.style.background = 'var(--primary-light)';
                        this.style.borderColor = 'var(--exam-primary)';
                        this.style.color = 'var(--exam-primary)';
                    });
                    viewBtn.addEventListener('mouseleave', function() {
                        this.style.background = 'white';
                        this.style.borderColor = 'var(--gray-300)';
                        this.style.color = 'var(--gray-700)';
                    });
                    viewBtn.addEventListener('click', function() {
                        hideModal(modal);
                        showReportModal(exam, true);
                    });
                    actionsWrapper.appendChild(viewBtn);

                    const pdfBtn = document.createElement('button');
                    pdfBtn.className = 'history-action-btn pdf-history-btn';
                    pdfBtn.innerHTML = '\uD83D\uDCC4 PDF';
                    pdfBtn.setAttribute('title', 'Xuất PDF');
                    pdfBtn.style.cssText = 'padding: 6px 12px; border: 1px solid var(--gray-300); border-radius: var(--radius-sm); background: white; color: var(--gray-700); font-size: 12px; font-weight: 600; cursor: pointer; transition: all var(--transition-fast); font-family: inherit;';
                    pdfBtn.addEventListener('mouseenter', function() {
                        this.style.background = 'var(--teal-light)';
                        this.style.borderColor = 'var(--exam-teal)';
                        this.style.color = 'var(--exam-teal)';
                    });
                    pdfBtn.addEventListener('mouseleave', function() {
                        this.style.background = 'white';
                        this.style.borderColor = 'var(--gray-300)';
                        this.style.color = 'var(--gray-700)';
                    });
                    pdfBtn.addEventListener('click', function() {
                        exportPDF(exam);
                    });
                    actionsWrapper.appendChild(pdfBtn);

                    tdActions.appendChild(actionsWrapper);
                    tr.appendChild(tdActions);
                    tbody.appendChild(tr);
                });
            } catch (e) {
                console.error('[EMRHistory] Failed to render history table:', e);
                showToast('Lỗi: Không thể tải danh sách bệnh án');
            }
        }

        /**
         * Export exam history to CSV file with UTF-8 BOM for Excel compatibility
         */
        function exportCSV() {
            try {
                var history = localStorage.getItem(historyKey);
                history = history ? JSON.parse(history) : [];

                if (!history || history.length === 0) {
                    showToast('Không có dữ liệu để xuất');
                    return;
                }

                var csvContent = buildHistoryCSV(history);

                // Create Blob with UTF-8 encoding
                var blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });

                // Create hidden anchor for download
                var link = document.createElement('a');
                var url = URL.createObjectURL(blob);
                var now = new Date();
                var dateStr = now.getFullYear() +
                    String(now.getMonth() + 1).padStart(2, '0') +
                    String(now.getDate()).padStart(2, '0') + '_' +
                    String(now.getHours()).padStart(2, '0') +
                    String(now.getMinutes()).padStart(2, '0') +
                    String(now.getSeconds()).padStart(2, '0');
                var filename = 'Thong_Ke_Kham_Mat_' + dateStr + '.csv';

                link.href = url;
                link.download = filename;
                link.style.display = 'none';

                // Append, click, cleanup
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                URL.revokeObjectURL(url);

                showToast('Đã tải xuống file Excel (' + history.length + ' bản ghi)');
            } catch (e) {
                console.error('[ExamSessionManager] CSV export failed:', e);
                showToast('Lỗi: Không thể tạo file CSV');
            }
        }

        return {
            modal: modal,
            open: openModal,
            render: renderTable,
            exportCSV: exportCSV,
            buildCSV: buildHistoryCSV,
            formatDate: formatHistoryDate
        };
    }

    // API toàn cục nội bộ cho exam_session_manager.js (không thuộc public API cũ).
    window.EMRHistoryViewer = {
        create: create,
        buildCSV: buildHistoryCSV,
        formatDate: formatHistoryDate
    };
})();
