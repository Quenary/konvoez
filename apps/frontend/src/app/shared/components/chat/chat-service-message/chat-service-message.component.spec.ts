import { Sanitizer, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideStore, Store } from '@ngrx/store';
import { provideTranslateService } from '@ngx-translate/core';
import { TuiNotificationService } from '@taiga-ui/core';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMessageKind } from '@konvoez/shared';
import { AuthActions } from '@core/auth/auth.actions';
import { authReducer } from '@core/auth/auth.reducer';
import { RolesStore } from '@core/stores/roles.store';
import { UsersStore } from '@core/stores/users.store';
import { ChatStore, EMessageStatus, IMessageEntity } from '../chat.store';
import { ChatServiceMessageComponent } from './chat-service-message.component';

function createServiceMsg(
  overrides: Partial<IMessageEntity> = {},
): IMessageEntity {
  return {
    id: 'svc-1',
    kind: EMessageKind.MESSAGE_PINNED,
    senderId: 1,
    senderUsername: 'alice',
    roomId: 10,
    recipientId: null,
    content: '',
    createdAt: new Date('2026-11-28T00:00:00.000Z'),
    updatedAt: null,
    isRead: true,
    attachments: [],
    clientId: null,
    replyTo: {
      id: 'target-1',
      senderId: 2,
      senderUsername: 'bob',
      content: '<p>Target text</p>',
      isDeleted: false,
    },
    reactions: [],
    mentions: { userIds: [], roleIds: [], everyone: false },
    pinnedAt: null,
    pinnedById: null,
    status: EMessageStatus.SUCCESS,
    ...overrides,
  };
}

describe('ChatServiceMessageComponent', () => {
  let fixture: ComponentFixture<ChatServiceMessageComponent>;
  let mockChatStore: {
    jumpToMessage: ReturnType<typeof vi.fn>;
    deleteMessage: ReturnType<typeof vi.fn>;
  };
  let mockNotifications: { open: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    mockChatStore = {
      jumpToMessage: vi.fn(),
      deleteMessage: vi.fn(),
    };
    mockNotifications = {
      open: vi.fn(() => of(undefined)),
    };

    await TestBed.configureTestingModule({
      imports: [ChatServiceMessageComponent],
      providers: [
        provideStore({ auth: authReducer }),
        provideTranslateService(),
        {
          provide: Sanitizer,
          useValue: {
            sanitize: vi.fn((_ctx: unknown, val: string | null) => val ?? ''),
          },
        },
        { provide: ChatStore, useValue: mockChatStore },
        {
          provide: UsersStore,
          useValue: { entityMap: signal({ 1: { id: 1, username: 'alice' } }) },
        },
        { provide: RolesStore, useValue: { rolesById: signal({}) } },
        { provide: TuiNotificationService, useValue: mockNotifications },
      ],
    }).compileComponents();

    TestBed.inject(Store).dispatch(
      AuthActions.initEnd({ user: { id: 1, username: 'alice' } as never }),
    );
    fixture = TestBed.createComponent(ChatServiceMessageComponent);
  });

  it('jumps to pinned message when clicked', () => {
    fixture.componentRef.setInput('message', createServiceMsg());
    fixture.detectChanges();

    const btn = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLButtonElement>('.chat-service-message-button');
    expect(btn?.textContent).toContain('alice');
    expect(
      btn?.querySelector<HTMLElement>('.chat-service-message-actor')?.style
        .color,
    ).not.toBe('');
    btn?.click();

    expect(mockChatStore.jumpToMessage).toHaveBeenCalledWith('target-1');
  });

  it('shows notification when original pinned message was deleted', () => {
    fixture.componentRef.setInput(
      'message',
      createServiceMsg({
        replyTo: {
          id: 'target-1',
          senderId: null,
          senderUsername: null,
          content: null,
          isDeleted: true,
        },
      }),
    );
    fixture.detectChanges();

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.chat-service-message-button')
      ?.click();

    expect(mockChatStore.jumpToMessage).not.toHaveBeenCalled();
    expect(mockNotifications.open).toHaveBeenCalledOnce();
  });
});
