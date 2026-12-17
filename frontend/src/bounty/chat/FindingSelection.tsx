import { useEffect, useRef } from "react";
import { Bug } from "lucide-react";

export function FindingSelection({ add }: { add(turnId: string, text: string): void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<{ turnId: string; text: string } | null>(null);
  useEffect(() => {
    const button = trigger.current!;
    const pane = button.parentElement!;
    function hide() {
      current.current = null;
      if (button.matches(":popover-open")) button.hidePopover();
    }
    function show() {
      const selection = document.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return hide();
      const range = selection.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const element = node instanceof Element ? node : node.parentElement;
      const message = element?.closest(".responseText, .promptBubble")?.closest(".chatAnswer");
      if (!message?.id.startsWith("message-") || !pane.contains(message)) return hide();
      const text = selection.toString().trim();
      if (!text) return hide();
      current.current = { turnId: message.id.slice("message-".length), text };
      const rect = range.getBoundingClientRect();
      if (!button.matches(":popover-open")) button.showPopover();
      const left = rect.left + (rect.width - button.offsetWidth) / 2;
      const top = rect.top - button.offsetHeight - 7;
      button.style.left = Math.max(8, Math.min(innerWidth - button.offsetWidth - 8, left)) + "px";
      button.style.top = (top >= 8 ? top : Math.min(innerHeight - button.offsetHeight - 8, rect.bottom + 7)) + "px";
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") hide();
    }
    document.addEventListener("selectionchange", show);
    document.addEventListener("keydown", key);
    pane.addEventListener("scroll", hide);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("selectionchange", show);
      document.removeEventListener("keydown", key);
      pane.removeEventListener("scroll", hide);
      window.removeEventListener("resize", hide);
    };
  }, []);
  return <button className="markFinding" ref={trigger} type="button" popover="manual"
    onMouseDown={event => event.preventDefault()}
    onClick={() => {
      if (!current.current) return;
      const { turnId, text } = current.current;
      document.getSelection()?.removeAllRanges();
      add(turnId, text);
    }}><Bug/>Add to Bugs found</button>;
}
