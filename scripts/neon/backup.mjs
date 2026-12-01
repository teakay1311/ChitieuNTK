import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(name + ' is required');
  return value;
};
const folderId = required('NTK_DRIVE_FOLDER_ID');
if (!/^[a-zA-Z0-9_-]+$/.test(folderId)) throw new Error('Invalid Drive folder id');
const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  body: new URLSearchParams({
    client_id: required('NTK_GOOGLE_CLIENT_ID'),
    client_secret: required('NTK_GOOGLE_CLIENT_SECRET'),
    refresh_token: required('NTK_GOOGLE_REFRESH_TOKEN'),
    grant_type: 'refresh_token',
  }),
});
if (!tokenResponse.ok) throw new Error('Google OAuth failed (' + tokenResponse.status + ')');
const { access_token: token } = await tokenResponse.json();
if (!token) throw new Error('Google OAuth returned no access token');
const auth = { Authorization: 'Bearer ' + token };

const api = 'https://www.googleapis.com/drive/v3';
const fields = 'id,name,createdTime,size,sha256Checksum,appProperties';
const names = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const day = names.format(new Date());
const filename = 'chitieu-ntk-' + day + '.dump.age';
const managed = "appProperties has { key='managedBy' and value='chitieu-ntk-backup-v1' }";

async function json(url, init = {}) {
  const response = await fetch(url, { ...init, headers: { ...auth, ...init.headers } });
  if (!response.ok) throw new Error('Google Drive request failed (' + response.status + ')');
  return response.json();
}
async function list() {
  const files = [];
  let pageToken;
  do {
    const query = new URLSearchParams({
      q: "'" + folderId + "' in parents and trashed = false and " + managed,
      fields: 'nextPageToken,files(' + fields + ')', pageSize: '100', orderBy: 'createdTime desc',
    });
    if (pageToken) query.set('pageToken', pageToken);
    const response = await json(api + '/files?' + query);
    files.push(...response.files);
    pageToken = response.nextPageToken;
  } while (pageToken);
  return files;
}
async function hash(stream) {
  const digest = createHash('sha256');
  for await (const chunk of stream) digest.update(chunk);
  return digest.digest('hex');
}
async function verified(file) {
  if (!file?.appProperties?.sha256 || !file.size) return false;
  if (file.sha256Checksum) return file.sha256Checksum === file.appProperties.sha256;
  const response = await fetch(api + '/files/' + encodeURIComponent(file.id) + '?alt=media', { headers: auth });
  if (!response.ok || !response.body) throw new Error('Could not download the encrypted backup for verification');
  return await hash(response.body) === file.appProperties.sha256;
}

function wait(processHandle, label) {
  return new Promise((resolve, reject) => {
    processHandle.once('error', reject);
    processHandle.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(label + ' failed (' + code + ')'));
    });
  });
}

async function runBackup() {
  const files = await list();
  const previous = files.find(file => file.name === filename);
  if (previous) {
    if (!await verified(previous)) throw new Error('Daily Drive backup exists but failed checksum verification');
    console.log('Daily Drive backup verified for ' + day);
    return;
  }
  if (process.argv.includes('--check')) throw new Error('No verified Drive backup today');

  const temporary = await mkdtemp(path.join(tmpdir(), 'chitieu-backup-'));
  try {
    const archive = path.join(temporary, filename);
    const conn = new URL(required('NTK_BACKUP_DATABASE_URL'));
    if (conn.protocol !== 'postgresql:' || conn.hostname.includes('-pooler.')) throw new Error('Expected a direct PostgreSQL URL');
    const dump = spawn('pg_dump', [
      '-Fc', '--enable-row-security', '--no-owner', '--schema=public', '--schema=auth', '--schema=extensions',
      '--exclude-table=public.app_auth_sessions', '--exclude-table=public.app_auth_verifications',
      '--exclude-table=public.app_auth_rate_limits',
    ], {
      env: {
        ...process.env, PGHOST: conn.hostname, PGPORT: conn.port || '5432',
        PGDATABASE: decodeURIComponent(conn.pathname.slice(1)), PGUSER: decodeURIComponent(conn.username),
        PGPASSWORD: decodeURIComponent(conn.password), PGSSLMODE: 'verify-full', PGSSLROOTCERT: 'system',
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const encrypt = spawn('age', ['--recipient', required('NTK_BACKUP_AGE_RECIPIENT'), '--output', archive], {
      stdio: ['pipe', 'ignore', 'inherit'],
    });
    encrypt.stdin.on('error', () => dump.kill());
    dump.stdout.pipe(encrypt.stdin);
    const completed = await Promise.allSettled([wait(dump, 'PostgreSQL dump'), wait(encrypt, 'Backup encryption')]);
    for (const result of completed) if (result.status === 'rejected') throw result.reason;

    const sha256 = await hash(createReadStream(archive));
    const length = (await stat(archive)).size;
    const start = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields='
      + encodeURIComponent(fields), {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(length) },
      body: JSON.stringify({ name: filename, parents: [folderId], appProperties: { managedBy: 'chitieu-ntk-backup-v1', sha256 } }),
    });
    const uploadUrl = start.headers.get('location');
    if (!start.ok || !uploadUrl || new URL(uploadUrl).origin !== 'https://www.googleapis.com') throw new Error('Could not start Drive upload');
    const upload = await fetch(uploadUrl, {
      method: 'PUT', duplex: 'half', headers: { ...auth, 'Content-Length': String(length) },
      body: createReadStream(archive),
    });
    if (!upload.ok) throw new Error('Drive upload failed (' + upload.status + ')');
    const file = await upload.json();
    if (Number(file.size) !== length || !await verified(file)) throw new Error('Uploaded backup failed integrity verification');

    const managedFiles = await list();
    for (const stale of managedFiles.slice(30)) {
      await json(api + '/files/' + encodeURIComponent(stale.id), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
      });
    }
    console.log('Encrypted Drive backup verified for ' + day);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
await runBackup();
