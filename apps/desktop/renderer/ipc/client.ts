/**
 * Renderer-side IPC client — thin wrapper over preload bridge.
 */
import {
    IPC_CHANNELS,
    type AgentStreamEventPayload,
    type CoreEventPayload,
    type AgentActivityPayload,
    type WorkspaceMutatedPayload,
    type ComposerAttachmentsSuggestPayload,
    type PromptChatTokenUpdatedPayload,
    type AgentUserMessageAppendedPayload,
    type VfsStartDragFailedPayload,
} from "@shared/ipc-types";
import { createInvokeClient } from "./invoke-registry";

export { isIpcAborted } from "./invoke-registry";

export function getDesktopBridge() {
    if (window.novelMasterDesktop) return window.novelMasterDesktop;
    const inBrowser = typeof navigator !== "undefined" && !/Electron/i.test(navigator.userAgent);
    let reason = "novelMasterDesktop preload bridge is unavailable（preload 未加载，请重新 build 后启动 Electron）";
    if (inBrowser) reason = "novelMasterDesktop 仅在 Electron 中可用。请运行 npm run desktop:dev，不要直接在浏览器打开 localhost:5173。";
    // nm-throw: keep — 与 Electron preload bridge 的真边界：宿主只在注入 preload 时提供 window.novelMasterDesktop，浏览器直开根本没有 IPC 通道，平台不提供可走的失败返回值，属环境故障唯一通道是 throw；依赖它的是全部 ipc* 调用（都经 getDesktopBridge）
    throw new Error(reason);
}

const invokeClient = createInvokeClient((channel, arg) => getDesktopBridge().invoke(channel, arg));

export const {
    getBootstrapStatus,
    rebootstrap,
    ipcAgentActivityGet,
    ipcScopeGet,
    ipcScopeSetProject,
    ipcScopeSetSession,
    ipcProjectsList,
    ipcProjectsCreate,
    ipcProjectsRename,
    ipcProjectsDelete,
    ipcSessionsListByProject,
    ipcSessionsCreate,
    ipcSessionsRename,
    ipcSessionsDelete,
    ipcSessionsGetComposerDraft,
    ipcSessionsSetComposerDraft,
    ipcSessionsProjectComposerStatus,
    ipcSessionsSetAgentBinding,
    ipcSessionsSetModelOverride,
    ipcAppUiGet,
    ipcAppUiSet,
    ipcWorkplaceBuildListRows,
    ipcWorkplaceUpdateRule,
    ipcWorkplaceGetRule,
    ipcWorkplaceCycleInclusion,
    ipcWorkplaceToggleDirRule,
    ipcVfsRead,
    ipcVfsWrite,
    ipcVfsMkdir,
    ipcVfsDelete,
    ipcVfsRename,
    ipcVfsMoveBatch,
    ipcVfsZipExport,
    ipcVfsZipImport,
    ipcVfsZipPick,
    ipcVfsZipImportBytes,
    ipcVfsCharacterCardImport,
    ipcVfsFilePick,
    ipcVfsFileExport,
    ipcVfsBatchIngestFromPaths,
    ipcVfsBatchExportStage,
    ipcVfsBatchClearStaging,
    ipcVfsFileHistoryList,
    ipcVfsFileHistoryRestore,
    ipcVfsResolveRoot,
    ipcVfsPath,
    ipcVfsResolveChatLink,
    ipcSessionsPullTemplate,
    ipcSessionsPushTemplate,
    ipcMessagesList,
    ipcMessagesAppend,
    ipcMessagesEdit,
    ipcMessagesHide,
    ipcMessagesShow,
    ipcMessagesHideRange,
    ipcMessagesShowRange,
    ipcMessagesTruncateAfter,
    ipcMessagesDelete,
    ipcMessagesFork,
    ipcMessagesRollback,
    ipcMessagesSetFloor,
    ipcMessagesComposerQuery,
    ipcMessagesComposerReplace,
    ipcMessagesTokensFromPicker,
    ipcMessagesPartitionChips,
    ipcMessagesSendIntent,
    ipcMessagesScanForSend,
    ipcMessagesLinkRoute,
    ipcMessagesSkillToolRefs,
    ipcMessagesToolCardPath,
    ipcMessagesRollbackConfirm,
    ipcMessagesBodyText,
    ipcMessagesFormatToken,
    ipcAgentRun,
    ipcAgentAbort,
    ipcRunAbort,
    ipcAgentRunIsActive,
    ipcAgentResolveCurrent,
    ipcAgentListPicker,
    ipcAgentSetCurrent,
    ipcModelListPicker,
    ipcModelSetCurrent,
    ipcPromptRealPreview,
    ipcPromptChatTokenLabel,
    ipcPromptAgentMeta,
    ipcCompactionManual,
    ipcUsageStatsQuery,
    ipcPreferencesGetLlmStream,
    ipcPreferencesSetLlmStream,
    ipcPreferencesGetSubagentStream,
    ipcPreferencesSetSubagentStream,
    ipcPreferencesGetThinkingContext,
    ipcPreferencesSetThinkingContext,
    ipcPreferencesGetVfsVersionRetentionLimit,
    ipcPreferencesSetVfsVersionRetentionLimit,
    ipcProvidersList,
    ipcProvidersGet,
    ipcProvidersCreate,
    ipcProvidersEdit,
    ipcProvidersDelete,
    ipcProviderModelsSavedList,
    ipcProviderModelsFetch,
    ipcProviderModelsSuggestList,
    ipcProviderModelsSave,
    ipcProviderModelsDeleteSaved,
    ipcProviderModelsGetSaved,
    ipcProviderModelsEditSaved,
    ipcProviderModelsUpdateSettings,
    ipcProviderModelsResetContextWindow,
    ipcProviderModelsSetEnabled,
    ipcAgentRegistryList,
    ipcAgentRegistryGet,
    ipcAgentRegistryUpsert,
    ipcAgentRegistryUpdate,
    ipcAgentRegistryDelete,
    ipcAgentRegistryCreateBlank,
    ipcAgentYamlExport,
    ipcAgentYamlImport,
    ipcAgentRegistryAssessStoredConfig,
    ipcAgentRegistryStoredConfigLabels,
    ipcAgentRegistryDefaultDefinition,
    ipcAgentRegistryValidatePromptLayout,

    ipcSmartSortRuleList,
    ipcSmartSortRuleCreate,
    ipcSmartSortRuleUpdate,
    ipcSmartSortRuleDelete,
    ipcSmartSortRuleDeleteBatch,
    ipcSmartSortRuleSetEnabled,
    ipcSmartSortRuleSetEnabledBatch,
    ipcSmartSortRuleMove,
    ipcSmartSortRuleReorder,
    ipcSmartSortRuleResetDefaults,
    ipcSmartSortRuleMatch,
    ipcSmartSortRuleYamlExport,
    ipcSmartSortRuleYamlImport,
    ipcSkillsList,
    ipcSkillsEffective,
    ipcSkillsRead,
    ipcSkillsWrite,
    ipcSkillsToggle,
    ipcSkillsDelete,
    ipcSkillsAssertCreateName,
    ipcSkillsUpdateInfo,
    ipcSkillsPreviewZip,
    ipcSkillsImportZip,
    ipcSkillsCreateDoc,
    ipcCompactionConditionsGet,
    ipcCompactionConditionsSet,
    ipcBackupExport,
    ipcBackupImport,
    ipcDbStats,
    ipcDbMaintenance,
    ipcCloudSyncGetConfig,
    ipcCloudSyncSetConfig,
    ipcCloudSyncSetEnabled,
    ipcCloudSyncTestConnection,
    ipcCloudSyncGetLocalStatus,
    ipcCloudSyncPull,
    ipcCloudSyncPush,
    ipcSearchGetConfig,
    ipcSearchSaveEngineKey,
    ipcSearchClearEngineKey,
    ipcSearchSetEngineOrder,
    ipcSearchSetEnabled,
    ipcSearchSetEngineBaseUrl,
    ipcSearchCreateCustomEngine,
    ipcSearchUpdateCustomEngine,
    ipcSearchDeleteCustomEngine,
    ipcSearchUpdatePresetOverride,
    ipcSearchResetPresetOverride,
    ipcSearchParseCurlImport,
    ipcMcpListServers,
    ipcMcpSaveServer,
    ipcMcpDeleteServer,
    ipcMcpConnect,
    ipcMcpServerStatuses,
    ipcMcpConnectUnconnected,
    ipcMcpToolList,
    ipcMcpSetToolDisabled,
    ipcMcpOAuthStart,
    ipcMcpOAuthStatuses,
    ipcShellMenuPopup,
    ipcShellSetTitleBarTheme,
    ipcAppOpenExternal,
    ipcAppGetInfo,
    ipcAppCheckForUpdates,
} = invokeClient;

export function onAgentStream(callback: (payload: AgentStreamEventPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.AGENT_STREAM, callback as (p: unknown) => void);
}

// nm-style: keep-public — IPC 通道 → 类型化订阅的绑定点；调用方不应知道 channel 常量
/** 订阅 main 进程转发的 core 项目 / 会话生命周期事件。 */
export function onCoreEvent(callback: (payload: CoreEventPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.CORE_EVENT, callback as (p: unknown) => void);
}

// nm-style: keep-public — IPC 通道 → 类型化订阅的绑定点；调用方不应知道 channel 常量
/** 订阅 main 进程 agentActive refcount 变化。 */
export function onAgentActivity(callback: (payload: AgentActivityPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.AGENT_ACTIVITY, callback as (p: unknown) => void);
}

// nm-style: keep-public — IPC 通道 → 类型化订阅的绑定点；调用方不应知道 channel 常量
/** 订阅 main 进程推送的工作区变更通知（VFS / 规则变更后 Explorer 刷新）。 */
export function onWorkspaceMutated(callback: (payload: WorkspaceMutatedPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.WORKSPACE_MUTATED, callback as (p: unknown) => void);
}

// nm-style: keep-public — IPC 通道 → 类型化订阅的绑定点；调用方不应知道 channel 常量
/** 订阅规则差集 workplace 附件建议（Composer chips）。 */
export function onComposerAttachmentsSuggest(callback: (payload: ComposerAttachmentsSuggestPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.COMPOSER_ATTACHMENTS_SUGGEST, callback as (p: unknown) => void);
}

/**
 * 订阅会话 prompt 占用读数的第二相推送（main 后台精确计数完成）。
 * 载荷恒为精确档；订阅方只在当前展示估算档时采纳（见 payload 类型注释）。
 */
export function onPromptChatTokenUpdated(callback: (payload: PromptChatTokenUpdatedPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.PROMPT_CHAT_TOKEN_UPDATED, callback as (p: unknown) => void);
}

// nm-style: keep-public — IPC 通道 → 类型化订阅的绑定点；调用方不应知道 channel 常量
/** 订阅用户消息 append 成功（清 annotate；勿与 started/RUN_* 混用）。 */
export function onUserMessageAppended(callback: (payload: AgentUserMessageAppendedPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.AGENT_USER_MESSAGE_APPENDED, callback as (p: unknown) => void);
}

// nm-style: keep-public — IPC 通道 → 类型化订阅的绑定点；调用方不应知道 channel 常量
/** 订阅 main startDrag 失败（拖出导出 toast）。 */
export function onVfsStartDragFailed(callback: (payload: VfsStartDragFailedPayload) => void): () => void {
    return getDesktopBridge().on(IPC_CHANNELS.VFS_START_DRAG_FAILED, callback as (p: unknown) => void);
}
