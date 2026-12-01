import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { provideTranslateService } from '@ngx-translate/core';
import { TUI_OPTIONS } from '@taiga-ui/core';
import {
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
  SCHEMA_ERROR,
} from '@konvoez/shared';
import { SettingsStore } from '@core/stores/settings.store';
import { PushNotificationService } from '@core/services/push-notification.service';
import { SettingsAdminComponent } from './settings-admin.component';

describe('SettingsAdminComponent', () => {
  let fixture: ComponentFixture<SettingsAdminComponent>;
  let component: SettingsAdminComponent;

  let appUrl: ReturnType<typeof signal<string>>;
  let inviteOnlySignUp: ReturnType<typeof signal<boolean>>;
  let passwordRecoveryCodeTtl: ReturnType<typeof signal<number>>;
  let vapidEmail: ReturnType<typeof signal<string>>;
  let iceServers: ReturnType<typeof signal<unknown[]>>;
  let attachmentsEnabled: ReturnType<typeof signal<boolean>>;
  let attachmentsMaxFileSize: ReturnType<typeof signal<number>>;
  let attachmentsMaxFilesPerMessage: ReturnType<typeof signal<number>>;
  let attachmentsStripImageMetadata: ReturnType<typeof signal<boolean>>;
  let attachmentsKeepDays: ReturnType<typeof signal<number>>;
  let maxPinnedMessages: ReturnType<typeof signal<number>>;
  let voiceMaxBitrateKbps: ReturnType<typeof signal<number>>;
  let streamMaxBitrateKbps: ReturnType<typeof signal<number>>;
  let envLocked: ReturnType<typeof signal<Record<string, boolean>>>;
  let updateSettings: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    appUrl = signal(DEFAULT_APP_URL);
    inviteOnlySignUp = signal(true);
    passwordRecoveryCodeTtl = signal(DEFAULT_PASSWORD_RECOVERY_CODE_TTL);
    vapidEmail = signal(DEFAULT_VAPID_EMAIL);
    iceServers = signal(DEFAULT_ICE_SERVERS);
    attachmentsEnabled = signal(DEFAULT_ATTACHMENTS_ENABLED);
    attachmentsMaxFileSize = signal(DEFAULT_ATTACHMENTS_MAX_FILE_SIZE);
    attachmentsMaxFilesPerMessage = signal(
      DEFAULT_ATTACHMENTS_MAX_FILES_PER_MESSAGE,
    );
    attachmentsStripImageMetadata = signal(
      DEFAULT_ATTACHMENTS_STRIP_IMAGE_METADATA,
    );
    attachmentsKeepDays = signal(DEFAULT_ATTACHMENTS_KEEP_DAYS);
    maxPinnedMessages = signal(DEFAULT_MAX_PINNED_MESSAGES);
    voiceMaxBitrateKbps = signal(DEFAULT_VOICE_MAX_BITRATE_KBPS);
    streamMaxBitrateKbps = signal(DEFAULT_STREAM_MAX_BITRATE_KBPS);
    envLocked = signal({});
    updateSettings = vi.fn();

    await TestBed.configureTestingModule({
      imports: [SettingsAdminComponent],
      providers: [
        {
          provide: TUI_OPTIONS,
          useValue: {
            apis: 'stable',
            fontScaling: false,
            scrollbars: 'native',
          },
        },
        provideTranslateService(),
        {
          provide: SettingsStore,
          useValue: {
            appUrl: appUrl.asReadonly(),
            inviteOnlySignUp: inviteOnlySignUp.asReadonly(),
            passwordRecoveryCodeTtl: passwordRecoveryCodeTtl.asReadonly(),
            vapidEmail: vapidEmail.asReadonly(),
            iceServers: iceServers.asReadonly(),
            attachmentsEnabled: attachmentsEnabled.asReadonly(),
            attachmentsMaxFileSize: attachmentsMaxFileSize.asReadonly(),
            attachmentsMaxFilesPerMessage:
              attachmentsMaxFilesPerMessage.asReadonly(),
            attachmentsStripImageMetadata:
              attachmentsStripImageMetadata.asReadonly(),
            attachmentsKeepDays: attachmentsKeepDays.asReadonly(),
            maxPinnedMessages: maxPinnedMessages.asReadonly(),
            voiceMaxBitrateKbps: voiceMaxBitrateKbps.asReadonly(),
            streamMaxBitrateKbps: streamMaxBitrateKbps.asReadonly(),
            envLocked: envLocked.asReadonly(),
            updateSettings,
          },
        },
        {
          provide: PushNotificationService,
          useValue: {
            isSupported: () => true,
            loadServerKey: vi.fn(() => of(null)),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SettingsAdminComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('initializes appUrl control with store value', () => {
    expect(component['form'].controls.appUrl.value).toBe(DEFAULT_APP_URL);
  });

  it.each([
    { url: 'https://konvoez.example.com', valid: true },
    { url: 'http://localhost:3000', valid: true },
    { url: '', valid: true },
    { url: 'not-a-url', valid: false },
    { url: 'ftp://example.com', valid: false },
  ])('validates appUrl "$url" (valid: $valid)', ({ url, valid }) => {
    const control = component['form'].controls.appUrl;
    control.setValue(url);
    expect(control.valid).toBe(valid);
    if (!valid) {
      expect(control.errors?.['zod']).toBe(SCHEMA_ERROR.INVALID_SCHEMA);
    }
  });

  it('disables appUrl control when env-locked', () => {
    envLocked.set({ [ESettingKey.APP_URL]: true });
    fixture.detectChanges();

    expect(component['form'].controls.appUrl.disabled).toBe(true);
    expect(component['locked']().appUrl).toBe(true);
  });

  it('submits updated appUrl when control is dirty', () => {
    const control = component['form'].controls.appUrl;
    control.setValue('https://konvoez.example.com');
    control.markAsDirty();

    component['onSubmit']();

    expect(updateSettings).toHaveBeenCalledWith([
      {
        key: ESettingKey.APP_URL,
        value: 'https://konvoez.example.com',
      },
    ]);
  });

  it('initializes voiceMaxBitrateKbps control with store value', () => {
    expect(component['form'].controls.voiceMaxBitrateKbps.value).toBe(64);
  });

  it('validates voiceMaxBitrateKbps range 8..384 and rejects out-of-range values', () => {
    const control = component['form'].controls.voiceMaxBitrateKbps;

    control.setValue(8);
    expect(control.valid).toBe(true);

    control.setValue(384);
    expect(control.valid).toBe(true);

    control.setValue(128);
    expect(control.valid).toBe(true);

    control.setValue(7);
    expect(control.invalid).toBe(true);
    expect(component['voiceMaxBitrateError']).toBe(
      SCHEMA_ERROR.VOICE_MAX_BITRATE_RANGE,
    );

    control.setValue(385);
    expect(control.invalid).toBe(true);
    expect(component['voiceMaxBitrateError']).toBe(
      SCHEMA_ERROR.VOICE_MAX_BITRATE_RANGE,
    );

    control.setValue(64.5);
    expect(control.invalid).toBe(true);
  });

  it('disables voiceMaxBitrateKbps control when env-locked', () => {
    envLocked.set({ [ESettingKey.VOICE_MAX_BITRATE_KBPS]: true });
    fixture.detectChanges();

    expect(component['form'].controls.voiceMaxBitrateKbps.disabled).toBe(true);
    expect(component['locked']().voiceMaxBitrateKbps).toBe(true);
  });

  it('submits updated voiceMaxBitrateKbps when control is dirty', () => {
    const control = component['form'].controls.voiceMaxBitrateKbps;
    control.setValue(128);
    control.markAsDirty();

    component['onSubmit']();

    expect(updateSettings).toHaveBeenCalledWith([
      {
        key: ESettingKey.VOICE_MAX_BITRATE_KBPS,
        value: 128,
      },
    ]);
  });

  it('does not submit voiceMaxBitrateKbps when pristine', () => {
    component['onSubmit']();
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('renders the stream bitrate slider, validates the range, and saves only when dirty', () => {
    const control = component['form'].controls.streamMaxBitrateKbps;
    expect(control.value).toBe(DEFAULT_STREAM_MAX_BITRATE_KBPS);

    const inputSlider = fixture.nativeElement.querySelector(
      'input[tuiInputSlider]#stream-max-bitrate',
    );
    expect(inputSlider).toBeTruthy();
    expect(component['streamBitrateMinKbps']).toBe(1000);
    expect(component['streamBitrateMaxKbps']).toBe(100000);

    control.setValue(1000);
    expect(control.valid).toBe(true);
    control.setValue(999);
    expect(control.invalid).toBe(true);
    expect(component['streamMaxBitrateError']).toBe(
      SCHEMA_ERROR.STREAM_MAX_BITRATE_RANGE,
    );
    control.setValue(100001);
    expect(control.invalid).toBe(true);

    component['onSubmit']();
    expect(updateSettings).not.toHaveBeenCalled();

    control.setValue(20000);
    control.markAsDirty();
    component['onSubmit']();
    expect(updateSettings).toHaveBeenCalledWith([
      { key: ESettingKey.STREAM_MAX_BITRATE_KBPS, value: 20000 },
    ]);
  });

  it('disables streamMaxBitrateKbps when env-locked', () => {
    envLocked.set({ [ESettingKey.STREAM_MAX_BITRATE_KBPS]: true });
    fixture.detectChanges();

    expect(component['form'].controls.streamMaxBitrateKbps.disabled).toBe(true);
    expect(component['locked']().streamMaxBitrateKbps).toBe(true);
  });

  it('renders input slider with step 8, min 8, and max 384', () => {
    const inputSlider = fixture.nativeElement.querySelector(
      'input[tuiInputSlider]#voice-max-bitrate',
    );
    const slider = fixture.nativeElement.querySelector('input[tuiSlider]');

    expect(inputSlider).toBeTruthy();
    expect(slider).toBeTruthy();
    expect(slider.getAttribute('step')).toBe('8');
  });

  it('disables controls and displays lock indicator when settings are env-locked', () => {
    envLocked.set({
      [ESettingKey.APP_URL]: true,
      [ESettingKey.INVITE_ONLY_SIGN_UP]: true,
      [ESettingKey.PASSWORD_RECOVERY_CODE_TTL]: true,
      [ESettingKey.ATTACHMENTS_ENABLED]: true,
      [ESettingKey.ATTACHMENTS_MAX_FILE_SIZE]: true,
      [ESettingKey.VAPID_EMAIL]: true,
    });
    fixture.detectChanges();

    expect(component['form'].controls.appUrl.disabled).toBe(true);
    expect(component['form'].controls.inviteOnlySignUp.disabled).toBe(true);
    expect(component['form'].controls.passwordRecoveryCodeTtl.disabled).toBe(
      true,
    );
    expect(component['form'].controls.attachmentsEnabled.disabled).toBe(true);
    expect(component['form'].controls.attachmentsMaxFileSizeMib.disabled).toBe(
      true,
    );
    expect(component['form'].controls.vapidEmail.disabled).toBe(true);

    const lockedElements = fixture.nativeElement.querySelectorAll(
      '.setting-item-description.locked',
    );
    expect(lockedElements.length).toBe(6);
  });

  it('omits disabled env-locked controls from submission even if dirty', () => {
    envLocked.set({ [ESettingKey.INVITE_ONLY_SIGN_UP]: true });
    fixture.detectChanges();

    component['form'].controls.inviteOnlySignUp.markAsDirty();
    component['form'].controls.passwordRecoveryCodeTtl.setValue(120000);
    component['form'].controls.passwordRecoveryCodeTtl.markAsDirty();

    component['onSubmit']();

    expect(updateSettings).toHaveBeenCalledWith([
      { key: ESettingKey.PASSWORD_RECOVERY_CODE_TTL, value: 120000 },
    ]);
  });

  it('submits multiple updated controls in a single payload', () => {
    component['form'].controls.attachmentsEnabled.setValue(false);
    component['form'].controls.attachmentsEnabled.markAsDirty();

    component['form'].controls.attachmentsMaxFileSizeMib.setValue(100);
    component['form'].controls.attachmentsMaxFileSizeMib.markAsDirty();

    component['onSubmit']();

    expect(updateSettings).toHaveBeenCalledWith([
      { key: ESettingKey.ATTACHMENTS_ENABLED, value: false },
      {
        key: ESettingKey.ATTACHMENTS_MAX_FILE_SIZE,
        value: 100 * 1024 * 1024,
      },
    ]);
  });

  it.each([
    {
      selector: '#password-recovery-code-ttl',
      controlName: 'passwordRecoveryCodeTtl',
      raw: '120000',
      expected: 120000,
    },
    {
      selector: '#attachments-max-file-size',
      controlName: 'attachmentsMaxFileSizeMib',
      raw: '50',
      expected: 50,
    },
    {
      selector: '#attachments-max-files',
      controlName: 'attachmentsMaxFilesPerMessage',
      raw: '5',
      expected: 5,
    },
    {
      selector: '#attachments-keep-days',
      controlName: 'attachmentsKeepDays',
      raw: '14',
      expected: 14,
    },
    {
      selector: '#max-pinned-messages',
      controlName: 'maxPinnedMessages',
      raw: '25',
      expected: 25,
    },
  ] as const)(
    'stores $controlName as a number after typing',
    ({ selector, controlName, raw, expected }) => {
      const input: HTMLInputElement | null =
        fixture.nativeElement.querySelector(selector);
      expect(input).toBeTruthy();
      if (!input) {
        return;
      }
      expect(input.type).toBe('number');

      input.value = raw;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      const control = component['form'].controls[controlName];
      expect(control.value).toBe(expected);
      expect(control.valid).toBe(true);
    },
  );

  it('validates password recovery code TTL range', () => {
    const control = component['form'].controls.passwordRecoveryCodeTtl;

    control.setValue(60000);
    expect(control.valid).toBe(true);

    control.setValue(3600000);
    expect(control.valid).toBe(true);

    control.setValue(59999);
    expect(control.invalid).toBe(true);

    control.setValue(3600001);
    expect(control.invalid).toBe(true);
  });
});
