import { join } from "node:path";

// Python and the login service need real files outside Electron's virtual archive.
export function workerPath(...parts: string[]) {
  const main = __dirname.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  return join(main, ...parts);
}
