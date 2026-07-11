import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { LanguageProvider } from '../contexts/LanguageContext';
import { ForgotPassword } from './ForgotPassword';
import { Login } from './Login';
import { Register } from './Register';

const renderAuthPage = (page: ReactNode) => render(
  <MemoryRouter>
    <LanguageProvider>{page}</LanguageProvider>
  </MemoryRouter>
);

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
});
