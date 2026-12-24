import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MikroORM, type Options } from '@mikro-orm/core';

const { createMikroOrmConfig } = require('../mikro-orm.config') as {
  createMikroOrmConfig: () => Promise<Options>;
};

describe('Migration20261210013000_AddMessageDrafts', () => {
  let tmpDir: string;
  let orm: MikroORM;
  const masterKey = Buffer.alloc(32, 11).toString('base64');
  const envKeys = [
    'DB_ENGINE',
    'DB_NAME',
    'VAPID_FILE_DIR',
    'MASTER_KEY',
  ] as const;
  let savedEnv: Record<string, string | undefined>;

  beforeEach(async () => {
    savedEnv = Object.fromEntries(
      envKeys.map((key) => [key, process.env[key]]),
    );
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-mig-'));
    process.env['DB_ENGINE'] = 'sqlite';
    process.env['DB_NAME'] = path.join(tmpDir, 'db.sqlite');
    process.env['VAPID_FILE_DIR'] = tmpDir;
    process.env['MASTER_KEY'] = masterKey;
    orm = await MikroORM.init(await createMikroOrmConfig());
  });

  afterEach(async () => {
    if (orm) {
      await orm.close(true);
    }
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates message_drafts and drops it on down', async () => {
    await orm.migrator.up({
      to: 'Migration20261128021457_AddPinnedMessages',
    });
    await orm.migrator.up({
      to: 'Migration20261210013000_AddMessageDrafts',
    });

    const conn = orm.em.getConnection() as unknown as {
      getNativeClient: () => Promise<{
        prepare: (sql: string) => {
          all: () => Array<{ name: string }>;
        };
      }>;
    };
    const db = await conn.getNativeClient();
    const columns = db
      .prepare("pragma table_info('message_drafts')")
      .all()
      .map((column) => column.name);
    expect(columns).toEqual([
      'id',
      'user_id',
      'room_id',
      'recipient_id',
      'content',
      'updated_at',
    ]);

    await orm.migrator.down({
      migrations: ['Migration20261210013000_AddMessageDrafts'],
    });
    const tables = db
      .prepare(
        "select name from sqlite_master where type = 'table' and name = 'message_drafts'",
      )
      .all();
    expect(tables).toEqual([]);
  });
});
