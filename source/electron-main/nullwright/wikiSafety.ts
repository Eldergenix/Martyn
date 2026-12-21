import { safeLearningText } from "./learningVault.js";

export function keep(text: string) {
  // File reads are prefixed with padded line numbers, including front matter.
  const content = text.replace(/^[ \t]*(?:\d+\t[ \t]*)?/gm, "");
  return safeLearningText(content) && !/(?:^|\s)#(?:private|no-learning)\b|^(?:private|protected|confidential):\s*(?:true|yes)|^(?:status|visibility):\s*(?:private|confidential)|^tags:.*\b(?:private|no-learning)\b|\b(?:password|access[_-]?token|api[_-]?key|secret)\s+\S+|https?:\/\/[^\s]+[?&](?:key|signature|sig|token)=/im.test(content);
}
