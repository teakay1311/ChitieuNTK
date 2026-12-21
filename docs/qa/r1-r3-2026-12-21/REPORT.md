# Kết quả triển khai R1–R3 — 21/12/2026

**Đã sửa R1–R3 trong workspace theo kế hoạch được duyệt, gồm metadata HTTP opt-in cho R2.** Hai regression trước sửa đều thất bại; bản sửa đạt 188 test unit/component/API, 102 pgTAP assertions, 42 probe preflight và ba kịch bản browser mục tiêu. Không phát hiện hồi quy trong các kiểm tra nêu dưới đây.

Không commit/push/deploy, sửa database production hoặc phát hành DMG. Không thêm tính năng nghiệp vụ, endpoint, dependency hay migration SQL. Website production chưa được cập nhật bởi lượt này. Các thay đổi có sẵn trước lượt triển khai được bảo toàn.

## 1. Thay đổi đã thực hiện

| Mục | Vị trí | Hành vi sau sửa | Bằng chứng |
| --- | --- | --- | --- |
| R1 | `src/pages/Dashboard.tsx`: quick-entry setters, `completeEntry`, `finishSave`, Clear/paste/chuyển batch | Theo dõi entry/revision, kể cả A→B→A. Deleted ack của revision cũ giữ UUID và nội dung mới để xem xét. Clear/paste thay entry nên callback không dọn hoặc khôi phục nhầm form mới. Lưu mới thành công vẫn giữ form nhập tiếp. | [Trước sửa](before-regressions.log), [unit](unit.log), [browser](browser-evidence.json), [ảnh](r1-kept-uuid.png) |
| R2 | `worker/data.ts`, `worker/index.ts`, `src/lib/cloudBackend.ts`, `backend.ts`, Dashboard và `macos/cloud.cjs` | Đúng bốn RPC save V2/V3 nhận token `ntk-save-receipt=v1` qua Prefer. Worker dùng READ COMMITTED, advisory locks M3 theo UUID canonical và SELECT FOR UPDATE riêng sau khóa; gọi nguyên RPC. Header `x-chitieu-save-receipt` chỉ tới client sau commit. Caller chỉ đăng ký Undo cho created IDs active; ID trùng được khử trong Undo. | [API thật](receipt-api.json), [log](receipt-api.log), [browser](browser-evidence.json), [ảnh](r2-undo-preserved-old.png) |
| R3 | `scripts/neon/schema-preflight.mjs`, `preflight-rehearsal.ts`, `test-db.ts` | Gate kiểm 17 body cuối của M1–M3, signature/default value/return/SETOF/volatility/null-input/security/path/ACL; bốn trigger và năm FK/nullability. Kiểm APP_DB/Hyperdrive/Neon giữ nguyên. | [Database log](database.log): 42 probe bằng role hạn chế; schema đúng pass, schema lệch bị chặn, rollback sạch |

R2 giữ nguyên endpoint, JSON body, chữ ký SQL và error envelope. Direct INSERT thành công vẫn là bằng chứng tạo mới; fetch đối soát không tạo Undo mới. Receipt thiếu/hỏng/version lạ/ngoài request/deleted ID thành `unknown`: vẫn giữ records đã xác nhận, không tự sinh UUID hoặc retry POST. Trạng thái này có thể thiếu Undo khi client/server/desktop bridge lệch phiên bản; không coi tổ hợp lệch phiên bản là bản phát hành mới đã nghiệm thu.

Helper mới giữ sự kiện `chitieu-cloud-refresh`, Accept object/array, payload/default NULL và `{code,message,details,hint,status}` của lỗi HTTP. Desktop chỉ cho phép thêm đúng response header receipt; token vẫn ở main process. Không lưu receipt vào ExpenseRecord, queue hoặc storage; không dùng Map toàn cục.

Undo của pending draft tiếp tục hủy nháp theo cơ chế hiện có; lượt sửa không mở rộng semantics hủy nháp liên tab. Mất response sau commit rồi đối soát không phát sinh một Undo mới cho record cũ. Khóa sắp thứ tự không được mô tả là loại bỏ mọi deadlock với SQL/direct INSERT cũ; lỗi transaction vẫn rollback và không trả success receipt.

## 2. Kiểm chứng trên ứng viên

| Kiểm tra | Kết quả | Bằng chứng |
| --- | --- | --- |
| Hai regression cũ trên baseline | 2/2 tái hiện lỗi trước sửa | [before-regressions.log](before-regressions.log) |
| Toàn suite unit/component/API | **188/188 đạt, 32 file**; gồm R1 revision/Clear/paste/unmount, R2 unknown/mixed Undo, HTTP error/metadata, desktop token isolation và commit failure | [unit.log](unit.log) |
| PostgreSQL 17 | **102/102 pgTAP**, sáu file; concurrency, upgrade, READ ONLY status, repair/no-op/timeout/deadlock đạt | [database.log](database.log) |
| Preflight R3 | **42 probe đạt**, gồm đủ 17 body, định nghĩa save V3 cũ thật, defaults/return/SETOF/security/path/ACL/null mode, trigger mất/sai/disabled và FK/nullability; dùng role hạn chế sau DDL QA, mọi probe rollback | [database.log](database.log), regression cố định trong `preflight-rehearsal.ts` |
| Receipt API với Worker/PG thật | V2/V3 fresh/confirmation/deleted/manual restore/conflict; old-client body; mixed/duplicate batch; hai request cùng UUID; lô đảo thứ tự; tombstone; 100 commit + 20 rollback; lost-response retry; invalid batch | [receipt-api.json](receipt-api.json) |
| Liên kết API | Create 31k+57k=88k; edit=98k; delete=57k; restore=98k; import=100k; skip/retry/invalid import vẫn 100k; page/summary/comparison đồng nhất | [linked-api.json](linked-api.json) |
| SQL oracle | **100.000 đ / 3 active rows**, **0 derived observation-count mismatch** | [linked-sql.json](linked-sql.json) |
| Browser — ba kịch bản mục tiêu | R1 forward response GET gốc nguyên vẹn: form 85k giữ UUID, thử lại không POST tạo mới. R2 old+new batch: header chỉ ID mới, Undo giữ record cũ active và xóa mềm đúng record mới. UI Tổng quan/Báo cáo/So sánh cùng 100k/3, không page error | [browser-evidence.json](browser-evidence.json), [log](browser.log), [báo cáo](linked-reports.png) |
| Bổ sung G4 sau Undo, cùng fixture | Báo cáo đang mở từ **88.000 đ/2** cập nhật thành **31.000 đ/1** sau Undo. Tổng quan, So sánh và SQL cùng **31.000 đ/1**; record cũ còn active, chỉ record mới bị xóa mềm, không page error | [post-undo-link.json](post-undo-link.json), [log](post-undo-link.log), [ảnh](post-undo-reports.png) |
| TypeScript/build/diff | Đạt | [typecheck.log](typecheck.log), [build.log](build.log), [diff-check.log](diff-check.log) |

Lệnh đã chạy: `npm test`; `npm run lint`; `npm run build`; `git diff --check`; `npm run test:db` với `NTK_TARGET_DATABASE_URL` trỏ PostgreSQL 17 QA loopback dùng một lần. Các lượt sửa fixture test trong quá trình làm không được tính là nghiệm thu; bảng trên dẫn log lượt cuối đạt. Không lặp smoke toàn ứng dụng.

Fixture liên kết 100k/3 dùng tài khoản QA riêng với các ca race/chunk R1/R2. Đối chiếu bổ sung G4 chỉ chạy lại phần sau Undo còn thiếu bằng fixture sạch 31k+57k trong cùng tài khoản; không dùng tổng của hai tài khoản để so sánh với nhau.

## 3. Bảo vệ 19 nhóm sửa trước

Mỗi test trong suite chỉ chạy một lần ở lượt cuối rồi được đối chiếu cho các hàng liên quan. T01–T14 là mã của [báo cáo triển khai trước](../reliability-2026-12-21/REPORT.md).

| Nhóm | Đối chiếu lần này | Kết luận trong phạm vi kiểm tra |
| --- | --- | --- |
| P0 | pgTAP report/pending, preflight upgrade, UI/API/SQL 100k/3 | Đạt |
| #1 | T02 amount-only edit và SQL observation-count oracle | Đạt |
| #2 | T03 tiny/zero weight và T14 repair oracle | Đạt |
| #3 | T04 CASCADE/SET NULL/RESTRICT, preflight FK probes | Đạt |
| #4 | T05 stale proposal và race hai kết nối | Đạt |
| #5 | T01/T08 NULL guards; import valid/skip/retry/invalid | Đạt |
| #6 | T06 merge/intent concurrency | Đạt |
| #7 | Hai regression R1/R2, unit lifecycle/chunk, receipt API/race, T07 cancel/restore/direct INSERT barrier | Hai nhánh review còn thiếu đã được sửa và kiểm chứng |
| #8 | READ ONLY status và maintenance tests | Đạt |
| #9 | PG23502→HTTP400, error envelope, nullable expense category | Đạt |
| #10 | Undo tests; không đổi layout/CSS; giữ bằng chứng responsive của lượt trước | Không có thay đổi layout cần chạy lại smoke |
| #11 | categorySuggestionCache tests | Đạt |
| #12 | categoryMemory count chuyển category trong cache test | Đạt |
| #13 | Ownership/pending/filter SQL tests và hidden-category report API | Đạt |
| #14 | worker/data parser test và API malformed/valid filter | Đạt |
| #15 | backendSubscriptions async/unsubscribe tests | Đạt |
| #16 | UndoContext tests + browser Undo chỉ xóa ID mới | Đạt |
| #17 | AuthForms/Comparison tests, markup/style không đổi; giữ ảnh/CSV T12 cũ | Không lặp smoke giao diện không đổi |
| #18 | AppLayout/Settings tests; auth/logout bodies không đổi trong diff | Unit đạt; không chạy lại runtime logout ba caller của review trước |

Conflict dismissal vẫn khác Undo thật; pending membership theo filtered UUID được giữ bởi Dashboard/Reports/Comparison/offlineQueue và SQL regression hiện có. Không sửa Reports/Comparison, UndoContext, auth/logout, category learning SQL hoặc script repair trong lượt này.

## 4. Phạm vi, hoàn nguyên và giới hạn

Có **13 file ứng dụng/test** thay đổi so với baseline của lượt này; danh sách và diff riêng: [changed-paths.json](changed-paths.json), [changes.patch](changes.patch). Manifest ứng viên: [application-manifest.json](application-manifest.json). **190 file baseline ngoài gói sửa giữ nguyên hash**, trong đó có 110 file liên quan; toàn bộ thay đổi có sẵn ngoài gói sửa được giữ lại: [source-integrity.json](source-integrity.json).

Snapshot/diff baseline nằm ở `/private/tmp/chitieu-r1r3-impl-20261221`. Hoàn nguyên chỉ các hunks/file mới của gói này, không dùng reset/clean làm mất worktree có sẵn. Header bổ sung có thể giữ trên Worker để tương thích client cũ; deployment tương lai cần Worker hỗ trợ receipt trước hoặc cùng client và desktop bridge tương ứng.

QA dùng Worker.fetch chạy Node.js, Better Auth, PostgreSQL 17 và Chromium headless với tài khoản synthetic, runtime login hạn chế. Không mock phản hồi thành công trong chứng cứ API/browser; R1 chỉ trì hoãn rồi chuyển nguyên GET response. Chưa kiểm iPhone/Safari thật, Cloudflare isolate/Hyperdrive production hoặc desktop DMG/native app. Test desktop xác minh cầu nối header/token bằng contract harness, không phải một lượt chạy app native.

Các kịch bản `*.mjs.txt`/`*.ts.txt` lưu cách lấy bằng chứng; cần fixture QA riêng, không chứa fixture credentials trong báo cáo. Database/role/container QA của lượt này được dọn sau kiểm chứng: [cleanup.log](cleanup.log). Không coi log local là bằng chứng production đã được cập nhật.
