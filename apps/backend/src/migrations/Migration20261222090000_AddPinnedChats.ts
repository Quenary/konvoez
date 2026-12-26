import { KnexMigration } from './knex-migration';

export class Migration20261222090000_AddPinnedChats extends KnexMigration {
  override name = 'Migration20261222090000_AddPinnedChats';

  compileSchemaUp(): void {
    const knex = this.getKnex();
    this.addKnex(
      knex.schema.createTable('pinned_chats', (table) => {
        table.increments('id').primary();
        table
          .integer('user_id')
          .unsigned()
          .notNullable()
          .references('id')
          .inTable('users')
          .onDelete('CASCADE');
        table
          .integer('chat_user_id')
          .unsigned()
          .notNullable()
          .references('id')
          .inTable('users')
          .onDelete('CASCADE');
        table.integer('position').notNullable().defaultTo(0);
        table.unique(['user_id', 'chat_user_id']);
        table.index(['user_id', 'position']);
      }),
    );
  }

  compileSchemaDown(): void {
    const knex = this.getKnex();
    this.addKnex(knex.schema.dropTableIfExists('pinned_chats'));
  }

  override async up(): Promise<void> {
    this.compileSchemaUp();
  }

  override async down(): Promise<void> {
    this.compileSchemaDown();
  }
}
