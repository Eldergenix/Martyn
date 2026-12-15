import { responseSourcesForDisplay, type InferenceResponseMetadata } from "../../../../../../source/shared/inference-response-metadata";
import { createContext, useContext } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import "./response-sources.css";

export const FileCitationActionContext = createContext<((fileId: string) => void) | undefined>(undefined);

function sourceHostname(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./u, ""); } catch { return url; }
}

/** Codex source pills (`_SourceItem_`): a circular favicon box and the host, wrapping in a 4px grid.
 * Source cards deliberately use IDs rather than offsets in transformed Markdown. Favicons are
 * never fetched remotely; the bundled globe glyph fills the favicon box. */
export function ResponseSources({ metadata }: { metadata?: InferenceResponseMetadata }) {
  const openFileCitation = useContext(FileCitationActionContext);
  const sources = responseSourcesForDisplay(metadata);
  if (sources.length === 0) return null;
  const favicon = <span aria-hidden="true" className="sand-source-pill__favicon"><CodexIcon name="globe" size={16} /></span>;
  return <div aria-label="Response sources" className="sand-response-sources" role="list">
    {sources.map(source => {
      const quote = metadata?.citations.find(citation => citation.sourceId === source.id && citation.quote)?.quote;
      const description = quote ?? source.url;
      let pill;
      if (source.url != null) pill = <a className="sand-source-pill" data-tooltip-description={description} href={source.url} rel="noopener noreferrer" target="_blank" title={source.title}>{favicon}<span className="sand-source-pill__label">{sourceHostname(source.url)}</span></a>;
      else if (source.type === "file" && source.fileId != null && openFileCitation != null) {
        const fileId = source.fileId;
        pill = <button className="sand-source-pill" data-tooltip-description={description} onClick={() => openFileCitation(fileId)} title={source.title} type="button">{favicon}<span className="sand-source-pill__label">{source.filename ?? source.title}</span></button>;
      } else pill = <span aria-label={`${source.title}. Source unavailable.`} className="sand-source-pill" data-unavailable="" title={source.title}>{favicon}<span className="sand-source-pill__label">{source.title}</span></span>;
      // The list item is its own element so links and buttons keep their native roles.
      return <span className="sand-response-sources__item" key={source.id} role="listitem">{pill}</span>;
    })}
  </div>;
}
