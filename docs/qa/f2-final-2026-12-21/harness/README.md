# Local QA harness F2

Các file ở đây là bằng chứng kiểm thử, không được import vào Worker hoặc migration. Chỉ dùng dữ liệu giả trên PostgreSQL 17 loopback; không dùng connection string production.

1. Chuẩn bị PostgreSQL 17 QA tại `127.0.0.1:55469`, có pgTAP khi chạy `test:db`. `qa-server.ts` dùng mật khẩu admin giả chỉ cho container tạm; không dùng lại cho server thật.
2. Chép các script vào `/private/tmp/chitieu-f2-final-20261221`, liên kết `node_modules` của workspace và tạo `package.json` có `"type":"module"`. Các đường dẫn workspace/Playwright trong script là đường dẫn máy chạy bằng chứng.
3. Từ workspace đã build, chạy `node --import tsx /private/tmp/chitieu-f2-final-20261221/qa-server.ts`. Harness tạo database/roles/users riêng và fixture mode 0600; đợi `QA_READY`. SIGTERM đúng tiến trình sẽ dọn database/roles đó.
4. Chạy từng API/DB script tuần tự. `concurrency-matrix.mjs cross` chỉ chạy hai ca chéo phiên bản. `config-and-upgrade.mjs` chỉ đổi/khôi phục settings của role QA sinh bởi harness. `compatibility.mjs` chỉ thay definitions trong database QA rồi khôi phục bằng finally.
5. Hai browser scripts cần hai tài khoản QA sạch, không có expense: `clear-entry-fixed.mjs` dùng user 1; `post-undo-link.mjs` dùng user 0. Không chạy lặp browser để kiểm các tổ hợp API.

`query-trace-gates.jsonl` là trace lần server thứ nhất; `query-trace.jsonl` là trace server mới sau khi sửa instrumentation null JSONB. Đây là lỗi harness, không phải lỗi Worker. Fault hooks tạo PostgreSQL error thật hoặc mô phỏng mất ACK sau query thật, được đặt tên rõ `F2FAULT`, `F2COMMIT`, `F2BUDGET`.

Fixture có thông tin đăng nhập QA sinh ngẫu nhiên nên bị loại khỏi hồ sơ. Không đưa fixture, auth token hoặc connection URL sinh ngẫu nhiên vào repo. Các log PostgreSQL được trích phần liên quan để tránh ghi thừa dữ liệu auth.
