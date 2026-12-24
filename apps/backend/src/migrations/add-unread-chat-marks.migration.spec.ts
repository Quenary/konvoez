import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MikroORM, type Options } from '@mikro-orm/core';

const { createMikroOrmConfig } = require('../mikro-orm.config') as {
  createMikroOrmConfig: () => Promise<Options>;
};

describe('Migration20261224123718_AddUnreadChatMarks', () => {
  let tmpDir: string;
  let orm: MikroORM;
  const masterKey = Buffer.alloc(32, 13).toString('base64');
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
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unread-marks-mig-'));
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

  it('creates unread_chat_marks and drops it on down', async () => {
    await orm.migrator.up({
      to: 'Migration20261222090000_AddPinnedChats',
    });
    await orm.migrator.up();

    const conn = orm.em.getConnection() as unknown as {
      getNativeClient: () => Promise<{
        prepare: (sql: string) => {
          all: () => Array<{ name: string }>;
        };
      }>;
    };
    const db = await conn.getNativeClient();
    const columns = db
      .prepare("pragma table_info('unread_chat_marks')")
      .all()
      .map((column) => column.name);
    expect(columns).toEqual(['id', 'user_id', 'room_id', 'recipient_id']);
    const indexes = db
      .prepare("pragma index_list('unread_chat_marks')")
      .all() as Array<{ name: string; unique: number }>;
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'unread_chat_marks_user_id_room_id_unique',
          unique: 1,
        }),
        expect.objectContaining({
          name: 'unread_chat_marks_user_id_recipient_id_unique',
          unique: 1,
        }),
      ]),
    );

    await orm.migrator.down({
      migrations: ['Migration20261224123718_AddUnreadChatMarks'],
    });
    const tables = db
      .prepare(
        "select name from sqlite_master where type = 'table' and name = 'unread_chat_marks'",
      )
      .all();
    expect(tables).toEqual([]);
  });
});
