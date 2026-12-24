import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { provideTranslateService } from '@ngx-translate/core';
import { POLYMORPHEUS_CONTEXT } from '@taiga-ui/polymorpheus';
import { provideStore } from '@ngrx/store';
import { DirectChatDialogComponent } from './direct-chat-dialog.component';
import { UsersStore } from '@core/stores/users.store';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { UnreadMarksStore } from '@core/chat/unread-marks.store';
import { MessageDraftsStore } from '@shared/components/chat/message-drafts.store';
import { IUserSafe } from '@konvoez/shared';

describe('DirectChatDialogComponent', () => {
  let component: DirectChatDialogComponent;
  let fixture: ComponentFixture<DirectChatDialogComponent>;

  const mockCurrentUser: IUserSafe = {
    id: 1,
    username: 'me',
    fullname: 'Current User',
    isOwner: false,
    roles: [],
    permissions: [],
    avatar: null,
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: null,
  };

  const otherUser1: IUserSafe = {
    id: 2,
    username: 'alice',
    fullname: 'Alice Wonderland',
    isOwner: false,
    roles: [],
    permissions: [],
    avatar: null,
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: null,
  };

  const otherUser2: IUserSafe = {
    id: 3,
    username: 'bob',
    fullname: 'Bob Builder',
    isOwner: false,
    roles: [],
    permissions: [],
    avatar: null,
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: null,
  };

  const mockUsersStore = {
    loadAll: vi.fn(),
    entities: vi
      .fn()
      .mockReturnValue([mockCurrentUser, otherUser1, otherUser2]),
    onlineMap: vi.fn().mockReturnValue({}),
  };

  const mockContext = {
    completeWith: vi.fn(),
    $implicit: undefined,
    data: undefined,
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    await TestBed.configureTestingModule({
      imports: [DirectChatDialogComponent],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        provideStore({
          auth: () => ({ user: mockCurrentUser }),
        }),
        { provide: UsersStore, useValue: mockUsersStore },
        { provide: POLYMORPHEUS_CONTEXT, useValue: mockContext },
        {
          provide: UnreadCountsStore,
          useValue: {
            directUnreadCount: vi.fn().mockReturnValue(0),
            directTotal: vi.fn().mockReturnValue(0),
          },
        },
        {
          provide: UnreadMarksStore,
          useValue: { isDirectMarked: vi.fn().mockReturnValue(false) },
        },
        {
          provide: MessageDraftsStore,
          useValue: { entityMap: signal({}) },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DirectChatDialogComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create and load users', () => {
    expect(component).toBeTruthy();
    expect(mockUsersStore.loadAll).toHaveBeenCalled();
  });

  it('should place current user (saved messages) at the top of filteredUsers', () => {
    const users = component['filteredUsers']();
    expect(users).toHaveLength(3);
    expect(users[0].id).toBe(mockCurrentUser.id);
  });

  it('should filter users by search query', async () => {
    component['searchControl'].setValue('alice');
    fixture.detectChanges();

    const users = component['filteredUsers']();
    expect(users).toHaveLength(1);
    expect(users[0].username).toBe('alice');
  });

  it('should match current user when searching for username or saved messages', () => {
    component['searchControl'].setValue('me');
    fixture.detectChanges();

    const users = component['filteredUsers']();
    expect(users).toHaveLength(1);
    expect(users[0].id).toBe(mockCurrentUser.id);
  });

  it('should complete with selected user on selectUser', () => {
    component['selectUser'](otherUser1);
    expect(mockContext.completeWith).toHaveBeenCalledWith(otherUser1);
  });

  it('should complete with null on close', () => {
    component['close']();
    expect(mockContext.completeWith).toHaveBeenCalledWith(null);
  });
});
