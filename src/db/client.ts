import { Platform } from 'react-native';
import { openDatabaseAsync } from 'expo-sqlite';
import { migrate, type Db } from './repo.ts';

let db: Promise<Db> | null = null;

// One connection for the app, migrated on first use.
export function getDb(): Promise<Db> {
  db ??= openDatabaseAsync('warrantly.db').then(async (conn) => {
    // One connection cannot nest transactions: a delete tapped while a sync is saving a mail would fail
    // with "cannot start a transaction within a transaction". So transactions wait for each other.
    let queue: Promise<unknown> = Promise.resolve();
    let snapshot: Promise<void> | undefined;
    // Do not admit ordinary edits into a restore transaction. Use tx for all reads
    // and writes inside a snapshot, then release any waiting app queries.
    async function afterSnapshot<T>(operation: () => Promise<T>): Promise<T> {
      while (snapshot) await snapshot;
      return operation();
    }
    const serial: Db = {
      execAsync: (sql) => afterSnapshot(() => conn.execAsync(sql)),
      runAsync: (sql, params) => afterSnapshot(() => conn.runAsync(sql, params)),
      getAllAsync: (sql, params) => afterSnapshot(() => conn.getAllAsync(sql, params)),
      getFirstAsync: (sql, params) => afterSnapshot(() => conn.getFirstAsync(sql, params)),
      withTransactionAsync(task) {
        const run = queue.then(() => conn.withTransactionAsync(task));
        queue = run.catch(() => {});
        return run;
      },
    };
    if (Platform.OS !== 'web') serial.isolatedTransaction = (task) => {
      const run = queue.then(async () => {
        let resume!: () => void;
        snapshot = new Promise<void>(resolve => { resume = resolve; });
        try {
          await conn.withExclusiveTransactionAsync(async tx => {
            await task({
              execAsync: sql => tx.execAsync(sql),
              runAsync: (sql, params) => tx.runAsync(sql, params),
              getAllAsync: (sql, params) => tx.getAllAsync(sql, params),
              getFirstAsync: (sql, params) => tx.getFirstAsync(sql, params),
              withTransactionAsync: inner => inner(),
            });
          });
        } finally {
          snapshot = undefined;
          resume();
        }
      });
      queue = run.catch(() => {});
      return run;
    };
    await migrate(serial);
    return serial;
  });
  return db;
}
