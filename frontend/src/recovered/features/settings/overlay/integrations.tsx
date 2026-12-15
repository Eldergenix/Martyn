import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopBridge, McpCatalogEntry, McpServerState, McpServerSummary, McpToolSummary } from "../../../contracts/desktop-bridge";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { SettingsIcon } from "../../../ui/settings-icon";
import { useSettingsDirty } from "./navigation-guard";
import { authenticatePluginBrowserServer } from "../../plugins/overlay/desktop";
import { pluginAccountStatusLabel } from "../../plugins/overlay/browser";
import "./integrations.css";

const errorMessage = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);
const serverKey = (server: McpServerSummary): string => `${server.id}:${server.accountKey}`;
const connectionLabel = (server: McpServerSummary): string => server.transport === "stdio" ? "Local · STDIO" : server.transport === "http" ? "Streamable HTTP" : "SSE";

/** Settings uses the same live inventory and persisted permissions as chat tools. */
export function McpSettingsPanel({ bridge }: { bridge: DesktopBridge }) {
  const [state, setState] = useState<McpServerState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ serverId?: string; name: string; configJson: string } | null>(null);
  const [browse, setBrowse] = useState(false);
  const alive = useRef(false);
  const pending = useRef(false);
  const refresh = useCallback(async () => {
    try { const value = await bridge.mcp.list(); if (alive.current) { setState(value); setError(null); } }
    catch (reason) { if (alive.current) setError(errorMessage(reason)); }
  }, [bridge]);
  useEffect(() => {
    alive.current = true;
    void refresh();
    const unsubscribe = bridge.mcp.onAuthCompleted(() => { void refresh(); });
    return () => { alive.current = false; unsubscribe(); };
  }, [bridge, refresh]);
  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null); setNotice(null);
    try { await action(); } catch (reason) { if (alive.current) setError(errorMessage(reason)); }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  const selected = state?.servers.find((server) => serverKey(server) === selection);
  const apply = (value: McpServerState) => { if (alive.current) setState(value); };
  const edit = (server: McpServerSummary) => void run(async () => {
    if (!bridge.mcp.getServerConfig) return;
    const config = await bridge.mcp.getServerConfig(server.id);
    if (alive.current) setEditor({ ...config, serverId: server.id });
  });

  return <div className="praxa-settings-integrations">
    <p className="praxa-settings-integrations__intro">Connect external tools and data sources. Custom servers are available in OpenAI, OpenRouter, Codex, and Claude Code chats. Cursor-hosted and background runs use their own tool connections.</p>
    {error ? <div className="praxa-settings-integrations__error" role="alert">{error}<button onClick={() => { void run(refresh); }} type="button">Retry</button></div> : null}
    {notice ? <p className="praxa-settings-integrations__notice" role="status">{notice}</p> : null}
    {state?.warnings?.map((warning, index) => <p className="praxa-settings-integrations__warning" key={index}>{warning}</p>)}
    {editor ? <CustomMcpEditor initial={editor} pending={busy} onCancel={() => setEditor(null)} onSave={(request) => void run(async () => {
      const value = editor.serverId && bridge.mcp.updateServer
        ? await bridge.mcp.updateServer({ ...request, serverId: editor.serverId })
        : await bridge.mcp.addServer!(request);
      apply(value); setEditor(null); setNotice(editor.serverId ? "Server configuration saved." : "Server added.");
    })} /> : browse ? <McpDirectory bridge={bridge} busy={busy} onBack={() => setBrowse(false)} onInstall={(entry, values) => run(async () => {
      const value = await bridge.mcp.install({ entryId: entry.id, ...(values ? { values } : {}) });
      apply(value); setBrowse(false); const server = value.servers.find((candidate) => candidate.pluginId === entry.id || candidate.id === entry.id);
      if (server) setSelection(serverKey(server));
      setNotice(`${entry.displayName} added${server?.status === "needsAuth" ? ". Authenticate to connect your account" : ""}.`);
    })} /> : selected ? <McpServerSettings key={serverKey(selected)} bridge={bridge} server={selected} busy={busy} onBack={() => setSelection(null)}
      onEdit={selected.isCustom && bridge.mcp.getServerConfig ? () => edit(selected) : undefined}
      onRestart={selected.isCustom && bridge.mcp.restartServer ? () => void run(async () => { apply(await bridge.mcp.restartServer!(selected.id)); }) : undefined}
      onEnabled={selected.isCustom && bridge.mcp.setServerEnabled ? (enabled) => void run(async () => { apply(await bridge.mcp.setServerEnabled!({ serverId: selected.id, enabled })); }) : undefined}
      onInstructions={(instructions) => run(async () => { apply(await bridge.mcp.setCustomInstructions({ serverId: selected.id, instructions })); setNotice("Instructions saved."); })}
      onAuthenticate={() => void run(async () => {
        const result = await authenticatePluginBrowserServer(bridge, selected.id, selected.accountKey);
        if (result.status === "not-supported" || result.status === "unreachable") throw new Error(result.message);
        setNotice(result.status === "started" ? "Finish authentication in your browser. This page updates when it completes." : result.status === "already-authenticated" ? "This account is already connected." : "Authentication is not configured for this server.");
        await refresh();
      })}
      onRename={(accountKey) => run(async () => { apply(await bridge.mcp.renameAccount({ serverId: selected.id, accountKey: selected.accountKey, newAccountKey: accountKey })); setSelection(`${selected.id}:${accountKey}`); setNotice("Account renamed."); })}
      onRemove={() => run(async () => {
        const result = await bridge.mcp.remove(selected.id); apply(result.state);
        if (!result.removed) throw new Error(result.reason === "team-server" ? "This server is managed by your team." : "The server could not be removed.");
        setSelection(null); setNotice("Server removed.");
      })}
      onRemoveAccount={() => run(async () => { apply(await bridge.mcp.removeAccount({ serverId: selected.id, accountKey: selected.accountKey })); setSelection(null); setNotice("Account disconnected."); })}
    /> : <>
      <div className="praxa-settings-integrations__heading"><h3>Servers</h3><div className="praxa-settings-integrations__heading-actions">
        <SandButton size="sm" variant="secondary" disabled={busy} onClick={() => { void run(refresh); }}>Refresh</SandButton>
        <SandButton size="sm" variant="secondary" disabled={busy} onClick={() => setBrowse(true)}>Browse</SandButton>
        {bridge.mcp.addServer ? <SandButton size="sm" disabled={busy} onClick={() => setEditor({ name: "", configJson: "{}" })}>Add</SandButton> : null}
      </div></div>
      {state == null && !error ? <p role="status">Loading servers…</p> : null}
      {state?.servers.length === 0 ? <div className="praxa-settings-integrations__empty"><McpGlyph /><strong>No MCP servers connected</strong><span>Add a custom server or choose an integration from the directory.</span></div> : null}
      {state?.servers.length ? <div className="praxa-settings-integrations__table-scroll" role="region" aria-label="MCP server list" tabIndex={0}>
        <table className="praxa-settings-integrations__table" aria-label="MCP servers">
          <colgroup><col className="praxa-settings-integrations__name-column" /><col className="praxa-settings-integrations__connection-column" /><col /><col className="praxa-settings-integrations__action-column" /></colgroup>
          <thead><tr><th scope="col">Server</th><th scope="col">Connection</th><th scope="col">Status</th><th scope="col"><span className="praxa-settings-integrations__sr-only">Actions</span></th></tr></thead>
          <tbody>{state.servers.map((server) => <tr key={serverKey(server)}>
            <th scope="row"><div className="praxa-settings-integrations__identity">
              <span className="praxa-settings-integrations__glyph" aria-hidden="true"><McpGlyph /></span>
              <span className="praxa-settings-integrations__server-copy"><strong title={server.name}>{server.name}</strong>{server.accountKey !== "default" ? <small title={server.accountKey}>{server.accountKey}</small> : null}</span>
            </div></th>
            <td><span className="praxa-settings-integrations__connection">{connectionLabel(server)}{server.pluginId && !server.isCustom ? <small>From plugins</small> : null}</span></td>
            <td><span className="praxa-settings-integrations__status" data-state={server.enabled === false ? "disabled" : server.status} title={server.statusDetail || undefined}><span className="praxa-settings-integrations__status-dot" aria-hidden="true" /><span>{server.enabled === false ? "Disabled" : pluginAccountStatusLabel(server.status)}</span></span></td>
            <td className="praxa-settings-integrations__table-action"><SandButton size="sm" variant="secondary" aria-label={`Manage ${server.name}${server.accountKey !== "default" ? ` (${server.accountKey})` : ""}`} onClick={() => setSelection(serverKey(server))}>Manage</SandButton></td>
          </tr>)}</tbody>
        </table>
      </div> : null}
    </>}
  </div>;
}

interface ServerSettingsProps {
  bridge: DesktopBridge; server: McpServerSummary; busy: boolean; onBack(): void; onEdit?(): void; onRestart?(): void; onEnabled?(enabled: boolean): void;
  onInstructions(value: string): Promise<void>; onAuthenticate(): void; onRename(name: string): Promise<void>; onRemove(): Promise<void>; onRemoveAccount(): Promise<void>;
}
function McpServerSettings({ bridge, server, busy, onBack, onEdit, onRestart, onEnabled, onInstructions, onAuthenticate, onRename, onRemove, onRemoveAccount }: ServerSettingsProps) {
  const [instructions, setInstructions] = useState(server.customInstructions);
  const [accountName, setAccountName] = useState(server.accountKey);
  const [confirm, setConfirm] = useState<"server" | "account" | null>(null);
  const managed = server.isTeamServer || server.isRequired || server.managedByTeamPluginPolicy;
  const dirty = instructions !== server.customInstructions || accountName !== server.accountKey;
  useSettingsDirty(dirty || busy);
  const leave = (action: () => void) => { if (!busy && (!dirty || window.confirm("Discard your unsaved server changes?"))) action(); };
  return <div className="praxa-settings-integrations__detail">
    <button className="praxa-settings-integrations__back" disabled={busy} onClick={() => leave(onBack)} type="button"><SettingsIcon name="chevron-left" size={14} />Back</button>
    <div className="praxa-settings-integrations__heading"><div className="praxa-settings-integrations__heading-copy"><h3>{server.name}</h3><p>{server.statusDetail || (server.enabled === false ? "Disabled" : pluginAccountStatusLabel(server.status))}</p></div><div className="praxa-settings-integrations__heading-actions">
      {onRestart ? <SandButton size="sm" variant="secondary" disabled={busy || server.enabled === false} onClick={onRestart}>Restart</SandButton> : null}
      {onEdit ? <SandButton size="sm" variant="secondary" disabled={busy} onClick={() => leave(onEdit)}>Settings</SandButton> : null}
    </div></div>
    {onEnabled ? <label className="praxa-settings-integrations__row"><span><strong>Enable server</strong><small>Make this server's tools available to your agents.</small></span><IntegrationSwitch checked={server.enabled !== false} disabled={busy} onChange={onEnabled} aria-label={`Enable ${server.name}`} /></label> : null}
    <div className="praxa-settings-integrations__metadata"><span>Type</span><strong>{server.transport === "stdio" ? "STDIO" : server.transport === "http" ? "Streamable HTTP" : "SSE"}</strong>{server.url || server.command ? <><span>{server.transport === "stdio" ? "Command" : "URL"}</span><code>{server.command || server.url}</code></> : null}</div>
    {!server.isCustom && server.transport !== "stdio" ? <section className="praxa-settings-integrations__section"><h4>Account</h4><form onSubmit={(event) => { event.preventDefault(); void onRename(accountName.trim()); }}>
      <label className="praxa-settings-integrations__field"><span>Account name</span><input value={accountName} onChange={(event) => setAccountName(event.target.value)} maxLength={100} disabled={busy || managed} /></label>
      <div className="praxa-settings-integrations__actions"><SandButton size="sm" variant="secondary" disabled={busy || managed || !accountName.trim() || accountName.trim() === server.accountKey} type="submit">Rename</SandButton>
        {server.status === "needsAuth" || server.status === "error" || server.status === "disconnected" ? <SandButton size="sm" disabled={busy} onClick={onAuthenticate}>Authenticate</SandButton> : null}
        {!managed ? <SandButton size="sm" variant="secondary" disabled={busy} onClick={() => setConfirm("account")}>Disconnect</SandButton> : null}</div>
    </form></section> : null}
    <section className="praxa-settings-integrations__section"><h4>Custom instructions</h4><p>Tell your agents when and how to use this server.</p><form onSubmit={(event) => { event.preventDefault(); void onInstructions(instructions); }}>
      <textarea aria-label={`Instructions for ${server.name}`} value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={4} maxLength={32000} disabled={busy} placeholder="For example, use this server to search our product documentation." />
      <div className="praxa-settings-integrations__actions"><SandButton size="sm" disabled={busy || instructions === server.customInstructions} type="submit">Save</SandButton></div>
    </form></section>
    <McpServerTools bridge={bridge} server={server} />
    {managed ? <p className="praxa-settings-integrations__hint">This server is managed by your team.</p> : <div className="praxa-settings-integrations__actions"><SandButton size="sm" sentiment="danger" variant="secondary" disabled={busy} onClick={() => setConfirm("server")}>Uninstall</SandButton></div>}
    {confirm ? <div className="praxa-settings-integrations__confirmation" role="alert"><strong>{confirm === "server" ? `Uninstall ${server.name}?` : `Disconnect ${server.accountKey}?`}</strong><p>{confirm === "server" ? "Its tools will no longer be available in conversations." : "This account's tools will no longer be available. You can connect it again later."}</p><div className="praxa-settings-integrations__actions"><SandButton size="sm" variant="secondary" disabled={busy} onClick={() => setConfirm(null)}>Cancel</SandButton><SandButton size="sm" sentiment="danger" disabled={busy} onClick={() => { void (confirm === "server" ? onRemove() : onRemoveAccount()); }}>{confirm === "server" ? "Uninstall" : "Disconnect"}</SandButton></div></div> : null}
  </div>;
}

function McpServerTools({ bridge, server }: { bridge: DesktopBridge; server: McpServerSummary }) {
  const [tools, setTools] = useState<McpToolSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const alive = useRef(false), locked = useRef(false);
  useEffect(() => { let current = true; alive.current = true; setTools(null); setError(null); void bridge.mcp.listServerTools(server.id).then((result) => { if (current) setTools(result); }, (reason) => { if (current) setError(errorMessage(reason)); }); return () => { current = false; alive.current = false; }; }, [bridge, server.id, server.enabled, server.status, revision]);
  const toggle = async (tool: McpToolSummary) => {
    if (locked.current) return; locked.current = true; setPending(tool.name); setError(null);
    try { const next = await bridge.mcp.toggleToolDisabled({ serverId: server.id, toolName: tool.name }); if (alive.current) setTools(next); }
    catch (reason) { if (alive.current) setError(errorMessage(reason)); }
    finally { locked.current = false; if (alive.current) setPending(null); }
  };
  const filtered = tools?.filter((tool) => `${tool.name} ${tool.title ?? ""} ${tool.description ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  return <section className="praxa-settings-integrations__section"><div className="praxa-settings-integrations__heading"><h4>Tools {tools ? <small>{tools.filter((tool) => !tool.isDisabled).length} of {tools.length} enabled</small> : null}</h4><SandButton size="sm" variant="secondary" disabled={pending != null} onClick={() => setRevision((value) => value + 1)}>Refresh</SandButton></div>
    {error ? <p className="praxa-settings-integrations__error" role="alert">{error}</p> : tools == null ? <p role="status">Loading tools…</p> : tools.length === 0 ? <p>No tools available. {server.status === "needsAuth" ? "Authenticate this server to discover its tools." : "Check the connection and refresh."}</p> : <>
      {tools.length > 5 ? <input aria-label="Search tools" placeholder="Search tools" value={query} onChange={(event) => setQuery(event.target.value)} type="search" /> : null}
      <div className="praxa-settings-integrations__tools">{filtered?.map((tool) => <label className="praxa-settings-integrations__row" key={tool.name}><span><strong>{tool.title || tool.name}</strong>{tool.description ? <small>{tool.description}</small> : null}</span><IntegrationSwitch aria-label={`Enable ${tool.title || tool.name}`} checked={!tool.isDisabled} disabled={pending != null || server.status === "disabledByTeamAdminPolicy"} onChange={() => { void toggle(tool); }} /></label>)}</div>
      {filtered?.length === 0 ? <p>No matching tools.</p> : null}
    </>}
  </section>;
}

function McpDirectory({ bridge, busy, onBack, onInstall }: { bridge: DesktopBridge; busy: boolean; onBack(): void; onInstall(entry: McpCatalogEntry, values?: Record<string, string>): Promise<void> }) {
  const [entries, setEntries] = useState<McpCatalogEntry[] | null>(null), [error, setError] = useState<string | null>(null), [query, setQuery] = useState("");
  const [selected, setSelected] = useState<McpCatalogEntry | null>(null), [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => { let active = true; void bridge.mcp.catalog().then((result) => { if (active) setEntries(result); }, (reason) => { if (active) setError(errorMessage(reason)); }); return () => { active = false; }; }, [bridge]);
  return <div className="praxa-settings-integrations__detail"><button className="praxa-settings-integrations__back" onClick={selected ? () => setSelected(null) : onBack} type="button"><SettingsIcon name="chevron-left" size={14} />Back</button>
    {selected ? <form onSubmit={(event) => { event.preventDefault(); void onInstall(selected, values); }}><h3>{selected.displayName}</h3><p>{selected.description}</p>{selected.fields?.map((field) => <label className="praxa-settings-integrations__field" key={field.key}><span>{field.label}{field.isRequired ? " *" : ""}</span><input autoComplete="off" type={field.isSecret ? "password" : "text"} value={values[field.key] ?? ""} onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))} placeholder={field.placeholder} required={field.isRequired} disabled={busy} />{field.hint ? <small>{field.hint}</small> : null}</label>)}<div className="praxa-settings-integrations__actions"><SandButton size="sm" disabled={busy} type="submit">Add</SandButton></div></form> : <><h3>Browse directory</h3><input aria-label="Search integrations" type="search" placeholder="Search integrations" value={query} onChange={(event) => setQuery(event.target.value)} />{error ? <p role="alert" className="praxa-settings-integrations__error">{error}</p> : entries == null ? <p role="status">Loading directory…</p> : <div className="praxa-settings-integrations__list">{entries.filter((entry) => `${entry.displayName} ${entry.description}`.toLowerCase().includes(query.toLowerCase())).map((entry) => <button className="praxa-settings-integrations__server" key={entry.id} disabled={busy} onClick={() => { setSelected(entry); setValues(Object.fromEntries((entry.fields ?? []).map((field) => [field.key, field.defaultValue ?? ""]))); }} type="button"><span className="praxa-settings-integrations__glyph"><McpGlyph /></span><span className="praxa-settings-integrations__server-copy"><strong>{entry.displayName}</strong><small>{entry.description}</small></span><SettingsIcon className="praxa-settings-integrations__add" name="plus" size={14} /></button>)}</div>}</>}
  </div>;
}

function configRecord(json: string): Record<string, unknown> { try { const value = JSON.parse(json); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; } catch { return {}; } }
function stringMapText(value: unknown): string { return value && typeof value === "object" ? Object.entries(value).map(([key, value]) => `${key}=${String(value)}`).join("\n") : ""; }
function parsePairs(value: string, label: string): Record<string, string> {
  return Object.fromEntries(value.split("\n").filter((line) => line.trim()).map((line) => { const index = line.indexOf("="); if (index <= 0) throw new Error(`${label} must use one NAME=value pair per line.`); return [line.slice(0, index).trim(), line.slice(index + 1)]; }));
}
function CustomMcpEditor({ initial, pending, onSave, onCancel }: { initial: { serverId?: string; name: string; configJson: string }; pending: boolean; onSave(value: { name: string; configJson: string }): void; onCancel(): void }) {
  const initialConfig = useRef(configRecord(initial.configJson)).current;
  const [name, setName] = useState(initial.name), [type, setType] = useState(initialConfig.url ? "http" : "stdio");
  const [command, setCommand] = useState(String(initialConfig.command ?? "")), [args, setArgs] = useState(Array.isArray(initialConfig.args) ? initialConfig.args.join("\n") : "");
  const [cwd, setCwd] = useState(String(initialConfig.cwd ?? "")), [env, setEnv] = useState(stringMapText(initialConfig.env));
  const [url, setUrl] = useState(String(initialConfig.url ?? "")), [headers, setHeaders] = useState(stringMapText(initialConfig.headers)), [bearer, setBearer] = useState(String(initialConfig.bearerTokenEnv ?? ""));
  const [error, setError] = useState<string | null>(null);
  const draft = JSON.stringify({ name, type, command, args, cwd, env, url, headers, bearer });
  const originalDraft = useRef(draft).current;
  const dirty = draft !== originalDraft;
  useSettingsDirty(dirty || pending);
  const cancel = () => { if (!pending && (!dirty || window.confirm("Discard your unsaved server changes?"))) onCancel(); };
  const submit = () => { try {
    const config = type === "stdio" ? { command: command.trim(), args: args.split("\n").filter((line) => line.length), ...(cwd.trim() ? { cwd: cwd.trim() } : {}), env: parsePairs(env, "Environment variables") }
      : { url: url.trim(), headers: parsePairs(headers, "HTTP headers"), ...(bearer.trim() ? { bearerTokenEnv: bearer.trim() } : {}) };
    setError(null); onSave({ name: name.trim(), configJson: JSON.stringify(config) });
  } catch (reason) { setError(errorMessage(reason)); } };
  return <form className="praxa-settings-integrations__editor" onSubmit={(event) => { event.preventDefault(); submit(); }}>
    <button className="praxa-settings-integrations__back" disabled={pending} onClick={cancel} type="button"><SettingsIcon name="chevron-left" size={14} />Back</button><h3>{initial.serverId ? `Update ${initial.name} MCP` : "Connect to a custom MCP"}</h3>
    {error ? <p className="praxa-settings-integrations__error" role="alert">{error}</p> : null}
    <label className="praxa-settings-integrations__field"><span>Name</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} placeholder="my-server" required disabled={pending} /></label>
    <label className="praxa-settings-integrations__field"><span>Type</span><SandSelect ariaLabel="Server type" className="ui-select-trigger" value={type} onValueChange={setType} disabled={pending || initial.serverId != null} options={[{ value: "stdio", label: "STDIO" }, { value: "http", label: "Streamable HTTP" }]} /></label>
    {type === "stdio" ? <>
      <label className="praxa-settings-integrations__field"><span>Command</span><input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="npx" required disabled={pending} /><small>Runs on this computer when the server is enabled.</small></label>
      <label className="praxa-settings-integrations__field"><span>Arguments</span><textarea value={args} onChange={(event) => setArgs(event.target.value)} placeholder={"-y\npackage-name"} rows={3} disabled={pending} /><small>One argument per line. Shell quoting is not needed.</small></label>
      <label className="praxa-settings-integrations__field"><span>Working directory</span><input value={cwd} onChange={(event) => setCwd(event.target.value)} placeholder="Optional absolute path" disabled={pending} /></label>
      <label className="praxa-settings-integrations__field"><span>Environment variables</span><textarea value={env} onChange={(event) => setEnv(event.target.value)} placeholder="API_KEY=value" rows={3} disabled={pending} autoComplete="off" spellCheck={false} /><small>One NAME=value pair per line. Saved locally with the server configuration.</small></label>
    </> : <>
      <label className="praxa-settings-integrations__field"><span>URL</span><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/mcp" required type="url" disabled={pending} /></label>
      <label className="praxa-settings-integrations__field"><span>Bearer token environment variable</span><input value={bearer} onChange={(event) => setBearer(event.target.value)} placeholder="MCP_API_TOKEN" disabled={pending} /><small>Uses this environment variable from the desktop process.</small></label>
      <label className="praxa-settings-integrations__field"><span>HTTP headers</span><textarea value={headers} onChange={(event) => setHeaders(event.target.value)} placeholder="X-API-Key=value" rows={3} disabled={pending} autoComplete="off" spellCheck={false} /><small>One Header=value pair per line.</small></label>
    </>}
    <div className="praxa-settings-integrations__actions"><SandButton size="sm" variant="secondary" disabled={pending} onClick={cancel}>Cancel</SandButton><SandButton size="sm" disabled={pending || !name.trim()} type="submit">{pending ? "Connecting…" : "Save"}</SandButton></div>
  </form>;
}

function McpGlyph() { return <SettingsIcon name="puzzle" size={20} />; }

function IntegrationSwitch({ checked, disabled, onChange, "aria-label": label }: { checked: boolean; disabled?: boolean; onChange(value: boolean): void; "aria-label": string }) { return <button aria-label={label} aria-checked={checked} className="praxa-settings-integrations__switch" role="switch" type="button" disabled={disabled} onClick={() => onChange(!checked)}><span /></button>; }
