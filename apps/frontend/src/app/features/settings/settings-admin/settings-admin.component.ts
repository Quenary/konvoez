import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
} from '@angular/core';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
} from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import {
  appUrlSettingValueSchema,
  attachmentsKeepDaysSettingValueSchema,
  attachmentsMaxFilesPerMessageSettingValueSchema,
  DEFAULT_APP_URL,
  DEFAULT_ATTACHMENTS_ENABLED,
  DEFAULT_ATTACHMENTS_KEEP_DAYS,
  DEFAULT_ATTACHMENTS_MAX_FILE_SIZE,
  DEFAULT_ATTACHMENTS_MAX_FILES_PER_MESSAGE,
  DEFAULT_ATTACHMENTS_STRIP_IMAGE_METADATA,
  DEFAULT_ICE_SERVERS,
  DEFAULT_MAX_PINNED_MESSAGES,
  DEFAULT_PASSWORD_RECOVERY_CODE_TTL,
  DEFAULT_VAPID_EMAIL,
  DEFAULT_STREAM_MAX_BITRATE_KBPS,
  DEFAULT_VOICE_MAX_BITRATE_KBPS,
  ESettingKey,
  iceServersSettingValueSchema,
  maxPinnedMessagesSettingValueSchema,
  passwordRecoveryCodeTtlSettingValueSchema,
  SCHEMA_ERROR,
  streamBitrateMaxKbps,
  streamBitrateMinKbps,
  streamMaxBitrateKbpsSettingValueSchema,
  TSettingItemUpdate,
  TSettingsUpdate,
  vapidEmailSettingValueSchema,
  voiceBitrateMaxKbps,
  voiceBitrateMinKbps,
  voiceMaxBitrateKbpsSettingValueSchema,
} from '@konvoez/shared';
import {
  TuiButton,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiSlider,
  TuiTextfield,
  TuiTitle,
} from '@taiga-ui/core';
import { TuiForm, TuiHeader } from '@taiga-ui/layout';
import { TuiFade, TuiInputSlider, TuiSwitch, TuiTextarea } from '@taiga-ui/kit';
import { SettingsStore } from '@core/stores/settings.store';
import { PushNotificationService } from '@core/services/push-notification.service';
import { createZodFieldValidator } from '@shared/functions/zod-validator.function';
import * as z from 'zod';
import { HeaderBackButtonComponent } from '@shared/components/header-back-button/header-back-button.component';
import { RoutePageComponent } from '@shared/components/route-page/route-page.component';
import { icons } from '@constants';

function iceServersJsonValidator(
  control: AbstractControl,
): ValidationErrors | null {
  const value = control.value;
  if (!value || typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    const result = iceServersSettingValueSchema.safeParse(parsed);
    if (!result.success) {
      const message =
        result.error.issues[0]?.message ?? SCHEMA_ERROR.INVALID_SCHEMA;
      return {
        zod: message,
        invalidSchema: message,
      };
    }
    return null;
  } catch {
    return {
      zod: SCHEMA_ERROR.INVALID_SCHEMA,
      invalidSchema: SCHEMA_ERROR.INVALID_SCHEMA,
    };
  }
}

type AdminFormControlName =
  | 'appUrl'
  | 'inviteOnlySignUp'
  | 'passwordRecoveryCodeTtl'
  | 'vapidEmail'
  | 'iceServersJson'
  | 'attachmentsEnabled'
  | 'attachmentsMaxFileSizeMib'
  | 'attachmentsMaxFilesPerMessage'
  | 'attachmentsStripImageMetadata'
  | 'attachmentsKeepDays'
  | 'maxPinnedMessages'
  | 'voiceMaxBitrateKbps'
  | 'streamMaxBitrateKbps';

interface AdminSettingDescriptor {
  readonly key: ESettingKey;
  readonly controlName: AdminFormControlName;
  readonly toDto: (formValue: unknown) => unknown;
}

@Component({
  selector: 'app-settings-admin',
  imports: [
    HeaderBackButtonComponent,
    RoutePageComponent,
    NgTemplateOutlet,
    ReactiveFormsModule,
    TranslatePipe,
    TuiButton,
    TuiError,
    TuiFade,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiInputSlider,
    TuiLabel,
    TuiSlider,
    TuiSwitch,
    TuiTextarea,
    TuiTextfield,
    TuiTitle,
    TuiIcon,
  ],
  templateUrl: './settings-admin.component.html',
  styleUrl: './settings-admin.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsAdminComponent {
  protected readonly settingsStore = inject(SettingsStore);
  protected readonly pushNotificationService = inject(PushNotificationService);

  protected readonly icons = icons;
  protected readonly voiceBitrateMinKbps = voiceBitrateMinKbps;
  protected readonly voiceBitrateMaxKbps = voiceBitrateMaxKbps;
  protected readonly voiceBitrateStep = 8;
  protected readonly streamBitrateMinKbps = streamBitrateMinKbps;
  protected readonly streamBitrateMaxKbps = streamBitrateMaxKbps;
  protected readonly streamBitrateStep = 500;
  protected readonly form = new FormGroup({
    appUrl: new FormControl(DEFAULT_APP_URL, {
      nonNullable: true,
      validators: [createZodFieldValidator(appUrlSettingValueSchema)],
    }),
    inviteOnlySignUp: new FormControl(true, { nonNullable: true }),
    passwordRecoveryCodeTtl: new FormControl(
      DEFAULT_PASSWORD_RECOVERY_CODE_TTL,
      {
        nonNullable: true,
        validators: [
          createZodFieldValidator(passwordRecoveryCodeTtlSettingValueSchema),
        ],
      },
    ),
    vapidEmail: new FormControl(DEFAULT_VAPID_EMAIL, {
      nonNullable: true,
      validators: [createZodFieldValidator(vapidEmailSettingValueSchema)],
    }),
    iceServersJson: new FormControl('', {
      nonNullable: true,
      validators: [iceServersJsonValidator],
    }),
    attachmentsEnabled: new FormControl(DEFAULT_ATTACHMENTS_ENABLED, {
      nonNullable: true,
    }),
    attachmentsMaxFileSizeMib: new FormControl(
      DEFAULT_ATTACHMENTS_MAX_FILE_SIZE / (1024 * 1024),
      {
        nonNullable: true,
        validators: [
          createZodFieldValidator(
            z
              .number({ error: SCHEMA_ERROR.ATTACHMENTS_MAX_FILE_SIZE_RANGE })
              .int({ error: SCHEMA_ERROR.ATTACHMENTS_MAX_FILE_SIZE_RANGE })
              .min(1, { error: SCHEMA_ERROR.ATTACHMENTS_MAX_FILE_SIZE_RANGE })
              .max(1024, {
                error: SCHEMA_ERROR.ATTACHMENTS_MAX_FILE_SIZE_RANGE,
              }),
          ),
        ],
      },
    ),
    attachmentsMaxFilesPerMessage: new FormControl(
      DEFAULT_ATTACHMENTS_MAX_FILES_PER_MESSAGE,
      {
        nonNullable: true,
        validators: [
          createZodFieldValidator(
            attachmentsMaxFilesPerMessageSettingValueSchema,
          ),
        ],
      },
    ),
    attachmentsStripImageMetadata: new FormControl(
      DEFAULT_ATTACHMENTS_STRIP_IMAGE_METADATA,
      { nonNullable: true },
    ),
    attachmentsKeepDays: new FormControl(DEFAULT_ATTACHMENTS_KEEP_DAYS, {
      nonNullable: true,
      validators: [
        createZodFieldValidator(attachmentsKeepDaysSettingValueSchema),
      ],
    }),
    maxPinnedMessages: new FormControl(DEFAULT_MAX_PINNED_MESSAGES, {
      nonNullable: true,
      validators: [
        createZodFieldValidator(maxPinnedMessagesSettingValueSchema),
      ],
    }),
    voiceMaxBitrateKbps: new FormControl(DEFAULT_VOICE_MAX_BITRATE_KBPS, {
      nonNullable: true,
      validators: [
        createZodFieldValidator(voiceMaxBitrateKbpsSettingValueSchema),
      ],
    }),
    streamMaxBitrateKbps: new FormControl(DEFAULT_STREAM_MAX_BITRATE_KBPS, {
      nonNullable: true,
      validators: [
        createZodFieldValidator(streamMaxBitrateKbpsSettingValueSchema),
      ],
    }),
  });

  protected readonly defaultIceServers = this.stringify(DEFAULT_ICE_SERVERS);
  protected readonly locked = computed(() => {
    const envLocked = this.settingsStore.envLocked();
    return {
      appUrl: envLocked[ESettingKey.APP_URL],
      inviteOnlySignUp: envLocked[ESettingKey.INVITE_ONLY_SIGN_UP],
      passwordRecoveryCodeTtl:
        envLocked[ESettingKey.PASSWORD_RECOVERY_CODE_TTL],
      vapidEmail: envLocked[ESettingKey.VAPID_EMAIL],
      iceServersJson: envLocked[ESettingKey.ICE_SERVERS],
      attachmentsEnabled: envLocked[ESettingKey.ATTACHMENTS_ENABLED],
      attachmentsMaxFileSizeMib:
        envLocked[ESettingKey.ATTACHMENTS_MAX_FILE_SIZE],
      attachmentsMaxFilesPerMessage:
        envLocked[ESettingKey.ATTACHMENTS_MAX_FILES_PER_MESSAGE],
      attachmentsStripImageMetadata:
        envLocked[ESettingKey.ATTACHMENTS_STRIP_IMAGE_METADATA],
      attachmentsKeepDays: envLocked[ESettingKey.ATTACHMENTS_KEEP_DAYS],
      maxPinnedMessages: envLocked[ESettingKey.MAX_PINNED_MESSAGES],
      voiceMaxBitrateKbps: envLocked[ESettingKey.VOICE_MAX_BITRATE_KBPS],
      streamMaxBitrateKbps: envLocked[ESettingKey.STREAM_MAX_BITRATE_KBPS],
    };
  });

  private readonly settingDescriptors: readonly AdminSettingDescriptor[] = [
    {
      key: ESettingKey.APP_URL,
      controlName: 'appUrl',
      toDto: (val) => String(val).trim(),
    },
    {
      key: ESettingKey.INVITE_ONLY_SIGN_UP,
      controlName: 'inviteOnlySignUp',
      toDto: (val) => Boolean(val),
    },
    {
      key: ESettingKey.PASSWORD_RECOVERY_CODE_TTL,
      controlName: 'passwordRecoveryCodeTtl',
      toDto: (val) => Number(val),
    },
    {
      key: ESettingKey.VAPID_EMAIL,
      controlName: 'vapidEmail',
      toDto: (val) => String(val).trim(),
    },
    {
      key: ESettingKey.ICE_SERVERS,
      controlName: 'iceServersJson',
      toDto: (val) => JSON.parse(String(val)),
    },
    {
      key: ESettingKey.ATTACHMENTS_ENABLED,
      controlName: 'attachmentsEnabled',
      toDto: (val) => Boolean(val),
    },
    {
      key: ESettingKey.ATTACHMENTS_MAX_FILE_SIZE,
      controlName: 'attachmentsMaxFileSizeMib',
      toDto: (val) => Number(val) * 1024 * 1024,
    },
    {
      key: ESettingKey.ATTACHMENTS_MAX_FILES_PER_MESSAGE,
      controlName: 'attachmentsMaxFilesPerMessage',
      toDto: (val) => Number(val),
    },
    {
      key: ESettingKey.ATTACHMENTS_STRIP_IMAGE_METADATA,
      controlName: 'attachmentsStripImageMetadata',
      toDto: (val) => Boolean(val),
    },
    {
      key: ESettingKey.ATTACHMENTS_KEEP_DAYS,
      controlName: 'attachmentsKeepDays',
      toDto: (val) => Number(val),
    },
    {
      key: ESettingKey.MAX_PINNED_MESSAGES,
      controlName: 'maxPinnedMessages',
      toDto: (val) => Number(val),
    },
    {
      key: ESettingKey.VOICE_MAX_BITRATE_KBPS,
      controlName: 'voiceMaxBitrateKbps',
      toDto: (val) => Number(val),
    },
    {
      key: ESettingKey.STREAM_MAX_BITRATE_KBPS,
      controlName: 'streamMaxBitrateKbps',
      toDto: (val) => Number(val),
    },
  ];

  constructor() {
    effect(() => {
      const appUrl = this.settingsStore.appUrl();
      const inviteOnly = this.settingsStore.inviteOnlySignUp();
      const recoveryTtl = this.settingsStore.passwordRecoveryCodeTtl();
      const vapidEmail = this.settingsStore.vapidEmail();
      const iceServers = this.settingsStore.iceServers();
      const attachmentsEnabled = this.settingsStore.attachmentsEnabled();
      const attachmentsMaxFileSize =
        this.settingsStore.attachmentsMaxFileSize();
      const attachmentsMaxFiles =
        this.settingsStore.attachmentsMaxFilesPerMessage();
      const stripMetadata = this.settingsStore.attachmentsStripImageMetadata();
      const keepDays = this.settingsStore.attachmentsKeepDays();
      const maxPinnedMessages = this.settingsStore.maxPinnedMessages();
      const voiceMaxBitrate = this.settingsStore.voiceMaxBitrateKbps();
      const streamMaxBitrate = this.settingsStore.streamMaxBitrateKbps();
      const envLocked = this.settingsStore.envLocked();

      this.form.controls.appUrl.setValue(appUrl, { emitEvent: false });
      this.form.controls.inviteOnlySignUp.setValue(inviteOnly, {
        emitEvent: false,
      });
      this.form.controls.passwordRecoveryCodeTtl.setValue(recoveryTtl, {
        emitEvent: false,
      });
      this.form.controls.vapidEmail.setValue(vapidEmail, { emitEvent: false });
      this.form.controls.iceServersJson.setValue(this.stringify(iceServers), {
        emitEvent: false,
      });
      this.form.controls.attachmentsEnabled.setValue(attachmentsEnabled, {
        emitEvent: false,
      });
      this.form.controls.attachmentsMaxFileSizeMib.setValue(
        attachmentsMaxFileSize / (1024 * 1024),
        { emitEvent: false },
      );
      this.form.controls.attachmentsMaxFilesPerMessage.setValue(
        attachmentsMaxFiles,
        { emitEvent: false },
      );
      this.form.controls.attachmentsStripImageMetadata.setValue(stripMetadata, {
        emitEvent: false,
      });
      this.form.controls.attachmentsKeepDays.setValue(keepDays, {
        emitEvent: false,
      });
      this.form.controls.maxPinnedMessages.setValue(maxPinnedMessages, {
        emitEvent: false,
      });
      this.form.controls.voiceMaxBitrateKbps.setValue(voiceMaxBitrate, {
        emitEvent: false,
      });
      this.form.controls.streamMaxBitrateKbps.setValue(streamMaxBitrate, {
        emitEvent: false,
      });

      for (const descriptor of this.settingDescriptors) {
        const control = this.form.controls[descriptor.controlName];
        if (envLocked[descriptor.key]) {
          control.disable({ emitEvent: false });
        } else {
          control.enable({ emitEvent: false });
        }
      }
    });
  }

  protected get iceServersError(): string | null {
    return this.form.controls.iceServersJson.errors?.['invalidSchema'] ?? null;
  }

  protected get vapidEmailError(): string | null {
    return (
      this.form.controls.vapidEmail.errors?.['zod'] ??
      this.form.controls.vapidEmail.errors?.['invalidSchema'] ??
      null
    );
  }

  protected get voiceMaxBitrateError(): string | null {
    return (
      this.form.controls.voiceMaxBitrateKbps.errors?.['zod'] ??
      this.form.controls.voiceMaxBitrateKbps.errors?.['invalidSchema'] ??
      null
    );
  }

  protected get streamMaxBitrateError(): string | null {
    return (
      this.form.controls.streamMaxBitrateKbps.errors?.['zod'] ??
      this.form.controls.streamMaxBitrateKbps.errors?.['invalidSchema'] ??
      null
    );
  }

  protected onSubmit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const updates: TSettingsUpdate = [];

    for (const descriptor of this.settingDescriptors) {
      const control = this.form.controls[descriptor.controlName];
      if (control.dirty && control.enabled) {
        updates.push({
          key: descriptor.key,
          value: descriptor.toDto(control.getRawValue()),
        } as TSettingItemUpdate);
      }
    }

    if (updates.length === 0) {
      return;
    }

    this.settingsStore.updateSettings(updates);
    if (updates.some((item) => item.key === ESettingKey.VAPID_EMAIL)) {
      this.pushNotificationService.loadServerKey().subscribe();
    }
    this.form.markAsPristine();
    this.form.markAsUntouched();
  }

  private stringify(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }
}
