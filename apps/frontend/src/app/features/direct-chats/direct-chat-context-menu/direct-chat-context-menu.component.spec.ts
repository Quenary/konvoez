import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { provideStore } from '@ngrx/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IUserSafe } from '@konvoez/shared';
import { DirectChatsStore } from '../direct-chats.store';
import { DirectChatContextMenuComponent } from './direct-chat-context-menu.component';

describe('DirectChatContextMenuComponent', () => {
  let fixture: ComponentFixture<DirectChatContextMenuComponent>;
  let component: DirectChatContextMenuComponent;

  const mockUser: IUserSafe = {
    id: 10,
    username: 'john_doe',
    fullname: 'John Doe',
    isOwner: false,
    roles: [],
    permissions: [],
    avatar: null,
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: null,
  };

  const currentUser: IUserSafe = {
    ...mockUser,
    id: 1,
    username: 'me',
    fullname: 'Me',
  };

  const pinnedUserIds = signal<number[]>([]);
  const persistedChatIds = signal<number[]>([mockUser.id]);
  const pinChat = vi.fn();
  const unpinChat = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();
    pinnedUserIds.set([]);
    persistedChatIds.set([mockUser.id]);

    await TestBed.configureTestingModule({
      imports: [DirectChatContextMenuComponent],
      providers: [
        provideTranslateService(),
        provideStore({
          auth: () => ({ user: currentUser }),
        }),
        {
          provide: DirectChatsStore,
          useValue: { pinnedUserIds, persistedChatIds, pinChat, unpinChat },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DirectChatContextMenuComponent);
    fixture.componentRef.setInput('user', mockUser);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('pins an unpinned chat from the context menu', () => {
    const closeSpy = vi.fn();
    component.closeMenu.subscribe(closeSpy);

    const button: HTMLButtonElement | null =
      fixture.nativeElement.querySelector('button');
    expect(button?.textContent).toContain('DIRECT.PIN');
    button?.click();

    expect(pinChat).toHaveBeenCalledWith(mockUser);
    expect(unpinChat).not.toHaveBeenCalled();
    expect(closeSpy).toHaveBeenCalled();
  });

  it('unpins a pinned chat from the context menu', () => {
    pinnedUserIds.set([mockUser.id]);
    fixture.detectChanges();

    const button: HTMLButtonElement | null =
      fixture.nativeElement.querySelector('button');
    expect(button?.textContent).toContain('DIRECT.UNPIN');
    button?.click();

    expect(unpinChat).toHaveBeenCalledWith(mockUser);
    expect(pinChat).not.toHaveBeenCalled();
  });

  it('hides Pin when the chat has no messages on the server', () => {
    persistedChatIds.set([]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });

  it('labels Saved Messages with the saved-messages title', () => {
    fixture.componentRef.setInput('user', currentUser);
    persistedChatIds.set([currentUser.id]);
    fixture.detectChanges();

    const optGroup = fixture.nativeElement.querySelector('tui-opt-group');
    expect(optGroup?.getAttribute('data-label')).toBe('DIRECT.SAVED_MESSAGES');
  });
});
