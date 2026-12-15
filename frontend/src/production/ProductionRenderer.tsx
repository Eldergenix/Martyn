import { conversationAgentIdentity } from "./conversation-presentation";
import { isPraxaAgent } from "../../../source/shared/agents/entity-kind";
import { isPraxaChildObservationId } from "../../../source/shared/transcript-subagent-activity";
import { projectMessageReceipts } from "../../../source/shared/message-receipts";
import { PRAXA_SEND_LATENCY_FAMILY } from "../../../source/shared/observability/praxa-send-latency";
import { createPraxaRendererLatency } from "./praxa-send-latency";
import { WorkspaceNavigation, WorkspaceSidebarHeader, WorkspaceIcon, workspaceNativeTitlebarInset, type CodexPage } from "./codex-workspace/WorkspaceNavigation";
import { createSpacesMediaAdapter } from "./codex-workspace/spaces-media";
import { isSpacePageTrashed } from "./codex-workspace/spaces-model";
import { createSpacesImageService } from "./codex-workspace/spaces-image-service";
import { createSpacesSiteService, type SpacesSiteSubmission } from "./codex-workspace/spaces-site-service";
import { useSpacesAccountScope } from "./codex-workspace/useSpacesAccountScope";
import { WorkspaceSidebarResizeHandle, WORKSPACE_SIDEBAR_WIDTH } from "./codex-workspace/WorkspaceSidebarResizeHandle";
import { applyCursorWindowMaterials } from "../../../source/shared/codex-appearance";
import { HomePage, type HomePageProps } from "./codex-workspace/HomePage";
import { ComposerModelControl } from "./codex-workspace/ComposerModelControl";
import type { StudioProject } from "../../../source/shared/content-studio";
import { compileCronMatcher, normalizeSchedule, parseEveryIntervalMs } from "../../../source/shared/automation-schedule";
import type { BackgroundMonitoringProvider } from "./codex-workspace/BackgroundMonitoringControl";
import { RightWorkspacePanel, getDefaultRightWorkspaceWidth, type RightWorkspaceTab, type RightWorkspaceTabKind, type RightWorkspaceWidthMode } from "./codex-workspace/RightWorkspacePanel";
import { ConversationSummaryPanel } from "./codex-workspace/ConversationSummaryPanel";
import { PageInsightsProvider, PageInsightsFrame } from "./codex-workspace/PageInsights";
import type { AgentCreationInput } from "./codex-workspace/AgentCreationDialog";
import type { ChatBrowserSelection, ChatBrowserSession } from "../../../source/shared/chat-browser";
import { retainWorkspaceArtifacts, workspaceArtifactsFromEntries, type WorkspaceFileEntry, type WorkspaceArtifact, type WorkspaceFilesProvider } from "./codex-workspace/workspace-files";
import { createWorkspaceFilePreviewTabState, workspaceFilePreviewStateOwner, withWorkspaceFilePreviewImageZoom, withWorkspaceFilePreviewPdfPage, type WorkspaceFilePreviewTabState } from "./codex-workspace/workspace-file-preview-state";
import { createDraftAttachmentPreviewOwner, draftAttachmentFile, type AttachmentFileReaders } from "./codex-workspace/draft-attachment-files";
import { createTranscriptAttachmentPreviewOwner } from "./codex-workspace/transcript-attachment-files";
import { createTranscriptAttachmentActionsProvider } from "./codex-workspace/transcript-attachment-actions";
import { createLocalWorkspaceRuntime } from "./codex-workspace/workspace-runtime";
import { CursorIcon } from "./codex-workspace/CursorIcon";
import { AgentAvatar } from "../recovered/features/conversation/workspace/agent-avatar";
import APP_ICON_URL from "../assets/praxa-app-icon.png";
import "./codex-workspace/workspace-integration.css";
import "./codex-workspace/workspace.css";
import "./codex-workspace/chat-browser-mode.css";
import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from "react";
import type { AttachmentMedia, CoordinatorPortBridge, CursorAuthStatus, DesktopAutoReviewInstructions, DesktopBridge, SidebarSection, ThemePreference } from "../recovered/contracts/desktop-bridge";
import computerEntrypoint from "../recovered/features/computer/overlay/entrypoint";
import { ConversationComposer, type ConversationComposerProps } from "../recovered/features/conversation/workspace/composer";
import { ContextReferenceChip, contextReferenceTarget, type ContextReferenceChipMetadata } from "../recovered/features/conversation/workspace/context-reference-chip";
import { isNativeAppMessageReference, NativeAppMessageReference } from "../recovered/features/conversation/workspace/native-app-message-reference";
import { isNativePluginMessageReference, NativePluginMessageReference } from "../recovered/features/conversation/workspace/native-plugin-message-reference";
import type { ResolveContextReferenceNavigation } from "../recovered/features/conversation/workspace/context-reference-model";
import type { PraxaConnectionReference } from "../../../source/shared/praxa-connections";
import { createLocalPermissionPolicyResource } from "../recovered/features/permissions/local-tool/policy";
import { LocalToolPermissionSelector } from "../recovered/features/permissions/local-tool/selector";
import { transformComposerGoal } from "../recovered/features/conversation/workspace/goal-panel";
import { ConversationSurface, type ConversationViewportInsets } from "../recovered/features/conversation/workspace/conversation-surface";
import { commitComposerAttachments, stageComposerFiles } from "../recovered/features/conversation/workspace/desktop";
import type { ComposerDraft, ConversationTranscriptEntry, DraftAttachment, TranscriptMessage } from "../recovered/features/conversation/workspace/model";
import { areComposerDraftsEqual, isHiddenTranscriptUserMessage } from "../recovered/features/conversation/workspace/model";
import { createComposerDraftPersistence, createComposerDraftStateStore, type ComposerDraftSnapshotStore } from "../recovered/features/conversation/workspace/draft-state";
import { createComposerSubmissionQueue, submitComposerDraft, type ComposerSubmission, type ComposerSubmissionQueue } from "../recovered/features/conversation/workspace/submission";
import { deliverIntelligentUiSubmission, genUiActionIdempotencyKey } from "../recovered/features/conversation/workspace/intelligent-ui-submission";
import type { IntelligentUiSubmission } from "../../../source/shared/intelligent-ui";
import type { IntelligentUiStateScope } from "../recovered/features/conversation/workspace/intelligent-ui-state";
import type { GenUiActionReference, GenUiArtifactReference, GenUiSurface } from "@praxa/agent-sdk/contracts";
import type { CoordinatorGenUiActionResponse } from "../../../source/shared/rpc/coordinator";
import { createSendJournalApprovalLifecycle } from "../recovered/features/conversation/workspace/send-journal-approval-lifecycle";
import { createTranscriptAcknowledgementController, type TranscriptAcknowledgementEvent } from "../recovered/features/conversation/workspace/acknowledgement";
import { createReplyThreadController, type ReplySelection, type ReplyThreadController } from "../recovered/features/conversation/workspace/reply-thread-controller";
import type { ComposerReplyTarget } from "../recovered/features/conversation/workspace/reply-preview";
import { ConversationSidebar } from "../recovered/features/conversation/workspace/sidebar";
import { useReducedMotion } from "../recovered/shared/motion-preference";
import { createSidebarProfileAction } from "../recovered/features/conversation/workspace/sidebar-profile-action";
import { createSidebarSearchTrigger } from "../recovered/features/conversation/workspace/sidebar-search-trigger";
import { ConversationAgentHeader } from "../recovered/features/conversation/workspace/chat-header";
import { createUiLayoutStateStore, type SidebarLayoutState } from "../recovered/features/conversation/workspace/sidebar-layout-state";
import { createSidebarCollapsePersistence, createSidebarCollapseStateStore } from "../recovered/features/conversation/workspace/sidebar-collapse-state";
import { createEmojiCatalogStore } from "../recovered/features/conversation/cards/transcript-card/emoji-catalog";
import { createComposerEditorSuggestionAdapter } from "../recovered/features/conversation/workspace/editor-suggestion-production-adapter";
import { createComposerContextProvider } from "../recovered/features/conversation/workspace/composer-context-provider";
import { createScopedComposerProviderOwner } from "../recovered/features/conversation/workspace/scoped-composer-provider-owner";
import { createEditorMcpReferenceProvider } from "../recovered/features/conversation/workspace/editor-mcp-reference-provider";
import { connectorLogoSources } from "./codex-workspace/ConnectorLogo";
import { createEditorPrReferenceProvider } from "../recovered/features/conversation/workspace/editor-pr-reference-provider";
import { hasTranscriptReadStatus, TranscriptReadStatus, type TranscriptReadStatusProps } from "../recovered/features/conversation/workspace/transcript-read-status";
import { agentActivityPresentation } from "../recovered/features/conversation/workspace/sidebar-agent-status";
import { classifyChatConnectionFailure, parseChatConnectionFailure, type ChatConnectionFailure } from "../../../source/shared/chat-connection";
import { projectSidebarSections } from "../recovered/features/conversation/workspace/sidebar-section-projection";
import { SidebarSectionDeleteConfirmation, type SidebarSectionDeleteTarget } from "../recovered/features/conversation/workspace/sidebar-section-delete-confirmation";
import { createSidebarSectionsStateStore, SIDEBAR_SYNTHETIC_SECTION_ID } from "../recovered/features/conversation/workspace/sidebar-sections-state";
import { ConversationTranscript, type TranscriptMessageReactionPillsProps } from "../recovered/features/conversation/workspace/transcript";
import { MessageLinkContext } from "../recovered/features/conversation/workspace/message-link";
import { createConversationOutlineProvider } from "../recovered/features/conversation/workspace/conversation-outline-provider";
import { ConversationOutlinePanel } from "../recovered/features/conversation/workspace/conversation-outline-view";
import { TitleTooltipDelegate } from "../recovered/ui/title-tooltip-delegate";
import { projectConversationOutlineSubagents } from "../recovered/features/conversation/workspace/subagent-roster-presentation";
import { createSubagentRosterProvider } from "../recovered/features/conversation/workspace/subagent-roster-provider";
import { SubagentSidePanel } from "../recovered/features/conversation/workspace/subagent-side-panel";
import { createFindInChatController, type FindInChatTranscriptHandle } from "../recovered/features/conversation/workspace/find-in-chat-controller";
import { FindInChatBar } from "../recovered/features/conversation/workspace/find-in-chat";
import { SpreadsheetViewer } from "../recovered/features/conversation/workspace/spreadsheet-viewer";
import { createSpreadsheetViewerProvider, type SpreadsheetViewerMount } from "../recovered/features/conversation/workspace/spreadsheet-viewer-provider";
import { createTranscriptCardRootMountContract } from "../recovered/features/conversation/cards/transcript-card/mount-contract";
import { isTranscriptCardActionEntry, type TranscriptCardInteractionContext } from "../recovered/features/conversation/cards/transcript-card/message-actions";
import { createTranscriptCardLeafResolver } from "../recovered/features/conversation/cards/transcript-card/resolver";
import { createCloudAgentInfoSource, createCloudAgentProvider } from "../recovered/features/conversation/cards/transcript-card/cloud-agent-provider";
import { createWidgetInteractionAdapter, createWidgetInteractionTransport } from "../recovered/features/conversation/cards/transcript-card/widget-interactions";
import { createAutoReviewApprovalActions, type AutoReviewApprovalActionInput, type AutoReviewApprovalActions, type AutoReviewInstructionsResource } from "../recovered/features/conversation/cards/transcript-card/auto-review-actions";
import { createListenerIntegrationsProvider } from "../recovered/features/conversation/cards/transcript-card/listener-integrations";
import { createSecretRequestActionAdapter, createSecretRequestTransport, type SecretRequestEntry } from "../recovered/features/conversation/cards/transcript-card/secret-request-actions";
import { createAttachmentCardDataAdapter } from "../recovered/features/conversation/cards/transcript-card/attachment-data";
import { createConnectorProvider } from "../recovered/features/conversation/cards/transcript-card/connector-actions";
import { createUrlCardProvider } from "../recovered/features/conversation/cards/transcript-card/url-card";
import { createLocalToolPermissionStore } from "../recovered/features/permissions/local-tool/store";
import { createLocalToolPermissionScopeGate } from "./local-tool-permission-scope";
import { createTranscriptPaginationController, mergeOlderTranscriptEntries } from "../recovered/features/conversation/workspace/pagination";
import { createRoutinesController } from "../recovered/features/automations/routines/controller";
import { mountRoutinesInfoPane } from "../recovered/features/automations/routines/view";
import { createAgentSettingsController, projectAgentSettingsAgent } from "../recovered/features/agent-info/settings/model";
import { AgentSettingsPanel } from "../recovered/features/agent-info/settings/view";
import { createRoutedLearningController } from "../recovered/features/agent-info/learning/model";
import { RoutedLearningPanel } from "../recovered/features/agent-info/learning/view";
import { GroupMembersPane } from "../recovered/features/agent-info/group-members/view";
import { createAvatarEditorProductionAdapter } from "../recovered/features/agent-info/avatar-editor/production-adapter";
import { AvatarEditorView } from "../recovered/features/agent-info/avatar-editor/view";
import { createPluginAuthProductionAdapter } from "../recovered/features/plugins/overlay/production-adapter";
import { createPluginReferenceCatalog } from "../recovered/features/plugins/overlay/plugin-reference-catalog";
import type { PluginsInitialReference } from "../recovered/features/plugins/overlay/desktop-surface";
import { projectGroupMemberAgent } from "../recovered/features/agent-info/group-members/model";
import { GROUP_INFO_PANE_HEADER, projectGroupInfoPaneRoute } from "../recovered/features/agent-info/group-members/route";
import { createAsyncTasksProvider } from "../recovered/features/agent-info/async-tasks/provider";
import { AsyncTasksPanel } from "../recovered/features/agent-info/async-tasks/view";
import { createSharedRoomProvider } from "../recovered/features/agent-info/shared-room/controller";
import { projectSharedRoomAgent, type SharedRoomAgent, type SharedRoomContext, type SharedRoomSnapshot } from "../recovered/features/agent-info/shared-room/model";
import { SharedRoomDialog } from "../recovered/features/agent-info/shared-room/view";
import type { SharedRoomHeaderTriggerProps } from "../recovered/features/agent-info/shared-room/trigger";
import { createAgentInfoChannelsController } from "../recovered/features/agent-info/channels/model";
import { mountAgentInfoChannels } from "../recovered/features/agent-info/channels/view";
import { useComputerExperience } from "../recovered/features/computer/shell/controller";
import { readComputerStatusSnapshot } from "../recovered/features/computer/shell/status-store";
import { ComputerFullscreen, ComputerHeaderControl, renderComputerHandoffEntry } from "../recovered/features/computer/shell/view";
import { createTeachRecordingStore, IDLE_TEACH_RECORDING_STATUS, type TeachRecordingStatus, type TeachRecordingStore } from "../recovered/features/computer/teach-recording/store";
import { useTeachRecordingComputerComposition, type TeachRecordingComputerInjection } from "../recovered/features/computer/teach-recording/composition";
import { createComputerUpdateConfirmationController, projectComputerUpdateConfirmationContent } from "../recovered/features/computer/update/confirmation";
import { createOnboardingComputerStatusSource } from "../recovered/features/onboarding/signed-in/computer-readiness";
import { isOnboardingAccountOnboarded, resolveOnboardingRoute } from "../recovered/features/onboarding/signed-in/model";
import { SignedInOnboarding } from "../recovered/features/onboarding/signed-in/view";
import { ORG_CHART_GATE, orgChartAvailability } from "../recovered/features/org-chart/workspace/entrypoint";
import { createAgentNetworkTrigger } from "../recovered/features/org-chart/workspace/network-trigger";
import { AccountMenu, accountUsageIdentity } from "../recovered/features/account/session/menu";
import { SandButton, SandIcon, SandIconButton } from "../recovered/ui/sand-kit-primitives";
import { OverlayDialog } from "../recovered/ui/overlay-primitives";
import { OverlayPresence } from "../recovered/ui/ui-presence";
import { SandSelect } from "../recovered/ui/sand-floating-primitives";
import { SignInStatus } from "../recovered/features/account/session/sign-in-status";
import { isRosterPrivacyBlockFailure, PrivacyBlockedDialog } from "../recovered/features/roster/privacy-blocked";
import { RosterStatus } from "../recovered/features/roster/status";
import { projectRosterFailure, selectRosterAccessReadiness } from "../recovered/features/roster/access-readiness";
import { createRosterSelectionPersistence, createRosterSelectionStore } from "../recovered/features/roster/selection-state";
import { createWorkspaceNavigationState, type WorkspaceNavigationLocation, type WorkspaceNavigationOwner } from "./codex-workspace/workspace-navigation-state";
import { createHiddenChatsMutationController } from "../recovered/features/hidden-chats/overlay/mutation-controller";
import { createCoordinatorConnectionController, createCoordinatorConnectionSource } from "../recovered/features/root-resilience/connection-state";
import { CoordinatorConnectionHost } from "../recovered/features/root-resilience/connection-state";
import { applyOptimisticReactionUpdate } from "./reaction-root";
import { SETTINGS_SECTIONS, type SettingsSectionId } from "../recovered/features/settings/overlay/view";
import { useAppearancePreferences } from "../recovered/features/settings/overlay/appearance-preferences";
import { useInitializeComposerPreferences } from "../recovered/features/settings/overlay/composer-preferences";
import { applyKeyboardShortcutPreferences, shortcutLabel, useInitializeKeyboardShortcutPreferences, useKeyboardShortcutPreferences } from "../recovered/features/settings/overlay/keyboard-shortcut-preferences";
import { ChatExportDialog } from "./chat-export/ChatExportDialog";
import { useVoiceSettings } from "../recovered/features/settings/overlay/voice-settings";
import { usePraxaRuntime } from "./codex-workspace/praxa-runtime";
import { usePraxaImportSelection } from "./codex-workspace/praxa-import-selection";
import { checkPraxaMessageAdmission, PraxaMessageDeliveryError, withPraxaMessageDeadline } from "./codex-workspace/praxa-message-delivery";
import { PraxaChatDeliveryNotice, praxaUnconfirmedClientNonces } from "./codex-workspace/PraxaChatDeliveryNotice";
import { isComposerDraftEmpty } from "../recovered/features/conversation/workspace/model";
import { createPraxaWorkspaceFilesProvider } from "./codex-workspace/praxa-workspace-files";
import { createPraxaWorkspaceArtifactsProvider, isPraxaArtifactPath } from "./codex-workspace/praxa-workspace-artifacts";
import { downloadWorkspaceFile } from "./codex-workspace/workspace-file-download";
import type { SettingsComputerMount } from "../recovered/features/settings/overlay/computer";
import "../recovered/features/settings/overlay/view.css";
import { WindowChrome } from "../recovered/features/window-chrome/view";
import { resolveAdjacentAgentId, resolveIndexedAgentId, RootShellEmptyWorkspace, RootShellLoading } from "../recovered/features/window-chrome/root-shell-state";
import { createGlobalKeyboardShortcutController, createRootShellShortcutActions } from "../recovered/features/window-chrome/global-keyboard-shortcuts";
import { WindowStatusBadge } from "../recovered/features/window-chrome/status-badge";
import { RootShellNotificationHost } from "../recovered/features/window-chrome/notification-host";
import { AppAlertHost } from "../recovered/features/window-chrome/app-alert/view";
import { applyRootShellTheme, applyRootShellZoomFactor, shouldRefreshRootShellOnFocus } from "../recovered/features/window-chrome/model";
import { createRuntimeThemeInstaller, RUNTIME_THEME_CLASS, type ThemeDocument } from "../recovered/features/runtime-theme-token-installer";
import { CommandPalette } from "./CommandPalette";
import { AgentDeleteConfirmation, type AgentDeleteTarget } from "./AgentDeleteConfirmation";
import type { CommandPaletteCommand } from "./command-palette-model";
import { createCommandPaletteMessageProvider, type CommandPaletteMessage } from "./command-palette-message-provider";
import { createCommandPaletteRoutineProvider } from "./command-palette-provider";
import { createCommandPaletteFileProvider } from "./command-palette-search-provider";
import { commandPaletteLinksFromConversation, createCommandPaletteLinkMetadataProvider } from "./command-palette-link-provider";
import { commandPaletteUpdateCommand } from "./command-palette-update-command";
import { commandPaletteRootCommands, type CommandPaletteComputerUpdateAction, type CommandPaletteInfoSection } from "./command-palette-root-commands";
import { CoordinatorCallError, createCoordinatorClient, type ProductionCoordinatorClient } from "./coordinator-client";
import { useSentMessageEditing } from "./use-sent-message-editing";
import { UI_TEXT } from "./evidence";
import { movePinnedAgent, partitionSidebarAgents } from "./sidebar-model";
import { SignOutDialog } from "../recovered/features/account/session/sign-out";
import { FeedbackDialog, type FeedbackCode } from "../recovered/features/feedback/overlay/view";
import { UpdateRequired } from "../recovered/features/update/required/view";
import { UpdatePill } from "../recovered/features/update/status/pill";
import { AboutDialog as RecoveredAboutDialog } from "../recovered/features/about/overlay/view";
import { DeepLinkInfoDialog } from "../recovered/features/deep-links/overlay/view";
import { AccessCover } from "../recovered/features/access/cover/view";
import { projectAccessCoverComposition } from "../recovered/features/access/cover/composition";
import { INITIAL_FIRST_BOX_GATE, projectFirstBoxGate, resetFirstBoxGate } from "../recovered/features/access/cover/first-box-gate";
import { SAND_ACCESS_CHECKING, SAND_ACCESS_UNKNOWN, readFreshSandAccess } from "../recovered/features/access/cover/model";
import { createComputerRebuildBoxSource, createComputerRebuildBoxStore } from "../recovered/features/access/cover/computer-rebuild-box-store";
import { createComputerRebuildMigrationStore } from "../recovered/features/access/cover/computer-rebuild-migration-store";
import { initialComputerRebuildState } from "../recovered/features/access/cover/computer-rebuild-model";
import { createComputerRebuildTransportSource, createComputerRebuildTransportStore } from "../recovered/features/access/cover/computer-rebuild-transport-store";
import { ComputerReconnectBanner, ComputerRebuildProgressBanner, type ComputerRebuildBannerInput } from "../recovered/features/computer/rebuild/banner";
import { createRosterSnapshotSource, createRosterSnapshotStore } from "../recovered/features/access/cover/roster-snapshot-store";
import { createSettingsUpdateController } from "../recovered/features/settings/overlay/updates-controller";
import { SettingsNoticeView } from "../recovered/features/settings/overlay/notice";
import { createSettingsNoticeController } from "./settings-notice-controller";
import { createGroupMembersRootScope } from "./group-members-root";
import { createProductionReactionRootScope } from "./reaction-root";
import { createStrictModeDisposalGuard, type StrictModeDisposable } from "./strict-mode-disposal";
import { MessageReactionAction, ReactionPills } from "../recovered/features/conversation/cards/transcript-card/reaction-picker";
import type { TranscriptMessageReactionSlotProps } from "../recovered/features/conversation/cards/transcript-card/message-actions";
import { LocalToolPermissionDock, type LocalToolPermissionRequest } from "../recovered/features/permissions/local-tool/view";
import {
  parseDesktopIntent,
  projectRendererAgent,
  projectRendererAgents,
  projectTranscriptEntry,
  projectTranscriptFeedEntries,
  projectTranscriptPageResult,
  type DeepLinkInfo,
  type RendererAgent
} from "./model";
import "../recovered/features/conversation/workspace/view.css";
import "./production.css";
import "./codex-workspace/cursor-typography.css";
import "./codex-workspace/dot-messages.css";
import "./codex-workspace/agent-messages.css";
import "./codex-workspace/cursor-button-shapes.css";
import "./codex-workspace/cursor-tabs.css";
import "./codex-workspace/cursor-pills.css";
import "./codex-workspace/cursor-colors.css";
import "../recovered/ui/desktop-controls.css";
import "./codex-workspace/codex-surface-tokens.css";
import "./codex-workspace/codex-layout-surfaces.css";
import "./codex-workspace/codex-content-surfaces.css";
import "../recovered/ui/codex-floating-surfaces.css";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L132985

const AgentSetupDialog = lazy(() => import("./codex-workspace/AgentSetupDialog").then((module) => ({ default: module.AgentSetupDialog })));
const PraxaAccountsDialog = lazy(() => import("./codex-workspace/PraxaAccountsDialog").then((module) => ({ default: module.PraxaAccountsDialog })));
const PraxaApprovalPanel = lazy(() => import("./codex-workspace/PraxaApprovalPanel").then((module) => ({ default: module.PraxaApprovalPanel })));
const PraxaApprovalsDialog = lazy(() => import("./codex-workspace/PraxaApprovalsDialog").then((module) => ({ default: module.PraxaApprovalsDialog })));
const AgentCreationDialog = lazy(() => import("./codex-workspace/AgentCreationDialog").then((module) => ({ default: module.AgentCreationDialog })));
const AgentsPage = lazy(() => import("./codex-workspace/AgentsPage").then((module) => ({ default: module.AgentsPage })));
const AgentPageInsights = lazy(() => import("./codex-workspace/AgentsPage").then((module) => ({ default: module.AgentPageInsights })));
const SpacePage = lazy(() => import("./codex-workspace/SpacesPage").then((module) => ({ default: module.SpacePage })));
const ScheduledPage = lazy(() => import("./codex-workspace/DataPages").then((module) => ({ default: module.ScheduledPage })));
const CalendarPage = lazy(() => import("./codex-workspace/CalendarPage").then((module) => ({ default: module.CalendarPage })));
const StudioPage = lazy(() => import("./codex-workspace/StudioPage").then((module) => ({ default: module.StudioPage })));
const WorkspaceDesktopView = lazy(() => import("./codex-workspace/WorkspaceDesktopView").then((module) => ({ default: module.WorkspaceDesktopView })));
const WorkspaceBrowserView = lazy(() => import("./codex-workspace/WorkspaceBrowserView").then((module) => ({ default: module.WorkspaceBrowserView })));
const WorkspaceFilesView = lazy(() => import("./codex-workspace/WorkspaceFilesView").then((module) => ({ default: module.WorkspaceFilesView })));
const WorkspaceFilePreview = lazy(() => import("./codex-workspace/WorkspaceFilesView").then((module) => ({ default: module.WorkspaceFilePreview })));
const WorkspacePageView = lazy(() => import("./codex-workspace/WorkspacePageView").then((module) => ({ default: module.WorkspacePageView })));
const SideChatView = lazy(() => import("./codex-workspace/SideChatView").then((module) => ({ default: module.SideChatView })));

const AccountProfilePage = lazy(async () => {
  const module = await import("../recovered/features/account/profile/profile-page");
  return { default: module.AccountProfilePage };
});
const AccountReferralDialog = lazy(async () => {
  const module = await import("../recovered/features/account/session/referral-dialog");
  return { default: module.AccountReferralDialog };
});
const AccountHelpDialog = lazy(async () => {
  const module = await import("../recovered/features/account/session/help-dialog");
  return { default: module.AccountHelpDialog };
});
const SettingsDesktopSurface = lazy(async () => {
  const module = await import("../recovered/features/settings/overlay/desktop-surface");
  return { default: module.SettingsDesktopSurface };
});

interface SettingsOverlayErrorBoundaryProps {
  children: ReactNode;
  onClose(): void;
}

interface SettingsOverlayErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
}

class SettingsOverlayErrorBoundary extends Component<SettingsOverlayErrorBoundaryProps, SettingsOverlayErrorBoundaryState> {
  state: SettingsOverlayErrorBoundaryState = { error: null, componentStack: null };

  static getDerivedStateFromError(error: Error): SettingsOverlayErrorBoundaryState {
    return { error, componentStack: null };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[settings-overlay-error]", error, info.componentStack ?? "");
    this.setState({ error, componentStack: info.componentStack ?? null });
  }

  private retry = (): void => {
    this.setState({ error: null, componentStack: null });
  };

  render() {
    if (this.state.error == null) return this.props.children;
    return <OverlayDialog
      className="sand-settings-dialog"
      label={UI_TEXT.settings}
      onClose={this.props.onClose}
      open
      panelStyle={{ height: "auto", minHeight: 0, padding: 24 }}
      role="alertdialog"
    >
      <div aria-live="assertive" role="alert">
        <h2>{UI_TEXT.settings}</h2>
        <p>{this.state.error.message}</p>
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
        <SandButton onClick={this.retry} size="sm" variant="secondary">Retry</SandButton>
        <SandButton onClick={this.props.onClose} size="sm">Close</SandButton>
      </div>
    </OverlayDialog>;
  }
}
const PluginsDesktopSurface = lazy(async () => {
  const module = await import("../recovered/features/plugins/overlay/desktop-surface");
  return { default: module.PluginsDesktopSurface };
});
const HiddenChatsDialog = lazy(async () => {
  const module = await import("../recovered/features/hidden-chats/overlay/view");
  return { default: module.HiddenChatsDialog };
});
const ComputerOverlayRouteView = lazy(() => computerEntrypoint.loadView());
const OrgChartWorkspaceView = lazy(() => import("../recovered/features/org-chart/workspace/view"));

type AuxiliaryOverlay = "hidden-chats" | "settings" | "plugins" | "about" | "feedback" | "confirm-logout" | "referrals" | "help" | null;
type WorkspaceRoute = CodexPage | "org-chart" | "profile" | null;
type TransportState = "browser" | "connecting" | "connected" | "down";

const EMPTY_DRAFT: ComposerDraft = { prompt: "", attachments: [] };
type ComposerResendJournalInput = {
  submission: ComposerSubmission;
  onJournaled?: (event: ComposerJournalEvent) => void;
};
type ComposerJournalEvent = { nonce: string };
const EMPTY_ENTRIES: ConversationTranscriptEntry[] = [];
const EMPTY_SHARED_ROOM_SNAPSHOT: SharedRoomSnapshot = {
  context: null,
  state: null,
  room: null,
  isHost: false,
  selfAgentIds: [],
  candidates: [],
  requests: [],
  pending: new Set(),
  pendingAction: null,
  invite: null,
  isLoading: false,
  transport: "unknown",
  failure: null
};
const EMPTY_SHARED_ROOM_SUBSCRIBE = (_listener: () => void): (() => void) => () => {};
const readEmptySharedRoomSnapshot = (): SharedRoomSnapshot => EMPTY_SHARED_ROOM_SNAPSHOT;

function applyAuthoritativeReactionUpdate(
  entries: readonly ConversationTranscriptEntry[],
  entryId: string,
  projection: Pick<import("../recovered/features/conversation/cards/transcript-card/reaction-actions").ReactionAuthoritativeUpdate, "projection">["projection"],
): readonly ConversationTranscriptEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.id !== entryId) return entry;
    changed = true;
    if (entry.kind === "message") return { ...entry, reactions: projection.reactions, myReactions: projection.myReactions };
    if (entry.kind === "send-message") return { ...entry, reactions: projection.reactions, myReactions: projection.myReactions };
    return entry;
  });
  return changed ? next : entries;
}

function clearAuthoritativeReactions(entries: readonly ConversationTranscriptEntry[]): readonly ConversationTranscriptEntry[] {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.kind !== "message" && entry.kind !== "send-message") return entry;
    if (entry.reactions == null && entry.myReactions == null) return entry;
    changed = true;
    return { ...entry, reactions: [], myReactions: new Set<string>() };
  });
  return changed ? next : entries;
}

function scrollToTranscriptEntry(entryId: string, transcript: FindInChatTranscriptHandle | null): boolean {
  if (transcript?.scrollToEntryWithoutHighlight(entryId) === true) return true;
  if (typeof document === "undefined") return false;
  const row = [...document.querySelectorAll<HTMLElement>("[data-entry-id]")]
    .find((candidate) => candidate.dataset.entryId === entryId);
  if (row == null) return false;
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}

type SettingsComputerActionKind = "update" | "reset";

type TranscriptLoadErrorState = {
  readonly agentId: string;
  readonly accountScopeGeneration: number;
  readonly failure: ChatConnectionFailure;
};
type TranscriptReadRequest = {
  readonly agentId: string;
  readonly accountScopeGeneration: number;
  readonly transportScopeGeneration: number;
  readonly requestGeneration: number;
};
type SettingsComputerActionState = {
  scope: string;
  pending: SettingsComputerActionKind | null;
  isUpdateQueued: boolean;
  isBlocked: boolean;
};

function computerActionResult(value: unknown): { status: string; reason?: string } | null {
  if (typeof value !== "object" || value == null || Array.isArray(value) || !("status" in value) || typeof value.status !== "string") return null;
  return {
    status: value.status,
    ...("reason" in value && typeof value.reason === "string" ? { reason: value.reason } : {})
  };
}

const COMPUTER_UPDATE_UNTRACKABLE_COPY = "The computer update started, but Praxa can't track its progress. Restart Praxa after the computer is available again.";
const COMPUTER_RESET_UNTRACKABLE_COPY = "The computer reset started, but Praxa can't track its progress. Restart Praxa after the computer is available again.";

function optimisticAcknowledgementEntries(nonce: string, attachments: readonly { path: string; name: string }[]) {
  return [
    { id: `pending-${nonce}`, kind: "message" as const, clientNonce: nonce },
    ...attachments.map((_, index) => ({ id: `pending-${nonce}:attachment-${index}`, kind: "user-attachment" as const, clientNonce: nonce }))
  ];
}

function transcriptAcknowledgementEvents(entries: readonly ConversationTranscriptEntry[]): TranscriptAcknowledgementEvent[] {
  return entries.flatMap(entry => entry.kind === "message" && entry.clientNonce != null ? [{
    id: entry.id,
    kind: "sourceKind" in entry && entry.sourceKind === "user-attachment" ? "user-attachment" as const : "message" as const,
    clientNonce: entry.clientNonce,
  }] : []);
}

function moveAgentsToSidebarSection(sections: readonly SidebarSection[], agentIds: readonly string[], sectionId: string): SidebarSection[] | null {
  if (!sections.some((section) => section.id === sectionId)) return null;
  const knownAgentIds = new Set(sections.flatMap((section) => section.agentIds));
  const movedAgentIds = [...new Set(agentIds.filter((agentId) => agentId.length > 0 && knownAgentIds.has(agentId)))];
  if (movedAgentIds.length === 0) return null;
  const moved = new Set(movedAgentIds);
  return sections.map((section) => ({
    ...section,
    agentIds: section.id === sectionId && section.id !== SIDEBAR_SYNTHETIC_SECTION_ID
      ? [...section.agentIds.filter((agentId) => !moved.has(agentId)), ...movedAgentIds]
      : section.agentIds.filter((agentId) => !moved.has(agentId))
  }));
}
const readEmptyAgentSettingsSnapshot = () => null;
const emptyAgentSettingsSubscribe = () => () => {};
const OVERLAY_FRAME_STYLE = {
  background: "var(--cursor-bg-scrim)",
  display: "grid",
  inset: 0,
  padding: 16,
  placeItems: "center",
  position: "fixed",
  zIndex: 100
} as const;

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2726844-2728320 (Nmt info-pane header)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=3469149-3470830 (Windows Nmt header)
const INFO_PANE_TOP_CLASS = "sand-info-pane__top sand-1n2onr6 sand-78zum5 sand-6s0dn4 sand-1qughib sand-167g77z sand-1c4vz4f sand-2lah0s sand-dl72j9 sand-lvsv26 sand-xlogw sand-14kp3v7 sand-exx8yu sand-j9b1aj sand-18d9i69 sand-f18ygs";
const INFO_PANE_ACTIONS_CLASS = "sand-info-pane__actions sand-3nfvp2 sand-6s0dn4 sand-195vfkc sand-lvsv26";

function RootInfoPaneHeader({ children, onClose, closeLabel = "Close details" }: { readonly children?: ReactNode; readonly onClose: () => void; readonly closeLabel?: string }) {
  return <header className={INFO_PANE_TOP_CLASS}>
    {children == null ? <span aria-hidden="true" /> : children}
    <span className={INFO_PANE_ACTIONS_CLASS}>
      <SandIconButton aria-label={closeLabel} icon="chevrons-right" label={closeLabel} onClick={onClose} size="md" title={closeLabel} />
    </span>
  </header>;
}
const FEEDBACK_ERRORS: Record<FeedbackCode, string> = {
  "access-denied": "Praxa isn't available for this account.",
  "invalid-feedback": "Write between 1 and 10,000 characters.",
  "not-signed-in": ["Sign in to ", UI_TEXT.title, " before sending feedback."].join(""),
  "rate-limited": "You've sent several reports. Try again in a few minutes.",
  "subscription-required": "Upgrade to Ultra before sending feedback.",
  unavailable: "We couldn't deliver this report. Try again."
};
const UPDATE_REQUIRED_LABELS = {
  descriptionPrefix: "This version of Praxa (",
  descriptionSuffix: ") is no longer supported. Update to keep using Praxa — your agents keep running the whole time.",
  downloading: "Downloading…",
  error: "Couldn't download the update. Check your connection and try again.",
  preparing: "Preparing…",
  restart: "Restart",
  restarting: "Restarting…",
  retry: "Retry",
  title: "Update required",
  update: "Update"
} as const;
const UPDATE_PILL_LABELS = {
  available: "A new version of the app is available",
  downloading: "Downloading…",
  restarting: "Restarting…",
  update: "Update"
} as const;
const SETTINGS_COMMANDS = SETTINGS_SECTIONS.map((section) => ({ id: section.id, label: section.label, keywords: (section.keywords ?? "").split(" ") }));
const THEME_COMMANDS: readonly { preference: ThemePreference; label: string; keywords: readonly string[] }[] = [
  { preference: "system", label: "System", keywords: ["appearance", "os", "auto", "follow"] },
  { preference: "light", label: "Light", keywords: ["appearance", "day", "bright"] },
  { preference: "dark", label: "Dark", keywords: ["appearance", "night", "mode"] }
];
const EMPTY_ACCESS_ROSTER_SNAPSHOT = {
  agents: [],
  hasCompleteRoster: false,
  isShowingRestoredRoster: false,
  loadState: "loading" as const,
  failure: null,
  isFetching: false,
  confirmedFetches: 0,
  transport: "down" as const
};
const readEmptyAccessRosterSnapshot = () => EMPTY_ACCESS_ROSTER_SNAPSHOT;
const emptyAccessRosterSubscribe = () => () => {};
const EMPTY_ROUTINE_SNAPSHOT = { status: "empty" as const, value: [] as const };
const readEmptyRoutineSnapshot = () => EMPTY_ROUTINE_SNAPSHOT;
const emptyRoutineSubscribe = () => () => {};
const EMPTY_FILE_SNAPSHOT = { status: "unavailable" as const, value: [] as const };
const readEmptyFileSnapshot = () => EMPTY_FILE_SNAPSHOT;
const emptyFileSubscribe = () => () => {};
const EMPTY_MESSAGE_SNAPSHOT = { status: "unavailable" as const, value: [] as const };
const readEmptyMessageSnapshot = () => EMPTY_MESSAGE_SNAPSHOT;
const emptyMessageSubscribe = () => () => {};
const EMPTY_LINK_METADATA_SNAPSHOT = { status: "unavailable" as const, value: {} as const };
const readEmptyLinkMetadataSnapshot = () => EMPTY_LINK_METADATA_SNAPSHOT;
const emptyLinkMetadataSubscribe = () => () => {};

function createAutoReviewInstructionsResource(bridge: DesktopBridge): AutoReviewInstructionsResource {
  let snapshot: ReturnType<AutoReviewInstructionsResource["snapshots"]["get"]> = { status: "empty" };
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) listener(); };
  const previous = () => snapshot.status === "ready" ? snapshot.value : snapshot.status === "loading" || snapshot.status === "failed" ? snapshot.previous : undefined;
  return {
    snapshots: {
      get: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }
    },
    async load() {
      const prior = previous();
      snapshot = prior == null ? { status: "loading" } : { status: "loading", previous: prior };
      notify();
      try {
        snapshot = { status: "ready", value: await bridge.autoReviewInstructions.get() };
        notify();
      } catch (failure) {
        snapshot = prior == null ? { status: "failed", failure } : { status: "failed", failure, previous: prior };
        notify();
        throw failure;
      }
    },
    async setInstructions(instructions: DesktopAutoReviewInstructions) {
      snapshot = { status: "ready", value: await bridge.autoReviewInstructions.set(instructions) };
      notify();
    }
  };
}

function listenerConnectUrl(value: unknown): { url: string } {
  if (typeof value === "object" && value != null && !Array.isArray(value) && "url" in value && typeof value.url === "string") return { url: value.url };
  throw new Error("Invalid listener connect response");
}

function accountName(status: CursorAuthStatus | null): string {
  if (status?.kind === "logged-in") return status.displayName ?? status.email ?? UI_TEXT.account;
  if (status?.kind === "logging-in") return UI_TEXT.continueInBrowser;
  return UI_TEXT.signIn;
}

function makeClientNonce(): string {
  return globalThis.crypto?.randomUUID?.() ?? `renderer-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function teachRecordingStatus(value: unknown): value is TeachRecordingStatus {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.maxDurationMs !== "number" || !Number.isFinite(record.maxDurationMs)) return false;
  if (record.state === "idle") return record.agentId === null && record.startedAtMs === null;
  return record.state === "recording"
    && typeof record.agentId === "string"
    && typeof record.startedAtMs === "number"
    && Number.isFinite(record.startedAtMs);
}

function requireTeachRecordingStatus(value: unknown): TeachRecordingStatus {
  if (!teachRecordingStatus(value)) throw new TypeError();
  return value;
}

function teachRecordingFeatureGate(value: unknown): boolean {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return false;
  const featureGates = (value as Record<string, unknown>).featureGates;
  if (typeof featureGates !== "object" || featureGates == null || Array.isArray(featureGates)) return false;
  return (featureGates as Record<string, unknown>).sand_teach_by_demonstration === true;
}

function createTeachRecordingPollingPolicy({ intervalMs }: { name: string; intervalMs: number }) {
  return {
    start(callback: () => Promise<void>) {
      const timer = window.setInterval(() => { void callback(); }, intervalMs);
      return { dispose: () => window.clearInterval(timer) };
    }
  };
}

const EMPTY_TEACH_RECORDING_SNAPSHOT_STORE = {
  get: () => IDLE_TEACH_RECORDING_STATUS,
  subscribe: () => () => {}
};
const EMPTY_TEACH_RECORDING_ARM_STORE = {
  get: () => null,
  subscribe: () => () => {}
};
const EMPTY_TEACH_RECORDING_CLOCK_STORE = {
  get: () => 0,
  subscribe: () => () => {}
};
const EMPTY_TEACH_RECORDING_STORE: Pick<TeachRecordingStore, "armed" | "nowMs" | "snapshots" | "arm" | "start" | "stop"> = {
  armed: EMPTY_TEACH_RECORDING_ARM_STORE,
  nowMs: EMPTY_TEACH_RECORDING_CLOCK_STORE,
  snapshots: EMPTY_TEACH_RECORDING_SNAPSHOT_STORE,
  arm() {},
  async start() {},
  async stop() {}
};

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5057384
function conversationLinkCandidates(entries: readonly ConversationTranscriptEntry[]): string[] {
  const candidates: string[] = [];
  const markdownLinks = /\[[^\]]*\]\(\s*([^\s)]+)(?:\s+[^)]*)?\)/g;
  const rawLinks = /https?:\/\/[^\s<>"'`\])]+/gi;
  for (const entry of entries) {
    if (entry.kind !== "message") continue;
    markdownLinks.lastIndex = 0;
    rawLinks.lastIndex = 0;
    for (const match of entry.text.matchAll(markdownLinks)) candidates.push(match[1] ?? "");
    for (const match of entry.text.matchAll(rawLinks)) candidates.push(match[0]);
    candidates.push(entry.text);
  }
  return candidates;
}

function overlayFallback(label: string) {
  return <div aria-live="polite" role="status">{label}</div>;
}

type AbortSignalLike = {
  readonly aborted?: boolean;
  addEventListener?: (type: "abort", listener: () => void, options?: unknown) => void;
  removeEventListener?: (type: "abort", listener: () => void) => void;
};

function callCoordinatorWithAbort(
  client: ProductionCoordinatorClient | null,
  method: string,
  args: unknown,
  signalValue?: unknown
): Promise<unknown> {
  if (client == null) return Promise.reject(new Error(`coordinator is unavailable for ${method}`));
  const signal = signalValue as AbortSignalLike | undefined;
  if (signal?.aborted === true) return Promise.reject(new Error(`${method} was cancelled`));
  const request = client.call(method, args);
  if (signal?.addEventListener == null || signal.removeEventListener == null) return request;
  const addAbortListener = signal.addEventListener;
  const removeAbortListener = signal.removeEventListener;
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new Error(`${method} was cancelled`));
    };
    addAbortListener("abort", onAbort, { once: true });
    request.then((value) => {
      if (settled) return;
      settled = true;
      removeAbortListener("abort", onAbort);
      resolve(value);
    }, (error: unknown) => {
      if (settled) return;
      settled = true;
      removeAbortListener("abort", onAbort);
      reject(error);
    });
  });
}

function useStrictModeSafeDisposal(resource: StrictModeDisposable | null | undefined): void {
  const guardRef = useRef<ReturnType<typeof createStrictModeDisposalGuard> | null>(null);
  if (guardRef.current == null) guardRef.current = createStrictModeDisposalGuard();
  useEffect(() => guardRef.current!.attach(resource), [resource]);
}

function SignInLanding({ account, bridge, onStatus }: { account: CursorAuthStatus; bridge: DesktopBridge; onStatus(status: CursorAuthStatus): void }) {
  if (account.kind === "logged-in") return null;
  return (
    <div aria-label={UI_TEXT.title} className="sand-onboarding sand-onboarding--sign-in" role="main">
      <section className="sand-onboarding__landing">
        <img alt="" aria-hidden="true" className="praxa-app-icon" draggable={false} height={64} src={APP_ICON_URL} width={64} />
        <h1>{UI_TEXT.title}</h1>
        <p>{UI_TEXT.signInTagline}</p>
        <SignInStatus
          account={account}
          bridge={bridge}
          cancelLabel={UI_TEXT.cancel}
          continueLabel="Continue"
          onStatus={onStatus}
          reopenLabel="Reopen"
          signInLabel="Login"
        />
      </section>
    </div>
  );
}

export interface ProductionRendererProps {
  bridge: DesktopBridge;
  coordinatorPort: CoordinatorPortBridge;
}

// Draft changes belong to the editor. Subscribing here keeps each keystroke
// from rendering the transcript, sidebar, and workspace in the root shell.
function StoredConversationComposer({ draftSnapshots, replyController, ...props }: Omit<ConversationComposerProps, "draft"> & {
  draftSnapshots: ComposerDraftSnapshotStore;
  replyController: ReplyThreadController;
}) {
  const snapshot = useSyncExternalStore(draftSnapshots.subscribe, draftSnapshots.get, draftSnapshots.get);
  const draft = replyController.applyReplyToDraft(snapshot.draft ?? snapshot.recovery ?? EMPTY_DRAFT);
  return <ConversationComposer {...props} draft={draft} />;
}

function StoredHomePage({ draftRef, ...props }: Omit<HomePageProps, "draft" | "draftRichText" | "onDraftChange"> & {
  draftRef: { current: Pick<ComposerDraft, "prompt" | "richText"> };
}) {
  const [draft, setDraft] = useState(() => draftRef.current);
  return <HomePage {...props} draft={draft.prompt} draftRichText={draft.richText} onDraftChange={(prompt, richText) => {
    const next = { prompt, richText };
    draftRef.current = next;
    setDraft(next);
  }} />;
}

export function ProductionRenderer({ bridge, coordinatorPort }: ProductionRendererProps) {
  const [client] = useState(() => createCoordinatorClient(coordinatorPort));
  const [groupMembersRoot] = useState(() => createGroupMembersRootScope(client));
  const [sharedRoomProvider] = useState(() => client == null ? null : createSharedRoomProvider(client));
  const [conversationOutlineProvider] = useState(() => createConversationOutlineProvider({
    coordinator: {
      getConversationOutline: (args) => client == null
        ? Promise.reject(new Error("coordinator is unavailable for getConversationOutline"))
        : client.call("getConversationOutline", args)
    },
    events: {
      subscribe: (family, listener) => client == null ? (() => {}) : client.subscribe(family, listener),
      subscribeTransportState: (listener) => client == null ? (() => {}) : client.subscribeTransport((state) => listener(state === "connected" ? "connected" : "down"))
    },
    accountKey: null
  }));
  useStrictModeSafeDisposal(conversationOutlineProvider);
  const [subagentRosterProvider] = useState(() => createSubagentRosterProvider({
    coordinator: { getSubagents: (args, options) => client == null
      ? Promise.reject(new Error("coordinator is unavailable for getSubagents")) : client.call("getSubagents", args, options) },
    events: {
      subscribe: (family, listener) => client == null ? (() => {}) : client.subscribe(family, listener),
      subscribeTransportState: listener => client == null ? (() => {}) : client.subscribeTransport(state => listener(state === "connected" ? "connected" : "down")),
    }, accountKey: null,
  }));
  useStrictModeSafeDisposal(subagentRosterProvider);
  const [asyncTasksProvider] = useState(() => client == null ? null : createAsyncTasksProvider({
    getAsyncTasks: (args) => client.call("getAsyncTasks", args)
  }));
  useStrictModeSafeDisposal(asyncTasksProvider);
  const groupMembersLifecycleGenerationRef = useRef(0);
  useEffect(() => {
    const generation = ++groupMembersLifecycleGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (groupMembersLifecycleGenerationRef.current === generation) groupMembersRoot.dispose();
      });
    };
  }, [groupMembersRoot]);
  const sharedRoomLifecycleGenerationRef = useRef(0);
  useEffect(() => {
    if (sharedRoomProvider == null) return;
    const generation = ++sharedRoomLifecycleGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (sharedRoomLifecycleGenerationRef.current === generation) sharedRoomProvider.dispose();
      });
    };
  }, [sharedRoomProvider]);
  const sharedRoomSnapshot = useSyncExternalStore(
    sharedRoomProvider?.subscribe ?? EMPTY_SHARED_ROOM_SUBSCRIBE,
    sharedRoomProvider?.getSnapshot ?? readEmptySharedRoomSnapshot,
    sharedRoomProvider?.getSnapshot ?? readEmptySharedRoomSnapshot
  );
  const [transcriptCardResolver] = useState(() => createTranscriptCardLeafResolver());
  const [transcriptCardWidgetInteractions] = useState(() => createWidgetInteractionAdapter({
    scope: { accountSlot: null, agentId: null },
    transport: createWidgetInteractionTransport({
      call: (method, args) => client == null
        ? Promise.reject(new Error(`coordinator is unavailable for ${method}`))
        : client.call(method, args)
    })
  }));
  const [transcriptCardCloudAgents] = useState(() => createCloudAgentProvider({
    scope: { accountSlot: null, agentId: null },
    source: createCloudAgentInfoSource({
      call: (method, args) => client == null
        ? Promise.reject(new Error(`coordinator is unavailable for ${method}`))
        : client.call(method, args)
    }),
    opener: { openCloudAgent: (bcId) => bridge.openCloudAgent(bcId) }
  }));
  const [transcriptCardAutoReviewInstructions] = useState(() => createAutoReviewInstructionsResource(bridge));
  const [transcriptCardListenerIntegrations] = useState(() => client == null ? null : createListenerIntegrationsProvider({
    scope: { accountSlot: null, agentId: null },
    source: {
      getListenerIntegrations: () => client.call("getListenerIntegrations"),
      getListenerConnectUrl: async (input) => listenerConnectUrl(await client.call("getListenerConnectUrl", input))
    },
    desktop: { openExternal: (url) => bridge.openExternal(url) }
  }));
  const [transcriptCardSecretRequests] = useState(() => client == null ? null : createSecretRequestActionAdapter({
    scope: { accountSlot: null, agentId: null },
    transport: createSecretRequestTransport({ call: (method, args) => client.call(method, args) })
  }));
  const workspaceAttachmentReadersRef = useRef<Pick<DesktopBridge, "readAttachmentBytes" | "downloadAttachment" | "resolveAttachmentMedia">>({
    readAttachmentBytes: (source, maxBytes) => bridge.readAttachmentBytes(source, maxBytes),
    downloadAttachment: (source, suggestedName) => bridge.downloadAttachment(source, suggestedName),
    resolveAttachmentMedia: source => bridge.resolveAttachmentMedia(source),
  });
  const [transcriptCardAttachments] = useState(() => createAttachmentCardDataAdapter({
    resolveAttachmentMedia: (url) => workspaceAttachmentReadersRef.current.resolveAttachmentMedia(url)
  }));
  const [transcriptCardConnectors] = useState(() => createConnectorProvider({ bridge }));
  const [transcriptCardUrlCards] = useState(() => createUrlCardProvider({
    getLinkMetadata: (url) => bridge.getLinkMetadata(url),
    openExternal: (url) => bridge.openExternal(url)
  }));
  const transcriptCardLifecycleGenerationRef = useRef(0);
  const transcriptCardListenerSubscriptionRef = useRef<(() => void) | null>(null);
  const transcriptCardAutoReviewActionsRef = useRef(new Set<AutoReviewApprovalActions>());
  const transcriptCardAutoReviewActionScopeRef = useRef<string | null>(null);
  const [routineProvider] = useState(() => client == null ? null : createCommandPaletteRoutineProvider({
    listAllAutomations: () => client.call("listAllAutomations")
  }));
  const [routinesController] = useState(() => createRoutinesController({
    getAgentAutomations: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for getAgentAutomations")) : client.call("getAgentAutomations", args),
    createAgentAutomation: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for createAgentAutomation")) : client.call("createAgentAutomation", args),
    setAgentAutomationEnabled: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for setAgentAutomationEnabled")) : client.call("setAgentAutomationEnabled", args),
    updateAgentAutomation: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for updateAgentAutomation")) : client.call("updateAgentAutomation", args),
    deleteAgentAutomation: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for deleteAgentAutomation")) : client.call("deleteAgentAutomation", args),
    runAgentAutomationNow: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for runAgentAutomationNow")) : client.call("runAgentAutomationNow", args)
  }));
  const routineSnapshot = useSyncExternalStore(
    routineProvider?.subscribe ?? emptyRoutineSubscribe,
    routineProvider?.getSnapshot ?? readEmptyRoutineSnapshot,
    routineProvider?.getSnapshot ?? readEmptyRoutineSnapshot
  );
  const [fileProvider] = useState(() => client == null ? null : createCommandPaletteFileProvider({
    searchMedia: (input) => client.call("searchMedia", input)
  }));
  const fileSnapshot = useSyncExternalStore(
    fileProvider?.subscribe ?? emptyFileSubscribe,
    fileProvider?.getSnapshot ?? readEmptyFileSnapshot,
    fileProvider?.getSnapshot ?? readEmptyFileSnapshot
  );
  const [messageProvider] = useState(() => client == null ? null : createCommandPaletteMessageProvider({
    searchAgents: (input) => client.call("searchAgents", input)
  }));
  const messageSnapshot = useSyncExternalStore(
    messageProvider?.subscribe ?? emptyMessageSubscribe,
    messageProvider?.getSnapshot ?? readEmptyMessageSnapshot,
    messageProvider?.getSnapshot ?? readEmptyMessageSnapshot
  );
  const [linkMetadataProvider] = useState(() => createCommandPaletteLinkMetadataProvider({
    getLinkMetadata: (url) => bridge.getLinkMetadata(url)
  }));
  const linkMetadataSnapshot = useSyncExternalStore(
    linkMetadataProvider.subscribe,
    linkMetadataProvider.getSnapshot,
    linkMetadataProvider.getSnapshot
  );
  const [accessRosterStore] = useState(() => client == null ? null : createRosterSnapshotStore({ source: createRosterSnapshotSource(client, bridge.agent.clientPersistence) }));
  const [rebuildMigrationStore] = useState(() => createComputerRebuildMigrationStore({ bridge, initialState: initialComputerRebuildState(null), now: () => Date.now() }));
  const [rebuildBoxStore] = useState(() => client == null ? null : createComputerRebuildBoxStore({ boxId: "forever-box", source: createComputerRebuildBoxSource(client), initialState: initialComputerRebuildState(null), now: () => Date.now() }));
  const [rebuildTransportStore] = useState(() => client == null ? null : createComputerRebuildTransportStore({ source: createComputerRebuildTransportSource(client), initialState: initialComputerRebuildState(null), now: () => Date.now() }));
  const [selectionStore] = useState(() => createRosterSelectionStore(createRosterSelectionPersistence(bridge.agent.clientPersistence)));
  const [workspaceNavigationState] = useState(() => createWorkspaceNavigationState(bridge.agent.clientPersistence));
  const [localToolPermissionStore] = useState(() => createLocalToolPermissionStore(bridge.localToolPermission));
  const [localToolPermissionScopeGate] = useState(() => createLocalToolPermissionScopeGate());
  const [avatarEditorAdapter] = useState(() => createAvatarEditorProductionAdapter({
    desktop: bridge,
    source: {
      setAgentAvatarBytes: (args, options) => callCoordinatorWithAbort(client, "setAgentAvatarBytes", args, options?.signal),
      updateAgent: (args) => callCoordinatorWithAbort(client, "updateAgent", args)
    }
  }));
  const [pluginAuthAdapter] = useState(() => createPluginAuthProductionAdapter({
    coordinator: {
      getPluginSyncStatus: () => client == null
        ? Promise.reject(new Error("coordinator is unavailable for getPluginSyncStatus"))
        : client.call("getPluginSyncStatus"),
      createAgent: (args) => client == null
        ? Promise.reject(new Error("coordinator is unavailable for createAgent"))
        : client.call("createAgent", args),
      sendPrompt: (args) => client == null
        ? Promise.reject(new Error("coordinator is unavailable for sendPrompt"))
        : client.call("sendPrompt", args)
    },
    selectAgent: (agentId) => { void openAgentRef.current(agentId); }
  }));
  const [composerDraftStore] = useState(() => createComposerDraftStateStore(createComposerDraftPersistence(bridge.agent.clientPersistence)));
  const [acknowledgementController] = useState(() => createTranscriptAcknowledgementController());
  const transcriptHandleRef = useRef<FindInChatTranscriptHandle | null>(null);
  const [replySelection, setReplySelection] = useState<ReplySelection | null>(null);
  const [replyThreadController] = useState(() => createReplyThreadController({
    onSelectionChange: setReplySelection,
    onNavigate: (targetId, isInScope) => {
      if (isInScope) scrollToTranscriptEntry(targetId, transcriptHandleRef.current);
    },
    onRestoreFocus: () => {
      const focusComposer = () => document.querySelector<HTMLElement>(".sand-prompt-form textarea, .sand-prompt-form [contenteditable='true']")?.focus();
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(focusComposer);
      else focusComposer();
    }
  }));
  const [findInChatController] = useState(() => createFindInChatController({
    onNavigate: (match) => { scrollToTranscriptEntry(match.entryId, transcriptHandleRef.current); }
  }));
  const findInChatLifecycleGenerationRef = useRef(0);
  useEffect(() => {
    const generation = ++findInChatLifecycleGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (findInChatLifecycleGenerationRef.current === generation) findInChatController.dispose();
      });
    };
  }, [findInChatController]);
  const [spreadsheetViewerProvider] = useState(() => createSpreadsheetViewerProvider({
    readAttachmentBytes: (source, maxBytes) => workspaceAttachmentReadersRef.current.readAttachmentBytes(source, maxBytes),
    downloadAttachment: (source, suggestedName) => workspaceAttachmentReadersRef.current.downloadAttachment(source, suggestedName)
  }));
  const spreadsheetViewerLifecycleGenerationRef = useRef(0);
  useEffect(() => {
    const generation = ++spreadsheetViewerLifecycleGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (spreadsheetViewerLifecycleGenerationRef.current === generation) spreadsheetViewerProvider.dispose();
      });
    };
  }, [spreadsheetViewerProvider]);
  const [uiLayoutStore] = useState(() => createUiLayoutStateStore(bridge.agent.clientPersistence));
  const [sidebarCollapseStore] = useState(() => createSidebarCollapseStateStore(createSidebarCollapsePersistence(bridge.agent.clientPersistence)));
  const [emojiCatalogStore] = useState(() => createEmojiCatalogStore());
  const chatBrowserModeRef = useRef(false);
  const [editorSuggestionAdapter] = useState(() => client == null ? null : createComposerEditorSuggestionAdapter({
    source: {
      listAgents: () => client.call("listAgents"),
      getAgentWorkflows: (args) => client.call("getAgentWorkflows", args),
      subscribeTransportState: (listener) => {
        const stop = client.subscribeTransport((state) => listener(state === "connected" ? "connected" : "down"));
        return { dispose: stop };
      }
    },
    catalogStore: emojiCatalogStore,
    recents: sidebarCollapseStore,
    includeAllAgentsForMentions: () => chatBrowserModeRef.current
  }));
  const [editorPrReferenceProvider] = useState(() => createEditorPrReferenceProvider({ cloudAgents: transcriptCardCloudAgents }));
  const [sidebarSectionsStore] = useState(() => createSidebarSectionsStateStore({
    bridge: bridge.agent,
    subscribeHostSettings: (listener) => client?.subscribe("host-settings", (value) => {
      if (typeof value !== "object" || value == null || !("fields" in value) || !Array.isArray(value.fields) || !value.fields.every((field) => typeof field === "string")) return;
      listener({ fields: value.fields });
    }) ?? (() => {})
  }));
  const [transport, setTransport] = useState<TransportState>("connecting");
  const [agents, setAgents] = useState<RendererAgent[]>([]);
  const [pinnedAgentIds, setPinnedAgentIds] = useState<string[]>([]);
  const [hasLoadedAgents, setHasLoadedAgents] = useState(false);
  const [draftsLoadedAccountSlot, setDraftsLoadedAccountSlot] = useState<string | null>(null);
  const activeAgentId = useSyncExternalStore(
    selectionStore.subscribe,
    () => selectionStore.get().currentAgentId ?? "",
    () => ""
  );
  const setActiveAgentId = useCallback((next: string | ((current: string) => string)) => {
    const current = selectionStore.get().currentAgentId ?? "";
    selectionStore.select(typeof next === "function" ? next(current) : next);
  }, [selectionStore]);
  const [entriesByAgent, setEntriesByAgent] = useState<Record<string, ConversationTranscriptEntry[]>>({});
  const [transcriptLoadError, setTranscriptLoadError] = useState<TranscriptLoadErrorState | null>(null);
  const [transcriptReadRequest, setTranscriptReadRequest] = useState<TranscriptReadRequest | null>(null);
  const transcriptReadRequestRef = useRef<TranscriptReadRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [promptCancellationByScope, setPromptCancellationByScope] = useState<Record<string, { pending: boolean; error?: string }>>({});
  const pendingPromptCancellations = useRef(new Set<string>());
  const [composerClearGeneration, setComposerClearGeneration] = useState(0);
  const [overlay, setOverlay] = useState<AuxiliaryOverlay>(null);
  const [workspaceRoute, setWorkspaceRouteState] = useState<WorkspaceRoute>("home");
  const [workspaceRestoreTarget, setWorkspaceRestoreTarget] = useState<{
    owner: WorkspaceNavigationOwner; revision: number; location: WorkspaceNavigationLocation;
  } | null>(null);
  const setWorkspaceRoute = useCallback((page: WorkspaceRoute) => {
    const currentAccount = accountRef.current;
    const owner = {
      accountKey: currentAccount?.kind === "logged-in" ? currentAccount.authId ?? currentAccount.email ?? "account" : null,
      generation: accountScopeGenerationRef.current,
    };
    workspaceNavigationState.beginAccount(owner);
    workspaceNavigationState.navigate(owner, { page, agentId: page == null ? selectionStore.get().currentAgentId ?? "" : "" });
    setWorkspaceRestoreTarget(null);
    setWorkspaceRouteState(page);
  }, [selectionStore, workspaceNavigationState]);
  const [workspaceHistory, setWorkspaceHistory] = useState<{ entries: { page: WorkspaceRoute; agentId: string }[]; index: number }>({ entries: [{ page: "home", agentId: "" }], index: 0 });
  const workspaceHistoryRef = useRef(workspaceHistory);
  workspaceHistoryRef.current = workspaceHistory;
  useEffect(() => {
    if (workspaceRoute == null && !activeAgentId) return;
    const entry = { page: workspaceRoute, agentId: workspaceRoute == null ? activeAgentId : "" };
    setWorkspaceHistory((current) => {
      const previous = current.entries[current.index];
      if (previous?.page === entry.page && previous.agentId === entry.agentId) return current;
      const entries = [...current.entries.slice(0, current.index + 1), entry];
      const next = { entries, index: entries.length - 1 };
      workspaceHistoryRef.current = next;
      return next;
    });
  }, [workspaceRoute, activeAgentId]);
  const [homeProjectId, setHomeProjectId] = useState<string | null>(null);
  const [homeAttachments, setHomeAttachments] = useState<DraftAttachment[]>([]);
  const homeAttachmentsRef = useRef(homeAttachments);
  homeAttachmentsRef.current = homeAttachments;
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [exportTarget, setExportTarget] = useState<{ agentId: string; accountIdentity: string } | null>(null);
  const [approvalTarget, setApprovalTarget] = useState<{ agentId: string; accountIdentity: string; accountGeneration: number; restoreFocus?: () => void } | null>(null);
  const [findInChatOpen, setFindInChatOpen] = useState(false);
  const [findInChatFocusNonce, setFindInChatFocusNonce] = useState(0);
  const [findTranscriptContainer, setFindTranscriptContainer] = useState<HTMLElement | null>(null);
  const mainTranscriptViewportRef = useRef<HTMLDivElement | null>(null);
  const [spreadsheetViewerMount, setSpreadsheetViewerMount] = useState<SpreadsheetViewerMount | null>(null);
  const [routinesInfoPaneOpen, setRoutinesInfoPaneOpen] = useState(false);
  const [routinesAutomationId, setRoutinesAutomationId] = useState<string | null>(null);
  const [agentSettingsOpen, setAgentSettingsOpen] = useState(false);
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);
  const [groupInfoPaneOpen, setGroupInfoPaneOpen] = useState(false);
  const [manageSharedRoomId, setManageSharedRoomId] = useState<string | null>(null);
  const [channelsInfoPaneOpen, setChannelsInfoPaneOpen] = useState(false);
  const [conversationOutlineAgentId, setConversationOutlineAgentId] = useState<string | null>(null);
  const [asyncTasksAgentId, setAsyncTasksAgentId] = useState<string | null>(null);
  const [paletteMessageTarget, setPaletteMessageTarget] = useState<Pick<CommandPaletteMessage, "agentId" | "entryId"> | null>(null);
  const [deleteAgent, setDeleteAgent] = useState<AgentDeleteTarget | null>(null);
  const [deleteSection, setDeleteSection] = useState<SidebarSectionDeleteTarget | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("general");
  const openPermissionsSettings = useCallback(() => {
    setSettingsSection("permissions");
    setManageSharedRoomId(null);
    setOverlay("settings");
  }, []);
  const [pluginQuery, setPluginQuery] = useState("");
  const [pluginReference, setPluginReference] = useState<{
    readonly reference: PluginsInitialReference;
    readonly sourceAgentId: string | null;
    readonly accountKey: string;
    readonly accountGeneration: number;
    readonly runtime: string | null;
    readonly activationId: string;
  } | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [account, setAccount] = useState<CursorAuthStatus | null>(null);
  const [sandAccess, setSandAccess] = useState(SAND_ACCESS_UNKNOWN);
  const [accessFirstBox, setAccessFirstBox] = useState(INITIAL_FIRST_BOX_GATE);
  const [privacyBlocked, setPrivacyBlocked] = useState(false);
  const [rosterLoadFailed, setRosterLoadFailed] = useState(false);
  const [rosterFailure, setRosterFailure] = useState<ReturnType<typeof projectRosterFailure>>(null);
  const [isRosterRetrying, setIsRosterRetrying] = useState(false);
  const [deepLinkInfo, setDeepLinkInfo] = useState<DeepLinkInfo | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [windowFullscreen, setWindowFullscreen] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [agentNetworkEnabled, setAgentNetworkEnabled] = useState(false);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => bridge?.theme.initial.preference ?? "system");
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">(() => bridge?.theme.initial.resolved ?? "dark");
  useAppearancePreferences(bridge, resolvedTheme);
  useInitializeComposerPreferences(bridge.agent.clientPersistence);
  useInitializeKeyboardShortcutPreferences(bridge.agent.clientPersistence);
  const keyboardShortcutPreferences = useKeyboardShortcutPreferences();
  useVoiceSettings(bridge.agent);
  const [settingsUpdateController] = useState(() => createSettingsUpdateController(bridge));
  const [settingsNoticeController] = useState(() => createSettingsNoticeController());
  const updateSnapshot = useSyncExternalStore(
    settingsUpdateController.subscribe,
    settingsUpdateController.getSnapshot,
    settingsUpdateController.getSnapshot
  );
  const updateStatus = updateSnapshot.status;
  const updateStatusLoading = updateSnapshot.isLoading;
  const settingsNoticeSnapshot = useSyncExternalStore(
    settingsNoticeController.subscribe,
    settingsNoticeController.getSnapshot,
    settingsNoticeController.getSnapshot
  );
  const [computerInfoOpen, setComputerInfoOpen] = useState(false);
  const [computerViewerRetained, setComputerViewerRetained] = useState(false);
  // Frontend 1 owns the windowControls lifecycle through WindowChrome.
  const stagedPaths = useRef(new Set<string>());
  const composerSubmissionQueueRef = useRef<ComposerSubmissionQueue | null>(null);
  const resendSubmissionNoncesRef = useRef(new Set<string>());
  const accountIdentityRef = useRef<string | null>(null);
  const accountScopeGenerationRef = useRef(0);
  const accountObservationGenerationRef = useRef(0);
  const accountRef = useRef<CursorAuthStatus | null>(account);
  const spreadsheetTriggerRef = useRef<HTMLElement | null>(null);
  const avatarEditorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const conversationOutlineReturnFocusRef = useRef<HTMLElement | null>(null);
  const asyncTasksReturnFocusRef = useRef<HTMLElement | null>(null);
  const [globalShortcutController] = useState(() => createGlobalKeyboardShortcutController([]));
  const createAgentRef = useRef<() => void | Promise<unknown>>(() => {});
  const openAgentRef = useRef<(agentId: string) => void | Promise<unknown>>(() => {});
  const navigateWorkspaceHistoryRef = useRef<(direction: -1 | 1) => void>(() => {});
  const toggleWorkspaceSidebarRef = useRef<() => void>(() => {});
  const acknowledgementScopeRef = useRef<{ accountSlot: string | null; agentId: string | null }>({ accountSlot: null, agentId: null });
  const rosterAttemptRef = useRef(0);
  const hasLoadedAgentsRef = useRef(hasLoadedAgents);
  const completeRosterAgentIdsRef = useRef<readonly string[]>([]);
  const deferImportSelectionRef = useRef(false);
  const activeAgentIdRef = useRef(activeAgentId);
  const openAgentRequestGenerationRef = useRef(0);
  const transportScopeGenerationRef = useRef(0);
  const findInChatOpenRef = useRef(findInChatOpen);
  const agentsRef = useRef(agents);
  const pinnedAgentIdsRef = useRef(pinnedAgentIds);
  const pinnedStateVersionRef = useRef(0);
  const rebuildRevisionRef = useRef(0);
  const entriesByAgentRef = useRef(entriesByAgent);
  const transportRef = useRef<TransportState>(transport);
  transportRef.current = transport;
  activeAgentIdRef.current = activeAgentId;
  accountRef.current = account;
  findInChatOpenRef.current = findInChatOpen;
  agentsRef.current = agents;
  hasLoadedAgentsRef.current = hasLoadedAgents;
  pinnedAgentIdsRef.current = pinnedAgentIds;
  entriesByAgentRef.current = entriesByAgent;

  const [hiddenChatsMutationController] = useState(() => createHiddenChatsMutationController({
    call: (input) => client == null
      ? Promise.reject(new Error("coordinator is unavailable for setAgentHiddenFromSidebar"))
      : client.call("setAgentHiddenFromSidebar", input),
    readAgent: (agentId) => {
      const agent = agentsRef.current.find((candidate) => candidate.id === agentId);
      return agent == null ? null : { id: agent.id, isHidden: agent.isHidden, updatedAt: agent.updatedAt };
    },
    onOptimisticChange: (agentId, isHidden) => {
      setAgents((current) => current.map((agent) => agent.id === agentId ? { ...agent, isHidden } : agent));
    },
    onRollback: (agentId, optimisticValue, previousValue) => {
      setAgents((current) => current.map((agent) => agent.id === agentId && agent.isHidden === optimisticValue
        ? { ...agent, isHidden: previousValue }
        : agent));
    }
  }));

  useLayoutEffect(() => {
    groupMembersRoot.roster.setAgents(agents);
  }, [agents, groupMembersRoot]);

  const [transcriptPaginationController] = useState(() => createTranscriptPaginationController({
    fetchPage: async ({ id, limit, beforeSeq }) => {
      if (client == null) throw new Error("coordinator is unavailable for getAgentTranscriptTail");
      const agentName = agentsRef.current.find((agent) => agent.id === id)?.name ?? UI_TEXT.title;
      return projectTranscriptPageResult(await client.call("getAgentTranscriptTail", { id, limit, beforeSeq }), agentName, id);
    }
  }));
  useStrictModeSafeDisposal(transcriptPaginationController);
  useStrictModeSafeDisposal(localToolPermissionStore);
  useStrictModeSafeDisposal(localToolPermissionScopeGate);
  useStrictModeSafeDisposal(avatarEditorAdapter);
  useStrictModeSafeDisposal(pluginAuthAdapter);
  useStrictModeSafeDisposal(replyThreadController);
  useStrictModeSafeDisposal(hiddenChatsMutationController);

  const praxaRejectedNoncesRef = useRef(new Set<string>());
  const praxaDeliveryChecksRef = useRef(new Set<string>());
  const [praxaSendLatency] = useState(() => createPraxaRendererLatency({
    isCurrent: () => accountRef.current?.kind === "logged-in" && workspaceOwner.current.mode === "e2b",
    getGeneration: () => accountScopeGenerationRef.current
  }));
  useStrictModeSafeDisposal(praxaSendLatency);
  const sendComposerPrompt = async (submission: ComposerSubmission): Promise<void> => {
    if (client == null) throw new Error("coordinator is unavailable for sendPrompt");
    const cloud = workspaceOwner.current.mode === "e2b";
    if (cloud) praxaSendLatency.begin(submission.nonce, submission.agentId, submission.createdAtMs)?.mark("renderer-prepare");
    const accountGeneration = accountScopeGenerationRef.current;
    let dispatched = false;
    const perform = async (signal?: AbortSignal) => {
      const fence = () => {
        signal?.throwIfAborted();
        if (accountScopeGenerationRef.current !== accountGeneration) throw new Error("The signed-in account changed.");
      };
      fence();
      if (submission.browserSessionId != null) {
        if (bridge.chatBrowser == null) throw new Error("The chat browser is unavailable.");
        await bridge.chatBrowser.dispatch("setSelectionMode", { sessionId: submission.browserSessionId, enabled: false });
        fence();
      }
      await localWorkspace.flushBrowserContext();
      fence();
      const draftAttachments = submission.attachments.map((attachment) => ({ ...attachment }));
      const attachments = bridge == null ? draftAttachments : await commitComposerAttachments(bridge, draftAttachments);
      fence();
      for (const attachment of draftAttachments) stagedPaths.current.delete(attachment.path);
      // The journal must retain committed paths for safe rejection recovery.
      submission.attachments = attachments;
      setEntriesByAgent((current) => ({
        ...current,
        [submission.agentId]: (current[submission.agentId] ?? []).map((entry) => entry.kind === "message" && entry.clientNonce === submission.nonce
          ? { ...entry, attachments, text: submission.prompt }
          : entry)
      }));
      dispatched = true;
      if (cloud) praxaSendLatency.mark(submission.nonce, "renderer-rpc");
      const result = await client.call("sendPrompt", {
        agentId: submission.agentId,
        prompt: submission.prompt,
        directAddressedAcceptance: true,
        attachmentPaths: attachments.map((attachment) => attachment.path),
        attachmentNames: attachments.map((attachment) => attachment.name),
        clientNonce: submission.nonce,
        enterEpochMs: submission.createdAtMs,
        composedAtMs: submission.createdAtMs,
        ...(cloud && praxaSendLatency.get(submission.nonce) ? { latencyStartEpochMs: praxaSendLatency.get(submission.nonce)!.startedAtMs } : {}),
        ...(submission.richText == null ? {} : { richText: submission.richText }),
        ...(submission.browserSessionId == null ? {} : { browserSessionId: submission.browserSessionId, browserContext: submission.browserContext }),
        ...(submission.replyToId == null ? {} : { replyToId: submission.replyToId }),
        ...(submission.isFork === undefined ? {} : { isFork: submission.isFork })
      }, signal ? { signal } : undefined);
      fence();
      if (cloud) praxaSendLatency.admitted(submission.nonce, result);
    };
    if (!cloud) return perform();
    try { await withPraxaMessageDeadline(perform); }
    catch (error) {
      praxaSendLatency.mark(submission.nonce,
        !dispatched || error instanceof CoordinatorCallError && error.code === "admission-rejected" ? "renderer-rejected" : "renderer-unconfirmed");
      if (error instanceof CoordinatorCallError && error.code === "admission-rejected") throw error;
      if (!dispatched) throw new PraxaMessageDeliveryError("admission-rejected", error instanceof Error ? error.message : "The message could not be prepared.");
      if (error instanceof CoordinatorCallError && error.code === "admission-unconfirmed") throw error;
      throw new PraxaMessageDeliveryError("admission-unconfirmed", "Delivery unconfirmed. Check delivery before sending this message again.");
    }
  };
  const sendComposerPromptRef = useRef(sendComposerPrompt);
  sendComposerPromptRef.current = sendComposerPrompt;
  const [sendJournalApprovalLifecycle] = useState(() => createSendJournalApprovalLifecycle<
    ComposerSubmission,
    ComposerResendJournalInput,
    string,
    string,
    ComposerJournalEvent,
    void,
    import("../recovered/features/conversation/workspace/submission").ComposerSubmissionPhase,
    void,
    boolean
  >(
    {
      sendPrompt: (submission) => sendComposerPromptRef.current(submission),
      resendFailed: async (input: ComposerResendJournalInput) => {
        const queue = composerSubmissionQueueRef.current;
        if (queue == null) throw new Error("composer submission queue is unavailable");
        resendSubmissionNoncesRef.current.add(input.submission.nonce);
        try {
          const result = queue.submit(input.submission);
          const phase = await result.completion;
          if (phase === "sent") input.onJournaled?.({ nonce: input.submission.nonce });
          return phase;
        } finally {
          resendSubmissionNoncesRef.current.delete(input.submission.nonce);
        }
      },
      deleteFailed: async (nonce: string) => { composerSubmissionQueueRef.current?.discard(nonce); },
      cancelQueued: async (nonce: string) => composerSubmissionQueueRef.current?.cancelQueued(nonce) ?? false
    },
    { clearApprovals: () => localToolPermissionStore.clearApprovals() }
  ));
  const [composerSubmissionQueue] = useState(() => {
    const queue = createComposerSubmissionQueue({
      isTransportDown: () => transportRef.current !== "connected",
      send: (submission) => resendSubmissionNoncesRef.current.has(submission.nonce)
        ? sendComposerPromptRef.current(submission)
        : sendJournalApprovalLifecycle.sendPrompt(submission),
    onPhase: (submission) => {
      const scope = acknowledgementScopeRef.current;
      if (submission.phase === "pending") acknowledgementController.markDispatching(scope.accountSlot, submission.nonce);
      if (submission.phase === "sent") acknowledgementController.markAcceptedAwaitingEcho(scope.accountSlot, submission.nonce);
      if (submission.phase === "failed") acknowledgementController.markFailed(scope.accountSlot, submission.nonce, Date.now());
      if (submission.phase === "cancelled") acknowledgementController.removeOptimistic({ accountSlot: scope.accountSlot, nonce: submission.nonce });
      setEntriesByAgent((current) => {
        if (submission.phase === "cancelled") {
          return {
            ...current,
            [submission.agentId]: (current[submission.agentId] ?? []).filter((entry) => entry.kind !== "message" || entry.clientNonce !== submission.nonce)
          };
        }
        const delivery: "pending" | "queued" | "failed" | "sent" = submission.phase === "pending" || submission.phase === "queued" || submission.phase === "failed" || submission.phase === "sent"
          ? submission.phase
          : "pending";
        return {
          ...current,
          [submission.agentId]: (current[submission.agentId] ?? []).map((entry) => entry.kind === "message" && entry.clientNonce === submission.nonce
            ? { ...entry, delivery }
            : entry)
        };
      });
      if (submission.phase === "pending") setBusy(true);
      if (submission.phase === "queued" || submission.phase === "failed" || submission.phase === "sent" || submission.phase === "cancelled") setBusy(false);
    },
    onFailure: (submission, error) => {
      if (workspaceOwner.current.mode === "e2b") {
        const rejected = error != null && typeof error === "object" && "code" in error && error.code === "admission-rejected";
        if (rejected) praxaRejectedNoncesRef.current.add(submission.nonce);
        else {
          acknowledgementController.markUnconfirmed(acknowledgementScopeRef.current.accountSlot, submission.nonce);
          setEntriesByAgent(current => ({ ...current, [submission.agentId]: (current[submission.agentId] ?? []).map(entry =>
            entry.kind === "message" && entry.clientNonce === submission.nonce ? { ...entry, delivery: "unconfirmed" } : entry) }));
        }
      }
      // Uncertain admission already has its own transcript and delivery check.
      // Putting it back into the composer would offer a duplicate submission.
      if (workspaceOwner.current.mode !== "e2b" || praxaRejectedNoncesRef.current.has(submission.nonce)) {
        composerDraftStore.recoverDraft(submission.agentId, {
          prompt: submission.prompt,
          attachments: [...submission.attachments],
          ...(submission.richText == null ? {} : { richText: submission.richText }),
          ...(submission.replyToId == null ? {} : { replyToId: submission.replyToId }),
          ...(submission.isFork === undefined ? {} : { isFork: submission.isFork }),
        });
      }
      setNotice(error instanceof Error ? error.message : String(error));
      }
    });
    composerSubmissionQueueRef.current = queue;
    return queue;
  });

  useStrictModeSafeDisposal(composerSubmissionQueue);
  useStrictModeSafeDisposal(sendJournalApprovalLifecycle);
  useEffect(() => {
    if (client == null) return;
    return client.subscribeTransport((state) => {
      if (state === "connected") composerSubmissionQueue.flush();
    });
  }, [client, composerSubmissionQueue]);

  const paletteAccountIdentity = account?.kind === "logged-in"
    ? `logged-in:${account.authId ?? account.email ?? "account"}`
    : account?.kind ?? "signed-out";
  const homeDraftRef = useMemo<{ current: Pick<ComposerDraft, "prompt" | "richText"> }>(
    () => ({ current: { prompt: "" } }),
    [bridge, paletteAccountIdentity]
  );
  const backgroundMonitoringProvider = useMemo<BackgroundMonitoringProvider | null>(() => client == null || account?.kind !== "logged-in" || transport !== "connected" ? null : {
    getStatus: (signal) => callCoordinatorWithAbort(client, "getBackgroundAutomationStatus", undefined, signal),
    setEnabled: (enabled, signal) => callCoordinatorWithAbort(client, "setBackgroundAutomationEnabled", { enabled }, signal),
  }, [account?.kind, client, paletteAccountIdentity, transport]);
  useEffect(() => {
    setExportTarget(null);
    setPluginReference(null);
    setPluginQuery("");
    setHomeProjectId(null);
    setWorkspaceHistory({ entries: [{ page: "home", agentId: "" }], index: 0 });
    setHomeAttachments([]);
    setWorkspaceRestoreTarget(null);
    setWorkspaceRouteState("home");
    for (const attachment of homeAttachmentsRef.current) {
      stagedPaths.current.delete(attachment.path);
      void bridge.discardStagedAttachment(attachment.path).catch(() => undefined);
    }
  }, [bridge, paletteAccountIdentity]);

  const transcriptAccountSlot = account?.kind === "logged-in"
    ? account.authId ?? account.email ?? "account"
    : null;
  const localWorkspace = useMemo(() => createLocalWorkspaceRuntime(bridge, transcriptAccountSlot), [bridge, transcriptAccountSlot]);
  const localWorkspaceSnapshot = useSyncExternalStore(localWorkspace.subscribe, localWorkspace.getSnapshot, localWorkspace.getSnapshot);
  useStrictModeSafeDisposal(localWorkspace);
  useEffect(() => { void localWorkspace.load(); }, [localWorkspace]);
  const boxRuntime = usePraxaRuntime(bridge.agent, client, transcriptAccountSlot);
  const workspaceAccountGeneration = accountScopeGenerationRef.current;
  useEffect(() => {
    if (boxRuntime !== "e2b" || client == null || transport !== "connected" || transcriptAccountSlot == null) return;
    void client.call("setConversationVisible", { id: activeAgentId, isVisible: workspaceRoute == null && Boolean(activeAgentId) }).catch(() => {});
    return () => {
      void client.call("setConversationVisible", { id: activeAgentId, isVisible: false }).catch(() => {});
    };
  }, [activeAgentId, boxRuntime, client, transcriptAccountSlot, transport, workspaceAccountGeneration, workspaceRoute]);
  const workspaceNavigationOwner = useMemo<WorkspaceNavigationOwner>(() => ({
    accountKey: transcriptAccountSlot, generation: workspaceAccountGeneration,
  }), [transcriptAccountSlot, workspaceAccountGeneration]);
  workspaceNavigationState.beginAccount(workspaceNavigationOwner);
  useStrictModeSafeDisposal(workspaceNavigationState);
  const workspaceOwner = useRef({ accountKey: transcriptAccountSlot, mode: boxRuntime, generation: workspaceAccountGeneration });
  workspaceOwner.current = { accountKey: transcriptAccountSlot, mode: boxRuntime, generation: workspaceAccountGeneration };
  const editorMcpReferenceProvider = useMemo(() => createEditorMcpReferenceProvider({
    list: () => bridge.mcp.list(),
    catalog: () => bridge.mcp.catalog(),
    onAuthCompleted: listener => bridge.mcp.onAuthCompleted(listener),
    connectionIcon: toolkit => connectorLogoSources(toolkit)[0],
    ...(boxRuntime === "e2b" ? { connections: async (scope: { accountKey: string | null; agentId: string | null }) => {
      const current = () => client != null && scope.accountKey === transcriptAccountSlot && scope.agentId != null
        && workspaceOwner.current.accountKey === transcriptAccountSlot && workspaceOwner.current.mode === "e2b"
        && accountScopeGenerationRef.current === workspaceAccountGeneration;
      if (!current()) throw new Error("Choose a connected chat before adding an app.");
      const value = await client!.call("getPraxaConnections", { agentId: scope.agentId });
      if (!current()) throw new Error("The app account changed.");
      return value as import("../../../source/shared/praxa-connections").PraxaConnectionSnapshot;
    } } : {}),
  }), [bridge, client, boxRuntime, transcriptAccountSlot, workspaceAccountGeneration]);
  const pluginCatalogScopeKey = transcriptAccountSlot == null || boxRuntime == null ? null
    : JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, boxRuntime]);
  const pluginReferenceCatalog = useMemo(() => {
    const resource = createPluginReferenceCatalog({ catalog: async () => {
      const current = () => workspaceOwner.current.accountKey === transcriptAccountSlot
        && workspaceOwner.current.mode === boxRuntime && accountScopeGenerationRef.current === workspaceAccountGeneration;
      if (!current()) throw new Error("The plugin catalog owner changed.");
      const entries = await bridge.mcp.catalog();
      if (!current()) throw new Error("The plugin catalog owner changed.");
      return entries;
    } });
    resource.setScope(pluginCatalogScopeKey);
    return resource;
  }, [bridge, boxRuntime, pluginCatalogScopeKey, transcriptAccountSlot, workspaceAccountGeneration]);
  useStrictModeSafeDisposal(pluginReferenceCatalog);
  useEffect(() => {
    if (transport === "connected" && pluginCatalogScopeKey != null) {
      void pluginReferenceCatalog.refresh();
      return bridge.mcp.onAuthCompleted(() => { void pluginReferenceCatalog.refresh(); });
    }
    pluginReferenceCatalog.reset();
  }, [bridge, pluginReferenceCatalog, pluginCatalogScopeKey, transport]);
  const scopedPluginReference = pluginReference?.accountKey === transcriptAccountSlot
    && pluginReference.accountGeneration === workspaceAccountGeneration && pluginReference.runtime === boxRuntime
    ? pluginReference : null;
  const pluginSurfaceKey = `${paletteAccountIdentity}:${workspaceAccountGeneration}:${boxRuntime}:${scopedPluginReference?.activationId ?? "directory"}:${pluginQuery}`;
  const localPermissionPolicy = useMemo(() => transcriptAccountSlot == null || boxRuntime == null ? null : createLocalPermissionPolicyResource(bridge.localToolPermission, {
    isCurrent: () => workspaceOwner.current.accountKey === transcriptAccountSlot
      && workspaceOwner.current.mode === boxRuntime
      && accountScopeGenerationRef.current === workspaceAccountGeneration,
  }), [bridge.localToolPermission, boxRuntime, transcriptAccountSlot, workspaceAccountGeneration]);
  useStrictModeSafeDisposal(localPermissionPolicy);
  useEffect(() => {
    if (transport === "connected") void localPermissionPolicy?.refresh();
  }, [localPermissionPolicy, transport]);
  useEffect(() => { praxaRejectedNoncesRef.current.clear(); praxaDeliveryChecksRef.current.clear(); }, [transcriptAccountSlot]);
  const localWorkspaceFilesProvider = useMemo(() => localWorkspace.getFilesProvider(), [localWorkspace, localWorkspaceSnapshot.root]);
  const workspaceFilesProvider = useMemo(() => {
    if (boxRuntime === "e2b") {
      if (!client || !transcriptAccountSlot) return null;
      return createPraxaWorkspaceFilesProvider({ client, accountKey: transcriptAccountSlot, agentId: activeAgentId,
        assertCurrent: () => { if (workspaceOwner.current.accountKey !== transcriptAccountSlot || workspaceOwner.current.mode !== "e2b"
          || accountScopeGenerationRef.current !== workspaceAccountGeneration) throw new Error("The shared workspace account changed."); } });
    }
    return boxRuntime == null ? null : localWorkspaceFilesProvider;
  }, [boxRuntime, client, transcriptAccountSlot, activeAgentId, localWorkspaceFilesProvider, workspaceAccountGeneration]);
  const [agentCreationKind, setAgentCreationKind] = useState<AgentCreationInput["kind"] | null>(null);
  const [agentSetup, setAgentSetup] = useState<{ agentId: string; agentName: string; accountGeneration: number; initialPrompt?: string; initialAccountReference?: PraxaConnectionReference; localAccounts?: boolean } | null>(null);
  const [rightWorkspaceAccount, setRightWorkspaceAccount] = useState<string | null>(null);
  const [rightWorkspaceTabs, setRightWorkspaceTabs] = useState<(RightWorkspaceTab & { customTitle?: string; pageId?: string; file?: WorkspaceFileEntry; filePreviewState?: WorkspaceFilePreviewTabState; artifact?: WorkspaceArtifact; attachmentFileProvider?: WorkspaceFilesProvider; fileScopeKey?: string; localFile?: boolean; browserUrl?: string; agentId?: string; subagentId?: string; mainConversation?: boolean })[]>([]);
  const [rightWorkspaceFocusRequest, setRightWorkspaceFocusRequest] = useState<{ accountKey: string; generation: number; tabId: string; source: HTMLElement | null } | null>(null);
  const [rightWorkspaceActiveId, setRightWorkspaceActiveId] = useState<string | null>(null);
  const [rightWorkspaceOpen, setRightWorkspaceOpen] = useState(false);
  const [rightWorkspaceWidth, setRightWorkspaceWidth] = useState(480);
  const [rightWorkspaceWidthMode, setRightWorkspaceWidthMode] = useState<RightWorkspaceWidthMode>("unified");
  const [rightWorkspacePaneSide, setRightWorkspacePaneSide] = useState<"left" | "right">("right");
  const [rightWorkspaceAddRequest, setRightWorkspaceAddRequest] = useState(0);
  const [rightWorkspaceHeaderHost, setRightWorkspaceHeaderHost] = useState<HTMLDivElement | null>(null);
  const mainWorkspaceRef = useRef<HTMLDivElement>(null);
  const mainSurfaceRef = useRef<HTMLDivElement>(null);
  const [shellPaneMetrics, setShellPaneMetrics] = useState({ main: 0, workspace: 0, panel: 0 });
  const [summaryOpen, setSummaryOpen] = useState(false);
  useEffect(() => { setSummaryOpen(false); }, [transcriptAccountSlot, activeAgentId]);
  useLayoutEffect(() => {
    const workspace = mainWorkspaceRef.current;
    const surface = mainSurfaceRef.current;
    if (!workspace || !surface) return;
    const measure = () => {
      const panel = workspace.querySelector<HTMLElement>(".cw-right-workspace");
      const next = { main: surface.clientWidth, workspace: workspace.clientWidth, panel: panel?.offsetWidth ?? 0 };
      setShellPaneMetrics(current => current.main === next.main && current.workspace === next.workspace && current.panel === next.panel ? current : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(workspace); observer.observe(surface);
    const panel = workspace.querySelector<HTMLElement>(".cw-right-workspace");
    if (panel) observer.observe(panel);
    measure();
    return () => observer.disconnect();
  }, [transcriptAccountSlot]);
  const [chatBrowserMode, setChatBrowserMode] = useState<{ accountKey: string; conversationId: string; browserId: string } | null>(null);
  const [chatBrowserSession, setChatBrowserSession] = useState<ChatBrowserSession | null>(null);
  const [chatBrowserSelection, setChatBrowserSelection] = useState<ChatBrowserSelection | null>(null);
  const [chatBrowserToolsHost, setChatBrowserToolsHost] = useState<HTMLDivElement | null>(null);
  const isChatBrowserMode = chatBrowserMode != null && chatBrowserMode.accountKey === transcriptAccountSlot
    && chatBrowserMode.conversationId === activeAgentId && workspaceRoute == null;
  chatBrowserModeRef.current = isChatBrowserMode;
  const activeChatBrowserSession = isChatBrowserMode && chatBrowserSession?.browserId === chatBrowserMode?.browserId
    && chatBrowserSession.conversationId === activeAgentId ? chatBrowserSession : null;
  const activeChatBrowserSelection = activeChatBrowserSession == null ? null : chatBrowserSelection;
  useEffect(() => {
    if (chatBrowserMode == null || isChatBrowserMode) return;
    void localWorkspace.removeBrowser(chatBrowserMode.browserId).catch(() => undefined);
    setChatBrowserMode(null); setChatBrowserSession(null); setChatBrowserSelection(null);
    setRightWorkspaceTabs((tabs) => tabs.filter((tab) => !tab.mainConversation));
  }, [chatBrowserMode, isChatBrowserMode, localWorkspace]);
  useEffect(() => {
    setAgentCreationKind(null); setRightWorkspaceTabs([]); setRightWorkspaceActiveId(null);
    setRightWorkspaceOpen(false); setRightWorkspaceWidthMode("unified"); setRightWorkspaceAccount(transcriptAccountSlot);
    setRightWorkspacePaneSide("right");
    setChatBrowserMode(null); setChatBrowserSession(null); setChatBrowserSelection(null);
  }, [transcriptAccountSlot]);
  localToolPermissionScopeGate.enter(transcriptAccountSlot);
  useEffect(() => {
    if (transcriptAccountSlot == null) return;
    if (workspaceRoute == null) {
      if (rightWorkspaceAccount === transcriptAccountSlot && rightWorkspaceActiveId === "page-insights") {
        const explicitTab = rightWorkspaceTabs.find(tab => tab.kind !== "insights"
          && (!tab.mainConversation || isChatBrowserMode && tab.agentId === activeAgentId));
        setRightWorkspaceActiveId(explicitTab?.id ?? null);
        if (!explicitTab) setRightWorkspaceOpen(false);
      }
      return;
    }
    // Page details open through the launcher, preserving an explicitly chosen tab.
  }, [transcriptAccountSlot, workspaceRoute]);
  const reactionRootCallbacks = useMemo(() => ({
    onReacted: (input: import("../recovered/features/conversation/cards/transcript-card/reaction-actions").ReactToMessageInput) => {
      if (input.agentId !== activeAgentIdRef.current) return;
      setEntriesByAgent((current) => {
        const entries = current[input.agentId];
        if (entries == null) return current;
        const next = applyOptimisticReactionUpdate(entries, input);
        return next === entries ? current : { ...current, [input.agentId]: next as ConversationTranscriptEntry[] };
      });
    },
    onAuthoritativeReactions: (update: import("../recovered/features/conversation/cards/transcript-card/reaction-actions").ReactionAuthoritativeUpdate) => {
      const agentId = update.scope.agentId;
      if (agentId == null) return;
      setEntriesByAgent((current) => {
        const entries = current[agentId];
        if (entries == null) return current;
        const next = applyAuthoritativeReactionUpdate(entries, update.entryId, update.projection);
        return next === entries ? current : { ...current, [agentId]: next as ConversationTranscriptEntry[] };
      });
    },
    onAuthoritativeCleared: (scope: import("../recovered/features/conversation/cards/transcript-card/reaction-actions").ReactionActionScope) => {
      const agentId = scope.agentId;
      if (agentId == null) return;
      setEntriesByAgent((current) => {
        const entries = current[agentId];
        if (entries == null) return current;
        const next = clearAuthoritativeReactions(entries);
        return next === entries ? current : { ...current, [agentId]: next as ConversationTranscriptEntry[] };
      });
    }
  }), []);
  const [reactionRoot] = useState(() => createProductionReactionRootScope({
    source: client,
    scope: { accountSlot: null, agentId: null },
    ...reactionRootCallbacks
  }));
  const reactionScope = useMemo(() => ({
    accountSlot: transcriptAccountSlot,
    agentId: activeAgentId.length > 0 ? activeAgentId : null
  }), [activeAgentId, transcriptAccountSlot]);
  const reactionScopeGenerationRef = useRef(0);
  const reactionLifecycleGenerationRef = useRef(0);
  const resolveReactionReactorName = useCallback((reactor: string) => agentsRef.current.find((agent) => agent.id === reactor)?.name ?? "the agent", []);
  const renderReactionPills = useCallback((props: TranscriptMessageReactionPillsProps) => {
    if (reactionRoot == null || !props.isDeliveryActionable || (props.entry.kind !== "message" && props.entry.kind !== "send-message" && props.entry.kind !== "user-attachment")) return null;
    const reactions = "reactions" in props.entry && Array.isArray(props.entry.reactions) ? props.entry.reactions : [];
    return <ReactionPills
      agentId={activeAgentId.length > 0 ? activeAgentId : null}
      controller={reactionRoot.pair.controller}
      entryId={props.entry.id}
      reactions={reactions}
      resolveReactorName={resolveReactionReactorName}
    />;
  }, [activeAgentId, reactionRoot, resolveReactionReactorName]);
  const renderReactionActions = useCallback((props: TranscriptMessageReactionSlotProps) => {
    if (reactionRoot == null || props.isReadOnly || !props.isDeliveryActionable) return null;
    if (props.entry.kind !== "message" && props.entry.kind !== "send-message" && props.entry.kind !== "user-attachment") return null;
    const reactions = "reactions" in props.entry && Array.isArray(props.entry.reactions) ? props.entry.reactions : [];
    const myReactions = "myReactions" in props.entry && props.entry.myReactions != null
      ? props.entry.myReactions
      : new Set(reactions.filter((reaction) => reaction.by === "me").map((reaction) => reaction.emoji));
    return <MessageReactionAction
      agentId={activeAgentId.length > 0 ? activeAgentId : null}
      controller={reactionRoot.pair.controller}
      entryId={props.entry.id}
      myReactions={myReactions}
      onExpandPicker={() => undefined}
      onOpenChange={props.onOpenChange}
    />;
  }, [activeAgentId, reactionRoot]);
  useEffect(() => {
    if (reactionRoot == null) return;
    reactionRoot.setScope(reactionScope);
    const generation = ++reactionScopeGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (reactionScopeGenerationRef.current === generation) reactionRoot.reset();
      });
    };
  }, [reactionRoot, reactionScope]);
  useEffect(() => {
    if (reactionRoot == null || client == null) return;
    return client.subscribeTransport((state) => {
      if (state === "connected") reactionRoot.reconnect();
      else reactionRoot.reset();
    });
  }, [client, reactionRoot]);
  useEffect(() => {
    if (reactionRoot == null) return;
    const generation = ++reactionLifecycleGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (reactionLifecycleGenerationRef.current === generation) reactionRoot.dispose();
      });
    };
  }, [reactionRoot]);
  const openTranscriptCardPullRequest = useCallback((url: string) => {
    void bridge.openExternal(url).catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
  }, [bridge]);

  const resolveImportedSelection = useCallback((sourceId: string, canonicalId: string) => {
    if (activeAgentIdRef.current !== sourceId || accountRef.current?.kind !== "logged-in") return;
    const retained = composerDraftStore.snapshotsFor(sourceId).get().draft;
    const destination = composerDraftStore.snapshotsFor(canonicalId).get().draft;
    // A saved fence-only editor is still a draft to migrate, even though its
    // empty code body cannot be submitted. Retain the storage predicate here.
    const retainedHasContent = retained != null && (retained.prompt.trim().length > 0 || retained.attachments.length > 0);
    const destinationHasContent = destination != null && (destination.prompt.trim().length > 0 || destination.attachments.length > 0);
    if (retained && retainedHasContent && !destinationHasContent) {
      composerDraftStore.setDraft(canonicalId, retained);
    }
    setActiveAgentId(canonicalId);
    setWorkspaceRestoreTarget(current => {
      const live = workspaceNavigationState.get();
      if (current?.location.page !== null || current.location.agentId !== sourceId
        || current.owner.accountKey !== live.owner.accountKey || current.owner.generation !== live.owner.generation
        || current.revision !== live.navigationRevision) return current;
      return { ...current, location: { page: null, agentId: canonicalId } };
    });
  }, [composerDraftStore, setActiveAgentId, workspaceNavigationState]);
  const deferImportSelection = usePraxaImportSelection({ client, enabled: boxRuntime === "e2b", accountKey: transcriptAccountSlot,
    selectedId: activeAgentId, agents, readyToResolve: transcriptAccountSlot != null && draftsLoadedAccountSlot === transcriptAccountSlot,
    onResolve: resolveImportedSelection });
  deferImportSelectionRef.current = deferImportSelection;
  useEffect(() => {
    selectionStore.reconcile({ agentIds: completeRosterAgentIdsRef.current, isRosterComplete: hasLoadedAgentsRef.current,
      deferMissingSelection: deferImportSelection });
  }, [activeAgentId, deferImportSelection, selectionStore]);
  const activeAgent = agents.find((agent) => agent.id === activeAgentId);
  const activeAgentIsAvailable = activeAgent != null;
  useEffect(() => {
    if (workspaceRestoreTarget == null) return;
    const live = workspaceNavigationState.get();
    const { owner, revision, location } = workspaceRestoreTarget;
    if (live.owner.accountKey !== owner.accountKey || live.owner.generation !== owner.generation
      || live.navigationRevision !== revision || accountScopeGenerationRef.current !== owner.generation) {
      setWorkspaceRestoreTarget(null);
      return;
    }
    const restoredAgent = agents.find(agent => agent.id === location.agentId && !agent.isHidden);
    if (restoredAgent != null) {
      selectionStore.select(restoredAgent.id);
      setWorkspaceRouteState(null);
      const restoredLocation = { page: null, agentId: restoredAgent.id };
      workspaceHistoryRef.current = { entries: [restoredLocation], index: 0 };
      setWorkspaceHistory(workspaceHistoryRef.current);
      // An acknowledged import can replace the saved legacy identity.
      if (live.location.agentId !== restoredAgent.id) workspaceNavigationState.navigate(owner, restoredLocation);
      setWorkspaceRestoreTarget(null);
    } else if (hasLoadedAgents && boxRuntime != null && !deferImportSelection) {
      workspaceNavigationState.navigate(owner, { page: "home", agentId: "" });
      setWorkspaceRouteState("home");
      setWorkspaceRestoreTarget(null);
    }
  }, [agents, boxRuntime, deferImportSelection, hasLoadedAgents, selectionStore, workspaceNavigationState, workspaceRestoreTarget]);
  useEffect(() => {
    if (workspaceRoute != null || workspaceRestoreTarget != null || !activeAgent || activeAgent.isHidden) return;
    const live = workspaceNavigationState.get();
    if (live.owner.accountKey !== workspaceNavigationOwner.accountKey || live.owner.generation !== workspaceNavigationOwner.generation
      || live.location.page === null && live.location.agentId === activeAgent.id) return;
    workspaceNavigationState.navigate(workspaceNavigationOwner, { page: null, agentId: activeAgent.id });
  }, [activeAgent, workspaceNavigationOwner, workspaceNavigationState, workspaceRestoreTarget, workspaceRoute]);
  const unconfirmedCloudNonces = boxRuntime === "e2b" ? praxaUnconfirmedClientNonces(activeAgent?.raw.unconfirmedClientNonces) : [];
  const exportChat = exportTarget?.accountIdentity === paletteAccountIdentity ? agents.find((agent) => agent.id === exportTarget.agentId) : undefined;
  const conversationOutlineAgent = conversationOutlineAgentId == null
    ? null
    : agents.find((agent) => agent.id === conversationOutlineAgentId) ?? null;
  const asyncTasksAgent = asyncTasksAgentId == null
    ? null
    : agents.find((agent) => agent.id === asyncTasksAgentId) ?? null;
  const conversationOutlineSubagents = useMemo(
    () => projectConversationOutlineSubagents(conversationOutlineAgent?.raw.subagents),
    [conversationOutlineAgent?.raw]
  );
  const closeConversationOutline = useCallback(() => {
    setConversationOutlineAgentId(null);
    const target = conversationOutlineReturnFocusRef.current;
    conversationOutlineReturnFocusRef.current = null;
    if (target?.isConnected) target.focus();
    else if (typeof document !== "undefined") document.querySelector<HTMLButtonElement>('.sand-chat-header__actions-button:not(:disabled), .cw-sidebar-heading-actions button:not(:disabled), .cw-sidebar-new')?.focus({ preventScroll: true });
  }, []);
  const openConversationOutline = useCallback((agentId: string) => {
    if (!agentsRef.current.some((agent) => agent.id === agentId)) return;
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) conversationOutlineReturnFocusRef.current = document.activeElement;
    setOverlay(null);
    setGroupInfoPaneOpen(false);
    setAgentSettingsOpen(false);
    setRoutinesInfoPaneOpen(false);
    setRoutinesAutomationId(null);
    setChannelsInfoPaneOpen(false);
    setComputerInfoOpen(false);
    setManageSharedRoomId(null);
    setConversationOutlineAgentId(agentId);
  }, []);
  const closeAsyncTasks = useCallback(() => {
    setAsyncTasksAgentId(null);
    const target = asyncTasksReturnFocusRef.current;
    asyncTasksReturnFocusRef.current = null;
    if (target?.isConnected) target.focus();
  }, []);
  const openAsyncTasks = useCallback((agentId: string) => {
    if (accountRef.current?.kind !== "logged-in" || accountRef.current.isAnysphereUser !== true) return;
    if (!agentsRef.current.some((agent) => agent.id === agentId)) return;
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) asyncTasksReturnFocusRef.current = document.activeElement;
    setOverlay(null);
    setCommandPaletteOpen(false);
    setFindInChatOpen(false);
    setGroupInfoPaneOpen(false);
    setAgentSettingsOpen(false);
    setRoutinesInfoPaneOpen(false);
    setRoutinesAutomationId(null);
    setChannelsInfoPaneOpen(false);
    setComputerInfoOpen(false);
    setManageSharedRoomId(null);
    setAsyncTasksAgentId(agentId);
  }, []);
  const sharedRoomId = activeAgent?.remoteRoom?.roomId ?? activeAgent?.sharedRoomId ?? null;
  const sharedRoomAgents = useMemo<readonly SharedRoomAgent[]>(() => agents
    .map((agent) => projectSharedRoomAgent({
      ...agent.raw,
      id: agent.id,
      name: agent.name,
      isGroup: agent.isGroup
    }))
    .filter((agent): agent is SharedRoomAgent => agent != null), [agents]);
  const sharedRoomAccountGeneration = groupMembersRoot.roster.getAccountGeneration();
  const sharedRoomContext = useMemo<SharedRoomContext | null>(() => {
    if (account?.kind !== "logged-in" || activeAgent == null || sharedRoomId == null || (activeAgent.isGroup && activeAgent.raw.isSharedRoom !== true && activeAgent.remoteRoom == null)) return null;
    return {
      roomId: sharedRoomId,
      agentId: activeAgent.id,
      accountGeneration: sharedRoomAccountGeneration,
      agents: sharedRoomAgents
    };
  }, [account?.kind, activeAgent, sharedRoomAccountGeneration, sharedRoomAgents, sharedRoomId]);
  useEffect(() => {
    sharedRoomProvider?.setContext(sharedRoomContext);
  }, [sharedRoomContext, sharedRoomProvider]);
  const agentSettingsController = useMemo(() => {
    if (activeAgent == null) return null;
    const initialAgent = projectAgentSettingsAgent({
      ...activeAgent.raw,
      id: activeAgent.id,
      name: activeAgent.name,
      description: activeAgent.description ?? "",
      isGroup: activeAgent.isGroup,
      notifyOnUpdatesEnabled: activeAgent.raw.notifyOnUpdatesEnabled === true
    });
    if (initialAgent == null) return null;
    return createAgentSettingsController({
      updateAgent: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for updateAgent")) : client.call("updateAgent", args),
      setAgentNotifyOnUpdates: (args) => client == null ? Promise.reject(new Error("coordinator is unavailable for setAgentNotifyOnUpdates")) : client.call("setAgentNotifyOnUpdates", args),
      subscribe: (listener) => {
        if (client == null) return { dispose() {} };
        const stopAgents = client.subscribe("agents", (value) => listener.agents?.(value));
        const stopUpsert = client.subscribe("agent-upserted", (value) => listener["agent-upserted"]?.(value));
        return { dispose() { stopAgents(); stopUpsert(); } };
      }
    }, initialAgent);
  }, [activeAgent?.id, client, paletteAccountIdentity]);
  const agentSettingsSnapshot = useSyncExternalStore(
    agentSettingsController?.subscribe ?? emptyAgentSettingsSubscribe,
    agentSettingsController?.getSnapshot ?? readEmptyAgentSettingsSnapshot,
    agentSettingsController?.getSnapshot ?? readEmptyAgentSettingsSnapshot
  );
  const routedLearningAccountGeneration = accountScopeGenerationRef.current;
  const routedLearningSelectionGeneration = openAgentRequestGenerationRef.current;
  const routedLearningController = useMemo(() => {
    if (client == null || activeAgent == null || activeAgent.isGroup || account?.kind !== "logged-in" || transport !== "connected") return null;
    const id = activeAgent.id;
    const accountKey = account.authId ?? account.email ?? "account";
    const accountGeneration = routedLearningAccountGeneration;
    const selectionGeneration = routedLearningSelectionGeneration;
    return createRoutedLearningController({
      id,
      source: {
        getState: (args) => client.call("getRoutedLearningState", args),
        mutate: (args) => client.call("mutateRoutedLearning", args),
        subscribeTransport: (listener) => client.subscribeTransport(listener)
      },
      isCurrent: () => activeAgentIdRef.current === id
        && accountScopeGenerationRef.current === accountGeneration
        && openAgentRequestGenerationRef.current === selectionGeneration
        && accountRef.current?.kind === "logged-in"
        && (accountRef.current.authId ?? accountRef.current.email ?? "account") === accountKey
        && transportRef.current === "connected"
    });
  }, [account?.kind, activeAgent?.id, activeAgent?.isGroup, client, paletteAccountIdentity, routedLearningAccountGeneration, routedLearningSelectionGeneration, transport]);
  const agentChannelsController = useMemo(() => {
    if (activeAgent == null || activeAgent.isGroup || client == null || account?.kind !== "logged-in") return null;
    return createAgentInfoChannelsController({
      getAgentChannels: (args) => client.call("getAgentChannels", args),
      connectChannel: (args) => client.call("connectChannel", args),
      disconnectChannel: (args) => client.call("disconnectChannel", args),
      refreshChannel: (args) => client.call("refreshChannel", args)
    }, activeAgent.id);
  }, [account?.kind, activeAgent?.id, client, paletteAccountIdentity]);
  const sidebarLayout = useSyncExternalStore(uiLayoutStore.sidebarLayout.subscribe, uiLayoutStore.sidebarLayout.get, uiLayoutStore.sidebarLayout.get);
  const [workspaceSidebarContainer, setWorkspaceSidebarContainer] = useState<HTMLDivElement | null>(null);
  // Codex measures its rail separately from the contextual panel. Give this
  // layout its own preference so the old single-column width cannot distort it.
  const [codexSidebarWidth, setCodexSidebarWidth] = useState<number>(WORKSPACE_SIDEBAR_WIDTH.default);
  useEffect(() => {
    let cancelled = false;
    void bridge.agent.clientPersistence.read("sand.codex.workspace.sidebar.width").then((stored) => {
      const width = Number(stored);
      if (!cancelled && stored != null && Number.isFinite(width)) setCodexSidebarWidth(Math.max(WORKSPACE_SIDEBAR_WIDTH.minimum, Math.min(WORKSPACE_SIDEBAR_WIDTH.maximum, width)));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [bridge]);
  const [sidebarResizePreview, setSidebarResizePreview] = useState<SidebarLayoutState | null>(null);
  const sidebarResizePreviewRef = useRef<SidebarLayoutState | null>(null);
  const resizeSidebar = useCallback((expandedWidth: number) => {
    const base = sidebarResizePreviewRef.current ?? uiLayoutStore.sidebarLayout.get();
    const next = {
      ...base,
      expandedWidth: Math.max(WORKSPACE_SIDEBAR_WIDTH.minimum, Math.min(WORKSPACE_SIDEBAR_WIDTH.maximum, expandedWidth))
    };
    sidebarResizePreviewRef.current = next;
    setSidebarResizePreview(next);
    setCodexSidebarWidth(next.expandedWidth);
  }, [uiLayoutStore]);
  const finishSidebarResize = useCallback(() => {
    const pending = sidebarResizePreviewRef.current;
    sidebarResizePreviewRef.current = null;
    setSidebarResizePreview(null);
    if (pending != null) {
      uiLayoutStore.setSidebarLayout(pending);
      void bridge.agent.clientPersistence.write("sand.codex.workspace.sidebar.width", String(pending.expandedWidth)).catch(() => undefined);
    }
  }, [bridge, uiLayoutStore]);
  const renderedSidebarLayout = { ...(sidebarResizePreview ?? sidebarLayout), expandedWidth: codexSidebarWidth };
  const activeDraftSnapshotStore = useMemo(
    () => composerDraftStore.snapshotsFor(activeAgentId),
    [activeAgentId, composerDraftStore]
  );
  const transcriptPaginationSnapshot = useSyncExternalStore(
    transcriptPaginationController.subscribe,
    transcriptPaginationController.getSnapshot,
    transcriptPaginationController.getSnapshot
  );
  useEffect(() => {
    transcriptPaginationController.setScope(transcriptAccountSlot, activeAgentId.length > 0 ? activeAgentId : null);
  }, [activeAgentId, transcriptAccountSlot, transcriptPaginationController]);
  useEffect(() => {
    replyThreadController.setScope({ accountSlot: transcriptAccountSlot, agentId: activeAgentId.length > 0 ? activeAgentId : null });
  }, [activeAgentId, replyThreadController, transcriptAccountSlot]);
  const bindMainTranscriptViewport = useCallback((viewport: HTMLDivElement | null, previous: HTMLDivElement | null) => {
    // A late unmount of the previous presentation cannot clear its replacement.
    if (viewport == null && mainTranscriptViewportRef.current !== previous) return;
    mainTranscriptViewportRef.current = viewport;
    transcriptPaginationController.bindViewport(viewport);
    praxaSendLatency.bindViewport(viewport, previous);
    setFindTranscriptContainer(viewport);
  }, [praxaSendLatency, transcriptPaginationController]);
  useLayoutEffect(() => {
    transcriptPaginationController.onEntriesCommitted();
  }, [transcriptPaginationController, transcriptPaginationSnapshot.entries]);
  const accessRosterSnapshot = useSyncExternalStore(
    accessRosterStore?.subscribe ?? emptyAccessRosterSubscribe,
    accessRosterStore?.get ?? readEmptyAccessRosterSnapshot,
    accessRosterStore?.get ?? readEmptyAccessRosterSnapshot
  );
  const subscribeRebuildStores = useCallback((listener: () => void) => {
    const notify = () => {
      rebuildRevisionRef.current += 1;
      listener();
    };
    const stops = [rebuildMigrationStore, rebuildBoxStore, rebuildTransportStore]
      .filter((store): store is NonNullable<typeof store> => store != null)
      .map((store) => store.subscribe(notify));
    return () => { for (const stop of stops) stop(); };
  }, [rebuildBoxStore, rebuildMigrationStore, rebuildTransportStore]);
  const readRebuildRevision = useCallback(() => rebuildRevisionRef.current, []);
  const rebuildRevision = useSyncExternalStore(subscribeRebuildStores, readRebuildRevision, readRebuildRevision);
  const callPluginSkillCoordinator = useCallback(async (method: string, args?: unknown) => {
    const current = () => client != null && transcriptAccountSlot != null
      && workspaceOwner.current.accountKey === transcriptAccountSlot && workspaceOwner.current.mode === boxRuntime
      && accountScopeGenerationRef.current === workspaceAccountGeneration;
    if (!current()) throw new Error("The chat's skill account changed. Open its reference again.");
    const value = await client!.call(method, args);
    if (!current()) throw new Error("The chat's skill account changed. Open its reference again.");
    return value;
  }, [boxRuntime, client, transcriptAccountSlot, workspaceAccountGeneration]);
  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L137278
  const pluginPrivateSkillSource = useMemo(
    () => client == null ? undefined : {
      getAgentWorkflows: (id: string) => callPluginSkillCoordinator("getAgentWorkflows", { id }),
      deleteAgentWorkflow: (id: string, workflowId: string) => callPluginSkillCoordinator("deleteAgentWorkflow", { id, workflowId }),
      updateAgentWorkflow: (id: string, workflowId: string, spec: unknown) => callPluginSkillCoordinator("updateAgentWorkflow", { id, workflowId, spec }),
      getSkillPublishTargets: () => callPluginSkillCoordinator("getSkillPublishTargets"),
      publishSkill: (workflowId: string, teamId: string) => callPluginSkillCoordinator("publishSkill", { workflowId, teamId }),
      resyncPublishedSkill: (workflowId: string) => callPluginSkillCoordinator("resyncPublishedSkill", { workflowId }),
      unpublishSkill: (workflowId: string) => callPluginSkillCoordinator("unpublishSkill", { workflowId })
    },
    [callPluginSkillCoordinator, client]
  );
  const privateSkillEnableSource = useMemo(
    () => client == null ? undefined : {
      setAgentWorkflowEnabled: (id: string, workflowId: string, isEnabled: boolean) => callPluginSkillCoordinator("setAgentWorkflowEnabled", { id, workflowId, isEnabled })
    },
    [callPluginSkillCoordinator, client]
  );
  const visibleAgents = useMemo(() => {
    const pinned = new Set(pinnedAgentIds);
    return agents.filter((agent) => !agent.isHidden).map((agent) => ({ ...agent, isPinned: pinned.has(agent.id) }));
  }, [agents, pinnedAgentIds]);
  const pinnedAccountKey = account?.kind === "logged-in" ? account.authId ?? account.email ?? "account" : account?.kind ?? "unknown";
  const settingsNoticeSurface = overlay === "settings" || overlay === "plugins" ? overlay : "none";
  const settingsNoticeScope = `${pinnedAccountKey}:${account?.kind ?? "unknown"}:${settingsNoticeSurface}`;
  const settingsNoticeScopeRef = useRef({ scope: settingsNoticeScope, generation: 0 });
  if (settingsNoticeScopeRef.current.scope !== settingsNoticeScope) {
    settingsNoticeScopeRef.current = {
      scope: settingsNoticeScope,
      generation: settingsNoticeScopeRef.current.generation + 1
    };
  }
  const settingsNoticeGeneration = settingsNoticeScopeRef.current.generation;
  const publishSettingsNotice = useCallback((event: import("./settings-notice-controller").RootSettingsNoticeEvent) => {
    if (settingsNoticeScopeRef.current.generation !== settingsNoticeGeneration) return;
    settingsNoticeController.publish(event);
  }, [settingsNoticeController, settingsNoticeGeneration]);
  useEffect(() => {
    settingsNoticeController.reset();
  }, [settingsNoticeController, settingsNoticeScope]);
  const editorProviders = useMemo(() => {
    const providers = editorSuggestionAdapter == null ? {} : {
      ...editorSuggestionAdapter.providers,
      mention: editorSuggestionAdapter.providers.mention == null
        ? undefined
        : {
            ...editorSuggestionAdapter.providers.mention,
            getMcpReferences: () => editorMcpReferenceProvider.getRows()
          }
    };
    return {
      ...providers,
      context: client == null || editorSuggestionAdapter == null ? undefined : createComposerContextProvider({
        suggestions: editorSuggestionAdapter.controller,
        apps: editorMcpReferenceProvider,
        isAvailable: () => accountRef.current?.kind === "logged-in" && transportRef.current === "connected",
        getAccountKey: () => accountRef.current?.kind === "logged-in" ? accountRef.current.authId ?? accountRef.current.email ?? "account" : null,
        isFileSearchAvailable: () => fileProvider != null && fileProvider.getSnapshot().status !== "unavailable",
        searchMedia: (query, limit) => client.call("searchMedia", { query, limit }),
        sources: localWorkspace.sources,
      }),
      prReference: { getCandidates: () => editorPrReferenceProvider.getCandidates() }
    };
  }, [client, editorMcpReferenceProvider, editorPrReferenceProvider, editorSuggestionAdapter, fileProvider, localWorkspace]);
  const createSideEditorProviderOwner = useCallback(() => {
    if (client == null || transcriptAccountSlot == null) return null;
    const current = () => workspaceOwner.current.accountKey === transcriptAccountSlot && workspaceOwner.current.mode === boxRuntime
      && accountScopeGenerationRef.current === workspaceAccountGeneration;
    const read = async <T,>(work: () => Promise<T>): Promise<T> => {
      if (!current()) throw new Error("The side chat's account changed.");
      const value = await work();
      if (!current()) throw new Error("The side chat's account changed.");
      return value;
    };
    return createScopedComposerProviderOwner({
      source: {
        listAgents: options => read(() => client.call("listAgents", undefined, options?.signal instanceof AbortSignal ? { signal: options.signal } : undefined)),
        getAgentWorkflows: (args, options) => read(() => client.call("getAgentWorkflows", args, options?.signal instanceof AbortSignal ? { signal: options.signal } : undefined)),
      },
      apps: {
        list: () => read(() => bridge.mcp.list()),
        catalog: () => read(() => bridge.mcp.catalog()),
        onAuthCompleted: listener => bridge.mcp.onAuthCompleted(listener),
        connectionIcon: toolkit => connectorLogoSources(toolkit)[0],
        ...(boxRuntime === "e2b" ? { connections: (scope: { accountKey: string | null; agentId: string | null }) => {
          if (scope.accountKey !== transcriptAccountSlot || !scope.agentId) return Promise.reject(new Error("Choose a connected chat before adding an app."));
          return read(() => client.call("getPraxaConnections", { agentId: scope.agentId })) as Promise<import("../../../source/shared/praxa-connections").PraxaConnectionSnapshot>;
        } } : {}),
      },
      catalogStore: emojiCatalogStore,
      recents: sidebarCollapseStore,
      sources: localWorkspace.sources,
      isFileSearchAvailable: () => current() && fileProvider != null && fileProvider.getSnapshot().status !== "unavailable",
      searchMedia: (query, limit) => read(() => client.call("searchMedia", { query, limit })),
    });
  }, [boxRuntime, bridge, client, emojiCatalogStore, fileProvider, localWorkspace, sidebarCollapseStore, transcriptAccountSlot, workspaceAccountGeneration]);
  useEffect(() => {
    if (editorSuggestionAdapter == null) return;
    const scopedAgentId = activeAgentId.length > 0 ? activeAgentId : null;
    editorSuggestionAdapter.setScope({ accountKey: transcriptAccountSlot, agentId: scopedAgentId });
    if (transport === "connected" && transcriptAccountSlot != null) {
      void editorSuggestionAdapter.refresh();
    }
  }, [activeAgentId, editorSuggestionAdapter, transcriptAccountSlot, transport, isChatBrowserMode]);
  useEffect(() => {
    const scopedAgentId = activeAgentId.length > 0 ? activeAgentId : null;
    editorMcpReferenceProvider.setScope({ accountKey: transcriptAccountSlot, agentId: scopedAgentId });
    if (transport === "connected" && transcriptAccountSlot != null) {
      void editorMcpReferenceProvider.refresh();
    } else if (transport !== "connected") {
      editorMcpReferenceProvider.noteReconnect();
    }
  }, [activeAgentId, editorMcpReferenceProvider, transcriptAccountSlot, transport]);
  const pluginAuthAccountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
  const pluginAuthSnapshot = useSyncExternalStore(
    pluginAuthAdapter.subscribe,
    pluginAuthAdapter.getSnapshot,
    pluginAuthAdapter.getSnapshot
  );
  useEffect(() => {
    pluginAuthAdapter.setScope({
      accountKey: pluginAuthAccountSlot,
      agents: agents.map((agent) => ({
        id: agent.id,
        ...(typeof agent.raw.purpose === "string" ? { purpose: agent.raw.purpose } : {})
      })),
      isRosterComplete: hasLoadedAgents
    });
  }, [agents, hasLoadedAgents, pluginAuthAccountSlot, pluginAuthAdapter]);
  useEffect(() => {
    if (pluginAuthAccountSlot == null || overlay !== "plugins" || transport !== "connected") return;
    void pluginAuthAdapter.refresh().catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
  }, [overlay, pluginAuthAccountSlot, pluginAuthAdapter, transport]);
  useEffect(() => {
    if (pluginAuthAccountSlot == null) return;
    return bridge.mcp.onAuthCompleted(() => {
      void pluginAuthAdapter.refresh().catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
    });
  }, [bridge, pluginAuthAccountSlot, pluginAuthAdapter]);
  const openPluginAuthAgent = useCallback(() => {
    const controller = pluginAuthAdapter.getSnapshot().controller;
    if (controller == null) return;
    void controller.fix().catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
  }, [pluginAuthAdapter]);
  const pluginAuthBanner = pluginAuthSnapshot.status === "ready" && pluginAuthSnapshot.plugin != null && pluginAuthSnapshot.plugin.authBlocked.length > 0
    ? {
      authBlocked: pluginAuthSnapshot.plugin.authBlocked,
      isLaunching: pluginAuthSnapshot.plugin.isLaunching,
      onFix: openPluginAuthAgent
    }
    : undefined;
  const avatarEditorSnapshot = useSyncExternalStore(
    avatarEditorAdapter.subscribe,
    avatarEditorAdapter.getSnapshot,
    avatarEditorAdapter.getSnapshot
  );
  const avatarEditorReady = account?.kind === "logged-in"
    && activeAgent != null
    && !activeAgent.isGroup
    && avatarEditorSnapshot.status === "ready"
    && avatarEditorSnapshot.controller != null;
  useEffect(() => {
    avatarEditorAdapter.setScope({
      accountKey: account?.kind === "logged-in" ? pinnedAccountKey : null,
      agent: client == null || activeAgent == null ? null : {
        id: activeAgent.id,
        isGroup: activeAgent.isGroup,
        avatarDataUrl: activeAgent.avatarDataUrl,
        avatarShape: activeAgent.avatarShape,
        avatarColor: activeAgent.avatarColor
      }
    });
    setAvatarEditorOpen(false);
  }, [account?.kind, activeAgent?.avatarColor, activeAgent?.avatarDataUrl, activeAgent?.avatarShape, activeAgent?.id, activeAgent?.isGroup, avatarEditorAdapter, client, pinnedAccountKey]);
  const asyncTasksAccountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
  useEffect(() => {
    if (asyncTasksProvider == null || client == null || asyncTasksAccountSlot == null) {
      asyncTasksProvider?.reset();
      return;
    }
    let active = true;
    let wasConnected = transport === "connected";
    asyncTasksProvider.reset();
    if (wasConnected) asyncTasksProvider.connect();
    const stopTransport = client.subscribeTransport((state) => {
      if (!active) return;
      if (state === "connected") {
        if (wasConnected) asyncTasksProvider.noteReconnect();
        else asyncTasksProvider.connect();
        wasConnected = true;
      } else {
        wasConnected = false;
        asyncTasksProvider.reset();
      }
    });
    const stopEvents = client.subscribe("async-tasks", (value) => {
      if (active) asyncTasksProvider.ingestAsyncTasksEvent(value);
    });
    return () => {
      active = false;
      stopTransport();
      stopEvents();
      asyncTasksProvider.reset();
    };
  }, [asyncTasksAccountSlot, asyncTasksProvider, client, transport]);
  useEffect(() => {
    conversationOutlineProvider.setAccount(account?.kind === "logged-in" ? pinnedAccountKey : null);
    subagentRosterProvider.setAccount(account?.kind === "logged-in" ? pinnedAccountKey : null);
    setConversationOutlineAgentId(null);
  }, [account?.kind, conversationOutlineProvider, subagentRosterProvider, pinnedAccountKey]);
  useEffect(() => {
    setAsyncTasksAgentId(null);
    asyncTasksReturnFocusRef.current = null;
  }, [activeAgentId, asyncTasksAccountSlot]);
  useEffect(() => {
    if (asyncTasksAgentId == null || agents.some((agent) => agent.id === asyncTasksAgentId)) return;
    setAsyncTasksAgentId(null);
    asyncTasksReturnFocusRef.current = null;
  }, [agents, asyncTasksAgentId]);
  const hiddenChatsAccountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
  useEffect(() => {
    hiddenChatsMutationController.setScope(hiddenChatsAccountSlot, activeAgentId.length > 0 ? activeAgentId : null);
  }, [activeAgentId, hiddenChatsAccountSlot, hiddenChatsMutationController]);
  useEffect(() => {
    hiddenChatsMutationController.ingestAgents(agents);
  }, [agents, hiddenChatsMutationController]);
  useEffect(() => {
    if (transport === "connected") hiddenChatsMutationController.noteReconnect();
  }, [hiddenChatsMutationController, transport]);
  const [teachRecordingFeatureEnabled, setTeachRecordingFeatureEnabled] = useState(
    () => teachRecordingFeatureGate(bridge.experiments.initialSnapshot)
  );
  useEffect(() => bridge.experiments.onChanged((snapshot) => setTeachRecordingFeatureEnabled(teachRecordingFeatureGate(snapshot))), [bridge]);
  const [teachRecordingStore] = useState(() => client == null ? null : createTeachRecordingStore({
    source: {
      getTeachRecordingStatus: () => client.call("getTeachRecordingStatus").then(requireTeachRecordingStatus),
      startTeachRecording: (input) => client.call("startTeachRecording", input).then(requireTeachRecordingStatus),
      stopTeachRecording: (input) => client.call("stopTeachRecording", input).then(requireTeachRecordingStatus)
    },
    clock: { now: () => Date.now() },
    pollingPolicy: createTeachRecordingPollingPolicy
  }));
  const teachRecordingAgentId = activeAgent == null || activeAgent.isGroup ? null : activeAgent.id;
  const teachRecordingAccountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
  const teachRecordingLifecycleGenerationRef = useRef(0);
  useEffect(() => {
    if (teachRecordingStore == null) return;
    const generation = ++teachRecordingLifecycleGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (teachRecordingLifecycleGenerationRef.current === generation) teachRecordingStore.dispose();
      });
    };
  }, [teachRecordingStore]);
  useEffect(() => {
    if (teachRecordingStore == null) return;
    teachRecordingStore.reset();
    if (teachRecordingAccountSlot != null && teachRecordingAgentId != null && transport === "connected") teachRecordingStore.connect();
  }, [teachRecordingAccountSlot, teachRecordingAgentId, teachRecordingStore, transport]);
  useEffect(() => {
    if (teachRecordingStore == null || client == null) return;
    return client.subscribeTransport((state) => {
      if (state === "connected" && teachRecordingAccountSlot != null && teachRecordingAgentId != null) teachRecordingStore.noteReconnect();
      else if (state === "down") teachRecordingStore.reset();
    });
  }, [client, teachRecordingAccountSlot, teachRecordingAgentId, teachRecordingStore]);
  const acknowledgementAccountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
  useEffect(() => {
    acknowledgementScopeRef.current = { accountSlot: acknowledgementAccountSlot, agentId: activeAgentId.length > 0 ? activeAgentId : null };
    acknowledgementController.setScope(acknowledgementAccountSlot, activeAgentId.length > 0 ? activeAgentId : null);
  }, [acknowledgementAccountSlot, acknowledgementController, activeAgentId]);
  useEffect(() => {
    sendJournalApprovalLifecycle.reset();
  }, [acknowledgementAccountSlot, activeAgentId, sendJournalApprovalLifecycle]);
  const approvalClearSnapshot = useSyncExternalStore(
    sendJournalApprovalLifecycle.subscribe,
    sendJournalApprovalLifecycle.getApprovalClearSnapshot,
    sendJournalApprovalLifecycle.getApprovalClearSnapshot
  );
  useEffect(() => {
    if (approvalClearSnapshot.status === "failed") setNotice(String(approvalClearSnapshot.failure));
  }, [approvalClearSnapshot]);
  const sidebarSectionRecords = useSyncExternalStore(sidebarSectionsStore.subscribe, sidebarSectionsStore.get, sidebarSectionsStore.get);
  const namedAgents = useMemo(() => visibleAgents.filter(isPraxaAgent), [visibleAgents]);
  const homeProjects = useMemo(() => namedAgents.map((agent) => ({ id: agent.id, name: agent.name })), [namedAgents]);
  useEffect(() => {
    if (hasLoadedAgents && homeProjectId != null && !homeProjects.some((project) => project.id === homeProjectId)) setHomeProjectId(null);
  }, [homeProjectId, homeProjects, hasLoadedAgents]);
  const sidebarSectionsWriteFailure = useSyncExternalStore(sidebarSectionsStore.subscribe, sidebarSectionsStore.getWriteFailure, sidebarSectionsStore.getWriteFailure);
  const collapsedSectionIds = useSyncExternalStore(sidebarCollapseStore.subscribe, sidebarCollapseStore.getCollapsedSectionIds, sidebarCollapseStore.getCollapsedSectionIds);
  const sidebarSections = useMemo(() => sidebarSectionRecords?.map((section) => ({ ...section, isCollapsed: collapsedSectionIds.includes(section.id) })) ?? null, [collapsedSectionIds, sidebarSectionRecords]);
  const projectedSidebarSections = useMemo(() => {
    if (sidebarSections == null || sidebarSections.length === 0) return undefined;
    // Older profiles store only named sections; keep every unassigned chat visible.
    const sections = sidebarSections.some((section) => section.id === SIDEBAR_SYNTHETIC_SECTION_ID)
      ? sidebarSections
      : [...sidebarSections, { id: SIDEBAR_SYNTHETIC_SECTION_ID, name: "Chats", agentIds: [], isCollapsed: false }];
    return projectSidebarSections({ agents: visibleAgents, pinnedIds: pinnedAgentIds, sections });
  }, [pinnedAgentIds, sidebarSections, visibleAgents]);

  useEffect(() => {
    if (sidebarSectionsWriteFailure != null) setNotice(sidebarSectionsWriteFailure.code);
  }, [sidebarSectionsWriteFailure]);
  const hiddenAgents = useMemo(() => agents.filter((agent) => agent.isHidden), [agents]);
  const orgChartAgents = useMemo(() => agents.filter(isPraxaAgent).map((agent) => ({ ...agent, isRunning: agent.isRunning === true })), [agents]);
  const [orgChartSelection, setOrgChartSelection] = useState<{ accountKey: string; generation: number; agentId: string } | null>(null);
  const orgChartSelectedAgentId = orgChartSelection?.accountKey === transcriptAccountSlot
    && orgChartSelection.generation === workspaceAccountGeneration
    && orgChartAgents.some(agent => agent.id === orgChartSelection.agentId) ? orgChartSelection.agentId : null;
  const isCurrentOrgChartAgent = useCallback((agentId: string) => transcriptAccountSlot != null
    && workspaceOwner.current.accountKey === transcriptAccountSlot
    && accountScopeGenerationRef.current === workspaceAccountGeneration
    && agentsRef.current.some(agent => agent.id === agentId && isPraxaAgent(agent)), [transcriptAccountSlot, workspaceAccountGeneration]);
  const selectOrgChartAgent = useCallback((agentId: string | null) => {
    if (transcriptAccountSlot == null || workspaceOwner.current.accountKey !== transcriptAccountSlot
      || accountScopeGenerationRef.current !== workspaceAccountGeneration || agentId != null && !isCurrentOrgChartAgent(agentId)) return;
    setOrgChartSelection(agentId == null ? null : { accountKey: transcriptAccountSlot, generation: workspaceAccountGeneration, agentId });
  }, [isCurrentOrgChartAgent, transcriptAccountSlot, workspaceAccountGeneration]);
  useEffect(() => {
    setOrgChartSelection(current => current == null || current.accountKey === transcriptAccountSlot
      && current.generation === workspaceAccountGeneration && orgChartAgents.some(agent => agent.id === current.agentId) ? current : null);
  }, [orgChartAgents, transcriptAccountSlot, workspaceAccountGeneration]);
  const liveEntries = activeAgent == null ? EMPTY_ENTRIES : entriesByAgent[activeAgent.id] ?? EMPTY_ENTRIES;
  const entries = useMemo(
    () => transcriptPaginationSnapshot.agentId === activeAgentId && transcriptPaginationSnapshot.accountSlot === transcriptAccountSlot
      ? mergeOlderTranscriptEntries(liveEntries, transcriptPaginationSnapshot.entries)
      : liveEntries,
    [activeAgentId, liveEntries, transcriptAccountSlot, transcriptPaginationSnapshot.accountSlot, transcriptPaginationSnapshot.agentId, transcriptPaginationSnapshot.entries]
  );
  const isComposerSubmitting = liveEntries.some(entry => entry.kind === "message" && entry.role === "user"
    && entry.clientNonce != null && entry.delivery === "pending");
  const { messageEditing: mainMessageEditing, isSubmitting: isEditingUserMessage } = useSentMessageEditing({
    scopeKey: JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, boxRuntime]),
    agentId: activeAgentId, client, entries, providers: editorProviders,
    enabled: account?.kind === "logged-in" && boxRuntime !== "e2b" && workspaceRoute == null && !isChatBrowserMode
      && transport === "connected" && activeAgent != null && !activeAgent.isGroup && !activeAgent.isRunning
      && !busy && !isComposerSubmitting,
  });
  const mainTranscriptViewCommitted = useCallback((viewport: HTMLDivElement, committedEntries: readonly ConversationTranscriptEntry[]) => {
    if (mainTranscriptViewportRef.current === viewport) praxaSendLatency.rendered(activeAgentId, committedEntries, viewport);
  }, [activeAgentId, praxaSendLatency]);
  useEffect(() => {
    findInChatController.setScope(transcriptAccountSlot, activeAgentId.length > 0 ? activeAgentId : null);
    if (account?.kind !== "logged-in" || activeAgentId.length === 0) setFindInChatOpen(false);
  }, [account?.kind, activeAgentId, findInChatController, transcriptAccountSlot]);
  useEffect(() => {
    findInChatController.replaceEntries(entries);
  }, [entries, findInChatController]);
  useEffect(() => {
    const scopedAccountKey = account?.kind === "logged-in" && transport === "connected" ? transcriptAccountSlot : null;
    const scopedAgentId = scopedAccountKey == null || activeAgentId.length === 0 ? null : activeAgentId;
    editorPrReferenceProvider.setScope({ accountKey: scopedAccountKey, agentId: scopedAgentId });
    if (scopedAccountKey == null || scopedAgentId == null) {
      editorPrReferenceProvider.reset();
      return;
    }
    editorPrReferenceProvider.setEntries(entries);
  }, [account?.kind, activeAgentId, editorPrReferenceProvider, entries, transcriptAccountSlot, transport]);
  useEffect(() => {
    spreadsheetViewerProvider.reset();
    spreadsheetTriggerRef.current = null;
    setSpreadsheetViewerMount(null);
  }, [activeAgentId, spreadsheetViewerProvider, transcriptAccountSlot]);
  useEffect(() => {
    const transcript = findTranscriptContainer;
    if (transcript == null || account?.kind !== "logged-in" || activeAgentId.length === 0) return undefined;
    const attachmentsByPath = new Map<string, DraftAttachment>();
    for (const entry of entries) {
      for (const attachment of entry.kind === "message" ? entry.attachments ?? [] : []) attachmentsByPath.set(attachment.path, attachment);
    }
    const chips = [...transcript.querySelectorAll<HTMLElement>(".sand-file-attachment-chip")]
      .filter((chip) => chip.dataset.kind === "table");
    const cleanups = chips.map((chip) => {
      const attachment = attachmentsByPath.get(chip.title);
      const projection = attachment == null ? null : spreadsheetViewerProvider.project(attachment);
      if (attachment == null || projection == null) return () => {};
      const previousRole = chip.getAttribute("role");
      const previousTabIndex = chip.getAttribute("tabindex");
      const previousLabel = chip.getAttribute("aria-label");
      chip.setAttribute("aria-label", `Open ${projection.name}`);
      chip.setAttribute("role", "button");
      chip.tabIndex = 0;
      const open = () => {
        const mount = spreadsheetViewerProvider.mount(attachment);
        if (mount == null) return;
        spreadsheetTriggerRef.current = chip;
        setSpreadsheetViewerMount(mount);
      };
      const onClick = (event: MouseEvent) => {
        event.preventDefault();
        open();
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      };
      chip.addEventListener("click", onClick);
      chip.addEventListener("keydown", onKeyDown);
      return () => {
        chip.removeEventListener("click", onClick);
        chip.removeEventListener("keydown", onKeyDown);
        if (previousRole == null) chip.removeAttribute("role"); else chip.setAttribute("role", previousRole);
        if (previousTabIndex == null) chip.removeAttribute("tabindex"); else chip.setAttribute("tabindex", previousTabIndex);
        if (previousLabel == null) chip.removeAttribute("aria-label"); else chip.setAttribute("aria-label", previousLabel);
      };
    });
    return () => { for (const cleanup of cleanups) cleanup(); };
  }, [account?.kind, activeAgentId, entries, findTranscriptContainer, spreadsheetViewerProvider]);
  const closeFindInChat = useCallback(() => {
    setFindInChatOpen(false);
    const restoreFocus = () => findTranscriptContainer?.focus();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(restoreFocus);
    else restoreFocus();
  }, [findTranscriptContainer]);
  const closeSpreadsheetViewer = useCallback(() => {
    spreadsheetViewerMount?.close();
    setSpreadsheetViewerMount(null);
    const restoreFocus = () => spreadsheetTriggerRef.current?.focus();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(restoreFocus);
    else restoreFocus();
  }, [spreadsheetViewerMount]);
  const transcriptCardScope = useMemo(() => ({
    accountSlot: client == null ? null : transcriptAccountSlot,
    agentId: client == null || activeAgentId.length === 0 ? null : activeAgentId
  }), [activeAgentId, client, transcriptAccountSlot]);
  const createTranscriptCardAutoReviewApproval = useCallback((input: AutoReviewApprovalActionInput) => {
    const actions = createAutoReviewApprovalActions(input, {
      instructions: transcriptCardAutoReviewInstructions,
      resolver: {
        async resolveAutoReviewApproval(request) {
          try {
            if (client == null || transportRef.current !== "connected") throw new Error("Connect to Praxa before answering this approval request.");
            await client.call("resolveAutoReviewApproval", request);
            return "resolved";
          } catch (error) {
            if (error instanceof CoordinatorCallError && error.code === "auto-review/stale") return "stale";
            if (typeof error === "object" && error != null && "code" in error && error.code === "auto-review/stale") return "stale";
            throw error;
          }
        }
      }
    });
    transcriptCardAutoReviewActionsRef.current.add(actions);
    return actions;
  }, [client, transcriptCardAutoReviewInstructions]);
  const transcriptCardContract = useMemo(() => createTranscriptCardRootMountContract({
    scope: transcriptCardScope,
    registry: transcriptCardResolver,
    widgetInteractions: transcriptCardWidgetInteractions,
    cloudAgents: transcriptCardCloudAgents,
    leafProviders: {
      autoReviewApproval: createTranscriptCardAutoReviewApproval,
      approvalUnavailable: boxRuntime === "e2b" ? {
        autoReview: "This approval request is unavailable on the current computer.",
        localTool: "This approval request is unavailable on the current computer.",
      } : boxRuntime == null ? {
        autoReview: "Checking approval support for this computer.",
        localTool: "Checking approval support for this computer.",
      } : undefined,
      listenerIntegrations: transcriptCardListenerIntegrations,
      secretRequests: transcriptCardSecretRequests,
      attachments: transcriptCardAttachments,
      connectors: transcriptCardConnectors,
      urlCards: transcriptCardUrlCards,
      onOpenPullRequest: openTranscriptCardPullRequest
    }
  }), [boxRuntime, createTranscriptCardAutoReviewApproval, openTranscriptCardPullRequest, transcriptCardAttachments, transcriptCardCloudAgents, transcriptCardConnectors, transcriptCardListenerIntegrations, transcriptCardResolver, transcriptCardScope, transcriptCardSecretRequests, transcriptCardUrlCards, transcriptCardWidgetInteractions]);
  const transcriptCardEntries = useMemo(
    () => transcriptCardContract.projectEntries(entries),
    [entries, transcriptCardContract]
  );
  const pendingLocalToolPermission = useMemo<LocalToolPermissionRequest | null>(() => {
    if (account?.kind !== "logged-in" || transcriptAccountSlot == null) return null;
    const entry = transcriptCardEntries.find((candidate) => candidate.kind === "send-message"
      && candidate.message.type === "local-tool-permission"
      && candidate.message.ask.status === "pending"
      && typeof candidate.permissionScope === "string"
      && candidate.permissionScopeRevision != null
      && localToolPermissionScopeGate.accepts(candidate.permissionScope, candidate.permissionScopeRevision));
    if (entry != null && entry.message.type === "local-tool-permission") {
      return { entryId: entry.id, agentId: activeAgent?.id ?? null, ask: entry.message.ask };
    }
    // projectTranscriptEntry retains this shipped event as the legacy transcript
    // kind; keep the same first-pending ordering when that projection is active.
    const legacyEntry = entries.find((candidate): candidate is Extract<(typeof entries)[number], { kind: "local-tool-permission" }> => candidate.kind === "local-tool-permission"
      && candidate.ask.status === "pending"
      && candidate.permissionScope === transcriptAccountSlot
      && candidate.permissionScopeRevision != null
      && localToolPermissionScopeGate.accepts(candidate.permissionScope, candidate.permissionScopeRevision));
    return legacyEntry == null
      ? null
      : { entryId: legacyEntry.entryId, agentId: activeAgent?.id ?? legacyEntry.agentId, ask: legacyEntry.ask };
  }, [account?.kind, activeAgent?.id, entries, localToolPermissionScopeGate, transcriptAccountSlot, transcriptCardEntries]);
  const localToolPermissionDock = <MessageLinkContext.Provider value={url => bridge.openExternal(url)}><LocalToolPermissionDock
    scopeKey={JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration])}
    isEscapeTarget={true}
    unavailableReason={boxRuntime === "e2b" ? "This approval request is unavailable on the current computer." : boxRuntime == null ? "Checking approval support for this computer." : undefined}
    request={pendingLocalToolPermission}
    resolveLocalToolPermission={(input) => client == null
      ? Promise.reject(new Error("coordinator is unavailable for resolveLocalToolPermission"))
      : client.call("resolveLocalToolPermission", input)}
    store={localToolPermissionStore}
    transportState={transport === "connected" ? "connected" : "down"}
  /></MessageLinkContext.Provider>;
  const transcriptCardSecretEntries = useMemo(
    () => transcriptCardEntries.filter((entry): entry is SecretRequestEntry => entry.message.type === "secret-request"),
    [transcriptCardEntries]
  );
  useEffect(() => {
    transcriptCardWidgetInteractions.setScope(transcriptCardScope);
    transcriptCardCloudAgents.setScope(transcriptCardScope);
    transcriptCardWidgetInteractions.replaceEntries(transcriptCardEntries);
  }, [transcriptCardCloudAgents, transcriptCardEntries, transcriptCardScope, transcriptCardWidgetInteractions]);
  useEffect(() => {
    const actionScope = `${transcriptCardScope.accountSlot ?? ""}:${transcriptCardScope.agentId ?? ""}`;
    if (transcriptCardAutoReviewActionScopeRef.current != null && transcriptCardAutoReviewActionScopeRef.current !== actionScope) {
      for (const actions of transcriptCardAutoReviewActionsRef.current) actions.dispose();
      transcriptCardAutoReviewActionsRef.current.clear();
    }
    transcriptCardAutoReviewActionScopeRef.current = actionScope;
    transcriptCardListenerIntegrations?.setScope(transcriptCardScope);
    transcriptCardSecretRequests?.setScope(transcriptCardScope);
    transcriptCardUrlCards.reset();
    transcriptCardConnectors.close();
    if (account?.kind === "logged-in" && client != null) {
      if (transcriptCardListenerSubscriptionRef.current == null && transcriptCardListenerIntegrations != null) {
        transcriptCardListenerSubscriptionRef.current = transcriptCardListenerIntegrations.snapshots.subscribe(() => {});
      }
      transcriptCardConnectors.open();
    } else {
      transcriptCardListenerSubscriptionRef.current?.();
      transcriptCardListenerSubscriptionRef.current = null;
    }
  }, [account?.kind, client, transcriptCardConnectors, transcriptCardListenerIntegrations, transcriptCardSecretRequests, transcriptCardScope, transcriptCardUrlCards]);
  useEffect(() => {
    transcriptCardSecretRequests?.replaceEntries(transcriptCardSecretEntries);
  }, [transcriptCardSecretEntries, transcriptCardSecretRequests]);
  useEffect(() => {
    const generation = ++transcriptCardLifecycleGenerationRef.current;
    return () => {
      queueMicrotask(() => {
        if (transcriptCardLifecycleGenerationRef.current !== generation) return;
        transcriptCardWidgetInteractions.dispose();
        transcriptCardCloudAgents.dispose();
        transcriptCardListenerSubscriptionRef.current?.();
        transcriptCardListenerSubscriptionRef.current = null;
        transcriptCardListenerIntegrations?.dispose();
        transcriptCardSecretRequests?.dispose();
        transcriptCardConnectors.dispose();
        transcriptCardUrlCards.dispose();
        for (const actions of transcriptCardAutoReviewActionsRef.current) actions.dispose();
        transcriptCardAutoReviewActionsRef.current.clear();
      });
    };
  }, [transcriptCardCloudAgents, transcriptCardConnectors, transcriptCardListenerIntegrations, transcriptCardSecretRequests, transcriptCardUrlCards, transcriptCardWidgetInteractions]);
  useEffect(() => {
    if (client == null) return;
    return client.subscribeTransport((state) => {
      if (state !== "connected") return;
      transcriptCardListenerIntegrations?.noteReconnect();
      transcriptCardUrlCards.noteReconnect();
    });
  }, [client, transcriptCardListenerIntegrations, transcriptCardUrlCards]);
  useEffect(() => {
    replyThreadController.replaceEntries(entries);
  }, [entries, replyThreadController]);
  const transcriptCardInteractions = useMemo<TranscriptCardInteractionContext>(() => ({
    threadRootId: null,
    isReadOnly: activeAgent == null || activeAgent.isGroup,
    onReply: (entryId) => { replyThreadController.selectReply(entryId); },
    onThread: (entryId) => { replyThreadController.navigate(entryId); },
    getThreadSummary: () => null,
    openThread: (targetId) => { replyThreadController.navigate(targetId); },
    resolveEntry: (targetId) => {
      const entry = entries.find((candidate) => candidate.id === targetId);
      return entry != null && isTranscriptCardActionEntry(entry) ? entry : null;
    },
    scrollToEntry: (targetId) => {
      scrollToTranscriptEntry(targetId, transcriptHandleRef.current);
    },
    isEntryInScope: (targetId) => replyThreadController.resolve(targetId).isInScope,
  }), [activeAgent, entries, replyThreadController]);
  const loadOlderTranscript = useCallback(() => transcriptPaginationController.loadOlder(), [transcriptPaginationController]);
  const paletteLinks = useMemo(
    () => commandPaletteLinksFromConversation(commandPaletteOpen ? conversationLinkCandidates(entries) : []),
    [commandPaletteOpen, entries]
  );
  useEffect(() => {
    void linkMetadataProvider.setUrls(paletteLinks.map((link) => link.url));
  }, [linkMetadataProvider, paletteLinks]);
  const clearReplyTarget = useCallback(() => {
    replyThreadController.clearReply();
    const currentDraft = activeDraftSnapshotStore.get().draft;
    if (activeAgentId.length > 0 && currentDraft != null) {
      composerDraftStore.setDraft(activeAgentId, replyThreadController.clearReplyFromDraft(currentDraft));
    }
  }, [activeAgentId, activeDraftSnapshotStore, composerDraftStore, replyThreadController]);
  const replyTarget: ComposerReplyTarget | undefined = replySelection == null
    ? undefined
    : { targetId: replySelection.targetId, preview: replySelection.preview };
  const transcribeAudio = useCallback((audio: Uint8Array, mimeType: string, language?: string) => bridge.transcribeAudio(audio, mimeType, language), [bridge]);
  const resolveAttachmentMedia = useCallback((source: string) => workspaceAttachmentReadersRef.current.resolveAttachmentMedia(source), []);
  const computer = useComputerExperience({ activeAgentId: activeAgent?.isGroup === true ? null : activeAgent?.id ?? null, bridge, client });
  const teachRecordingComposition = useTeachRecordingComputerComposition({
    activeAgentId: teachRecordingAgentId,
    featureEnabled: teachRecordingFeatureEnabled,
    hasHandoff: computer.view.handoff != null || computer.monitors.some((monitor) => monitor.handoff != null),
    hasLiveStage: computer.monitors.length > 0 || computer.view.vncUrl != null,
    isFullscreen: computer.isOpen,
    onMinimize: computer.close,
    onRequestComposerFocus: () => document.querySelector<HTMLElement>(".sand-prompt-form textarea, .sand-prompt-form [contenteditable='true']")?.focus(),
    openTrigger: computer.openTrigger,
    platform: bridge.platform,
    recordingAgentName: activeAgent?.name,
    subjectLabel: activeAgent?.name ?? "",
    store: teachRecordingStore ?? EMPTY_TEACH_RECORDING_STORE
  });
  const activeComputerStatusSnapshots = useMemo(
    () => activeAgent == null || activeAgent.isGroup || computer.statusStore == null ? null : computer.statusStore.statusSnapshotsFor(activeAgent.id),
    [activeAgent, computer.statusStore]
  );
  const subscribeActiveComputerStatus = useCallback(
    (listener: () => void) => activeComputerStatusSnapshots?.subscribe(listener) ?? (() => {}),
    [activeComputerStatusSnapshots]
  );
  const readActiveComputerStatus = useCallback(
    () => readComputerStatusSnapshot(activeComputerStatusSnapshots),
    [activeComputerStatusSnapshots]
  );
  const activeComputerStatus = useSyncExternalStore(subscribeActiveComputerStatus, readActiveComputerStatus, readActiveComputerStatus);
  const activeComputerImageUpdateAvailable = useMemo(
    () => activeComputerStatus.status?.imageUpdateAvailable === true
      || computer.statusStore?.getStatus(activeAgent?.id ?? null)?.imageUpdateAvailable === true,
    [activeAgent?.id, activeComputerStatus.status?.imageUpdateAvailable, computer.statusStore]
  );
  const settingsComputerScope = `${account?.kind === "logged-in" ? pinnedAccountKey : "signed-out"}:${activeAgent?.id ?? ""}`;
  const settingsComputerGenerationRef = useRef(0);
  const settingsComputerQueueDispatchRef = useRef<string | null>(null);
  const [settingsComputerActionState, setSettingsComputerActionState] = useState<SettingsComputerActionState>(() => ({
    scope: settingsComputerScope,
    pending: null,
    isUpdateQueued: false,
    isBlocked: false
  }));
  useEffect(() => {
    settingsComputerGenerationRef.current += 1;
    settingsComputerQueueDispatchRef.current = null;
    setSettingsComputerActionState({ scope: settingsComputerScope, pending: null, isUpdateQueued: false, isBlocked: false });
  }, [settingsComputerScope]);
  const scopedSettingsComputerActionState = settingsComputerActionState.scope === settingsComputerScope
    ? settingsComputerActionState
    : { scope: settingsComputerScope, pending: null, isUpdateQueued: false, isBlocked: false };
  const settingsComputerRebuildStates = useMemo(
    () => [
      rebuildMigrationStore.get(),
      ...(rebuildBoxStore == null ? [] : [rebuildBoxStore.get()]),
      ...(rebuildTransportStore == null ? [] : [rebuildTransportStore.get()])
    ],
    [rebuildBoxStore, rebuildMigrationStore, rebuildRevision, rebuildTransportStore]
  );
  const computerRebuildBannerInput = useMemo<ComputerRebuildBannerInput>(() => {
    const migrationState = rebuildMigrationStore.get();
    const boxState = rebuildBoxStore?.get() ?? null;
    const transportState = rebuildTransportStore?.get() ?? null;
    const migrationSnapshot = rebuildMigrationStore.getSnapshot();
    const boxStatus = rebuildBoxStore?.getStatus();
    const boxPull = boxStatus != null && typeof boxStatus.pull === "object" && boxStatus.pull != null && !Array.isArray(boxStatus.pull)
      ? (boxStatus.pull as Record<string, unknown>)
      : null;
    const pullPercent = typeof boxPull?.percent === "number" && Number.isFinite(boxPull.percent) ? boxPull.percent : null;
    const activeState = migrationState.kind != null
      ? migrationState
      : boxState?.kind != null
        ? boxState
        : transportState;
    const stage = activeState?.kind === "update" || activeState?.kind === "reset" || activeState?.kind === "recover"
      ? activeState.boxPhase === "pulling" ? "downloading" : activeState.boxPhase
      : activeState?.boxPhase ?? null;
    const transport = rebuildTransportStore?.getTransportState() ?? "connected";
    return {
      kind: activeState?.kind ?? (transport === "down" ? "reconnecting" : null),
      stage,
      migrationStatus: migrationSnapshot.phase,
      migrationPhases: migrationSnapshot.migrationPhases,
      pullPercent
    };
  }, [rebuildBoxStore, rebuildMigrationStore, rebuildRevision, rebuildTransportStore]);
  const computerReconnectTransport = rebuildTransportStore?.getTransportState() ?? "connected";
  const restoreComputerProgress = useCallback(() => {
    setOverlay(null);
    setCommandPaletteOpen(false);
    setManageSharedRoomId(null);
    setGroupInfoPaneOpen(false);
    setAgentSettingsOpen(false);
    setRoutinesInfoPaneOpen(false);
    setChannelsInfoPaneOpen(false);
    setComputerInfoOpen(true);
  }, []);
  const settingsComputerCanUpdateBaseline = account?.kind === "logged-in" && activeAgent != null && !activeAgent.isGroup;
  const settingsComputerWorkingAgentNames = useMemo(
    () => agents.filter((agent) => agent.isRunning).map((agent) => agent.name),
    [agents]
  );
  const settingsComputerCanUpdateBox = settingsComputerCanUpdateBaseline && settingsComputerWorkingAgentNames.length === 0;
  const runSettingsComputerAction = useCallback(async (kind: SettingsComputerActionKind, force = false): Promise<unknown> => {
    if (bridge == null || activeAgent == null || activeAgent.isGroup || !settingsComputerCanUpdateBaseline || scopedSettingsComputerActionState.isBlocked) return undefined;
    const generation = settingsComputerGenerationRef.current;
    const scope = settingsComputerScope;
    setSettingsComputerActionState((previous) => previous.scope === scope
      ? { ...previous, pending: kind, isUpdateQueued: false }
      : previous);
    try {
      const response = kind === "update"
        ? await bridge.foreverBox.update(activeAgent.id, force)
        : await bridge.foreverBox.forceRecreate();
      if (settingsComputerGenerationRef.current !== generation) return response;
      const result = computerActionResult(response);
      if (result?.status === "started-untrackable") {
        setSettingsComputerActionState((previous) => previous.scope === scope ? { ...previous, isBlocked: true } : previous);
        setNotice(kind === "update" ? COMPUTER_UPDATE_UNTRACKABLE_COPY : COMPUTER_RESET_UNTRACKABLE_COPY);
      } else if (result?.status === "rejected" && result.reason != null) {
        setNotice(result.reason);
      }
      return response;
    } catch (error) {
      if (settingsComputerGenerationRef.current === generation) setNotice(error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      if (settingsComputerGenerationRef.current === generation) {
        setSettingsComputerActionState((previous) => previous.scope === scope ? { ...previous, pending: null } : previous);
      }
    }
  }, [activeAgent, bridge, scopedSettingsComputerActionState.isBlocked, settingsComputerCanUpdateBaseline, settingsComputerScope]);
  const queueSettingsComputerUpdate = useCallback(() => {
    if (!settingsComputerCanUpdateBaseline || scopedSettingsComputerActionState.pending != null || scopedSettingsComputerActionState.isBlocked) return;
    setSettingsComputerActionState((previous) => previous.scope === settingsComputerScope ? { ...previous, isUpdateQueued: true } : previous);
  }, [scopedSettingsComputerActionState.isBlocked, scopedSettingsComputerActionState.pending, settingsComputerCanUpdateBaseline, settingsComputerScope]);
  const cancelSettingsComputerUpdate = useCallback(() => {
    setSettingsComputerActionState((previous) => previous.scope === settingsComputerScope ? { ...previous, isUpdateQueued: false } : previous);
  }, [settingsComputerScope]);
  useEffect(() => {
    if (!scopedSettingsComputerActionState.isUpdateQueued || !settingsComputerCanUpdateBox || scopedSettingsComputerActionState.pending != null || scopedSettingsComputerActionState.isBlocked || activeAgent == null || activeAgent.isGroup || bridge == null) return;
    if (settingsComputerQueueDispatchRef.current === settingsComputerScope) return;
    settingsComputerQueueDispatchRef.current = settingsComputerScope;
    void runSettingsComputerAction("update", false).finally(() => {
      if (settingsComputerQueueDispatchRef.current === settingsComputerScope) settingsComputerQueueDispatchRef.current = null;
    });
  }, [activeAgent, bridge, runSettingsComputerAction, scopedSettingsComputerActionState.isBlocked, scopedSettingsComputerActionState.isUpdateQueued, scopedSettingsComputerActionState.pending, settingsComputerCanUpdateBox, settingsComputerScope]);
  const settingsComputerMount = useMemo<SettingsComputerMount>(() => ({
    state: {
      isUpdateBoxPending: scopedSettingsComputerActionState.pending === "update" || settingsComputerRebuildStates.some((state) => state.kind === "update"),
      isResetBoxPending: scopedSettingsComputerActionState.pending === "reset" || settingsComputerRebuildStates.some((state) => state.kind === "reset"),
      canUpdateBaseline: settingsComputerCanUpdateBaseline,
      canUpdateBox: settingsComputerCanUpdateBox,
      canResetBox: settingsComputerCanUpdateBaseline,
      isRebuildBlocked: scopedSettingsComputerActionState.isBlocked,
      isBoxUpToDate: !activeComputerImageUpdateAvailable && activeComputerStatus.status != null,
      isDevBuild: bridge.isDev,
      workingAgentNames: settingsComputerWorkingAgentNames,
      isUpdateQueued: scopedSettingsComputerActionState.isUpdateQueued
    },
    actions: {
      onUpdateBox: (force) => runSettingsComputerAction("update", force),
      onResetBox: () => runSettingsComputerAction("reset"),
      queueUpdateWhenIdle: queueSettingsComputerUpdate,
      cancelQueuedUpdate: cancelSettingsComputerUpdate
    }
  }), [activeComputerImageUpdateAvailable, activeComputerStatus.status, bridge.isDev, cancelSettingsComputerUpdate, queueSettingsComputerUpdate, runSettingsComputerAction, scopedSettingsComputerActionState.isBlocked, scopedSettingsComputerActionState.isUpdateQueued, scopedSettingsComputerActionState.pending, settingsComputerCanUpdateBaseline, settingsComputerCanUpdateBox, settingsComputerRebuildStates, settingsComputerWorkingAgentNames]);
  const computerUpdateAction = useMemo<CommandPaletteComputerUpdateAction | null>(() => {
    if (account?.kind !== "logged-in" || activeAgent == null || activeAgent.isGroup) return null;
    if (!activeComputerImageUpdateAvailable) return null;
    if (scopedSettingsComputerActionState.pending != null || scopedSettingsComputerActionState.isBlocked || scopedSettingsComputerActionState.isUpdateQueued) return null;
    if (!settingsComputerCanUpdateBaseline) return null;
    return settingsComputerWorkingAgentNames.length === 0 ? "ready" : "busy-override";
  }, [account?.kind, activeAgent, activeComputerImageUpdateAvailable, scopedSettingsComputerActionState.isBlocked, scopedSettingsComputerActionState.isUpdateQueued, scopedSettingsComputerActionState.pending, settingsComputerCanUpdateBaseline, settingsComputerWorkingAgentNames]);
  const computerUpdateConfirmationController = useMemo(() => createComputerUpdateConfirmationController({
    context: {
      scope: {
        accountSlot: account?.kind === "logged-in" ? pinnedAccountKey : null,
        agentId: activeAgent?.id ?? null,
        boxId: "forever-box"
      },
      action: computerUpdateAction,
      imageUpdateAvailable: activeComputerImageUpdateAvailable,
      guard: {
        canUpdate: settingsComputerCanUpdateBaseline,
        isPending: scopedSettingsComputerActionState.pending != null,
        isBlocked: scopedSettingsComputerActionState.isBlocked
      }
    },
    transport: { update: (agentId, force) => bridge.foreverBox.update(agentId, force) }
  }), [bridge]);
  useStrictModeSafeDisposal(computerUpdateConfirmationController);
  useEffect(() => {
    computerUpdateConfirmationController.setContext({
      scope: {
        accountSlot: account?.kind === "logged-in" ? pinnedAccountKey : null,
        agentId: activeAgent?.id ?? null,
        boxId: "forever-box"
      },
      action: computerUpdateAction,
      imageUpdateAvailable: activeComputerImageUpdateAvailable,
      guard: {
        canUpdate: settingsComputerCanUpdateBaseline,
        isPending: scopedSettingsComputerActionState.pending != null,
        isBlocked: scopedSettingsComputerActionState.isBlocked
      }
    });
  }, [account?.kind, activeAgent?.id, activeComputerImageUpdateAvailable, computerUpdateAction, computerUpdateConfirmationController, pinnedAccountKey, scopedSettingsComputerActionState.isBlocked, scopedSettingsComputerActionState.pending, settingsComputerCanUpdateBaseline]);
  const onboardingComputerStatus = useMemo(
    () => createOnboardingComputerStatusSource(computer.statusStore),
    [computer.statusStore]
  );
  const isAccountOnboarded = useCallback(
    () => isOnboardingAccountOnboarded({
      readSeen: () => bridge.onboarding.getSeen(),
      countAgents: () => client?.call("countAgents") ?? Promise.resolve(null),
    }),
    [bridge, client]
  );
  const resolveOnboarding = useCallback(async (status: CursorAuthStatus, hasSeenOnboarding: boolean): Promise<void> => {
    const accountScopeGeneration = accountScopeGenerationRef.current;
    if (status.kind !== "logged-in") {
      setOnboardingOpen(false);
      return;
    }
    let agentCount: number | null = null;
    if (!hasSeenOnboarding && client != null) {
      try {
        const result = await client.call("countAgents");
        if (accountScopeGenerationRef.current !== accountScopeGeneration) return;
        agentCount = typeof result === "number" && Number.isFinite(result) && result >= 0 ? result : null;
      } catch {
        // The shipped gate fails open to onboarding when the roster probe is unavailable.
      }
    }
    const route = resolveOnboardingRoute({ isSignedIn: true, hasSeenOnboarding, agentCount });
    if (route === "shell" && !hasSeenOnboarding && agentCount != null && agentCount > 0) {
      await bridge.onboarding.setSeen(true).catch(() => {});
    }
    if (accountScopeGenerationRef.current !== accountScopeGeneration) return;
    setOnboardingOpen(route === "onboarding");
  }, [bridge, client]);

  useEffect(() => {
    if (computer.isOpen) setComputerViewerRetained(true);
    else if (!computerInfoOpen) setComputerViewerRetained(false);
  }, [computer.isOpen, computerInfoOpen]);

  const refreshRoster = useCallback(async () => {
    if (client == null) return;
    const accountScopeGeneration = accountScopeGenerationRef.current;
    const transportScopeGeneration = transportScopeGenerationRef.current;
    const attempt = ++rosterAttemptRef.current;
    const isCurrent = () => rosterAttemptRef.current === attempt
      && accountScopeGenerationRef.current === accountScopeGeneration
      && transportScopeGenerationRef.current === transportScopeGeneration
      && accountRef.current?.kind === "logged-in";
    setIsRosterRetrying(true);
    try {
      const projected = projectRendererAgents(await client.call("listAgents"));
      if (!isCurrent()) return;
      setPrivacyBlocked(false);
      setRosterLoadFailed(false);
      setRosterFailure(null);
      setAgents(projected);
      completeRosterAgentIdsRef.current = projected.map((agent) => agent.id);
      selectionStore.reconcile({ agentIds: projected.map((agent) => agent.id), isRosterComplete: true, deferMissingSelection: deferImportSelectionRef.current });
      setHasLoadedAgents(true);
    } catch (error) {
      if (!isCurrent()) return;
      if (isRosterPrivacyBlockFailure(error)) {
        setPrivacyBlocked(true);
        setRosterLoadFailed(false);
      } else setRosterLoadFailed(true);
      setRosterFailure(projectRosterFailure(error));
      throw error;
    } finally {
      if (isCurrent()) setIsRosterRetrying(false);
    }
  }, [client, selectionStore]);

  const [connectionController] = useState(() => client == null
    ? null
    : createCoordinatorConnectionController(createCoordinatorConnectionSource(client, bridge, refreshRoster)));
  const connectionLifecycleGenerationRef = useRef(0);
  const clientLifecycleGenerationRef = useRef(0);
  useEffect(() => {
    if (connectionController == null) return;
    const generation = ++connectionLifecycleGenerationRef.current;
    connectionController.start();
    return () => {
      queueMicrotask(() => {
        if (connectionLifecycleGenerationRef.current === generation) connectionController.dispose();
      });
    };
  }, [connectionController, connectionLifecycleGenerationRef]);
  useEffect(() => {
    if (connectionController == null || account == null) return;
    connectionController.ingestAccount(account);
  }, [account, connectionController]);

  const refreshAgentNetworkAvailability = useCallback(async () => {
    if (client == null) return setAgentNetworkEnabled(false);
    const accountScopeGeneration = accountScopeGenerationRef.current;
    const transportScopeGeneration = transportScopeGenerationRef.current;
    try {
      const enabled = await client.call("isAgentNetworkEnabled") === true;
      if (accountScopeGenerationRef.current === accountScopeGeneration
        && transportScopeGenerationRef.current === transportScopeGeneration
        && accountRef.current?.kind === "logged-in") setAgentNetworkEnabled(enabled);
    } catch {
      if (accountScopeGenerationRef.current === accountScopeGeneration
        && transportScopeGenerationRef.current === transportScopeGeneration
        && accountRef.current?.kind === "logged-in") setAgentNetworkEnabled(false);
    }
  }, [client]);

  const openAgent = useCallback(async (agentId: string, navigate = true, initialPage?: ReturnType<typeof projectTranscriptPageResult>, forceRead = false) => {
    const accountScopeGeneration = accountScopeGenerationRef.current;
    const transportScopeGeneration = transportScopeGenerationRef.current;
    const requestGeneration = ++openAgentRequestGenerationRef.current;
    if (accountRef.current?.kind !== "logged-in") return;
    transcriptPaginationController.setScope(transcriptAccountSlot, agentId);
    const pagination = transcriptPaginationController.getSnapshot();
    if (initialPage) {
      setEntriesByAgent(current => ({ ...current, [agentId]: current[agentId] ?? initialPage.entries }));
      transcriptPaginationController.installInitialPage(initialPage);
      selectionStore.reconcile({ agentIds: completeRosterAgentIdsRef.current, isRosterComplete: hasLoadedAgentsRef.current, deferMissingSelection: deferImportSelectionRef.current });
    }
    // Background side-chat events are deltas, not a loaded history page.
    const hasLoadedEntries = initialPage != null || entriesByAgentRef.current[agentId] != null && pagination.cursor.kind !== "unprobed";
    selectionStore.select(agentId);
    setOverlay(null);
    if (navigate) setWorkspaceRoute(null);
    setCommandPaletteOpen(false);
    if (hasLoadedEntries) selectionStore.settle(agentId);
    if (hasLoadedEntries && !forceRead || client == null) {
      if (client == null) selectionStore.settle(agentId);
      return;
    }
    const agentName = agentsRef.current.find((agent) => agent.id === agentId)?.name ?? UI_TEXT.title;
    const entriesAtStart = new Map((entriesByAgentRef.current[agentId] ?? []).map((entry) => [entry.id, entry]));
    const optimisticIdsAtStart = acknowledgementController.getRetainedOptimisticEntryIds({ accountSlot: transcriptAccountSlot, agentId, baseline: [] });
    const readRequest = { agentId, accountScopeGeneration, transportScopeGeneration, requestGeneration };
    transcriptReadRequestRef.current = readRequest;
    setTranscriptReadRequest(readRequest);
    try {
      const page = await client.call("openAgentTail", { id: agentId, limit: 200 });
      if (accountScopeGenerationRef.current !== accountScopeGeneration
        || openAgentRequestGenerationRef.current !== requestGeneration
        || transportScopeGenerationRef.current !== transportScopeGeneration
        || accountRef.current?.kind !== "logged-in") return;
      const projectedPage = projectTranscriptPageResult(page, agentName, agentId);
      const baseline = transcriptAcknowledgementEvents(projectedPage.entries);
      const optimisticIds = new Set([...optimisticIdsAtStart, ...acknowledgementController.getRetainedOptimisticEntryIds({ accountSlot: transcriptAccountSlot, agentId, baseline: [] })]);
      const retainedIds = acknowledgementController.getRetainedOptimisticEntryIds({ accountSlot: transcriptAccountSlot, agentId, baseline });
      for (const entry of baseline) acknowledgementController.ingestTranscriptEvent({ accountSlot: transcriptAccountSlot, agentId, entry });
      setEntriesByAgent((current) => {
        const merged = new Map(projectedPage.entries.map((entry) => [entry.id, entry]));
        for (const entry of current[agentId] ?? []) {
          if (optimisticIds.has(entry.id) ? retainedIds.has(entry.id) : entriesAtStart.get(entry.id) !== entry) merged.set(entry.id, entry);
        }
        return { ...current, [agentId]: [...merged.values()] };
      });
      transcriptPaginationController.installInitialPage(projectedPage);
      selectionStore.settle(agentId);
      selectionStore.reconcile({ agentIds: completeRosterAgentIdsRef.current, isRosterComplete: hasLoadedAgentsRef.current, deferMissingSelection: deferImportSelectionRef.current });
      setTranscriptLoadError((current) => current?.agentId === agentId ? null : current);
    } catch (reason) {
      if (accountScopeGenerationRef.current !== accountScopeGeneration
        || openAgentRequestGenerationRef.current !== requestGeneration
        || transportScopeGenerationRef.current !== transportScopeGeneration
        || accountRef.current?.kind !== "logged-in") return;
      selectionStore.settle(agentId);
      selectionStore.reconcile({ agentIds: completeRosterAgentIdsRef.current, isRosterComplete: hasLoadedAgentsRef.current, deferMissingSelection: deferImportSelectionRef.current });
      setTranscriptLoadError({ agentId, accountScopeGeneration, failure: classifyChatConnectionFailure(reason) });
    } finally {
      if (transcriptReadRequestRef.current === readRequest) transcriptReadRequestRef.current = null;
      setTranscriptReadRequest(current => current === readRequest ? null : current);
    }
  }, [acknowledgementController, client, selectionStore, setWorkspaceRoute, transcriptAccountSlot, transcriptPaginationController]);

  const openGroupMemberChat = useCallback((agentId: string) => {
    setGroupInfoPaneOpen(false);
    void openAgent(agentId);
  }, [openAgent]);

  const openStudioAgent = useCallback((agentId: string, prompt: string) => {
    if (accountRef.current?.kind !== "logged-in" || !agentsRef.current.some(agent => agent.id === agentId && !agent.isGroup)) return;
    const current = composerDraftStore.snapshotsFor(agentId).get().draft;
    // Keep an existing unsent message and its attachments when Studio adds context.
    composerDraftStore.setDraft(agentId, {
      ...current,
      prompt: current?.prompt.trim() ? `${current.prompt}\n\n${prompt}` : prompt,
      attachments: current?.attachments ?? [],
      richText: undefined,
    });
    void openAgent(agentId);
  }, [composerDraftStore, openAgent]);

  const automateStudio = useCallback(async (project: StudioProject, instruction: string, rawSchedule: string) => {
    if (client == null || bridge.contentStudio == null || accountRef.current?.kind !== "logged-in" || transportRef.current !== "connected") throw new Error("Connect to your bot before saving a Studio routine.");
    const generation = accountScopeGenerationRef.current;
    const assertCurrent = () => {
      if (generation !== accountScopeGenerationRef.current || accountRef.current?.kind !== "logged-in") throw new Error("Your account changed. Open Studio again.");
    };
    const schedule = normalizeSchedule(rawSchedule);
    const interval = parseEveryIntervalMs(schedule);
    if (!schedule || (interval == null ? compileCronMatcher(schedule) == null : !Number.isSafeInteger(interval) || interval < 60_000)) throw new Error("Use a valid cron schedule or an interval of at least one minute.");
    if (!instruction.trim() || instruction.length > 10_000) throw new Error("Describe the content this routine should create (up to 10,000 characters).");
    const state = await bridge.contentStudio.dispatch("snapshot", undefined);
    assertCurrent();
    const savedProject = state.projects.find(item => item.id === project.id);
    if (!savedProject?.agentId || !savedProject.automationEnabled) throw new Error("Save an assigned bot and enable its daily generation allowance first.");
    const marker = `Studio project: ${savedProject.id}`;
    const prompt = [marker, instruction.trim(), "Use praxa_studio_list to load this project's current brand brief, references, generation models, jobs, and drafts. Create content within its saved daily allowance. Save captions and selected assets as Studio drafts. Refresh a known job instead of resubmitting it. Never repeat an operation with an unknown outcome. Publish only a saved, explicitly approved revision when it is due; never approve your own drafts. Studio requires the Praxa desktop app to remain open, awake, and signed in. Connected-app approvals still apply."].join("\n\n");
    const spec = { name: `Studio · ${savedProject.name}`.slice(0, 80), prompt, trigger: { type: "cron", schedule }, isEnabled: true };
    const existing = await routinesController.refresh(savedProject.agentId);
    assertCurrent();
    const routine = existing.find(item => item.prompt.split("\n")[0] === marker);
    if (routine) await routinesController.update(savedProject.agentId, routine.id, spec);
    else if (!await routinesController.create(savedProject.agentId, spec)) throw new Error("The routine could not be confirmed. Check Scheduled before trying again.");
    assertCurrent();
    await routineProvider?.refresh();
  }, [bridge, client, routineProvider, routinesController]);

  const openSidebarSearch = useCallback(() => {
    if (accountRef.current?.kind !== "logged-in") return;
    setCommandPaletteOpen(true);
  }, []);
  const sidebarSearchTrigger = useMemo(() => createSidebarSearchTrigger({ openSearch: openSidebarSearch }), [openSidebarSearch]);
  const openSidebarProfile = useCallback((agentId: string) => {
    if (bridge == null || accountRef.current?.kind !== "logged-in") return;
    const target = agentsRef.current.find((agent) => agent.id === agentId);
    if (target == null || target.isGroup) return;
    setOverlay(null);
    setCommandPaletteOpen(false);
    setManageSharedRoomId(null);
    setRoutinesInfoPaneOpen(false);
    setChannelsInfoPaneOpen(false);
    setComputerInfoOpen(false);
    if (activeAgentIdRef.current === agentId) {
      setAgentSettingsOpen(true);
      return;
    }
    const accountAtOpen = accountRef.current;
    void openAgent(agentId).then(() => {
      if (accountRef.current !== accountAtOpen || activeAgentIdRef.current !== agentId) return;
      setAgentSettingsOpen(true);
    });
  }, [bridge, openAgent]);
  const sidebarProfileAction = useMemo(() => createSidebarProfileAction({ openProfile: openSidebarProfile }), [openSidebarProfile]);

  useEffect(() => {
    if (client == null) return;
    const lifecycleGeneration = ++clientLifecycleGenerationRef.current;
    const accountScopeGeneration = accountScopeGenerationRef.current;
    let active = true;
    const isCurrent = () => active
      && clientLifecycleGenerationRef.current === lifecycleGeneration
      && accountScopeGenerationRef.current === accountScopeGeneration;
    client.ready.then(() => {
      if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
      transportScopeGenerationRef.current += 1;
      setTransport("connected");
      void refreshRoster().catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
      void refreshAgentNetworkAvailability();
    }, () => {
      if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
      transportScopeGenerationRef.current += 1;
      setTransport("down");
      setRosterLoadFailed(true);
    });
    const stopTransport = client.subscribeTransport((state) => {
      if (!isCurrent()) return;
      transportScopeGenerationRef.current += 1;
      setTransport(state === "connected" ? "connected" : "down");
      if (state === "down") {
        setRosterLoadFailed(true);
        setIsRosterRetrying(false);
      }
      if (state === "connected" && accountRef.current?.kind === "logged-in") {
        if (connectionController?.get().isRetrying !== true) {
          void refreshRoster().catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
        }
        void refreshAgentNetworkAvailability();
      }
    });
    const stopAgents = client.subscribe("agents", (value) => {
      if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
      const projected = projectRendererAgents(value);
      setPrivacyBlocked(false);
      setRosterLoadFailed(false);
      setRosterFailure(null);
      setAgents(projected);
      completeRosterAgentIdsRef.current = projected.map((agent) => agent.id);
      selectionStore.reconcile({ agentIds: projected.map((agent) => agent.id), isRosterComplete: true, deferMissingSelection: deferImportSelectionRef.current });
      setHasLoadedAgents(true);
    });
    const stopUpsert = client.subscribe("agent-upserted", (value) => {
      if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
      const projected = projectRendererAgent(value);
      if (projected != null) setAgents((current) => [projected, ...current.filter((agent) => agent.id !== projected.id)].sort((a, b) => b.updatedAt - a.updatedAt));
    });
    const stopPraxaLatency = client.subscribe(PRAXA_SEND_LATENCY_FAMILY, value => {
      if (isCurrent() && accountRef.current?.kind === "logged-in") praxaSendLatency.coordinator(value);
    });
    const stopTranscript = reactionRoot?.feed.observeEntriesFeed({
      onBaseline: ({ agentId: ownerId, entries: rawEntries, branchChanged }) => {
        if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
        praxaSendLatency.entries(ownerId, rawEntries);
        const owner = agentsRef.current.find((agent) => agent.id === ownerId);
        const projectedEntries = projectTranscriptFeedEntries(rawEntries, owner?.name ?? UI_TEXT.title, ownerId);
        if (branchChanged && activeAgentIdRef.current === ownerId) {
          transcriptPaginationController.installInitialPage({ entries: projectedEntries });
        }
        const accountSlot = acknowledgementScopeRef.current.accountSlot;
        const baseline = transcriptAcknowledgementEvents(projectedEntries);
        const retainedIds = branchChanged ? new Set<string>() : acknowledgementController.getRetainedOptimisticEntryIds({ accountSlot, agentId: ownerId, baseline });
        for (const entry of baseline) acknowledgementController.ingestTranscriptEvent({ accountSlot, agentId: ownerId, entry });
        setEntriesByAgent((current) => ({ ...current, [ownerId]: [...projectedEntries, ...(current[ownerId] ?? []).filter(entry => retainedIds.has(entry.id))] }));
      },
      onUpdated: ({ agentId: ownerId, after: event }) => {
        if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
        praxaSendLatency.entries(ownerId, [event]);
        const owner = agentsRef.current.find((agent) => agent.id === ownerId);
        const projected = projectTranscriptEntry(event, entriesByAgentRef.current[ownerId]?.length ?? 0, owner?.name ?? UI_TEXT.title, ownerId);
        if (projected == null || !ownerId) return;
        setEntriesByAgent((current) => {
          const existing = current[ownerId] ?? [];
          if (!existing.some((entry) => entry.id === projected.id)) return current;
          return { ...current, [ownerId]: existing.map((entry) => entry.id === projected.id ? projected : entry) };
        });
      },
      onCleared: (ownerId) => {
        if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
        setEntriesByAgent((current) => {
          if (!(ownerId in current)) return current;
          const next = { ...current };
          delete next[ownerId];
          return next;
        });
        if (activeAgentIdRef.current !== ownerId) return;
        // A branch replacement retires any older initial-page request too.
        // Its late page must not restore rows from the previous history.
        openAgentRequestGenerationRef.current += 1;
        selectionStore.settle(ownerId);
        acknowledgementController.reset();
        transcriptPaginationController.reset();
      },
      onAppended: ({ agentId: ownerId, entry: event }) => {
      if (!isCurrent() || accountRef.current?.kind !== "logged-in") return;
      praxaSendLatency.entries(ownerId, [event]);
      const owner = agentsRef.current.find((agent) => agent.id === ownerId);
      const projected = projectTranscriptEntry(event, entriesByAgentRef.current[ownerId]?.length ?? 0, owner?.name ?? UI_TEXT.title, ownerId);
      if (projected == null || !ownerId) return;
      const clientNonce = event && typeof event === "object" && "clientNonce" in event && typeof event.clientNonce === "string" ? event.clientNonce : null;
      const acknowledgementBefore = clientNonce == null ? null : acknowledgementController.getSnapshot().records.find((record) => record.nonce === clientNonce || record.priorNonces.includes(clientNonce));
      const resolvedNonce = acknowledgementBefore?.nonce ?? clientNonce;
      const acknowledgementEntryKind = event && typeof event === "object" && "kind" in event && event.kind === "user-attachment" ? "user-attachment" as const : "message" as const;
      if (clientNonce != null) acknowledgementController.ingestTranscriptEvent({ accountSlot: acknowledgementScopeRef.current.accountSlot, agentId: ownerId, entry: { id: projected.id, kind: acknowledgementEntryKind, clientNonce } });
      const projectedMessage = projected.kind === "message" ? projected : null;
      const projectedAttachments = projectedMessage?.attachments ?? [];
      setEntriesByAgent((current) => {
        const existing = current[ownerId] ?? [];
        if (existing.some((entry) => entry.kind === "message" && entry.id === projected.id)) return current;
        const pendingId = resolvedNonce == null ? null : `pending-${resolvedNonce}`;
        const pending = pendingId == null ? null : existing.find((entry): entry is TranscriptMessage => entry.kind === "message" && entry.id === pendingId);
        if (pending != null && projectedMessage != null && projectedAttachments.length > 0 && projectedMessage.text.length === 0) {
          const mergedAttachments = [...(pending.attachments ?? [])];
          for (const attachment of projectedAttachments) {
            const index = mergedAttachments.findIndex((candidate) => candidate.path === attachment.path);
            if (index < 0) mergedAttachments.push(attachment);
            else mergedAttachments[index] = { ...mergedAttachments[index], ...attachment };
          }
          const hasAcknowledgement = resolvedNonce != null && acknowledgementController.getSnapshot().records.some((record) => record.nonce === resolvedNonce);
          const merged = { ...pending, ...projectMessageReceipts(projectedMessage), attachments: mergedAttachments, ...(hasAcknowledgement ? {} : { id: projected.id, delivery: "sent" as const }) };
          return { ...current, [ownerId]: existing.map((entry) => entry.kind === "message" && entry.id === pendingId ? merged : entry) };
        }
        return { ...current, [ownerId]: pendingId != null && pending != null
          ? existing.map((entry) => entry.kind === "message" && entry.id === pendingId ? projected : entry)
          : [...existing, projected] };
      });
      }
    }) ?? null;
    return () => {
      active = false;
      stopTransport();
      stopAgents();
      stopUpsert();
      stopPraxaLatency();
      if (typeof stopTranscript === "function") stopTranscript();
      else stopTranscript?.dispose();
      queueMicrotask(() => {
        if (clientLifecycleGenerationRef.current === lifecycleGeneration) client.dispose();
      });
    };
  }, [account?.kind, client, clientLifecycleGenerationRef, connectionController, pinnedAccountKey, reactionRoot, refreshAgentNetworkAvailability, refreshRoster, selectionStore, transcriptAccountSlot]);

  useEffect(() => {
    if (bridge == null || account?.kind !== "logged-in") {
      pinnedStateVersionRef.current += 1;
      pinnedAgentIdsRef.current = [];
      setPinnedAgentIds([]);
      return;
    }
    let active = true;
    const version = pinnedStateVersionRef.current;
    void bridge.agent.getPinnedAgents().then((value) => {
      if (!active || version !== pinnedStateVersionRef.current || !Array.isArray(value)) return;
      pinnedAgentIdsRef.current = value;
      setPinnedAgentIds(value);
    }).catch(() => {});
    return () => { active = false; };
  }, [bridge, pinnedAccountKey]);

  useEffect(() => {
    let active = true;
    const accountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
    void selectionStore.restore(accountSlot).catch(() => undefined).then(() => {
      if (!active || accountSlot == null) return;
      selectionStore.reconcile({
        agentIds: agentsRef.current.map((agent) => agent.id),
        isRosterComplete: hasLoadedAgentsRef.current,
        deferMissingSelection: boxRuntime === "e2b" || deferImportSelectionRef.current
      });
      void workspaceNavigationState.restore(workspaceNavigationOwner, location => {
        const currentAccount = accountRef.current;
        const currentAccountKey = currentAccount?.kind === "logged-in" ? currentAccount.authId ?? currentAccount.email ?? "account" : null;
        if (currentAccountKey !== workspaceNavigationOwner.accountKey
          || accountScopeGenerationRef.current !== workspaceNavigationOwner.generation) return;
        if (location.page === null) {
          setWorkspaceRestoreTarget({ owner: workspaceNavigationOwner, revision: workspaceNavigationState.get().navigationRevision, location });
        } else {
          setWorkspaceRouteState(location.page);
          workspaceHistoryRef.current = { entries: [location], index: 0 };
          setWorkspaceHistory(workspaceHistoryRef.current);
        }
      });
    });
    return () => { active = false; };
  }, [account?.kind, pinnedAccountKey, selectionStore, boxRuntime, workspaceNavigationOwner, workspaceNavigationState]);

  useEffect(() => {
    let active = true;
    const accountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
    setDraftsLoadedAccountSlot(null);
    void composerDraftStore.restore(accountSlot).then(() => { if (active) setDraftsLoadedAccountSlot(accountSlot); });
    return () => { active = false; };
  }, [account?.kind, composerDraftStore, pinnedAccountKey]);

  useEffect(() => () => { void composerDraftStore.flush(); }, [activeAgentId, composerDraftStore, workspaceRoute]);

  useEffect(() => {
    const flushDrafts = () => { void composerDraftStore.flush(); };
    const onVisibilityChange = () => { if (document.hidden) flushDrafts(); };
    window.addEventListener("beforeunload", flushDrafts);
    window.addEventListener("pagehide", flushDrafts);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("beforeunload", flushDrafts);
      window.removeEventListener("pagehide", flushDrafts);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      flushDrafts();
    };
  }, [composerDraftStore]);

  useEffect(() => {
    void uiLayoutStore.restore();
  }, [uiLayoutStore]);

  useEffect(() => {
    const accountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
    setAccessFirstBox(resetFirstBoxGate());
    if (accessRosterStore == null) return;
    void accessRosterStore.connect(accountSlot);
    return () => accessRosterStore.reset();
  }, [accessRosterStore, account?.kind, pinnedAccountKey]);

  useEffect(() => {
    if (account?.kind !== "logged-in") {
      setSandAccess(SAND_ACCESS_UNKNOWN);
      return;
    }
    let active = true;
    setSandAccess(SAND_ACCESS_CHECKING);
    void readFreshSandAccess(bridge.cursorAccount).then((next) => {
      if (active) setSandAccess(next);
    }, () => {
      if (active) setSandAccess(SAND_ACCESS_UNKNOWN);
    });
    return () => { active = false; };
  }, [account?.kind, pinnedAccountKey, bridge]);

  useEffect(() => {
    if (client == null || account?.kind !== "logged-in" || rebuildBoxStore == null || rebuildTransportStore == null) {
      rebuildMigrationStore.reset();
      rebuildBoxStore?.reset();
      rebuildTransportStore?.reset();
      return;
    }
    let active = true;
    const reconnect = (state: "connected" | "down") => {
      if (!active || state !== "connected") return;
      void rebuildMigrationStore.noteReconnect();
      void rebuildBoxStore.noteReconnect();
      void rebuildTransportStore.connect();
    };
    const stopTransport = client.subscribeTransport(reconnect);
    void Promise.all([
      rebuildMigrationStore.connect(),
      rebuildBoxStore.connect(),
      rebuildTransportStore.connect()
    ]);
    return () => {
      active = false;
      stopTransport();
      rebuildMigrationStore.reset();
      rebuildBoxStore.reset();
      rebuildTransportStore.reset();
    };
  }, [account?.kind, client, pinnedAccountKey, rebuildBoxStore, rebuildMigrationStore, rebuildTransportStore]);

  useStrictModeSafeDisposal(accessRosterStore);
  useStrictModeSafeDisposal(rebuildMigrationStore);
  useStrictModeSafeDisposal(rebuildBoxStore);
  useStrictModeSafeDisposal(rebuildTransportStore);

  useEffect(() => {
    setAccessFirstBox((previous) => projectFirstBoxGate(previous, {
      loadState: accessRosterSnapshot.loadState,
      isShowingRestoredRoster: accessRosterSnapshot.isShowingRestoredRoster,
      failureCode: accessRosterSnapshot.failure?.code ?? null,
      failureTransportKind: accessRosterSnapshot.failure?.transportKind ?? null
    }));
  }, [accessRosterSnapshot.failure?.code, accessRosterSnapshot.failure?.transportKind, accessRosterSnapshot.isShowingRestoredRoster, accessRosterSnapshot.loadState]);

  useEffect(() => {
    const accountSlot = account?.kind === "logged-in" ? pinnedAccountKey : null;
    setDeleteSection(null);
    sidebarCollapseStore.reset();
    sidebarSectionsStore.reset();
    if (accountSlot == null) {
      return;
    }
    let active = true;
    void Promise.all([
      sidebarCollapseStore.restore(accountSlot),
      sidebarSectionsStore.restore(accountSlot)
    ]).then(() => {
      if (active) void sidebarSectionsStore.loadFromBridge();
    });
    return () => { active = false; };
  }, [account?.kind, pinnedAccountKey, sidebarCollapseStore, sidebarSectionsStore]);

  useStrictModeSafeDisposal(selectionStore);
  useStrictModeSafeDisposal(composerDraftStore);
  useStrictModeSafeDisposal(acknowledgementController);
  useStrictModeSafeDisposal(uiLayoutStore);
  useStrictModeSafeDisposal(sidebarCollapseStore);
  useStrictModeSafeDisposal(emojiCatalogStore);
  useStrictModeSafeDisposal(editorSuggestionAdapter);
  useStrictModeSafeDisposal(editorMcpReferenceProvider);
  useStrictModeSafeDisposal(editorPrReferenceProvider);
  useStrictModeSafeDisposal(sidebarSectionsStore);
  useStrictModeSafeDisposal(settingsUpdateController);
  useStrictModeSafeDisposal(settingsNoticeController);

  useEffect(() => {
    if (client == null || account?.kind !== "logged-in") return;
    let active = true;
    const loadSections = () => { if (active) void sidebarSectionsStore.loadFromBridge(); };
    const stopTransport = client.subscribeTransport((state) => { if (state === "connected") loadSections(); });
    void client.ready.then(loadSections, () => {});
    return () => { active = false; stopTransport(); };
  }, [account?.kind, client, sidebarSectionsStore]);

  useEffect(() => {
    if (activeAgentId && entriesByAgent[activeAgentId] == null && (boxRuntime !== "e2b" || activeAgentIsAvailable)) void openAgent(activeAgentId, false);
  }, [activeAgentId, entriesByAgent, openAgent, boxRuntime, activeAgentIsAvailable]);

  useEffect(() => {
    setAgentSettingsOpen(false);
    setChannelsInfoPaneOpen(false);
    setRoutinesAutomationId(null);
    setManageSharedRoomId(null);
  }, [activeAgentId]);

  useEffect(() => {
    if (paletteMessageTarget == null || activeAgentId !== paletteMessageTarget.agentId || entriesByAgent[paletteMessageTarget.agentId] == null) return;
    if (scrollToTranscriptEntry(paletteMessageTarget.entryId, transcriptHandleRef.current)) setPaletteMessageTarget(null);
  }, [activeAgentId, entriesByAgent, paletteMessageTarget]);

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L523
  useEffect(() => {
    if (routineProvider == null) return;
    routineProvider.reset();
    if (client == null || account?.kind !== "logged-in") return () => routineProvider.cancel();
    let active = true;
    const refresh = () => { if (active) void routineProvider.refresh(); };
    const stopTransport = client.subscribeTransport((state) => { if (state === "connected") refresh(); });
    void client.ready.then(refresh, () => {});
    return () => { active = false; stopTransport(); routineProvider.cancel(); };
  }, [account?.kind, client, paletteAccountIdentity, routineProvider]);

  useStrictModeSafeDisposal(routineProvider);

  useEffect(() => {
    routinesController.reset();
    if (client == null || account?.kind !== "logged-in") return () => {};
    const stopAutomations = client.subscribe("automations", (value) => {
      if (typeof value !== "object" || value == null || Array.isArray(value)) return;
      const event = value as { agentId?: unknown; automations?: unknown };
      if (typeof event.agentId !== "string" || !Array.isArray(event.automations)) return;
      routinesController.ingest({ agentId: event.agentId, automations: event.automations });
    });
    return () => { stopAutomations(); routinesController.reset(); };
  }, [account?.kind, client, paletteAccountIdentity, routinesController]);

  useStrictModeSafeDisposal(routinesController);
  useStrictModeSafeDisposal(agentSettingsController);
  useStrictModeSafeDisposal(routedLearningController);
  useStrictModeSafeDisposal(agentChannelsController);

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5508686
  useEffect(() => {
    if (fileProvider == null) return;
    fileProvider.reset();
    fileProvider.setAvailable(false);
    if (client == null || account?.kind !== "logged-in") return () => fileProvider.cancel();
    let active = true;
    const refreshAvailability = async () => {
      try {
        const enabled = await client.call("isGlobalSearchEnabled") === true;
        if (!active) return;
        fileProvider.setAvailable(enabled);
        if (enabled) void fileProvider.setQuery("");
      } catch {
        if (active) fileProvider.setAvailable(false);
      }
    };
    const stopTransport = client.subscribeTransport((state) => { if (state === "connected") void refreshAvailability(); });
    void client.ready.then(refreshAvailability, () => {});
    return () => { active = false; stopTransport(); fileProvider.cancel(); };
  }, [account?.kind, client, fileProvider, paletteAccountIdentity]);

  useStrictModeSafeDisposal(fileProvider);

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5507848
  useEffect(() => {
    if (messageProvider == null) return;
    messageProvider.reset();
    messageProvider.setAvailable(false);
    if (client == null || account?.kind !== "logged-in") return () => messageProvider.cancel();
    let active = true;
    const refreshAvailability = async () => {
      try {
        const enabled = await client.call("isGlobalSearchEnabled") === true;
        if (active) messageProvider.setAvailable(enabled);
      } catch {
        if (active) messageProvider.setAvailable(false);
      }
    };
    const stopTransport = client.subscribeTransport((state) => { if (state === "connected") void refreshAvailability(); });
    void client.ready.then(refreshAvailability, () => {});
    return () => { active = false; stopTransport(); messageProvider.cancel(); };
  }, [account?.kind, client, messageProvider, paletteAccountIdentity]);

  useStrictModeSafeDisposal(messageProvider);

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5058114
  useEffect(() => {
    linkMetadataProvider.reset();
    linkMetadataProvider.setAvailable(false);
    if (client == null || account?.kind !== "logged-in") return () => linkMetadataProvider.cancel();
    let active = true;
    const refreshAvailability = async () => {
      try {
        const enabled = await client.call("isGlobalSearchEnabled") === true;
        if (active) linkMetadataProvider.setAvailable(enabled);
      } catch {
        if (active) linkMetadataProvider.setAvailable(false);
      }
    };
    const stopTransport = client.subscribeTransport((state) => { if (state === "connected") void refreshAvailability(); });
    void client.ready.then(refreshAvailability, () => {});
    return () => { active = false; stopTransport(); linkMetadataProvider.cancel(); };
  }, [account?.kind, client, linkMetadataProvider, paletteAccountIdentity]);

  useStrictModeSafeDisposal(linkMetadataProvider);

  useEffect(() => {
    if (bridge == null) return;
    let active = true;
    const observeAccount = (status: CursorAuthStatus) => {
      accountObservationGenerationRef.current += 1;
      const identity = status.kind === "logged-in" ? `logged-in:${status.authId ?? status.email ?? "account"}` : status.kind;
      const identityChanged = accountIdentityRef.current != null && accountIdentityRef.current !== identity;
      if (accountIdentityRef.current !== identity) {
        accountScopeGenerationRef.current += 1;
        workspaceNavigationState.beginAccount({
          accountKey: status.kind === "logged-in" ? status.authId ?? status.email ?? "account" : null,
          generation: accountScopeGenerationRef.current,
        });
        setWorkspaceRestoreTarget(null);
        setAgentCreationKind(null);
        setAgentSetup(null);
        localToolPermissionScopeGate.reset();
        groupMembersRoot.reset();
        sharedRoomProvider?.reset();
        setGroupInfoPaneOpen(false);
        setManageSharedRoomId(null);
      }
      if (accountIdentityRef.current != null && accountIdentityRef.current !== identity) {
        selectionStore.reset();
        acknowledgementController.reset();
        completeRosterAgentIdsRef.current = [];
        setAgents([]); setHasLoadedAgents(false); setActiveAgentId(""); setEntriesByAgent({});
        setPrivacyBlocked(false);
        setRosterLoadFailed(false);
        setRosterFailure(null);
        rosterAttemptRef.current += 1;
        setIsRosterRetrying(false);
        pinnedStateVersionRef.current += 1; pinnedAgentIdsRef.current = []; setPinnedAgentIds([]);
        workspaceHistoryRef.current = { entries: [], index: -1 };
        setWorkspaceHistory(workspaceHistoryRef.current);
        setPaletteMessageTarget(null);
        setRoutinesInfoPaneOpen(false);
        setRoutinesAutomationId(null);
        setAgentSettingsOpen(false);
        setManageSharedRoomId(null);
        setChannelsInfoPaneOpen(false);
        setAsyncTasksAgentId(null);
        asyncTasksReturnFocusRef.current = null;
        setWorkspaceRouteState("home"); setCommandPaletteOpen(false);
        setTransport(client == null ? "browser" : "connecting");
        openAgentRequestGenerationRef.current += 1;
      }
      accountIdentityRef.current = identity;
      if (status.kind !== "logged-in") {
        localToolPermissionScopeGate.reset();
        selectionStore.reset();
        acknowledgementController.reset();
        sharedRoomProvider?.reset();
        setPrivacyBlocked(false);
        setRosterLoadFailed(false);
        setRosterFailure(null);
        rosterAttemptRef.current += 1;
        setIsRosterRetrying(false);
        setPaletteMessageTarget(null);
        setRoutinesInfoPaneOpen(false);
        setRoutinesAutomationId(null);
        setAgentSettingsOpen(false);
        setManageSharedRoomId(null);
        setChannelsInfoPaneOpen(false);
        setAsyncTasksAgentId(null);
        asyncTasksReturnFocusRef.current = null;
      }
      setAccount(status);
      if (identityChanged) void bridge.onboarding.getSeen().then((seen) => resolveOnboarding(status, seen)).catch(() => {});
    };
    const initialAccountObservationGeneration = accountObservationGenerationRef.current;
    void Promise.all([bridge.cursorAccount.getStatus(), bridge.onboarding.getSeen(), bridge.getWindowState()]).then(([status, seen, windowState]) => {
      if (!active || accountObservationGenerationRef.current !== initialAccountObservationGeneration) return;
      observeAccount(status);
      void resolveOnboarding(status, seen);
      setWindowFullscreen(windowState.isFullscreen);
      setWindowMaximized(windowState.isMaximized);
    }).catch((error: unknown) => active && setNotice(error instanceof Error ? error.message : String(error)));
    const stopAccount = bridge.cursorAccount.onStatusChanged(observeAccount);
    const themeInstaller = typeof document === "undefined" ? null : createRuntimeThemeInstaller(document as unknown as ThemeDocument, bridge.theme.initial.resolved);
    const stopTheme = bridge.theme.onChanged((theme) => { setThemePreference(theme.preference); setResolvedTheme(theme.resolved); themeInstaller?.update(theme.resolved); applyRootShellTheme(theme.resolved); applyCursorWindowMaterials(theme); });
    const stopWindow = bridge.onWindowStateEvent((state) => {
      setWindowFullscreen(state.isFullscreen);
      setWindowMaximized(state.isMaximized);
    });
    const stopFocus = bridge.onFocusAgent((value) => {
      const intent = parseDesktopIntent(value, "focus");
      if (intent?.kind === "focus-agent") void openAgent(intent.agentId);
    });
    const stopDeepLink = bridge.onDeepLink((value) => {
      const intent = parseDesktopIntent(value, "deep-link");
      if (intent?.kind === "plugin-add") { setPluginReference(null); setPluginQuery(intent.pluginId); setOverlay("plugins"); }
      else if (intent?.kind === "deep-link-info") setDeepLinkInfo(intent.link);
    });
    const stopOnboarding = bridge.onForceOnboarding(() => setOnboardingOpen(true));
    const stopSkip = bridge.onboarding.onSkip(() => setOnboardingOpen(false));
    const stopFeedback = bridge.onOpenFeedback(() => setOverlay("feedback"));
    const stopAbout = bridge.onOpenAbout(() => setOverlay("about"));
    setResolvedTheme(bridge.theme.initial.resolved);
    applyRootShellTheme(bridge.theme.initial.resolved);
    applyCursorWindowMaterials(bridge.theme.initial);
    void bridge.deepLinksReady().catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
    return () => { active = false; stopAccount(); stopTheme(); themeInstaller?.dispose(); stopWindow(); stopFocus(); stopDeepLink(); stopOnboarding(); stopSkip(); stopFeedback(); stopAbout(); };
  }, [bridge, client, groupMembersRoot, localToolPermissionScopeGate, openAgent, resolveOnboarding, selectionStore, sharedRoomProvider]);

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L537
  useEffect(() => {
    applyRootShellZoomFactor(bridge.getZoomFactor());
    return bridge.onZoomFactorEvent((factor) => {
      if (Number.isFinite(factor)) applyRootShellZoomFactor(factor);
    });
  }, [bridge]);

  useEffect(() => () => {
    if (bridge != null) for (const path of stagedPaths.current) void bridge.discardStagedAttachment(path).catch(() => {});
  }, [bridge]);

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L129272-L129323
  useEffect(() => {
    if (client == null) return;
    let active = true;
    const onFocus = () => {
      if (!active || !shouldRefreshRootShellOnFocus(transport, document.visibilityState)) return;
      void refreshRoster().catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
    };
    window.addEventListener("focus", onFocus);
    return () => { active = false; window.removeEventListener("focus", onFocus); };
  }, [client, refreshRoster, transport]);

  const createAgent = async (initialPrompt?: string, ownerAgentId?: string, initialAttachments: DraftAttachment[] = [], initialRichText?: string,
    creation?: { clientNonce: string; creationNonce: string; title: string; onChatCreated(agentId: string): Promise<void>; open: false }) => {
    if (client == null || accountRef.current?.kind !== "logged-in") {
      if (initialPrompt || initialAttachments.length) throw new Error("Sign in and connect your computer to start a chat.");
      return;
    }
    const generation = accountScopeGenerationRef.current;
    const creationMode = workspaceOwner.current.mode;
    const creationStartedAtMs = Date.now(), creationStartedMonotonicMs = performance.now();
    let handedOff = false;
    setBusy(true);
    try {
      const name = creation?.title.slice(0, 80) || initialPrompt?.trim().split(/\r?\n/, 1)[0]?.slice(0, 80) || "New chat";
      const result = await client.call("createAgent", { name, description: "", entityKind: "chat", ...(ownerAgentId ? { ownerAgentId } : {}), origin: "user", isKickstartRequested: false, isIntroductionSuppressed: true, clientNonce: creation?.creationNonce ?? makeClientNonce() });
      const chatCreatedAtMs = Date.now(), chatCreatedMonotonicMs = performance.now();
      if (generation !== accountScopeGenerationRef.current) return;
      const created = result && typeof result === "object" && "agent" in result ? (result as { agent: unknown }).agent : result;
      const projected = projectRendererAgent(created);
      if (projected == null) throw new Error("The new chat could not be opened. Try again.");
      if (creation) {
        // Save the owning conversation before the existing submission journal
        // can admit a creation request. Recovery only observes this same send.
        await creation.onChatCreated(projected.id);
        if (generation !== accountScopeGenerationRef.current || workspaceOwner.current.mode !== creationMode) throw new Error("The account or runtime changed before the creation request was sent.");
      }
      setAgents((current) => [projected, ...current.filter((agent) => agent.id !== projected.id)]);
      completeRosterAgentIdsRef.current = [...new Set([...completeRosterAgentIdsRef.current, projected.id])];
      const homeDraft = initialPrompt || initialAttachments.length ? { prompt: initialPrompt ?? "", attachments: initialAttachments, ...(initialRichText == null ? {} : { richText: initialRichText }) } : undefined;
      if (homeDraft) {
        if (workspaceOwner.current.mode !== creationMode) throw new Error("The chat runtime changed. Send your draft again when the connection is ready.");
        composerDraftStore.setDraft(projected.id, homeDraft);
        // The journal and full optimistic row must exist before selection exposes this chat.
        const receipt = submit(projected.id, homeDraft, { startedAtMs: creationStartedAtMs, startedMonotonicMs: creationStartedMonotonicMs, chatCreatedAtMs, chatCreatedMonotonicMs }, creation ? { clientNonce: creation.clientNonce } : undefined);
        if (receipt == null) throw new Error("Your chat was created, but the message could not be sent. Your draft is still available.");
        handedOff = true;
        if (creation?.open === false) {
          void refreshRoster().catch(() => {});
          return { agentId: projected.id, nonce: receipt.nonce };
        }
        // Only an explicit canonical empty history may skip the first tail request.
        const initialPage = creationMode === "e2b" && !projected.isGroup && result && typeof result === "object"
          && "transcript" in result && Array.isArray(result.transcript) && result.transcript.length === 0
          ? projectTranscriptPageResult({ entries: [], threadCounts: {} }, projected.name, projected.id) : undefined;
        await openAgent(projected.id, true, initialPage);
        if (generation !== accountScopeGenerationRef.current || workspaceOwner.current.mode !== creationMode) return;
        if (creationMode === "e2b") praxaSendLatency.mark(receipt.nonce, "renderer-chat-open-returned");
        void refreshRoster().catch(() => { if (generation === accountScopeGenerationRef.current) setNotice("Your chat was created. The sidebar will refresh when the connection returns."); });
        return;
      }
      await refreshRoster().catch(() => { if (generation === accountScopeGenerationRef.current) setNotice("Your chat was created. The sidebar will refresh when the connection returns."); });
      if (generation !== accountScopeGenerationRef.current) return;
      await openAgent(projected.id);
    } catch (error) {
      if (generation === accountScopeGenerationRef.current) setNotice(error instanceof Error ? error.message : String(error));
      if (!handedOff && (initialPrompt || initialAttachments.length)) throw error;
    } finally { if (generation === accountScopeGenerationRef.current) setBusy(false); }
  };

  const startHomeChat = async (text: string, richText?: string) => {
    const generation = accountScopeGenerationRef.current;
    const attachments = homeAttachmentsRef.current.map(attachment => ({ ...attachment }));
    await createAgent(text, homeProjectId ?? undefined, attachments, richText);
    if (generation !== accountScopeGenerationRef.current) return;
    const capturedPaths = new Set(attachments.map(attachment => attachment.path));
    homeAttachmentsRef.current = homeAttachmentsRef.current.filter(attachment => !capturedPaths.has(attachment.path));
    setHomeAttachments(current => current.filter(attachment => !capturedPaths.has(attachment.path)));
  };

  const createConfiguredAgent = async (input: AgentCreationInput) => {
    if (client == null || accountRef.current?.kind !== "logged-in" || transportRef.current !== "connected") throw new Error("Sign in and connect to create a Praxa agent.");
    const generation = accountScopeGenerationRef.current;
    const description = [input.description, input.instructions ? `Instructions:\n${input.instructions}` : ""].filter(Boolean).join("\n\n");
    const result = await client.call(input.kind === "group" ? "createGroup" : "createAgent", input.kind === "group"
      ? { name: input.name, description, memberAgentIds: input.memberIds }
      : { name: input.name, description, entityKind: "agent", avatarShape: input.avatarShape, avatarColor: input.avatarColor, origin: "user", isKickstartRequested: false, isIntroductionSuppressed: true, clientNonce: makeClientNonce() });
    if (generation !== accountScopeGenerationRef.current) return;
    const created = result && typeof result === "object" && "agent" in result ? (result as { agent: unknown }).agent : result;
    const projected = projectRendererAgent(created);
    if (!projected) throw new Error("The new agent or group could not be opened.");
    // Creation is already durable. A roster refresh failure must not offer another creation.
    setAgents((current) => [projected, ...current.filter((agent) => agent.id !== projected.id)]);
    completeRosterAgentIdsRef.current = [...new Set([...completeRosterAgentIdsRef.current, projected.id])];
    await refreshRoster().catch(() => { if (generation === accountScopeGenerationRef.current) setNotice("Your agent was created. The sidebar will refresh when the connection returns."); });
    if (generation !== accountScopeGenerationRef.current) return;
    await openAgent(projected.id);
    if (generation !== accountScopeGenerationRef.current) return;
    if (input.kind === "bot") {
      setAgentCreationKind(null);
      setAgentSetup({ agentId: projected.id, agentName: projected.name, accountGeneration: generation, initialPrompt: input.initialPrompt });
      return;
    }
    if (input.initialPrompt) {
      const initialDraft = { prompt: input.initialPrompt, attachments: [] };
      composerDraftStore.setDraft(projected.id, initialDraft);
      submit(projected.id, initialDraft);
    }
  };

  const startNewChat = (ownerAgentId?: string) => {
    setHomeProjectId(ownerAgentId ?? null);
    navigateWorkspace("home");
  };
  const openAgentSetup = (agentId: string) => {
    const agent = (boxRuntime === "e2b" ? agents : namedAgents).find((candidate) => candidate.id === agentId);
    if (agent) setAgentSetup({ agentId, agentName: agent.name, accountGeneration: accountScopeGenerationRef.current });
  };
  const closeAgentSetup = () => {
    const pending = agentSetup;
    setAgentSetup(null);
    if (pending?.initialPrompt && pending.accountGeneration === accountScopeGenerationRef.current) {
      const initialDraft = { prompt: pending.initialPrompt, attachments: [] };
      composerDraftStore.setDraft(pending.agentId, initialDraft);
      submit(pending.agentId, initialDraft);
    }
  };
  createAgentRef.current = () => startNewChat();
  openAgentRef.current = openAgent;

  const globalShortcutActions = useMemo(() => applyKeyboardShortcutPreferences(createRootShellShortcutActions({
    toggleCommandPalette: () => setCommandPaletteOpen((open) => !open),
    openSearch: () => setCommandPaletteOpen(true),
    findInChat: () => {
      if (accountRef.current?.kind !== "logged-in" || activeAgentIdRef.current.length === 0) return;
      setCommandPaletteOpen(false);
      setOverlay(null);
      setFindInChatOpen(true);
      setFindInChatFocusNonce((nonce) => nonce + 1);
    },
    newAgent: () => { void createAgentRef.current(); },
    openSettings: () => {
      setSettingsSection("general");
      setManageSharedRoomId(null);
      setOverlay("settings");
    },
    openTools: () => {
      setPluginReference(null);
      setPluginQuery("");
      setOverlay("plugins");
    },
    focusPrompt: () => document.querySelector<HTMLElement>(".sand-prompt-form textarea, .sand-prompt-form [contenteditable='true']")?.focus(),
    previousAgent: () => {
      const agentIds = agentsRef.current.filter((agent) => !agent.isHidden).map((agent) => agent.id);
      const agentId = resolveAdjacentAgentId(agentIds, activeAgentIdRef.current, "previous");
      if (agentId != null) void openAgentRef.current(agentId);
    },
    nextAgent: () => {
      const agentIds = agentsRef.current.filter((agent) => !agent.isHidden).map((agent) => agent.id);
      const agentId = resolveAdjacentAgentId(agentIds, activeAgentIdRef.current, "next");
      if (agentId != null) void openAgentRef.current(agentId);
    },
    // TQr invokes the same navigation command from its button and shortcut.
    navigateBack: () => navigateWorkspaceHistoryRef.current(-1),
    navigateForward: () => navigateWorkspaceHistoryRef.current(1),
    focusAgent: (index) => {
      const sidebarAgents = agentsRef.current
        .filter((agent) => !agent.isHidden)
        .map((agent) => ({ ...agent, isPinned: pinnedAgentIdsRef.current.includes(agent.id) }));
      const { pinned, unpinned } = partitionSidebarAgents(sidebarAgents, pinnedAgentIdsRef.current);
      const agentId = resolveIndexedAgentId([...pinned, ...unpinned].map((agent) => agent.id), index - 1);
      if (agentId != null) void openAgentRef.current(agentId);
    },
    // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5504264-5504409
    toggleSidebar: () => toggleWorkspaceSidebarRef.current()
  }), keyboardShortcutPreferences), [keyboardShortcutPreferences]);

  useEffect(() => {
    globalShortcutController.setActions(globalShortcutActions);
  }, [globalShortcutActions, globalShortcutController]);
  useEffect(() => {
    if (typeof document === "undefined") return;
    return globalShortcutController.subscribe(document);
  }, [globalShortcutController]);
  useEffect(() => {
    globalShortcutController.acceptOverlayState({
      isArmed: account?.kind === "logged-in" && (findInChatOpen || commandPaletteOpen || overlay != null || asyncTasksAgentId != null),
      isOverlayStacked: commandPaletteOpen && overlay != null,
      close: () => {
        if (findInChatOpenRef.current) {
          findInChatController.close();
          closeFindInChat();
        } else if (commandPaletteOpen) setCommandPaletteOpen(false);
        else if (overlay != null) setOverlay(null);
        else if (asyncTasksAgentId != null) closeAsyncTasks();
      }
    });
  }, [account?.kind, asyncTasksAgentId, closeAsyncTasks, closeFindInChat, commandPaletteOpen, findInChatController, findInChatOpen, globalShortcutController, overlay]);

  const stageFiles = async (files: File[]) => {
    if (activeAgent == null || bridge == null) return;
    const stagingAgentId = activeAgent.id;
    const stagingAccountSlot = acknowledgementScopeRef.current.accountSlot;
    setBusy(true);
    try {
      const result = await stageComposerFiles(bridge, files);
      if (activeAgentIdRef.current !== stagingAgentId || acknowledgementScopeRef.current.accountSlot !== stagingAccountSlot) {
        await Promise.all(result.attachments.map(({ path }) => bridge.discardStagedAttachment(path).catch(() => {})));
        return;
      }
      for (const attachment of result.attachments) stagedPaths.current.add(attachment.path);
      const currentSnapshot = activeDraftSnapshotStore.get();
      const currentBaseDraft = currentSnapshot.draft ?? currentSnapshot.recovery ?? EMPTY_DRAFT;
      composerDraftStore.setDraft(stagingAgentId, { ...currentBaseDraft, attachments: [...currentBaseDraft.attachments, ...result.attachments] });
      setNotice(result.notice);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  const stageHomeFiles = async (files: File[]) => {
    const generation = accountScopeGenerationRef.current;
    const remaining = Math.max(0, 6 - homeAttachmentsRef.current.length);
    if (remaining === 0) throw new Error("You can attach up to 6 files.");
    setBusy(true);
    try {
      const result = await stageComposerFiles(bridge, files.slice(0, remaining));
      if (generation !== accountScopeGenerationRef.current) {
        await Promise.all(result.attachments.map(({ path }) => bridge.discardStagedAttachment(path).catch(() => undefined)));
        return;
      }
      for (const attachment of result.attachments) stagedPaths.current.add(attachment.path);
      setHomeAttachments((current) => [...current, ...result.attachments]);
      if (result.notice) throw new Error(result.notice);
    } finally { setBusy(false); }
  };

  const removeAttachment = async (attachment: DraftAttachment) => {
    if (bridge != null && stagedPaths.current.delete(attachment.path)) {
      try { await bridge.discardStagedAttachment(attachment.path); }
      catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    }
  };

  const promptCancellationScope = JSON.stringify([transcriptAccountSlot, activeAgentId]);
  const promptCancellation = promptCancellationByScope[promptCancellationScope];
  const stopPrompt = async () => {
    const agentId = activeAgent?.id;
    const scope = promptCancellationScope;
    if (agentId == null || client == null || transportRef.current !== "connected" || !activeAgent?.isRunning || pendingPromptCancellations.current.has(scope)) return;
    // Capture the chat and account before awaiting; switching chats must not
    // retarget cancellation or show its pending/error state in another chat.
    pendingPromptCancellations.current.add(scope);
    setPromptCancellationByScope((current) => ({ ...current, [scope]: { pending: true } }));
    try {
      await client.call("cancelPrompt", { agentId });
      setPromptCancellationByScope((current) => ({ ...current, [scope]: { pending: false } }));
    } catch (error) {
      setPromptCancellationByScope((current) => ({ ...current, [scope]: {
        pending: false,
        error: `Could not stop the response. ${error instanceof Error ? error.message : String(error)}`
      } }));
    } finally {
      pendingPromptCancellations.current.delete(scope);
    }
  };

  const submit = (targetAgentId = activeAgent?.id, initialDraft?: ComposerDraft,
    creationTimings?: { startedAtMs: number; startedMonotonicMs: number; chatCreatedAtMs: number; chatCreatedMonotonicMs: number },
    options?: { preserveComposerDraft?: boolean; clientNonce?: string }) => {
    if (targetAgentId == null || client == null) return;
    const liveDraftSnapshot = activeDraftSnapshotStore.get();
    const liveBaseDraft = initialDraft ?? liveDraftSnapshot.draft ?? liveDraftSnapshot.recovery ?? EMPTY_DRAFT;
    const originalDraft = initialDraft ?? replyThreadController.applyReplyToDraft(liveBaseDraft);
    const liveDraft = { ...originalDraft, ...transformComposerGoal(originalDraft.prompt, originalDraft.richText) };
    const clientNonce = options?.clientNonce ?? makeClientNonce();
    const enteredAt = Date.now(), enteredMonotonicMs = performance.now();
    const prompt = liveDraft.prompt.trim();
    const attachments = liveDraft.attachments.map(attachment => ({ ...attachment }));
    if (isComposerDraftEmpty(liveDraft)) return;
    if (workspaceOwner.current.mode === "e2b") {
      const unresolved = praxaUnconfirmedClientNonces(agentsRef.current.find(agent => agent.id === targetAgentId)?.raw.unconfirmedClientNonces);
      if (unresolved.length > 0) {
        setNotice("This chat has an unconfirmed message. Check delivery before sending another message.");
        return;
      }
      const uncertain = (entriesByAgentRef.current[targetAgentId] ?? []).find((entry): entry is TranscriptMessage =>
        entry.kind === "message" && entry.delivery === "unconfirmed" && entry.text.trim() === prompt
        && JSON.stringify((entry.attachments ?? []).map(file => file.name)) === JSON.stringify(attachments.map(file => file.name)));
      if (uncertain) {
        setNotice("This message is awaiting delivery confirmation. Use Check delivery on the original message.");
        return;
      }
    }
    const cancellationScope = JSON.stringify([transcriptAccountSlot, targetAgentId]);
    if (pendingPromptCancellations.current.has(cancellationScope)) return;
    if (workspaceOwner.current.mode === "e2b") {
      const timing = praxaSendLatency.begin(clientNonce, targetAgentId, creationTimings?.startedAtMs ?? enteredAt, creationTimings?.startedMonotonicMs ?? enteredMonotonicMs);
      timing?.mark("renderer-submit", {}, creationTimings?.startedAtMs ?? enteredAt, creationTimings?.startedMonotonicMs ?? enteredMonotonicMs);
      if (creationTimings) {
        timing?.mark("renderer-chat-created", {}, creationTimings.chatCreatedAtMs, creationTimings.chatCreatedMonotonicMs);
      }
    }
    void composerDraftStore.flush();
    setPromptCancellationByScope((current) => current[cancellationScope]?.error
      ? { ...current, [cancellationScope]: { pending: false } }
      : current);
    const submissionInput: ComposerSubmission = {
      nonce: clientNonce,
      agentId: targetAgentId,
      prompt,
      ...(liveDraft.richText == null ? {} : { richText: liveDraft.richText }),
      ...(activeChatBrowserSession?.conversationId === targetAgentId ? {
        browserSessionId: activeChatBrowserSession.sessionId,
        browserContext: JSON.stringify({ selectedElement: activeChatBrowserSelection })
      } : {}),
      attachments,
      createdAtMs: enteredAt,
      ...(liveDraft.isFork === undefined ? {} : { isFork: liveDraft.isFork })
    };
    const submission = initialDraft ? submissionInput : replyThreadController.projectSubmission(submissionInput);
    if (!initialDraft && !options?.preserveComposerDraft) replyThreadController.clearReply();
    acknowledgementController.insertOptimistic({
      accountSlot: acknowledgementScopeRef.current.accountSlot,
      agentId: targetAgentId,
      nonce: clientNonce,
      entries: optimisticAcknowledgementEntries(clientNonce, attachments),
      phase: transportRef.current === "connected" ? "pending" : "queued"
    });
    setEntriesByAgent((current) => ({ ...current, [targetAgentId]: [...(current[targetAgentId] ?? []), {
      kind: "message", id: `pending-${clientNonce}`, role: "user", author: "You", text: prompt, timestampMs: enteredAt, attachments, delivery: "pending", clientNonce,
      ...(submission.richText == null ? {} : { richText: submission.richText }),
      ...(submission.replyToId == null ? {} : { replyToId: submission.replyToId })
    }] }));
    // The journal now owns this draft. Clear in the same event as its optimistic
    // row, before network admission, without touching a newer draft on receipt.
    const receipt = options?.preserveComposerDraft
      ? { ...composerSubmissionQueue.submit(submission), cleared: false }
      : submitComposerDraft({ queue: composerSubmissionQueue, drafts: composerDraftStore, draft: liveBaseDraft, submission });
    const { cleared } = receipt;
    if (cleared) setComposerClearGeneration((current) => current + 1);
    setNotice(null);
    return receipt;
  };

  const submitIntelligentUiValues = (snapshot: IntelligentUiSubmission, scope: IntelligentUiStateScope) => {
    if (accountRef.current?.kind !== "logged-in" || client == null || transportRef.current !== "connected"
      || accountScopeGenerationRef.current !== workspaceAccountGeneration) {
      return Promise.reject(new Error("Reconnect this account before sending these values."));
    }
    return deliverIntelligentUiSubmission({ snapshot, scope,
      currentScope: () => ({ accountKey: workspaceOwner.current.accountKey, conversationId: activeAgentIdRef.current }),
      submit: prompt => submit(scope.conversationId, { prompt, attachments: [] }, undefined, { preserveComposerDraft: true }),
    });
  };

  const removeTranscriptMessage = useCallback((entry: TranscriptMessage) => {
    const agentId = activeAgentIdRef.current;
    if (!agentId) return;
    if (entry.clientNonce != null) acknowledgementController.removeOptimistic({ accountSlot: acknowledgementScopeRef.current.accountSlot, nonce: entry.clientNonce });
    setEntriesByAgent((current) => ({
      ...current,
      [agentId]: (current[agentId] ?? []).filter((candidate) => candidate.kind !== "message" || candidate.id !== entry.id)
    }));
  }, [acknowledgementController]);

  const resendFailedSend = useCallback(async (entry: TranscriptMessage) => {
    const agentId = activeAgentIdRef.current;
    if (client == null || !agentId) return;
    if (workspaceOwner.current.mode === "e2b" && !praxaRejectedNoncesRef.current.has(entry.clientNonce ?? "")) {
      if (!entry.clientNonce) { setNotice("This message has no saved delivery identity. Its status cannot be safely retried."); return; }
      const key = `${agentId}:${entry.clientNonce}`;
      if (praxaDeliveryChecksRef.current.has(key)) return;
      praxaDeliveryChecksRef.current.add(key);
      const slot = acknowledgementScopeRef.current.accountSlot;
      const generation = accountScopeGenerationRef.current;
      const isCurrent = () => accountScopeGenerationRef.current === generation && activeAgentIdRef.current === agentId;
      setNotice("Checking the original message’s delivery…");
      try {
        const admission = await checkPraxaMessageAdmission({ client, accountSlot: slot, agentId, clientNonce: entry.clientNonce });
        if (!isCurrent()) return;
        if (admission.status === "accepted") {
          acknowledgementController.markAcceptedAwaitingEcho(slot, entry.clientNonce, true);
          composerSubmissionQueue.discard(entry.clientNonce);
          setEntriesByAgent(current => ({ ...current, [agentId]: (current[agentId] ?? []).map(candidate =>
            candidate.kind === "message" && candidate.clientNonce === entry.clientNonce
              ? { ...candidate, delivery: "sent", deliveredAtMs: admission.acceptedAtMs } : candidate) }));
          setNotice("Message accepted. Reconnecting to the response…");
          return;
        }
        if (admission.status === "unconfirmed") {
          acknowledgementController.markUnconfirmed(slot, entry.clientNonce);
          setEntriesByAgent(current => ({ ...current, [agentId]: (current[agentId] ?? []).map(candidate =>
            candidate.kind === "message" && candidate.clientNonce === entry.clientNonce ? { ...candidate, delivery: "unconfirmed" } : candidate) }));
          setNotice("Delivery remains unconfirmed. The cloud is reconciling this message; it has not been sent again.");
          return;
        }
        praxaRejectedNoncesRef.current.add(entry.clientNonce);
        acknowledgementController.markFailed(slot, entry.clientNonce, Date.now());
        setEntriesByAgent(current => ({ ...current, [agentId]: (current[agentId] ?? []).map(candidate =>
          candidate.kind === "message" && candidate.clientNonce === entry.clientNonce ? { ...candidate, delivery: "failed" } : candidate) }));
        setNotice("The cloud rejected this message before admission. You can resend it.");
        return;
      } catch (error) { if (isCurrent()) setNotice(error instanceof Error ? error.message : String(error)); return; }
      finally { praxaDeliveryChecksRef.current.delete(key); }
    }
    const clientNonce = makeClientNonce();
    const pendingId = `pending-${clientNonce}`;
    const enteredAt = Date.now();
    const previousSubmission = composerSubmissionQueue.snapshot().find((submission) => submission.nonce === entry.clientNonce);
    const failedDraft: ComposerDraft = {
      prompt: previousSubmission?.prompt ?? entry.text.trim(),
      attachments: [...(previousSubmission?.attachments ?? entry.attachments ?? [])],
      ...((previousSubmission?.richText ?? entry.richText) == null ? {} : { richText: previousSubmission?.richText ?? entry.richText }),
      ...((previousSubmission?.replyToId ?? entry.replyToId) == null ? {} : { replyToId: previousSubmission?.replyToId ?? entry.replyToId }),
      ...(previousSubmission?.isFork === undefined ? {} : { isFork: previousSubmission.isFork })
    };
    const retryDraftSnapshot = composerDraftStore.snapshotsFor(agentId).get();
    const retryDraftIdentity = retryDraftSnapshot.draft != null && areComposerDraftsEqual(retryDraftSnapshot.draft, failedDraft)
      ? composerDraftStore.identifyDraft({ agentId, draft: retryDraftSnapshot.draft }) : null;
    const retryRecovery = retryDraftSnapshot.recovery != null && areComposerDraftsEqual(retryDraftSnapshot.recovery, failedDraft)
      ? retryDraftSnapshot.recovery : null;
    const retryNotice = notice;
    const retryAccountGeneration = accountScopeGenerationRef.current;
    composerSubmissionQueue.discard(entry.clientNonce ?? "");
    const retryAttachments = (entry.attachments ?? []).map(({ path, name }) => ({ path, name }));
    const retried = entry.clientNonce != null && acknowledgementController.retryFailed({
      accountSlot: acknowledgementScopeRef.current.accountSlot,
      agentId,
      nonce: entry.clientNonce,
      freshNonce: clientNonce,
      entries: optimisticAcknowledgementEntries(clientNonce, retryAttachments)
    });
    if (!retried) acknowledgementController.insertOptimistic({
      accountSlot: acknowledgementScopeRef.current.accountSlot,
      agentId,
      nonce: clientNonce,
      entries: optimisticAcknowledgementEntries(clientNonce, retryAttachments),
      phase: "pending"
    });
    setEntriesByAgent((current) => ({
      ...current,
      [agentId]: (current[agentId] ?? []).map((candidate) => candidate.kind === "message" && candidate.id === entry.id
        ? { ...candidate, id: pendingId, clientNonce, delivery: "pending", composedAtMs: undefined, deliveredAtMs: undefined, readAtMs: undefined, readBy: undefined }
        : candidate)
    }));
    const retrySubmission = {
      nonce: clientNonce,
      agentId,
      prompt: entry.text.trim(),
      ...(previousSubmission?.richText == null ? {} : { richText: previousSubmission.richText }),
      ...(previousSubmission?.browserSessionId == null ? {} : { browserSessionId: previousSubmission.browserSessionId, browserContext: previousSubmission.browserContext }),
      attachments: retryAttachments,
      createdAtMs: enteredAt
    };
    const retryAccountSlot = acknowledgementScopeRef.current.accountSlot;
    const journaledRetry = sendJournalApprovalLifecycle.resendFailed({ submission: retrySubmission, onJournaled: () => {} });
    void journaledRetry.then((phase) => {
      if (phase !== "sent") return;
      if (accountScopeGenerationRef.current !== retryAccountGeneration || acknowledgementScopeRef.current.accountSlot !== retryAccountSlot) return;
      const cleared = retryDraftIdentity != null && composerDraftStore.clearDraftIfCurrent(retryDraftIdentity);
      const currentRecovery = composerDraftStore.snapshotsFor(retrySubmission.agentId).get().recovery;
      if (retryRecovery != null && currentRecovery != null && areComposerDraftsEqual(currentRecovery, retryRecovery)) {
        composerDraftStore.clearRecovery(retrySubmission.agentId);
      }
      if (cleared && activeAgentIdRef.current === retrySubmission.agentId) setComposerClearGeneration(current => current + 1);
      setNotice(current => current === retryNotice ? null : current);
    });
  }, [client, composerDraftStore, composerSubmissionQueue, notice, sendJournalApprovalLifecycle]);

  const cancelQueuedSend = useCallback((entry: TranscriptMessage) => {
    const captured = composerSubmissionQueue.snapshot().find(submission => submission.nonce === entry.clientNonce);
    if (entry.clientNonce != null && composerSubmissionQueue.cancelQueued(entry.clientNonce)) {
      const agentId = activeAgentIdRef.current;
      acknowledgementController.removeOptimistic({ accountSlot: acknowledgementScopeRef.current.accountSlot, nonce: entry.clientNonce });
      if (agentId.length > 0) composerDraftStore.recoverDraft(agentId, {
        prompt: captured?.prompt ?? entry.text.trim(),
        attachments: [...(captured?.attachments ?? entry.attachments ?? [])],
        ...((captured?.richText ?? entry.richText) == null ? {} : { richText: captured?.richText ?? entry.richText }),
        ...((captured?.replyToId ?? entry.replyToId) == null ? {} : { replyToId: captured?.replyToId ?? entry.replyToId }),
        ...(captured?.isFork === undefined ? {} : { isFork: captured.isFork }),
      });
      return;
    }
    removeTranscriptMessage(entry);
  }, [acknowledgementController, composerDraftStore, composerSubmissionQueue, removeTranscriptMessage]);

  const setAgentHiddenFromSidebar = useCallback((agentId: string, isHidden: boolean) => {
    void hiddenChatsMutationController.setAgentHiddenFromSidebar(agentId, isHidden).catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : String(error));
    });
  }, [hiddenChatsMutationController]);

  const unhide = useCallback((agentId: string) => {
    setAgentHiddenFromSidebar(agentId, false);
  }, [setAgentHiddenFromSidebar]);

  const hideAgent = useCallback((agentId: string) => {
    setAgentHiddenFromSidebar(agentId, true);
  }, [setAgentHiddenFromSidebar]);

  const renameAgent = async (agentId: string, name: string) => {
    if (client == null) return;
    const current = agentsRef.current.find((agent) => agent.id === agentId);
    if (current == null) return;
    const previousName = current.name;
    const description = current.description ?? (typeof current.raw.description === "string" ? current.raw.description : "");
    setAgents((agents) => agents.map((agent) => agent.id === agentId ? { ...agent, name } : agent));
    try {
      await client.call("updateAgent", { id: agentId, profile: { name, description } });
    } catch (error) {
      setAgents((agents) => agents.map((agent) => agent.id === agentId && agent.name === name ? { ...agent, name: previousName } : agent));
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const copyAgentId = (agentId: string) => {
    void navigator.clipboard.writeText(agentId);
  };

  const persistPinnedAgentIds = (next: readonly string[]) => {
    if (bridge == null) return;
    const nextIds = [...next];
    const version = ++pinnedStateVersionRef.current;
    pinnedAgentIdsRef.current = nextIds;
    setPinnedAgentIds(nextIds);
    void bridge.agent.setPinnedAgents(nextIds).then((value) => {
      if (version !== pinnedStateVersionRef.current || !Array.isArray(value)) return;
      pinnedAgentIdsRef.current = value;
      setPinnedAgentIds(value);
    }).catch(() => {});
  };

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L138405
  const toggleAgentPin = (agentId: string, isPinned: boolean) => {
    const current = pinnedAgentIdsRef.current;
    persistPinnedAgentIds(isPinned ? [...current, ...(current.includes(agentId) ? [] : [agentId])] : current.filter((id) => id !== agentId));
  };

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L49795
  const reorderPinnedAgents = (movedId: string, targetId: string, position: "before" | "after") => {
    persistPinnedAgentIds(movePinnedAgent(pinnedAgentIdsRef.current, movedId, targetId, position));
  };

  const setAgentUnread = async (agentId: string, isUnread: boolean) => {
    if (client == null) return;
    try {
      await client.call("setAgentUnread", { id: agentId, isUnread });
      setAgents((current) => current.map((agent) => agent.id === agentId ? { ...agent, ...(isUnread ? { hasUnread: true } : { hasUnread: undefined }) } : agent));
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };

  const duplicateAgent = async (agentId: string) => {
    if (client == null) return;
    setBusy(true);
    try {
      const result = await client.call("duplicateAgent", { id: agentId });
      const created = result && typeof result === "object" && "agent" in result ? (result as { agent: unknown }).agent : result;
      const projected = projectRendererAgent(created);
      await refreshRoster();
      if (projected != null) await openAgent(projected.id);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  const deleteAgentById = async (agentId: string) => {
    if (client == null) throw new Error("Coordinator unavailable");
    await client.call("deleteAgents", { ids: [agentId] });
    const remaining = agentsRef.current.filter((agent) => agent.id !== agentId);
    setAgents(remaining);
    completeRosterAgentIdsRef.current = remaining.map((agent) => agent.id);
    selectionStore.reconcile({ agentIds: remaining.map((agent) => agent.id), isRosterComplete: true, deferMissingSelection: deferImportSelectionRef.current });
  };

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js bytes 5502990-5504050
  // sFn: mounted section rename, move, delete-confirmation callbacks use the coordinator-backed edit surface.
  const renameSection = useCallback((sectionId: string, name: string) => {
    sidebarSectionsStore.commands.rename(sectionId, name);
  }, [sidebarSectionsStore]);
  const moveSection = useCallback((sectionId: string, targetId: string, position: "before" | "after") => {
    sidebarSectionsStore.commands.move(sectionId, targetId, position);
  }, [sidebarSectionsStore]);
  const moveAgentsToSection = useCallback((agentIds: readonly string[], sectionId: string) => {
    const current = sidebarSectionsStore.get();
    if (current == null) return;
    const next = moveAgentsToSidebarSection(current, agentIds, sectionId);
    if (next == null) return;
    sidebarSectionsStore.setSections(next);
  }, [sidebarSectionsStore]);
  const moveAgentsToNewSection = useCallback((agentIds: readonly string[]) => {
    return sidebarSectionsStore.commands.create(agentIds);
  }, [sidebarSectionsStore]);
  const requestDeleteSection = useCallback((section: { id: string; name: string }, confirmation: SidebarSectionDeleteTarget["confirmation"]) => {
    setDeleteSection({ id: section.id, name: section.name, confirmation });
  }, []);
  const deleteSectionById = useCallback(async (sectionId: string): Promise<void> => {
    sidebarSectionsStore.commands.remove(sectionId);
  }, [sidebarSectionsStore]);

  const finishOnboarding = async (agentId: string | null) => {
    setOnboardingOpen(false);
    await refreshRoster();
    if (agentId != null) await openAgent(agentId);
  };

  const orgChartIsAvailable = orgChartAvailability({
    gates: new Set(agentNetworkEnabled ? [ORG_CHART_GATE] : []),
    hasAgents: agents.length > 0
  }).kind === "available";
  const agentNetworkTrigger = useMemo(() => createAgentNetworkTrigger({
    isAvailable: orgChartIsAvailable,
    closeChooser: () => setOverlay(null),
    openOrgChart: () => setWorkspaceRoute("org-chart"),
  }), [orgChartIsAvailable]);
  const openPaletteFile = useCallback((file: { agentId: string }) => {
    void openAgent(file.agentId);
  }, [openAgent]);
  const openPaletteMessage = useCallback((message: CommandPaletteMessage) => {
    setPaletteMessageTarget({ agentId: message.agentId, entryId: message.entryId });
    void openAgent(message.agentId);
  }, [openAgent]);
  const openPaletteRoutine = useCallback((agentId: string) => {
    setAgentSettingsOpen(false);
    setChannelsInfoPaneOpen(false);
    setManageSharedRoomId(null);
    setRoutinesAutomationId(null);
    setRoutinesInfoPaneOpen(true);
    void openAgent(agentId);
  }, [openAgent]);
  const openTimelineAutomation = useCallback((automationId: string) => {
    if (automationId.trim().length === 0 || bridge == null || activeAgent == null || activeAgent.isGroup) return;
    setAgentSettingsOpen(false);
    setChannelsInfoPaneOpen(false);
    setComputerInfoOpen(false);
    setManageSharedRoomId(null);
    setRoutinesAutomationId(automationId);
    setRoutinesInfoPaneOpen(true);
  }, [activeAgent, bridge]);
  const openPaletteLink = useCallback((url: string) => {
    void bridge.openExternal(url).catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error)));
  }, [bridge]);
  useEffect(() => {
    settingsUpdateController.reset();
    if (account?.kind !== "logged-in") return () => settingsUpdateController.reset();
    void settingsUpdateController.connect();
    return () => settingsUpdateController.reset();
  }, [account?.kind, pinnedAccountKey, settingsUpdateController]);
  const openUpdateSettings = useCallback(() => {
    setSettingsSection("beta");
    setManageSharedRoomId(null);
    setOverlay("settings");
  }, []);
  const openUpdateRestartConfirm = useCallback(() => {
    const readyVersion = updateStatus?.state.type === "ready" ? updateStatus.state.version : null;
    if (readyVersion == null) return;
    void groupMembersRoot.alert.alert({
      title: "Update ready",
      description: `Restart to finish installing Praxa ${readyVersion}. Your agents and work will be right where you left them.`,
      confirmLabel: "Restart",
      confirmLeadingIcon: "cloud-download",
      pendingLabel: "Restarting…",
      cancelLabel: "Later",
      perform: async () => {
        const current = await settingsUpdateController.refresh();
        const currentVersion = current?.state.type === "ready" ? current.state.version : null;
        if (currentVersion !== readyVersion) return `Praxa ${readyVersion} is no longer staged. Praxa will offer the next build when it is ready.`;
        await settingsUpdateController.install();
        return null;
      }
    });
  }, [groupMembersRoot, settingsUpdateController, updateStatus]);
  const openCommandPaletteInfo = useCallback((section: CommandPaletteInfoSection) => {
    if (account?.kind !== "logged-in" || activeAgent == null) return;
    setCommandPaletteOpen(false);
    setOverlay(null);
    setGroupInfoPaneOpen(false);
    setAgentSettingsOpen(false);
    setRoutinesInfoPaneOpen(false);
    setRoutinesAutomationId(null);
    setChannelsInfoPaneOpen(false);
    setComputerInfoOpen(false);
    setManageSharedRoomId(null);
    if (section === "channels") {
      if (agentChannelsController == null) return;
      setChannelsInfoPaneOpen(true);
      return;
    }
    if (section === "members") {
      if (!activeAgent.isGroup || activeAgent.raw.isSharedRoom === true) return;
      setGroupInfoPaneOpen(true);
      return;
    }
    if (activeAgent.isGroup) {
      if (activeAgent.raw.isSharedRoom === true) return;
      setGroupInfoPaneOpen(true);
      return;
    }
    setAgentSettingsOpen(true);
  }, [account?.kind, activeAgent, agentChannelsController]);
  const openComputerUpdateConfirm = useCallback((action: CommandPaletteComputerUpdateAction) => {
    const content = projectComputerUpdateConfirmationContent(action, settingsComputerWorkingAgentNames);
    if (content == null || computerUpdateAction !== action) return;
    const forcePerform = async (): Promise<string | null> => {
      const result = await computerUpdateConfirmationController.confirm();
      if (result.kind === "failed" || result.kind === "blocked") return computerUpdateConfirmationController.getSnapshot().message;
      return null;
    };
    const perform = action === "busy-override"
      ? async (): Promise<string | null> => {
        queueSettingsComputerUpdate();
        return null;
      }
      : forcePerform;
    void groupMembersRoot.alert.alert({
      title: content.title,
      description: content.description,
      confirmLabel: content.confirmLabel,
      cancelLabel: content.cancelLabel,
      width: content.width,
      ...(content.secondary == null ? {} : {
        secondary: {
          label: content.secondary.label,
          destructive: content.secondary.destructive,
          perform: forcePerform
        }
      }),
      perform
    });
  }, [computerUpdateAction, computerUpdateConfirmationController, groupMembersRoot, queueSettingsComputerUpdate, settingsComputerWorkingAgentNames]);
  const updatePaletteCommand = useMemo(() => commandPaletteUpdateCommand({
    status: updateStatus,
    isStatusLoading: updateStatusLoading,
    actions: {
      check: () => settingsUpdateController.check(),
      openSettings: openUpdateSettings,
      openRestartConfirm: openUpdateRestartConfirm
    }
  }), [openUpdateRestartConfirm, openUpdateSettings, settingsUpdateController, updateStatus, updateStatusLoading]);
  const updatePaletteSearchQuery = useCallback((query: string) => {
    if (fileProvider != null) void fileProvider.setQuery(query);
    if (messageProvider != null) void messageProvider.setQuery(query);
  }, [fileProvider, messageProvider]);
  const paletteCommands = useMemo<CommandPaletteCommand[]>(() => {
    const commands: CommandPaletteCommand[] = [];
    for (const action of globalShortcutActions) {
      if (["sand.commandPalette", "sand.focusSearch", "sand.openSettings", "sand.openTools"].includes(action.id)) continue;
      commands.push({ id: `shortcut:${action.id}`, label: action.label, ariaLabel: action.description ?? action.label, keywords: ["keyboard", "shortcut", action.description ?? action.label], detail: "App", ...(action.hotkey ? { shortcut: shortcutLabel(action.hotkey) } : {}), run: () => { void action.run(); } });
    }
    if (activeAgent && client && transport === "connected") commands.push({
      id: "chat:export", label: "Export", ariaLabel: "Export chat", keywords: ["download", "markdown", "json", "save", "conversation"], detail: activeAgent.name,
      run: () => setExportTarget({ agentId: activeAgent.id, accountIdentity: paletteAccountIdentity })
    });
    const rootCommands = commandPaletteRootCommands({
      activeAgent: activeAgent ?? null,
      hasChannels: agentChannelsController != null,
      openInfoSection: openCommandPaletteInfo,
      computerUpdateAction,
      openComputerUpdateConfirm
    });
    if (orgChartIsAvailable) commands.push({
      id: "view:org-chart", label: "Network", ariaLabel: "Open organization chart", keywords: ["open", "organization", "network", "graph"], detail: "Views",
      run: () => { setOverlay(null); setWorkspaceRoute("org-chart"); }
    });
    if (hiddenAgents.length > 0) commands.push({
      id: "open-hidden-chats", label: "Hidden", ariaLabel: "Open hidden bots", keywords: ["hidden", "unhide", "hide", "sidebar", "bots"], detail: "Sidebar",
      run: () => setOverlay("hidden-chats")
    });
    commands.push(...rootCommands.filter((command) => command.id !== "update:computer"));
    if (bridge != null) {
      for (const section of SETTINGS_COMMANDS) commands.push({
        id: `settings:${section.id}`, label: section.label, ariaLabel: `Settings: ${section.label}`, keywords: section.keywords, detail: "Settings",
        ...(section.id === "general" && globalShortcutActions.find((action) => action.id === "sand.openSettings")?.hotkey ? { shortcut: shortcutLabel(globalShortcutActions.find((action) => action.id === "sand.openSettings")!.hotkey) } : {}),
        run: () => { setSettingsSection(section.id); setManageSharedRoomId(null); setOverlay("settings"); }
      });
      commands.push({
        id: "overlay:plugins", label: "Plugins", keywords: ["plugins", "marketplace", "tools", "skills", "mcp", "connectors", "customize"],
        ...(globalShortcutActions.find((action) => action.id === "sand.openTools")?.hotkey ? { shortcut: shortcutLabel(globalShortcutActions.find((action) => action.id === "sand.openTools")!.hotkey) } : {}),
        run: () => { setPluginReference(null); setPluginQuery(""); setOverlay("plugins"); }
      });
      for (const theme of THEME_COMMANDS) commands.push({
        id: `theme:${theme.preference}`, label: theme.label, keywords: theme.keywords, detail: "Settings · Appearance", isActive: themePreference === theme.preference,
        run: () => { void bridge.theme.set(theme.preference).then((state) => {
          setThemePreference(state.preference);
          setResolvedTheme(state.resolved);
          applyRootShellTheme(state.resolved);
          applyCursorWindowMaterials(state);
        }).catch((error: unknown) => setNotice(error instanceof Error ? error.message : String(error))); }
      });
    }
    const computerUpdateCommand = rootCommands.find((command) => command.id === "update:computer");
    if (computerUpdateCommand != null) commands.push(computerUpdateCommand);
    if (updatePaletteCommand != null) commands.push(updatePaletteCommand);
    return commands;
  }, [activeAgent, agentChannelsController, bridge, client, computerUpdateAction, globalShortcutActions, hiddenAgents.length, openCommandPaletteInfo, openComputerUpdateConfirm, orgChartIsAvailable, paletteAccountIdentity, themePreference, transport, updatePaletteCommand]);

  const showSignIn = bridge != null && account != null && account.kind !== "logged-in";
  const showRootLoading = bridge != null && account?.kind === "logged-in" && activeAgent == null && transport === "connecting" && !onboardingOpen;
  const showRootEmptyWorkspace = bridge != null && account?.kind === "logged-in" && transport === "connected" && hasLoadedAgents && agents.length === 0 && activeAgent == null && workspaceRoute == null && !onboardingOpen;
  const accessCoverComposition = useMemo(() => projectAccessCoverComposition({
    access: sandAccess,
    roster: accessRosterSnapshot,
    firstBox: accessFirstBox,
    rebuildStates: [
      rebuildMigrationStore.get(),
      ...(rebuildBoxStore == null ? [] : [rebuildBoxStore.get()]),
      ...(rebuildTransportStore == null ? [] : [rebuildTransportStore.get()])
    ]
  }), [accessFirstBox, accessRosterSnapshot, rebuildBoxStore, rebuildMigrationStore, rebuildRevision, rebuildTransportStore, sandAccess]);
  const showAccountGate = showSignIn || (account?.kind === "logged-in" && (onboardingOpen || accessCoverComposition.isVisible));
  const rosterAccessReadiness = selectRosterAccessReadiness({
    accountKey: account?.kind === "logged-in" ? pinnedAccountKey : null,
    agentIds: agents.map((agent) => agent.id),
    failure: rosterFailure,
    hasLoadedAgents,
    isPrivacyBlocked: privacyBlocked,
    isShowingRestoredRoster: false,
    loadState: rosterFailure != null || rosterLoadFailed ? "error" : transport === "connecting" ? "loading" : "ready",
    selectedAgentId: activeAgentId || null,
    transport
  });
  useEffect(() => {
    connectionController?.setReadiness({
      hasReachedBox: rosterAccessReadiness.hasReachedBox,
      isPrivacyBlocked: rosterAccessReadiness.isPrivacyBlocked,
      failureCode: rosterAccessReadiness.rosterFailureCode
    });
  }, [connectionController, rosterAccessReadiness.hasReachedBox, rosterAccessReadiness.isPrivacyBlocked, rosterAccessReadiness.rosterFailureCode]);
  const rosterListStatus = rosterAccessReadiness.isLoaded
    ? agents.length === 0
      ? <RosterStatus kind="empty" />
      : visibleAgents.length === 0
        ? <RosterStatus kind="all-hidden" onShowHiddenBots={() => setOverlay("hidden-chats")} />
        : null
    : null;
  const pageRosterLoading = !hasLoadedAgents && rosterFailure == null && !rosterLoadFailed && (transport === "connecting" || transport === "connected");
  const pageRosterError = rosterFailure != null || rosterLoadFailed ? "The latest agent roster could not be loaded." : null;
  const orgChartRosterStatus = rosterAccessReadiness.isPrivacyBlocked ? "unavailable"
    : isRosterRetrying || transport === "connecting" ? "loading"
      : pageRosterError != null ? "error"
        : client == null || !rosterAccessReadiness.isConnected ? "unavailable"
          : rosterAccessReadiness.isLoaded ? "ready" : "loading";
  const orgChartRosterError = rosterAccessReadiness.isPrivacyBlocked ? "Agent network access is blocked for this account."
    : pageRosterError ?? (orgChartRosterStatus === "unavailable" ? "Connect to your computer to load the agent network." : null);
  const retryOrgChartRoster = client == null || !rosterAccessReadiness.isConnected ? undefined : () => {
    if (isRosterRetrying || workspaceOwner.current.accountKey !== transcriptAccountSlot
      || accountScopeGenerationRef.current !== workspaceAccountGeneration) return;
    void refreshRoster().catch(() => {});
  };
  const groupInfoPaneRoute = projectGroupInfoPaneRoute({
    agent: activeAgent ?? null,
    accountKey: account?.kind === "logged-in" ? pinnedAccountKey : null,
    accountGeneration: groupMembersRoot.roster.getAccountGeneration(),
    onOpenAgentChat: openGroupMemberChat
  });
  const groupMemberAgent = groupInfoPaneRoute == null || activeAgent == null
    ? null
    : projectGroupMemberAgent({
        ...activeAgent.raw,
        id: activeAgent.id,
        name: activeAgent.name,
        isGroup: activeAgent.isGroup,
        memberIds: activeAgent.memberIds
      });
  const sharedRoomTrigger = useMemo<SharedRoomHeaderTriggerProps | undefined>(() => {
    if (sharedRoomContext == null || sharedRoomId == null || sharedRoomProvider == null) return undefined;
    return {
      roomId: sharedRoomId,
      pendingJoinRequests: sharedRoomSnapshot.state?.pendingJoinRequests ?? [],
      isEnabled: sharedRoomSnapshot.state?.isEnabled === true,
      disabled: sharedRoomSnapshot.isLoading || sharedRoomSnapshot.transport === "down",
      onOpen: () => {
        setGroupInfoPaneOpen(false);
        setAgentSettingsOpen(false);
        setRoutinesInfoPaneOpen(false);
        setChannelsInfoPaneOpen(false);
        setComputerInfoOpen(false);
        setManageSharedRoomId(sharedRoomId);
      }
    };
  }, [sharedRoomContext, sharedRoomId, sharedRoomProvider, sharedRoomSnapshot.isLoading, sharedRoomSnapshot.state, sharedRoomSnapshot.transport]);
  const sharedRoomDialogOpen = manageSharedRoomId != null && sharedRoomContext?.roomId === manageSharedRoomId;
  const isTranscriptReadPending = activeAgent != null && transcriptReadRequest?.agentId === activeAgent.id
    && transcriptReadRequest.accountScopeGeneration === accountScopeGenerationRef.current
    && transcriptReadRequest.transportScopeGeneration === transportScopeGenerationRef.current
    && transcriptReadRequest.requestGeneration === openAgentRequestGenerationRef.current;
  const activeTranscriptReadFailure = activeAgent != null && transcriptLoadError?.agentId === activeAgent.id
    && transcriptLoadError.accountScopeGeneration === accountScopeGenerationRef.current ? transcriptLoadError.failure : undefined;
  const transcriptReadFailure = useMemo(() => activeTranscriptReadFailure
    ? { ...activeTranscriptReadFailure, ...(isTranscriptReadPending ? { retrying: true as const } : {}) } : undefined,
    [activeTranscriptReadFailure, isTranscriptReadPending]);
  const activeAgentConnectionFailure = useMemo(() => parseChatConnectionFailure(activeAgent?.currentActivity), [activeAgent?.currentActivity]);
  const isTranscriptReadReconnecting = activeAgent != null && agentActivityPresentation({ ...activeAgent, isHostReachable: transport === "connected" }).phase === "reconnecting";
  const isTranscriptConnectionReadPending = isTranscriptReadPending || activeAgentConnectionFailure?.retrying === true;

  const navigateWorkspace = (page: CodexPage | "profile") => {
    setWorkspaceRoute(page);
    if (page !== "projects") uiLayoutStore.setSidebarLayout({ ...uiLayoutStore.sidebarLayout.get(), isCollapsed: false });
    setOverlay(null);
    setCommandPaletteOpen(false);
    setAgentSettingsOpen(false);
    setGroupInfoPaneOpen(false);
    setRoutinesInfoPaneOpen(false);
    setChannelsInfoPaneOpen(false);
    setComputerInfoOpen(false);
    setManageSharedRoomId(null);
    setPluginReference(null);
    setPluginQuery("");
  };

  const hasContextSidebar = workspaceRoute !== "projects" && workspaceRoute !== "profile" && !renderedSidebarLayout.isCollapsed;
  const reduceSidebarMotion = useReducedMotion();
  const [sidebarMotion, setSidebarMotion] = useState<{ open: boolean; width: number; route: typeof workspaceRoute } | null>(null);
  // Only pointer toggles animate. Restoring a layout, navigating, keyboard
  // shortcuts and resizing stay immediate; rapid toggles retarget the CSS transition.
  const animateSidebar = !reduceSidebarMotion && sidebarMotion != null
    && sidebarMotion.open === hasContextSidebar
    && sidebarMotion.width === renderedSidebarLayout.expandedWidth
    && sidebarMotion.route === workspaceRoute;
  const toggleWorkspaceSidebar = (event?: React.MouseEvent<HTMLButtonElement>) => {
    if (workspaceRoute === "projects" || workspaceRoute === "profile") return;
    finishSidebarResize();
    const current = uiLayoutStore.sidebarLayout.get();
    if (!current.isCollapsed && document.activeElement instanceof Element && document.activeElement.closest("#cw-context-sidebar, .cw-sidebar-resize-handle")) {
      document.querySelector<HTMLButtonElement>('.cw-titlebar-actions button[aria-controls="cw-context-sidebar"]')?.focus({ preventScroll: true });
    }
    setSidebarMotion(event != null && event.detail > 0 && !reduceSidebarMotion
      ? { open: current.isCollapsed, width: renderedSidebarLayout.expandedWidth, route: workspaceRoute }
      : null);
    uiLayoutStore.setSidebarLayout({ ...current, isCollapsed: !current.isCollapsed });
  };
  toggleWorkspaceSidebarRef.current = toggleWorkspaceSidebar;
  const workspaceSidebarHeader = <WorkspaceSidebarHeader page={workspaceRoute} onNewChat={() => startNewChat()} onCreateAgent={() => setAgentCreationKind("bot")} onSearch={() => {
    if (workspaceRoute === "calendar") { document.querySelector<HTMLButtonElement>(".calendar-toolbar [aria-label=\"Search calendar events\"]")?.click(); return; }
    const search = document.querySelector<HTMLInputElement>(".cw-main-surface input[type=search]");
    if (workspaceRoute != null && workspaceRoute !== "home" && search) search.focus();
    else setCommandPaletteOpen(true);
  }} />;

  const workspaceHistoryIndex = (direction: -1 | 1) => {
    const history = workspaceHistoryRef.current;
    for (let index = history.index + direction; index >= 0 && index < history.entries.length; index += direction) {
      const target = history.entries[index];
      if (target.page != null || agentsRef.current.some((agent) => agent.id === target.agentId && !agent.isHidden)) return index;
    }
    return null;
  };
  const navigateWorkspaceHistory = (direction: -1 | 1) => {
    const index = workspaceHistoryIndex(direction);
    if (index == null) return;
    const history = workspaceHistoryRef.current;
    const target = history.entries[index];
    workspaceHistoryRef.current = { ...history, index };
    setWorkspaceHistory(workspaceHistoryRef.current);
    if (target.page == null) void openAgent(target.agentId);
    else if (target.page === "org-chart") setWorkspaceRoute(target.page);
    else navigateWorkspace(target.page);
  };
  navigateWorkspaceHistoryRef.current = navigateWorkspaceHistory;
  const workspaceControlTitle = (label: string, shortcutId: "sand.navigateBack" | "sand.navigateForward" | "sand.toggleSidebar") => {
    const hotkey = globalShortcutActions.find((action) => action.id === shortcutId)?.hotkey;
    return hotkey ? `${label} (${shortcutLabel(hotkey)})` : label;
  };

  const scopedRightTabs = rightWorkspaceAccount === transcriptAccountSlot ? rightWorkspaceTabs.filter((tab) => (tab.kind !== "insights" || workspaceRoute != null) && (!tab.mainConversation || isChatBrowserMode && tab.agentId === activeAgentId)) : [];
  const effectiveRightWorkspaceActiveId = scopedRightTabs.some((tab) => tab.id === rightWorkspaceActiveId) ? rightWorkspaceActiveId : scopedRightTabs[0]?.id ?? null;
  const isRightWorkspaceVisible = transcriptAccountSlot != null && rightWorkspaceAccount === transcriptAccountSlot && rightWorkspaceOpen;
  const mainDraftAttachmentOwner = useMemo(() => createDraftAttachmentPreviewOwner({
    scopeKey: JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, "composer", activeAgentId]), readers: bridge,
    assertCurrent: () => {
      if (!transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot || accountScopeGenerationRef.current !== workspaceAccountGeneration) throw new Error("The draft account changed.");
    },
    attachmentsFor: () => { const snapshot = composerDraftStore.snapshotsFor(activeAgentId).get(); return (snapshot.draft ?? snapshot.recovery)?.attachments ?? []; },
  }), [transcriptAccountSlot, workspaceAccountGeneration, activeAgentId, bridge, composerDraftStore]);
  const homeDraftAttachmentOwner = useMemo(() => createDraftAttachmentPreviewOwner({
    scopeKey: JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, "home"]), readers: bridge,
    assertCurrent: () => {
      if (!transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot || accountScopeGenerationRef.current !== workspaceAccountGeneration) throw new Error("The draft account changed.");
    },
    attachmentsFor: () => homeAttachmentsRef.current,
  }), [transcriptAccountSlot, workspaceAccountGeneration, bridge]);
  const projectedArtifacts = useMemo(() => Object.entries(entriesByAgent).flatMap(([agentId, feed]) => workspaceArtifactsFromEntries(agentId, feed)), [entriesByAgent]);
  const artifactInventory = useMemo(() => ({ current: [] as readonly WorkspaceArtifact[] }), [transcriptAccountSlot, workspaceAccountGeneration, boxRuntime]);
  artifactInventory.current = retainWorkspaceArtifacts(artifactInventory.current, projectedArtifacts);
  const artifacts = artifactInventory.current;
  const artifactPaths = useMemo(() => new Set(artifacts.map((artifact) => artifact.path)), [artifacts]);
  const liveArtifactPaths = useRef(artifactPaths);
  liveArtifactPaths.current = artifactPaths;
  const assertWorkspaceArtifactOwner = useCallback(() => {
    if (!transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot || workspaceOwner.current.mode !== boxRuntime
      || accountScopeGenerationRef.current !== workspaceAccountGeneration) throw new Error("The workspace account changed.");
  }, [transcriptAccountSlot, boxRuntime, workspaceAccountGeneration]);
  const legacyArtifactProvider: WorkspaceFilesProvider = useMemo(() => ({
    scopeKey: `${transcriptAccountSlot ?? "signed-out"}:artifacts:${boxRuntime}:${workspaceAccountGeneration}`, label: "Chat artifacts",
    listDirectory: async () => { assertWorkspaceArtifactOwner(); return { rootPath: "", path: "", parentPath: null, entries: artifactInventory.current }; },
    readText: async (path) => {
      assertWorkspaceArtifactOwner();
      if (!liveArtifactPaths.current.has(path)) throw new Error("This artifact is no longer in the current account’s transcript.");
      const text: unknown = await bridge.readAttachmentText(path);
      assertWorkspaceArtifactOwner();
      if (!liveArtifactPaths.current.has(path)) throw new Error("This artifact is no longer in the current account’s transcript.");
      return typeof text === "string" ? { kind: "text", text: text.slice(0, 512 * 1024), truncated: text.length > 512 * 1024, bytes: text.length } : text as Awaited<ReturnType<WorkspaceFilesProvider["readText"]>>;
    },
    readBytes: async (path, maxBytes) => {
      assertWorkspaceArtifactOwner();
      if (!liveArtifactPaths.current.has(path)) throw new Error("This artifact is unavailable.");
      const result = await bridge.readAttachmentBytes(path, maxBytes);
      assertWorkspaceArtifactOwner();
      if (!liveArtifactPaths.current.has(path)) throw new Error("This artifact is unavailable.");
      return result;
    },
    resolveMedia: async (path) => {
      assertWorkspaceArtifactOwner();
      if (!liveArtifactPaths.current.has(path)) throw new Error("This artifact is unavailable.");
      const result = await bridge.resolveAttachmentMedia(path);
      assertWorkspaceArtifactOwner();
      if (!liveArtifactPaths.current.has(path)) throw new Error("This artifact is unavailable.");
      return result;
    },
  }), [bridge, transcriptAccountSlot, boxRuntime, workspaceAccountGeneration, assertWorkspaceArtifactOwner]);
  const assertArtifactAccount = useCallback(() => {
    assertWorkspaceArtifactOwner();
    if (boxRuntime !== "e2b") throw new Error("The shared workspace runtime changed.");
  }, [assertWorkspaceArtifactOwner, boxRuntime]);
  const artifactProvider: WorkspaceFilesProvider = useMemo(() => boxRuntime === "e2b" && client && transcriptAccountSlot
    ? createPraxaWorkspaceArtifactsProvider({ client, accountKey: transcriptAccountSlot, agentId: activeAgentId,
      assertCurrent: assertArtifactAccount, artifacts, artifactsFor: () => artifactInventory.current, fallback: legacyArtifactProvider }) : legacyArtifactProvider,
  [boxRuntime, client, transcriptAccountSlot, activeAgentId, workspaceAccountGeneration, artifacts, legacyArtifactProvider, assertArtifactAccount]);
  const artifactProviders = useMemo(() => new Map<string, WorkspaceFilesProvider>(),
    [boxRuntime, client, transcriptAccountSlot, workspaceAccountGeneration, artifacts, legacyArtifactProvider]);
  const artifactProviderFor = useCallback((agentId: string): WorkspaceFilesProvider => {
    if (boxRuntime !== "e2b" || !client || !transcriptAccountSlot) return legacyArtifactProvider;
    const existing = artifactProviders.get(agentId);
    if (existing) return existing;
    const provider = createPraxaWorkspaceArtifactsProvider({ client, accountKey: transcriptAccountSlot, agentId,
      assertCurrent: assertArtifactAccount, artifacts, artifactsFor: () => artifactInventory.current, fallback: legacyArtifactProvider });
    artifactProviders.set(agentId, provider);
    return provider;
  }, [boxRuntime, client, transcriptAccountSlot, artifactProviders, artifacts, legacyArtifactProvider, assertArtifactAccount]);
  const artifactProviderReader = useRef(artifactProviderFor);
  useLayoutEffect(() => { artifactProviderReader.current = artifactProviderFor; }, [artifactProviderFor]);
  const attachmentPreviewReadersFor = useCallback((agentId: string): AttachmentFileReaders => {
    const shared = (path: string): WorkspaceFilesProvider | null => {
      if (boxRuntime !== "e2b") return null;
      if (isPraxaArtifactPath(path)) return artifactProviderReader.current(agentId);
      if (!path.startsWith("/workspace/")) return null;
      if (!client || !transcriptAccountSlot) throw new Error("The shared workspace is unavailable.");
      return createPraxaWorkspaceFilesProvider({ client, accountKey: transcriptAccountSlot, agentId, assertCurrent: assertWorkspaceArtifactOwner });
    };
    return {
      readAttachmentText: path => { assertWorkspaceArtifactOwner(); return shared(path)?.readText(path) ?? bridge.readAttachmentText(path); },
      readAttachmentBytes: (path, maxBytes) => { assertWorkspaceArtifactOwner(); return shared(path)?.readBytes(path, maxBytes) ?? bridge.readAttachmentBytes(path, maxBytes); },
      resolveAttachmentMedia: path => { assertWorkspaceArtifactOwner(); return shared(path)?.resolveMedia(path) ?? bridge.resolveAttachmentMedia(path); },
    };
  }, [boxRuntime, bridge, client, transcriptAccountSlot, assertWorkspaceArtifactOwner]);
  const spacesMedia = useMemo(() => transcriptAccountSlot ? createSpacesMediaAdapter({
    accountKey: transcriptAccountSlot, client, assertCurrent: assertWorkspaceArtifactOwner,
    artifactsFor: () => artifactInventory.current,
    ...(boxRuntime === "e2b" ? { listArtifactsFor: (agentId: string, cursor?: string) => {
      assertWorkspaceArtifactOwner();
      const provider = artifactProviderReader.current(agentId);
      if (!provider.listArtifacts) throw new Error("The file library is unavailable in this connection.");
      return provider.listArtifacts(cursor);
    } } : {}),
    entriesFor: id => entriesByAgentRef.current[id] ?? EMPTY_ENTRIES,
    readersFor: attachmentPreviewReadersFor,
  }) : null, [transcriptAccountSlot, client, assertWorkspaceArtifactOwner, attachmentPreviewReadersFor]);
  useStrictModeSafeDisposal(spacesMedia);
  const spacesAccountScope = useSpacesAccountScope(transcriptAccountSlot);
  const spacesImages = useMemo(() => transcriptAccountSlot && (bridge.contentStudio || client && spacesAccountScope) ? createSpacesImageService({
    accountKey: transcriptAccountSlot, bridge: bridge.contentStudio, assertCurrent: assertWorkspaceArtifactOwner,
    ...(client && spacesAccountScope ? { native: request => client.call("spacesImages", { ...request, accountScope: spacesAccountScope }) } : {}),
  }) : null, [transcriptAccountSlot, spacesAccountScope, client, bridge.contentStudio, assertWorkspaceArtifactOwner]);
  useStrictModeSafeDisposal(spacesImages);
  const siteSubmissionRef = useRef<(input: SpacesSiteSubmission) => Promise<{ agentId: string; nonce: string }>>(async () => { throw new Error("Connect to Praxa to create a site."); });
  siteSubmissionRef.current = async input => {
    assertWorkspaceArtifactOwner();
    const result = await createAgent(input.prompt, undefined, [], undefined, {
      clientNonce: input.requestKey, creationNonce: `${input.requestKey}:chat`, title: input.title,
      onChatCreated: input.onChatCreated, open: false,
    });
    assertWorkspaceArtifactOwner();
    if (!result) throw new Error("The site request was not confirmed. Check the existing request before creating another.");
    return result;
  };
  const spacesSites = useMemo(() => transcriptAccountSlot && client ? createSpacesSiteService({
    accountKey: transcriptAccountSlot, hostingAccountScope: spacesAccountScope ?? undefined, client, assertCurrent: assertWorkspaceArtifactOwner,
    workspace: { pagesFor: () => localWorkspace.getSnapshot().pages, createPage: draft => localWorkspace.createPage(draft), updatePage: (id, draft) => localWorkspace.updatePage(id, draft) },
    submitSite: input => siteSubmissionRef.current(input),
    artifactProviderFor: agentId => artifactProviderReader.current(agentId),
  }) : null, [transcriptAccountSlot, spacesAccountScope, client, localWorkspace, assertWorkspaceArtifactOwner]);
  useStrictModeSafeDisposal(spacesSites);
  const mainTranscriptAttachmentOwner = useMemo(() => createTranscriptAttachmentPreviewOwner({
    scopeKey: JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, boxRuntime, "transcript", activeAgentId]),
    assertCurrent: assertWorkspaceArtifactOwner,
    entriesFor: () => {
      const feed = entriesByAgentRef.current[activeAgentId] ?? EMPTY_ENTRIES;
      const pagination = transcriptPaginationController.getSnapshot();
      return pagination.agentId === activeAgentId && pagination.accountSlot === transcriptAccountSlot
        ? mergeOlderTranscriptEntries(feed, pagination.entries) : feed;
    },
    readersFor: () => attachmentPreviewReadersFor(activeAgentId),
  }), [transcriptAccountSlot, workspaceAccountGeneration, boxRuntime, activeAgentId, assertWorkspaceArtifactOwner, transcriptPaginationController, attachmentPreviewReadersFor]);
  const resolveArtifactMedia = useCallback(async (artifact: WorkspaceArtifact): Promise<AttachmentMedia | null> => {
    assertWorkspaceArtifactOwner();
    const media = await artifactProviderReader.current(artifact.agentId).resolveMedia(artifact.path);
    assertWorkspaceArtifactOwner();
    return media;
  }, [assertWorkspaceArtifactOwner]);
  const downloadArtifact = useCallback(async (artifact: WorkspaceArtifact): Promise<void> => {
    assertWorkspaceArtifactOwner();
    await downloadWorkspaceFile(artifactProviderReader.current(artifact.agentId), artifact, assertWorkspaceArtifactOwner);
  }, [assertWorkspaceArtifactOwner]);
  const sharedAttachment = (path: string) => boxRuntime === "e2b" && (isPraxaArtifactPath(path) || path.startsWith("/workspace/"));
  workspaceAttachmentReadersRef.current = {
    readAttachmentBytes: (path, maxBytes) => sharedAttachment(path)
      ? artifactProviderFor(artifacts.find(item => item.path === path)?.agentId ?? activeAgentId).readBytes(path, maxBytes)
      : bridge.readAttachmentBytes(path, maxBytes),
    resolveAttachmentMedia: path => sharedAttachment(path)
      ? artifactProviderFor(artifacts.find(item => item.path === path)?.agentId ?? activeAgentId).resolveMedia(path)
      : bridge.resolveAttachmentMedia(path),
    downloadAttachment: async (path, suggestedName) => {
      if (!sharedAttachment(path)) return bridge.downloadAttachment(path, suggestedName);
      const artifact = artifacts.find(item => item.path === path);
      return downloadWorkspaceFile(artifactProviderFor(artifact?.agentId ?? activeAgentId), artifact ?? {
        path, name: suggestedName ?? path.split("/").at(-1) ?? "download", kind: "file", modifiedAt: 0,
      }, assertArtifactAccount);
    },
  };
  const selectRightTab = (id: string) => {
    if (scopedRightTabs.length === 0) setRightWorkspaceWidth(getDefaultRightWorkspaceWidth(shellPaneMetrics.workspace || window.innerWidth - 52 - (hasContextSidebar ? renderedSidebarLayout.expandedWidth : 0), window.innerHeight - 44));
    setRightWorkspaceActiveId(id); setRightWorkspaceOpen(true);
  };
  const closeWorkspacePanel = () => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && (rightWorkspaceHeaderHost?.contains(focused)
      || mainWorkspaceRef.current?.contains(focused) && focused.closest(".cw-right-workspace"))) focused.blur();
    setRightWorkspaceOpen(false);
    requestAnimationFrame(() => mainWorkspaceRef.current?.closest(".cw-shell")
      ?.querySelector<HTMLButtonElement>('.cw-titlebar-actions--right button[aria-label="Show workspace panel"]')
      ?.focus({ preventScroll: true }));
  };
  const closeRightTabs = (ids: readonly string[]) => {
    if (rightWorkspaceAccount !== transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot) return;
    const requested = new Set(ids);
    if (ids.length === 1 && scopedRightTabs.find(tab => tab.id === ids[0])?.mainConversation) { closeWorkspacePanel(); return; }
    const closing = scopedRightTabs.filter(tab => requested.has(tab.id) && !tab.mainConversation && tab.canClose !== false);
    const closingIds = new Set(closing.map(tab => tab.id));
    const next = scopedRightTabs.filter(tab => !closingIds.has(tab.id));
    setRightWorkspaceTabs(current => current.filter(tab => !closingIds.has(tab.id)));
    if (effectiveRightWorkspaceActiveId && closingIds.has(effectiveRightWorkspaceActiveId)) {
      const previousIndex = scopedRightTabs.findIndex(tab => tab.id === effectiveRightWorkspaceActiveId);
      setRightWorkspaceActiveId(next[Math.min(Math.max(0, previousIndex - 1), next.length - 1)]?.id ?? null);
    }
    for (const tab of closing) if (tab.kind === "browser") void localWorkspace.removeBrowser(tab.id).catch(error => setNotice(String(error)));
    if (next.length === 0) closeWorkspacePanel();
  };
  const closeRightTab = (id: string) => closeRightTabs([id]);
  const rightTabSourceTitle = (tab: (typeof rightWorkspaceTabs)[number]) => {
    if (tab.mainConversation) return "Conversation";
    if (tab.kind === "insights") return "Insights";
    if (tab.file) return tab.file.name;
    if (tab.kind === "browser") return localWorkspaceSnapshot.browsers.find(browser => browser.id === tab.id)?.title || "Browser";
    if (tab.kind === "page" || tab.kind === "markdown") return localWorkspaceSnapshot.pages.find(page => page.id === tab.pageId)?.title || "Untitled page";
    return tab.kind === "computer" ? "Desktop" : tab.kind === "chat" ? "Side chat" : tab.kind === "files" ? "Files" : tab.kind === "subagents" ? "Subagents" : "Artifacts";
  };
  const renameRightTab = (id: string, title: string | null) => {
    if (rightWorkspaceAccount !== transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot) return;
    if (!scopedRightTabs.some(tab => tab.id === id && tab.canRename !== false)) return;
    const customTitle = title?.trim() || undefined;
    setRightWorkspaceTabs(current => current.map(tab => tab.id === id ? { ...tab, label: customTitle ?? rightTabSourceTitle(tab), customTitle } : tab));
  };
  const moveRightTab = (id: string, side: "left" | "right") => {
    if (rightWorkspaceAccount !== transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot
      || !scopedRightTabs.some(tab => tab.id === id && !tab.mainConversation && tab.canMove !== false)) return;
    selectRightTab(id);
    setRightWorkspaceWidthMode("unified");
    setRightWorkspacePaneSide(side);
  };
  const reorderRightTabs = (ids: readonly string[]) => {
    if (rightWorkspaceAccount !== transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot) return;
    const visible = new Set(scopedRightTabs.map(tab => tab.id));
    if (ids.length !== visible.size || new Set(ids).size !== visible.size || ids.some(id => !visible.has(id))) return;
    setRightWorkspaceTabs(current => {
      const byId = new Map(current.map(tab => [tab.id, tab]));
      let index = 0;
      return current.map(tab => visible.has(tab.id) ? byId.get(ids[index++]) ?? tab : tab);
    });
  };
  const openRightFile = (file: WorkspaceFileEntry, artifact?: WorkspaceArtifact, localFile = false) => {
    const fileScopeKey = localFile ? localWorkspaceFilesProvider?.scopeKey : undefined;
    if (localFile && !fileScopeKey) return;
    const id = artifact ? `artifact:${artifact.id}` : `file:${fileScopeKey ?? workspaceFilesProvider?.scopeKey ?? ""}:${file.path}`;
    setRightWorkspaceTabs((current) => current.some((tab) => tab.id === id) ? current : [...current, { id, kind: "files", label: file.name, icon: <CursorIcon name={/\.(md|markdown)$/i.test(file.name) ? "file-text" : "file"} size={14} />, file, filePreviewState: createWorkspaceFilePreviewTabState(), artifact, fileScopeKey, localFile }]);
    selectRightTab(id);
  };
  const assertIntelligentUiOwner = (agentId: string) => {
    if (boxRuntime !== "e2b" || !client || account?.kind !== "logged-in" || transportRef.current !== "connected"
      || !transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot
      || accountScopeGenerationRef.current !== workspaceAccountGeneration || activeAgentIdRef.current !== agentId) {
      throw new Error("This result’s account or conversation changed. Reopen its chat to continue.");
    }
  };
  const currentIntelligentUiSurface = (agentId: string, supplied: GenUiSurface) => {
    assertIntelligentUiOwner(agentId);
    const pagination = transcriptPaginationController.getSnapshot();
    const feed = entriesByAgentRef.current[agentId] ?? EMPTY_ENTRIES;
    const currentEntries = pagination.agentId === agentId && pagination.accountSlot === transcriptAccountSlot
      ? mergeOlderTranscriptEntries(feed, pagination.entries) : feed;
    let found: { surface: GenUiSurface; entryId: string; timestampMs: number } | undefined;
    for (const entry of currentEntries) {
      const surface = entry.kind === "message" && entry.role === "assistant"
        ? entry.genUiSurface ?? entry.sendMessageText?.message.genUiSurface
        : entry.kind === "send-message" && entry.message.type === "text" ? entry.message.genUiSurface : undefined;
      if (surface?.surfaceId !== supplied.surfaceId) continue;
      if (!found || surface.revision > found.surface.revision) found = { surface, entryId: entry.id,
        timestampMs: "timestampMs" in entry && typeof entry.timestampMs === "number" ? entry.timestampMs : 0 };
    }
    if (!found || found.surface.revision !== supplied.revision || JSON.stringify(found.surface) !== JSON.stringify(supplied)) {
      throw new Error("This recorded result changed. Refresh it before continuing.");
    }
    return found;
  };
  const openIntelligentUiArtifact = async (agentId: string, supplied: GenUiArtifactReference, surface: GenUiSurface) => {
    const owner = currentIntelligentUiSurface(agentId, surface);
    const reference = owner.surface.artifacts.find(item => item.artifactId === supplied.artifactId);
    if (!reference || JSON.stringify(reference) !== JSON.stringify(supplied)) throw new Error("This file reference changed.");
    const path = `praxa-artifact:${reference.artifactId}`;
    if (!isPraxaArtifactPath(path)) throw new Error("This saved file has an invalid artifact identity.");
    // Both inventory metadata and canonical references resolve bytes through
    // the existing authenticated reader, which checks exact chat ownership.
    const artifact = artifactInventory.current.find(item => item.agentId === agentId && item.id === reference.artifactId) ?? {
      id: reference.artifactId, agentId, entryId: owner.entryId, timestampMs: owner.timestampMs,
      path, name: reference.name, kind: "file" as const, size: reference.sizeBytes, mimeType: reference.mediaType,
    };
    currentIntelligentUiSurface(agentId, surface);
    openRightFile(artifact, artifact);
  };
  const invokeIntelligentUiAction = async (agentId: string, supplied: GenUiActionReference, surface: GenUiSurface) => {
    const owner = currentIntelligentUiSurface(agentId, surface);
    const action = owner.surface.actions.find(item => item.actionId === supplied.actionId);
    if (!action || JSON.stringify(action) !== JSON.stringify(supplied) || action.surfaceRevision !== owner.surface.revision
      || Date.parse(action.expiresAt) <= Date.now() || surface.family === "approval" || surface.family === "browser_takeover") {
      throw new Error("This recorded action changed or expired. Refresh the result.");
    }
    const idempotencyKey = await genUiActionIdempotencyKey({ accountKey: transcriptAccountSlot!, conversationId: agentId }, owner.surface, action);
    currentIntelligentUiSurface(agentId, surface);
    // Resource, operation, and authorization fields come from the coordinator’s
    // current canonical reducer, never from this presentation callback.
    const result = await client!.call("invokePraxaGenUiAction", { agentId, surfaceId: surface.surfaceId,
      surfaceRevision: surface.revision, actionId: action.actionId, idempotencyKey }) as CoordinatorGenUiActionResponse;
    assertIntelligentUiOwner(agentId);
    if (!result || typeof result.status !== "string" || typeof result.operationId !== "string") throw new Error("The operation returned an invalid status.");
    return result;
  };
  const openAttachmentPreview = (attachment: DraftAttachment, provider: WorkspaceFilesProvider, trigger?: HTMLButtonElement) => {
    if (!transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot || accountScopeGenerationRef.current !== workspaceAccountGeneration) throw new Error("The attachment account changed.");
    const file = draftAttachmentFile(attachment);
    const id = `attachment:${provider.scopeKey}`;
    setRightWorkspaceTabs(current => current.some(tab => tab.id === id)
      ? current.map(tab => tab.id === id ? { ...tab, file, attachmentFileProvider: provider, label: tab.customTitle || file.name } : tab)
      : [...current, { id, kind: "files", label: file.name, icon: <CursorIcon name="file" size={14} />, file, filePreviewState: createWorkspaceFilePreviewTabState(), attachmentFileProvider: provider }]);
    selectRightTab(id);
    setRightWorkspaceFocusRequest({ accountKey: transcriptAccountSlot, generation: workspaceAccountGeneration, tabId: id,
      source: trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null) });
  };
  const attachmentPreviewOpener = useRef(openAttachmentPreview);
  useLayoutEffect(() => { attachmentPreviewOpener.current = openAttachmentPreview; });
  const mainTranscriptAttachmentActions = useMemo(() => createTranscriptAttachmentActionsProvider({
    owner: mainTranscriptAttachmentOwner, assertCurrent: assertWorkspaceArtifactOwner,
    onOpen: (attachment, provider, trigger) => attachmentPreviewOpener.current(attachment, provider, trigger),
  }), [mainTranscriptAttachmentOwner, assertWorkspaceArtifactOwner]);
  const openChatApprovals = (agentId: string, restoreFocus?: () => void) => {
    if (boxRuntime !== "e2b" || !client || transport !== "connected" || account?.kind !== "logged-in"
      || workspaceOwner.current.accountKey !== transcriptAccountSlot || accountScopeGenerationRef.current !== workspaceAccountGeneration
      || !agentsRef.current.some(agent => agent.id === agentId)) return;
    setApprovalTarget({ agentId, accountIdentity: paletteAccountIdentity, accountGeneration: workspaceAccountGeneration, restoreFocus });
  };
  const renderSideChatApprovalPanel = (agentId: string, connected: boolean, visible: boolean) => {
    if (boxRuntime !== "e2b" || !client || account?.kind !== "logged-in" || !agents.some(agent => agent.id === agentId)
      || approvalTarget?.agentId === agentId && approvalTarget.accountIdentity === paletteAccountIdentity
        && approvalTarget.accountGeneration === workspaceAccountGeneration) return null;
    return <Suspense fallback={null}><PraxaApprovalPanel key={`${paletteAccountIdentity}:${workspaceAccountGeneration}:${agentId}`}
      client={client} accountKey={`${paletteAccountIdentity}:${workspaceAccountGeneration}`} agentId={agentId}
      connected={connected && transport === "connected"} watch={visible} variant="inline" /></Suspense>;
  };
  const reportedSubagentsFor = (parentAgentId: string, reported: unknown) => {
    const snapshot = subagentRosterProvider.snapshotsFor(parentAgentId).get();
    return snapshot.hasSnapshot && snapshot.parentAgentId === parentAgentId && snapshot.accountKey === pinnedAccountKey
      ? snapshot.subagents : projectConversationOutlineSubagents(reported);
  };
  const openSubagents = (parentAgentId: string, selectedAgentId?: string) => {
    const parent = agentsRef.current.find(agent => agent.id === parentAgentId);
    if (!parent || !transcriptAccountSlot || workspaceOwner.current.accountKey !== transcriptAccountSlot
      || accountScopeGenerationRef.current !== workspaceAccountGeneration) return;
    const id = `subagents:${parentAgentId}`;
    const subagentId = selectedAgentId && (selectedAgentId === parentAgentId
      || isPraxaChildObservationId(selectedAgentId)
      || reportedSubagentsFor(parentAgentId, parent.raw.subagents).some(child => child.subagentId === selectedAgentId)) ? selectedAgentId : undefined;
    setRightWorkspaceTabs(current => current.some(tab => tab.id === id) ? subagentId ? current.map(tab => tab.id === id ? { ...tab, subagentId } : tab) : current : [...current, {
      id, kind: "subagents", label: "Subagents", agentId: parentAgentId, subagentId,
      icon: <WorkspaceIcon name="projects" size={16} />,
    }]);
    selectRightTab(id);
  };
  const addRightTab = async (kind: RightWorkspaceTabKind, browserUrl?: string) => {
    if (!transcriptAccountSlot) return;
    if (kind === "insights") {
      if (workspaceRoute == null || workspaceOwner.current.accountKey !== transcriptAccountSlot) return;
      setRightWorkspaceTabs(current => current.some(tab => tab.kind === "insights") ? current : [
        { id: "page-insights", kind: "insights", label: "Insights", canClose: false, canRename: false, canMove: false }, ...current,
      ]);
      selectRightTab("page-insights");
      return;
    }
    if (kind === "subagents") { if (activeAgent) openSubagents(activeAgent.id); return; }
    const accountGeneration = accountScopeGenerationRef.current;
    const agentId = activeAgent?.id;
    const isCurrentAccount = () => accountScopeGenerationRef.current === accountGeneration && workspaceOwner.current.accountKey === transcriptAccountSlot;
    try {
      let id = `${kind}:${crypto.randomUUID()}`;
      let label = kind === "computer" ? "Desktop" : kind === "chat" ? "Side chat" : kind === "files" ? "Files" : kind === "artifacts" ? "Artifacts" : "Browser";
      let pageId: string | undefined;
      if (kind === "page" || kind === "markdown") {
        const page = await localWorkspace.createPage(kind === "markdown" ? "Markdown" : "Untitled page");
        pageId = page.id; id = `page:${page.id}`; label = page.title;
      }
      if (kind === "computer" || kind === "files" || kind === "artifacts") id = kind;
      if (!isCurrentAccount()) return;
      setRightWorkspaceTabs((current) => current.some((tab) => tab.id === id) ? current : [...current, { id, kind, label, pageId, browserUrl, agentId }]);
      selectRightTab(id);
    } catch (error) { if (isCurrentAccount()) setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const resolveContextReferenceNavigation: ResolveContextReferenceNavigation = (attrs, sourceAgentId) => {
    if (transcriptAccountSlot == null || workspaceOwner.current.accountKey !== transcriptAccountSlot
      || workspaceOwner.current.mode !== boxRuntime || accountScopeGenerationRef.current !== workspaceAccountGeneration) return;
    const target = contextReferenceTarget(attrs);
    let activate: (() => void | Promise<unknown>) | undefined;
    const openReference = (reference: PluginsInitialReference) => {
      if (transcriptAccountSlot == null) return;
      setPluginQuery("");
      setPluginReference({ reference, sourceAgentId: sourceAgentId ?? null, accountKey: transcriptAccountSlot, accountGeneration: workspaceAccountGeneration,
        runtime: boxRuntime, activationId: crypto.randomUUID() });
      setOverlay("plugins");
    };
    if (target?.kind === "chat" && agents.some(agent => agent.id === target.id)) {
      activate = () => openAgent(target.id);
    } else if (target?.kind === "chat") {
      const parent = agents.find(agent => reportedSubagentsFor(agent.id, agent.raw.subagents).some(child => child.subagentId === target.id));
      if (parent) activate = () => openSubagents(parent.id, target.id);
    } else if (target?.kind === "file" && agents.some(agent => agent.id === target.sourceAgentId)) {
      activate = () => { setPaletteMessageTarget({ agentId: target.sourceAgentId, entryId: target.entryId }); return openAgent(target.sourceAgentId); };
    } else if (target?.kind === "url" || target?.kind === "pull-request" && target.url) {
      const url = target.kind === "url" ? target.href : target.url!;
      activate = () => bridge.openExternal(url);
    } else if (target?.kind === "plugin") {
      activate = () => openReference({ kind: "plugin", pluginId: target.id });
    } else if (target?.kind === "app") {
      if ("providerId" in target && target.providerId === "praxa-connected-account") {
        const ownsConversation = (agent: RendererAgent) => agent.id === target.conversationId || agent.raw.conversationId === target.conversationId;
        const owner = agents.find(agent => agent.id === sourceAgentId && ownsConversation(agent)) ?? agents.find(ownsConversation);
        if (boxRuntime === "e2b" && client) activate = () => setAgentSetup({
          agentId: target.conversationId, agentName: owner?.name ?? "Referenced chat", accountGeneration: workspaceAccountGeneration,
          initialAccountReference: { conversationId: target.conversationId, accountId: target.accountId,
            toolkit: target.accountToolkit, revision: target.accountRevision },
        });
      } else activate = () => openReference(target.serverId
        ? { kind: "app", serverId: target.serverId, ...(target.providerIdentifier ? { providerIdentifier: target.providerIdentifier } : {}) }
        : { kind: "app", providerIdentifier: target.providerIdentifier ?? target.id });
    } else if (target?.kind === "skill") {
      const ownerAgentId = attrs.sourceAgentId || sourceAgentId;
      if (ownerAgentId) activate = () => openReference({ kind: "skill", agentId: ownerAgentId, workflowId: target.id });
    } else if (target?.kind === "context" && target.providerId === "local-workspace") {
      if (target.referenceKind === "page") {
        const page = localWorkspaceSnapshot.pages.find(page => page.id === target.id);
        if (page) activate = () => {
          const id = `page:${page.id}`;
          setRightWorkspaceTabs(current => current.some(tab => tab.id === id) ? current : [...current, { id, kind: "page", label: page.title || "Untitled page", pageId: page.id }]);
          selectRightTab(id);
        };
      } else if (target.referenceKind === "browser") {
        const browser = localWorkspaceSnapshot.browsers.find(browser => browser.id === target.id);
        if (browser) activate = () => {
          setRightWorkspaceTabs(current => current.some(tab => tab.id === browser.id) ? current : [...current, { id: browser.id, kind: "browser", label: browser.title || "Browser", browserUrl: browser.url }]);
          selectRightTab(browser.id);
        };
      }
    } else if (target?.kind === "context" && target.providerId === "local-files" && target.referenceKind === "workspace-file") {
      const file = localWorkspace.resolveFileReference(target.id);
      if (file) activate = () => openRightFile(file, undefined, true);
    }
    return activate ? {
      ownerKey: JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, boxRuntime, sourceAgentId ?? null, target]),
      open: () => Promise.resolve().then(() => {
        if (workspaceOwner.current.accountKey !== transcriptAccountSlot || workspaceOwner.current.mode !== boxRuntime
          || accountScopeGenerationRef.current !== workspaceAccountGeneration) return;
        return activate?.();
      }).catch(error => {
        if (workspaceOwner.current.accountKey === transcriptAccountSlot && workspaceOwner.current.mode === boxRuntime
          && accountScopeGenerationRef.current === workspaceAccountGeneration) {
          setNotice(error instanceof Error ? error.message : String(error));
        }
      }),
    } : undefined;
  };
  const renderMessageContextReference = (attrs: ContextReferenceChipMetadata, sourceAgentId?: string): ReactNode => {
    if (isNativePluginMessageReference(attrs)) return <NativePluginMessageReference attrs={attrs}
      catalog={pluginReferenceCatalog} scopeKey={pluginCatalogScopeKey} sourceAgentId={sourceAgentId}
      resolveNavigation={resolveContextReferenceNavigation} />;
    if (isNativeAppMessageReference(attrs)) {
      const source = agents.find(agent => agent.id === sourceAgentId);
      const sourceConversationId = typeof source?.raw.conversationId === "string" ? source.raw.conversationId : sourceAgentId;
      return <NativeAppMessageReference attrs={attrs} provider={editorMcpReferenceProvider} accountKey={transcriptAccountSlot}
        sourceAgentId={sourceAgentId} sourceConversationId={sourceConversationId} resolveNavigation={resolveContextReferenceNavigation} />;
    }
    const navigation = resolveContextReferenceNavigation(attrs, sourceAgentId);
    return <ContextReferenceChip attrs={attrs} tone={attrs.kind === "file" || attrs.kind === "workspace-file" ? "file-reference" : "accent"}
      onActivate={navigation ? () => { void navigation.open(); } : undefined} />;
  };
  const renderGroupAuthor = (entry: TranscriptMessage) => {
    const author = agents.find((agent) => agent.id === entry.authorId);
    return <><AgentAvatar agentId={entry.authorId ?? ""} name={entry.author} dataUrl={author?.avatarDataUrl} shape={author?.avatarShape} color={author?.avatarColor} size="sm" isStatic /><span>{entry.author}</span></>;
  };
  const toggleChatBrowserMode = () => {
    if (isChatBrowserMode) {
      const remaining = scopedRightTabs.filter((tab) => !tab.mainConversation);
      setChatBrowserMode(null); setChatBrowserSession(null); setChatBrowserSelection(null);
      setRightWorkspaceTabs(remaining);
      if (scopedRightTabs.find((tab) => tab.id === effectiveRightWorkspaceActiveId)?.mainConversation) setRightWorkspaceActiveId(remaining[0]?.id ?? null);
      if (remaining.length === 0) setRightWorkspaceOpen(false);
      if (chatBrowserMode) void localWorkspace.removeBrowser(chatBrowserMode.browserId).catch(() => undefined);
      return;
    }
    if (!transcriptAccountSlot || !activeAgent || workspaceRoute != null || !bridge.chatBrowser) return;
    const id = `browser-conversation:${activeAgent.id}`;
    setChatBrowserSession(null); setChatBrowserSelection(null);
    setChatBrowserMode({ accountKey: transcriptAccountSlot, conversationId: activeAgent.id, browserId: `chat-browser:${crypto.randomUUID()}` });
    setRightWorkspaceAccount(transcriptAccountSlot);
    setRightWorkspaceTabs((tabs) => [...tabs.filter((tab) => !tab.mainConversation), { id, kind: "chat", label: "Conversation", agentId: activeAgent.id, mainConversation: true }]);
    setRightWorkspaceActiveId(id); setRightWorkspaceOpen(true); setRightWorkspaceWidthMode("unified");
  };
  const findInChatBar = findInChatOpen ? <FindInChatBar controller={findInChatController} focusNonce={findInChatFocusNonce} onClose={closeFindInChat} transcriptContainer={findTranscriptContainer} transcriptHandleRef={transcriptHandleRef} /> : null;
  const retryActiveTranscript = useCallback(async () => {
    const agentId = activeAgentId;
    const selectionGeneration = openAgentRequestGenerationRef.current;
    const isCurrentRead = () => accountRef.current?.kind === "logged-in" && accountScopeGenerationRef.current === workspaceAccountGeneration
      && workspaceOwner.current.accountKey === transcriptAccountSlot && activeAgentIdRef.current === agentId
      && openAgentRequestGenerationRef.current === selectionGeneration;
    if (!client || !agentId || !isCurrentRead()) return;
    if (transportRef.current !== "connected") {
      if (!connectionController || !await connectionController.retry()) return;
      if (!isCurrentRead() || connectionController.get().transport !== "connected") return;
    }
    if (!isCurrentRead()) return;
    if (parseChatConnectionFailure(agentsRef.current.find(agent => agent.id === agentId)?.currentActivity)?.retrying === true) return;
    const pendingRead = transcriptReadRequestRef.current;
    if (pendingRead?.agentId === agentId && pendingRead.accountScopeGeneration === workspaceAccountGeneration
      && pendingRead.transportScopeGeneration === transportScopeGenerationRef.current
      && pendingRead.requestGeneration === selectionGeneration) return;
    await openAgent(agentId, false, undefined, true);
  }, [activeAgentId, client, connectionController, openAgent, transcriptAccountSlot, workspaceAccountGeneration]);
  const hasNativeConnectionNotice = entries.some(entry => entry.kind === "notice" && entry.connectionFailure != null);
  const transcriptReadStatusProps: TranscriptReadStatusProps = {
    scopeKey: JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, activeAgentId]),
    connection: transport === "connected" ? "connected" : transport === "connecting" ? "connecting" : "down",
    hasMessages: entries.some(entry => !isHiddenTranscriptUserMessage(entry)),
    failure: transcriptReadFailure, connectionFailure: activeAgentConnectionFailure,
    isLoading: isTranscriptConnectionReadPending, isReconnecting: isTranscriptReadReconnecting,
    onRetry: client != null && account?.kind === "logged-in" ? retryActiveTranscript : undefined,
    onOpenComputer: restoreComputerProgress,
  };
  const transcriptReadFooter = hasNativeConnectionNotice || !hasTranscriptReadStatus(transcriptReadStatusProps)
    ? undefined : <TranscriptReadStatus {...transcriptReadStatusProps} />;
  const conversationAgent = conversationAgentIdentity(activeAgent, agents);
  const isAgentMessages = conversationAgent != null && !isChatBrowserMode;
  const renderConversationContent = (viewportInsets?: ConversationViewportInsets) => activeAgent == null ? null : <ConversationTranscript
                conversationKey={`${transcriptAccountSlot ?? "signed-out"}:${activeAgent.id}`}
                onViewportChange={bindMainTranscriptViewport}
                onViewCommitted={mainTranscriptViewCommitted}
                intelligentUiAccountKey={account?.kind === "logged-in" ? transcriptAccountSlot ?? undefined : undefined}
                onSubmitIntelligentUi={account?.kind === "logged-in" && client != null && transport === "connected" ? submitIntelligentUiValues : undefined}
                onOpenGenUiArtifact={boxRuntime === "e2b" && account?.kind === "logged-in" && client != null && transport === "connected"
                  ? (artifact, surface) => openIntelligentUiArtifact(activeAgent.id, artifact, surface) : undefined}
                onGenUiAction={boxRuntime === "e2b" && account?.kind === "logged-in" && client != null && transport === "connected"
                  ? (action, surface) => invokeIntelligentUiAction(activeAgent.id, action, surface) : undefined}
                referenceAgentId={activeAgent.id}
                onOpenSubagent={childId => openSubagents(activeAgent.id, childId)}
                messageEditing={mainMessageEditing}
                viewportInsets={viewportInsets}
                messageAgents={agents}
                entries={entries}
                renderMessageAuthor={renderGroupAuthor}
                hasOlder={transcriptPaginationSnapshot.hasOlder}
                isLoadingOlder={transcriptPaginationSnapshot.isLoadingOlder}
                isAgentRunning={activeAgent.isRunning}
                isTransportDown={transport === "down"}
                readConnectionFailure={transcriptReadFailure ?? activeAgentConnectionFailure}
                isConnectionReadPending={isTranscriptConnectionReadPending}
                isReadReconnecting={isTranscriptReadReconnecting}
                footer={transcriptReadFooter}
                onRetryConnection={client != null && account?.kind === "logged-in" ? retryActiveTranscript : undefined}
                onOpenConnectionComputer={restoreComputerProgress}
                onReviewApproval={boxRuntime === "e2b" && client != null && transport === "connected" && account?.kind === "logged-in" ? () => openChatApprovals(activeAgent.id) : undefined}
                loadOlder={loadOlderTranscript}
                onCancelQueuedSend={cancelQueuedSend}
                onDeleteFailedSend={removeTranscriptMessage}
                onOpenExternal={url => bridge.openExternal(url)}
                resolveContextReferenceNavigation={resolveContextReferenceNavigation}
                renderContextReference={renderMessageContextReference}
                onOpenFileCitation={bridge.documentSearch ? (fileId) => window.dispatchEvent(new CustomEvent("praxa:open-search-document", { detail: { agentId: activeAgent.id, fileId } })) : undefined}
                onOpenReply={(targetId) => replyThreadController.navigate(targetId)}
                onReply={(entry) => { replyThreadController.selectReply(entry.id); }}
                onStartThread={(entry) => { replyThreadController.navigate(entry.id); }}
                onResendFailedSend={(entry) => void resendFailedSend(entry)}
                renderMessageReactionActions={renderReactionActions}
                renderComputerHandoff={(entry) => renderComputerHandoffEntry(entry, computer)}
                renderMessageReactionPills={renderReactionPills}
                attachmentActionsForMessage={mainTranscriptAttachmentActions}
                resolveAttachmentMedia={resolveAttachmentMedia}
                readAttachmentBytes={(path, maxBytes) => workspaceAttachmentReadersRef.current.readAttachmentBytes(path, maxBytes)}
                downloadAttachment={(path, suggestedName) => workspaceAttachmentReadersRef.current.downloadAttachment(path, suggestedName)}
                resolveReplyPreview={(targetId) => {
                  const resolution = replyThreadController.resolve(targetId);
                  return resolution.status === "resolved" ? resolution.preview : null;
                }}
                isReplyTargetInScope={(targetId) => replyThreadController.resolve(targetId).isInScope}
                onOpenAutomation={openTimelineAutomation}
                resolveTranscriptCardInteractions={transcriptCardInteractions}
                transcriptCards={transcriptCardContract}
                transcriptHandleRef={transcriptHandleRef}
              />;
  const renderRightTab = (base: RightWorkspaceTab) => {
    const tab = scopedRightTabs.find((candidate) => candidate.id === base.id);
    if (!tab) return null;
    if (tab.kind === "insights") return <PageInsightsFrame />;
    if (tab.mainConversation) return <div className="cw-browser-conversation">{findInChatBar}{renderConversationContent()}</div>;
    if (tab.kind === "subagents") {
      const parent = agents.find(agent => agent.id === tab.agentId);
      return parent ? <SubagentSidePanel key={`${transcriptAccountSlot}:${parent.id}`} parentAgentId={parent.id} parentName={parent.name} isParentRunning={parent.isRunning} onOpenConnectionComputer={restoreComputerProgress} subagents={projectConversationOutlineSubagents(parent.raw.subagents)} rosterProvider={subagentRosterProvider} provider={conversationOutlineProvider} isHostReachable={transport === "connected"} isVisible={isRightWorkspaceVisible && effectiveRightWorkspaceActiveId === tab.id} onOpenExternal={url => bridge.openExternal(url)} renderContextReference={renderMessageContextReference} selectedAgentId={tab.subagentId} onSelectAgentId={id => setRightWorkspaceTabs(current => current.map(item => item.id === tab.id ? { ...item, subagentId: id } : item))} onOpenMainConversation={id => void openAgent(id)} onReviewParentActions={boxRuntime === "e2b" && client != null && transport === "connected" ? (parentId, trigger) => openChatApprovals(parentId, () => { if (trigger.isConnected && !trigger.closest("[hidden], [inert]")) trigger.focus({ preventScroll: true }); }) : undefined} /> : <div className="cw-right-workspace__empty" role="status">This chat is no longer available.</div>;
    }
    if (tab.file) {
      const provider = tab.attachmentFileProvider ?? (tab.localFile ? localWorkspaceFilesProvider : tab.artifact ? artifactProviderFor(tab.artifact.agentId) : workspaceFilesProvider);
      if (tab.localFile && provider?.scopeKey !== tab.fileScopeKey) return <div className="cw-right-workspace__empty" role="status">The workspace folder changed. Open the file from its current folder.</div>;
      const file = tab.file, previewOwner = workspaceFilePreviewStateOwner(tab);
      const currentPreviewAccount = () => transcriptAccountSlot != null && workspaceOwner.current.accountKey === transcriptAccountSlot
        && workspaceOwner.current.mode === boxRuntime && accountScopeGenerationRef.current === workspaceAccountGeneration;
      const updatePreviewTab = (update: (candidate: typeof tab) => typeof tab) => {
        if (!currentPreviewAccount()) return;
        setRightWorkspaceTabs(current => {
          if (!currentPreviewAccount()) return current;
          let changed = false;
          const next = current.map(candidate => {
            if (candidate.id !== tab.id) return candidate;
            const updated = update(candidate);
            changed ||= updated !== candidate;
            return updated;
          });
          return changed ? next : current;
        });
      };
      return <WorkspaceFilePreview provider={provider} file={file}
        imageManualZoomPercent={tab.filePreviewState?.manualZoomPercent ?? null}
        onImageManualZoomChange={percent => updatePreviewTab(candidate => withWorkspaceFilePreviewImageZoom(candidate, previewOwner, file, percent))}
        pdfPageNumber={tab.filePreviewState?.pdfPageNumber ?? 1}
        onPdfPageChange={pageNumber => updatePreviewTab(candidate => withWorkspaceFilePreviewPdfPage(candidate, previewOwner, file, pageNumber))}
        onOpenSourceChat={tab.artifact ? () => openAgent(tab.artifact!.agentId) : undefined} onOpenExternal={(url) => bridge.openExternal(url)} />;
    }
    if (tab.kind === "files" || tab.kind === "artifacts") return <WorkspaceFilesView provider={tab.kind === "artifacts" ? artifactProvider : workspaceFilesProvider} artifacts={artifacts} initialMode={tab.kind === "artifacts" ? "artifacts" : "files"} onChooseFolder={boxRuntime === "e2b" ? undefined : () => localWorkspace.chooseFolder()} onOpenFile={(file) => openRightFile(file)} onOpenArtifact={(artifact) => openRightFile(artifact, artifact)} onResolveArtifactMedia={resolveArtifactMedia} onDownloadArtifact={downloadArtifact} />;
    if (tab.kind === "computer") return activeAgent == null || activeAgent.isGroup && boxRuntime !== "e2b" ? <div className="cw-panel-empty"><CursorIcon name="computer" size={28} /><h2>Bot desktop</h2><p>Open a chat to view its computer.</p></div> : <div className="cw-panel-computer"><header><AgentAvatar agentId={activeAgent.id} name={activeAgent.name} dataUrl={activeAgent.avatarDataUrl} shape={activeAgent.avatarShape} color={activeAgent.avatarColor} size="sm" isStatic /><span>{boxRuntime === "e2b" ? "Praxa shared Computer" : `${activeAgent.name}’s desktop`}</span></header><WorkspaceDesktopView bridge={bridge} experience={computer} client={client} accountKey={transcriptAccountSlot ?? undefined} agentId={activeAgent.id} subjectLabel={activeAgent.name} visible={isRightWorkspaceVisible && effectiveRightWorkspaceActiveId === tab.id && !computer.isOpen} onOpenFullView={(monitorId) => computer.open(monitorId)} /></div>;
    if (tab.kind === "browser") return <WorkspaceBrowserView id={tab.id} accountKey={transcriptAccountSlot!} initialUrl={tab.browserUrl} bridge={bridge} onOpenTab={(url) => void addRightTab("browser", url)} onUpdate={(update) => {
      localWorkspace.updateBrowser(tab.id, { ...update, ...(update.isLoading ? { textContent: "" } : {}) });
      setRightWorkspaceTabs((current) => current.map((candidate) => candidate.id === tab.id ? { ...candidate, label: candidate.customTitle || update.title || "Browser", browserUrl: update.url || candidate.browserUrl, status: update.isLoading ? "loading" : "ready" } : candidate));
    }} />;
    if (tab.kind === "chat") return <SideChatView resolveContextReferenceNavigation={resolveContextReferenceNavigation} key={`${paletteAccountIdentity}:${workspaceAccountGeneration}:${boxRuntime}:${tab.id}`} assertAttachmentCurrent={assertWorkspaceArtifactOwner} attachmentReadersFor={attachmentPreviewReadersFor} onOpenAttachmentPreview={openAttachmentPreview} renderApprovalPanel={renderSideChatApprovalPanel} onOpenSubagent={(parentId, childId) => openSubagents(parentId, childId)} onReviewApproval={boxRuntime === "e2b" && client != null && transport === "connected" ? openChatApprovals : undefined} isVisible={isRightWorkspaceVisible && effectiveRightWorkspaceActiveId === tab.id} allowMessageEditing={boxRuntime !== "e2b"} composerControls={localPermissionPolicy ? <LocalToolPermissionSelector policy={localPermissionPolicy} onLearnMore={openPermissionsSettings} disabled={transport !== "connected"} /> : undefined} renderContextReference={renderMessageContextReference} onOpenConnectionComputer={restoreComputerProgress} accountKey={transcriptAccountSlot!} agents={visibleAgents} initialAgentId={tab.agentId} client={client} bridge={bridge} createEditorProviderOwner={createSideEditorProviderOwner} beforeSend={() => localWorkspace.flushBrowserContext()} onCreateBot={() => setAgentCreationKind("bot")} onOpenMainChat={(id) => void openAgent(id)} />;
    const savedPages = localWorkspaceSnapshot.pages.filter(page => (page.kind == null || page.kind === "page") && !isSpacePageTrashed(page, localWorkspaceSnapshot.pages));
    const page = savedPages.find((candidate) => candidate.id === tab.pageId);
    return <div className="cw-panel-page-owner"><div className="cw-panel-page-picker"><SandSelect ariaLabel="Open saved page" value={page?.id ?? ""} onValueChange={(value) => {
      const selected = savedPages.find((item) => item.id === value);
      if (selected) setRightWorkspaceTabs((current) => current.map((item) => item.id === tab.id ? { ...item, pageId: selected.id, customTitle: undefined, label: selected.title } : item));
    }} options={[{ value: "", label: "Choose a page", disabled: true }, ...savedPages.map((item) => ({ value: item.id, label: item.title || "Untitled page" }))]} /><button type="button" title="Create another page" aria-label="Create another page" onClick={() => void addRightTab("page")}><CursorIcon name="plus" size={14} /></button></div>{page ? <WorkspacePageView key={page.id} page={page} saving={localWorkspaceSnapshot.savingPageIds?.includes(page.id)} onChange={(next) => {
      setRightWorkspaceTabs((current) => current.map((item) => item.pageId === page.id ? { ...item, label: item.customTitle || next.title || "Untitled page" } : item));
      void localWorkspace.updatePage(page.id, next).catch((error) => setNotice(String(error)));
    }} onNotice={setNotice} onOpenExternal={(url) => { if (!bridge) throw new Error("The desktop bridge is unavailable."); return bridge.openExternal(url); }} /> : <div className="cw-panel-empty"><p>Choose a saved page or create a new one.</p></div>}</div>;
  };

  const summaryMode = shellPaneMetrics.main < 1096 ? "popover" : shellPaneMetrics.main < 1536 ? "shift" : "gutter";
  const activeChatProject = sidebarSections?.find(section => section.id !== SIDEBAR_SYNTHETIC_SECTION_ID && section.agentIds.includes(activeAgentId));
  const activeChatOwner = activeAgent?.ownerAgentId ? agents.find(agent => agent.id === activeAgent.ownerAgentId) : undefined;
  const conversationSummary = activeAgent == null ? null : <ConversationSummaryPanel
    key={`${transcriptAccountSlot}:${activeAgent.id}`} agentId={activeAgent.id} agentName={activeAgent.name}
    ownerKey={JSON.stringify([transcriptAccountSlot, workspaceAccountGeneration, boxRuntime])}
    artifacts={artifacts} provider={artifactProvider} subagents={projectConversationOutlineSubagents(activeAgent.raw.subagents)}
    rosterProvider={subagentRosterProvider}
    isVisible={workspaceRoute == null && summaryOpen}
    isHostReachable={transport === "connected"}
    onOpenArtifact={artifact => { if (summaryMode === "popover") setSummaryOpen(false); openRightFile(artifact, artifact); }}
    onResolveArtifactMedia={resolveArtifactMedia}
    onOpenSubagent={id => { if (summaryMode === "popover") setSummaryOpen(false); openSubagents(activeAgent.id, id); }}
    onOpenFiles={() => { if (summaryMode === "popover") setSummaryOpen(false); void addRightTab("files"); }} />;
  const conversationHeader = workspaceRoute != null || activeAgent == null ? null : (
    <ConversationAgentHeader
            key={`${transcriptAccountSlot}:${activeAgent.id}`}
            isHostReachable={transport === "connected"}
            presentation={isAgentMessages ? "messages" : "default"}
            onNewChat={conversationAgent ? () => startNewChat(conversationAgent.id) : undefined}
            agent={isAgentMessages && conversationAgent ? { ...activeAgent, name: conversationAgent.name, avatarDataUrl: conversationAgent.avatarDataUrl, avatarColor: conversationAgent.avatarColor, avatarShape: conversationAgent.avatarShape } : activeAgent}
            members={agents}
            projectName={activeChatProject?.name}
            onOpenProject={activeChatProject ? () => navigateWorkspace("projects") : undefined}
            parentAgentName={activeChatOwner?.name}
            onOpenParentAgent={activeChatOwner ? () => void openAgent(activeChatOwner.id) : undefined}
            onRename={name => void renameAgent(isAgentMessages && conversationAgent ? conversationAgent.id : activeAgent.id, name)}
            onTogglePin={() => toggleAgentPin(activeAgent.id, !pinnedAgentIds.includes(activeAgent.id))}
            isPinned={pinnedAgentIds.includes(activeAgent.id)}
            onFind={() => { setOverlay(null); setFindInChatOpen(true); setFindInChatFocusNonce(nonce => nonce + 1); }}
            onCopyId={() => copyAgentId(activeAgent.id)}
            onSideChat={() => void addRightTab("chat")}
            onDuplicate={isPraxaAgent(activeAgent) ? () => void duplicateAgent(activeAgent.id) : undefined}
            onSetUnread={() => void setAgentUnread(activeAgent.id, !activeAgent.hasUnread)}
            hasUnread={activeAgent.hasUnread}
            onHide={() => void hideAgent(activeAgent.id)}
            onDelete={() => setDeleteAgent({ id: activeAgent.id, name: activeAgent.name, isGroup: activeAgent.isGroup })}
            mutationDisabled={client == null || transport !== "connected" || busy}
            onToggleSummary={() => setSummaryOpen(open => !open)}
            onSummaryOpenChange={setSummaryOpen}
            isSummaryOpen={summaryOpen}
            summaryMode={summaryMode}
            summaryContent={conversationSummary}
            isComputerActive={computer.isComputerUseActive}
            isInfoOpen={isRightWorkspaceVisible && effectiveRightWorkspaceActiveId === "computer"}
            onToggleInfo={() => { setGroupInfoPaneOpen(false); setAgentSettingsOpen(false); setRoutinesInfoPaneOpen(false); setChannelsInfoPaneOpen(false); setManageSharedRoomId(null); void addRightTab("computer"); }}
            sharedRoomTrigger={sharedRoomTrigger}
            groupMembersMenu={groupInfoPaneRoute && groupMemberAgent ? {
              provider: groupMembersRoot.provider,
              agent: groupMemberAgent,
              accountGeneration: groupInfoPaneRoute.accountGeneration,
              onOpenAgentChat: groupInfoPaneRoute.onOpenAgentChat,
            } : undefined}
            browserControls={isChatBrowserMode ? <div className="cw-chat-browser-controls" ref={setChatBrowserToolsHost} /> : undefined}
            trailing={isRightWorkspaceVisible && bridge.chatBrowser && !activeAgent.isSharedRoom ? <button type="button" className="sand-chat-header__actions-button" aria-label={isChatBrowserMode ? "Close browser mode" : "Open browser mode"} title={isChatBrowserMode ? "Close browser mode" : "Open browser mode"} aria-pressed={isChatBrowserMode} onClick={toggleChatBrowserMode}><WorkspaceIcon name="globe" size={16} /></button> : undefined}
            onExport={() => setExportTarget({ agentId: activeAgent.id, accountIdentity: paletteAccountIdentity })}
            onAccounts={boxRuntime === "e2b" && client != null && transport === "connected" ? () => openAgentSetup(activeAgent.id) : undefined}
            onApprovals={boxRuntime === "e2b" && client != null && transport === "connected" ? () => openChatApprovals(activeAgent.id) : undefined}
            exportDisabled={client == null || transport !== "connected"}
            isChannelsOpen={channelsInfoPaneOpen}
            onChannels={activeAgent.isGroup || bridge == null || agentChannelsController == null ? undefined : () => {
              setGroupInfoPaneOpen(false); setAgentSettingsOpen(false); setRoutinesInfoPaneOpen(false);
              setComputerInfoOpen(false); setManageSharedRoomId(null); setChannelsInfoPaneOpen((open) => !open);
            }}
            onToggleSettings={activeAgent.isGroup
              ? groupInfoPaneRoute == null ? undefined : () => { setAgentSettingsOpen(false); setRoutinesInfoPaneOpen(false); setChannelsInfoPaneOpen(false); setComputerInfoOpen(false); setManageSharedRoomId(null); setGroupInfoPaneOpen((open) => !open); }
              : bridge == null ? undefined : () => { setGroupInfoPaneOpen(false); setRoutinesInfoPaneOpen(false); setChannelsInfoPaneOpen(false); setComputerInfoOpen(false); setManageSharedRoomId(null); if (isAgentMessages && conversationAgent && conversationAgent.id !== activeAgent.id) void openAgent(conversationAgent.id).then(() => setAgentSettingsOpen(true)); else setAgentSettingsOpen(true); }}
          />
  );

  // @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#L132101-L132102
  return (
    <PageInsightsProvider ownerKey={account?.kind === "logged-in" ? transcriptAccountSlot : null} pageId={workspaceRoute}>
    <div className="sand-shell cw-shell" data-empty={activeAgent == null ? true : undefined} data-loading={showRootLoading || undefined} data-runtime={bridge == null ? "browser" : "electron"} data-theme={RUNTIME_THEME_CLASS[resolvedTheme]} data-window-fullscreen={windowFullscreen || undefined} data-platform={bridge?.platform} data-workspace-side={isRightWorkspaceVisible ? rightWorkspacePaneSide : undefined} data-sidebar-open={hasContextSidebar} data-sidebar-motion={animateSidebar || undefined} onTransitionEnd={(event) => { if (event.target === event.currentTarget && event.propertyName === "--cw-sidebar-region-width") setSidebarMotion(null); }} style={{ height: "100%", position: "relative", width: "100%", "--cw-native-titlebar-windowed-inset": workspaceNativeTitlebarInset(bridge?.platform), "--cw-sidebar-region-width": `${52 + (hasContextSidebar ? renderedSidebarLayout.expandedWidth : 0)}px`, "--cw-sidebar-expanded-width": `${renderedSidebarLayout.expandedWidth}px`, "--cw-right-header-width": `${isRightWorkspaceVisible ? shellPaneMetrics.panel || rightWorkspaceWidth : 106}px` } as React.CSSProperties}>
      <TitleTooltipDelegate />
      {showAccountGate || bridge == null || transport === "connected" ? null : <WindowStatusBadge isFullscreen={windowFullscreen} transport={transport} />}
      <RootShellNotificationHost bridge={bridge} client={client} />
      <SettingsNoticeView
        notice={settingsNoticeSnapshot == null ? null : { kind: settingsNoticeSnapshot.kind, text: settingsNoticeSnapshot.message }}
        onDismiss={() => settingsNoticeController.reset()}
      />
      <AppAlertHost controller={groupMembersRoot.alert} />
      {account?.kind === "logged-in" && !computerInfoOpen && !computer.isOpen && computerRebuildBannerInput.kind === "reconnecting" ? <ComputerReconnectBanner
        input={{
          kind: computerRebuildBannerInput.kind,
          stage: computerRebuildBannerInput.stage,
          transport: computerReconnectTransport
        }}
      /> : null}
      {account?.kind === "logged-in" && !computerInfoOpen && !computer.isOpen && computerRebuildBannerInput.kind !== "reconnecting" ? <ComputerRebuildProgressBanner input={computerRebuildBannerInput} onRestore={restoreComputerProgress} /> : null}
      {bridge == null ? null : <WindowChrome bridge={bridge} isFullscreen={windowFullscreen} isMaximized={windowMaximized} isOverlayTone={showAccountGate} />}
      <div className="cw-titlebar-actions" hidden={showAccountGate}>
        <button aria-label="Back" title={workspaceControlTitle("Back", "sand.navigateBack")} disabled={workspaceHistoryIndex(-1) == null} onClick={() => navigateWorkspaceHistory(-1)} type="button"><WorkspaceIcon name="back" /></button>
        <button aria-label="Forward" title={workspaceControlTitle("Forward", "sand.navigateForward")} disabled={workspaceHistoryIndex(1) == null} onClick={() => navigateWorkspaceHistory(1)} type="button"><WorkspaceIcon name="forward" /></button>
        {workspaceRoute !== "projects" && workspaceRoute !== "profile" ? <button aria-label={hasContextSidebar ? "Hide sidebar" : "Show sidebar"} title={workspaceControlTitle("Toggle sidebar", "sand.toggleSidebar")} aria-controls="cw-context-sidebar" aria-expanded={hasContextSidebar} onClick={toggleWorkspaceSidebar} type="button"><WorkspaceIcon name="sidebar" expanded={hasContextSidebar} /></button> : null}
      </div>
      <div className="cw-titlebar-content" hidden={showAccountGate || !isChatBrowserMode && isRightWorkspaceVisible && rightWorkspaceWidthMode === "full"}>{isAgentMessages ? null : conversationHeader}</div>
      <div className="cw-right-titlebar-host" ref={setRightWorkspaceHeaderHost} hidden={showAccountGate || !isRightWorkspaceVisible} />
      <div className="cw-titlebar-actions cw-titlebar-actions--right" hidden={showAccountGate || isRightWorkspaceVisible}>
        <button type="button" title="Open new workspace tab" aria-label="Open new workspace tab" disabled={!transcriptAccountSlot} onClick={() => void addRightTab("browser")} onContextMenu={event => { event.preventDefault(); setRightWorkspaceOpen(true); setRightWorkspaceAddRequest(request => request + 1); }} onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setRightWorkspaceOpen(true); setRightWorkspaceAddRequest(request => request + 1); } }}><WorkspaceIcon name="plus" /></button>
        <button type="button" title={isChatBrowserMode ? "Close browser mode" : "Open browser mode"} aria-label={isChatBrowserMode ? "Close browser mode" : "Open browser mode"} aria-pressed={isChatBrowserMode} disabled={!transcriptAccountSlot || !activeAgent || workspaceRoute != null || !bridge.chatBrowser || activeAgent.isSharedRoom} onClick={toggleChatBrowserMode}><WorkspaceIcon name="globe" /></button>
        <button type="button" title={isRightWorkspaceVisible ? "Hide workspace panel" : "Show workspace panel"} aria-label={isRightWorkspaceVisible ? "Hide workspace panel" : "Show workspace panel"} aria-expanded={isRightWorkspaceVisible} disabled={!transcriptAccountSlot} onClick={() => { if (!rightWorkspaceOpen && scopedRightTabs.length === 0) setRightWorkspaceWidth(getDefaultRightWorkspaceWidth(mainWorkspaceRef.current?.clientWidth || window.innerWidth - 52, window.innerHeight - 44)); setRightWorkspaceOpen((open) => !open); }}><WorkspaceIcon name="sidebar-right" expanded={isRightWorkspaceVisible} /></button>
      </div>
      <RootShellLoading isVisible={showRootLoading} />
      <div className="cw-workspace-grid" hidden={showAccountGate} data-context-sidebar={hasContextSidebar || undefined}>
        <WorkspaceNavigation page={workspaceRoute} onNavigate={navigateWorkspace} onOpenSettings={() => { setSettingsSection("general"); setOverlay("settings"); }} footer={<AccountMenu
            account={account}
            accountLabel={UI_TEXT.account}
            bridge={bridge}
            displayName={accountName(account)}
            experimentsSnapshot={bridge.experiments.initialSnapshot}
            isOpen={accountMenuOpen}
            labels={{ about: UI_TEXT.about, changeLimit: "Change", helpCenter: "Help", included: "Included", ios: "iOS", logOut: "Logout", onDemand: "On-demand", sendFeedback: "Feedback", settings: UI_TEXT.settings, signIn: "Login", spendThisCycle: "Spend this cycle", weeklyUsage: "Weekly usage" }}
            onError={setNotice}
            onOpenAbout={() => setOverlay("about")}
            onOpenChange={setAccountMenuOpen}
            onOpenFeedback={() => setOverlay("feedback")}
            onOpenHelp={() => setOverlay("help")}
            onOpenShortcuts={() => { setSettingsSection("shortcuts"); setOverlay("settings"); }}
            onOpenProfile={() => navigateWorkspace("profile")}
            onInviteFriend={() => setOverlay("referrals")}
            onOpenIos={() => void bridge.openExternal("https://apps.apple.com/app/praxa-ai-smart-chat-assistant/id6746683024")}
            onOpenSettings={() => { setSettingsSection("general"); setManageSharedRoomId(null); setOverlay("settings"); }}
            onOpenUsage={() => { setSettingsSection("usage"); setManageSharedRoomId(null); setOverlay("settings"); }}
            onRequestLogout={() => { setOverlay("confirm-logout"); setAccountMenuOpen(false); }}
            onStatus={setAccount}
            updatePill={<UpdatePill bridge={bridge} labels={UPDATE_PILL_LABELS} />}
          />} />
        <div id="cw-context-sidebar" className="cw-sidebar" aria-hidden={!hasContextSidebar} inert={!hasContextSidebar}>
          <div className="cw-sidebar-content">
            {connectionController == null ? null : <CoordinatorConnectionHost controller={connectionController} />}
            {workspaceRoute == null || workspaceRoute === "home" || workspaceRoute === "org-chart" ? <ConversationSidebar navigation={workspaceSidebarHeader} activeAgentId={workspaceRoute == null ? activeAgentId : ""} agents={visibleAgents} isHostReachable={transport === "connected"} sections={projectedSidebarSections} sidebarLayout={{ ...renderedSidebarLayout, isCollapsed: false }} onToggleSectionCollapsed={(sectionId, collapsed) => sidebarCollapseStore.setSectionCollapsed(sectionId, collapsed)} listStatus={rosterListStatus} pinnedAgentIds={pinnedAgentIds} onCopyAgentId={copyAgentId} onDuplicateAgent={(agentId) => void duplicateAgent(agentId)} onHideAgent={(agentId) => void hideAgent(agentId)} onNewChat={() => startNewChat()} onCreateAgent={() => setAgentCreationKind("bot")} onNewAgentChat={startNewChat} onSetupAgent={openAgentSetup} collapsedSectionIds={collapsedSectionIds} onOpenAgent={(agentId) => void openAgent(agentId)} onOpenNetwork={agentNetworkTrigger} onOpenProfile={sidebarProfileAction.onSelect} onShowAsyncTasks={account?.kind === "logged-in" && account.isAnysphereUser === true ? openAsyncTasks : undefined} onShowFullConversation={openConversationOutline} onOpenSearch={sidebarSearchTrigger} onRenameAgent={(agentId, name) => void renameAgent(agentId, name)} onReorderPinnedAgents={reorderPinnedAgents} onRequestDeleteAgent={(agent) => setDeleteAgent({ id: agent.id, name: agent.name, isGroup: agent.isGroup })} onRenameSection={renameSection} onRequestDeleteSection={requestDeleteSection} onMoveSection={moveSection} onMoveAgentToSection={moveAgentsToSection} onMoveAgentToNewSection={moveAgentsToNewSection} onSetAgentUnread={(agentId, isUnread) => void setAgentUnread(agentId, isUnread)} onTogglePin={toggleAgentPin} /> : <>{workspaceRoute === "space" ? null : workspaceSidebarHeader}<div id="cw-contextual-navigation" className="cw-contextual-navigation" ref={setWorkspaceSidebarContainer} /></>}
          </div>
          {workspaceRoute !== "space" && hiddenAgents.length > 0 && visibleAgents.length > 0 ? <button type="button" className="cw-sidebar-hidden" aria-label="Open hidden bots" aria-haspopup="dialog" aria-expanded={overlay === "hidden-chats"} aria-controls={overlay === "hidden-chats" ? "sand-hidden-chats-dialog" : undefined} onClick={() => setOverlay("hidden-chats")}><SandIcon name="eye-slash" size={16} /><span className="cw-sidebar-hidden__label">Hidden</span><span className="cw-sidebar-hidden__count" aria-label={`${hiddenAgents.length} hidden bots`}>{hiddenAgents.length}</span></button> : null}
          {/* @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2602084 (s0n Plugins footer button/icon/text composition) */}

        </div>
        {hasContextSidebar && !animateSidebar ? <WorkspaceSidebarResizeHandle width={renderedSidebarLayout.expandedWidth} onResize={resizeSidebar} onResizeEnd={finishSidebarResize} /> : null}
        <div ref={mainWorkspaceRef} className="cw-main-workspace" data-pane-side={rightWorkspacePaneSide} data-right-open={isRightWorkspaceVisible || undefined} data-right-full={!isChatBrowserMode && isRightWorkspaceVisible && rightWorkspaceWidthMode === "full" || undefined}>
        <div ref={mainSurfaceRef} className="cw-main-surface" data-summary-mode={workspaceRoute == null && summaryOpen && summaryMode !== "popover" ? summaryMode : undefined}>
        <Suspense fallback={<main className="cw-page" role="status" aria-live="polite">Loading…</main>}>
        {workspaceRoute === "home" ? <StoredHomePage transcribeAudio={transcribeAudio} trailingComposerControls={<ComposerModelControl bridge={bridge} runtime={boxRuntime} scopeKey={paletteAccountIdentity} newConversation={homeProjectId == null} disabled={busy || transport !== "connected"} onOpenSettings={() => { setSettingsSection("router"); setOverlay("settings"); }} />} resolveContextReferenceNavigation={resolveContextReferenceNavigation} renderContextReference={renderMessageContextReference} onOpenExternal={href => bridge.openExternal(href)} attachmentScopeKey={homeDraftAttachmentOwner.scopeKey} resolveAttachmentMedia={homeDraftAttachmentOwner.resolveMedia} onOpenAttachment={(attachment, trigger) => openAttachmentPreview(attachment, homeDraftAttachmentOwner.filesFor(attachment.path), trigger)} leadingComposerControls={localPermissionPolicy ? <LocalToolPermissionSelector policy={localPermissionPolicy} onLearnMore={openPermissionsSettings} disabled={busy || transport !== "connected"} /> : undefined} attachmentBridge={bridge?.composerAttachments} key={paletteAccountIdentity} draftRef={homeDraftRef} editorProviders={editorProviders} agents={visibleAgents} accountName={accountName(account)} rosterLoading={pageRosterLoading} rosterError={pageRosterError} isBusy={busy || client == null || transport !== "connected"} busyLabel={transport === "down" ? "Reconnect to your computer to start a chat." : client == null || transport !== "connected" ? "Connecting to Praxa…" : busy ? "An action is in progress…" : undefined} onOpenAgent={(id) => void openAgent(id)} onStartChat={startHomeChat} projects={homeProjects} selectedProjectId={homeProjectId} onSelectProject={setHomeProjectId} onCreateProject={() => setAgentCreationKind("bot")} attachments={homeAttachments} onStageFiles={stageHomeFiles} onRemoveAttachment={(path) => {
          const attachment = homeAttachments.find((item) => item.path === path);
          setHomeAttachments((current) => current.filter((item) => item.path !== path));
          if (attachment) void removeAttachment(attachment);
        }} onOpenProjects={() => navigateWorkspace("projects")} onOpenPlugins={(query) => { navigateWorkspace("plugins"); setPluginQuery(query ?? ""); }} onOpenFiles={() => void addRightTab("files")} onOpenComputer={activeAgent == null || activeAgent.isGroup ? undefined : () => void addRightTab("computer")} />
        : workspaceRoute === "profile" ? <AccountProfilePage key={paletteAccountIdentity} bridge={bridge} onOpenSettings={() => { if (account?.kind !== "logged-in") return; setSettingsSection("general"); setOverlay("settings"); }} onOpenUsage={() => { if (account?.kind !== "logged-in") return; setSettingsSection("usage"); setOverlay("settings"); }} />
        : workspaceRoute === "space" ? <SpacePage key={`${paletteAccountIdentity}:${workspaceAccountGeneration}`} provider={fileProvider} sidebarContainer={workspaceSidebarContainer} agents={visibleAgents} runtime={localWorkspace} accountKey={transcriptAccountSlot} accountScope={spacesAccountScope} client={client} agentId={activeAgent && !activeAgent.isGroup ? activeAgent.id : visibleAgents.find(agent => !agent.isGroup)?.id} media={spacesMedia} artifacts={artifacts} images={spacesImages} sites={spacesSites} assertCurrent={assertWorkspaceArtifactOwner}
          onOpenFile={file => { void (async () => {
            try {
              const item = await spacesMedia?.resolve(file);
              const provider = item ? await spacesMedia?.filesFor(file) : null;
              assertWorkspaceArtifactOwner();
              if (item && provider) { openAttachmentPreview({ path: item.artifact.path, name: item.artifact.name, mimeType: item.artifact.mimeType ?? undefined }, provider); return; }
            } catch { assertWorkspaceArtifactOwner(); }
            setPaletteMessageTarget({ agentId: file.agentId, entryId: file.entryId });
            await openAgent(file.agentId);
          })().catch(error => setNotice(String(error))); }}
          onOpenExternal={url => bridge.openExternal(url)}
          onAsk={async (page, prompt) => { await createAgent(`${prompt}\n\nPage context (${page.title}):\n${page.markdown}`); }}
          onOpenCreationSettings={() => navigateWorkspace("studio")}
          onOpenImageProviderSettings={() => { setSettingsSection("router"); setOverlay("settings"); }}
          onOpenChat={id => openAgent(id)}
          onSetupDrive={agentId => {
            const agent = visibleAgents.find(candidate => candidate.id === agentId && !candidate.isGroup);
            if (agent) setAgentSetup({ agentId, agentName: agent.name, accountGeneration: accountScopeGenerationRef.current, localAccounts: true });
          }}
          onConnectDrive={() => { navigateWorkspace("plugins"); setPluginQuery("Google Drive"); }} />
        : workspaceRoute === "studio" ? <StudioPage key={paletteAccountIdentity} bridge={bridge.contentStudio} accountKey={paletteAccountIdentity} sidebarContainer={workspaceSidebarContainer} agents={namedAgents} onAutomate={automateStudio} onOpenAgent={openStudioAgent} onOpenExternal={async (url) => { await bridge.openExternal(url); }} onOpenConnections={() => { setSettingsSection("mcp"); setOverlay("settings"); }} />
        : workspaceRoute === "calendar" ? <CalendarPage key={paletteAccountIdentity} bridge={bridge.calendar} sidebarContainer={workspaceSidebarContainer} onOpenExternal={async (url) => { await bridge.openExternal(url); }} />
        : workspaceRoute === "scheduled" ? <ScheduledPage key={paletteAccountIdentity} provider={routineProvider} cloudClient={boxRuntime === "e2b" ? client : null} backgroundMonitoringProvider={backgroundMonitoringProvider} sidebarContainer={workspaceSidebarContainer} controller={routinesController} agents={visibleAgents} accountKey={paletteAccountIdentity} reconnectKey={`${paletteAccountIdentity}:${transport}`} onOpenAgent={(id) => void openAgent(id)} />
        : workspaceRoute === "projects" ? <AgentsPage key={paletteAccountIdentity} agents={namedAgents} isHostReachable={transport === "connected"} rosterLoading={pageRosterLoading} rosterError={pageRosterError} onCreateAgent={() => setAgentCreationKind("bot")} onOpenAgent={(id) => void openAgent(id)} onNewAgentChat={startNewChat} onSetupAgent={openAgentSetup} />
        : workspaceRoute === "plugins" ? <Suspense fallback={<main className="cw-page" role="status">Loading plugins…</main>}><PluginsDesktopSurface key={pluginSurfaceKey} initialReference={scopedPluginReference?.reference} presentation="page" activeAgentId={scopedPluginReference ? scopedPluginReference.sourceAgentId : activeAgent?.id ?? null} bridge={bridge} githubAuth={pluginAuthBanner} initialQuery={pluginQuery} isOpen onClose={() => navigateWorkspace("home")} onNotice={publishSettingsNotice} privateSkillEnableSource={privateSkillEnableSource} privateSkillSource={pluginPrivateSkillSource} /></Suspense>
        : workspaceRoute === "org-chart" ? <main className="sand-chat-stage"><Suspense fallback={null}><AgentPageInsights key={`org-chart-insights:${transcriptAccountSlot}:${workspaceAccountGeneration}`} pageId="org-chart" agents={orgChartAgents} selectedAgentId={orgChartSelectedAgentId} onSelectAgent={selectOrgChartAgent} isHostReachable={transport === "connected"} rosterStatus={orgChartRosterStatus} rosterLoading={pageRosterLoading} rosterError={orgChartRosterError} onOpenAgent={id => { if (isCurrentOrgChartAgent(id)) void openAgent(id); }} onSetupAgent={id => { if (isCurrentOrgChartAgent(id)) openAgentSetup(id); }} onNewAgentChat={id => { if (isCurrentOrgChartAgent(id)) startNewChat(id); }} onCreateAgent={() => setAgentCreationKind("bot")} /><OrgChartWorkspaceView
          key={`org-chart:${transcriptAccountSlot}:${workspaceAccountGeneration}`}
          agents={orgChartAgents}
          rosterStatus={orgChartRosterStatus}
          rosterError={orgChartRosterError}
          isRetrying={isRosterRetrying}
          onRetry={retryOrgChartRoster}
          selectedAgentId={orgChartSelectedAgentId}
          onSelectAgent={selectOrgChartAgent}
          onClose={() => setWorkspaceRoute(null)}
          onOpenAgent={agentId => { if (isCurrentOrgChartAgent(agentId)) void openAgent(agentId); }}
          params={{}}
        /></Suspense></main> : showRootEmptyWorkspace ? <RootShellEmptyWorkspace isVisible /> : activeAgent == null ? null : <ConversationSurface browserMode={isChatBrowserMode} presentation={isAgentMessages ? "messages" : "default"} header={!isChatBrowserMode ? <>{isAgentMessages ? conversationHeader : null}{findInChatBar}</> : null} composer={<>
            {isChatBrowserMode && <div className="cw-browser-composer-context" aria-live="polite">
              <CursorIcon name={activeChatBrowserSelection ? "pencil" : "globe"} size={13} />
              <span>{activeChatBrowserSelection ? `Note on ${activeChatBrowserSelection.label || activeChatBrowserSelection.text || activeChatBrowserSelection.tag}` : activeChatBrowserSession ? "Ask about this page or use @ to invite another bot" : "Connecting browser…"}</span>
              {activeChatBrowserSelection && <button type="button" title="Clear element note" aria-label="Clear element note" onClick={() => { setChatBrowserSelection(null); if (activeChatBrowserSession) void bridge.chatBrowser?.dispatch("setSelectionMode", { sessionId: activeChatBrowserSession.sessionId, enabled: false }).catch((error) => setNotice(String(error))); }}><CursorIcon name="close" size={12} /></button>}
            </div>}
            {boxRuntime === "e2b" && client && account?.kind === "logged-in" && !(approvalTarget?.agentId === activeAgent.id && approvalTarget.accountIdentity === paletteAccountIdentity && approvalTarget.accountGeneration === accountScopeGenerationRef.current) ? <Suspense fallback={null}><PraxaApprovalPanel
              key={`${paletteAccountIdentity}:${accountScopeGenerationRef.current}:${activeAgent.id}`}
              client={client} accountKey={`${paletteAccountIdentity}:${accountScopeGenerationRef.current}`}
              agentId={activeAgent.id} connected={transport === "connected"} variant="inline"
            /></Suspense> : null}
            {localToolPermissionDock}
            {client && transcriptAccountSlot && unconfirmedCloudNonces.length > 0 && <PraxaChatDeliveryNotice
              key={`${transcriptAccountSlot}:${activeAgent.id}`} client={client} accountSlot={transcriptAccountSlot}
              agentId={activeAgent.id} nonces={unconfirmedCloudNonces} onNotice={setNotice} />}
            <StoredConversationComposer appearance={isAgentMessages ? "messages" : "default"} trailingControls={<ComposerModelControl bridge={bridge} runtime={boxRuntime} scopeKey={`${paletteAccountIdentity}:${activeAgent.id}`} newConversation={false} disabled={busy || transport !== "connected"} onOpenSettings={() => { setSettingsSection("router"); setOverlay("settings"); }} />} resolveContextReferenceNavigation={resolveContextReferenceNavigation} onOpenExternal={href => bridge.openExternal(href)} resolveAttachmentMedia={mainDraftAttachmentOwner.resolveMedia} onOpenAttachment={(attachment, trigger) => openAttachmentPreview(attachment, mainDraftAttachmentOwner.filesFor(attachment.path), trigger)} leadingControls={localPermissionPolicy ? <LocalToolPermissionSelector policy={localPermissionPolicy} onLearnMore={openPermissionsSettings} disabled={busy || transport !== "connected"} /> : undefined} draftSnapshots={activeDraftSnapshotStore} replyController={replyThreadController} agentId={activeAgent.id} documentSearchBridge={bridge?.documentSearch} attachmentBridge={bridge?.composerAttachments} acceptedSendGeneration={composerClearGeneration} isSubmitting={isComposerSubmitting || isEditingUserMessage} disabled={busy || isEditingUserMessage || client == null || isChatBrowserMode && !activeChatBrowserSession} isRunning={activeAgent.isRunning === true} isStopping={promptCancellation?.pending} stopDisabled={client == null || transport !== "connected"} onStop={stopPrompt} editorProviders={editorProviders} notice={promptCancellation?.error ?? notice} onChange={(value) => composerDraftStore.setDraft(activeAgent.id, value)} onClearReplyTarget={clearReplyTarget} onRemoveAttachment={removeAttachment} onStageFiles={stageFiles} onSubmit={() => { submit(); }} placeholder={isChatBrowserMode ? `Guide ${activeAgent.name} on this page…` : `Message ${conversationAgent?.name ?? activeAgent.name}`} replyTarget={replyTarget} scopeKey={`${transcriptAccountSlot ?? "signed-out"}:${activeAgent.id}`} transcribeAudio={transcribeAudio} />
          </>}>
          {(viewportInsets) => isChatBrowserMode && chatBrowserMode ? <Suspense fallback={<div className="cw-right-workspace__empty" role="status" aria-live="polite">Loading browser…</div>}><WorkspaceBrowserView
            key={chatBrowserMode.browserId}
            id={chatBrowserMode.browserId}
            accountKey={chatBrowserMode.accountKey}
            conversationId={activeAgent.id}
            initialUrl="https://www.google.com/"
            contextToolsContainer={chatBrowserToolsHost}
            bridge={bridge}
            onSession={setChatBrowserSession}
            onSelection={(selection) => {
              setChatBrowserSelection(selection);
              if (selection && selection.snapshotId !== chatBrowserSelection?.snapshotId) requestAnimationFrame(() => {
                document.querySelector<HTMLElement>(".cw-chat-browser-mode .sand-prompt-form textarea, .cw-chat-browser-mode .sand-prompt-form [contenteditable='true']")?.focus();
              });
            }}
            onUpdate={(update) => {
              if (update.textContent !== undefined) localWorkspace.updateBrowser(chatBrowserMode.browserId, update);
              else if (update.isLoading) void localWorkspace.removeBrowser(chatBrowserMode.browserId).catch(() => undefined);
            }}
            onOpenTab={(url) => void addRightTab("browser", url)}
          /></Suspense> : renderConversationContent(viewportInsets)}
        </ConversationSurface>}
        </Suspense>
        {workspaceRoute == null && summaryOpen && summaryMode !== "popover" ? <aside className="cw-conversation-summary-dock" aria-label="Pinned conversation summary">{conversationSummary}</aside> : null}
        </div>
        <RightWorkspacePanel focusRequest={rightWorkspaceFocusRequest?.accountKey === transcriptAccountSlot && rightWorkspaceFocusRequest.generation === workspaceAccountGeneration ? rightWorkspaceFocusRequest : null} key={transcriptAccountSlot ?? "signed-out"} tabs={scopedRightTabs.map(tab => ({ ...tab, renameValue: tab.customTitle ?? null, renamePlaceholder: rightTabSourceTitle(tab), canMove: tab.canMove !== false && !tab.mainConversation }))} activeId={effectiveRightWorkspaceActiveId} width={rightWorkspaceWidth} widthMode={isChatBrowserMode ? "unified" : rightWorkspaceWidthMode} paneSide={rightWorkspacePaneSide} onMoveTab={moveRightTab} onWidthModeChange={isChatBrowserMode ? undefined : setRightWorkspaceWidthMode} onResize={setRightWorkspaceWidth} onSelect={selectRightTab} onCloseTab={closeRightTab} onCloseTabs={closeRightTabs} onReorderTabs={reorderRightTabs} onRenameTab={renameRightTab} headerHost={rightWorkspaceHeaderHost} onAdd={(kind) => void addRightTab(kind)} availableKinds={[...(workspaceRoute != null ? ["insights" as const] : []), "files", "chat", "browser", "computer", "page", "artifacts", "markdown", ...(activeAgent ? ["subagents" as const] : [])]} onClosePanel={closeWorkspacePanel} renderTab={(tab) => <Suspense fallback={<div className="cw-right-workspace__empty" role="status" aria-live="polite">Loading…</div>}>{renderRightTab(tab)}</Suspense>} addRequestKey={rightWorkspaceAddRequest} isHidden={!isRightWorkspaceVisible} className={isRightWorkspaceVisible ? "" : "cw-right-workspace--hidden"} />
        </div>
      </div>

      {conversationOutlineAgent == null ? null : <ConversationOutlinePanel
        agentId={conversationOutlineAgent.id}
        agentName={conversationOutlineAgent.name}
        isAgentRunning={conversationOutlineAgent.isRunning}
        isHostReachable={transport === "connected"}
        onClose={closeConversationOutline}
        onOpenConnectionComputer={restoreComputerProgress}
        provider={conversationOutlineProvider}
        subagents={conversationOutlineSubagents}
      />}
      {asyncTasksAgent == null || asyncTasksProvider == null ? null : <AsyncTasksPanel
        agentId={asyncTasksAgent.id}
        agentName={asyncTasksAgent.name}
        onClose={closeAsyncTasks}
        provider={asyncTasksProvider}
      />}

      {/* @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2772350 */}
      {/* @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2727500 */}
      {bridge == null || activeAgent == null || activeAgent.isGroup || !agentSettingsOpen || agentSettingsController == null || agentSettingsSnapshot == null ? null : <aside
        aria-label="Conversation details"
        className="sand-info-pane sand-agent-details-pane"
        data-open="true"
      >
        <RootInfoPaneHeader onClose={() => setAgentSettingsOpen(false)}><strong>{activeAgent.name}</strong></RootInfoPaneHeader>
        <AgentSettingsPanel controller={agentSettingsController} key={`${paletteAccountIdentity}:${routedLearningAccountGeneration}:${activeAgent.id}`} nativeNotificationsSwitch={bridge.platform === "darwin" ? bridge.nativeNotificationsSwitch : undefined} learningPanel={routedLearningController == null ? undefined : <RoutedLearningPanel controller={routedLearningController} key={`${paletteAccountIdentity}:${routedLearningAccountGeneration}:${activeAgent.id}`} />} />
        {/* @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=2750022 (Edit agent avatar trigger/editor region) */}
        {avatarEditorReady ? <SandButton
          aria-expanded={avatarEditorOpen}
          aria-label="Edit agent avatar"
          onClick={() => setAvatarEditorOpen((open) => !open)}
          ref={avatarEditorTriggerRef}
          size="sm"
          variant="secondary"
        >Edit</SandButton> : null}
        {avatarEditorOpen && avatarEditorSnapshot.status === "ready" && avatarEditorSnapshot.controller != null ? <AvatarEditorView
          agentIsGroup={activeAgent.isGroup}
          controller={avatarEditorSnapshot.controller}
          onClose={() => {
            setAvatarEditorOpen(false);
            queueMicrotask(() => avatarEditorTriggerRef.current?.focus());
          }}
          triggerRef={avatarEditorTriggerRef}
        /> : null}
      </aside>}
      {groupInfoPaneRoute == null || groupMemberAgent == null || !groupInfoPaneOpen ? null : <aside
        aria-label={GROUP_INFO_PANE_HEADER.ariaLabel}
        className="sand-info-pane"
        data-open="true"
        id="sand-conversation-details"
      >
        <RootInfoPaneHeader closeLabel={GROUP_INFO_PANE_HEADER.closeLabel} onClose={() => setGroupInfoPaneOpen(false)} />
        <GroupMembersPane
          alert={groupMembersRoot.alert}
          accountGeneration={groupInfoPaneRoute.accountGeneration}
          agent={groupMemberAgent}
          onOpenAgentChat={groupInfoPaneRoute.onOpenAgentChat}
          provider={groupMembersRoot.provider}
        />
      </aside>}
      {bridge == null || activeAgent == null || activeAgent.isGroup || agentSettingsOpen || !routinesInfoPaneOpen ? null : <aside
        aria-label="Conversation details"
        className="sand-info-pane"
        data-open="true"
      >{mountRoutinesInfoPane({
        agentId: activeAgent.id,
        automationId: routinesAutomationId,
        controller: routinesController,
        reconnectKey: `${paletteAccountIdentity}:${transport}`,
        onBack: () => { setRoutinesAutomationId(null); setRoutinesInfoPaneOpen(false); },
        onClose: () => { setRoutinesAutomationId(null); setRoutinesInfoPaneOpen(false); },
        disposeOnUnmount: false
      })}</aside>}
      {bridge == null || activeAgent == null || activeAgent.isGroup || agentSettingsController == null || agentChannelsController == null || !channelsInfoPaneOpen ? null : <aside
        aria-label="Conversation details"
        className="sand-info-pane"
        data-open="true"
        id="sand-conversation-details"
      >
        <RootInfoPaneHeader onClose={() => setChannelsInfoPaneOpen(false)}><h2>Channels</h2></RootInfoPaneHeader>
        {mountAgentInfoChannels({ agentId: activeAgent.id, labelledBy: "sand-conversation-heading", controller: agentChannelsController })}
      </aside>}
      {sharedRoomDialogOpen && sharedRoomProvider != null && sharedRoomContext != null ? <SharedRoomDialog
        accountGeneration={sharedRoomContext.accountGeneration}
        agentId={sharedRoomContext.agentId}
        agents={sharedRoomContext.agents}
        isOpen
        onClose={() => setManageSharedRoomId(null)}
        provider={sharedRoomProvider}
        roomId={sharedRoomContext.roomId}
      /> : null}
      {activeAgent == null || activeAgent.isGroup || !(computer.isOpen || computerInfoOpen && computerViewerRetained) ? null : <ComputerFullscreen
        bridge={bridge}
        experience={computer}
        onRequestComposerFocus={() => document.querySelector<HTMLElement>(".sand-prompt-form textarea, .sand-prompt-form [contenteditable='true']")?.focus()}
        subjectLabel={activeAgent.name}
        teachRecording={teachRecordingComposition}
      />}
      {agentCreationKind != null ? <Suspense fallback={null}><AgentCreationDialog open initialKind={agentCreationKind} accountGeneration={accountScopeGenerationRef.current} candidates={namedAgents} onClose={() => setAgentCreationKind(null)} onCreate={createConfiguredAgent} /></Suspense> : null}
      {agentSetup && agentSetup.accountGeneration === accountScopeGenerationRef.current ? <Suspense fallback={null}>{boxRuntime === "e2b" && !agentSetup.localAccounts ? client && <PraxaAccountsDialog key={`${paletteAccountIdentity}:${agentSetup.agentId}`} {...agentSetup} client={client} vaultBridge={bridge.canonicalVault} presenceBridge={bridge.praxaPresence} openExternal={url => bridge.openExternal(url)} onClose={closeAgentSetup} /> : boxRuntime != null && <AgentSetupDialog key={`${paletteAccountIdentity}:${agentSetup.agentId}`} {...agentSetup} setupBridge={bridge.agentSetup} credentialsBridge={bridge.agentCredentials} onClose={closeAgentSetup} />}</Suspense> : null}
      {exportChat && client && account?.kind === "logged-in" ? <ChatExportDialog key={`${paletteAccountIdentity}:${exportChat.id}`} bridge={bridge} source={client} chat={{ id: exportChat.id, name: exportChat.name, participants: (exportChat.isGroup ? exportChat.memberIds : [exportChat.id]).map((id) => ({ id, name: agents.find((agent) => agent.id === id)?.name ?? "Unavailable agent" })) }} onClose={() => setExportTarget(null)} /> : null}
      {approvalTarget && approvalTarget.accountIdentity === paletteAccountIdentity && approvalTarget.accountGeneration === accountScopeGenerationRef.current && boxRuntime === "e2b" && client && account?.kind === "logged-in" && agents.some(agent => agent.id === approvalTarget.agentId) ? <Suspense fallback={null}><PraxaApprovalsDialog key={`${paletteAccountIdentity}:${approvalTarget.accountGeneration}:${approvalTarget.agentId}`} client={client} accountKey={`${paletteAccountIdentity}:${approvalTarget.accountGeneration}`} agentId={approvalTarget.agentId} agentName={agents.find(agent => agent.id === approvalTarget.agentId)?.name ?? "This chat"} connected={transport === "connected"} onClose={() => setApprovalTarget(null)} restoreFocus={() => {
        if (accountRef.current?.kind !== "logged-in" || accountIdentityRef.current !== approvalTarget.accountIdentity
          || accountScopeGenerationRef.current !== approvalTarget.accountGeneration) return;
        if (approvalTarget.restoreFocus) { approvalTarget.restoreFocus(); return; }
        if (activeAgentIdRef.current === approvalTarget.agentId && findTranscriptContainer?.isConnected) findTranscriptContainer.focus({ preventScroll: true });
      }} /></Suspense> : null}

      <OverlayPresence open={Boolean(overlay === "referrals" && bridge != null)}>{overlay === "referrals" && bridge != null ? <Suspense fallback={overlayFallback("Invites")}><AccountReferralDialog key={paletteAccountIdentity} bridge={bridge} accountIdentity={accountUsageIdentity(account)} onClose={() => setOverlay(null)} /></Suspense> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(overlay === "help" && bridge != null)}>{overlay === "help" && bridge != null ? <Suspense fallback={overlayFallback("Help")}><AccountHelpDialog onClose={() => setOverlay(null)} onOpenProfile={() => navigateWorkspace("profile")} onOpenUsage={() => { setSettingsSection("usage"); setOverlay("settings"); }} onOpenShortcuts={() => { setSettingsSection("shortcuts"); setOverlay("settings"); }} onOpenConnections={() => { setSettingsSection("mcp"); setOverlay("settings"); }} /></Suspense> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(overlay === "hidden-chats")}>{overlay === "hidden-chats" ? <div className="sand-hidden-chats-backdrop"><Suspense fallback={null}><HiddenChatsDialog hiddenAgents={hiddenAgents} isOpen onClose={() => setOverlay(null)} onOpenAgent={(id) => void openAgent(id)} onUnhide={(id) => void unhide(id)} renderAvatar={(agent) => {
        const summary = hiddenAgents.find((item) => item.id === agent.id);
        return <AgentAvatar agentId={agent.id} name={agent.name} dataUrl={summary?.avatarDataUrl} shape={summary?.avatarShape} color={summary?.avatarColor} kind={summary?.isSharedRoom ? "shared-room" : summary?.isGroup ? "group" : "agent"} memberIds={summary?.memberIds} size="sm" isStatic />;
      }} /></Suspense></div> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(overlay === "settings" && bridge != null)}>{overlay === "settings" && bridge != null ? <div style={{ ...OVERLAY_FRAME_STYLE, background: "transparent" }}><Suspense fallback={overlayFallback(UI_TEXT.settings)}><SettingsOverlayErrorBoundary onClose={() => setOverlay(null)}><SettingsDesktopSurface key={paletteAccountIdentity} bridge={bridge} computer={settingsComputerMount} localPermissionPolicy={localPermissionPolicy} permissionsDisabled={transport !== "connected"} coordinatorClient={client} initialSection={settingsSection} isOpen onOpenChat={(id) => { setOverlay(null); void openAgent(id); }} onClose={() => setOverlay(null)} onNotice={publishSettingsNotice} /></SettingsOverlayErrorBoundary></Suspense></div> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(overlay === "plugins" && bridge != null)}>{overlay === "plugins" && bridge != null ? <div style={OVERLAY_FRAME_STYLE}><Suspense fallback={overlayFallback(UI_TEXT.plugins)}><PluginsDesktopSurface activeAgentId={scopedPluginReference ? scopedPluginReference.sourceAgentId : activeAgent?.id ?? null} bridge={bridge} githubAuth={pluginAuthBanner} initialQuery={pluginQuery} initialReference={scopedPluginReference?.reference} isOpen key={pluginSurfaceKey} onClose={() => setOverlay(null)} onNotice={publishSettingsNotice} privateSkillEnableSource={privateSkillEnableSource} privateSkillSource={pluginPrivateSkillSource} /></Suspense></div> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(overlay === "about" && bridge != null)}>{overlay === "about" && bridge != null ? <div style={OVERLAY_FRAME_STYLE}><RecoveredAboutDialog
        bridge={bridge}
        labels={{ copied: UI_TEXT.copied, copyVersionInfo: "Copy", copyright: UI_TEXT.copyright, title: UI_TEXT.title }}
        onClose={() => setOverlay(null)}
      /></div> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(deepLinkInfo != null)}>{deepLinkInfo != null ? <div style={OVERLAY_FRAME_STYLE}><DeepLinkInfoDialog link={deepLinkInfo} onClose={() => setDeepLinkInfo(null)} /></div> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(overlay === "feedback" && bridge != null)}>{overlay === "feedback" && bridge != null ? <div style={OVERLAY_FRAME_STYLE}><FeedbackDialog
        bridge={bridge}
        conversationId={activeAgent?.id ?? null}
        errorMessages={FEEDBACK_ERRORS}
        labels={{
          cancel: UI_TEXT.cancel,
          done: "Done",
          includeConversationId: UI_TEXT.includeConversationId,
          introduction: UI_TEXT.feedbackIntroduction,
          placeholder: UI_TEXT.feedbackPlaceholder,
          send: "Send",
          sending: "Sending…",
          sent: "Sent. Thank you!",
          title: UI_TEXT.sendFeedback
        }}
        onClose={() => setOverlay(null)}
      /></div> : null}</OverlayPresence>
      <OverlayPresence open={Boolean(overlay === "confirm-logout" && bridge != null)}>{overlay === "confirm-logout" && bridge != null ? <div style={OVERLAY_FRAME_STYLE}><SignOutDialog
        bridge={bridge}
        cancelLabel={UI_TEXT.cancel}
        confirmLabel="Logout"
        description={UI_TEXT.signOutDescription}
        onClose={() => setOverlay(null)}
        onStatus={setAccount}
        title={UI_TEXT.signOutTitle}
      /></div> : null}</OverlayPresence>
      {privacyBlocked && bridge != null && account?.kind === "logged-in" ? <div style={OVERLAY_FRAME_STYLE}><PrivacyBlockedDialog
        bridge={bridge}
        onStatus={(status) => {
          setAccount(status);
          if (status.kind !== "logged-in") {
            setPrivacyBlocked(false);
            setRosterLoadFailed(false);
            setRosterFailure(null);
            rosterAttemptRef.current += 1;
            setIsRosterRetrying(false);
          }
        }}
      /></div> : null}
      <UpdateRequired bridge={bridge} labels={UPDATE_REQUIRED_LABELS} />
      {bridge != null && account?.kind === "logged-in" ? <AccessCover
        access={accessCoverComposition.access}
        bridge={bridge}
        isVisible={accessCoverComposition.isVisible}
      /> : null}
      {showSignIn && bridge != null && account != null ? <SignInLanding account={account} bridge={bridge} onStatus={setAccount} /> : null}
      {onboardingOpen && account?.kind === "logged-in" && bridge != null ? <SignedInOnboarding
        accountSlot={account.authId ?? account.email ?? "account"}
        bridge={bridge}
        client={client}
        computerStatus={onboardingComputerStatus}
        isAccountOnboarded={isAccountOnboarded}
        onComplete={(agentId) => void finishOnboarding(agentId)}
      /> : null}
      {spreadsheetViewerMount == null ? null : <SpreadsheetViewer
        isOpen={spreadsheetViewerMount.isOpen()}
        name={spreadsheetViewerMount.entry.name}
        onClose={closeSpreadsheetViewer}
        onDownload={spreadsheetViewerMount.onDownload}
        readAttachmentBytes={spreadsheetViewerMount.readAttachmentBytes}
        source={spreadsheetViewerMount.entry.source}
      />}
      {/* The shipped palette activation was the direct openAgent callback; the
          controller-backed callback below preserves that navigation target while
          opening the selected agent's routines pane. */}
      {/* onOpenRoutine={(agentId) => void openAgent(agentId)} */}
      <CommandPalette
        agents={agents}
        commands={paletteCommands}
        routines={routineSnapshot.value}
        routineStatus={routineSnapshot.status}
        files={fileSnapshot.value}
        fileStatus={fileSnapshot.status}
        isFileSearchEnabled={fileSnapshot.status !== "unavailable"}
        messages={messageSnapshot.value}
        messageStatus={messageSnapshot.status}
        isMessageSearchEnabled={messageSnapshot.status !== "unavailable"}
        links={paletteLinks}
        linkMetadata={linkMetadataSnapshot.value}
        linkStatus={linkMetadataSnapshot.status}
        isLinkSearchEnabled={linkMetadataSnapshot.status !== "unavailable"}
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onOpenAgent={(agentId) => void openAgent(agentId)}
        onOpenRoutine={openPaletteRoutine}
        onOpenFile={openPaletteFile}
        onOpenMessage={openPaletteMessage}
        onOpenLink={openPaletteLink}
        onSearchQueryChange={updatePaletteSearchQuery}
      />
      <AgentDeleteConfirmation agent={deleteAgent} onClose={() => setDeleteAgent(null)} onConfirm={deleteAgentById} />
      <SidebarSectionDeleteConfirmation section={deleteSection} onClose={() => setDeleteSection(null)} onConfirm={deleteSectionById} />
      <Suspense fallback={null}><ComputerOverlayRouteView params={{}} /></Suspense>
    </div>
    </PageInsightsProvider>
  );
}
