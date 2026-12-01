import { Component, input, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { TuiResponsiveDialogService } from '@taiga-ui/addon-mobile';
import { of, Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMessageKind } from '@konvoez/shared';
import { EMessageStatus, IMessageEntity } from '../chat.store';
import { PinnedChatStore } from '../pinned-chat.store';
import { ChatMessagesListComponent } from '../chat-messages-list/chat-messages-list.component';
import { ChatPinnedViewComponent } from './chat-pinned-view.component';

@Component({
  selector: 'app-chat-messages-list',
  template: `<div class="stub-list"></div>`,
})
class StubChatMessagesListComponent {
  readonly variant = input<'chat' | 'pinned'>('chat');
}

function createPin(id: string): IMessageEntity {
  return {
    id,
    kind: EMessageKind.DEFAULT,
    senderId: 1,
    senderUsername: 'alice',
    roomId: 10,
    recipientId: null,
    content: '<p>Pinned</p>',
    createdAt: new Date('2026-11-28T00:00:00.000Z'),
    updatedAt: null,
    isRead: true,
    attachments: [],
    clientId: null,
    replyTo: null,
    reactions: [],
    mentions: { userIds: [], roleIds: [], everyone: false },
    pinnedAt: new Date('2026-11-28T01:00:00.000Z'),
    pinnedById: 1,
    status: EMessageStatus.SUCCESS,
  };
}

describe('ChatPinnedViewComponent', () => {
  let fixture: ComponentFixture<ChatPinnedViewComponent>;
  let component: ChatPinnedViewComponent;
  let mockPinnedStore: {
    messages: ReturnType<typeof signal<IMessageEntity[]>>;
    count: ReturnType<typeof signal<number>>;
    total: ReturnType<typeof signal<number>>;
    loading: ReturnType<typeof signal<boolean>>;
    unpinAllMessages: ReturnType<typeof vi.fn>;
    setPinnedSearchQuery: ReturnType<typeof vi.fn>;
  };
  let mockDialogService: { open: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    mockPinnedStore = {
      messages: signal([createPin('p1'), createPin('p2')]),
      count: signal(2),
      total: signal(2),
      loading: signal(false),
      unpinAllMessages: vi.fn(),
      setPinnedSearchQuery: vi.fn(),
    };
    mockDialogService = {
      open: vi.fn(() => of(true)),
    };

    await TestBed.configureTestingModule({
      imports: [ChatPinnedViewComponent],
      providers: [
        provideTranslateService(),
        { provide: PinnedChatStore, useValue: mockPinnedStore },
        {
          provide: TuiResponsiveDialogService,
          useValue: mockDialogService,
        },
      ],
    })
      .overrideComponent(ChatPinnedViewComponent, {
        remove: { imports: [ChatMessagesListComponent] },
        add: { imports: [StubChatMessagesListComponent] },
      })
      .compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ru', {
      ROOMS: {
        PINNED_MESSAGES: 'Закреплённые сообщения',
        PINNED_COUNT: {
          ONE: '{{count}} закреплённое сообщение',
          FEW: '{{count}} закреплённых сообщения',
          MANY: '{{count}} закреплённых сообщений',
          OTHER: '{{count}} закреплённых сообщений',
        },
      },
    });
    translate.use('ru');

    fixture = TestBed.createComponent(ChatPinnedViewComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('canPin', true);
    fixture.detectChanges();
  });

  it('renders the pinned count in the plural form for the current language', () => {
    const status = (fixture.nativeElement as HTMLElement).querySelector(
      '.header-status',
    );
    expect(status?.textContent?.trim()).toBe('2 закреплённых сообщения');
  });

  it('renders the shared list and keeps unpin actions out of a side column', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-chat-messages-list')).toBeTruthy();
    expect(el.querySelector('.pinned-view-item')).toBeNull();
  });

  it('asks for confirmation before unpinning all messages', () => {
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.pinned-view-footer-btn')?.click();

    expect(mockDialogService.open).toHaveBeenCalledOnce();
    expect(mockPinnedStore.unpinAllMessages).toHaveBeenCalledOnce();
  });

  it('shows go-back footer button when user cannot pin', () => {
    const closeSpy = vi.fn();
    component.closeView.subscribe(closeSpy);
    fixture.componentRef.setInput('canPin', false);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.pinned-view-footer-btn')?.click();
    expect(closeSpy).toHaveBeenCalledOnce();
    expect(mockDialogService.open).not.toHaveBeenCalled();
  });

  it('shows the empty state when the page has no messages', () => {
    mockPinnedStore.messages.set([]);
    mockPinnedStore.total.set(0);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.pinned-view-empty')).toBeTruthy();
    expect(el.querySelector('app-chat-messages-list')).toBeNull();
  });

  it('ignores late confirmation emission after component destroy', () => {
    const dialog$ = new Subject<boolean>();
    mockDialogService.open.mockReturnValueOnce(dialog$.asObservable());

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.pinned-view-footer-btn')?.click();
    expect(mockDialogService.open).toHaveBeenCalledOnce();

    fixture.destroy();
    dialog$.next(true);

    expect(mockPinnedStore.unpinAllMessages).not.toHaveBeenCalled();
  });
});
