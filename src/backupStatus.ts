import { hasBackupPassword } from '@/backup';
import type { BackupInterval } from '@/backup/format.ts';
import { backupHealth, type BackupHealth } from '@/backupHealth';
import { getDb } from '@/db/client';
import { pendingBackup } from '@/db/features.ts';
import { getSetting } from '@/settings';

// The stored backup facts read into one state (src/backupHealth.ts).
export async function readBackupHealth(): Promise<BackupHealth> {
  // A list verified in one account must never make a different account look current.
  const verified = !!getSetting('backup_account') && getSetting('verified_account') === getSetting('backup_account');
  return backupHealth({
    enabled: getSetting('backup_enabled') === '1',
    hasPassword: hasBackupPassword(),
    lastAt: verified ? getSetting('last_backup_at') || null : null,
    error: getSetting('last_backup_error') || null,
    errorAt: getSetting('last_backup_error_at') || null,
    interval: (getSetting('backup_interval') as BackupInterval) ?? 'weekly',
    pending: await pendingBackup(await getDb()),
  });
}
