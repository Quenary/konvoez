import { EPermission } from './enums';
import { IUserSafe } from './schemas/user.schemas';

const EMPTY_MESSAGE_HTML = /^(\s*<p>(\s|<br\s*\/?>)*<\/p>\s*)*$/i;

export function isExactlyOneChatTarget(value: {
  roomId?: number | null;
  recipientId?: number | null;
}): boolean {
  return (value.roomId == null) !== (value.recipientId == null);
}

export function assertExactlyOneChatTarget(value: {
  roomId?: number | null;
  recipientId?: number | null;
}): void {
  if (!isExactlyOneChatTarget(value)) {
    throw new Error('Either recipientId or chatRoomId must be provided');
  }
}

type TextRoomMessageAccess = {
  senderId: number;
  recipientId?: number | null;
  roomId?: number | null;
};

type TextRoomChatTarget = Pick<TextRoomMessageAccess, 'recipientId' | 'roomId'>;

export function isEmptyMessageHtml(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length === 0 || EMPTY_MESSAGE_HTML.test(trimmed);
}

export function canDeleteTextRoomMessage(
  message: TextRoomMessageAccess,
  user:
    | (Pick<IUserSafe, 'id'> &
        Partial<Pick<IUserSafe, 'isOwner' | 'permissions'>>)
    | null
    | undefined,
): boolean {
  if (!user) {
    return false;
  }
  if (message.senderId === user.id) {
    return true;
  }
  if (message.recipientId != null || message.roomId == null) {
    return false;
  }
  if (user.isOwner === true) {
    return true;
  }
  if (user.permissions?.includes(EPermission.MODERATE_MESSAGES)) {
    return true;
  }
  return false;
}

export function canPinTextRoomMessage(
  target: TextRoomChatTarget,
  user:
    | (Pick<IUserSafe, 'id'> &
        Partial<Pick<IUserSafe, 'isOwner' | 'permissions'>>)
    | null
    | undefined,
): boolean {
  if (!user) {
    return false;
  }
  if (target.recipientId != null && target.roomId == null) {
    return true;
  }
  if (target.roomId == null) {
    return false;
  }
  if (user.isOwner === true) {
    return true;
  }
  return Boolean(user.permissions?.includes(EPermission.PIN_MESSAGES));
}
