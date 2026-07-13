import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('production bootstrap configuration', () => {
  it('keeps application routes in the SPA without rewriting asset requests', () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'));
    const rewrite = config.rewrites[0];
    const source = new RegExp(`^${rewrite.source}$`);

    expect(rewrite.destination).toBe('/index.html');
    expect(source.test('/')).toBe(true);
    expect(source.test('/reports')).toBe(true);
    expect(source.test('/comparison')).toBe(true);
    expect(source.test('/settings')).toBe(true);
    expect(source.test('/assets/missing.js')).toBe(false);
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
