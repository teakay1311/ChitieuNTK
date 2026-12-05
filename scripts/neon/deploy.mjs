import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkDeploymentSchema } from './schema-preflight.mjs';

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
const dryRun = process.argv.includes('--dry-run');
if (!dryRun) {
  try {
    await checkDeploymentSchema(hyperdrive.find(item => item.binding === 'APP_DB').id);
    console.log(`[${target}] APP_DB target and schema verified.`);
  } catch (error) {
    console.error(`[${target}] APP_DB schema verification failed. ${error.message}`);
    process.exit(1);
  }
}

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

const deployEnv = { ...process.env };
delete deployEnv.NTK_NEON_API_KEY;
delete deployEnv.NTK_SCHEMA_CHECK_DATABASE_URL;
execFileSync('npm', ['run', 'build'], {
  stdio: 'inherit', env: { ...deployEnv, VITE_APP_URL: origin.origin },
});
execFileSync(path.resolve('node_modules/.bin/wrangler'), [
  'deploy', '--minify', '--config', config, ...(dryRun ? ['--dry-run'] : []),
], { stdio: 'inherit', env: deployEnv });
