import { describe, expect, it } from 'vitest';
import {
  pinChatSchema,
  pinnedChatsChangedSchema,
  pinnedChatsReorderSchema,
} from './pinned-chat.schemas';

describe('pinned chat schemas', () => {
  it('accepts a pin target', () => {
    expect(pinChatSchema.safeParse({ chatUserId: 4 }).success).toBe(true);
  });

  it.each([{ chatUserId: 0 }, { chatUserId: -1 }, { chatUserId: 1.5 }])(
    'rejects an invalid pin target $chatUserId',
    (body) => {
      expect(pinChatSchema.safeParse(body).success).toBe(false);
    },
  );

  it('accepts a unique reorder list', () => {
    expect(
      pinnedChatsReorderSchema.safeParse({ chatUserIds: [3, 1, 2] }).success,
    ).toBe(true);
  });

  it.each([{ chatUserIds: [] }, { chatUserIds: [1, 1] }, { chatUserIds: [0] }])(
    'rejects an invalid reorder list',
    (body) => {
      expect(pinnedChatsReorderSchema.safeParse(body).success).toBe(false);
    },
  );

  it('accepts a change payload', () => {
    expect(pinnedChatsChangedSchema.safeParse([3, 1]).success).toBe(true);
    expect(pinnedChatsChangedSchema.safeParse([]).success).toBe(true);
  });

  it.each([[0], [-1], [1.5]])(
    'rejects an invalid change payload %j',
    (chatUserIds) => {
      expect(pinnedChatsChangedSchema.safeParse(chatUserIds).success).toBe(
        false,
      );
    },
  );
});
