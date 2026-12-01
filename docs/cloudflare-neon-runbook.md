# Chuyển Chi Tiêu NTK sang Cloudflare và Neon

Chi Tiêu NTK dùng Cloudflare Workers cho web và API, Better Auth cho tài khoản,
Neon PostgreSQL 17 tại Singapore cho dữ liệu, và My Drive cho bản sao mã hóa.
Staging dùng Worker `chitieu-ntk-staging` và database riêng, chỉ dùng dữ liệu giả lập.

## Môi trường và secrets

- Cài Node.js 22 và chạy `npm ci --include=optional`. CI kiểm thử ứng dụng và quy
  trình chuyển trên PostgreSQL 17. `VITE_BACKEND=cloudflare` chọn API mới, còn
  bản web hiện tại tiếp tục dùng cấu hình Supabase. `VITE_APP_URL` phải là HTTPS
  origin của Worker đích.
- Worker có các binding Hyperdrive `APP_DB`, `AUTH_DB` và, riêng production,
  `MAINTENANCE_DB`. Tắt cache cho tất cả. Dùng login role riêng có membership
  tương ứng `ntk_api`, `ntk_auth` và `ntk_maintenance`. Chạy
  `node --import tsx scripts/neon/setup.ts` với `NTK_TARGET_DATABASE_URL` của
  database trống để tạo schema và grants. Lưu `AUTH_SECRET` và
  `RESEND_API_KEY` dưới dạng Worker secrets. Xác minh DNS của địa chỉ gửi Resend
  rồi cấu hình `EMAIL_FROM` và thử email xác nhận/đặt lại mật khẩu.
- Workflow **Deploy Cloudflare** dùng GitHub environment `staging` hoặc
  `production`. Cấu hình `CLOUDFLARE_API_TOKEN` trong secrets và
  `CLOUDFLARE_ACCOUNT_ID`, `NTK_APP_URL`, `NTK_APP_HYPERDRIVE_ID`,
  `NTK_AUTH_HYPERDRIVE_ID`, `NTK_EMAIL_FROM` trong variables. Production còn
  cần `NTK_MAINTENANCE_HYPERDRIVE_ID`. Để `NTK_MAINTENANCE_MODE=on` tới khi
  nghiệm thu. Token deploy chỉ cần quyền với tài nguyên Worker hữu quan. Dùng
  environment protection trước khi cho workflow production chạy.
- Build DMG staging bằng `VITE_BACKEND=cloudflare`, URL staging và
  `NTK_DMG_CHANNEL=staging npm run build:mac`. Mở DMG trên hồ sơ thử. Bản
  production dùng URL production khi build và bỏ biến kênh staging.

## Chuyển dữ liệu và quay lui

1. Chạy `scripts/neon/smoke.ts` và `scripts/neon/rehearse.ts` bằng
   `node --import tsx` trên PostgreSQL 17 loopback. Ghi thời gian diễn tập.
   Kiểm tra API, nhập CSV, báo cáo, xác thực email, cập nhật giữa hai thiết bị,
   sao lưu/khôi phục và nâng cấp DMG trên staging. Ghi bản đã deploy của Vercel,
   Cloudflare và commit thao tác vào hồ sơ chuyển.
2. Chạy thử `scripts/neon/transfer.ts` với kết nối nguồn/đích ở
   `NTK_SOURCE_DATABASE_URL` và `NTK_TARGET_DATABASE_URL`. Chế độ mặc định
   chỉ kiểm tra. Chốt cửa sổ bảo trì và báo người dùng đồng bộ bản nháp. Triển
   khai route `/recover-drafts` trên origin Vercel trước khi chuyển.
3. Trong bảo trì, dùng tài khoản DB quản trị có quyền đối với `auth.users` và
   cron để chạy `scripts/neon/source-freeze.sql`. Xác minh một lần ghi từ
   client cũ bị chặn và đăng nhập cũ để cứu bản nháp vẫn hoạt động. Tạo bản sao
   nguồn mã hóa và lưu mã băm. Chạy `transfer.ts --apply` trên target trống
   đã được dựng schema. Script dùng một snapshot đọc PostgreSQL ở nguồn và
   một transaction ở đích, đối chiếu từng dòng theo SHA-256 trước khi commit.
   Giữ UUID và bcrypt. Đối chiếu thêm tổng tiền theo tài khoản, tháng, danh mục,
   cả dữ liệu đang hoạt động lẫn xóa mềm. Ghi chỉ số tổng hợp.
4. Nếu chưa đạt nghiệm thu ở phút 20 và Neon chưa nhận giao dịch mới, chạy
   `source-unfreeze.sql`, mở lại Vercel và kiểm tra một giao dịch trên hệ cũ.
   Nếu đạt, bật ghi ở Worker, đánh dấu mốc Neon, đổi web cũ sang trang chuyển
   hướng có nút cứu bản nháp và chỉ công bố DMG đã kiểm thử. Giữ lối cứu bản
   nháp ít nhất 14 ngày và cho tới khi tất cả người dùng đã xử lý.
5. Nếu có sự cố sau khi Neon nhận ghi, khóa ghi và tạo nhánh Neon tại thời điểm
   khóa. Lỗi Worker thì triển khai lại code ổn định dùng cùng Neon. Khi dữ liệu
   sai, dựng nhánh từ mốc trước lỗi, so UUID với nhánh sự cố, áp dụng lại thay
   đổi hợp lệ và kiểm thử trước khi đổi kết nối. Giữ bảo trì nếu còn chênh lệch
   chưa giải quyết. Supabase vẫn khóa ghi trong thời gian này.

## Sao lưu và khôi phục

- Workflow **Neon backup** dùng environment `neon-backup`. Cấp quyền OAuth
  `drive.file` ngoại tuyến cho ứng dụng Google riêng. Ứng dụng phải được cấp
  quyền vào thư mục backup trong My Drive qua Google Picker hoặc tạo thư mục
  bằng chính OAuth client đó. Kết nối Drive của Codex phục vụ thao tác trong
  phiên Codex; workflow cần refresh token riêng để chạy theo lịch.
- Đặt `NTK_DRIVE_FOLDER_ID` và public key `NTK_BACKUP_AGE_RECIPIENT` trong
  variables. Đặt `NTK_GOOGLE_CLIENT_ID`, `NTK_GOOGLE_CLIENT_SECRET`,
  `NTK_GOOGLE_REFRESH_TOKEN` và `NTK_BACKUP_DATABASE_URL` trong secrets.
  Database URL là kết nối trực tiếp của login role thành viên `ntk_backup`.
  Chủ hệ thống giữ private key Age ở nơi riêng. Bật `NTK_BACKUP_ENABLED=true`
  sau khi xác minh quyền upload, download và khôi phục.
- Lịch **02:17** tạo bản sao mỗi ngày. Lịch **03:30**, giờ Việt Nam, kiểm tra
  bản sao hôm đó. Workflow báo lỗi nếu bản sao thiếu hoặc sai checksum và
  giữ 30 bản sau lần upload được xác minh.
- Để thử phục hồi, chuẩn bị database `chitieu_restore_*` trên nhánh riêng
  bằng `setup.ts`. Đặt `NTK_RESTORE_DATABASE_URL` rồi chạy
  `node --import tsx scripts/neon/restore.ts archive.dump.age sha256 age-identity-file`.
  Đối chiếu dữ liệu và thử đăng nhập trước khi mở môi trường phục hồi. Diễn tập
  mỗi tháng và ghi lại độ trễ bản sao, thời gian phục hồi và kết quả.
