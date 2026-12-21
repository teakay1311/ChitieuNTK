const { app, ipcMain, safeStorage } = require('electron');
const { readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const path = require('node:path');

function registerDesktopApi(origin, isAppUrl) {
  const sessionFile = path.join(app.getPath('userData'), 'cloud-session');
  let saved;
  if (safeStorage.isEncryptionAvailable()) {
    try { saved = safeStorage.decryptString(readFileSync(sessionFile)); } catch {}
  }

  function save(token) {
    saved = token;
    if (!token) rmSync(sessionFile, { force: true });
    else if (safeStorage.isEncryptionAvailable()) {
      const temporary = sessionFile + '.tmp';
      writeFileSync(temporary, safeStorage.encryptString(token), { mode: 0o600 });
      renameSync(temporary, sessionFile);
    }
  }

  ipcMain.handle('chitieu:api', async (event, input) => {
    if (!event.senderFrame || event.senderFrame.parent || !isAppUrl(event.senderFrame.url)) {
      throw new Error('Unauthorized renderer');
    }
    if (typeof input?.path !== 'string' || !input.path.startsWith('/api/')
      || !['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'].includes(input.method)) {
      throw new Error('Invalid API request');
    }
    const url = new URL(input.path, origin);
    if (url.origin !== origin || !/^\/api\/(auth|v1)\/[a-zA-Z0-9_/-]+$/.test(url.pathname)) {
      throw new Error('Invalid API route');
    }
    const requestToken = saved;
    const headers = new Headers({ Origin: 'app://chitieu', 'x-chitieu-desktop': '1' });
    for (const [name, value] of new Headers(input.headers)) {
      if (['accept', 'content-type', 'prefer'].includes(name)) headers.set(name, value);
    }
    if (requestToken) headers.set('authorization', 'Bearer ' + requestToken);
    const response = await fetch(url.href, {
      method: input.method, headers, redirect: 'error', credentials: 'omit',
      body: typeof input.body === 'string' ? input.body : undefined,
    });
    const authToken = response.headers.get('set-auth-token');
    const body = input.method === 'HEAD' || !response.body ? null : await response.text();
    if (response.ok && saved === requestToken && (
      url.pathname === '/api/auth/sign-out'
      || (url.pathname === '/api/auth/get-session' && body?.trim() === 'null')
    )) save(undefined);
    else if (response.ok && authToken && saved === requestToken) save(authToken);

    const exposedHeaders = Array.from(response.headers).filter(([name]) =>
      ['content-type', 'content-range', 'x-chitieu-mutation', 'x-chitieu-save-receipt'].includes(name));
    return {
      status: response.status, headers: exposedHeaders,
      body,
    };
  });
}

module.exports = { registerDesktopApi };
