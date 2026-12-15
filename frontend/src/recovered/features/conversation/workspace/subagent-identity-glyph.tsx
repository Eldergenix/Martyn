import type { CSSProperties } from "react";
import { SUBAGENT_IDENTITY_GLYPHS } from "./subagent-identity-glyph-assets";
import "./subagent-identity-glyph.css";

interface SubagentIdentityGlyphStyle extends CSSProperties {
  "--praxa-subagent-glyph-dark": string;
  "--praxa-subagent-glyph-light": string;
}

/** Installed Codex khc/Ahc identity glyph; an opaque ID is only a visual seed. */
export function SubagentIdentityGlyph({ agentId }: { readonly agentId: string }) {
  let hash = 0;
  for (let index = 0; index < agentId.length; index += 1) {
    hash = (hash * 31 + agentId.charCodeAt(index)) % 2147483647;
  }
  const glyph = SUBAGENT_IDENTITY_GLYPHS[hash % SUBAGENT_IDENTITY_GLYPHS.length];
  const style: SubagentIdentityGlyphStyle = {
    "--praxa-subagent-glyph-dark": `url("${glyph.dark}")`,
    "--praxa-subagent-glyph-light": `url("${glyph.light}")`,
  };
  return <span className="praxa-subagent-panel__identity-glyph" aria-hidden="true" style={style} />;
}
