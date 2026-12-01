const { app, BrowserWindow, net, protocol, session } = require('electron');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const scheme = 'app';
const host = 'chitieu';
const appUrl = `${scheme}://${host}/`;
const dist = path.join(__dirname, '..', 'dist');
const cloudConfig = path.join(dist, 'desktop-api-origin.txt');

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

function isAppUrl(url) {
  const { protocol, host: urlHost, username, password } = new URL(url);
  return protocol === `${scheme}:` && urlHost === host && !username && !password;
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1200,
    height: 820,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: false,
      ...(existsSync(cloudConfig) ? { preload: path.join(__dirname, 'preload.cjs') } : {}),
    },
  });

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const restrictNavigation = (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  };
  window.webContents.on('will-navigate', restrictNavigation);
  window.webContents.on('will-redirect', restrictNavigation);
  window.loadURL(appUrl);
}

app.whenReady().then(() => {
  if (existsSync(cloudConfig)) {
    require('./cloud.cjs').registerDesktopApi(readFileSync(cloudConfig, 'utf8'), isAppUrl);
  }
  const policy = readFileSync(path.join(dist, 'desktop-csp.txt'), 'utf8');
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  protocol.handle(scheme, async (request) => {
    if (request.method !== 'GET' || !isAppUrl(request.url)) return new Response(null, { status: 404 });

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      return new Response(null, { status: 400 });
    }
    const requestedFile = path.resolve(dist, `.${pathname}`);
    if (requestedFile !== dist && !requestedFile.startsWith(`${dist}${path.sep}`)) {
      return new Response(null, { status: 404 });
    }

    // Routes handled by BrowserRouter need the same entry point after a reload.
    const file = path.extname(requestedFile) ? requestedFile : path.join(dist, 'index.html');
    let response;
    try {
      response = await net.fetch(pathToFileURL(file).href);
    } catch {
      return new Response(null, { status: 404 });
    }
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', policy);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    return new Response(response.body, { status: response.status, headers });
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
