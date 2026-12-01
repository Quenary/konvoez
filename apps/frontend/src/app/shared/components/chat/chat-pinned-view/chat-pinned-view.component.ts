import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { debounceTime, distinctUntilChanged } from 'rxjs';
import { TuiResponsiveDialogService } from '@taiga-ui/addon-mobile';
import { TuiButton, TuiHint, TuiLoader, TuiTitle } from '@taiga-ui/core';
import { TUI_CONFIRM, TuiConfirmData, TuiFade } from '@taiga-ui/kit';
import { TuiHeader } from '@taiga-ui/layout';
import { icons } from '@constants';
import { ChatMessagesListComponent } from '../chat-messages-list/chat-messages-list.component';
import { ChatSearchFieldComponent } from '../chat-search-field/chat-search-field.component';
import { PinnedChatStore } from '../pinned-chat.store';

@Component({
  selector: 'app-chat-pinned-view',
  imports: [
    ChatMessagesListComponent,
    ChatSearchFieldComponent,
    TranslatePipe,
    TuiButton,
    TuiHint,
    TuiLoader,
    TuiTitle,
    TuiHeader,
    TuiFade,
  ],
  templateUrl: './chat-pinned-view.component.html',
  styleUrl: './chat-pinned-view.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPinnedViewComponent {
  protected readonly pinnedStore = inject(PinnedChatStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly translateService = inject(TranslateService);
  private readonly responsiveDialogService = inject(TuiResponsiveDialogService);

  public readonly canPin = input<boolean>(false);
  public readonly closeView = output<void>();

  protected readonly icons = icons;
  protected readonly pinnedSearchControl = new FormControl<string>('', {
    nonNullable: true,
  });
  protected readonly pinnedSearchOpen = signal(false);
  protected readonly pinnedCountLabel = computed(() => {
    const count = this.pinnedStore.count();
    return this.pinnedCountText(count, this.translateLang());
  });

  constructor() {
    this.pinnedSearchControl.valueChanges
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((query) => {
        this.pinnedStore.setPinnedSearchQuery(query);
      });
  }

  protected togglePinnedSearch(): void {
    const next = !this.pinnedSearchOpen();
    this.pinnedSearchOpen.set(next);
    if (!next && this.pinnedSearchControl.value) {
      this.clearPinnedSearch();
    }
  }

  protected clearPinnedSearch(): void {
    this.pinnedSearchControl.setValue('');
  }

  protected confirmUnpinAll(): void {
    const count = this.pinnedStore.count();
    this.responsiveDialogService
      .open<boolean>(TUI_CONFIRM, {
        label: this.translateService.instant('ROOMS.UNPIN_ALL'),
        data: {
          content: this.translateService.instant('ROOMS.UNPIN_ALL_CONFIRM', {
            count,
          }),
          yes: this.translateService.instant('ROOMS.UNPIN_ALL'),
          no: this.translateService.instant('GENERAL.CANCEL'),
          appearance: 'negative',
        } satisfies TuiConfirmData,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (confirmed) {
          this.pinnedStore.unpinAllMessages();
        }
      });
  }

  private translateLang(): string {
    const current = this.translateService.getCurrentLang;
    const value =
      typeof current === 'function'
        ? current.call(this.translateService)
        : this.translateService.currentLang;
    return (typeof value === 'string' && value) || 'ru';
  }

  private pinnedCountText(count: number, lang: string): string {
    let rule: Intl.LDMLPluralRule;
    try {
      rule = new Intl.PluralRules(lang).select(count);
    } catch {
      rule = 'other';
    }
    const specificKey = `ROOMS.PINNED_COUNT.${rule.toUpperCase()}`;
    const translated = this.translateService.instant(specificKey, { count });
    if (translated !== specificKey) {
      return translated;
    }
    return this.translateService.instant('ROOMS.PINNED_COUNT.OTHER', {
      count,
    });
  }
}
