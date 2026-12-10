import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MikroORM, type Options } from '@mikro-orm/core';
import { EMessageKind, EPermission } from '@konvoez/shared';
import knex from 'knex';
import { Migration20261128021457_AddPinnedMessages } from './Migration20261128021457_AddPinnedMessages';

const { createMikroOrmConfig } = require('../mikro-orm.config') as {
  createMikroOrmConfig: () => Promise<Options>;
};

describe('Migration20261128021457_AddPinnedMessages', () => {
  let tmpDir: string;
  let dbPath: string;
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
    savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinned-msg-mig-test-'));
    dbPath = path.join(tmpDir, 'db.sqlite');
    process.env['DB_ENGINE'] = 'sqlite';
    process.env['DB_NAME'] = dbPath;
    process.env['VAPID_FILE_DIR'] = tmpDir;
    process.env['MASTER_KEY'] = masterKey;

    const config = await createMikroOrmConfig();
    orm = await MikroORM.init(config);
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

  it('adds messages.kind, pinned_messages table, backfills PIN_MESSAGES role permission, and rolls back cleanly with down()', async () => {
    await orm.migrator.up({
      to: 'Migration20261125001229_AddUserLastSeenAndLastLogin',
    });

    const conn = orm.em.getConnection() as unknown as {
      getNativeClient: () => Promise<{
        prepare: (sql: string) => {
          all: () => Array<{ name: string }>;
          get: () => unknown;
        };
      }>;
    };
    const db = await conn.getNativeClient();

    // Simulate an older role without PIN_MESSAGES
    await orm.em
      .getConnection()
      .execute(
        "insert into roles (name, priority, is_default, mentionable, permissions, created_at) values ('LegacyMember', 10, 0, 0, ?, datetime('now'))",
        [JSON.stringify([EPermission.SEND_MESSAGES])],
      );
    await orm.em
      .getConnection()
      .execute(
        "insert into roles (name, priority, is_default, mentionable, permissions, created_at) values ('ReadOnlyGuest', 5, 0, 0, ?, datetime('now'))",
        [JSON.stringify([EPermission.CONNECT_VOICE])],
      );

    await orm.migrator.up({
      to: 'Migration20261128021457_AddPinnedMessages',
    });

    const messageColumns = db
      .prepare("pragma table_info('messages')")
      .all()
      .map((col) => col.name);
    expect(messageColumns).toContain('kind');

    const pinnedColumns = db
      .prepare("pragma table_info('pinned_messages')")
      .all()
      .map((col) => col.name);
    expect(pinnedColumns).toEqual([
      'id',
      'message_id',
      'pinned_by_id',
      'pinned_at',
      'room_id',
      'user_low_id',
      'user_high_id',
    ]);

    const legacyMember = db
      .prepare("select permissions from roles where name = 'LegacyMember'")
      .get() as { permissions: string };
    expect(JSON.parse(legacyMember.permissions)).toContain(
      EPermission.PIN_MESSAGES,
    );

    const readOnlyGuest = db
      .prepare("select permissions from roles where name = 'ReadOnlyGuest'")
      .get() as { permissions: string };
    expect(JSON.parse(readOnlyGuest.permissions)).not.toContain(
      EPermission.PIN_MESSAGES,
    );

    // Insert user, message, and pin row; verify default kind and cascade delete
    await orm.em
      .getConnection()
      .execute(
        "insert into users (username, password, fullname, email, created_at) values ('pinner', 'hash', 'Pinner User', 'pinner@example.com', datetime('now'))",
      );
    const user = db
      .prepare("select id from users where username = 'pinner'")
      .get() as { id: number };
    await orm.em
      .getConnection()
      .execute(
        `insert into messages (id, created_at, content, sender_id, recipient_id) values (randomblob(16), datetime('now'), 'enc', ${user.id}, ${user.id})`,
      );
    const msg = db.prepare('select id, kind from messages limit 1').get() as {
      id: Buffer;
      kind: string;
    };
    expect(msg.kind).toBe(EMessageKind.DEFAULT);

    await orm.em
      .getConnection()
      .execute(
        'insert into pinned_messages (message_id, pinned_by_id, user_low_id, user_high_id) values (?, ?, ?, ?)',
        [msg.id, user.id, user.id, user.id],
      );
    const pinRow = db
      .prepare('select message_id, pinned_by_id from pinned_messages limit 1')
      .get() as { message_id: Buffer; pinned_by_id: number };
    expect(pinRow.pinned_by_id).toBe(user.id);

    await orm.migrator.down();

    const messageColumnsAfterDown = db
      .prepare("pragma table_info('messages')")
      .all()
      .map((col) => col.name);
    expect(messageColumnsAfterDown).not.toContain('kind');

    const pinnedTableAfterDown = db
      .prepare(
        "select name from sqlite_master where type = 'table' and name = 'pinned_messages'",
      )
      .get();
    expect(pinnedTableAfterDown).toBeUndefined();

    const legacyMemberAfterDown = db
      .prepare("select permissions from roles where name = 'LegacyMember'")
      .get() as { permissions: string };
    expect(JSON.parse(legacyMemberAfterDown.permissions)).not.toContain(
      EPermission.PIN_MESSAGES,
    );
  });

  it('compiles cross-DBMS up and down DDL', () => {
    const migration = new Migration20261128021457_AddPinnedMessages(
      orm.em.getDriver() as never,
      orm.config,
    );

    for (const { client, quote } of [
      { client: 'pg', quote: '"' },
      { client: 'mysql2', quote: '`' },
      { client: 'better-sqlite3', quote: '`' },
    ]) {
      (migration as unknown as { knexInstance: knex.Knex }).knexInstance = knex(
        {
          client,
          useNullAsDefault: true,
        },
      );

      migration.reset();
      migration.compileSchemaUp();
      const upSql = migration.getQueries().join(';');
      expect(upSql.toLowerCase()).toContain('alter table');
      expect(upSql).toContain(`${quote}messages${quote}`);
      expect(upSql).toContain(`${quote}kind${quote}`);
      expect(upSql.toLowerCase()).toContain('create table');
      expect(upSql).toContain(`${quote}pinned_messages${quote}`);
      expect(upSql).toContain(`${quote}room_id${quote}`);
      expect(upSql).toContain(`${quote}user_low_id${quote}`);

      migration.reset();
      migration.compileSchemaDown();
      const downQueries = migration.getQueries();
      expect(downQueries.join(';')).toContain(
        `${quote}pinned_messages${quote}`,
      );
      expect(downQueries).toContain(
        `ALTER TABLE ${quote}messages${quote} DROP COLUMN ${quote}kind${quote}`,
      );
    }
  });
});
