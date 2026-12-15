import { memo, useMemo, type CSSProperties } from "react";
import { terminalAnsiRuns, type TerminalAnsiDecoration } from "./ansi-text";
import "./ansi-text.css";

function decorationStyle(decoration: TerminalAnsiDecoration | null): CSSProperties | undefined {
  switch (decoration) {
    case "bold": return { fontWeight: "bold" };
    case "dim": return { opacity: 0.5 };
    case "italic": return { fontStyle: "italic" };
    case "hidden": return { visibility: "hidden" };
    case "underline": return { textDecorationLine: "underline" };
    case "strikethrough": return { textDecorationLine: "line-through" };
    default: return undefined;
  }
}

/** Terminal bytes are always text children, never HTML or actionable links. */
export const TerminalAnsiText = memo(function TerminalAnsiText({ children, className, id }: { children: string; className?: string; id?: string }) {
  const runs = useMemo(() => terminalAnsiRuns(children), [children]);
  return <code className={["sand-terminal-ansi", className].filter(Boolean).join(" ")} id={id}>{runs.map((run, index) =>
    <span data-ansi-foreground={run.foreground ?? undefined} data-ansi-background={run.background ?? undefined} key={index} style={decorationStyle(run.decoration)}>{run.text}</span>
  )}</code>;
});
