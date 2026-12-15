# Connect this computer

Open **Settings → This computer** in Praxa to pair the signed-in account with this desktop.

1. Choose **Cloudflare Tunnel** or **Cloudflare outbound connection**.
2. Select the document, project, command and browser permissions you need.
3. For browser access, enter the approved HTTPS sites.
4. Optionally enable **Allow background access**.
5. Select **Connect this computer** and choose folders in the native folder picker.

After connecting, **Sign in** opens a dedicated local browser for an approved site. Your browser session remains on this computer. Unlocking, MFA and passkeys require your participation. Use **Save permissions**, **Add folder**, or a folder's **Revoke** button to change access. **Disconnect and revoke** disables remote access.

File and project tools are confined to selected folders. **Run local programs** runs commands as your OS user; its working folder does not confine the command's other access.

Background access uses a macOS LaunchAgent or a Windows scheduled task in the signed-in user's session. It supports closing the Praxa window while the computer stays awake and connected. Linux currently supports foreground access only. Sleep, lid-close sleep, shutdown and network loss prevent execution until reconnection. Queued requests recheck grants and expiry. No automatic wake relay or offline document synchronization is included.

Cloudflare Tunnel requires an installed `cloudflared` executable and a configured platform provider. `PRAXA_CLOUDFLARED_PATH` can select an absolute connector path. The outbound alternative uses authenticated HTTPS polling and needs no tunnel connector. Both use loopback-only local listeners and outbound connections.

See the [platform implementation and configuration guide](../../../development/praxa-agent-platform/docs/local-bridge.md) for server prerequisites, operation tools, transfer limits and recovery behavior.

The targeted source integration test is:

```sh
node --test tests/local-bridge-integration.test.mjs
```

It uses real local HTTP and files with platform/runtime fixtures. Set `PRAXA_PLATFORM_SOURCE` if the platform source is elsewhere. It does not prove a deployed E2B-to-Cloudflare connection, an applied production database migration, Windows scheduled-task execution or a real browser account login. No live deployment is performed by this test.
