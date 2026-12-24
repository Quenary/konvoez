import { describe, expect, it } from 'vitest';
import {
  unreadChatMarkListSchema,
  unreadChatMarkSchema,
  unreadChatMarksChangedSchema,
} from './unread-chat-mark.schemas';

describe('unread chat mark schemas', () => {
  it.each([
    { roomId: 4 },
    { recipientId: 7 },
    { roomId: 4, recipientId: null },
  ])('accepts a single chat target %j', (body) => {
    expect(unreadChatMarkSchema.safeParse(body).success).toBe(true);
  });

  it.each([
    {},
    { roomId: 4, recipientId: 7 },
    { roomId: 0 },
    { recipientId: -1 },
    { roomId: 1.5 },
  ])('rejects an invalid chat target %j', (body) => {
    expect(unreadChatMarkSchema.safeParse(body).success).toBe(false);
  });

  it('accepts a mark list and a change payload', () => {
    const marks = [{ roomId: 4 }, { recipientId: 7 }];
    expect(unreadChatMarkListSchema.safeParse(marks).success).toBe(true);
    expect(unreadChatMarksChangedSchema.safeParse([]).success).toBe(true);
    expect(unreadChatMarksChangedSchema.safeParse(marks).success).toBe(true);
  });
});
