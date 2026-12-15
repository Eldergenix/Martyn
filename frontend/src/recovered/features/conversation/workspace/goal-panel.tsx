import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import "./composer-ui.css";

/** Only a leading, complete command enters goal mode; /goals remains normal text. */
export function composerGoalObjective(prompt: string): string | null {
  const match = /^\s*\/goal(?:\s+([\s\S]*))?$/i.exec(prompt);
  return match ? (match[1] ?? "").trim() : null;
}

/** Preserve inline references and attachments while turning the UI command into a plain request. */
export function transformComposerGoal(prompt: string, richText?: string, remove = false): { prompt: string; richText?: string } {
  const prefix = /^\s*\/goal(?=\s|$)/i.exec(prompt);
  if (!prefix) return { prompt, richText };
  const replacement = remove ? "" : "Goal:";
  const commandEnd = prefix[0].length;
  const commandStart = commandEnd - 5;
  const nextPrompt = prompt.slice(0, commandStart) + replacement + prompt.slice(commandEnd);
  if (!richText) return { prompt: nextPrompt, richText: undefined };
  try {
    let offset = 0;
    const rewrite = (node: Record<string, unknown>): Record<string, unknown> => {
      if (typeof node.text === "string") {
        const start = offset;
        offset += node.text.length;
        if (start >= commandEnd || offset <= commandStart) return node;
        const before = node.text.slice(0, Math.max(0, commandStart - start));
        const after = node.text.slice(Math.max(0, commandEnd - start));
        return { ...node, text: before + (start <= commandStart ? replacement : "") + after };
      }
      if (node.type === "hardBreak") offset += 1;
      if (!Array.isArray(node.content)) return node;
      const content = node.content.map((child, index) => {
        if (node.type === "doc" && index > 0) offset += 1;
        return rewrite(child as Record<string, unknown>);
      }).filter((child) => child.text !== "");
      return { ...node, content };
    };
    const document = JSON.parse(richText) as Record<string, unknown>;
    if (document.type !== "doc") return { prompt: nextPrompt, richText: undefined };
    return { prompt: nextPrompt, richText: JSON.stringify(rewrite(document)) };
  } catch { return { prompt: nextPrompt, richText: undefined }; }
}

export function ComposerGoalPanel({ objective, onRemove, onEdit, disabled = false }: {
  objective: string;
  onRemove(): void;
  onEdit(): void;
  disabled?: boolean;
}) {
  return <section className="cw-composer-goal" aria-label="Goal">
    <span className="cw-composer-goal__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M12 1v3m0 16v3M1 12h3m16 0h3" /></svg></span>
    <button className="cw-composer-goal__content" type="button" onClick={onEdit} disabled={disabled} aria-label="Edit goal in message">
      <span className="cw-composer-goal__heading">Goal <span>Draft</span></span>
      <span className="cw-composer-goal__objective">{objective || "What would you like to accomplish?"}</span>
      <span className="cw-composer-goal__hint">{objective ? "Send to share this objective with Praxa." : "Add your objective after /goal in the message below."}</span>
    </button>
    <button className="cw-composer-goal__remove" type="button" onClick={onRemove} disabled={disabled} aria-label="Remove goal command" title="Remove goal command"><CursorIcon name="close" size={14} /></button>
  </section>;
}
