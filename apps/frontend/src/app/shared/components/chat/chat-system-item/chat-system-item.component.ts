import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TuiFade } from '@taiga-ui/kit';

@Component({
  selector: 'app-chat-system-item',
  imports: [TuiFade],
  templateUrl: './chat-system-item.component.html',
  styleUrl: './chat-system-item.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatSystemItemComponent {
  public readonly text = input<string | null>(null);
}
