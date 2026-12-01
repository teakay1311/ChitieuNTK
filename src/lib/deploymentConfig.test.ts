import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('production bootstrap configuration', () => {
  it('directs Vercel traffic to Cloudflare and keeps legacy draft recovery available', () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'));
    const rewrite = config.rewrites[0];
    const source = new RegExp(`^${rewrite.source}$`);
    const landing = readFileSync(resolve(process.cwd(), 'public/cutover.html'), 'utf8');

    expect(config.redirects).toEqual([
      { source: '/', destination: '/cutover.html', permanent: false },
      {
        source: '/:page(reports|comparison|settings|register|forgot-password|reset-password)',
        destination: '/cutover.html', permanent: false,
      },
    ]);
    expect(rewrite.destination).toBe('/index.html');
    expect(source.test('/recover-drafts')).toBe(true);
    expect(source.test('/login')).toBe(true);
    expect(source.test('/cutover.html')).toBe(false);
    expect(source.test('/assets/missing.js')).toBe(false);
    expect(landing).toContain('href="https://chitieu-ntk.teakay1311.workers.dev/"');
    expect(landing).toContain('href="/recover-drafts"');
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
