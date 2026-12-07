import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_FORMAT_VERSION, validateDatabaseBackupPayload } from './backupSchema';
import { createSeedDatabase } from './seed';

describe('validateDatabaseBackupPayload', () => {
  it('accepts a valid versioned database backup snapshot', async () => {
    const db = await createSeedDatabase();
    const payload = {
      meta: {
        version: BACKUP_FORMAT_VERSION,
        exportedAt: new Date().toISOString(),
        exportedBy: {
          id: 'u-superadmin',
          email: 'superadmin@scit.edu.ph',
          fullName: 'Institutional Super Admin',
        },
      },
      data: db,
    };

    const result = validateDatabaseBackupPayload(payload);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.meta.version, '1.0');
      assert.equal(result.value.data.users.length, db.users.length);
    }
  });

  it('rejects unsupported backup versions', async () => {
    const db = await createSeedDatabase();
    const result = validateDatabaseBackupPayload({
      meta: {
        version: '2.0',
        exportedAt: new Date().toISOString(),
      },
      data: db,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /meta\.version/);
    }
  });

  it('rejects missing required collection arrays', async () => {
    const db = await createSeedDatabase();
    const { grades: _omitted, ...incompleteData } = db;
    const result = validateDatabaseBackupPayload({
      meta: {
        version: BACKUP_FORMAT_VERSION,
        exportedAt: new Date().toISOString(),
      },
      data: incompleteData,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /data\.grades/);
    }
  });

  it('rejects invalid nested field types such as non-email user entries', async () => {
    const db = await createSeedDatabase();
    const malformed = structuredClone(db);
    malformed.users[0].email = 'not-an-email';
    const result = validateDatabaseBackupPayload({
      meta: {
        version: BACKUP_FORMAT_VERSION,
        exportedAt: new Date().toISOString(),
      },
      data: malformed,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /data\.users\.0\.email/);
    }
  });
});
