/** Renderer management calls execute only on the account-bound desktop host. */
export const LOCAL_BRIDGE_METHODS = new Set([
  "getLocalBridgeStatus", "connectLocalBridge", "disconnectLocalBridge",
  "setLocalBridgeBackgroundEnabled", "updateLocalBridgePermissions",
  "addLocalBridgeFolder", "removeLocalBridgeFolder", "openLocalBridgeBrowserSignIn",
  "listSpaceDriveAccounts", "listSpaceDriveFiles",
  "workspaceCollaboration", "spacesSiteHosting", "spacesImages",
]);
