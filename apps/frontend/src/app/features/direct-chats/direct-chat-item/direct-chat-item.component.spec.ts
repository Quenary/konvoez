import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Sanitizer, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { provideTranslateService } from '@ngx-translate/core';
import { provideStore } from '@ngrx/store';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import { DirectChatItemComponent } from './direct-chat-item.component';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { UnreadMarksStore } from '@core/chat/unread-marks.store';
import { RolesStore } from '@core/stores/roles.store';
import { UsersStore } from '@core/stores/users.store';
import { MessageDraftsStore } from '@shared/components/chat/message-drafts.store';
import { IUserSafe } from '@konvoez/shared';
import { icons } from '@constants';

describe('DirectChatItemComponent', () => {
  let component: DirectChatItemComponent;
  let fixture: ComponentFixture<DirectChatItemComponent>;

  const currentUser: IUserSafe = {
    id: 1,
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

  const otherUser: IUserSafe = {
    id: 2,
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

  const mockUnreadCountsStore = {
    directUnreadCount: vi.fn((userId: number) => (userId === 2 ? 5 : 3)),
  };
  const isDirectMarked = vi.fn().mockReturnValue(false);

  const onlineMap = signal<Record<number, boolean>>({});
  const drafts = signal<
    Record<string, { id: string; content: string; updatedAt: Date }>
  >({});
  const mockUsersStore = {
    onlineMap,
    entityMap: signal({}),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    onlineMap.set({});
    drafts.set({});
    isDirectMarked.mockReturnValue(false);
    // Other specs override this selector through MockStore. With Vitest
    // isolation disabled, that result survives until resetSelectors().
    selectCurrentUser.release();
    selectCurrentUser.clearResult();

    await TestBed.configureTestingModule({
      imports: [DirectChatItemComponent],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        provideStore({
          auth: () => ({ user: currentUser }),
        }),
        {
          provide: Sanitizer,
          useValue: {
            sanitize: vi.fn((_ctx: unknown, val: string | null) => val ?? ''),
          },
        },
        { provide: UnreadCountsStore, useValue: mockUnreadCountsStore },
        {
          provide: UnreadMarksStore,
          useValue: { isDirectMarked },
        },
        { provide: RolesStore, useValue: { rolesById: signal({}) } },
        { provide: UsersStore, useValue: mockUsersStore },
        { provide: MessageDraftsStore, useValue: { entityMap: drafts } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DirectChatItemComponent);
    component = fixture.componentInstance;
  });

  it('renders standard user direct chat item with avatar, names, and unread badge', async () => {
    fixture.componentRef.setInput('user', otherUser);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component['isSelf']()).toBe(false);

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('bob');
    expect(el.textContent).toContain('Bob Builder');
    expect(el.querySelector('app-user-avatar')).toBeTruthy();
    expect(
      el.querySelector('tui-badge-notification')?.textContent?.trim(),
    ).toBe('5');
    expect(el.querySelector(`[tuiAvatar="${icons.bookmark}"]`)).toBeNull();
  });

  it('shows a numberless badge when Saved Messages is marked unread', async () => {
    isDirectMarked.mockReturnValue(true);
    fixture.componentRef.setInput('user', currentUser);
    fixture.detectChanges();
    await fixture.whenStable();

    const badge = fixture.nativeElement.querySelector('tui-badge-notification');
    expect(badge).toBeTruthy();
    expect(badge?.textContent?.trim()).toBe('');
    expect(badge?.getAttribute('aria-label')).toBe('DIRECT.MARKED_UNREAD');
  });

  it('renders Saved Messages item with bookmark icon and no unread badge when user is self', async () => {
    fixture.componentRef.setInput('user', currentUser);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component['isSelf']()).toBe(true);

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('DIRECT.SAVED_MESSAGES');
    expect(el.textContent).not.toContain('Alice Wonderland');
    expect(el.querySelector('app-user-avatar')).toBeNull();
    expect(el.querySelector('div[tuiAvatar]')).toBeTruthy();
    expect(el.querySelector('tui-badge-notification')).toBeNull();
  });

  it('emits selected output on button click', async () => {
    fixture.componentRef.setInput('user', otherUser);
    fixture.detectChanges();
    await fixture.whenStable();

    const selectedSpy = vi.fn();
    component.selected.subscribe(selectedSpy);

    const button: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');
    button.click();

    expect(selectedSpy).toHaveBeenCalledWith(otherUser);
  });

  it('renders online badge when other user is online', async () => {
    onlineMap.set({ [otherUser.id]: true });
    fixture.componentRef.setInput('user', otherUser);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component['isOnline']()).toBe(true);
    const el: HTMLElement = fixture.nativeElement;
    const badge = el.querySelector('.online-badge');
    expect(badge).toBeTruthy();
    expect(badge?.getAttribute('size')).toBe('s');
    expect(badge?.getAttribute('tuislot')).toBe('bottom');
  });

  it('does not render online badge when other user is offline', async () => {
    onlineMap.set({});
    fixture.componentRef.setInput('user', otherUser);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component['isOnline']()).toBe(false);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.online-badge')).toBeNull();
  });

  it('does not render a pin icon by default', async () => {
    fixture.componentRef.setInput('user', otherUser);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('.pin-icon')).toBeNull();
  });

  it('shows a pin icon between the draft and the chevron', async () => {
    drafts.set({
      'dm:2': {
        id: 'dm:2',
        content: '<p>dm draft</p>',
        updatedAt: new Date(),
      },
    });
    fixture.componentRef.setInput('user', otherUser);
    fixture.componentRef.setInput('pinned', true);
    fixture.detectChanges();
    await fixture.whenStable();

    const el: HTMLElement = fixture.nativeElement;
    const draft = el.querySelector('.draft-icon');
    const pin = el.querySelector('.pin-icon');
    const chevron = [...el.querySelectorAll('tui-icon')].find((icon) =>
      (icon.getAttribute('style') ?? '').includes('chevron-right'),
    );
    expect(pin?.getAttribute('aria-label')).toBe('DIRECT.PINNED');
    expect(draft).toBeTruthy();
    expect(pin).toBeTruthy();
    expect(chevron).toBeTruthy();
    if (!draft || !pin || !chevron) {
      return;
    }
    expect(
      draft.compareDocumentPosition(pin) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      pin.compareDocumentPosition(chevron) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows a draft icon to the left of the chevron', async () => {
    drafts.set({
      'dm:2': {
        id: 'dm:2',
        content: '<p>dm draft</p>',
        updatedAt: new Date(),
      },
    });
    fixture.componentRef.setInput('user', otherUser);
    fixture.detectChanges();
    await fixture.whenStable();

    const el: HTMLElement = fixture.nativeElement;
    const icons = [...el.querySelectorAll('tui-icon')].map(
      (icon) => icon.getAttribute('style') ?? '',
    );
    const draftAt = icons.findIndex((style) =>
      style.includes('message-circle-more'),
    );
    const chevronAt = icons.findIndex((style) =>
      style.includes('chevron-right'),
    );
    expect(draftAt).toBeGreaterThanOrEqual(0);
    expect(chevronAt).toBeGreaterThan(draftAt);
    expect(el.textContent).toContain('dm draft');
  });

  it('does not render online badge for self even if in onlineMap', async () => {
    onlineMap.set({ [currentUser.id]: true });
    fixture.componentRef.setInput('user', currentUser);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component['isOnline']()).toBe(false);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.online-badge')).toBeNull();
  });
});
