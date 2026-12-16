import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Keep large documents and editor drafts out of localStorage. The layout owns
// tab IDs. A tab's data outlives its React tree but is removed on explicit close.
type Fields = Record<string, unknown>;
let database: Promise<IDBDatabase> | undefined;
function connect() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("nullwright-panel-tabs", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("tabs");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}
async function store(id: string, value?: Fields | null, replaceFile = false) {
  const db = await connect();
  return new Promise<Fields | undefined>((resolve, reject) => {
    const tx = db.transaction("tabs", value === undefined ? "readonly" : "readwrite");
    const tabs = tx.objectStore("tabs");
    const read = value === undefined ? tabs.get(id) : undefined;
    // Never reserialize a multi-megabyte document for a filter or scroll change.
    const fileKey = [id, "file"];
    const fileRead = read && tabs.get(fileKey);
    if (value === null) {
      tabs.delete(id);
      tabs.delete(fileKey);
    } else if (value) {
      const { file, ...fields } = value;
      tabs.put(fields, id);
      if (replaceFile) {
        if (file) tabs.put(file, fileKey);
        else tabs.delete(fileKey);
      }
    }
    tx.oncomplete = () => resolve(fileRead?.result ? { ...read?.result, file: fileRead.result } : read?.result);
    tx.onabort = () => reject(tx.error);
  });
}
export const forgetTab = (id: string) => store(id, null);

function createState(id: string, fields: Fields, fail: () => void) {
  let scheduled = false;
  let replaceFile = false;
  function save() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      void store(id, fields, replaceFile).catch(fail);
      replaceFile = false;
    });
  }
  return {
    get<T>(key: string, fallback: T): T {
      return Object.hasOwn(fields, key) ? fields[key] as T : fallback;
    },
    set(key: string, value: unknown) {
      if (Object.is(fields[key], value)) return;
      fields[key] = value;
      save();
    },
    replace(next: Fields) { fields = next; replaceFile = true; save(); },
  };
}
const State = createContext<ReturnType<typeof createState> | null>(null);

export function TabState({ id, identity, visible, children }: {
  id: string; identity?: string; visible: boolean; children: ReactNode;
}) {
  // Defer loading and parsing until first use, then keep this instance mounted.
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  const [data, setData] = useState<ReturnType<typeof createState>>();
  const [issue, setIssue] = useState("");
  useLayoutEffect(() => {
    if (!opened) return;
    let alive = true;
    store(id).then(saved => {
      if (!alive) return;
      const state = createState(id, saved ?? {}, () => setIssue("Changes to this tab could not be saved on this device."));
      // An artifact picker change starts a new reader. Never apply another
      // source's version index, comments or unfinished edits to the new one.
      if (identity && state.get("identity", "") !== identity) state.replace({ identity });
      setData(state);
    }).catch(() => { if (alive) setIssue("Could not restore this tab from local storage."); });
    return () => { alive = false; };
  }, [id, identity, opened]);
  return <>
    {issue && <p className="vwMessage" role="alert">{issue}</p>}
    {data && <State.Provider value={data}>{children}</State.Provider>}
  </>;
}

export function useTabStore() {
  const state = useContext(State);
  if (!state) throw new Error("Missing tab state");
  return state;
}

// Save changes from committed renders, never from a speculative state updater.
export function useTabField<T>(key: string, initial: T) {
  const store = useTabStore();
  const [value, setValue] = useState<T>(() => store.get(key, initial));
  const previous = useRef(value);
  useLayoutEffect(() => {
    if (!Object.is(previous.current, value)) store.set(key, value);
    previous.current = value;
  }, [store, key, value]);
  return [value, setValue] as const;
}

// Hidden tabs have zero dimensions. Wait for the first visible layout before
// restoring offsets, including documents that finish parsing in the background.
export function useReadingPosition<T extends HTMLElement>(key: string) {
  const state = useTabStore();
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const target = ref.current;
    if (!target) return;
    const save = () => {
      if (target.clientHeight) state.set(key, [target.scrollLeft, target.scrollTop]);
    };
    const observer = new ResizeObserver(() => {
      if (!target.clientHeight) return;
      observer.disconnect();
      const [left, top] = state.get(key, [0, 0]);
      target.scrollTo(left, top);
      target.addEventListener("scroll", save, { passive: true });
    });
    observer.observe(target);
    return () => { observer.disconnect(); target.removeEventListener("scroll", save); };
  }, [state, key]);
  return ref;
}
