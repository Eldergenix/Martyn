import { basename, join } from "node:path";

// Local installs may bind an existing, validated runtime at build time. Never
// discover executables from a conversation, a project or the current directory.
declare const __MARTYN_LOCAL_BUILD__: string | undefined;
export function localRuntimeRoot() {
  if (typeof __MARTYN_LOCAL_BUILD__ === "string") return __MARTYN_LOCAL_BUILD__;
  if (typeof __dirname !== "string") return undefined;
  const root = join(__dirname, "../../..");
  return basename(root) === ".build" ? root : undefined;
}
