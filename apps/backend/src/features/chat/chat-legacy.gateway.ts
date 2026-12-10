import { UseFilters, UsePipes } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server } from 'socket.io';
import { ZodValidationPipe } from 'nestjs-zod';
import { EChatEvent, ESocketEvent, type TChatEventMap } from '@konvoez/shared';
import { WsAckExceptionFilter } from '@shared/filters/ws-ack-exception.filter';
import { ChatJoinDto } from './chat.dto';
import { ChatRealtimeService, type TChatSocket } from './chat-realtime.service';

// TODO: remove in the next release, when installed PWAs connect to /ws/v1/chat.
@UseFilters(WsAckExceptionFilter)
@UsePipes(ZodValidationPipe)
@WebSocketGateway({
  path: '/ws/v1/text',
  cors: { origin: '*' },
})
export class ChatLegacyGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  private readonly server!: Server<TChatEventMap>;

  constructor(private readonly chatRealtimeService: ChatRealtimeService) {}

  afterInit(): void {
    this.chatRealtimeService.register(this.server);
  }

  @SubscribeMessage(ESocketEvent.PING)
  handlePing(): object {
    return this.chatRealtimeService.handlePing();
  }

  handleConnection(client: TChatSocket): Promise<void> {
    return this.chatRealtimeService.handleConnection(client);
  }

  handleDisconnect(client: TChatSocket): void {
    this.chatRealtimeService.handleDisconnect(client);
  }

  @SubscribeMessage(EChatEvent.JOIN)
  handleJoin(
    @MessageBody() body: ChatJoinDto,
    @ConnectedSocket() client: TChatSocket,
  ): Promise<void> {
    return this.chatRealtimeService.handleJoin(body, client);
  }

  @SubscribeMessage(EChatEvent.LEAVE)
  handleLeave(@ConnectedSocket() client: TChatSocket): void {
    this.chatRealtimeService.handleLeave(client);
  }
}
