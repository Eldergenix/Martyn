import { useEffect, useState, type CSSProperties } from "react";
import { MessageCodeText } from "../../conversation/workspace/message-code-block";
import type { MessageCodeHighlight } from "../../conversation/workspace/message-code-model";
import { codeThemePalette, normalizeCodeThemeId } from "./code-themes";

const previewCode = `const config = {
  apiUrl: "https://api.praxa.ai",
  timeout: 5000,
  retryAttempts: 3,
  enableLogging: true,
};`;

export function CodeThemePreview({ themeId, mode, fontFamily, fontSize, fontStyle }: {
  readonly themeId: string; readonly mode: "light" | "dark"; readonly fontFamily?: string;
  readonly fontSize: number; readonly fontStyle: "regular" | "medium" | "italic";
}) {
  const id = normalizeCodeThemeId(themeId), palette = codeThemePalette(id, mode);
  const [highlight, setHighlight] = useState<MessageCodeHighlight | null>(null);
  useEffect(() => {
    let active = true;
    void import("../../conversation/workspace/message-code-highlighter")
      .then(module => module.highlightMessageCode(previewCode, "typescript", id))
      .then(result => { if (active) setHighlight(result); })
      .catch(() => { if (active) setHighlight(null); });
    return () => { active = false; };
  }, [id]);
  const style = {
    ...Object.fromEntries(Object.entries(palette).map(([role, color]) => [`--sand-code-${role}`, color])),
    margin: 0, padding: "16px", borderRadius: "10px", border: "1px solid color-mix(in srgb, currentColor 12%, transparent)",
    overflow: "auto", background: palette.background, color: palette.foreground,
    fontFamily: fontFamily || "var(--font-code-family, var(--cursor-font-family-mono, ui-monospace, monospace))",
    fontSize, fontStyle: fontStyle === "italic" ? "italic" : "normal", fontWeight: fontStyle === "medium" ? 500 : 400,
    lineHeight: 1.65, tabSize: 2, whiteSpace: "pre", userSelect: "text",
  } as CSSProperties;
  return <pre className="settings-code-theme-preview" aria-label="Coding theme preview" style={style}>
    <MessageCodeText code={previewCode} language="typescript" highlight={highlight} themeId={id} />
  </pre>;
}
