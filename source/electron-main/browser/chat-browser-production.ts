import { createChatBrowserService, type ChatBrowserGuest } from "./chat-browser-service.js";
import type { ProductionServiceContext } from "../main-production-services.js";

type BrowserContext = Pick<ProductionServiceContext, "getTrustedContents" | "getMainWindow" | "requireAccount" | "accountLifecycle" | "coordinatorLegs" | "agentSetup">;

export function createProductionChatBrowser(context: BrowserContext) {
  const { webContents, dialog, session } = require("electron") as typeof import("electron");
  const guardedSessions = new Set<import("electron").Session>();
  const pendingChecks = new Map<string, Promise<void>>();
  const service = createChatBrowserService({
    getAccountKey: async () => {
      if (context.accountLifecycle.isAccountDeparting()) return null;
      const account = await context.requireAccount().getStatus();
      return context.accountLifecycle.isAccountDeparting() || account.kind !== "logged-in" ? null : account.authId ?? account.email ?? "account";
    },
    getGuest: id => webContents.fromId(id) as unknown as ChatBrowserGuest | undefined,
    ownsAccountPartition: (guest, partition) => {
      const nativeSession = session.fromPartition(partition);
      if ((guest as unknown as import("electron").WebContents).session !== nativeSession) return false;
      if (!guardedSessions.has(nativeSession)) {
        guardedSessions.add(nativeSession);
        nativeSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
          const guestId = details.webContentsId;
          if (guestId == null || guestId < 0) { callback({}); return; }
          const key = `${guestId}:${new URL(details.url).origin}`;
          let check = pendingChecks.get(key);
          if (!check) {
            check = service.assertRequestAccess(guestId, details.url);
            pendingChecks.set(key, check);
            void check.finally(() => { if (pendingChecks.get(key) === check) pendingChecks.delete(key); }).catch(() => undefined);
          }
          void check.then(() => callback({}), () => callback({ cancel: true }));
        });
      }
      return true;
    },
    assertOriginAccess: async (conversationId, url) => {
      const setup = context.agentSetup;
      if (!setup) return;
      const value: unknown = await context.coordinatorLegs.legs.listAgents!();
      const rows = Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => row != null && typeof row === "object") : [];
      const conversation = rows.find(row => row.id === conversationId);
      if (!conversation) throw new Error("This browser's conversation is no longer available.");
      if (conversation.isGroup === true) {
        if (conversation.isSharedRoom === true || conversation.remoteRoom != null || conversation.sharedRoomId != null || (Array.isArray(conversation.remoteMembers) && conversation.remoteMembers.length > 0)) throw new Error("Shared groups cannot use private browser accounts.");
        const members = Array.isArray(conversation.memberIds) ? conversation.memberIds.filter((id): id is string => typeof id === "string") : [];
        if (members.length === 0 || members.some(id => !rows.some(row => row.id === id && row.isGroup !== true))) throw new Error("The group's browser account scope is unavailable.");
        // Every member receives the shared page, so every member must have its own grant.
        for (const id of members) await setup.assertBrowserAccess(id, url);
      } else await setup.assertBrowserAccess(conversationId, url);
    },
    ownsGuest: guest => {
      const window = context.getMainWindow();
      return window != null && !window.isDestroyed() && !window.isMinimized() && (window as unknown as import("electron").BrowserWindow).isVisible()
        && (guest as unknown as import("electron").WebContents).hostWebContents === context.getTrustedContents();
    },
    isConversationAvailable: async id => {
      const rows: unknown = await context.coordinatorLegs.legs.listAgents!();
      return Array.isArray(rows) && rows.some(raw => raw != null && typeof raw === "object" && (raw as Record<string, unknown>).id === id
        && (raw as Record<string, unknown>).remoteRoom == null && (raw as Record<string, unknown>).isSharedRoom !== true);
    },
    approve: async (request, signal) => {
      const owner = context.getMainWindow();
      if (owner == null || owner.isDestroyed()) throw new Error("Open the app to approve this browser action.");
      signal.throwIfAborted();
      const result = await dialog.showMessageBox(owner as unknown as import("electron").BrowserWindow, {
        type: "question", title: "Browser action", message: "Allow this action on the visible page?",
        detail: [request.reason, `Page: ${request.url}`, `Task: ${request.taskPrompt}`, `Action: ${JSON.stringify(request.action)}`, request.target ? `Element: ${request.target.label || request.target.tag}` : ""].filter(Boolean).join("\n\n").slice(0, 8_000),
        buttons: ["Allow", "Cancel"], defaultId: 1, cancelId: 1, noLink: true, signal,
      });
      signal.throwIfAborted();
      return result.response === 0;
    },
  });
  return { ...service, dispose(): void {
    service.dispose();
    for (const nativeSession of guardedSessions) nativeSession.webRequest.onBeforeRequest(null);
    guardedSessions.clear(); pendingChecks.clear();
  } };
}
