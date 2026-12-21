# Phát hành gói sửa 19 nhóm lỗi — 21/12/2026

Gói này giữ chức năng, RPC và response hiện có. Không chạy `setup.ts` trên database đang có dữ liệu. Ba migration mới là migration nối tiếp, không sửa/replay migration cũ. Chưa có lệnh nào trong lần triển khai local này áp dụng lên production.

## 1. Chuẩn bị đúng đích

1. Xác định lại Cloudflare Worker/Hyperdrive, Neon project/branch/database và login role từ cấu hình phát hành hiện có. Catalog reader chỉ đọc; runtime phải SET ROLE authenticated. Giữ các thay đổi khác trong workspace ngoài gói sửa này.
2. Tạo backup bền vững bằng quy trình backup hiện có và xác nhận restore trên đích QA. Backup phải chứa dữ liệu gốc, feedback/stats/model-state trước sửa, aliases/proposals/outcomes/discards. Snapshot TEMP trong script chỉ phục vụ đối soát, không thay backup.
3. Dùng đúng bản client đã kiểm tra: hiểu HTTP400 `code=P0001`, phân nhánh theo `message=EXPENSE_CANCELLED`/`OFFLINE_DRAFT_CONFLICT`, giữ UUID/nội dung khi hủy, không dò tombstone bằng sync. Không mở ghi với client cũ chưa đối soát.

## 2. Áp dụng định nghĩa trước phục hồi

Các file, theo thứ tự:

1. `db/migrations/20261221000000_report_contract_validation.sql` — page trả summary và thống nhất validation/ownership với summary; sửa lỗi báo cáo production thiếu contract.
2. `db/migrations/20261221010000_read_only_suggestion_status.sql` — status STABLE, SECURITY DEFINER, không INSERT; trạng thái thiếu trả uninitialized. Xác minh bằng transaction READ ONLY cho cả tài khoản có/không model-state. Đây là G0 trước freeze.
3. `db/migrations/20261221020000_suggestion_and_save_integrity.sql` — trigger/stats, alias/outcome FK, stale proposal, merge intent, save retry/UUID, batch/import NULL guards. BEFORE INSERT chia sẻ khóa và dấu hủy với RPC để đường lưu không bật gợi ý cũng không thể tạo lại UUID đã hủy; Trash restore vẫn UPDATE.

Mỗi gói DDL cần transaction ngắn `BEGIN; SET LOCAL lock_timeout='10s'; SET LOCAL statement_timeout='30s'; ... COMMIT;`, ON_ERROR_STOP và role quản trị hiện có. Không cấp thêm quyền cho runtime. M3 thực hiện trong maintenance sau khi writer cũ rút hết. Preflight cập nhật phải đạt trước deploy client; nó so body/signature/defaults/volatility/ACL/search_path, page/status và các FK category. Không dùng deploy thiếu schema để bật maintenance.

## 3. G1–G3: phục hồi chọn lọc, chỉ sau khi được phép trên đích

1. Ghi lại cấu hình maintenance/cron trước đổi. Bật MAINTENANCE_MODE qua công cụ quản trị hiện có; tạm dừng cron, import/script và mọi writer trực tiếp liên quan. Chờ tối đa **30 giây** cho writer cũ hoàn tất. Còn writer không xác định: dừng, không kill session hoặc tự retry.
2. Xác nhận G0/M1/M2/M3/preflight và backup đã đạt. Dùng session quản trị qua cấu hình kết nối đã được phê duyệt, ví dụ libpq service, không đưa mật khẩu vào log/lịch sử lệnh:

   ```sh
   PGSERVICE=approved-maintenance psql -X -v ON_ERROR_STOP=1 \
     -c "SET chitieu.maintenance_verified='on'; SET chitieu.backup_verified='on';" \
     -f db/maintenance/repair_suggestion_stats.sql
   ```

   Hai cờ là xác nhận của operator, không tự chứng minh maintenance/backup. Không đặt nếu chưa xác minh độc lập. Script không tạo RPC/tính năng mới.
3. Script lấy SHARE ROW EXCLUSIVE theo thứ tự profiles → categories → expenses → offline_expense_discards → aliases → model_state → feedback → stats → proposals → outcomes. Lock timeout **10s**, statement timeout **30s**, guard tổng **60s** bằng clock_timestamp. Model-state candidate khóa theo UUID tăng dần. Mọi timeout/deadlock/mismatch/overflow rollback; operator giữ maintenance, ghi nhận lỗi đã khử dữ liệu nhạy cảm. Không tự kill/retry/mở ghi.
4. Chỉ user V3-ready có sai lệch feedback/signals/nhóm stats/count được rebuild. Weight hoặc last_expense_date khác đơn lẻ không đủ làm candidate. Phiên bản ready khác V3 bị chặn. Signals dùng đúng helper V3 hiện tại; khi đổi phiên bản sau này phải xét lại oracle trước khi dùng script.
5. T cố định sau barrier, D theo timezone DB. Weight mỗi expense là `round(exp(-ln(2)/180*greatest(0,D-date)),8)`, sau đó cộng theo nhóm. Chỉ thay feedback/stats candidate; giữ số đếm cả khi weight bằng 0. Đối soát metadata/count/weight (sai số tối đa 1e-8)/as_of/last_date, fingerprints dữ liệu gốc và dữ liệu ngoài phạm vi. Revision model-state tăng ít nhất 1 microsecond, không đổi status/version/initialized_at. Chạy lại dữ liệu khỏe: 0 candidate, không đổi revision.

## 4. G4, rollback và giới hạn

Sau COMMIT, kiểm tra ba điểm đọc bằng session/role ứng dụng: (1) session/API và status; (2) report page+summary cùng filter/pending UUID; (3) tổng/count/revision. Chỉ mở ghi và khôi phục cron khi cả client/schema/data đã tương thích và thao tác phát hành đã được cho phép. Không lặp smoke toàn ứng dụng trên production.

Nếu DDL lỗi trước COMMIT: rollback gói đó. Nếu backfill lỗi: rollback toàn transaction backfill, giữ định nghĩa đã sửa và giữ maintenance để điều tra. Không khôi phục trigger gây đếm trùng. Nếu client lỗi: rollback về bản client tương thích contract; giữ DB fix. Các outcome có thể đã SET NULL sau xóa category, vì vậy không tự đưa FK về NOT NULL/RESTRICT; phục hồi ID cần backup và kế hoạch riêng đã được duyệt. Không restore dữ liệu cũ đè lên giao dịch mới.

Local rehearsal dùng PostgreSQL 17 qua loopback, account QA riêng và Chromium headless. Chưa thay thế xác nhận trên iPhone/Safari thật, Cloudflare isolate hoặc dữ liệu production. Không build/publish DMG trong gói này.
