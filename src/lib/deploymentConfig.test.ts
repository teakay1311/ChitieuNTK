import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('production bootstrap configuration', () => {
  it('routes direct page requests through the Cloudflare Worker and keeps draft recovery available', () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), 'wrangler.jsonc'), 'utf8'));
    expect(config.assets).toMatchObject({
      directory: './dist',
      binding: 'ASSETS',
      not_found_handling: 'single-page-application',
      run_worker_first: true,
    });
    const router = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(router).toContain('path="/recover-drafts"');
    const cutover = readFileSync(resolve(process.cwd(), 'public/cutover.html'), 'utf8');
    expect(cutover).toContain('href="/recover-drafts">Nhập tệp bản nháp đã xuất</a>');
  });

  it('shows a native loading state before React mounts', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('role="status"');
    expect(html).toContain('Đang tải ứng dụng…');
    expect(html).toContain('Loading application…');
    expect(html).toContain("localStorage.getItem('app_lang')");
    expect(html).toContain("localStorage.getItem('vite-ui-theme')");
  });
});
