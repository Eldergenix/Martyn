import { useMemo, type ReactNode } from "react";
import { MessageLink } from "../conversation/workspace/message-link";
import "./approval-reason.css";

const REASON_HTTP_URL = /\bhttps?:\/\/[^\s"'<>]+/giu;
const REASON_URL_PUNCTUATION = /[),.;:!?]+$/u;

/** Native K8c keeps punctuation in the following text, rather than in the URL. */
function reasonContent(reason: string): ReactNode[] {
  const content: ReactNode[] = [];
  let cursor = 0;
  for (const match of reason.matchAll(REASON_HTTP_URL)) {
    const start = match.index;
    if (start == null) continue;
    const href = match[0].replace(REASON_URL_PUNCTUATION, "");
    if (href.length === 0) continue;
    if (start > cursor) content.push(<span key={`text-${cursor}`}>{reason.slice(cursor, start)}</span>);
    content.push(<MessageLink key={`link-${start}`} href={href} breakable>{href}</MessageLink>);
    cursor = start + href.length;
  }
  if (cursor < reason.length) content.push(<span key={`text-${cursor}`}>{reason.slice(cursor)}</span>);
  return content;
}

// @evidence installed app-initial-f9b16fbf8fc7.js#charOffset=10906785 (z8c),10908088 (U8c/K8c)
export function ApprovalReason({ reason, id, label = "Reason" }: { reason: string; id?: string; label?: string }) {
  const content = useMemo(() => reasonContent(reason), [reason]);
  return <dl className="sand-approval-reason" id={id}>
    <div className="sand-approval-reason__row">
      <dt className="sand-approval-reason__label">{label}</dt>
      <dd className="sand-approval-reason__detail"><span>{content}</span></dd>
    </div>
  </dl>;
}
