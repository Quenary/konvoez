import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiFade } from '@taiga-ui/kit';
import { icons } from '@constants';
import { toChatKey } from '@shared/components/chat/composer-drafts';
import { MessageDraftsStore } from '@shared/components/chat/message-drafts.store';
import { TextContentPipe } from '@shared/pipes/text-content.pipe';

@Component({
  selector: 'app-message-draft-slot',
  imports: [TuiHint, TuiIcon, TranslatePipe, TuiFade, TextContentPipe],
  templateUrl: './message-draft-slot.component.html',
  styleUrl: './message-draft-slot.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageDraftSlotComponent {
  private readonly messageDraftsStore = inject(MessageDraftsStore);

  public readonly roomId = input<number | null>(null);
  public readonly recipientId = input<number | null>(null);
  public readonly withText = input<boolean>(true);

  protected readonly icons = icons;
  protected readonly draft = computed(() => {
    const roomId = this.roomId();
    const recipientId = this.recipientId();
    const drafts = this.messageDraftsStore.entityMap();
    const key = toChatKey(roomId, recipientId);
    return key ? (drafts[key] ?? null) : null;
  });
}
