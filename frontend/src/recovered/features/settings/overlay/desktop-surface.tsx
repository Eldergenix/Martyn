import { useCallback, useEffect, useState } from "react";
// @evidence src/app/dist/renderer/assets/index-BlqerJhg.js#byteOffset=36041 (released Settings Retry copy)
import type { ProductionCoordinatorClient } from "../../../../production/coordinator-client";
// @evidence src/app/dist/renderer/assets/index-BlqerJhg.js#L1
import type { DesktopBridge, DesktopUpdateStatus, ThemePreference } from "../../../contracts/desktop-bridge";
import {
  accountStateFromCursorStatus,
  installUpdate,
  loadSettingsDesktopSnapshot,
  loadUsageState,
  cancelUsageTrial,
  checkForUpdatesWithRecovery,
  runUsageUpgradeActionAndRefresh,
  saveAutoReviewSettings,
  setSecurityKeyEnabled,
  setEgressTunnelEnabled,
  setThemePreference,
  setTimeZoneOverride,
  subscribeToSettingsDesktop,
  egressTunnelFeatureGateEnabled,
  normalizeEgressTunnelStatus,
  shouldShowUsageSettings,
  usagePageFeatureGateEnabled,
  usageMetersFromSummary,
  type SettingsDesktopSnapshot
} from "./desktop";
import { SecurityKeySettingsGroup, TimeZoneSettingsPanel, UpdatesSettingsPanel, UsageSettingsPanel } from "./panels";
import { AppearanceSettingsPanel } from "./appearance";
import { ComposerPreferencesSettingsPanel, KeyboardShortcutsSettingsPanel } from "./composer-preferences-panel";
import { NativePreferencesPanel } from "./native-preference-panels";
import { PersonalizationSettingsPanel, GitInstructionsSettingsPanel, MemorySettingsPanel } from "./personalization-panel";
import { VoiceSettingsPanel } from "./voice-settings";
import { ProfileSettingsPanel } from "./profile-settings";
import { AccountUsagePanel } from "../../account/session/usage-panel";
import { HiddenChatsSettingsPanel } from "./hidden-chats-settings";
import { ProviderSettingsPanel } from "./provider-settings";
import { loadInferenceRouter } from "./provider-settings-model";
import { McpSettingsPanel } from "./integrations";
import { BrowserSettingsPanel, ComputerPermissionsPanel } from "./browser-settings";
import { PermissionsSettingsPanel } from "./permissions-settings";
import type { LocalPermissionPolicyResource } from "../../permissions/local-tool/policy";
import { PraxaComputerSettings } from "./praxa-computer-settings";
import { SettingsGroup } from "./computer-view-internals";
import { SettingsModalShell, type SettingsSectionId } from "./view";
import { DEFAULT_ROUTER_PROVIDER, type RouterProviderId } from "./router";
import type { AutoReviewSettings } from "./auto-review";
import type { SettingsComputerMount } from "./computer";
import { SettingsNoticeView, settingsNoticeFromEvent, type SettingsNotice } from "./notice";
import { publishSurfaceNotice, type SettingsNoticeEvent } from "../../../contracts/surface-notice";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { LocalBridgeSettings } from "../../../../production/LocalBridgeSettings";

const SETTINGS_FALLBACK_LABELS = { retry: "Retry" };

export interface SettingsDesktopSurfaceProps {
  bridge: DesktopBridge;
  coordinatorClient?: ProductionCoordinatorClient | null;
  initialSection?: SettingsSectionId;
  isOpen: boolean;
  onClose(): void;
  onOpenChat?(id: string): void;
  onNotice?(event: SettingsNoticeEvent): void;
  onStatus?(status: string): void;
  /** Root-owned computer rebuild state/actions; omitted until the root owner mounts the handoff. */
  computer?: SettingsComputerMount;
  localPermissionPolicy?: LocalPermissionPolicyResource | null;
  permissionsDisabled?: boolean;
}

export function SettingsDesktopSurface({ bridge, coordinatorClient = null, initialSection = "general", isOpen, onClose, onOpenChat, onNotice, onStatus, computer, localPermissionPolicy = null, permissionsDisabled = false }: SettingsDesktopSurfaceProps) {
  const [snapshot, setSnapshot] = useState<SettingsDesktopSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [surfaceNotice, setSurfaceNotice] = useState<SettingsNotice | null>(null);
  const [cancelTrialDialogOpen, setCancelTrialDialogOpen] = useState(false);
  const [routerProvider, setRouterProvider] = useState<RouterProviderId>(DEFAULT_ROUTER_PROVIDER);

  const handleCancelTrialDialogOpen = useCallback((open: boolean) => setCancelTrialDialogOpen(open), []);
  const handleNotice = useCallback((event: SettingsNoticeEvent) => {
    setSurfaceNotice(settingsNoticeFromEvent(event));
    onNotice?.(event);
  }, [onNotice]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    let unsubscribe = () => {};
    setSnapshot(null);
    setError(null);
    const refreshEgressAvailability = () => {
      if (coordinatorClient == null) return;
      void coordinatorClient.isEgressTunnelAvailable().then((available) => {
        if (!active) return;
        setSnapshot((current) => current == null ? current : { ...current, egressTunnel: { ...current.egressTunnel, available } });
      }).catch(() => {
        // The shipped capability store keeps the last value on a failed reread.
      });
    };
    void loadSettingsDesktopSnapshot(bridge, coordinatorClient ?? undefined).then((value) => {
      if (!active) return;
      setSnapshot(value);
      unsubscribe = subscribeToSettingsDesktop(bridge, {
        account: (status) => {
          setSnapshot((current) => current == null ? current : {
            ...current,
            account: accountStateFromCursorStatus(
              status,
              current.account.kind === "logged-in" ? current.account.avatarDataUrl : undefined
            ),
            accountPending: current.accountPending,
            accountError: status.kind === "logged-out" ? status.errorMessage ?? null : null
          });
          refreshEgressAvailability();
        },
        theme: (state) => setSnapshot((current) => current == null ? current : { ...current, theme: state.preference }),
        update: (update) => setSnapshot((current) => current == null ? current : { ...current, update }),
        securityKey: updateSecurityKey,
        experiments: (experimentSnapshot) => setSnapshot((current) => current == null ? current : {
          ...current,
          usagePageFeatureGateEnabled: usagePageFeatureGateEnabled(experimentSnapshot),
          egressTunnel: { ...current.egressTunnel, featureGateEnabled: egressTunnelFeatureGateEnabled(experimentSnapshot) }
        }),
        egressTunnel: (enabled) => setSnapshot((current) => current == null ? current : {
          ...current,
          egressTunnel: { ...current.egressTunnel, enabled }
        }),
        egressTunnelStatus: (status) => setSnapshot((current) => current == null ? current : {
          ...current,
          egressTunnel: { ...current.egressTunnel, status: normalizeEgressTunnelStatus(status) }
        })
      });
      const unsubscribeCoordinator = coordinatorClient?.subscribeTransport((state) => {
        if (state === "connected") refreshEgressAvailability();
      });
      const previousUnsubscribe = unsubscribe;
      unsubscribe = () => {
        previousUnsubscribe();
        unsubscribeCoordinator?.();
      };
    }).catch((reason: unknown) => {
      if (!active) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message);
      publishSurfaceNotice({ kind: "error", operation: "settings-load", message }, handleNotice, onStatus);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [bridge, coordinatorClient, handleNotice, isOpen, onStatus, reload]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void loadInferenceRouter(bridge).then((state) => {
      if (active) setRouterProvider(state.provider);
    }).catch(() => {
      if (active) setRouterProvider(DEFAULT_ROUTER_PROVIDER);
    });
    return () => { active = false; };
  }, [bridge, isOpen]);

  const mutate = async <Value,>(action: () => Promise<Value>, operation: SettingsNoticeEvent["operation"], apply: (value: Value) => void): Promise<Value> => {
    try {
      const value = await action();
      apply(value);
      return value;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      publishSurfaceNotice({ kind: "error", operation, message }, handleNotice, onStatus);
      throw reason;
    }
  };

  const updateSnapshot = (update: DesktopUpdateStatus) => setSnapshot((current) => current == null ? current : { ...current, update });
  const updateTheme = (theme: ThemePreference) => setSnapshot((current) => current == null ? current : { ...current, theme });
  const updateTimeZone = (timeZone: SettingsDesktopSnapshot["timeZone"]) => setSnapshot((current) => current == null ? current : { ...current, timeZone });
  const updateSecurityKey = (securityKeyEnabled: boolean) => setSnapshot((current) => current == null ? current : { ...current, securityKeyEnabled });
  const updateAutoReview = (autoReview: AutoReviewSettings) => setSnapshot((current) => current == null ? current : { ...current, autoReview });
  const refreshUsage = async () => {
    const previous = snapshot?.usage;
    setSnapshot((current) => current == null ? current : {
      ...current,
      usage: { status: "loading", summary: current.usage.summary },
      usageSummary: current.usage.summary
    });
    const usage = await loadUsageState(bridge, previous);
    setSnapshot((current) => current == null ? current : { ...current, usage, usageSummary: usage.summary });
  };

  return (
    <>
      <SettingsNoticeView notice={surfaceNotice} onDismiss={() => setSurfaceNotice(null)} />
      <SettingsModalShell
      initialSection={initialSection}
      isOpen={isOpen}
      onClose={onClose}
      renderSection={(section: SettingsSectionId) => {
        if (section === "this-computer") return <LocalBridgeSettings client={coordinatorClient} />;
        if (section === "notifications") return <NativePreferencesPanel bridge={bridge} section="notifications" />;
        if (section === "personalization") return <PersonalizationSettingsPanel controller={bridge.personalization} />;
        if (section === "memory") return <MemorySettingsPanel controller={bridge.personalization} />;
        if (section === "git") return <GitInstructionsSettingsPanel controller={bridge.personalization} />;
        if (section === "voice") return <VoiceSettingsPanel bridge={bridge.agent} />;
        if (section === "shortcuts") return <KeyboardShortcutsSettingsPanel persistence={bridge.agent.clientPersistence} onCaptureChange={bridge.windowControls.setKeyboardShortcutCapture} />;
        if (section === "hidden") return <HiddenChatsSettingsPanel bridge={bridge} coordinatorClient={coordinatorClient} onOpenChat={onOpenChat} />;
        if (section === "profile") return <ProfileSettingsPanel bridge={bridge} />;
        if (section === "usage" && bridge.cursorAccount.getAccountOverview != null) return <AccountUsagePanel bridge={bridge} />;
        if (section === "mcp") return <McpSettingsPanel bridge={bridge} />;
        if (section === "browser") return <BrowserSettingsPanel bridge={bridge} />;
        if (section === "router") return <ProviderSettingsPanel bridge={bridge} coordinatorClient={coordinatorClient} onProviderChanged={setRouterProvider} />;
        if (section === "general") return <div className="sand-settings-stack">
          <NativePreferencesPanel bridge={bridge} section="general" />
          <ComposerPreferencesSettingsPanel persistence={bridge.agent.clientPersistence} />
          {snapshot == null ? null : <SettingsGroup title="Location"><div className="sand-settings-general"><section><TimeZoneSettingsPanel state={snapshot.timeZone} onChange={(timeZone) => mutate(() => setTimeZoneOverride(bridge, timeZone), "settings-time-zone", updateTimeZone)} /></section></div></SettingsGroup>}
          {error ? <p className="sand-settings-error" role="alert">{error}</p> : null}
        </div>;
        if (section === "appearance") return <AppearanceSettingsPanel bridge={bridge} theme={snapshot?.theme ?? bridge.theme.initial.preference} onThemeChange={(theme) => mutate(() => setThemePreference(bridge, theme), "settings-theme", (state) => updateTheme(state.preference))} />;
        if (section === "computer") return <div className="sand-settings-stack">
          <ComputerPermissionsPanel bridge={bridge} />
          <PraxaComputerSettings bridge={bridge} computer={computer} coordinatorClient={coordinatorClient} />
        </div>;
        if (snapshot == null) return (
          <div aria-live="polite" role={error == null ? "status" : "alert"}>
            {error == null ? "Loading settings…" : <>
              <span>{error}</span>
              <SandButton aria-label="Retry" onClick={() => setReload((value) => value + 1)} size="sm" variant="secondary">{SETTINGS_FALLBACK_LABELS.retry}</SandButton>
            </>}
          </div>
        );
        if (section === "permissions") return <div className="sand-settings-stack sand-settings-general">
          <PermissionsSettingsPanel policy={localPermissionPolicy} disabled={permissionsDisabled} settings={snapshot.autoReview} onAutoReviewChange={(settings) => mutate(() => saveAutoReviewSettings(bridge, settings), "settings-auto-review", updateAutoReview)} />
          <SecurityKeySettingsGroup enabled={snapshot.securityKeyEnabled} platform={bridge.platform} onChange={(enabled) => mutate(() => setSecurityKeyEnabled(bridge, enabled), "settings-security-key", updateSecurityKey)} />
        </div>;
        if (section === "usage") return (
          <UsageSettingsPanel
            meters={usageMetersFromSummary(snapshot.usageSummary)}
            onCancelDialogOpen={handleCancelTrialDialogOpen}
            onCancelTrial={() => mutate(() => cancelUsageTrial(bridge), "settings-usage-cancel-trial", (usage) => {
              if (usage.ok) refreshUsage();
            })}
            onRetry={refreshUsage}
            onUpgrade={(action) => runUsageUpgradeActionAndRefresh(bridge, action, refreshUsage)}
            state={snapshot.usage}
            provider={routerProvider}
          />
        );
        return (
          <UpdatesSettingsPanel
            autoUpdateWhenIdle={snapshot.update?.autoUpdateWhenIdleOptIn ?? false}
            availableTracks={snapshot.update?.availableTracks ?? []}
            onCheck={() => checkForUpdatesWithRecovery(bridge, updateSnapshot).catch((reason: unknown) => {
              const message = reason instanceof Error ? reason.message : String(reason);
              publishSurfaceNotice({ kind: "error", operation: "settings-update-check", message }, handleNotice, onStatus);
              throw reason;
            })}
            onInstall={() => mutate(() => installUpdate(bridge), "settings-update-install", () => {})}
            onSetAutoUpdateWhenIdle={(enabled) => mutate(() => bridge.update.setAutoUpdateWhenIdleOptIn(enabled), "settings-update-auto-update-when-idle", updateSnapshot)}
            onSetTrack={(track) => mutate(() => bridge.update.setTrack(track), "settings-update-track", updateSnapshot)}
            egressTunnel={{
              available: snapshot.egressTunnel.available,
              enabled: snapshot.egressTunnel.enabled,
              featureGateEnabled: snapshot.egressTunnel.featureGateEnabled,
              onChange: (enabled) => setEgressTunnelEnabled(bridge, enabled).then((nextEnabled) => {
                setSnapshot((current) => current == null ? current : {
                  ...current,
                  egressTunnel: { ...current.egressTunnel, enabled: nextEnabled }
                });
                return nextEnabled;
              }),
              status: snapshot.egressTunnel.status
            }}

            status={snapshot.update}
          />
        );
      }}
      showUsage={bridge.cursorAccount.getAccountOverview != null || snapshot != null && (routerProvider !== "cursor" || shouldShowUsageSettings(snapshot.usagePageFeatureGateEnabled, snapshot.usage))}
      iconPlatform={bridge.platform === "win32" ? "windows" : "mac"}
      closeOnBackdrop={!cancelTrialDialogOpen}
      closeOnEscape={!cancelTrialDialogOpen}
      trapFocus={!cancelTrialDialogOpen}
      />
    </>
  );
}
