# Review lại gói R1–R3 — 21/12/2026

**Chưa sửa đầy đủ theo kế hoạch, chưa đủ điều kiện nghiệm thu/phát hành.** Có **3 phát hiện đã tái hiện: 1 cao, 1 trung bình, 1 thấp**. R1 còn nhánh Clear trong lúc đối soát; R2 còn hai nhánh lỗi HTTP. R3 đạt các kiểm tra đã chạy.

Đây là **Open Code Review — delegation, workspace mode**. OCR CLI chọn file và quy tắc; host trực tiếp rà diff/mã và kiểm chứng. Không chạy native OCR review agent hoặc model provider riêng. Không sửa mã ứng dụng, commit/push/deploy, chạy migration production hoặc phát hành DMG. Đây là kết quả riêng của lượt review mới nhất.

## 1. Phát hiện cần sửa

### F1 — Cao: Clear trong lúc chờ GET rỗng vẫn bị gắn lại UUID cũ, bỏ sót giao dịch mới

**Vị trí:** `src/pages/Dashboard.tsx`, dòng 939–951; trọng tâm `setQuickSaveAttempt` dòng 951.

**Nguyên nhân:** sau `await fetchExpensesByIds`, code chỉ kiểm user. Khi GET không có record, dòng 951 vẫn ghi lại attempt cũ, dù người dùng đã Clear và chuyển sang entry khác. `completeEntry` mới có `ownsEntry()` nên không dọn attempt vừa bị ghi sai vào entry mới.

**Tái hiện bằng Chromium + Worker/PG thật:**

1. Khôi phục một attempt chưa được xác nhận, UUID X, amount 42.000 đ và note/category/date hợp lệ; X chưa có record trên server. Bấm thử lưu lại.
2. Chỉ trì hoãn GET đối soát X; response thật là `[]`. Trong lúc chờ, Clear bằng shortcut, rồi nhập một giao dịch mới có cùng 42.000 đ/note/category/date. Session state sau Clear và sau nhập mới đều có `quickSaveAttempt=null`.
3. Chuyển **nguyên response GET gốc** về UI. Request cũ tiếp tục lưu X thành công, nhưng callback gắn X lại vào form mới; state sau response có `quickSaveAttempt.id=X`.
4. Bấm lưu giao dịch mới: ứng dụng chỉ fetch/xác nhận X rồi xóa form, không POST giao dịch mới. Tổng cộng chỉ **1 POST và 1 active expense/42.000 đ**, trong khi đây là hai lần nhập/lưu độc lập.

Đây là thiếu giao dịch theo ý định người dùng; không khẳng định SQL xóa một record đã tồn tại. Nội dung mới trùng payload cũ khiến lỗi không hiện thành conflict mà bị coi là xác nhận lại.

**Bằng chứng:** [probe-clear.json](probe-clear.json), [log](probe-clear.log), [ảnh trước lần Save tiếp theo](clear-old-attempt-restored.png), [kịch bản](probe-clear.mjs.txt). Không sửa/mock payload thành công; `originalHttpResponseForwardedUnmodified=true`.

**Cần điều chỉnh:** kiểm quyền sở hữu entry trước mọi lần ghi attempt sau await, đặc biệt nhánh GET rỗng; kết quả request cũ không được gắn lại UUID vào entry đã Clear. Thêm regression Clear + nhập mới trong lúc GET đối soát, cả payload trùng và khác. Không đổi semantics lưu bình thường hoặc thêm tính năng.

### F2 — Trung bình: receipt-prelock biến lỗi validation 400 thành timeout 500

**Vị trí:** `worker/data.ts`, dòng 95–99.

Receipt path mới chỉ kiểm UUID rồi lấy advisory lock, trước validation nghiệp vụ ở RPC gốc. Với payload `save_expense_v3` có UUID hợp lệ nhưng `p_amount=null`, RPC gốc từ chối trước khi lấy khóa. Opt-in mới phải đợi khóa trước khi RPC có cơ hội từ chối.

**Đối chứng cùng payload, cùng UUID đang bị khóa bởi một transaction QA khác:**

| Trường hợp | Kết quả thực tế |
| --- | --- |
| Không opt-in receipt | HTTP **400**, `P0001 / EXPENSE_INVALID`, **24 ms** |
| Có `ntk-save-receipt=v1` | HTTP **500**, `INTERNAL_ERROR`, **10.025 ms** |
| Có opt-in, sau khi thả khóa | HTTP **400**, `EXPENSE_INVALID`, **28 ms** |

Lỗi là thay đổi fail-fast/error contract, không phải tạo sai record. Chưa tái hiện từ form UI vì form chặn amount không hợp lệ. Nó liên quan trực tiếp yêu cầu giữ validation/NULL/error của API khi thêm receipt.

**Bằng chứng:** [probe-errors.json](probe-errors.json) → `invalidBeforeLock`, [log](probe-errors.log), [kịch bản](probe-errors.mjs.txt).

**Cần điều chỉnh:** không đi qua receipt-prelock khi đầu vào chưa đủ điều kiện; để RPC gốc giữ validation/error hiện có. Không nhân đôi nghiệp vụ validation thành một luồng mới. Có regression đối chứng invalid payload + contended UUID.

### F3 — Thấp: HTTP406 đã rollback vẫn mang receipt ghi nhận các UUID mới

**Vị trí:** `worker/data.ts`, dòng 114–119; response được chuyển qua nhánh rollback tại `worker/index.ts` dòng 109–113.

Worker tạo header trước khi `result()` quyết định response thành công hay lỗi định dạng. Gửi batch hai record mới với receipt và `Accept: application/vnd.pgrst.object+json` làm `result()` trả HTTP406/PGRST116. Transaction đã rollback nhưng header vẫn được chuyển ra client.

**Thực tế:** response **406**, `createdIds` chứa **2 UUID**, nhưng truy vấn sau request thấy **0 committed rows**. Điều này không đáp ứng contract receipt chỉ đại diện cho lần lưu đã commit.

**Giới hạn ảnh hưởng:** client hiện tại kiểm `response.ok` trước khi đọc receipt, nên chưa có bằng chứng ca 406 này tạo Undo sai hoặc làm mất dữ liệu. Đây là lỗi contract của nhánh lỗi, vì vậy xếp thấp.

**Bằng chứng:** [probe-errors.json](probe-errors.json) → `rolledBackReceipt`, [log](probe-errors.log).

**Cần điều chỉnh:** bỏ receipt khỏi mọi response không thành công/không commit và thêm ca406. Không cần thay JSON body hoặc endpoint.

## 2. Đối chiếu kế hoạch đã duyệt

| Hạng mục/cổng | Kết luận |
| --- | --- |
| R1 ca gốc deleted ack + form đổi revision | Regression hiện có đạt; guard revision/Clear khi response POST đã chờ hoạt động theo các test bàn giao. Tuy nhiên **F1 cho thấy Clear khi còn chờ GET rỗng chưa được xử lý đủ**. |
| R2 xác nhận giao dịch cũ không nhận Undo mới | Đạt ở receipt API và browser mixed batch: record cũ được giữ, chỉ ID mới có Undo. |
| R2 metadata/error/rollback | **Chưa đủ:** F2 đổi validation error khi có lock; F3 trả metadata tạo mới trên response rollback. |
| R3 | **Không cần sửa thêm theo các kiểm tra này:** fresh schema pass, đủ 17 body cùng metadata/ACL/trigger/FK được kiểm, 42 probe đạt bằng role hạn chế và rollback sạch. |
| G0 phạm vi/mốc | 13/13 hash ứng viên khớp bàn giao, mã không thay trong review. |
| G1 lifecycle/regression | Bộ test hiện có đạt nhưng nhánh mới F1 không đạt yêu cầu Clear/entry ownership. |
| G2 transaction/quyền/error | Race, chunk, tombstone và ownership thông thường đạt; F2/F3 cần bổ sung trước khi coi cổng đầy đủ. |
| G3 schema | Đạt 42 probe R3. |
| G4 dữ liệu liên kết | Các thao tác hợp lệ đã kiểm tra có UI/API/SQL khớp; F1 vẫn có thể bỏ sót một lần nhập, nên không coi số liệu khớp là bằng chứng mọi ý định giao dịch đã được lưu. |
| G5 hoàn tất | Chưa đạt vì còn F1–F3; không nghiệm thu chỉ dựa vào suite hiện có pass. |

Không phát hiện việc tự thêm endpoint, dependency, migration SQL hoặc nghiệp vụ ngoài kế hoạch trong 13 file gói sửa. Các thay đổi nội bộ về return shape của helper save đã được caller hiện tại cập nhật và TypeScript đạt.

## 3. Kiểm chứng chạy mới trong lượt review

| Kiểm tra | Kết quả | Bằng chứng |
| --- | --- | --- |
| Suite hiện có | **188/188 đạt**, 32 file; vẫn không phát hiện ba nhánh mới | [unit.log](unit.log) |
| PostgreSQL 17 | **102/102 pgTAP**, sáu file; concurrency/upgrade/READ ONLY/repair/timeout/deadlock đạt | [database.log](database.log) |
| Gate R3 | **42 probe đạt**, gồm 17 body và old shared save thật, metadata/default/return/SETOF/ACL/trigger/FK | [database.log](database.log) |
| Receipt API V2/V3 | Fresh, existing, deleted/manual restore/conflict, mixed/duplicate batch, hai request cùng UUID, reverse order, tombstone, 100 commit + 20 rollback, lost-response retry và invalid batch thông thường đạt | [receipt-api.json](receipt-api.json), [log](receipt-api.log) |
| Các API liên quan | Create 88k → edit 98k → delete 57k → restore 98k → import100k; retry/skip/invalid import vẫn100k; page/summary/comparison khớp; search/filter/ownership guards đạt | [api-related-flows.json](api-related-flows.json), [log](linked-api.log) |
| SQL oracle | **100.000 đ/3**, **0 derived observation-count mismatch** | [linked-sql.json](linked-sql.json), [log](linked-sql.log) |
| Browser liên kết sau Undo | Báo cáo đang mở **88k/2 → 31k/1**; Tổng quan/So sánh/SQL cùng31k/1; record cũ còn active, record mới được xóa mềm, không page error | [post-undo-link.json](post-undo-link.json), [log](post-undo-link.log), [ảnh](post-undo-reports.png) |
| Ba probe lỗi mới | Tái hiện F1 bằng browser/GET thật và F2/F3 bằng HTTP/PG thật | [probe-clear.json](probe-clear.json), [probe-errors.json](probe-errors.json) |
| Đối chiếu điều kiện nghiệm thu trên bằng chứng runtime đã ghi | **3/3 điều kiện thất bại**; đây là assertions đọc bằng chứng runtime, không cộng vào 188 unit tests | [acceptance-evidence.log](acceptance-evidence.log), [script](acceptance-evidence.mjs.txt) |
| TypeScript/build/diff | Đạt | [typecheck.log](typecheck.log), [build.log](build.log), [diff-check.log](diff-check.log) |

Fixture được tách/reset giữa các kịch bản QA độc lập; không so tổng tiền giữa tài khoản khác nhau. Row dùng chứng minh F1 chỉ được xóa khỏi QA sau khi đã lưu bằng chứng để chạy fixture API độc lập. Không sửa record production hoặc tạo phản hồi thành công giả.

Lượt review chỉ chạy browser cho nhánh Clear chưa có bằng chứng và hành trình liên kết sau Undo; không lặp smoke toàn ứng dụng. Các bằng chứng cũ trong báo cáo triển khai chỉ được dùng làm mốc lịch sử/đối chiếu ca gốc, không được ghi là kết quả chạy mới ở bảng trên.

## 4. Coverage và thay đổi hành vi

**OCR summary:** `total_files=9`, `reviewed_files=9`, `skipped_files=0`, `coverage_rate=100%` đối với danh sách source được OCR chọn **trong gói R1–R3**. [Coverage](coverage.json), [preview](preview-scoped.json), [rules](rules.json), [findings chuẩn skill](findings.json).

Preview đầu có **200 entry** dirty, **86 reviewable + 114 default-excluded**. Có **77 reviewable entry ngoài gói R1–R3**, được loại có chủ đích bằng danh sách scope. Preview cuối có 9 file và 191 excluded entry. Mọi entry của preview đầu được ghi reviewed/skipped cùng lý do trong [discovery-accounting.json](discovery-accounting.json); không bỏ qua âm thầm. 13 file manifest của gói gồm 9 file OCR chọn và 4 file test bị default filter loại. Bốn file test được thực thi trong suite, không cộng giả vào coverage source. Các context/caller cần thiết không được biến thành audit toàn repo.

Workspace diff dùng Git HEAD theo OCR; phần sửa R1–R3 được đối chiếu thêm manifest/diff bàn giao để phân biệt thay đổi cũ. Toàn bộ diff của chín file đã đọc, kể cả các file untracked. 100% này không có nghĩa đã kiểm mọi tính năng, mọi thiết bị hoặc toàn repository.

Các thay đổi hành vi có chủ ý vẫn cần giữ khi sửa tiếp: receipt v1 là opt-in; JSON/endpoint/SQL signature không đổi; metadata thiếu/hỏng thành unknown và không tạo Undo mới cho RPC chưa chứng minh tạo mới. New client với old Worker/bridge có thể thiếu Undo; đây là giới hạn tương thích đã được duyệt, không báo lại thành lỗi mới. Preflight mới chặn schema lệch mà gate cũ có thể chấp nhận. F1–F3 là những nhánh không đáp ứng yêu cầu, tách khỏi các thay đổi có chủ ý này.

## 5. Giới hạn và bàn giao

QA dùng Chromium headless, Worker.fetch chạy Node.js, Better Auth và PostgreSQL17 loopback, tài khoản synthetic và runtime roles hạn chế. Không chạy iPhone/Safari thật, Cloudflare isolate/Hyperdrive production hoặc native desktop DMG. Desktop bridge/token và logout/cache/alias/Undo được bao phủ bởi suite hiện có và source/context phù hợp; không coi đây là native app E2E hoặc mọi tổ hợp logout trên browser đều được chạy lại.

Mã của 13 file ứng viên không thay trong review: [source-integrity.json](source-integrity.json). Chỉ thêm tài liệu/bằng chứng review. Không tự sửa F1–F3 vì yêu cầu hiện tại là kiểm tra lại. Kịch bản `*.mjs.txt`/`*.ts.txt` lưu cách tái hiện, cần fixture QA riêng; không đóng gói credentials fixture.

Database/role/container QA được dọn sau lượt kiểm tra, ghi tại [cleanup.log](cleanup.log). Đề xuất ưu tiên sửa F1, sau đó hoàn thiện hai nhánh HTTP của R2; chạy lại đúng các ca mới và các kiểm tra bị ảnh hưởng trước khi nghiệm thu. Không cần thêm tính năng hoặc smoke lại toàn ứng dụng.
