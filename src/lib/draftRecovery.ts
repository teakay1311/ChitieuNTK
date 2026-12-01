import { getOfflineDrafts, getOfflineExpenseDiscards, mergeRecoveredDrafts } from './offlineQueue';

const marker = new TextEncoder().encode('ChitieuNTK-drafts-v1');
const maxBytes = 10 * 1024 * 1024;

async function keyFor(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  const raw = new TextEncoder().encode(passphrase);
  const material = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function exportDraftRecovery(userId: string, passphrase: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = JSON.stringify({ userId, drafts: getOfflineDrafts(userId), discards: getOfflineExpenseDiscards(userId) });
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: marker },
    await keyFor(passphrase, salt), new TextEncoder().encode(plaintext),
  );
  return new Blob([marker, salt, iv, data], { type: 'application/octet-stream' });
}

export async function importDraftRecovery(userId: string, passphrase: string, file: File) {
  const prefix = marker.length + 28;
  if (file.size <= prefix || file.size > maxBytes) throw new Error('Invalid backup size.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!marker.every((byte, index) => bytes[index] === byte)) throw new Error('Invalid backup format.');
  const salt = bytes.slice(marker.length, marker.length + 16);
  const iv = bytes.slice(marker.length + 16, prefix);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: marker },
    await keyFor(passphrase, salt), bytes.slice(prefix),
  );
  const data = JSON.parse(new TextDecoder().decode(plaintext));
  if (!data || !Array.isArray(data.drafts) || !Array.isArray(data.discards)) throw new Error('Invalid backup content.');
  return mergeRecoveredDrafts(userId, data);
}
