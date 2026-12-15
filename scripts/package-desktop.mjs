import path from "node:path";
import { assertSupportedRuntimePlatform, repoRoot } from "./lib/config.mjs";
import { run } from "./lib/process.mjs";

assertSupportedRuntimePlatform();
await run(process.execPath, [path.join(repoRoot, "scripts", process.platform === "win32" ? "package-windows.mjs" : "package-macos.mjs")], { cwd: repoRoot });
