import { Injectable } from '@nestjs/common';
import { FilterQuery } from '@mikro-orm/core';
import {
  ApiErrorCode,
  assertExactlyOneChatTarget,
  EMessageKind,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { GetUserSafeDto } from '../users/users.dto';
import { RoomsFacade } from '../rooms/rooms.facade';
import { MessageEntity } from './text-rooms.entity';

export type PinChatFilter =
  | { readonly userLow: number; readonly userHigh: number }
  | { readonly room: number };

type ChatTarget = {
  roomId?: number | null;
  recipientId?: number | null;
};

@Injectable()
export class ChatScopeService {
  constructor(private readonly roomsFacade: RoomsFacade) {}

  async buildChatWhere(
    user: GetUserSafeDto,
    target: ChatTarget,
  ): Promise<
    FilterQuery<MessageEntity> & { $and?: FilterQuery<MessageEntity>[] }
  > {
    const { roomId, recipientId } = target;
    assertExactlyOneChatTarget(target);
    const baseWhere: FilterQuery<MessageEntity> & {
      $and?: FilterQuery<MessageEntity>[];
    } = {};

    if (recipientId) {
      if (recipientId === user.id) {
        baseWhere.sender = user.id;
        baseWhere.recipient = user.id;
      } else {
        baseWhere.$or = [
          { sender: user.id, recipient: recipientId },
          { sender: recipientId, recipient: user.id },
        ];
      }
    } else if (roomId) {
      await this.roomsFacade.assertCanAccessRoom(user, roomId);
      baseWhere.room = roomId;
    } else {
      throw new Error('Either recipientId or chatRoomId must be provided');
    }

    return baseWhere;
  }

  pinChatFilter(
    userId: number,
    roomId: number | null | undefined,
    recipientId: number | null | undefined,
  ): PinChatFilter {
    assertExactlyOneChatTarget({ roomId, recipientId });
    if (recipientId) {
      return {
        userLow: Math.min(userId, recipientId),
        userHigh: Math.max(userId, recipientId),
      };
    }
    if (roomId) {
      return { room: roomId };
    }
    throw new Error('Either recipientId or chatRoomId must be provided');
  }

  sameMessageTarget(message: MessageEntity, dto: ChatTarget): boolean {
    return (
      (message.room?.id ?? null) === (dto.roomId ?? null) &&
      (message.recipient?.id ?? null) === (dto.recipientId ?? null)
    );
  }

  assertMessageParticipant(user: GetUserSafeDto, message: MessageEntity): void {
    const isParticipant = message.room
      ? this.roomsFacade.canAccessRoom(user, message.room)
      : message.sender.id === user.id || message.recipient?.id === user.id;

    if (!isParticipant) {
      throw AppException.forbidden(
        ApiErrorCode.MESSAGE_ACCESS_DENIED,
        'Access denied',
      );
    }
  }

  assertDefaultMessageKind(message: MessageEntity): void {
    if ((message.kind ?? EMessageKind.DEFAULT) !== EMessageKind.DEFAULT) {
      throw AppException.badRequest(
        ApiErrorCode.MESSAGE_SERVICE_ACTION_FORBIDDEN,
        'Action is not allowed on a service message',
      );
    }
  }
}
