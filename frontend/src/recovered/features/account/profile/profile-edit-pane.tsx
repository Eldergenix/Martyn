import { useEffect, useId, useRef, useState } from "react";
import type { DesktopAccountProfile, DesktopAccountProfileUpdate, DesktopBridge } from "../../../contracts/desktop-bridge";
import { SandTextField, SandTextarea } from "../../../ui/sand-form-primitives";
import { SandButton, SandIcon } from "../../../ui/sand-kit-primitives";
import { useSettingsDirty } from "../../settings/overlay/navigation-guard";

const message = (reason: unknown) => reason instanceof Error ? reason.message : "Could not save your profile. Try again.";

interface ProfileEditPaneProps {
  bridge: DesktopBridge;
  profile: DesktopAccountProfile;
  canEditIdentity: boolean;
  canEditAvatar: boolean;
  onCancel(): void;
  onSaved(profile: DesktopAccountProfile): void;
}

function AvatarCropDialog({ source, onCancel, onApply }: { source: string; onCancel(): void; onApply(dataUrl: string): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState<string | null>(null);
  const scale = 224 / Math.max(1, Math.min(size.width, size.height)) * zoom;
  const rangeX = Math.max(0, (size.width * scale - 224) / 2);
  const rangeY = Math.max(0, (size.height * scale - 224) / 2);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const apply = () => {
    const sourceImage = image.current;
    if (!sourceImage || size.width === 0) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 512;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image editing is unavailable in this window.");
      const cropSize = Math.min(size.width, size.height) / zoom;
      const left = (size.width - cropSize) / 2 - offset.x * rangeX / scale;
      const top = (size.height - cropSize) / 2 - offset.y * rangeY / scale;
      context.drawImage(sourceImage, left, top, cropSize, cropSize, 0, 0, 512, 512);
      onApply(canvas.toDataURL("image/png"));
    } catch (reason) { setError(message(reason)); }
  };
  return <dialog ref={dialog} className="praxa-profile-crop" aria-labelledby="profile-crop-title" onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id="profile-crop-title">Adjust your image</h2>
    <p>Drag to reposition and use the slider to zoom.</p>
    <div className="praxa-profile-crop__image" onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, y: event.clientY, offsetX: offset.x, offsetY: offset.y }; }} onPointerMove={event => {
      if (!drag.current) return;
      setOffset({ x: rangeX === 0 ? 0 : Math.max(-1, Math.min(1, drag.current.offsetX + (event.clientX - drag.current.x) / rangeX)), y: rangeY === 0 ? 0 : Math.max(-1, Math.min(1, drag.current.offsetY + (event.clientY - drag.current.y) / rangeY)) });
    }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <img ref={image} src={source} alt="Profile picture crop preview" draggable={false} onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} onError={() => setError("This image could not be opened. Choose another image.")} style={size.width > 0 ? { width: size.width * scale, height: size.height * scale, transform: `translate(calc(-50% + ${offset.x * rangeX}px), calc(-50% + ${offset.y * rangeY}px))` } : undefined} />
    </div>
    <label className="praxa-profile-crop__zoom">Zoom<input type="range" min="1" max="3" step="0.01" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></label>
    <div className="praxa-profile-crop__position"><label>Horizontal position<input type="range" min="-1" max="1" step="0.01" value={offset.x} disabled={rangeX === 0} onChange={event => setOffset(value => ({ ...value, x: Number(event.target.value) }))} /></label><label>Vertical position<input type="range" min="-1" max="1" step="0.01" value={offset.y} disabled={rangeY === 0} onChange={event => setOffset(value => ({ ...value, y: Number(event.target.value) }))} /></label></div>
    {error && <p role="alert" className="praxa-profile__error">{error}</p>}
    <div className="praxa-profile-crop__actions"><SandButton variant="secondary" onClick={onCancel}>Cancel</SandButton><SandButton disabled={size.width === 0 || error != null} onClick={apply}>Apply</SandButton></div>
  </dialog>;
}

export function ProfileEditPane({ bridge, profile, canEditIdentity, canEditAvatar, onCancel, onSaved }: ProfileEditPaneProps) {
  const fieldId = useId();
  const [name, setName] = useState(profile.displayName);
  const [username, setUsername] = useState(profile.username ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [crop, setCrop] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [picking, setPicking] = useState(false);
  const [discard, setDiscard] = useState(false);
  const firstInput = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const normalizedUsername = username.trim().replace(/^@/, "").toLowerCase();
  const nameChanged = name.trim() !== profile.displayName.trim();
  const bioChanged = bio !== (profile.bio ?? "");
  const nameError = nameChanged && name.trim().length > 64 ? "Use 64 characters or fewer." : null;
  const bioError = canEditIdentity && bioChanged && bio.length > 140 ? "Use 140 characters or fewer." : null;
  const usernameChanged = normalizedUsername !== (profile.username ?? "");
  const usernameError = canEditIdentity && usernameChanged && !/^[a-z0-9][a-z0-9_]{2,19}$/.test(normalizedUsername) ? "Use 3–20 letters, numbers, or underscores. Start with a letter or number." : null;
  const dirty = nameChanged || (canEditIdentity && (usernameChanged || bioChanged)) || avatar != null;
  useSettingsDirty(dirty || pending);
  useEffect(() => { active.current = true; firstInput.current?.focus(); return () => { active.current = false; }; }, []);
  const cancel = () => { if (pending || picking) return; if (dirty) setDiscard(true); else onCancel(); };
  const pick = async () => {
    setPicking(true); setError(null);
    try { const selected = await bridge.pickAvatarFile(); if (active.current && selected) setCrop(selected.dataUrl); }
    catch (reason) { if (active.current) setError(message(reason)); }
    finally { if (active.current) setPicking(false); }
  };
  const save = async () => {
    if (!dirty || pending || usernameError || nameError || bioError || (nameChanged && !name.trim())) return;
    setPending(true); setError(null);
    try {
      let next: DesktopAccountProfile;
      if (bridge.cursorAccount.updateProfile) {
        const update: DesktopAccountProfileUpdate = { revision: profile.revision };
        if (nameChanged) update.displayName = name.trim();
        if (canEditIdentity && usernameChanged) update.username = normalizedUsername;
        if (canEditIdentity && bioChanged) update.bio = bio;
        if (canEditAvatar && avatar) update.avatarDataUrl = avatar;
        next = await bridge.cursorAccount.updateProfile(update);
      } else {
        const status = await bridge.cursorAccount.updateName(name.trim());
        if (status.kind !== "logged-in") throw new Error("Sign in again to save your profile.");
        next = { ...profile, displayName: status.displayName ?? name.trim() };
      }
      if (active.current) onSaved(next);
    } catch (reason) { if (active.current) setError(message(reason)); }
    finally { if (active.current) setPending(false); }
  };
  return <aside className="praxa-profile-editor" aria-labelledby={`${fieldId}-title`} onKeyDown={event => { if (event.key === "Escape" && crop == null) { event.stopPropagation(); cancel(); } }}>
    <div className="praxa-profile-editor__heading"><h2 id={`${fieldId}-title`}>Edit profile</h2><button type="button" aria-label="Close profile editor" disabled={pending || picking} onClick={cancel}><SandIcon name="close" size={16} /></button></div>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="praxa-profile-editor__fields">
        {canEditAvatar && <div className="praxa-profile-editor__picture"><div className="praxa-profile__avatar">{avatar || profile.avatarUrl ? <img src={avatar ?? profile.avatarUrl} alt="" /> : profile.displayName.slice(0, 1).toUpperCase()}</div><SandButton variant="secondary" size="sm" pending={picking} disabled={pending || picking} onClick={() => void pick()}>Change picture</SandButton>{avatar && <button type="button" className="praxa-profile__text-button" disabled={pending} onClick={() => setAvatar(null)}>Undo picture change</button>}</div>}
        <label className="praxa-profile-editor__name" htmlFor={`${fieldId}-name`}>Display name<input ref={firstInput} id={`${fieldId}-name`} autoComplete="name" maxLength={Math.max(64, profile.displayName.length)} required={nameChanged} aria-invalid={nameError != null || undefined} aria-describedby={nameError ? `${fieldId}-name-error` : undefined} disabled={pending} value={name} onChange={event => setName(event.target.value)} />{nameError && <span id={`${fieldId}-name-error`} role="alert" className="praxa-profile__error">{nameError}</span>}</label>
        {canEditIdentity && <><SandTextField id={`${fieldId}-username`} label="Username" description="Your unique username. Availability is checked when you save." error={usernameError} autoComplete="username" maxLength={21} disabled={pending} value={username} placeholder="username" onChange={event => setUsername(event.target.value)} /><SandTextarea id={`${fieldId}-bio`} label="Bio" description={`${bio.length}/140`} error={bioError} minRows={4} maxRows={6} maxLength={Math.max(140, profile.bio?.length ?? 0)} disabled={pending} value={bio} onChange={event => setBio(event.target.value)} /></>}
        {error && <p role="alert" className="praxa-profile__error">{error}</p>}
        {discard && <div className="praxa-profile-editor__discard" role="alert"><p>Discard your unsaved profile changes?</p><SandButton variant="secondary" size="sm" onClick={() => setDiscard(false)}>Keep editing</SandButton><SandButton sentiment="danger" variant="secondary" size="sm" onClick={onCancel}>Discard</SandButton></div>}
      </div>
      <div className="praxa-profile-editor__footer"><SandButton variant="secondary" disabled={pending || picking} onClick={cancel}>Cancel</SandButton><SandButton type="submit" pending={pending} disabled={!dirty || pending || picking || usernameError != null || nameError != null || bioError != null || (nameChanged && name.trim().length === 0)}>Save</SandButton></div>
    </form>
    {crop && <AvatarCropDialog source={crop} onCancel={() => setCrop(null)} onApply={value => { setAvatar(value); setCrop(null); }} />}
  </aside>;
}
