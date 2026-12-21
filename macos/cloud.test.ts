// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

it('passes receipt through the existing desktop bridge while keeping the token in main', async () => {
  let handler: any;
  const receipt = JSON.stringify({ v: 1, createdIds: [] });
  const fetch = vi.fn(async () => Response.json([], { headers: {
    'x-chitieu-save-receipt': receipt, 'x-chitieu-mutation': '1', 'set-auth-token': 'main-only-new-token',
  } }));
  const module = { exports: {} as any };
  runInNewContext(readFileSync(new URL('./cloud.cjs', import.meta.url), 'utf8'), {
    module, Headers, URL, fetch,
    require: (name: string) => {
      if (name === 'electron') return { app: { getPath: () => '/qa' }, ipcMain: { handle: (_: string, fn: any) => { handler = fn; } },
        safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'main-only-token', encryptString: () => 'encrypted' } };
      if (name === 'node:fs') return { readFileSync: () => 'encrypted', writeFileSync: vi.fn(), renameSync: vi.fn(), rmSync: vi.fn() };
      if (name === 'node:path') return { join: (...parts: string[]) => parts.join('/') };
      throw new Error(name);
    },
  });
  module.exports.registerDesktopApi('https://qa.example', (url: string) => url === 'app://chitieu/');
  const reply = await handler({ senderFrame: { parent: null, url: 'app://chitieu/' } }, {
    path: '/api/v1/rpc/save_expenses_v3', method: 'POST', body: '{}',
    headers: [['prefer', 'ntk-save-receipt=v1'], ['authorization', 'renderer-forgery']],
  });
  const request = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(new Headers(request[1].headers).get('prefer')).toBe('ntk-save-receipt=v1');
  expect(new Headers(request[1].headers).get('authorization')).toBe('Bearer main-only-token');
  expect(new Headers(reply.headers).get('x-chitieu-save-receipt')).toBe(receipt);
  expect(new Headers(reply.headers).has('set-auth-token')).toBe(false);
  expect(JSON.stringify(reply)).not.toContain('main-only');
});
