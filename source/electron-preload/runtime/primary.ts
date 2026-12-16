import { installPrimaryPreloadEntrypoint, loadPrimaryPreloadElectron } from "../preload.js";
import { installCodexAppearance } from "../../shared/codex-appearance.js";
import { exposeNullwright } from "../nullwright.js";

if (process.argv.includes("--nullwright-workspace")) {
  exposeNullwright();
} else {
  installPrimaryPreloadEntrypoint(loadPrimaryPreloadElectron(require("electron")));
  installCodexAppearance();
}
