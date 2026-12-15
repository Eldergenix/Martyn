export interface KeyboardShortcutCaptureContents {
  isDestroyed(): boolean;
  setIgnoreMenuShortcuts?(ignore: boolean): void;
}

const captures = new WeakMap<KeyboardShortcutCaptureContents, ReturnType<typeof setTimeout>>();

/** A short lease protects native accelerators while the trusted settings UI records a key. */
export function setKeyboardShortcutCapture(contents: KeyboardShortcutCaptureContents, active: boolean): void {
  const existing = captures.get(contents);
  if (existing != null) clearTimeout(existing);
  captures.delete(contents);
  if (contents.isDestroyed()) return;
  contents.setIgnoreMenuShortcuts?.(active);
  if (active) {
    const timeout = setTimeout(() => setKeyboardShortcutCapture(contents, false), 30_000);
    timeout.unref?.();
    captures.set(contents, timeout);
  }
}

export function isKeyboardShortcutCaptureActive(contents: KeyboardShortcutCaptureContents): boolean {
  return captures.has(contents) && !contents.isDestroyed();
}
