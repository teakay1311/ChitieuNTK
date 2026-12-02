<p align="center">
  <img src="public/app-icon.svg" alt="Logo Chi Tiêu NTK" width="88" height="88">
</p>

# Chi Tiêu NTK

Chi Tiêu NTK là ứng dụng quản lý chi tiêu cá nhân. Bạn có thể ghi lại từng khoản chi, đặt ngân sách tháng và xem tiền của mình đã đi đâu theo thời gian hoặc danh mục.

[Mở ứng dụng web](https://chitieu-ntk.teakay1311.workers.dev/) · [Tải bản cài đặt macOS](https://github.com/teakay1311/ChitieuNTK/releases/latest)

## Giao diện ứng dụng

![Trang tổng quan Chi Tiêu NTK với ô ghi chép nhanh, ngân sách tháng và giao dịch gần đây](docs/images/dashboard.png)

*Ảnh chụp giao diện với dữ liệu minh họa.*

## Bạn có thể làm gì?

- **Ghi chép nhanh.** Nhập số tiền như `50k`, chọn danh mục, ngày và ghi chú. Bạn cũng có thể lập danh sách rồi lưu nhiều khoản một lần.
- **Theo dõi ngân sách tháng.** Xem tổng đã chi, số tiền còn lại và các danh mục chi nhiều nhất ngay trên trang tổng quan.
- **Xem báo cáo và so sánh.** Lọc giao dịch theo thời gian hoặc danh mục, xem biểu đồ và so mức chi giữa hai kỳ.
- **Quản lý giao dịch và danh mục.** Tìm theo ghi chú hoặc số tiền, tạo danh mục riêng, sửa giao dịch và khôi phục khoản đã đưa vào thùng rác.
- **Dùng dữ liệu trên nhiều thiết bị.** Đăng nhập cùng một tài khoản trên web hoặc macOS. Khi mất kết nối trong lúc ghi, ứng dụng có thể lưu bản nháp để đồng bộ lại. Bạn có thể nhập hoặc xuất giao dịch dưới dạng CSV trong Cài đặt.

## Bắt đầu

1. **Trên web**, mở ứng dụng, đăng ký bằng email và xác nhận qua thư trước khi đăng nhập.
2. **Trên máy Mac dùng chip Apple (Apple Silicon)**, tải tệp `.dmg` từ GitHub Releases, mở tệp và kéo **Chi Tiêu NTK** vào thư mục Applications. Đăng nhập bằng cùng tài khoản bạn dùng trên web.
3. **Ghi khoản chi đầu tiên** trong mục **Ghi chép nhanh**. Đặt ngân sách trong **Cài đặt** nếu bạn muốn theo dõi số tiền còn lại mỗi tháng.

## Dành cho người phát triển

Giao diện dùng React, TypeScript và Vite. Bản macOS dùng Electron. Web và API production chạy trên Cloudflare Workers, dữ liệu lưu trong PostgreSQL trên Neon.

Với Node.js 22, chạy các lệnh sau để cài phụ thuộc, kiểm tra kiểu dữ liệu, chạy kiểm thử và dựng giao diện:

```bash
npm ci
npm run lint
npm test
npm run build
```

Xem hướng dẫn cấu hình môi trường, triển khai, đóng gói macOS và sao lưu trong [tài liệu vận hành Cloudflare và Neon](docs/cloudflare-neon-runbook.md).

## Giấy phép

Chi Tiêu NTK sử dụng [giấy phép Apache 2.0](LICENSE). Các thư viện đi kèm giữ giấy phép riêng.
