export const NATIVE_NOTIFICATIONS_SWITCH_CHANNEL = "praxa:native-notifications-switch";
export const NATIVE_NOTIFICATIONS_SWITCH_CHANGED = "praxa:native-notifications-switch-changed";

export interface NativeNotificationsSwitchUpdate {
  readonly controlId: string;
  readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly visible: boolean;
  readonly dark: boolean;
  readonly reduceMotion: boolean;
}

export interface NativeNotificationsSwitchChange {
  readonly controlId: string;
  readonly checked: boolean;
}

/** Only the Notifications control in the trusted desktop window can be hosted. */
export interface NativeNotificationsSwitchBridge {
  update(value: NativeNotificationsSwitchUpdate): Promise<boolean>;
  remove(controlId: string): Promise<void>;
  onChanged(listener: (value: NativeNotificationsSwitchChange) => void): () => void;
}
