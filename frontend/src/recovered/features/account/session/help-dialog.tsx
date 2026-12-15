import { OverlayDialog } from "../../../ui/overlay-primitives";
import { SandButton } from "../../../ui/sand-kit-primitives";
import "./account-menu.css";

export function AccountHelpDialog({ onClose, onOpenProfile, onOpenUsage, onOpenShortcuts, onOpenConnections }: {
  onClose(): void; onOpenProfile(): void; onOpenUsage(): void; onOpenShortcuts(): void; onOpenConnections(): void;
}) {
  const open = (action: () => void) => { onClose(); action(); };
  return <OverlayDialog open label="Praxa user guide" className="praxa-account-help-dialog" onClose={onClose} panelStyle={{ width: "min(480px, calc(100vw - 32px))" }}>
    <header><h2>User guide</h2></header>
    <section><h3>Your account</h3><p>Open your avatar menu and select your name to edit your profile and view token activity. Usage shows your account’s recorded consumption and available allowance.</p><div><SandButton variant="secondary" onClick={() => open(onOpenProfile)}>Open profile</SandButton><SandButton variant="secondary" onClick={() => open(onOpenUsage)}>Usage & billing</SandButton></div></section>
    <section><h3>Chats and tools</h3><p>Start a chat from Home. Use the composer’s plus button to add files or context, and Plugins to connect tools. Account settings control providers, permissions, and computer access.</p><SandButton variant="secondary" onClick={() => open(onOpenConnections)}>Connection settings</SandButton></section>
    <section><h3>Keyboard shortcuts</h3><p>View and customize the shortcuts available in this app.</p><SandButton variant="secondary" onClick={() => open(onOpenShortcuts)}>Keyboard shortcuts</SandButton></section>
    <footer><SandButton variant="secondary" onClick={onClose}>Done</SandButton></footer>
  </OverlayDialog>;
}
