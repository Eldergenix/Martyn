const GROUP_METADATA_LINE = /^(?:\[Group speaker:[^\]\r\n]{0,480}\]|(?:\[SAND_HIDDEN_PROMPT\])?\[Group chat: "[^\]\r\n]{0,480}\])(?:[\t ]*(?:\r?\n|$))/;
const GROUP_METADATA_STARTS = ["[Group speaker:", '[Group chat: "', '[SAND_HIDDEN_PROMPT][Group chat: "'];
const MAX_PENDING_METADATA_LENGTH = 512;

/**
 * Group history labels are provider context; the transcript already carries
 * the speaker separately. Only assistant callers should use this projection.
 * Standalone leading labels are removed, never quoted/code examples or labels
 * embedded in prose. Incomplete streaming labels are held for at most one
 * short line so an unrelated or malformed bracketed reply can still appear.
 */
export function groupMessageDisplayText(text: string, streaming = false): string {
  let content = text;
  for (let count = 0; count < 8; count += 1) {
    const metadata = GROUP_METADATA_LINE.exec(content);
    if (metadata == null) break;
    content = content.slice(metadata[0].length);
  }
  if (streaming && content.length > 0 && content.length <= MAX_PENDING_METADATA_LENGTH) {
    const pending = GROUP_METADATA_STARTS.some(start => start.startsWith(content)
      || (content.startsWith(start) && !/[\]\r\n]/.test(content.slice(start.length))));
    if (pending) return "";
  }
  return content;
}
