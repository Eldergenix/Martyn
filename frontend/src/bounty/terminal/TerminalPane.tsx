import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { RotateCcw } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { Button } from "../ui/Button";
import { attach, detach, resize, restart, send } from "./sessions";
import "./terminal.css";

/** Converts any CSS color, including oklch(), to the rgb form xterm reads. */
function rgb(color: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return color;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function theme(host: HTMLElement): ITheme {
  const style = getComputedStyle(host);
  const dark = document.documentElement.dataset.theme === "dark";
  const background = rgb(style.backgroundColor || (dark ? "#1c1c1c" : "#ffffff"));
  const foreground = rgb(style.color || (dark ? "#eeeeee" : "#18181b"));
  return {
    background, foreground, cursor: foreground, cursorAccent: background,
    selectionBackground: dark ? "rgba(255, 255, 255, 0.22)" : "rgba(4, 133, 247, 0.22)",
    ...(dark ? {} : {
      black: "#18181b", red: "#c52b39", green: "#1f8a46", yellow: "#a1640b", blue: "#0b63c6", magenta: "#9b3fc1", cyan: "#0e7c86", white: "#71717a",
      brightBlack: "#52525b", brightRed: "#dc3545", brightGreen: "#239a4f", brightYellow: "#b7730d", brightBlue: "#0485f7", brightMagenta: "#ad4fd3", brightCyan: "#128c97", brightWhite: "#3f3f46",
    }),
  };
}

/** A shell in the side panel. The shell keeps running while the tab is hidden and ends when the tab closes. */
export function TerminalPane({ bridge, tabId }: { bridge: NullwrightBridge; tabId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | undefined>(undefined);
  const [exited, setExited] = useState(false);
  const [limited, setLimited] = useState(false);
  const [issue, setIssue] = useState("");

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const terminal = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12.5, lineHeight: 1.25,
      cursorBlink: true, scrollback: 5000, allowProposedApi: false, macOptionIsMeta: true, theme: theme(element),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    term.current = terminal;
    try { fit.fit(); } catch { /* Not laid out yet; the observer fits it once it is. */ }
    const view = {
      write: (data: string) => terminal.write(data),
      exited: () => { terminal.write("\r\n\x1b[2mThe shell ended.\x1b[0m\r\n"); setExited(true); },
    };
    let alive = true;
    attach(bridge, tabId, terminal.cols, terminal.rows, view).then(state => {
      if (!alive) return;
      if (state.replay) terminal.write(state.replay);
      setExited(state.exited);
      setLimited(!state.pty);
      terminal.focus();
    }).catch(err => { if (alive) setIssue(err instanceof Error ? err.message : String(err)); });
    const typed = terminal.onData(data => send(tabId, data));
    const sized = terminal.onResize(({ cols, rows }) => resize(tabId, cols, rows));
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (element.offsetWidth && element.offsetHeight) try { fit.fit(); } catch { /* hidden */ } });
    });
    observer.observe(element);
    const themed = new MutationObserver(() => { terminal.options.theme = theme(element); });
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      observer.disconnect(); themed.disconnect(); typed.dispose(); sized.dispose();
      detach(tabId, view);
      term.current = undefined;
      terminal.dispose();
    };
  }, [bridge, tabId]);

  return <div className="terminalPane">
    {(exited || limited || issue) && <div className="terminalBar" role={issue ? "alert" : "status"}>
      <span>{issue || (exited ? "The shell ended." : "Basic shell: full-screen programs need macOS or Linux.")}</span>
      {exited && <Button size="small" icon={RotateCcw} onClick={() => {
        const terminal = term.current;
        if (!terminal) return;
        terminal.reset();
        setExited(false);
        restart(tabId, terminal.cols, terminal.rows);
        terminal.focus();
      }}>Restart</Button>}
    </div>}
    <div className="terminalHost" ref={host}/>
  </div>;
}
