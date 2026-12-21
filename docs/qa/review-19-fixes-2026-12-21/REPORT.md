# Kiểm tra lại gói sửa 19 nhóm lỗi — 21/12/2026

**Kết luận: chưa sửa đầy đủ theo kế hoạch, chưa đủ điều kiện phát hành.** Có **3 điểm cần xử lý: 1 mức cao, 2 mức trung bình**. Hai điểm là các nhánh còn thiếu của mục #7; điểm thứ ba là khoảng trống kiểm tra schema trước phát hành. Kết luận hoàn tất trước đó cần điều chỉnh ở mục #7.

Đây là review **Open Code Review — delegation, workspace mode**: OCR chọn file/rules, host trực tiếp đọc và kiểm chứng. Không chạy native OCR review agent. Không sửa mã ứng dụng, chạy migration production, deploy hoặc phát hành DMG trong lượt này. Các probe gây lỗi chỉ chạy ở bản sao `/private/tmp/chitieu-review-20261221/source` và database QA localhost dùng một lần.

## 1. Phát hiện có bằng chứng

### R1 — Cao: phản hồi deleted đến muộn làm mất UUID của revision mới

**Vị trí:** [Dashboard.tsx](../../../src/pages/Dashboard.tsx), `completeEntry` dòng 879–886 và `finishSave` dòng 898–915.

**Nguyên nhân:** `finishSave` so payload server với payload **lần gửi cũ**. Nếu khớp và record đã deleted, hàm vẫn gọi `completeEntry()`. Trong đó `setQuickSaveAttempt(null)` chạy trước điều kiện kiểm tra form hiện tại. Vì vậy nội dung mới còn trên form nhưng liên kết UUID/attempt cũ đã mất.

**Tái hiện:** chuẩn bị record 42.000 đã bị xóa mềm ở tab khác và form retry giữ UUID cũ. Bấm thử lại; chỉ trì hoãn response GET thật của `fetchExpensesByIds`. Trong lúc chờ, đổi form thành 85.000. Chuyển **nguyên response gốc** chứa record deleted về UI: form vẫn 85.000 nhưng `quickSaveAttempt=null`. Bấm lưu lại gửi **UUID mới** và tạo expense active 85.000. Record cũ vẫn deleted; lỗi là tạo một giao dịch khác qua nhánh retry, không phải SQL tự UPDATE restore UUID cũ.

**Kỳ vọng theo #7:** deleted + revision mới phải giữ nội dung và UUID để xem xét; không hoàn tất/đổi UUID như một entry mới. Lưu mới bình thường và form entry mới sau một lần lưu thành công vẫn phải giữ hành vi hiện có.

**Bằng chứng chính:** [component regression thất bại](repro-deleted-form.log), [deleted-natural.json](deleted-natural.json), [log](deleted-natural.log), [ảnh](deleted-natural.png), [kịch bản](deleted-natural.mjs.txt). Runtime dùng Worker.fetch, Better Auth và PostgreSQL17 thật với runtime role hạn chế. `originalHttpResponseForwardedUnmodified=true`: harness chỉ giữ rồi chuyển nguyên response GET, không thay payload. `runtime-repros.json` còn lưu một ca R1 thăm dò trước đó dùng response deleted lấy từ RPC khác; kết luận R1 dựa trên ca nguyên bản vừa nêu, không phụ thuộc ca thăm dò.

**Điều chỉnh cần làm:** kiểm tra revision/form hiện tại trước cleanup nhánh deleted; giữ attempt/UUID và trạng thái xem xét khi form đã đổi. Thêm ca đối chiếu để sửa nhánh này không làm hỏng entry mới sau success bình thường.

### R2 — Trung bình: retry lô V3 đăng ký Undo mới cho record cũ

**Vị trí:** [Dashboard.tsx](../../../src/pages/Dashboard.tsx), dòng 1105–1119, 1133–1136 và 1190–1201.

**Nguyên nhân:** đường `saveExpensesV3` trả HTTP200 luôn gọi `applyConfirmed` với `confirmationOnly=false`. Một item đã gửi có `submittedKey`, RPC idempotent trả nguyên record cũ khớp payload, nhưng ID vẫn được đưa vào `newlySavedIds` và Undo mới. Chỉ nhánh bắt lỗi rồi fetch record mới truyền `true`.

**Tái hiện:** bật cờ V3 hiện có trong QA; tạo sẵn expense 31.000 bằng API. Khôi phục queue chứa đúng UUID/payload và `submittedKey` — trạng thái có thể tồn tại sau một lần gửi chưa được đối soát. Lưu lô trả lại record cũ; UI hiện Undo mới. Bấm Undo làm record cũ bị xóa mềm. SQL idempotency vẫn đúng: không tạo thêm expense; caller phân loại sai loại xác nhận.

**Kỳ vọng theo #7:** chỉ xác nhận lần lưu cũ không tạo Undo mới. Đây là xóa mềm, có thể phục hồi qua Trash, nên xếp trung bình. V3 đang ready bỏ qua local category memory; ca runtime xác nhận `memoryLearnedAgain=false`, không báo nhầm lỗi học lại bộ nhớ.

**Bằng chứng:** [component regression thất bại](repro-batch-retry.log), [runtime JSON](runtime-repros.json) → `findings.batchRetry`, [ảnh sau Undo](repro-batch-after-undo.png). JSON ghi `newUndoRegistered=true`, `undoSoftDeletedExistingRecord=true`; HTTP log ghi request RPC V3 thật.

**Điều chỉnh cần làm:** đối soát trạng thái từng UUID đã gửi trước khi coi nó là tạo mới; không đưa các record chỉ được xác nhận lại vào Undo mới. Giữ nguyên tính nguyên tử theo chunk, số saved/remaining và cơ chế hủy thực sự của giao dịch/nháp mới; không thêm endpoint hoặc trường response.

### R3 — Trung bình: preflight chưa phát hiện shared save function bị lệch

**Vị trí:** [schema-preflight.mjs](../../../scripts/neon/schema-preflight.mjs), danh sách `contracts` dòng 6–16.

**Nguyên nhân:** có so body wrapper `sync_offline_expense_draft*`, page/summary/status và kiểm tra FK/INSERT trigger, nhưng không so body `save_expense_v2/v3` mà wrapper gọi. Wrapper đúng chưa đủ chứng minh dependency đúng.

**Tái hiện:** trong transaction QA, chỉ thay `save_expense_v3` bằng định nghĩa cũ, giữ các contract/FK/trigger khác mới. `verifyAppSchema` với đúng login role API hạn chế vẫn pass. Retry record đã lưu sau khi category ẩn lại bị `CATEGORY_NEEDS_REVIEW`. Rollback probe rồi cùng thao tác với định nghĩa mới chạy được.

Đây là **schema drift giả lập**, đã rollback; không khẳng định production đang có trạng thái này, cũng không nói toàn bộ M3 cũ có thể vượt gate. M3 hiện tại áp dụng đầy đủ đã đạt SQL tests. Khoảng trống nằm ở việc gate chưa nhận ra một shared function quan trọng bị lệch — liên quan trực tiếp bài học P0 về source/runtime không đồng nhất.

**Bằng chứng:** [preflight-gap.json](preflight-gap.json), [log đối chứng](preflight-gap.log), [probe SQL/Node](preflight-probe.ts.txt).

**Điều chỉnh cần làm:** thêm contract/behavior check cho shared save V2/V3 và các định nghĩa M3 thiết yếu, kèm regression schema trộn cũ/mới. Giữ kiểm tra target identity, ACL, search_path và read-only catalog hiện có; không mở rộng quyền runtime.

## 2. Đối chiếu kế hoạch 19 nhóm

| Mục | Kết luận trong phạm vi local đã kiểm tra |
|---|---|
| P0 | M1 trả summary; old-page bị gate chặn; page/summary/comparison khớp fixture thật. R3 là khoảng trống riêng của gate với dependency M3. |
| #1 | Đã sửa guard UPDATE; test sửa amount không tăng count đạt; sau chuỗi edit/delete/restore/import, SQL có 0 observation-count mismatch. |
| #2 | Giữ nhóm count dương khi weight nhỏ/0; sửa/xóa và oracle backfill đạt. |
| #3 | Alias CASCADE, outcome SET NULL; expense/Trash vẫn RESTRICT; SQL regression đạt. |
| #4 | Bỏ outcome stale, khóa category khi race; hai kết nối PostgreSQL đạt. |
| #5 | Các NULL bắt buộc bị chặn; import hợp lệ/skip/operation retry vẫn chạy, import lỗi không ghi một phần. |
| #6 | Intent category thứ ba được giữ; merge cạnh tranh hai session đạt. |
| **#7** | **Chưa hoàn tất: R1 và R2.** Server retry/lock/tombstone/conflict đã đạt, caller còn hai nhánh sai. |
| #8 | Status chạy READ ONLY cả khi có/không state; maintenance vẫn chặn writer trong kiểm tra hiện có. |
| #9 | PG23502→400 được kiểm tra bằng HTTP + DB thật, không chỉ mock. |
| #10 | Thay breakpoint/safe-area đúng phạm vi; không thấy lỗi mới trong thay đổi CSS. Bằng chứng responsive lần triển khai giữ nguyên; chưa có iPhone/Safari thật. |
| #11 | Cache cạnh tranh/dedupe/storage cũ-hỏng/TTL/user isolation đạt; không thêm call path UI. |
| #12 | Chuyển category về count=1 và tăng tiếp đạt. |
| #13 | Ownership không phụ thuộc timeBucket; lịch sử category ẩn và retry matching đã kiểm tra API thật. |
| #14 | Filter malformed bị400; filter hợp lệ trong các luồng API vẫn chạy. |
| #15 | Response/error cũ, unsubscribe được kiểm tra tập trung và đạt; source guard đổi user giữ active/version. |
| #16 | Timer lỗi/action mới/chặn lặp đạt; **không bao gồm lỗi caller R2**, vì UndoContext không quyết định record có được đăng ký mới hay không. |
| #17 | Diff chỉ đổi link spacing/legend/năm; không đổi phép tính tiền/kỳ. Bằng chứng UI trước còn khớp manifest; không chạy lại smoke toàn UI. |
| #18 | **Cả ProtectedRoute, sidebar, Settings đều kiểm chứng Chromium503:** thấy lỗi, giữ session/draft, không unhandled page error; logout thật vẫn thành công và giữ bản nháp. |

Tất cả 19 nhóm đã có thay đổi mã tương ứng; điều này **không đồng nghĩa đã nghiệm thu đủ 19 nhóm**. Không đánh dấu #7 đạt toàn bộ. Cổng G0/phát hành cần bổ sung R3. Phục hồi dữ liệu production và phát hành vẫn nằm ngoài lượt review này.

## 3. Kiểm chứng độc lập và liên kết dữ liệu

| Kiểm tra | Kết quả | Bằng chứng |
|---|---|---|
| Unit/component/API hiện có | **161/161 đạt**, 30 file | [unit.log](unit.log) |
| PostgreSQL17 fresh DB | **102/102 pgTAP đạt**, cộng upgrade/concurrency/repair/timeout/deadlock rehearsal | [database.log](database.log) |
| Cache/memory/alias/Undo tập trung | 8/8 đạt, tên ca riêng rõ | [focused-async-cache.log](focused-async-cache.log) |
| Hai ca còn thiếu của #7 | **2/2 tái hiện lỗi hiện tại**, chỉ ở bản copy | [repro-unit.patch](repro-unit.patch), hai log R1/R2 |
| Worker + DB thật | Create31k+57k=88k; edit=98k; delete=57k; restore=98k; import=100k; skip/retry/invalid import vẫn100k | [api-related-flows.json](api-related-flows.json) |
| SQL trực tiếp và UI cùng fixture | SQL100k/3, Dashboard100k, Reports100k/3, Comparison100k; 0 derived count mismatch | [linked-sql.json](linked-sql.json), [linked-ui.json](linked-ui.json), [Dashboard](linked-dashboard.png), [Reports](linked-reports.png) |
| Tìm kiếm/phân quyền/validation | Search3; userB không đọc rowsA; malformed400; missing amount23502/400; hidden history và conflict giữ đúng | [api-related-flows.log](api-related-flows.log) |
| Logout ba caller | 503 giữ draft/session; success chuyển Login và vẫn giữ draft | [logout-related.json](logout-related.json) |
| Preflight schema lệch | **Tái hiện gate pass sai** với một old shared save function | [preflight-gap.log](preflight-gap.log) |
| TypeScript/build/diff | Đạt; manifest47 file gói sửa không đổi | [typecheck.log](typecheck.log), [build.log](build.log), [source-integrity.json](source-integrity.json) |

Hai lỗi caller có thể làm số liệu Dashboard/Báo cáo/So sánh thay đổi vì tạo/xóa nhầm một giao dịch theo ý định retry. Trong chuỗi thao tác hợp lệ đã kiểm tra, các màn hình và SQL vẫn tính khớp nhau; chưa có bằng chứng lỗi cộng tiền hoặc lộ dữ liệu tài khoản khác.

Các file `*.mjs.txt` lưu kịch bản đã chạy để đối chiếu. `repro-unit.patch` chỉ thêm hai regression vào test hiện có; áp dụng trên bản sao cô lập rồi chạy `npm test -- src/pages/Dashboard.test.tsx -t REVIEW`. Chúng phải thất bại trên candidate hiện tại và đạt sau sửa đúng. Không áp dụng patch test vào workspace người dùng trong lượt review.

## 4. Coverage và giới hạn

**Summary cuối:** `total_files=27`, `reviewed_files=27`, `skipped_files=0`, `coverage_rate=100%` cho file OCR chọn **trong gói sửa đã duyệt**. Danh sách: [coverage.json](coverage.json), [preview](ocr-preview.json), [rule groups](ocr-rules.json), [comments chuẩn skill](findings.json).

Preview đầu phát hiện 121 entry dirty: 63 reviewable +58 bị default filter loại. Có 36 file reviewable thuộc thay đổi có sẵn trước gói sửa, nên được loại có chủ đích khỏi preview cuối theo manifest. Mỗi entry của preview đầu đều có trạng thái reviewed/skipped và lý do trong [discovery-accounting.json](discovery-accounting.json). Preview cuối loại tổng94 entry, gồm36 ngoài phạm vi và58 mặc định. Test TS/TSX, Markdown, log/ảnh phần lớn bị OCR mặc định loại; các test được **thực thi** để lấy bằng chứng, không được cộng giả vào coverage code review. Một số dependency ngoài manifest được đọc làm context, không mở rộng thành audit hạ tầng.

100% ở đây không có nghĩa đã review 100% repository hay mọi tổ hợp thiết bị. Chưa kiểm tra native iPhone/Safari, Cloudflare isolate/Hyperdrive production, backup/restore production hoặc desktop DMG. QA dùng Chromium headless, Worker.fetch trên Node.js và PostgreSQL17 localhost, tài khoản synthetic và runtime role hạn chế; không mock thành công của ứng dụng trong chứng cứ runtime. Cờ V3 hiện có chỉ được bật trong database QA để kiểm tra nhánh V3. Không chạy lại smoke toàn ứng dụng; chỉ chạy các ca mục tiêu có liên quan.

## 5. Thay đổi hành vi cần lưu ý khi phát hành

1. Save retry khác payload/canceled UUID trả lỗi nghiệp vụ400; client phải giữ dữ liệu để đối soát. R1/R2 cần hoàn tất trước phát hành.
2. Xóa category trống có thể xóa alias và SET NULL category ID trong outcome, nhưng giữ phân loại và không cascade expense. Đây là thay đổi có chủ ý, đã có kiểm chứng FK.
3. Status gợi ý không tự tạo state nữa; thiếu state trả uninitialized. Bootstrap/initialize tiếp tục sở hữu bước ghi.

**Bước tiếp theo đề xuất:** sửa R1–R3 trong đúng phạm vi, chạy lại hai ca tái hiện và kiểm tra schema trộn cũ/mới, rồi mới chốt phát hành. Không cần thêm tính năng, đổi thư viện hoặc lặp smoke toàn ứng dụng.
