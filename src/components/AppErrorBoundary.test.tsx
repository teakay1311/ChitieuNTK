import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from './AppErrorBoundary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.lang = 'vi';
});

describe('AppErrorBoundary', () => {
  it('keeps normal application content unchanged', () => {
    render(<AppErrorBoundary><p>Ứng dụng hoạt động</p></AppErrorBoundary>);
    expect(screen.getByText('Ứng dụng hoạt động')).toBeInTheDocument();
  });

  it('shows a recoverable fallback when a child render fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = () => { throw new Error('broken chunk'); };

    render(<AppErrorBoundary><Broken /></AppErrorBoundary>);

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tải lại' })).toBeInTheDocument();
  });

  it('uses the active document language in the fallback', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.documentElement.lang = 'en';
    const Broken = () => { throw new Error('broken chunk'); };

    render(<AppErrorBoundary><Broken /></AppErrorBoundary>);

    expect(screen.getByRole('heading', { name: 'Unable to load the application' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
});
