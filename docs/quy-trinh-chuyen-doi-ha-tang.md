# Quy trình chuyển đổi hạ tầng ứng dụng

Sao chép file này vào dự án cần chuyển và điền phiếu bên dưới. Quy trình áp dụng khi đổi nơi triển khai web hoặc API, cơ sở dữ liệu, xác thực, lưu tệp, email hoặc hệ thống sao lưu. Mỗi dịch vụ có thể được chuyển riêng nếu các phụ thuộc đã được kiểm kê.

**Bắt đầu trong 15 phút.** Điền tên dự án, xác định nơi đang nhận dữ liệu ghi và liệt kê các dịch vụ sẽ thay. Đặt thời gian bảo trì sau khi đã đo thời gian diễn tập. Lịch sao lưu và thời hạn cứu bản nháp có mốc nghiệm thu riêng.

## Phiếu chuyển đổi

| Mục | Điền cho dự án |
| --- | --- |
| Dự án và người phụ trách | `<tên dự án, người thực hiện, người duyệt chuyển và xóa>` |
| Dịch vụ nguồn và đích | `<tên, định danh tài nguyên, khu vực, gói, URL staging và production>` |
| Phạm vi | `<web/API, cơ sở dữ liệu, xác thực, tệp, email, tác vụ nền, ứng dụng cài đặt>` |
| Mục tiêu phục hồi | `<RPO (mức mất dữ liệu tối đa), RTO (thời gian phục hồi tối đa)>` |
| Lịch chuyển | `<múi giờ, thời gian dừng ghi tối đa, mốc khóa/mở ghi, hạn quay lui, thời hạn cứu bản nháp>` |
| Điều kiện chuyển | `<cách chuyển dữ liệu, ngưỡng lỗi/độ trễ, sai lệch dữ liệu cho phép, người có quyền dừng>` |
| Sao lưu | `<nơi lưu, lịch tạo, lịch kiểm tra, hạn lưu, người giữ khóa và người nhận cảnh báo>` |
| Bằng chứng | `<nơi lưu ID lần chạy, phiên bản, checksum, số liệu đối chiếu và xác nhận>` |

## 1. Kiểm kê nguồn và chuẩn bị đích

1. **Vẽ đường đi của dữ liệu.** Ghi web, API, ứng dụng cài đặt, worker, cron, webhook và tích hợp nào đang đọc hoặc ghi vào từng dịch vụ. Kiểm kê tên miền, DNS, TLS, URL OAuth, URL xác nhận và đặt lại mật khẩu. Tìm cả URL nhúng trong bản cài đặt và cấu hình của phiên bản cũ.
2. **Kiểm kê những gì cần giữ.** Ghi bảng, schema, extension, sequence, ràng buộc, quyền, RLS, dữ liệu xóa mềm, tài khoản và liên kết giữa các bản ghi. Lập danh sách riêng cho tệp đối tượng, job đang chờ, bản nháp ngoại tuyến và cấu hình do nhà cung cấp quản lý. Với mỗi mục, chốt cách chuyển, tái tạo hoặc lưu trữ và cách xác minh.
3. **Chốt cách chuyển tài khoản.** Kiểm tra khả năng giữ ID người dùng, mật khẩu băm, danh tính OAuth, trạng thái xác minh và MFA. Chỉ nhập mật khẩu băm nếu hệ đích hỗ trợ định dạng và việc chuyển được phép. Nếu thiếu khả năng tương thích, chuẩn bị luồng đặt lại mật khẩu hoặc liên kết lại tài khoản. Chốt trường hợp cần đăng nhập lại và kiểm tra quyền truy cập theo người dùng hoặc tổ chức.
4. **Dựng staging và production riêng.** Xác minh vùng dữ liệu, runtime, phiên bản cơ sở dữ liệu, phần mở rộng, kết nối và chi phí ở dung lượng dự kiến. Cài biến môi trường đúng đích, thông tin xác thực theo từng môi trường và vai trò riêng cho ứng dụng, deploy, sao lưu. Đặt secret ở kho bí mật hoặc CI. Chạy staging bằng dữ liệu giả lập hoặc dữ liệu đã khử nhận dạng được phép.

**Qua bước khi** mọi nguồn ghi và thành phần có dữ liệu đều có phương án chuyển cùng tiêu chí kiểm chứng, và staging đã kết nối đúng tài nguyên thử.

## 2. Sao lưu và diễn tập

1. **Tạo bản sao có thể phục hồi.** Xuất dữ liệu và schema theo phạm vi đã chốt. Xuất riêng tệp, cấu hình hoặc dữ liệu xác thực nếu công cụ sao lưu cơ sở dữ liệu không bao phủ chúng. Ghi thời điểm chụp, phiên bản, phạm vi, dung lượng và SHA-256. Mã hóa trước khi lưu từ xa, giữ khóa giải mã ở nơi riêng do người có trách nhiệm quản lý.
2. **Khôi phục một lần trong môi trường cô lập.** Tải lại từ chính nơi lưu, kiểm checksum, giải mã và khôi phục lên đích thử. Với PostgreSQL tương thích, có thể dùng `pg_dump` định dạng custom và `pg_restore`. Kiểm tra phiên bản công cụ, extension, schema, quyền và RLS. Với hệ quản trị khác hoặc schema đổi, dùng công cụ xuất–nhập và ánh xạ tương ứng. [PostgreSQL pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html) · [PostgreSQL pg_restore](https://www.postgresql.org/docs/current/app-pgrestore.html)
3. **So dữ liệu cùng mốc chụp.** Đối chiếu số dòng từng bảng quan trọng, khóa và liên kết, giá trị tổng hợp theo nhóm nghiệp vụ và dữ liệu xóa mềm. Với tệp, so số lượng, checksum, đường dẫn và quyền truy cập. Kiểm tra sequence sau khi nhập và thử ghi một bản ghi trên đích thử. Ghi mọi chênh lệch dự kiến do ánh xạ.
4. **Chạy một lượt staging.** Triển khai commit dự kiến, xác minh URL và binding, rồi dùng một tài khoản thử để kiểm đăng nhập, phân quyền, một luồng đọc/ghi chính và email thật nếu có. Nếu ứng dụng có bản cài đặt, thử nâng cấp và đồng bộ từ bản cũ. Đo thời gian sao lưu, chuyển và khôi phục để chốt cửa sổ bảo trì và ngưỡng quay lui.

**Qua bước khi** bản sao tải lại và khôi phục được, dữ liệu khớp tiêu chí, staging đạt và người duyệt đồng ý với thời gian chuyển.

### Chọn cách chuyển dữ liệu

| Cách chuyển | Điều kiện áp dụng |
| --- | --- |
| **Khóa ghi rồi xuất–nhập** | Dùng khi tổng thời gian khóa ghi, xuất, nhập, đối chiếu và phần thời gian dự phòng quay lui đều nằm trong cửa sổ bảo trì đã đo khi diễn tập. |
| **Đồng bộ trước, khóa ghi ngắn lúc chuyển** | Dùng khi xuất–nhập trong bảo trì vượt ngân sách dừng ghi và công cụ có thể chuyển đủ các ghi phát sinh trong phạm vi. Cần diễn tập khôi phục luồng đồng bộ, bắt kịp và đối chiếu trước khi đặt lịch. |

#### Nhánh dừng ghi ngắn

1. **Chọn cơ chế đồng bộ.** Dùng bản sao logic hoặc CDC (thu nhận thay đổi dữ liệu) được hỗ trợ, hoặc quy trình nhập tăng dần có nhật ký đủ cho thêm, sửa và xóa. Kiểm tra quyền, khóa nhận diện bản ghi, thứ tự giao dịch, cách xử lý xung đột và giới hạn lưu nhật ký. Lập phương án riêng cho DDL, sequence, xác thực, tệp và hàng đợi nếu công cụ bỏ sót các thành phần đó. Với PostgreSQL, kiểm tra đúng phiên bản và cấu hình publication, replica identity và sequence. [Sao chép logic PostgreSQL](https://www.postgresql.org/docs/current/logical-replication.html)
2. **Nạp từ mốc nhất quán.** Gắn ảnh chụp ban đầu với vị trí trong nhật ký thay đổi do công cụ cấp. Để nguồn tiếp tục nhận ghi và phát lại các thay đổi vào đích. Giữ ghi từ ứng dụng ở đích đóng. Diễn tập ngắt và nối lại, kiểm khả năng tiếp tục từ checkpoint và kiểm dữ liệu để phát hiện ghi trùng hoặc thiếu.
3. **Kiểm độ sẵn sàng trước giờ chuyển.** Ghi độ trễ, lỗi, backlog và dung lượng nhật ký còn lại. Chốt ngưỡng và thời gian ổn định theo số đo, ví dụ lag dưới 30 giây trong 10 phút trước khi khóa nếu phù hợp với cửa sổ. Sau khi khóa mọi nguồn ghi và xử lý giao dịch đang chạy, ghi checkpoint cuối và chờ đích xác nhận đã áp dụng tới đúng mốc đó. Đồng bộ phần còn lại như tệp hoặc job, cập nhật sequence nếu cần, rồi đối chiếu dữ liệu. Dừng luồng áp dụng từ nguồn tại mốc đã chốt trước khi mở ghi ở đích và giữ nhật ký cần để phục hồi.
4. **Dừng có kiểm soát nếu chưa bắt kịp.** Nếu mất checkpoint, sai dữ liệu hoặc sắp vượt hạn dừng ghi, giữ đích đóng ghi. Khi đích chưa nhận ghi, kiểm tra nguồn rồi mở lại nguồn và hẹn cửa sổ khác. Nếu đích đã nhận ghi, giữ chế độ một nơi ghi và dùng quy trình quay lui sau mốc mở đích ở bước 3. Nếu dự án yêu cầu zero downtime, cần phương án riêng cho mọi nguồn ghi và bằng chứng diễn tập đáp ứng yêu cầu đó.

## 3. Chuyển production và chuẩn bị quay lui

1. **Chốt mốc chuyển.** Thông báo thời gian bảo trì và hướng dẫn đồng bộ bản nháp. Ghi commit, phiên bản đang phục vụ, đường quay lui và người quyết định dừng. Chuẩn bị chuyển hướng URL cũ và cập nhật DNS, callback, webhook và bản cài đặt theo phạm vi. Nếu đổi DNS, điều chỉnh TTL trước đủ thời gian theo giá trị hiện tại.
2. **Khóa ghi nguồn và chuyển phần dữ liệu cuối.** Dừng ghi từ API, client cũ, webhook, worker và cron. Xử lý các giao dịch đang chạy. Nếu giữ trang cứu bản nháp, kiểm tra đường đọc và xác thực vẫn hoạt động. Tạo bản sao nguồn cuối có mã băm. Với nhánh dừng ghi ngắn, dùng bản nền đã kiểm chứng cùng phần nhật ký được lưu và diễn tập phục hồi tới checkpoint cuối nếu cách này đã được duyệt. Nhập bản cuối hoặc chờ đích xác nhận checkpoint, tùy phương án.
3. **Đối chiếu rồi mở đích.** Kiểm tra số liệu cùng mốc, cấu hình, điểm quay lui và quyền. Giữ nguồn khóa ghi trong thời gian DNS hoặc client còn trỏ về hệ cũ. Đổi lưu lượng, mở ghi đích và kích hoạt mỗi tác vụ nền ở một nơi. Với job hoặc webhook được gửi lại, đối chiếu ID và cơ chế chống xử lý trùng. Chạy một lượt production ngắn gồm đăng nhập, quyền truy cập và luồng chính. Với email giao dịch, nhận thư thật, mở link đúng origin, thử đặt lại mật khẩu và kiểm tra phiên cũ theo chính sách ứng dụng. Dùng tài khoản thử riêng và dọn đúng dữ liệu do lượt thử tạo.
4. **Quay lui theo trạng thái dữ liệu.** Nếu đích chưa nhận ghi và nguồn còn nhất quán, có thể đưa lưu lượng về nguồn rồi mở lại ghi sau khi xác minh. Nếu đích đã nhận ghi, ưu tiên quay lại phiên bản ứng dụng ổn định vẫn dùng cơ sở dữ liệu đích. Khi lỗi nằm ở dữ liệu, khóa ghi, chụp trạng thái đích, phục hồi vào môi trường riêng và đối soát các ghi phát sinh trước khi đổi lại kết nối.

**Qua bước khi** chỉ một hệ nhận ghi, luồng production đạt và có bằng chứng về phiên bản đang phục vụ, số liệu đối chiếu và thời điểm mở ghi.

### Bảng điều phối ngày chuyển

Điền người phụ trách và giờ cụ thể theo múi giờ đã chốt. `T0` là giờ khóa ghi nguồn. Trừ khoảng đệm cho quyết định khỏi thời gian dừng ghi tối đa. Khoảng đệm phải đủ cho phương án mất thời gian hơn giữa mở đích và mở lại nguồn theo kết quả diễn tập. Ví dụ với 20 phút dừng ghi tối đa, mở đích mất 3 phút và mở lại nguồn mất 5 phút, hạn quyết định là `T0 + 15 phút`.

| Mốc | Người thực hiện và việc cần làm | Bằng chứng cần có | Quyết định và người duyệt |
| --- | --- | --- | --- |
| `<trước T0>` | `<điều phối>` xác nhận phạm vi, phiên bản, backup, liên lạc và diễn tập | `<ID lần thử, thời gian phục hồi, kênh thông báo>` | `<người duyệt>` cho vào bảo trì khi đủ điều kiện |
| `<T0>` | `<chủ dữ liệu>` khóa toàn bộ nguồn ghi và ghi checkpoint | `<giờ khóa, kiểm thử ghi bị chặn, checkpoint cuối nếu có>` | `<chủ dữ liệu>` dừng nếu còn nguồn ghi chưa kiểm soát |
| `<hạn quyết định mở đích>` | `<chủ dữ liệu và deploy>` đối chiếu dữ liệu, cấu hình và điểm quay lui | `<số liệu cùng mốc, xác nhận đã bắt kịp, phiên bản>` | `<người duyệt>` mở đích nếu đạt, quay lui trước ghi đầu tiên nếu trễ hoặc sai |
| `<sau mở đích>` | `<người kiểm tra>` chạy một lượt production và ghi thời điểm nhận ghi đầu tiên | `<kết quả luồng chính, tỷ lệ lỗi, độ trễ và tình trạng hàng đợi>` | `<người trực>` giữ mở nếu đạt, xử lý theo nhánh sau khi đích đã nhận ghi nếu lỗi vượt ngưỡng |
| `<hết theo dõi sát>` | `<người vận hành>` bàn giao cảnh báo, lịch sao lưu và mốc cứu bản nháp | `<ID lần chạy, kênh cảnh báo, người tiếp nhận>` | `<người duyệt>` chuyển sang theo dõi vận hành khi đạt |

## 4. Nghiệm thu vận hành và đóng hệ cũ

1. **Kiểm chứng sao lưu tự động.** Đặt lịch tạo và lịch kiểm tra đọc lại theo RPO. Giới hạn chạy trùng, cảnh báo khi thiếu bản hoặc sai checksum, và kiểm tra hạn lưu so với dung lượng dự kiến. Ghi ID, nguồn kích hoạt, checksum và kết quả đọc lại trong ít nhất hai chu kỳ liên tiếp hoặc theo tiêu chí đã duyệt. Nếu trễ hạn, chạy tay để bảo vệ dữ liệu và theo dõi riêng lỗi lịch. Diễn tập phục hồi lại theo chu kỳ và khi thay đổi công cụ, quyền hoặc phạm vi dữ liệu.
2. **Chốt cứu dữ liệu ở hệ cũ.** Giữ lối xuất có xác thực trong thời hạn đã duyệt nếu người dùng còn bản nháp cục bộ. Thử xuất và nhập trên hai hệ bằng dữ liệu được phép. Xác nhận các thiết bị liên quan đã xử lý xong. Dùng mốc đã chốt cho từng dự án, ví dụ 14 ngày với ứng dụng có bản nháp ngoại tuyến.
3. **Duyệt xóa theo từng tài nguyên.** Đối chiếu đúng tên, định danh và tài khoản sở hữu. Xác nhận bản nguồn cuối và bản đích gần nhất còn tải, giải mã, khôi phục được theo bằng chứng đã lưu. Kiểm tra phụ thuộc cũ, lưu cấu hình cần cho dựng lại và xin duyệt riêng trước khi xóa vĩnh viễn. Nếu còn điều kiện chưa đạt, giữ hệ cũ ở trạng thái hạn chế ghi và tiếp tục theo dõi.
4. **Ghi kết quả và thu hồi quyền cũ.** Lưu thời điểm, người duyệt, xác nhận xóa của nhà cung cấp và các tài nguyên giữ lại. Thu hồi token và gỡ cron, webhook, DNS hoặc biến môi trường của nguồn khi các thành phần phụ thuộc đã ngừng dùng. Ghi nơi lưu backup, người giữ khóa và quy trình phục hồi độc lập.

**Hoàn tất khi** production đạt, lịch sao lưu đã được chứng minh, cửa sổ cứu dữ liệu đã đóng và trạng thái từng tài nguyên cũ được ghi rõ.

## Mẫu áp dụng cho Supabase và Vercel

| Thành phần | Cách áp dụng |
| --- | --- |
| **Vercel → Cloudflare** | Chọn Workers hoặc hình thức triển khai phù hợp sau khi kiểm SSR, API, thư viện Node, cron và giới hạn runtime. Dùng URL Cloudflare cấp sẵn nếu chưa có tên miền riêng và đăng ký đúng origin cho auth. Nếu dùng GitHub Actions cho Worker đã tạo, thử token giới hạn đúng Worker và lưu trong GitHub Environment tương ứng. [Vai trò Workers](https://developers.cloudflare.com/workers/authorization/workers/) |
| **Supabase PostgreSQL → Neon** | Kiểm tra phiên bản, extension, kết nối xuất–nhập và ánh xạ schema. Xử lý riêng Supabase Auth, Storage, Realtime, Edge Functions và API nếu ứng dụng dùng chúng. Sao lưu DB của Supabase chỉ chứa metadata của Storage, nên cần xuất đối tượng riêng. [Hướng dẫn nhập PostgreSQL từ Supabase](https://neon.com/docs/import/migrate-from-supabase) · [Phạm vi sao lưu Supabase](https://supabase.com/docs/guides/platform/backups) |
| **Email → Brevo** | Xác minh người gửi và cấu hình khóa riêng theo môi trường. Kiểm tra email xác nhận và đặt lại mật khẩu bằng hộp thư thử, đúng URL đích. [API email giao dịch Brevo](https://developers.brevo.com/reference/send-transac-email) |
| **Sao lưu → GitHub Actions Artifacts** | Dùng bản mã hóa trong repo riêng tư, lưu khóa giải mã ngoài GitHub và cấu hình hạn lưu theo gói. Tải lại và kiểm checksum. Kiểm lịch trên nhánh mặc định, trạng thái workflow, actor và hạn mức Actions khi thiếu lần chạy. Với yêu cầu lưu dài hơn hạn artifact, chọn thêm kho lưu phù hợp trước khi tắt hệ cũ. [Lịch GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [Tải lại artifact](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts) |

## Phiếu bằng chứng bàn giao

| Hạng mục | Ghi kết quả thực tế |
| --- | --- |
| Bản sao nguồn và đích | `<mốc chụp, phạm vi, ID, dung lượng, SHA-256, hạn lưu, kết quả khôi phục>` |
| Dữ liệu và luồng ứng dụng | `<bảng và chỉ số đã đối chiếu, chênh lệch được duyệt, đăng nhập, phân quyền, email>` |
| Triển khai và quay lui | `<commit, URL, ID lần chạy, phiên bản đang phục vụ, phiên bản quay lui, checkpoint cuối, mốc nhận ghi đầu tiên, quyết định tại từng mốc>` |
| Lịch vận hành | `<ID và kết quả từng chu kỳ, cảnh báo, người nhận và ngày diễn tập tiếp theo>` |
| Đóng hệ cũ | `<xác nhận bản nháp, trạng thái từng tài nguyên, người duyệt và thời điểm>` |

Chỉ ghi số liệu tổng hợp và liên kết bằng chứng trong phiếu. Lưu dữ liệu nguồn, mật khẩu, token và khóa riêng ở vị trí được cấp quyền.
