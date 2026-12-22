import CatchGame from './anti_suppression_catch.js';
import ShapeAlignmentGame from './shape_alignment.js';
import VergenceTrackerGame from './vergence_tracker_game.js';
import SaccadicTrackingGame from './saccadic_tracking_game.js';
import RDSTherapyGame from './rds_therapy_game.js';
import DivergenceTherapyGame from './divergence_therapy_game.js';
import ConvergenceTherapyGame from './convergence_therapy_game.js';
import CamVisualStimulatorGame from './cam_visual_stimulator_game.js';
import AntiCrowdingGame from './anti_crowding_game.js';
import RedConeStimulatorGame from './red_cone_stimulator_game.js';
import OKNStimulationGame from './okn_stimulation_game.js';
import GaborPerceptualLearningGame from './gabor_perceptual_learning_game.js';
import DichopticPursuitGame from './dichoptic_pursuit_game.js';

/**
 * Therapeutic Menu Controller (Lazy Binding Architecture)
 *
 * Quản lý giao diện và vòng đời 11 Game module trong khu vực Huấn luyện Thị giác:
 * - M1: Hứng hạt (CatchGame)
 * - M2: Khớp khung (ShapeAlignmentGame)
 * - M3: Vận nhãn (VergenceTrackerGame)
 * - M4: Vận nhãn nhanh (SaccadicTrackingGame)
 * - M5: Huấn luyện Thị giác nổi (RDSTherapyGame)
 * - M6: Huấn luyện Phân kỳ (DivergenceTherapyGame)
 * - M7: Kích thích Lưới quay CAM (CamVisualStimulatorGame)
 * - M8: Khử hiện tượng chen chúc (AntiCrowdingGame)
 * - M9: Kích thích tế bào nón hoàng điểm (RedConeStimulatorGame)
 * - M10: Kích thích phản xạ OKN (OKNStimulationGame)
 * - M11: Học tri giác Gabor (GaborPerceptualLearningGame)
 * - M12: Bám đuôi phân thị (DichopticPursuitGame)
 */

class TherapeuticMenuController {
    constructor() {
        this.currentGame = null;
        this.workspaceContainer = null;
        this.menuContainer = null;

        // Ánh xạ mã hiệu y khoa Mx -> id module game
        this._moduleIdByM = {
            M1: 'catch', M2: 'align', M3: 'vergence', M4: 'saccadic',
            M5: 'rds_therapy', M6: 'divergence', M7: 'cam-stim', M8: 'anti-crowding',
            M9: 'red-cone', M10: 'okn-stim', M11: 'gabor-pl', M12: 'dichoptic-pursuit',
            M13: 'convergence'
        };

        this.gameModules = [
            {
                id: 'catch',
                name: 'M1: Hứng hạt',
                icon: '🍎',
                classRef: CatchGame,
                stage: 'Giai đoạn 2 · Phá vỡ ức chế hợp thị cảm giác (Phân thị Anaglyph)',
                parentTranslation: 'Dạy não bộ không được "bỏ rơi" mắt yếu. Game sẽ làm mờ hình ở mắt khỏe và làm rõ hình ở mắt yếu để bắt 2 mắt phải làm việc đều nhau.',
                medicalPurpose: 'Phá vỡ ức chế, khôi phục hợp thị thô.',
                indication: 'Trẻ đã nhìn khá hơn (≥ 2/10) nhưng khi mở cả 2 mắt vẫn hay nheo một mắt.',
                contraindication: 'Đeo ngược kính (Bắt buộc: Phải Đỏ - Trái Xanh).',
                gameplay: 'Di chuyển thanh ngang để hứng hạt rơi. Hứng trúng +1, trượt -1.',
                goal: 'Hoàn thành Level hiện tại với tỷ lệ hứng trúng ≥ 80% để mở khóa Level kế tiếp.',
                settings: [
                    {
                        id: 'catch-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m1-max-level',
                        help: 'Level càng cao: hạt rơi nhanh hơn, thanh hứng hẹp hơn, hạt nhỏ hơn. Mỗi phiên kết thúc khi đủ 30 điểm.'
                    },
                    {
                        id: 'catch-weak-eye', key: 'weakEye', label: 'Mắt nhược thị', numeric: false,
                        options: [
                            { value: 'R', label: 'Mắt phải (mặc định)', selected: true },
                            { value: 'L', label: 'Mắt trái', selected: false }
                        ],
                        help: 'Mắt nhược thị nhận tín hiệu đầy đủ (hạt rơi); mắt lành bị giảm tín hiệu (thanh hứng mờ dần). Mặc định R = hành vi hiện tại.'
                    },
                    {
                        id: 'catch-fellow-contrast', key: 'fellowContrast', label: 'Tương phản mắt lành', type: 'range',
                        min: 15, max: 100, step: 5, value: 30, numeric: true,
                        help: 'Mức tương phản khởi đầu của thanh hứng (mắt lành) trên nền trắng. 15–30% giúp phá ức chế mạnh hơn; 100% = tương phản đầy đủ. Trong phiên, cầu thang thích ứng vẫn tự tăng/giảm.'
                    }
                ],
                mandatoryWarning: '⚠️ CẢNH BÁO: Đeo kính Đỏ-Lục Lam (Mắt phải ĐỎ / Mắt trái XANH) trước khi chơi.'
            },
            {
                id: 'align',
                name: 'M2: Khớp khung',
                icon: '🧩',
                classRef: ShapeAlignmentGame,
                stage: 'Giai đoạn 2 · Phá vỡ ức chế hợp thị cảm giác (Phân thị Anaglyph)',
                parentTranslation: 'Rèn luyện sự tỉ mỉ. Ép mắt yếu phải khóa chặt mục tiêu trong khi mắt khỏe chỉ nhìn thấy khung nền.',
                medicalPurpose: 'Định thị trung tâm trong điều kiện 2 mắt.',
                indication: 'Thị lực >= 2/10, hết định thị lệch tâm.',
                contraindication: 'Không có.',
                gameplay: 'Dùng chuột kéo khối màu đặc thả lọt khít vào khung rỗng và giữ yên đủ Hold Time để khớp khung.',
                goal: 'Khớp khung 5 lần LIÊN TIẾP (không trượt giữa chừng khi đang đếm giữ) để qua màn và mở khóa Level kế tiếp.',
                settings: [
                    {
                        id: 'align-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m2-max-level',
                        help: 'Level càng cao: khung & khối nhỏ hơn, thời gian giữ yên lâu hơn, nền nhiễu động nhiều hơn.'
                    },
                    {
                        id: 'align-weak-eye', key: 'weakEye', label: 'Mắt nhược thị', numeric: false,
                        options: [
                            { value: 'R', label: 'Mắt phải (mặc định)', selected: true },
                            { value: 'L', label: 'Mắt trái', selected: false }
                        ],
                        help: 'Mắt nhược thị nhận khung đích đầy đủ; mắt lành điều khiển khối kéo. Mặc định R = hành vi hiện tại.'
                    },
                    {
                        id: 'align-fellow-contrast', key: 'fellowContrast', label: 'Tương phản mắt lành', type: 'range',
                        min: 15, max: 100, step: 5, value: 30, numeric: true,
                        help: 'Độ tương phản của khối kéo (mắt lành) trên nền trắng. Giảm xuống 15–30% để mắt nhược thị phải tham gia nhiều hơn; khung đích của mắt nhược thị luôn giữ 100%.'
                    }
                ],
                mandatoryWarning: '⚠️ CẢNH BÁO: Đeo kính Đỏ-Lục Lam (Mắt phải ĐỎ / Mắt trái XANH) trước khi chơi.'
            },
            {
                id: 'vergence',
                name: 'M3: Vận nhãn',
                icon: '🔀',
                classRef: VergenceTrackerGame,
                stage: 'Giai đoạn 3 · Hợp thị Vận động & Theo vết (Motor Oculomotor)',
                parentTranslation: 'Giống như tập tạ, bài tập này giúp hai mắt có lực để kéo chụm vào nhau khi đọc sách, nhìn gần, chống mỏi mắt.',
                medicalPurpose: 'Đo lường và tăng cường dự trữ hợp thị Hội tụ (PFV) và Phân kỳ (NFV).',
                indication: 'Lác ngoài (Exotropia) ẩn, mỏi mắt khi học bài, lờ đờ.',
                contraindication: 'Đang bị liệt cơ vận nhãn.',
                gameplay: 'Nhìn tập trung để 2 khối màu chập thành 1. Khi 2 khối bị tách làm đôi (vỡ hình), bấm ngay phím SPACE.',
                goal: 'Đo điểm vỡ dung hợp (break point) ở cả Hội tụ (BO) và Phân kỳ (BI). Level càng cao, tốc độ tách khối càng nhanh — dùng để đo dự trữ hợp thị chính xác hơn, không khóa theo tiến trình điều trị.',
                settings: [
                    {
                        id: 'vergence-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m3-max-level',
                        unlockAll: true,
                        help: 'M3 là bài ĐO dự trữ hợp thị: mọi Level 1–10 luôn chọn được. Level càng cao, tốc độ tách 2 khối càng nhanh (L1 ≈ 0,08 px/frame → L10 ≈ 0,30 px/frame) để đo break point sát hơn.'
                    }
                ],
                mandatoryWarning: '⚠️ CẢNH BÁO: Đeo kính Đỏ-Lục Lam (Mắt phải ĐỎ / Mắt trái XANH) trước khi chơi.'
            },
            {
                id: 'saccadic',
                name: 'M4: Vận nhãn nhanh (Saccadic)',
                icon: '⚡',
                classRef: SaccadicTrackingGame,
                stage: 'Giai đoạn 4 · Thị giác 3D & Phản xạ Cấp cao',
                parentTranslation: 'Tăng tốc độ truyền tín hiệu từ mắt lên não. Trẻ sẽ phản xạ nhanh hơn trong học tập và chơi thể thao.',
                medicalPurpose: 'Tăng tốc độ đưa ảnh từ võng mạc ngoại vi vào hố hoàng điểm (Saccadic).',
                indication: 'Thị lực hai mắt đều, cần giảm độ trễ phản xạ.',
                contraindication: 'Không có.',
                gameplay: 'Mục tiêu xuất hiện ngẫu nhiên, click chuột vào mục tiêu càng nhanh càng tốt.',
                goal: 'Vượt Tiêu chí qua màn động theo Chặng: L1-3 cần chính xác > 90%; L4-6 thêm phản xạ ≤ 1500ms; L7-9 ≤ 1000ms; L10 tốt nghiệp với > 90% và ≤ 600ms (cảm ứng)/800ms (chuột).',
                settings: [
                    {
                        id: 'saccadic-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m4-max-level',
                        help: 'Bảng độ khó 10 mức: Kích thước 150px→30px | Biên độ: Gần → Nửa màn → Toàn màn → Vắt chéo | Thời gian chờ: Vô hạn (L1-3) → 800ms (L10). Vượt tiêu chí Chặng để mở khóa.'
                    }
                ],
                mandatoryWarning: '⚠️ CẢNH BÁO: Đeo kính Đỏ-Lục Lam (Mắt phải ĐỎ / Mắt trái XANH) trước khi chơi.'
            },
            {
                id: 'rds_therapy',
                name: 'M5: Huấn luyện Thị giác nổi (RDS)',
                icon: '🧊',
                classRef: RDSTherapyGame,
                stage: 'Giai đoạn 4 · Thị giác 3D & Phản xạ Cấp cao',
                parentTranslation: 'Đánh thức khả năng nhìn không gian 3 chiều. Qua lớp kính Đỏ-Xanh, não bộ sẽ ghép các đốm nhiễu thành một hình khối nổi bồng bềnh lên khỏi màn hình.',
                medicalPurpose: 'Tinh chỉnh thị giác nổi toàn cục (Global Stereopsis).',
                indication: 'Giai đoạn cuối cùng. Yêu cầu hai mắt đã khá đều nhau.',
                contraindication: 'Không dùng nếu chưa có hợp thị.',
                gameplay: 'Tìm khối vuông đang "nổi" lên khỏi nền nhiễu và click vào nó.',
                goal: 'Trúng LIÊN TIẾP 5 lần ở mức khó nhất của Level để mở khóa Level kế tiếp (Level 9: 40 giây cung = ngưỡng bình thường, Level 10: 20 giây cung).',
                settings: [
                    {
                        id: 'rds-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m5-max-level',
                        help: 'Level càng cao: Disparity khởi đầu càng khó (1200 → 60 arcsec), Đích trúng liên tiếp càng nhỏ (600 → 20 arcsec), ô vuông nổi càng nhỏ (140 → 50px). Phiên tối đa 3 phút / 30 hits. Trúng liên tiếp 5 lần ở Đích Level để mở khóa Level kế tiếp.'
                    }
                ],
                mandatoryWarning: '⚠️ CẢNH BÁO: Đeo kính Đỏ-Lục Lam (Mắt phải ĐỎ / Mắt trái XANH) trước khi chơi.'
            },
            {
                id: 'divergence',
                name: 'M6: Huấn luyện Phân kỳ (Divergence)',
                icon: '↔️',
                classRef: DivergenceTherapyGame,
                stage: 'Module Chuyên biệt (Tùy chọn)',
                parentTranslation: 'Giúp hai mắt biết cách nhả cơ, giãn lỏng ra khi nhìn xa. Chữa tật hay bị lác chéo vào trong (lé kim).',
                medicalPurpose: 'Tăng biên độ phân kỳ (Base In).',
                indication: 'Lác trong ẩn.',
                contraindication: 'Đang bị liệt cơ vận nhãn.',
                gameplay: '2 khối màu bắt đầu hợp nhất thành 1 hình, tách dần đều (0,5 Δ/giây) đến mức lăng kính của Level rồi giữ nguyên. Khi thấy hình tách đôi, bấm SPACE hoặc chạm màn hình.',
                goal: 'Giữ hợp thị ở mức đích (Δ của Level) đủ 20 giây để ĐẠT và mở khóa Level kế tiếp (Level 10: 8 Δ). Tương tác sau mốc ĐẠT, hoặc xác nhận "thấy 1 khối suốt test" → qua màn.',
                settings: [
                    {
                        id: 'divergence-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m6-max-level',
                        help: 'Level càng cao: mức lăng kính đích càng lớn (2 → 8 Δ). Quá trình: 2 khối hợp nhất → tách dần 0,5 Δ/giây → đạt mức đích → giữ 20 giây = ĐẠT. SPACE/chạm trước mốc ĐẠT: nghỉ 5s làm lại từ đầu; sau mốc ĐẠT: qua màn; hết 1 phút: xác nhận kết quả quan sát.'
                    },
                    {
                        id: 'divergence-advanced', key: 'advanced', label: '⚙️ Cấu hình nâng cao (bác sĩ tự nhập Δ)', type: 'toggle',
                        help: 'Bỏ qua Level: bác sĩ chỉ định tay mức xuất phát và mục tiêu (vd bảo trì 10–12 Δ).'
                    },
                    {
                        id: 'divergence-start', key: 'startDiopter', label: 'Mức lăng kính xuất phát (Δ)', numeric: true, advanced: true,
                        options: [
                            { value: '2', label: '2 Δ', selected: true },
                            { value: '4', label: '4 Δ', selected: false },
                            { value: '6', label: '6 Δ', selected: false },
                            { value: '8', label: '8 Δ', selected: false }
                        ]
                    },
                    {
                        id: 'divergence-target', key: 'targetDiopter', label: 'Mức lăng kính mục tiêu (Δ)', numeric: true, advanced: true,
                        options: [
                            { value: '8', label: '8 Δ', selected: true },
                            { value: '10', label: '10 Δ', selected: false },
                            { value: '12', label: '12 Δ', selected: false },
                            { value: '15', label: '15 Δ', selected: false }
                        ]
                    }
                ],
                mandatoryWarning: '⚠️ CẢNH BÁO: Đeo kính Đỏ-Lục Lam (Mắt phải ĐỎ / Mắt trái XANH) trước khi chơi.',
                recommendationNote: '👓 KHUYẾN CÁO: Đeo kính +2.00D (cho khoảng cách khám 50 cm) hoặc +2.50D (cho khoảng cách khám 40 cm) — cộng thêm vào số kính cũ — để loại bỏ hiện tượng điều tiết khi thực hiện test M6.'
            },
            {
                id: 'convergence',
                name: 'M13: Mở rộng Hội tụ (Convergence)',
                icon: '👉👈',
                classRef: ConvergenceTherapyGame,
                stage: 'Module Chuyên biệt (Tùy chọn)',
                parentTranslation: 'Giúp hai mắt tăng lực hội tụ — như tập tạ cho cơ hội tụ, giúp kéo chụm hai mắt vào nhau khi nhìn gần, chống mỏi mắt khi đọc sách.',
                medicalPurpose: 'Đo lường và tăng cường dự trữ hợp thị Hội tụ (PFV - Positive Fusional Vergence).',
                indication: 'Suy giảm dự trữ hội tụ, mỏi mắt khi học bài, nhìn gần.',
                contraindication: 'Đang bị liệt cơ vận nhãn.',
                gameplay: '2 khối màu bắt đầu hợp nhất thành 1 hình, tách dần đều (0,5 Δ/giây) đến mức lăng kính của Level rồi giữ nguyên. Khi thấy hình tách đôi, bấm SPACE hoặc chạm màn hình.',
                goal: 'Giữ hợp thị ở mức đích (Δ của Level) đủ 20 giây để ĐẠT và mở khóa Level kế tiếp (Level 10: 15 Δ). Tương tác sau mốc ĐẠT, hoặc xác nhận "thấy 1 khối suốt test" → qua màn.',
                settings: [
                    {
                        id: 'convergence-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m13-max-level',
                        help: 'Level càng cao: mức lăng kính đích càng lớn (3 → 15 Δ). Quá trình: 2 khối hợp nhất → tách dần 0,5 Δ/giây → đạt mức đích → giữ 20 giây = ĐẠT. SPACE/chạm trước mốc ĐẠT: nghỉ 5s làm lại từ đầu; sau mốc ĐẠT: qua màn; hết 1 phút: xác nhận kết quả quan sát.'
                    },
                    {
                        id: 'convergence-advanced', key: 'advanced', label: '⚙️ Cấu hình nâng cao (bác sĩ tự nhập Δ)', type: 'toggle',
                        help: 'Bỏ qua Level: bác sĩ chỉ định tay mức xuất phát và mục tiêu (vd bảo trì 18–24 Δ).'
                    },
                    {
                        id: 'convergence-start', key: 'startDiopter', label: 'Mức lăng kính xuất phát (Δ)', numeric: true, advanced: true,
                        options: [
                            { value: '3', label: '3 Δ', selected: true },
                            { value: '6', label: '6 Δ', selected: false },
                            { value: '9', label: '9 Δ', selected: false },
                            { value: '12', label: '12 Δ', selected: false },
                            { value: '15', label: '15 Δ', selected: false },
                            { value: '18', label: '18 Δ', selected: false },
                            { value: '21', label: '21 Δ', selected: false },
                            { value: '24', label: '24 Δ', selected: false },
                            { value: '27', label: '27 Δ', selected: false },
                            { value: '30', label: '30 Δ', selected: false }
                        ]
                    },
                    {
                        id: 'convergence-target', key: 'targetDiopter', label: 'Mức lăng kính mục tiêu (Δ)', numeric: true, advanced: true,
                        options: [
                            { value: '3', label: '3 Δ', selected: false },
                            { value: '6', label: '6 Δ', selected: false },
                            { value: '9', label: '9 Δ', selected: false },
                            { value: '12', label: '12 Δ', selected: false },
                            { value: '15', label: '15 Δ', selected: true },
                            { value: '18', label: '18 Δ', selected: false },
                            { value: '21', label: '21 Δ', selected: false },
                            { value: '24', label: '24 Δ', selected: false },
                            { value: '27', label: '27 Δ', selected: false },
                            { value: '30', label: '30 Δ', selected: false }
                        ]
                    }
                ],
                mandatoryWarning: '⚠️ CẢNH BÁO: Đeo kính Đỏ-Lục Lam (Mắt phải ĐỎ / Mắt trái XANH) trước khi chơi.'
            },
            {
                id: 'cam-stim',
                name: 'M7: Kích thích Lưới quay CAM',
                icon: '🌀',
                classRef: CamVisualStimulatorGame,
                stage: 'Giai đoạn 1 · Đánh thức Hoàng điểm (Đơn thị)',
                parentTranslation: 'Đánh thức vùng trung tâm của mắt nhược thị, giúp mắt học cách tập trung vào một điểm duy nhất thay vì nhìn lệch.',
                medicalPurpose: 'Kích hoạt cưỡng bức tế bào vỏ não thị giác (V1) nhạy cảm hướng. Ép dồn chú ý tâm điểm để phá vỡ hiện tượng định thị ngoại tâm.',
                indication: 'Mắt nhược thị rất nặng (Thị lực < 2/10). Trẻ hay nhìn nghiêng đầu, liếc mắt.',
                contraindication: 'TUYỆT ĐỐI KHÔNG dùng nếu trẻ có tiền sử động kinh, co giật khi nhìn ánh sáng nhấp nháy.',
                gameplay: 'Bịt mắt sáng, chỉ dùng mắt mờ nhìn thẳng vào chấm tròn giữa vòng xoáy. Khi chấm tròn đổi màu, bấm SPACE ngay lập tức.',
                goal: 'Đạt ≥ 85% chính xác VÀ phản xạ theo ngưỡng Level để mở khóa Level kế tiếp.',
                settings: [
                    {
                        id: 'cam-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m7-max-level',
                        help: 'Level càng cao: đĩa CAM quay nhanh hơn (0.5 → 5 vòng/phút, chuẩn lâm sàng 2), sọc hẹp hơn (60 → 20px), cue đỏ hiển thị ngắn hơn (1.2s → 0.4s). Đạt ≥ 85% chính xác + phản xạ theo Level để mở khóa Level kế tiếp.'
                    },
                    {
                        id: 'cam-stim-duration', key: 'durationMs', label: 'Thời gian', numeric: true,
                        options: [
                            { value: '60000', label: '60 giây', selected: true },
                            { value: '120000', label: '120 giây', selected: false },
                            { value: '180000', label: '180 giây', selected: false },
                            { value: '300000', label: '300 giây', selected: false }
                        ]
                    }
                ],
                mandatoryWarning: '⚠️ BẮT BUỘC: CHỈ MỞ MẮT NHƯỢC THỊ (BỊT MẮT LÀNH). Tuyệt đối không sử dụng kính Đỏ-Lục Lam (Anaglyph).'
            },
            {
                id: 'anti-crowding',
                name: 'M8: Khử hiện tượng chen chúc (Anti-Crowding)',
                icon: '🔠',
                classRef: AntiCrowdingGame,
                stage: 'Giai đoạn 1 · Đánh thức Hoàng điểm (Đơn thị)',
                parentTranslation: 'Giúp mắt trẻ hết bị "loạn", không còn hiện tượng các chữ cái dính chùm vào nhau khi đọc sách.',
                medicalPurpose: 'Phá vỡ hiệu ứng tương tác viền (Contour Interaction / Crowding Effect). Huấn luyện vỏ não khả năng bóc tách tín hiệu.',
                indication: 'Mắt nhược thị nhìn từng chữ thì rõ, nhưng nhìn cả hàng chữ thì mờ.',
                contraindication: 'Trẻ chưa biết phân biệt các hướng Lên/Xuống/Trái/Phải.',
                gameplay: 'Bịt mắt sáng. Chỉ tập trung vào chữ E ở chính giữa (bỏ qua 4 chữ E xung quanh). Bấm phím mũi tên theo hướng hở của chữ E giữa. Trả lời đúng, các chữ xung quanh sẽ ép sát vào để thử thách thêm.',
                goal: 'Đạt ≥ 85% chính xác VÀ khoảng cách hẹp theo Level để mở khóa Level kế tiếp (Level 10: ép sát 1.1x).',
                settings: [
                    {
                        id: 'anti-crowding-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m8-max-level',
                        help: 'Level càng cao: chữ E nhỏ hơn (Lớn → Nhỏ), khoảng cách chen chúc khởi đầu ép sát hơn (2.5x → 1.3x), thời gian hiển thị ngắn hơn (Vô hạn → 0.8s). 40 lượt/phiên. Đạt ≥ 85% chính xác + khoảng cách hẹp theo Level để mở khóa Level kế tiếp.'
                    }
                ],
                mandatoryWarning: '⚠️ BẮT BUỘC: CHỈ MỞ MẮT NHƯỢC THỊ (BỊT MẮT LÀNH). Tuyệt đối không sử dụng kính Đỏ-Lục Lam (Anaglyph).'
            },
            {
                id: 'red-cone',
                name: 'M9: Kích thích tế bào nón hoàng điểm (RED-Cone)',
                icon: '🔴',
                classRef: RedConeStimulatorGame,
                stage: 'Giai đoạn 1 · Đánh thức Hoàng điểm (Đơn thị)',
                parentTranslation: 'Kích thích vùng hoàng điểm bằng ánh sáng đỏ, ép mắt yếu phải làm việc trong bóng tối.',
                medicalPurpose: 'Sử dụng phương pháp Brinker-Katz. Vô hiệu hóa tế bào que chu biên bằng ánh sáng đỏ thuần, ép kích hoạt tế bào nón hoàng điểm.',
                indication: 'Nhược thị sâu (Thị lực < 2/10), định thị ngoại tâm dai dẳng.',
                contraindication: 'KHÔNG DÙNG cho bệnh nhân động kinh ánh sáng.',
                gameplay: 'Tắt đèn phòng. Bịt mắt sáng. Tìm và chỉ hướng chữ E màu đỏ trên nền đen.',
                goal: 'Đạt Chính xác > 85% VÀ phản xạ < 1200ms tại Level hiện tại để mở khóa Level kế tiếp.',
                settings: [
                    {
                        id: 'redcone-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m9-max-level',
                        help: 'Level càng cao: chữ E nhỏ hơn, thời gian hiển thị ngắn hơn (Vô hạn → 0.8s chớp). 40 lượt/phiên. Vượt tiêu chí để mở khóa.'
                    }
                ],
                mandatoryWarning: '⚠️ BẮT BUỘC: CHỈ MỞ MẮT NHƯỢC THỊ. Hãy TẮT ĐÈN phòng tập.'
            },
            {
                id: 'okn-stim',
                name: 'M10: Kích thích phản xạ OKN (Optokinetic)',
                icon: '🚆',
                classRef: OKNStimulationGame,
                stage: 'Giai đoạn 1 · Đánh thức Hoàng điểm (Đơn thị)',
                parentTranslation: 'Khi mắt nhược thị nhìn theo các sọc đen trắng chuyển động, não sẽ bật phản xạ rung giật nhãn cầu (OKN), giúp kéo điểm nhìn về đúng trung tâm võng mạc.',
                medicalPurpose: 'Kích thích phản xạ rung giật nhãn cầu (Optokinetic Nystagmus) để phá vỡ định thị ngoại tâm, rèn lại định thị trung tâm.',
                indication: 'Định thị ngoại tâm dai dẳng, nhược thị sâu cần tái lập hoàng điểm.',
                contraindication: 'TUYỆT ĐỐI KHÔNG dùng cho bệnh nhân động kinh ánh sáng (sọc chuyển động có thể kích phát cơn).',
                gameplay: 'Bịt mắt sáng. Nhìn theo sọc chuyển động, dùng chuột/ngón tay chạm vào đốm đỏ sáng xuất hiện ngẫu nhiên. Chạm trúng -> tiếng "Ting".',
                goal: 'Đạt độ chính xác ≥ 80% tại Level hiện tại để mở khóa Level kế tiếp (phản xạ < 1.5s).',
                settings: [
                    {
                        id: 'okn-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m10-max-level',
                        help: 'Level càng cao: sọc nhỏ hơn, trôi nhanh hơn, đốm đỏ biến mất nhanh hơn. Mỗi phiên 30 đốm. Hoàn thành ≥ 80% để mở khóa Level tiếp theo.'
                    },
                    {
                        id: 'okn-direction', key: 'direction', label: 'Hướng trôi sọc', numeric: false,
                        options: [
                            { value: 'LTR', label: 'Trái → Phải', selected: true },
                            { value: 'RTL', label: 'Phải → Trái', selected: false }
                        ]
                    }
                ],
                mandatoryWarning: '⚠️ BẮT BUỘC: CHỈ MỞ MẮT NHƯỢC THỊ (BỊT MẮT LÀNH). Chống chỉ định: Động kinh ánh sáng.'
            },
            {
                id: 'gabor-pl',
                name: 'M11: Học tri giác Gabor (Perceptual Learning)',
                icon: '🦓',
                classRef: GaborPerceptualLearningGame,
                stage: 'Giai đoạn 1 · Đánh thức Hoàng điểm (Đơn thị)',
                parentTranslation: 'Giống như tập tạ cho não, bài tập này dùng các vằn sáng tối (Gabor) để ép tế bào V1 của mắt yếu nhạy hơn với độ tương phản, giúp trẻ nhìn rõ vật mờ.',
                medicalPurpose: 'Kích thích trực tiếp tế bào V1 bằng mảng Gabor, tăng cường độ nhạy tương phản (Neuroplasticity) qua thuật toán Cầu thang 3-Down/1-Up.',
                indication: 'Nhược thị đã ổn định định thị, giảm độ nhạy tương phản (Contrast Sensitivity).',
                contraindication: 'Chưa bịt mắt lành (Bắt buộc đơn nhãn).',
                gameplay: 'Bịt mắt sáng. Nhìn dấu (+) ở giữa. Khi vằn Gabor loé lên, hãy quan sát các đường sọc chéo chạy từ trên xuống dưới: nếu sọc rẽ sang Trái thì bấm mũi tên Trái, nếu rẽ sang Phải thì bấm mũi tên Phải.',
                goal: 'Hội tụ ngưỡng tương phản đạt mức xuất phát của Level (Level 10: C = 10%) để mở khóa Level kế tiếp.',
                settings: [
                    {
                        id: 'gabor-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m11-max-level',
                        help: 'Level càng cao: xuất phát Cầu thang gần ngưỡng bình thường hơn (C: 100% → 10%), flash ngắn hơn (500ms → 100ms), cần nhiều đảo chiều hội tụ hơn (4 → 8). Vượt tiêu chí để mở khóa Level kế tiếp.'
                    }
                ],
                mandatoryWarning: '⚠️ BẮT BUỘC: CHỈ MỞ MẮT NHƯỢC THỊ (BỊT MẮT LÀNH).'
            },
            {
                id: 'dichoptic-pursuit',
                name: 'M12: Bám đuôi phân thị (Smooth Pursuit)',
                icon: '🎢',
                classRef: DichopticPursuitGame,
                stage: 'Giai đoạn 3 · Hợp thị Vận động & Theo vết (Motor Oculomotor)',
                parentTranslation: 'Rèn cho hai mắt biết "bám đuôi" một vật mượt mà không nhảy hình. Trên nền trắng, mắt nhược thị nhìn Tàu, mắt lành nhìn đường ray mờ hơn để buộc hai mắt phối hợp.',
                medicalPurpose: 'Rèn luyện cử động nhãn cầu theo vết (Smooth Pursuit) kết hợp triệt tiêu ức chế vỏ não qua môi trường phân thị.',
                indication: 'Hợp thị đã ổn định, cần tăng chất lượng vận nhãn theo vết (theo dõi vật động).',
                contraindication: 'Động kinh ánh sáng (do đường ray nhấp nháy qua kính).',
                gameplay: 'Di chuyển chuột / vuốt để lái Tàu (màu của mắt nhược thị) bám sát đường ray (màu của mắt lành, giảm tương phản) trôi dọc màn hình. Giữ Tàu trong băng đường ray càng lâu càng tốt.',
                goal: 'Chính xác bám đuôi > 85% (tàu nằm an toàn trong đường ray trên 85% thời lượng) để mở khóa Level kế tiếp.',
                settings: [
                    {
                        id: 'pursuit-level', key: 'level', label: 'Cấp độ', type: 'levels',
                        min: 1, max: 10,
                        storageKey: 'vision-therapy-m12-max-level',
                        help: 'Đường ray Rộng→Rất hẹp | Tốc độ Chậm→Siêu nhanh | Thoải→Chữ S→Zic-zac từ Level 7. Mỗi phiên 90 giây. Vượt > 85% để mở khóa Level tiếp theo.'
                    },
                    {
                        id: 'pursuit-weak-eye', key: 'weakEye', label: 'Mắt nhược thị', numeric: false,
                        options: [
                            { value: 'R', label: 'Mắt phải (mặc định)', selected: true },
                            { value: 'L', label: 'Mắt trái', selected: false }
                        ],
                        help: 'Mắt nhược thị nhận Tàu (mục tiêu cần bám); mắt lành nhận đường ray và bị giảm tương phản. Đổi nếu bệnh nhân nhược thị mắt trái.'
                    },
                    {
                        id: 'pursuit-fellow-contrast', key: 'fellowContrast', label: 'Tương phản mắt lành', type: 'range',
                        min: 15, max: 100, step: 5, value: 30, numeric: true,
                        help: 'Độ tương phản của đường ray (mắt lành) trên nền trắng. 15–30% giúp phá ức chế; Tàu của mắt nhược thị luôn giữ 100%.'
                    }
                ],
                mandatoryWarning: '⚠️ BẮT BUỘC: ĐEO KÍNH ĐỎ (MẮT PHẢI) - LỤC LAM (MẮT TRÁI) TRONG SUỐT QUÁ TRÌNH TẬP.'
            }
        ];

        // Bind fullscreen exit handler
        this._handleFullscreenExit = this._handleFullscreenExit.bind(this);
    }

    init() {
        this.menuContainer = document.getElementById('menu-therapeutic');
        this.workspaceContainer = document.getElementById('workspace-therapeutic');

        if (!this.menuContainer || !this.workspaceContainer) {
            return;
        }

        this.renderSidebar();

        // Listen for fullscreen exit to auto-cleanup game
        document.addEventListener('fullscreenchange', this._handleFullscreenExit);
    }

    /**
     * Handle fullscreen exit event: stop game, cleanup DOM, restore SPA UI
     * [SỬA LỖI TRẮNG MÀN HÌNH] Sau khi dọn dẹp, lập tức vẽ lại Sảnh game
     * (Lobby) vào vùng hiển thị chính — không để lại vùng trắng trơn.
     */
    _handleFullscreenExit() {
        if (!document.fullscreenElement) {
            // Kết thúc bài trong fullscreen: Global Result Modal tự exitFullscreen
            // để modal không bị che. Giữ nguyên game/mirror gameOver tới khi
            // người dùng đóng modal (closeGlobalResultModal → closeTherapyModule).
            const resultModal = document.getElementById('global-result-modal');
            if (resultModal && resultModal.style.display === 'flex') return;
            // [CHỐNG TRẮNG MÀN] Reset style/innerHTML workspace TRƯỚC khi
            // stopCurrentGame(): nếu stop() subclass ném lỗi, workspace vẫn
            // được trả về luồng trang bình thường (hết nền trắng fixed).
            if (this.workspaceContainer) {
                this.workspaceContainer.style = '';
                this.workspaceContainer.innerHTML = '';
            }
            try {
                this.stopCurrentGame();
            } catch (err) {
                console.warn('[Therapeutic] Lỗi khi dừng game trên fullscreenchange:', err);
            }
            this._restoreTherapeuticLobby();

            // [FIX MÀN HÌNH SAU THOÁT GAME] Giữ nguyên workspace Huấn luyện:
            // mở sidebar (top menu + Lobby huấn luyện) để chọn bài tiếp theo.
            if (typeof window.refreshTherapeuticMenu === 'function') {
                window.refreshTherapeuticMenu(true);
            }
            const sidebar = document.getElementById('sidebar');
            if (sidebar) sidebar.classList.remove('sidebar-hidden');
            if (typeof window.updateDistanceIndicator === 'function') {
                window.updateDistanceIndicator();
            }
        }
    }

    /**
     * [SỬA LỖI TRẮNG MÀN HÌNH] Khôi phục Sảnh game (Lobby) vào vùng hiển thị
     * chính (#therapeutic-content bên trong #workspace-therapeutic).
     * - Dọn dẹp canvas / nút thoát còn sót (nếu có)
     * - Tái tạo #therapeutic-content (game đã xóa bằng innerHTML='')
     * - Gọi window.renderTherapeuticLobby() để vẽ lại danh sách game
     * Idempotent: gọi nhiều lần (fullscreenchange + closeTherapyModule)
     * không gây lỗi — nội dung chỉ được thay thế toàn bộ.
     */
    _restoreTherapeuticLobby() {
        const ws = this.workspaceContainer || document.getElementById('workspace-therapeutic');
        if (!ws) return;

        // Chỉ vẽ lại khi workspace Huấn luyện đang thực sự hiển thị
        // (tránh render vào vùng đang ẩn khi đang ở workspace Khám)
        try {
            if (ws.offsetParent === null && getComputedStyle(ws).display === 'none') return;
        } catch (e) { /* tiếp tục render — phòng hờ */ }

        // 1. Dọn canvas / nút thoát còn sót
        ws.querySelectorAll('canvas, button[aria-label="Thoát bài tập"]').forEach((el) => {
            if (el.parentNode) el.parentNode.removeChild(el);
        });

        // 2. Đảm bảo #therapeutic-content tồn tại
        let content = document.getElementById('therapeutic-content');
        if (!content) {
            content = document.createElement('div');
            content.id = 'therapeutic-content';
            ws.appendChild(content);
        } else {
            content.innerHTML = '';
        }
        content.style.cssText = 'width: 100%; height: 100%; overflow-y: auto;';

        // 3. Vẽ lại danh sách menu game (Sảnh Lobby)
        if (typeof window.renderTherapeuticLobby === 'function') {
            window.renderTherapeuticLobby(content);
        }
    }

    renderSidebar() {
        // Giao diện Sảnh (Lobby) được render động theo Phác đồ điều trị
        // (Phác đồ Nhược thị / Phác đồ Hậu phẫu Lác) bằng CSS Grid.
        window.renderTherapeuticLobby(this.menuContainer);
    }

    /**
     * Render giao diện Sảnh (Lobby) dạng lưới Grid, phân luồng theo Phác đồ.
     * Mỗi hàng (Row) = 1 giai đoạn: cột trái là thẻ Giai đoạn (220px),
     * tối đa 5 module phía sau => tổng cộng tối đa 6 ô trên một hàng ngang.
     * @param {HTMLElement} container - Phần tử chứa (menu-therapeutic)
     */
    // ============================================================
    // PHÁC ĐỒ ĐIỀU TRỊ (Source of Truth) — ánh xạ Mx -> module id
    // ============================================================
    _getModuleByMId(mId) {
        const moduleId = this._moduleIdByM[mId];
        return this.gameModules.find(m => m.id === moduleId) || null;
    }

    stopCurrentGame() {
        // [CHỐNG MẤT FULLSCREEN / INPUT] Game kết thúc → trả phím điều hướng
        // về UniversalInput (đã bị suspend khi game khởi động).
        if (window.universalInput && typeof window.universalInput.resume === 'function') {
            window.universalInput.resume();
        }
        if (this.currentGame) {
            try {
                this.currentGame.stop();
            } catch (err) {
                // [CHỐNG TRẮNG MÀN] Một subclass stop() lỗi (vd canva đã bị
                // _forceClean xóa) KHÔNG được phép làm kẹt luồng dọn dẹp
                // fullscreen — nếu không, workspace giữ nguyên lớp nền trắng
                // fixed phủ toàn màn hình và Lobby không bao giờ khôi phục.
                console.warn('[Therapeutic] stop() lỗi khi dọn dẹp game cũ:', err);
            }
            this.currentGame = null;
            // Thoát M1 (✖ / ESC / đóng modal kết quả) → cập nhật mirror ngay để
            // điện thoại rời bảng M1, không giữ màn hình cũ tới khi đổi workspace.
            if (typeof window.__remotePublishMirror === 'function') {
                try { window.__remotePublishMirror(); } catch (e) { /* Remote tuỳ chọn */ }
            }
        }
    }

    /**
     * Launch game with Lobby (Instruction) screen before entering fullscreen
     * @param {Object} module - Game module object with metadata
     */
    launchGame(module) {
        // A. Stop any running game and clean workspace
        this.stopCurrentGame();

        // Đảm bảo workspace container đã sẵn sàng (auto-mount có thể chưa chạy init)
        if (!this.workspaceContainer) {
            this.workspaceContainer = document.getElementById('workspace-therapeutic');
        }
        if (!this.workspaceContainer) {
            console.warn('[Therapeutic] Không tìm thấy workspace-therapeutic, hủy launch.');
            return;
        }

        this.workspaceContainer.innerHTML = '';

        // B. Render Lobby (Instruction) interface
        this._renderLobby(module);
    }

    /**
     * Sinh chuỗi HTML Form cài đặt ĐỘNG cho từng module game.
     * @param {Object} module - Game module (chứa mảng `settings`)
     * @returns {string} HTML của các thẻ <label> + <select>
     */
    renderSettingsForm(module) {
        if (!module.settings || module.settings.length === 0) {
            return '<p style="font-size:13px;color:#94a3b8;margin:0;">Không có cài đặt bổ sung.<br>Nhấn <b>BẮT ĐẦU TẬP</b> để vào bài tập.</p>';
        }

        let html = '';
        let advOpen = false; // Cờ nhóm "Cấu hình nâng cao" đang mở (M6/M13)
        for (const setting of module.settings) {
            // === TOGGLE CẤU HÌNH NÂNG CAO (hiện/ẩn nhóm bác sĩ tự nhập Δ) ===
            if (setting.type === 'toggle') {
                if (advOpen) {
                    html += '</div>';
                    advOpen = false;
                }
                html += `
                    <div style="margin-bottom:12px;">
                        <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:#cbd5e1;cursor:pointer;">
                            <input type="checkbox" id="${setting.id}" style="width:16px;height:16px;cursor:pointer;"> ${setting.label}
                        </label>
                        <p style="font-size:12px;color:#64748b;margin:4px 0 0 0;">${setting.help || ''}</p>
                    </div>
                `;
                continue;
            }

            // === NHÓM CẤU HÌNH NÂNG CAO: ẩn mặc định, hiện khi bật toggle ===
            if (setting.advanced) {
                if (!advOpen) {
                    html += `<div id="${module.id}-advanced-wrap" style="display:none; margin-top:12px; padding:12px; border:1px dashed #475569; border-radius:8px;">`;
                    advOpen = true;
                }
            }

            // === BỘ CHỌN CẤP ĐỘ (Level Picker) — thay thế dropdown rời rạc ===
            if (setting.type === 'levels') {
                const min = setting.min || 1;
                const max = setting.max || 10;
                // [FIX LEVEL] Đọc theo bệnh nhân (helper tự fallback khóa cũ khi chưa migrate)
                const modKey = String(setting.storageKey || '')
                    .replace(/^vision-therapy-/, '')
                    .replace(/-max-level$/, '')
                    .toUpperCase() || '';
                let stored = NaN;
                if (modKey && typeof window.getTherapyMaxLevel === 'function') {
                    stored = window.getTherapyMaxLevel(modKey, NaN);
                } else {
                    stored = parseInt(localStorage.getItem(setting.storageKey || '') || '', 10);
                }
                const maxUnlocked = setting.unlockAll
                    ? max
                    : (!isNaN(stored) ? Math.max(min, Math.min(max, stored)) : min);
                // [CẢI THIỆN SPLASH] Hiển thị trạng thái đang đồng bộ level từ máy chủ
                const syncPending = window.__levelSyncPending === true;
                // Ưu tiên Level đang được chọn trước đó trong phiên, mặc định = Level cao nhất đã mở khóa
                // unlockAll (bài ĐO): mặc định Level 1 nếu chưa từng chọn; không tự nhảy lên 10.
                const current = setting.unlockAll
                    ? (isNaN(stored) ? min : Math.max(min, Math.min(max, stored)))
                    : Math.max(min, Math.min(max, maxUnlocked));

                let levelBtns = '';
                for (let lv = min; lv <= max; lv++) {
                    const locked = lv > maxUnlocked;
                    levelBtns += `
                        <button type="button" class="pursuit-level-btn" data-level="${lv}"
                            style="flex:1;min-width:44px;padding:10px 0;border-radius:8px;font-size:15px;font-weight:bold;cursor:${locked ? 'not-allowed' : 'pointer'};border:1px solid ${lv === current ? '#3b82f6' : '#475569'};background:${lv === current ? '#3b82f6' : '#0f172a'};color:${locked ? '#475569' : (lv === current ? '#fff' : '#e2e8f0')};${locked ? 'opacity:0.4;' : ''}"
                            ${locked ? 'disabled' : ''}>${lv}</button>`;
                }

                html += `
                    <div style="margin-bottom:12px;">
                        <label style="display:block;font-size:13px;color:#cbd5e1;margin-bottom:6px;" for="${setting.id}">${setting.label} (1 = Dễ nhất, ${max} = Khó nhất):</label>
                        <div id="${setting.id}-wrap" style="display:flex;gap:6px;align-items:stretch;flex-wrap:wrap;">
                            ${levelBtns}
                        </div>
                        <input type="hidden" id="${setting.id}" value="${current}">
                        <p id="${setting.id}-pending" style="display:${syncPending ? 'block' : 'none'};font-size:12px;color:#fbbf24;margin:6px 0 0 0;text-align:center;">⏳ Đang đồng bộ cấp độ từ máy chủ...</p>
                        <p style="font-size:12px;color:#64748b;margin:6px 0 0 0;">${setting.help || ''}</p>
                    </div>
                `;
                continue;
            }

            // === THANH TRƯỢT (Range) — vd Tương phản mắt lành ===
            if (setting.type === 'range') {
                const min = setting.min ?? 0;
                const max = setting.max ?? 100;
                const step = setting.step ?? 1;
                const val = setting.value ?? max;
                html += `
                    <div style="margin-bottom:12px;">
                        <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;color:#cbd5e1;margin-bottom:6px;" for="${setting.id}">
                            <span>${setting.label}:</span>
                            <output id="${setting.id}-out" style="font-weight:700;color:#7dd3fc;">${val}%</output>
                        </label>
                        <input type="range" id="${setting.id}" min="${min}" max="${max}" step="${step}" value="${val}"
                               style="width:100%;accent-color:#3b82f6;cursor:pointer;">
                        <div style="display:flex;justify-content:space-between;font-size:11px;color:#64748b;margin-top:2px;">
                            <span>${min}%</span><span>${max}%</span>
                        </div>
                        <p style="font-size:12px;color:#64748b;margin:6px 0 0 0;">${setting.help || ''}</p>
                    </div>
                `;
                continue;
            }

            // [MẮT NHƯỢC THỊ] Preselect theo bệnh nhân đang đăng nhập.
            let opts = setting.options;
            if (setting.key === 'weakEye' && typeof window.getWeakEye === 'function') {
                const stored = window.getWeakEye();
                opts = setting.options.map(o => ({ value: o.value, label: o.label, selected: String(o.value) === stored }));
            }
            const optionsHtml = opts.map(o =>
                `<option value="${o.value}"${o.selected ? ' selected' : ''}>${o.label}</option>`
            ).join('');

            html += `
                <div style="margin-bottom:12px;">
                    <label style="display:block;font-size:13px;color:#cbd5e1;margin-bottom:6px;" for="${setting.id}">${setting.label}:</label>
                    <select id="${setting.id}" style="width:100%;padding:8px;border-radius:6px;background:#0f172a;color:white;border:1px solid #475569;font-size:15px;">
                        ${optionsHtml}
                    </select>
                </div>
            `;
        }
        if (advOpen) {
            html += '</div>';
        }
        return html;
    }

    /**
     * Ánh xạ ID module -> đường dẫn tài liệu y khoa tương ứng trong /docs.
     * Mapping linh hoạt: mỗi module tự động trỏ tới file HTML cùng tên.
     * @param {string} moduleId - ID của module (vd: 'gabor-pl')
     * @returns {string} href tuyệt đối tới trang tài liệu (vd: '/docs/m11_gabor.html')
     */
    _docHrefFor(moduleId) {
        const docMap = {
            'catch':             '/docs/m01_catch.html',
            'align':             '/docs/m02_align.html',
            'vergence':          '/docs/m03_vergence.html',
            'saccadic':          '/docs/m04_saccadic.html',
            'rds_therapy':       '/docs/m05_rds.html',
            'divergence':        '/docs/m06_divergence.html',
            'cam-stim':          '/docs/m07_cam.html',
            'anti-crowding':     '/docs/m08_anticrowding.html',
            'red-cone':          '/docs/m09_redcone.html',
            'okn-stim':          '/docs/m10_okn.html',
            'gabor-pl':          '/docs/m11_gabor.html',
            'dichoptic-pursuit': '/docs/m12_pursuit.html'
        };
        return docMap[moduleId] || '/docs/index.html';
    }

    /**
     * Render the Lobby/Instruction screen for a game
     * @param {Object} module - Game module with metadata
     */
    _renderLobby(module) {
        // ============================================================
        // NỘI SUY DỮ LIỆU CHUẨN HÓA VÀO SPLIT-PANE RENDER
        // ============================================================
        const game = {
            title: module.name,
            stage: module.stage || '',
            parentTranslation: module.parentTranslation || '',
            medicalPurpose: module.medicalPurpose || '',
            indication: module.indication || '',
            contraindication: module.contraindication || '',
            gameplay: module.gameplay || '',
            goal: module.goal || '',
            mandatory_warning_html: module.mandatoryWarning || '⚠️ CẢNH BÁO: Tuân thủ quy định an toàn trước khi chơi.',
            recommendation_note_html: module.recommendationNote || ''
        };

        // [SỬA LỖI CỰ LY] Mọi phác đồ huấn luyện (M1-M13) diễn ra ở CỰ LY GẦN:
        // banner phải hiển thị đúng khoảng cách thực tế mà game dùng để tính
        // góc thị giác — lấy từ cấu hình Nhìn Gần (distanceNearM, mặc định 0.4m = 40cm),
        // KHÔNG đọc key legacy 'vision-therapy-calibrate-distance-m' (vẫn còn giữ
        // giá trị Nhìn Xa 4m = 400cm sau lần hiệu chuẩn Xa gần nhất).
        let nearM = 0.4;
        if (window.__calibrator && window.__calibrator.distanceNearM > 0) {
            nearM = window.__calibrator.distanceNearM;
        } else {
            const storedNear = parseFloat(localStorage.getItem('vision_distance_near_m'));
            if (!isNaN(storedNear) && storedNear > 0) nearM = storedNear;
        }
        const distM = nearM;
        const distCm = Math.round(distM * 100);

        // Liên kết tài liệu y khoa: mapping linh hoạt href theo ID module
        const docHref = this._docHrefFor(module.id);

        const lobbyHtml = `
            <style>
                /* Thuộc tính bố cục đặt ở class để @media đè được (inline style
                   thắng specificity và từng làm banner bị đẩy khỏi vùng cuộn). */
                #therapeutic-lobby {
                    -webkit-overflow-scrolling: touch;
                    align-items: center;
                    justify-content: center;
                    padding: 20px;
                    overflow-y: auto;
                }
                @media (max-width: 768px) {
                    #therapeutic-lobby { padding: 58px 12px 20px; justify-content: flex-start; }
                    #therapeutic-lobby .therapy-lobby-split {
                        flex-direction: column; gap: 16px; width: 100%;
                        min-height: 0; padding: 16px; box-sizing: border-box;
                    }
                    #therapeutic-lobby .therapy-lobby-left {
                        border-right: none; border-bottom: 1px solid #1e293b;
                        padding-right: 0; padding-bottom: 16px; overflow: visible;
                    }
                    #therapeutic-lobby .therapy-lobby-right { padding-left: 0; }
                    #therapeutic-lobby .therapy-lobby-title { font-size: 18px; line-height: 1.35; }
                    #therapeutic-lobby .therapy-lobby-warning { margin-top: 0 !important; }
                    #btn-close-lobby { top: 8px; right: 8px; }
                }
            </style>
            <div id="therapeutic-lobby" role="dialog" aria-modal="true" aria-label="Hướng dẫn bài tập" style="position: fixed; inset: 0; z-index: 2147483000; background: rgba(15, 23, 42, 0.97); display: flex; flex-direction: column; font-family: sans-serif;">

                <!-- NÚT TẮT (ĐÓNG) LOBBY: cố định góc màn hình, ngoài Split-Pane -->
                <button id="btn-close-lobby" aria-label="Đóng hướng dẫn bài tập" title="Nhấn ESC để thoát" style="position: fixed; top: 24px; right: 24px; width: 44px; height: 44px; font-size: 20px; background: rgba(255,255,255,0.1); border: none; color: #cbd5e1; border-radius: 50%; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: background 0.2s; z-index: 2147483001;">
                    ✖
                </button>

                <!-- BANNER KHOẢNG CÁCH BẮT BUỘC -->
                <div data-test="lobby-banner" style="width: 100%; max-width: 1200px; margin-bottom: 14px; padding: 10px 14px; background: #fee2e2; border-left: 4px solid #ef4444; color: #991b1b; font-weight: bold; font-size: 14px; border-radius: 6px;">
                    ⚠️ YÊU CẦU BẮT BUỘC: Bệnh nhân ngồi cách màn hình chính xác ${distCm} cm.
                </div>

                <!-- SPLIT-PANE CONTAINER -->
                <div class="therapy-lobby-split" style="position: relative; display: flex; gap: 24px; width: 90%; max-width: 1200px; min-height: 70vh; background: #0f172a; padding: 32px; border-radius: 12px; border: 1px solid #1e293b; color: #cbd5e1; text-align: left;">

                    <!-- CỘT TRÁI (60%): THÔNG TIN LÂM SÀNG (SCROLLABLE) -->
                    <div class="therapy-lobby-left" style="flex: 6; min-width: 0; overflow-y: auto; padding-right: 15px; border-right: 1px solid #1e293b;">
                        <h2 class="therapy-lobby-title" style="color: #38bdf8; margin-top: 0; font-size: 22px; border-bottom: 1px solid #1e293b; padding-bottom: 10px;">${game.title}<a href="${docHref}" target="_blank" rel="noopener" title="Xem tài liệu y khoa của module này (mở tab mới)" style="display:inline-flex; align-items:center; gap:6px; margin-left:12px; padding:4px 14px; border-radius:20px; background:rgba(56,189,248,0.15); border:1px solid #38bdf8; color:#7dd3fc; font-size:13px; font-weight:bold; text-decoration:none; vertical-align:middle; transition: background 0.2s, color 0.2s;" onmouseover="this.style.background='rgba(56,189,248,0.35)'; this.style.color='#e0f2fe';" onmouseout="this.style.background='rgba(56,189,248,0.15)'; this.style.color='#7dd3fc';">📖 Tài liệu y khoa</a></h2>

                        <p style="font-size: 12px; color: #a78bfa; margin: 0 0 16px 0; font-weight: bold;">${game.stage}</p>

                        <div style="margin-bottom: 16px; background: rgba(167, 139, 250, 0.08); padding: 12px; border-radius: 6px; border: 1px solid #6d28d9;">
                            <h4 style="color: #c4b5fd; margin-top: 0; margin-bottom: 6px;">👪 DÀNH CHO PHỤ HUYNH:</h4>
                            <p style="font-size: 13px; line-height: 1.5; margin: 0;">${game.parentTranslation}</p>
                        </div>

                        <div style="margin-bottom: 16px;">
                            <h4 style="color: #10b981; margin-bottom: 4px;">🎯 MỤC ĐÍCH Y KHOA:</h4>
                            <p style="font-size: 13px; line-height: 1.5; margin: 0;">${game.medicalPurpose}</p>
                        </div>

                        <div style="margin-bottom: 16px;">
                            <h4 style="color: #3b82f6; margin-bottom: 4px;">👥 CHỈ ĐỊNH:</h4>
                            <p style="font-size: 13px; line-height: 1.5; margin: 0;">${game.indication}</p>
                        </div>

                        <div style="margin-bottom: 16px;">
                            <h4 style="color: #ef4444; margin-bottom: 4px;">🚫 CHỐNG CHỈ ĐỊNH:</h4>
                            <p style="font-size: 13px; line-height: 1.5; margin: 0; color: #fca5a5;">${game.contraindication}</p>
                        </div>

                        <div style="margin-bottom: 16px;">
                            <h4 style="color: #f59e0b; margin-bottom: 4px;">🎮 CÁCH CHƠI:</h4>
                            <p style="font-size: 13px; line-height: 1.5; margin: 0;">${game.gameplay}</p>
                        </div>

                        <div style="margin-bottom: 16px; background: rgba(56, 189, 248, 0.05); padding: 12px; border-radius: 6px; border: 1px solid #0369a1;">
                            <h4 style="color: #e2e8f0; margin-top: 0; margin-bottom: 6px;">🏆 MỤC TIÊU:</h4>
                            <p style="font-size: 13px; line-height: 1.5; margin: 0;">${game.goal}</p>
                        </div>
                    </div>

                    <!-- CỘT PHẢI (40%): ĐIỀU KHIỂN & HÀNH ĐỘNG (STICKY) -->
                    <div class="therapy-lobby-right" style="flex: 4; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding-left: 10px;">

                        <!-- FORM CÀI ĐẶT ĐỘNG (theo từng game) -->
                        <div style="background: #1e293b; padding: 16px; border-radius: 8px;">
                            <h4 style="color: #38bdf8; margin: 0 0 10px 0; font-size: 14px;">⚙️ CÀI ĐẶT BÀI TẬP:</h4>
                            ${this.renderSettingsForm(module)}
                        </div>

                        <!-- CẢNH BÁO Y KHOA ĐỘNG -->
                        <div class="therapy-lobby-warning" style="background: rgba(239, 68, 68, 0.1); border: 1px solid #ef4444; padding: 12px; border-radius: 6px; text-align: center; margin-top: auto;">
                            <span style="color: #ef4444; font-weight: bold; font-size: 13px;">
                                ${game.mandatory_warning_html}
                            </span>
                        </div>

                        <!-- KHUYẾN CÁO Y KHOA (chỉ hiển thị khi module có recommendationNote) -->
                        ${game.recommendation_note_html ? `
                        <div style="background: rgba(56, 189, 248, 0.08); border: 1px solid #0ea5e9; padding: 12px; border-radius: 6px; text-align: center;">
                            <span style="color: #38bdf8; font-weight: bold; font-size: 13px;">
                                ${game.recommendation_note_html}
                            </span>
                        </div>
                        ` : ''}

                        <!-- ACTION BUTTONS -->
                        <button id="btn-start-fullscreen" style="width: 100%; background: #3b82f6; color: white; padding: 14px; border: none; border-radius: 6px; font-weight: bold; font-size: 16px; cursor: pointer; transition: 0.2s;">
                            BẮT ĐẦU TẬP
                        </button>
                    </div>
                </div>
            </div>
        `;

        this.workspaceContainer.innerHTML = lobbyHtml;

        // B.1 Handler đóng Lobby (hủy chọn game, quay về menu danh sách)
        this._handleLobbyKeydown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                this._closeLobby();
            }
        };

        const closeLobbyHandler = () => this._closeLobby();

        // Handler chọn Level: cập nhật nút active + ghi vào hidden input (hoạt động cho MỌI module có Level Picker)
        document.querySelectorAll('[id$="-level-wrap"]').forEach(levelWrap => {
            const settingId = levelWrap.id.replace('-wrap', '');
            levelWrap.addEventListener('click', (e) => {
                const btn = e.target.closest('.pursuit-level-btn');
                if (!btn || btn.disabled) return;
                const hidden = document.getElementById(settingId);
                if (!hidden) return;
                hidden.value = btn.dataset.level;
                levelWrap.querySelectorAll('.pursuit-level-btn').forEach(b => {
                    const active = b === btn;
                    b.style.background = active ? '#3b82f6' : '#0f172a';
                    b.style.borderColor = active ? '#3b82f6' : '#475569';
                    b.style.color = active ? '#fff' : (b.disabled ? '#475569' : '#e2e8f0');
                });
            });
        });

        // Thanh trượt (range): cập nhật nhãn output ngay khi kéo.
        document.querySelectorAll('input[type="range"]').forEach((range) => {
            const out = document.getElementById(`${range.id}-out`);
            if (!out) return;
            const sync = () => { out.textContent = `${range.value}%`; };
            range.addEventListener('input', sync);
            sync();
        });

        // Bật/tắt nhóm "Cấu hình nâng cao" (M6/M13): hiện/ẩn các select bác sĩ tự nhập Δ
        const advToggle = document.getElementById(`${module.id}-advanced`);
        const advWrap = document.getElementById(`${module.id}-advanced-wrap`);
        if (advToggle && advWrap) {
            advToggle.addEventListener('change', () => {
                advWrap.style.display = advToggle.checked ? 'block' : 'none';
            });
        }

        // Attach close button handler
        const closeBtn = document.getElementById('btn-close-lobby');
        if (closeBtn) {
            closeBtn.onclick = closeLobbyHandler;
        }

        // Attach fullscreen + game start handler (đọc cấu hình động từ form)
        const startBtn = document.getElementById('btn-start-fullscreen');
        if (startBtn) {
            startBtn.onclick = () => {
                // B.2 Đọc giá trị từ các <select> được sinh động
                const config = {};
                if (module.settings) {
                    for (const setting of module.settings) {
                        const el = document.getElementById(setting.id);
                        if (!el) continue;
                        // [FIX CHECKBOX] Với <input type="checkbox">, thuộc tính .value
                        // LUÔN trả về "on" (giá trị mặc định) bất kể được tick hay không
                        // — trạng thái thực nằm ở .checked. Đọc sai ở đây làm M6/M13
                        // luôn bị đẩy vào "Cấu hình nâng cao" dù toggle không được bật.
                        if (el.type === 'checkbox') {
                            config[setting.key] = el.checked ? 'on' : '';
                        } else {
                            config[setting.key] = setting.numeric ? Number(el.value) : el.value;
                        }
                    }
                }
                // [MẮT NHƯỢC THỊ] Lưu lựa chọn theo bệnh nhân để lần sau khỏi chọn lại.
                if ((config.weakEye === 'L' || config.weakEye === 'R') && typeof window.setWeakEye === 'function') {
                    window.setWeakEye(config.weakEye);
                }
                this._startFullscreenGame(module, config);
            };
        }

        // Bắt sự kiện ESC toàn cục khi Lobby đang mở
        document.addEventListener('keydown', this._handleLobbyKeydown);
    }

    /**
     * Đóng Lobby: xóa nội dung HTML vùng chứa và gỡ bỏ sự kiện ESC
     * để tránh vô tình kích hoạt khi đang chơi game (Memory Leak / false trigger).
     */
    _closeLobby() {
        // Gỡ bỏ sự kiện keydown ESC ngay khi đóng Lobby
        if (this._handleLobbyKeydown) {
            document.removeEventListener('keydown', this._handleLobbyKeydown);
            this._handleLobbyKeydown = null;
        }

        // Xóa nội dung Lobby, trả về trạng thái menu danh sách game
        this.workspaceContainer.innerHTML = '';
        this.stopCurrentGame();
    }

    /**
     * Enter fullscreen mode, apply CSS overrides, and start the game
     * @param {Object} module - Game module with classRef
     * @param {Object} config - Cấu hình đã được đọc từ form cài đặt động
     */
    /**
     * Kiểm tra nhanh dữ liệu hiệu chuẩn bắt buộc trước khi vào fullscreen.
     * Dùng chung nguồn với BinocularGameEngine (px/mm + khoảng cách gần).
     * @returns {boolean}
     */
    _hasRequiredCalibration() {
        let pxPerMm = 0;
        try {
            pxPerMm = (typeof window.getCalibrationPxPerMm === 'function')
                ? window.getCalibrationPxPerMm()
                : parseFloat(localStorage.getItem('vision-therapy-cc-pxpermm'));
        } catch (e) { /* ignore */ }
        if (!(pxPerMm > 0)) {
            const cal = window.__calibrator;
            if (cal && cal.pxPerMm > 0) pxPerMm = cal.pxPerMm;
            else if (cal && cal.ppi > 0) pxPerMm = cal.ppi / 25.4;
        }
        const cal = window.__calibrator;
        let nearM = cal && cal.distanceNearM > 0 ? cal.distanceNearM : 0;
        if (!(nearM > 0)) {
            const raw = parseFloat(localStorage.getItem('vision_distance_near_m'));
            nearM = (!isNaN(raw) && raw > 0) ? raw : 0.4;
        }
        return pxPerMm > 0 && nearM > 0;
    }

    _startFullscreenGame(module, config = {}) {
        // Phòng hờ custom launcher gọi thẳng: đảm bảo workspace Luyện tập active
        // trước khi requestFullscreen / đo kích thước canvas.
        if (typeof window.ensureTherapeuticWorkspace === 'function') {
            window.ensureTherapeuticWorkspace();
        }
        // [LÍNH GÁC: BẢO VỆ CUSTOM LAUNCHERS M6/M13 & MỌI MODULE]
        if (!localStorage.getItem('currentPatientId')) {
            if (window.examSessionManager && typeof window.examSessionManager.showToast === 'function') {
                window.examSessionManager.showToast("Vui lòng 'Bắt đầu khám' (hoặc chọn Khám ẩn danh) trước khi tập.");
            }
            const startBtn = document.getElementById('start-exam-btn');
            if (startBtn) startBtn.click();
            return; // Chặn khởi chạy game
        }

        // [PREFLIGHT HIỆU CHUẨN — TRƯỚC KHI FULLSCREEN]
        // Nếu thiếu px/mm hoặc khoảng cách, dialog phải hiện khi app còn ở
        // chế độ cửa sổ bình thường. Trước đây dialog được tạo SAU
        // requestFullscreen(#workspace-therapeutic); theo Fullscreen API,
        // phần tử ngoài fullscreen element (dialog, modal thẻ tín dụng) không
        // hiển thị/không click được → người dùng chỉ thấy nền trắng và tưởng
        // ứng dụng treo.
        if (!this._hasRequiredCalibration()) {
            const openCalibration = () => {
                window.__afterCalibration = () => this._startFullscreenGame(module, config);
                if (window.__ccCal && typeof window.__ccCal.showModal === 'function') {
                    window.__ccCal.showModal();
                } else if (window.__calibrator && typeof window.__calibrator.showModal === 'function') {
                    window.__calibrator.showModal();
                }
            };
            if (typeof window.showGlobalConfirm === 'function') {
                window.showGlobalConfirm(
                    'Bài tập huấn luyện bắt buộc có hiệu chuẩn màn hình (px/mm) và khoảng cách khám ' +
                    'để tính góc thị giác và lăng kính chính xác.\n\n' +
                    'Vui lòng hiệu chỉnh thẻ tín dụng và cài đặt khoảng cách khám trước khi bắt đầu.',
                    {
                        title: 'Bắt buộc hiệu chuẩn trước khi tập',
                        confirmText: '▶ Hiệu chỉnh ngay',
                        cancelText: 'Đóng',
                        type: 'warning',
                        onConfirm: openCalibration
                    }
                );
            } else {
                alert('Vui lòng hiệu chuẩn màn hình và khoảng cách khám trước khi tập.');
            }
            return;
        }

        // Gỡ bỏ sự kiện keydown ESC khi bước vào game (tránh false trigger)
        if (this._handleLobbyKeydown) {
            document.removeEventListener('keydown', this._handleLobbyKeydown);
            this._handleLobbyKeydown = null;
        }

        // Request fullscreen on workspace container
        this.workspaceContainer.requestFullscreen().catch(err => {
            console.warn("[Therapeutic] Fullscreen request failed:", err);
        });

        // Force CSS for workspace: full viewport, white background, cover all UI.
        // z-index ngang mức Lobby (2147483000) — phải phủ được mọi lớp app
        // (exam-modal 9999, toast 10000, OKN warning 20000) khi đang chơi.
        this.workspaceContainer.style.cssText = 'width: 100vw; height: 100vh; background: #FFFFFF; position: fixed; inset: 0; z-index: 2147483000;';

        // Remove Lobby
        this.workspaceContainer.innerHTML = '';

        // [SỬA LỖI CỰ LY KHÁM] Chốt lại mốc Nhìn Gần NGAY TRƯỚC khi khởi tạo
        // game (new classRef()) — bảo hiểm cho mọi đường khởi chạy
        // (custom launcher M6/M13, deep-link, v.v.) chứ không chỉ startTherapyModule.
        if (window.__calibrator) {
            window.__calibrator.distanceM = window.__calibrator.distanceNearM || 0.4;
        }

        // Game tự xử lý input riêng (customControls) → khóa UniversalInput để
        // phím mũi tên/ESC/Space không tác động kép lên test chẩn đoán bên dưới.
        if (window.universalInput && typeof window.universalInput.suspend === 'function') {
            window.universalInput.suspend();
        }

        // Initialize and start game
        try {
            const GameClass = (typeof module.classRef === 'string') ? window[module.classRef] : module.classRef;
            this.currentGame = new GameClass();

            this.currentGame.start(config);
        } catch (error) {
            // [HIỆU CHUẨN] Lỗi CALIBRATION_REQUIRED đã được BinocularGameEngine
            // xử lý bằng popup chuyên nghiệp — đóng Lobby + không đè alert thô.
            if (error && error.message === 'CALIBRATION_REQUIRED') {
                this.workspaceContainer.innerHTML = '';
                // Sau khi người dùng lưu hiệu chuẩn thành công, mở lại đúng
                // Lobby của bài tập vừa chọn (giữ nguyên cấu hình Level/mắt
                // nhược thị và cảnh báo an toàn trước khi bắt đầu).
                window.__afterCalibration = () => this.launchGame(module);
                return;
            }
            console.error("[LỖI ENGINE NGHIÊM TRỌNG]:", error);
            const msg = (error && error.message) ? error.message : "Không thể khởi động bài tập. Vui lòng xem Console.";
            const container = document.getElementById('display-board');
            if (typeof window.showGlobalDialog === 'function') {
                window.showGlobalDialog(msg, { title: 'Không thể khởi động bài tập', type: 'error' });
            } else {
                alert(msg);
            }
            // [FIX MÀN HÌNH KẸT] Khôi phục workspace về trạng thái an toàn khi game lỗi
            if (typeof window.ensureDiagnosticWorkspace === 'function') {
                window.ensureDiagnosticWorkspace();
            }
            if (container) {
                container.innerHTML = '';
            }
        }
    }
}

// ============================================================
// Auto-Mount (Active Polling for SPA Race Condition)
// ============================================================

// Khởi tạo instance global
window.therapeuticMenu = new TherapeuticMenuController();

// ============================================================
// SẢNH (LOBBY) DẠNG LƯỚI GRID — PHÂN LUỒNG THEO PHÁC ĐỒ ĐIỀU TRỊ
// ============================================================

/**
 * Kích hoạt module game theo mã hiệu y khoa (M1..M12).
 * Hàm global để inline onclick trong thẻ module-card gọi được.
 * @param {string} id - Mã hiệu module (vd: 'M7')
 */
window.startTherapyModule = function(id) {
    // Đảm bảo đang ở workspace Luyện tập trước khi mở game — nếu người dùng
    // bấm module từ Sidebar khi đang ở màn Khám, workspace phải active để
    // canvas có kích thước thật (tránh canvas 0×0 / màn trắng).
    if (typeof window.ensureTherapeuticWorkspace === 'function') {
        window.ensureTherapeuticWorkspace();
    }
    // [SỬA LỖI CỰ LY KHÁM] Ép buộc mốc Nhìn Gần trước khi khởi tạo game:
    // Phác đồ huấn luyện (M1-M13) diễn ra ở cự ly gần (đọc sách/thiết bị) nên
    // mọi tính toán Góc thị giác, kích thước px và Lăng kính (Δ) phải dựa trên
    // distanceNearM (VD 40cm) — không phải cự ly Nhìn Xa (VD 4m = 400cm).
    if (window.__calibrator) {
        window.__calibrator.distanceM = window.__calibrator.distanceNearM || 0.4;
    }

    const mod = window.therapeuticMenu ? window.therapeuticMenu._getModuleByMId(id) : null;
    if (mod) {
        window.therapeuticMenu.launchGame(mod);
    } else {
        console.warn('[Therapeutic] Không tìm thấy module:', id);
    }
};

/**
 * Render giao diện sảnh (Lobby) dạng lưới Grid, phân luồng theo Phác đồ:
 * - amblyopia: Phác đồ Nhược thị (4 giai đoạn)
 * - strabismus_postop: Phác đồ Hậu phẫu Lác (3 bước, KHÔNG bịt mắt)
 * Mỗi hàng = 1 giai đoạn: cột trái là thẻ Giai đoạn (220px) + tối đa
 * 5 module => tổng cộng tối đa 6 ô trên một hàng ngang.
 * @param {HTMLElement} container - Phần tử chứa (menu-therapeutic)
 */
window.renderTherapeuticLobby = function(container) {
    const protocol = localStorage.getItem("currentProtocol") || "exam";

    // Phòng mọi đường gọi trực tiếp (init/renderSidebar): chỉ hiển thị menu
    // Huấn luyện, ẩn menu Khám để tránh chia đôi sidebar.
    const diagnosticMenu = document.getElementById('menu-diagnostic');
    if (diagnosticMenu) diagnosticMenu.style.display = 'none';

    // Định nghĩa cấu trúc động
    const config = {
        'amblyopia': {
            title: "Phác đồ Điều trị Nhược thị",
            docHref: '/docs/amblyopia_protocol.html',
            rows: [
                { title: "Giai đoạn 1: Đánh thức Hoàng điểm (Đơn thị)", modules: [
                    { id: 'M7', name: 'Kích thích Lưới CAM', icon: '🌀' },
                    { id: 'M8', name: 'Khử chen chúc (Anti-Crowding)', icon: '🔠' },
                    { id: 'M9', name: 'Kích thích tế bào nón', icon: '🔴' },
                    { id: 'M10', name: 'Phản xạ OKN', icon: '🚆' },
                    { id: 'M11', name: 'Học tri giác Gabor', icon: '🦓' }
                ]},
                { title: "Giai đoạn 2: Chống ức chế", modules: [
                    { id: 'M1', name: 'Hứng hạt', icon: '🧺' },
                    { id: 'M2', name: 'Khớp khung', icon: '🧩' },
                    { id: 'M12', name: 'Bám đuôi động', icon: '🎯' }
                ]},
                { title: "Giai đoạn 3: Hợp thị Vận động", modules: [
                    { id: 'M3', name: 'Theo vết Vận nhãn', icon: '👁️' },
                    { id: 'M6', name: 'Mở rộng Phân kỳ', icon: '↔️' },
                    { id: 'M13', name: 'Mở rộng Hội tụ', icon: '👉👈' }
                ]},
                { title: "Giai đoạn 4: Thị giác nổi 3D", modules: [
                    { id: 'M4', name: 'Vận nhãn nhanh Saccadic', icon: '⚡' },
                    { id: 'M5', name: 'Thị giác nổi RDS', icon: '🧊' }
                ]}
            ]
        },
        'strabismus_postop': {
            title: "Phác đồ Hậu phẫu Lác (Post-op Vision Therapy)",
            docHref: '/docs/post_op_strabismus_protocol.html',
            rows: [
                { title: "Bước 1: Phá vỡ ức chế + Hợp thị cảm giác", modules: [
                    { id: 'M1', name: 'Hứng hạt', icon: '🧺' },
                    { id: 'M2', name: 'Khớp khung', icon: '🧩' },
                    { id: 'M12', name: 'Bám đuôi động', icon: '🎯' }
                ]},
                { title: "Bước 2: Hợp thị Vận động", modules: [
                    { id: 'M3', name: 'Theo vết Vận nhãn', icon: '👁️' },
                    { id: 'M6', name: 'Mở rộng Phân kỳ', icon: '↔️' },
                    { id: 'M13', name: 'Mở rộng Hội tụ', icon: '👉👈' }
                ]},
                { title: "Bước 3: Keo 3D (Củng cố hai mắt)", modules: [
                    { id: 'M4', name: 'Vận nhãn nhanh Saccadic', icon: '⚡' },
                    { id: 'M5', name: 'Thị giác nổi RDS', icon: '🧊' }
                ]}
            ]
        }
    };

    const currentSetup = config[protocol] || config['amblyopia'];
    const isCalibrated = window.__anaglyphColors && window.__anaglyphColors.red;

    // Khởi tạo HTML với CSS Grid nội tuyến
    let html = `<div style="padding: 20px; color: #fff;">
        <h2 style="color: #00e676; border-bottom: 2px solid #333; padding-bottom: 10px; margin-bottom: 20px;">${currentSetup.title}
            <a href="${currentSetup.docHref}" target="_blank" rel="noopener"
               title="Mở tài liệu Protocol điều trị tương ứng (tab mới)"
               style="display:inline-flex; align-items:center; gap:6px; margin-left:14px; padding:5px 16px; border-radius:20px;
                      background:rgba(56,189,248,0.15); border:1px solid #38bdf8; color:#7dd3fc;
                      font-size:13px; font-weight:bold; text-decoration:none; vertical-align:middle;
                      transition: background 0.2s, color 0.2s;"
               onmouseover="this.style.background='rgba(56,189,248,0.35)'; this.style.color='#e0f2fe';"
               onmouseout="this.style.background='rgba(56,189,248,0.15)'; this.style.color='#7dd3fc';">
                📖 Tài liệu Protocol
            </a>
        </h2>
        <style>
            .grid-row { display: grid; grid-template-columns: 1fr; gap: 15px; margin-bottom: 25px; align-items: stretch; }
            @media (min-width: 1024px) {
                /* Cột 1: Cố định 220px. Các cột sau: Chia đều, tối đa 5 module = tổng 6 cột */
                .grid-row { grid-template-columns: 220px repeat(auto-fit, minmax(130px, 1fr)); }
            }
            .stage-card { background: rgba(77,166,255,0.1); border-left: 4px solid #4da6ff; padding: 15px; border-radius: 8px; font-weight: 600; font-size: 14px; color: #4da6ff; display: flex; align-items: center; }
            .module-card { background: #2a2a3e; border: 1px solid #444; border-radius: 8px; padding: 15px 10px; text-align: center; cursor: pointer; transition: all 0.2s; display: flex; flex-direction: column; align-items: center; justify-content: center; }
            .module-card:hover { border-color: #4da6ff; background: #32324a; transform: translateY(-3px); }
            .module-icon { font-size: 28px; margin-bottom: 8px; }
            .module-name { font-size: 12px; line-height: 1.4; color: #ddd; font-weight: 500; }
        </style>
        <div class="protocol-container">
    `;

    // Render từng hàng (Row)
    currentSetup.rows.forEach(row => {
        html += `<div class="grid-row">
                    <div class="stage-card">${row.title}</div>`;

        row.modules.forEach(mod => {
            const clickAttr = isCalibrated
                ? `onclick="startTherapyModule('${mod.id}')"`
                : `title="Chống chỉ định: Cần hiệu chuẩn kính"`;
            const disabledStyle = isCalibrated ? '' : 'opacity: 0.5; cursor: not-allowed;';
            html += `<div class="module-card" role="button" tabindex="0" style="${disabledStyle}" ${clickAttr}>
                        <div class="module-icon">${mod.icon}</div>
                        <div class="module-name">${mod.id}: ${mod.name}</div>
                     </div>`;
        });
        html += `</div>`;
    });

    html += `</div></div>`;
    container.innerHTML = html;

    // [FIX "LOAD 2 LẦN"] Đánh dấu Lobby đã mount — autoMountTherapeutic bỏ qua
    // init/render lại nếu menu đã có nội dung (tránh render lần 2/3 khi boot
    // với workspace Luyện tập được khôi phục từ localStorage).
    window.__therapeuticLobbyMounted = true;

    // Combo Banner: chèn lại vào đầu menu Luyện tập sau khi lobby render (innerHTML bị xóa)
    if (typeof window.updateComboBanner === 'function') {
        window.updateComboBanner();
    }

    // Dọn dẹp style container: Grid nằm trong luồng cuộn dọc của menu
    container.style.display = 'block';
    container.style.padding = '0';
    container.style.overflowY = 'auto';
    container.style.maxHeight = 'calc(100vh - 120px)';
};

/**
 * Render LẠI toàn bộ menu Luyện tập (Lobby) theo đúng bố cục của Phác đồ hiện tại.
 * - Đặt lại mọi style inline của #menu-therapeutic có thể gây lệch bố cục
 *   (VD: display:flex + center do toggleWorkspace để lại ở lần chuyển trước).
 * - Gọi an toàn nhiều lần (idempotent), dùng chung cho cả 2 luồng:
 *   1) Khi người bệnh đăng nhập / đổi Phác đồ (exam_session_manager).
 *   2) Khi nhấn nút toggle chuyển Khám → Luyện tập (main.js toggleWorkspace).
 * @returns {HTMLElement|null} Container menu đã render, hoặc null nếu chưa có DOM.
 */
window.refreshTherapeuticMenu = function(fromToggle) {
    const container = document.getElementById('menu-therapeutic');
    if (!container) return null;

    const diagnosticMenu = document.getElementById('menu-diagnostic');
    const protocol = localStorage.getItem('currentProtocol') || 'exam';

    // "Test thị giác" (mặc định): sidebar giữ menu Khám. Khi người dùng chủ
    // động bấm Toggle sang Huấn luyện (fromToggle === true) mới render Lobby
    // (fallback bố cục Phác đồ Nhược thị — mở toàn bộ M1–M13, link Docs không vỡ).
    if (protocol === 'exam' && !fromToggle) {
        if (diagnosticMenu) diagnosticMenu.style.display = 'grid';
        container.style.display = 'none';
        return container;
    }

    // Chỉ hiển thị menu Huấn luyện: ẩn menu Khám (display:none) để tránh hai menu
    // cùng lúc xếp dọc chia đôi sidebar sau khi đăng nhập bệnh nhân.
    if (diagnosticMenu) diagnosticMenu.style.display = 'none';

    // Đảm bảo controller đã khởi tạo (gắn menuContainer/workspaceContainer +
    // bind fullscreenchange). Auto-mount có thể bỏ cuộc nếu workspace-therapeutic
    // chưa hiển thị (offsetParent === null), khiến workspaceContainer = null và
    // launchGame() ném lỗi khi nhấn Enter — nên phải init lại tại đây.
    if (window.therapeuticMenu && typeof window.therapeuticMenu.init === 'function') {
        window.therapeuticMenu.init();
    }

    // Reset mọi style inline để bố cục luôn theo đúng CSS/renderTherapeuticLobby
    container.style.alignItems = '';
    container.style.justifyContent = '';
    container.style.display = 'block';
    container.style.padding = '0';
    container.style.overflowY = 'auto';
    container.style.maxHeight = 'calc(100vh - 120px)';

    // Render lại đúng bố cục theo Phác đồ đang lưu trong localStorage
    if (typeof window.renderTherapeuticLobby === 'function') {
        window.renderTherapeuticLobby(container);
    }
    return container;
};

// Active Polling: Kiểm tra DOM mỗi 200ms, tối đa 25 chu kỳ (5 giây)
(function autoMountTherapeutic() {
    let cycles = 0;
    const maxCycles = 25;
    const pollInterval = 200;

    const mountCheck = setInterval(() => {
        cycles++;

        const menuEl = document.getElementById('menu-therapeutic');
        const workspaceEl = document.getElementById('workspace-therapeutic');

        // Kiểm tra DOM tồn tại VÀ đã hiển thị thật (offsetParent !== null)
        if (menuEl && workspaceEl && menuEl.offsetParent !== null && workspaceEl.offsetParent !== null) {
            // [FIX "LOAD 2 LẦN"] Lobby đã được render (toggleWorkspace →
            // refreshTherapeuticMenu → renderTherapeuticLobby) thì KHÔNG
            // init/render lại — trước đây poll này render thêm lần thứ 3.
            if (window.__therapeuticLobbyMounted) {
                clearInterval(mountCheck);
                return;
            }
            window.therapeuticMenu.init();
            clearInterval(mountCheck);
            return;
        }

        // Giới hạn 25 chu kỳ (5 giây) — chống rò rỉ bộ nhớ
        if (cycles >= maxCycles) {
            // [BƯỚC 5] Đây là trạng thái BÌNH THƯỜNG khi chỉ dùng Phòng khám:
            // workspace Huấn luyện đang ẩn (display:none) nên auto-mount không chạy.
            // Nó sẽ mount khi bấm nút chuyển workspace (toggleWorkspace).
            console.info('[Therapeutic] Workspace Huấn luyện đang ẩn — bỏ qua auto-mount (sẽ mount khi chuyển workspace).');
            clearInterval(mountCheck);
        }
    }, pollInterval);
})();

// ============================================================
// ĐỒNG BỘ TIẾN TRÌNH TỪ FIREBASE (khôi phục Level đã mở khóa)
// ============================================================
const M12_LEVEL_KEY = 'vision-therapy-m12-max-level';
const M1_LEVEL_KEY = 'vision-therapy-m1-max-level';
const M2_LEVEL_KEY = 'vision-therapy-m2-max-level';
const M10_LEVEL_KEY = 'vision-therapy-m10-max-level';
const M9_LEVEL_KEY = 'vision-therapy-m9-max-level';
const M4_LEVEL_KEY = 'vision-therapy-m4-max-level';
const M5_LEVEL_KEY = 'vision-therapy-m5-max-level';
const M7_LEVEL_KEY = 'vision-therapy-m7-max-level';
const M8_LEVEL_KEY = 'vision-therapy-m8-max-level';
const M11_LEVEL_KEY = 'vision-therapy-m11-max-level';
const M6_LEVEL_KEY = 'vision-therapy-m6-max-level';
const M13_LEVEL_KEY = 'vision-therapy-m13-max-level';

// ============================================================
// [FIX MẤT LEVEL] KHÓA LEVEL THEO TỪNG BỆNH NHÂN
// ============================================================
// Trước đây level mở khóa lưu ở KHÓA TOÀN CỤC (vision-therapy-mX-max-level)
// dùng chung cho MỌI bệnh nhân trên cùng thiết bị: bệnh nhân này đăng nhập
// (sycn Firebase trả về 1 khi chưa có dữ liệu) sẽ GHI ĐÈ level của bệnh nhân
// kia → người bệnh phải tập lại level đã vượt qua. Từ nay:
//   - Khóa riêng: vision-therapy-<patientId>-mX-max-level
//   - Khóa cũ (toàn cục) chỉ là FALLBACK khi bệnh nhân chưa có khóa riêng
//     (migration 1 lần tại lúc đăng nhập — migrateTherapyLevelsToPatient).
// [CẢI THIỆN #2] Khóa cũ sau deploy được "CLAIM" bởi ĐÚNG 1 bệnh nhân
//   (vision_therapy_legacy_claimed_by): bệnh nhân khác KHÔNG được thừa hưởng
//   level đó (kể cả qua fallback) — dữ liệu đúng của họ phục hồi từ Firebase.
// Mọi game M1..M12 + Lobby đọc/ghi level QUA 2 helper này.

const LEGACY_LEVEL_CLAIM_KEY = 'vision_therapy_legacy_claimed_by';

function _legacyTherapyLevelKey(moduleKey) {
    return 'vision-therapy-' + String(moduleKey || '').toLowerCase() + '-max-level';
}

function _patientTherapyLevelKey(moduleKey) {
    const pid = localStorage.getItem('currentPatientId');
    if (!pid) return '';
    return 'vision-therapy-' + pid + '-' + String(moduleKey).toLowerCase() + '-max-level';
}

/**
 * [CẢI THIỆN #2] Fallback khóa cũ chỉ hợp lệ khi chưa ai claim
 * hoặc chính bệnh nhân hiện tại đã claim — chặn rò rỉ level giữa người bệnh.
 */
function _canUseLegacyLevel() {
    try {
        const claimedBy = localStorage.getItem(LEGACY_LEVEL_CLAIM_KEY);
        if (!claimedBy) return true;
        const pid = localStorage.getItem('currentPatientId');
        return !pid || claimedBy === pid;
    } catch (e) {
        return true; // localStorage không khả dụng → giữ hành vi fallback cũ
    }
}

/**
 * Đọc Level tối đa đã mở khóa của BỆNH NHÂN HIỆN TẠI.
 * Ưu tiên khóa riêng theo patientId; chưa có → fallback khóa cũ (chỉ khi
 * chưa có bệnh nhân khác claim khóa cũ đó — xem _canUseLegacyLevel).
 * @param {string} moduleKey - 'M1', 'M4', 'M10', 'M12'...
 * @param {number} [fallback=1]
 * @param {boolean} [excludeLegacy=false] - true: chỉ đọc khóa riêng (dùng khi
 *        đồng bộ Firebase để tránh ghi level không thuộc bệnh nhân vào khóa riêng).
 * @returns {number} Level hợp lệ (clamp 1..10)
 */
/**
 * Mắt nhược thị của BỆNH NHÂN HIỆN TẠI ('R' | 'L', mặc định 'R' = hành vi cũ).
 * Lưu riêng theo bệnh nhân; chưa đăng nhập → khóa chung.
 */
function _weakEyeStorageKey() {
    try {
        const pid = localStorage.getItem('currentPatientId');
        if (pid) return 'vision-therapy-' + pid + '-weak-eye';
    } catch (e) { /* ignore */ }
    return 'vision-therapy-weak-eye';
}
window.getWeakEye = function() {
    const keys = [];
    try {
        const pid = localStorage.getItem('currentPatientId');
        if (pid) keys.push('vision-therapy-' + pid + '-weak-eye');
    } catch (e) { /* ignore */ }
    keys.push('vision-therapy-weak-eye');
    for (const k of keys) {
        try {
            const v = localStorage.getItem(k);
            if (v === 'L' || v === 'R') return v;
        } catch (e) { /* ignore */ }
    }
    return 'R';
};
window.setWeakEye = function(v) {
    v = (v === 'L') ? 'L' : 'R';
    try { localStorage.setItem(_weakEyeStorageKey(), v); } catch (e) { /* ignore */ }
    return v;
};
window.getTherapyMaxLevel = function(moduleKey, fallback = 1, excludeLegacy = false) {
    const pKey = _patientTherapyLevelKey(moduleKey);
    let v = NaN;
    if (pKey) v = parseInt(localStorage.getItem(pKey) || '', 10);
    if (!excludeLegacy && isNaN(v) && _canUseLegacyLevel()) {
        v = parseInt(localStorage.getItem(_legacyTherapyLevelKey(moduleKey)) || '', 10);
    }
    if (isNaN(v)) v = fallback;
    const n = parseFloat(v);
    if (isNaN(n)) return fallback;
    return Math.max(1, Math.min(10, Math.round(n)));
};

/**
 * Ghi Level tối đa đã mở khóa cho BỆNH NHÂN HIỆN TẠI (khóa riêng).
 * @param {string} moduleKey
 * @param {number} level
 * @returns {number} Level đã ghi (clamp 1..10)
 */
window.setTherapyMaxLevel = function(moduleKey, level) {
    const pKey = _patientTherapyLevelKey(moduleKey);
    const lvl = Math.max(1, Math.min(10, parseInt(level, 10) || 1));
    if (pKey) {
        localStorage.setItem(pKey, String(lvl));
    } else {
        // Chưa có bệnh nhân đăng nhập → giữ hành vi cũ để không phá luồng
        localStorage.setItem(_legacyTherapyLevelKey(moduleKey), String(lvl));
    }
    return lvl;
};

/**
 * Migration 1 lần khi bệnh nhân đăng nhập: khóa level TOÀN CỤC cũ → khóa
 * RIÊNG của bệnh nhân vừa đăng nhập. [CẢI THIỆN #2] Chỉ bệnh nhân ĐẦU TIÊN
 * sau khi deploy được "claim" khóa cũ (phòng khám thường có 1 bệnh nhân
 * chính trên mỗi máy); bệnh nhân khác KHÔNG bị thừa hưởng — level đúng của
 * họ được phục hồi từ Firebase qua syncM12ProgressFromFirebase. KHÔNG bao
 * giờ hạ level đã có (lấy max 2 nguồn).
 * @param {string} patientId
 */
window.migrateTherapyLevelsToPatient = function(patientId) {
    try {
        if (!patientId) return;

        const hasAnyLegacy = ['M1', 'M2', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12', 'M13']
            .some(m => localStorage.getItem(_legacyTherapyLevelKey(m)) !== null);
        if (!hasAnyLegacy) return;

        // Claim marker: chỉ bệnh nhân đầu tiên (hoặc người đã claim) được nhận
        const claimedBy = localStorage.getItem(LEGACY_LEVEL_CLAIM_KEY);
        if (claimedBy && claimedBy !== patientId) {
            console.warn('[Therapeutic] Khóa level cũ đã thuộc bệnh nhân khác — bỏ qua migration cho', patientId);
            return;
        }

        const mods = ['M1', 'M2', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12', 'M13'];
        for (const m of mods) {
            const legacyKey = _legacyTherapyLevelKey(m);
            const legacy = parseInt(localStorage.getItem(legacyKey) || '', 10);
            if (isNaN(legacy)) continue;
            const pKey = 'vision-therapy-' + patientId + '-' + m.toLowerCase() + '-max-level';
            const cur = parseInt(localStorage.getItem(pKey) || '', 10);
            const merged = isNaN(cur) ? legacy : Math.max(legacy, cur);
            localStorage.setItem(pKey, String(Math.max(1, Math.min(10, merged))));
            localStorage.removeItem(legacyKey);
        }
        localStorage.setItem(LEGACY_LEVEL_CLAIM_KEY, patientId);
    } catch (e) {
        console.warn('[Therapeutic] migrateTherapyLevelsToPatient:', e);
    }
};

// ============================================================
// [CẢI THIỆN HIỆU NĂNG] Cache chung 1 truy vấn Sessions cho MỌI module
// trong 60s. Trước đây mỗi lần đăng nhập / restore là 10 lần đọc TOÀN BỘ
// collection Sessions (1 lần/module) → chậm và tốn lượt đọc Firestore.
// [CẢI THIỆN MULTI-TAB][CẢI THIỆN SPLASH] Dedupe cả truy vấn ĐANG CHẠY
// (10 module sync đồng thời chỉ tốn 1 lượt đọc).
// ============================================================
let _fbSessionsCache = { pid: null, ts: 0, snapshot: null, clinicId: null };
let _fbSessionsInflight = null;
let _fbSessionsInflightKey = null;

/**
 * [MULTI-TENANT Đợt 3] Cổng đọc Sessions Firestore:
 * chỉ đọc khi đã đăng nhập phòng khám có claim clinicId hợp lệ VÀ cloudEmr === true.
 * Khách / chưa cấp claim / tắt cloudEmr → 0 truy vấn Firestore.
 */
function _getSessionsTenantGate() {
    try {
        const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
        const hasTenant = !!(ta && (
            typeof ta.getActiveClinicId === 'function' ||
            typeof ta.isClinicMode === 'function'
        ));
        if (!hasTenant) return { hasTenant: false, allowed: true, clinicId: null, scopeKey: 'legacy' };
        const isClinic = (typeof ta.isClinicMode === 'function')
            ? !!ta.isClinicMode()
            : !!(typeof ta.getActiveClinicId === 'function' && ta.getActiveClinicId());
        const cid = (typeof ta.getActiveClinicId === 'function') ? ta.getActiveClinicId() : null;
        if (!isClinic || typeof cid !== 'string' || !/^[a-z0-9][a-z0-9_-]{3,31}$/.test(cid)) {
            return { hasTenant: true, allowed: false, clinicId: null, scopeKey: 'guest' };
        }
        let cloudEmr = false;
        const exam = window.__currentExam;
        if (exam && exam.consents && typeof exam.consents === 'object' &&
            (!exam.clinicId || exam.clinicId === cid)) {
            cloudEmr = exam.consents.cloudEmr === true;
        } else {
            const cm = window.ConsentManager;
            if (cm && typeof cm.getClinicDefaults === 'function') {
                const d = cm.getClinicDefaults(cid);
                cloudEmr = !!(d && d.cloudEmr === true);
            }
        }
        return { hasTenant: true, allowed: cloudEmr, clinicId: cid, scopeKey: cid };
    } catch (e) {
        return { hasTenant: true, allowed: false, clinicId: null, scopeKey: 'guest' };
    }
}

function _emptySessionsSnapshot() {
    return {
        empty: true,
        size: 0,
        docs: [],
        forEach: function noopForEach() {},
    };
}

/** Online thật (WAN): ưu tiên NetworkMonitor vì navigator.onLine vẫn = true khi mất WAN. */
function _isWanOnline() {
    if (typeof window !== 'undefined' && window.NetworkMonitor &&
        typeof window.NetworkMonitor.isOnline === 'function') {
        try { return window.NetworkMonitor.isOnline() !== false; } catch (e) { /* ignore */ }
    }
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Đua promise với timeout → reject để cờ __levelSyncPending không bị treo. */
function _withTimeout(promise, ms, label) {
    let timer = null;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(label || 'timeout')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

async function _getPatientSessionsCached(pid) {
    const gate = _getSessionsTenantGate();
    if (!pid || !window.db || !gate.allowed) return _emptySessionsSnapshot();
    const scopeKey = gate.scopeKey;
    const inflightKey = scopeKey + '::' + pid;
    const now = Date.now();
    if (_fbSessionsCache.pid === pid && _fbSessionsCache.clinicId === scopeKey &&
        _fbSessionsCache.snapshot && now - _fbSessionsCache.ts < 60000) {
        return _fbSessionsCache.snapshot;
    }
    if (!_fbSessionsInflight || _fbSessionsInflightKey !== inflightKey) {
        // Offline: đọc cache Firestore cục bộ ngay (timeout 3s) thay vì chờ
        // mạng — tránh treo syncAllTherapyLevels/__levelSyncPending.
        // Online: giữ nguyên hành vi đọc server như cũ.
        const offline = !_isWanOnline();
        const query = window.db.collection("Patients").doc(pid).collection("Sessions");
        const read = offline
            ? _withTimeout(query.get({ source: 'cache' }), 3000, 'level-sync-cache-timeout')
            : query.get();
        const req = read
            .then(snap => {
                // Đổi phòng khám giữa lúc truy vấn → không trả dữ liệu clinic cũ.
                const currentGate = _getSessionsTenantGate();
                if (currentGate.scopeKey !== scopeKey) return _emptySessionsSnapshot();
                // Chỉ cache kết quả đọc server; snapshot cache offline có thể
                // thiếu bản ghi mới nên không giữ lại 60s.
                if (!offline) {
                    _fbSessionsCache = { pid: pid, ts: Date.now(), snapshot: snap, clinicId: scopeKey };
                }
                return snap;
            })
            .catch(err => {
                if (_fbSessionsCache.clinicId === scopeKey) {
                    _fbSessionsCache = { pid: null, ts: 0, snapshot: null, clinicId: null };
                }
                throw err;
            })
            .finally(() => {
                if (_fbSessionsInflight === req) {
                    _fbSessionsInflight = null;
                    _fbSessionsInflightKey = null;
                }
            });
        _fbSessionsInflight = req;
        _fbSessionsInflightKey = inflightKey;
    }
    return _fbSessionsInflight;
}

// [TẢI 1 LẦN] Cache truy vấn Sessions dùng CHUNG cho mọi module
// (level sync, combo banner, dashboard) → 1 bệnh nhân chỉ đọc Firebase
// tối đa 1 lần / 60 giây, bất kể bao nhiêu nơi cần dữ liệu.
window.getPatientSessionsCached = _getPatientSessionsCached;

// Hủy cache khi app vừa GHI thêm Session → lần đọc kế tiếp lấy dữ liệu mới
// (dashboard refresh, level sync) thay vì snapshot cũ trong 60s.
window.invalidatePatientSessionsCache = function(pid) {
    if (!pid || _fbSessionsCache.pid === pid) {
        _fbSessionsCache = { pid: null, ts: 0, snapshot: null, clinicId: null };
    }
    if (_fbSessionsInflight) {
        _fbSessionsInflight.catch(() => {});
        _fbSessionsInflight = null;
        _fbSessionsInflightKey = null;
    }
};

// Đổi phòng khám / đăng xuất → hủy cache Sessions dùng chung (ADR-MT-05).
try {
    const ta = (typeof window !== 'undefined') ? window.TenantAuth : null;
    if (ta && typeof ta.subscribe === 'function' && !window.__tenantSessionsCacheSubscribed) {
        window.__tenantSessionsCacheSubscribed = true;
        ta.subscribe(function onTenantChange() {
            try { window.invalidatePatientSessionsCache(null); } catch (e) { /* ignore */ }
        });
    }
} catch (e) { /* ignore */ }

// Ánh xạ module → id của level-wrap trong Lobby (dùng cho cập nhật UI)
const THERAPY_LEVEL_WRAP_MAP = {
    'M1': 'catch-level-wrap', 'M2': 'align-level-wrap', 'M4': 'saccadic-level-wrap',
    'M5': 'rds-level-wrap', 'M6': 'divergence-level-wrap', 'M7': 'cam-level-wrap',
    'M8': 'anti-crowding-level-wrap', 'M9': 'redcone-level-wrap', 'M10': 'okn-level-wrap',
    'M11': 'gabor-level-wrap', 'M12': 'pursuit-level-wrap', 'M13': 'convergence-level-wrap'
};
const THERAPY_LEVEL_MODULES = ['M12', 'M1', 'M2', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M13'];

/**
 * Cập nhật trạng thái khóa/mở khóa của level-wrap nếu Lobby module đang mở.
 * @param {string} moduleKey
 * @param {number} maxLevel
 */
function updateLevelWrapUI(moduleKey, maxLevel) {
    const wrapId = THERAPY_LEVEL_WRAP_MAP[moduleKey] || `${String(moduleKey).toLowerCase()}-level-wrap`;
    const levelWrap = document.getElementById(wrapId);
    if (!levelWrap) return;
    levelWrap.querySelectorAll('.pursuit-level-btn').forEach(btn => {
        const lv = parseInt(btn.dataset.level, 10);
        const locked = lv > maxLevel;
        const isCurrent = parseInt(levelWrap.parentElement?.querySelector('input[type=hidden]')?.value || '1', 10) === lv;
        btn.disabled = locked;
        btn.style.opacity = locked ? '0.4' : '1';
        btn.style.cursor = locked ? 'not-allowed' : 'pointer';
        btn.style.background = isCurrent ? '#3b82f6' : '#0f172a';
        btn.style.borderColor = isCurrent ? '#3b82f6' : '#475569';
        btn.style.color = isCurrent ? '#fff' : (locked ? '#475569' : '#e2e8f0');
    });
    // Ẩn dòng "Đang đồng bộ cấp độ..." (nếu có) sau khi có dữ liệu chắc chắn
    const pendingNote = document.getElementById(wrapId.replace(/-wrap$/, '') + '-pending');
    if (pendingNote) pendingNote.style.display = 'none';
}

/**
 * Làm mới MỌI level-wrap đang mở từ localStorage (dùng khi sync hoàn tất
 * hoặc khi tab khác ghi đè level qua storage event).
 */
function refreshAllLevelWraps() {
    const pid = localStorage.getItem('currentPatientId');
    if (!pid) return;
    for (const mod of THERAPY_LEVEL_MODULES) {
        if (typeof window.getTherapyMaxLevel !== 'function') continue;
        const maxLevel = window.getTherapyMaxLevel(mod, 1);
        updateLevelWrapUI(mod, maxLevel);
    }
}

// Expose để exam_session_manager (storage event multi-tab) gọi tới
window.refreshTherapyLevelUI = refreshAllLevelWraps;

// [CẢI THIỆN SPLASH] Cờ trạng thái sync level đang chạy — renderSettingsForm
// hiển thị dòng "⏳ Đang đồng bộ cấp độ..." khi cờ = true (thiết bị mới /
// localStorage trống thường thấy level 1 trong vài trăm ms trước khi có dữ
// liệu Firebase — giờ người dùng hiểu lý do thay vì tưởng mất dữ liệu).
window.__levelSyncPending = false;
let _levelSyncAllPromise = null;

/**
 * Đồng bộ level của MỌI module M1..M12 từ Firebase cho 1 bệnh nhân.
 * - Dùng chung 1 truy vấn Sessions (cache 60s + dedupe in-flight).
 * - Bật cờ __levelSyncPending trong lúc chạy, tắt + refresh level-wrap khi xong.
 * - Nếu đã có lần sync đang chạy → trả về cùng promise (không chạy lại).
 * @param {string} patientId
 * @returns {Promise<void>}
 */
window.syncAllTherapyLevels = function(patientId) {
    const pid = patientId || localStorage.getItem('currentPatientId');
    if (!pid) return Promise.resolve();
    if (_levelSyncAllPromise) return _levelSyncAllPromise;

    window.__levelSyncPending = true;

    // [CẢI THIỆN MULTI-TAB] Nếu tab khác vừa sync xong (cờ đã tắt + có dữ liệu)
    // thì vẫn chạy để chắc chắn thiết bị này có dữ liệu mới nhất.
    _levelSyncAllPromise = Promise.all(
        THERAPY_LEVEL_MODULES.map(k => window.syncM12ProgressFromFirebase(pid, k))
    )
    .catch(err => console.warn('[Therapeutic] syncAllTherapyLevels:', err))
    .finally(() => {
        window.__levelSyncPending = false;
        _levelSyncAllPromise = null;
        refreshAllLevelWraps();
    });
    return _levelSyncAllPromise;
};

/**
 * Truy vấn Firestore để tìm Level cao nhất mà bệnh nhân đã chinh phục ở module gamify
 * (dùng chung mã Level cho cả thiết bị), rồi GỘP VỚI level local (lấy MAX) — KHÔNG
 * bao giờ hạ cấp level đã mở khóa khi Firebase chưa kịp đồng bộ (offline / trễ mạng).
 * Không block luồng — thất bại (mất mạng) sẽ im lặng giữ nguyên dữ liệu cục bộ.
 * @param {string} patientId - Patient ID (đã lưu trong localStorage 'currentPatientId')
 * @param {string} moduleKey - Tên module để lọc ('M1', 'M4', 'M10', 'M12'...)
 * @returns {Promise<number>} Level tối đa đã khôi phục (mặc định 1)
 */
window.syncM12ProgressFromFirebase = async function(patientId, moduleKey = 'M12') {
    const LEVEL_KEY_MAP = {
        'M1': M1_LEVEL_KEY, 'M2': M2_LEVEL_KEY, 'M4': M4_LEVEL_KEY,
        'M5': M5_LEVEL_KEY, 'M6': M6_LEVEL_KEY, 'M7': M7_LEVEL_KEY,
        'M8': M8_LEVEL_KEY, 'M9': M9_LEVEL_KEY, 'M10': M10_LEVEL_KEY,
        'M11': M11_LEVEL_KEY, 'M12': M12_LEVEL_KEY, 'M13': M13_LEVEL_KEY
    };
    const LEGACY_LEVEL_KEY = LEVEL_KEY_MAP[moduleKey] || M12_LEVEL_KEY;
    try {
        const pid = patientId || localStorage.getItem('currentPatientId');
        if (!pid || !window.db) {
            return (typeof window.getTherapyMaxLevel === 'function')
                ? window.getTherapyMaxLevel(moduleKey, 1)
                : (parseInt(localStorage.getItem(LEGACY_LEVEL_KEY) || '1', 10) || 1);
        }

        const snapshot = await _getPatientSessionsCached(pid);

        // [FIX LEVEL] Firestore lưu "Level đã chinh phục" + cờ nextLevelUnlocked,
        // còn localStorage lưu "Level cao nhất đã MỞ KHÓA". Phải quy đổi đúng:
        //   interrupted / passed === false  → bỏ qua (không mở khóa gì)
        //   nextLevelUnlocked === true      → mở khóa level + 1
        //   còn lại                         → giữ level hiện tại
        let firebaseUnlocked = 1;
        snapshot.forEach(doc => {
            const data = doc.data();
            const gName = String(data.gameName || '');
            // [FIX RÒ RỈ LEVEL] Khớp ĐÚNG mã module bằng prefix chuẩn 'M<n>:',
            // KHÔNG dùng includes(moduleKey): 'M1' sẽ khớp nhầm 'M10/M11/M12'
            const m = gName.match(/M\d+/);
            if (!m || m[0] !== moduleKey) return;

            const metrics = data.metrics || {};
            const custom = metrics.customData || {};
            // Bỏ qua phiên bị ngắt giữa chừng — không phản ánh năng lực hoàn thành
            const interrupted = metrics.interrupted === true || custom.interrupted === true
                || metrics.endReason === 'interrupted' || custom.endReason === 'interrupted';
            if (interrupted) return;

            const passedFlag = custom.passed !== undefined ? custom.passed : metrics.passed;
            if (passedFlag === false) return;

            // payload lưu metrics = customData (phẳng); đọc an toàn cả 2 cấu trúc
            const lvl = data.metrics?.level ?? data.metrics?.customData?.level;
            const num = parseInt(lvl, 10);
            if (isNaN(num)) return;

            let unlocked = Math.min(10, num);
            const nextFlag = custom.nextLevelUnlocked !== undefined
                ? custom.nextLevelUnlocked
                : metrics.nextLevelUnlocked;
            if (nextFlag === true) unlocked = Math.min(10, num + 1);
            if (passedFlag === true && nextFlag === undefined) unlocked = Math.min(10, num + 1);

            if (unlocked > firebaseUnlocked) firebaseUnlocked = unlocked;
        });

        // [FIX MẤT LEVEL] Gộp MAX với level local: không bao giờ hạ level.
        // [CẢI THIỆN #2] excludeLegacy=true khi đọc level local để KHÔNG ghi
        // level khóa cũ (có thể thuộc bệnh nhân khác chưa claim) vào khóa riêng
        // của bệnh nhân hiện tại — level đúng của họ lấy từ Firebase.
        const localMax = (typeof window.getTherapyMaxLevel === 'function')
            ? window.getTherapyMaxLevel(moduleKey, 1, true)
            : (parseInt(localStorage.getItem(LEGACY_LEVEL_KEY) || '1', 10) || 1);
        const maxLevel = Math.max(1, Math.min(10, Math.max(localMax, firebaseUnlocked)));

        // Ghi vào khóa RIÊNG theo bệnh nhân (helper tự xử lý per-patient)
        if (typeof window.setTherapyMaxLevel === 'function') {
            window.setTherapyMaxLevel(moduleKey, maxLevel);
        } else {
            localStorage.setItem(LEGACY_LEVEL_KEY, String(maxLevel));
        }

        // Nếu Lobby module đang mở, làm mới trạng thái khóa/mở khóa các nút Level
        updateLevelWrapUI(moduleKey, maxLevel);
        return maxLevel;
    } catch (err) {
        console.warn(`[${moduleKey} Progress] Không thể đồng bộ từ Firebase (giữ localStorage hiện tại):`, err);
        return (typeof window.getTherapyMaxLevel === 'function')
            ? window.getTherapyMaxLevel(moduleKey, 1)
            : (parseInt(localStorage.getItem(LEGACY_LEVEL_KEY) || '1', 10) || 1);
    }
};

// SPA Event Listener: Xử lý chuyển đổi workspace qua lại
document.addEventListener('onWorkspaceChanged', (e) => {
    if (e.detail.toWorkspace === 'therapeutic') {
        // Render lại đúng bố cục Phác đồ + reset style inline có thể gây lệch.
        // fromToggle=true: mở Lobby ngay cả khi protocol = 'exam' (Test thị giác).
        if (typeof window.refreshTherapeuticMenu === 'function') {
            window.refreshTherapeuticMenu(true);
        } else {
            window.therapeuticMenu.init();
        }
    } else {
        window.therapeuticMenu.stopCurrentGame();
    }
});

/**
 * Đóng Module trị liệu sau khi người dùng xác nhận kết quả trên Global Result Modal.
 * [SỬA LỖI TRẮNG MÀN HÌNH] Không điều hướng đi nơi khác (dashboard) nữa —
 * thay vào đó: dọn dẹp canvas còn sót rồi vẽ lại Sảnh game (Lobby) ngay
 * trong vùng hiển thị chính, đưa bác sĩ về sảnh ngay lập tức.
 */
window.closeTherapyModule = function() {
    // 1. Dừng game đang chạy + reset overlay fullscreen của workspace
    if (window.therapeuticMenu) {
        try {
            window.therapeuticMenu.stopCurrentGame();
        } catch (err) {
            console.warn('[Therapeutic] closeTherapyModule: lỗi stopCurrentGame:', err);
        }
        try {
            window.therapeuticMenu._handleFullscreenExit();
        } catch (err) {
            console.warn('[Therapeutic] closeTherapyModule: lỗi khôi phục Lobby:', err);
        }
    }

    // Thoát fullscreen nếu vẫn còn (fullscreenchange sẽ tự dọn + vẽ lại Lobby)
    if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
    }

    // 2. Dọn dẹp thẻ canvas còn sót (nếu có) trong workspace Huấn luyện
    const ws = document.getElementById('workspace-therapeutic');
    if (!ws) return;

    ws.style = '';
    ws.querySelectorAll('canvas, button[aria-label="Thoát bài tập"]').forEach((el) => {
        if (el.parentNode) el.parentNode.removeChild(el);
    });

    // 3. Đảm bảo #therapeutic-content tồn tại (game đã xóa bằng innerHTML='')
    let content = document.getElementById('therapeutic-content');
    if (!content) {
        content = document.createElement('div');
        content.id = 'therapeutic-content';
        ws.appendChild(content);
    } else {
        content.innerHTML = '';
    }
    content.style.cssText = 'width: 100%; height: 100%; overflow-y: auto;';

    // 4. BẮT BUỘC vẽ lại danh sách menu game vào vùng hiển thị chính
    if (typeof window.renderTherapeuticLobby === 'function') {
        window.renderTherapeuticLobby(content);
    }

    // 5. [FIX MÀN HÌNH SAU THOÁT GAME] Giữ workspace Huấn luyện + mở sidebar
    //    (top menu + Lobby huấn luyện trong sidebar) để chọn bài tiếp theo.
    if (typeof window.refreshTherapeuticMenu === 'function') {
        window.refreshTherapeuticMenu(true);
    }
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.classList.remove('sidebar-hidden');
    if (typeof window.updateDistanceIndicator === 'function') {
        window.updateDistanceIndicator();
    }
};
