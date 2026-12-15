import { useEffect, useMemo, useRef, useState } from "react";
import { creationFingerprint, type StudioCreation } from "./studio-creative-drafts";
import { discardStudioWorkingCopy, readStudioWorkingCopy, saveStudioWorkingCopy, studioWorkingCopyStorageKey, type StudioWorkingCopyContext, type StudioWorkingCopyStorage } from "./studio-working-copy";

export interface StudioWorkingCopyOptions extends StudioWorkingCopyContext {
  creation: StudioCreation;
  /** Wait for both the catalog and the campaign's assets before restoring. */
  ready: boolean;
  onRestore(creation: StudioCreation, notices: string[]): void;
  storage?: StudioWorkingCopyStorage;
}
type Status = "loading" | "empty" | "saving" | "saved" | "blocked" | "error";
interface View { key: string; sequence: number; status: Status; savedAt: number | null; message: string | null; recoverablePrompt?: string }
interface Pending { creation: StudioCreation; fingerprint: string; context: StudioWorkingCopyContext }
interface Session {
  key: string;
  sequence: number;
  active: boolean;
  blocked: boolean;
  awaitingFingerprint: string | null;
  savedFingerprint: string | null;
  revision: string | null;
  discardRevision: string | null;
  savedAt: number | null;
  pending: Pending | null;
  timer: ReturnType<typeof setTimeout> | null;
  storage?: StudioWorkingCopyStorage;
  context: StudioWorkingCopyContext;
}

/** Call after parent campaign-reset effects. Restoring only changes editor fields. */
export function useStudioWorkingCopy(options: StudioWorkingCopyOptions) {
  const latest = useRef(options);
  latest.current = options;
  const sessionRef = useRef<Session | null>(null);
  const sequence = useRef(0);
  const [reload, setReload] = useState(0);
  const key = studioWorkingCopyStorageKey(options);
  const [view, setView] = useState<View>({ key, sequence: 0, status: "loading", savedAt: null, message: null });
  const fingerprint = useMemo(() => creationFingerprint(options.creation), [options.creation]);

  const publish = (session: Session, status: Status, message: string | null = null) => {
    if (session.active && sessionRef.current === session) setView(previous => previous.key === session.key && previous.sequence === session.sequence && previous.status === status && previous.savedAt === session.savedAt && previous.message === message && previous.recoverablePrompt === undefined
      ? previous
      : { key: session.key, sequence: session.sequence, status, savedAt: session.savedAt, message });
  };
  const flush = (session: Session, notify: boolean): boolean => {
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    if (!session.pending || session.blocked || session.awaitingFingerprint != null) return false;
    const pending = session.pending;
    const result = saveStudioWorkingCopy(pending.context, pending.creation, session.revision, session.storage);
    if (result.kind === "saved") {
      session.revision = result.revision;
      session.discardRevision = result.revision;
      session.savedAt = result.savedAt;
      session.savedFingerprint = pending.fingerprint;
      session.pending = null;
      if (notify) publish(session, "saved");
      return true;
    }
    session.blocked = true;
    if (result.kind === "blocked") session.discardRevision = result.revision;
    if (notify) publish(session, result.kind, result.message);
    return false;
  };

  useEffect(() => {
    if (!options.ready) {
      setView({ key, sequence: ++sequence.current, status: "loading", savedAt: null, message: null });
      return;
    }
    const context = latest.current;
    const loaded = readStudioWorkingCopy(context, context.storage);
    const session: Session = { key, sequence: ++sequence.current, active: true, blocked: loaded.kind === "blocked" || loaded.kind === "error", awaitingFingerprint: null, savedFingerprint: null, revision: loaded.revision, discardRevision: loaded.revision, savedAt: loaded.kind === "ready" ? loaded.copy.savedAt : null, pending: null, timer: null, storage: context.storage, context };
    sessionRef.current = session;
    if (loaded.kind === "ready") {
      session.awaitingFingerprint = creationFingerprint(loaded.copy.creation);
      session.savedFingerprint = session.awaitingFingerprint;
      context.onRestore(loaded.copy.creation, loaded.notices);
      publish(session, "saved");
    } else if (loaded.kind === "empty") publish(session, "empty");
    else setView({ key, sequence: session.sequence, status: loaded.kind, savedAt: null, message: loaded.message, ...(loaded.kind === "blocked" ? { recoverablePrompt: loaded.recoverablePrompt } : {}) });

    const saveBeforeLeave = () => { flush(session, false); };
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", saveBeforeLeave);
      window.addEventListener("beforeunload", saveBeforeLeave);
    }
    return () => {
      session.active = false;
      // The pending value was captured in this campaign, not from the next render's props.
      flush(session, false);
      if (session.timer) clearTimeout(session.timer);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", saveBeforeLeave);
        window.removeEventListener("beforeunload", saveBeforeLeave);
      }
    };
  }, [key, options.ready, reload]);

  useEffect(() => {
    const session = sessionRef.current;
    // The first commit after a scope switch still contains the previous campaign's values.
    // A matching view sequence requires a new render after the parent's reset and our load.
    if (!options.ready || !session?.active || session.key !== key || session.sequence !== view.sequence || session.blocked) return;
    if (session.awaitingFingerprint != null) {
      if (session.awaitingFingerprint !== fingerprint) return;
      session.awaitingFingerprint = null;
    }
    if (session.savedFingerprint === fingerprint) {
      if (session.timer) clearTimeout(session.timer);
      session.timer = null;
      session.pending = null;
      publish(session, session.savedAt == null ? "empty" : "saved");
      return;
    }
    session.pending = { creation: structuredClone(options.creation), fingerprint, context: { accountKey: options.accountKey, campaignId: options.campaignId, models: options.models, assets: options.assets } };
    if (session.timer) clearTimeout(session.timer);
    publish(session, "saving");
    session.timer = setTimeout(() => { flush(session, true); }, 650);
  }, [key, options.ready, fingerprint, view.sequence]);

  const retry = () => {
    const session = sessionRef.current;
    if (!session?.active || session.key !== key) return;
    if (session.pending) {
      const current = latest.current;
      session.pending = { creation: structuredClone(current.creation), fingerprint: creationFingerprint(current.creation), context: current };
      session.blocked = false;
      flush(session, true);
    } else setReload(value => value + 1);
  };
  const discard = () => {
    const session = sessionRef.current;
    if (!session?.active || session.key !== key) return;
    const result = discardStudioWorkingCopy(session.context, session.discardRevision, session.storage);
    if (result.kind !== "discarded") {
      session.blocked = true;
      if (result.kind === "blocked") session.discardRevision = result.revision;
      publish(session, result.kind, result.message);
      return;
    }
    // Explicit discard grants permission to replace this scope only, using the current editor.
    session.blocked = false;
    session.awaitingFingerprint = null;
    session.revision = null;
    session.discardRevision = null;
    session.savedAt = null;
    const current = latest.current;
    session.pending = { creation: structuredClone(current.creation), fingerprint: creationFingerprint(current.creation), context: current };
    flush(session, true);
  };
  const saveNow = () => {
    const session = sessionRef.current;
    if (!session?.active || session.key !== key || !options.ready || session.sequence !== view.sequence || session.blocked || session.awaitingFingerprint != null) return false;
    const current = latest.current;
    if (session.savedFingerprint === creationFingerprint(current.creation)) {
      if (session.timer) clearTimeout(session.timer);
      session.timer = null;
      session.pending = null;
      publish(session, "saved");
      return true;
    }
    session.pending = { creation: structuredClone(current.creation), fingerprint: creationFingerprint(current.creation), context: current };
    return flush(session, true);
  };

  return { status: options.ready && view.key === key ? view.status : "loading" as Status, savedAt: view.key === key ? view.savedAt : null, message: view.key === key ? view.message : null, recoverablePrompt: view.key === key ? view.recoverablePrompt : undefined, retry, discard, saveNow };
}
