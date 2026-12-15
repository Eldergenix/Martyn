/** Cursor 3.24.10 Glass materials on the Codex workspace scaffold.
 * Grok's agent, transcript, prompt and computer components own their geometry.
 * Window transparency requires the native bridge to confirm a material beneath
 * it; older/native-less renderers keep opaque sidebar and editor surfaces.
 */
export const CODEX_APPEARANCE_CSS = String.raw`
html[data-theme] {
  /* Cursor Glass's light/dark theme tint and semantic color tokens. */
  --cursor-sidebar: oklch(0.964 0 0) !important;
  --cursor-chrome: oklch(0.979 0 0) !important;
  --cursor-editor: oklch(0.991 0 0) !important;
  --cursor-base: oklch(0.191 0 0) !important;
  --cursor-accent: oklch(0.681 0.131 252.629) !important;
  --cursor-action-label: oklch(0.991 0 0) !important;
  --cursor-brand: oklch(0.652 0.214 37.99) !important;
  --cursor-focus: transparent !important;
  --cursor-success: oklch(0.479 0.116 156.327) !important;
  --cursor-warn: oklch(0.567 0.123 69.543) !important;
  --cursor-danger: oklch(0.518 0.196 14.313) !important;
  --glass-root-background: rgba(255,255,255,.16);
  /* Keep the outer chrome and inner sidebar lightness independent. */
  --glass-shell-base-tint: oklch(from var(--cursor-bg-sidebar) min(1, calc(l + .04)) c h);
  --glass-shell-tint: oklch(from var(--glass-shell-base-tint) min(1, calc(l + .04)) c h);
  --glass-sidebar-tint: oklch(from var(--glass-shell-base-tint) max(0, calc(l - .12)) c h);
  --glass-sidebar-background: color-mix(in srgb,var(--glass-shell-tint) var(--glass-context-sidebar-opacity),transparent);
  /* Native material stays visible beneath the page and contextual sidebar. */
  --glass-page-opacity: 100%;
  --glass-context-sidebar-opacity: 100%;
  --glass-page-blur: none;
  --glass-context-sidebar-tint: oklch(from var(--glass-sidebar-tint) max(0, calc(l - .04)) c h);
  --glass-context-sidebar-background: color-mix(in srgb,var(--glass-context-sidebar-tint) var(--glass-context-sidebar-opacity),transparent);
  --glass-main-background: color-mix(in srgb,var(--cursor-bg-chrome) var(--glass-page-opacity),transparent);
  --glass-surface-background: color-mix(in srgb,var(--cursor-bg-elevated) 92%,transparent);
  --glass-input-background: var(--cursor-bg-elevated);
  --glass-toolbar-background: color-mix(in srgb,var(--cursor-bg-elevated) 84%,transparent);
  --glass-conversation-background: color-mix(in srgb,var(--cursor-bg-editor) 38%,transparent);
  --glass-composer-background: color-mix(in srgb,var(--cursor-bg-editor) 75%,transparent);
  --glass-header-fade-depth: 24px;
  --glass-header-fade-mask: linear-gradient(to bottom,#000 0,#000 calc(100% - 48px),rgba(0,0,0,.94) calc(100% - 40px),rgba(0,0,0,.76) calc(100% - 32px),rgba(0,0,0,.5) calc(100% - 24px),rgba(0,0,0,.24) calc(100% - 16px),rgba(0,0,0,.06) calc(100% - 8px),transparent 100%);
  --glass-header-blur: blur(3px);
  --glass-blur: blur(8px);
  --glass-input-blur: blur(10px);
  --glass-toolbar-blur: blur(16px);
  --glass-vnc-background: rgba(255,255,255,.55);
  --glass-vnc-hover: rgba(255,255,255,.72);
  --glass-vnc-blur: blur(14px) saturate(1.15);
}
html[data-theme="cursor-dark"] {
  --cursor-sidebar: oklch(0.209 0 0) !important;
  --cursor-chrome: oklch(0.191 0 0) !important;
  --cursor-editor: oklch(0.209 0 0) !important;
  --cursor-base: oklch(0.955 0 0) !important;
  --cursor-accent: oklch(0.681 0.131 252.629) !important;
  --cursor-action-label: oklch(0.226 0.013 264.284) !important;
  --cursor-brand: oklch(0.652 0.214 37.99) !important;
  --cursor-focus: transparent !important;
  --cursor-success: oklch(0.638 0.129 153.739) !important;
  --cursor-warn: oklch(0.811 0.118 71.255) !important;
  --cursor-danger: oklch(0.628 0.194 8.387) !important;
  --glass-root-background: rgba(0,0,0,.42);
  --glass-input-background: color-mix(in srgb,var(--cursor-bg-elevated) 96%,#fff);
}
html[data-theme][data-native-vibrancy="true"] {
  /* The native material supplies the blur; an extra root wash would tint it twice. */
  --glass-root-background: transparent;
  --glass-page-opacity: 84%;
  --glass-context-sidebar-opacity: 42%;
  --glass-page-blur: var(--glass-blur);
}
html[data-theme="cursor-dark"][data-native-vibrancy="true"] {
  --glass-page-opacity: 72%;
  --glass-context-sidebar-opacity: 36%;
}
html[data-theme] {
  --cursor-foreground: var(--cursor-base) !important;
  --cursor-text-primary: var(--cursor-base) !important;
  --cursor-text-secondary: color-mix(in srgb, var(--cursor-base) 74%, transparent) !important;
  --cursor-text-tertiary: color-mix(in srgb, var(--cursor-base) 60%, transparent) !important;
  --cursor-text-quaternary: color-mix(in srgb, var(--cursor-base) 36%, transparent) !important;
  --cursor-icon-primary: var(--cursor-base) !important;
  --cursor-icon-secondary: color-mix(in srgb, var(--cursor-base) 66%, transparent) !important;
  --cursor-icon-tertiary: color-mix(in srgb, var(--cursor-base) 52%, transparent) !important;
  --cursor-icon-quaternary: color-mix(in srgb, var(--cursor-base) 28%, transparent) !important;
  --cursor-icon-accent-primary: var(--cursor-accent) !important;
  --cursor-icon-accent-secondary: color-mix(in srgb, var(--cursor-accent) 70%, transparent) !important;
  --cursor-bg-primary: color-mix(in srgb, var(--cursor-base) 20%, transparent) !important;
  --cursor-bg-secondary: color-mix(in srgb, var(--cursor-base) 14%, transparent) !important;
  --cursor-bg-tertiary: color-mix(in srgb, var(--cursor-base) 8%, transparent) !important;
  --cursor-bg-quaternary: color-mix(in srgb, var(--cursor-base) 6%, transparent) !important;
  --cursor-bg-quinary: color-mix(in srgb, var(--cursor-base) 4%, transparent) !important;
  --cursor-bg-active: color-mix(in srgb, var(--cursor-base) 16%, transparent) !important;
  --cursor-bg-focused: color-mix(in srgb, var(--cursor-base) 22%, transparent) !important;
  --cursor-bg-accent: var(--cursor-accent) !important;
  --cursor-bg-accent-hover: color-mix(in srgb, var(--cursor-base) 10%, var(--cursor-accent)) !important;
  --cursor-bg-accent-secondary: color-mix(in srgb, var(--cursor-accent) 24%, transparent) !important;
  --cursor-bg-accent-tertiary: color-mix(in srgb, var(--cursor-accent) 12%, transparent) !important;
  --cursor-bg-accent-quaternary: color-mix(in srgb, var(--cursor-accent) 8%, transparent) !important;
  --cursor-bg-accent-quinary: color-mix(in srgb, var(--cursor-accent) 4%, transparent) !important;
  --cursor-stroke-primary: color-mix(in srgb, var(--cursor-base) 20%, transparent) !important;
  --cursor-stroke-secondary: color-mix(in srgb, var(--cursor-base) 12%, transparent) !important;
  --cursor-stroke-tertiary: color-mix(in srgb, var(--cursor-base) 8%, transparent) !important;
  --cursor-stroke-quaternary: color-mix(in srgb, var(--cursor-base) 4%, transparent) !important;
  --cursor-stroke-accent: color-mix(in srgb, var(--cursor-accent) 56%, transparent) !important;
  --cursor-stroke-accent-secondary: color-mix(in srgb, var(--cursor-accent) 32%, transparent) !important;
  --cursor-stroke-accent-tertiary: color-mix(in srgb, var(--cursor-accent) 20%, transparent) !important;
  --cursor-bg-sidebar: var(--cursor-sidebar) !important;
  --cursor-bg-chrome: var(--cursor-chrome) !important;
  --cursor-bg-editor: var(--cursor-editor) !important;
  --cursor-bg-elevated: var(--cursor-editor) !important;
  --cursor-bg-input: var(--cursor-editor) !important;
  --cursor-bg-input-field: color-mix(in srgb, var(--cursor-base) 3%, transparent) !important;
  --cursor-bg-input-surface: var(--cursor-bg-quaternary) !important;
  --cursor-stroke-focused: transparent !important;
  --cursor-text-accent: var(--cursor-accent) !important;
  --cursor-text-link-active: var(--cursor-accent) !important;
  --cursor-text-on-primary: var(--cursor-action-label) !important;
  --cursor-text-invert: var(--cursor-editor) !important;
  --cursor-input-border: var(--cursor-stroke-secondary) !important;
  --cursor-input-placeholder-foreground: var(--cursor-text-quaternary) !important;
  --cursor-button-background: var(--cursor-bg-accent) !important;
  --cursor-button-foreground: var(--cursor-action-label) !important;
  --cursor-button-hover-background: var(--cursor-bg-accent-hover) !important;
  --cursor-button-primary-background: var(--cursor-bg-accent) !important;
  --cursor-button-primary-hover-background: var(--cursor-bg-accent-hover) !important;
  --cursor-button-primary-active-background: var(--cursor-bg-accent-hover) !important;
  --cursor-button-primary-foreground: var(--cursor-text-on-primary) !important;
  --cursor-button-secondary-background: var(--cursor-bg-tertiary) !important;
  --cursor-button-secondary-hover-background: var(--cursor-bg-secondary) !important;
  --cursor-button-secondary-foreground: var(--cursor-text-primary) !important;
  --cursor-font-family-sans: var(--cursor-font-family,var(--vscode-font-family,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif)) !important;
  --cursor-font-family-mono: var(--cursor-font-monospace,var(--vscode-editor-font-family,ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace)) !important;
  --cursor-font-size-base: 13px !important;
  --cursor-font-size-lg: 15px !important;
  --cursor-font-size-sm: 12px !important;
  --cursor-font-size-xs: 11px !important;
  --cursor-font-weight-normal: 400 !important;
  --cursor-font-weight-medium: 500 !important;
  --cursor-font-weight-semibold: 590 !important;
  --cursor-font-weight-bold: 700 !important;
  --cursor-line-height-base: 18px !important;
  --cursor-line-height-lg: 24px !important;
  --cursor-line-height-sm: 16px !important;
  --cursor-line-height-xs: 14px !important;
  --cursor-letter-spacing-base: -0.08px !important;
  --cursor-letter-spacing-lg: -0.24px !important;
  --cursor-letter-spacing-sm: 0px !important;
  --cursor-letter-spacing-xs: 0.07px !important;
  --cursor-letter-spacing-xl: 0.08px !important;
  --cursor-letter-spacing-2xl: -0.46px !important;
  --cursor-letter-spacing-3xl: -0.26px !important;
  --cursor-radius-none: 0px !important;
  --cursor-radius-xs: 2px !important;
  --cursor-radius-sm: 4px !important;
  --cursor-radius-base: 6px !important;
  --cursor-radius-lg: 8px !important;
  --cursor-radius-xl: 12px !important;
  --cursor-radius-2xl: 14px !important;
  --cursor-radius-3xl: 16px !important;
  --cursor-radius-4xl: 18px !important;
  --cursor-radius-full: 9999px !important;
  --cursor-height-base: 28px !important;
  --cursor-height-lg: 32px !important;
  --cursor-height-sm: 24px !important;
  --cursor-height-xs: 20px !important;

  /* Codex page geometry and Grok controls share Cursor's semantic palette. */
  --codex-canvas: var(--glass-main-background);
  --codex-shell: var(--glass-root-background);
  --codex-sidebar: var(--glass-context-sidebar-background);
  --codex-surface: var(--cursor-bg-elevated);
  --codex-composer-surface: var(--glass-input-background);
  --codex-form-surface: var(--glass-surface-background);
  --codex-form-card: var(--cursor-bg-quaternary);
  --codex-dialog-backdrop: rgba(0,0,0,.32);
  --codex-hover: var(--cursor-bg-tertiary);
  --codex-selected: var(--cursor-bg-active);
  --codex-user: var(--cursor-bg-primary);
  --codex-text: var(--cursor-text-primary);
  --codex-muted: var(--cursor-text-secondary);
  --codex-secondary: var(--cursor-text-secondary);
  --codex-tertiary: var(--cursor-text-tertiary);
  --codex-text-tertiary: var(--cursor-text-tertiary);
  --codex-border: var(--cursor-stroke-tertiary);
  --codex-focus: transparent;
  --sand-bg-base: var(--cursor-bg-editor) !important;
  --sand-bg-subtle: var(--cursor-bg-sidebar) !important;
  --sand-bg-elevated: var(--cursor-bg-elevated) !important;
  --sand-text-primary: var(--cursor-text-primary) !important;
  --sand-text-secondary: var(--cursor-text-secondary) !important;
  --sand-text-tertiary: var(--cursor-text-tertiary) !important;
  --sand-text-on-color: var(--cursor-action-label) !important;
  --sand-border-subtle: var(--cursor-stroke-tertiary) !important;
  --sand-border-weak: var(--cursor-stroke-quaternary) !important;
  --sand-border-default: var(--cursor-stroke-secondary) !important;
  --sand-border-focus: transparent !important;
  --sand-border-accent: var(--cursor-accent) !important;
  --sand-border-accent-subtle: var(--cursor-bg-accent-secondary) !important;
  --sand-fill-primary: var(--cursor-button-primary-background) !important;
  --sand-fill-primary-hover: var(--cursor-button-primary-hover-background) !important;
  --sand-fill-secondary: var(--cursor-bg-tertiary) !important;
  --sand-fill-secondary-hover: var(--cursor-bg-secondary) !important;
  --sand-fill-secondary-solid: color-mix(in srgb,var(--cursor-base) 8%,var(--cursor-bg-editor)) !important;
  --sand-fill-ghost-hover: var(--cursor-bg-tertiary) !important;
  --sand-fill-ghost-active: var(--cursor-bg-active) !important;
  --sand-fill-ghost-selected: var(--cursor-bg-active) !important;
  --sand-fill-elevated: var(--cursor-bg-elevated) !important;
  --sand-fill-bubble-agent: var(--cursor-bg-tertiary) !important;
  --sand-fill-bubble-user: var(--cursor-base) !important;
  --sand-fill-accent: var(--cursor-accent) !important;
  --sand-fill-accent-hover: var(--cursor-bg-accent-hover) !important;
  --sand-fill-accent-subtle: color-mix(in srgb,var(--cursor-accent) 12%,transparent) !important;
  --sand-fill-success: var(--cursor-success) !important;
  --sand-fill-warning: var(--cursor-warn) !important;
  --sand-fill-danger: var(--cursor-danger) !important;
  --sand-text-accent: var(--cursor-accent) !important;
  --sand-text-success: var(--cursor-success) !important;
  --sand-text-warning: var(--cursor-warn) !important;
  --sand-text-danger: var(--cursor-danger) !important;
}
html, body, #root { background: transparent !important; }
html[data-theme], .sand-shell {
  color: var(--cursor-text-primary);
  font-family: var(--cursor-font-family-sans);
  font-size: var(--cursor-font-size-base);
  line-height: var(--cursor-line-height-base);
  letter-spacing: var(--cursor-letter-spacing-base);
  -webkit-font-smoothing: subpixel-antialiased;
  -moz-osx-font-smoothing: auto;
}
.sand-shell { background: var(--glass-root-background) !important; }
.cw-shell.sand-shell { background: var(--glass-root-background) !important; }
/* The workspace frame paints the contiguous outer chrome. Settings and the
   account gate hide that frame, so their titlebar keeps its own surface fill. */
.cw-shell .sand-cover-drag {
  background: var(--glass-sidebar-background);
}
.cw-shell:has(> .cw-workspace-grid:not([hidden])) .sand-cover-drag { background: transparent; }
body:has(.sand-settings-dialog) .cw-shell .sand-cover-drag { background: var(--glass-sidebar-background); }
.cw-navigation { background: transparent !important; }
.cw-sidebar { background: var(--glass-context-sidebar-background) !important; }
.cw-sidebar { backdrop-filter: none; -webkit-backdrop-filter: none; }
.cw-main-surface { backdrop-filter: var(--glass-page-blur); -webkit-backdrop-filter: var(--glass-page-blur); }
.cw-navigation button { color: var(--cursor-icon-secondary); }
.cw-navigation button:is([aria-current="page"],:focus-visible) { color: var(--cursor-icon-primary); }
.cw-navigation button:hover { background: var(--cursor-bg-quaternary) !important; }
.cw-navigation button[aria-current="page"] { background: var(--cursor-bg-quaternary) !important; }
.cw-sidebar-new { color: var(--cursor-text-secondary) !important; }
.cw-sidebar-new > svg { color: var(--cursor-icon-secondary); }
.cw-sidebar-new[aria-current="page"] { color: var(--cursor-text-primary) !important; }
.cw-sidebar-new[aria-current="page"] > svg { color: var(--cursor-icon-primary); }
/* Cursor Glass Sidebar.MenuButton: hover/selection use 6% ink, keyboard
   highlight uses 8%. Selected labels and glyphs supply the stronger emphasis. */
.cw-sidebar :is(.sand-agent-item, .cw-sidebar-new, .cw-sidebar-hidden,
  .praxa-sidebar-heading__toggle, .praxa-sidebar-show-more, .praxa-sidebar-empty-action,
  .sand-agents-section__header, .cw-data-sidebar button, .codex-plugins-sidebar > button):hover:not(:disabled),
.cw-sidebar .praxa-sidebar-agent__row:is(:hover, :focus-within) .sand-agent-item,
.cw-sidebar :is(.sand-agent-item, .cw-sidebar-new, .cw-sidebar-hidden,
  .cw-data-sidebar button, .codex-plugins-sidebar > button):is(
  [aria-current="page"], [aria-current="true"], [data-active="true"],
  [data-selected="true"], [aria-pressed="true"], [aria-expanded="true"]) {
  background: var(--cursor-bg-quaternary) !important;
}
.cw-navigation button:focus-visible,
.cw-sidebar :is(.sand-agent-item, .cw-sidebar-new, .cw-sidebar-hidden,
  .praxa-sidebar-heading__toggle, .praxa-sidebar-show-more, .praxa-sidebar-empty-action,
  .sand-agents-section__header, .cw-data-sidebar button, .codex-plugins-sidebar > button):is(
  :focus-visible, [data-highlighted="true"]) {
  background: var(--cursor-bg-tertiary) !important;
}
.cw-shell .sand-chat-header__name { color: var(--cursor-text-primary); }
.cw-main-surface { background: var(--glass-main-background) !important; }
.cw-main-surface :is(.cw-page,.cw-data-page,.codex-home,.codex-plugins-browser,.sand-chat-stage) { background: transparent !important; }
/* Details share the page material while blurring the transcript beneath them. */
.sand-info-pane, #sand-conversation-details {
  background: var(--glass-main-background) !important;
  backdrop-filter: var(--glass-toolbar-blur);
  -webkit-backdrop-filter: var(--glass-toolbar-blur);
}
.cw-shell .sand-chat-header {
  background: transparent !important;
  border-bottom: 0;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.cw-shell .cw-conversation-surface[data-floating] .cw-chat-top-chrome {
  background: transparent;
}
.cw-data-header, .codex-plugins-header { background: transparent !important; backdrop-filter: none; -webkit-backdrop-filter: none; }
.cw-project-picker-menu, .cw-data-menu-panel, .cw-data-dialog, .codex-skill-dialog,
.codex-plugins-filter [role="menu"], .ui-menu__tooltip:has(.cw-navigation-tooltip),
.sand-chat-header-menu, .praxa-profile-menu.ui-menu__content,
.praxa-profile-help-menu.ui-menu__content, .sand-message-hover-actions__button {
  background: var(--glass-surface-background) !important;
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  color: var(--cursor-text-primary);
  border-color: var(--cursor-stroke-secondary);
}
.cw-right-workspace-menu {
  background: var(--glass-surface-background) !important;
  backdrop-filter: var(--glass-toolbar-blur);
  -webkit-backdrop-filter: var(--glass-toolbar-blur);
  color: var(--cursor-text-primary);
  border-color: var(--cursor-stroke-secondary);
}
/* Cursor ghost controls use secondary glyphs and one neutral hover fill. */
.cw-shell :is(.cw-titlebar-actions button,.cw-sidebar-heading-actions button,
  .cw-data-icon-button,.sand-chat-header__actions-button,
  .cw-right-workspace__toolbar-button,
  .cw-right-workspace__tab-close) { color: var(--cursor-icon-secondary); }
.cw-shell :is(.cw-titlebar-actions button,.cw-sidebar-heading-actions button,
  .cw-data-icon-button,.sand-chat-header__actions-button,
  .cw-right-workspace__toolbar-button,
  .cw-right-workspace__tab-close):is(:hover,[aria-expanded="true"],[aria-pressed="true"]):not(:disabled) {
  background: var(--cursor-bg-tertiary);
  color: var(--cursor-icon-primary);
}
:is(.sand-chat-header-menu,.praxa-profile-menu,.praxa-profile-help-menu,
  .cw-data-menu-panel,.cw-right-workspace-menu) [role^="menuitem"][aria-checked="true"] {
  color: var(--cursor-text-accent);
  background: var(--cursor-bg-accent-tertiary);
}
:is(.sand-chat-header-menu,.praxa-profile-menu,.praxa-profile-help-menu,
  .cw-data-menu-panel,.cw-right-workspace-menu) [role^="menuitem"][aria-checked="true"] svg {
  color: var(--cursor-icon-accent-primary);
}
.cw-data-dialog-backdrop, .codex-skill-dialog::backdrop { background: var(--codex-dialog-backdrop) !important; }
/* Composer surfaces and controls are owned by composer-ui.css. */
.cw-shell :is(.sand-chat-input-dock, .cw-side-chat-composer) { background: transparent; }
.cw-shell :is(.cw-data-button--primary,.cw-data-menu__badge) {
  color: var(--cursor-text-on-primary) !important;
  background: var(--cursor-button-primary-background) !important;
  border-color: transparent;
}
.cw-shell .cw-data-button--primary:is(:hover,:active):not(:disabled) {
  background: var(--cursor-button-primary-hover-background) !important;
  opacity: 1;
}
.cw-shell :is(button,input,textarea,select):focus-visible { outline-color: var(--codex-focus); }
/* Update keeps its pill geometry and pending state, with the shared blue fill. */
html[data-theme] button.sand-update-pill {
  background: var(--cursor-button-primary-background) !important;
  color: #fff !important;
  border-color: transparent;
}
html[data-theme] button.sand-update-pill:is(:hover,:focus-visible,:active):not(:disabled) {
  background: var(--cursor-button-primary-hover-background) !important;
  color: #fff !important;
  filter: none;
}
/* Keep focus fills while making the control ring itself transparent. */
html[data-theme] :is(button,[role="button"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]):is(:focus-visible,:hover) {
  outline-color: transparent !important;
}
html[data-theme] button.sand-js1wst:focus-visible { box-shadow: none !important; }
html[data-theme] .cw-composer-attachment:has(.cw-composer-attachment__open:not(:disabled)):is(:hover,:focus-within) .cw-composer-attachment__surface { box-shadow: none !important; }
.sand-message-prose a { color: var(--cursor-accent) !important; }
.sand-message-hover-actions__button:hover, .sand-message-hover-actions__button:focus-visible { background: var(--cursor-bg-secondary) !important; color: var(--cursor-text-primary) !important; outline-color: var(--cursor-focus); }
.sand-code-block { color: var(--cursor-text-primary) !important; background: var(--cursor-bg-elevated) !important; border-color: var(--cursor-stroke-secondary) !important; font-family: var(--cursor-font-family-mono); font-size: 12px; }
.sand-media-viewer__close, .sand-media-viewer__nav {
  color: var(--cursor-text-primary) !important;
  background: var(--glass-toolbar-background) !important;
  backdrop-filter: var(--glass-toolbar-blur);
  -webkit-backdrop-filter: var(--glass-toolbar-blur);
  border-color: var(--cursor-stroke-secondary);
}
.sand-computer-preview__open > span {
  color: #242424 !important;
  background: var(--glass-vnc-background) !important;
  border: 1px solid rgba(0,0,0,.1);
  backdrop-filter: var(--glass-vnc-blur);
  -webkit-backdrop-filter: var(--glass-vnc-blur);
}
.sand-computer-preview__open:hover > span { background: var(--glass-vnc-hover) !important; }

/* Accessibility fallback keeps all surfaces opaque. */
html[data-theme][data-native-vibrancy]:is([data-reduced-transparency="true"],[data-high-contrast="true"]),
html[data-theme]:is([data-reduced-transparency="true"],[data-high-contrast="true"]) {
  --glass-page-opacity: 100%;
  --glass-context-sidebar-opacity: 100%;
  --glass-page-blur: none;
  --glass-root-background: var(--cursor-bg-editor);
  --glass-sidebar-background: var(--glass-shell-tint);
  --glass-main-background: var(--cursor-bg-chrome);
  --glass-surface-background: var(--cursor-bg-elevated);
  --glass-input-background: var(--cursor-bg-elevated);
  --glass-toolbar-background: var(--cursor-bg-elevated);
  --glass-conversation-background: var(--glass-main-background);
  --glass-composer-background: var(--cursor-bg-elevated);
  --glass-header-fade-depth: 0px;
  --glass-header-fade-mask: none;
  --glass-header-blur: none;
  --glass-vnc-background: #fff;
  --glass-vnc-hover: #fff;
  --glass-blur: none;
  --glass-input-blur: none;
  --glass-toolbar-blur: none;
  --glass-vnc-blur: none;
}
html[data-theme][data-high-contrast="true"] {
  --glass-shell-tint: var(--cursor-bg-sidebar);
  --glass-context-sidebar-tint: var(--cursor-bg-sidebar);
  --codex-focus: transparent;
  --cursor-base: #000 !important;
  --cursor-sidebar: #fff !important;
  --cursor-chrome: #fff !important;
  --cursor-editor: #fff !important;
  --cursor-text-secondary: var(--cursor-base) !important;
  --cursor-text-tertiary: var(--cursor-base) !important;
  --cursor-stroke-tertiary: var(--cursor-base) !important;
}
html[data-theme="cursor-dark"][data-high-contrast="true"] {
  --cursor-base: #fff !important;
  --cursor-sidebar: #000 !important;
  --cursor-chrome: #000 !important;
  --cursor-editor: #000 !important;
}
@media (prefers-reduced-transparency: reduce) {
  html[data-theme="cursor-dark"][data-native-vibrancy],
  html[data-theme][data-native-vibrancy], html[data-theme] {
    --glass-page-opacity: 100%;
    --glass-context-sidebar-opacity: 100%;
    --glass-page-blur: none;
    --glass-root-background: var(--cursor-bg-editor);
    --glass-sidebar-background: var(--glass-shell-tint);
    --glass-main-background: var(--cursor-bg-chrome);
    --glass-surface-background: var(--cursor-bg-elevated);
    --glass-input-background: var(--cursor-bg-elevated);
    --glass-toolbar-background: var(--cursor-bg-elevated);
    --glass-conversation-background: var(--glass-main-background);
    --glass-composer-background: var(--cursor-bg-elevated);
    --glass-header-fade-depth: 0px;
    --glass-header-fade-mask: none;
    --glass-header-blur: none;
    --glass-vnc-background: #fff;
    --glass-vnc-hover: #fff;
    --glass-blur: none;
    --glass-input-blur: none;
    --glass-toolbar-blur: none;
    --glass-vnc-blur: none;
  }
}
`;

export function applyCursorWindowMaterials(state: {
  readonly nativeVibrancy?: boolean;
  readonly reducedTransparency?: boolean;
  readonly highContrast?: boolean;
}, target: Document = document): void {
  const root = target.documentElement;
  root.dataset.nativeVibrancy = String(state.nativeVibrancy === true && state.reducedTransparency !== true && state.highContrast !== true);
  root.dataset.reducedTransparency = String(state.reducedTransparency === true);
  root.dataset.highContrast = String(state.highContrast === true);
}

export function installCodexAppearance(target: Document = document): void {
  const install = () => {
    const existing = target.getElementById("praxa-codex-appearance") ?? target.getElementById("grok-codex-appearance");
    if (existing) {
      // A local renderer can be newer than the installed native preload.
      if (existing.textContent !== CODEX_APPEARANCE_CSS) existing.textContent = CODEX_APPEARANCE_CSS;
      return;
    }
    const style = target.createElement("style");
    style.id = "praxa-codex-appearance";
    style.textContent = CODEX_APPEARANCE_CSS;
    target.head.appendChild(style);
  };
  if (target.head) install();
  // Preloads can defer their older stylesheet until DOMContentLoaded. Register
  // the renderer's refresh afterward even when the head is already available.
  if (target.readyState !== "complete") target.addEventListener("DOMContentLoaded", install, { once: true });
}
