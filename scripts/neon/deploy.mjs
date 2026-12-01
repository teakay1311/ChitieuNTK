import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const target = process.argv[2];
if (!['staging', 'production'].includes(target)) throw new Error('Specify staging or production.');
const origin = new URL(process.env.NTK_APP_URL);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw new Error('NTK_APP_URL must be an HTTPS origin.');
const ids = [['APP_DB', 'NTK_APP_HYPERDRIVE_ID'], ['AUTH_DB', 'NTK_AUTH_HYPERDRIVE_ID']];
if (target === 'production') ids.push(['MAINTENANCE_DB', 'NTK_MAINTENANCE_HYPERDRIVE_ID']);
const hyperdrive = ids.map(([binding, key]) => {
  const id = process.env[key];
  if (!/^[a-f0-9]{32}$/.test(id ?? '')) throw new Error('Missing or invalid ' + key);
  return { binding, id };
});
if (new Set(hyperdrive.map(item => item.id)).size !== hyperdrive.length) throw new Error('Use separate database roles.');
const maintenance = process.env.NTK_MAINTENANCE_MODE === 'off' ? 'off' : 'on';

const configuration = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
delete configuration.$schema;
delete configuration.env;
configuration.name = target === 'staging' ? 'chitieu-ntk-staging' : 'chitieu-ntk';
configuration.main = path.resolve(configuration.main);
configuration.assets.directory = path.resolve(configuration.assets.directory);
configuration.vars = { APP_URL: origin.origin, MAINTENANCE_MODE: maintenance, EMAIL_FROM: process.env.NTK_EMAIL_FROM || '' };
configuration.hyperdrive = hyperdrive;
configuration.keep_vars = true;
if (target === 'staging') configuration.triggers.crons = [];
mkdirSync('.wrangler', { recursive: true });
const config = '.wrangler/ntk-' + target + '.json';
writeFileSync(config, JSON.stringify(configuration, null, 2));

execFileSync('npm', ['run', 'build'], {
  stdio: 'inherit', env: { ...process.env, VITE_BACKEND: 'cloudflare', VITE_APP_URL: origin.origin },
});
execFileSync(path.resolve('node_modules/.bin/wrangler'), [
  'deploy', '--minify', '--config', config, ...(process.argv.includes('--dry-run') ? ['--dry-run'] : []),
], { stdio: 'inherit' });
