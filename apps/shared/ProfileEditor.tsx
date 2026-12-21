import { useId, useRef, useState, type FormEvent } from 'react'
import { UNICON_GLYPHS } from './unicon-glyphs'
import './profile-editor.css'

export type ProfileUser = {
  id: string
  name: string
  email: string
  username?: string | null
  avatar?: string | null
}

// Nex-T1 WalletUnicon's cyrb53 path for non-wallet IDs. A rename or email
// change must leave the account's original avatar intact.
function avatarHash(id: string) {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < id.length; i++) {
    a = Math.imul(a ^ id.charCodeAt(i), 2654435761)
    b = Math.imul(b ^ id.charCodeAt(i), 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (BigInt(b >>> 0) << 32n) | BigInt(a >>> 0)
}

function DefaultAvatar({ id }: { id: string }) {
  const hash = avatarHash(id)
  const paths = UNICON_GLYPHS[Number(hash % BigInt(UNICON_GLYPHS.length))]!
  const base = 'var(--unicon-' + (hash % 10n) + ')'
  // Vary the ink slightly so two accounts with the same color and shape
  // can still be distinguished without changing the original palette.
  const tint = (hash >> 40n).toString(16).padStart(6, '0')
  return (
    <svg viewBox="0 0 48 48" focusable="false" fill={base}>
      <circle cx="24" cy="24" r="24" opacity="var(--unicon-opacity)" />
      <g transform="translate(8,8) scale(.6666666666666666)"
        fill={'color-mix(in srgb, ' + base + ' 90%, #' + tint + ')'} fillRule="evenodd">
        {paths.map((d, i) => <path key={i} d={d} />)}
      </g>
    </svg>
  )
}

const jpegPrefix = 'data:image/jpeg;base64,'

export function ProfileAvatar({ user, className = '' }: { user: ProfileUser; className?: string }) {
  const [failed, setFailed] = useState<string>()
  const image = user.avatar
  return (
    <span className={'martyn-avatar ' + className} aria-hidden="true">
      {image?.startsWith(jpegPrefix) && image !== failed
        ? <img src={image} alt="" onError={() => setFailed(image)} />
        : <DefaultAvatar id={user.id} />}
    </span>
  )
}

async function preparePhoto(file: File) {
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose a photo under 8 MB.')
  // File extensions and picker MIME types alone cannot rule out vector content.
  const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  if (!(header.startsWith('\xff\xd8\xff') || header.startsWith('\x89PNG\r\n\x1a\n') ||
    (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP')))
    throw new Error('Choose a JPG, PNG or WebP image.')

  const image = await createImageBitmap(file).catch(() => {
    throw new Error('Could not open that image. Try another photo.')
  })
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  try {
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not prepare the photo.')
    const size = Math.min(image.width, image.height)
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, 256, 256)
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 256, 256)
  } finally {
    image.close()
  }
  for (const quality of [0.9, 0.75]) {
    const data = canvas.toDataURL('image/jpeg', quality)
    // 96 KiB of JPEG is at most 128 KiB of base64.
    if (data.startsWith(jpegPrefix) && data.length <= jpegPrefix.length + 128 * 1024) return data
  }
  throw new Error('Could not resize this photo. Try another image.')
}

type EditorProps = {
  user: ProfileUser
  onSave: (patch: { username: string; avatar?: string | null }) => Promise<void>
}

export function ProfileEditor(props: EditorProps) {
  return <ProfileForm key={props.user.id} {...props} />
}

function ProfileForm({ user, onSave }: EditorProps) {
  const id = useId()
  const picker = useRef<HTMLInputElement>(null)
  const [name, setName] = useState<string>()
  // undefined keeps the existing photo, null restores the generated avatar.
  const [photo, setPhoto] = useState<string | null>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const username = name ?? user.username ?? ''
  const avatar = photo === undefined ? user.avatar ?? null : photo
  const dirty = username !== (user.username ?? '') || avatar !== (user.avatar ?? null)
  const invalid = !!username && !/^[A-Za-z0-9_]{3,30}$/.test(username)

  function clearMessage() {
    setError('')
    setStatus('')
  }

  async function select(file: File) {
    setBusy(true)
    clearMessage()
    try {
      setPhoto(await preparePhoto(file))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the image.')
    } finally {
      setBusy(false)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!dirty || busy || invalid) return
    setBusy(true)
    clearMessage()
    try {
      await onSave(photo === undefined ? { username } : { username, avatar: photo })
      setName(undefined)
      setPhoto(undefined)
      setStatus('Profile saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="martyn-profile-editor" aria-label="Edit profile" aria-busy={busy} onSubmit={save}>
      <div className="mpe-photo">
        <ProfileAvatar user={{ ...user, avatar }} />
        <div>
          <div className="mpe-actions">
            <input ref={picker} type="file" hidden accept="image/jpeg,image/png,image/webp"
              onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file) void select(file)
              }} />
            <button type="button" className="secondary mw-btn" disabled={busy}
              aria-describedby={id + '-photo'} onClick={() => picker.current?.click()}>
              {avatar ? 'Change photo' : 'Upload photo'}
            </button>
            {avatar && <button type="button" className="subtle mw-btn" disabled={busy}
              onClick={() => { clearMessage(); setPhoto(null) }}>Use default</button>}
          </div>
          <small id={id + '-photo'}>JPG, PNG or WebP up to 8 MB</small>
        </div>
      </div>
      <div className="mpe-field">
        <label htmlFor={id}>Username</label>
        <input id={id} type="text" autoCapitalize="none" autoComplete="off" spellCheck={false}
          value={username} placeholder="Choose a username" maxLength={30} disabled={busy}
          aria-invalid={invalid} aria-describedby={id + '-rules'}
          onChange={event => { clearMessage(); setName(event.currentTarget.value) }} />
        <small id={id + '-rules'}>Use 3–30 letters, numbers or underscores. Leave blank to use your name.</small>
      </div>
      <div className="mpe-actions">
        <button type="submit" className="primary mw-btn mw-primary" disabled={busy || !dirty || invalid}>
          Save changes
        </button>
        {dirty && <button type="button" className="subtle mw-btn" disabled={busy} onClick={() => {
          setName(undefined)
          setPhoto(undefined)
          clearMessage()
        }}>Cancel</button>}
        <span role="status">{status}</span>
      </div>
      {error && <div role="alert">{error}</div>}
    </form>
  )
}
