import {
  ChangeDetectionStrategy,
  Component,
  effect,
  input,
  output,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { TuiAutoFocus } from '@taiga-ui/cdk';
import { TuiButton, TuiHint, TuiInput, TuiTextfield } from '@taiga-ui/core';
import { icons } from '@constants';

@Component({
  selector: 'app-chat-search-field',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
    TuiTextfield,
    TuiInput,
    TuiButton,
    TuiHint,
    TuiAutoFocus,
  ],
  templateUrl: './chat-search-field.component.html',
  styleUrl: './chat-search-field.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatSearchFieldComponent {
  public readonly control = input.required<FormControl<string>>();
  public readonly cleared = output<void>();
  public readonly closed = output<void>();

  protected readonly icons = icons;
  protected readonly hasValue = signal(false);

  constructor() {
    effect((onCleanup) => {
      const control = this.control();
      const sync = (value: string): void => {
        this.hasValue.set(value.length > 0);
      };
      sync(control.value);
      const subscription = control.valueChanges.subscribe(sync);
      onCleanup(() => subscription.unsubscribe());
    });
  }
}
