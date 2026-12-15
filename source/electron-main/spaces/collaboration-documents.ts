import type { WorkspaceCollaborationDocument, WorkspaceCollaborationDocumentSummary, WorkspaceCollaborationRole } from "../../shared/workspace-collaboration.js";
import { spaceConnectorRecord as record, type SpaceConnectorAction, type SpaceConnectorRecord } from "./connector-actions.js";
import type { WorkspacePublicationJournal } from "./collaboration-publication-journal.js";
import {
  collaborationArguments, DOCUMENT_MIME, documentUrl, identifier, pageToken, requireRevisionControl, scalar,
  type CollaborationConnection, type CollaborationFields,
} from "./collaboration-connector.js";

const FILE_FIELDS = "id,name,mimeType,trashed,modifiedTime,ownedByMe,capabilities(canEdit,canComment,canShare),appProperties,properties";
export const MARKER_QUERY = "trashed = false and mimeType = 'application/vnd.google-apps.document' and appProperties has { key='praxaSpaces' and value='v1' }";
export const MAX_MARKDOWN = 200_000;
export interface ReadDocument { document: WorkspaceCollaborationDocument; file: SpaceConnectorRecord; endIndex: number; tabId?: string }

export function fileRole(file: SpaceConnectorRecord): WorkspaceCollaborationRole {
  const capabilities = record(file.capabilities);
  return file.ownedByMe === true ? "owner" : capabilities?.canEdit === true ? "writer" : capabilities?.canComment === true ? "commenter" : "reader";
}
export async function readFile(connection: CollaborationConnection, id: string, drive = false): Promise<SpaceConnectorRecord> {
  const result = await connection.call(drive ? "driveMetadata" : "metadata", [
    [["fileId", "file_id"], id], [["fields"], FILE_FIELDS], [["supportsAllDrives", "supports_all_drives"], true, true],
  ]);
  const file = record(result.file) ?? result;
  if (file.id !== id || file.mimeType !== DOCUMENT_MIME || file.trashed === true || !scalar(file.name) || !record(file.capabilities)) throw new Error("This connection cannot access the Google document's current permissions and metadata.");
  return file;
}

function present(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : record(value) ? Object.keys(value as object).length > 0 : value != null;
}
function unsupportedMetadata(value: SpaceConnectorRecord): boolean {
  return Object.entries(value).some(([key, item]) => /^suggest|^(inlineObjects|positionedObjects|footnotes|headers|footers|namedRanges)$/.test(key) && present(item));
}

/** Read structural text without interpreting provider HTML or flattening objects into an editable document. */
function bodyText(body: unknown, depth = 0): { text: string; endIndex: number; safe: boolean } {
  const content = record(body)?.content;
  if (!Array.isArray(content) || content.length > 5000 || depth > 8) throw new Error("Google Docs returned an unsupported document body.");
  let text = "", expected = 1, safe = true;
  for (const raw of content) {
    const element = record(raw);
    if (!element) throw new Error("Google Docs returned an invalid document element.");
    if (element.sectionBreak && (element.startIndex ?? 0) === 0 && element.endIndex === 1) continue;
    const paragraph = record(element.paragraph);
    if (!paragraph || !Array.isArray(paragraph.elements)) {
      safe = false;
      const rows = record(element.table)?.tableRows;
      if (Array.isArray(rows)) for (const row of rows) {
        const cells = record(row)?.tableCells;
        if (Array.isArray(cells)) for (const cell of cells) {
          text += bodyText({ content: record(cell)?.content }, depth + 1).text;
          if (text.length > MAX_MARKDOWN + 1) throw new Error("Open this large document in Google Docs.");
        }
      }
      continue;
    }
    const paragraphStyle = record(paragraph.paragraphStyle) ?? {};
    if (paragraph.bullet || unsupportedMetadata(paragraph) || Object.entries(paragraphStyle).some(([key, value]) =>
      !(key === "namedStyleType" && value === "NORMAL_TEXT" || key === "direction" && value === "LEFT_TO_RIGHT"))) safe = false;
    if (element.startIndex !== expected) safe = false;
    for (const rawRun of paragraph.elements) {
      const run = record(rawRun), textRun = record(run?.textRun);
      if (!run || !textRun || typeof textRun.content !== "string") { safe = false; continue; }
      if (run.startIndex !== expected || run.endIndex !== expected + textRun.content.length || present(textRun.textStyle) || unsupportedMetadata(run) || unsupportedMetadata(textRun)) safe = false;
      text += textRun.content;
      expected += textRun.content.length;
      if (text.length > MAX_MARKDOWN + 1) throw new Error("This shared page exceeds the supported text size. Open it in Google Docs.");
    }
    if (element.endIndex !== expected) safe = false;
  }
  if (!text.endsWith("\n")) safe = false;
  return { text, endIndex: expected, safe };
}

function flattenTabs(tabs: unknown[], depth = 0): SpaceConnectorRecord[] {
  if (depth > 8 || tabs.length > 100) throw new Error("Open this multi-tab document in Google Docs.");
  return tabs.flatMap(raw => {
    const tab = record(raw);
    if (!tab) throw new Error("Google Docs returned an invalid tab.");
    return [tab, ...(Array.isArray(tab.childTabs) ? flattenTabs(tab.childTabs, depth + 1) : [])];
  });
}

export async function readDocument(connection: CollaborationConnection, id: string): Promise<ReadDocument> {
  const file = await readFile(connection, id);
  const result = await connection.call("read", [[["id", "documentId", "document_id"], id], [["includeTabsContent", "include_tabs_content"], true]]);
  const raw = record(result.document) ?? result;
  const title = scalar(raw.title, 200).trim();
  if ((raw.documentId ?? raw.document_id) !== id || !title) throw new Error("Google Docs returned a different document or a title longer than 200 characters. Rename it in Google Docs.");
  const tabs = Array.isArray(raw.tabs) ? flattenTabs(raw.tabs) : [];
  const selected = tabs[0], tabDocument = record(selected?.documentTab);
  const content = bodyText(tabDocument?.body ?? raw.body);
  const tabId = selected ? scalar(record(selected.tabProperties)?.tabId, 300) : undefined;
  const revisionId = scalar(raw.revisionId ?? raw.revision_id, 1024), role = fileRole(file);
  let markdown = content.text.endsWith("\n") ? content.text.slice(0, -1) : content.text;
  for (const tab of tabs.slice(1)) {
    markdown += `\n\n${bodyText(record(tab.documentTab)?.body).text}`;
    if (markdown.length > MAX_MARKDOWN) throw new Error("Open this large multi-tab document in Google Docs.");
  }
  const canEdit = Boolean(revisionId && record(file.capabilities)?.canEdit === true && content.safe && tabs.length <= 1 &&
    (!selected || tabId) && !unsupportedMetadata(raw) && (!tabDocument || !unsupportedMetadata(tabDocument)));
  const updatedAt = typeof file.modifiedTime === "string" && Number.isFinite(Date.parse(file.modifiedTime)) ? file.modifiedTime : undefined;
  const document: WorkspaceCollaborationDocument = { id, title, markdown, revisionId,
    documentUrl: documentUrl(id), role, canEdit, canShare: record(file.capabilities)?.canShare === true,
    ...(updatedAt ? { updatedAt } : {}) };
  return { document, file, endIndex: content.endIndex, ...(tabId ? { tabId } : {}) };
}

function batchFields(current: ReadDocument, markdown: string): CollaborationFields {
  const range = { startIndex: 1, endIndex: current.endIndex - 1, ...(current.tabId ? { tabId: current.tabId } : {}) };
  const location = { index: 1, ...(current.tabId ? { tabId: current.tabId } : {}) };
  const requests: SpaceConnectorRecord[] = [];
  if (range.endIndex > 1) requests.push({ deleteContentRange: { range } });
  if (markdown) requests.push({ insertText: { location, text: markdown } });
  return [[["document_id", "documentId"], current.document.id], [["requests"], requests],
    [["write_control", "writeControl"], { requiredRevisionId: current.document.revisionId }]];
}

async function replaceDocument(connection: CollaborationConnection, action: SpaceConnectorAction, current: ReadDocument, markdown: string) {
  if (!current.document.canEdit) throw new Error("This Google document is read-only or contains formatting, tabs, or objects that Spaces cannot safely replace. Open Google Docs to edit it.");
  requireRevisionControl(action);
  if (current.document.markdown === markdown) return { document: current.document };
  let response: SpaceConnectorRecord;
  try { response = await connection.execute(action, batchFields(current, markdown)); }
  catch (error) {
    // A stale required revision is a rejected write, never permission to retry against the latest revision.
    if (/revision(?:\s+id)?.*(?:not (?:the )?(?:latest|current)|mismatch|does not match|is stale)|(?:stale|mismatched) revision/i.test(error instanceof Error ? error.message : "")) {
      return { document: (await readDocument(connection, current.document.id)).document, conflict: true as const };
    }
    throw error;
  }
  const writeControl = record(response.writeControl ?? response.write_control), revisionId = scalar(writeControl?.requiredRevisionId, 1024);
  if (response.documentId != null && response.documentId !== current.document.id) throw new Error("Google acknowledged a different document. Refresh before making another change.");
  if (revisionId) {
    const { updatedAt: _updatedAt, ...document } = current.document;
    return { document: { ...document, markdown, revisionId } };
  }
  try {
    const saved = (await readDocument(connection, current.document.id)).document;
    return { document: saved, ...(saved.markdown !== markdown ? { conflict: true as const } : {}) };
  } catch { throw new Error("Google accepted the page update, but its new revision could not be read. Refresh the shared page before saving again."); }
}

export async function saveDocument(connection: CollaborationConnection, input: { documentId: string; revisionId: string; title: string; markdown: string }) {
  const current = await readDocument(connection, input.documentId);
  if (current.document.revisionId !== input.revisionId) return { document: current.document, conflict: true as const };
  if (current.document.title !== input.title) throw new Error("Rename this shared page in Google Docs, then refresh.");
  return replaceDocument(connection, await connection.discover("update"), current, input.markdown);
}

function searchFields(query: string, token?: string): CollaborationFields {
  return [[["query", "q"], query], [["max_results", "pageSize", "page_size"], 50], [["response_detail"], "full"],
    ...(token ? [[["page_token", "pageToken"], token] as const] : [])];
}
function searchItems(raw: SpaceConnectorRecord): SpaceConnectorRecord[] {
  const items = raw.documents ?? raw.files;
  if (!Array.isArray(items) || items.length > 100) throw new Error("Google Docs did not return a bounded document list.");
  return items.map(item => {
    const value = record(item);
    if (!value) throw new Error("Google Docs returned invalid document metadata.");
    return value;
  });
}
export async function listSharedDocuments(connection: CollaborationConnection, token?: string) {
  const raw = await connection.call("search", searchFields(`${MARKER_QUERY} and sharedWithMe = true`, token));
  const documents: WorkspaceCollaborationDocumentSummary[] = searchItems(raw).map(file => ({ id: identifier(file.id),
    title: scalar(file.name ?? file.title) || "Untitled", documentUrl: documentUrl(identifier(file.id)), ownedByMe: file.ownedByMe === true,
    ...(typeof file.modifiedTime === "string" ? { updatedAt: file.modifiedTime } : {}) }));
  const nextPageToken = pageToken(raw);
  if (token && nextPageToken === token) throw new Error("Google repeated the document page token. Refresh the list.");
  return { documents, ...(nextPageToken ? { nextPageToken } : {}) };
}

/** Creation markers are private to the Docs OAuth application, so search and create use that same connection. */
export async function publishDocument(connection: CollaborationConnection,
  input: { localPageId: string; title: string; markdown: string }, uncertain: WorkspacePublicationJournal, key: string) {
  const [search, create, read, metadata, update] = await Promise.all([
    connection.discover("search"), connection.discover("create"), connection.discover("read"), connection.discover("metadata"), connection.discover("update"),
  ]);
  requireRevisionControl(update);
  const marker = { praxaSpaces: "v1", praxaPageId: input.localPageId };
  const createFields: CollaborationFields = [[["name"], input.title], [["mime_type", "mimeType"], DOCUMENT_MIME],
    [["app_properties", "appProperties"], marker], [["fields"], FILE_FIELDS]];
  const query = `${MARKER_QUERY} and appProperties has { key='praxaPageId' and value='${input.localPageId.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' }`;
  // Validate every required contract before the first external write.
  collaborationArguments(create, createFields);
  collaborationArguments(read, [[["id", "documentId", "document_id"], "preflight"], [["includeTabsContent", "include_tabs_content"], true]]);
  collaborationArguments(metadata, [[["fileId", "file_id"], "preflight"], [["fields"], FILE_FIELDS]]);
  collaborationArguments(update, [[["document_id", "documentId"], "preflight"], [["requests"], [{ insertText: { location: { index: 1 }, text: input.markdown || " " } }]],
    [["write_control", "writeControl"], { requiredRevisionId: "preflight" }]]);
  const found = await connection.execute(search, searchFields(query));
  const files = searchItems(found);
  if (files.length > 1 || pageToken(found)) throw new Error("More than one shared document has this page marker. Open Google Docs to choose the original.");
  let id: string;
  if (files[0]) id = identifier(files[0].id);
  else {
    if (await uncertain.has(key)) throw new Error("The previous document creation is unconfirmed. Refresh later to locate its page marker; it will not be created again.");
    await uncertain.add(key);
    const result = await connection.execute(create, createFields);
    id = identifier((record(result.file) ?? result).id);
  }
  const current = await readDocument(connection, id);
  const properties = record(current.file.appProperties);
  if (properties?.praxaSpaces !== "v1" || properties.praxaPageId !== input.localPageId) throw new Error("Google did not confirm this document's original page marker.");
  if (current.document.title !== input.title || current.document.markdown && current.document.markdown !== input.markdown) throw new Error("This page already has a different shared document. Open Google Docs to review it; your local page was preserved.");
  const saved = await replaceDocument(connection, update, current, input.markdown);
  if (saved.conflict) throw new Error("The shared document changed during publication. Refresh it before saving again.");
  await uncertain.delete(key).catch(() => undefined);
  return saved;
}
