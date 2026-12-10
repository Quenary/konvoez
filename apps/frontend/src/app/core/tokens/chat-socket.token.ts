import { InjectionToken } from '@angular/core';
import { TChatEventMap } from '@konvoez/shared';
import { Socket } from 'socket.io-client';

export const ChatSocketToken = new InjectionToken<Socket<TChatEventMap>>(
  'ChatSocketToken',
);
