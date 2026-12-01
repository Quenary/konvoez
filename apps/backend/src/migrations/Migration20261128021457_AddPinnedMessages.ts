import { EMessageKind, EPermission } from '@konvoez/shared';
import { KnexMigration } from './knex-migration';

interface IRoleRow {
  id: number;
  name: string;
  is_default: unknown;
  permissions: unknown;
}

function parsePermissions(raw: unknown): EPermission[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is EPermission => typeof item === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is EPermission => typeof item === 'string',
        );
      }
    } catch {
      return [];
    }
  }
  return [];
}

function toRoleRows(raw: unknown): IRoleRow[] {
  if (!Array.isArray(raw)) {
    throw new Error('Expected roles query to return rows');
  }
  return raw.map((item) => {
    if (typeof item !== 'object' || item === null) {
      throw new Error('Expected roles query to return rows');
    }
    const row = item as Record<string, unknown>;
    const id = row['id'];
    const name = row['name'];
    if (
      (typeof id !== 'number' && typeof id !== 'string') ||
      typeof name !== 'string'
    ) {
      throw new Error('Expected roles query to return id and name');
    }
    return {
      id: Number(id),
      name,
      is_default: row['is_default'],
      permissions: row['permissions'],
    };
  });
}

function shouldGrantPinPermission(
  row: IRoleRow,
  permissions: readonly EPermission[],
): boolean {
  return (
    Boolean(row.is_default) ||
    row.name === 'Admin' ||
    permissions.includes(EPermission.SEND_MESSAGES) ||
    permissions.includes(EPermission.MODERATE_MESSAGES)
  );
}

export class Migration20261128021457_AddPinnedMessages extends KnexMigration {
  override name = 'Migration20261128021457_AddPinnedMessages';

  compileSchemaUp(): void {
    const knex = this.getKnex();

    this.addKnex(
      knex.schema.alterTable('messages', (table) => {
        table.string('kind', 32).notNullable().defaultTo(EMessageKind.DEFAULT);
      }),
    );

    this.addKnex(
      knex.schema.createTable('pinned_messages', (table) => {
        table.increments('id').primary();
        table
          .binary('message_id', 16)
          .notNullable()
          .unique()
          .references('id')
          .inTable('messages')
          .onUpdate('CASCADE')
          .onDelete('CASCADE');
        table
          .integer('pinned_by_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('users')
          .onDelete('SET NULL')
          .index();
        table.dateTime('pinned_at').notNullable().defaultTo(knex.fn.now());
        table
          .integer('room_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('rooms')
          .onDelete('CASCADE');
        table
          .integer('user_low_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('users');
        table
          .integer('user_high_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('users');
        table.index(['room_id', 'message_id']);
        table.index(['user_low_id', 'user_high_id', 'message_id']);
        table.check(
          '(room_id is not null and user_low_id is null and user_high_id is null) or (room_id is null and user_low_id is not null and user_high_id is not null and user_low_id <= user_high_id)',
        );
      }),
    );
  }

  compileSchemaDown(): void {
    const knex = this.getKnex();
    this.addKnex(knex.schema.dropTableIfExists('pinned_messages'));
    this.addKnex(
      knex.raw('ALTER TABLE ?? DROP COLUMN ??', ['messages', 'kind']),
    );
  }

  override async up(): Promise<void> {
    this.compileSchemaUp();

    const knex = this.getKnex();
    const roles = toRoleRows(
      await this.execute('select id, name, is_default, permissions from roles'),
    );
    for (const role of roles) {
      const current = parsePermissions(role.permissions);
      if (
        shouldGrantPinPermission(role, current) &&
        !current.includes(EPermission.PIN_MESSAGES)
      ) {
        this.addKnex(
          knex('roles')
            .where({ id: role.id })
            .update({
              permissions: JSON.stringify([
                ...current,
                EPermission.PIN_MESSAGES,
              ]),
            }),
        );
      }
    }
  }

  override async down(): Promise<void> {
    const knex = this.getKnex();
    const roles = toRoleRows(
      await this.execute('select id, name, is_default, permissions from roles'),
    );
    for (const role of roles) {
      const current = parsePermissions(role.permissions);
      if (current.includes(EPermission.PIN_MESSAGES)) {
        this.addKnex(
          knex('roles')
            .where({ id: role.id })
            .update({
              permissions: JSON.stringify(
                current.filter((p) => p !== EPermission.PIN_MESSAGES),
              ),
            }),
        );
      }
    }

    this.compileSchemaDown();
  }
}
