import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { usesCloudBackend } from '../lib/cloudBackend';
import { exportDraftRecovery, importDraftRecovery } from '../lib/draftRecovery';
import { supabase } from '../lib/supabase';

export function RecoverDrafts() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const [passphrase, setPassphrase] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const inputClass = 'block w-full rounded-lg border border-gray-300 bg-transparent p-3';

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || busy) return;
    setBusy(true);
    setStatus('');
    try {
      if (usesCloudBackend && file) {
        const result = await importDraftRecovery(user.id, passphrase, file);
        setStatus(`Đã đưa ${result.imported} bản nháp và ${result.discards} dấu hủy vào danh sách chờ đồng bộ.`);
      } else if (!usesCloudBackend) {
        const { data, error } = await supabase.auth.getUser();
        if (error || data.user?.id !== user.id) throw new Error('Account verification failed');
        const archive = await exportDraftRecovery(user.id, passphrase);
        const url = URL.createObjectURL(archive);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'chitieu-ntk-ban-nhap.ntk';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        setStatus('Đã tạo tệp mã hóa. Dùng tệp và mật khẩu này để lấy lại bản nháp trên địa chỉ mới.');
      }
      setPassphrase('');
    } catch {
      setStatus('Không xử lý được bản nháp. Kiểm tra lại tài khoản, tệp và mật khẩu đã chọn.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="text-2xl font-bold">Khôi phục bản nháp</h1>
      <p>{usesCloudBackend ? 'Chọn tệp đã xuất từ địa chỉ cũ.' : 'Xuất bản nháp của tài khoản này trên trình duyệt hiện tại.'}</p>
      {loading && !user ? <p role="status">Đang kiểm tra phiên đăng nhập…</p> : !user ? (
        <Link to="/login" state={{ from: location }}>Đăng nhập để tiếp tục</Link>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          {usesCloudBackend && (
            <label className="block">Tệp bản nháp
              <input className={inputClass} type="file" accept=".ntk" required onChange={event => setFile(event.target.files?.[0])} />
            </label>
          )}
          <label className="block">{usesCloudBackend ? 'Mật khẩu của tệp' : 'Đặt mật khẩu cho tệp (ít nhất 12 ký tự)'}
            <input className={inputClass} type="password" required minLength={12} value={passphrase}
              autoComplete={usesCloudBackend ? 'current-password' : 'new-password'} onChange={event => setPassphrase(event.target.value)} />
          </label>
          <button className="rounded-lg bg-primary px-4 py-2 text-white" type="submit" disabled={busy}>
            {usesCloudBackend ? 'Nhập bản nháp' : 'Tải tệp đã mã hóa'}
          </button>
        </form>
      )}
      {status && <p role="status">{status}</p>}
      <Link to="/">Về trang chính</Link>
    </main>
  );
}
