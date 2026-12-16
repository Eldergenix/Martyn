import { createRoot } from "react-dom/client";
import type { NullwrightBridge } from "../../../source/shared/nullwright";
import { Workspace } from "./Workspace";
import "@fontsource-variable/inter/opsz.css";
import "./desktop.css";
import "./chat/chat.css";
import "./chat/surface.css";
import "./chat/activity.css";

declare global {
  interface Window { nullwright?: NullwrightBridge }
}
export function mountNullwright(bridge: NullwrightBridge) {
  createRoot(document.getElementById("root")!).render(<Workspace bridge={bridge} />);
}
