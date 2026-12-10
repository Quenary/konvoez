import { Sanitizer, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { TuiHintDirective } from '@taiga-ui/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesStore } from '@core/stores/roles.store';
import { UsersStore } from '@core/stores/users.store';
import { MessageDraftsStore } from '@shared/components/chat/message-drafts.store';
import { MessageDraftSlotComponent } from './message-draft-slot.component';

describe('MessageDraftSlotComponent', () => {
  let fixture: ComponentFixture<MessageDraftSlotComponent>;

  const drafts = signal<
    Record<string, { id: string; content: string; updatedAt: Date }>
  >({});

  beforeEach(async () => {
    drafts.set({});

    await TestBed.configureTestingModule({
      imports: [MessageDraftSlotComponent],
      providers: [
        provideTranslateService(),
        {
          provide: Sanitizer,
          useValue: {
            sanitize: vi.fn((_ctx: unknown, val: string | null) => val ?? ''),
          },
        },
        { provide: UsersStore, useValue: { entityMap: signal({}) } },
        { provide: RolesStore, useValue: { rolesById: signal({}) } },
        { provide: MessageDraftsStore, useValue: { entityMap: drafts } },
      ],
    }).compileComponents();

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {
      CHAT: { DRAFT_HINT: 'Draft: {{content}}' },
    });
    translate.use('en');

    fixture = TestBed.createComponent(MessageDraftSlotComponent);
    fixture.detectChanges();
  });

  it('renders nothing when the chat has no draft', () => {
    fixture.componentRef.setInput('roomId', 4);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.draft')).toBeNull();
    expect(el.querySelector('tui-icon')).toBeNull();
  });

  it('shows the draft text, warning icon, and hint by default', () => {
    drafts.set({
      'room:4': {
        id: 'room:4',
        content: '<p>hello <b>draft</b></p>',
        updatedAt: new Date(),
      },
    });
    fixture.componentRef.setInput('roomId', 4);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const icon = el.querySelector<HTMLElement>('tui-icon.draft-icon');
    const content = el.querySelector<HTMLElement>('.draft-content');
    const hint = fixture.debugElement.query(By.directive(TuiHintDirective));
    expect(icon?.getAttribute('style')).toContain('message-circle-more');
    expect(hint?.injector.get(TuiHintDirective).content()).toBe(
      'Draft: hello draft',
    );
    expect(content?.textContent?.trim()).toBe('hello draft');
  });

  it('hides the draft text when withText is false', () => {
    drafts.set({
      'room:4': {
        id: 'room:4',
        content: '<p>hidden text</p>',
        updatedAt: new Date(),
      },
    });
    fixture.componentRef.setInput('roomId', 4);
    fixture.componentRef.setInput('withText', false);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const hint = fixture.debugElement.query(By.directive(TuiHintDirective));
    expect(el.querySelector('.draft-content')).toBeNull();
    expect(el.textContent).not.toContain('hidden text');
    expect(el.querySelector('tui-icon.draft-icon')).toBeTruthy();
    expect(hint?.injector.get(TuiHintDirective).content()).toBe(
      'Draft: hidden text',
    );
  });

  it('reads a direct-chat draft by recipient', () => {
    drafts.set({
      'dm:8': {
        id: 'dm:8',
        content: '<p>ping</p>',
        updatedAt: new Date(),
      },
    });
    fixture.componentRef.setInput('recipientId', 8);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.draft-content')?.textContent?.trim()).toBe(
      'ping',
    );
    expect(el.querySelector('tui-icon.draft-icon')).toBeTruthy();
  });
});
