/**
 * Clinic Settings — Cài đặt phòng khám, hiệu chuẩn màu, header báo cáo
 * (B8 P4, tách khỏi exam_session_manager.js)
 *
 * Classic script (IIFE), KHÔNG phải ES module — giữ nguyên thứ tự nạp script.
 * DOM modal, khóa localStorage, bảng màu hiệu chuẩn và header báo cáo giữ y hệt
 * bản gốc; helper modal/toast của module chủ được truyền vào qua create().
 *
 * API nội bộ: window.ClinicSettings (không thuộc public API cũ).
 */
(function () {
    'use strict';

    // Khóa localStorage — giữ nguyên giá trị bản gốc; create() ghi đè bằng hằng
    // số của module chủ để chỉ còn một nguồn sự thật.
    let CLINIC_SETTINGS_KEY = 'vision_clinic_settings';
    let CALIBRATION_KEY = 'vision_color_calibration';

    // Color calibration palettes - 8 shades from dark to light
    const CALIBRATION_PALETTES = {
        red: ['#FF4D4D', '#FF6666', '#FF8080', '#FF9999', '#FFB3B3', '#FFCCCC', '#FFE0E0', '#FFF0F0'],
        cyan: ['#4DFFFF', '#66FFFF', '#80FFFF', '#99FFFF', '#B3FFFF', '#CCFFFF', '#E0FFFF', '#F0FFFF']
    };

    // Clinic Settings Modal element reference
    let clinicSettingsModal = null;

    // Helper của module chủ (exam_session_manager.js). Giá trị dự phòng chỉ chạy
    // khi create() chưa được gọi (trước DOMContentLoaded).
    let hideModal = function (modal) {
        if (!modal) return;
        modal.style.display = 'none';
    };
    let showToast = function (message) {
        if (typeof window.showGlobalToast === 'function') window.showGlobalToast(message, 'info');
    };
    let allowTypingInModal = function () {};
    let showGlobalDialogSafe = function (message, options) {
        if (typeof window.showGlobalDialog === 'function') {
            window.showGlobalDialog(message, options);
        } else {
            alert(message);
        }
    };

    // ===== CLINIC SETTINGS MODULE =====

    /**
     * Helper: Compress image file using canvas to avoid LocalStorage overflow
     * @param {File} file - Image file from input
     * @param {number} maxWidth - Maximum width in pixels
     * @param {number} quality - JPEG quality (0-1)
     * @param {Function} callback - callback(compressedBase64String)
     */
    function compressImage(file, maxWidth, quality, callback) {
        try {
            const reader = new FileReader();
            reader.onload = function(e) {
                const img = new Image();
                img.onload = function() {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;

                    // Scale down to maxWidth
                    if (width > maxWidth) {
                        height = Math.round((height * maxWidth) / width);
                        width = maxWidth;
                    }

                    canvas.width = width;
                    canvas.height = height;

                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);

                    // Export as compressed JPEG
                    const compressedDataUrl = canvas.toDataURL('image/jpeg', quality || 0.8);
                    callback(compressedDataUrl);
                };
                img.onerror = function() {
                    console.error('[ClinicSettings] Failed to load image for compression');
                    callback(null);
                };
                img.src = e.target.result;
            };
            reader.onerror = function() {
                console.error('[ClinicSettings] Failed to read file');
                callback(null);
            };
            reader.readAsDataURL(file);
        } catch (err) {
            console.error('[ClinicSettings] Compression error:', err);
            callback(null);
        }
    }

    /**
     * Load clinic settings from localStorage
     * @returns {Object|null} Settings object or null
     */
    function loadClinicSettings() {
        try {
            const data = (typeof window.SettingsStore !== 'undefined')
                ? window.SettingsStore.get(CLINIC_SETTINGS_KEY)
                : localStorage.getItem(CLINIC_SETTINGS_KEY);
            if (data) {
                return JSON.parse(data);
            }
        } catch (e) {
            console.error('[ClinicSettings] Failed to load settings:', e);
        }
        return null;
    }

    /**
     * Save clinic settings to localStorage
     */
    function saveClinicSettings() {
        try {
            const settingsForm = document.getElementById('clinic-settings-form');
            if (!settingsForm) return;

            const clinicName = settingsForm.querySelector('#clinic-name').value.trim();
            const doctorName = settingsForm.querySelector('#doctor-name').value.trim();
            const address = settingsForm.querySelector('#address').value.trim();
            const logoData = settingsForm.querySelector('#logo-base64').value;

            const settings = {
                clinicName: clinicName,
                doctorName: doctorName,
                address: address,
                logo: logoData || ''
            };

            // Save calibration colors from active swatches
            const selectedRed = document.querySelector('.palette-row.red .color-swatch.active')?.dataset.color || '#FF4D4D';
            const selectedCyan = document.querySelector('.palette-row.cyan .color-swatch.active')?.dataset.color || '#4DFFFF';

            window.__anaglyphColors = { red: selectedRed, cyan: selectedCyan };
            if (typeof window.SettingsStore !== 'undefined') {
                window.SettingsStore.set(CALIBRATION_KEY, JSON.stringify(window.__anaglyphColors));
            } else {
                localStorage.setItem(CALIBRATION_KEY, JSON.stringify(window.__anaglyphColors));
            }

            document.documentElement.style.setProperty('--calibrated-red', selectedRed);
            document.documentElement.style.setProperty('--calibrated-cyan', selectedCyan);
            if (typeof window.loadAnaglyphColors === 'function') window.loadAnaglyphColors();

            if (typeof window.SettingsStore !== 'undefined') {
                window.SettingsStore.set(CLINIC_SETTINGS_KEY, JSON.stringify(settings));
            } else {
                localStorage.setItem(CLINIC_SETTINGS_KEY, JSON.stringify(settings));
            }
            hideModal(clinicSettingsModal);
            showToast('Đã lưu cài đặt phòng khám');

            // Refresh all test views with new anaglyph colors
            if (typeof refreshTestViews === 'function') {
                refreshTestViews();
            }
        } catch (e) {
            console.error('[ClinicSettings] Failed to save settings:', e);
            showToast('Lỗi: Không thể lưu cài đặt');
        }
    }

    /**
     * Create Calibration Section (Red/Cyan color palettes for anaglyph filter calibration)
     * Returns a DOM element to be appended into the clinic settings form.
     */
    function createCalibrationSection() {
        const section = document.createElement('div');
        section.className = 'calibration-section';
        section.style.cssText = 'margin-top: 20px; padding-top: 15px; border-top: 1px solid var(--gray-200);';

        const calTitle = document.createElement('h4');
        calTitle.style.cssText = 'margin: 0 0 5px 0; font-size: 14px; color: var(--gray-800); font-weight: 700;';
        calTitle.textContent = 'Hiệu chuẩn màng lọc khử xuyên âm (Khuyên dùng)';
        section.appendChild(calTitle);

        const calDesc = document.createElement('p');
        calDesc.style.cssText = 'font-size: 12px; color: var(--gray-500); margin: 0 0 15px 0;';
        calDesc.textContent = 'Chọn ô màu biến mất hoàn toàn khi nhìn qua kính lọc tương ứng.';
        section.appendChild(calDesc);

        // Helper function to create palette rows
        const createPalette = (type, titleStr, colorArray) => {
            const wrapper = document.createElement('div');
            const label = document.createElement('span');
            label.style.cssText = 'font-size: 13px; color: var(--gray-600); font-weight: 600; min-width: 60px;';
            label.textContent = titleStr;

            const row = document.createElement('div');
            row.className = `palette-row ${type}`;
            row.style.cssText = 'display: flex; gap: 10px; margin-bottom: 15px; align-items: center;';

            colorArray.forEach(color => {
                const swatch = document.createElement('div');
                swatch.className = 'color-swatch';
                swatch.dataset.color = color;
                swatch.dataset.type = type;
                swatch.style.cssText = 'width: 40px; height: 40px; border-radius: 4px; cursor: pointer; transition: transform 0.2s, border 0.2s, box-shadow 0.2s; border: 1px solid #ccc; background-color: ' + color + ';';

                swatch.addEventListener('click', () => {
                    row.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
                    swatch.classList.add('active');
                });
                row.appendChild(swatch);
            });

            const rowWrapper = document.createElement('div');
            rowWrapper.style.cssText = 'display: flex; align-items: center;';
            rowWrapper.appendChild(label);
            rowWrapper.appendChild(row);

            wrapper.appendChild(rowWrapper);
            section.appendChild(wrapper);
        };

        createPalette('red', 'Đỏ:', CALIBRATION_PALETTES.red);
        createPalette('cyan', 'Lục Lam:', CALIBRATION_PALETTES.cyan);

        return section;
    }

    /**
     * Create Clinic Settings Modal and Settings Button
     */
    function createClinicSettingsUI() {
        // --- Create Settings Button (⚙️) ---
        const navbarHeader = document.getElementById('sidebar-header');
        if (!navbarHeader) {
            console.warn('[ClinicSettings] Navbar header not found');
            return;
        }

        const settingsBtn = document.createElement('button');
        settingsBtn.id = 'clinic-settings-btn';
        // nav-btn: đăng ký với thuật toán điều hướng bàn phím 2D trong main.js (updateMenuFocus)
        settingsBtn.className = 'header-tool-btn nav-btn vt-btn';
        settingsBtn.setAttribute('title', 'Cài đặt phòng khám');
        settingsBtn.setAttribute('aria-label', 'Cài đặt phòng khám');
        settingsBtn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1.08 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1.08z"></path></svg>';

        // Cụm chức năng phòng khám nằm SAU nút toàn màn hình; neo vào #sidebar-title
        // để nút Cài đặt phòng khám đứng sau cụm khám hiện có.
        navbarHeader.insertBefore(settingsBtn, navbarHeader.querySelector('#sidebar-title'));

        // Note: Settings button click is now handled by Global Event Delegation (see bottom of file)

        // --- Create Clinic Settings Modal ---
        clinicSettingsModal = document.createElement('div');
        clinicSettingsModal.id = 'clinic-settings-modal';
        clinicSettingsModal.className = 'exam-modal';

        const modalContent = document.createElement('div');
        modalContent.className = 'exam-modal-content clinic-settings-modal-content';

        // Header
        const modalHeader = document.createElement('div');
        modalHeader.className = 'exam-modal-header';
        const headerH3 = document.createElement('h3');
        headerH3.textContent = 'Cài đặt Phòng khám';
        const headerClose = document.createElement('button');
        headerClose.className = 'exam-modal-close';
        headerClose.type = 'button';
        headerClose.innerHTML = '&times;';
        modalHeader.appendChild(headerH3);
        modalHeader.appendChild(headerClose);

        // Body
        const modalBody = document.createElement('div');
        modalBody.className = 'exam-modal-body';

        const form = document.createElement('form');
        form.id = 'clinic-settings-form';

        // Clinic Name Input
        const group1 = document.createElement('div');
        group1.className = 'form-group';
        const label1 = document.createElement('label');
        label1.setAttribute('for', 'clinic-name');
        label1.textContent = 'Tên phòng khám / Cơ sở y tế:';
        const input1 = document.createElement('input');
        input1.type = 'text';
        input1.id = 'clinic-name';
        input1.name = 'clinic-name';
        input1.placeholder = 'VD: Phòng Khám Mắt Quốc Tế';
        group1.appendChild(label1);
        group1.appendChild(input1);

        // Doctor Name Input
        const group2 = document.createElement('div');
        group2.className = 'form-group';
        const label2 = document.createElement('label');
        label2.setAttribute('for', 'doctor-name');
        label2.textContent = 'Tên Bác sĩ / Kỹ thuật viên:';
        const input2 = document.createElement('input');
        input2.type = 'text';
        input2.id = 'doctor-name';
        input2.name = 'doctor-name';
        input2.placeholder = 'VD: BS. Nguyễn Văn A';
        group2.appendChild(label2);
        group2.appendChild(input2);

        // Address Input
        const group3 = document.createElement('div');
        group3.className = 'form-group';
        const label3 = document.createElement('label');
        label3.setAttribute('for', 'address');
        label3.textContent = 'Địa chỉ:';
        const input3 = document.createElement('input');
        input3.type = 'text';
        input3.id = 'address';
        input3.name = 'address';
        input3.placeholder = 'VD: 123 Đường Lê Lợi, Quận 1, TP.HCM';
        group3.appendChild(label3);
        group3.appendChild(input3);

        // Logo Upload Input
        const group4 = document.createElement('div');
        group4.className = 'form-group';
        const label4 = document.createElement('label');
        label4.setAttribute('for', 'logo-upload');
        label4.textContent = 'Upload Logo (PNG/JPEG):';
        const input4 = document.createElement('input');
        input4.type = 'file';
        input4.id = 'logo-upload';
        input4.name = 'logo-upload';
        input4.accept = 'image/png, image/jpeg';
        group4.appendChild(label4);
        group4.appendChild(input4);

        // Hidden input for base64 logo data
        const logoBase64Input = document.createElement('input');
        logoBase64Input.type = 'hidden';
        logoBase64Input.id = 'logo-base64';
        logoBase64Input.name = 'logo-base64';
        group4.appendChild(logoBase64Input);

        // Logo Preview
        const previewGroup = document.createElement('div');
        previewGroup.className = 'logo-preview-group';
        const previewLabel = document.createElement('span');
        previewLabel.className = 'logo-preview-label';
        previewLabel.textContent = 'Xem trước logo:';
        const previewImg = document.createElement('img');
        previewImg.id = 'logo-preview';
        previewImg.className = 'logo-preview';
        previewImg.alt = 'Logo preview';
        previewImg.style.display = 'none';
        previewGroup.appendChild(previewLabel);
        previewGroup.appendChild(previewImg);

        // Form Actions
        const formActions = document.createElement('div');
        formActions.className = 'form-actions';

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'exam-btn save-settings-btn';
        saveBtn.textContent = 'Lưu Cài Đặt';
        saveBtn.addEventListener('click', saveClinicSettings);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'exam-btn cancel-btn';
        cancelBtn.textContent = 'Hủy';
        cancelBtn.addEventListener('click', function() {
            hideModal(clinicSettingsModal);
        });

        formActions.appendChild(saveBtn);
        formActions.appendChild(cancelBtn);

        // Assemble form
        form.appendChild(group1);
        form.appendChild(group2);
        form.appendChild(group3);
        form.appendChild(group4);
        form.appendChild(previewGroup);
        form.appendChild(createCalibrationSection());
        form.appendChild(formActions);

        // Handle logo file upload with compression
        input4.addEventListener('change', function(e) {
            const file = e.target.files[0];
            if (!file) return;

            // Validate file type
            if (!['image/png', 'image/jpeg'].includes(file.type)) {
                showToast('Chỉ chấp nhận file PNG hoặc JPEG');
                e.target.value = '';
                return;
            }

            // Validate file size (max 5MB before compression)
            if (file.size > 5 * 1024 * 1024) {
                showToast('File quá lớn. Tối đa 5MB');
                e.target.value = '';
                return;
            }

            // Compress and set base64
            compressImage(file, 300, 0.8, function(compressedDataUrl) {
                if (compressedDataUrl) {
                    logoBase64Input.value = compressedDataUrl;
                    previewImg.src = compressedDataUrl;
                    previewImg.style.display = 'block';
                    showToast('Đã nén và xem trước logo thành công');
                } else {
                    showToast('Lỗi: Không thể xử lý hình ảnh');
                    e.target.value = '';
                }
            });
        });

        // Close button handler
        headerClose.addEventListener('click', function() {
            hideModal(clinicSettingsModal);
        });

        // Backdrop click handler
        clinicSettingsModal.addEventListener('click', function(e) {
            if (e.target === clinicSettingsModal) {
                hideModal(clinicSettingsModal);
            }
        });

        // Assemble modal
        modalContent.appendChild(modalHeader);
        modalContent.appendChild(modalBody);
        modalBody.appendChild(form);

        clinicSettingsModal.appendChild(modalContent);

        // Append modal to body
        document.body.appendChild(clinicSettingsModal);

        // Protect form inputs from global hotkey listeners
        allowTypingInModal(clinicSettingsModal);
    }

function openClinicSettingsModal() {
    // 1. Tìm modal trong DOM
    let modal = document.getElementById('clinic-settings-modal') || document.querySelector('.clinic-settings-modal');

    // --- Helper: Render / cập nhật 3 nút Chế độ hiển thị (Tương phản/Độ chói) ---
    // Trạng thái active lấy từ window.__displayManager.currentPreset.
    // Click → window.__displayManager.applyPreset(key) + cập nhật style nút đang chọn.
    // Hỗ trợ CẢ HAI biến thể modal:
    //   1. Modal DOM do createClinicSettingsUI() tạo sẵn (class 'exam-modal')
    //   2. Modal HTML-string do chính hàm này khởi tạo (class 'custom-modal')
    const renderDisplayPresetButtons = () => {
        const dm = window.__displayManager;
        if (!dm || typeof dm.applyPreset !== 'function') return;

        let row = modal.querySelector('#display-preset-row');

        // Nếu modal chưa có section này (vd: modal DOM tạo sẵn lúc init)
        // → chèn Section mới vào trong <form>, ngay TRƯỚC khối .form-actions
        // (nút Lưu/Hủy) để đảm bảo thứ tự: Inputs → Hiệu chuẩn → Chế độ hiển thị → Lưu/Hủy.
        if (!row) {
            const section = document.createElement('div');
            section.className = 'display-preset-section';
            section.style.cssText = 'margin-top: 15px; border-top: 1px solid #ddd; padding-top: 15px;';
            section.innerHTML = `
                <h3 style="margin-bottom: 5px; font-size: 15px;">Chế độ hiển thị (Tương phản/Độ chói)</h3>
                <p style="font-size: 12px; color: #666; margin-bottom: 10px;">Chọn chế độ hiển thị phù hợp. Thay đổi được áp dụng ngay lập tức cho toàn bộ ứng dụng.</p>`;
            row = document.createElement('div');
            row.id = 'display-preset-row';
            row.style.cssText = 'display: flex; gap: 8px; flex-wrap: wrap;';
            section.appendChild(row);

            const form = modal.querySelector('#clinic-settings-form');
            const formActions = form && form.querySelector('.form-actions');

            if (form && formActions) {
                // Biến thể modal DOM (createClinicSettingsUI): chèn trước nút Lưu/Hủy
                form.insertBefore(section, formActions);
            } else if (form) {
                // Dự phòng: không tìm thấy .form-actions thì đặt cuối form
                form.appendChild(section);
            } else {
                // Biến thể modal HTML-string (custom-modal): giữ hành vi cũ
                const container =
                    modal.querySelector('.exam-modal-body') ||
                    modal.querySelector('.modal-content') ||
                    modal;
                container.appendChild(section);
            }
        }

        const presets = typeof dm.getPresets === 'function' ? dm.getPresets() : {};
        row.innerHTML = '';
        // Mirror Mode (A1.1): công tắc nằm ngay dưới Chế độ hiển thị
        (function ensureMirrorModeSection() {
            let section = modal.querySelector('#mirror-mode-section');
            if (!section) {
                section = document.createElement('div');
                section.id = 'mirror-mode-section';
                section.className = 'mirror-mode-section';
                section.style.cssText = 'margin-top: 12px; padding: 12px 0; border-top: 1px solid #ddd;';
                section.innerHTML = `
                    <label for="mirror-mode-toggle" style="display:flex; align-items:center; gap:10px; font-size:14px; font-weight:600; color:#111; cursor:pointer;">
                        <input type="checkbox" id="mirror-mode-toggle" data-test="mirror-mode-toggle" style="width:18px; height:18px; cursor:pointer;">
                        <span>🪞 Mirror Mode (Chế độ Gương phản chiếu)</span>
                    </label>
                    <p style="font-size:12px; color:#666; margin:8px 0 0 28px;">Khi dùng gương, nhập TỔNG quang lộ (bệnh nhân → gương + gương → màn hình, vd 2 m + 2 m = 4 m) vào Khoảng cách Nhìn Xa.</p>`;
                const presetSection = row.closest ? row.closest('.display-preset-section') : null;
                if (presetSection && presetSection.parentNode) {
                    presetSection.parentNode.insertBefore(section, presetSection.nextSibling);
                } else {
                    const form = modal.querySelector('#clinic-settings-form');
                    if (form) form.appendChild(section); else modal.appendChild(section);
                }
                const toggle = section.querySelector('#mirror-mode-toggle');
                toggle.addEventListener('change', () => {
                    const manager = window.__displayManager;
                    if (manager && typeof manager.setMirrorMode === 'function') {
                        manager.setMirrorMode(toggle.checked);
                    }
                });
            }
            const toggle = section.querySelector('#mirror-mode-toggle');
            const manager = window.__displayManager;
            if (toggle && manager && typeof manager.isMirrorEnabled === 'function') {
                toggle.checked = manager.isMirrorEnabled();
            }
        })();
        Object.values(presets).forEach((preset) => {
            const isActive = dm.currentPreset === preset.key;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.preset = preset.key;
            btn.textContent = `${preset.label} (${preset.description})`;
            const applyBtnStyle = (selected) => {
                btn.style.padding = '8px 12px';
                btn.style.borderRadius = '6px';
                btn.style.cursor = 'pointer';
                btn.style.fontSize = '13px';
                btn.style.border = selected ? '2px solid #2563eb' : '1px solid #ccc';
                btn.style.background = selected ? '#dbeafe' : '#fff';
                btn.style.color = selected ? '#1e40af' : '#333';
                btn.style.fontWeight = selected ? '700' : '400';
            };
            applyBtnStyle(isActive);
            btn.addEventListener('click', () => {
                dm.applyPreset(preset.key);
                // Cập nhật lại trạng thái active của toàn bộ nút trong nhóm
                row.querySelectorAll('button').forEach((b) => {
                    const sel = b.dataset.preset === dm.currentPreset;
                    b.style.border = sel ? '2px solid #2563eb' : '1px solid #ccc';
                    b.style.background = sel ? '#dbeafe' : '#fff';
                    b.style.color = sel ? '#1e40af' : '#333';
                    b.style.fontWeight = sel ? '700' : '400';
                });
            });
            row.appendChild(btn);
        });
    };

    // 2. NẾU CHƯA CÓ, TỰ ĐỘNG TẠO MỚI TOÀN BỘ DOM CHO MODAL CÀI ĐẶT
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'clinic-settings-modal';
        modal.className = 'custom-modal';
        modal.style.cssText = 'display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:9999; align-items:center; justify-content:center;';

        const modalContent = document.createElement('div');
        modalContent.className = 'modal-content custom-modal-content';
        modalContent.style.cssText = 'background:#fff; padding:25px; border-radius:12px; width:500px; max-width:90%; box-shadow:0 4px 20px rgba(0,0,0,0.2); max-height:90vh; overflow-y:auto; text-align:left;';

        modalContent.innerHTML = `
            <h2 style="margin-top:0; font-size:20px; color:#111; margin-bottom:15px;">Cấu hình Phòng khám</h2>
            <form id="clinic-settings-form">
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Tên phòng khám</label>
                    <input type="text" id="clinic-name" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                </div>
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Bác sĩ phụ trách</label>
                    <input type="text" id="doctor-name" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                </div>
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Địa chỉ</label>
                    <input type="text" id="address" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                </div>
                <div style="margin-bottom:12px;">
                    <label style="display:block; font-size:13px; font-weight:600; margin-bottom:5px;">Logo (Base64 hoặc URL)</label>
                    <input type="text" id="logo-base64" style="width:100%; padding:8px; box-sizing:border-box; border:1px solid #ccc; border-radius:4px;" />
                    
                    <!-- THÊM KHUNG PREVIEW NÀY VÀO DƯỚI INPUT -->
                    <div id="logo-preview-container" style="margin-top:8px; display:none; align-items:center;">
                        <img id="logo-preview" src="" alt="Logo Preview" style="max-height:50px; max-width:150px; object-fit:contain; border:1px solid #ddd; border-radius:4px; padding:2px;" />
                    </div>
                </div>
            </form>
            
            <div class="calibration-section" style="margin-top: 15px; border-top: 1px solid #ddd; padding-top: 15px;">
                <h3 style="margin-bottom: 5px; font-size: 15px;">Hiệu chuẩn màng lọc khử xuyên âm</h3>
                <p style="font-size: 12px; color: #666; margin-bottom: 10px;">Chọn ô màu biến mất hoàn toàn khi nhìn qua kính lọc tương ứng.</p>
                
                <h4 style="margin: 5px 0; font-size: 13px;">Kính Đỏ (Mắt Phải)</h4>
                <div class="palette-row red" style="display: flex; gap: 8px; margin-bottom: 10px;"></div>
                
                <h4 style="margin: 5px 0; font-size: 13px;">Kính Xanh/Lục Lam (Mắt Trái)</h4>
                <div class="palette-row cyan" style="display: flex; gap: 8px; margin-bottom: 15px;"></div>
            </div>

            <!-- Section: Chế độ hiển thị (Tương phản/Độ chói) -->
            <div class="display-preset-section" style="margin-top: 15px; border-top: 1px solid #ddd; padding-top: 15px;">
                <h3 style="margin-bottom: 5px; font-size: 15px;">Chế độ hiển thị (Tương phản/Độ chói)</h3>
                <p style="font-size: 12px; color: #666; margin-bottom: 10px;">Chọn chế độ hiển thị phù hợp. Thay đổi được áp dụng ngay lập tức cho toàn bộ ứng dụng.</p>
                <div id="display-preset-row" style="display: flex; gap: 8px; flex-wrap: wrap;"></div>
            </div>

            <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px;">
                <button type="button" id="close-settings-btn" class="cancel-btn" style="padding: 8px 16px; background:#e5e7eb; border:none; border-radius:4px; cursor:pointer;">Hủy</button>
                <button type="button" id="save-settings-btn" style="padding: 8px 16px; background:#2563eb; color:#fff; border:none; border-radius:4px; cursor:pointer;">Lưu cấu hình</button>
            </div>
        `;

        modal.appendChild(modalContent);
        document.body.appendChild(modal);

        // Sinh palette màu tự động
        const renderPalettes = (type, colorArray, containerClass) => {
            const container = modal.querySelector(`.${containerClass}`);
            if (!container) return;
            colorArray.forEach(color => {
                const swatch = document.createElement('div');
                swatch.className = 'color-swatch';
                swatch.style.cssText = `width:32px; height:32px; background-color:${color}; border-radius:4px; cursor:pointer; border:1px solid #ccc; transition:transform 0.2s;`;
                swatch.dataset.color = color;
                swatch.dataset.type = type;
                swatch.addEventListener('click', () => {
                    container.querySelectorAll('.color-swatch').forEach(s => {
                        s.classList.remove('active');
                        s.style.border = '1px solid #ccc';
                        s.style.transform = 'none';
                    });
                    swatch.classList.add('active');
                    swatch.style.border = '3px solid #000';
                    swatch.style.transform = 'scale(1.1)';
                });
                container.appendChild(swatch);
            });
        };

        if (typeof CALIBRATION_PALETTES !== 'undefined') {
            renderPalettes('red', CALIBRATION_PALETTES.red, 'palette-row.red');
            renderPalettes('cyan', CALIBRATION_PALETTES.cyan, 'palette-row.cyan');
        }

        // Render 3 nút Chế độ hiển thị (Tương phản/Độ chói)
        renderDisplayPresetButtons();

        // Gắn event Đóng / Lưu
        modal.querySelector('#close-settings-btn').addEventListener('click', () => { modal.style.display = 'none'; });
        modal.querySelector('#save-settings-btn').addEventListener('click', () => {
            const form = document.getElementById('clinic-settings-form');
            if (form) {
                const settings = {
                    clinicName: form.querySelector('#clinic-name')?.value || '',
                    doctorName: form.querySelector('#doctor-name')?.value || '',
                    address: form.querySelector('#address')?.value || '',
                    logo: form.querySelector('#logo-base64')?.value || ''
                };
                if (typeof saveClinicSettings === 'function') {
                    // Dùng hàm save gốc nếu có
                    saveClinicSettings(settings);
                } else {
                    const payload = JSON.stringify(settings);
                    if (typeof window.SettingsStore !== 'undefined') {
                        window.SettingsStore.set('vision_clinic_settings', payload);
                    } else {
                        localStorage.setItem('vision_clinic_settings', payload);
                    }
                }
            }
            // Lưu màu
            const selectedRed = modal.querySelector('.palette-row.red .color-swatch.active')?.dataset.color || '#FF4D4D';
            const selectedCyan = modal.querySelector('.palette-row.cyan .color-swatch.active')?.dataset.color || '#4DFFFF';
            window.__anaglyphColors = { red: selectedRed, cyan: selectedCyan };
            if (typeof CALIBRATION_KEY !== 'undefined') {
                const colorPayload = JSON.stringify(window.__anaglyphColors);
                if (typeof window.SettingsStore !== 'undefined') {
                    window.SettingsStore.set(CALIBRATION_KEY, colorPayload);
                } else {
                    localStorage.setItem(CALIBRATION_KEY, colorPayload);
                }
            }
            document.documentElement.style.setProperty('--calibrated-red', selectedRed);
            document.documentElement.style.setProperty('--calibrated-cyan', selectedCyan);
            if (typeof window.loadAnaglyphColors === 'function') window.loadAnaglyphColors();
            
            modal.style.display = 'none';
            showGlobalDialogSafe('Đã lưu cấu hình thành công!', { title: 'Thành công', type: 'success' });
        });

        // Bảo vệ phím gõ
        if (typeof allowTypingInModal === 'function') {
            allowTypingInModal(modal);
        }
    }

    // 3. Ép hiển thị
    modal.style.display = 'flex';
    if (typeof window.enhanceModalUX === 'function') {
        window.enhanceModalUX(modal);
    }
    // Làm mới trạng thái active của các nút Chế độ hiển thị theo preset hiện tại
    renderDisplayPresetButtons();

    // 4. Điền dữ liệu cũ vào form
    const settings = typeof loadClinicSettings === 'function' ? loadClinicSettings() : JSON.parse(localStorage.getItem('vision_clinic_settings') || '{}');
    const form = document.getElementById('clinic-settings-form');
    if (form && settings) {
        if (form.querySelector('#clinic-name')) form.querySelector('#clinic-name').value = settings.clinicName || settings.name || '';
        if (form.querySelector('#doctor-name')) form.querySelector('#doctor-name').value = settings.doctorName || settings.doctor || '';
        if (form.querySelector('#address')) form.querySelector('#address').value = settings.address || '';
        
        const logoVal = settings.logo || settings.logoBase64 || '';
        if (form.querySelector('#logo-base64')) {
            form.querySelector('#logo-base64').value = logoVal;
        }

        const previewImg = document.getElementById('logo-preview');
        const previewContainer = document.getElementById('logo-preview-container');
        if (previewImg && previewContainer) {
            if (logoVal) {
                previewImg.src = logoVal;
                previewContainer.style.display = 'flex';
            } else {
                previewContainer.style.display = 'none';
            }
        }
    }

    // 5. Tô sáng màu active hiện tại
    setTimeout(function() {
        const activeRed = window.__anaglyphColors?.red || '#FF4D4D';
        const activeCyan = window.__anaglyphColors?.cyan || '#4DFFFF';

        modal.querySelectorAll('.palette-row.red .color-swatch').forEach(s => {
            const isActive = s.dataset.color === activeRed;
            s.classList.toggle('active', isActive);
            s.style.border = isActive ? '3px solid #000' : '1px solid #ccc';
            s.style.transform = isActive ? 'scale(1.1)' : 'none';
        });
        modal.querySelectorAll('.palette-row.cyan .color-swatch').forEach(s => {
            const isActive = s.dataset.color === activeCyan;
            s.classList.toggle('active', isActive);
            s.style.border = isActive ? '3px solid #000' : '1px solid #ccc';
            s.style.transform = isActive ? 'scale(1.1)' : 'none';
        });
    }, 50);
}

// ===== GLOBAL EVENT DELEGATION FOR SETTINGS BUTTON =====
document.addEventListener('click', function(e) {
    // Kiểm tra xem có bấm vào nút Settings không (dựa vào class .settings-btn hoặc icon bánh răng)
    if (e.target.closest('.settings-btn') || e.target.closest('.fa-cog')) {
        e.preventDefault();
        e.stopPropagation();
        openClinicSettingsModal();
    }
});

    /**
     * Generate clinic header HTML for report
     * @returns {string} Header HTML or empty string
     */
    function generateClinicHeaderHTML() {
        const settings = loadClinicSettings();
        if (!settings || (!settings.clinicName && !settings.doctorName)) {
            return '';
        }

        let html = '<div class="clinic-report-header">';
        html += '<div class="clinic-header-left">';
        if (settings.logo) {
            html += `<img src="${escapeHtml(settings.logo)}" alt="Logo" class="clinic-logo-img">`;
        }
        html += '</div>';
        html += '<div class="clinic-header-right">';
        if (settings.clinicName) {
            html += `<div class="clinic-name">${escapeHtml(settings.clinicName)}</div>`;
        }
        if (settings.address) {
            html += `<div class="clinic-address">${escapeHtml(settings.address)}</div>`;
        }
        if (settings.doctorName) {
            html += `<div class="clinic-doctor">${escapeHtml(settings.doctorName)}</div>`;
        }
        html += '</div>';
        html += '</div>';

        return html;
    }

    /**
     * Escape HTML entities để chống XSS khi chèn dữ liệu nhập tay (Manual Entry),
     * tên bài test, thông tin bệnh nhân và cài đặt phòng khám vào báo cáo (innerHTML).
     * Dùng thay thế chuỗi thuần — không phụ thuộc DOM, an toàn cho cả chế độ Print.
     * @param {*} value
     * @returns {string}
     */
    function escapeHtml(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /**
     * Khởi tạo UI Cài đặt phòng khám (module chủ gọi trong createUI).
     * @param {Object} options helper + khóa localStorage từ module chủ
     */
    function create(options) {
        options = options || {};
        if (typeof options.clinicSettingsKey === 'string') CLINIC_SETTINGS_KEY = options.clinicSettingsKey;
        if (typeof options.calibrationKey === 'string') CALIBRATION_KEY = options.calibrationKey;
        if (typeof options.hideModal === 'function') hideModal = options.hideModal;
        if (typeof options.showToast === 'function') showToast = options.showToast;
        if (typeof options.allowTypingInModal === 'function') allowTypingInModal = options.allowTypingInModal;
        if (typeof options.showGlobalDialogSafe === 'function') showGlobalDialogSafe = options.showGlobalDialogSafe;
        createClinicSettingsUI();
    }

    // API toàn cục nội bộ cho exam_session_manager.js (không thuộc public API cũ).
    window.ClinicSettings = {
        create: create,
        openModal: openClinicSettingsModal,
        loadSettings: loadClinicSettings,
        saveSettings: saveClinicSettings,
        generateHeaderHTML: generateClinicHeaderHTML,
        escapeHtml: escapeHtml
    };
})();
