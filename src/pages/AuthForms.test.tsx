import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../contexts/LanguageContext';
import { ForgotPassword } from './ForgotPassword';
import { Login } from './Login';
import { Register } from './Register';

const authMocks = vi.hoisted(() => ({
  signInWithEmail: vi.fn(),
  signInDemo: vi.fn(),
  signUpWithEmail: vi.fn(),
  sendPasswordReset: vi.fn(),
}));

vi.mock('../lib/supabase', () => authMocks);

const renderAuthPage = (page: ReactNode) => render(
  <MemoryRouter>
    <LanguageProvider>{page}</LanguageProvider>
  </MemoryRouter>
);

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(cleanup);

describe('auth form accessibility', () => {
  it('associates login labels with their inputs', () => {
    renderAuthPage(<Login />);
    expect(screen.getByLabelText('Địa chỉ Email')).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByLabelText('Mật khẩu')).toHaveAttribute('autocomplete', 'current-password');
  });

  it('associates registration labels with their inputs', () => {
    renderAuthPage(<Register />);
    expect(screen.getByLabelText('Địa chỉ Email')).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByLabelText('Mật khẩu')).toHaveAttribute('autocomplete', 'new-password');
  });

  it('associates the reset-request label with its input', () => {
    renderAuthPage(<ForgotPassword />);
    expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'email');
  });

  it('starts an isolated anonymous demo instead of creating an email account', async () => {
    authMocks.signInDemo.mockRejectedValueOnce({ code: 'anonymous_provider_disabled', message: 'Anonymous sign-ins are disabled' });
    renderAuthPage(<Login />);

    fireEvent.click(screen.getByRole('button', { name: 'Dùng thử tài khoản Demo' }));

    await waitFor(() => expect(authMocks.signInDemo).toHaveBeenCalledTimes(1));
    expect(authMocks.signInWithEmail).not.toHaveBeenCalled();
    expect(authMocks.signUpWithEmail).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Chế độ demo chưa được bật trong Supabase.');
  });

  it('does not reveal an existing email through the obfuscated signup response', async () => {
    authMocks.signUpWithEmail.mockResolvedValueOnce({
      user: { identities: [] },
      session: null,
    });
    renderAuthPage(<Register />);

    fireEvent.change(screen.getByLabelText('Địa chỉ Email'), { target: { value: 'existing@example.com' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Tài khoản đã được tạo. Vui lòng kiểm tra email');
    expect(screen.queryByText('Email này đã được sử dụng.')).not.toBeInTheDocument();
  });

  it('does not reveal an existing email through an explicit duplicate error', async () => {
    authMocks.signUpWithEmail.mockRejectedValueOnce({
      code: 'user_already_exists',
      message: 'User already registered',
    });
    renderAuthPage(<Register />);

    fireEvent.change(screen.getByLabelText('Địa chỉ Email'), { target: { value: 'existing@example.com' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Tài khoản đã được tạo. Vui lòng kiểm tra email');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
