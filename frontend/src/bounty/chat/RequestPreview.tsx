import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { RequestPreview } from "../../../../source/shared/chatSettings";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";

/**
 * Request preview: while it's on in Settings → Chat, each reply's first request waits here, exactly as Martyn will send it.
 * Nothing reaches the model until the user chooses Send.
 */
export function RequestPreviewDialog({ bridge }: { bridge: NullwrightBridge }) {
  const [queue, setQueue] = useState<RequestPreview[]>([]);
  useEffect(() => bridge.onRequestPreview(
    preview => setQueue(old => [...old, preview]),
    id => setQueue(old => old.filter(item => item.id !== id)),
  ), [bridge]);
  const current = queue[0];
  return current ? <Preview key={current.id} preview={current} more={queue.length - 1} answer={send => {
    setQueue(old => old.filter(item => item.id !== current.id));
    void bridge.answerRequestPreview(current.id, send).catch(() => undefined);
  }}/> : null;
}

function Preview({ preview, more, answer }: { preview: RequestPreview; more: number; answer: (send: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const reply = (send: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answer(send);
  };
  const fields = Object.keys(preview.fields).length ? JSON.stringify(preview.fields, null, 2) : "";
  const characters = preview.system.length + preview.messages.reduce((sum, line) => sum + line.content.length, 0);
  return <dialog ref={dialog} className="rankDialog requestPreview" aria-labelledby="previewTitle"
    onCancel={e => { e.preventDefault(); reply(false); }}>
    <header>
      <div className="grow"><p>Request preview{more > 0 ? " · " + more + " more waiting" : ""}</p><h1 id="previewTitle">Send to {preview.label}?</h1></div>
      <button className="icon" aria-label="Don't send" onClick={() => reply(false)}><X/></button>
    </header>
    <div className="rankBody">
      <p>This is the reply's first request, exactly as Martyn will send it. Later steps add tool results to it.</p>
      <dl className="previewFacts">
        <dt>Destination</dt><dd><code>{preview.destination}</code></dd>
        <dt>Model</dt><dd><code>{preview.model}</code></dd>
        <dt>Size</dt><dd>{characters.toLocaleString()} characters · {preview.messages.length} messages · {preview.tools.length} tools</dd>
      </dl>
      {fields && <><h2>Extra fields</h2><pre>{fields}</pre></>}
      <h2>System prompt</h2>
      <pre>{preview.system || "None"}</pre>
      <h2>Messages</h2>
      {preview.messages.map((line, i) => <details key={i} open={i === preview.messages.length - 1}>
        <summary><b>{line.role}</b> · {line.content.length.toLocaleString()} characters</summary><pre>{line.content}</pre>
      </details>)}
      {preview.tools.length > 0 && <>
        <h2>Tools</h2>
        {preview.tools.map(tool => <details key={tool.name}>
          <summary><code>{tool.name}</code></summary>
          <p>{tool.description}</p><pre>{JSON.stringify(tool.parameters, null, 2)}</pre>
        </details>)}
      </>}
    </div>
    <footer className="previewActions">
      <span className="spacer"/>
      <button className="secondary" onClick={() => reply(false)}>Don't send</button>
      <button className="primary" onClick={() => reply(true)}>Send</button>
    </footer>
  </dialog>;
}
