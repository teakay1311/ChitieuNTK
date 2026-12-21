# Kết quả triển khai F2 — 21/12/2026

**Đã hoàn tất F2 trong workspace và đạt các cổng nghiệm thu local đã chốt. Không phát hiện hồi quy F1/F3 hoặc các luồng dữ liệu liên quan trong phạm vi kiểm chứng. Chưa áp migration hoặc deploy production.**

Phạm vi theo [kế hoạch đã duyệt](PLAN.md). Không thêm tính năng, dependency, endpoint hoặc cơ chế retry ngoài bảy RPC đã chốt. Chỉ chạy **hai** hành trình browser; các tổ hợp lỗi/đồng thời được kiểm chứng bằng unit/API/PostgreSQL 17.

## 1. Nguyên nhân và thay đổi

Worker cũ lấy khóa cho toàn bộ UUID trước khi SQL validation. Vì vậy amount null hoặc category không hợp lệ của dòng đầu có thể phải chờ UUID của dòng sau, biến lỗi 400 thành timeout/500. Chỉ bỏ prelock chưa đủ: batch đảo thứ tự có thể tạo deadlock giữa khóa UUID và learning stats.

1. `worker/data.ts`: prepare RPC một lần; bỏ toàn bộ prelock/existence snapshot ở Worker. SQL xử lý đúng thứ tự payload. Receipt dựa trên metadata SQL sau execute, chỉ được đưa ra sau COMMIT thành công.
2. `db/migrations/20261221030000_save_receipt_metadata.sql`: chỉ thay hai shared save V2/V3. Fresh INSERT và outcome thành công mới append UUID; existing/deleted chỉ đánh dấu version. Metadata ở transaction-local GUC, không thêm bảng/cột hoặc lưu vào session/browser.
3. `worker/index.ts`: tối đa hai transaction attempts cho đúng bảy RPC; genuine `DatabaseError/40P01` ở execute và ROLLBACK ACK mới được thử lại. Mỗi BEGIN reset role/claims/GUC, giữ input và isolation cũ. Hai attempts chia sẻ ngân sách SQL 10.000 ms.
4. Khi COMMIT đã bắt đầu, không replay. Lỗi metadata SQL, network, timeout, rollback không được xác nhận và lỗi ngoài allowlist không kích hoạt retry. Giữ guard F3 xóa receipt trên response không thành công.
5. `scripts/neon/schema-preflight.mjs` và `preflight-rehearsal.ts`: cập nhật đúng hai body cuối, giữ tổng 17 contracts; chặn SQL cũ/partial upgrade; kiểm chứng upgrade giữ dữ liệu, OID, ACL, owner, signature và security settings.
6. Bổ sung regression tests trong `worker/index.test.ts`, `worker/data.test.ts`, `db/tests/save_receipt_metadata.test.sql`.

Đối chiếu [120 file baseline / 122 file cuối](scope-check.json): **6 file thay đổi, 2 file mới** trong code/test/migration, mọi file code còn lại giữ nguyên hash. Dashboard source/test của F1 không đổi. [Patch riêng F2](f2-scoped.patch), [manifest cuối](final-manifest.json). So hai SQL business bodies sau khi loại chính xác bookkeeping GUC: **giống nguyên văn** migration trước; [bằng chứng](sql-business-invariance.json).

## 2. Ma trận nghiệm thu

| Gate | Kết quả đo được | Bằng chứng |
| --- | --- | --- |
| C1 — scalar validation | V2/V3, có/không receipt: null/0 amount, null category/date/timestamp và cast UUID/date/bigint sai đều 400 khi UUID bị giữ khóa; không receipt. | [56 ca validation C1/C2](validation-matrix.json), [log](validation-matrix.log); [đối chứng trước sửa](baseline-errors.log) |
| C2 — thứ tự batch | Invalid/hidden/conflict đứng trước UUID khóa → lỗi nghiệp vụ gốc; đảo thứ tự → xác nhận request thực sự chờ khóa rồi mới nhận cùng lỗi sau thả khóa. Chunk không để lại dòng sau. | [Ma trận validation](validation-matrix.json) |
| C3 — batch đảo thứ tự | V2/V2, V3/V3, V2/V3, cả có/không receipt: **6 cặp**, mỗi cặp có deadlock thật, đều 200/200 và đúng hai expense. Cặp receipt có created lengths [0,2]. | [4 ca cùng phiên bản](concurrency-matrix.json), [2 ca chéo phiên bản](concurrency-cross.json), [log PostgreSQL](postgres-evidence.log) |
| C4 — sync cạnh tranh batch | Legacy/V2/V3 × victim sync/batch: **6 cặp deadlock thật**, đều 200/200. Sync không phát receipt; batch tạo 2 UUID khi sync là victim, 1 UUID khi batch là victim. Mỗi expense đúng một feedback. | [6 lịch đồng thời](mixed-sync.json), [log gọn](mixed-sync.log) |
| C5 — retry đúng transaction | 12 nhóm deadlock thật của C3/C4 đều có 2 BEGIN, 1 ROLLBACK trước retry, 1 COMMIT; bindings và claims giữ nguyên, ledger reset ở mỗi BEGIN. | [Kiểm invariant](real-retry-invariants.json), [trace gốc](query-trace-gates.jsonl), [trace chéo](concurrency-cross.json) |
| C6 — exclusions / giới hạn | 40P01 hai lần chỉ 2 attempts; fake code/network/57014/55P03/40001/metadata/rollback/COMMIT không mở retry. Cleanup fail ưu tiên INTERNAL_ERROR, không receipt/mutation header. | [Fault matrix](fault-matrix.json), `worker/index.test.ts`, [228 tests](final-unit.log) |
| C7 — COMMIT | Deferred trigger PostgreSQL thật phát XX000 và 40P01 tại COMMIT: 500, 0 committed rows, không retry. COMMIT thực sự thành công nhưng mất ACK: 500 không receipt, **SQL có 1 row**, chỉ 1 execute/COMMIT. ACK thành công đến muộn giữ 200/receipt trong unit clock test. | [Fault matrix + query trace](fault-matrix.json), [COMMIT log](postgres-evidence.log), [unit](final-unit.log) |
| C8 — metadata / dữ liệu | Fresh/existing/deleted/restore, mixed batch, duplicate UUID và conflict, 100 dòng commit + chunk sau 20 dòng rollback, unknown receipt với SQL cũ, corrupt/missing metadata và SQL metadata error đều đúng. GUC không rò giữa transaction/connection; ownership giữa hai user được giữ. | [Receipt API](receipt-api.json), [old SQL/sync](compatibility.json), [GUC isolation](runtime-settings.json), [118 SQL assertions](final-db.log), [fault matrix](fault-matrix.json) |
| C9 — body/bindings | Chỉ một reader và cùng bindings qua retry; JSONB giữ thứ tự, null vẫn SQL null. Chính xác 4 MiB được chấp nhận, thêm 1 byte → 413 trước execute. | `worker/data.test.ts`, `worker/index.test.ts`, [unit log](final-unit.log) |
| C10 — F1/F3 / liên kết | Hai browser journeys đạt, không pageerror. F1: hai UUID/tổng 84.000đ. Mixed 31.000+57.000 Undo chỉ khoản mới → còn 31.000đ/1 ở cả ba trang và SQL. 406/COMMIT lỗi không receipt. CRUD/restore/import/filter/search/ownership giữ kết quả; observation_count mismatch **0**. | [F1](clear-entry-fixed.json), [Undo](post-undo-link.json), [API liên quan](api-related-flows.json), [SQL oracle](linked-sql.json), [406](validation-single.json) |
| C11 — migration/preflight | Fresh schema đạt; M3→M4 giữ business data/catalog metadata; trước F2, chỉ V2 mới, chỉ V3 mới đều bị chặn. 17 bodies, ACL/trigger/FK checks giữ nguyên, **46 probes** đạt. | [DB/preflight log](final-db.log), [SQL invariance](sql-business-invariance.json) |
| C12 — budget/config | Runtime login QA thực tế: PG 17.12, authenticated, READ COMMITTED, deadlock_timeout 1s, lock_timeout 0. Hai cấu hình âm QA bị đánh dấu incompatible rồi được khôi phục. Lỗi 40P01 sau 9,5s chỉ còn <1s cho attempt 2, bị 57014; tổng HTTP **10.031 ms**, không COMMIT/attempt 3. | [Settings](runtime-settings.json), [budget trace](fault-matrix.json) |

Trong C4, trigger **chỉ ở QA** đặt deadlock timer khác nhau để buộc quan sát cả hai vai victim; giữ nguyên SQL ứng dụng và payload. C3 dùng cấu hình deadlock mặc định của runtime QA. Các trigger/fault hooks QA không nằm trong migration hoặc Worker được phát hành.

### Hai hành trình giao diện

1. F1 giữ giao dịch mới khi GET của attempt cũ đến muộn: [ảnh](clear-entry-fixed.png), [dữ liệu kiểm chứng](clear-entry-fixed.json).
2. Undo thật từ Báo cáo, sau đó kiểm Tổng quan/So sánh và SQL: [ảnh sau Undo](post-undo-reports.png), [dữ liệu kiểm chứng](post-undo-link.json). Đã đọc trực tiếp ảnh, thấy tổng 31.000đ và một khoản chi cũ.

Không coi việc đóng cảnh báo conflict là Undo. Các phép so sánh API/SQL dùng cùng tài khoản và filter, không lấy tổng không lọc làm bằng chứng cho tập kết quả khác.

## 3. Kiểm tra cuối

| Lệnh | Kết quả |
| --- | --- |
| `npm test` | **228/228**, 32 files — [log](final-unit.log) |
| `npm run lint` | Exit 0 — [log](final-lint.log) |
| `npm run test:db` với PostgreSQL 17 loopback dùng DB tạm | **118 pgTAP assertions**, 7 files; concurrency/repair rehearsals và **46 preflight probes** đạt — [log](final-db.log) |
| `npm run build` | Exit 0 — [log](final-build.log) |
| `git --no-pager diff --check` | Exit 0 — [log](diff-check.log) |

Không cài/nâng dependency. PostgreSQL, API server và hai tài khoản đều là QA tạm. [Harness](harness/README.md) và raw evidence được giữ để đối chiếu; không chép `fixture.json` hoặc mật khẩu runtime sinh ngẫu nhiên vào repo.

Đã dọn môi trường sau kiểm chứng: API server dừng, database QA còn **0**, role QA còn **0**, container PostgreSQL riêng của lượt này đã xóa. Không dừng hoặc xóa tiến trình/container của công việc khác.

Hai lần chạy không dùng để nghiệm thu: baseline unit chạy trùng lúc đang sửa mock nên không phải baseline hợp lệ; lần receipt API đầu bị instrumentation QA đọc `null[0]` trước SQL. Đã sửa **harness**, chạy lại đầy đủ riêng receipt matrix đạt; không sửa ứng dụng để bỏ qua lỗi này. Các kết quả pass trong bảng dùng lần chạy cuối có bằng chứng tương ứng.

## 4. Giới hạn và phát hành

1. Kết luận áp dụng code và QA local. Không khẳng định đã sửa website/iPhone production; chưa kiểm chứng cấu hình login/runtime hoặc pooler/Hyperdrive production trong lượt này. Không bảo đảm tuyệt đối mọi chức năng ngoài phạm vi đã kiểm chứng.
2. Khi phát hành được cho phép: dùng maintenance/drain để writer cũ rút hết; áp M4 nối tiếp trong transaction ngắn, không replay M1–M3 hoặc `setup.ts` lên dữ liệu thật; preflight đủ 17 contracts phải đạt. Đọc cấu hình hiệu lực bằng đúng login/context runtime, không chỉ catalog-reader.
3. `deadlock_timeout >= 10s`, hoặc lock_timeout dương không lớn hơn deadlock_timeout → không nghiệm thu phục hồi; không tự đổi cấu hình/quyền production. Cấu hình tương thích vẫn phải qua các gate đồng thời trên môi trường phát hành phù hợp.
4. Không coi hệ thống hỗn hợp writer Worker cũ/mới là được hỗ trợ. Không replay lỗi COMMIT mất ACK: dù ROLLBACK sau đó được ACK/no-transaction, trạng thái lần COMMIT trước vẫn có thể đã lưu. Chính ca C7 đã chứng minh điều này.
5. Rollback chỉ các hunk F2 theo baseline/patch ở trên, giữ F1/F3 và mọi thay đổi có sẵn. M4 tương thích luồng không opt-in nên có thể giữ khi rollback Worker; không xóa expense/outcome/feedback hoặc sửa dữ liệu người dùng để rollback.

Kết nối Pages không cho đọc/cập nhật hai trang kế hoạch trong lượt này; báo cáo và bản đối chiếu được lưu trong workspace. Không có quyết định nghiệp vụ mới cần người dùng chốt để hoàn tất phần triển khai local này.
