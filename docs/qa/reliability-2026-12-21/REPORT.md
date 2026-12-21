# Kết quả triển khai 19 nhóm lỗi — 21/12/2026

Đã triển khai mã và SQL trong workspace theo kế hoạch được duyệt, kiểm tra trên bản sao cô lập, sau đó chỉ đưa các file thuộc gói sửa về workspace. Không thêm tính năng/dependency/endpoint, không commit/push/deploy, không sửa database production hoặc phát hành DMG. Các thay đổi có sẵn của người dùng được giữ nguyên; manifest trước áp dụng dùng để phát hiện thay đổi đồng thời.

**Trạng thái production:** lỗi ảnh chụp do page RPC thiếu `summary` đã được tái hiện và khắc phục trên QA. Website đang chạy chỉ hết lỗi sau khi áp dụng migration đúng đích và phát hành bản client tương thích. Không coi kiểm chứng local là đã sửa production.

## Thay đổi theo từng nhóm

| Nhóm | Đã điều chỉnh | Kiểm chứng chính |
|---|---|---|
| P0 | Migration M1 đưa page/summary về cùng contract; preflight kiểm tra cả page, chặn schema cũ. | T01, populated QA upgrade |
| #1 | AFTER UPDATE chỉ học lại khi note/category/date/deleted-state thực sự đổi. | T02 |
| #2 | Chỉ xóa stat khi count hết; giữ observation dù weight cực nhỏ hoặc bằng 0. | T03/T14 |
| #3 | Alias FK CASCADE; outcome category nullable SET NULL, giữ phân loại; expense vẫn RESTRICT. | T04 |
| #4 | Khóa KEY SHARE category của proposal; bỏ outcome hết hiệu lực, không rollback giao dịch hợp lệ. | T05 hai kết nối |
| #5 | Chặn SQL NULL ở tham số report, batch/import bắt buộc; giữ các NULL tùy chọn. | T01/T08 |
| #6 | Merge không chiếm intent của category thứ ba; chỉ bắt đúng unique constraint liên quan. | T06 hai kết nối |
| #7 | V2/V3 đối soát UUID/payload trước selectable check; chung advisory lock với sync/discard; hủy/conflict không tạo lại dữ liệu. Đường INSERT thông thường cũng dùng cùng cancel barrier. Dashboard giữ UUID/form, không thêm Undo/memory khi chỉ xác nhận record cũ; batch lỗi giữ chunk hiện tại và phần chưa gửi. Queue giữ revision mới khi phản hồi cũ đến. | T07/T11 |
| #8 | Status STABLE chỉ đọc, thiếu state trả uninitialized, maintenance vẫn chặn writer. | T08 READ ONLY có/không state |
| #9 | PostgreSQL 23502 trả HTTP400 cùng error envelope; chặn NULL UUID bắt buộc tại RPC. Không đổi nullable category của bảng expense. | T08 |
| #10 | Undo cùng breakpoint lg với navigation, cộng safe area; Feedback ở phía trên để tránh chồng Undo. | T11, ảnh responsive |
| #11 | Cache giữ nhiều category cùng signal, dedupe, tương thích singleton cũ, bỏ dữ liệu hỏng/hết TTL. Không thêm luồng gọi cache vào UI. | T09 |
| #12 | Đổi category trong memory bắt đầu count=1. | T09 |
| #13 | Page luôn xác minh category thuộc user dù không có timeBucket; vẫn đọc lịch sử danh mục ẩn/lưu trữ. | T01 |
| #14 | Chặn filter thiếu dấu chấm trước khi tạo SQL, giá trị hợp lệ vẫn bind tham số. Không khẳng định SQL injection chưa được chứng minh. | T08 |
| #15 | Alias subscription bỏ response/error cũ, bỏ phản hồi sau unsubscribe. | T10 |
| #16 | Undo lỗi hết hạn cả action lẫn thông báo; promise cũ không xóa action mới; chặn nhấn lặp cùng frame. | T11 |
| #17 | Link khôi phục tách dòng; legend theo accent; nhãn so sánh hiện năm khi cần. | T12 |
| #18 | Bắt lỗi logout ở sidebar, Settings và màn khởi tạo; cleanup session/tab chỉ theo success hiện có. | T13 |

M1/M2/M3 là các file `20261221000000_*`, `20261221010000_*`, `20261221020000_*` trong [db/migrations](../../../db/migrations). SQL phục hồi tách riêng trong [repair_suggestion_stats.sql](../../../db/maintenance/repair_suggestion_stats.sql), không tự chạy theo migration.

## Ma trận nghiệm thu

| Mã | Kết quả local | Bằng chứng |
|---|---|---|
| T01 | Đạt: fresh schema, old page thiếu summary bị preflight chặn, nâng cấp M1, filter/pending UUID cùng tập dữ liệu, NULL/ownership và trang ngoài phạm vi. | database.log, preflight-upgrade.log, reports-desktop.png |
| T02 | Đạt: sửa amount nhiều lần không tăng count; các test learning/update/Trash hiện có vẫn đạt. | database.log |
| T03 | Đạt: weight rất nhỏ không mất count, sửa/xóa được, quan sát cuối mới xóa nhóm. | database.log |
| T04 | Đạt: alias/outcome không chặn xóa danh mục trống; phân loại giữ nguyên; expense/Trash vẫn bảo vệ FK. | database.log |
| T05 | Đạt: category đề xuất đã xóa và xóa đồng thời lúc lưu đều không làm mất giao dịch hợp lệ. | database.log, concurrency-rehearsal.ts |
| T06 | Đạt: category thứ ba giữ intent, hai merge cạnh tranh vẫn chỉ có một active owner. | database.log, concurrency-rehearsal.ts |
| T07 | Đạt: saved/deleted/cancelled/conflict, restore chủ động, V2/V3 trùng UUID, save–discard cả hai thứ tự, standard INSERT barrier. UI giữ 20 dòng lỗi sau chunk đầu 100 dòng đã lưu. | database.log, unit.log |
| T08 | Đạt: status READ ONLY có/không state; status cũ ghi bị READ ONLY từ chối; maintenance, HTTP400/409/403, parser và NULL guards. | database.log, unit.log |
| T09 | Đạt: evidence cạnh tranh/dedupe/storage cũ-hỏng/TTL/user isolation và memory count mới. | unit.log |
| T10 | Đạt: response/error đảo thứ tự và unsubscribe không ghi đè callback mới. | unit.log |
| T11 | Đạt: Undo lỗi/timer/action mới/nhấn lặp, queue revision mới, bỏ response sau unmount. Undo–nav–Feedback không chồng tại 390/768/1023px. Conflict dismissal/pending membership giữ test cũ. | unit.log, undo-feedback-mobile.png |
| T12 | Đạt: hai link khi chưa đăng nhập cách nhau; năm 2025 trên kỳ trước; computed legend khớp accent; đổi sáng/tối, Việt/Anh, privacy; CSV có 3 dòng tổng 100.000. | browser-evidence.json, comparison-year.png, recovery-links.png, export-qa.csv |
| T13 | Đạt: lỗi sidebar có thông báo; Settings bị 503 vẫn giữ phiên, sau đó logout thật thành công. Màn initialization được rà soát cùng handler catch, không có E2E riêng cho lỗi bootstrap. | unit.log, browser-evidence.json; source App.tsx |
| T14 | Đạt: yêu cầu freeze/backup; chỉ sửa cấu trúc/count sai, weight-only không bị chọn; oracle 180 ngày=0.5, tiny=0.00000095, 10.000 ngày=0 nhưng còn count; fingerprint gốc giữ nguyên, revision đổi, chạy lại no-op, forced failure/10s lock timeout/deadlock rollback. | database.log, repair-rehearsal.ts |

## Kiểm tra cuối

- **161/161** unit/component/API checks, **30 file**: [unit.log](unit.log).
- **102/102** pgTAP assertions, **6 file**, cộng các rehearsal nâng cấp/concurrency/phục hồi: [database.log](database.log).
- TypeScript và web build đạt: [typecheck.log](typecheck.log), [build.log](build.log).
- Diff/whitespace và manifest nguồn: kiểm tra khi đưa gói về workspace, ghi trong `application-manifest.json` và `diff-check.log`.
- Một lượt smoke QA chia theo các chặng trên Chromium headless, Worker.fetch thật chạy Node.js, Better Auth và PostgreSQL 17 với runtime role hạn chế. Một số locator automation được sửa để chờ React/native select; chỉ chạy lại kiểm tra mục tiêu còn lại. Không mock phản hồi thành công của ứng dụng. Ca logout503 chủ động mô phỏng lỗi mạng/server.

## Giới hạn và bước cần chốt

Chưa kiểm chứng iPhone/Safari thật, Cloudflare isolate hay account/dữ liệu production. Các case không nêu riêng chỉ được bao phủ bởi test hiện có hoặc source review, không coi là đã E2E mọi tổ hợp. Script repair không tự chứng minh maintenance/backup: operator phải xác minh trước khi đặt hai cờ session. SQL đã diễn tập local, chưa sửa dữ liệu cũ trên production.

Bước tiếp theo cần phê duyệt phát hành: áp dụng migration/phục hồi chọn lọc và deploy lên đúng đích theo [runbook](../../reliability-repair-runbook.md). Giữ maintenance nếu bất kỳ điều kiện G0–G4 nào không đạt; không tự phục hồi trigger lỗi hoặc rollback FK sang NOT NULL sau khi đã SET NULL.
