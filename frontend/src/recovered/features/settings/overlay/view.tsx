import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
// @evidence src/app/dist/renderer/assets/index-BlqerJhg.js#L1
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L131375
import type { SettingsOverlayParams } from "./entrypoint";
import { SettingsIcon, type SettingsIconName } from "../../../ui/settings-icon";
import type { SandIconPlatform } from "../../../ui/sand-icon-registry";
import { OverlayDialog } from "../../../ui/overlay-primitives";
import { SandFloatingThemeContext } from "../../../ui/sand-floating-primitives";
import { SettingsDirtyContext } from "./navigation-guard";
import "./view.css";
import "./cursor-settings-controls.css";

export type SettingsSectionId = "general" | "appearance" | "notifications" | "personalization" | "memory" | "git" | "voice" | "shortcuts" | "router" | "mcp" | "browser" | "permissions" | "computer" | "this-computer" | "profile" | "usage" | "hidden" | "beta";

export interface SettingsSection {
  id: SettingsSectionId;
  label: string;
  buttonLabel?: string;
  icon: SettingsIconName;
  group?: string;
  keywords?: string;
}

/** Codex desktop's grouped settings navigation, connected to Praxa's services. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: "general", label: "General", icon: "settings", group: "App", keywords: "startup sleep composer enter spellcheck timezone" },
  { id: "appearance", label: "Appearance", icon: "image", group: "App", keywords: "theme light dark colors font text animation motion sidebar" },
  { id: "notifications", label: "Notifications", icon: "bell", group: "App", keywords: "sound alerts completion permission attention" },
  { id: "personalization", label: "Personalization", icon: "pencil", group: "App", keywords: "instructions personality nickname profile tone about response concise detailed formatting bullets" },
  { id: "memory", label: "Memory", icon: "books", group: "App", keywords: "saved facts remember edit disable delete personal context" },
  { id: "voice", label: "Voice", icon: "mic", group: "App", keywords: "dictation microphone language recording" },
  { id: "shortcuts", label: "Keyboard shortcuts", buttonLabel: "Shortcuts", icon: "keyboard", group: "App", keywords: "keys hotkeys commands enter" },
  { id: "router", label: "Models & providers", buttonLabel: "Providers", icon: "new", group: "Agent", keywords: "api key openai openrouter codex claude cursor model inference router configuration" },
  { id: "mcp", label: "MCP servers", buttonLabel: "Servers", icon: "plugins", group: "Agent", keywords: "plugins tools connections integrations authentication" },
  { id: "git", label: "Git instructions", buttonLabel: "Git", icon: "git-branch", group: "Agent", keywords: "branch naming prefix commit conventional pull request draft presets" },
  { id: "permissions", label: "Permissions", icon: "shield", group: "Agent", keywords: "auto review rules approval security execution hardware key" },
  { id: "computer", label: "Computer use", buttonLabel: "Computer", icon: "computer", group: "Agent", keywords: "desktop screen recording accessibility reset update" },
  { id: "this-computer", label: "This computer", icon: "computer", group: "Agent", keywords: "local bridge tunnel cloudflare pair connect folders documents projects background offline browser" },
  { id: "browser", label: "Browser", icon: "globe", group: "Agent", keywords: "homepage cookies cache privacy browsing data" },
  { id: "profile", label: "Profile", icon: "person", group: "Account", keywords: "name email sign in out account" },
  { id: "usage", label: "Usage & billing", buttonLabel: "Usage", icon: "list", group: "Account", keywords: "tokens spend quota subscription plan" },
  { id: "hidden", label: "Hidden chats", buttonLabel: "Hidden", icon: "archive", group: "Chats", keywords: "archive archived hide restore history conversations" },
  { id: "beta", label: "Updates", icon: "refresh", group: "App info", keywords: "version release beta track update" }
];

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5468252
export function settingsSectionsForUsage(
  sections: readonly SettingsSection[],
  showUsage: boolean
): readonly SettingsSection[] {
  return showUsage ? sections : sections.filter((section) => section.id !== "usage");
}

export interface SettingsModalShellProps {
  initialSection?: string;
  isOpen: boolean;
  onClose(): void;
  renderSection(section: SettingsSectionId): ReactNode;
  sections?: readonly SettingsSection[];
  /** The shipped renderer hides Usage & Billing when its experiment/account gate is closed. */
  showUsage?: boolean;
  /** Suspend the parent overlay while a nested Settings dialog owns focus and dismissal. */
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  trapFocus?: boolean;
  iconPlatform?: SandIconPlatform;
}

export function SettingsModalShell({
  initialSection,
  isOpen,
  onClose,
  renderSection,
  sections = SETTINGS_SECTIONS,
  showUsage = true,
  closeOnBackdrop = true,
  closeOnEscape = true,
  trapFocus = true,
  iconPlatform
}: SettingsModalShellProps) {
  const visibleSections = settingsSectionsForUsage(sections, showUsage);
  const firstSection = visibleSections[0]?.id ?? "general";
  const resolveSection = (candidate: string | undefined): SettingsSectionId =>
    visibleSections.some((section) => section.id === candidate) ? candidate as SettingsSectionId : firstSection;
  const [search, setSearch] = useState("");
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const pendingNavigation = useRef<(() => void) | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const navigate = (action: () => void) => {
    if (!dirty) { action(); return; }
    pendingNavigation.current = action;
    setConfirming(true);
  };
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(() => resolveSection(initialSection));
  useEffect(() => {
    if (!visibleSections.some((section) => section.id === activeSection)) {
      setActiveSection(firstSection);
    }
  }, [activeSection, firstSection, showUsage]);

  useEffect(() => {
    if (isOpen && initialSection != null) setActiveSection(resolveSection(initialSection));
  }, [initialSection, isOpen]);

  if (!isOpen) return null;
  const active = visibleSections.find((section) => section.id === activeSection) ?? visibleSections[0];
  if (active == null) return null;
  const filteredSections = visibleSections.filter((section) => `${section.label} ${section.keywords ?? ""}`.toLowerCase().includes(search.toLowerCase().trim()));
  const panelId = `sand-settings-panel-${active.id}`;
  const headingId = `${panelId}-heading`;
  return (
    <SandFloatingThemeContext.Provider value="cursor-settings">
    <SettingsDirtyContext.Provider value={setDirty}>
    <OverlayDialog
      className="sand-settings-dialog"
      panelStyle={{ position: "fixed", inset: "44px 0 0", width: "100vw", height: "calc(100vh - 44px)", maxWidth: "none", maxHeight: "none" }}
      closeOnBackdrop={closeOnBackdrop && !confirming}
      closeOnEscape={closeOnEscape && !confirming}
      label="Praxa settings"
      onClose={() => navigate(onClose)}
      open={isOpen}
      trapFocus={trapFocus && !confirming}
    >
      <div className="sand-settings-layout" onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") { event.preventDefault(); event.stopPropagation(); searchRef.current?.focus(); searchRef.current?.select(); }
      }}>
        <nav aria-label="Settings sections" className="sand-settings-nav">
          <div className="sand-settings-nav__heading">Settings</div>
          <label className="sand-settings-search"><SettingsIcon name="search" size={16} /><input ref={searchRef} aria-label="Search settings" placeholder="Search settings" value={search} onChange={(event) => setSearch(event.target.value)} type="search" /></label>
          <div className="sand-settings-nav__links">
          {filteredSections.map((section, index) => {
            const selected = section.id === active.id;
            return (
              <div key={section.id}>
              {section.group !== filteredSections[index - 1]?.group ? <div className="sand-settings-nav__group">{section.group}</div> : null}
              <button
                aria-controls={selected ? panelId : undefined}
                aria-current={selected ? "page" : undefined}
                className="sand-settings-nav__item"
                data-active={selected || undefined}
                key={section.id}
                onClick={() => { if (section.id !== activeSection) navigate(() => setActiveSection(section.id)); }}
                type="button"
                onKeyDown={(event) => {
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                  event.preventDefault();
                  const next = filteredSections[(index + (event.key === "ArrowDown" ? 1 : -1) + filteredSections.length) % filteredSections.length];
                  if (next) navigate(() => { setActiveSection(next.id); document.querySelector<HTMLButtonElement>(`[data-settings-section="${next.id}"]`)?.focus(); });
                }}
                data-settings-section={section.id}
                aria-label={section.label}
              >
                <SettingsIcon name={section.icon} size={16} />
                <span>{section.buttonLabel ?? section.label}</span>
              </button>
              </div>
            );
          })}
          {filteredSections.length === 0 ? <p className="sand-settings-empty">No settings found</p> : null}
          </div>
          <button type="button" className="sand-settings-back" onClick={() => navigate(onClose)}><SettingsIcon name="back" size={14} />Back</button>
        </nav>

        <section aria-labelledby={headingId} className="sand-settings-panel" id={panelId}>
          <button aria-label="Close settings" className="sand-settings-panel__close" type="button" onClick={() => navigate(onClose)}><SettingsIcon name="close" size={14} /></button>
          <h2 id={headingId}>{active.label}</h2>
          <div className="sand-settings-panel__body" key={active.id}>{renderSection(active.id)}</div>
        </section>
      </div>
    </OverlayDialog>
    {confirming ? <OverlayDialog open label="Discard unsaved changes?" className="sand-settings-discard-dialog" onClose={() => { setConfirming(false); pendingNavigation.current = null; }}>
      <h2>Discard unsaved changes?</h2>
      <p>Your changes on this settings page haven’t been saved.</p>
      <div className="sand-settings-action-row">
        <button type="button" onClick={() => { setConfirming(false); pendingNavigation.current = null; }}>Keep</button>
        <button type="button" onClick={() => { const action = pendingNavigation.current; pendingNavigation.current = null; setDirty(false); setConfirming(false); action?.(); }}>Discard</button>
      </div>
    </OverlayDialog> : null}
    </SettingsDirtyContext.Provider>
    </SandFloatingThemeContext.Provider>
  );
}

export interface SettingsModalProps {
  initialSection?: string;
  isOpen: boolean;
  [key: string]: unknown;
}

export function createSettingsOverlayView<Props extends Record<string, unknown>>(
  useSettingsProps: () => Props,
  SettingsModal: ComponentType<Props & SettingsModalProps>
) {
  return function SettingsOverlayView({ params }: { params: SettingsOverlayParams }) {
    const props = useSettingsProps();
    return <SettingsModal {...props} initialSection={params.section} isOpen />;
  };
}

export default function SettingsOverlaySourceBoundary(_props: { params: SettingsOverlayParams }) {
  return null;
}
