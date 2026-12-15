import { installPrimaryPreloadEntrypoint, loadPrimaryPreloadElectron } from "../preload.js";
import { installCodexAppearance } from "../../shared/codex-appearance.js";

installPrimaryPreloadEntrypoint(loadPrimaryPreloadElectron(require("electron")));
installCodexAppearance();
