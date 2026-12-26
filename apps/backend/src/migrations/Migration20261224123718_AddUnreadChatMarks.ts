import { KnexMigration } from './knex-migration';

export class Migration20261224123718_AddUnreadChatMarks extends KnexMigration {
  override name = 'Migration20261224123718_AddUnreadChatMarks';

  compileSchemaUp(): void {
    const knex = this.getKnex();
    this.addKnex(
      knex.schema.createTable('unread_chat_marks', (table) => {
        table.increments('id').primary();
        table
          .integer('user_id')
          .unsigned()
          .notNullable()
          .references('id')
          .inTable('users')
          .onDelete('CASCADE');
        table
          .integer('room_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('rooms')
          .onDelete('CASCADE');
        table
          .integer('recipient_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('users')
          .onDelete('CASCADE');
        table.unique(['user_id', 'room_id']);
        table.unique(['user_id', 'recipient_id']);
        table.check(
          '(room_id is not null and recipient_id is null) or (room_id is null and recipient_id is not null)',
        );
      }),
    );
  }

  compileSchemaDown(): void {
    const knex = this.getKnex();
    this.addKnex(knex.schema.dropTableIfExists('unread_chat_marks'));
  }

  override async up(): Promise<void> {
    this.compileSchemaUp();
  }

  override async down(): Promise<void> {
    this.compileSchemaDown();
  }
}
