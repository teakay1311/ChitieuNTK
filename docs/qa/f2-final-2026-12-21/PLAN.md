# Phạm vi F2 đã được duyệt

Bản đối chiếu triển khai từ nội dung và phê duyệt trong cuộc trò chuyện ngày 21/12/2026. Người dùng chốt: **“Cho phép thử lại một lần sau 40P01 và rollback được xác nhận”**, sau đó **“Đồng ý, triển khai kế hoạch F2”**.

Tài liệu gốc: [Kế hoạch xử lý F2: validation và giao dịch đồng thời](https://chatgpt.com/space/page_32c52feb27608191822d1f79b22668b7). Kết nối Pages trả `page_read_forbidden` trong lượt này; không coi đây là một lần đọc/cập nhật thành công. Bản này ghi lại phạm vi dùng để thực hiện, không bổ sung quyết định mới.

1. Bỏ bước Worker lấy trước toàn bộ khóa và SELECT các expense hiện hữu. Để hai shared SQL save giữ validation, khóa và thứ tự payload hiện có.
2. Thêm một migration nối tiếp chỉ sửa `save_expense_v2/v3`: chứng minh phiên bản và UUID vừa INSERT bằng ba GUC transaction-local. Không đổi signature, return, ACL, search path, business validation hoặc lock order. Existing/deleted không được ghi là newly created.
3. Prepare body đúng một lần, giữ giới hạn 4 MiB, whitelist tham số/cast, serialize JSONB một lần; retry dùng cùng UUID, payload, thứ tự và bindings.
4. Chỉ cho 7 RPC save/batch/sync đã nêu dưới đây retry. Cả client có/không receipt đều được áp dụng. Không mở rộng sang import/discard/merge/direct table/auth.
5. Retry tối đa một lần, chỉ khi `pg.DatabaseError/40P01` ở giai đoạn execute trước COMMIT, ROLLBACK được xác nhận, kết nối/request còn dùng được và còn ngân sách SQL chung 10.000 ms. Mỗi lần BEGIN mới phải reset claims, role và metadata; không tái sử dụng rows/receipt của lần đã rollback.
6. Đánh dấu COMMIT đã bắt đầu trước khi await. Không retry lỗi/lost ACK tại COMMIT, metadata-finalization, network, rollback lỗi, timeout, 40001 hoặc object giả có code 40P01. COMMIT ACK thành công dù đến muộn vẫn giữ thành công.
7. Giữ response/error mapping hiện có; cleanup không được xác nhận có ưu tiên trả INTERNAL_ERROR. Metadata SELECT thành công nhưng dữ liệu không hợp lệ → 200 không receipt; lỗi SQL/network của SELECT → rollback/error.
8. Kiểm chứng cấu hình bằng login/context runtime QA; cấu hình không tương thích không được nghiệm thu và không tự sửa quyền/config production. Điều kiện tương thích chưa đủ: phải qua deadlock thật với batch đảo thứ tự và sync làm cả hai vai victim.
9. Giữ F1/F3 và liên kết expense/category/feedback/stats/report/Undo. Tối đa hai hành trình browser; dùng API/SQL cho ma trận còn lại. Kiểm tra fresh/upgrade/partial schema, 17 function contracts, bốn trigger và năm FK contracts.
10. Chỉ triển khai local. Không thêm tính năng, nâng dependency, sửa dữ liệu thật, commit/push/deploy hoặc phát hành. Rollback phải dựa trên baseline có F1/F3, giữ các thay đổi có sẵn trong workspace.

Allowlist: `save_expense_v2`, `save_expenses_v2`, `save_expense_v3`, `save_expenses_v3`, `sync_offline_expense_draft`, `sync_offline_expense_draft_v2`, `sync_offline_expense_draft_v3`.
