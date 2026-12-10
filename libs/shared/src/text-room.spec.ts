import { describe, it, expect } from 'vitest';
import {
  assertExactlyOneChatTarget,
  canDeleteTextRoomMessage,
  canPinTextRoomMessage,
  isExactlyOneChatTarget,
} from './text-room';
import { EPermission } from './enums';

describe('canDeleteTextRoomMessage', () => {
  const roomMessage = {
    senderId: 10,
    recipientId: null,
    roomId: 1,
  };

  const directMessage = {
    senderId: 10,
    recipientId: 20,
    roomId: null,
  };

  it('allows message author to delete own message in room or direct', () => {
    expect(
      canDeleteTextRoomMessage(roomMessage, { id: 10, isOwner: false }),
    ).toBe(true);
    expect(
      canDeleteTextRoomMessage(directMessage, { id: 10, isOwner: false }),
    ).toBe(true);
  });

  it('allows owner to delete other user message in room', () => {
    expect(
      canDeleteTextRoomMessage(roomMessage, { id: 99, isOwner: true }),
    ).toBe(true);
  });

  it('allows user with MODERATE_MESSAGES permission to delete other user message in room', () => {
    expect(
      canDeleteTextRoomMessage(roomMessage, {
        id: 99,
        isOwner: false,
        permissions: [EPermission.MODERATE_MESSAGES],
      }),
    ).toBe(true);
  });

  it('denies user without MODERATE_MESSAGES permission from deleting other user message in room', () => {
    expect(
      canDeleteTextRoomMessage(roomMessage, {
        id: 99,
        isOwner: false,
        permissions: [EPermission.SEND_MESSAGES],
      }),
    ).toBe(false);
  });

  it('does not allow deleting other user message in direct chat even if owner or moderator', () => {
    expect(
      canDeleteTextRoomMessage(directMessage, {
        id: 99,
        isOwner: true,
        permissions: [EPermission.MODERATE_MESSAGES],
      }),
    ).toBe(false);
  });
});

describe('canPinTextRoomMessage', () => {
  const roomTarget = { recipientId: null, roomId: 1 };
  const directTarget = { recipientId: 20, roomId: null };

  it('denies unauthenticated users', () => {
    expect(canPinTextRoomMessage(roomTarget, null)).toBe(false);
    expect(canPinTextRoomMessage(directTarget, undefined)).toBe(false);
  });

  it('allows any participant to pin in direct chats', () => {
    expect(
      canPinTextRoomMessage(directTarget, {
        id: 10,
        isOwner: false,
        permissions: [],
      }),
    ).toBe(true);
  });

  it('allows owner to pin in rooms without explicit permission', () => {
    expect(
      canPinTextRoomMessage(roomTarget, {
        id: 1,
        isOwner: true,
        permissions: [],
      }),
    ).toBe(true);
  });

  it('allows user with PIN_MESSAGES permission to pin in rooms', () => {
    expect(
      canPinTextRoomMessage(roomTarget, {
        id: 10,
        isOwner: false,
        permissions: [EPermission.PIN_MESSAGES],
      }),
    ).toBe(true);
  });

  it('denies user without PIN_MESSAGES permission from pinning in rooms', () => {
    expect(
      canPinTextRoomMessage(roomTarget, {
        id: 10,
        isOwner: false,
        permissions: [EPermission.SEND_MESSAGES],
      }),
    ).toBe(false);
  });
});

describe('isExactlyOneChatTarget', () => {
  it.each([
    {
      name: 'room only',
      value: { roomId: 1, recipientId: null },
      expected: true,
    },
    {
      name: 'dm only',
      value: { roomId: null, recipientId: 2 },
      expected: true,
    },
    { name: 'room via undefined', value: { roomId: 1 }, expected: true },
    { name: 'dm via undefined', value: { recipientId: 2 }, expected: true },
    { name: 'both', value: { roomId: 1, recipientId: 2 }, expected: false },
    {
      name: 'neither null',
      value: { roomId: null, recipientId: null },
      expected: false,
    },
    { name: 'neither omitted', value: {}, expected: false },
  ])('$name', ({ value, expected }) => {
    expect(isExactlyOneChatTarget(value)).toBe(expected);
  });
});

describe('assertExactlyOneChatTarget', () => {
  it.each([
    { name: 'room only', value: { roomId: 1, recipientId: null } },
    { name: 'dm only', value: { roomId: null, recipientId: 2 } },
  ])('accepts $name', ({ value }) => {
    expect(() => assertExactlyOneChatTarget(value)).not.toThrow();
  });

  it.each([
    { name: 'both', value: { roomId: 1, recipientId: 2 } },
    { name: 'neither', value: {} },
  ])('rejects $name', ({ value }) => {
    expect(() => assertExactlyOneChatTarget(value)).toThrow(
      'Either recipientId or chatRoomId must be provided',
    );
  });
});
