# Review bản sửa F2 — 21/12/2026

**Chưa phát hiện lỗi mới cần sửa trong bản F2 và các caller liên quan đã rà. Các hạng mục F2 đã triển khai đủ theo phạm vi local được duyệt; F1/F3 và các luồng dữ liệu liên quan vượt qua vòng kiểm chứng mới.** Đây không phải xác nhận website production hoặc mọi thiết bị đã được sửa.

Review bằng [Open Code Review — delegation](https://github.com/alibaba/open-code-review): OCR CLI chọn file và resolve rules; host trực tiếp đọc diff, source/caller và kiểm chứng. Không chạy native OCR agent/model provider khác. Không sửa code ứng dụng/test/migration, không commit/push/deploy hoặc áp SQL lên production trong lượt review này.

## 1. Kết luận theo yêu cầu

| Nội dung cần kiểm | Kết luận |
| --- | --- |
| Có lỗi mới do bản sửa không? | **0 lỗi đã xác nhận** ở mức Critical/High/Medium/Low trong phạm vi này. [Findings có cấu trúc](findings.json). |
| Đã sửa đủ theo kế hoạch chưa? | **Đủ phần triển khai và nghiệm thu local F2**, đối chiếu C1–C12 bên dưới. Các điều kiện phát hành production vẫn giữ nguyên, chưa được thực hiện. |
| Có thực hiện đúng không? | Đúng allowlist 7 RPC, chỉ một retry sau genuine 40P01 tại execute và ROLLBACK ACK; không mở retry ở COMMIT/metadata/network/ngoài allowlist. Prepare body một lần; reset context mỗi BEGIN. |
| Có ảnh hưởng F1/F3 không? | Không phát hiện hồi quy: F1 hai UUID/tổng 84.000đ; F3 406/COMMIT lỗi không phát receipt. Dashboard source/test giữ nguyên hash so baseline trước F2. |
| Dữ liệu và tính năng liên quan có khớp không? | CRUD, Trash restore, import, search, ownership và report đạt. Bốn ca filter khớp **tập UUID**, count và tổng giữa page/summary/comparison; SQL observation_count mismatch = **0**. |

Không có mục sửa code mới được đề xuất từ vòng review này. Không thêm tính năng hoặc mở rộng cơ chế phục hồi ngoài kế hoạch.

## 2. Phạm vi và độ phủ OCR

Đối chiếu [kế hoạch đã duyệt](../f2-final-2026-12-21/PLAN.md) và [danh sách 8 file F2](../f2-final-2026-12-21/scope-check.json). Workspace có nhiều thay đổi từ các vòng trước nên không dùng toàn bộ diff với HEAD làm danh sách lỗi mới của F2.

1. Lấy workspace preview ban đầu: **394 entries**, trong đó **167 reviewable**, **227 excluded**. [Inventory gốc](raw-preview.json).
2. Giới hạn review mới vào F2 và caller trực tiếp: **20 reviewable files**, gồm **6 file F2** và **14 file liên quan**. Đọc toàn bộ diff tracked với HEAD; đọc toàn file untracked. Dùng snapshot trước F2 để tách hành vi có sẵn khỏi thay đổi mới.
3. Resolve đủ rules: 17 file nhóm TypeScript/JavaScript và 3 file nhóm PostgreSQL. [Rules](rules.json), [preview có scope](preview.json).
4. Hai file F2 `worker/index.test.ts` và `worker/data.test.ts` bị OCR loại theo `default_path`; không tính là file đã static-review trong số 20. Bộ test hiện tại vẫn được **chạy lại**, đồng thời có API/DB evidence riêng.

| Chỉ số bắt buộc | Review có scope | Inventory ban đầu |
| --- | ---: | ---: |
| total_files — reviewable | 20 | 167 |
| reviewed_files | 20 | 20 |
| skipped_files | 0 | 147 |
| coverage_rate | 100% | 11,98% |

147 entries ban đầu được ghi `skipped` với lý do cụ thể: thay đổi có sẵn hoặc QA artifact nằm ngoài bản F2 mới và caller trực tiếp. Không tuyên bố đã review toàn bộ workspace. Mọi identity `(path,status)` của preview đều đã được hạch toán: [coverage](coverage.json), [checklist đầy đủ](raw-checklist.json). Các exclusion khác vẫn giữ theo OCR; không tính deleted/default_path/binary/unsupported extension thành code đã review.

Đã xác minh **122/122 file code/test/migration** giữ nguyên hash so bản triển khai, cả trước và sau review: [source verification](source-verification.json). Không có drift khiến kết quả cũ bị gán nhầm cho code mới; các kết quả dưới đây là **lần chạy mới**, không chỉ sao lại log triển khai.

## 3. Đối chiếu C1–C12 bằng lần chạy mới

| Gate | Kết quả | Bằng chứng mới |
| --- | --- | --- |
| C1 — validation đơn | V2/V3 × có/không receipt: amount null/0, null category/date/timestamp và cast UUID/date/bigint sai đều 400 khi UUID vẫn bị giữ khóa. Probe đơn V3: không receipt **25 ms**, có receipt **24 ms**, sau thả khóa **23 ms**; cùng EXPENSE_INVALID. | [56 ca C1/C2](validation-matrix.json), [probe đơn](validation-single.json) |
| C2 — thứ tự batch | Invalid/hidden/conflict trước UUID khóa giữ lỗi nghiệp vụ gốc. Đảo payload thì quan sát đúng request chờ khóa trước khi thả; chunk không để lại expense của dòng sau. | [Ma trận chi tiết](validation-matrix.json), [log](validation-final.log) |
| C3 — batch đồng thời | **6 lịch** V2/V2, V3/V3, V2/V3 × receipt/nonreceipt, đều có deadlock thật và trả **200/200**, đúng hai expense. Cặp receipt có created lengths [0,2]. | [4 lịch cùng phiên bản](concurrency-matrix.json), [2 lịch chéo](concurrency-cross.json) |
| C4 — sync/batch | **6 lịch** legacy/V2/V3 × victim sync/batch, đều có deadlock thật và trả **200/200**. Sync không receipt. Batch tạo đúng 2 hoặc 1 UUID tùy bên thắng; mỗi expense một feedback. | [Mixed sync](mixed-sync.json), [log](mixed-sync.log) |
| C5 — transaction retry | Cả **12 PID deadlock** được xác nhận trong PostgreSQL log. Mỗi request victim có 2 BEGIN, 1 ROLLBACK ACK trước BEGIN thứ hai, 1 COMMIT; SQL/bindings/claims giữ nguyên và ledger reset mỗi attempt. | [Invariant 12 lịch](retry-invariants.json), [raw trace](query-trace.jsonl), [PG log](postgres-evidence.log) |
| C6 — chỉ một retry / exclusions | Fault once → 200/1 row/2 BEGIN; twice → 500/0 rows/2 BEGIN. Metadata lỗi hoặc rollback mất ACK → 500, một attempt, không receipt/mutation. Unit suite bao phủ fake 40P01, network, timeout, 40001, lỗi nghiệp vụ và RPC ngoài allowlist. | [8 fault cases](fault-matrix.json), [228 unit tests](unit.log), `worker/index.ts:158` |
| C7 — COMMIT | Deferred trigger phát lỗi PostgreSQL XX000/40P01 **tại COMMIT**: không replay, 0 committed rows. Mô phỏng mất ACK **sau COMMIT thật**: 500 không receipt, SQL có đúng 1 row, chỉ 1 execute/COMMIT. ACK thành công đến muộn được giữ thành công trong unit clock test. | [Fault matrix](fault-matrix.json), [COMMIT log](postgres-evidence.log), [unit](unit.log) |
| C8 — receipt/GUC/linkage | Fresh/existing/deleted/restore, mixed và duplicate UUID đúng; 100 dòng commit, chunk sau 20 dòng lỗi rollback; old SQL thành công trả 200 không bịa receipt. Sync saved/cancelled/conflict giữ nguyên. GUC không rò sau commit/rollback hoặc qua connection khác. | [Receipt API](receipt-api.json), [compatibility](compatibility.json), [settings/GUC](runtime-settings.json), [SQL assertions](database.log) |
| C9 — chuẩn bị payload | Code chỉ prepare một lần trước loop; `executeRpc` dùng PreparedRpc cùng input. Unit suite kiểm reader một lần, JSONB/null/order và biên 4 MiB/+1 byte. Không thấy clone/tee/reread trong recovery path. | `worker/data.ts:88`, `worker/index.ts:99`, [unit log](unit.log), [bindings thật](retry-invariants.json) |
| C10 — F1/F3 và tính năng liên quan | Hai browser journeys đạt, pageErrors = 0. F1: hai UUID/84.000đ. Undo từ 88.000đ/2 về **31.000đ/1** ở Tổng quan/Báo cáo/So sánh/SQL; khoản cũ còn, khoản mới soft-delete. 406 có 0 committed rows/no receipt. CRUD/import/filter/search/RLS đạt; learning count mismatch = 0. | [F1](clear-entry-fixed.json), [Undo](post-undo-link.json), [406](validation-single.json), [API liên quan](api-related-flows.json), [SQL oracle](linked-sql.json), [4 filter cases](filter-membership.json) |
| C11 — migration/preflight | Fresh schema đạt; M3→M4 giữ dữ liệu/catalog metadata. Old và partial V2/V3 upgrade đều bị chặn. **46 probes** kiểm 17 bodies, signatures/defaults/ACL/security settings, 4 trigger và 5 FK contracts đạt. Chỉ 2 SQL definitions thay đổi; bỏ đúng bookkeeping mới thì hai business bodies giống nguyên văn M3. | [DB/preflight log](database.log), [SQL invariance](sql-invariance.json), `preflight-rehearsal.ts:46` |
| C12 — config/budget | Đọc bằng login runtime QA, current role authenticated: PG17, READ COMMITTED, deadlock_timeout 1s, lock_timeout 0. Hai config âm QA bị đánh dấu incompatible, rồi được khôi phục. Execute 40P01 sau 9,5s chỉ còn <1s cho attempt 2 → 57014; HTTP **10.032 ms**, không attempt 3/COMMIT. | [Runtime settings](runtime-settings.json), [budget trace](fault-matrix.json) |

C3 dùng cấu hình deadlock mặc định QA. C4 dùng trigger QA chỉ điều khiển lịch/timer để buộc quan sát cả hai vai victim; không sửa shared save hoặc payload nghiệp vụ. Các error injections của fault matrix được tách riêng, **không đếm là 12 deadlock thật**.

Vòng đầu chạy validation trên user QA mới chưa bootstrap nên script dừng với TypeError trước RPC. Lần đó bị loại khỏi kết luận. Sau bootstrap đúng dữ liệu giả, chạy lại đầy đủ **56/56** đạt; không sửa ứng dụng để xử lý lỗi setup này.

### Hai hành trình browser, không lặp smoke toàn ứng dụng

1. F1: giữ nguyên phản hồi GET cũ; người dùng xóa nội dung rồi nhập giao dịch mới. Sau cả hai POST có hai UUID và 84.000đ — [ảnh](clear-entry-fixed.png), [JSON](clear-entry-fixed.json).
2. Undo thực sự từ Báo cáo sau batch existing 31.000đ + new 57.000đ. Chỉ UUID mới được hoàn tác; đã đọc ảnh thấy 31.000đ/một khoản chi — [ảnh](post-undo-reports.png), [JSON](post-undo-link.json).

Luồng API liên quan kiểm tạo/sửa/soft-delete/restore/import/idempotent import/skip duplicate/invalid import, history của category ẩn và phân tách hai tài khoản có dữ liệu. Bổ sung filter amount/search/empty search/empty category: so đúng `page.rows` và `includedPendingIds` với UUID kỳ vọng, cùng tổng/count của bốn summaries. Không dùng `savedPendingIds` chưa lọc để suy ra membership sau lọc.

## 4. Thay đổi hành vi có chủ đích

| Luồng | Trước F2 | Hiện tại / vị trí |
| --- | --- | --- |
| Payload invalid nhưng có UUID khác đang khóa | Prelock toàn bộ có thể che lỗi 400 bằng timeout/500. | SQL validation theo payload trước; Worker không lấy trước khóa/existence snapshot. `worker/data.ts:88`, migration M4 giữ business body. |
| Bảy save/sync RPC gặp 40P01 ở execute | Request thất bại ngay sau deadlock. | Có thể phục hồi thành 200 sau một ROLLBACK ACK và BEGIN mới, cùng input, trong ngân sách chung. `worker/index.ts:158`. |
| Xác định Undo cho bản ghi vừa tạo | Worker suy từ snapshot trước execute. | Metadata transaction-local do SQL ghi sau INSERT/outcome; unknown metadata vẫn cho 200 nhưng không được cấp Undo mới. `worker/data.ts:128`, M4 dòng 42/79. |

Không cần sửa các hành vi đã được duyệt: không replay COMMIT không rõ kết quả; unknown receipt không suy đoán newly-created; giới hạn một retry không biến thành retry vô hạn. Các luồng ngoài allowlist vẫn không được tự replay.

## 5. Kiểm tra và giới hạn

| Lệnh mới chạy | Kết quả |
| --- | --- |
| `npm test` | **228/228**, 32 files — [log](unit.log) |
| `npm run lint` | Exit 0 — [log](lint.log) |
| `npm run test:db`, PG17 loopback với database tạm | **118 assertions**, 7 files; concurrency/repair và **46 preflight probes** đạt — [log](database.log) |
| `npm run build` | Exit 0 — [log](build.log) |
| `git --no-pager diff --check` | Exit 0 — [log](diff-check.log) |

Chưa chạy Safari/iPhone, ứng dụng macOS đóng gói hoặc môi trường Cloudflare/Neon production trong vòng này. Browser evidence là Chromium desktop; SQL/API evidence dùng PostgreSQL 17 thật trong container mới, xác thực thật và restricted runtime roles QA. Không dùng kết quả local để xác nhận cấu hình Hyperdrive/pooler hoặc rollout hỗn hợp writer cũ/mới.

Trước phát hành vẫn cần được cho phép riêng, maintenance/drain writer cũ, áp M4 nối tiếp và preflight/config runtime phù hợp. Không tự đổi production config hoặc quyền để làm gate đạt. Các giới hạn này là ranh giới kiểm chứng/phát hành, không phải lỗi mới được phát hiện.

Đã dọn môi trường QA của review: API dừng, database QA = 0, role QA = 0, container riêng được xóa. Không chép fixture/mật khẩu runtime sinh ngẫu nhiên vào repo. Chỉ thêm báo cáo/bằng chứng trong thư mục này; code ứng dụng giữ nguyên.
