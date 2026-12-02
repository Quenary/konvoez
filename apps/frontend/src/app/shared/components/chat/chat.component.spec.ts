import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideStore } from '@ngrx/store';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tuiAutoColor, TuiBadgeNotification } from '@taiga-ui/kit';
import { authReducer } from '@core/auth/auth.reducer';
import { LastSeenPipe } from '@shared/pipes/last-seen.pipe';
import { ChatComponent } from './chat.component';
import { ChatStore } from './chat.store';
import { PinnedChatStore } from './pinned-chat.store';
import type { ChatTarget } from './chat-target';

describe('ChatComponent', () => {
  let fixture: ComponentFixture<ChatComponent>;
  let join: ReturnType<typeof vi.fn>;
  let leave: ReturnType<typeof vi.fn>;
  let jumpToMessage: ReturnType<typeof vi.fn>;
  let target: ReturnType<typeof signal<ChatTarget | null>>;
  let searchQuery: ReturnType<typeof signal<string | null>>;

  beforeEach(async () => {
    join = vi.fn();
    leave = vi.fn();
    jumpToMessage = vi.fn();
    target = signal<ChatTarget | null>(null);
    searchQuery = signal<string | null>(null);

    const chatStoreMock = {
      target,
      join,
      leave,
      jumpToMessage,
      searchQuery: searchQuery.asReadonly(),
      isSearchOpen: signal(false).asReadonly(),
      isViewOpen: signal(false).asReadonly(),
      messages: signal([]).asReadonly(),
      count: signal(0).asReadonly(),
      total: signal(0).asReadonly(),
      setPinnedSearchQuery: vi.fn(),
      activeIndex: signal(-1).asReadonly(),
      activeMessage: signal(null).asReadonly(),
      setSearchQuery: vi.fn((q: string | null) => searchQuery.set(q)),
      setSearchOpen: vi.fn(),
      clearSearch: vi.fn(),
      openPinnedView: vi.fn(),
      closePinnedView: vi.fn(),
      cycleAndJumpToActivePin: vi.fn(),
      jumpToPinnedMessage: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [ChatComponent],
      providers: [
        provideStore({ auth: authReducer }),
        provideTranslateService(),
      ],
    })
      .overrideComponent(ChatComponent, {
        set: {
          template: `
            @if (isOnline()) {
              <tui-badge-notification class="online-badge" />
            }
            @if (showPresence()) {
              @if (isOnline()) {
                <span class="header-status _online">{{ 'PRESENCE.ONLINE' | translate }}</span>
              } @else if (lastSeenAt() | lastSeen; as lastSeenText) {
                <span class="header-status">{{ lastSeenText }}</span>
              }
            }
          `,
          imports: [TuiBadgeNotification, TranslatePipe, LastSeenPipe],
          providers: [
            { provide: ChatStore, useValue: chatStoreMock },
            { provide: PinnedChatStore, useValue: {} },
          ],
        },
      })
      .compileComponents();
  });

  const mountRoom = (id: number) => {
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('roomId', id);
    fixture.componentRef.setInput('title', 'room');
    fixture.detectChanges();
  };

  it('joins the initial room target', () => {
    mountRoom(1);
    expect(join).toHaveBeenCalledWith({ kind: 'room', id: 1 });
    expect(leave).not.toHaveBeenCalled();
  });

  it('emits headerClick', () => {
    mountRoom(1);
    const spy = vi.fn();
    fixture.componentInstance.headerClick.subscribe(spy);
    fixture.componentInstance.headerClick.emit();
    expect(spy).toHaveBeenCalled();
  });

  it('leaves the previous chat before joining another target', () => {
    mountRoom(1);
    join.mockClear();
    leave.mockClear();
    target.set({ kind: 'room', id: 1 });

    fixture.componentRef.setInput('roomId', 2);
    fixture.detectChanges();

    expect(leave).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledWith({ kind: 'room', id: 2 });
  });

  it('leaves when the target inputs are cleared', () => {
    mountRoom(1);
    const joinCallsAfterMount = join.mock.calls.length;
    leave.mockClear();
    target.set({ kind: 'room', id: 1 });

    fixture.componentRef.setInput('roomId', null);
    fixture.detectChanges();

    expect(leave).toHaveBeenCalledTimes(1);
    expect(join.mock.calls.length).toBe(joinCallsAfterMount);
  });

  it('accepts isOnline input and renders online badge', () => {
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('roomId', 1);
    fixture.componentRef.setInput('title', 'room');
    fixture.componentRef.setInput('isOnline', true);
    fixture.detectChanges();

    expect(fixture.componentInstance.isOnline()).toBe(true);
    expect(fixture.nativeElement.querySelector('.online-badge')).toBeTruthy();

    fixture.componentRef.setInput('isOnline', false);
    fixture.detectChanges();
    expect(fixture.componentInstance.isOnline()).toBe(false);
    expect(fixture.nativeElement.querySelector('.online-badge')).toBeNull();
    expect(fixture.nativeElement.querySelector('.header-status')).toBeNull();
  });

  it('renders online, lastSeenAt, or long-time-ago header status only when showPresence is true', () => {
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('recipientId', 2);
    fixture.componentRef.setInput('title', 'bob');
    fixture.componentRef.setInput('showPresence', false);
    fixture.componentRef.setInput('isOnline', false);
    fixture.componentRef.setInput('lastSeenAt', null);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.header-status')).toBeNull();

    fixture.componentRef.setInput('showPresence', true);
    fixture.detectChanges();
    expect(
      fixture.nativeElement
        .querySelector('.header-status')
        ?.textContent?.trim(),
    ).toBe('PRESENCE.LAST_SEEN.LONG_TIME_AGO');

    fixture.componentRef.setInput('isOnline', true);
    fixture.componentRef.setInput('lastSeenAt', new Date(Date.now() - 300_000));
    fixture.detectChanges();

    const onlineStatus = fixture.nativeElement.querySelector(
      '.header-status._online',
    );
    expect(onlineStatus?.textContent?.trim()).toBe('PRESENCE.ONLINE');

    fixture.componentRef.setInput('isOnline', false);
    fixture.detectChanges();
    const offlineStatus = fixture.nativeElement.querySelector('.header-status');
    expect(offlineStatus).not.toBeNull();
    expect(offlineStatus.classList.contains('_online')).toBe(false);
    expect(offlineStatus.textContent?.trim()).toContain('PRESENCE.LAST_SEEN');
  });

  it('passes initialMessageId to join when initialMessageId input is provided', () => {
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('roomId', 1);
    fixture.componentRef.setInput('title', 'room');
    fixture.componentRef.setInput('initialMessageId', 'msg-target-1');
    fixture.detectChanges();

    expect(join).toHaveBeenCalledWith({ kind: 'room', id: 1 }, 'msg-target-1');
  });

  it.each([
    {
      name: 'room title',
      roomId: 1 as number | null,
      recipientId: null as number | null,
      avatarIcon: null as string | null,
      expectedColor: null,
    },
    {
      name: 'direct nickname',
      roomId: null as number | null,
      recipientId: 2 as number | null,
      avatarIcon: null as string | null,
      expectedColor: tuiAutoColor('title'),
    },
    {
      name: 'saved messages',
      roomId: null as number | null,
      recipientId: 1 as number | null,
      avatarIcon: '@tui.bookmark',
      expectedColor: null,
    },
  ])(
    'identityColor is $expectedColor for $name',
    ({ roomId, recipientId, avatarIcon, expectedColor }) => {
      fixture = TestBed.createComponent(ChatComponent);
      fixture.componentRef.setInput('roomId', roomId);
      fixture.componentRef.setInput('recipientId', recipientId);
      fixture.componentRef.setInput('avatarIcon', avatarIcon);
      fixture.componentRef.setInput('title', 'title');
      fixture.detectChanges();

      expect(fixture.componentInstance['identityColor']()).toBe(expectedColor);
    },
  );

  it('binds initialsSource input', () => {
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('recipientId', 2);
    fixture.componentRef.setInput('title', 'bob');
    fixture.componentRef.setInput('initialsSource', 'Bob Ross');
    fixture.detectChanges();

    expect(fixture.componentInstance.initialsSource()).toBe('Bob Ross');
  });

  it('triggers jumpToMessage when initialMessageId changes while already joined', () => {
    target.set({ kind: 'room', id: 1 });
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('roomId', 1);
    fixture.componentRef.setInput('title', 'room');
    fixture.detectChanges();

    fixture.componentRef.setInput('initialMessageId', 'msg-target-dynamic');
    fixture.detectChanges();

    expect(jumpToMessage).toHaveBeenCalledWith('msg-target-dynamic');
  });

  it('jumps again when the same message id arrives after a reset', () => {
    target.set({ kind: 'room', id: 1 });
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('roomId', 1);
    fixture.componentRef.setInput('title', 'room');
    fixture.detectChanges();

    fixture.componentRef.setInput('initialMessageId', 'msg-again');
    fixture.detectChanges();
    fixture.componentRef.setInput('initialMessageId', null);
    fixture.detectChanges();
    fixture.componentRef.setInput('initialMessageId', 'msg-again');
    fixture.detectChanges();

    expect(jumpToMessage).toHaveBeenCalledTimes(2);
    expect(jumpToMessage).toHaveBeenNthCalledWith(1, 'msg-again');
    expect(jumpToMessage).toHaveBeenNthCalledWith(2, 'msg-again');
  });

  it('clears searchControl when searchQuery resets to null externally', () => {
    fixture = TestBed.createComponent(ChatComponent);
    fixture.componentRef.setInput('roomId', 1);
    fixture.componentRef.setInput('title', 'room');
    fixture.detectChanges();

    fixture.componentInstance['searchControl'].setValue('query', {
      emitEvent: false,
    });
    searchQuery.set('query');
    fixture.detectChanges();
    expect(fixture.componentInstance['searchControl'].value).toBe('query');

    searchQuery.set(null);
    fixture.detectChanges();
    expect(fixture.componentInstance['searchControl'].value).toBe('');
  });
});
