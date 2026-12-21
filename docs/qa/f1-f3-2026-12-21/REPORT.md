# Triển khai F1–F3 — 21/12/2026

**Đã sửa và kiểm chứng F1/F3 trong workspace. F2 chưa hoàn tất; chưa đủ điều kiện nghiệm thu toàn bộ gói hoặc phát hành.** Prototype F2 sửa được validation nhưng gây hồi quy concurrency, nên đã được gỡ đúng cổng dừng của kế hoạch đã duyệt.

Không push/deploy, áp migration production, phát hành DMG, sửa dữ liệu thật hoặc thêm tính năng. Các thay đổi có sẵn được giữ nguyên. Kết quả dưới đây là kiểm chứng mới của vòng này, không lấy kết quả cũ làm bằng chứng bản sửa.

## 1. Kết quả từng lỗi

| Lỗi | Trạng thái | Thay đổi và bằng chứng |
| --- | --- | --- |
| F1 — cao | **Đã sửa** | `src/pages/Dashboard.tsx:951` kiểm `ownsEntry()` trước khi ghi attempt sau GET. User + entry identity quyết định quyền ghi; sửa field trong cùng entry không bị mất UUID đối soát. Request cũ vẫn hoàn tất riêng. [Regression trước sửa](before-regressions.log), [component sau sửa](focused-after.log), [browser/SQL](clear-entry-fixed.json), [ảnh](clear-entry-fixed.png). |
| F2 — trung bình | **Chưa sửa; prototype bị loại** | Bỏ sorted prelock + metadata hai hàm save làm ca hai batch hợp lệ ngược thứ tự từ 200/200 thành 200/500. Đã phục hồi `worker/data.ts` chính xác theo snapshot và xóa migration mới khỏi thư mục migrations. [Baseline](concurrency-baseline.json), [candidate](concurrency-candidate.json), [log PostgreSQL](prototype-deadlock.log), [prototype đã loại](rejected-f2-prototype.patch). |
| F3 — thấp | **Đã sửa** | `worker/index.ts:112` bỏ receipt tại biên public API cho response không thành công sau rollback. Giữ nguyên status/body/error envelope và commit path. HTTP 406 vẫn PGRST116, không receipt, không mutation-success; SQL xác nhận 0 committed rows. [Regression](before-regressions.log), [HTTP/PG thật](final-errors.json). |

Các file ứng dụng/test thực sự thay đổi trong vòng này: Dashboard.tsx, Dashboard.test.tsx, worker/index.ts, worker/index.test.ts. Hai thay đổi mã ứng dụng là hai guard; năm ca regression mới gồm bốn biến thể F1 và một F3. Xem [diff riêng vòng này](changes.patch), [danh sách file](changed-paths.json), [hash trước](baseline-manifest.json), [hash sau](application-manifest.json).

## 2. Cổng F2 không đạt — bằng chứng và nguyên nhân

Đã dựng prototype đúng hướng được duyệt: Worker khởi tạo/đọc metadata transaction-local, bỏ prelock và existence SELECT; migration chỉ instrument hai save_expense_v2/v3 ở nhánh existing và sau INSERT/outcome. Chưa sửa batch wrapper, validation, ACL hoặc nghiệp vụ. Prototype typecheck đạt: [log](prototype-typecheck.log).

| Đối chứng cùng payload hợp lệ và cùng cách điều phối QA | Kết quả |
| --- | --- |
| Baseline, sorted prelock hiện tại | Hai request batch `[A,B]` / `[B,A]` đều 200, hai record, created-ID lengths `[0,2]`. [Log](concurrency-baseline.log). |
| Prototype bỏ sorted prelock, metadata SQL | Một request 200, request kia 500; PostgreSQL `40P01`. Hai record thuộc transaction thắng, transaction còn lại lỗi; không coi rollback sạch là đủ để pass. [Log assertion thất bại](concurrency-candidate.log). |
| Prototype, amount=null với UUID đang bị khóa | Không receipt: 400/27 ms; có receipt: 400/26 ms khi blocker vẫn giữ khóa. Validation đã đúng nhưng concurrency chưa đạt. [Bằng chứng](prototype-errors.json). |

**Cách điều phối:** một AFTER INSERT trigger chỉ tồn tại trong database QA trì hoãn 750 ms cho đúng note fixture. Áp cùng trigger cho baseline và candidate; nó không đổi payload, validation, thứ tự khóa hoặc tự phát sinh lỗi. Hai request vẫn là hai batch hợp lệ; thời gian trì hoãn giúp tái hiện lịch chạy cạnh tranh. Status, record và metadata thực tế là oracle, không dùng elapsed time làm kết luận pass. Trigger được dọn ở finally. [Script](concurrency-gate.mjs.txt).

PostgreSQL chứng minh hai session chờ chéo **advisory lock** ngay trong save_expense_v3, được gọi tuần tự theo thứ tự payload của save_expenses_v3. Sorted prelock cũ ngăn lịch chờ chéo này; chỉ bỏ nó để sửa F2 không đáp ứng đồng thời yêu cầu concurrency đã duyệt. Đây là hồi quy của prototype, không phải lỗi được đưa vào ứng viên cuối.

**Xử lý:** lưu diff và bằng chứng rồi hoàn nguyên đúng hai file prototype. Không thêm retry transport, đổi thứ tự payload/validation, khóa toàn account hoặc nới assertion. Không thực hiện các thay đổi preflight/M4 tiếp theo vì thiết kế F2 đã bị chặn trước cổng đó. Không tuyên bố A6 metadata isolation/upgrade mới đã được nghiệm thu.

**F2 vẫn còn trên ứng viên cuối:** cùng UUID bị khóa, không receipt trả 400/27 ms; có receipt trả 500/10.041 ms; thả khóa trả 400/98 ms. [final-errors.json](final-errors.json). Cần điều chỉnh thiết kế phối hợp validation, lock order và receipt trước khi tiếp tục F2. Quyết định cho phép migration đã được người dùng duyệt; không coi đây là yêu cầu xin lại quyết định đó.

## 3. Kiểm chứng F1 và dữ liệu liên kết

Browser F1 giữ nguyên response GET thật `[]`, chỉ trì hoãn việc trả về UI. Clear rồi nhập lại cùng 42.000đ/note/category/date: attempt vẫn null sau Clear, sau nhập mới và sau callback cũ. Lần Save mới dùng UUID khác. Kết quả **2 POST, 2 active records, tổng 84.000đ**, không page error. [JSON](clear-entry-fixed.json), [log](clear-entry-fixed.log), [script](clear-entry-fixed.mjs.txt).

Component regression bổ sung Clear cùng payload, Clear khác payload, paste sang batch và sửa A→B→A trong cùng entry. Kiểm attempt khi POST cũ còn bị giữ để không dựa vào cleanup cuối request. Ba biến thể chuyển entry thất bại đúng trước sửa, cùng-entry đã đúng; sau guard cả bốn đạt. Các test deleted ack/revision, offline queue, user/unmount và receipt Undo cũ vẫn đạt trong suite.

Browser Save mixed batch (31k cũ + 57k mới) → mở Báo cáo → Undo: receipt chỉ chứa ID 57k mới; Báo cáo, So sánh, Tổng quan và SQL cùng **88k/2 → 31k/1**. Record cũ còn active, record mới soft-deleted, không page error. [JSON](post-undo-link.json), [ảnh](post-undo-reports.png), [log](post-undo-link.log).

Fixture API tài khoản khác: create 88k → edit 98k → delete 57k → restore 98k → import 100k; import retry/skip/invalid vẫn giữ 100k. Page/summary/comparison khớp; search, hidden-category history/retry, conflict, ownership và NULL/filter guards đạt. SQL cuối **100.000đ/3 records, 0 observation-count mismatch**. [API](api-related-flows.json), [SQL](linked-sql.json), [log](linked-api.log).

Fixture F1 được xóa đúng hai expense của tài khoản synthetic trước fixture API độc lập: [reset log](reset-linked-qa.log). Không so tổng giữa các tài khoản/fixture khác nhau. Không sửa payload GET/response thành công để làm kiểm tra đạt.

## 4. Kiểm tra cuối trên ứng viên F1/F3

| Kiểm tra | Kết quả | Bằng chứng |
| --- | --- | --- |
| Baseline focused | 56/56 trước thêm regression | [baseline-focused.log](baseline-focused.log) |
| Regression trước sửa | 4 fail đúng lỗi: ba chuyển entry F1 và F3/406; 42 pass | [before-regressions.log](before-regressions.log) |
| Focused sau sửa | 46/46 | [focused-after.log](focused-after.log) |
| `npm test` | **193/193**, 32 file | [unit.log](unit.log) |
| `npm run test:db` | **102/102 pgTAP**, sáu file; concurrency/repair/upgrade đạt | [database.log](database.log) |
| Preflight hiện hành | **42 probe**, 17 body/ACL/default/return/security/trigger/FK, restricted role, rollback sạch | [database.log](database.log) |
| Public receipt API V2/V3 | Fresh/existing/deleted/restore/conflict/mixed/duplicate, race/reverse-order, tombstone, 100 commit + 20 rollback, lost-response retry đạt | [receipt-api.json](receipt-api.json), [log](receipt-api.log) |
| F3 HTTP/PG thật | 406/PGRST116, no receipt, 0 committed rows; lỗi 400/500 không receipt | [final-errors.json](final-errors.json) |
| Commit thất bại | Public Worker test không trả receipt, rollback; không coi mock là bằng chứng SQL commit thật | [unit.log](unit.log), worker/index.test.ts |
| Typecheck/build/diff | Đạt | [typecheck.log](typecheck.log), [build.log](build.log), [diff-check.log](diff-check.log) |

Lệnh thực tế: `npm test`, `npm run lint`, `npm run build`, `git diff --check`; `npm run test:db` dùng NTK_TARGET_DATABASE_URL trỏ PostgreSQL 17 tại loopback port 55449. Probe chạy bằng Node 22.23.1 trên các script trong thư mục QA tạm; các bản `*.mjs.txt`/`*.ts.txt` ở đây giữ cách tái hiện, cần fixture mới riêng và không chứa credential fixture. Không commit fixture.json hoặc node_modules QA.

Chỉ chạy **hai hành trình browser** trọng tâm: F1 GET/Clear và Save/Undo/liên kết màn hình. Các phép thử transaction/receipt/schema dùng API/DB, không mở rộng smoke toàn ứng dụng.

## 5. Đối chiếu cổng hoàn tất và giới hạn

| Cổng | Kết luận |
| --- | --- |
| G0 — phạm vi | Đạt: đúng bốn file app/test, không giữ prototype F2, không đụng thay đổi có sẵn. |
| G1 — form/UUID | Đạt cho F1 và các regression đã chạy. |
| G2 — transaction/receipt | F3 đạt; **chưa đạt toàn gói vì F2 còn tồn tại**. |
| G3 — schema | Gate hiện hành đạt, schema không đổi; chưa nghiệm thu migration metadata/upgrade mới đã bị rút. |
| G4 — liên kết dữ liệu | Đạt các fixture UI/API/SQL đã nêu, không suy rộng thành mọi thao tác/thiết bị. |
| G5 — hoàn tất | **Chưa đạt toàn bộ kế hoạch. Không phát hành gói dưới nhãn đã sửa đủ F1–F3.** |

QA dùng Worker.fetch trên Node.js, Better Auth thật, PostgreSQL 17 trong container loopback, tài khoản synthetic và Chromium headless. Không chạy iPhone/Safari thật, Cloudflare isolate/Hyperdrive production hoặc native DMG. Runtime F2 là kiểm tra thiết kế có điều kiện đã được duyệt, không phải thay đổi triển khai production.

Container/server/database/role QA được dọn sau khi lưu bằng chứng; xem [cleanup.log](cleanup.log). [results.json](results.json) ghi trạng thái tổng hợp; [evidence-manifest.json](evidence-manifest.json) ghi hash artifact.
