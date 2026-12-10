import { describe, expect, it } from 'vitest';
import { SCHEMA_ERROR } from './base.schemas';
import {
  messageDraftListSchema,
  messageDraftSchema,
  messageDraftUpsertSchema,
} from './message-draft.schemas';

describe('message draft schemas', () => {
  it('accepts one chat target and a nullable body', () => {
    const parsed = messageDraftSchema.safeParse({
      roomId: 4,
      recipientId: null,
      content: '<p>hi</p>',
      updatedAt: '2026-12-10T00:00:00.000Z',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.updatedAt).toBeInstanceOf(Date);
    }
  });

  it('rejects a draft aimed at both a room and a direct chat', () => {
    const parsed = messageDraftUpsertSchema.safeParse({
      roomId: 4,
      recipientId: 2,
      content: 'hi',
      baseUpdatedAt: null,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe(
        SCHEMA_ERROR.INVALID_CHAT_TARGET,
      );
    }
  });

  it('parses a list', () => {
    const parsed = messageDraftListSchema.safeParse([
      {
        roomId: null,
        recipientId: 3,
        content: null,
        updatedAt: null,
      },
    ]);
    expect(parsed.success).toBe(true);
  });
});
