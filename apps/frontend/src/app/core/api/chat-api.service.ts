import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  IMessageDraft,
  IMessageDraftUpsert,
  IChatCreateMessage,
  messageDraftListSchema,
  messageDraftSchema,
  IChatEditMessage,
  IPinnedMessageListRequest,
  IPinnedMessageListResponse,
  IChatListRequest,
  IChatListResponse,
  IChatMessage,
  IChatReactionGroup,
  IChatUnreadCounts,
  IUnreadChatMark,
  IUnreadChatMarkList,
  unreadChatMarkListSchema,
  IUserSafe,
  TPinMessageResponse,
  TChatReadAll,
  TUnpinAll,
} from '@konvoez/shared';
import { map, Observable } from 'rxjs';
import { environment } from '@environments/environment';

function normalizeMessageDates(item: IChatMessage): IChatMessage {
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
      .get<unknown>(`${environment.apiPath}/chat/drafts`, {
        withCredentials: true,
      })
      .pipe(map((body) => messageDraftListSchema.parse(body)));
  }

  putDraft(body: IMessageDraftUpsert): Observable<IMessageDraft> {
    return this.httpClient
      .put<unknown>(`${environment.apiPath}/chat/drafts`, body, {
        withCredentials: true,
      })
      .pipe(map((response) => messageDraftSchema.parse(response)));
  }

  direct(): Observable<IUserSafe[]> {
    return this.httpClient.get<IUserSafe[]>(
      `${environment.apiPath}/chat/direct`,
      {
        withCredentials: true,
      },
    );
  }

  pinnedChats(): Observable<IUserSafe[]> {
    return this.httpClient.get<IUserSafe[]>(
      `${environment.apiPath}/chat/pinned-chats`,
      {
        withCredentials: true,
      },
    );
  }

  pinChat(chatUserId: number): Observable<IUserSafe[]> {
    return this.httpClient.post<IUserSafe[]>(
      `${environment.apiPath}/chat/pinned-chats`,
      { chatUserId },
      { withCredentials: true },
    );
  }

  unpinChat(chatUserId: number): Observable<IUserSafe[]> {
    return this.httpClient.delete<IUserSafe[]>(
      `${environment.apiPath}/chat/pinned-chats/${chatUserId}`,
      { withCredentials: true },
    );
  }

  reorderPinnedChats(chatUserIds: number[]): Observable<IUserSafe[]> {
    return this.httpClient.put<IUserSafe[]>(
      `${environment.apiPath}/chat/pinned-chats/reorder`,
      { chatUserIds },
      { withCredentials: true },
    );
  }

  list(body: IChatListRequest): Observable<IChatListResponse> {
    return this.httpClient
      .post<IChatListResponse>(`${environment.apiPath}/chat/list`, body)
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
        `${environment.apiPath}/chat/list-pinned`,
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
        `${environment.apiPath}/chat/${messageId}/pin`,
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
      `${environment.apiPath}/chat/${messageId}/pin`,
      { withCredentials: true },
    );
  }

  unpinAll(body: TUnpinAll): Observable<void> {
    return this.httpClient.post<void>(
      `${environment.apiPath}/chat/unpin-all`,
      body,
      { withCredentials: true },
    );
  }

  create(body: IChatCreateMessage): Observable<IChatMessage> {
    return this.httpClient.post<IChatMessage>(
      `${environment.apiPath}/chat`,
      body,
    );
  }

  update(messageId: string, body: IChatEditMessage): Observable<IChatMessage> {
    return this.httpClient.put<IChatMessage>(
      `${environment.apiPath}/chat/${messageId}`,
      body,
    );
  }

  delete(messageId: string): Observable<unknown> {
    return this.httpClient.delete(`${environment.apiPath}/chat/${messageId}`);
  }

  markRead(messageIds: string[]): Observable<void> {
    return this.httpClient.post<void>(`${environment.apiPath}/chat/read`, {
      messageIds,
    });
  }

  readAll(body: TChatReadAll): Observable<IChatUnreadCounts> {
    return this.httpClient.post<IChatUnreadCounts>(
      `${environment.apiPath}/chat/read-all`,
      body,
      {
        withCredentials: true,
      },
    );
  }

  getReaders(messageId: string): Observable<IUserSafe[]> {
    return this.httpClient.get<IUserSafe[]>(
      `${environment.apiPath}/chat/${messageId}/readers`,
    );
  }

  getUnreadCounts(): Observable<IChatUnreadCounts> {
    return this.httpClient.get<IChatUnreadCounts>(
      `${environment.apiPath}/chat/unread-counts`,
      {
        withCredentials: true,
      },
    );
  }

  getUnreadMarks(): Observable<IUnreadChatMarkList> {
    return this.httpClient
      .get<unknown>(`${environment.apiPath}/chat/unread-marks`, {
        withCredentials: true,
      })
      .pipe(map((body) => unreadChatMarkListSchema.parse(body)));
  }

  markUnread(body: IUnreadChatMark): Observable<IUnreadChatMarkList> {
    return this.httpClient
      .post<unknown>(`${environment.apiPath}/chat/unread-marks`, body, {
        withCredentials: true,
      })
      .pipe(map((body) => unreadChatMarkListSchema.parse(body)));
  }

  unmarkUnread(body: IUnreadChatMark): Observable<IUnreadChatMarkList> {
    return this.httpClient
      .delete<unknown>(`${environment.apiPath}/chat/unread-marks`, {
        body,
        withCredentials: true,
      })
      .pipe(map((response) => unreadChatMarkListSchema.parse(response)));
  }

  toggleReaction(
    messageId: string,
    emoji: string,
  ): Observable<IChatReactionGroup[]> {
    return this.httpClient.put<IChatReactionGroup[]>(
      `${environment.apiPath}/chat/${messageId}/reactions`,
      { emoji },
      {
        withCredentials: true,
      },
    );
  }
}
