import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { TuiDataList, TuiOptGroup, TuiOption } from '@taiga-ui/core';
import { IUserSafe } from '@konvoez/shared';

import { icons } from '@constants';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import { DirectChatsStore } from '../direct-chats.store';

@Component({
  selector: 'app-direct-chat-context-menu',
  imports: [TranslatePipe, TuiDataList, TuiOptGroup, TuiOption],
  templateUrl: './direct-chat-context-menu.component.html',
  styleUrl: './direct-chat-context-menu.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DirectChatContextMenuComponent {
  private readonly ngrxStore = inject(Store);
  private readonly directChatsStore = inject(DirectChatsStore);

  public readonly user = input.required<IUserSafe>();
  public readonly closeMenu = output<void>();

  protected readonly icons = icons;
  private readonly currentUser = this.ngrxStore.selectSignal(selectCurrentUser);

  protected readonly isSelf = computed(() => {
    const current = this.currentUser();
    const user = this.user();
    return current?.id === user.id;
  });

  protected readonly isPinned = computed(() => {
    const user = this.user();
    return this.directChatsStore.pinnedUserIds().includes(user.id);
  });

  protected readonly canTogglePin = computed(() => {
    const user = this.user();
    const isPinned = this.isPinned();
    const persistedChatIds = this.directChatsStore.persistedChatIds();
    return isPinned || persistedChatIds.includes(user.id);
  });

  protected onTogglePin(): void {
    const user = this.user();
    if (this.isPinned()) {
      this.directChatsStore.unpinChat(user);
    } else {
      this.directChatsStore.pinChat(user);
    }
    this.closeMenu.emit();
  }
}
