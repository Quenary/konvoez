import { Injectable, Logger } from '@nestjs/common';
import { DefaultEventsMap, Server, Socket } from 'socket.io';
import {
  ApiErrorCode,
  EChatEvent,
  type TChatEventMap,
  type TChatEventPayloadMap,
  type TChatPeer,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { toApiErrorResponse } from '@shared/errors/to-api-error';
import { AuthService } from '../auth/auth.service';
import { RoomsFacade } from '../rooms/rooms.facade';
import type { GetUserSafeDto } from '../users/users.dto';
import { ChatJoinDto } from './chat.dto';

export type TChatSocket = Socket<
  TChatEventMap,
  TChatEventMap,
  DefaultEventsMap,
  {
    roomId?: number;
    recipientId?: number;
    peer?: TChatPeer;
  }
>;

type TChatEmit = <E extends EChatEvent>(
  event: E,
  data: TChatEventPayloadMap[E],
) => void;

type TChatBroadcast = {
  to(room: string): TChatBroadcast;
  except(socketId: string): TChatBroadcast;
  emit: TChatEmit;
};

@Injectable()
export class ChatRealtimeService {
  private readonly logger = new Logger(ChatRealtimeService.name);
  private readonly servers: Server<TChatEventMap>[] = [];
  private readonly userIdToSocketId = new Map<number, string>();

  constructor(
    private readonly authService: AuthService,
    private readonly roomsFacade: RoomsFacade,
  ) {}

  register(server: Server<TChatEventMap>): void {
    this.servers.push(server);
  }

  bindUser(userId: number, socketId: string): void {
    this.userIdToSocketId.set(userId, socketId);
  }

  unbindUser(userId: number, socketId: string): void {
    if (this.userIdToSocketId.get(userId) === socketId) {
      this.userIdToSocketId.delete(userId);
    }
  }

  socketId(userId: number): string | undefined {
    return this.userIdToSocketId.get(userId);
  }

  userRoom(userId: number): string {
    return `user:${userId}`;
  }

  to(room: string): TChatBroadcast {
    return this.broadcast([room]);
  }

  emit<E extends EChatEvent>(event: E, data: TChatEventPayloadMap[E]): void {
    for (const server of this.servers) {
      // Socket.IO resolves emit arguments only for a concrete event name.
      (server.emit as TChatEmit)(event, data);
    }
  }

  fetchSockets(): ReturnType<Server<TChatEventMap>['fetchSockets']> {
    return Promise.all(
      this.servers.map((server) => server.fetchSockets()),
    ).then((groups) => groups.flat());
  }

  handlePing(): object {
    return {};
  }

  async handleConnection(client: TChatSocket): Promise<void> {
    try {
      const user = await this.authService.getUserFromRawCookies(
        client.handshake.headers.cookie,
      );

      if (!user) {
        this.logger.warn(
          `Unauthorized socket connection attempt: socketId=${client.id}`,
        );
        this.emitError(
          client,
          AppException.unauthorized(ApiErrorCode.UNAUTHORIZED, 'Unauthorized'),
        );
        client.disconnect(true);
        return;
      }

      client.data.peer = {
        ...user,
        clientId: client.id,
      } as TChatPeer;

      this.bindUser(user.id, client.id);
      client.join(this.userRoom(user.id));
      this.logger.debug(
        `Socket connected: socketId=${client.id}, userId=${user.id}`,
      );
    } catch (error) {
      this.logger.warn(
        `Socket auth failed: socketId=${client.id}, message=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      this.emitError(client, error);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: TChatSocket): void {
    const peer = client.data.peer;
    if (peer) {
      this.unbindUser(peer.id, client.id);
    }
    this.logger.debug(
      `Socket disconnected: socketId=${client.id}, userId=${peer?.id}`,
    );
  }

  async handleJoin(body: ChatJoinDto, client: TChatSocket): Promise<void> {
    this.handleLeave(client);

    const { roomId, recipientId } = body;
    const current = client.data.peer;
    if (!current) {
      this.logger.warn(`Socket join without peer: socketId=${client.id}`);
      this.emitError(
        client,
        AppException.unauthorized(ApiErrorCode.UNAUTHORIZED, 'Unauthorized'),
      );
      return;
    }

    let fresh: GetUserSafeDto;
    try {
      fresh = await this.authService.getActiveUserById(current.id);
    } catch (error) {
      this.emitError(client, error);
      return;
    }

    const peer = { ...current, ...fresh, clientId: client.id } as TChatPeer;
    client.data.peer = peer;

    if (roomId) {
      try {
        await this.roomsFacade.assertCanAccessRoom(peer, roomId);
      } catch (error) {
        this.emitError(client, error);
        return;
      }
      client.data.roomId = roomId;
      client.join(roomId.toString());
    }
    if (recipientId) {
      client.data.recipientId = recipientId;
    }
    client.join(this.userRoom(peer.id));
    this.logger.debug(
      `handleJoin: socketId=${client.id}, userId=${peer.id}, roomId=${roomId}, recipientId=${recipientId}`,
    );
  }

  handleLeave(client: TChatSocket): void {
    const roomId = client.data.roomId;
    const recipientId = client.data.recipientId;
    delete client.data.roomId;
    delete client.data.recipientId;
    if (roomId) {
      client.leave(roomId.toString());
    }
    if (roomId || recipientId) {
      this.logger.debug(
        `handleLeave: socketId=${client.id}, userId=${client.data.peer?.id}, roomId=${roomId}, recipientId=${recipientId}`,
      );
    }
  }

  private broadcast(rooms: string[], exceptSocketId?: string): TChatBroadcast {
    return {
      to: (room: string) => this.broadcast([...rooms, room], exceptSocketId),
      except: (socketId: string) => this.broadcast(rooms, socketId),
      emit: (event, data) => {
        for (const server of this.servers) {
          let operator = server.to(rooms[0]);
          for (const room of rooms.slice(1)) {
            operator = operator.to(room);
          }
          if (exceptSocketId) {
            operator = operator.except(exceptSocketId);
          }
          (operator.emit as TChatEmit)(event, data);
        }
      },
    };
  }

  private emitError(client: TChatSocket, exception: unknown): void {
    const { body } = toApiErrorResponse(exception);
    client.emit(EChatEvent.ERROR, body);
  }
}
