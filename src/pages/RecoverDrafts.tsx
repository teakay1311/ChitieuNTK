import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { importDraftRecovery } from '../lib/draftRecovery';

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
    if (!user || !file || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const result = await importDraftRecovery(user.id, passphrase, file);
      setStatus(`Đã đưa ${result.imported} bản nháp và ${result.discards} dấu hủy vào danh sách chờ đồng bộ.`);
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
      <p>Chọn tệp đã xuất từ địa chỉ cũ.</p>
      {loading && !user ? <p role="status">Đang kiểm tra phiên đăng nhập…</p> : !user ? (
        <Link className="block" to="/login" state={{ from: location }}>Đăng nhập để tiếp tục</Link>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <label className="block">Tệp bản nháp
            <input className={inputClass} type="file" accept=".ntk" required onChange={event => setFile(event.target.files?.[0])} />
          </label>
          <label className="block">Mật khẩu của tệp
            <input className={inputClass} type="password" required minLength={12} value={passphrase}
              autoComplete="current-password" onChange={event => setPassphrase(event.target.value)} />
          </label>
          <button className="rounded-lg bg-primary px-4 py-2 text-white" type="submit" disabled={busy}>
            Nhập bản nháp
          </button>
        </form>
      )}
      {status && <p role="status">{status}</p>}
      <Link className="block" to="/">Về trang chính</Link>
    </main>
  );
}
