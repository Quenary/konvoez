import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  IMessageDraft,
  IMessageDraftUpsert,
  ITextRoomCreateMessage,
  messageDraftListSchema,
  messageDraftSchema,
  ITextRoomEditMessage,
  IPinnedMessageListRequest,
  IPinnedMessageListResponse,
  ITextRoomListRequest,
  ITextRoomListResponse,
  ITextRoomMessage,
  ITextRoomReactionGroup,
  ITextRoomUnreadCounts,
  IUserSafe,
  TPinMessageResponse,
  TTextRoomReadAll,
  TUnpinAll,
} from '@konvoez/shared';
import { map, Observable } from 'rxjs';
import { environment } from '@environments/environment';

function normalizeMessageDates(item: ITextRoomMessage): ITextRoomMessage {
  return {
    ...item,
    createdAt: new Date(item.createdAt),
    updatedAt: item.updatedAt ? new Date(item.updatedAt) : null,
    pinnedAt: item.pinnedAt ? new Date(item.pinnedAt) : null,
  };
}

@Injectable({
  providedIn: 'root',
})
export class ChatApiService {
  private readonly httpClient = inject(HttpClient);

  drafts(): Observable<IMessageDraft[]> {
    return this.httpClient
      .get<unknown>(`${environment.apiPath}/text-rooms/drafts`, {
        withCredentials: true,
      })
      .pipe(map((body) => messageDraftListSchema.parse(body)));
  }

  putDraft(body: IMessageDraftUpsert): Observable<IMessageDraft> {
    return this.httpClient
      .put<unknown>(`${environment.apiPath}/text-rooms/drafts`, body, {
        withCredentials: true,
      })
      .pipe(map((response) => messageDraftSchema.parse(response)));
  }

  direct(): Observable<IUserSafe[]> {
    return this.httpClient.get<IUserSafe[]>(
      `${environment.apiPath}/text-rooms/direct`,
      {
        withCredentials: true,
      },
    );
  }

  list(body: ITextRoomListRequest): Observable<ITextRoomListResponse> {
    return this.httpClient
      .post<ITextRoomListResponse>(
        `${environment.apiPath}/text-rooms/list`,
        body,
      )
      .pipe(
        map((res) => ({
          ...res,
          items: res.items.map(normalizeMessageDates),
        })),
      );
  }

  listPinned(
    body: IPinnedMessageListRequest,
  ): Observable<IPinnedMessageListResponse> {
    return this.httpClient
      .post<IPinnedMessageListResponse>(
        `${environment.apiPath}/text-rooms/list-pinned`,
        body,
      )
      .pipe(
        map((res) => ({
          ...res,
          items: res.items.map(normalizeMessageDates),
        })),
      );
  }

  pin(messageId: string): Observable<TPinMessageResponse> {
    return this.httpClient
      .put<TPinMessageResponse>(
        `${environment.apiPath}/text-rooms/${messageId}/pin`,
        {},
        { withCredentials: true },
      )
      .pipe(
        map((res) => ({
          message: normalizeMessageDates(res.message),
          serviceMessage: res.serviceMessage
            ? normalizeMessageDates(res.serviceMessage)
            : null,
        })),
      );
  }

  unpin(messageId: string): Observable<void> {
    return this.httpClient.delete<void>(
      `${environment.apiPath}/text-rooms/${messageId}/pin`,
      { withCredentials: true },
    );
  }

  unpinAll(body: TUnpinAll): Observable<void> {
    return this.httpClient.post<void>(
      `${environment.apiPath}/text-rooms/unpin-all`,
      body,
      { withCredentials: true },
    );
  }

  create(body: ITextRoomCreateMessage): Observable<ITextRoomMessage> {
    return this.httpClient.post<ITextRoomMessage>(
      `${environment.apiPath}/text-rooms`,
      body,
    );
  }

  update(
    messageId: string,
    body: ITextRoomEditMessage,
  ): Observable<ITextRoomMessage> {
    return this.httpClient.put<ITextRoomMessage>(
      `${environment.apiPath}/text-rooms/${messageId}`,
      body,
    );
  }

  delete(messageId: string): Observable<unknown> {
    return this.httpClient.delete(
      `${environment.apiPath}/text-rooms/${messageId}`,
    );
  }

  markRead(messageIds: string[]): Observable<void> {
    return this.httpClient.post<void>(
      `${environment.apiPath}/text-rooms/read`,
      { messageIds },
    );
  }

  readAll(body: TTextRoomReadAll): Observable<ITextRoomUnreadCounts> {
    return this.httpClient.post<ITextRoomUnreadCounts>(
      `${environment.apiPath}/text-rooms/read-all`,
      body,
      {
        withCredentials: true,
      },
    );
  }

  getReaders(messageId: string): Observable<IUserSafe[]> {
    return this.httpClient.get<IUserSafe[]>(
      `${environment.apiPath}/text-rooms/${messageId}/readers`,
    );
  }

  getUnreadCounts(): Observable<ITextRoomUnreadCounts> {
    return this.httpClient.get<ITextRoomUnreadCounts>(
      `${environment.apiPath}/text-rooms/unread-counts`,
      {
        withCredentials: true,
      },
    );
  }

  toggleReaction(
    messageId: string,
    emoji: string,
  ): Observable<ITextRoomReactionGroup[]> {
    return this.httpClient.put<ITextRoomReactionGroup[]>(
      `${environment.apiPath}/text-rooms/${messageId}/reactions`,
      { emoji },
      {
        withCredentials: true,
      },
    );
  }
}
