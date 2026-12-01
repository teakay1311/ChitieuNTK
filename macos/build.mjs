import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';
import { packager } from '@electron/packager';
import { build as buildWeb, loadEnv } from 'vite';

function httpsUrl(value, name) {
  const url = URL.canParse(value) && new URL(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.origin !== url.href.slice(0, -1)) {
    throw new Error(`${name} must be an HTTPS origin, such as https://example.com.`);
  }
  return url;
}

function isPublicKey(key, projectUrl) {
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url'));
    return claims.role === 'anon' && projectUrl.hostname === `${claims.ref}.supabase.co`;
  } catch {
    return false;
  }
}

function writeDependencyNotices() {
  const directories = execFileSync(process.execPath, [process.env.npm_execpath, 'ls', '--all', '--omit=dev', '--parseable'], {
    encoding: 'utf8',
  }).trim().split('\n').slice(1);
  directories.push(path.resolve('node_modules/vite'));

  const notices = new Set();
  for (const directory of directories.sort()) {
    const { name, version } = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
    for (const file of readdirSync(directory, { withFileTypes: true })) {
      if (!file.isFile() || !/^(license|licence|notice|copying)([._-]|$)/i.test(file.name)) continue;
      notices.add(`${name}@${version} — ${file.name}\n\n${readFileSync(path.join(directory, file.name), 'utf8').trim()}`);
    }
  }
  writeFileSync('dist/THIRD-PARTY-LICENSES.txt', `${[...notices].join('\n\n---\n\n')}\n`);
}

if (process.platform !== 'darwin') throw new Error('The desktop installer must be built on macOS.');
const env = loadEnv('production', process.cwd());
const cloudBuild = env.VITE_BACKEND === 'cloudflare';
const webUrl = httpsUrl(env.VITE_APP_URL, 'VITE_APP_URL');
const projectUrl = cloudBuild ? null : httpsUrl(env.VITE_SUPABASE_URL, 'VITE_SUPABASE_URL');
if (projectUrl && !isPublicKey(env.VITE_SUPABASE_ANON_KEY, projectUrl)) {
  throw new Error('VITE_SUPABASE_ANON_KEY must be a public anon or publishable key.');
}

await buildWeb();

const html = readFileSync('dist/index.html', 'utf8');
const scriptHashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
  .map(([, source]) => source)
  .filter((source) => source.trim())
  .map((source) => `'sha256-${createHash('sha256').update(source).digest('base64')}'`);
if (cloudBuild) writeFileSync('dist/desktop-api-origin.txt', webUrl.origin);
const connectSources = projectUrl ? ' ' + projectUrl.origin + ' wss://' + projectUrl.host : '';
writeFileSync('dist/desktop-csp.txt', [
  "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'",
  ["script-src 'self'", ...scriptHashes].join(' '),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:", "font-src 'self' data: https:",
  `connect-src 'self'${connectSources}`, "worker-src 'self' blob:",
].join('; '));
writeDependencyNotices();

const { name, version, license, main, devDependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const productName = 'Chi Tiêu NTK';
mkdirSync('release', { recursive: true });
const work = mkdtempSync(path.resolve('release/.build-'));
try {
  const source = path.join(work, 'source');
  mkdirSync(path.join(source, 'macos'), { recursive: true });
  writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name, version, license, main }));
  for (const filename of [main, 'macos/cloud.cjs', 'macos/preload.cjs']) {
    cpSync(filename, path.join(source, filename));
  }
  cpSync('LICENSE', path.join(source, 'LICENSE'));
  cpSync('dist', path.join(source, 'dist'), { recursive: true });

  const icon = path.join(work, 'AppIcon.icns');
  execFileSync('qlmanage', ['-t', '-s', '512', '-o', work, 'public/app-icon.svg']);
  execFileSync('sips', ['-s', 'format', 'icns', path.join(work, 'app-icon.svg.png'), '--out', icon]);

  const [appFolder] = await packager({
    dir: source,
    out: work,
    name: productName,
    arch: 'arm64',
    platform: 'darwin',
    electronVersion: devDependencies.electron,
    appBundleId: 'com.teakay1311.chitieuntk',
    appCategoryType: 'public.app-category.finance',
    icon,
    asar: true,
    osxSign: { identity: '-', identityValidation: false, hardenedRuntime: false, preAutoEntitlements: false },
    afterExtract: [({ buildPath }) => flipFuses(path.join(buildPath, 'Electron.app'), {
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    })],
  });

  symlinkSync('/Applications', path.join(appFolder, 'Applications'));
  const channel = process.env.NTK_DMG_CHANNEL === 'staging' ? '-staging' : '';
  const installer = `ChitieuNTK-${version}-arm64${channel}.dmg`;
  const image = path.join(work, installer);
  execFileSync('hdiutil', ['create', '-volname', productName, '-srcfolder', appFolder, '-format', 'UDZO', image], { stdio: 'inherit' });
  renameSync(image, path.join('release', installer));
} finally {
  rmSync(work, { recursive: true, force: true });
}
