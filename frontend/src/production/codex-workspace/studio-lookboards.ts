/** Device-local inspiration collections. These never become campaign assets. */
export interface StudioLookboard {
  id: string;
  name: string;
  exampleIds: string[];
}

export const LOOKBOARD_NAME_LIMIT = 80;
export const LOOKBOARD_LIMIT = 100;

export function studioCollectionKeys(accountKey: string) {
  return {
    saved: `praxa.studio.saved-examples.v1:${accountKey}`,
    boards: `praxa.studio.lookboards.v1:${accountKey}`,
  };
}

function knownExamples(value: unknown, knownIds: ReadonlySet<string>): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && knownIds.has(id)))] : [];
}

export function readStudioCollections(accountKey: string, knownIds: ReadonlySet<string>) {
  const keys = studioCollectionKeys(accountKey);
  let saved: string[] = [], boards: StudioLookboard[] = [];
  let savedIssue: string | null = null, boardIssue: string | null = null;
  try {
    const raw = localStorage.getItem(keys.saved);
    const value: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(value)) throw new Error("Invalid saved looks");
    saved = knownExamples(value, knownIds);
    if (value.some(id => typeof id !== "string")) savedIssue = "Some saved looks could not be read. The readable looks are shown.";
  } catch { savedIssue = "Saved looks could not be read from this device. They have not been changed."; }
  try {
    const raw = localStorage.getItem(keys.boards);
    if (raw !== null) {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1 || !("boards" in value) || !Array.isArray(value.boards)) throw new Error("Invalid look boards");
      const seen = new Set<string>();
      for (const item of value.boards) {
        if (!item || typeof item !== "object" || typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || (item.id === "all" || item.id === "saved" || seen.has(item.id)) || typeof item.name !== "string" || !item.name.trim() || item.name.length > LOOKBOARD_NAME_LIMIT || !Array.isArray(item.exampleIds) || boards.length >= LOOKBOARD_LIMIT) {
          boardIssue = "Some look boards could not be read. The readable boards are shown.";
          continue;
        }
        seen.add(item.id);
        boards.push({ id: item.id, name: item.name.trim(), exampleIds: knownExamples(item.exampleIds, knownIds) });
        if (item.exampleIds.some((id: unknown) => typeof id !== "string")) boardIssue = "Some board entries could not be read. The readable looks are shown.";
      }
    }
  } catch { boardIssue = "Look boards could not be read from this device. They have not been changed."; }
  return { saved, boards, savedIssue, boardIssue };
}

export function persistStudioCollection(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

export function validateLookboardName(name: string, boards: readonly StudioLookboard[], currentId?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a name for this look board.";
  if (trimmed.length > LOOKBOARD_NAME_LIMIT) return `Use ${LOOKBOARD_NAME_LIMIT} characters or fewer.`;
  if (boards.some(board => board.id !== currentId && board.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) return "A look board already uses this name.";
  return null;
}
