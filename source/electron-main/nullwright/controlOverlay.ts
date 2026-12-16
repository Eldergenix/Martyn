import { BrowserWindow, screen } from "electron";
import type { AgentActivity } from "../../shared/agentControl.js";
import type { DesktopMonitor } from "./desktopControl.js";

// While a reply sees or controls the desktop, Nullwright shows it on screen the way
// computer-use agents do: a glowing frame around every display while it controls, and a
// floating pill with the latest step and a Stop button that stays above other apps.

const maxSteps = 60;
const pillSize = { width: 480, height: 46 };

const glowPage = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
body::before{content:"";position:fixed;inset:0;border-radius:10px;pointer-events:none;
box-shadow:inset 0 0 0 3px rgba(64,123,217,.95),inset 0 0 28px 6px rgba(64,123,217,.55);
animation:pulse 2.4s ease-in-out infinite}
@keyframes pulse{50%{box-shadow:inset 0 0 0 3px rgba(96,148,230,.75),inset 0 0 44px 10px rgba(64,123,217,.35)}}
@media (prefers-reduced-motion:reduce){body::before{animation:none}}
</style>`;

const pillPage = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:13px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;-webkit-user-select:none;cursor:default}
.pill{box-sizing:border-box;margin:3px;height:40px;display:flex;align-items:center;gap:10px;padding:0 6px 0 14px;border-radius:20px;
background:rgba(24,24,24,.92);color:#f3f3f3;box-shadow:0 6px 24px rgba(0,0,0,.35),0 0 0 1px rgba(255,255,255,.12)}
.dot{flex:none;width:9px;height:9px;border-radius:50%;background:#407bd9;box-shadow:0 0 0 0 rgba(64,123,217,.7);animation:ping 1.6s infinite}
@keyframes ping{70%{box-shadow:0 0 0 8px rgba(64,123,217,0)}100%{box-shadow:0 0 0 0 rgba(64,123,217,0)}}
.text{flex:1;min-width:0;display:flex;flex-direction:column}
.who{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.step{color:#b8b8b8;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
a{flex:none;text-decoration:none;color:#fff;background:#d6452f;border-radius:14px;padding:6px 14px;font-weight:600}
a:hover{background:#e65a43}
</style><div class="pill" id="pill"><span class="dot"></span><span class="text"><span class="who" id="who"></span><span class="step" id="step"></span></span><a href="nullwright-control://stop">Stop</a></div>
<script>window.show=(level,who,step)=>{pill.className="pill "+level;document.getElementById("who").textContent=who;document.getElementById("step").textContent=step}</script>`;

function page(html: string) { return "data:text/html;charset=utf-8," + encodeURIComponent(html); }

function overlayWindow(bounds: Electron.Rectangle, clickThrough: boolean) {
  const win = new BrowserWindow({
    ...bounds, show: false, frame: false, transparent: true, resizable: false, movable: false, focusable: false,
    skipTaskbar: true, hasShadow: false, fullscreenable: false, minimizable: false, maximizable: false,
    backgroundColor: "#00000000", title: "Nullwright agent activity",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, spellcheck: false },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (clickThrough) win.setIgnoreMouseEvents(true);
  // Nothing in these windows may open or load other pages.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return win;
}

/**
 * The desktop monitor for agent tools, plus the activity feed for the main window.
 * `publish` receives the current activity, or undefined when no reply holds the desktop.
 */
export function createControlOverlay(publish: (activity: AgentActivity | undefined) => void) {
  let current: { activity: AgentActivity; stop: () => void } | undefined;
  let glows: BrowserWindow[] = [];
  let pill: BrowserWindow | undefined;

  const who = (activity: AgentActivity) =>
    activity.level === "control" ? "Nullwright is controlling your desktop or browser" : "Nullwright is viewing your desktop or browser";

  function render() {
    const activity = current?.activity;
    publish(activity && { ...activity, steps: activity.steps.slice() });
    if (!activity) return;
    if (pill && !pill.isDestroyed()) {
      const step = activity.steps.at(-1)?.summary ?? "Waiting for the first step…";
      void pill.webContents.executeJavaScript("show(" + [activity.level, who(activity), step].map(v => JSON.stringify(v)).join(",") + ")")
        .catch(() => undefined);
    }
  }

  function showGlow() {
    if (glows.length) return;
    glows = screen.getAllDisplays().map(display => {
      const win = overlayWindow(display.bounds, true);
      void win.loadURL(page(glowPage)).then(() => { if (!win.isDestroyed()) win.showInactive(); }).catch(() => undefined);
      return win;
    });
  }

  function showPill() {
    if (pill && !pill.isDestroyed()) return;
    const area = screen.getPrimaryDisplay().workArea;
    pill = overlayWindow({
      x: Math.round(area.x + (area.width - pillSize.width) / 2), y: area.y + 10, ...pillSize,
    }, false);
    const own = pill;
    own.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (url === "nullwright-control://stop") stop();
    });
    void own.loadURL(page(pillPage)).then(() => {
      if (own.isDestroyed()) return;
      own.showInactive();
      render();
    }).catch(() => undefined);
  }

  function hide() {
    for (const win of glows) if (!win.isDestroyed()) win.destroy();
    glows = [];
    if (pill && !pill.isDestroyed()) pill.destroy();
    pill = undefined;
  }

  function stop() {
    const active = current;
    if (!active) return;
    current = undefined;
    hide();
    publish(undefined);
    active.stop();
  }

  const monitor: DesktopMonitor = (agent, level, stopReply) => {
    // Only one reply holds the desktop; a new session replaces any stale one.
    hide();
    const session = { activity: { agent, level, started: Date.now(), steps: [] } as AgentActivity, stop: stopReply };
    current = session;
    showPill();
    if (level === "control") showGlow();
    render();
    return {
      level(next) {
        if (current !== session) return;
        session.activity.level = next;
        if (next === "control") showGlow();
        render();
      },
      step(summary) {
        if (current !== session) return;
        session.activity.steps = [...session.activity.steps, { summary, at: Date.now() }].slice(-maxSteps);
        render();
      },
      end() {
        if (current !== session) return;
        current = undefined;
        hide();
        publish(undefined);
      },
    };
  };

  return {
    monitor,
    stop,
    current: () => current?.activity,
    dispose: hide,
  };
}
