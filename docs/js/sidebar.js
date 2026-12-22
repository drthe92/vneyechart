/* ============================================================
   sidebar.js — Tự dựng Sidebar điều hướng cho toàn bộ /docs
   - Khớp 1-1 với 33 test chẩn đoán + 2 phác đồ + 13 bài tập
   - Dùng <details class="menu-subgroup"> để thu gọn/mở rộng tự động
   - Tự đánh dấu bài viết đang xem (class "active")
   ============================================================ */
(function () {
    "use strict";

    var diagnosticSubgroups = [
        {
            title: "2.1. Thị lực Nhìn xa (3)",
            items: [
                ["etdrs_va.html", "ETDRS (LogMAR chuẩn)"],
                ["snellen_va.html", "Snellen (3 phần)"],
                ["far_va_unified.html", "Bảng thị lực xa (6 bộ)"]
            ]
        },
        {
            title: "2.2. Thị lực Nhìn gần (3)",
            items: [
                ["near_va_logmar.html", "Bảng thị lực gần (7 bộ)"],
                ["near_npoint.html", "N-points 40 cm"],
                ["near_fcc_grid.html", "FCC gần 40 cm"]
            ]
        },
        {
            title: "2.3. Khúc xạ & Hai mắt (10)",
            items: [
                ["astigmatism_dial.html", "Trục loạn thị"],
                ["jcc_simulation.html", "JCC · Khúc xạ loạn thị"],
                ["binocular_balance.html", "Cân bằng cầu 2 mắt"],
                ["accommodation_test.html", "Điều tiết (NPA & Flipper)"],
                ["worth4dot.html", "Worth 4 Dot test"],
                ["dynamic_vergence.html", "Hợp thị Động (BI/BO)"],
                ["refraction_summary.html", "Tóm tắt Khúc xạ & Cover Test"],
                ["binocular_near_assessment.html", "CISS · NPC · NRA/PRA"],
                ["aniseikonia_cyclotorsion.html", "Aniseikonia & Xoay trục (Kính Đỏ–Xanh)"],
                ["oculomotor_dem.html", "Vận nhãn đọc số (DEM-Style)"]
            ]
        },
        {
            title: "2.4. Võng mạc, Sắc giác & TK (10)",
            items: [
                ["amsler_grid.html", "Amsler Grid (33 cm)"],
                ["pelli_robson.html", "Pelli-Robson (1 m)"],
                ["ishihara_clinical_guide.html", "Ishihara Test"],
                ["hrr_color_vision.html", "Sắc giác HRR"],
                ["d15_clinical_guide.html", "Sắc giác D-15"],
                ["d15_color_vision.html", "↳ Phụ lục kỹ thuật D-15"],
                ["red_desat.html", "Bão hòa màu đỏ"],
                ["okn_clinical_guide.html", "OKN Test"],
                ["duochrome_test.html", "Duochrome Test"],
                ["schober_test.html", "Schober Test"],
                ["maddox_grid.html", "Maddox Grid (AC/A)"]
            ]
        },
        {
            title: "2.5. Nhi khoa (2)",
            items: [
                ["dynamic_fixation.html", "Định thị Nhi khoa (CSM)"],
                ["hiding_heidi.html", "Độ nhạy tương phản (Heidi)"]
            ]
        },
        {
            title: "2.6. Đo tự động — Auto (5)",
            items: [
                ["auto_distance_va.html", "Auto Distance VA"],
                ["auto_near_va.html", "Auto Near VA"],
                ["auto_bcva_crowding.html", "Auto BCVA (Nhược thị)"],
                ["auto_contrast_e.html", "Auto Contrast E"],
                ["auto_stereo_rds.html", "Auto Stereo Random Dot"]
            ]
        }
    ];

    var quickItems = [
        ["index.html", "Trung tâm Tài liệu"],
        ["overview.html", "Tổng quan & Lưu hồ sơ (EMR)"],
        ["multi_tenant_privacy.html", "Multi-Tenant, Quyền riêng tư & AGPL-3.0"],
        ["calibration.html", "Hiệu chuẩn Thẻ & Kính"],
        ["shortcuts.html", "Phím tắt, Chuột & Remote"]
    ];

    var protocolItems = [
        ["amblyopia_protocol.html", "Phác đồ Nhược thị"],
        ["post_op_strabismus_protocol.html", "Phác đồ Hậu phẫu Lác"],
        ["home_therapy_guide.html", "Tập tại nhà có giám sát (G3)"]
    ];

    var therapyItems = [
        ["m01_catch.html", "M01: Hứng hạt (Anti-suppression)"],
        ["m02_align.html", "M02: Khớp khung (Flat Fusion)"],
        ["m03_vergence.html", "M03: Vận nhãn (Vergence)"],
        ["m04_saccadic.html", "M04: Vận nhãn nhanh (Saccadic)"],
        ["m05_rds.html", "M05: Thị giác nổi (RDS)"],
        ["m06_divergence.html", "M06: Mở rộng Phân kỳ (BI)"],
        ["m07_cam.html", "M07: Kích thích Lưới quay CAM"],
        ["m08_anticrowding.html", "M08: Phá ức chế vùng cận"],
        ["m09_redcone.html", "M09: Kích thích tế bào nón Đỏ"],
        ["m10_okn.html", "M10: OKN Tracker"],
        ["m11_gabor.html", "M11: Gabor Perceptual Learning"],
        ["m12_pursuit.html", "M12: Bám đuôi (Pursuit)"],
        ["m13_convergence.html", "M13: Mở rộng Hội tụ (BO)"]
    ];

    var current = (location.pathname.split("/").pop() || "index.html").toLowerCase();

    var nav = document.querySelector(".docs-sidebar");
    if (!nav) return;

    function renderLinks(items) {
        return "<ul>" + items.map(function (it) {
            var active = it[0] === current ? ' class="active"' : "";
            return '<li><a href="' + it[0] + '"' + active + ">" + it[1] + "</a></li>";
        }).join("") + "</ul>";
    }

    function hasCurrent(items) {
        return items.some(function (it) { return it[0] === current; });
    }

    var html = '<div class="sidebar-header"><h2>📚 MỤC LỤC HƯỚNG DẪN</h2></div>';

    html += '<div class="menu-group"><h3>1. Bắt đầu nhanh</h3>' + renderLinks(quickItems) + "</div>";

    html += '<div class="menu-group"><h3>2. 33 Test Nhãn khoa</h3>';
    diagnosticSubgroups.forEach(function (sub, idx) {
        var open = hasCurrent(sub.items) || (current === "index.html" && idx === 4);
        html += '<details class="menu-subgroup"' + (open ? " open" : "") + "><summary>" + sub.title + "</summary>" + renderLinks(sub.items) + "</details>";
    });
    html += "</div>";

    html += '<div class="menu-group"><h3>3. Phác đồ Lâm sàng</h3>' + renderLinks(protocolItems) + "</div>";

    html += '<div class="menu-group"><h3>4. 13 Bài tập Huấn luyện</h3>';
    html += '<details class="menu-subgroup"' + (hasCurrent(therapyItems) ? " open" : "") + '><summary>Danh sách M01–M13</summary>' + renderLinks(therapyItems) + "</details>";
    html += "</div>";

    nav.innerHTML = html;
})();
