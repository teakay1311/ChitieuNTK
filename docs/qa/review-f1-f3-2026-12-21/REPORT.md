# Review lại thay đổi F1/F3 và độ hoàn tất kế hoạch F1–F3 — 21/12/2026

**Chưa sửa đủ toàn bộ kế hoạch vì F2 vẫn tồn tại. Không phát hiện lỗi mới do hai guard F1/F3 trong phạm vi đã rà và kiểm chứng.** F1/F3 được xác nhận đạt bằng lần chạy mới; việc dừng và rút prototype F2 tuân thủ cổng dừng đã duyệt, không đồng nghĩa F2 đã được giải quyết.

Đây là **Open Code Review — delegation, workspace mode**. OCR CLI chọn file/giải quyết rules; host trực tiếp đọc diff, caller và kiểm chứng. Không chạy native OCR agent/model provider riêng. Không sửa mã ứng dụng/test, áp migration production, commit/push/deploy hoặc phát hành trong lượt review này; chỉ thêm báo cáo/bằng chứng QA.

## 1. Phát hiện còn phải xử lý

### Trung bình — F2: receipt-prelock vẫn thay đổi validation và thứ tự lỗi

**Vị trí:** `worker/data.ts:95–99`. Đây là lỗi đã công khai từ trước, **không phải lỗi mới được đưa vào bởi hai guard vừa sửa**.

Worker chỉ kiểm UUID rồi lấy advisory lock cho toàn bộ danh sách, trước khi SQL có cơ hội validation amount hoặc category của dòng đầu. Đối chứng cùng payload trên PostgreSQL 17 thật trong lượt review này:

| Ca | Không receipt, blocker còn giữ khóa | Có receipt, blocker còn giữ khóa | Sau khi thả khóa |
| --- | --- | --- | --- |
| Single V3, amount=null | 400/P0001/EXPENSE_INVALID, 24 ms | 500/INTERNAL_ERROR, 10.034 ms | 400/EXPENSE_INVALID, 51 ms |
| Batch V3, dòng đầu category ẩn, dòng sau UUID đang khóa | 400/P0001/CATEGORY_NEEDS_REVIEW, 25 ms | 500/INTERNAL_ERROR, 10.027 ms | 400/CATEGORY_NEEDS_REVIEW, 48 ms |

Ca batch là bằng chứng mới cho cùng cơ chế F2 và tiêu chí A4 trong kế hoạch, không tách thành lỗi thứ tư. Tất cả trường scalar/UUID của ca batch hợp lệ; vấn đề là lỗi nghiệp vụ dòng đầu bị bước prelock-all ở Worker che bởi khóa của dòng sau. Chưa chạy browser tái hiện ca danh mục ẩn nên không khẳng định đã chứng minh một đường UI cụ thể.

**Bằng chứng:** [single + 406](final-errors.json), [batch order](batch-error-order.json), [log single](final-errors.log), [log batch](batch-error-order.log), [finding theo schema skill](findings.json). Batch lỗi có 0 committed rows, không receipt; chưa có bằng chứng hai guard mới làm mất dữ liệu.

**Cần xử lý tiếp:** thiết kế F2 phải đồng thời giữ validation/error order, receipt proof và concurrency. Không áp lại prototype chỉ bỏ sorted prelock: bằng chứng vòng triển khai trước đã cho thấy 200/200 thành 200/500 với `40P01`. Lượt review này kiểm hash và xác nhận prototype/migration đó không còn trong mã; không tái cài prototype để tạo lại một lỗi đã có bằng chứng. Kết quả prototype cũ là bằng chứng lịch sử, không ghi thành lần chạy mới.

Không có phát hiện Critical/High mới hoặc nhận xét Low cần sửa trong hai guard hiện tại.

## 2. F1/F3 đã được thực hiện chính xác ở phần nào?

| Mục | Kết luận từ review mới | Bằng chứng |
| --- | --- | --- |
| F1 — GET rỗng đến muộn sau Clear | Guard tại `Dashboard.tsx:951` kiểm user + entry identity trước khi ghi attempt. Không yêu cầu revision bằng nhau nên sửa field cùng entry vẫn giữ đối soát. Browser chuyển nguyên GET thật về UI: attempt vẫn null sau Clear/nhập mới/callback cũ; lần Save mới có UUID mới; **2 POST, 2 active records, 84.000đ**, không page error | [clear-entry-fixed.json](clear-entry-fixed.json), [ảnh](clear-entry-fixed.png), [log](clear-entry-fixed.log) |
| F1 — phần liên quan | Bốn regression mới (Clear cùng/khác payload, paste, edit A→B→A cùng entry) và các test deleted ack, retry, chunk, offline queue, Undo/unmount hiện có đạt. Rà các write attempt cho thấy cleanup/catch/deleted nhánh liên quan vẫn có guard phù hợp. Không coi test unmount sau POST là runtime riêng cho mọi lịch unmount khi GET đang chờ | [unit.log](unit.log), source/test và source-integrity.json |
| F3 — 406 rollback | Guard tại `worker/index.ts:112` nằm sau commit/rollback, tại biên public API. Batch 2 + Accept object V2/V3 trả nguyên 406/PGRST116, không receipt/mutation-success, SQL có **0 committed rows** | [public-error-contract.json](public-error-contract.json), [final-errors.json](final-errors.json) |
| F3 — lỗi COMMIT thật | Deferred constraint trigger chỉ ở database QA cố ý phát lỗi XX000 tại COMMIT sau khi handleData đã chuẩn bị receipt. Public Worker trả **500/INTERNAL_ERROR**, không receipt/mutation-success, SQL có **0 record**. PostgreSQL ghi rõ `STATEMENT: commit` | [commit-failure-db.log](commit-failure-db.log), [public-error-contract.json](public-error-contract.json), [script](public-error-contract.mjs.txt) |
| Receipt thành công | Cùng public API V2/V3: fresh save trả ID mới và mutation-success; confirmation trả createdIds=[]; JSON records và status thành công giữ nguyên | [public-error-contract.json](public-error-contract.json), [receipt-api.json](receipt-api.json) |

Fault injection COMMIT là thao tác cô lập trong QA, không thêm trigger/migration vào ứng dụng. Trigger và function được dọn trong finally. Nó kiểm chứng transaction thật, bổ sung cho test mock commit-failure hiện có; không mô tả mock là bằng chứng database commit.

## 3. Các chức năng liên quan và dữ liệu liên kết

Browser thứ hai dùng đúng một tài khoản/fixture: lưu batch có 31k cũ + 57k mới, receipt chỉ chứa ID mới; mở Báo cáo rồi Undo. Báo cáo/So sánh/Tổng quan/SQL cùng **88k/2 → 31k/1**. Record cũ còn active, record mới soft-deleted, không page error. [JSON](post-undo-link.json), [ảnh](post-undo-reports.png), [log](post-undo-link.log).

Fixture API tài khoản khác kiểm create 88k → edit 98k → soft delete 57k → restore 98k → CSV import 100k. Retry/skip/invalid import không đổi tổng 100k. Page, summary, comparison, search, hidden-category history, ownership và NULL/filter guards khớp. SQL cuối **100.000đ/3 records; 0 derived observation-count mismatch**. [API](api-related-flows.json), [SQL](linked-sql.json), [log](linked-api.log).

Receipt API V2/V3 đạt fresh/existing/deleted/manual restore/conflict, mixed/duplicate batch, same UUID race, reverse-order batch, tombstone, 100 commit + 20 rollback, lost-response retry và invalid-batch errors thông thường. Các concurrency SQL/save-discard/category merge/readonly/repair/preflight cũ cũng đạt. [receipt-api.json](receipt-api.json), [database.log](database.log).

Không phát hiện hồi quy ở những luồng trên. Không tuyên bố đã kiểm mọi tính năng, mọi lịch concurrency hoặc mọi nền tảng. Không chạy lại E2E CSS/logout/auth toàn ứng dụng vì hai guard không thay các phần đó; suite hiện có vẫn chạy một lượt.

## 4. Đối chiếu kế hoạch và các cổng

| Hạng mục | Kết luận |
| --- | --- |
| A1/F1 | Đạt ca gốc bằng browser/HTTP/SQL mới. |
| A2/F1 | Các biến thể Clear/paste/sửa cùng entry và regression liên quan đạt; guard user/unmount được rà source + test hiện có, không nhận là mọi tổ hợp runtime đều đã thử. |
| A3/A4/F2 | **Không đạt**, có hai đối chứng runtime mới trong mục 1. |
| A5/concurrency hiện hành | Các ca API/SQL đã nêu đạt trên mã hiện tại; không dùng chúng để nghiệm thu thiết kế metadata đã bị rút. |
| A6/metadata mới, A8/upgrade migration mới | Chưa thực hiện/không nghiệm thu vì prototype F2 đã bị loại. Schema hiện hành không đổi, gate 42 probe đạt. |
| A7/F3 | Đạt cả 406 và COMMIT thất bại thật; response thành công V2/V3 giữ receipt đúng. |
| A9/liên kết | Đạt các fixture UI/API/SQL, kiểm cả ID/deleted-state/count/total/learning count. |
| G0/G1 | Đúng phạm vi và ứng viên/hash, F1 đạt; không có sửa nguồn trong review. |
| G2/G5 | **Chưa đạt toàn gói vì F2**. Không được nghiệm thu/phát hành như đã sửa đủ F1–F3. |
| G3/G4 | Schema hiện hành và các dữ liệu liên kết đã kiểm đạt; không suy thành schema metadata mới đã triển khai. |

Triển khai trước đã tuân thủ cổng dừng: metadata được duyệt thử có điều kiện, hồi quy được phát hiện và prototype được hoàn nguyên trước khi giữ mã bàn giao. Đây là xử lý đúng điều kiện đã duyệt nhưng **kế hoạch chưa hoàn tất**. Không cần xin lại quyết định cho phép migration đã được người dùng chốt; cần phương án kỹ thuật F2 mới trước khi sửa tiếp.

## 5. Kiểm chứng chạy mới trong lượt review

| Kiểm tra | Kết quả | Bằng chứng |
| --- | --- | --- |
| `npm test` | **193/193**, 32 file | [unit.log](unit.log) |
| PostgreSQL 17 QA, `npm run test:db` | **102/102 pgTAP**, sáu file; concurrency/repair/upgrade đạt | [database.log](database.log) |
| Preflight hiện hành | **42 probe**, 17 body cùng metadata/ACL/trigger/FK, role hạn chế, rollback sạch | [database.log](database.log) |
| F1 browser + SQL | **2 UUID/2 records/84k** | [clear-entry-fixed.json](clear-entry-fixed.json) |
| F3 HTTP + SQL, COMMIT thật | Không receipt trên 406/500; 0 committed rows; 200 fresh/confirmation giữ nguyên | [public-error-contract.json](public-error-contract.json), [commit-failure-db.log](commit-failure-db.log) |
| F2 lỗi còn tồn tại | Single và batch cùng cơ chế 400→500 khi opt-in và có blocker | [final-errors.json](final-errors.json), [batch-error-order.json](batch-error-order.json) |
| Luồng liên quan | Save/Undo/UI/API/SQL, CRUD/restore/import/filter, receipt/race/chunk đạt | các artifact mục 3 |
| Typecheck/build/diff | Đạt | [typecheck.log](typecheck.log), [build.log](build.log), [diff-check.log](diff-check.log) |

Chỉ chạy **hai hành trình browser** trọng tâm; các biến thể transaction/error/receipt/schema chạy API/DB. Bản `*.mjs.txt`/`*.ts.txt` giữ cách tái hiện, cần fixture synthetic mới riêng, không chứa credential fixture. Không chạy lại mã probe chỉ để tăng số lượng test hoặc cộng probe API vào 193 unit tests.

## 6. Phạm vi OCR, tác động hành vi và giới hạn

**Coverage scoped source:** `total_files=3`, `reviewed_files=3`, `skipped_files=0`, `coverage_rate=100%`: Dashboard.tsx, worker/index.ts và worker/data.ts (file thứ ba giữ nguyên từ bàn giao nhưng cần kiểm F2/completeness). Đã đọc toàn bộ workspace diff của cả ba file, kể cả phần sửa cũ; phần mới F1/F3 được tách bằng manifest/diff bàn giao. [coverage.json](coverage.json), [rules](rules.json), [preview scoped](preview-scoped.json).

Preview ban đầu có **286 entry**, gồm **114 reviewable + 172 default-excluded**. Có **111 reviewable ngoài phạm vi** được loại có chủ đích; final preview có 3 source và 283 excluded. Toàn bộ entry được ghi reviewed/skipped cùng lý do trong [discovery-accounting.json](discovery-accounting.json). Hai test vừa thay đổi bị OCR default-path filter loại; đã đọc và thực thi làm bằng chứng, không cộng giả vào coverage source. 100% này không có nghĩa đã review toàn repo.

**Thay đổi hành vi có chủ ý được xác nhận:** Clear/new entry không còn nhận UUID từ callback cũ, nên hai lần lưu độc lập cùng payload tạo hai giao dịch; request cũ đã gửi vẫn được xử lý kết quả riêng. Response lỗi/rollback không còn receipt, còn JSON/error envelope giữ nguyên. Đây là hành vi đúng F1/F3, không phải tính năng mới.

QA chạy Node 22.23.1, Worker.fetch, Better Auth thật, PostgreSQL 17 loopback port 55459, tài khoản synthetic và Chromium headless. Không kiểm iPhone/Safari thật, Cloudflare isolate/Hyperdrive production hoặc native DMG; không coi bundle web build là installer QA.

**11/11 hash** khớp bàn giao lúc bắt đầu và vẫn khớp sau review; migration prototype không tồn tại. [source-integrity.json](source-integrity.json). Chỉ thêm tài liệu/bằng chứng review; môi trường QA được dọn, xem [cleanup.log](cleanup.log).
