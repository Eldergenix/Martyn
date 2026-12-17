import { Clock3, Download, RotateCw } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import type { NullwrightBridge } from "../../../source/shared/nullwright";
import { useI18n } from "./i18n";
import { createPortal } from "react-dom";
import { usePickerMenu } from "./models/usePickerMenu";
import { ThreadTip } from "./chat/ThreadTip";

const hour = 60 * 60 * 1000;
const reminder = "martyn:update-reminder:";
type Updates = Pick<NullwrightBridge, "checkUpdate" | "downloadUpdate" | "onUpdateProgress">;

export function UpdateButton({ bridge }: { bridge: Updates }) {
  const [version, setVersion] = useState("");
  useEffect(() => {
    let alive = true;
    async function check() {
      try {
        const next = await bridge.checkUpdate();
        if (alive) setVersion(next ?? "");
      } catch { /* Leave the last known release visible while offline. */ }
    }
    const timer = window.setInterval(check, 30 * 60_000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    void check();
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [bridge]);

  return version ? <Offer key={version} bridge={bridge} version={version}/> : null;
}

function Offer({ bridge, version }: { bridge: Updates; version: string }) {
  const { t } = useI18n();
  const [progress, setProgress] = useState<number>();
  const [failed, setFailed] = useState(false);
  const key = reminder + version;
  const [until, setUntil] = useState(() => {
    try { return Math.min(Number(localStorage.getItem(key)) || 0, Date.now() + hour); }
    catch { return 0; }
  });
  const { anchor, trigger, panel, show, close, host } = usePickerMenu("end");
  useLayoutEffect(() => {
    if (anchor) panel.current?.focus({ preventScroll: true });
  }, [anchor, panel]);
  useEffect(() => {
    if (!until) return;
    const wake = () => {
      if (Date.now() < until) return;
      setUntil(0);
      try { localStorage.removeItem(key); } catch { /* In-memory reminder only. */ }
    };
    const timer = window.setTimeout(wake, Math.max(0, until - Date.now()));
    window.addEventListener("focus", wake);
    return () => { clearTimeout(timer); window.removeEventListener("focus", wake); };
  }, [until, key]);

  if (until > Date.now()) return null;
  const busy = progress !== undefined;
  const label = busy ? t("update.progress", { percent: progress }) : failed ? t("update.retry") : t("update.action");
  async function download() {
    if (busy) return;
    if (anchor) close();
    const remove = bridge.onUpdateProgress(setProgress);
    setProgress(0);
    setFailed(false);
    try { setFailed(!await bridge.downloadUpdate(version)); }
    catch { setFailed(true); }
    finally { remove(); setProgress(undefined); }
  }
  function remind() {
    const next = Date.now() + hour;
    try { localStorage.setItem(key, String(next)); } catch { /* Keep the reminder for this session. */ }
    close();
    trigger.current?.closest(".settingsRow")?.querySelector<HTMLButtonElement>(".settingsLink")?.focus();
    setUntil(next);
  }
  return <>
    <ThreadTip label={label} detail={"Martyn " + version}>
      <button ref={trigger} className="updateButton" type="button" aria-label={label + " · Martyn " + version}
        aria-busy={busy} aria-disabled={busy} aria-expanded={!!anchor} aria-haspopup="menu" onClick={() => void download()}
        onContextMenu={event => { event.preventDefault(); if (!busy) show(); }}
        onKeyDown={e => {
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); if (!busy) show(); }
        }}>
        <span className="updateBadge">
          {busy ? <svg viewBox="0 0 16 16" role="progressbar" aria-label={label} aria-valuenow={progress}
            aria-valuemin={0} aria-valuemax={100} fill="none" stroke="currentColor">
            <circle cx="8" cy="8" r="6" opacity=".3"/>
            <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={progress + " 100"} strokeLinecap="round" transform="rotate(-90 8 8)"/>
          </svg> : failed ? <RotateCw/> : <Download/>}
        </span>
      </button>
    </ThreadTip>
    {host && anchor && createPortal(
      <div ref={panel} className="mpMenu threadMenu updateReminder" role="menu" tabIndex={-1}
        style={{ ...anchor, width: "max-content", maxWidth: "min(300px, calc(100vw - 20px))" }}
        aria-label={t("update.action")} onKeyDown={event => {
          if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); close(); }
          if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
            event.preventDefault(); panel.current?.querySelector("button")?.focus();
          }
          if (event.key === "Enter" && event.target === event.currentTarget) { event.preventDefault(); remind(); }
        }}>
        <button type="button" role="menuitem" onClick={remind}><Clock3/>{t("update.remind")}</button>
      </div>, host)}
    {failed && <span className="updateError" role="alert">{t("update.retry")}</span>}
  </>;
}
