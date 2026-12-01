import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportDraftRecovery, importDraftRecovery } from './draftRecovery';
import { addOfflineExpenseDiscard, enqueueOfflineDrafts, getOfflineDrafts, getOfflineExpenseDiscards } from './offlineQueue';

describe('encrypted offline draft recovery', () => {
  const owner = 'fixture-owner';
  const passphrase = 'synthetic passphrase for testing';
  const draft = {
    id: 'fixture-draft', amount: 55000, date: '2026-12-01', timestamp: 1000,
    categoryId: 'fixture-category', note: 'synthetic test note',
  };

  beforeEach(() => {
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('crypto', webcrypto);
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses another account or password and imports valid files idempotently', async () => {
    enqueueOfflineDrafts(owner, [draft, { ...draft, id: 'cancelled' }]);
    addOfflineExpenseDiscard(owner, 'cancelled');
    const encrypted = await exportDraftRecovery(owner, passphrase);
    const file = new NodeFile([new Uint8Array(await encrypted.arrayBuffer())], 'backup.ntk') as unknown as File;
    localStorage.clear();
    await expect(importDraftRecovery('another-user', passphrase, file)).rejects.toThrow('account mismatch');
    await expect(importDraftRecovery(owner, 'incorrect fixture passphrase', file)).rejects.toThrow();
    expect(getOfflineDrafts(owner)).toEqual([]);
    await importDraftRecovery(owner, passphrase, file);
    await importDraftRecovery(owner, passphrase, file);
    expect(getOfflineDrafts(owner).map(item => item.id)).toEqual(['fixture-draft']);
    expect(getOfflineExpenseDiscards(owner).map(item => item.id)).toEqual(['cancelled']);
  });
});
