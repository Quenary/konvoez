import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  TuiDataList,
  TuiDropdown,
  TuiNotificationService,
  TuiOption,
} from '@taiga-ui/core';
import { TuiAutoColorPipe } from '@taiga-ui/kit';
import { canDeleteTextRoomMessage } from '@konvoez/shared';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import { RolesStore } from '@core/stores/roles.store';
import { UsersStore } from '@core/stores/users.store';
import { TextContentPipe } from '@shared/pipes/text-content.pipe';
import { icons } from '@constants';
import { ChatStore, IMessageEntity } from '../chat.store';
import { ChatSystemItemComponent } from '../chat-system-item/chat-system-item.component';

@Component({
  selector: 'app-chat-service-message',
  imports: [
    ChatSystemItemComponent,
    TranslatePipe,
    TextContentPipe,
    TuiAutoColorPipe,
    TuiDropdown,
    TuiDataList,
    TuiOption,
  ],
  host: {
    '[attr.data-message-id]': 'message().id',
  },
  templateUrl: './chat-service-message.component.html',
  styleUrl: './chat-service-message.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatServiceMessageComponent {
  protected readonly rolesStore = inject(RolesStore);
  private readonly chatStore = inject(ChatStore);
  private readonly usersStore = inject(UsersStore);
  private readonly translateService = inject(TranslateService);
  private readonly tuiNotificationService = inject(TuiNotificationService);
  private readonly currentUser = inject(Store).selectSignal(selectCurrentUser);

  public readonly message = input.required<IMessageEntity>();
  protected readonly icons = icons;

  protected readonly usersById = computed(() => this.usersStore.entityMap());

  protected readonly actorName = computed(() => {
    const msg = this.message();
    const user = this.usersStore.entityMap()[msg.senderId];
    return user?.username ?? msg.senderUsername;
  });

  protected readonly isRoomMessage = computed(
    () => this.message().roomId != null,
  );

  protected readonly canDelete = computed(() =>
    canDeleteTextRoomMessage(this.message(), this.currentUser()),
  );

  protected onTargetClick(): void {
    const reply = this.message().replyTo;
    if (!reply || reply.isDeleted) {
      this.tuiNotificationService
        .open(this.translateService.instant('ROOMS.ORIGINAL_MESSAGE_DELETED'), {
          appearance: 'info',
          autoClose: 3000,
        })
        .subscribe();
      return;
    }
    this.chatStore.jumpToMessage(reply.id);
  }

  protected deleteMessage(close?: unknown): void {
    if (typeof close === 'function') {
      close();
    }
    this.chatStore.deleteMessage(this.message().id);
  }
}
