# Chuyển Chi Tiêu NTK sang Cloudflare và Neon

Chi Tiêu NTK dùng Cloudflare Workers cho web và API, Better Auth cho tài khoản,
Neon PostgreSQL 17 tại Singapore cho dữ liệu, và GitHub Actions Artifacts cho bản sao mã hóa.
Staging dùng Worker `chitieu-ntk-staging` và database riêng, chỉ dùng dữ liệu giả lập.

## Môi trường và secrets

- Cài Node.js 22 và chạy `npm ci --include=optional`. CI kiểm thử ứng dụng và quy
  trình chuyển trên PostgreSQL 17. `VITE_APP_URL` là HTTPS origin của Worker đích.
  Migration nằm trong `db/migrations/`. Dùng `npm run test:db` với PostgreSQL 17
  loopback có extension pgTAP để chạy `db/tests/` trên một database tạm.
- Worker có các binding Hyperdrive `APP_DB`, `AUTH_DB` và, riêng production,
  `MAINTENANCE_DB`. Tắt cache cho tất cả. Dùng login role riêng có membership
  tương ứng `ntk_api`, `ntk_auth` và `ntk_maintenance`. Chạy
  `node --import tsx scripts/neon/setup.ts` với `NTK_TARGET_DATABASE_URL` của
  database trống để tạo schema và grants. Lưu `AUTH_SECRET` và
  `BREVO_API_KEY` dưới dạng Worker secrets. Xác minh địa chỉ gửi trong Brevo và
  đặt `EMAIL_FROM` bằng địa chỉ đó. Khi dùng hộp thư Gmail, Brevo có thể thay
  miền người gửi bằng miền của Brevo. Thử nhận và mở email xác nhận và đặt lại
  mật khẩu trên staging trước khi dùng cho production.
- Workflow **Deploy Cloudflare** dùng GitHub environment `staging` hoặc
  `production`. Cấu hình `CLOUDFLARE_API_TOKEN` trong secrets và
  `CLOUDFLARE_ACCOUNT_ID`, `NTK_APP_URL`, `NTK_APP_HYPERDRIVE_ID`,
  `NTK_AUTH_HYPERDRIVE_ID`, `NTK_EMAIL_FROM`, `NTK_NEON_PROJECT_ID` và
  `NTK_NEON_BRANCH_ID` trong variables. Production còn cần
  `NTK_MAINTENANCE_HYPERDRIVE_ID`. Token Cloudflare cần quyền đọc Hyperdrive
  của account chứa `APP_DB` bên cạnh quyền deploy Worker. Đặt
  `NTK_NEON_API_KEY` (giới hạn vào project tương ứng) và
  `NTK_SCHEMA_CHECK_DATABASE_URL` (URL PostgreSQL TLS của tài khoản chỉ đọc)
  trong secrets riêng của từng environment. Tài khoản này chỉ cần kết nối và
  đọc catalog PostgreSQL. Giữ `NTK_MAINTENANCE_MODE=on` tới khi nghiệm thu.
  Dùng environment protection trước khi cho workflow production chạy.
- Các lần deploy thật từ Actions và CLI đều đối chiếu origin của `APP_DB` với
  endpoint Neon trong nhánh đã khai báo, rồi so khớp bốn hàm trong catalog với
  hai migration `20261205010000` và `20261205020000`. Khi đích hoặc schema
  lệch, workflow dừng trước build và deploy. Xác minh đúng database trước khi
  xử lý migration thiếu bằng quy trình đã duyệt. Script deploy chỉ đọc
  catalog. `node scripts/neon/deploy.mjs staging --dry-run` dựng bản build và
  chạy Wrangler dry-run, bỏ qua bước đối chiếu đích từ xa.
- Build DMG staging bằng `VITE_APP_URL` trỏ tới Worker staging và
  `NTK_DMG_CHANNEL=staging npm run build:mac`. Mở DMG trên hồ sơ thử. Bản
  production dùng URL production khi build và bỏ biến kênh staging.

## Đăng nhập và kiểm thử local

1. Dùng PostgreSQL 17 loopback với database QA trống. Chạy
   `node --import tsx scripts/neon/setup.ts` với `NTK_TARGET_DATABASE_URL`
   của database QA. Dùng hai login role local có membership tương ứng
   `ntk_api` và `ntk_auth` và tài khoản thử đã xác minh email.
2. Tạo `.dev.vars` (đã được Git bỏ qua) theo mẫu dưới đây và dùng thông tin
   riêng của QA. Chạy `npm run build` nếu chưa có thư mục asset `dist`.

   ```dotenv
   APP_URL=http://127.0.0.1:3000
   AUTH_SECRET=<chuoi-ngau-nhien-it-nhat-32-ky-tu-chi-dung-local>
   LOCAL_APP_DB_URL=postgresql://qa_api:<mat-khau>@127.0.0.1:5432/chitieu_qa
   LOCAL_AUTH_DB_URL=postgresql://qa_auth:<mat-khau>@127.0.0.1:5432/chitieu_qa
   MAINTENANCE_MODE=off
   ```

3. Chạy `npm run dev:worker` và `npm run dev` trong hai terminal. Mở
   `http://127.0.0.1:3000`. Vite chuyển tiếp `/api/` tới Wrangler cổng
   8787. Trình duyệt dùng chính origin Vite cho phiên và link reset. Dùng tài
   khoản QA đã xác minh để thử đăng nhập. Các luồng gửi mail cần cấu hình
   Brevo riêng nếu muốn thử gửi thật.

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

- Workflow **Neon backup** chạy từ `main` trong environment `neon-backup`.
  Đặt public key `NTK_BACKUP_AGE_RECIPIENT` trong variables và kết nối trực tiếp
  của role thành viên `ntk_backup` trong secret `NTK_BACKUP_DATABASE_URL`.
  Giữ private key Age bên ngoài GitHub để giải mã khi khôi phục.
- Mỗi lần chạy tạo tệp `chitieu-ntk.dump.age` và `SHA256SUMS`. Workflow tải
  lên GitHub Actions Artifacts trong repo riêng tư, tải lại và kiểm tra
  checksum. Lịch **02:17** tạo bản hằng ngày. Lịch **03:30**, giờ Việt Nam,
  kiểm tra lại bản của ngày đó và báo lỗi nếu thiếu hoặc file sai checksum.
  Các artifact hết hạn sau 30 ngày. Giới hạn 10 MiB cho mỗi bản giúp giữ
  mức dùng dự kiến của backup khoảng 300 MiB, chia sẻ hạn mức với các repo khác.
- Trước khi bật lịch, chạy thủ công với `probe=true` để thử trên kết nối
  đã cấu hình. Artifact probe có tiền tố `chitieu-neon-probe-` và tồn tại một ngày.
  Khôi phục thử thành công rồi bật biến repo `NTK_BACKUP_ENABLED=true`.
  Để sao lưu thủ công bản theo ngày, chạy workflow với `probe=false`.
- Tải artifact từ trang kết quả workflow hoặc bằng
  `gh run download RUN_ID --name chitieu-neon-YYYY-MM-DD` (thay
  `RUN_ID` bằng ID lần chạy). Dùng checksum trong tệp `SHA256SUMS`.
- Để thử phục hồi, chuẩn bị database `chitieu_restore_*` trên nhánh riêng
  bằng `setup.ts`. Đặt `NTK_RESTORE_DATABASE_URL` rồi chạy
  `node --import tsx scripts/neon/restore.ts archive.dump.age sha256 age-identity-file`.
  Đối chiếu dữ liệu và thử đăng nhập trước khi mở môi trường phục hồi. Diễn tập
  mỗi tháng và ghi lại độ trễ bản sao, thời gian phục hồi và kết quả.
