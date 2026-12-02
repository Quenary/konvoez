import { Sanitizer, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EAttachmentKind,
  EAttachmentStatus,
  EMessageKind,
} from '@konvoez/shared';
import { RolesStore } from '@core/stores/roles.store';
import { UsersStore } from '@core/stores/users.store';
import { EMessageStatus, IMessageEntity } from '../chat.store';
import { ChatPinnedBannerComponent } from './chat-pinned-banner.component';

function createMsg(overrides: Partial<IMessageEntity> = {}): IMessageEntity {
  return {
    id: 'msg-1',
    kind: EMessageKind.DEFAULT,
    senderId: 2,
    senderUsername: 'bob',
    roomId: 10,
    recipientId: null,
    content: '<p>Important announcement</p>',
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
    ...overrides,
  };
}

describe('ChatPinnedBannerComponent', () => {
  let fixture: ComponentFixture<ChatPinnedBannerComponent>;
  let component: ChatPinnedBannerComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatPinnedBannerComponent],
      providers: [
        provideTranslateService(),
        {
          provide: Sanitizer,
          useValue: {
            sanitize: vi.fn((_ctx: unknown, val: string | null) => val ?? ''),
          },
        },
        {
          provide: UsersStore,
          useValue: {
            entityMap: signal({ 2: { id: 2, username: 'bob' } }),
          },
        },
        {
          provide: RolesStore,
          useValue: {
            rolesById: signal({}),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChatPinnedBannerComponent);
    component = fixture.componentInstance;
  });

  it('renders single pin without counter and emits jumpClick and expandClick', () => {
    const msg = createMsg();
    const jumpSpy = vi.fn();
    const expandSpy = vi.fn();
    component.jumpClick.subscribe(jumpSpy);
    component.expandClick.subscribe(expandSpy);

    fixture.componentRef.setInput('total', 1);
    fixture.componentRef.setInput('activeIndex', 0);
    fixture.componentRef.setInput('activeMessage', msg);
    fixture.componentRef.setInput('isRoom', true);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.pinned-banner-segment')).toHaveLength(1);
    expect(el.querySelector('.pinned-banner-counter')).toBeNull();
    expect(el.querySelector('.pinned-banner-preview')?.textContent).toContain(
      'bob:',
    );
    expect(el.querySelector('.pinned-banner-preview')?.textContent).toContain(
      'Important announcement',
    );
    expect(el.querySelector('.pinned-banner-preview [tuiFade]')).toBeTruthy();
    expect(
      el.querySelector<HTMLElement>('.pinned-banner-author')?.style.color,
    ).not.toBe('');

    el.querySelector<HTMLButtonElement>('.pinned-banner-main')?.click();
    el.querySelector<HTMLButtonElement>('.pinned-banner-expand')?.click();

    expect(jumpSpy).toHaveBeenCalledOnce();
    expect(expandSpy).toHaveBeenCalledOnce();
  });

  it('renders up to 4 segments with active highlight and counter for multiple pins', () => {
    const pins = [
      createMsg({ id: 'p1' }),
      createMsg({ id: 'p2' }),
      createMsg({ id: 'p3' }),
      createMsg({ id: 'p4' }),
      createMsg({ id: 'p5' }),
    ];

    fixture.componentRef.setInput('total', 5);
    fixture.componentRef.setInput('activeIndex', 4);
    fixture.componentRef.setInput('activeMessage', pins[4]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const segments = el.querySelectorAll('.pinned-banner-segment');
    expect(segments).toHaveLength(4);
    expect(
      segments[3].classList.contains('pinned-banner-segment--active'),
    ).toBe(true);
    expect(
      el.querySelector('.pinned-banner-counter')?.textContent?.trim(),
    ).toBe('#5');
  });

  it('shows thumbnail and file label for attachment-only pinned message', () => {
    const msg = createMsg({
      content: '',
      attachments: [
        {
          id: 'att-1',
          status: EAttachmentStatus.ATTACHED,
          kind: EAttachmentKind.IMAGE,
          name: 'photo.png',
          mime: 'image/png',
          size: 1234,
          width: 100,
          height: 100,
          durationMs: null,
          url: '/files/photo.png',
          thumbnailUrl: '/files/photo-thumb.webp',
        },
      ],
    });

    fixture.componentRef.setInput('total', 1);
    fixture.componentRef.setInput('activeIndex', 0);
    fixture.componentRef.setInput('activeMessage', msg);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const img = el.querySelector<HTMLImageElement>('.pinned-banner-thumb');
    expect(img?.getAttribute('src')).toBe('/files/photo-thumb.webp');
    expect(el.querySelector('.pinned-banner-preview')?.textContent).toContain(
      'photo.png',
    );
    expect(el.querySelector('.pinned-banner-preview [tuiFade]')).toBeTruthy();
  });
});
